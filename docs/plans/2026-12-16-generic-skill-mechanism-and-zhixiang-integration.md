# MetaWork 通用 Skill 机制与知享知识库接入设计方案

**Status:** 进行中（In Progress），2026-12-16

**Plan date:** 2026-12-16

**Scope:** 通用 Skill 包的发现、物化与凭据注入机制；`AgentClass.skills` 字段激活；知享（zhixiang）企业知识库作为首个内置 Skill 包落地；设置页「技能」区块与 AgentClass 勾选。

**Related authority:** ADR-0015（Planner 拥有语义）、ADR-0020（模块归属与依赖方向）、ADR-0052（Executor 拥有工具能力）、ADR-0055（无内核目标架构）。

**External dependency:** [知享](https://wiki.metafusion.cn)（企业内部知识库，Go 服务 + pgvector）。本方案只使用其 `/api/cli/v1/*` API Key 问答接口。

---

## 1. 目标与非目标

### 1.1 目标

1. 让 **Skill 成为 MetaWork 的一等能力**：用户或发布方提供的一个自包含目录（说明书 + 脚本 + 凭据声明），能被 Executor 在执行中加载使用。
2. **不写死任何单一集成**：新增一个 Skill 只需提供包目录与配置，MetaWork 业务代码零改动。
3. 让 `AgentClass.skills`（`src/configuration/schema.ts:324`）从死元数据变为**活的绑定字段**，决定哪个角色携带哪些 Skill。
4. 落地第一个真实 Skill：**知享企业知识库问答**，打通「Executor 执行中查公司内部资料」的能力。
5. Skill 凭据**账户级隔离**：共享实例下不同成员互不串用。

### 1.2 非目标

1. 不新增配置 schema 顶层段（不动 `config.yaml` 格式，历史修订零风险）。
2. 不做 Skill 的在线市场、分发、版本升级。
3. 不做 Skill 内部代码的沙箱隔离（Skill 脚本与 Executor 同权限，遵循 Executor 权限档）。
4. 不为 Manager（Planner）启用 Skill —— AnyFusion fork 的 `noSkills=true` 策略保持不变。
5. 不实现外部 MCP Server 接入（与本方案正交，属另一议题）。

---

## 2. 现状审计

### 2.1 Executor 用的 Pi 原生支持 Skill

Executor 使用 `@earendil-works/pi-coding-agent@1.5.0`（`tools/pi-runtime/package.json:7`、`scripts/lib/packaged-pi.mjs:7`），**不是** Manager 用的 `planner/AnyFusion-Pi` fork。

已实证（本地 node 直调 Pi 内部模块）：

| 结论 | 证据 |
| --- | --- |
| 原生实现 Agent Skills 规范 | `dist/core/skills.js`、`docs/skills.md` |
| 扫描 `<agentDir>/skills`、`<cwd>/.agents/skills`、`~/.agents/skills` | `dist/core/skills.js` `loadSkills`、`dist/core/package-manager.js:2137` |
| `~/.agents/skills` 属 user scope，**不需要 project trust** | `package-manager.js:2137` 用户目录恒定处理；实测 `projectTrusted: false` 仍加载 |
| 启动时把 name/description 注入系统提示 | `formatSkillsForPrompt` → `<available_skills>` 块，实测输出正确 |
| CLI 支持 `--skill <path>`（可重复） | `dist/cli/args.js:166` |

> **对比**：Manager 用的 AnyFusion fork 在 `dist/anyfusion/planner-policy.js:95` 无条件设 `parsed.noSkills = true`，并把 `--skill` 列入 `DENIED_FLAGS`。因此本方案**只对 Executor 生效**，Planner 不受影响。

### 2.2 MetaWork 侧的既有接缝

| 组件 | 位置 | 现状 |
| --- | --- | --- |
| `AgentClass.skills` | `src/configuration/schema.ts:324` | 死元数据：只写库、被 `profile show` 打印，**运行时无消费方** |
| Skill 物化位 | `src/executor/pi-cli-driver.ts:134-151` | 只物化 `extensions/`，无 `skills/` |
| 凭据注入 | `src/configuration/runtime-private-binding-resolver.ts:176` | 有 `resolveDeepSeekSearchEnvironment` 现成范式（Provider 级） |
| attempt HOME | `src/executor/pi-cli-driver.ts:117` | `HOME: <attemptsRoot>/<attemptId>` → `~/.agents/skills` 落在 attempt 目录内 |
| 账户级 secret store | `src/account/account-paths.ts:58`（`secrets`）、`src/configuration/file-secret-store.ts` | `FileSecretStore` 存活；reference 经 sha256 映射为 `secrets/<sha256>.secret`（0600） |
| Skill 事件解析 | `src/executor/skill-usage-event-parser.ts` | 解析 `METACLAW_SKILL_EVENT` 行，**该机制本就为 Skill 预留** |
| 内置扩展打包范式 | `scripts/prepare-pi-pdf.mjs` → `dist/pi-pdf` | Skill 包照此产 `dist/skills/<name>` |

### 2.3 知享侧接口契约

`E:\metafusion\zhixiang` 的 `server/API.md` §3：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/cli/v1/chat/message` | `{"message":"..."}` → 202 `{task_id, timeout_sec}` |
| GET | `/api/cli/v1/chat/task/:task_id` | → `{status, result:{paragraphs:[{title?,content}]}}` |

鉴权 `Authorization: Bearer <api_key>`，权限 `qa`。

实测（生产 `https://wiki.metafusion.cn`）：

| 指标 | 值 |
| --- | --- |
| 提交延迟 | 0.086s |
| 端到端完成 | 4.5 – 6.6s（三次采样） |
| `timeout_sec` | 600 |
| 返回 | `result.paragraphs[].content`，**无溯源**（无 document_id / 段落定位） |

**已知行为**：检索无命中时兜底话术不稳定（"未找到相关内容" 与 "未能识别出你输入的内容" 混用）。Skill 脚本须识别并标记，不得当作答案交付。

---

## 3. 方案

### 3.1 核心决策：Skill 是自包含包，凭据由包自己声明

Pi 的 Skill 规范已允许 frontmatter `metadata` 承载附加键值。本方案扩展它，让 Skill 声明自己的凭据需求：

```yaml
---
name: zhixiang-knowledge
description: 知享企业知识库问答。查公司内部文档、规章制度、产品资料时使用。
metadata:
  requires:
    bins: ["curl"]
  credentials:
    - envVar: ZHIXIANG_API_KEY
      credential: zhixiang
    - envVar: ZHIXIANG_BASE_URL
      value: https://wiki.metafusion.cn
---
```

于是 Skill 包 = **说明书 + 脚本 + 凭据声明**，自包含。

### 3.2 凭据映射规则（规则化）

`credential: zhixiang` **只能**映射到账户级 `file-secret:anyfusion/internal/zhixiang`。

- 映射由 MetaWork 强制，Skill 包**没有选择权**，不可能指向他人凭据槽位。
- 值落在 `accounts/<account-id>/secrets/<sha256(file-secret:anyfusion/internal/zhixiang)>.secret`（目录 0700 / 文件 0600）。
- 机器级 `credentials.json` 的 `internal` 命名空间**不使用**，避免共享实例下多账户互串。

### 3.3 数据流

```text
integrations/pi-zhixiang/  或  用户目录
        │  发现（扫描内置根 + 用户登记）
        ▼
   SkillPackage { name, rootPath, credentialDeclarations }
        │
        ├─ 物化 ──▶ <attemptHome>/.agents/skills/<name>/     （Pi user scope，免 trust）
        │
        └─ 凭据 ──▶ accounts/<id>/secrets/<sha256>.secret
                     ──▶ Executor env: ZHIXIANG_API_KEY / ZHIXIANG_BASE_URL
        ▼
   Pi 启动 → <available_skills> 注入系统提示
        ▼
   模型读 SKILL.md → bash ask.sh → 知享 API → 段落
```

### 3.4 配置落点

| 内容 | 落点 | 理由 |
| --- | --- | --- |
| Skill 启用与角色绑定 | `config.yaml` 的 `AgentClass.skills`（**既有字段**，激活） | 配置自洽，不新增 schema 段 |
| 内置 Skill 来源 | `integrations/<name>/` → 发布产物 `dist/skills/<name>/` | 照 `integrations/pi-pdf` 先例 |
| 用户自带 Skill 登记 | `accounts/<id>/config/skills.json` | 独立文件，不动 `config.yaml` schema |
| Skill 凭据值 | `accounts/<id>/secrets/<sha256>.secret` | 账户级隔离 |

`accounts/<id>/config/skills.json` 形态：

```json
{
  "userSkills": [
    { "name": "my-skill", "path": "/abs/path/to/my-skill" }
  ]
}
```

内置 Skill 无需登记 —— 扫目录即得。

### 3.5 五个通用机制

| # | 机制 | 实现点 |
| --- | --- | --- |
| 1 | **发现** | `src/configuration/skill-package.ts`：解析 SKILL.md frontmatter，扫描内置根 + 用户登记 |
| 2 | **物化** | `src/executor/pi-cli-driver.ts`：`materializeHome` 拷贝到 `<homePath>/.agents/skills/<name>/` |
| 3 | **凭据注入** | `src/configuration/runtime-private-binding-resolver.ts`：按声明读 secret → 注入 env |
| 4 | **角色绑定** | `AgentClass.skills` 引用 Skill 名；planner 的 `['metaclaw-planner']` **保持不激活** |
| 5 | **设置页** | 「技能」区块：列出 Skill、显示所需凭据、填值、测连通；AgentClass 编辑器勾选 |

### 3.6 为什么不用 `--skill` CLI 参数

Pi 支持 `--skill <path>`，但物化到 `<homePath>/.agents/skills/` 更稳：

- attempt home 是 Runtime 授权目录（ADR-0024 资源分区），路径天然在边界内；
- `.agents/skills` 属 user scope，不需要 project trust 决策（`package-manager.js:2137`）；
- 与现有 `extensions/` 物化写法完全对称，代码形状一致。

---

## 4. 用户操作流程

### 4.1 首次配置（管理员 / 使用者）

```text
1. 打开设置 → 「技能」区块
2. 看到可用 Skill 列表（内置的 "知享知识库"，名称/简介/所需凭据）
3. 点「配置凭据」→ 填：
     API Key   = 知享桌面客户端「设置 → API Key」创建，带 qa 权限
     服务地址   = https://wiki.metafusion.cn（私有化部署填自己的地址）
4. 点「测试连接」→ MetaWork 调一次知享 API，确认 Key 有效、地址可达
5. 点「保存」
6. 到「智能体」→ 编辑目标角色 → 勾选「知享知识库」
7. 保存并激活配置
```

配置生效后，Executor 在该角色执行任务时自动携带该 Skill。

### 4.2 日常使用

用户无需任何额外操作。在任务里问「查一下公司的请假制度」，执行中的模型会：

```text
1. 看到系统提示里的 <available_skills>，判断任务匹配 "知享知识库"
2. 读 SKILL.md，按说明调用 ask.sh
3. ask.sh 调知享 API，轮询到完成，输出 JSON
4. 脚本识别兜底话术 → 标记 {"ok":false,"reason":"no_match"}
5. 模型据实作答：命中则引用段落内容；未命中则明确说"知识库中未找到相关内容"
```

### 4.3 换 Key / 换地址

设置页「技能」→ 该 Skill → 改值 → 测连接 → 保存。**无需重启服务**，新 attempt 立即使用新值。

### 4.4 停用

两种方式：

- 设置页关闭该 Skill（凭据保留）；
- 或在角色配置里取消勾选（Skill 不再随该角色物化）。

---

## 5. 新增一个 Skill 的具体流程

以新增 `pdf-table-extract` 为例。**MetaWork 业务代码零改动。**

### 5.1 Step 1 — 建包

```text
integrations/pi-pdf-table-extract/
├── SKILL.md          ← 说明书 + frontmatter
└── extract.sh        ← 可执行脚本（可选）
```

### 5.2 Step 2 — 写 frontmatter

```yaml
---
name: pdf-table-extract
description: 从 PDF 抽取表格为 CSV。当用户需要表格数据、统计表或结构化表格时使用。
metadata:
  requires:
    bins: ["python3"]
  credentials:
    - envVar: PDF_SERVICE_URL
      credential: pdf-service
---
```

规则：

- `name` 小写字母/数字/连字符，≤64 字符，须与目录名一致（portable 约定）。
- `description` **写清「做什么」和「何时用」** —— 它是模型唯一的路由依据。
- `credentials[].envVar` 是注入 Executor 的环境变量名。
- `credentials[].credential` 是逻辑名，MetaWork 映射到账户级 `internal/<name>` 槽位。
- 不想让模型自动调用的，加 `disable-model-invocation: true`（仅 `/skill:name` 显式触发）。

### 5.3 Step 3 — 写说明书正文

正文告诉模型**怎么用**：

```markdown
# PDF 表格抽取

需要表格数据时使用。

```bash
bash <本目录>/extract.sh "<pdf 路径>"
```

输出 CSV。若返回 `{"ok":false,"reason":"no_table"}`，说明该 PDF 无表格，不要编造。
```

**相对路径基准是 skill 目录**（SKILL.md 所在目录），Pi 会把绝对路径告诉模型。

### 5.4 Step 4 — 注册凭据（仅当需要密钥）

```text
设置页 → 「技能」→ 该 Skill → 填对应 credential 的值
```

若不需要密钥，跳过此步。

### 5.5 Step 5 — 打包

`scripts/prepare-skills.mjs` 在构建期把 `integrations/*/` 拷进 `dist/skills/<name>/`（排除 `pi-pdf` —— 它是 extension 不是 skill）。

### 5.6 Step 6 — 勾选角色

设置页 → 智能体 → 编辑角色 → 勾选新 Skill → 保存并激活。

### 5.7 Step 7 — 验证

```text
1. npm run build（确认 dist/skills/<name>/ 就位）
2. 焦点测试：物化是否发生、frontmatter 是否解析、凭据是否注入
3. 真机：用一个命中该 Skill 描述的任务，观察 <available_skills> 与模型行为
```

### 5.8 用户自带 Skill（不走发布流程）

```text
1. 把 Skill 目录放到本机任意位置
2. 设置页 → 「技能」→ 「添加本地 Skill」→ 填目录绝对路径 → 保存
3. 登记进 accounts/<id>/config/skills.json 的 userSkills
4. 勾选到角色 → 保存并激活
```

---

## 6. 改动清单

### 新增

| 文件 | 内容 |
| --- | --- |
| `src/configuration/skill-package.ts` | SKILL.md frontmatter 解析、Skill 发现、凭据声明提取 |
| `src/configuration/skill-registry.ts` | 用户 Skill 登记读写（`accounts/<id>/config/skills.json`） |
| `integrations/pi-zhixiang/SKILL.md` + `ask.sh` | 知享 Skill 包 |
| `scripts/prepare-skills.mjs` | 发布期把 `integrations/*` 拷进 `dist/skills/` |
| `docs/plans/2026-12-16-generic-skill-mechanism-and-zhixiang-integration.md` | 本方案 |

### 改动

| 文件 | 改动 |
| --- | --- |
| `src/executor/pi-cli-driver.ts` | `materializeHome` 物化 `<homePath>/.agents/skills/<name>/`；构造参数加 `skillPackagesRoot` |
| `src/configuration/runtime-private-binding-resolver.ts` | `resolveSkillCredentialEnvironment`：按 Skill 声明读 secret → 注入 env |
| `src/configuration/production-runtime-bindings.ts` | 传递 Skill 包解析器 |
| `src/server/server-composition.ts` | 传账户级 `FileSecretStore(accountPaths.secrets)` 与 Skill 包解析器 |
| `src/management/server.ts` | `GET /api/config/skills`、`POST /api/config/skills/credentials`、`POST /api/config/skills/verify` |
| `web/src/components/SettingsPanel.tsx` | 「技能」区块 |
| `web/src/components/ExecutorEditorDialog.tsx` | AgentClass 勾选 Skill |
| `web/src/api/http.ts` | API 客户端 |
| `src/configuration/default-instance-template.ts` 等 | planner 的 `skills: ['metaclaw-planner']` **保持不激活**（AnyFusion fork 禁用 Skill） |

### 测试

| 文件 | 覆盖 |
| --- | --- |
| `tests/configuration/skill-package.test.ts` | frontmatter 解析、发现、凭据声明提取、非法包拒绝 |
| `tests/configuration/skill-credential-resolver.test.ts` | 凭据映射规则化、缺凭据时不注入、secret 不外泄 |
| `tests/executor/skill-materialization.test.ts` | 物化目标路径与内容、Pi 可发现性 |

> 只跑焦点测试，不跑全量。

---

## 7. 风险与边界

| 风险 | 处理 |
| --- | --- |
| `network_target` capability 是否放行 bash 直连知享 | **未验证**（本机无 attempt 沙箱）。需真机验证；不放行则改为在 capability 授权后执行 |
| 知享兜底话术不稳定 | `ask.sh` 识别兜底短语，返回 `{"ok":false,"reason":"no_match"}`；SKILL.md 明确要求不得当作答案 |
| 知享返回无溯源 | 已在 SKILL.md 写明，模型不得编造出处 |
| Skill 脚本与 Executor 同权限 | 遵循 Executor 权限档；Skill 不引入新的执行边界 |
| Manager 侧 `skills` 字段被误激活 | planner 角色的 `skills` 保持 `['metaclaw-planner']` 且**不参与物化**；物化只对 executor 类 AgentClass 生效 |

---

## 8. 交付记录

**Completion date:** 2026-12-16

**Delivered behavior:**

1. **通用 Skill 机制**
   - `src/configuration/skill-package.ts`：SKILL.md frontmatter 解析、Skill 发现（内置根 + 用户登记）、凭据声明提取、`SkillPackageResolver` 端口。
   - `src/configuration/skill-registry.ts`：用户 Skill 登记（`accounts/<id>/config/skills.json`），账户级解析器装配。
   - 物化：`src/executor/pi-cli-driver.ts` 把 `AgentClass.skills` 列出的包拷到 `<attemptHome>/.agents/skills/<name>/`（Pi user scope，免 project trust）。
   - 凭据注入：`src/configuration/runtime-private-binding-resolver.ts` 按声明读**账户级** secret，注入 Executor 环境变量；缺失不阻断绑定。
   - `AgentClass.skills` 字段激活：设置页可为角色勾选技能；planner 角色不参与。
2. **知享 Skill 包**（`integrations/pi-zhixiang/`）
   - `SKILL.md`：说明书 + frontmatter 凭据声明 + `metadata.verify.command`。
   - `ask.sh`：提交任务并轮询；识别知享不稳定兜底话术 → `STATUS: no_match`；原始 JSON 透传由模型解析。
   - `verify.sh`：连通性测试（提交探针并立即取消）。
3. **管理面**
   - `src/management/skill-service.ts` + 端点：`GET /api/config/skills`、`POST /api/config/skills/credentials`、`POST /api/config/skills/verify`、`POST|DELETE /api/config/skills/user`。
   - Web 设置页「技能」区块（`SkillSettingsPanel.tsx`）与 AgentClass 技能多选。
4. **发布**：`scripts/prepare-skills.mjs` 把 `integrations/*` 拷进 `dist/skills/<name>/`，已挂入 `npm run build`。

**Validation:**

| 项 | 结果 |
| --- | --- |
| `npm run lint`（tsc --noEmit） | 通过 |
| `web` tsc --noEmit | 通过 |
| `npx tsup` 构建 | 通过 |
| `node scripts/prepare-skills.mjs` | `Prepared 1 skill package(s): zhixiang-knowledge` |
| 焦点测试 `tests/configuration/skill-package.test.ts` | 11 项通过 |
| 焦点测试 `tests/configuration/skill-credential-resolver.test.ts` | 6 项通过 |
| 焦点测试 `tests/executor/skill-materialization.test.ts` | 2 项通过 |
| 焦点测试 `tests/management/skill-service.test.ts` | 7 项通过 |
| 回归对照（`tests/configuration/` + `tests/executor/` + `tests/management/`） | 改动前 119 failed / 639 passed → 改动后 119 failed / **665 passed**；失败数未增，失败均为分支既有的 Windows 路径兼容问题（ADR-0055 D13），新增 26 项全过 |
| 真机链路：知享 API | 提交 0.086s；端到端 4.5–6.6s；`timeout_sec` 600 |
| 真机链路：`ask.sh` 命中/未命中分流 | 本地 mock 验证：命中 → `STATUS: ok` + 原始 JSON（引号/方括号/换行零损坏）；未命中 → `STATUS: no_match` |
| 真机链路：`verify.sh` | 有效 Key → 「连接正常」exit 0；无效 Key → 「API Key 无效」exit 1；未配置 → 「未配置 API Key」exit 1 |
| 端到端：真实 Pi 发现物化后的 skill | 真实 attempt home + 真实 Pi 加载：发现 `zhixiang-knowledge`，name/description 正确注入 `<available_skills>`，diagnostics 为空 |
| **真机（非安全上下文）：实时推送** | 发消息后**不刷新**页面即更新：长度 1579→1681、消息与 TASK DAG 实时出现、子任务显示「知享助理」、「执行中 · 15 步」 |
| 真机：`crypto.subtle` 可用性实测 | `isSecureContext: false`、`crypto.subtle: undefined`、`crypto.subtle.digest()` 抛 `TypeError: Cannot read properties of undefined (reading 'digest')` |
| 部署（192.168.0.100） | 镜像 `0.1.27.22-local` 本地构建；容器 `metawork-local` 运行中；旧容器 `metawork-local-prev-0.1.27.21-local` / `-0.1.27.20` 保留可回滚；工作区可写层（用户文件不在任何卷中）已备份并恢复 |
| 真机：运行中实例 `GET /api/config/skills` | `{"skills":[{"name":"zhixiang-knowledge","origin":"builtin","credentials":[{"credential":"zhixiang","envVar":"ZHIXIANG_API_KEY","configured":true}],"verifiable":true}],"rejections":[]}` |
| 真机：运行中实例 `POST /api/config/skills/credentials` | `{"ok":true}`，值落到 `accounts/<id>/secrets/<sha256>.secret` |
| 真机：运行中实例 `POST /api/config/skills/verify` | `{"ok":true,"verifiable":true,"detail":"连接正常"}` |

**Closing commit:** 待定

**实施过程中修正的缺陷:**

1. **内置 Skill 根目录漏了开发态 fallback**：`resolveBuiltinSkillRoots()` 只指向 `app/current`，扫不到仓库的 `integrations/` 与 `dist/skills/`，表现为设置页「本机暂无可用技能」。改为复用 `server-composition.ts` 里既有的 `applicationRoot` 解析（发布态 `app/current`，开发态仓库根）。
2. **`integrations/pi-pdf` 被误报为损坏的 Skill 包**：它是 Pi extension 不是 Skill 包（没有 SKILL.md）。改为**无 SKILL.md 的目录静默跳过**，只有「有 SKILL.md 但内容不合法」才记 rejection。
3. **同一技能在多个根下重复列出**：`dist/skills/<name>/` 与 `integrations/<name>/` 是不同目录但 frontmatter 的 name 相同。改为按 **skill name** 去重（与 Pi 的 `loadSkills` 一致），realpath 去重作为软链场景的兜底。
4. **`fs.cp` 的 `mode` 参数不收 `0o700`**（抛 RangeError）：改为拷贝后显式 `chmod`。
5. **连通性测试硬编码 `/bin/sh`**（Windows 上不存在）：改为按平台与可用性依次尝试 `bash` / `sh` / `cmd.exe`；Skill 的 `verify.command` 改用 POSIX 解释器 `sh`。
6. **Skill 脚本在 Linux/macOS 上因 CRLF 全部失效**：Git for Windows 的 `core.autocrlf=true` 会让 Linux 侧 checkout 也产生 CRLF；dash 读 CRLF 脚本时空行里的 `\r` 变成命令名、`set -eu` 的 `-u` 带回车（`verify.sh: 8: command not found` / `set: illegal option -`）。修法三层：`.gitattributes` 加 `*.sh text eol=lf`（源头）、`prepare-skills.mjs` 打包时规范化、Executor 物化与服务端连通性测试各用一份规范化副本（不改用户原始目录）。
9. **Web 客户端在非安全上下文整体不可用**：`crypto.randomUUID()` 只在安全上下文（HTTPS 或 localhost）提供，通过局域网 IP 以明文 HTTP 访问实例时（如 `http://192.168.0.100:8788`）该方法不存在，点开会话时 `observation-manager` 抛 `TypeError: crypto.randomUUID is not a function`，会话视图整个黑屏。修法：新增 `web/src/utils/uuid.ts`，原生实现优先、缺失时用 `crypto.getRandomValues()`（任何上下文都可用）拼出同格式的 UUID v4；替换全部 11 处调用点（`api/ws.ts` 4 处、`observation/observation-manager.ts` 4 处、`components/OfficialAccountPanel.tsx` 2 处、`preview/document-viewer.ts` 1 处）。
10. **同一根因的第二处：实时推送完全失效**（发消息后对话区不动，只有刷新才更新）。`crypto.subtle` 与 `crypto.randomUUID` 一样只在安全上下文存在；`observation-manager.ts:112` 的 `crypto.subtle.digest('SHA-256', body)` 抛 TypeError → 基线加载失败 → `reset()` 退避重试 → 服务端重推基线 → 又在同处抛错 → 无限循环；基线缺失使 `store.apply` 的增量补丁全部被判 `'reset'` → 实时更新一条都应用不上。刷新后能看到内容，是因为初始内容来自 HTTP 拉取而非 WS 基线。修法：新增 `web/src/utils/sha256.ts` 提供纯 JS SHA-256 降级实现（原生优先），`observation-manager.ts` 改用 `sha256HexAsync`；**完整性校验本身保留**，只是换实现，不因环境缺失而跳过校验。
11. **同一根因的另两处**：`provider-secret-state.ts` 的 API Key 指纹在非安全上下文**静默失效**（`crypto.subtle` 缺失时返回 undefined），Provider 身份 key 退化为依赖明文，Key 一改身份就变 —— 改用同一降级实现；`MemoryAssetsPanel.tsx` 的 `navigator.clipboard` 同样只在安全上下文可用，点「复制全文」抛 TypeError —— 加空值保护并给出可操作提示。

**降级实现的正确性保证**：`web/src/utils/sha256.ts` 的纯 JS SHA-256 必须与原生逐字节一致，否则基线校验会误判。`tests/web/sha256-fallback.test.ts` 用 Node `crypto.createHash` 交叉验证标准向量、UTF-8、全字节序列、100KB 大块与 padding 边界（55/56/63/64/65/119/120 字节），14 项全过。

**两处配置变更分类契约的调整（用户已确认）:**

7. **`AgentClass.skills` 改为热生效**：原契约把 AgentClass 上白名单外的字段（`skills` / `mcpServers` / `plugins`）判为「工具级变更，需重启服务」。这会让「设置页勾选技能」永远保存不了 —— `restart_required` 返回 HTTP 409 拒绝保存，草稿随页面刷新丢失，重启后配置未变，再次保存仍被拒，形成死锁。改为把 `agentClasses.*.skills` 列入 hot path：Skill 每次 Attempt 物化，用的是任务 pin 的 `configurationRevision`，与 `modelPolicy` 同一语义（新任务用新修订、老任务留在旧修订）；Executor 的权限档仍界定脚本边界，绑定 Skill 不扩大边界。同步更新 `configuration-diff-classification.test.ts`（3 处）与 `standard-agent-configuration.test.ts`（1 处）的断言，其余「任意工具字段需重启」的守护保留（`plugins`、权限参数、后端 command 仍需重启）。
8. **首次保存死锁**：分类器借 `buildExecutorConfigurationCandidate` 构造比较基线，而该函数会校验模型引用存在性 —— 新实例播种的 `modelRef: default-model` 尚不存在，抛错被 catch 吞掉后该 AgentClass 掉出「受管变更」名单，其 `permissionProfileRef` / `plannerAffordances` / `routingCapabilities` 被误判需重启，保存被拒。改为在 catch 分支用**标准化后的基线**比较（`modelPolicy` 等本就豁免结构比较），使「配置尚未完成」不再被当成「结构变更」。

**未完成 / 后续:**

1. **出网策略未在真实 attempt 中验证**：`network_target` capability 是声明性规则，bash 直连知享是否放行需真机确认（Windows 本机无 attempt 沙箱）。
2. **知享知识库内容为空**：实测用的 API Key 绑定的公司没有已入库文档，检索质量无法验收；兜底话术不稳定是知享侧 query-rewrite 的行为，建议知享团队排查。
3. **未提交**：按用户要求保持本地修改，未 commit、未 push。

---

## 9. 第二轮：技能进入 Planner 路由依据与 Executor 取数规则（2026-12-18）

### 9.1 根因

第一轮交付后，「Executor 每次都读工作区文件」的现象没有消失。真机排查（容器 `metawork-local`，逐 attempt 检查）确认：

- **技能机制一直是好的**：每个真实 attempt 的 `<attemptHome>/.agents/skills/zhixiang-knowledge/` 都在，Pi 把 name/description 注入 `<available_skills>`，Executor 的凭据环境也齐。隔离实测（直接跑 Pi + 真实 attempt home）能取回知识库原文。
- **断点在 Planner 下发的工序单**：旧工序单写的是「通读工作区三份 .moved 源文件：《公司请假规则.md.moved》…」，Executor 照做。路由本身没错（`executor_bindings_json` 里知享助理排第一），Executor 的 `responsibility` 也已经写着「必须先由本角色检索，不要改用工作区文件或公开网络推测」。
- **但 Planner 看不到「这个角色带着一个技能」**：技能描述写在 `SKILL.md` frontmatter 里（随发布产物变化，不是配置字段），能力画像不带它 —— 画像只覆盖 Model / affordance / 声明 / 用户语义。于是 Planner 既没有「知识库检索」这个能力信号，也就没有理由写出「先检索」的工序单。

### 9.2 交付行为

1. **技能目录随修订钉住**（`src/configuration/skill-catalog.ts`、`configuration-service.ts`、`file-configuration-repository.ts`）
   - 激活时解析一次配置引用的技能目录，写入修订的 `skills.json`（受 `revision-manifest.json` 的哈希保护）。同一修订的画像不再随磁盘漂移。
   - `ConfigurationSnapshot.skills` 携带该目录；旧修订没有该文件时按「只有技能名、没有描述」降级。
   - 解析失败（包损坏、磁盘不可读）不阻断激活：技能在物化阶段同样会缺失。
2. **技能进入能力画像**（`src/routing/executor-capability-profile-core.ts`、`executor-capability-manual.ts`、`executor-capability-profile.ts`、`configuration-catalog.ts`、`src/routing/types.ts`）
   - 只有本 AgentClass 真正携带的技能进画像；`sourceFingerprint` 覆盖技能，手册与路由目录仍同源同指纹。
   - 技能描述渲染进手册的 `## 稳定能力` 段（Planner 侧画像压缩只丢「适合任务」「不适合或应交接」「路由说明」）；路由目录条目带机器可读的 `skills` 字段。
3. **Executor attempt 上下文带技能使用规则**（`src/executor/prompt-builder.ts`、`local-cli-executor-adapter.ts`、`runtime-private-binding-resolver.ts`、`src/configuration/types.ts`）
   - attempt 上下文列出本 Executor 实际物化的技能（名称 + 描述），并声明：事实来源由技能覆盖时先经技能取回原文，工作区副本 / 缓存文件 / 公开网络只作补充；工序单点名某个文件或来源并不使它成为权威来源。
   - 技能清单来自运行时绑定（按 AgentClass 解析，与物化同源），不依赖修订是否钉住目录。

### 9.3 验证

| 项 | 结果 |
| --- | --- |
| `npx tsc --noEmit -p tsconfig.json` | 通过 |
| 焦点测试 `tests/configuration/skill-catalog.test.ts`（新增 5 项） | 全过 |
| 焦点测试 `tests/routing/executor-capability-profile.test.ts`（新增 3 项） | 全过 |
| 焦点测试 `tests/routing/configuration-catalog.test.ts`（新增 1 项） | 全过 |
| 焦点测试 `tests/configuration/file-configuration-repository.test.ts`（新增 2 项） | 全过 |
| 焦点测试 `tests/executor/prompt-builder-context-layering.test.ts`（新增 2 项） | 全过 |
| 焦点测试 `tests/configuration/configuration-service.test.ts`（新增 1 项） | 全过 |
| 回归对照（`tests/configuration/` + `tests/routing/` + `tests/executor/prompt-builder-*`，TZ=UTC） | 改动前 HEAD 基线 123 failed / 424 passed → 改动后 106 failed / 455 passed；**无新增失败**，并顺带修好 21 项过期夹具导致的失败 |
| 部署（192.168.0.100） | 镜像 `0.1.27.24-local` 本地构建；容器 `metawork-local` 运行中；旧容器 `metawork-local-prev-0.1.27.24-local`（0.1.27.23 镜像）保留可回滚；工作区发布目录 `/root/xlsun` 从容器可写层备份恢复 |
| 修订钉住技能目录 | 新修订 `revision-ecf59ff7-…` 含 `skills.json`（zhixiang-knowledge + 描述），`planner.json` 的能力画像 `## 稳定能力` 段含「可用技能（描述即路由依据）」 |
| **真机：Planner 的工序单** | 新工序单为「由具备知享知识库检索技能的 Executor（executor-acf506b7）检索公司内部已入库的请假制度/假期规定相关文档…**不得用公开网络资料或工作区文件冒充内部资料**」＋「综合知识库检索结果回答…**知识库正式内部资料为首要依据**，工作区文档为整理稿性质」。对照旧工序单「通读工作区三份 .moved 源文件」——不再读工作区副本 |
| **真机：Executor 的 attempt 提示词** | attempt 的 Pi session 内可见 `Skill usage rules (they decide HOW you obtain the facts; they override any file or source named in the goal): - \`zhixiang-knowledge\`: 从企业知识库（知享）检索公司内部已入库文档…` |
| **真机：Executor 的工具轨迹** | 1 次 `read`（技能 SKILL.md）＋ 1 次 `ls`（技能目录）＋ 11 次 `sh ask.sh "<关键词>"`；**零次工作区文件读取**（session 内无 `.moved` / `公司假期政策.md` / `公司请假规则`） |
| **真机：知识库原文** | `STATUS: ok` + 真实段落（事假 2 小时起；病假按原标准 70% 工资 + 证明材料；婚假入职后 1 年内一次性连续使用、试用期不适用；丧假 3 天等），来源标注为「通用请假制度」「2024版【上海&厦门】考勤管理制度」 |

### 9.4 实测中暴露的三个问题（与本轮改动无关，未修）

1. **结果验收缺执行说明**：检索子任务的正文落在中间 status 消息里，最终回复没有可验收的业务正文，Runtime 判 `uncertified_result`；契约纠正轮返回 `no_body_to_validate`，任务停在 `result_acceptance_required`。知识库检索本身成功（报告已安全保存），断的是交付验收链。
2. **中断任务不结算 → 实例自锁**：两个上一轮遗留的任务卡在 `needs_action`，其 `task_recovery_items` 停在 `retry_authorized` 且 `apply_attempts` 已达上限（不再重试也不结算），于是会话槽一直被占、`recoveryInProgress` 永远为真、配置激活与任务取消全被挡住；产品路径的 `cancel_task` 在该实例上不返回。
3. **实例重建会丢工作区发布目录**：`/root/xlsun` 在容器可写层里（不在任何卷中），重建容器即消失，启动期的服务恢复因 `realpath('/root/xlsun')` 失败而阻断实例启动。重建脚本已改为先从备份恢复该目录再启动。

**运维动作（已执行，需知悉）：** 为解除实例阻塞，对那两个中断任务做了就地结清（任务与子任务置 `cancelled`、派发项置 `cancelled`、终态缺回执的补一张 `cancelled_or_stale` 回执、释放会话槽），并把两条 `retry_authorized` 的恢复项按产品自身的终态语义改为 `assumed_applied`。这是**运维手工结清**，不是产品路径 —— 上述第 2 点仍需产品侧修。

**Closing commit:** `856b4e0d`（feat(skill): 技能描述进入 Planner 路由依据与 Executor 取数规则）


---

## 10. 第三轮：技能成为路由约束（2026-12-18）

### 10.1 根因（真机逐 attempt 排查）

第二轮让 Planner **看得见**技能之后，工序单已经写对（"使用 zhixiang-knowledge 技能…不得以工作区文件替代知享检索"），但**实际执行者错了**：

| 环节 | 事实 |
| --- | --- |
| 工序单 | ✅ 正确：明确要求用知享技能检索，绑定链第一位是知享助理 |
| 准入期能力过滤 | ⚠️ 三个角色**编译后能力完全等价**（配置里 `routingCapabilities: []` → 兜底规则按 `plannerAffordances` 推断出相同的 current-web-research + document-processing + workspace-engineering），三者都"合格" |
| 执行期语义路由 | ❌ 运行时只给模型 `agentClass/provider/model/modelId` 四个标识（`span-router-model.ts:110-152`，**没有能力/职责/技能**）→ 按名字猜，选了"分析师" pi-research |
| 实际执行 | ❌ pi-research 无该技能、无凭据，在容器里 `ls /app/dist/skills/` 翻到脚本硬调 **7 次全部 `missing_api_key` 失败**，子任务仍标 `completed`；汇总子任务拿到的"知享来源"其实是工作区底稿里上一轮的旧内容 |

结论：**技能没有参与机械路由**。它只是 Planner 的语义线索，而选人由一个看不见技能、能力也看不见的模型决定。

### 10.2 交付行为

1. **工序单新增 `requiredSkills`**（`src/work-graph/types.ts`、`src/core/types.ts`、`src/planning/planning-agent-plan-schema.ts`）
   - Zod 用 `.default([])`：JSON Schema 里**仍是 required**（Pi 一定输出这个字段），解析时又自动补默认值（历史提案与测试夹具不受影响）。
   - 老提案由 `normalizePlanningAgentPlanInput` 补 `[]`。
2. **准入期按技能筛候选**（`src/routing/plan-routing-candidates.ts`）
   - 只有携带全部所需 Skill 的 AgentClass 才进入候选组；候选为空 → 准入失败。
   - 需要 `ControlConfigurationView.agentClasses[].skills`（新增投影），用**绑定期的 `string[]`**（`AgentClassDefinition.skills`）而不是画像描述版，避免"名字对但包未物化"的假阳性。
   - 效果：筛选后候选只剩一个 → `span-router-model.ts:45-54` 单候选**零模型调用直接选** → 结构上不可能误选。
3. **Planner 侧校验**（`src/planning/planning-agent-plan-validator.ts`）
   - 重复声明 → `contains duplicate Skill`；无人承载 → `no_skill_capable_agent_class`（fail closed）。
4. **语义路由模型拿到技能**（`src/routing/span-router-model.ts`、`src/routing/router.ts`、`src/account/account-router-dispatch.ts`）
   - 候选携带的技能与工序声明的技能进入决策模型的 state，覆盖"多个角色带同一技能"的情况。
5. **持久化**（`src/storage/current-schema.ts`、`src/storage/schema.ts`、`src/storage/subtask-repo.ts`、`src/execution/work-graph-runtime-service.ts`、`src/server/server-composition.ts`）
   - `subtasks` 表加 `required_skills_json`；schema 68→69。
   - **实测确认**：`ALTER TABLE ADD COLUMN` 不可行（SQLite 会重排 CREATE TABLE 语句并丢掉换行，而 `assertDatabaseSchema` 逐字比对 DDL）→ 重建表并从旧库取回索引/触发器原样重建。
   - **升级改为链式**：`prepareDatabaseSchema` 原本只升一步，67 版的库会停在 68 而起不来；现在循环升到当前版本。
6. **Executor 侧**（`src/execution/subtask-execution-context.ts`、`src/executor/prompt-builder.ts`）
   - attempt 上下文渲染 `Required skills`；与实带技能交叉核对（缺了就要求如实报告）。
   - 两条规矩：技能调用失败必须报告为失败、不得说成"检索无果"；只有你携带的技能目录可用，别处同名脚本没有凭据。
7. **文档**：ADR-0018（技能成为路由约束）、ADR-0021（工序单新增字段）、ADR-0027（修订与持久化）、`CONTEXT.md`（Required Skills 词条）、`docs/current/technical-overview.md`。

### 10.3 验证

| 项 | 结果 |
| --- | --- |
| `npx tsc --noEmit -p tsconfig.json` | 通过 |
| 焦点测试 `tests/planning/planning-agent-plan-validator.test.ts`（新增 5 项） | 全过 |
| 焦点测试 `tests/planning/planning-agent-plan-normalizer.test.ts`（新增 4 项） | 全过 |
| 焦点测试 `tests/routing/plan-routing-candidates.test.ts`（新增 2 项） | 全过 |
| 焦点测试 `tests/routing/span-router-model.test.ts`（新增 1 项） | 全过 |
| 焦点测试 `tests/executor/prompt-builder-context-layering.test.ts`（新增 4 项） | 全过 |
| 焦点测试 `tests/storage/schema-upgrade.test.ts`（新增 1 项 + 链式改造） | 全过 |
| 回归对照（`tests/planning/` + `tests/storage/` + `tests/routing/`，TZ=UTC） | HEAD 基线 46 failed → 改动后 46 failed（**零新增失败**） |

### 10.4 真机验证（192.168.0.100，镜像 `0.1.27.25-local`）

| 项 | 结果 |
| --- | --- |
| 部署 | 镜像 `0.1.27.25-local`（源码 `c796332b`）；容器 `metawork-local` 运行中；回滚点 `metawork-local-prev-0.1.27.25-local`（0.1.27.24 镜像）保留 |
| **schema 68→69 升级** | ✅ `schema_version=69`；`subtasks.required_skills_json` 已加；`idx_subtasks_task` 与三个 `observation_dirty_subtasks_*` 触发器完整保留（链式升级生效） |
| **Planner 填了 requiredSkills** | ✅ 子任务 `required_skills_json = ["zhixiang-knowledge"]` |
| **候选按技能筛** | ✅ 绑定链**只剩知享助理**（助理与分析师被技能约束筛掉） |
| **路由不再靠猜** | ✅ `single eligible Router candidate executor-acf506b7/...; no decision-model call` —— 单候选零模型调用 |
| **实际执行者** | ✅ `executor-acf506b7`（知享助理），不再是 pi-research |
| **attempt 携带技能** | ✅ `<attemptHome>/.agents/skills/zhixiang-knowledge` |
| **attempt 提示词** | ✅ 含 `Required skills: zhixiang-knowledge` |
| **Executor 工具轨迹** | 1 次 `read`（SKILL.md）+ 20 次 `bash`（多组关键词检索）；**零次**读工作区文件 |
| **知识库命中** | ✅ 15 次 `STATUS: ok` + 6 次 `no_match`；最终答复含检索关键词清单与命中表（年假按工龄 6/10/15 天、事假 2 小时起、病假 70%、丧假 3 天/1 天等），全部来自知享原文 |
| **凭据注入** | ✅ attempt 环境含 `ZHIXIANG_API_KEY`；首调有一次 `missing_api_key`（模型先读 SKILL.md 里的凭据说明所致），随后正常 |

### 10.5 自查发现（第三轮提交后）

第三轮部署并真机验证通过后，对实现做了一轮只读自查（对照 HEAD 基线逐项 diff + 读关键代码路径），发现并修复三处：

1. **路由读候选技能时会崩**（真 bug）：`account-router-dispatch.ts` 写成 `configuration.agentClasses[ref]?.skills` —— 可选链只保护了第二级。配置视图缺 `agentClasses` 时（测试以 `as any` 伪造的最小配置）第一级访问直接抛 `TypeError`，路由在读候选时崩掉，整批 attempt 无法派发。改为 `configuration.agentClasses?.[ref]?.skills`。真机未暴露（生产配置视图总有 `agentClasses`），是补跑 `tests/account/` 时被抓出来的。
2. **路由层与配置层形成类型环**：`SkillDescriptor` 定义在配置层却被路由层引用，而配置层本就从路由层引用 `RoutingCapabilityId`。Skill 属于路由语义，故把 `SkillDescriptor` 移到路由层，配置层单向引用。
3. **Skill 名规则散在三处**（包的 frontmatter、用户登记、工序单声明各写一份正则）。工序单原先只校验长度 —— 一个拼错的名字会一路走到准入期才以"无人携带"报错，误导 Planner。规则提为路由层 `SKILL_NAME_PATTERN`，三处共用；工序单声明按同一规则校验（zod + Work Graph 结构层）。

另外查证了两处**不是**问题：候选指纹（`candidateSetFingerprint`）与路由输入哈希（`routeInputHash`）都只取 4 个字段，不含新增的 `skills` / `requiredSkills` —— 不会因为新增字段导致 Kernel 重算不一致而回退到确定性默认。

### 10.5.1 生产镜像（0.1.27.27）

| 项 | 内容 |
| --- | --- |
| 镜像 | `registry.cn-shanghai.aliyuncs.com/metafusion/anyfusion-runtime:0.1.27.27` |
| digest | `sha256:ab1610b627b1e1e6e5ada96df89bf16d63cd31caad99cce2c989eb16c564a8a9`（2.72GB） |
| 源码 | `84b41b12`（功能分支 `local/container-deploy-integration-squashed`） |
| 构建机 | 192.168.0.100（Docker） |
| 镜像内容核对 | `dist/templates/default-instance/`（默认配置模板 v1）在镜像内 ✓；`dist/skills/zhixiang-knowledge` ✓；schema 70 迁移链、派发排序、路由简报、完成标记补全、执行层技能校验（`skill_package_unavailable`）均在镜像内 ✓ |

**构建机的两处环境适配**（不入库）：

1. 直连 `registry-1.docker.io` 被拒（connection refused / i/o timeout），构建起不来。
   绕法：把 `# syntax=docker/dockerfile:1.7` 的 frontend 与 `docker:27-cli` 基础镜像
   经可达镜像源拉到本地再改回官方 tag：
   `docker pull docker.m.daocloud.io/docker/dockerfile:1.7 && docker tag ... docker.io/docker/dockerfile:1.7`；
   `docker:27-cli` 经 `docker.1panel.live` 拉取（daocloud 对它 denied）。
   `node:22.19.0-bookworm-slim` 本机已有。
2. 阿里云 registry **不接受 BuildKit 的 attestation manifest**
   （`unknown manifest class for application/vnd.oci.empty.v1+json`），推送会在
   attestation 一步失败。构建加 `--provenance=false --sbom=false` 后推送正常。

### 10.5.2 模板接错路径（0.1.27.28 修复）

托管/k8s 部署的首启走 `install-cli install`（全新卷）或复用已有配置（重新部署），
**不走** `METAWORK_CONTAINER_BOOTSTRAP` 分支 —— 模板因此只在 server 的容器引导
分支生效，托管部署的首启永远拿不到它。接线错误，不是「已有配置不覆盖」的设计。

修复（`2668b1f8`）：

- install-cli 加载镜像内模板，有则以其作配置骨架；缺失或坏了都不阻断安装
- 部署方提供的 provider **取代**模板自带的 provider 集合（模板里的 provider
  指向开发机专属端点，凭据只是占位值，继续用会一直 401）；取代的只是「用哪个
  模型」，角色职责语义、技能绑定、适用/交接场景、偏好链原样保留
- install-cli 的 ConfigurationService 注入技能包解析器 → 首启修订钉住 skills.json
- 模板里 enabled 但缺凭据的 provider 写明确占位值（设置页替换）

| 项 | 内容 |
| --- | --- |
| 镜像 | `registry.cn-shanghai.aliyuncs.com/metafusion/anyfusion-runtime:0.1.27.28` |
| digest | `sha256:51cb03018b7a691382a7e23a22a795642230e009c3bf2395f9f029172e82ca60` |
| 源码 | `2668b1f8` |

**部署须知**：重新部署（复用数据卷）仍会保留旧配置 —— 模板只播种没有配置的账户，
这是「不覆盖用户改动」的设计。要用新模板需删除实例/数据卷重建；重建后知享 key
要在设置页的技能区块重新配置一次（账户级凭据随卷重建而重置）。

### 10.5.3 模板含凭据的安全形态（0.1.27.29 + official-server 1.5.27）

要求是「模板含所有（含凭据），新实例只填技能的 key」。密钥不能进模板：模板会进
发布镜像、进仓库，随之分发。所以安全的形态是**模板声明用哪个槽位，部署环境把
凭据注入那个槽位**：

- 部署环境注入模型凭据（`METAWORK_PROVIDER_URL/KEY/MODEL`，与 install-cli
  既有的 provider 环境变量同名）：实例启动时写进自己的凭据库，并把**所有角色**
  的模型绑定改指到该模型
- 为什么连模型绑定一起改：模板的模型绑定指向开发机专属端点（智谱公网 + 内网
  Qwen/JEV），部署环境里那些端点不可达、凭据也只是占位值。只补密钥仍不可用。
  改的只是「用哪个模型」，角色的职责语义、技能绑定、适用/交接场景原样保留
- 复用模板里同 provider、同 modelId 的模型条目：同名模型会渲染成两条（Pi 的
  `models.json` 里 `provider.models` 出现重复 id），Executor 运行时绑定校验要求
  "selected Model must exist exactly once"，直接失败
- 官方服务把模型凭据以 `METAWORK_PROVIDER_*` 注入实例 Deployment

| 镜像 | digest | 源码 |
| --- | --- | --- |
| `registry.cn-shanghai.aliyuncs.com/metafusion/anyfusion-runtime:0.1.27.29` | `sha256:1c595955b8bd2f5304760c0125f8e80bb1093a86c2ed7e0465cc95eeae0934e3` | `76ce0e51` |
| `registry.cn-shanghai.aliyuncs.com/metafusion/official-server:1.5.27` | `sha256:0147cace7aaaac4ae3fac4d564282c47bcebb10b344ca58cd26f512eb39b2d7d` | `76ce0e51` |

真机验证（全新实例，无机器级 credentials.json，只注入模型凭据）：模板播种 →
模型凭据进槽位 → 角色绑到 custom-model-1-1 → 用户**只填知享 key** → 提问 →
派发知享助理 → 知识库检索命中 → 带原文与来源的答案。

### 10.5.4 模板直接取当前环境配置，含凭据（0.1.27.32 + official-server 1.5.28）

最终形态（简化）：**模板 = 当前环境正在生效的那份配置 + 当前环境的模型凭据**。

- `scripts/prepare-default-template.mjs` 从当前环境的 active 配置 + credentials.json
  生成 `templates/default-instance/seeded/`（含凭据），随发布镜像分发；**不入库**
  （gitignore），仓库里留不含密钥的骨架，换环境时重新生成
- 播种时把模板自带的 provider 凭据写进实例自己的凭据库（已有非空凭据不覆盖）
  → provider 立刻可用，**新实例除技能 key 外不需要任何配置**
- 撤回部署环境注入（官方服务把 MODEL_API_KEY 注入实例）：它会覆盖模板自带的凭据，
  而那把 key 的智谱账户已欠费（403 account overdue），注入反而坏事
- 官方服务 1.5.27 含注入逻辑，**生产不可用**；1.5.28 是撤回后的版本

| 镜像 | digest |
| --- | --- |
| `registry.cn-shanghai.aliyuncs.com/metafusion/anyfusion-runtime:0.1.27.32` | `sha256:1443eef59f0732ff8b62e0428262d1d59ff86859117d1d50544d2db93714a63a` |
| `registry.cn-shanghai.aliyuncs.com/metafusion/official-server:1.5.28` | `sha256:6c2acd1aea10b575142e26a64a9624c35a2be04c45e0aef8663837e554bfe734` |

真机验证（用**镜像里的 dist** 起全新实例，无机器级 credentials.json）：模板播种 v2
→ 凭据自动写入（custom-model-1 49 字）→ 用户只填知享 key → 提问 → 派发知享助理
→ 知识库检索 → 带来源的答案。

### 10.6 未完成 / 后续

1. **Web 展示未做**：工序单要求的技能没有出现在工作图展示里（`work-graph-presentation-projector.ts` 的展示形状未加 `requiredSkills`）。后端投影已具备数据，只差展示层。
2. **"技能调用失败"仍只靠提示词**：用户已选"只加提示词规则"。Skill 脚本失败不产生活动证据（`METACLAW_SKILL_EVENT` 协议未接入知享包），运行时无法从事实判定失败，只能靠模型如实报告。
3. **角色能力仍等价**：三个角色的 `routingCapabilities` 都是 `[]`，靠兜底规则推断出相同三项。本轮靠**技能**维度区分角色；若将来出现"多个角色带同一技能"，仍需语义模型判断（已把技能喂给它）。
