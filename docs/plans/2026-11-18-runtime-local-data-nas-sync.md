# 实例数据本地化 + NAS 异步同步（local-sync 数据模式）

- 日期：2026-11-18
- 状态：实现完成（代码默认仍为 pvc 模式，生产切换经 `RUNTIME_DATA_MODE=local-sync` 显式开启），待部署验证。
- 授权：用户提出实例提速需求——数据放 Pod 内本地盘（不绑节点），用户数据异步同步到 NAS 做持久化；确认接受「冷启动 1–3 分钟恢复」与「节点故障丢最近几分钟数据（RPO=同步间隔）」两个取舍，同步间隔 60 秒。

## 背景

实例数据盘此前 NAS（~46ms/事务 fsync 往返，卡顿主因）→ ESSD 云盘（~1ms）。
用户仍嫌慢，且明确要求**不与节点绑定**：Pod 完全可抛弃，NAS 是事实源，
本地写速度，冷启动从 NAS 恢复。生产排查发现两个旧实例仍建在 NAS 上（旧版
服务所建，10Gi `cloud-nas-cnfs`），已由用户手工 close 清理。

## 设计

Pod 结构（`RUNTIME_DATA_MODE=local-sync`）：

```
Pod（实例）
 ├─ init: restore   ── 本地空且 NAS 有快照 → 恢复到 /data；随后清 -wal/-shm
 ├─ main: server    ── /data（emptyDir，读写全本地 μs 级）；不挂同步卷（实例间隔离）
 └─ sidecar: sync   ── 60s 周期同步到 /sync/mw-rt-<id>（NAS RWX）+ preStop 终止前强制同步
```

同步内容（三档，全部幂等、单步容错）：

1. **SQLite 一致性快照**：`find /data -name '*.db'|'*.sqlite*'` 逐库经
   `node:sqlite DatabaseSync.backup()` 写 NAS（临时名 + 原子改名）——杜绝
   拷贝活库造成的不一致；
2. **git 工作区镜像**：`.git` 目录逐个 `git push --mirror` 到 NAS 裸仓
   （增量）；
3. **其余文件增量**：按 `.stamp` mtime 只拷变更文件（记忆文档、附件等；
   删除不传播，恢复可能复活已删文件——接受，注释已写明）。

恢复：init 容器在本地目录为空时先 `cp` NAS 的 `rest/` 与 `db/` 回 `/data`
（db 覆盖 rest，自含完整数据），再删除遗留 `-wal/-shm`（快照自含完整状态，
旧 WAL 属于不一致状态）。服务端启动脚本（清锁 + app/current 链接）不变，
在 init 之后执行。

生命周期语义：

| 事件 | 行为 |
|---|---|
| 运行中 | 全本地读写，μs 级 |
| 计划内停止（停机/升级） | sidecar preStop 强制同步一次，丢失窗口 ≈ 0；`terminationGracePeriodSeconds` 300s |
| Pod 重建/换节点 | init 从 NAS 恢复（约 1–3 分钟，取决于数据量） |
| 节点整机故障 | 丢最近一个同步周期（默认 60s） |

## 服务端改动（`official-server/server.js`）

- `RUNTIME_DATA_MODE`：`pvc`（默认，现状不变）| `local-sync`。配套环境变量：
  `RUNTIME_SYNC_PVC`（默认 `metawork-runtime-sync`）、
  `RUNTIME_SYNC_INTERVAL_SECONDS`（60）、`RUNTIME_LOCAL_DATA_SIZE`（emptyDir
  sizeLimit，25Gi）、`RUNTIME_TERMINATION_GRACE_SECONDS`（300）、
  `RUNTIME_SYNC_MOUNT`（官方服务挂载同一同步卷的路径；设置后 admin close
  连带删除实例 NAS 子目录）。
- 创建管线 `storage` 步：local-sync 下不再创建实例 PVC，改为校验共享同步卷
  存在（缺失 → `sync_pvc_missing`，实例落 failed 可重试）。
- `sandboxDeploymentManifest`：volumes 换 `emptyDir + sync PVC`；新增 restore
  init 容器与 sync sidecar（均只挂 data+sync；main 不挂 sync，用户代码触不到
  其他实例快照）；terminationGracePeriodSeconds。
- admin close：local-sync 且配置 `RUNTIME_SYNC_MOUNT` 时删除 NAS 子目录
  （close 语义 = 实例全部持久数据删除）；未挂载则跳过并记日志。
- `detectTemplateDrift` 不变：模式切换后存量实例自然显示「重建实例」，即
  cutover 路径。
- pvc 模式全部代码路径不变（默认值兜底）。

## 集群侧前置（ops，一次性）

`deploy/k8s/sandbox-baseline.yaml` 增加 RWX 同步卷 PVC
`metawork-runtime-sync`（`cloud-nas-cnfs`，1Ti）。启用模式前 `kubectl apply`
；官方服务 Deployment 如需 close 清理 NAS 目录，追加同一 PVC 挂载 +
`RUNTIME_SYNC_MOUNT=/sync`。

## 验证

- **数据同步生命周期演练（WSL，真实 SQLite/git/文件系统执行渲染脚本本体，
  `test/local-sync-scripts.test.js`，3/3 通过）**：
  | 场景 | 数据路径 | 结果 |
  |---|---|---|
  | 重新部署 / 版本更新 / 停机恢复（Pod 重建，本地空） | restore 从 NAS 快照恢复 | ✅ DB 行、git HEAD、记忆文件全部还原 |
  | 容器崩溃重启（emptyDir 随 Pod 保留，本地非空） | restore 跳过，本地现态继续 | ✅ 本地数据未被触碰 |
  | 停机 / 升级（preStop 终止前强制同步） | 最后写入进快照后 Pod 才终止 | ✅ 恢复含最后写入 |
  | Pod 硬删 / 节点故障（无 preStop） | 快照停在最后同步周期 | ✅ preStop 覆盖内的写入在、未同步增量丢（RPO=间隔） |
  同步产物三件套逐一核验：SQLite 快照可打开且行数正确（checkpoint 后主文件
  自含）、git 镜像 HEAD 与源仓一致、rest 文件内容一致。
- **本轮演练揪出两个真实 bug（已修复）**：
  1. `DatabaseSync` 调用缺 `new`——`node:sqlite` 强制构造调用，缺即抛错被
     `catch` 吞掉，**SQLite 备份从未执行过**（`&& mv` 永不触发）；
  2. `node:sqlite` 22.x（22.19/22.23 实测）**没有 `backup()` 方法**——改为
     `PRAGMA wal_checkpoint(TRUNCATE)` 后只拷主文件（checkpoint 后主文件自含
     完整状态，之后的写入进新 `-wal` 不污染拷贝），兼容全部 22.x。
  附带修复：脚本构建器抽到 `sandbox-scripts.js`（路径可注入，容器内缺省
  `/data`、`/sync` 不变），服务端改 import；转义错误（`\\$(...)` 导致 shell
  不展开）一并清除。
- `official-server` 测试 57/57（新增：local-sync 模式端到端——创建→running 的
  模板断言（emptyDir/sync 卷、restore init、sync sidecar + preStop、grace
  300s、不创建实例 PVC）+ close 不删 PVC 且标记 closed；跨数据模式更新防护——
  模式不一致时视图隐藏入口、升级 409 `data_mode_conflict`）。
  （WSL 侧全量套件 60 项中另有 1 项环境相关失败，按用户指示未追查；本地
  Windows Git Bash 侧同代码 57/57。）

### 自查发现并修复（2026-11-18）

1. **增量同步 mtime 竞态（数据丢失窗口）**：原实现把 `.stamp` 打成扫描结束
   时刻，扫描期间在写的文件（mtime 介于旧戳与新戳之间）下轮扫描会被永久
   漏掉。修复：扫描前记 `NOW`，扫完 `touch -d @NOW`，在途修改下轮必然重扫。
2. **git 扫描重复**：`find /data /workspace` 对同一卷重复列目录（/workspace
   是 /data 的 subPath），mirror 推送做双倍功。修复：只扫 /data（两种
   workspaceRoot 配置下 .git 都在其内，maxdepth 不变）。
3. **跨数据模式原地更新（切换期高危）**：模式是全局 env，切换后存量实例点
   「更新」会把模板整体换成另一类卷——云盘→emptyDir 会让数据留在盘外不可见。
   修复：`runtimes.data_mode` 列记录实例创建时模式（旧行缺省视为 pvc）；
   upgrade 对模式不一致返回 409 `data_mode_conflict`；provision 更新续跑路径
   同守卫；`sandboxView` 在不一致时隐藏更新/重建入口并暴露 `dataModeMismatch`；
   控制台对不一致实例显示迁移指引。迁移路径 = close + 重建（与升级门禁文案
   一致）。

### 已知限制（如实）

- `rest/` 增量不传播删除：恢复可能复活已删除文件（重建后可再删）。
- 同步瞬间正在写的非 DB 文件可能截断入快照（下一周期重扫自愈；SQLite 不受
  影响——它走 backup API）。
- NAS 子目录容量无自动回收：仅 admin close 清理；长期运行需关注 NAS 用量。
- local-sync 的 emptyDir `sizeLimit`（默认 25Gi）超限时是 kubelet 驱逐而非
  写入报错，表现为 Pod 重启进入恢复流程。

集群侧待办：ops apply baseline PVC → `RUNTIME_DATA_MODE=local-sync` 切换 →
真实实例冷启动恢复与 60s 同步观测。

## 推送批次（2026-11-18）

- 镜像 `official-server:1.5.20` 已推送
  （digest `sha256:add4a719bc0f7fcb16589a7a0e271c0427980ece892a67d7de4d6b895755e3f7`）。
  **1.5.19 作废**：Dockerfile 按文件清单 COPY，漏了新增的 `sandbox-scripts.js`，
  镜像内 import 失败 CrashLoop（`ERR_MODULE_NOT_FOUND`）；修复清单后以 1.5.20
  重发（镜像内已验证文件存在）。教训：新增源文件必须同步检查 Dockerfile 清单。
- 镜像 `official-server:1.5.19` 已推送（digest
  `sha256:6a4319ce5e14c47626a0bf86ac4e3546e36efaa2e7b549e8ffebd8a6d19645c1`，
  WSL Docker 构建，`--provenance=false --sbom=false`，部署清单已同步 tag）。
- 代码提交：`cf117eb8`（分支 `local/container-deploy-integration-squashed`，
  含 2026-11-17 控制台/订阅批次与 2026-11-18 local-sync 批次，22 文件）；
  `cbf4ef7c`（Dockerfile 修复）。
- 集群升级与 local-sync 启用（用户执行）：apply sandbox-baseline（同步卷 PVC）
  → set image 1.5.20 → 注入 `RUNTIME_DATA_MODE`/`RUNTIME_SYNC_MOUNT` 与同步卷
  挂载 → 老实例确认数据后 admin close（云盘/PVC 一并删除）→ 用户侧重建即
  local-sync 实例。
- 实例镜像线：`anyfusion-runtime` 0.1.27.1 → **0.1.27.2**（模型调用超时自动重试）→
  **0.1.27.3**（模型调用报错文案简化）→ **0.1.27.4**（记忆引擎补兼容补丁：
  `memory/tdai-metawork-compat.patch` 未生效导致引擎缺 `/v3/metawork/*` 路由，
  记忆写入/召回/用量 drain 全 404；digest
  `sha256:97cd9d3c03db9b9f17df6a1d554540986cb8c3ed5e2bab7460ae59068cc2a1b0`），
  版本号走实例自己的 0.1.27.x 线，与平台安装包 GitHub Release 版本无关联；
  均已推送 ACR。`RUNTIME_IMAGE` 已由用户切至 0.1.27.1 并更新实例；
  0.1.27.5 推送后用户切 Secret 并点更新即可。
- **0.1.27.5**（配置快照撕裂修复，digest
  `sha256:604a897599a1c3b8af12839b420fe82efe60f0f2335a44e5e8a1d785fc201fca`）：
  逐文件快照会把配置的「激活指针 + 激活日志」拷成不成对的一对，恢复后实例
  启动被 `configuration_recovery_blocked` 拦下。修复引入
  `scripts/local-sync-config.mjs`（随实例镜像提供）：配置目录整体复制 → 按仓库
  `recover()` 同口径校验（日志/指针对 + 激活版本清单哈希）→ 通过才原子发布；
  撕裂副本丢弃并保留上一份好快照。同步时逐文件增量排除配置目录，恢复时整目录
  还原（覆盖旧式快照里的坏副本；无快照时清空配置目录，由应用按 bootstrap
  重新播种，实例仍可启动）。
- **0.1.27.6**（激活指针符号链接修复 + Runtime 恢复自愈，digest
  `sha256:2bc7a8d5cf2a7d22321b7618d24506ae0c3aa49c5bf5fa34504985c94938f547`）：
  配置的激活指针 `active` 是指向 `revisions/<id>` 的**符号链接**（不是写着版本号
  的普通文件）。此前同步用 `find -type f` 跳过链接 → 快照缺指针；协调器也按普通
  文件读指针 → 判定不一致 → 从不发布配置快照。恢复后配置带着「已提交日志 + 完整
  版本目录、却没有指针」，启动即被 `configuration_recovery_blocked` 拦下。修复：
  协调器按 `readlink` 读版本、`cpSync` 用 `verbatimSymlinks` 保留相对目标；增量
  同步纳入符号链接；Runtime 侧 `recover()` 在「提交日志已写但指针未切换」时补完
  切换（目标版本完整才自愈，真正损坏才阻断）——激活在两步之间被终止、Pod 重建、
  快照不完整这三类中断都不再让实例永远起不来。
- **0.1.27.9**（公开模型目录失败不缓存，digest
  `sha256:45bc36ead56c4c382bad47510f8f1eca62a745cbd5badc1fbda717aa8fcc9897`）：
  「新增模型」第一次报「OpenRouter 未找到所选模型」、第二次就成功——根因是公开
  目录的**首次拉取失败**（集群到 openrouter.ai 不通或被限流），失败结果被当作
  有效快照缓存；失败快照没有 fetchedAt，TTL 判定失效，第二次调用重新拉取成功。
  修复：只有拉取成功（status==='ready'）才写内存/磁盘缓存；失败结果只用一次即
  丢弃。能力描述整理侧另有兜底（`resolveSummarizationModelFacts`）：目录里没有
  该模型时用模型标识兜底，目录未就绪与「目录里没有这个模型」分开报错。
- **0.1.27.10**（恢复不再清空配置 + 报错分别归因 + 429 限流可重试，digest
  `sha256:c9e7dd16e47c12c7a556d5fa4f6cc90a6acb3b9f8fc6684dbed711f8bc610e0f`）：
  ① 恢复路径在**没有配置快照时不再清空本地配置**（清空会让应用重新播种
  bootstrap，用户在设置里配好的 Provider 与模型全部丢失——真实事故）；
  ② 模型调用失败时把本地通道与官方兜底**分别归因**（超时 / 上游 HTTP 状态 /
  未登录官方账号 / 权益不可用 / 上游限流），原始原因进服务端日志；
  ③ 上游 429（限流）单独归类并在本地调用侧自动重试一次，官方服务透传
  `official_ai_rate_limited`。
  附带修复构建链路：`.dockerignore` 放行 `.tmp/pi-pdf-python/**` 与
  `.tmp/pi-pdf-dependencies/**`（它们是构建输入），此前排除导致每次容器构建都要
  联网下载嵌入式 Python，外网不通时构建直接失败。
- 记忆引擎补丁失效根因：Windows 检出把 `memory/tdai-metawork-compat.patch` 转成
  CRLF，`git apply` 报 corrupt 而 prepare 管线失败，引擎检出停留在补丁前状态
  （`.dockerignore` 只排除 node_modules，故过期检出被原样打进镜像）。
  修复：`npm run prepare:memory-engine` 重新检出并应用补丁（GitHub 直连不稳时
  remote 走 `https://gh-proxy.com/https://github.com/...`），并加
  `.gitattributes` 的 `*.patch text eol=lf` 防复发。
- **0.1.27.11–0.1.27.14**（2026-11-18/19 中间构建，均已推送）：随分支上记忆设置
  草稿模型同源可选、能力标注与类型补齐（`d373e2b9`、`02be8215`、`87a9ad83`）及
  429 归因批次逐步滚动；**0.1.27.14** = `87a9ad83`，是 0.1.27.15 之前的最后基线。
- **0.1.27.15**（丢失分段自动隔离收敛，digest
  `sha256:da7576a7b655ad67ac6d8cbf0049b3e53ca0f2a25b10e558e967ed3ec615abae`，
  代码 `a4af7809`）：Pod 重建/快照恢复遗失个别分段文件时，维护改为主动扫描索引
  并逐段隔离（空墓碑文件沿用原分段序号范围替换索引条目），日志收敛而不再永远
  ENOENT；丢失数据不可恢复打 `journal_segment_quarantined`，同流存活分段照常
  压缩回放，后续追加序号连续。契约由「压缩等待源字节恢复」改为「隔离并收敛」
  （方案 B）。实例更新后下一次维护即清理存量丢失分段。

## 推送批次（2026-11-19 支付界面）

- 镜像 `official-server:1.5.26` 已推送（digest
  `sha256:501abfaaa0d64f158f3d00ec2212074607b93c5026d358014d274172615e67c7`，
  代码 `35abd3c4`）：控制台「扫码支付」区块在支付成功或订单被取消后不再滞留
  页面。原实现有两个出口漏收：支付成功时保留区块当收据，但二维码内容已清而
  `.qr` 的白底方框仍在（页面留一个空白方块）；订单列表的「取消订单」只关服务端
  订单，不碰区块。修复后统一由 `hidePayment()` 收尾（停轮询、清状态、清空
  文案与动作区），并补上服务端关单/退款时收起并停止轮询。
- 验证：本地假 OPC Hub + 官方服务，浏览器端到端跑通两条路径——订单列表
  「取消订单」后 `#pay-panel` 与二维码均不可见、列表显示「暂无待支付订单」；
  扫码支付后 Hub 回调付款，3 秒内区块消失并提示「支付成功，权益已开通。」，
  截图确认无空白白框残留。
- 镜像 `anyfusion-runtime:0.1.27.16` 已推送（digest
  `sha256:7a1adb5ad3d4d86e919c2db595ea4175e3e8f3b945379f9564db9b0a4a1d2b57`，
  代码 `35abd3c4`）：应用内「账户」面板（`web/src/components/OfficialAccountPanel.tsx`，
  随 `web/dist` 进实例镜像）同源修复——取消订单时收起对应二维码（否则它指向
  一张已作废的订单），轮询补 `closed`/`refunded` 分支（订单作废后二维码不再
  一直挂着）。该面板的二维码在独立 dialog，支付成功时已随 `payment` 置空关闭。
- **0.1.27.17**（v0.1.33 基线，digest
  `sha256:635137ae5600d2fb900af27c12e8f64f34e2b4a11dfbc895a949c3983735ee0b`，
  源码 `6f3c7432`，构建机 `192.168.0.100`）：在**专用构建机**（192.168.0.100，
  Ubuntu 22.04 + Docker）上从 `main` 的 v0.1.33 提交构建，随镜像带入
  v0.1.32/v0.1.33 的规划修复——`noActionCategory` 闭合契约（`no_action` 必须
  报备类别，分析/研究/写作一律派 Executor）与 Manager DAG 提速（thinkingLevel
  medium、turn_end 立即结算、完成摘要重试封顶）。镜像内版本 `0.1.33`，
  `dist/` 含 `noActionCategory` 契约；记忆引擎 `memory/tdai` 按锁定修订
  `a3c2d86` 检出并应用 MetaWork 兼容补丁（`dist/gateway/server.js` 含
  `ftsAvailable` FTS5 健康字段，137 个生产依赖）。
  - 构建机上的两处**环境适配**（不入库）：① 容器内 apt 源 `mirrors.aliyun.com`
    → `mirrors.ustc.edu.cn`（该机到 aliyun 实测仅 34KB/s，ustc 840KB/s；
    换源后 apt 由 4 分半降到 29 秒）；② 记忆引擎准备在 node 容器内跑
    `npm run prepare:memory-engine`（该机无全局 node）。
  - 与 0.1.27.16 的差异仅来自 v0.1.32/v0.1.33 的规划批次；官方服务镜像
    **不需要重建**——`official-server` COPY 的文件与已推送的 1.5.26 逐字节相同。
