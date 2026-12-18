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
