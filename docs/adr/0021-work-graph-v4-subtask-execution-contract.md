# ADR-0021: Work Graph v4 And Subtask Execution Contract

- Status: Accepted
- Date: 2026-07-17
- Scope: Work Graph contract, Subtask execution context, dependency handoff, completion protocol, execution evidence, and minimal attempt audit
- Affects: ADR-0020
- Amendment: supersedes ADR-0019's v3 plan/work-graph wire contract; ADR-0019 is archived migration context

## Context

Work Graph v3 establishes DAG authority and capability routing, but `dependsOn` carries only ordering. Executor input still receives Task-level history and memory bundles, so a single invocation can repeat sibling work or the top-level goal. Dependency results have no typed handoff contract, completion output has no machine-readable envelope, and WorkUnit facts do not identify a stable attempt.

## Decision

### Work Graph v4

`PlanningAgentPlan.schemaVersion` is exactly `4`. A Subtask uses structured `dependencies`, typed `contextRefs`, and keyed acceptance criteria. Each dependency declares one to twelve required items and supports only `text` and `artifact`; an empty ordering-only edge is invalid. Work Graph types and pure structural validation live behind an independent public seam consumed by Planning, Kernel, and Execution.

Keys match `^[a-z][a-z0-9_-]{0,63}$` and are unique within their acceptance or edge scope. Descriptions are non-empty and at most 500 characters. A node has one to twelve acceptance items, each with at most four evidence requirements, and at most twelve deduplicated context references. `dependencies` is the only topology and delivery source; `dependsOn` is not accepted. Planner declares semantic contracts, Kernel checks graph/routing/reference eligibility, and Runtime consumes the authorized facts without reinterpretation.

### Execution scope

The current Subtask goal is the only operational instruction. The top-level Task is background. Direct dependency handoffs are the only execution results admitted into a downstream context. Siblings are represented only by ID and title as explicit out-of-scope work. Ordinary assistant and Executor history is excluded.

Planner selects stable evidence references. A prior assistant body is eligible only when the user explicitly references it and the reference resolves conservatively to a same-session interaction. Codex and Pi may retrieve Task-scoped user evidence through an attempt-bound read-only port; unsupported executors receive only Planner-selected previews.

Selected evidence previews are stable-sorted and fairly budgeted: at most 4,000 characters per reference and 24,000 total, with explicit truncation markers. `current_user_input` is materialized as stable Task evidence when the graph is persisted. The evidence capability is bound to Task, Subtask, attempt, and process lifetime. General list/search exposes only current-Task user input, materials, and confirmed preferences; explicitly authorized assistant evidence is exact-get only. Pages contain at most 20 records, chunks at most 12,000 characters, and every access writes an `executor_evidence_accessed` Task event without copying evidence bodies.

### Completion protocol

Every Executor response ends with one final `<!-- metaclaw:completion:v1 -->` marker followed by a strict JSON envelope. The envelope identifies the Subtask, acceptance evidence, artifacts, and exact outgoing handoff deliveries. Runtime validates contract equality, size limits, and artifact containment under Task target paths. It persists normalized handoffs and removes the envelope from every user-visible, memory, interaction, and delivery path.

Historical v1 used strict envelope, evidence, text and artifact budgets. ADR-0032
removes those limits as business-result rejection rules; physical capacities are
now handled by Result Objects, references and chunked transport. Artifact
containment under Task `targetPaths` and symlink-escape rejection remain active
safety rules.

The original v1 protocol used the stable blocking codes `completion_malformed`, `completion_subtask_mismatch`, `completion_acceptance_mismatch`, `completion_handoff_mismatch`, `completion_budget_exceeded`, `completion_artifact_invalid`, `completion_artifact_required`, and `completion_patch_evidence_missing`. Analysis source/limitation and review-verdict heuristics produced warnings only. That phase performed deterministic contract validation and did not claim independent semantic certification.

### Attempt and persistence

An opaque attempt ID is created before WorkUnit claim and remains bound to one Task, Subtask, AgentClass, and WorkUnit through release. Phase 2 persists an immutable terminal receipt containing raw response and validation facts, but no retry counters or recovery policy. Successful receipt, normalized handoffs, and Subtask completion are committed atomically. Contract errors block without retry.

The fixed attempt order is claim, `attempt_started`, context/evidence setup, one Adapter invocation, full-response parsing, deterministic gates, one terminal transaction, then unconditional release. Success atomically commits the receipt, every normalized handoff, clean result/artifacts/warnings, and Subtask `done`. Contract failure atomically commits the receipt and violations and blocks the Subtask/Task without publishing the body. Cancellation or state drift records `cancelled_or_stale` and cannot commit handoffs. Completed Subtasks and persisted handoffs are immutable recovery facts and are never rerun or reparsed.

SQLite schema v22 renames the previous production table to read-only `subtasks_v3_audit`, creates the v4 `subtasks`, `subtask_handoffs`, `executor_attempt_receipts`, and Task-evidence storage, adds `claimed_attempt_id`, and enforces at most one active attempt per Subtask. Non-terminal v3 Tasks are parked for a user-triggered v4 replan; terminal Tasks stay terminal. Migration, startup, timers, and `/task resume` never perform semantic replan or implicit retry.

### Phase boundaries

Historically, Phase 3 introduced a `handoff_contract_failed` Kernel event and
treated a second correction failure as blocking. ADR-0032 supersedes that
result-suppression behavior: correction is metadata-only and failure leaves a
safe body deliverable but uncertified under ordinary Kernel recovery authority.
Phase 4 owns general retry/fallback/backoff/circuit-breaker state. Phase 5
introduces partition leases and a versioned `workspace_state` handoff.

### Phase 5 amendment (2026-07-22)

ADR-0024 delivers the deferred workspace contract. Each Task generation + Subtask now owns a persistent workspace whose immutable checkpoint manifest is the versioned `workspace_state`. A downstream Subtask may compose state only from its completed direct dependencies; Runtime must block a conflict and submit a normalized Kernel fact rather than absorb sibling or user-working-tree state implicitly. Git workspace state identifies the MetaClaw-managed commit/branch/diff facts, while non-Git state identifies the workspace URI, checkpoint and content-addressed objects. Large bodies remain outside SQLite.

### Work Graph v6 and identity-free Completion Protocol v3 amendment (2026-08-03)

PlanningAgentPlan hard-upgrades to v7 and the Work Graph contract baseline to v6. `expectedOutput` is removed and every Subtask declares `deliveryKind: edit | report`. `edit` means that the primary deliverable is a Workspace/file change; `report` means that the primary deliverable is a report or answer. Both kinds may read and write ordinary user-space files, including Workspace files, research caches, temporary files and generated HTML/TXT material. The Work Graph wire object does not gain its own schema-version field. Acceptance remains structured; Runtime no longer infers delivery semantics from patch/artifact/analysis/review text categories.

The model-facing Completion Protocol hard-upgrades to v3. A successful report contains only bounded `evidence` strings and nullable `noChangeReason`; a failed report retains the controlled `failure` object. The model does not emit artifacts, schema/status identity, Task/Subtask/attempt/WorkUnit IDs, acceptance keys, or outgoing handoff identities and keys.

### Shared Workspace read effect amendment (2026-11-02)

The Subtask contract adds the optional `workspaceEffect` fact. `read_only` is eligible
for shared Conversation read admission only when the node is a text-only report with no
file outputs and no artifact outgoing handoff. `write` and `unknown` remain exclusive;
omitted effects on historical graphs are treated as unknown. This field describes the
business Workspace effect and does not remove Harness tools or authorize external side
effects. Read attempts use an attempt-owned scratch cwd, persist an input witness and
receipt, and never seal or publish a Git commit.

After a successful Executor response and before completion validation, Runtime computes and persists one authoritative workspace delta for every delivery kind. A `report` does not fail because the Executor created, modified or deleted ordinary Workspace files, and `noChangeReason` is not a report-specific prohibition. For `edit`, a changed Workspace requires a null reason and a zero-delta result requires a non-empty reason. Runtime derives publishable artifacts from created/modified files only, while deletions remain visible in delta/evidence. Truncated or indeterminate delta fails closed, and response-only correction reuses the source attempt's persisted delta. Runtime then materializes authoritative acceptance and handoff identities. Completion v2, the original v1 blocking-code set, patch/artifact heuristics, and old output-kind execution paths are historical only and are rejected rather than dual-read or repaired.

## Consequences

- Existing non-terminal v3 graphs cannot be executed under the new handoff contract and must be parked for natural-language replanning.
- Executor Adapters become transport-only and consume the same Subtask context semantics.
- Completion formatting is now a strict execution contract; malformed output is a deterministic blocked result rather than best-effort text.
- `deliveryKind` is a delivery preference, not a filesystem permission mode. Research and reporting Executors may persist intermediate Workspace files without being treated as unsafe merely because the primary result is a report.
- Storage gains v3 audit, normalized handoff, attempt receipt, and attempt-aware WorkUnit projections.

### Result-first delivery amendment (2026-08-21, ADR-0032)

The Completion Protocol v4 replaces the previous all-or-nothing completion gate
for new attempts. A safe business body may be delivered as `partial` and
`uncertified` when the marker, trailer or evidence metadata is malformed or
incomplete. Physical handoff and frame capacities are handled through Result
Objects, edge-scoped references and chunking rather than business rejection.
Such a result cannot certify the Subtask,
publish downstream handoffs or move the Subtask to `done` until Runtime facts
are sufficient and Kernel authorizes the transition.

Evidence count, evidence length, metadata frame size and handoff transport
capacity are no longer business-result rejection rules. Runtime may normalize
metadata deterministically, preserve the raw audit reference, and mark audit
metadata incomplete. Workspace/path containment and authorization remain
fail-closed; uncertain workspace delta blocks file publication only when a safe
text result can still be independently delivered.

### Declaration-independent materialization amendment (2026-09-05)

The Work Graph edge is the handoff authorization, and the executor output
area is the artifact authority. The completion envelope's `handoffs` and
`artifacts` declarations are optional metadata channels only; they no longer
gate data flow or artifact registration.

- At publication integration, Runtime materializes a default
  `result_reference` handoff row for every outgoing edge that has none,
  backed by the source attempt's safe projection. Edges without any result
  object still block terminally (`missing_handoff`), preserving the
  fail-closed posture for genuinely absent results. This removes the
  `missing_handoff`/`identity_mismatch` bug class for undeclared envelopes.
- `deliveryKind: report` no longer empties the artifact list: new files in
  the executor output area register as artifacts for every delivery kind.
  Deleted paths (`afterHash: null`) never register, and workspace
  containment/existence validation remains fail-closed.
- User decision (2026-09-05): declarations are not a second source of truth;
  Runtime-owned facts (workspace delta, graph edges, result objects) are the
  only authority.

### Completion body channel amendment (2026-09-05, night)

The completion body has exactly two deterministic channels, resolved in this
order: (1) non-empty Markdown before the single completion marker; (2) the
trailer's `reportPath` field referencing a file the attempt produced in the
output area (proved by the workspace delta; containment, existence and size
validated fail-closed). An empty body without a valid `reportPath` is a
**correctable** format violation routed to the response-only correction loop
(which can declare `reportPath` without re-executing); it is no longer
quarantined — quarantine remains reserved for safety violations. When a
correction resolves the body via `reportPath`, Runtime persists fresh
business/safe result objects so downstream references never resolve to an
empty result. The contract forbids splitting body and marker across messages;
the final response must be self-contained.

### Completion-boundary edge handoff amendment (2026-10-28)

The 2026-09-05 amendment above put default edge-handoff materialization at
publication integration. That was correct while every completion produced a
publication. In-place execution (`AttemptTerminalService.land` with
`directCompletion`) now finishes a Subtask without a publication row, so the
materializer never ran: a Subtask could reach `done` while its outgoing edge had
no handoff, and the dependent node was then refused by dispatch admission with
`missing_handoff` forever — a Task stuck in `needs_action` for which no user
input exists.

The invariant is therefore stated on the completion boundary, which is the only
place that turns an attempt into `done`:

> A Subtask may enter `done` only when every outgoing edge already has a durable
> handoff row, written in the same transaction.

Consequences:

- `materializeOutgoingHandoffs()` (`src/execution/subtask-handoff-materializer.ts`)
  is the single writer, called by `AttemptTerminalService.land` for direct
  completions and by the publication worker (idempotent, see below). Declared
  envelope handoffs are used per target; otherwise the declared graph
  requirement keys are synthesized as `result_reference` items over the
  attempt's safe projection.
- The write is idempotent: `subtask_handoffs` is keyed by
  `(task_id, from_subtask_id, to_subtask_id)`, is insert-only, and the result
  reference id is deterministic, so a replayed completion or the legacy
  publication path converges to one row.
- A completion that owes an outgoing edge but has no safe projection fails
  closed (`contract_blocked`, rollback) instead of landing `done`. Silent
  skipping is prohibited.
- A structural dependency failure (an edge that can never be materialized) is
  no longer treated as a user-input request. The Kernel spends its one
  automatic replan first, then blocks with `blockerKind: 'system'`. The Task
  stays `needs_action` — a human still decides — but the reason is
  `system_anomaly` and no `provide_input` action is projected.
- Existing rows written before this amendment are repaired by
  `backfillOutgoingHandoffs()`, which rebuilds missing rows from the upstream
  attempt's certified safe projection and reports (never guesses) the ones it
  cannot rebuild.

### Required Skill declaration amendment (2026-12-18)

A Subtask declares `requiredSkills`: the Skill names it must use. The list is
part of the Subtask contract, is persisted with the Subtask, and is a hard
routing constraint rather than a hint (ADR-0018).

- The Planner names the Skills exactly as they appear under 可用技能 in an
  Executor capability manual, and uses `[]` when the Subtask needs none.
- Admission keeps only the AgentClasses that carry every declared Skill. When
  none does, admission fails with `no_skill_capable_agent_class` instead of
  routing the Subtask to an Executor that cannot perform it.
- The Executor attempt context names the required Skills beside the Skills it
  actually carries, and reports a missing one instead of substituting another
  source.
- A graph authorized before this field existed declares no Skill: the stored
  value is empty, and the Subtask keeps its previous routing behavior.

The Work Graph wire object does not gain a schema-version field: the Subtask
shape widens the same way `workspaceEffect` and `fileOutputs` did.
