# ADR-0032: Result-First Delivery And Completion Certification

- Status: Accepted
- Date: 2026-08-21
- Scope: Executor result delivery, completion metadata, Result Object persistence, authorized handoff references, and partial-result recovery
- Amends: ADR-0021, ADR-0022
- Governed by: ADR-0020

## Context

The current Completion Protocol treats a model-facing trailer, evidence limits,
handoff budgets, and workspace facts as one blocking gate. A Harness can finish
the business work while MetaWork rejects the response as `contract_blocked`.
That reverses the product boundary: MetaWork should enhance Harness selection,
authorization, coordination, observation, recovery and delivery, not reduce the
capability of the selected Harness.

## Decision

MetaWork evaluates every Executor outcome on three independent axes:

1. `resultDeliverability`: whether a safe user-facing result exists.
2. `completionAuthority`: whether Runtime facts are sufficient to certify the
   Subtask, publish authorized handoffs and release downstream work.
3. `safetyDisposition`: whether the result or workspace violates a security or
   authorization boundary.

A safe business result is delivered even when completion metadata is malformed,
missing or incomplete. Such a result is marked `partial` and `uncertified`;
it cannot move a Subtask to `done` or release downstream dependencies until the
Kernel receives sufficient facts. An uncertified result is not a second routing
system. `ControlKernel` remains the only owner of recovery, retry, replan,
manual acceptance, downstream release and final completion.

Completion Protocol v4 is the active protocol for new attempts. It permits a
body-only response and treats the trailer as certification metadata. Runtime
may deterministically normalize evidence and protocol metadata. If normalization
is not safe, it records `audit_metadata_incomplete` while retaining the business
result. Completed v3 receipts are immutable historical facts and are not
re-executed or dual-read as a new production protocol.

The following are not business-result rejection rules:

- answer length, source count, evidence count, ordinary execution duration;
- normal Executor reasoning depth or legal tool calls;
- marker/trailer presence, metadata shape or metadata frame size;
- one-frame limits of Gateway, JSONL, WebSocket or SQLite.

Physical limits remain valid as infrastructure boundaries. Runtime uses
streaming, immutable objects, chunking, references and `partial/incomplete`
states. It never silently truncates a result or converts a transport limit into
an invalid business result.

File delivery is separate from text delivery. An uncertain workspace delta may
hold file publication and file handoff, but must not suppress an independently
safe text result. Ordinary Workspace and user-space file writes are not unsafe
merely because a Subtask uses `report` delivery. System-control access,
credential exposure, privilege changes, device or Docker control-plane access,
unsafe internal data, and unauthorized ResultReference access remain
fail-closed.

## Result Objects And Handoffs

Runtime persists immutable `ResultObject` records for raw attempt output,
business result and safe delivery projection. Attempt receipts store references
and the structured assessment, not duplicated large bodies. Raw output is
restricted to audit/recovery access and is never exposed through ordinary
Gateway events.

An outgoing dependency receives a Runtime-owned `ResultReference` bound to the
Account, Task, generation, source Subtask, target Subtask and authorized edge.
The downstream Executor receives an edge-scoped summary and read capability;
full content is fetched only through the authorized reference. The model never
chooses internal Subtask identities or edges.

Gateway delivery uses snapshot/chunk/completed events with offset replay and
content-hash verification. Delivery events are presentation facts and cannot
mutate Task, Subtask, handoff or Executor state.

## Kernel Contract

Runtime emits a normalized `execution_result_observed` fact containing Result
Object references, assessment, workspace facts and attempt identity. Kernel
decides the existing completion, recovery, hold or retry action from that fact.
The Gateway may emit `result_delivery_available` before final certification,
with an explicit `uncertified` status, and startup recovery must replay the same
delivery idempotently.

Response-only correction is best-effort metadata repair only. It never changes
the business body, repeats the business task, or becomes a permanent blocking
gate. If correction fails, the result remains deliverable when safe and the
Subtask remains under ordinary Kernel decision/recovery handling.

## Persistence And Migration

The implementation introduces the Result Object and reference persistence
contract in SQLite schema v32, with immutable account-scoped object storage.
The 31-to-32 migration preserves all existing receipts, Kernel ledger entries
and contract-failure events. Historical `contract_blocked` records may be
upgraded idempotently when a safe body can be deterministically extracted; an
upgrade never marks the historical body as certified or blindly re-executes the
Harness.

## Consequences

### 2026-12-23 amendment: a missing completion trailer is repairable

An Executor that delivered a complete answer but forgot the trailing
completion marker left the business result intact and only the platform's
own metadata missing. The trailer is metadata the Runtime owns: it knows the
body, the produced files and whether the Workspace changed. Runtime therefore
appends the missing marker together with a factual evidence report instead of
returning the whole Task to a human for manual acceptance.

The repair is strictly a trailer repair. A response that carries no body, a
report that the Executor already wrote, or any other contract violation is
left untouched — a failed or refused Executor stays failed. The evidence the
Runtime appends states only facts the Runtime holds: the produced file paths
and the delivered body length. It never turns a refusal into a success and
never invents a business conclusion.

### 2026-11-17 clarification: accepted-result delivery integrity

Runtime scratch under the reserved root `.metawork-tmp` and temporary write
paths is excluded by the same rule in Workspace change observation and private
Git sealing. Historical observations are projected through that rule at read
time; immutable receipt/delta bytes are not rewritten. This is not permission to
ignore any business-file change: sealed content hashes and current availability
remain mandatory checks. Missing or changed accepted files fail closed.

Acceptance resolves the user's result decision, not delivery. An unsuccessful
`task_result_continuation` must surface its delivery error and exact identity.
Explicit re-delivery reuses the original acceptance, safe body and outbox item,
with a separate retry operation key; it never re-executes the Executor. Only
current-generation, unsuperseded identities may expose this control. Terminal
Tasks expose no result control. A failed continuation is not silently retried by
every periodic wake.

### 2026-11-17 clarification: internal metadata is not a user decision

User acceptance resolves an actual uncertainty about the requested outcome; it
must not ask the user to approve protocol syntax or fill in Runtime metadata.
Deterministically recoverable omissions are normalized before certification.
Remaining metadata failures retain the existing bounded response-only repair;
normalization does not certify missing evidence, missing deliverables or unknown
Workspace effects. A system fault must not be described as information missing
from the user. Any request for a user decision must explain the unresolved
outcome and the consequence of the offered choice.

In the completion v4 report, omitted `noChangeReason` normalizes to `null`.
Reports do not require this edit-only explanation; edits with observed changes
also do not require one. A zero-change edit still needs a nonempty explanation,
and missing/truncated Workspace observations still fail certification. Explicit
invalid values are not discarded. This normalization neither alters the saved
raw response nor fabricates completion evidence or an explanation.

### 2026-10-21 amendment: exact acceptance and explicit retry

One read-only resolver binds the pending receipt to its safe projection. The
decision Attempt and Result owner Attempt are distinct: a `contract_correction`
receipt may reference its source Attempt's projection only when both receipts
agree on that Result and Task/Subtask/generation/revision. Account, object kind,
completeness and nonempty content are checked independently. Other ownership
combinations fail closed.

`accept_task_result` and `retry_task_attempt` carry the exact Task, generation,
graph revision, Subtask, decision Attempt and Result ID. CLI captures the same
current identity; Web, native TUI and signed Feishu actions consume the shared
TaskView decision. Stale actions reject and refresh. Acceptance revalidates the
workspace delta, safety and publication prerequisites, stages the original safe
body and enters normal publication without executing the business task again.
An identical completed acceptance is idempotent. Explicit retry retains all old
receipts/objects and authorizes a new Attempt; uncertain external effects forbid
retry. A waiting decision blocks its dependants, not independent runnable work.

Public code delivery includes the complete authorized edit delta and deletions.
Only `fileOutputs` matches become downloadable TaskArtifacts; all published code
files have separate durable `public_workspace_files` facts. Updating code cannot
leave a stale downloadable artifact claiming different bytes. Internal paths
and credentials are removed from ordinary text projections, and internal runtime
paths in text delivery files block publication.

### 2026-10-15 amendment: explicit file delivery

The reliability plan's no-unsolicited-documents goal requires a minimal additive
contract: new PlanningAgentPlan v8 / Work Graph v7 proposals must declare each
Subtask's `fileOutputs` array. Empty means inline answer/action receipt or Git
changes without downloadable artifacts. Entries are safe relative filenames or
dedicated directory prefixes ending in `/`; no roots, traversal or globbing.
Planner owns the semantic choice. Artifact-producing dependency sources and
image tasks must declare nonempty outputs. Runtime performs only path matching
and presence checks against the authorized workspace. Every entry must
match an existing regular file, and only matching files become user artifacts and
artifact handoffs. Already-existing requested files need not be rewritten;
explicit directory inspection is bounded to 1,000 entries and fails certification
instead of silently truncating. Missing declared outputs are uncertified delivery facts, not
metadata formatting failures; safe text remains visible. Scratch files do not
become deliverables. Ordinary file tools and Git publication remain available.

Planner and Executor instructions must not turn pure answers/actions or code
changes into extra report documents. `report` describes a result channel, not a
file requirement. Inline action receipts retain completion evidence without an
extra MD/TXT file. This is neither a Runtime semantic classifier nor a blanket
ban on report tasks producing explicitly requested documents.

SQLite schema 50 adds nullable `subtasks.file_outputs_json`. This amendment
explicitly permits absent declarations **only on already-authorized historical
graphs**, preserving their existing workspace-delta delivery and immutable
receipts during recovery. Migration does not invent intent for old plans or
rewrite Kernel ledgers. New proposal validation rejects absent/null declarations;
there is no automatic fallback for new plans. The optional historical TypeScript
field is not a default available to the Planner. Schema 49→50 is transactional,
and fresh databases include the column. These are additive contract fields;
the existing top-level protocol identities remain v8/v7.

Acceptance must include the negative case of an Executor producing an unsolicited
file for a no-file plan, explicit document delivery, missing outputs, path safety,
Git edits without report artifacts, dependency handoffs, and durable delivery
failure/restart without repeating an external action. Live-model checks validate
Planner and Executor adherence separately from deterministic runtime fixtures.

- Users receive safe Harness results instead of losing them to metadata errors.
- Completion certification and downstream release remain auditable and
  fail-closed where they matter.
- Result storage, chunked delivery, migration and retention add implementation
  complexity.
- Existing strict completion tests and contract-blocked behavior must be
  replaced with v4 assessment and result-first tests.

### 2026-10-27 amendment: Executor boundary and Mentor feedback

The selected Executor/Harness owns its internal model turns, tool calls, command
and test failures, code repair, Provider retry and validation loop. Runtime does
not convert the first recoverable tool error into `executor_failed`, and clients
do not ask the user to approve ordinary retries. `executor_failed` is a terminal
Attempt fact only after the Harness has exhausted its own recoverable loop or
reached a non-recoverable boundary.

Runtime verification is an external postcondition boundary. When a service,
Workspace, test or acceptance check fails after an otherwise successful Attempt,
Runtime must classify the observation as a hard boundary, a bounded repair
feedback, or an unresolved fact. Bounded repair feedback is sent through the
existing Kernel continuation/recovery path as a recovery packet for the same
Executor class. The Executor receives the diagnostic and continues repairing;
Runtime then verifies the new result. MetaWork must not add a second Agent Loop
or expose this internal feedback as an acceptance/restart action.

Hard boundaries remain authorization, credential, Workspace containment,
resource ownership and uncertain external side effects. User decisions are
reserved for those boundaries, missing user input and exhausted automatic repair
budget. This amendment clarifies ownership and does not weaken the existing
security and delivery checks.
