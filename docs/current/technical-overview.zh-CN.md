> 最新进度（2026-11-10，Review R-01～R-32）：金额链、Codex/容器执行与 TUI facade 已分批删除；采用 fresh-only schema 67，Manager 不再提案选择 Agent/model，Router 边界和逐调用用量正在验证。根 lint 通过，最近专项 182 通过 / 3 失败，最新完整构建/测试未完成；整体未验收。当前状态与证据见[技术概览现状](technical-overview.md)、[Review 报告](../plans/2026-11-10-metawork-full-code-review-report.md)及[续作记录](../plans/2026-11-08-metawork-convergence-continuation-record.md)。下方 D2～D6 是历史检查点，旧 schema/迁移叙述不代表当前契约；仅本地修改，不切换安装。

> 2026-11-09 D2-3b-2d：生产环境已无 `plan_proposed` 生产者——replan effect 准备完提案后直接准入并返回 null，无客户端恢复重规划通过惰性 owner applier 同样直接准入，账户组合根不再包装计划适配器，**计划账本零增长**。Manager 读取改读 `task_plan_proposals` + `task_plan_admission_results`。剩余计划适配器/事件词汇是不可达死代码，随 D6 删除。见[续作记录](../plans/2026-11-08-metawork-convergence-continuation-record.md)。
> 2026-11-09 D2-3b-2c：普通提交、旧 Session 提交、后台 replan worker 与账户启动恢复已改为直接准入（自求值唯一策略 → `applyPlanAdmission`），不再产生计划事件/决策；准入结果按 `admission_<planId>` 记录一次，重放不重复回复，延迟准入直接写可用性事实并阻塞 Task，计费归因改用准入身份。Kernel 仅为 D5 触发的 replan effect 保留计划事件，且复用同一 owner applier；adapter 与计划事件词汇随 D5 删除。见[续作记录](../plans/2026-11-08-metawork-convergence-continuation-record.md)。
> 2026-11-09 D2-3b-2b-2b：准入现在是单事务应用——Task、初始来源、已授权 graph revision（含 Subtask 与完成要求）、已应用准入结果、排队载荷与 slot claim 一起提交；Workspace IO 与abandon-and-create 仍在事务外，事务内重读提案生命周期，graph 无法持久化时整笔回滚，已记录结果重放不再产生第二份 Task/graph/队列/slot。执行阶段改为恢复已准入的 revision，不再应用第二份 graph。计划 ledger、`plan_proposed` 事件与 Kernel 驱动的应用仍在生产，下一步是生产者/恢复入口改直接准入并删除该传输。见[续作记录](../plans/2026-11-08-metawork-convergence-continuation-record.md)。
> 2026-11-09 D2-3b-2b-2a：`work_graph_revisions` 的 Kernel 外键已移除，图授权身份改称操作身份（`authorizedOperationId`），当前版本库启动时幂等重建；Task Runtime 新增 `task_plan_admission_results`，按提案的 `admission_<planId>` 记录已应用准入结论（授权/排队/拒绝/澄清/直答/无动作），等价重放幂等、不同结论冲突，投递回执仍是回执。graph 应用仍在 `prepareExecution` 内，Task+来源+graph+结果原子提交、直接延迟结果、启动扫描与计划账本删除仍未完成。见[续作记录](../plans/2026-11-08-metawork-convergence-continuation-record.md)。
> 2026-11-09 D2-3b-2b-1：普通/同步/merge 提案、准备重放与输入/附件来源已接到独立 owner；Turn 取消先持久化，再中止和应答，保存/重放/应用及 Workspace IO 后均校验，Session 重建不丢失取消。提案缺失不能作为无 owner 计划重放；延迟激活在策略求值前和 graph 应用前校验同一 owner，失效等待项按确切提案结束且不阻塞其他 Job。forwarded 仍只是投递回执；Task/来源/graph/应用结果原子提交与跨连接 fencing 尚未完成，普通 pending 启动扫描继续关闭，准入 ledger 仍保留。见[续作记录](../plans/2026-11-08-metawork-convergence-continuation-record.md)。

> 2026-11-09 D2-3a：计划准入策略已迁到 Task Runtime 的 `plan-admission-policy.ts`，账户组合根将结果适配到现有 inbox/application；准入 ledger 仍未删除。延迟提案已改为独立事实并校验 Task/generation/revision/配置身份。下一门是普通提交、后台 replan 与启动恢复同时切换持久入口，详见[续作记录](../plans/2026-11-08-metawork-convergence-continuation-record.md)。

> 2026-11-08 收敛状态：ADR-0055 是目标架构，生产 Kernel 尚未删除，Router 直派尚未接通。Manager 权限判断已接入 Server 的原始意图与 Attempt 上下文；取消任务的交付检查覆盖入队、写回与重启恢复。验证与未完成项见[本地续作记录](../plans/2026-11-08-metawork-convergence-continuation-record.md)。下文旧 Kernel/迁移描述不代表目标已经完成。

> 当前 Workspace 执行模型（Workspace 内部 Git / Session Worktree 方案）：所有新任务统一在 Conversation 的 Git Worktree 中执行。Worktree 变更封存后进入 Workspace FIFO 合并队列，未产生变更的问答或报告不创建合并项。历史 `in_place` 记录仅用于迁移和恢复读取，新任务不会再选择该模式。

# MetaWork

对话正文单一权威源（2026-11-02，ADR-0054）：账户 SQLite schema 64 的
Turn Store 保存原始输入、不可变正文及答案版本；Planner JSONL 是运行副本，
历史/展示/检索通过引用读取。Gateway 在 Planner 前提交输入，通过事务 outbox
投递答案。Memory 从全文分段沉淀，并以 Turn/input hash/answer hash 记录回执。
删除先落 tombstone、关闭空闲 Planner、清理本地副本，外部 L0 未确认前保持
`deletion_pending`。迁移无法证明来源的历史保留诊断，不进入 Memory；已验证
副本保留 7 天后再次校验并回收。专项测试和原生冒烟已通过，全仓剩余失败见
[实施与验证记录](../plans/2026-11-01-conversation-turn-single-source-design.md)。

新建 Workspace 任务的唯一准入模式是 `conversation_git`。Executor 只接收
Conversation Worktree 路径，完成后将变更封存到 Workspace 私有 Git，再由
Workspace 合并队列写回用户目录。`in_place` 仅作为历史存储和恢复读取值，
Planner/Kernel 不会为新任务发出该模式。

[English Technical Overview](technical-overview.md) | [中文首页](../../README.zh-CN.md)

MetaWork 是本仓库统一呈现的闭源商业产品。AnyFusion 是独立的开源上游；下文保留的
`AnyFusion-Pi` 及其他 AnyFusion 名称用于标识已归属组件或兼容契约，不代表本仓库的
产品身份。

> 当前实现基线（2026-10-25）：PlanningAgentPlan v9、Work Graph
> v7、Kernel event/snapshot/decision contract v5、Completion Protocol v4，
> 以及支持事务式 31→32→33→34→35→36→37→38→39→40→41→42→43→44→45→46→47→48→49→50→51→52→53→54→55→56→57→58 升级路径的 SQLite schema v58。
> v39/v40 新增 ADR-0042 定义的 Query 用量与账单事实（Query 归因上下文、计量
> span/观测、不可变价格版本、成本记录、每 Query 最终单及明细、消费 outbox/
> 回执、账单调整和稳定实例标识）；计量、账单与外部消费导出在发布门禁通过前
> 已交付 Server-side observe/shadow 与只读投影；外部消费导出仍需发布门禁。`TaskControlWorkflow` 串行完成
> event、Decision 和 application，attempt supervisor 在单一活跃顶层 Task
> 内并行启动最多四个隔离 attempt。ADR-0037 已将顶层 Task 并行扩展为
> Conversation 级单 slot：不同 Conversation 可并行，同一 Conversation 的后续
> Task 持久化排队。

> ADR-0027 至 ADR-0030 约束当前生效的 Configuration Control Plane、
> generation 级 AgentClass/Model/Harness 绑定、future A2A transport seam，
> 以及带签名和崩溃恢复的原生 update transaction。

升级收敛到以下职责链：

```text
Planner 提案 -> Work Graph 验证 -> Durable Task Coordinator 持久化与调度
-> Executor/Harness 自己运行 loop -> Runtime/Host 执行边界并记录事实
```

目标配置对每个 Work Graph generation 固定一个 immutable revision；graph
revision、deferred recovery、decision、dispatch、attempt 和 receipt 都继续引用
该 revision。Provider/Model health 是带 revision identity 的 Kernel 投影，
Runtime 与 Adapter 只上报事实，不决定 fallback。`workspaceIntent` 只描述
Workspace effect 和目标路径，供 admission 与验收使用，不是 Harness 工具
allowlist。Durable Task Coordinator 继续负责持久化 admission、执行身份、租约、结算、发布和恢复，
但不把 `read_only` 或 `run_in_target` 翻译成工具集合；Executor/Harness 自己
拥有 agent loop、工具注册和 capability request。正常 Pi Attempt 运行 Pi 的完整工具注册表
（shell、标准文件工具，以及 Executor 为该 Attempt 装配的所有扩展：web、evidence/ResultReference、pdf），
即使 Workspace 边界是只读的也是如此，且启动时绝不传入工具 allowlist；affordance 只决定装配哪些扩展。
只有显式 response-only correction 才使用缩减工具面（无工具、无 session）。Permission Profile 与 Host
sandbox 仍由 Resource/Runtime 负责实际边界。详见
[ADR-0052](../adr/0052-executor-owned-tool-capabilities-and-kernel-boundary.md)。
数据库采用 v30→v31→v32 事务升级，并与
release 验签、关闭 Task admission、dispatch quiesce、数据库备份、candidate
health check 和 rollback 协调。A2A 实现移入独立后续路线图。

MetaWork 是一个本地优先的 AI Task OS。它把自然语言需求变成可持久化、可检索、可调度、可验收的任务，让 AI 工作不再只是“回答这一轮”，而是可以跨中断继续执行、恢复上下文、规划子任务、claim executor work unit，并把最终产物交付到用户真正查看的地方。

它适合需要 AI Agent 长时间可靠工作的团队：任务有状态机，记忆有边界，自然语言主路径采用 PlanningAgent / Work Graph / Durable Task Coordinator / Executor-Harness runtime，复杂任务有拆解和验收，文件产物有记录，飞书交付有后端，真实端到端烟测可以验证用户路径是否跑通。

## 核心能力

- 唯一持久任务结论：queued、running、needs_action、succeeded、failed、cancelled；归档是独立属性。
- 中断后通过 resume context 继续，不从头重做。
- timer 仅重查由 decision ledger 标记的容量阻塞；Executor `error` 恢复使用重要节点触发的结构化 probe，不做周期轮询。
- Kernel v5 根据纯 runnable frontier 一次授权确定性的 batch；Runtime 可并行运行最多四个 sibling attempt，但不运行多 Task 优先级调度。
- 当前强制单一活跃顶层任务，避免 ControlKernel 与 work-unit dispatch 加固期间出现多任务并存的歧义。
- 通过本地 SQLite FTS 索引向 PlanningAgent 提供显式的历史任务检索。
- 将复杂任务规划为显式 subtasks、验收标准和聚合规则。
- 将工作表示为 task-owned subtask graph，排序候选 agent classes，并让空闲 executor work units claim ready subtasks。
- Planner → Work Graph → Durable Task Coordinator → Executor/Harness 是执行主链；验收与持久恢复由 Runtime/Coordinator 记录，retry、fallback 和 repair 留在 Harness 内部，不再由第二套 Agentic Loop 解释。
- 每个 Conversation 绑定一个持久 AnyFusion-Pi Planner session；已确认偏好和运行时事实通过只读查询边界按需获取。
- 生成文件自动记录为任务产物。
- 飞书回复、文件同步和 Markdown 在线预览由后端统一处理。
- 本地 Gateway 支持多个终端连接同一个 MetaWork runtime。
- 唯一产品终端界面是 `planner/AnyFusion-Pi/packages/coding-agent/src/modes/metawork-tui/` 下的 MetaWork TUI：多 Turn 对话投影、Pi 完整编辑器/主题/组件、Task Dashboard、只读 `complete_command` / `get_task_view` 查询，以及游标重放、重连、版本化斜杠命令、权限决议与取消。
- 2026-09-20 审查修复将 CLI 分发与 `main-runtime.ts` 运行时依赖分离，接通 Workspace/Conversation 导航、Task/Attempt 快照与历史分页，提供 PgUp/PgDn 有界视口滚动。权限操作先刷新权威 Task 快照，不将受理回执当成授权完成；不修改 Gateway v2 协议及 Web/飞书生产处理路径。
- 客户端只做 Gateway 客户端，不创建本地语义 runtime。此前的简版客户端模式与 `src/tui/` 下的 Ink 实现不再被任何入口选中；按 ADR-0041 删除它们是收敛的剩余步骤。客户端偏好（主题）保存在 MetaWork 配置目录。
- 提供 `npm run smoke:metawork` 烟测，默认验证同一持久 AnyFusion-Pi Planner session 的两轮对话记忆；文件产物场景可显式选择。

## 核心架构

MetaWork 是面向任务的系统，而不是纯 session agent。普通 agent session 主要回答当前这一轮。MetaWork 会判断用户输入应该保持为轻量对话、控制已有任务，还是变成一个可以调度、阻塞、恢复、检索、验收、交付和审计的持久任务。

### 已实施的多客户端架构

ADR-0031 已于 2026 年 8 月 19 日完成代码交付。TUI、Web 对话、飞书和
Unix 客户端统一使用带版本的 Gateway command/event
协议。同一认证 Account 的客户端共享一个 `AccountRuntime`，其中包含配置、
记忆、Task、Kernel、Executor 和恢复服务；不同 Conversation 继续拥有独立的
持久 Planner session、串行输入 mailbox、trace 和展示流。

当前基数关系为：

```text
ServerProcess -> RuntimeRegistry -> AccountRuntime
  -> WorkspaceDirectory -> Workspace
    -> ConversationRegistry references -> ConversationSession -> ClientConnection
```

ADR-0034 已于 2026 年 8 月 26 日接受，固定了该领域模型的进程生命周期：
`metawork server start` 是唯一拥有 Runtime 的启动路径，并独立于所有 Client
持续运行。裸 `metawork` 只启动 TUI Client，`metawork web` 只打开已有
Server 的 loopback Web origin，飞书连接由 Server 按配置持有。Server 启动时
不绑定 Workspace。已有 Conversation 在 attach/replay 时恢复不可变 Workspace
binding；本地 TUI/Web Client 把启动目录作为不受信任的 Workspace 选择提示。
`/workspace /absolute/path` 只选择当前 Client Workspace，绝不移动历史
Conversation。

TaskControlWorkflow、Execution Runtime 和启动恢复等账号级服务由
`AccountRuntime` 单例持有。每个 Account 只有一个 Kernel coordinator
负责 durable decision/application drain。每个 Conversation 只有一个执行或清理
中的顶层 Task slot；不同 Conversation 可以并行，同一 Conversation 的后续 Task
排队。不同 Account 使用独立数据根和
SQLite；现有安装以 `local-default` Account 激活。参见
[ADR-0031](../adr/0031-account-runtime-and-unified-client-gateway.md)、
[已批准设计](../plans/2026-08-18-account-runtime-unified-gateway-design.md)和
[实施计划](../plans/2026-08-18-account-runtime-unified-gateway-implementation-plan.md)。

Gateway 的详细实时投递按来源端隔离（ADR-0036）。一个 turn 的
`turn_started`、trace、Task/执行投影、权限、产物、结果与终态事件只实时投递给
发起该 turn 的已认证连接。Conversation snapshot 和 history page 是
attach/replay/读取投影，而不是跨客户端实时通知。没有实时来源的详细事件——
例如启动恢复投影或来源客户端断开后的后台事实——只是持久历史，绝不广播给所有
已附着的客户端。replay 与显式历史读取始终按 Account/Conversation 完整且不过滤
来源，因此 Web、飞书和 TUI 在 attach、刷新、切换或重连后都能恢复所有已授权
turn。Workspace 目录活动仍然是有界共享摘要，不是详细 Conversation 流。

```mermaid
flowchart LR
  User[用户] --> Surfaces[客户端入口<br/>TUI、CLI、Web、飞书]
  Surfaces --> Gateway[ClientGateway<br/>版本化 command/event]
  Gateway --> Conversation[ConversationSession<br/>mailbox 与展示状态]
  Conversation --> Account[AccountRuntime<br/>共享 runtime owner]
  Conversation --> MemoryFast[显式记忆和偏好快路]
  Conversation --> Planning[Planner Work Unit<br/>PlanningAgent]
  Planning --> Plan[PlanningAgentPlan v9<br/>Workspace 意图、目标、风险、<br/>v7 graph 或授权确认]
  Plan --> Event[KernelEvent<br/>plan_proposed]
  Event --> Workflow[TaskControlWorkflow<br/>serial decide + apply]
  Workflow --> Kernel[Durable Task Coordinator<br/>frontier、batch、资源与恢复]
  Kernel --> Decision{KernelDecision}
  Decision -->|clarification / task_control / no_action| Conversation[KernelDecisionApplier<br/>非执行状态或澄清]
  Decision -->|plan_work_graph| Executor[Kernel-authorized Executor<br/>完成工作结果]
  Decision -->|clarification| Clarify[澄清<br/>请求缺失输入]
  Decision -->|task_control| Control[Task control runtime<br/>状态、恢复、清理、解除阻塞]
  Decision -->|plan_work_graph| Runtime[KernelDecisionApplier<br/>创建或绑定任务]
  Decision -->|reject/no_action| Stop[不执行<br/>保留状态]

  Runtime --> TaskOS[Task OS<br/>TaskRuntimeService]
  TaskOS --> ExecCoord[ControlExecutionRuntime<br/>构造 scheduling snapshot]
  ExecCoord --> GraphRuntime[WorkGraphRuntimeService<br/>应用已授权 work graph]
  GraphRuntime --> Graph[Work Graph<br/>持久化 Subtasks]
  Graph --> Frontier[纯 runnable frontier<br/>依赖与 publication 事实]
  Frontier --> Batch[dispatch_batch<br/>持久 child items]
  Batch --> Attempt[AttemptSupervisor<br/>最多四个 attempt]
  Attempt --> Context[SubtaskExecutionContext<br/>直接 handoff 与选定 evidence]
  Context --> Executors[ExecutionRuntime<br/>canonical Codex / Pi execution backend]
  Executors --> Verify[Completion Protocol v4<br/>result-first assessment、delta 与 receipt]
  Verify --> Delivery[Workspace 交付和 UI<br/>TUI 进度、飞书、文件、预览链接]
  Conversation --> Delivery
  Clarify --> Delivery
  Control --> Delivery
  Stop --> Delivery
  Delivery --> User

  Session <--> Store[(本地 SQLite<br/>任务、subtasks、agent classes、<br/>work units、events、memory)]
  Workflow -. audit .-> Decisions[(kernel_decisions)]
  TaskOS <--> Store
  Graph <--> Store
  Attempt <--> Store
```

所有自然语言输入统一进入隔离的 AnyFusion-Pi `PlanningAgent`，产出严格 v8 `PlanningAgentPlan`。Work Graph 使用 v7 契约，固定一个配置 revision 并携带完整 Executor bindings；Planner 不枚举资源 claim、工具 allowlist 或 execution layer。ADR-0055 D3–D5 之后，执行控制循环（派发与容量、执行落地、失败/重试、Task 恢复、分区、沙箱、合并修复、完成与重新规划调度）由 Task Runtime 通过 `src/execution/*-policy.ts` 与唯一的 `ControlLoopPolicy` decider 拥有，根据 frontier、pending/active item、AgentClass、资源和 slot 事实协调确定性 batch；Execution 并行运行 attempt，并由 publication worker 按拓扑层、首次授权顺序和 Subtask ID 发布成果。权限门禁、恢复项、受管服务与未完成工作重试同样由 Task Runtime 拥有；不再存在 Kernel 策略类，D6 已删除操作账本，`src/control/` 只保留传输契约与 owner 事实守卫。Executor/Host 直接处理 capability policy，Kernel 不参与权限解释。

AnyFusion-Pi `PlanningAgent` 使用专用 process runner，而不复用 Executor adapter。一个 Conversation 对应一个持久 Pi session 文件。语义入口以 `--mode rpc` 启动 Planner，通过 stdin/stdout 交换 JSONL；同一 Conversation 的 writer 串行执行，避免多个进程并发写入 session 文件。交互 Pi 进程则以 `--gateway-socket` 和 `--conversation-id` 启动，在创建模型、工具或本地会话 runtime 之前进入 client-only 模式，把原始用户命令提交给 Server。Planner fork 管理服务端 RPC 对话历史和固定 system instructions；MetaWork 不从 SQLite interaction 重建提示词。Provider/Model 与 Planner 工具由 MetaWork 固定管理。语义 RPC 模式不暴露 Pi 原生文件读取工具，避免 Planner 通过源码反推 Runtime 或 Kernel 语义；交互式 client-only TUI 可为工作区问题保留只读的 `read`、`grep`、`find` 和 `ls`。所有模式都禁用 `bash`、`edit` 和 `write`。每个语义 turn 通过受限原生 `submit_planning_proposal({ plan })` 工具提交；runtime 注入 session、turn、user input 和 deterministic submission identity。rejection 是当前 ReAct turn 的结构化反馈，transport uncertain 与 rejection 严格分离；不存在 assistant 文本 proposal parser、proposal 专用 retry、repair prompt 或外层 validation loop。

上下文连续性遵循统一的 Context Bridge 契约：

```text
Pi session 历史 + 当前用户输入
  -> Planner 理解自然指代并选择 contextRefs
  -> MetaWork Context Bridge 提供有界事实
  -> ControlKernel 验证 Artifact 身份、归属、状态和哈希
  -> Runtime 将选中的文件物化到 attempt-local 输入目录
  -> Executor 只消费当前 Subtask 和已物化输入
```

现有 `get_current_session_context` 会返回有界的 interaction、Task、
Executor result 和当前 Conversation Artifact 事实。它是事实目录，不是语义
检索器，也不是第二个路由器。历史图片、报告、HTML 和文本使用
`ContextRef.kind = "artifact"`；`task_resource` 继续只表示当前 Task 资源。
Context Bridge 不返回私有发布路径、绝对 Workspace 路径或凭据。只有来源仍是
普通文件且内容哈希与持久记录一致的已发布 Artifact，才会标记为可用。

语义 RPC 不开放 Web 侦察工具。`direct_reply` 已从计划契约中移除（2026-11-10，
无兼容路径）：每个语义提案只能是 `clarification`、`task_control`、
`plan_work_graph`、`authorization_resolution` 或 `no_action`；所有实质性请求
（含领域问答、方法论/分析框架、研究、撰写、报告、产物、Workspace 变更等）都必须通过
`plan_work_graph` 路由给 Executor 完成。`no_action` 必须显式声明封闭的
`noActionCategory`（`social_or_greeting`、`preference_or_context_ack`、
`metawork_meta_help`、`explicit_no_work`），不设“普通问答/其他”宽泛出口，且准入结果
会持久化记录分类与理由以便核查。实时或依赖来源的事实、用户提供的 URL 和公开网络
研究请求直接路由给覆盖 `current-web-research` 的 AgentClass，由 Executor
执行最终 Web 检索，并通过 `contextRefs` 接收有界的当前用户输入。Shell、
语义 Planner 无法完成的 Workspace
检查、文件/Git/存储修改、认证外部操作、其他外部副作用、持久进度、监控、
产物和下游交接必须使用
`plan_work_graph`，进入 Durable Task Coordinator 调度的 Executor 路径。这是 Planner 所有的
语义路由，不新增 Session/Kernel 关键词路由。

存在技能包时，同一个判断升级为硬约束。子任务可以声明 `requiredSkills`，
即承接它的 Executor 必须携带的技能包；候选解析只保留携带全部已声明技能包的
Executor AgentClass，声明了无人携带的技能名则让提案失败而不是照常派发。
未声明技能的子任务不受技能约束，按角色自述适用场景与目标的匹配度排序：
先看技能覆盖，再看目标与角色适用场景共同指向的路由能力，最后看角色自述的
交接项。Router 的决策模型能看到每个候选携带的技能与职责，因此能优先选中有技能的
Executor；决策模型不可用时，同一排序决定兜底绑定。每轮 Planner 回合还会带一份按
配置修订渲染的路由简报（每个启用的 Executor 及其技能、路由能力与职责），Planner
无需先取回花名册就能直接点名技能与角色。

Planner 的收敛预算仍是 8 个处理轮次和 12 次非提案工具调用。超过任一预算
且尚未提交 proposal 时，Runtime 产生独立的 `convergence_exhausted` 终态，
不把它解释为 `transport_uncertain`，不生成 fallback proposal、Task、Kernel
事件或 Executor attempt；当前 turn 明确失败并提示用户重试或缩小范围。

本地 AnyFusion-Pi TUI 和 RPC runner 使用同一 vendored 应用，但承担不同角色。TUI 只连接版本化 Unix Gateway，流式展示 replay/live 的 `turn_started`、`trace_delta`、`task_projection`、执行、权限、产物、最终答案和终态错误事件；原始输入、斜杠命令、权限决议与取消请求全部进入 `ClientGateway`。只有受控 RPC runner 连接 mode-`0600` 的 `PlannerHostBridge` 提交 proposal。`ConversationSession` 重新执行 v8 schema 和语义校验，再进入 `plan_proposed → TaskControlWorkflow → ControlLoopPolicy`。client mode 和 bridge 都不能直接访问数据库、Kernel、调度、Execution 或 Executor。

Executor 健康恢复是事件驱动的。`ExecutorRecoveryRefreshService` 只检查
enabled 且持久健康状态已经是 `error` 的 AgentClass，对同一 class 的并发
刷新进行合并，单次 probe 最长 30 秒，并把有界、脱敏的恢复证据和真实
attempt 历史分开保存。成功 probe 只允许 `error -> healthy`；`disabled`
是管理锁，healthy/unverified 不会被反向巡检。触发点是 Session 启动、
planning cycle、Task resume/recovery、Executor 配置变化和
`/executor refresh [name|all]`。

Planning 与恢复刷新并行开始，但 Kernel 准入前必须等待两者汇合。相关候选
恢复时，Planner 可在同一个持久 AnyFusion-Pi Planner session 中修订一次提案。已有 Task
仍无可用 eligible class 时，Kernel 会把精确提案保存为
`waiting_for_availability` 并结构化阻塞；后续 `executor_recovered` 事实
可重新准入该提案，将 Task 转为 `ready`，不会再次调用 Planner，也不会立即
dispatch。

### 历史 Direct Reply 兼容路径

```mermaid
flowchart LR
  Current[新的语义 Planner 提案] --> Plan[plan_work_graph / clarification / task_control / no_action]
  Slash[斜杠系统命令] --> Shell[Application-Shell 命令路径]
```

`direct_reply` 动作与其 `response.directReply` 载荷已从契约中删除，没有兼容分支；斜杠系统命令继续走 Application-Shell，工作型请求走下面的持久 Task 路径，并由 Executor 产生结果。

每个启用的 Executor AgentClass 都有自己独立、绑定配置 revision 的统一能力画像。
Configuration 使用该 Executor 的有效 ModelPolicy、模型能力证据、受控 affordance、
配置声明和用户语义进行编译，并从同一个 source fingerprint 生成中文
`executors/<agentClassRef>/CAPABILITY.md`、只读标签、能力证据、路由 disposition
和 Routing Catalog 投影。最终说明书是 Planner 对该 Executor 做语义匹配的权威依据，
Catalog 是同一画像供 Validator 使用的机器可读投影，不再是另一套真相。

用户填写的自然语言原文是权威配置，用户语义覆盖冲突的系统定位与偏好。可选的
智能提炼只开放 `submit_executor_manual_proposal`，不启动 Planner MCP extension。
模型超时、不可用、未提交工具结果或返回无效 assertions 时，接口返回成功的
`source-preserved` 预览，保留原文，并继续按当前模型证据重编译画像。该降级结果
表示预览成功，不表示允许激活；任何语义变化（包括清空已有定义）都必须携带
服务端签发、并与原文及 assertions 精确绑定的 receipt。清空由受信配置路径
确定性规范化，不调用 Planner 模型；修改后的非空原文在语义规范化失败时仍不能激活。
添加或移除有效模型会
在同一草稿画像中同步增加或移除实际 Routing Capability 资格。用户可以
把已支撑能力设为优先、允许、避免或禁用，但不能创建未知能力、让无证据能力变成
可路由、扩大权限、授权未配置模型或绕过 Kernel 的具体绑定校验。

图片生成和图片编辑是受控 Routing Capability。系统已知、Provider 声明或用户对
当前有效模型确认的已注册模型能力可以形成模型证据；`gpt-image-2` 会提供
`image-generation` 与 `image-editing`。模型从 Executor 的 Fixed/Auto 模型池移除后，
对应证据和资格同步消失。Auto 的默认模型只是解析偏好，不是最终绑定；图片
Subtask 会先按必需模型能力过滤候选，再由 Kernel 选择具体图片模型，普通问答模型
即使是默认模型也会被拒绝。
图片生成和图片编辑 Subtask 必须使用 `deliveryKind: edit`。Completion Protocol
只在至少一个变更后的 PNG、JPEG、WebP 或 GIF 文件扩展名与有界签名读取一致时
认证完成；`report`、缺失、不可读或伪造图片都不能通过认证。

### 持久任务路径

```mermaid
flowchart LR
  Input[用户要求执行工作] --> Planning[PlanningAgent]
  Planning --> Proposal[PlanningAgentPlan<br/>WorkGraphProposal]
  Proposal --> Kernel[Durable Task Coordinator<br/>验证 graph 与身份]
  Kernel --> Decision[协调命令<br/>plan_work_graph]
  Decision --> Apply[KernelDecisionApplier]
  Apply --> Task[TaskRuntimeService<br/>创建或绑定任务]
  Task --> KernelRuntime[ControlExecutionRuntime<br/>构造 snapshot、应用 Decision]
  KernelRuntime --> WorkGraphRuntime[WorkGraphRuntimeService<br/>应用已授权 graph]
  WorkGraphRuntime --> WorkGraph[Work Graph<br/>持久化 Subtasks]
  WorkGraph --> Ready[Runnable frontier<br/>直接依赖已发布]
  Ready --> Batch[Coordinator dispatch_batch<br/>持久 attempt items]
  Batch --> Attempt[Attempt supervisor<br/>独立 claim 与运行]
  Attempt --> Run[ExecutionRuntime<br/>传输并执行]
  Run --> Verify[Completion Protocol v4<br/>result objects、delta 与 candidate]
  Verify --> Done{Workspace 结果是否封存？}
  Done -->|是| Result[原子记录 result、handoff、<br/>live 文件与 done]
  Done -->|不确定| Repair[Coordinator 持久恢复]
```

这就是 Task OS 路径。任务状态、恢复上下文、Coordinator 命令、Subtask 状态、WorkUnit/resource lease、产物捕获、验收和 Workspace 就地交付都在这里发生。ADR-0037 允许不同 Conversation 的顶层 Task 并行，同时每个 Task 内互不依赖的 Subtasks 仍可并行。

当前自然语言路径由 Conversation slot 约束：同一 Conversation 同时只能有一个执行或清理中的顶层 Task，后续 Task 持久化排队；不同 Conversation 的 Task 由 AccountRuntime 统一调度并可并行。普通问答、澄清、状态查询和清理命令仍可通过。调度受系统配置的 Task/attempt 上限、优先级、aging 和公平性约束，采用非抢占策略；跨 Conversation 详细上下文仍严格隔离。

### 飞书和进度展示路径

```mermaid
flowchart LR
  Feishu[飞书事件] --> Handler[飞书消息处理器]
  Handler --> Adapter[飞书 Gateway adapter]
  Adapter --> Gateway[ClientGateway]
  Gateway --> Conversation[ConversationSession]
  Conversation --> Progress[Gateway trace 事件<br/>MetaWork 里程碑 vs Executor 里程碑]
  Progress --> Cards[飞书过程卡片]
  Conversation --> Final[最终 Gateway 事件]
  Final --> Reply[最终回复卡片或富文本 fallback]
  Reply --> Files[产物上传和 Markdown 预览链接]
```

飞书进度会刻意区分 MetaWork 里程碑和具体 executor 里程碑。用户能看到当前是 MetaWork 在规划、召回上下文、调度、claim work unit，还是具体 executor 正在执行。

conversation / task 的边界很重要：

- Conversation：处理不需要 Executor 的对话连续性或状态转移（`clarification` / `no_action`），不通过 Planner 文本充当任务完成。
- Task control：查看或改变已有任务状态。适合“当前在跑什么”“继续那个任务”“清空阻塞任务”。
- Durable task：创建或继续需要执行、持久化、产物、恢复、调度或后续检索的工作。

新的语义提案在 Session ingress 拒绝 `direct_reply`。工作型请求必须由 Planner 生成聚焦的 Work Graph，交给 Kernel 授权的 Executor 完成；历史 direct reply 只读用于审计和回放，斜杠命令仍由 Application-Shell 处理。

[MetaWork Task OS 架构与策略升级方案](../archive/plans/2026-06-14-metaclaw-task-os-architecture-strategy-upgrade.md) 中的本轮主线已经进入代码：确定性任务检索索引、PlanningAgent work graph proposal、统一 `ControlKernel` authorization、持久化 subtasks、work-unit claiming、汇总与验收都已实现并有针对性测试覆盖。Executor Discovery、远程 Registry 和弹性 work-unit spawn 仍不属于当前实现；ADR-0031 的多客户端 Gateway 收敛已于 2026 年 8 月 19 日完成。

重要边界：不存在第二套策略或编排循环。TUI、Web、飞书与 Unix 输入都先进入
`ClientGateway` 和 Conversation mailbox，再由服务端
PlanningAgent → ControlKernel → Runtime 链处理；已删除 script Client。

## 当前执行器

| 执行器 | 命令 | 适合任务 | 安装要求 |
| --- | --- | --- | --- |
| Codex CLI | `codex` | 仓库修改、测试、确定性实现、带 patch 的代码审查 | 原生安装复用现有命令，不改变其安装或个人 home |
| Pi Agent | `pi` | 调研、报告生成、多步骤信息综合、agentic CLI 工作流；授权图片模型后也负责图片生成与编辑 | 原生安装复用现有命令，不改变其安装或个人 home；图片执行由 MetaWork 提供 Runner |

默认原生后端（`METACLAW_EXECUTOR_BACKEND=native`）只执行 canonical `codex-cli` 与 `pi-agent`。获批后，Runtime claim 或创建 WorkUnit，再把对应 CLI 作为统一 Runtime 的子进程启动，并把 `cwd` 设为 Kernel 授权的 Conversation Workspace；只读任务使用 Runtime scratch。该路径不扩展第三方 Executor 注册。Docker attempt 后端、attempt 镜像与 egress proxy 已在 ADR-0055 D12 中移除：`METACLAW_EXECUTOR_BACKEND=docker|container` 现在直接报错，隔离边界是可信用户进程 + Host 强制。

`pi-agent` 仍是用户可见的一个 Executor，但内部包含两个确定性的执行引擎：
普通任务使用用户本机提供的标准 `pi --mode json` 子进程；需要
`image-generation` 或 `image-editing` 的 Subtask 使用 MetaWork Image API
Runner。图片 Runner 只使用 Kernel 已授权的 Provider/Model binding，在同一
workspace 中生成经过签名校验并通过 Completion Protocol 的 PNG、JPEG、WebP
或 GIF 产物。它不是第二个 AgentClass，不启动 vendored Planner Pi，也不依赖
Pi 的 upstream image mode；用户升级本机 Pi 不会覆盖 MetaWork Image Runner。

## 前提条件

必须具备：

- Node.js `>=22.19.0`。
- npm。
- Git。
- 原生 macOS、Linux 或 Windows x64 环境。macOS/Linux 使用文件系统 Unix
  socket；Windows 使用 named pipe 和 PowerShell 安装器。
- `better-sqlite3` 的原生编译工具链。

推荐安装编译工具：

```bash
# macOS
xcode-select --install

# Ubuntu / Debian
sudo apt-get update
sudo apt-get install -y build-essential python3 make g++
```

执行器前提：

- 原生 In-place 模式要求现有 `codex` 和 `pi` 命令已在 `PATH` 中；
  setup 不安装、升级、降级或重新配置它们。
- 只有 Docker 兼容模式才需要构建或拉取 canonical attempt 镜像。

飞书集成前提：

- 飞书应用具备消息接收和发送权限。
- 将 app secret 放入环境变量，例如 `FEISHU_APP_SECRET`。
- 使用双向飞书对话时，订阅 `im.message.receive_v1`。
- 如需回传文件，开启文件上传和发送消息能力。
- 推荐使用 WebSocket 事件投递，因为它不需要公网回调 URL。
- 公网反代或内网穿透仅在 webhook 模式或外部 Markdown 预览链接时需要。

Markdown 在线预览前提：

- `integrations.markdown_preview.enabled: true`。
- 如果用户不在宿主机上打开链接，需要配置可访问的 `public_base_url`。

## 安装

macOS 原生安装不依赖 Docker，也不安装全局 Planner package。按以下顺序安装：

```bash
git clone https://github.com/IFOSR/metawork.git
cd metawork
export ANYFUSION_PROVIDER_KEY='替换为你的密钥'
export ANYFUSION_PROVIDER_URL='https://你的-openai-兼容服务地址.example/v1'
./setup.sh
metawork --help
```

macOS 上，`setup.sh` 要求 Node.js 22.19+，并直接构建仓库内检入的
`planner/AnyFusion-Pi` planner 源码（不克隆外部仓库），两者使用独立依赖树。
Pi 是开始新工作的必需智能体，Codex 是由 MetaWork 检测的可选增强，不影响
产品启动。配置、运行状态和生产 Provider 凭据都放在 MetaWork 根目录下，
默认分别位于 `~/.metawork/accounts/local-default` 和
`~/.metawork/credentials.json`。安装期间不会修改 `~/.codex` 或
`~/.pi`。

安装后的 launcher 在每次执行时读取当前目录。请从 Planner 需要检查的
仓库或目录启动：

```bash
cd /path/to/project
anyfusion
```

安装核验清单：

- `node --version` 是 `>=22.19.0`。
- `./setup.sh` 输出原生安装完成。
- `~/.metawork/credentials.json` 存在时权限为 `0600`。
- 新开一个 shell 后，`metawork --help` 可用。
- `command -v pi` 和 `pi --version` 可用；Codex 若安装则显示为可选增强。

任一仓库更新后重新运行 `./setup.sh`。如果 nested AnyFusion-Pi 有未提交
修改，安装器会保留并直接构建，不覆盖这些修改。

## Windows 安装

Windows x64 原生版本使用 named pipe 连接本地 Gateway 与 Planner Host。
事务性 NTFS Release 指针要求开启 Windows Developer Mode（或使用管理员
终端）。如果下游 Executor 只提供 Linux 工具，仍可使用 WSL2 兼容路径。

先在 Windows PowerShell 中安装 WSL2：

```powershell
wsl --install -d Ubuntu
```

如果系统提示重启，重启后打开 Ubuntu，在 WSL 内安装依赖：

```bash
sudo apt-get update
sudo apt-get install -y git curl build-essential python3 make g++

curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs

node --version
npm --version
git --version
```

然后在 WSL Ubuntu shell 内安装并验证 MetaWork：

```bash
git clone https://github.com/IFOSR/metawork.git
cd metawork
./setup.sh
metawork --help
npm run smoke:metawork
```

请在 setup 之外独立安装并登录 Codex/Pi；MetaWork setup 不应用来改变
现有 Executor 安装。

Windows 安装核验清单：

- 在 WSL Ubuntu 里运行 MetaWork 命令，不要在 Windows PowerShell 里直接运行。
- 仓库建议放在 WSL 文件系统，例如 `~/MetaWork`，不要放在 `/mnt/c/...`，这样文件和 SQLite 性能更稳定。
- `node --version` 是 `>=22.19.0`。
- 新开一个 WSL shell 后，`metawork --help` 可用。
- 默认 executor 在 WSL 内可用，例如 `codex --help`。
- `npm run smoke:metawork` 成功完成

Windows 原生开发使用 Node.js 22.19+、Git、Visual Studio Build Tools、
`npm install`、`npm run build` 和 `node dist/index.js`。原生 Release 使用
`scripts/install.ps1`；WSL2 与容器 Runtime 仍保留为可选兼容路径。

## 安装执行器

MetaWork 不内置下游执行器 CLI。你需要自己安装要使用的执行器，并确保命令在 `PATH` 中。

### Executor 配置

Executor 的注册、绑定和启用统一由 Settings 的“保存并激活”完成。斜杠命令只提供运行诊断；当前可用的诊断指令见[斜杠指令参考](commands.md)。

Executor 扩展契约：

必需的路由字段：

- `name`：稳定的 Executor 名称，例如 `research-bot` 或 `finance-research-agent`。
- `domains`：适用领域，例如 `research`、`finance`、`software`。
- `capabilities`：Executor 配置的擅长领域和路由偏好，例如 `research`、`report_generation`、`multi_tool`、`coding`、`tests`。未填写某个标签不代表物理上不能执行；真正的执行约束仍是 Provider/Model 可用性、Harness 兼容性、权限和 Runtime affordance。

建议的路由字段：

- `inputTypes`：支持输入类型，例如 `text`、`files`、`image`。
- `outputTypes`：输出类型，例如 `markdown`、`report`、`code`、`patch`、`json`。
- `primaryUseCases`：应优先路由给它的典型任务。
- `avoidUseCases`：对它优先级较低的任务，不代表操作被物理禁用。
- `riskLevel`：`low`、`medium` 或 `high`。
- `intentAffinity`：按 route intent 记录的 affinity，例如 `repo_execution`、`research_workflow`、`memory_agent_ops` 和 `general`。
- `projectUrl`：项目仓库或文档地址。

Executor 健康状态与近期结果属于动态状态。Planner 通过 `list_executor_status` 读取，不再将其保存为 AgentClass 的静态路由元数据。Runtime 在故障发生点持久化有界、脱敏的诊断事实，但不把它们被动注入每轮 Planner 上下文；用户追问执行为何失败或阻塞时，Planner 才通过显式只读诊断工具查询并用自然语言解释。

必需的运行绑定：

- `runtimeCommand`：本机 `PATH` 上可执行的命令，例如 `research-bot`。
- `runtimeArgs`：非交互运行参数，例如 `["run", "--prompt", "{prompt}"]`。
- `runtimeCheckCommand`：安装或可用性检测命令，例如 `research-bot --version`。

运行行为要求：

- 必须能非交互运行，不能等待人工输入。
- 必须能通过 `{prompt}` 或最后一个参数接收完整任务提示词。
- 最终答案应输出到 stdout。
- 失败时应返回非 0 exit code，或在 stderr 输出明确错误。
- 长任务应周期性输出进度，避免被 idle watchdog 判断为卡死。
- 文件产物应写入 prompt 中指定的任务输出目录。
- 飞书交付、文件上传和预览链接生成应由 MetaWork 后端完成；Executor 应产出本地文件，不应自己直接调用飞书 API。

可选高级 Adapter 接口：

- `execute(input)`：用结构化上下文执行任务。
- `isAvailable()`：检测 Executor 是否可运行。
- `abort(attemptId?)`：精确中止一个 attempt；整 Task 取消由 Runtime control port 枚举其全部 active attempts。
- `installSkill(pkg)`、`updateSkill(pkg)`、`disableSkill(target)`、`deprecateSkill(target)`：支持 Executor 自己的 Skill 生命周期管理。

Executor 指令统一见[斜杠指令参考](commands.md)。Executor 注册和绑定由设置激活负责，命令面只读。

### Codex CLI

安装并登录 Codex CLI 后验证：

```bash
which codex
codex --help
```

默认配置：

```yaml
runtimePolicy:
  executorIdleTimeoutMs: 300000
```

`executorIdleTimeoutMs` 是唯一的 Executor 时间边界。MetaWork 不设置 Attempt
总时长、工具调用次数、处理轮次或全局 shell timeout。stdout/stderr 会续期 idle
watchdog；Harness Driver 识别到 operation start 后暂停 watchdog，直到最后一个
operation end 才重新计时。Runtime heartbeat 只用于展示，不是 watchdog 活动。
Kernel 自动 retry 投影为非终态 `waiting_retry`，Web 会保持原 turn 运行中，并从
durable execution timeline 收敛最终状态。

### Pi Agent

在 MetaWork 之外独立安装并登录 Pi，然后验证：

```bash
which pi
pi --help
```

MetaWork 调用方式：

```bash
pi -p "<prompt>"
```

Pi attempt 默认通过统一的 `BackendExecutorAdapter` seam 在 Kernel 授权的 Workspace 或 Runtime scratch 中运行 `pi` 子进程；Docker 兼容模式仍使用 canonical `metaclaw-executor-pi:phase5` 镜像。

## Executor 与 Skill 的差异

Executor 和 Skill 是生态里的不同层。

Executor 是“谁来干活”。Skill 是“干活时带什么方法、知识和工具规范”。

Executor 是 AgentClass runtime，例如 canonical Codex CLI 与 Pi Agent。它可以作为 In-place 子进程运行，也可以走 Docker 兼容后端；它决定模型、工具链、权限、运行环境、上下文窗口、文件读写能力、非交互执行方式、成本和可靠性边界。

Skill 更像轻量能力包。它描述某一类工作应该怎么做：怎么做期货分析、怎么做代码审查、怎么跑调研流程、怎么输出报告格式。Skill 可以改善某个 Executor 的表现，但不会自动改变这个 Executor 的 runtime、权限、工具或安装状态。

Executor 的优势：

- 增加新的 runtime 边界，包括模型、工具、凭证、权限和命令行行为。
- 让 MetaWork 可以把 ready subtask 分配给最适合该工作的 executor work unit。
- 支持 planner-driven reassignment、交叉验证和审计。
- 可以接入通用 Skill 无法访问的私有系统或垂直领域系统。

Executor 的代价：

- 安装和配置更重。
- 必须明确非交互运行命令和可用性检测方式。
- 需要处理权限、超时、失败、heartbeat 和恢复。
- 多个 runtime 行为不一致时，会增加运维复杂度。

Skill 的优势：

- 更轻量，添加速度快。
- 适合沉淀可重复的方法、清单、领域启发和输出规范。
- 能提高同一个 Executor 在特定任务上的一致性。
- 运维成本比新增 runtime 更低。

Skill 的限制：

- 受限于 Executor 镜像、permission profile、受控上下文和 model gateway。
- 不能凭空获得不存在的 CLI、私有 API、浏览器能力、文件权限或企业系统集成。
- 通常提升执行质量，而不是扩展 runtime 边界。

当缺失能力来自“需要不同工人或不同 runtime”时，MetaWork 通过注册 Executor 扩展能力；当已有工人需要更好的流程、领域知识或输出规范时，通过 Skill 扩展能力。

## 运行

```bash
anyfusion
```

默认命令启动固定版本的 AnyFusion-Pi Gateway client：

- `anyfusion-planner` 由 Server 传入 Gateway socket 和稳定 Conversation ID。
- client mode 在创建模型、工具、项目资源或本地语义 session 之前分流。
- Pi 编辑器把原始文本、版本化斜杠命令、权限决议和取消请求提交给 `ClientGateway`。
- 执行轨迹区域按事件到达顺序展示安全的 Planner、路由、Kernel 和 Executor 里程碑；对话区域展示 replay/live 输出和最终答案。
- 重连从最后事件游标附着到同一 Conversation，并对 replay/live 的 event ID 去重。
- 权限请求只作为有界 UI 事实；`/approve` 与 `/deny` 只提交 request ID 和决议。
- client 不能写 Task 状态、选择策略、调度 attempt、调用 Kernel 或控制 Executor。
- 原始 v8 plan、prompt、隐藏推理、凭据和原始进程输出都保留在服务端。
- `METACLAW_STANDBY_TUI=1` 与 `src/tui/` 下的 Ink 实现已按 ADR-0041 删除；终端入口只有唯一 MetaWork TUI。

先启动常驻 Server：

```bash
metawork server start
metawork server status
```

如需从任意目录重新构建并激活所有最新组件，执行：

```bash
metawork server stop
metawork build
metawork server start
```

构建源码来自安装级 metadata，而不是用户当前的 Workspace。命令会重建 Runtime、
Planner 和 Web，保留账号数据，并原子切换 `app/current`。Server 运行时构建会直接
失败。Server、TUI 和 Web 连接前校验同一个 release identity，避免新旧版本静默
混合运行。

工作区 `dist/` 仅是构建产物，不是 Server Runtime。仓库中的
`npm run server:*` 和 `npm start` 也统一代理到已安装的 `app/current`
release，因此从源码目录执行生命周期命令不会再创建第二套 Runtime。修改源码
后，先停止 Server，再执行 `npm run setup:native` 构建并激活一个 release，
最后重新启动 Server；单独执行 `npm run build` 只会刷新工作区构建产物，不会
激活到生产 Runtime。

再独立启动任意 Client：

```bash
metawork
metawork tui --conversation <id>
metawork web
metawork web --conversation <id>
```

Server 生命周期使用显式命令：

```bash
metawork server start
metawork server status
metawork server stop
metawork server restart
```


只有 Server 持有 `runtime.lock`、Runtime、恢复和 transport listener。TUI 与
Web 读取同一份原子 endpoint manifest；没有兼容且 ready 的 Server 时，明确
提示执行 `metawork server start`。关闭终端或浏览器不会停止 Server 或已接纳
的 Task。

Server 启动时不绑定用户 Workspace。已有 Conversation 恢复不可变 Workspace
binding；本地 TUI/Web Client 通过同一条 Server-owned selection 应用启动目录：

```text
/workspace /absolute/path/to/project
```

Server 对路径做 canonicalize 和授权，查找或创建 Account Workspace，并更新
Client 的 `activeWorkspaceId`。提示不可用或被拒绝时不选择 Workspace，在创建
Conversation 前返回 `workspace_required`。attach/replay 恢复 Conversation 原
Workspace 并忽略当前 cwd；`/workspace` 不移动已有 Conversation。

`metawork web` 通过短时、单次使用的 Server launch context 传递启动目录；URL
只包含不透明 launch-hint fragment，不包含 Workspace 路径。浏览器自动建立本地传输会话后，
再通过普通的已授权 Workspace selection 路径应用该提示。HTTP snapshot、
WebSocket replay 和 live `workspace_changed` 都向现有 Web 界面返回 Server
确认的 canonical Workspace，且不缩减现有 Web projection。

Web 交互面只监听 `127.0.0.1`。正常启动会打开一个短时、单次使用的 URL
launch-hint fragment；该提示不能认证浏览器，解析后立即从地址栏移除。本地会话只用于绑定
WebSocket 和客户端状态，不代表用户账号或订阅权益；官方账号登录和权益核验仍是唯一的用户登录边界。
自动建立的会话创建 `HttpOnly`、`SameSite=Strict` 的进程级 Cookie。`metawork web --no-open` 仅为 SSH、端口转发和手工打开浏览器场景
打印兜底 token。WebSocket 在协议升级前验证 Cookie 和同源 loopback Origin；
旧 Cookie 会自动重新建立本地传输会话，而不是返回账号密码输入页或无限重连。

Web 现在采用持久 Conversation 工作区：左侧固定历史栏用于浏览有界投影，
`WebGatewaySessionRuntime` 通过 `WebGatewayAdapter` 附着到选定的稳定
Conversation。Web 不再拥有 live Runtime 或 `MetaclawSession`。清洗后的终态
turn 存放于账户 Conversation 根
`accounts/local-default/conversations/web/`。

Conversation 会在最终答案前内嵌详细执行叙事；Trajectory 使用同一份事实展示
耗时带、指标、筛选和高密度事件行。`ConversationSession` 以有界事件流展示 query
接收、Planner 生命周期、结构化意图、Kernel 决策、精确授权的
AgentClass/Harness/Provider/Model binding 和交付；WebSocket 重连先发送完整
snapshot，再发送有序 delta。现有 durable execution projector 继续提供
Subtask、attempt、验证、publication 和最新的规范化 Executor 进度摘要。
这些内容是可审计事件和 schema 摘要，不是模型隐藏思维链；secret、原始
prompt 和原始 stdout/stderr 不会进入浏览器。Planner RPC 运行期间会实时
转发安全的生命周期与工具里程碑，包括进程启动、请求接收、处理周期、模型
响应开始、工具开始/完成和 Planner 回合结束；长时间的模型处理不再等到最终
proposal 返回后才一次性显示。Web 主对话中的 `LIVE EXECUTION` 信息卡按
Subtask 分组展示 Executor、Harness、Provider、Model、当前安全步骤和耗时；
回合结束后保留为 `EXECUTION SUMMARY`。点击卡片打开 `Executor Detail` 抽屉，
抽屉使用有序安全 trace、attempt runtime 的有界进度历史和 durable
ExecutionProjector 时间线，因此重连、切换会话和回合结束后仍能查看同一条
Subtask 详情。心跳、等待依赖、等待容量和 blocked 会与真实 Executor 活动
明确区分。执行进度只是展示事实，不会成为 Completion Protocol 验收证据。

Web 展示遵循
`Conversation -> Turn -> one presentation Task -> Subtasks -> Attempts`。
一个 Turn 首次绑定的展示 Task 身份不可被后续事件替换。实时 execution 和 artifact
消息同时携带 `turnId` 与 `taskId`，浏览器仅在两者都匹配时应用更新；其他 Task
的 trace 不能创建卡片、修改状态或进入当前 Turn 的 Trajectory。Trajectory 默认
展示最新 Turn，从历史 Turn 打开时则精确选择该 Turn。已有混合历史记录只在读取
投影时过滤，不修改或删除持久 Task、trace、artifact 与 audit 事实；当前 Task 内
并发执行的所有 Subtask 仍完整展示。

执行展示统一使用 Runtime Subtask ID 作为 canonical identity。
`src/work-graph/subtask-identity.ts` 是 proposal ID 到 Runtime ID 映射的唯一纯
函数 owner；Management 在历史读取、重连 snapshot 和实时 delta 进入 Web 前
统一转换，不按标题、数组顺序或 ID 后缀猜测合并关系。因此同一逻辑 Subtask
在对话、轨迹和详情抽屉中始终只有一张卡片。

路由展示固定使用 Task generation 对应的 configuration revision。
Configuration 根据已授权 binding 解析公开的 Executor、Harness、Provider
显示名称和用户配置的真实 model ID，Management 只输出这些公开字段与规范化
的候选未入选原因。普通 Web 契约不包含内部 `modelRef`、`providerRef`、
configuration revision 或 binding fingerprint；历史 revision 无法恢复名称时
显示“历史模型信息不可用”，不会回退暴露内部引用。路由卡明确分开“最终选择”
和“未入选模型候选”，所以 Codex CLI 下某个模型未入选不再被误解为整个
Codex CLI Executor 被拒绝。

原始 `attemptId` 继续用于服务端幂等、恢复和关联，但不作为用户标签。
Execution Narrative 根据 attempt kind 和序号显示“主执行”“继续执行”“回退执行”
“结果修正”或“合并修复”，并把内部 lifecycle 状态转换为本地化用户状态。
Attempt header 在桌面和移动端都稳定分隔标签、状态和耗时。执行中的 Attempt
使用当前时间计算耗时，终态 Attempt 则冻结在不可变 receipt 的 `completedAt`，
不会在页面中继续增长。Trajectory 是只读页面，不渲染 Composer；草稿和待上传附件仍由 App 持有，切回 Conversation
后恢复。Workspace Header 提供跟随系统、浅色和深色三态主题，偏好保存在
`metawork.theme`，并在应用首屏渲染前通过语义颜色 token 生效。

Web 附件上传会把浏览器 `File` 直接经由 Management 流式写入
Conversation 作用域下的 `.uploading` 临时文件。存储层增量计算文件大小和
SHA-256，只保留用于签名识别的前导字节，并在流成功结束后原子发布数据文件和
元数据。应用上传入口不再执行原先固定的 10 MiB 图片或 5 MiB 文本限制；文件系统
容量、部署配额以及下游 Provider/模型限制仍会作为明确错误返回。语义 Planner RPC
仍会把完整图片放入 prompt 输入，但会从会话事件回显中脱敏图片数据，避免大附件被
重复写入 JSONL 控制帧。

依赖 publication 尚未完成时，Kernel/Runtime 会记录等待事实，不会错误地产生
普通用户阻塞；缺少 handoff、Result Object、workspace 状态或身份不匹配时，
会给出有界、结构化的材料化诊断。显式恢复通过
`task_resume_requested` 进入 Kernel，只有 Kernel 授权并应用
`resume_task` 后才恢复 Task/Subtask 并再次 dispatch。

Adapter 会把 `Connection error.`、`fetch failed`、socket 断开和 connection
reset 等通用 Provider 连接错误归一化为可重试的 `network` failure。仅在用户显式
Resume 时，若旧版本把最新不可变 receipt 中的失败记成了 `unknown`，Runtime
可以对该 receipt 的有界安全摘要重新执行当前归一化规则。只有摘要能够明确归一化
为网络错误时，提交给 Kernel 的 blocker category 才改为 `retry`；历史 receipt
和 Decision ledger 不会被改写，权限、材料、契约及外部副作用的恢复边界不会放宽，
普通未知错误仍保持 fail-closed，最终仍由 ControlKernel 决定是否授权
`resume_task`。

`/task resume` 的命令结果投影首个权威 Kernel Decision，不做乐观确认。只有
`resume_task` 才显示“恢复执行已开始”；`no_op`、`block_work` 和
`park_for_replan` 必须明确说明没有启动新的 Executor，并保留安全的 Kernel 原因。
`Command completed` 只代表命令处理结束，不代表 Task 已恢复或完成；真实后台工作
继续通过 Task/Subtask/Executor trace 展示。

账号启动恢复和显式 Resume 还会修复一种已知旧版 pre-apply 故障：system
Conversation binding 缺少可选的 `onDecisionApplying` 展示回调，导致 replan
的 `authorize_task_plan` application 在进入状态变更分支前被记为 uncertain。
只有错误文本、`submitted` replan request、generation 和下一 graph revision
全部精确匹配时，Runtime 才会提交 durable
`recovery_resolution_requested(retry)`，再由 ControlKernel 授权并按原 Decision
ID 幂等重放。其他 uncertain application 和外部 effect 仍保留普通显式恢复语义。

只有常驻 Server 与原生 update/rollback 共享 `runtime.lock`。Planner Host
启动时先探测活动 socket，
只回收确认 stale 的路径；停止时校验创建时记录的 device/inode，不能删除后来
替换的 socket。Planner RPC 会保留结构化 transport uncertainty 及其部分工具
审计。

原生 AnyFusion-Pi TUI 仍是裸 `metawork` 的默认 Client。Web 与 TUI 只拥有
连接和展示状态，都附着到同一个常驻 Server 所拥有的 `RuntimeRegistry`、
`AccountRuntime`、`WorkspaceDirectory`、`ConversationRegistry` 和
`ClientGateway`。`anyfusion`
和 `metaclaw` 保留为兼容 CLI alias，但 `gateway run`、`--connect`、前台 Web
和 script mode 等旧生命周期形式会被明确拒绝。Server 通过
`metawork server start` 独立常驻，TUI/Web 只作为独立 Client 连接。

运行中的 Planner、Kernel 和 Executor 始终固定使用进程启动时加载的配置
revision。Web 设置页激活仍完整执行 validate、compile、probe 和 immutable
repository activation，但新 active revision 会显示为“下次启动 revision”，
并返回 `restartRequired: true`。Planner 子进程及其 MCP server 显式接收当前
运行 revision，因此配置激活不会造成 Planner 上下文与 Kernel/Execution
策略分裂。重启 MetaWork 后新 revision 才会生效。

原生 launcher 将账户状态保存在：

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

安装级 transport 状态保留在账户根之外：

```text
~/.metawork/
├── gateway.sock
└── runtime.lock
```

Server 管理：

```bash
metawork server start
metawork server status
metawork server doctor
metawork server restart
metawork server stop
```

### 可选容器兼容验证

macOS 原生安装和日常本机使用不需要 Docker。`docker/` 工作流仅保留给
可选 Linux 兼容与 CI 验证；该模式中的容器工作目录仍为 `/workspace`，
BuildKit 同时读取 MetaClaw 与仓库内置的 AnyFusion-Pi planner 源码，并在最终镜像中
保持 MetaClaw control process、Planner process 和依赖树相互隔离。
Docker attempt 路径只是兼容模式，原生 launcher 不会启动它。

完整 Runtime image 内置 MetaClaw CLI、v8 schema、编译后的 Planner MCP server、构建后的 AnyFusion-Pi 应用、版本化 host bridge、Codex/Pi CLI 与对应配置。`docker/Dockerfile.runtime` 构建仓库内检入的 MetaClaw 与 vendored planner 源码，并把两个独立应用树复制进最终镜像。Planner launcher 与 MetaClaw 注入的 `/app/dist/planner-mcp.js` 命令都使用 `/usr/local/bin/node`，禁止存在 `/opt/anyfusion-planner/node`。默认 launcher 只启动这一个 Runtime 容器，不挂 Docker socket、不构建 sibling Executor 镜像，也不创建 attempt control network。源码变化后使用 `docker/shell.ps1 -Rebuild`；只保留 workspace/data volume。完整要求见 [Phase 5 Runtime Security](phase-5-runtime-security.md)。

## 配置

通过 Web 设置页或 `metawork config|provider|model|planner|executor` 管理命令
修改配置。激活流程会 validate、compile、probe 并生成账户级不可变 revision；
运行中的 Server 在重启后应用新 revision。当前生效指针是：

```text
~/.metawork/accounts/local-default/config/active
  -> revisions/<revision-id>/
```

不要原地编辑不可变 revision 文件。生产 Provider 凭据继续通过现有
SecretStore 接口解析，但默认由 `~/.metawork/credentials.json` 提供；
如果覆盖 MetaWork 根目录，则使用 `<install-root>/credentials.json`。Web
只显示掩码，并且只在更新时接收明文 Key；旧 Keychain 或账户 secret 文件
仅用于适用的一次性迁移。该迁移也会在升级事务的候选配置探针之前执行，否则
老安装在每次升级时都会以 Provider secret 不可用而失败。

### Span 路由决策模型

高级设置允许从已配置的 Provider/Model 中选择主决策模型和备选模型。只有明确声明
System One/Jev 兼容的模型才会出现在列表中，例如 OpenRouter 上的 Mercury、Jev
以及截图中的 Drex v1.5。所有决策模型都使用同一套 System One 输入输出协议；普通
Chat Completions 模型不能直接作为决策模型。
决策模型凭证与 Provider Key 走同一套密钥流程：
服务端写入账户 SecretStore 中**非 Provider 的 internal 命名空间**固定引用，
revision 只保存该引用，同名 Provider（例如名为 `routing-span` 的 Provider）
不会与之共享或互相覆盖；配置校验只接受该固定引用，服务端读取前还会再次核对，
也拒绝 Provider 反向引用 internal 命名空间。
Key 留空表示保留已存值。无法确认 System One 能力的模型不会进入决策模型选择器；
用户可以先补充模型描述或模型信息链接，再重新识别。仍引用已退役 Span 模型的不可变
旧 revision 在读取时继续兼容。不会改写不可变 revision 文件、持久化哈希、revision ID
或 active 指针。

启用后，服务端只对已通过共用硬过滤的候选进行评估，并在 `plan_proposed` 事件
持久入队前把有界的 `spanRouting` observation 附着在事件上；该事件已入库时直接
复用存储事件，不再发起第二次请求。凭据按提案锁定的 configuration revision 解析，
并受提案总截止时间约束。`ControlKernel` 会重新校验该 observation，仅用概率对已授权
的 AgentClass/Model 候选排序。未启用、缺少 Key、超时、HTTP 错误、响应非法、
候选不匹配或超出预算时，一律回退到确定性 resolver。每次准备捕获独立的取消信号，
下一轮替换 controller 不能恢复已取消的旧提案。用户取消会取消重规划请求；关闭中断则
保留 `applying` application 供重启恢复。Planning、评分、准入和 Runtime 使用固定 revision
的快照；无客户端的 system replan/merge replan 通过临时、仅验证的 Planner host 复用现有
Application Shell。相同事件并发准备合并结果，身份冲突直接拒绝。
服务端最多两个物理请求、128 个排队请求，移除到期等待者、拒绝迟到结果；忽略 abort 的
传输在结束前继续占用物理槽位。Span 用量只作为内部路由观测，不新增用户计费阶段。

`npm run smoke:span-routing -- --integration` 可用有效的 OpenRouter Key 对四类任务运行真实
Router 决策模型（`tests/e2e/span-router-integration.test.ts` 中的 `SpanRouterModel` +
`SpanRoutingAdvisor`）验收，每个 Attempt 只落一条决策，重放零追加模型调用。
SDK 边界把结构化 state 序列化为 JSON 字符串，并将转义计入请求预算；Mercury
、Jev、Drex 以及其他已识别模型统一使用 System One 协议。该模式需要本地开发依赖；默认 smoke
仅验证 System One 传输。

启动前导出飞书密钥：

```bash
export FEISHU_APP_SECRET="your Feishu app secret"
./anyfusion.sh start
```

## 飞书交付和在线预览

MetaWork 将“文档生成”和“飞书交付”分开处理：

- 执行器只负责把 Markdown 或其他文件写入任务输出目录。
- MetaWork 将文件记录为 task artifacts。
- 飞书后端把最终答案发回聊天。
- 如果文件上传能力可用，飞书后端会上传任务产物。
- 如果配置了 Markdown Preview，Markdown 产物会附带在线预览链接。
- 投递尝试会写入 `~/.metaclaw/gateway-audit.jsonl`。

执行器不应该直接调用飞书云文档 API。用户说“飞书云文档”或“在线预览”时，MetaWork 会要求执行器产出本地 Markdown 产物，后端负责飞书同步和预览链接。

飞书进度卡片会明确展示执行链路。MetaWork 先进行意图解析和执行准备，然后展示 planner work-graph 决策、work-unit claim 状态，以及真正启动 subtask 的执行器。这样飞书用户不会把意图解析器、planner 或 dispatcher 误认为最终执行器。

最终飞书回复优先使用 Markdown message card。长回复会拆成多张卡片；如果某个卡片 chunk 失败，MetaWork 会把该 chunk 重试为富文本 post；如果仍有 chunk 无法投递，会上传完整最终答案 Markdown 文件，避免用户只收到半截结果。

访问控制由 Gateway 处理：

- 私聊默认使用 `dm_policy: pairing`。第一个私聊用户会自动通过，后续用户可用 `metawork gateway pairing` 审批或撤销。
- 群聊默认使用 `group_policy: open` 和 `require_mention: true`。
- 在飞书聊天里发送 `/sethome` 会把该聊天记录为 `gateway.platforms.feishu.home_channel`。
- Feishu 配置只从 `gateway.platforms.feishu` 读取。

常用飞书 Gateway 命令：

```bash
metawork gateway doctor
metawork gateway pairing list
metawork gateway pairing approve <open_id>
metawork gateway pairing revoke <open_id>
```

默认预览 URL：

```text
http://127.0.0.1:8790/preview/<artifact>
```

如果飞书用户不在宿主机上打开链接，需要暴露 preview 服务并设置：

```yaml
integrations:
  markdown_preview:
    enabled: true
    host: 127.0.0.1
    port: 8790
    public_base_url: https://preview.example.com
```

## 任务工作流

用自然语言创建任务：

```text
> 对比三份合同的风险点，并生成风险矩阵。
```

MetaWork 会：

1. 判断输入是轻量对话、任务控制，还是持久任务。
2. 创建新任务或定位已有任务。
3. 检索可用的历史任务上下文。
4. 计算语义优先级。
5. 让 planner 选择 planner outcome，或构建 subtask work graph。
6. 持久化带依赖、候选 agent classes 和验收标准的 ready subtasks。
7. 为每个 ready subtask claim 一个空闲 executor work unit，并持续记录进展。
8. 保存结果摘要、文件产物和任务记忆。
9. 给出下一步建议。

当前指令清单统一见[斜杠指令参考](commands.md)，本节不再重复维护命令。


AnyFusion-Pi Gateway TUI 是默认本地入口。client 只拥有编辑器和展示状态；
`ClientGateway`、`ConversationSession`、AccountRuntime 和 ControlKernel
继续独占命令校验、语义规划、持久化 mutation 和执行权限。原 Ink TUI 完整
已按 ADR-0041 删除（原 `src/tui/` 的 Ink 实现不再存在）
的备用模块，不是第二套持续维护的前端。

## 任务检索

MetaWork 会用本地 SQLite FTS5 建立任务检索索引，让历史工作可以被重新发现。用户不需要记住准确 task id；Planner 可先用查询文本搜索，再读取明确选中的任务上下文。

命令：

当前任务搜索指令统一见[斜杠指令参考](commands.md)。

该索引是确定性读模型，不是语义路由器。PlanningAgent 决定历史任务是否相关，调用 `search_tasks` 搜索，再通过 `get_task_context` 读取选中的记录。Runtime 不根据用户措辞推断任务连续性、相关历史、时间线意图或恢复/参考模式。

## 单 Task 并发调度模型

MetaWork 为每个 Conversation 调度一个执行或清理中的顶层 Task。AccountRuntime 的 Task scheduler 从不同 Conversation 选择候选，并受 `maxConcurrentTasks`、`maxConcurrentAttempts`、每 Task attempt 上限、aging 和公平性控制；同一 Conversation 的后续 Task 保持排队。Work Graph 纯函数从依赖、Subtask 生命周期和 pending/active item 推导稳定 runnable frontier；`TaskControlWorkflow` 串行决定并立即落应用，attempt supervisor 才异步 claim/run child item。

当当前 Conversation 的顶层任务正在运行或清理时，`ControlKernel` 会将新的 durable Task 持久化排队，而不会并行启动；不同 Conversation 的 Task 可在账户容量允许时调度。Slash command 和确定性执行入口也进入统一 Kernel seam。调度不强制抢占，Task 取消、恢复和跨 Conversation 详细事件均按 immutable Task/Conversation identity 隔离。

单个已接纳的顶层任务内部可以存在多个并行 Subtasks。一个 Subtask 同时最多一个 pending/active attempt；attempt、WorkUnit 和短命 Executor 进程一一绑定。完成顺序不决定发布顺序，`awaiting_integration` 期间下游不可运行。

整 Task 取消和显式 Subtask 取消也必须进入 durable Kernel seam。取消栅栏先提交，`cancelling` dispatch/publication 在精确执行后端实例退出或确认缺失、WorkUnit 与 lease 释放前继续占用容量；晚到 outcome 只记为 `no_op`。Subtask 取消按下游闭包原子执行，不影响独立 sibling；剩余工作收束后 Task 进入 `blocked`，用户只能取消整个 Task，或通过 `/task accept-partial <taskId>` 显式接受已发布部分。

## Query 用量与账单（目标态）

ADR-0042 接受按 Query 归因的用量计量、精确 MetaCoin 账单，以及幂等的外部消费提交作为目标契约。在本计划发布门禁通过前，本节不描述已交付能力；发布顺序固定为 `observe -> shadow -> export`。

**Query** 是 Server 接受的一次语义请求，或明确启动新执行段的用户操作，是耐久的计费归因根；它不是 Task，并且可以没有 Task（澄清、规划失败、对既有 Task 的解释、纯控制请求）。一个 Query 最多通过 Kernel 授权的应用事实关联一个收费归属 Task；`TaskAssessedTotal` 只相加归属该 Task 的已终结 Query 金额，不用当前价格重算历史，也不会产生第二笔扣款。

计量保留三个正交维度 `stage`、`reason`、`resource`，彼此不相加；同一覆盖范围只汇总一个权威层级，并用 `reported`/`estimated`/`unavailable` 显式标记质量与覆盖率。缺失用量不等于 `0`。付款方（`platform`、`user_direct`、`system`、`unknown`）由可信服务端配置或可核实凭据关系决定，因此自定义 Provider 继续受支持，不因计费受限。

账单以精确有理数保存数量与单价，`1 MetaCoin = 1,000,000 microCoin`、`1 CNY = 1,000,000,000 nanoCny`，每个 Query 汇总时按 half-even 只舍入一次，阶段金额由最终总额用最大余数法分配，保证明细之和等于总额。Query 最终单不可变：本地状态 `collecting -> pending_reconciliation -> finalized`，外部状态 `not_exported -> pending -> received -> confirmed` 加 `unknown`/`rejected`。`received` 不等于已扣款，迟到成本以独立 `bill_adjustments` 事实记录，不做静默补扣。MetaWork 不保存余额，不做充值、支付、退款，也不按余额控制准入。

外部提交暴露 `ExternalConsumptionPort` 领域端口，具体协议适配放在 `src/integrations/`。最终单与 `consumption_outbox` 在同一事务写入；幂等键为 `sourceInstanceId + billId`，payload digest 覆盖账户、单位、金额、版本和归因字段。超时视为 `unknown`，用原键查询对账。Web、TUI、飞书通过可选能力 `usage_billing_v1` 的 Gateway 只读查询展示 Query 账单、Task 用量汇总和账户用量汇总（遵循 ADR-0041 只读分支规则）；客户端不计算权威价格，也不发送消费请求。只有可信部署边界、第三方幂等与状态查询、金额精度和稳定实例标识全部验证通过才允许开启 export。

## PlanningAgent、ControlKernel 和 Work Unit

自然语言 dispatch 拆成 Planner 理解、Kernel 授权和 Runtime 执行三层。除 slash command、显式 ID、路径、URL 和附件外，raw input 都进入 `PlanningAgent`；自然语言“记住”不再是快路。Planner 可按需调用只读 MCP，并通过原生 proposal 工具提交严格 v8 `PlanningAgentPlan`。Work Graph 使用 v7 契约，固定配置 revision 并携带完整 Executor bindings；授权确认只能解释同一 Task 中既有精确 request ID，不能修改 target、scope 或 grant。

- `clarification`、`task_control` 或 `no_action`：不应 claim executor work unit；历史 `direct_reply` 只用于兼容回放，新的语义提案入口会拒绝它。
- `plan_work_graph`：planner 提出一个 work graph proposal，节点是未来的 `Subtask` 记录。每个 proposal 都带有依赖、验收标准、`deliveryKind: edit | report`、受控的 `requiredCapabilities` 和完整有序的 canonical AgentClass 候选集合。`edit` 表示主要交付 Workspace/文件变化，`report` 表示主要交付报告/回答；两者都不代表只读权限，调研缓存、临时文件和普通用户态中间结果都可以产生。

`ControlKernel` v5 当前负责迁移期的 schema、priority、Task/Conversation 身份、Work Graph 和 scheduling facts，并协调 batch dispatch、Task/Subtask 取消、显式部分接受、generation replan、deferred availability、Executor recovery、partition wait 和执行后端恢复。它不决定 Harness 工具集合，也不解释 capability grant/deny/escalate；Executor/Host capability policy 直接处理这些请求。Harness 内部 retry、fallback 和 repair 留在 Executor 内部。

`TaskControlWorkflow` 是内存串行循环：决定一次、立即幂等 apply、观察结果继续，没有 inbox/账本/replay；被中断的 apply 留一条 `task_recovery_items`。`WorkGraphRuntimeService` 只持久化或投影经过 Work Graph/Coordinator 验证的 v7 revision。`ControlExecutionRuntime` 构造事实并应用协调命令；`AttemptSupervisor` 管理 durable child launch；`SubtaskAttemptRunner` 负责 attempt-aware claim、唯一 context、Completion Protocol、receipt 和 candidate commit；`WorkspacePublicationWorker` 负责稳定 Git 集成与原子 completion 发布。

旧版 `ExecutorRouter`、`ExecutorRoutingCoordinator`、`ExecutionPolicyPlanner` 以及 `IntentOrchestrator` 路由子系统已整体删除——不再有独立的 executor-selection 层。`repo_execution`、`research_workflow` 等旧 route intent 名称仅作为 agent class 排序的 affinity key 保留。

## 复杂任务策略和 Agentic Loop

MetaWork 可以把复杂需求表示成 work graph，而不是把整段需求一次性塞给一个 executor。图没有 single/multi execution mode；Planner 只在受控能力交接或必要交付边界建立多个 Subtasks。每条 `dependencies` 边同时是拓扑与 keyed `text`/`artifact` handoff contract。

`SubtaskExecutionContext` 是唯一生产 Executor 输入。Task 标题/目标仅作背景，当前 Subtask 目标是唯一操作指令，越界 sibling 只暴露标题。Runtime 不把 Task/Subtask/attempt/WorkUnit 身份及 acceptance/handoff key 交给模型复制。Completion Protocol v4 将正文交付、完成认证和安全处置分轴评估：marker、trailer、evidence 数量/长度和物理传输限制不能丢弃安全正文；普通 Workspace 和用户态文件操作允许 Executor 按任务需要执行，系统控制面、凭据、提权、设备、Docker 控制面和未授权 ResultReference 仍 fail-closed。Runtime 以 Result Object 保存 raw stream、business result 和 safe projection，并以 Gateway 分块事件交付 safe projection。

在 active session path 中，proposal 只有在 `ControlKernel` 授权并创建 durable application 后才会成为持久化 Work Graph v7 `Subtask` revision。源码使用 SQLite schema v58，支持事务式 31→…→56→57→58 升级路径，unsupported older schema 会拒绝启动。v39/v40 保存 ADR-0042 的 Query 用量与账单事实：`query_usage_contexts`（请求作用域幂等键唯一）、`query_task_links`、`execution_usage_contexts`、`metering_spans`、`usage_observations`（`(source_id, source_event_key, metric)` 唯一）、`usage_normalization_issues`、`billing_price_versions`、`cost_entries`、`query_bills`/`query_bill_lines`、`consumption_outbox`/`consumption_receipts`、`bill_adjustments` 与稳定实例标识表 `billing_source_instance`；v41 增加 usage observation 的 resolved routing identity 字段，v42 增加 `generation_replan_requests.planner_claim_token` fencing token。v43 增加导航投影、分页历史和 Gateway 分段日志及 Turn 关联索引；v44 增加 Gateway 命令准入索引与原子旧数据导入标记；v45 增加 timeout retry 的 durable Retry Wake continuation fact；v46 增加按会话最近 Task 创建时间排序的目录索引键。金额以有约束的十进制文本保存，聚合在精确金额层完成，不使用 SQLite 浮点求和。v38 用 `planner_turn_inputs` 保存一个 Planner Turn 的附件事实，使 host-bridge 提交在 Server 重启后仍可通过准入。当前 schema 还包含 immutable Result Objects、direct-edge ResultReferences、revision-pinned `artifact` ContextRefs、Planner proposal configuration-revision pin 和结果分块交付事实；v37 同时允许 `task_artifacts` 记录图片预览类型。下游只有在直接依赖 publication 成功后才进入 frontier，并通过授权引用按需读取上游结果；integration branch 不会隐式成为 sibling 基线。Certified In-place Executor 成功保存 terminal receipt、变更记录和 Workspace 引用后直接完成 Subtask；新任务不创建 isolated publication。safe uncertified body 可以先交付给用户，但不会释放下游。

已经脱离生产链路的 `ExecutionStrategyPlanner`、`ExecutionPolicy`、`MultiExecutorOrchestrator` 和 `AgenticLoopController` 实现已删除。work graph 与 work unit dispatch 成为权威路径后，这些旧实现不再参与运行时。`ExecutionAggregator` 继续供验证流水线执行结构化的多结果证据检查。

## 显式记忆

MetaWork 把显式确认的偏好、任务记忆卡片和学习候选保存在 SQLite 中。

自然语言请求不会通过代码侧启发式创建、提升或应用记忆。用户只通过显式 `/memory` 命令管理偏好。PlanningAgent 会收到有界的全局已确认偏好，并可在 Subtask `contextRef` 中精确引用某条确认偏好。

命令：

当前记忆指令统一见[斜杠指令参考](commands.md)。

## 学习循环

MetaWork 可以把成功任务、失败任务、文件产物和 executor skill 使用情况沉淀成学习候选。

命令：

当前学习指令统一见[斜杠指令参考](commands.md)。

## 开发

```bash
npm run dev
npm run build
npm test
npm run lint
npm run smoke:metawork
npm run smoke:gateway
```

`npm run smoke:metawork` 默认运行 `planner-session`：在同一个 Conversation 中发送两轮对话，确认第二轮能回忆本轮未重复的口令，并确认只创建一个持久 Manager Pi session 文件。执行器产物回归仍可显式运行 `--scenario artifact` 或 `--scenario python-hello`。烟测以原生进程运行，使用专用夹具配置目录（`METAWORK_CONFIG_HOME`）和显式准备好的 packaged Pi（`METAWORK_PI_COMMAND` 或 `desktop-tools/executor/bin/pi`）；它不会读取当前账户的生效版本，`--mode docker` 已被拒绝（ADR-0055 D12）。

`npm run smoke:span-routing` 是需要凭证的决策模型门禁：从活动 revision 的
`routing.span` Provider/Model（或显式 `--base-url/--model`）解析目标，向该
Provider 的 `/systemone` 发一次联合 `choice` 请求，并用 Server 同一套校验规则
判定；`--integration` 再走四个代表性 workload 与 SQLite replay。产品里没有硬编码
厂商模型：配置好 Provider/Model 后，任何 System One 兼容端点（例如 `way` 主机上
的 Jev）都可以直接使用。

`npm run smoke:gateway` 是不依赖外部模型凭据的生产边界门禁，覆盖 Gateway
准入、replay、重连、账户恢复和独立 Client/Server composition。跑完验收文件后，
它会从当前树安装原生发布（packaged Pi，无 vendored Planner）、启动该发布，并用
两个独立客户端走 v2 JSONL socket 协议验收：同 Workspace 目录共享、跨 Workspace
隔离、重启后的身份与目录恢复、发布自带 Web 与 session 端点，以及“Server 不会
拉起已退役 TUI/fork 进程”的守卫。

针对性测试：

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

## 目录结构

```text
src/
├── cli/            # canonical server、tui、web 与管理命令
├── client/         # endpoint 解析与独立 TUI/Web launcher
├── commands/       # Slash command 路由和命令处理
├── core/           # 窄共享基础类型和规范化 ControlFailure 事实
├── delivery/       # 验收、产物抽取、聚合检查和最终交付准备
├── execution/      # 已授权副作用：workflow apply、probe、claim、执行后端、Git publication
├── executor/       # Executor adapter，以及 AgentClass admin/seeder、prompt、skill package
├── gateway/        # 本地 Gateway server/client 和飞书 Gateway runtime
├── guidance/       # 主动引导、任务信号、引导策略和仪表盘编排
├── integrations/   # 外部集成辅助能力，例如 Markdown preview
├── intent/         # 内联资源归一化和非路由意图/材料辅助函数
├── control/        # 控制事件/决策/快照契约、结算与 owner 事实守卫
├── learning/       # 反思、周报、技能治理、晋升门禁和安全扫描
├── memory/         # 显式偏好、确定性会话上下文和 vault 导出
├── notifications/  # 通知适配器，例如飞书通知
├── server/         # 常驻 Server composition、lifecycle 与 manifest
├── planning/       # PlanningAgent 接口（AnyFusionPlanningAgent）、context builder、plan schema/词汇、校验
├── resource/       # Partition identity、冲突、permission profile 与 bounded grant 纯规则
├── session/        # Session 协调、PlanningAgent/ControlKernel wiring 与状态投影
├── storage/        # SQLite migrations 和 repositories
├── task/           # 任务状态机和 runtime
├── tui-bridge/     # 原生 Planner TUI 进程与只读 Unix JSONL bridge
├── tui/            # 完整保留的备用 Ink 终端 UI
├── utils/          # 配置、路径、日志、ID 等通用工具
└── work-graph/     # 共享 graph 类型、校验、取消闭包和 runnable frontier
```

测试按同样分区放在 `tests/<domain>/`。`src/core` 刻意保持很窄，只保留共享基础类型和共享 `ControlFailure` 事实。关键词 RuleHints、通用记忆/排序 LLM bridge、task-routing 意图猜测和旧路由子系统已删除。Active natural-language path 位于 `src/planning/`、`src/control/`、Session Application Shell、`src/execution/` 和 storage repositories。

## License

MetaWork 是闭源商业软件。对外分发前必须由公司提供正式批准的商业许可条款。
AnyFusion 衍生组件及其他第三方开源组件继续遵守各自的许可证与 NOTICE；根目录
`LICENSE` 暂时保留用于历史和第三方审查，不代表 MetaWork 整体采用该许可证。

### 任务状态评审修复（2026-10-22）

接受结果将决定、Task 审计、持久续跑和排队一并提交；发布前后校验当前图与
预约 token/version。确定交付或服务失败保持原任务失败，`/task retry` 创建关联
任务，仅补已有可复用成果的交付/服务。投影 outbox 接入既有 activity dirty 队列，
Web/TUI 要求 Task View v2 并比较 Task 版本。schema 51→52 按证据分类、写入不可变
迁移审计，并隔离旧版尚未应用的非取消操作。验证范围见
[修复记录](../plans/2026-10-22-task-state-review-fixes.md)，源码验证不代表安装包验收。

### 后续执行、可选服务规格与执行事实（2026-10-28）

后续操作把“来源”和“本次执行”分开：`sourceTaskId` 只是被引用的历史 Task，
操作本身拥有自己的 decision/attempt 身份。已完成 Task 的结论不再阻断启动、重启、
预览、验证或继续修改它交付的 Workspace；Kernel 只保留机械检查（Workspace 归属、
登记身份、revision、代码是否已发布），不再因为来源 Task 已结束而拒绝，也不再判断
一次性运行与长期服务。

`.metawork-service.json` 从来不是普通任务的前提：只有受管服务路径（显式“实现并启动”
请求，或显式 `service_start`/`update`）需要它；现在这条路径也不再强制要求。
`ManagedLocalServices.resolveServiceSpecification()` 从持久事实确定运行目标：

1. Task 已交付的产物路径确定目标项目目录；
2. 项目内的 `.metawork-service.json` 是启动契约；
3. 否则复用同一项目已记录的服务契约；
4. 否则由 `package.json` scripts/main 或入口文件发现启动方式，并记录证据。

Workspace 根目录的服务文件只有在 Task 没有交付可运行项目时才是候选，因此旧项目
不会接管新项目的运行目标。多个候选是真实歧义：Runtime 返回候选列表，不自行选择。
契约 revision 包含 `origin: manifest | discovered`，发现之后再采纳显式规格是一次
真实的 `update` 授权。

发现的启动契约不声明端口与健康检查：Runtime 分配回环端口，只在契约声明端口时传入
`HOST`/`PORT`，并把进程记录为 `running`（进程存活）。`running` 不等于 `healthy`，
公开视图不伪造访问地址。

Attempt 拥有的是整个进程组，而不只是它启动的那个进程。Executor CLI 是进程组组长，它
启动的命令、浏览器、watcher 即使组长退出也仍留在该组内；因此结算时无论取消还是正常
完成都会回收该组（SIGTERM → 有界宽限 → SIGKILL），并在 Attempt 上记录有界残留事实
（pid + 可执行文件名）。只对"比 Attempt 更年轻"的成员发信号，因此被复用的进程组 id
不会误伤无关进程。长期运行的进程必须走受管服务路径，Executor 不得留下无人拥有的守护
进程；因清理而收尾的成功 Attempt 会如实报告，而不是静默成功。修正/结果接受提交使用的
Workspace 来源是授权的 Workspace binding，不再是账户级历史 `sourceRoot`（内部 workspace
store），后者会以明确错误失败。

完成证据属于“结果”而不是“最新一次尝试”：本代内被接受或已认证的 receipt 即可证明节点完成，
之后的元数据修正失败不会抹掉它。系统原因导致的 `needs_action`（`no_authorized_driver`、
`system_anomaly`）若持久事实已证明全部必需工作完成且没有待用户处理事项，会被纠正为
`succeeded`；该边只由状态权威在系统原因下提出，并由生命周期端口在仍有 pendingAction 时拒绝，
因此不会覆盖真正的用户阻塞。恢复流程每轮会重新评估这类系统阻塞。

调度事实同样显式：`dispatch_items.terminal` 只表示该调度项不再占用调度容量，
schema 61 新增 `terminal_disposition`（`executed` / `not_started`）。资源分区或容量
让位通过 `AttemptSupervisor → markNotStarted()` 记为 `not_started`，没有 receipt、
Attempt runtime、Work Unit 或耗时。`ExecutionProjector` 的 Attempt 状态与结果由
receipt 与 disposition 推导，并区分调度尝试窗口与实际执行窗口。

用户可见的任务状态只有一套词汇：仅六态（排队/执行中/待处理/成功/失败/取消）作为
任务状态呈现，且所有位置都读取同一份 TaskView / ExecutionTimeline 事实。Dispatch、
Attempt、receipt、Subtask、工作图节点与阶段状态都是内部事实，只能用于选择进度文案和
视觉编码，不能作为状态标签或状态徽章；执行卡片因此不再显示逐卡片状态，只有 Planner
的 Turn 以阶段命名（“已完成规划，未启动执行”），不借用任务结论。进度文案必须与其
事实同时成立：终态不再叙述“正在校验…”，让位的 Attempt 不再声称执行器已启动，缺失
时间不显示耗时（或“尚未执行”），真实不足一秒显示 `<1s`。
