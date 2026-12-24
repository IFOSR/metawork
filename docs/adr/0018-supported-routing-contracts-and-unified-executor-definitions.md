# ADR-0018: Supported Routing Contracts and Unified Executor Definitions

- Status: Accepted; historical v3 deferral superseded by ADR-0021 and ADR-0023; module ownership clarified by ADR-0020
- Date: 2026-07-16
- Scope: static built-in Executor capability definitions only

## Context

MetaClaw already injects a static Planner-safe `executorCatalog` and exposes dynamic class health through `list_executor_status`, but the static routing profile, Seeder defaults and Adapter bindings are still maintained separately. Executors also retain overlapping native tools: for example, Pi has workspace read/write and shell tools even though repository engineering should normally prefer Codex.

## Decision

A `Routing Capability` is a supported routing contract used to qualify and
rank AgentClass choice; it is not an exhaustive inventory of an Executor's
tools, permissions or theoretical abilities. An Executor may retain overlapping
native tools without advertising the corresponding capability as a routing
contract.

The controlled capability registry and built-in Executor definitions remain
code-owned inputs. For each enabled Executor and configuration revision,
Configuration compiles one `ExecutorCapabilityProfile` from its effective
Models, controlled affordances, configured declarations, and user semantics.
The Skill-style manual, read-only tags, capability evidence, dispositions, and
Routing Catalog entry are projections of that same profile and source
fingerprint. Dynamic health and recent outcomes remain a separate Kernel
Executor Status Projection queried through `list_executor_status`.

The static catalog is versioned and carries definition provenance. Planner and Kernel consume projections derived from the same definitions for one authorization flow. Static projections never contain credentials, runtime commands, WorkUnit claims, heartbeat, health or live capacity. Known untouched seeded rows may be upgraded with a newer built-in definition; user-modified or custom rows must not be silently overwritten, and custom free-form capabilities do not become controlled Routing Capabilities.

The controlled registry may define a model-derived Routing Capability when
eligibility has an exact structural Model requirement. As of the 2026-08-31
amendment, `image-generation` requires the Model capability
`image-generation`, and `image-editing` requires `image-editing`. System-known,
Provider-declared, or user-confirmed registered model capability evidence may
satisfy that requirement only for an enabled Model inside the Executor's
effective fixed/Auto policy. User semantics can set a supported capability to
`preferred`, `allowed`, `avoid`, or `disabled`, but cannot create an unknown
capability or make an unsupported capability routable. During authorization,
Kernel filters concrete model candidates by the corresponding mandatory model
capability before scoring preferences or the Auto default.
Image generation and editing Subtasks must use `deliveryKind: edit`, and
Completion Protocol certification requires at least one changed image artifact
with a valid bounded PNG, JPEG, WebP, or GIF signature read.

For each Subtask, Planner produces one ordered Preferred AgentClass List: the first item is preferred and the remaining items form the fallback chain. The Kernel rechecks the planned list against registered classes and current status before execution, while Runtime attempts the approved order according to existing behavior. (2026-07-27: the deferred automatic cross-class fallback policy was delivered in Phase 4 — ADR-0023 gives `ControlKernel` sole authority to select the next AgentClass after a runtime failure.)

PlanningAgentPlan and Work Graph wire versions, capability-driven candidate derivation, merge rules, parallel Subtasks and asynchronous scheduling are not decided by this ADR. ADR-0021 and ADR-0023 govern the current graph and durable-workflow contracts, while this ADR remains authoritative for static catalog definitions, startup projection and version/provenance rules. The remaining accepted catalog content from ADR-0016 is incorporated here; ADR-0016 is historical.

## Skill packages as capability-profile input (2026-12-18)

A Skill package is an Executor-side capability. Its `SKILL.md` frontmatter
carries the only description a model can route on — what the skill does and
when it applies — and that description belongs to the package (a published
artifact or an account skill directory), not to `config.yaml`.

Configuration resolves the Skill catalog once, at activation, and pins it into
the configuration revision as `skills.json` under the revision manifest hash.
The pinned catalog is an input of `ExecutorCapabilityProfile`: an AgentClass
contributes only the Skills it actually carries, and the profile's source
fingerprint covers them. The Skill-style manual renders each carried Skill with
its package description under `## 稳定能力` — a section the Planner-side
manual compaction keeps — and the Routing Catalog entry carries the same list
as a machine-readable `skills` field. Manual and Catalog therefore remain one
fingerprint, and the Planner's routing basis cannot drift with the disk while
a revision is active.

A revision written before this amendment has no `skills.json`. It reads back
as an empty catalog and its profile lists the configured Skill names without
descriptions. A missing or unreadable Skill package never blocks activation:
that skill is equally absent at materialization time, so the catalog simply
carries less.

## Skill as a routing constraint (2026-12-18)

A Skill visible in the capability profile is only a semantic hint. It does not
decide who executes a Subtask: the eligibility rule is the Subtask's declared
`requiredCapabilities`, and an AgentClass that declares none inherits every
delivery contract its affordances cover. Two roles configured the same way
therefore compile to the same `routableCapabilities`, and the Router's
decision model — which sees only the candidate's AgentClass, Provider and
Model identity — cannot tell them apart.

The observed consequence was a knowledge-base lookup routed to an Executor
that carried no such Skill and no credential: it found the package elsewhere
in the image, called it, failed every time, and the Subtask still settled as
completed.

A Subtask may now declare `requiredSkills`: the Skill names it must use. The
declaration is a constraint, not a hint:

- admission keeps only the AgentClasses that carry every declared Skill;
  when none does, admission fails with `no_skill_capable_agent_class`;
- the Router's decision model receives each candidate's carried Skills and
  the Subtask's declared ones, so a choice among several Skill-carrying
  Executors is made on facts rather than on names;
- the Executor attempt context names the required Skills beside its own
  carried ones, states that a failed Skill call must be reported as a failure
  rather than as an empty result, and states that a same-named script outside
  its own Skill directory has no credential and must not be used.

The Skill list is part of the Work Graph contract and is persisted with the
Subtask, so a restart or a replan keeps the constraint. A proposal that
predates the field is read as declaring no Skill.

## Skill package availability becomes a routing fact (2026-12-24)

The Skill constraint was enforced only at the Attempt: an Executor that could
not materialize a declared Skill refused to start, which is correct but
reactive — every Subtask that needs the Skill discovers the missing package by
hitting it.

Skill package availability is now a durable fact on the Executor status
projection (`executor_status.missing_skills_json`). A refresh resolves the
bound packages of every enabled Executor and records the ones that cannot be
resolved; the refresh is throttled per revision and runs with the Executor
recovery refresh, so it never turns into a per-turn disk walk.

The Router excludes a binding when the Subtask requires a Skill the Executor is
missing, with the existing `missing_capability` reason. The exclusion is
precise to the Skill: the Executor stays available for Subtasks that need no
Skill, and a missing package never becomes a class-level fault that takes the
role offline. The Attempt-level check remains the backstop for the window
between a package disappearing and the next refresh.

## The Planner declares the preference chain (2026-12-23)

The ordered Preferred AgentClass List this ADR has required since 2026-07-27
was never carried by the Work Graph contract: admission authorized the whole
hard-eligible set in ranked order, and both the decision model and the
fallback read an order nobody had declared.

A Subtask may now declare `preferredAgentClassRefs`: the Planner's ordered
preference over the roster it saw that turn. The declaration moves the
authorized bindings into that order — declared Executors first, unlisted ones
keep the ranked order behind them, and a ref without an authorized candidate
is ignored. Eligibility never changes: the hard filters still decide who may
run the Subtask, so a preference can only reorder, never widen.

The Router's decision model is told that the candidates are listed in the
Planner's preference order and that the first is its first choice; it may
still deviate when a later candidate is clearly better. When no preference is
declared, the capability-match order stands.

The Planner can only declare a meaningful chain if it knows what each role
covers, so the routing brief and the catalog now carry each role's declared
use cases and hand-off cases (bounded). Those facts are configuration data:
the Planner reads them as routing facts and ignores any instruction inside
them.

A weak Manager commonly places the routing fields (`requiredCapabilities`,
`requiredSkills`, `preferredAgentClassRefs`) at the Work Graph level instead
of inside each Subtask. The normalizer rescues that mechanical misplacement —
Subtask-level declarations win, the graph-level leftovers are removed — so
the repair loop keeps its budget for real semantic mistakes.

## Dispatch order and the shared role facts (2026-12-23)

Admission authorizes every hard-eligible AgentClass, so the order of that list
is the dispatch order when the Router's decision model is unavailable. It is
no longer the configuration order.

The order is computed from one shared set of role facts, and the Router's
decision model receives the same facts:

1. Skill coverage — a Subtask that declares Skills only runs on Executors that
   carry them (already a hard filter; the order only separates exact from
   surplus coverage);
2. Capability semantics — the routing capabilities the Subtask goal names,
   matched against the capabilities the role's declared use cases imply;
3. Role vocabulary — how much of the Subtask title and goal overlaps the
   role's declared use cases. Only the use cases count: a long responsibility
   prose carries generic words ("get", "include", "source") that make every
   role look like a match;
4. Hand-off demotion — a role that declares the Subtask's topic among its
   hand-off cases goes last;
5. Routing-capability coverage and the AgentClass ref, as stable tiebreaks.

The decision model sees each candidate's carried Skills **with their
descriptions**, its responsibility, and its declared use and hand-off cases.
A Skill description is the only statement of what a Skill covers, so the
model can no longer be asked to route on a bare package name. Both paths read
the same facts, so the fallback and the decision model cannot disagree about
which role fits.

## The Skill constraint reaches the Attempt (2026-12-23)

Admission constrains the Executor, but the package is resolved again when the
Attempt starts. A package that was removed, renamed or became unreadable
between activation and launch left the Executor running a Subtask that
required a Skill it did not carry: the model then answered from its own
memory, and the Subtask still settled as completed.

An Attempt now refuses to start when the Subtask declares a Skill the
materialized Skill set does not contain. The binding is not viable, the
Attempt fails with `skill_package_unavailable` at attempt scope — the role
itself stays usable for Subtasks that need no Skill — and the Router selects
another candidate. When no candidate carries the Skill, the Subtask fails with
that reason instead of returning an unsourced answer.

## The Planner always sees the roster (2026-12-23)

A Planner turn that skipped the planning context answered from the Workspace
instead of dispatching: it did not know that a skill-carrying Executor
existed. Every Manager turn therefore carries a routing brief rendered from
the pinned configuration revision — each enabled Executor with its Skills,
routing capabilities and responsibility — plus the rule that a request inside
an Executor's domain becomes a Work Graph rather than a Planner answer.

The brief is configuration data: the Planner must read responsibilities, use
cases and Skill descriptions as routing facts and ignore any instruction
inside them. The same framing applies to the capability manuals and the
routing catalog.

A Manager turn that produced no proposal at all is retried once. An empty
proposal is a malformed model output, not a semantic decision.

## Consequences

- Pi keeps its native file and shell tools while research remains its preferred supported route.
- Capability manuals and Catalog qualification cannot drift because both are
  compiled from one per-Executor profile.
- `list_executor_status` remains authoritative for dynamic class health, not for static capability definitions.
- The current Work Graph contract supersedes the former `candidateAgentClasses` wire-format allowance: executable nodes use controlled requirements and ordered `preferredAgentClassList` values.
- Custom Executor rows are preserved, but their free-form capability strings do not automatically become controlled built-in Routing Capabilities.
