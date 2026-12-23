# MetaWork 技术概览

> 2026-11-17 完成回执归一化：省略 noChangeReason 自动按 null 处理，报告与已有实际变更的任务不再为此进入接受/重试。零变更编辑仍须解释，缺少交付物、验收证据或可靠变更观察仍不能认证完成。用户确认应对应结果或选择的不确定性，内部格式细节由系统处理；本轮实现范围见 ADR-0032 和下方实施记录。

> 2026-11-17 本地修复：成果变更采集/旧观察读取与 Git 封存共用 Runtime 临时目录排除规则。接受后的交付失败通过 TaskStateAuthority 显示为 needs_action，保留错误和精确结果身份；重试交付保留原接受记录且不重跑 Executor。DAG 区分待交付与等待接受，校验仍拒绝被修改或缺失的业务文件。现有安装实例未替换，验证边界见[实施记录](../plans/2026-11-17-accepted-result-delivery-fix.md)。

> 2026-11-12 Web 恢复复查：8788 实测修复服务准备与周期恢复竞争导致提前失败、macOS 路径别名误判服务规格导致端口/健康检查丢失、跨任务服务规格更新、重试反馈及无效重试按钮。恢复项校验所属任务和真实幂等诊断；最终服务答复等待平台启动成功后持久化。专项、真实打包 Pi 和 Web 验收边界、全量测试遗留问题见[复查记录](../plans/2026-11-12-web-recovery-review.md)。整体升级验收尚未关闭。

> 2026-11-11 状态一致性续修：黄金、英伟达和天气任务的最终收尾已通过正常恢复流程完成，Executor 未重跑。最终汇总按已认证 contract correction 与 source 身份读取不可变正文；complete_task 恢复不再误报未知外部操作。对话/轨迹共用当前 TaskView，超 64 KiB 的研究进度在查询边界压缩，保留所有子任务状态；历史分页不改变实时卡片。内部上下文引用错误交还 Manager 有界修正。详见[修复与真实验收](../plans/2026-11-11-task-completion-status-consistency-fix.md)。

> 当前状态（2026-11-10，ADR-0055 / Review R-01～R-32）：Kernel inbox、decision/application ledger 与重放已删除；直接准入由提案/结果 owner 承载。Task Runtime facade 保持进程内生命周期职责。Manager strict proposal 已删除 executorBindings/modelSelection，准入保留固定配置中的全部硬资格池；Runtime 的绑定池不等于 Manager 选择。dispatch Router 使用实际 modelId、失败 receipt 与事务内 owner 重读；评估失败或缺失不默认选路。动态资格、失败/恢复链与旧 Span 轨迹仍待收敛。
>
> 本地金额表/服务/API/配置/UI、Codex driver/catalog/发现/Web、容器执行适配器及 TUI facade 已分批删除；配置/backend 为 host-only。官方账号订阅/支付金额和 docker_socket 安全拒绝规则保留。存储为 schema 68；仅保留 67→68 的一次显式就地升级（扩展 repair_pending 约束并重建操作结果表），更旧/未知/异常 schema 写前拒绝；快照以 staging 与排他复制保护已有目标，不自动修改已安装库。Token 新增调用来源及发生/落库时间，Executor 按调用 ID 分账，时间线/额度按 occurredAtUtc；Router 决策模型调用以 `system` 付款方逐调用计量（记录可见、不计入用户 Included）；Memory 引擎的提取/场景/画像调用经 release-owned compat patch 的有界账本与认证 drain 路由逐调用计量（`agentClassRef=memory`，挂在账户级 system Query 上，payer 由抽取 Provider 在固定版本下的所有权决定）。
>
> Web 任务呈现（2026-11-11）：会话里最新 Turn 直接用任务 DAG（`TaskDagPanel` → `WorkGraphDiagram`）展示
> 子任务结构、状态、执行器/模型、当前步骤与耗时，节点点击打开执行详情抽屉；任务执行卡片已删除。同一 Turn
> 只出现一份 DAG（历史 Turn 仍用折叠的 `TurnExecutionRecap`）。轨迹页保留自己的 DAG、Summary、阶段叙述、
> 时间线与事件表，不再重复 Execution Summary 卡片。轨迹事件不携带 status（append-only 无法收尾，进度行与
> 开始标记一律无状态），因此轨迹 UI 无脉冲动画、无状态列。
>
> 最新验证（2026-11-11，继续真实 Admin Web 验收）：根 lint/build 通过；专项 76 文件、518 项通过，包含整个 Web 测试、真实打包 Pi、Memory 进程重启和汇总恢复。此前 10 项 Web 失败已按当前 Token/Pi 契约迁移。网页已跑通三子任务最终 Manager 汇总；旧汇总失败任务重启后成功，Executor 记录仍为 3 条；恢复汇总从原始 Turn 读取用户约束。Memory 已隔离到 8421，真实网页偏好经模型提取为 L1，可搜索/详情/导出，并在新 Conversation 中通过 Manager 引用 L1/L2 版本、物化为 Executor 证据后完成任务。Manager 扩展新增显式只读 MCP 连接，修复仅写 mcp.json 而未暴露上下文工具的断点；身份及配置 pin 由服务端提供。Memory 重启补做待提取 L1，失败不推进游标；确定未启动 Executor 的资料失效走一次有上限的重新规划，不误判 Executor 不可用（自动恢复矩阵仍待扩大）。外部 Router 仍不可达，多候选未验收；完整 maintained-host suite 仍有退休模块测试和未关闭失败，不能宣布整体 PRD 完成。详见 [Planning/Web E2E 报告](../plans/2026-11-11-planning-web-e2e-fix.md)。代码仅本地修改，未提交或推送。用户明确要求后，原 8791 修复版实例已携原有账号、配置、数据库与 Memory 8421 接管 8788；旧 trial16 服务已停止，数据独立备份保留，详见报告末尾迁移记录。

> 当前 Workspace 执行模型（Workspace 内部 Git / Session Worktree 方案）：所有新任务统一在 Conversation 的 Git Worktree 中执行。Worktree 变更封存后进入 Workspace FIFO 合并队列，未产生变更的问答或报告不创建合并项。历史 `in_place` 记录仅用于迁移和恢复读取，新任务不会再选择该模式。

Conversation content authority (2026-11-01, ADR-0054): account SQLite Turn Store
owns original user input and final answer revisions. Planner JSONL is a runtime
copy; read models and Memory consume references. Implementation and validation
are tracked in `docs/plans/2026-11-01-conversation-turn-single-source-design.md`.
Schema 64 uses `conversation_turns`, content-addressed UTF-8 bodies, versioned
answers and a transactional outbox. History/read-model/search are projections;
Planner JSONL is runtime recovery data. Memory uses per-Turn input/answer-hash
receipts, complete chunked L0 writes and verified conversation deletion. A
persistent deletion tombstone fences writers and projection rebuilds; pending
cleanup is retried and exposed as HTTP 202. Legacy public/redacted bytes without
original-input provenance stay unresolved and are not deposited as L0.
Projector version 2 uses authoritative Turn sequence. Verified legacy copies
retain a seven-day rollback window, then undergo hash verification and cleanup;
unresolved conversations retain their migration evidence.


Result recovery (2026-11-04): an uncertified safe result waits for explicit
acceptance or retry after completion correction is exhausted or unavailable.
Both execution and control workflows apply those decisions through the same
identity-checked Runtime boundary; historical implicit accepts are rejected
without effects. Activity cards use the live result identity, and Dashboard
does not recommend generic resume when no continuation target exists.
Control-command replies finish their Turn independently of other background
work; Task activity continues to represent actual execution and cleanup.
The 2026-11-05 follow-up applies historical Turn settlement to WebSocket
baselines/patches as well as HTTP reads, including reconnects and terminal facts
without a new Turn event. Equal-revision terminal corrections cannot be
overwritten by an older running view.
See [incident and validation record](../plans/2026-11-04-result-recovery-deadlock-fix.md).

New Workspace Tasks use `conversation_git` as their sole admission mode. The
Executor receives the Conversation Worktree path, seals changes into the
Workspace private Git repository, and the Workspace merge queue writes the
delivered tree back to the user directory. `in_place` is a legacy storage and
recovery value only; it is never emitted by Planner/Kernel admission for a new
Task.

Web 会话选择（2026-10-30，ADR-0043）：客户端唯一 `currentSessionId` 同时用于内容、输入、操作和当前行样式；会话 activity 独立显示。Server/连接不提供隐式命令目标，发送与取消必须携带精确 ID。启动/重连仅恢复客户端明确选择，无目标时保持空状态；目录分页与服务端 current 通知不抢占选择。删除当前或最近会话遵循同一 activity 检查，非 idle 须先停止；历史 blocked Turn 不构成永久删除禁令。清空历史返回精确删除 ID 和跳过数量。详见[实施方案与验证](../plans/2026-10-30-session-current-state-simplification-design.md)。

Upstream-input recovery (2026-10-17): explicit Resume may continue a settled
`missing_upstream_input` failure only after current binding/evidence support,
published direct inputs, retained workspace and residue checks. Kernel can
supersede the exact startup orphan fence and retire an identity-matched replan
rejected for invalid context refs; real manual blockers and external uncertainty
remain closed. Completed stages and historical facts are preserved. Replan
proposal validation checks exact evidence IDs in the same Planner turn using a
detached host. New evidence IDs hash the full source; existing refs stay stable.
See ADR-0023 and the blocked-upstream recovery implementation record.

Desktop shutdown recovery: explicit installer stop captures the owned launchd
Server before invoking the installed stop CLI, including when the Server already
removed its runtime lock. Activation waits for actual process exit. Cleanup
requires unchanged user/process/job identity and withdrawn lock and endpoint;
holding descriptors after withdrawal is reported and no longer blocks the
forced exit, because a withdrawn Server cannot admit work and SQLite is
crash-safe in WAL mode. Ordinary connection never terminates a healthy job, but
it does reclaim an instance that withdrew its endpoints and never exited (2026-11-04).
The connection promise never covers Pi inventory verification, so a ready client
reconnects immediately. See ADR-0023 and the bounded shutdown implementation
record for local acceptance.

Desktop readiness probes use the shared Gateway protocol version (currently 2),
including reconnecting to the candidate Server during a joint Desktop update.
A healthy published endpoint is reused without entering Server exit recovery.

Explicit file delivery (2026-10-15, ADR-0032): new Planner proposals require
`fileOutputs` per Subtask. Empty arrays request inline answers/action receipts or
Git edits without downloadable documents. Safe relative filenames or dedicated
directory prefixes select file deliveries; every entry must match an existing
regular file. Existing requested files need not be rewritten. Runtime excludes other files from artifacts/handoffs and
retains safe text when required files are missing. Planner and Executor must not
create unsolicited proof reports. SQLite 49→50 adds nullable `file_outputs_json`;
NULL preserves only historical authorizations, while new proposal omission is
rejected. See the reliability technical design's file-delivery closure matrix.

Recovered completion (2026-10-14): current publication order, explicit entitlement
revalidation, evidence-based failed-attempt cleanup, and a final Kernel completion
observation close the recovered-task path. Completed branches are reused; an old
failed Attempt is never rewritten as successful. See the [task blocking and status simplification plan](../plans/2026-10-15-task-execution-reliability-unified-plan.md) and
[ADR-0023](../adr/0023-durable-kernel-workflow-recovery-and-availability.md).

Blocked-task interaction (2026-10-14): Web keeps submission and task queries
available during execution and after blocking. Cancellation eligibility is not
an execution-status signal. The committed Task status and reason drive activity display; explicit
retry uses the existing `/task resume` Gateway command, while live or uncertain
residue continues to hold the Conversation execution slot under ADR-0037.
See [implementation record](../plans/2026-10-14-blocked-task-interaction-fix.md).

Same-Conversation history reuse (2026-10-13, ADR-0038): schema 48 keys execution
evidence by `(task_id, id)`, preserving existing IDs through a transactional
47→48 migration. New and existing Tasks may reuse explicitly selected
interactions from the trusted current session. Admission and preparation share
source checks; preparation repairs missing Task associations on recovered
graphs. Assistant references remain exact-only. Missing/unauthorized sources
and identity conflicts report `context_preparation` before Executor launch,
with recovery still owned by Kernel. Source tests, build and an isolated
incident-database check passed. The local Desktop/Server is now updated to
`0.1.14-internal-evidence-fix-20261013`; real multi-turn acceptance confirms
history reuse, while file delivery still fails because three Pi attempts made
no tool calls or workspace changes yet reached done. That separate execution
and completion-verification problem is addressed in source by the 2026-10-15
reliability implementation; the user's installed release has not been replaced
or revalidated as part of that change.
See [validation and installation status](../plans/2026-10-13-shared-interaction-evidence-fix.md).

Managed Pi and optional tools (2026-10-09): Desktop uses its release-managed Pi
Executor entrypoint, independent of the user's global Pi. Codex paths are
validated and activated through the existing strict-idle settings transaction;
probe and execution use the same resolved entrypoint. Missing external tools
do not roll back program updates. Managed tool repair is release-matched,
serialized with the existing update lock and limited to one automatic attempt.
See the managed-Pi plan for implementation and packaged acceptance status.


Desktop first launch (2026-10-08, ADR-0045) initializes without model credentials:
empty Provider/Model catalogs, disabled editable AgentClass presets, and an
explicitly absent Planner binding. The ordinary Server provides Settings and
browsing; Gateway blocks semantic work until configuration activation enables
Planner and Executors. Internal commit suffixes identify builds, not release
chronology; numeric product downgrade and compatibility checks remain intact.

macOS Desktop uses ephemeral launchd jobs for its updater and Server so Finder
application exit cannot terminate them as subordinate processes. Jobs do not
register login items or automatically restart; the updater's readiness receipt
must precede Desktop exit. Finder/LaunchServices launch, repeated opening and
Server survival are required acceptance paths (ADR-0045).
Internal packaging locally seals the app with `codesign --sign -` and verifies
its resource seal and MetaWork identity. No Apple certificate is needed. An
invalid inherited Electron stub signature causes BTM to unload background jobs;
launchd alone cannot correct that packaging defect or bypass user background policy.

[English Home](../../README.md) | [中文技术总览](technical-overview.zh-CN.md)

MetaWork is the proprietary commercial product represented by this repository.
AnyFusion is a separate open-source upstream; `AnyFusion-Pi` and other retained
AnyFusion names below identify attributed components or compatibility
contracts, not this repository's product identity.

MetaWork is a local AI Task OS for agentic work. It turns natural-language requests into durable, searchable, schedulable, and verifiable tasks that can survive interruptions, recall prior context, plan subtasks, claim executor work units, and deliver artifacts back to the places where people review them.

It is built for teams who need agents to do more than answer the current turn. MetaWork gives long-running AI work a task state machine, memory boundary, Task Runtime control loop, work-unit dispatch runtime, verification loop, local Gateway, Feishu delivery path, and real end-to-end smoke gate.

> Current implementation baseline (2026-10-25): PlanningAgentPlan v9, Work
> Graph v7, Kernel event/snapshot/decision contract v5, Completion Protocol v4,
> and SQLite schema v61 with transactional 31→32→33→34→35→36→37→38→39→40→41→42→43→44→45→46→47→48→49→50→51→52→53→54→55→56→57→58→59→60→61 upgrade support.
> Schema v39/v40 adds the Query usage/billing facts (Query attribution contexts,
> metering spans/observations, immutable price versions, cost entries, per-Query
> bills and lines, the consumption outbox/receipts and bill adjustments) that
> ADR-0042 governs. Server-side observe/shadow billing and read-only projections
> are delivered; external consumption export remains release-gated.

> ADR-0027 through ADR-0030 govern the active revisioned Configuration Control
> Plane, generation-scoped AgentClass/Model/Harness binding, future
> transport-only A2A seam, and signed crash-recoverable native update
> transaction.

The transition is converging on the following ownership path:

```text
Planner proposes -> Work Graph validates -> Durable Task Coordinator persists
and schedules -> Executor/Harness runs its own loop -> Runtime/Host enforces
the selected backend and records facts
```

The capability boundary is deliberately separate from this coordination flow. The
Planner's `workspaceIntent` describes the requested Workspace effect and target
paths for admission and postcondition checks; it does not select the Harness
tools. The Coordinator retains durable graph admission, execution identity,
resource leases, settlement, publication and crash recovery, but does not
translate `read_only` or `run_in_target` into a tool allowlist. Executor/Harness
owns the agent loop, tool registry and capability request. A normal Pi Attempt therefore runs
Pi's complete tool registry — its shell and standard file tools plus every extension the
Executor materialized for that Attempt (web, evidence/ResultReference, pdf) — even when the
Workspace boundary is read-only, and it is never launched with a tool allowlist;
affordances decide only what gets materialized. Only an explicit response-only correction
runs with a reduced tool surface (no tools, no session). See
[ADR-0052](../adr/0052-executor-owned-tool-capabilities-and-kernel-boundary.md).

The target configuration uses one immutable revision per Work Graph generation.
All graph revisions, deferred recovery, decisions, dispatches, attempts and
receipts remain pinned to that revision. Provider/Model health is a
revision-scoped Kernel projection; Runtime and adapters report facts but do not
choose fallback. Permission Profile and Host sandbox semantics remain
code-owned resource/runtime policy, while Harness tool registration and the
internal execution loop remain Executor-owned. The target schema change is one transaction from v30 to
v31, coordinated with signed release verification, Task-admission closure,
dispatch quiescence, database backup, candidate health checks and rollback. A2A
implementation is deferred to a separate roadmap.

## What MetaWork Does

### Task Acceptance, Public Workspace Delivery And Local Services (2026-10-21)

TaskView exposes authorized accept/retry actions to Web/Desktop, the single TUI,
CLI and Feishu. Controls bind the exact Task/Generation/Revision/Subtask/Attempt/
Result tuple. A correction receipt can reference its primary safe projection
only through the validated source receipt; stale or foreign identities reject.
Acceptance rechecks safety and publishes the original result without rerunning
its Executor. Explicit retry retains the original history and rejects uncertain
external-effect replay. Independent backend/API work can continue while UI work
awaits a user decision.

Every Task persists its public Workspace-relative directory at creation. New
projects use a stable title/digest directory; an explicitly selected existing
project subdirectory is updated in place. Runtime records the baseline, detects
external edits, validates every write/delete, and publishes the full code delta.
Downloads still follow only Planner-declared fileOutputs. Non-Git publication is
staged with rollback; Git delivery uses a controlled branch and checked
fast-forward into the user's actual files. The shared public delivery projection
contains Workspace, task directory, relative code files, state and conflicts.
Internal worktrees, private logs and secrets do not enter ordinary responses.

For implement-and-start requests Planner sets task.startServiceAfterPublish.
The command-capable Executor creates this manifest in its project root; Runtime
binds Task ownership, verifies publication, then starts and health-checks the
service from the public directory:

```json
{
  "serviceId": "backend",
  "command": "node",
  "args": ["server.mjs"],
  "environmentReferences": {},
  "host": "127.0.0.1",
  "port": 8080,
  "healthPath": "/health",
  "startupTimeoutMs": 10000,
  "restartPolicy": "explicit"
}
```

Store the manifest as `.metawork-service.json`. Optional `directory` is relative
to the public project. Environment values are resolved from references; HOST
and PORT remain controlled by the specification. Service health gates Task done;
a live HTTP 503 is needs_action. Runtime owns detached process groups, durable
service/operation facts and replay-safe start/stop/restart. Server recovery
reobserves the owned process rather than blindly launching it again. Bounded
follow-up controls do not replan an existing graph:

#### Service identity and the current specification (ADR-0051, 2026-10-27)

Service identity is `(accountId, workspaceId, serviceId)`;
`specificationRevision` hashes the launch contract only (never `taskId`). The
task id stored on a record is provenance and moves to the current Task when that
Task re-launches the same contract. Consequently:

- Every Runtime start/reconcile path resolves the record by composite identity
  (`ManagedLocalServices.findForWorkspace`), and a bare `find(serviceId)` keeps
  refusing an id registered in more than one Workspace.
- A historical `failed`/`stopped` record is diagnosis input. `startRequestedPublishedService`
  always drives the current specification through durable Task coordination instead
  of degrading to `status()`; a live process is observed, a dead one is started.
- A manifest an earlier Task left in an In-place Workspace is accepted only when
  this Workspace already registered the identical launch contract; otherwise it
  remains foreign and is rejected.
- A record from another Workspace is a different service; a different revision
  still needs an explicit Kernel service update authorization.
- `ManagedLocalServices.observe()` returns Runtime-only diagnostics (workspace,
  revision, process identity, exit fact, bounded redacted log tail, last health
  status, agent-repairable flag). They never enter the public `LocalServiceView`.
- When a requested service does not reach health the failure is not the Task
  conclusion. `handleServiceVerificationFailure` records a `repair_pending`
  service operation (real diagnosis + bounded log tail + revision + source
  Attempt) and the producing Subtask is reopened through its only allowed
  outgoing transition (`completed → awaiting_completion`). The Runtime then
  submits a Kernel `dispatch_requested` carrying `attemptKind: 'continuation'`
  and a `metawork:service-repair:v1` payload to the same Executor category. The
  Kernel authorizes at most three rounds (`serviceRepairAttemptsBySubtask` +
  `repairOrdinal`), requiring the reopened `awaiting_decision` node and the
  original binding fingerprint; the runner turns the payload into a recovery
  packet (`failure.kind = 'service'`, command/args/health URL/exit fact/health
  status/log tail) that the model receives in its prompt. Operation keys, trace
  keys and dispatch event ids include the service, revision, source Attempt and
  repair round, so two rounds cannot overwrite each other. After each round the
  Runtime re-verifies the service and binds a repaired launch contract through the
  explicit Kernel `update` authorization. Schema 60 adds `repair_pending` to the
  normalized operation outcomes; Task facts keep such a Task `running` with phase
  `retrying` and the real error visible.

#### Follow-up runs, optional managed-service manifests and execution facts (2026-10-28)

A follow-up operation separates its source from its execution identity:
`sourceTaskId` is the finished Task whose artifacts are referenced, while the
operation/decision/attempt is this round's own identity. A finished Task
conclusion never blocks starting, restarting, previewing or continuing to modify
its delivered Workspace, and Kernel relays the operation instead of refusing it
for a terminal source Task. Kernel keeps only mechanical checks (Workspace
ownership, registration identity, revision, published code).

The manifest was never required for ordinary work: only the managed-service path
(an explicit implement-and-start request, or an explicit service start/update)
needed it, and that path is now optional too.
`ManagedLocalServices.resolveServiceSpecification()` resolves the run target:

1. The Task's delivered artifact paths identify the project directory.
2. A project-local `.metawork-service.json` is the launch contract.
3. Otherwise the recorded contract of that same project is reused.
4. Otherwise the Runtime discovers a launch from `package.json` scripts/main or
   an entry file, recording the evidence.

A Workspace-root manifest is a candidate only when the Task delivered no
runnable project, so an old service file cannot take over a new project's
target. Multiple project candidates are a real ambiguity and are refused with
the candidate list. The launch contract's revision includes
`origin: manifest | discovered`, so adopting a manifest after a discovered start
is an explicit `update` authorization.

A discovered contract declares no port and no health path. The Runtime allocates
a loopback port, passes `HOST`/`PORT` only when the contract declares a port,
and records the process as `running` (alive). `running` is not `healthy` and the
public address is empty rather than invented. Optional `running` state,
`isServiceReadyState()` and the target project view are the only way surfaces
learn that a service has no health check.

An Attempt also owns its process group. The Executor CLI is a group leader, so the
commands, browsers and watchers it starts stay in the group after the leader
exits; settlement reaps them on both the cancellation and the normal-completion
path (SIGTERM, bounded grace, SIGKILL), records bounded residual facts (pid +
executable basename) on the Attempt, and only signals members younger than the
Attempt so a reused group id cannot hit an unrelated process. Long-lived
processes belong to the managed-service path; an Attempt must not leave an
unowned daemon behind. The Workspace source used by a correction or
accepted-result commit is the authorized Workspace binding, never the account-wide
legacy `sourceRoot` (the internal workspace store), which now fails closed with a
specific error.

Completion evidence belongs to the result, not to the newest attempt: an accepted
or certified receipt of the current generation proves a node even after a failed
metadata correction. A system-caused `needs_action` block (`no_authorized_driver`,
`system_anomaly`) that durable facts now disprove is corrected to `succeeded`;
the authority only proposes it for a system reason and the lifecycle port rejects
it while any pending action remains, so a user-facing block is never overridden.

Dispatch facts follow the same rule. `dispatch_items.terminal` now means
only "this dispatch item no longer owns scheduler capacity"; schema 61 adds
`terminal_disposition` (`executed` | `not_started`). A partition/capacity yield
records `not_started` through `AttemptSupervisor` → `markNotStarted()`, leaving
no receipt, Attempt runtime, work unit or duration. `ExecutionProjector` derives
an Attempt's display status and result from the receipt (and disposition), never
from the dispatch status alone, and separates the scheduler attempt window from
the measured execution window (`executionStartedAt`/`executionCompletedAt`).
User-facing status has one vocabulary: only the six Task states are presented as
task status, read from the same durable TaskView/ExecutionTimeline fact on every
surface. Dispatch/Attempt/receipt/Subtask/node/stage states are internal and may
only choose progress text and visual encoding; execution cards carry no per-card
status chip, and a Planner-only Turn names its phase ("已完成规划，未启动执行")
instead of borrowing a Task conclusion. Progress text is settled with its fact: a
terminal Subtask is not narrated as "正在校验…", a yielded Attempt does not claim
the Executor started, a missing timestamp renders no duration (or `尚未执行`), and
a real sub-second execution is `<1s`.

#### Execution boundary and Mentor feedback (2026-10-27)

The execution contract is deliberately one-directional:

```text
Planner → Work Graph → Durable Task Coordinator → Executor/Harness
→ final Attempt result → MetaWork verification and assembly → user delivery
```

The Executor/Harness owns its internal model turns, tool calls, command/test
failures, code repair, Provider retry and validation. MetaWork observes progress
and receives the final Attempt fact; it does not approve individual tool calls,
interrupt the Harness loop or turn the first recoverable error into a Task
failure. `executor_failed` is emitted only after the Harness has ended its own
recoverable loop or reached a non-recoverable boundary.

A stalled tool call belongs to that loop. An extension seeded into every
attempt home (`src/executor/pi-tool-stall`, judged by
`src/executor/tool-stall-core.ts`) samples each in-flight call's output bytes,
its own process group's cumulative CPU time and a workspace fingerprint. Only
when all three stop for 5 minutes does it judge the call stalled; the window is
global, never per-AgentClass, and it is not a task deadline. Because Pi starts
each shell tool call as a detached group, the guard interrupts exactly that
group (SIGTERM, bounded grace, then SIGKILL only while the recorded members are
alive) and rewrites the tool result into an explicit error, so the model picks
another route without the Attempt ending. An unattributable stall is reported
rather than guessed, and the Attempt then stops with a structured failure.
Stall facts travel over an attempt-scoped JSONL channel
(`METACLAW_TOOL_STALL_FACTS`) to the Adapter, which projects each one as a
durable progress fact and trips an Attempt-level fuse after three interruptions,
reporting a failure that names the tool, command, silence and process group so
the user re-runs. No default bash timeout is injected: a call that keeps making
progress is never cut off by elapsed time.

Runtime verification is a supervisory boundary. If a service, test, Workspace
or acceptance postcondition fails after an otherwise successful Attempt, the
default action is to produce bounded Mentor feedback and let Kernel authorize a
continuation/recovery packet for the same Executor class. The Executor then
reads the diagnostic, repairs and validates again. Workspace containment,
authorization, credentials, resource ownership, uncertain external side effects
and missing user input remain hard boundaries. User interaction is reserved for
those cases and for exhausted automatic repair budget; ordinary Workspace work
does not require an acceptance or restart action.

`retry_remaining_work` is internal: after a spent repair budget, a refused repair round
or a failed file delivery, the Runtime retries only the remaining delivery/service work
in a successor Task when reuse is safe (one round per failure line, existing successor
reused, refusal keeps the real conclusion), so no user-facing retry command is
required. Service observation facts belong to a specification revision and keep the last
real HTTP answer of that contract, so a 503 survives into the repair round instead of
being cleared by a later observation of the stopped process.

A terminal Task is historical and never blocks the next request: the
Conversation slot is reconciled before planning, the new explicit request
supersedes the old Task, and its conclusion is left untouched. A follow-up round
gets the real diagnosis deterministically — the Planner's `get_task_context`
projection returns the Task conclusion reason, up to four non-success
normalized operation results and the last failed Attempt's code/summary, and
`SubtaskExecutionContext.previousRound` carries the most recent failed Task of
the same Conversation and Workspace into the Executor prompt ("do not repeat the
same failing command"). In-place delivery state reports file facts only
(`published`/`not_published`); a pending result decision is a Task-level action,
not a delivery gate, and `/task retry` is an explicit secondary recovery.

Each authorized Attempt also records one **Run Contract projection**
(`src/execution/run-contract.ts`) in its diagnostics: Workspace, working
directory, target paths, access mode, objective, acceptance, `fileOutputs`,
service intent, configuration revision and binding fingerprint. It is a bounded
input/diagnostics view of already-authorized facts; it is not a scheduling
authority and it carries no turn, retry or repair loop.


See the [current slash-command reference](commands.md) for result controls, managed-service commands, and shared Desktop/Web completion.

Schema 51 adds immutable public directory/baseline and service intent fields,
`public_workspace_files`, managed service records and service-operation journal;
50→51 upgrades transactionally. See the [implementation and acceptance evidence](../tech-debt/task-acceptance-and-local-service-findings.md).


### Navigation And Observation Status (2026-10-03)

The current source schema is 56. Version 52 belongs to `main` (the six-state
Task projection); this branch upgrades 51 → 52 (branch bridge) → 53 → 54 → 55 → 56
and refuses a schema-52 database that does not carry main's six-state base. Web and the single native TUI browse indexed metadata
and a bounded Conversation read model, independently of execution attachment.
A baseline contains at most 20 recent Turn summaries within 256 KiB; long
bodies, history pages, trace, Task details and billing load separately. An
explicit observation follows the committed projection epoch/revision and resets
when its bounded tail cannot resume. Ordinary navigation never folds the audit.
The Conversation tab retains the existing Planning/Execution cards, report links
and fee cards. Mounted Turns automatically fetch these resources independently;
body ranges are assembled into complete Markdown without an extra read-more
button. Recent card progress uses an indexed trace suffix. Running cards refresh
every second, settled cards every five seconds for late publication/billing, with
immediate refresh on Turn updates. Turn count and warm resource caches remain
bounded; a single complete body has no fixed DOM-size bound.
Workspace directory cursors retain their revision guards; historical Turn pages
retain stable insertion order. Same-Account Web/TUI/Feishu have equal business
permissions regardless of which surface originated the Task (ADR-0043).

`createAccountEventJournal` selects the immutable-segment journal with bounded
background maintenance. A maintenance tick is a bounded sweep over the indexed
streams: it sleeps on its idle interval (1s) when a complete sweep performed no
durable work, stays on its active interval (25ms) while a stream reports
`didWork` or an unfinished batch, yields to the event loop after a bounded
stream/byte budget, and backs off a damaged stream individually so it cannot
starve healthy ones. Each pass reports `{done, didWork}` because "this batch is
converged" cannot distinguish the batch that finished the work from an idle
pass. Repeated failures are rate-limited per Conversation; the first occurrence,
a periodic bounded repeat, and recovery are logged with Account, Conversation,
stage and stack. Legacy SQLite Turn parsing runs in a worker with a
128 MiB old-generation limit and a ten-second deadline. It reuses the canonical
projector and notification hooks. Write transactions, including application
outer transactions, use `BEGIN IMMEDIATE` so concurrent worker commits cannot
invalidate a read snapshot that a writer later attempts to upgrade. Read-only
baselines/pages retain deferred snapshot transactions. Legacy file import is
still maintenance work and can parse an aggregate on the Server; its first
migration cost is separate from indexed navigation performance.

Periodic task-state reconciliation belongs to a running Server: it runs once
when the Server branch acquires `runtime.lock` and then every minute. `help`,
`server status`, `server doctor` and admin commands never enter that writable
repair path from a status read. Background passes print only what they changed;
a retained Conversation slot is printed when it appears, when its Task or
residue changes, on a bounded heartbeat, and when it is released. An explicit
`metawork maintenance reconcile-tasks` still prints the full report.

Historical Task association uses the Account/Conversation/Turn trace index;
ambiguous association remains fail-closed. Task activity uses indexed witnesses
and the canonical TaskView projection. Native update checkpoints retain the
immutable segment bodies required by the database. Schema 43 introduced the
navigation read models; schema 44 introduced indexed command admissions with
atomic legacy receipt import. Both were previously installed on the normal
account; this is historical evidence, not evidence of a schema-47 deployment.

Schema-47 production browser, isolated installed Server/TUI identity, multi-client
adapter matrix and native tests have passed locally. Implementation is uncommitted
and unpushed pending user acceptance. The normal installation has not been
replaced; Docker and external Feishu delivery acceptance remain open. Commands,
measured budgets, performance and limitations are in the
[implementation record](../plans/2026-10-02-frontend-observation-implementation.md).

The native TUI Dashboard now shows Workspace task summaries (execution, queue,
waiting, executing, needs_action and finished TaskView states). F6 focuses the list, arrows select,
Enter opens the Task's original Turn, and Esc returns to the editor. Wide terminals
also support clicking; compact terminals use the same list in an overlay. The left
pane retains execution details and Turn billing. Activity reads refresh the loaded
directory at no more than two background requests per second; selected observation
updates apply immediately. Counts cover loaded pages and further pages have explicit
entries. The Gateway `locate` resource reuses the authorized Task-to-Turn index.
See [implementation and validation](../plans/2026-10-03-tui-workspace-task-dashboard.md).

### Product Capabilities

- Keeps one durable Task conclusion: queued, running, needs_action, succeeded, failed, or cancelled. Archiving is metadata.
- Restores interrupted work with resume context instead of restarting from scratch.
- Enforces one active or cleaning-up top-level Task per Conversation through durable Conversation slots, while one AccountRuntime schedules Tasks from different Conversations concurrently and Phase 6 authorizes deterministic batches of isolated child attempts.
- Keeps every control decision inside the Task Runtime control loop: the Planner only proposes, the Runtime applies each authorized operation immediately against owner facts, and an interrupted application leaves exactly one explicit `task_recovery_items` row instead of a decision ledger.
- Exposes historical tasks through a local SQLite FTS index that the PlanningAgent queries explicitly.
- Plans complex work as explicit subtasks with acceptance criteria and aggregation rules.
- Plans work as a task-owned capability-handoff graph, authorizes a complete ordered canonical AgentClass list per subtask, and lets idle executor work units claim ready subtasks.
- Validates every Subtask through Completion Protocol v4, persists immutable Result Objects and direct-edge references, and separates safe result delivery from completion certification.
- Binds each Conversation to one persisted AnyFusion-Pi Planner session; MetaWork-owned runtime facts and projected memory candidates may cross only bounded read-only Planner query contracts and are not replayed as conversation history.
- Captures generated files as task artifacts.
- Sends Feishu chat replies, file artifacts, and Markdown preview links through the backend delivery layer.
- Provides a local Gateway so multiple terminals can connect to one MetaWork runtime.
- Uses the nested `planner/AnyFusion-Pi` fork as the default local Planner conversation surface, with an isolated process/dependency tree and MetaWork-managed provider/model configuration in both native and optional container runtimes.
- Runs the single MetaWork TUI (`modes/metawork-tui` in the vendored AnyFusion-Pi fork) as an independent Gateway-only client: multi-Turn conversation projection, Pi editor/theme/components, Task Dashboard, projection-cursor recovery and bounded resource reads, reconnect, versioned slash/permission/cancel commands and the read-only `complete_command`/`get_task_view` queries (ADR-0041), with no local semantic runtime. The former simplified client mode and the Ink UI are deleted under ADR-0041.
- Ships with `npm run smoke:metawork`, whose default gate verifies two-turn memory in one persisted AnyFusion-Pi Planner session; artifact scenarios remain available explicitly.

## Core Architecture

Explicit Resume recognizes incomplete model streams (`model_response_incomplete`)
without treating them as successful results or enabling automatic unknown retries.
The Kernel still authorizes recovery and checks external-effect safety, including
blocked nodes with no runnable frontier. Gateway command results retain the actual
authorization or refusal explanation alongside explicitly uncertified partial output.
See the [September 24 recovery repair](../plans/2026-09-24-incomplete-response-resume-fix.md).

The September 20 TUI review fixes isolate CLI mode dispatch from
`main-runtime.ts`, connect Workspace/Conversation navigation and Task snapshot
queries, and render existing routing/Attempt facts. History selection and
PgUp/PgDn use a bounded terminal viewport. Permission controls refresh the
authoritative Task view before submitting a decision; receipt acceptance alone
does not resolve a permission. These fixes do not change the Gateway v2 wire
contract or Web/Feishu production handlers.

MetaWork is task-oriented rather than session-only. A normal agent session answers the current turn. MetaWork decides whether an input should stay as a lightweight conversation, control an existing task, or become durable work that can be scheduled, blocked, resumed, searched, verified, delivered, and audited.

### Unified Multi-Client Architecture

ADR-0031, accepted on August 18, 2026, defines the Server architecture and is
now delivered as of August 19, 2026. TUI, Web conversation and Feishu use
one versioned Gateway command/event plane. Authenticated clients for the same
Account share one `AccountRuntime` containing configuration, memory, Task,
Kernel, Executor and recovery services, while each Conversation retains an
independent stable Planner session, serialized input mailbox, trace and
presentation stream.

The active cardinality is:

```text
ServerProcess -> RuntimeRegistry -> AccountRuntime
  -> WorkspaceDirectory -> Workspace
    -> ConversationRegistry references -> ConversationSession -> ClientConnection
```

ADR-0034, accepted on August 26, 2026, fixes the process lifecycle around that
domain model. `metawork server start` is the only Runtime-owning startup path
and remains alive independently of all Clients. Bare `metawork` launches only
the TUI Client, `metawork web` only opens the existing Server-owned loopback
Web origin, and configured Feishu connectivity is owned by Server. Server
startup is Workspace-neutral. Existing Conversations restore their immutable
Workspace binding. Local TUI/Web cwd is an untrusted Workspace selection hint.
`/workspace /absolute/path` selects the Client Workspace and never reparents an
existing Conversation; metadata selection restores the Conversation binding without execution attachment.

Runtime-wide TaskControlWorkflow, execution and startup recovery are constructed once
per AccountRuntime. One account Kernel coordinator owns durable
decision/application draining. Each Conversation has one durable top-level Task
execution slot; different Conversations may execute in parallel and later
same-Conversation Tasks queue. Accounts use separate data roots and SQLite databases; the
current installation is activated as `local-default`.

ADR-0043 supersedes origin-exclusive live delivery. Same-Account Web, native TUI
and Feishu use shared, explicit Conversation observations and equal command
rights. Metadata selection, bounded baseline/tail, independent detail ranges,
Task activity and pending approvals are independent of execution attachment.
Web stores entities per Conversation and renders a bounded virtual window;
full-history search uses the safe content index and can locate older Turns.
Native follows the same read protocol. Feishu uses resource queries and durable
notification routes with destination-bound signed actions. Notifications retain
their captured chat/thread when another client browses or controls the Task.
`cancel_task` adds generation-fenced background control; `cancel_turn` is unchanged.
Permission acceptance and application are durable, separate facts.
Schema 47 is implemented locally; validation evidence and remaining deployment
gates are recorded in the observation implementation plan.

The production composition below is the executable baseline.
See [ADR-0031](../adr/0031-account-runtime-and-unified-client-gateway.md), the
[approved design](../plans/2026-08-18-account-runtime-unified-gateway-design.md),
and the [implementation plan](../plans/2026-08-18-account-runtime-unified-gateway-implementation-plan.md).

```mermaid
flowchart LR
  User[User] --> Surfaces[Client surfaces<br/>TUI, CLI, Web, Feishu]
  Surfaces --> Gateway[ClientGateway<br/>versioned command/event plane]
  Gateway --> Conversation[ConversationSession<br/>mailbox and presentation]
  Conversation --> Account[AccountRuntime<br/>shared runtime owner]
  Conversation --> MemoryRecall[Server-projected memory recall<br/>bounded candidates, no engine credential]
  Conversation --> Planning[Planner Work Unit<br/>PlanningAgent]
  Planning --> Plan[PlanningAgentPlan v9<br/>workspace intent, target, risk,<br/>v7 graph or authorization resolution]
  Plan --> Event[Plan / Work Graph proposal]
  Event --> Loop[Durable Task Coordinator<br/>admit graph, claims, facts, recovery]
  Loop --> Policy[ControlLoopPolicy<br/>Task Runtime owned]
  Kernel --> Decision{Coordination command}
  Decision --> Runtime[Runtime handlers]
  Runtime --> Observation[Normalized KernelEvent]
  Observation --> Loop

  Runtime --> GraphRuntime[WorkGraphRuntimeService<br/>apply authorized work graph]
  GraphRuntime --> Graph[Work Graph<br/>persisted Subtasks]
  Graph --> Frontier[Runnable frontier<br/>dependency and publication facts]
  Frontier --> Batch[Kernel dispatch_batch<br/>durable child items]
  Batch --> Supervisor[AttemptSupervisor<br/>up to four attempts]
  Supervisor --> Attempt[SubtaskAttemptRunner<br/>one attempt, one WorkUnit]
  Attempt --> Context[SubtaskExecutionContext<br/>direct handoffs and selected evidence]
  Context --> Executors[ExecutionRuntime<br/>authorized In-place Executor process]
  Executors --> Verify[Completion Protocol v4<br/>result-first assessment,<br/>authoritative workspace delta]
  Verify --> Delivery[Workspace delivery and UI<br/>TUI progress, Feishu, files, preview links]
  Delivery --> User

  Account <--> Store[(Account SQLite<br/>tasks, subtasks, agent classes,<br/>work units, events, memory)]
  Loop --> Recovery[(task_recovery_items)]
  Graph <--> Store
  Attempt <--> Store
```

Every natural-language input becomes a Work Graph proposal; deterministic commands become versioned application events; attempts return capacity, structured outcome, Workspace change, capability, partition, execution-backend or contract facts. The Durable Task Coordinator validates graph identity, derives deterministic dispatch batches from the runnable frontier and persists recovery/publication facts. Executor/Harness owns tool retry and repair; Runtime/Host owns capability enforcement. No Planner field or Kernel command changes the Executor tool registry.

The AnyFusion-Pi `PlanningAgent` uses a dedicated process runner rather than an Executor adapter. One Conversation maps to one persisted Pi session file. Semantic turns launch the Planner with `--mode rpc`, exchange JSONL over stdin/stdout, and serialize writers per Conversation so only one process writes that file at a time. The interactive Pi process is separate: it is launched with `--gateway-socket` and `--conversation-id`, creates no local model/tool/session runtime, and submits raw user commands to the Server Gateway. The fork owns dialogue history for server-side Planner RPC, a small stable system prompt and exactly one fixed `metaclaw-planner/SKILL.md`; MetaWork does not rebuild history from SQLite interactions. Dynamic facts are queried through exactly seven read-only MetaWork MCP tools: `search_tasks`, `get_task_context`, `get_current_session_context`, `get_planning_context`, `get_runtime_state`, `list_executor_status` and `get_executor_diagnostics`. Semantic RPC mode exposes no Pi-native repository readers, preventing source inspection from being used to reverse-engineer Runtime or Kernel semantics. The interactive client-only TUI may retain read-only `read`, `grep`, `find` and `ls` for workspace questions; `bash`, `edit` and `write` remain disabled in every mode. Provider/model selection, external Skills/extensions/MCP configuration, prompt templates, installation and updates are fixed or disabled by MetaWork. Every semantic turn uses the restricted native `submit_planning_proposal({ plan })` tool. Runtime identity is injected outside the model, rejection is structured feedback in the current ReAct turn, and proposal-host transport uncertainty remains distinct from MCP unavailability. A missing fixed MCP tool fails startup; mid-turn MCP loss locks proposal submission and aborts that loop. There is no assistant-text proposal parser, proposal-specific retry count, repair prompt or outer validation loop.

Planner continuity follows one explicit Context Bridge contract:

```text
Pi session history + current user input
  -> Planner understands natural references and chooses contextRefs
  -> MetaWork Context Bridge supplies bounded facts
  -> Task Runtime validates Artifact identity, ownership, status and hash
  -> Runtime materializes selected files into attempt-local inputs
  -> Executor consumes only the current Subtask and materialized inputs
```

The existing `get_current_session_context` projection includes bounded
interactions, Tasks, Executor results and same-Conversation Artifact facts.
It is a fact directory, not a semantic searcher or a second router. Historical
images, reports, HTML and text use `ContextRef.kind = "artifact"`; the older
`task_resource` kind remains limited to current Task resources. Context Bridge
never returns private published paths, absolute Workspace paths or credentials.
Published Artifact facts are marked available only when their source is a
regular file and its content hash still matches the durable record.

Current-Turn uploads use an opaque `attachment` ContextRef rather than being
converted into Planner text. The Gateway exposes only attachment ID, name,
MIME, size and availability to Planner; bytes, base64, extracted text and
private storage paths do not cross the Planner RPC boundary. MetaWork validates
the Account/Conversation/Workspace binding and SHA-256 again at attempt start,
then materializes the original file under the attempt-local `inputs/`
directory. Web click, drop and clipboard-file paste share the same upload
path; ordinary text paste remains textarea input.

Historical artifacts and attachments include a prompt `readPath` relative to
the Executor working directory, such as `../inputs/input-01.pptx`. The input
directory is separate from the output working directory. Missing selected
files are reported; the Executor must not search the disk or other Tasks to
guess replacements. Container prompts use container-relative paths.

Document parsing is Executor-owned. The default engineering Executor
advertises the `document-processing` Routing Capability and processes
materialized originals with its own base model and tools; MetaWork ships no
document parser. Upload availability and document
processing capability remain separate contracts.

Semantic RPC does not expose Web reconnaissance tools. `direct_reply` was removed
from the plan contract (2026-11-10) with no compatibility path: every semantic
proposal is `clarification`, `task_control`, `plan_work_graph`,
`authorization_resolution` or `no_action`, so substantive requests (including
domain Q&A, methodology/analytical frameworks, research, writing and
deliverables) must be routed to an Executor through `plan_work_graph`. Every
`no_action` proposal must declare a closed `noActionCategory`
(`social_or_greeting`, `preference_or_context_ack`, `metawork_meta_help`, or
`explicit_no_work`), with no broad Q&A or `other` bucket, and admission records
the category and reason durably. Real-time/source-dependent facts,
supplied URLs and public research requests are routed to an AgentClass covering
`current-web-research`; the Executor performs final Web retrieval and receives
the bounded current user input through `contextRefs`. Shell execution,
unavailable Workspace inspection, file/Git/storage mutation, authenticated
external actions, other side effects, durable progress, monitoring, artifacts
and downstream handoffs require `plan_work_graph` and the Kernel-authorized
Executor path. This is Planner-owned semantic routing, not a Session/Kernel
keyword router.

Skill-aware routing makes the same decision a hard contract where a skill
package exists. A Subtask may declare `requiredSkills`, the skill packages its
Executor must carry; candidate resolution then keeps only the Executor
AgentClasses that carry every declared skill, and a skill name no enabled
Executor carries fails the proposal instead of dispatching. A Subtask without
declared skills is unconstrained and is ordered by the Executor whose declared
use cases match the goal: skill coverage first, then the routing capabilities
the goal and the role's use cases imply, then the role's own hand-off cases.
The Router sees each candidate's skills and responsibility, so its decision
model can prefer the skill-capable Executor over a generic one; when the
decision model is unavailable, the same ordering decides the fallback binding.
Every Planner turn also carries a routing brief rendered from the pinned
configuration revision — each enabled Executor with its skills, routing
capabilities and responsibility — so the Planner can name a skill and a role
without fetching the roster first.

Planner provider/model activation is revision-pinned at the process boundary.
The supervisor selects `generated/agent-runtime/<configurationRevision>/planner`
before legacy home variables, injects the selected Provider credential from
SecretStore after any legacy env-file overlay, and issues an RPC `get_state`
before the prompt. A persisted session may retain conversation history across a
configuration change, but if Pi restores a provider/model different from the
authorized Planner binding, the supervisor terminates the process before any
user prompt reaches a model. Native launchers therefore do not set a static
Planner home or runtime provider env file.

Repository readers may inspect user-requested workspace content, but they may
not be used to reverse-engineer MetaClaw Runtime, Kernel, validation, recovery,
scheduling or Executor semantics. Those facts remain MCP/schema-authoritative.
The supervisor also enforces a convergence budget of eight processing cycles
and twelve non-proposal tool calls. Exceeding either budget without submitting
a proposal produces a typed fail-closed terminal result, distinct from
`transport_uncertain`; no fallback proposal, Task, Kernel event or Executor
attempt is created, and the user is asked to retry or narrow the request.

Task-control proposals also require explicit current-turn user intent. Topic
overlap, a blocked or parked Task, and single-active-Task admission pressure do
not authorize implicit resume, recovery, clearing, cancellation or repurposing;
Planner asks one clarification when that conflict prevents newly requested
schedulable work.

Each enabled Executor AgentClass has one independent revision-scoped capability
profile. Configuration compiles the profile from its effective ModelPolicy,
Model capability evidence, controlled Executor affordances, configured
declarations, persisted user semantics, and the revision-pinned Skill catalog.
The profile emits
`executors/<agentClassRef>/CAPABILITY.md`, read-only tags, capability evidence,
routable capabilities, dispositions, and the Routing Catalog entry with one
source fingerprint. The final manual is Planner's authoritative semantic
routing profile; the Catalog is its machine-readable validation projection.
The Skill catalog is resolved once at activation and stored with the revision
as `skills.json`, so a carried Skill's description — the only text a model can
route on — reaches Planner without drifting with the disk; the manual renders
each carried Skill under `## 稳定能力`, and the Catalog entry carries the same
list as a machine-readable `skills` field.
User semantics override conflicting generated positioning and preferences, but
cannot create unknown capabilities or make unsupported intent routable.
Generated manuals are preserved in full. As of 2026-10-10, neither the former
24,000-byte single-manual limit nor the 60,000-byte aggregate Planner projection
limit rejects valid configuration; longer Chinese/model evidence therefore does
not block activation or the next planning-context read. This is separate from
the configured model's actual context-window capacity.

Skills are materialized into the Attempt's Harness home, so the Executor
attempt context names the Skills that Attempt actually carries, with each
package description, and states that a Skill covering the facts the Subtask
needs decides how those facts are obtained: the original source comes from
that Skill, and a Workspace copy, cached file or public page is only a
supplement. A Subtask goal naming a file or a source does not make that source
authoritative — Planner owns which work is done and which deliverable is
produced, while how the Executor obtains the facts behind it is Executor-owned.

A Subtask may also declare the Skills it must use (`requiredSkills`). The
declaration is mechanical, not advisory: admission keeps only the AgentClasses
that carry every declared Skill and fails with `no_skill_capable_agent_class`
when none does, so a knowledge-base lookup can no longer land on an Executor
that carries neither the Skill nor its credential. The Router's decision model
receives each candidate's carried Skills and the Subtask's declared ones, and
the Executor attempt context repeats the declaration next to the Skills it
actually has — a failed Skill call must be reported as a failure rather than as
an empty result, and a same-named script outside the Executor Skill directory
has no credential and must not be used.

Optional model-assisted normalization receives the selected Executor's current
manual and model facts directly, exposes only
`submit_executor_manual_proposal`, starts no Planner MCP extension, and uses a
bounded configuration timeout. Timeout, model unavailability, missing tool
submission, and invalid semantic assertions produce a successful
`source-preserved` preview, preserve the source text, and still recompile model
evidence. This fallback is a successful preview, not activation approval:
every changed semantic payload requires a server-issued receipt bound to the
exact source and assertions. Clearing existing guidance is normalized
deterministically without invoking the Planner model; changed non-empty guidance
remains blocked when semantic normalization fails. Adding or
removing effective Models therefore adds or removes actual Routing Capability
qualification in the same candidate profile. The profile
cannot widen permissions, authorize an unconfigured Model, alter dynamic
health, or bypass Kernel binding validation. Provider secrets, URLs and
commands are excluded.

MetaWork routes work-like requests through an Executor Work Graph instead of
delivering Planner text as task completion; the `direct_reply` action and its
`response.directReply` payload no longer exist in the contract.

The local AnyFusion-Pi TUI and the non-interactive PlanningAgent runner use the same vendored application but have different trusted roles. The TUI is a client-only process connected to the versioned Unix Gateway protocol. It renders bounded Conversation baselines/changes, activity, pending permissions and explicitly loaded resources; raw input, slash commands, permission decisions and cancellation requests enter `ClientGateway`. The controlled RPC runner alone connects to `PlannerHostBridge` for proposal submission. `ConversationSession` reruns `PlanningAgentPlanSchema` and `validatePlanningAgentPlan()` before the `plan_proposed → TaskControlWorkflow → ControlLoopPolicy` path. Persisted proposal submissions provide replay, rejected-revision, accepted-turn-lock and conflict semantics without duplicating control events. Neither client mode nor the bridge can write the database or directly call Kernel, scheduling, Execution or Executor APIs.

Executor health recovery is event-driven. `ExecutorRecoveryRefreshService`
inspects only enabled AgentClasses whose persisted class health is already
`error`, coalesces concurrent checks per class, applies a 30-second probe
timeout, and records bounded redacted recovery evidence separately from attempt
history. A successful structured probe may perform only `error -> healthy`;
`disabled` remains an administrative lock, and healthy/unverified classes are
not polled for new faults. Session startup, planning cycles, Task
resume/recovery, Executor configuration changes, and
`/executor refresh [name|all]` are the supported triggers.

Planning and recovery refresh begin concurrently, but Kernel admission waits for
both. If a preferred/eligible class recovered, the Planner may revise the
proposal once in the same persisted AnyFusion-Pi Planner session. If an existing Task still has no
usable eligible class, Kernel persists the exact proposal as
`waiting_for_availability` and blocks the Task with a structured availability
fact. A later `executor_recovered` event re-admits that proposal and moves the
Task to `ready` without another Planner call or immediate dispatch.

### Legacy Direct Reply Compatibility

```mermaid
flowchart LR
  Historical[Historical direct_reply record] --> Replay[Audit or replay]
  Current[New semantic Planner proposal] --> Reject[Reject at session ingress]
  Slash[Slash command] --> Shell[Application-Shell command path]
```

New semantic Planner turns do not complete work through `direct_reply`.
Historical records remain readable for audit/replay, and slash-prefixed system
commands continue through the Application-Shell path. Work-like requests use
the Durable Task path below.

### Durable Task Path

```mermaid
flowchart LR
  Input[User asks MetaWork to do work] --> Planning[PlanningAgent]
  Planning --> Proposal[PlanningAgentPlan<br/>WorkGraphProposal]
  Proposal --> Policy[ControlLoopPolicy<br/>authorize or reject]
  Kernel --> Decision[authorize_task_plan]
  Decision --> Apply[TaskControlWorkflow idempotent apply]
  Apply --> Task[TaskRuntimeService<br/>create or bind task]
  Task --> WorkGraphRuntime[WorkGraphRuntimeService<br/>apply authorized graph]
  WorkGraphRuntime --> WorkGraph[Work Graph<br/>persist Subtasks]
  WorkGraph --> Ready[Runnable frontier<br/>published direct dependencies]
  Ready --> Batch[dispatch_batch<br/>durable attempt items]
  Batch --> Attempt[Attempt supervisor<br/>claim and run independently]
  Attempt --> Run[ExecutionRuntime<br/>authorized Conversation Worktree execution]
  Run --> Verify[Completion Protocol v4<br/>result objects, delta and receipt]
  Verify --> Done{Workspace result sealed?}
  Done -->|yes| Result[Atomically record result,<br/>handoffs, live files and done]
  Done -->|uncertain| Repair[Kernel-authorized recovery]
```

This is the Task OS path. It is where task state, resume context, policy authorization, subtask state, work-unit leases, artifact capture, verification and direct Workspace delivery matter. ADR-0037 permits independent top-level Tasks from different Conversations to run concurrently, while independent Subtasks inside each Task retain their existing concurrency.

ADR-0037 replaces the account-wide single-active rule with one durable execution slot per Conversation. Same-Conversation Tasks are persistently queued; different Conversations are selected by the account-scoped Kernel scheduler using configured capacity, priority, aging and fairness. Clarifications and non-executing domain commands remain available; new semantic Planner turns do not complete through `direct_reply`. Both natural-language and deterministic execution entrypoints cross the Task Runtime control seam; there is no `TaskAdmissionGate` shortcut.

### Feishu And Progress Path

```mermaid
flowchart LR
  Feishu[Feishu event] --> Handler[Feishu message handler]
  Handler --> Adapter[Feishu Gateway adapter]
  Adapter --> Gateway[ClientGateway]
  Gateway --> Conversation[ConversationSession]
  Conversation --> Progress[Gateway trace events<br/>MetaWork milestones vs Executor milestones]
  Progress --> Cards[Feishu progress cards]
  Conversation --> Final[Final Gateway event]
  Final --> Reply[Final reply cards or post fallback]
  Reply --> Files[Artifact upload and Markdown preview links]
```

Feishu progress is intentionally split into MetaWork milestones and concrete executor milestones. Users can see when MetaWork is planning, recalling context, scheduling, claiming a work unit, or waiting for the actual executor.

The conversation/task boundary matters:

- Conversation: preserve dialogue continuity and handle non-executing state transitions without claiming Executor work. Historical direct replies remain audit facts for compatibility, not a production completion path and not replayed into later prompts.
- Task control: inspect or change existing task state. Good for "what is running?", "resume that task", or "clear blocked tasks".
- Durable task: create or continue work that needs execution, persistence, artifacts, recovery, scheduling, or later retrieval.

New semantic turns reject `direct_reply` at proposal ingress. Work-like requests are routed through a focused Work Graph and completed by the Kernel-authorized Executor; slash-prefixed system commands remain on the Application-Shell path. Historical `direct_reply` facts can still be read for audit and replay without being re-executed or rewritten.

The Task OS upgrade described in [MetaWork Task OS Architecture And Strategy Upgrade](../archive/plans/2026-06-14-metaclaw-task-os-architecture-strategy-upgrade.md) is reflected in the codebase: deterministic task search indexing, PlanningAgent work graph proposals, Task Runtime authorization, persisted subtasks, work-unit claiming, aggregation, and verification are implemented and covered by targeted tests. Broad Executor Discovery, remote registries and elastic work-unit spawn remain outside the current implementation. Multi-client Gateway convergence under ADR-0031 has been delivered: Web, Feishu and the native TUI route through the unified Gateway and share one AccountRuntime.

Important runtime boundary: there is no second strategy/orchestration loop
beside the active PlanningAgent → Task Runtime control loop chain. Work Graph
frontier derivation is pure structure; retry, fallback, replan, permission,
availability, and recovery remain explicit Kernel policy.

## Current Executors

MetaWork ships two canonical Executor AgentClasses. The default Runtime
executes them as child processes in the authorized Conversation Workspace or a
Runtime-owned read-only scratch directory. The Docker attempt backend remains
available explicitly for compatibility:

| Executor | Command | Best For | Install Requirement |
| --- | --- | --- | --- |
| Codex CLI | `codex` | Repository edits, tests, deterministic implementation, code review with patches | Native install reuses the existing command without changing its installation or personal home |
| Pi Agent | `pi` | Research tasks, report generation, multi-step synthesis, agentic CLI workflows, image generation and editing when an authorized image model is selected | Native install reuses the existing command without changing its installation or personal home; MetaWork supplies the image runner |

`codex-cli` and `pi-agent` are canonical AgentClasses with permission-profile
bindings. In the default native mode, their trusted CLI commands run as child
processes inside the unified Runtime with `cwd` set to the Kernel-authorized
Workspace path (or Runtime scratch for read-only work). In `docker` mode, the
AgentClass also requires its immutable image pin and internal control network. No executor
WorkUnit is pre-seeded. After authorization, `WorkUnitClaimService` claims or
provisions a WorkUnit, and `ExecutorRegistry` resolves the AgentClass through
the backend-aware `BackendExecutorAdapter`.

`pi-agent` is one user-visible Executor with two internal execution engines.
Ordinary work uses the standard operator-provided `pi --mode json` process.
Image generation and editing use MetaWork's Image API Runner, selected only
from the Subtask's validated `image-generation` or `image-editing` capability.
The Runner uses the Kernel-authorized Provider/Model binding and writes
verified PNG, JPEG, WebP, or GIF artifacts through the same Completion Protocol.
It is not a second AgentClass, does not use the vendored Planner Pi image mode,
and is not replaced when the operator upgrades the local Pi CLI.

Every Pi attempt home includes a provider-request extension that removes optional
OpenAI output caps (`max_output_tokens`, `max_completion_tokens`, `max_tokens`)
before sending the request, including response-only corrections. This prevents
Pi's model-catalog fallback from imposing a 16,384-token output budget. Provider
limits still apply; Anthropic's required `max_tokens` field is preserved.

## Prerequisites

Required:

- Node.js `>=22.19.0`.
- npm.
- Git.
- A native macOS, Linux, or Windows x64 environment. macOS and Linux use
  filesystem Unix sockets; Windows uses named pipes and the PowerShell
  installer.
- Native build tooling for `better-sqlite3`.

Recommended native build tools:

```bash
# macOS
xcode-select --install

# Ubuntu / Debian
sudo apt-get update
sudo apt-get install -y build-essential python3 make g++
```

Executor prerequisites:

- Native mode: existing `codex` and `pi` commands must already be on
  `PATH`; setup does not install, upgrade, downgrade, or reconfigure them.
- Docker compatibility mode: build or pull the canonical Codex and Pi executor
  images used by the configured AgentClasses.

Feishu prerequisites, only if you use Feishu Gateway integration:

- A Feishu app with message receive/send permissions.
- An app secret stored in an environment variable such as `FEISHU_APP_SECRET`.
- Event subscription configured for `im.message.receive_v1`.
- File upload/send-message permissions if you want generated artifacts sent back as Feishu file messages.
- WebSocket event delivery is recommended because it does not require a public callback URL.
- A public reverse proxy or tunnel is only required for webhook mode or external Markdown preview links.

Markdown preview (retired in the Server, 2026-10-25 / ADR-0050):

- The legacy standalone preview server served copies under the internal workspace
  store. Delivery now writes inside the user Workspace, so the Server no longer
  starts that server; the setting is reported and ignored.
- Users preview and download delivered files through the Workspace artifact
  preview, which resolves `workspaceId + relativePath` live references or fixed
  artifact versions. `createMarkdownPreviewUrl` / `createMarkdownPreviewLinks`
  remain available to callers that pass an explicit authorized user Workspace
  root.

## Install

Native macOS installation uses the nested `planner/AnyFusion-Pi` fork without Docker and
without a global Planner package. Install and verify in this order:

```bash
git clone https://github.com/IFOSR/metawork.git
cd metawork
export ANYFUSION_PROVIDER_KEY='replace-with-your-key'
export ANYFUSION_PROVIDER_URL='https://your-openai-compatible-endpoint.example/v1'
./setup.sh
metawork --help
```

On macOS, `setup.sh` requires Node.js 22.19+ and builds MetaClaw and the
vendored `planner/AnyFusion-Pi` planner sources (checked into this repository)
with separate dependency trees. Pi is required for new-work admission; Codex
is an optional enhancement detected by MetaWork and is not required to start
the product. Configuration, runtime state, and the production Provider
credential file are stored under the MetaWork root:
`~/.metawork/accounts/local-default` and
`~/.metawork/credentials.json` by default. The setup does not write `~/.codex`
or `~/.pi`.

The installed launcher captures the current directory at invocation time.
Start MetaWork from the repository or directory the Planner should inspect:

```bash
cd /path/to/project
anyfusion
```

Install checklist:

- `node --version` is `>=22.19.0`.
- `./setup.sh` reports native installation complete.
- `~/.metawork/credentials.json` is mode `0600` when present.
- `metawork --help` works from a new shell.
- `command -v pi` and `pi --version` are available for new work.
- `codex --version` is shown as an optional enhancement when Codex is installed.

Re-run `./setup.sh` after updating either repository. A dirty nested
AnyFusion-Pi checkout is preserved and built without being overwritten.

## Windows Install

The native Windows x64 release uses Node named pipes for the local Gateway and
Planner Host. Windows Developer Mode (or an elevated terminal) is required for
the transactional NTFS release pointers. WSL2 remains a supported Linux
compatibility path when native Windows executor tooling is unavailable.

Install WSL2 from PowerShell:

```powershell
wsl --install -d Ubuntu
```

Restart Windows if prompted, then open Ubuntu and install prerequisites inside WSL:

```bash
sudo apt-get update
sudo apt-get install -y git curl build-essential python3 make g++

curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs

node --version
npm --version
git --version
```

Install and verify MetaWork inside the WSL Ubuntu shell:

```bash
git clone https://github.com/IFOSR/metawork.git
cd metawork
./setup.sh
metawork --help
npm run smoke:metawork
```

Install and authenticate Pi independently before using new-work features.
Codex may be installed independently for its optional GPT/Codex compatibility
and coding benefits; MetaWork setup does not change either agent installation.

Windows install checklist:

- Run MetaWork commands inside WSL Ubuntu, not Windows PowerShell.
- Keep the repository under the WSL filesystem, for example `~/MetaWork`, not `/mnt/c/...`, for better file and SQLite performance.
- Confirm `node --version` is `>=22.19.0`.
- Confirm `metawork --help` works in a fresh WSL shell.
- Confirm the default executor works in WSL, for example `codex --help`.
- Confirm `npm run smoke:metawork` completes successfully

Native Windows development uses Node.js 22.19+, Git, Visual Studio Build
Tools, `npm install`, `npm run build`, and `node dist/index.js`. The native
release path uses `scripts/install.ps1`; WSL2 and the container runtime remain
optional compatibility paths.

## Install Executors

MetaWork does not vendor the downstream executor CLIs. Install the ones you want to use and make sure each command is available on `PATH`.

### Executor configuration

Executor registration, binding, and enablement are owned by Settings activation. Slash commands are diagnostic only; see the [current slash-command reference](commands.md) for the available diagnostics.

Executor extension contract:

Required routing fields:

- `name`: stable executor name, such as `research-bot` or `finance-research-agent`.
- `domains`: where the executor fits, such as `research`, `finance`, or `software`.
- `capabilities`: the executor's configured strengths and routing preferences, such as `research`, `report_generation`, `multi_tool`, `coding`, or `tests`. An omitted label is not a hard prohibition; provider/model availability, harness compatibility, permissions, and Runtime affordances remain the actual execution constraints.

Recommended routing fields:

- `inputTypes`: supported input types, such as `text`, `files`, or `image`.
- `outputTypes`: expected outputs, such as `markdown`, `report`, `code`, `patch`, or `json`.
- `primaryUseCases`: examples of tasks that should preferentially route to this executor.
- `avoidUseCases`: examples of tasks that are less preferred for this executor, not physically disabled operations.
- `riskLevel`: `low`, `medium`, or `high`.
- `intentAffinity`: route-intent affinity by keys such as `repo_execution`, `research_workflow`, `memory_agent_ops`, and `general`.
- `projectUrl`: source repository or documentation URL.

Executor health and recent outcomes are dynamic status. Planner reads them through `list_executor_status`; they are not stored as static AgentClass routing metadata.

Required runtime binding:

- `runtimeCommand`: executable command available on `PATH`, for example `research-bot`.
- `runtimeArgs`: non-interactive arguments, for example `["run", "--prompt", "{prompt}"]`.
- `runtimeCheckCommand`: install or availability check, for example `research-bot --version`.

Runtime behavior requirements:

- The executor must run non-interactively; it cannot wait for human prompts.
- It must accept the full task prompt through `{prompt}` or as the final argument.
- It should write the final answer to stdout.
- Failures should return a non-zero exit code or a clear stderr error.
- Long-running Harness operations stay independently monitored after start; a start without subsequent activity cannot suspend health observation.
- File artifacts should be written into the task output directory provided in the prompt.
- Feishu delivery, file upload, and preview link generation should stay in MetaWork's backend; executors should produce local artifacts instead of calling Feishu APIs directly.

`runtimePolicy.executorIdleTimeoutMs` is the sustained-inactivity health-check
threshold, not a termination deadline (default 300 seconds). MetaWork imposes no
Attempt wall-clock limit, tool-call budget, processing-cycle budget, or global
shell timeout. Waiting is shown after 60 seconds; health checks have a 30-second
response window. Actual model deltas and new per-tool checkpoints renew activity;
duplicate keepalives and Runtime presentation heartbeats do not. PID-only checks
report unknown and retain user wait/cancel controls. Adapter observations never
authorize Task state changes. Existing Kernel cancellation/recovery remains the
only control path; no automatic silence-based death or retry is inferred. A Kernel automatic retry is exposed as
`waiting_retry`; Web keeps the originating turn running and rehydrates its final
status from the durable execution timeline.

Optional advanced adapter interfaces:

- `execute(input)`: run a task with structured context.
- `isAvailable()`: check whether the executor can run.
- `abort(attemptId?)`: abort one exact attempt; Task cancellation enumerates every active attempt through the Runtime control port.
- `installSkill(pkg)`, `updateSkill(pkg)`, `disableSkill(target)`, `deprecateSkill(target)`: support executor-specific Skill lifecycle management.

Executor command details are kept in the [current slash-command reference](commands.md). Registration is owned by Settings activation; the command surface is read-only.

### Codex CLI

Install and authenticate Codex CLI according to the official OpenAI Codex instructions. Then verify:

```bash
which codex
codex --help
```

Codex attempts use `BackendExecutorAdapter`: native mode runs the trusted local
`codex` process with an isolated attempt `CODEX_HOME` and the authorized Workspace
`cwd`; Docker compatibility mode
runs the canonical `metaclaw-executor-codex:phase5` image.

### Pi Agent

Install and authenticate Pi independently before running MetaWork, then verify:

```bash
which pi
pi --help
```

MetaWork calls it as:

```bash
pi -p "<prompt>"
```

Pi attempts use the same execution seam in either backend. Docker compatibility
mode runs them in `metaclaw-executor-pi:phase5`; native mode runs the trusted
`pi` binary in the Kernel-authorized Workspace or Runtime scratch directory.

## Run

Start the TUI:

```bash
anyfusion
```

The default command launches the pinned AnyFusion-Pi Gateway client:

- The executable is `anyfusion-planner`, launched with a Server-owned Gateway socket and stable Conversation ID.
- Client mode branches before model, tool, project-resource or semantic session creation.
- Pi's editor submits raw text, versioned slash commands, permission decisions and cancellation requests to `ClientGateway`.
- The execution-trace area renders ordered Planner, routing, Kernel and Executor-safe milestones as they arrive; the conversation area renders observed Turn entities, bounded body ranges and the final answer.
- Reconnect negotiates Server/Account identity and the observation/resource/control capabilities, then resumes each Conversation projection cursor or requests a bounded reset. It does not attach execution or replay the journal.
- Permission requests remain bounded UI facts; decisions submit the exact request ID, revision and generation with approve/deny through `permission_resolution_v2`.
- The client cannot write Task state, choose policy, schedule attempts, call Kernel, or control Executor processes.
- The raw v8 plan, prompts, hidden reasoning, credentials and raw process output remain server-side.
- The former `METACLAW_STANDBY_TUI=1` Ink path and the Ink sources under
  `src/tui/` are deleted (ADR-0041); the single TUI is selected for every
  `metawork tui` invocation. Client UI preferences (theme) are stored in the
  MetaWork config home (`METAWORK_TUI_PREFERENCES`, otherwise
  `$METAWORK_CONFIG_HOME/tui-preferences.json`), never in Planner home or the
  SecretStore.

Start the persistent Server before launching a Client:

```bash
metawork server start
metawork server status
```

To rebuild every shipped component and activate one coherent release from any
directory, run:

```bash
metawork server stop
metawork build
metawork server start
```

The build source is installation metadata, not the user's current Workspace.
Review R-17 (2026-11-10) makes `plannerRoot` optional in that metadata and lets
configuration probes recognize the managed executable Pi used by Manager;
global command detection does not substitute for the release artifact. This
was the first metadata/readiness checkpoint. R-18/R-20 now stage a relocatable
pinned upstream Pi, reject fork-only readiness and use Pi-only source defaults.
Clean-machine signed installation and full task validation remain open gates.
The command rebuilds Runtime, packages upstream Pi, and builds Web, preserves account data, and
atomically switches `app/current`. It fails while Server is running. Server,
Desktop, and Web validate the same release identity before connecting, so old and
new releases cannot silently mix.

The workspace `dist/` is a build artifact only and is never a Server runtime.
The repository `npm run server:*` and `npm start` commands also delegate to
the installed `app/current` release, so running lifecycle commands from the
source checkout cannot create a second Runtime. After changing source code,
stop Server, run `npm run setup:native` to build and activate one release, then
start Server again. A plain `npm run build` refreshes the workspace artifact
but does not activate it.

Launch independent Clients:

```bash
metawork
metawork tui --conversation <id>
metawork web
metawork web --conversation <id>
```

Server lifecycle is explicit:

```bash
metawork server stop
metawork server restart
metawork server doctor
```

Only Server owns `runtime.lock`, Runtime, recovery and transport listeners.
TUI and Web resolve the atomic endpoint manifest and fail with a concrete
`metawork server start` instruction when no compatible ready Server exists.
Closing a terminal or browser does not stop Server or accepted Task work.

Server startup never binds a user Workspace. Existing Conversations restore
their immutable Workspace binding. A local TUI/Web Client applies its startup
directory through the same Server-owned selection as:

```text
/workspace /absolute/path/to/project
```

Server canonicalizes and authorizes the path, finds or creates one Account
Workspace, and updates the Client's `activeWorkspaceId`. A rejected hint leaves
no selected Workspace, returns `workspace_required` before Conversation
creation, and prompts for the explicit command. Metadata selection restores the
Conversation Workspace and ignores cwd. `/workspace` never moves an existing
Conversation.

`metawork web` registers its startup directory in a short-lived single-use
Server launch context. The URL contains only an opaque launch-hint fragment and
never contains a Workspace path. The Browser automatically creates its local
process Cookie session before applying the hint through the ordinary authorized
Workspace selection path. HTTP snapshots,
observation baselines, and live
`workspace_changed` events expose the Server-confirmed canonical Workspace to
the existing Web interface without narrowing its richer projections.

The Web surface binds only to `127.0.0.1`. Normal startup opens a short-lived,
single-use launch-hint fragment that cannot authenticate the Browser and is
removed from the address bar after resolution. The local Cookie session only
binds transport and client state; official account login and entitlement
verification remain the only user-facing account boundary. The session uses an
HttpOnly, SameSite=Strict process-local Cookie.
`metawork web --no-open` prints a manual fallback token for SSH and
port-forwarded use. WebSocket
upgrades require the session cookie and an allowed loopback Origin before the
protocol switches; stale cookies trigger a fresh local transport session instead
of returning the browser to a password gate.

The Web surface is a persistent Conversation workspace. A fixed history rail
selects bounded Conversation projections. Browser stores keep focus, drafts and
observation cursors separately; `WebGatewayAdapter` submits commands with an
explicit Conversation target through the same Account Gateway.
There is no Web-owned live Runtime or `MetaclawSession`. Sanitized terminal
turns are stored in the account Conversation root under
`accounts/local-default/conversations/web/`.

Conversation embeds the detailed execution narrative before the final answer;
Trajectory reprojects the same facts into timing bands, metrics, filters, and
dense event rows. `ConversationSession` emits a
bounded current-turn trace for query intake, Planner lifecycle, structured
intent, Kernel decisions, exact authorized AgentClass/Harness/Provider/Model
bindings and delivery. WebSocket reconnect resumes bounded projection changes or a framed baseline;
older trace details use independent resource pages. The existing durable execution projector supplies Subtask,
attempt, verification and publication state, including the latest normalized
Executor progress summary. These are auditable events and schema summaries,
not model chain-of-thought; secret-like fields, raw prompts and raw process
output do not cross the browser boundary. Planner RPC lifecycle and safe tool
milestones are forwarded as they arrive, so a long model turn shows process
startup, request acceptance, processing cycles, model response start, tool
start/completion, and agent completion instead of appearing idle until the
final proposal returns. The primary Web presentation is an inline `LIVE
EXECUTION` panel with one card per active Subtask; a settled turn keeps the
same panel as `EXECUTION SUMMARY`. Clicking a card opens an `Executor Detail`
drawer backed by the ordered safe trace plus the durable attempt-runtime
progress history and ExecutionProjector timeline. Heartbeat, dependency wait,
capacity wait and blocked states are rendered distinctly from actual Executor
activity. Projection epoch/revision makes observation changes idempotent across
reconnects; durable indexed trace/timeline remains readable after the Turn ends. No progress event is Completion Protocol evidence.

When restoring a saved reading position, the virtual conversation list keeps
the anchor Turn mounted even before its actual height is known. Rendering
clamps to the current scroll range while retaining the desired Turn-relative
offset, so delayed full-report loading can restore the position after restart.

Conversation replies and Markdown previews share whole-document parsing. File
references become authorized buttons in rendered text nodes without splitting
tables, links or fenced code. GFM tables have visible borders, header styling,
column alignment and keyboard-accessible horizontal scrolling.

Fenced `chart` (or `metawork-chart`) JSON v1 renders line, bar, area and pie
charts with local lazy-loaded ECharts SVG modules. The exact schema lives in
`web/src/charts/chart-spec.ts`: title, labels, named numeric/null series and
optional unit/source/xLabel. Limits are 200 labels, 8 series, 64,000 characters
per chart and 12 rendered charts per body. Invalid specifications retain a
readable source fallback; raw ECharts options, scripts and resource fetching
are unsupported. Legends are keyboard-operable and every chart exposes its
underlying data table. Browser export saves SVG; Desktop rasterizes the local
SVG and invokes a bounded PNG save operation with a native destination dialog.
Main validates the PNG header/dimensions, decodes and re-encodes pixels, then
uses an atomic write (8 MB encoded input, 4096 pixels per side, 8 million pixels).
The shared Executor prompt teaches the schema and data provenance requirements;
charts remain inline answers with no extra Planner fileOutputs or capabilities.
TUI/Feishu and PDF export retain chart data as fenced text, plus the prose
conclusion; they do not gain interactive chart rendering from this change.

The same drawer also renders HTML, DOCX, PPTX, XLSX/XLS/CSV and PDF locally.
Word retains page layout, tables and embedded images; PowerPoint and PDF offer
page navigation, and Excel exposes worksheet selection, merged cells, styles,
formatted values and cached formula results. HTML displays in a script-free
inner sandbox with inline styles and embedded images; bounded PNG/JPEG siblings
use `/api/artifacts/:id/preview-image` and the existing report-directory checks.
External resources are not fetched. Rich preview input is capped at 32 MiB;
Office ZIP expansion is bounded, and sheets display up to 1000 rows/100 columns
with an explicit truncation notice. Original downloads remain available.
Legacy binary DOC/PPT require conversion to DOCX/PPTX for in-app preview.

`documentFormat` is derived from safe filename/MIME metadata at projection time,
so old octet-stream artifacts can be previewed without rewriting SQLite facts.
Uploaded attachments use the same drawer and their existing Conversation-owned
read endpoint. Browser renderers are lazy-loaded in an opaque-origin iframe;
they cannot access the parent DOM, credentials, APIs or native bridge. Only
public static assets expose CORS for the sandbox; file/API responses do not.
Desktop saves attachments through a narrow Conversation/Attachment-ID IPC
operation and the existing authorized streaming/atomic-save flow. Third-party
licenses are emitted into the Web build by `web/scripts/third-party-notices.mjs`.

Markdown report previews offer original Markdown and derived PDF downloads.
`GET /api/artifacts/:id/download?format=pdf` reads the complete authorized
published report and generates A4 pages locally using pdfmake and bundled
Noto Sans SC fonts (`dist/fonts`, including the OFL license). Chinese text
remains searchable; headings, lists, tables, code and safe links are retained.
PNG/JPEG illustrations inside the report's own directory can be embedded;
external or unsupported images retain captions/links without network fetching.
Web downloads the PDF directly; Desktop passes the format through its existing
artifact-ID-only native save bridge. Export does not call official AI, require
a production license, modify the original artifact, or publish another fact.

Web presentation follows
`Conversation -> Turn -> one presentation Task -> Subtasks -> Attempts`.
The first Task identity bound to a Turn is monotonic. Live execution and
artifact messages carry both `turnId` and `taskId`, and the browser applies
them only when both identities match. Task-bound trace events from another
Task cannot create cards, replace status, or enter the selected Turn's
Trajectory. Trajectory defaults to the newest Turn; opening a historical
Turn selects that exact Turn. Existing mixed records are filtered during
read projection without mutating durable Task, trace, artifact, or audit
history, and all concurrent Subtasks inside the selected Task remain visible.

Execution presentation uses the Runtime Subtask ID as its canonical identity.
`src/work-graph/subtask-identity.ts` is the single pure owner of proposal-to-
Runtime ID mapping, and Management applies it to historical reads, reconnect
snapshots and live deltas before Web groups cards or opens detail streams.
There is no title, list-order or ID-suffix merge heuristic.

Routing presentation is revision-pinned and user-facing. Configuration resolves
the authorized binding against the Task generation's configuration snapshot,
then Management emits only public Executor, Harness, Provider and configured
model names plus normalized rejected-candidate reasons. Internal `modelRef`,
`providerRef`, configuration revision and binding fingerprint do not enter the
ordinary Web contract; unrecoverable historical identity is rendered as
unavailable rather than falling back to an internal ref. The routing card
separates the final selection from model candidates that were not selected, so
one rejected model under Codex CLI does not imply that the Codex CLI Executor
was rejected.

Attempt IDs remain durable correlation keys but are not visible labels.
Execution narrative projects attempt kind and ordinal into `主执行`,
`继续执行`, `回退执行`, `结果修正` or `合并修复`, and maps internal lifecycle
states to localized user status. The three-part attempt header keeps label,
status and duration non-overlapping on desktop and mobile. Running duration
uses the current time, while a settled Attempt freezes at its receipt
`completedAt` projection. Trajectory is
read-only and does not render the Composer; draft and pending attachments stay
owned by the Conversation-scoped ComposerStore and return with that Conversation. The header also provides
system/light/dark theme preference, persisted in `metawork.theme` and applied
before the first application render through semantic color tokens.

Web attachment uploads are streamed from the browser `File` through
Management into a Conversation-scoped `.uploading` file. The store computes
size and SHA-256 incrementally, retains only the leading bytes needed for
signature sniffing, and atomically publishes the data and metadata after a
successful stream. The retired fixed 10 MiB image and 5 MiB text limits are
not enforced at the application upload boundary. Filesystem capacity,
deployment quotas, and downstream Provider or model limits remain explicit
failure conditions. Semantic Planner RPC keeps the original image in the
prompt input but redacts image data from session event echoes, so a large
attachment is not duplicated into JSONL control frames.

Pending dependency publication is a wait fact, not an ordinary user blocker.
Missing handoff, Result Object, workspace state or identity mismatch is exposed
as a bounded structured materialization diagnostic. Explicit Task resume enters
the Kernel as `task_resume_requested`; only the resulting Kernel-authorized
`resume_task` application may restore Task/Subtask readiness and dispatch a
new attempt.

Adapter normalization classifies generic Provider connection messages such as
`Connection error.`, `fetch failed`, socket disconnects and connection resets
as retryable network failures. For explicit Resume only, Runtime may re-run the
current normalization against the latest immutable receipt's bounded safe
summary when an older release stored that failure as `unknown`. Only an
unambiguous network result changes the submitted blocker category to `retry`;
the receipt and ledger are not rewritten, permissions and external effects are
not broadened, generic unknown failures remain fail-closed, and the Task Runtime control loop
still authorizes or rejects `resume_task`.

The `/task resume` command result is a projection of the first authoritative
Kernel Decision, not an optimistic acknowledgement. Only `resume_task` is
reported as execution started. `no_op`, `block_work`, and `park_for_replan`
explicitly state that no new Executor was launched and include the safe Kernel
reason. `Command completed` means only that command handling settled; any actual
background work remains visible through the Task/Subtask/Executor trace.

Account startup and explicit Resume also repair one known legacy pre-apply
failure: a replan `authorize_task_plan` application made uncertain only because
the system Conversation binding lacked the optional `onDecisionApplying`
presentation callback. The repair is allowed only when the exact error,
submitted replan request, generation and next graph revision match. It submits
a durable `recovery_resolution_requested(retry)` and replays the original
Decision through the Task Runtime control loop; all other uncertain applications and effects
retain ordinary explicit recovery semantics.

Only the persistent Server shares `runtime.lock` with native
update/rollback. Server shutdown and exit cleanup verify the unique acquisition
token and are idempotent; an old exit hook cannot remove a successor's lock.
The macOS Desktop development refresh additionally checks old database revision
holders when recovering installations affected by the earlier lock bug. Its
explicit directory-journal repair preserves forensic backups and expires only
missing directory delivery events; production upgrade backups still require
every indexed body. See `apps/desktop/README.md` for the recovery command.
Account migration uses SQLite online backup to include
committed WAL data, verifies a staged tree manifest, and archives the legacy
layout outside writable authority. Periodic durable recovery is AccountRuntime
owned and does not depend on open Conversations; expired Gateway cursors reset
to a compacted current/terminal snapshot. Planner Host startup probes live
sockets before reclaiming a confirmed stale socket and records the created
device/inode so shutdown cannot unlink a replacement. Planner RPC preserves
structured transport uncertainty and partial tool audit.

### Duplicate dispatch and completion recovery (2026-11-14)

The account-owned `ControlExecutionRuntime` serializes each Task's snapshot,
decision and application across `TaskControlWorkflow` instances. Waiting for an
Executor stays outside this section. Distinct resume/recovery events each read
fresh facts and receive their own acknowledgement. Under the existing Server
`runtime.lock`, queue-entry repair, slot convergence and periodic promotion use
the same active-operation signal; durable reservation/version and residue checks
still release real resource yields and recover stale startup records.

`ControlDispatchItemRepo.insertBatch()` keeps its IMMEDIATE transaction and
unique live-attempt constraint. A typed, fully rolled-back owner conflict becomes
an explicit rejection followed by a fresh frontier check; unknown Workspace or
database errors keep normal recovery. No historical attempt suppresses a legal
continuation, fallback or repair.

Startup/periodic recovery and `/task recovery` share one postcondition inspector
for pending and retry-authorized items. Strict graph, generation, binding,
Workspace and completed-receipt evidence can settle an obsolete ordinary dispatch
without claiming that its own attempts ran. Its durable settlement tag selects
unfinished completion after a restart, even when the Task already says succeeded.
The existing completion boundary reuses certified results and a stable result/
outbox identity, atomically fills summary, actual artifacts, interaction and graph
closure, and delivers the answer. Executors are not rerun. Ordinary safe retries
belong to the current frontier with the existing bounded budget; repeated scans
do not increment authorization counts. Periodic recovery also delivers pending
completion notifications. This adds no persistent lease or control ledger and
does not support multiple database writers. See the
[local implementation and Web acceptance record](../plans/2026-11-14-completed-task-blocked-by-duplicate-dispatch-recovery.md).

### Startup recovery configuration pins (2026-11-10, review R-12)

Before recovery, the account resolves each distinct active Work Graph and
unresolved operation configuration revision. `TaskRecoveryItemRepo` reads the
operation pin from `decision_json.configurationRevision` for `pending` and
`retry_authorized` items; settled rows do not load obsolete snapshots. There is
no `configuration_revision` column on that table. Missing pins and mismatched
snapshots stop recovery rather than substituting the current configuration.

### Server shutdown and exit recovery (2026-11-04)

Stopping the Server is bounded on both sides of the process boundary.

- Shutdown order is Planner, then the memory controller's final drain, then the
  AccountRuntimes. Storage is released last, because the deposition writes
  through the Conversation read model; the no-new-turn guarantee comes from
  `stopListeners` closing admission and `drain` awaiting in-flight work. Each
  step is attempted even if an earlier one fails, and the failure is reported
  after storage is released.
- `process.exit()` itself cannot be bounded: it runs `uv_threadpool_cleanup()`
  and waits on `uv_thread_join()` with no timeout. The Server therefore arms a
  detached exit watchdog (`METAWORK_EXIT_WATCHDOG_MS`, default 60s) before it
  starts draining. Endpoints and the instance lock are withdrawn before the
  budget expires, so the watchdog's `SIGKILL` cannot admit work or corrupt a
  committed write.
- The instance lock is released by the `exit` handler, not by
  `ServerLifecycle.stop()`. Releasing it before the process actually exits made
  a stuck exit indistinguishable from a stopped Server for `status`, `connect`
  and the updater; a crash leaves a stale lock that the next start reclaims by
  PID.
- `classifyServerReadiness` reports `zombie` for a live instance whose lock is
  older than the startup window and whose manifest or Gateway socket is gone.
  `metawork server stop --force` reclaims it: SIGTERM, then SIGKILL after the
  grace window, and when the lock is already gone, a scan restricted to this
  user and to `…/app/releases/<release>/dist/index.js server start` under this
  install root.
- The Desktop stop path no longer requires a reachable endpoint, and
  `connect()` reclaims an instance that withdrew its endpoints before it
  bootstraps a replacement. Both record the reason in
  `logs/desktop-restart.log`; the Server records
  `MetaWork shutdown requested: signal=… ppid=… uid=… argv=…` on stderr, so an
  unexplained stop is traceable to a caller.

### Task lifecycle state convergence (2026-09-25)

Attempt settlement, Kernel application and Task conclusion are separated by
explicit ownership. The six Task states, the one transition table and the pure
`evaluateTaskState()` summary live in `src/task/task-state.ts`
([ADR-0049](../adr/0049-six-state-task-conclusion.md)); Subtask/Attempt
contracts remain in `src/task/task-lifecycle.ts`. `TaskStateAuthority` turns
durable facts into the conclusion and applies it through the single
`TaskLifecyclePort.applyTaskChange()` entry; the read-only `TaskView` projection
in `src/task/task-view.ts` only assembles operational detail next to the
committed `TaskStateSnapshot`. Surfaces render that snapshot (`status`,
`stateVersion`, `reason`, `phase`, `pendingActions`, `cleanup`, `nextWakeAt`) and
never interpret `dispatch_items.status`, `work_units.state` or
`kernel_decision_applications.status`. The Gateway exposes the same snapshot as
`GatewayTaskViewSnapshot.state` under `task_view_v2`.

Automatic replan no longer invokes a foreground Conversation Planner callback.
The Task Runtime control loop authorizes `schedule_replan`, whose only Runtime postcondition is
that the Replan Job is durably schedulable under the Decision-derived
quiescence token. The Decision application is `applied` immediately. An
account-scoped `GenerationReplanWorker`, driven by the AccountRuntime periodic
review, claims the Job with a bounded Planner lease, performs one Planner turn,
and inserts the `plan_proposed` event together with the `submitted` transition.
The claim is fenced by `planner_claim_token`: proposal submission, recovered
proposal completion, retryable release and fail-closed failure all verify the
current token in the same transaction or conditional update, so an expired
Worker cannot clear or fail a newer claim.
The deterministic Job id and single conditional claim make the turn idempotent
across restarts and concurrent session/account passes, and the Planner turn has a
durable identity of its own: the proposal event id is derived from the Job and
the proposal is persisted in the Kernel inbox before the `submitted` transition,
so a worker pass reuses a persisted proposal instead of running a second Planner
turn. A retryable Planner failure backs off and keeps the Job identity; past the
absolute retry budget the Job fails closed as `planner_unavailable`, and recovery
emits a deterministic `recovery_required_observed` event that the control loop turns
into an explicit `block_work` — the Task cannot stay `running`.

One shared convergence entry runs at startup and on the account periodic review,
selected from durable pending facts rather than a blocked-only Task scan, so a
Task that never reaches `needs_action` still converges. It inspects each action
family's declared postcondition. The replan postcondition inspector marks an
uncertain `schedule_replan`/`request_replan` application `applied` once the Job
carries `quiescence_<decisionId>`, and retries the same Decision only while the
Job is still `pending_quiescence`. The sweep requires an action's full durable
effect, never half of it: `dispatch_batch` matches attempt id, Subtask, attempt
kind, binding fingerprint and configuration revision; `block_work` requires the
Task block **and** the named Subtask resolved, while a missing named Subtask is
`unresolved`; `defer_task_plan_for_availability` requires the deferred proposal
**and** the Task block; `resume_task` requires every named Subtask to exist, be
unblocked, and have a causally descended downstream dispatch in the same
generation. Recovery resumes additionally match attempt kind, source attempt,
binding fingerprint and configuration revision; the following `dispatch_batch`
carries its own Decision id, so recovery follows its causation back to the
resume Decision. `authorize_task_plan` /
`activate_deferred_task_plan` additionally require the revision to have been
authorized by this Decision. `wait_for_retry` requires the Task blocker and
the exact Decision-derived Retry Wake to be durable; a separate startup/
periodic Worker owns Timer delivery, so the Decision application never emits
the Timer directly. `wait_for_partition` remains retry-safe through its
dedicated recheck path.
Cancellation, external effects and the merge path keep their dedicated
reconcilers. A proved outcome that produced no observation converges as
`applied` with a tagged settlement summary (`kernel_settlement/…`):
`rejected_without_effect` for a refusal the Runtime can prove wrote nothing and
started nothing — an unpublished service manifest, a Kernel `reject_request`,
a service Task outside the Conversation — and `operation_settled` for a
journaled operation that completed with a recorded error. The postcondition
sweep reads that tag, so such a Decision can never linger as `uncertain` and
strand the Conversation slot, while an untagged or genuinely unknown outcome
still becomes `recovery_required`. Service refusals name the `serviceId`, the
`ownerTaskId` and the owner Task status in the Kernel reason and in the
Conversation output. An application that cannot converge — declared
`unresolved`, or
`retry_safe` past its bounded `applyAttempts < 3` budget — produces
`recovery_required`, and the pass drains whatever it re-queued so the next
verdict is actually observed. A failed Replan Job only blocks the Task when it
belongs to the *currently active* graph revision, and no active revision is
required for the escalation to fire. All slot-release paths read the single
`TaskResidueReader`; `/task recovery <taskId>` and the Gateway
`listCompletionResidue()` print the same `family/verdict` and residue diagnosis
the sweep acts on.

Strategic Task and Subtask status writes have one owner, the Task Domain:
`createTaskLifecyclePort()` and `createSubtaskLifecyclePort()` in
`src/task/task-lifecycle-transition-port.ts`. Work Graph owns topology, node
identity and the runnable frontier, not Subtask run state. Every call validates the canonical
transition, records the requesting actor and reason, treats a replayed
cancellation or block as idempotent, and rejects any transition out of a
terminal lifecycle. The Kernel Execution Runtime, cancellation coordinator, work
graph runtime, publication worker, attempt runner and session Kernel runtime no
longer write a status directly.

Conversation slot release is a residue question. A slot is released only when
the Task is terminal, or `needs_action`, and no blocking dispatch, publication,
backend execution, lease, WorkUnit claim, uncertain Kernel application or
outstanding Replan Job remains; the released slot promotes the next
same-Conversation Task exactly once. The Feishu/Web activity card and the
vendored TUI dashboard consume the same projection, so a persisted `running`
Task with no active Attempt is never presented as executing.

Full contracts, the Task transition table and the projection priority are
recorded in
[Task lifecycle state contracts](task-lifecycle-state-contracts.md).

The native AnyFusion-Pi TUI remains the default Client for bare `metawork`.
Web and TUI own only connection and presentation state; both observe the same
persistent Server-owned RuntimeRegistry, AccountRuntime, WorkspaceDirectory,
ConversationRegistry and ClientGateway. `anyfusion` and `metaclaw` remain
compatibility CLI aliases,
but removed lifecycle forms such as `gateway run`, `--connect`, foreground Web
and script mode are rejected.

Configuration activation is AccountRuntime-scoped. Provider base URLs and
credential references, the Provider model catalog, and Planner/Executor routing
policies are hot-activatable while the activation gate is idle. The settings
surface is Provider-first: catalog models form the candidate source, Planner is
fixed-only, Codex Auto is limited to GPT-family models across enabled Providers,
and Pi Auto may use all enabled Provider models. Provider membership is the
activated revision's alone: one settings card per `providers` entry, and the
completion service, public preset catalog and local Agent discovery may only
describe a card, never create one. Installer and settings Providers follow the
same edit/delete rules, no connection is undeletable, and a committed delete also
removes the Provider credential once nothing references it. The gate
rechecks Planner turns, running Tasks, blocking Dispatch/Attempt facts, child
processes, leases, publication/merge work, recovery, and concurrent activation
inside the backend transaction; connected idle clients do not block it, but
continuable queued/needs_action Tasks do. Application releases, schema, Harness/process
artifacts, Permission Profile semantics, Planner RPC, and runtime directory
protocol changes remain restart-required.

ADR-0033's 2026-09-19 amendment implements the strict idle rule for
Web/Management configuration writes: any continuable Task
(`created`/`ready`/`running`/`parked`/`blocked`), Planner turn,
accepted-but-unprocessed work request, execution, publication, cancellation
cleanup, or recovery marks the whole account busy, and unknown activity fails
closed. New-work admission and configuration transactions share one
account-scoped interlock, with a work reservation spanning authenticated
admission through Planner completion or Task persistence. While strictly idle,
Executor AgentClasses backed by existing `pi-cli`/`codex-cli` Harnesses can be
created, edited (display name, model policy, existing permission-profile
reference, manual text, enablement), enabled, disabled, and removed with hot
activation; tool compatibility derives from the resolved Harness driver, never
from names (ADR-0028 §6). Provider/Model and credential changes through the Server join the single
full-configuration activation transaction and use the same gate. Compensation
remains inside that transaction; standalone settings rollback is not exposed. CLI administration
was explicitly deferred to its upcoming redesign; the unchanged CLI direct
write path must not be used alongside a live Server.

Settings supports assistant creation/editing and confirmed enable/disable/
removal in the current page draft. `GET /api/config/executors` projects active
settings; `POST /api/config/executors` projects a supplied draft, and
`POST /api/config/executors/prepare` constructs a bounded candidate against that
draft without compilation, probing or persistence. This allows editing newly
added agents and selecting newly added models before activation. Dialogs offer
“保存”; only the page's “保存并激活” action validates and activates the entire
candidate. Busy accounts can edit drafts, while the final activation retains
the strict idle gate. Provider/Span Keys are staged with compensation in that
same transaction; the standalone credential-write and configuration-rollback
HTTP routes are retired. Model connection dialogs only save drafts and perform
read-only discovery. The per-Workspace Conversation concurrency setting
(`runtimePolicy.maxConcurrentConversationsPerWorkspace`) is the only scheduling
limit exposed in settings and is hot-activatable; account recovery/queue
promotion reads the current active Kernel projection. Account-wide Task and
Attempt caps are retired (`maxConcurrentTasks`/`maxConcurrentAttempts` are
accepted and ignored) and the per-Task Attempt budget is code-owned (10). Other attempt/backend policy limits remain restart-required.
Missing model prices are checked at activation. Models'
Fixed/Auto tool compatibility is
projected server-side. Disabled assistants remain editable and previewable;
no enabled assistants means new work is rejected with `no_enabled_executor`.
Installation cards describe shared Pi/Codex tools and derive required status
from enabled assistants. Live AgentClass queries refresh with activation,
while common tool homes no longer choose a built-in assistant's model.
Execution resolves permission aliases from the exact authorized revision.
Enable/disable preserves that assistant's unsaved routing edits in Settings.
Activation failures restore the observed pointer, including pre-cutover failures.
Failed compensation holds the account in a recovery-required state.

`ConfigurationRuntimeCoordinator` validates, compiles, probes, renders and
persists the immutable candidate before pointer cutover, then updates the live
Planner/Kernel/Runtime views and broadcasts `configuration_runtime_state` and
`configuration_activated`. Existing Work Graph generations and attempts remain
pinned to their original revision. The next Planner turn resolves a concrete
model from the new active revision before sending a prompt; a running child
process is never rewritten. Executor Auto is resolved by the Task Runtime control loop into a
complete concrete binding and Runtime only transports that binding. The Auto
default is a preference rather than an exact binding: mandatory model
capabilities derived from Routing Capabilities filter candidates first.
`image-generation` and `image-editing` are projected only from effective models
that structurally advertise those capabilities, so image Subtasks select an
image-capable model and ordinary models are rejected. Deleting a
Provider or model is allowed only while idle; Auto pools are cleaned
automatically, while a Fixed reference is left invalid and must be repaired
rather than silently replaced. The API returns `runtime_busy` for a busy gate
and `invalid_configuration` for an unrepairable draft.

Before an Executor process starts, the native and container adapters verify the
effective runtime configuration for the authorized Provider and Model. They
parse the selected Pi JSON or Codex TOML facts and managed execution settings
from the revision-scoped home and compare them with the manifest. File format,
whitespace, key/table ordering and unrelated Provider/Model entries do not
matter; a missing or malformed file, an ambiguous selected Model, or a change
to selected connection, protocol, credential reference, model capability or
managed setting blocks launch. The manifest stores references and expected
facts only, never credential values. Binding fingerprints and other content
hashes continue to protect their separate identities and artifacts.

Web settings exposes active/runtime revision, gate status, structured blocking
reasons, and HTTP 409 responses for busy, revision-conflict, or
restart-required activation. Work Graph presentation is a read-only projection
of validated graph, Kernel decision, Dispatch, Attempt, Verification, and
Publication facts. It renders dependency/handoff/artifact edges, parallel
groups, runnable frontier, routing policy, public Provider/Model names,
estimated cost/latency, and model-level candidates that were not selected; it
cannot schedule, cancel, retry, fallback, mutate bindings, or access storage.

The native launcher stores account-owned state under:

```text
~/.metawork/accounts/local-default/
├── config/
├── secrets/
├── generated/
│   ├── agent-runtime/
│   └── current
├── data/
│   ├── anyfusion.db
│   ├── database-revisions/
│   └── backups/
├── planner/sessions/
├── conversations/
├── workspace-catalog/
├── gateway/
├── workspace-store/
└── attempts/
```

Installation-global transport state remains outside the account root:

```text
~/.metawork/
├── gateway.sock
└── runtime.lock
```

Launch an independent client after the Server is ready:

```bash
metawork
metawork tui
metawork web
```

Server utilities:

```bash
metawork server start
metawork server status
metawork server doctor
metawork server restart
metawork server stop
```

### Optional container compatibility validation

Docker is not required for native macOS installation or normal local use. The
`docker/` workflow remains available for optional Linux compatibility and CI
validation. In that mode the container working directory remains `/workspace`,
one BuildKit build consumes MetaClaw and the vendored AnyFusion-Pi planner sources,
and the final image keeps the MetaClaw control process and Planner process
isolated with separate dependency trees. The Docker attempt path is
compatibility-only and is not started by the native launcher.

The Runtime image contains the MetaClaw CLI, generated v9 schema, versioned host bridge, compiled Planner MCP server, built AnyFusion-Pi application, Codex/Pi CLIs and their attempt configuration. `docker/Dockerfile.runtime` builds the checked-in MetaClaw and vendored planner sources and copies two independent application trees into the final image. The Planner launcher and MetaClaw-injected `/app/dist/planner-mcp.js` command both use `/usr/local/bin/node`; `/opt/anyfusion-planner/node` is forbidden. The native mode runs the trusted Executor CLI in the authorized Workspace or Runtime scratch directory and uses loopback attempt services; it does not require sibling Executor images or a Docker socket. Source changes require `docker/shell.ps1 -Rebuild`; only workspace and data volumes persist. The trusted Runtime exposes an attempt-scoped model gateway with a random scoped token. Use `docker/shell.ps1` for Docker + SSH compatibility validation.

Local validation covers TypeScript lint/build, focused Planner RPC and host-protocol tests, the Docker Vitest suite, Unix-socket bridge behavior, Session validation, and unchanged Kernel/Execution/Executor regressions. Linux container smoke additionally verifies the single Node 22.19+ executable, isolated application dependency trees and processes, absence of an embedded Planner Node, Planner RPC JSONL, entrypoint config separation, and the final unified image.

## Configuration

Use the Web settings surface or the
`metawork config|provider|model|planner|executor` administration commands.
Configuration activation validates, compiles and probes an immutable
account-scoped revision. Hot-safe catalog and routing changes apply without
restarting the Server; process-level changes return `restart_required`. The
active pointer is:

```text
~/.metawork/accounts/local-default/config/active
  -> revisions/<revision-id>/
```

Do not edit immutable revision files in place. Production Provider credentials
resolve through the existing account SecretStore seam backed by
`~/.metawork/credentials.json` by default, or
`<install-root>/credentials.json` when the MetaWork root is overridden. Web
shows only a masked Key and accepts raw Keys only on update; legacy Keychain
and account secret files are used only for one-time migration where applicable.
That migration also runs in the upgrade transaction before the candidate
configuration probe, because an older installation would otherwise fail every
update with an unavailable Provider secret.
Local Codex/Pi discovery also preserves existing MetaWork credentials: it only
bootstraps a missing Key for an unambiguous Provider match, with matching URL
when the local source supplies one. URL-only matches and conflicting local keys
are ignored. Restarting the Server never refreshes a saved Key from local Agent
configuration. Web connection deduplication uses URL plus full-key fingerprint;
unsaved key replacements take precedence over the previous saved fingerprint.

### Span Routing Advisor

The advanced settings section lets the user choose a primary and ordered fallback
routing model from configured Providers/Models. Only models that explicitly declare
System One/Jev compatibility are selectable, including Mercury, Jev and Drex v1.5.
Every MetaWork decision model uses the same System One request and response contract;
an ordinary Chat Completions model cannot be selected as a decision model. Its key uses the same secret
flow as a Provider Key — the Server writes it to the account SecretStore under a
fixed reference in the non-Provider `internal` namespace and the revision stores
only that reference, so a Provider named `routing-span` can never share the slot.
Configuration validation accepts only that exact reference and the Server
re-checks it before reading the secret. Provider references into that internal
namespace are rejected as well. A blank Key field keeps the stored value.
Models without confirmed System One capability are excluded from the picker; users
can add model information and refresh the capability evidence. Existing immutable
revisions that still name the retired Span model remain readable. No immutable
revision file, hash, revision ID or active pointer is rewritten.

When enabled, the Server evaluates only the candidates that already passed the
shared hard filter and attaches a bounded `spanRouting` observation to the
`plan_proposed` event before it is durably enqueued. If that event is already
stored, the stored event is reused and no second request is made. The Server
resolves the credential for the proposal's pinned configuration revision, and
that read is bounded by the proposal deadline. The Task Runtime control loop re-validates the
observation and uses the probabilities solely to order already-authorized
AgentClass and Model candidates. Disabled, missing-key, timeout, HTTP error,
invalid response, candidate mismatch, or over-budget input all fall back to the
deterministic resolver. Captured Turn cancellation prevents late admission even
when a new Turn replaces the controller. Shutdown interruption leaves replan
applications recoverable instead of cancelling user work. Planning, scoring,
admission and Runtime use the pinned configuration snapshot; system replan and
merge replan use an isolated validation-only Planner host without a client.
Concurrent preparation coalesces identical event IDs and rejects changed
identities. Span usage is internal routing observation only and adds no separate
user billing stage. The Server caps physical requests at two and queued requests
at 128, removes expired waiters and rejects late responses. A transport ignoring
abort retains its physical slot until it settles.

The local per-Subtask request budget is 128 KiB of serialized bytes, including
escaped state and candidate metadata (increased from 32 KiB on 2026-10-15).
It is independent of the Provider model's token context window. Candidate
and proposal count limits still apply; oversized inputs fall back without
silently removing eligible candidates.

`npm run smoke:span-routing -- --integration` exercises four representative
workloads through the real Router decision model (`SpanRouterModel` +
`SpanRoutingAdvisor` in `tests/e2e/span-router-integration.test.ts`), persists
one decision per Attempt and requires zero extra model calls on replay. It
requires a valid OpenRouter key and local development dependencies. The SDK
boundary sends the structured state as a JSON string and includes escaping in
the request budget.
Mercury, Jev, Drex and other recognized models use the same System One protocol. The default smoke
mode only checks System One transport.

Export the Feishu app secret before starting the runtime:

```bash
export FEISHU_APP_SECRET="your Feishu app secret"
./anyfusion.sh start
```

## Feishu Gateway Delivery And Markdown Preview

MetaWork separates document generation from Feishu delivery:

- The executor writes Markdown or other files into the task output directory.
- MetaWork records those files as task artifacts.
- The Feishu Gateway sends the final answer back to the origin chat.
- The Feishu Gateway uploads generated artifact files when file upload is available.
- Markdown artifacts get online preview links when Markdown Preview is configured.
- Delivery attempts are written to `~/.metaclaw/gateway-audit.jsonl`.

Executors should not call Feishu Docs or cloud-document APIs directly. If a user asks for a "Feishu cloud document" or "online preview", MetaWork instructs the executor to produce local Markdown artifacts; the Gateway handles Feishu synchronization and preview links.

Feishu progress cards show the execution chain explicitly. MetaWork first performs intent parsing and execution preparation, then shows planner work-graph decisions, work-unit claim status, and the actual executor that starts the subtask. This prevents Feishu users from mistaking the intent parser, planner, or dispatcher for the final executor.

Final Feishu replies use Markdown message cards first. Long answers are split into multiple cards. If a card chunk fails, MetaWork retries that chunk as a rich-text post; if any chunk still cannot be delivered, MetaWork uploads the complete final answer as a Markdown file so the user does not receive a partial result.

Access control is handled by the Gateway:

- Direct messages default to `dm_policy: pairing`. The first DM user is approved automatically; later users can be approved or revoked with `metawork gateway pairing`.
- Group chats default to `group_policy: open` with `require_mention: true`.
- `/sethome` sent in a Feishu chat records that chat as `gateway.platforms.feishu.home_channel`.
- Feishu configuration is read only from `gateway.platforms.feishu`.

Useful Feishu Gateway commands:

```bash
metawork gateway doctor
metawork gateway pairing list
metawork gateway pairing approve <open_id>
metawork gateway pairing revoke <open_id>
```

Default preview URL:

```text
http://127.0.0.1:8790/preview/<artifact>
```

For Feishu users outside the host machine, expose the preview service and set:

```yaml
integrations:
  markdown_preview:
    enabled: true
    host: 127.0.0.1
    port: 8790
    public_base_url: https://preview.example.com
```

## Task Workflow

Create a task in natural language:

```text
> Compare these three contracts and create a risk matrix.
```

MetaWork will:

1. Classify the input as conversation, task control, or durable work.
2. Create or resolve the target task.
3. Retrieve relevant historical task context when available.
4. Apply semantic task priority.
5. Ask the planner to choose a planner outcome or build a subtask work graph.
6. Persist ready subtasks with dependencies, required capabilities, an ordered canonical AgentClass list, and acceptance criteria.
7. Claim an idle executor work unit for each ready subtask and stream progress.
8. Store result summaries, artifacts, and task memory.
9. Suggest what to do next.

Useful commands:

See the [current slash-command reference](commands.md) for the canonical task commands.

The MetaWork TUI (`metawork`, `metawork tui`) is the only product terminal
surface. The client owns only editor, layout and presentation state;
`ClientGateway`, `ConversationSession`, AccountRuntime and the Task Runtime control loop retain
command validation, semantic planning, durable mutation and execution
authority. The unique component tree lives under
`planner/AnyFusion-Pi/packages/coding-agent/src/modes/metawork-tui/` and is
loaded lazily by the `--gateway-socket` branch. The earlier simplified client
mode, the vendored standalone agent TUI (`InteractiveMode`) and the Ink UI under
`src/tui/` are deleted; ADR-0041 keeps exactly one TUI and no fallback switch.

## Task Search

MetaWork keeps a local SQLite FTS5 search index for tasks and task-related text. This makes historical work recoverable even when the user does not remember the exact task id.

See the [current slash-command reference](commands.md).


The index is a deterministic read model, not a semantic router. The PlanningAgent decides when historical work is relevant, calls `search_tasks`, and reads selected records with `get_task_context`. Runtime code does not infer task continuity, related history, timeline intent, or resume/reference mode from user wording.

## Single-Task Concurrent Kernel Control Model

Every Conversation Turn keeps its own execution record: its execution plan is
resolved from that Turn's Task identity (`get_task_work_graph`), the live
execution panel only narrates work in progress, and a settled Turn shows a
collapsible DAG plus Subtask outcomes that is loaded on demand. Bounded client
read models therefore never drop historical execution facts, and a Subtask card
always names its execution state.

MetaWork admits one executing or cleaning-up top-level Task per Conversation. Promotion is Workspace-scoped: the scheduler selects Tasks from different Conversations while that Workspace has fewer than `maxConcurrentConversationsPerWorkspace` executing Conversations (default 2), using aging and fair-share ordering; there is no account-wide Task or Attempt ceiling and same-Conversation Tasks remain queued. Within each Task, Work Graph facts derive a stable runnable frontier, one Task may run up to 10 Attempts concurrently (internal budget), and Kernel v5 may authorize up to four independent attempt items in one batch. Scheduling is non-preemptive; clarifications, status/query commands and explicit task-control commands remain available, while new semantic Planner turns cannot complete through `direct_reply`. This parallel rollout is governed by ADR-0037 and is implemented incrementally under the active implementation plan.

Every natural-language proposal and deterministic execution entrypoint enters the same persisted coordination chain: `event → bounded graph/task facts → durable coordination command → Runtime apply → normalized event`. `TaskControlWorkflow` is serial in-process, and applying `dispatch_batch` only persists `dispatch_items`; an Execution-owned supervisor launches them asynchronously and submits each outcome independently. A sibling failure never cancels the rest of the batch. ADR-0055 D3–D5 moved the producer of that round into the Task Runtime (`src/execution/*-policy.ts`, reached through the single `ControlLoopPolicy` decider), so dispatch, capacity, failure/retry, resume, partition, sandbox, merge repair, completion and replan scheduling, permission gating, recovery items, managed services and remaining-work retry are Runtime-owned policy. No Kernel policy class remains; D6 deleted the operation ledger, so `src/control/` holds only the transport contracts and owner-fact guards. Within one Conversation, explicitly declared text-only read Subtasks may hold compatible durable read ownership concurrently; write and unknown effects retain the exclusive Workspace fence.

Whole-Task and explicit Subtask cancellation use the same durable control chain. The cancellation fence commits before process termination; `cancelling` dispatch/publication rows continue to own capacity until the exact backend execution has exited or is confirmed missing and WorkUnit/resource leases are released. Late outcomes are `no_op`. Subtask cancellation atomically includes every downstream dependent while independent siblings continue. After the surviving graph drains, the Task blocks until the user either cancels it or explicitly accepts the published subset with `/task accept-partial <taskId>`.

## Query Usage And Billing (Target)

ADR-0042 accepts Query-scoped usage metering, exact MetaCoin billing and
idempotent external consumption submission as a target contract. Nothing in
this section is a delivered capability until the governing implementation plan's
release gate passes; the release order is `observe -> shadow -> export`.

A **Query** is one Server-accepted semantic request or one explicit user action
that starts a new execution segment. It is the durable accrual root; it is not a
Task, and it may exist without a Task (clarification, planning failure,
explanation of an existing Task, control-only request). A Query links to at most
one cost-bearing Task, and only through a Kernel-authorized application fact.
`TaskAssessedTotal` sums the finalized amounts of the Queries assigned to that
Task; it never re-prices history and never issues a second charge.

Metering keeps three orthogonal dimensions — `stage`, `reason`, `resource` —
that are never summed into each other, one authoritative coverage level per
covered range, and an explicit quality marker (`reported`/`estimated`/
`unavailable`) with coverage and missing counts. Missing usage is never `0`. The
payer (`platform`, `user_direct`, `system`, `unknown`) is derived from trusted
Server configuration or verifiable credential relationships, so custom
Providers stay supported and are never restricted for billing reasons.

Billing stores exact rational quantities and unit prices, uses
`1 MetaCoin = 1_000_000 microCoin` and `1 CNY = 1_000_000_000 nanoCny`, rounds
once per Query total with half-even, and distributes stage-level display amounts
from the finalized total so detail sums to the total. A final Query bill is
immutable; local state is `collecting -> pending_reconciliation -> finalized`
and the external leg is `not_exported -> pending -> received -> confirmed` plus
`unknown`/`rejected`. `received` never means deducted, and late cost becomes a
separate `bill_adjustments` fact instead of a silent top-up. MetaWork stores no
balance and performs no top-up, payment, refund or balance-based admission.

External submission publishes the `ExternalConsumptionPort` domain port whose
concrete protocol translation lives in `src/integrations/`. A finalized bill and
its `consumption_outbox` row are written in one transaction; the idempotency key
is `sourceInstanceId + billId` and a payload digest covers account, unit,
amount, version and attribution. Timeouts are `unknown` and are reconciled by
querying the original key. Web, TUI and Feishu project bills, Task usage
summaries and account usage summaries through Gateway read-only queries under
the optional `usage_billing_v1` capability (ADR-0041 branch rules); clients
never compute authoritative prices and never send a consumption charge. Export
is blocked unless the trusted deployment boundary, third-party idempotency and
state query, amount precision and stable instance identity are all verified.

## Planning Agent, Control Kernel, And Work Units

Natural-language dispatch is split into Planner understanding, kernel authorization, and runtime execution. Raw natural-language input enters `PlanningAgent`; only slash commands and deterministic IDs, paths, URLs, and attachments bypass semantic planning. Natural-language memory capture is not a fast path. The dedicated AnyFusion-Pi runner submits a strict v8 `PlanningAgentPlan` through the native proposal tool and queries bounded read-only MCP tools when evidence is needed. Work Graph uses the v7 contract and pins one configuration revision with complete Executor bindings; authorization resolution remains limited to an exact pending request and does not add resource claims.

- `direct_reply`, `clarification`, `task_control`, or `no_action`: no executor work unit should be claimed unless the kernel rewrites the plan into executable work.
- `plan_work_graph`: the planner must propose a non-empty capability-minimal work graph whose nodes are future `Subtask` records. Each proposal carries dependencies, acceptance criteria, `deliveryKind: edit | report`, non-empty controlled `requiredCapabilities`, and the complete ordered set of statically eligible canonical AgentClasses in `preferredAgentClassList`.

`ControlLoopPolicy` exposes `decide(event, snapshot)` and is owned by the Task
Runtime; ADR-0055 D6 deleted the durable workflow, event inbox and decision
ledger, so each decision is applied immediately with one explicit recovery item
when an application is interrupted. It validates graph and identity facts,
coordinates dispatch/cancellation/recovery and emits durable commands without
reading repositories, clocks, adapters or raw logs. It does
not select Harness tools or decide capability grants. Every coordination fact
uses a versioned discriminated union, and decision and attempt identities are
deterministic from the event and batch item.

`ControlLoopPolicy` decides inside `TaskControlWorkflow`, a serial in-process drain with no event inbox, decision ledger or replay. Each decision is applied immediately through an idempotent Runtime handler; deduplicated events are remembered in memory, and an interrupted application records one `task_recovery_items` row that startup reconciliation, `/task recovery` and resolver operations read instead of a ledger. Startup reconciles recovery items, child dispatch items, execution-backend records and publication state before accepting input. Planner runs and bounded redacted tool summaries remain audited separately. `WorkGraphRuntimeService` derives graph facts without selecting strategy. `ControlExecutionRuntime` builds snapshots and applies decisions; `AttemptSupervisor` owns child launch; `SubtaskAttemptRunner` produces receipts and candidate commits; `WorkspacePublicationWorker` owns ordered integration and atomic completion publication.

The runner's `running` Subtask state includes startup preparation. It is set
before `beginRead()` so an early read-preparation failure can commit its failure
receipt and release claims through the ordinary terminal boundary. The receipt
distinguishes this stage from Executor launch; only proven transient preparation
failures use the existing bounded retry policy. Workspace integrity failures stay
fenced. A failed terminal write keeps both the original and persistence errors;
no missing-row heuristic authorizes replay. See the
[2026-11-15 repair record](../plans/2026-11-15-attempt-startup-failure-landing.md).

The older `ExecutorRouter`, `ExecutorRoutingCoordinator`, `ExecutionPolicyPlanner`, and the `IntentOrchestrator` routing subsystem have been removed entirely — there is no separate executor-selection layer. Legacy route-intent names such as `repo_execution` and `research_workflow` survive only as affinity keys for ranking agent classes.

## Complex Task Strategy And Agentic Loop

Attempt evidence and upstream ResultReference access follow the registered
Harness driver's support in the authorized configuration revision, including
custom Pi/Codex AgentClasses. AgentClass names do not gate the service. Pi
materializes its evidence extension for bound attempts even without web
affordances; only the web tools follow those affordances. The attempt's
`web_search` prefers DeepSeek's Search API when a DeepSeek Provider credential is
configured (it reuses that key; there is no separate search key) and falls back
to Bing HTML, while `web_fetch` uses DeepSeek's extraction API for research
affordances and curl for workspace attempts so local services stay
reachable. The service retains
direct-dependency authorization and closes when the attempt ends.

MetaWork can represent complex requests as a work graph instead of a single undifferentiated prompt. The graph has no explicit single/multi execution mode. `AnyFusionPlanningAgent` keeps work that one canonical AgentClass can deliver as one node and creates another node only at a controlled Routing Capability handoff. The shared pure rules reject malformed DAGs and mergeable same-AgentClass single chains, while reentrant adapters may now own multiple independent nodes in one frontier.

The active session path persists Work Graph v7 Subtasks through direct owner
admission. SQLite schema is currently v66. Production `createDatabase` admits
empty or current-version databases only, refusing old versions, unversioned
nonempty data and malformed current Task shape before WAL changes. Historical
migration functions remain internal utilities and are pending deletion; startup
does not invoke them to accept an older database. Turn content, proposal/admission
results, graph revisions, dispatch, permission and recovery facts have their own
owners; no Kernel event/decision/application ledger remains. Monetary tables and
APIs still coexist with Token facts pending the separate deletion batch. Only
published direct dependencies make downstream work runnable; Executor input does
not absorb unrelated sibling state.

`SubtaskExecutionContext` is the only production Executor input. Task title/goal are background, the current Subtask goal is the sole operational instruction, siblings expose only titles as out of scope, and Planner-selected evidence has deterministic per-reference and total preview budgets. Historical Artifact refs are validated against Account/Conversation/Workspace ownership, publication status, regular-file safety and content hash, then copied to attempt-local `inputs/` with stable `input-XX-*` names. Runtime keeps Task/Subtask/attempt/WorkUnit identities and acceptance/handoff keys outside the model-facing prompt and report. Ordinary assistant/Executor history never enters the context. Codex and Pi may access eligible Task evidence through the same attempt-bound read-only authorization; image-capable adapters consume only the materialized input directory.

Every Executor response is assessed by Completion Protocol v4 on result deliverability, completion certification and safety disposition. A safe body may be delivered as `partial` and `uncertified` when metadata is missing or malformed, or when a physical transport boundary requires chunking; it cannot certify the Subtask or release downstream work. Runtime stores raw stream, business body and safe projection as immutable Result Objects, streams the safe projection through `result_delivery_available` / `result_chunk` / `result_completed`, and uses edge-scoped ResultReferences for authorized downstream reads. Ordinary Workspace and user-space file operations are allowed for Executor work, including report research caches and intermediate output; system-control access, credentials, privilege changes, devices, Docker control-plane access and unsafe ResultReference access remain fail-closed. Certified results persist the terminal receipt and candidate commit, then enter `awaiting_integration`; publication records Git integration and pending delivery atomically, copies files from the fixed integration commit, records delivery success/failure, and only then atomically publishes authorized handoffs, workspace state and `done`. In-place execution instead completes directly, so the completion boundary itself (`AttemptTerminalService.land`) writes the outgoing edge handoffs in the same transaction that records `done`: a Subtask cannot become `done` while an outgoing edge has no handoff, and a completion without a safe body fails closed (2026-10-28 ADR-0021 amendment). A dependency edge that can never be materialized is a structural system blocker — one automatic replan, then `blockerKind: 'system'` with reason `system_anomaly` and no user-input action — never a request for information the user cannot supply. Correction repairs metadata only and never discards a safe body or repeats the business task.

Image generation and editing nodes require `deliveryKind: edit`. Certification
requires at least one changed PNG, JPEG, WebP, or GIF whose extension and
bounded signature read agree; report-only, missing, unreadable, or forged image
outputs remain uncertified.

The retired `ExecutionStrategyPlanner`, `ExecutionPolicy`, `MultiExecutorOrchestrator`, and `AgenticLoopController` implementations have been removed. They were no longer connected to the production path after work-graph and work-unit dispatch became authoritative. `ExecutionAggregator` remains available to the verification pipeline for structured multi-result evidence checks.

## Executors Vs Skills

Executors and Skills are different layers of the ecosystem.

An Executor is who does the work. A Skill is the method, knowledge, or operating guide the worker uses while doing it.

Executors are AgentClass runtimes such as the canonical Codex CLI and Pi Agent.
They are launched as trusted child processes in the Kernel-authorized Workspace
or Runtime scratch directory; Docker-sandboxed attempts remain compatibility
operation. An executor
determines the model, toolchain, permissions, runtime environment, context
window, file access, non-interactive command, cost profile, and reliability
boundary.

Skills are lighter capability packages. They describe how to perform a specific class of work: how to analyze futures contracts, how to review code, how to run a research workflow, or what output format to use. A Skill can improve an executor's behavior, but it does not automatically change the executor's runtime, permissions, tools, or installation state.

Executor strengths:

- Adds a new runtime boundary: model, tools, credentials, permissions, and command-line behavior.
- Lets MetaWork assign ready subtasks to the executor work unit best suited for that work.
- Enables planner-driven reassignment, cross-checking, and audit trails across different agents.
- Can integrate private or domain-specific systems that a generic Skill cannot access.

Executor tradeoffs:

- Heavier to install and configure.
- Requires a non-interactive command and an availability check.
- Needs permission, timeout, failure, heartbeat, and recovery handling.
- Can create operational complexity if many runtimes behave differently.

Skill strengths:

- Lightweight and fast to add.
- Good for encoding repeatable methods, checklists, domain heuristics, and output conventions.
- Can improve consistency within a single executor.
- Lower operational overhead than adding a new runtime.

Skill tradeoffs:

- Bound by the Executor image, permission profile, scoped context and model gateway.
- Cannot make an unavailable CLI, private API, browser, file permission, or enterprise integration appear by itself.
- Usually improves execution quality rather than expanding the runtime boundary.

MetaWork uses executor registration when the missing capability is a different worker or runtime. It uses Skills when the worker exists but needs better procedure, domain knowledge, or formatting discipline.

## Account Token Usage

Account token usage (2026-11-10): the account-level Web “账单” tab now shows
Token usage independently of Conversation selection. Authenticated
`GET /api/usage/timeline` binds the account at Server composition and accepts
only singleton `period`, `groupBy`, `start` and `end` filters. Dates use Beijing
UTC+8, Monday-based weeks, inclusive custom dates and half-open UTC storage
ranges; queries cover at most 366 days. Today/week/7-day/30-day/month/previous
month/subscription/custom ranges share the Metering projection. The subscription
range is the existing quota window, including activation-relative trial windows.

Total/Included/On-demand cards, zero-filled daily stacks, model/provider grouping,
legend toggles and a complete daily table use exact integer strings. Total is
canonical input plus output; cache and reasoning are subsets. Pi raw input
excludes cache reads/writes, so both Manager and Executor normalize them into
canonical input at ingress. Malformed explicit cache counts make input missing.
Historical facts are not automatically rewritten. System-payer facts are excluded;
unknown payer and incomplete calls are explicitly visible, never assigned to
Included/On-demand or estimated as complete usage.

`readAccountTokenQuota` supplies both guidance and Manager preflight from all
account platform-payer roles, not only Manager calls; user-owned Providers do
not consume Included. Exhaustion remains guidance, not a Task hard stop. This
projection reads existing `model_usage_facts` through account-bound query
contexts; orphan facts cannot enter another account. It currently scans matching
facts in process, without a fact-count limit or database aggregation. Supported
provider/call-site usage coverage, production plan values and the placeholder
provider directory remain pending. Old monetary repositories, APIs and price
configuration still exist; their deletion is a separate batch. Conversation and
trajectory views no longer render or poll per-Turn monetary bills.

Provider ownership (review R-14/R-16, 2026-11-10): Manager planning, permission
judgement and Executor observations/spans resolve payer using the call's pinned
configuration revision. Activating a new configuration never reclassifies an
in-flight call. Missing revisions/providers remain `unknown`, with no fallback
to active settings or the deployment's default payer. Runtime snapshot loading
validates the requested revision and caches historical snapshots without changing
the active configuration. Manager preflight uses the same model selection as the
actual call and only reads Included quota for official Providers; stale notices
are cleared on each preflight. Quota exhaustion remains non-blocking guidance.

## Long-Term Memory

Memory asset management (2026-11-10): Web has an independent Memory tab;
settings retain only the switch and extraction-model configuration. Authenticated
`GET /api/memory/export` uses the Server-bound account and exports every managed
L1/L2/L3 asset, including disabled entries and complete bodies, independent of
list filters. The user-confirmed JSON format is `metawork-memory`, version 1,
with export time, account, count, content/background/revision and governance
metadata; credentials and L0 conversation bodies are excluded. No import path,
body cache, schema change or second engine is added. Engine identities include
both layer and ID, so equal IDs across layers remain distinct.

Export scans through Memory Port, allows one active engine scan per service and
rejects more than 10,000 entries or 32 MiB of compact UTF-8 JSON. It also bounds
serialized engine input before constructing the package, so excessive engine
metadata may reject a smaller output. Total-count drift, duplicate/missing pages
and engine failure return errors rather than partial packages. User cancellation,
page unmount and client disconnect abort the scan/RPC. The engine offers no
transactional export snapshot: concurrent edits preserving the count may remain
undetected. Disabled or unavailable memory cannot export; export never starts an
otherwise-disabled engine. These limits bound a management request, not an
Executor evidence budget. See ADR-0049 and the local review report.

Memory management (2026-10-31): the Web memory panel keeps its API identity stable
across settings status polls. User-triggered reads retain the rendered page while
loading; no persistent browser cache is introduced. Account-scoped management
supports full-body detail (including disabled assets), full-text substring/type/
enabled filtering before pagination, and stable updated-time/id ordering.
MemoryService enumerates engine pages through the existing Memory Port, overlays
the local enabled switch, and binds newly encountered atoms so every listed item
can be governed. This performs a fresh account-wide read per list request; it does
not add a body cache or search index. Management detail scans independently of the
Executor materialization budget; execution evidence still requires an enabled
account-owned binding. No content editing or new memory write path is introduced.

MetaWork has an optional long-term memory capability (ADR-0049). An external
memory engine (TencentDB Agent Memory MemoryCore) runs as a local sidecar and is
the only extraction and retrieval implementation. MetaWork owns the seam around
it: the **Memory Port** (`src/memory/memory-port.ts`) is the single place where
memory crosses a process boundary, and no module talks to the engine directly.

The engine ships with every release instead of being a prerequisite the user
installs. `memory/engine.lock.json` pins the upstream MIT revision; CI builds it
and packages it as the signed `memory` artifact, and `install.sh`,
`bootstrap-install.sh`, `install.ps1`, the native installer/updater and the
Desktop payload all extract it to `<releaseRoot>/memory/tdai`.
`resolveMemorySidecarCommand` prefers the compiled
`<root>/dist/gateway/server.js` and falls back to the development
`<root>/src/gateway/server.ts`. A release build starts that packaged engine and
fails unless `/health` reports `stores.ftsAvailable === true`, so the blocking
FTS5 gate is verified before shipping. The management view separates "engine not
installed", "engine unreachable", "engine unhealthy" and "FTS5 unavailable";
only the last is a BM25 problem, and `memory.enabled=false` still starts no
process, sends no request and costs nothing.

One MetaWork installation is one local Server for one local customer. The
`MemoryRuntimeController` is therefore Server-owned: the Server composition
creates it once, a configuration activation rebuilds it only when the `memory`
section changed, and shutdown performs one final drain before any AccountRuntime
releases its storage, then stops the scheduler and the sidecar (2026-11-04: the
previous order released storage first, so the final deposition always failed and
was lost). It is not created per
AccountRuntime. The account identity remains the durable persistence namespace:
every memory query keeps its `account_id` predicate, and every recalled asset is
validated against the owning account.

Workspaces, agent roles and conversations are provenance labels only. The local
`memory_bindings` table keeps ownership, the user switch, the provenance
workspace and a content digest — never a memory body — so the engine can be
discarded and rebuilt without losing the user's decisions.

Deposition is batched and completed-turns only. A background tick deposits
every completed turn since the previous deposition as one conversation segment,
because only the whole segment lets the engine recognize a cross-turn
preference. Failed, cancelled and blocked rounds never become durable
experience, and the deposition cursor advances only after the engine accepted
the batch. A conversation with a completed turn also flushes when two hours
have passed since the last successful deposition; a failed deposition never
moves that timestamp. Secrets are redacted before deposition; content whose
secret cannot be masked is refused.

Delivery is pull-only. The Planner reads bounded L1 atomic memories, L2 scene
experience and L3 Persona candidates through `get_memory_context`, with
independent per-layer availability. New Work Graph references include the
candidate's `memoryId` and content `revision`; Runtime validates the current
Conversation snapshot, account binding, enabled state and revision before
materializing the body on the
host side, and the Executor receives it as
`task_execution_evidence(kind='long_term_memory')` under the existing ADR-0021
budget and audit. Memory is never spliced into the prompt body.

`memory.enabled=false` means no sidecar, no request, no model cost and no index.
The extraction model is user-chosen from the already configured providers; the
system only enforces the hard constraints (openai-compatible Provider, enabled
Provider and Model, matching Provider, `structured-output` capability) and
never recommends or downgrades a model. Engine credentials live in the
SecretStore and the sidecar environment only — never in the Server
`process.env`, which the Planner process tree inherits. The fixed user-key
reference is an installation/Server secret, not a per-account credential. The
engine's FTS5 availability is a blocking health gate because BM25 silently
returns empty without it.

When the runtime is disabled, needs-model or degraded it clears the
conversation's recall candidates and records the mode in
`memory_runtime_state`. The Planner tools gate on that durable state, and the
management API returns a structured degraded result (`mode`, `degraded`,
`degradedReason`) so the settings page shows an unavailable engine rather than
an empty asset list.

Schema 59 introduced the memory tables on top of main's schema 58. Schema 63
adds layered L1/L2/L3 binding and recall metadata, per-layer status, duration and
candidate-count measurements, and
revision-pinned Planner references. It creates or extends
`memory_bindings`, `memory_recall_candidates`, `memory_flush_state`,
`memory_recall_state`, `memory_recall_layers` and `memory_runtime_state`; it also retires the
pre-TDAI local chain (see below). A memory-branch schema-53 database that lacks
main's six-state Task base fails closed instead of being reinterpreted as
main's 53.

## Retired Local Memory And Learning Chain

The pre-TDAI local memory and learning chain is retired from production and
from the schema. `MemoryEngine`, `ContextRecaller`, `MemoryContextService`,
`PreferenceRepo`, the memory vault exporter, the learning/reflection/promotion
automation, `/memory`, `/learning` and profile-preference commands no longer
exist. `preferences`, `preference_usage`, `reflection_events` and
`learning_candidates` are dropped by schema 59, and `tasks.injected_prefs_json`
is removed.

`ContextRef{kind:'preference'}` is no longer a supported reference. A persisted
Planner payload that still contains one fails closed: preference columns are
removed from stored work graphs, pending `plan_proposed` events and deferred
replan payloads are failed, and an affected active Task is moved to
`needs_action` with a reason that requires a new plan. Old data is never
converted into a TDAI binding or replayed as preference evidence.

Inline resource parsing moved to
`src/intent/inline-resource-normalization.ts`; it has no memory dependency.
Executor Skill usage summaries remain an independent diagnostic surface and do
not depend on the retired learning tables.

Memory configuration is in Web settings; asset management and export use the
independent Memory tab. See
the [current slash-command reference](commands.md) for the remaining commands.

## Development

```bash
npm run dev
npm run build
npm test
npm run lint
npm run smoke:metawork
npm run smoke:gateway
```

`npm run smoke:metawork` is the required live Manager smoke gate. Its default `planner-session` scenario sends two turns in one Conversation, verifies the second reply recalls a marker absent from that turn, and verifies exactly one persisted Manager Pi session file was created. Executor artifact gates remain available with `--scenario artifact` or `--scenario python-hello`. Smokes run natively against a dedicated fixture configuration home (`METAWORK_CONFIG_HOME`) plus an explicitly prepared packaged Pi (`METAWORK_PI_COMMAND` or `desktop-tools/executor/bin/pi`); they never read the active account revision, and `--mode docker` is rejected (ADR-0055 D12).

`npm run smoke:span-routing` is the credentialed decision-model gate. It resolves
the decision model from the active revision's `routing.span` Provider/Model (or
explicit `--base-url/--model`), calls the provider's `/systemone` endpoint once
with a joint `choice` request, and applies the Server's validator. `--integration`
sends four representative workloads through the Router adapter and SQLite replay.
There is no hard-coded vendor model: any System One-compatible endpoint (the Jev
server on the `way` host, for example) works once its Provider/Model is
configured.

`npm run smoke:gateway` is the provider-independent production-boundary gate
for Gateway admission, replay, reconnect, account recovery, and independent
Client/Server composition. After its acceptance files it installs a native
release from the current tree (packaged Pi, no vendored Planner), starts it, and
drives two independent clients over the v2 JSONL socket protocol: shared
Workspace directory, cross-Workspace isolation, restart identity and directory
recovery, the release's own Web bundle and session endpoint, and a guard that the
Server never spawns the retired TUI/fork processes.

Targeted tests:

```bash
npm test -- tests/planner-process-runner.test.ts
npm test -- tests/session/planning-agent-session-routing.test.ts
npm test -- tests/session/planning-kernel-path.test.ts
npm test -- tests/control/control-contracts-architecture.test.ts
npm test -- tests/control/control-application-settlement.test.ts
npm test -- tests/execution/executor-recovery-refresh-service.test.ts
npm test -- tests/execution/work-unit-claim-service.test.ts
npm test -- tests/storage/subtask-repo.test.ts
```

## Repository Layout

```text
src/
├── cli/            # Canonical server, tui, web, and administration commands
├── client/         # Endpoint resolution and independent TUI/Web launchers
├── commands/       # Slash command router and handlers
├── core/           # Narrow shared primitives and normalized ControlFailure facts
├── delivery/       # Verification, artifact extraction, aggregation checks, and final delivery preparation
├── execution/      # Authorized side effects: workflow apply, probes, claims, execution backends, Git publication
├── executor/       # Executor adapters plus AgentClass admin/seeder services, prompt builders, skill packages
├── gateway/        # Local Gateway server/client and Feishu gateway runtime
├── guidance/       # Proactive guidance, task signals, guidance policy, dashboard orchestration
├── integrations/   # External integration helpers such as Markdown preview
├── intent/         # Inline resource normalization and non-routing intent/material helpers
├── control/        # Control event/decision/snapshot contracts, settlement and owner-fact guards
├── learning/       # Reflection, weekly review, skill governance, promotion gates, safety scanning
├── memory/         # Memory Port, TDAI anti-corruption layer, deposition/growth orchestration, evidence delivery, sidecar lifecycle
├── notifications/  # Notification adapters such as Feishu notifications
├── server/         # Persistent Server composition, lifecycle, and manifest
├── planning/       # PlanningAgent interface (AnyFusionPlanningAgent), context builder, plan schema/vocabulary, validation
├── resource/       # Partition identity, conflicts, permission profiles, grants, and capability-use rules
├── session/        # Application-shell intake, projections, and Kernel runtime wiring
├── storage/        # SQLite migrations and repositories
├── task/           # Task domain state machine and runtime
├── tui-bridge/     # Native Planner TUI process and read-only Unix JSONL bridge
├── utils/          # Config, paths, logger, IDs
└── work-graph/     # Shared graph types, validation, cancellation closure, and runnable frontier
```

Tests mirror these domains under `tests/<domain>/`. `src/core` is intentionally narrow and keeps shared primitives plus the shared `ControlFailure` fact. Keyword RuleHints, task-routing intent guesses, the generic memory/ranking LLM bridge, and the legacy routing subsystem have been removed. The active natural-language path lives in `src/planning/`, `src/control/control-contracts.ts`, `src/control/control-workflow.ts`, the Session Application Shell, `src/execution/`, and the storage repositories.

## License

MetaWork is proprietary. Company-approved commercial terms must be supplied
separately before external distribution. AnyFusion-derived and other
third-party open-source components retain their own licenses and notices; the
root `LICENSE` file remains unchanged for historical and third-party review and
does not license MetaWork as a whole.

### Internal LLM service (2026-10-05)

The settings AI rewrite action calls a fixed official business operation through
InternalLlmService (ADR-0047). The official service owns model configuration,
credentials and system prompts. Local Server sends only the operation, request ID
and business inputs. The official service parses business JSON; the local settings
consumer validates the fields needed for rendering/activation. As of 2026-10-10,
official AI uses provider generation defaults without token/thinking overrides,
quotas, deduplication, concurrency gates or duplicated content/schema checks.
Account authorization and fixed operation prompts remain. Failures preserve
source text, and ordinary settings activation remains deterministic.
Production no longer reads installation `internal/llm.json` or
`internal/llm-credentials.json`. Those obsolete files are left untouched for
manual retirement; Planner/Executor Provider credentials are independent and
must not be removed. Direct transport remains available only through explicit
development dependency injection, never as an authorization-failure fallback.

The model editor's public-information action retrieves OpenRouter metadata
without credentials, then uses the same internal service to summarize the
selected catalog model into Chinese routingNotes. The server resolves the
catalog ID; browser input cannot supply replacement public facts to this
endpoint. Notes flow through the existing configuration and routing projections,
without granting hard capabilities or permissions. Public facts can still be
updated if summarization fails, with explicit partial-failure feedback and the
previous routing notes retained. See ADR-0044 and
[the developer configuration guide](internal-llm-service.md).

Agent settings separately request `/api/config/agent-capabilities` for a Chinese
Agent-oriented explanation derived from selected model evidence and tool
affordances. It is a read-only presentation operation, with bounded input,
validated generated output and a bounded in-memory cache keyed by the full
input. Changing selected-model facts regenerates the explanation; the refresh
button bypasses the cache. The browser rejects late responses from a previous
selection and never falls back to displaying model marketing copy. No routing,
permission or responsibility facts are written by this operation.


### Natural-language routing evidence (2026-10-05)

Mercury receives the pinned Agent responsibility, model description, detailed
strengths/limitations and suitable/unsuitable tasks, public facts, available tool
conditions, policy objective and CNY per-million-token input/output prices. It
compares practical task fit and likely delivery quality for each Agent-model
pair. These are claims/evidence, not measured reliability guarantees. Generic
coding/planning/long-context labels no longer reject or score candidates, and
Kernel no longer does keyword/phrase matching. Validated decision probability
precedes deterministic tie-breaking; advisor failure uses configured quantitative
policy and stable order. Question version is `span-fit-v5`; new resolver policy
versions end in `v2`. Existing durable decisions stay immutable.

Vision input, image generation/editing, tools and structured-output requirements,
context, Harness/Provider, permissions, health and explicit policy limits remain
execution checks. Planner image input requires vision. Unknown price is null,
never a free model; a hard cost limit requires known pricing. Cost/balanced
fallback ranks known pricing ahead of unknown pricing. Missing generic tags no
longer require user completion.

Model settings show capability prose in four sections (strengths, suitable tasks,
limitations, unsuitable tasks) and retain public fact cards; both prose and facts
are decision evidence after activation. Agent capability wording remains a
read-only LLM explanation of the underlying facts. Routing reads the same model
and tool evidence from its pinned revision and infers abilities for the actual
candidate; no transient UI explanation is injected into runtime authority.


### Settings activation without Planner (2026-10-05 correction)

The activation prepare hook now adjusts credential references only; it no longer
calls ExecutorManualPlanner.compileAll. That class and its 60-second-per-Agent
semantic loop have been removed. Saving user duties needs no interpretation:
they are already natural-language routing input. Existing manual analyze/compile
endpoints use ExecutorManualPreviewService with no Planner or LLM dependency;
new source drops stale generated assertions, while unchanged persisted guidance
remains readable. Exact revision resolution and the activation assertion trust
check are retained.

Only explicit AI actions call the official business port via InternalLlmService:
responsibility rewriting, Agent capability explanation, and OpenRouter model
information summarization. Activation validates/compiles/persists the revision
and switches runtime views; Planner binding refresh does not run a prompt.
This supersedes older descriptions of Planner-backed manual interpretation in
the settings activation flow. See the settings-activation-without-planner plan
for regression coverage and measured installation results.

After successful activation, Web refreshes only the committed local configuration
and credential status. It does not wait for another public catalog retrieval;
cached public catalog data cannot restore deleted Providers or overwrite the
saved model facts. A local page refresh error does not relabel a committed
activation as failed.

## Desktop implementation boundary (2026-10-05)

Desktop also admits existing native Web/TUI installations (2026-10-08). Matching
release identities reuse the same Server and account; the verified helper
provisions missing Desktop tools into `desktop-support/<releaseId>` outside the
immutable active release. Different identities offer an in-app upgrade from
the downloaded app, using SourceNativeUpdater for schema/configuration checks,
backups, pointer activation and rollback. The updater uses formal native
lifecycle commands even when the previous Server has no Desktop session API.
Candidate activation still waits for authenticated rendering, preserves the
Desktop profile on relaunch, and retains recovery code outside staging.
No second account, Runtime admission authority or credential setup is created.

[ADR-0045](../adr/0045-desktop-thin-shell-and-local-session.md) accepts the isolated Desktop implementation: `apps/desktop`
loads the shared Web UI and connects to the canonical independent Server. The
local installation adapter is the only client exception allowed to invoke
formal Server lifecycle commands. Window close/desktop quit never stop Server.
Local desktop tickets are separate from browser login and workspace launch
hints. Implementation and release validation remain in progress; this is not
a signed desktop release announcement.


Desktop source checkpoint (2026-10-06): shared Web now consumes the optional
native directory/save/menu/preferences adapter. Account-scoped bounded drafts,
viewports and route hints persist independently of the HTTP port. The local
session exchange checks Unix ownership, release/instance identity and HTTP
proof; tickets never enter Renderer. Generic notification hints use a bounded
account feed, separate from Conversation observation and approval authority.
The signed-payload preparer consumes formal Runtime/Planner archives plus
explicit Node/Git/Pi distributions; installation and update helpers call the
existing native installer/updater. Joint activation waits for the new Server
identity and a new Desktop authenticated-render receipt before committing;
interrupted recovery does not depend on executing the staged candidate.
Desktop Pi provisioning covers engineering
and research without requiring optional Codex. Actual Electron/production-Web
smoke passed locally, including Renderer recovery and Server survival on client
exit. A distributable signed payload, clean-machine task acceptance, signed
joint-update tests, Intel validation and long-duration acceptance remain open.
This checkpoint does not declare a production Desktop release.

The v0.1.5 release preparation adds joint native/Desktop publication: the same
source revision supplies Runtime/Web/Planner and both macOS DMGs, with draft
download verification before latest promotion. Production Desktop installation
does not require developer internal LLM credentials; absent configuration leaves
optional internal AI unavailable without blocking installation. See the
[release runbook](releasing.md) and
[pending publication record](../plans/2026-10-07-v0.1.5-release.md).


On macOS, development launch, smoke and benchmark entry points use a cached
`MetaWork.app` shell under `.tmp/desktop-shell`. Its `CFBundleName` and
`CFBundleDisplayName` are `MetaWork`, with bundle ID
`com.metawork.desktop.development`. The npm Electron bundle is left intact;
`app.setName` alone does not change macOS menu-bar or Dock identity. The copied
shell keeps the existing icon and Electron development-mode executable, receives
an ad-hoc local signature, and runs against the isolated development Server.
Production packaging retains the separate signed `com.metawork.desktop`
identity and release requirements. The native smoke verifies AppKit's running
application name and bundle path, in addition to authenticated Renderer health.


### Executor baseline operations (2026-10-06; implemented locally)

[ADR-0046](../adr/0046-agent-baseline-operations-and-responsibility-separation.md)
and the [baseline operations plan](../plans/2026-10-06-agent-baseline-permissions-design.md)
replace the ordinary research/engineering permission choice with a system-owned
baseline supporting task file/command work and public HTTP(S). Responsibility
text only guides work allocation; actual tools/models supply capabilities and
the Executor/Host owns capability authority. Eligible standard profiles migrate in
the next unified settings activation; software upgrade or viewing settings does
not widen the active configuration. Planner, custom restrictions and historical
revision-pinned attempts remain unchanged. New installations seed
`standard-agent` immediately. Migration recognizes exact default definitions,
including aliases, and preserves the old engineering read-partition limit of 8
using `standard-agent-read-8`. Arbitrary constraints, commands and backend
changes remain outside the bounded hot-update exception. Rollback skips
normalization and restores the original profile meaning.

The Executor editor no longer accepts a permission-profile field. It shows a
read-only baseline or custom-restriction notice and stores new profile
references and definitions in the same page draft. Known legacy template
specializations are replaced by combined CLI affordances; user duties and
custom hints are retained. Existing capability compilation derives delivery
contracts from actual declared affordances when legacy labels are absent;
image support still requires model/protocol evidence. Docker adapters resolve
egress from the authorized revision's profile definition, including aliases,
instead of testing the profile reference's spelling.

Validation: 585 configuration/resource/routing/executor regressions, 30 Web
unit tests, 7 browser workflows, native backend public fetch/file/analysis/test
commands and missing-tool/network failures, and live Electron unified
activation passed. Software refresh preserved existing active permissions;
activation migrated them without restarting Server. Real Docker execution
remains unverified on this host because Docker is not installed. Native
validation does not claim a full Planner/LLM task or whole-host sandbox.


### Native PDF and vision preparation (2026-10-06)

`npm run build` runs `scripts/prepare-pi-pdf.mjs`. It verifies a pinned
python-build-standalone archive (CPython 3.12.12, build 20251014; hashes in
`scripts/pi-pdf-python.json`), installs pinned binary wheels into an isolated
cache and ships the interpreter, packages, licenses and reviewed Pi extension
in `dist/pi-pdf`. The Desktop payload preparer checks relocated Python imports
alongside Node/Git/Pi. No Xcode/system Python or runtime pip install is required.
Darwin arm64 is validated; hashes are declared for Darwin x64 and Linux
x64/arm64 but those platforms and optional Docker execution are not certified
by this native acceptance.

`PiCliDriver` injects only the extension loader into each independent attempt
home; model credentials remain revision-bound. It probes release-local Python
imports when that bundle is installed. The extension is the MIT read/inspect
subset of `@joemccann/pi-pdf` 1.0.1 (`integrations/pi-pdf/UPSTREAM.md` records
provenance and local modifications). It keeps pdf_info/pdf_extract_text/
pdf_extract_tables/pdf_to_images and uses Pi read for rendered PNGs. PDF parsing
is Executor-owned, not a new MetaWork read_document API or Planner tool.
Text, scans, mixed pages, encrypted/corrupt input and explicit ranges have
verified paths; batches are at most 5 pages, input 50 MiB, capture 2 MiB, image
edge 2048px. Render manifests preserve source hash, completed and remaining pages.
OFD is not advertised as PDF support.

Official DeepSeek Flash endpoint facts are normalized only into new candidates;
“保存并激活” creates a revision and explicit models.json input modalities.
Third-party endpoints do not inherit vision merely from the model name.
A real system-Pi/DeepSeek smoke checks image requests and expected synthetic
invoice values: build, run the bundled Python on
`scripts/generate-pi-pdf-fixtures.py`, then provide DEEPSEEK_API_KEY to
`npm run smoke:pi-pdf`. API keys are never written into the test home. The real
Desktop invoice task is also verified through Kernel publication and billing,
not only by an HTTP success or standalone command. See the PDF repair plan.

### macOS host CLI discovery

Server startup and Desktop installation augment their inherited PATH with the
user login shell PATH (bounded to three seconds), followed by standard Homebrew,
user-local and stable tool-manager paths. Only PATH is imported; inherited
packaged tools retain priority and empty/relative entries are excluded. Readiness
probes, configuration checks and Executor launches share the resulting Server
environment. Shell failure falls back without preventing startup. Restart an
already running Server to pick up this startup fix.
# Official account authorization

ADR-0047 adds a Server-owned in-memory commercial account session, entitlement
projection and official service adapter under `src/authorization/`. Web/Desktop
login is exposed through `/api/official-auth/`; production Gateway admission
uses the same online entitlement verification. The entitlement is also verified
online right after a successful login and on every client page entry while an
official session exists; the five-second UI poll keeps reading only the local
projection. The reference official service
in `official-server/` runs on huoshan at
`https://metawork.nexusfusionai.com/` (production; `https://14.103.216.193:9222/`
remains the dev/test entry), with persistent data under
`/root/metawork-offical-server/data/`. Its systemd unit is
`metawork-official.service`. Official model credentials remain service-side. Routes require the existing local
Web session or local bearer authentication and validate mutation origins.
Kernel consumes a normalized fact at decision issuance, durable replay and
pending launch; the Planner queue and Replan Worker also check that fact. No
HTTP or commercial credentials enter Kernel. Clean native installs without
Provider environment variables open the login/settings shell.
Deployment, limits, privacy, credential retirement and acceptance evidence are
recorded in [official account operations](official-account-operations.md).
ADR-0048 (2026-10-14) adds the payment settlement and refund channel to the
same service: WeChat Native scan payments via the OPC Hub gateway, callback-only
settlement (HMAC-verified `PAYMENT.PAID`, idempotent attempt-history
transactions, exact integer money), admin-only refunds that restore the
pre-purchase license revision, and persisted `payment_incidents` for money
that cannot settle automatically. Local clients gain pay/poll/list
passthrough routes and a QR dialog; refunds never surface to clients.
Without `PAYMENT_HUB_*` credentials the payment paths answer
`payment_unavailable` and all other behavior is unchanged.
ADR-0051 (2026-10-20) restores the email+password model (superseding the
one-day ADR-0049 OPC-OTP experiment, whose phone channels could not serve
unregistered identities) and adds mailbox verification at registration:
`POST /v1/auth/email/code` delivers a self-managed 6-digit code (hashed,
TTL 15 minutes, five attempts, one active code per mailbox) over generic SMTP
via nodemailer (`SMTP_*` configuration; unconfigured deployments answer
`email_unavailable` while login keeps working), and `POST /v1/auth/register`
requires that code, so every account starts verified. The admin surface
locates accounts by `email` again and the former provisioning seam is gone.
Session issuance, memory-only sessions, generation fencing and the production
admission gate are unchanged from ADR-0047.

### Provider 显式协议（2026-10-13）

新增/编辑 Provider 必须保留 API 协议：`openai-compatible` 仍表示 Chat
Completions，`openai-responses` 表示 Responses，`anthropic` 表示原生 Messages。
配置层为 Pi/Planner 生成对应 adapter，通过既有私有环境引用注入凭据；不按
模型名称猜测协议。Anthropic 地址填写服务根地址（SDK 追加 `/v1/messages`），
OpenAI 地址填写 API 基础地址（一般含 `/v1`）。Codex 使用既有 Responses
adapter，配置验证拒绝 Codex/Anthropic 绑定；独立图像 Runner 继续使用 Images API。
连接去重包含协议、标准化 URL 和完整凭据身份。模型目录探测使用对应认证头；
保存仍经统一 revision/strict-idle 激活，不把目录获取或配置生效视为真实任务验收。

### Task execution reliability implementation (2026-10-15)

The primary display contract is the Task Domain `TaskStateSnapshot`:
`queued | running | needs_action | succeeded | failed | cancelled` plus reason,
phase, pending actions and cleanup ([ADR-0049](../adr/0049-six-state-task-conclusion.md)).
Operation phases and cancellation eligibility remain separate facts. Web,
Gateway, TUI and Feishu consume this snapshot; historic cached activity lacking
it is invalidated for rebuild by the schema-52 migration.

Schema 49 adds `workspace_publication_deliveries`. Failed delivery remains
queryable and requires `/task resume`; pending or interrupted finalization replays
without another Executor. The command accepts optional `--generation` and
`--revision` fences supplied by cards; manual commands capture current identity.
Missing/invalid completion metadata never synthesizes certified completion.
Configuration and adapter failures do not enter capacity or automatic retry loops.

Managed local and container launches save protected runtime manifests. Container
program verification runs `--version` in the resolved immutable image with an
isolated temporary home, no network, Task mounts or credentials; failure blocks
business execution. The business container uses that image ID, preventing a tag
change between inspection and creation from substituting a different image.
Host-installed CLI availability is not used to infer container availability.

Source validation, native CLI protocol probes, browser/TUI tests, Desktop shell,
Docker and installed-package acceptance are recorded independently in the
[reliability technical design](../plans/2026-10-15-task-execution-reliability-technical-design.md).
A successful source build is not an installed commercial-release acceptance.

### Task state review fixes (2026-10-22)

Result acceptance atomically commits its decision, Task audit and durable queued
continuation. Publication requires the current graph and reservation token/version;
restart drains the existing outbox without rerunning the Executor. Definite delivery
or required-service failure ends the original Task; `/task retry` creates a linked
Task for remaining reusable delivery/service work. Task notifications feed the
existing durable activity projector. Web/TUI negotiate Task View v2 and compare
Task versions. Schema 51→52 classifies legacy evidence with immutable audit and
quarantines unapplied legacy non-cancellation operations. See the
[validation record](../plans/2026-10-22-task-state-review-fixes.md); installed/runtime
packaging verification remains distinct from source validation.

### Conversation shared readers (2026-11-02)

SQLite schema 65 persists node `workspaceEffect` and `conversation_attempt_owners`.
Explicit `read_only` report nodes with empty `fileOutputs` and text-only outgoing handoffs
share the Conversation business root under read leases. Each executes in an independent
scratch outside the Conversation tree, with private temporary/cache paths. Writers retain
exclusive ownership through process cleanup and sealing; missing/unknown effects stay exclusive.
Existing account and per-Task capacity still limit concurrency, and a queued writer closes
admission to additional readers. Owner facts remain a fence after lease TTL expiry.

Readers verify the observed HEAD and Git-visible tree, save receipt/handoffs atomically,
and never seal a candidate. Recovery, result acceptance and response-only correction retain
that distinction. Unexpected changes fence the Conversation and abort active readers without
capturing the tree as a legitimate read result. This is coordination within trusted native
execution, not OS protection; transient/reverted or ignored-file writes may evade detection.
