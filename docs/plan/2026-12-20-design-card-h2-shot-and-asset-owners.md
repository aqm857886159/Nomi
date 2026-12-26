# 设计卡｜镜头交接后谁能改，素材入库后谁能写

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：Shot 与 Asset 各归一个写入主人　线/负责人：H2 #2 + H2 #5，Mac1 当轮裁决　类别：[花钱][长跑][可打断][其他]
```

[审计 #7880306800](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880306800)与[裁决 #7880482347](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880482347)。推荐按镜头所处阶段交接写权，素材一律通过项目素材仓库发布。交接不自动触发生成，授权与派发遵从 [Spend](2026-12-20-design-card-h2-pricing-spend-owner.md) 和 [Run](2026-12-20-design-card-spend-run-state-machine.md) 的决定。

## ★0 先查别人

- [Premiere 离线素材重连](https://helpx.adobe.com/premiere/desktop/organize-media/file-organization/locate-and-link-offline-files.html) · 对换盘继续剪片最有借鉴价值，原剪辑关系可以保留再定位媒体 · 确认缺文件保留引用，不能顺手删镜头。
- [OpenTimelineIO 结构](https://opentimelineio.readthedocs.io/en/latest/tutorials/otio-timeline-structure.html) · 剪辑与引用的媒体分开表达 · 确认镜头引用素材，素材本身不带可编辑镜头进度。
- [Git 对象存储](https://git-scm.com/book/en/v2/Git-Internals-Git-Objects) · 内容可以寻址复用 · 确认上传可去重字节，不能合并使用它的两个镜头或继承对方权限。
- 上游实装 → npm 及变更记录为 [React Flow 13.1.0 → 13.1.0](https://github.com/xyflow/xyflow/releases/tag/%40xyflow/react%4013.1.0)、[Mantine 8.3.18 → 9.9.1](https://github.com/mantinedev/mantine/releases/tag/9.9.1)、[MCP server 2.3.0 → 2.6.0](https://github.com/modelcontextprotocol/typescript-sdk/releases/tag/v2.6.0)。复用[节点数据订阅](https://reactflow.dev/api-reference/hooks/use-nodes-data)和[既有容器](https://mantine.dev/styles/responsive/)，删除手工反向同步。框架不掌握制作交接与项目引用，升级不能替代写入边界。

出口：[Premiere 重连](https://helpx.adobe.com/premiere-pro/using/relinking-media.html) · 媒体离线时可另行定位并链接 · 确认只暂停受影响镜头，选择原件后复核，其他镜可继续。

### 功能分类
- [ ] 新界面 / 改交互
- [x] 花钱
- [x] 长跑 / 可打断
- [x] Agent 行为
- [x] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [x] 数据格式
- [x] 新增功能 / 性能

## ★1 用户怎么用

当我让 Agent 调整一镜并复用同一张参考图时，我想保留上轮版本和其他镜的引用，以便随时改稿和撤销。① 导入真实产品照 ② 两镜共用 ③ 重排、改一镜 ④ 逐镜出价确认 ⑤ 删除占位后撤销 ⑥ 将一版放入时间轴 ⑦ 整理素材并重开。另一条真任务为跨项目复制采访素材，断开外置盘后重连，删除未采用版。人工按步骤记录预期 → 实际 → 成片及引用。保留全部编辑控件，不改定价、剪辑或模型能力。已知坑为同名素材、同内容的多处引用，以及目录写失败但界面先显示成功。

| 目标 → 信号 → 指标 | 量具、目标，基线待原版同场采样 |
|---|---|
| 可追溯 → 同一镜对应同一次执行 → 交接吻合率 | `tests/ux/agent-storyboard-generate-confirm.walk.mjs` 与落地记录，100% |
| 可复用 → 重开仍能预览、使用 → 引用完好率 | `tests/ux/asset-library-native-import.walk.mjs` 加真实旧项目回读，100% |
| 安全 → 误删在用文件或多发 → 受损任务比例 | `tests/ux/asset-liveness-storyboard-ref.walk.mjs`、出站记录和撤销前后摘要，0% |

## ★1b 连带界面

文稿和分镜显示当前草稿，出价卡显示所批修订，节点、任务中心、Agent 回执按 Run 展示。素材库、引用选择器和时间轴显示同一文件可用性。通知区分移除版本、文件仍被引用、回收失败和可撤销。人工核中文与英文。

## ★1c 老用户

原项目、模型、设置、分镜入口、文件夹、引用、版本和撤销能力都保留。打开按版本只读归一，首次编辑前保留原件。未能唯一匹配的记录原样保留，提示重连或重新选择，不猜绑定。兼容读取发生在入口，不设第二套写者。

| 旧资料与真实夹具 | 升级、失败与降级 |
|---|---|
| `electron/projects/storyboard.oldUser.test.ts:12` 的 v0.24.1-storyboard | 缺 ID 调用 `electron/shared/storyboard/storyboardSubjectIdentity.ts:52-55` 的 stableShotId，重排前固化身份。缺种类按旧视频规则，保留图片停留与视频时长差异。重复 ID 先消歧再交接。旧单镜顶层候选和多镜逐项读成对应投影，禁止打开即重写 |
| 既有 Run 与节点戳 | 用项目、方案、Run、镜头和候选修订核对，缺明确交接不抢占草稿。旧在途按 Run 卡接管，保留已删节点的分离事实。草稿修改不重签已批请求 |
| `electron/assets/assetSourceExits.parity.test.ts:179-180`、`electron/assets/assetSourceExits.parity.test.ts:234-248` 的 v0.24.1 上传、连接器及 v0.24.0 生成物 | 原路径、来源、预览和字节保留。旧文件夹的 renderUrl 归属只在可唯一解析时映射到项目素材身份。损坏目录、缺 .meta 或未知种类保全原文并支持找回，不能用空目录覆盖 |
| `tests/fixtures/old-user-data/projects/v0.24.1-pending-asset/` 与旧撤销链 | 旧版无来源标记的待删项直接忽略，不请求写回。仅对 `src/workbench/assets/pendingAssetDeletions.ts:206-212` 认可的素材库删除意图重查版本、分镜、画布、时间轴和撤销引用，未核实不删。回退先排空或保留暂存，继续使用旧可读格式和原文件。新引用不可逆时只读旧快照并保全最新编辑，不用降级覆盖 |

补采真实旧版的混合场景（目录归类、正在交接、重排、撤销），旧版创建 → 升级编辑 → 冷启 → 降级重开，逐项核原件与引用再交 `upgrade-path`。缺证不切换。

## ★2 谁说了算与调用方表

归谁：Shot 的文稿草稿归 `src/workbench/workbenchDocumentSlice.ts:362`，出价或制作后的执行版本归主进程 ProductionRun。Asset 的项目内容、来源与组织归主进程 `electron/assets/projectAssetStore.ts`。画布拥有位置和选中态，时间轴拥有剪辑区间，均不能写第二套镜头或媒体事实。依据为 `node scripts/door-map.mjs setStoryboardPlan saveAssetFolders mergeAssetSidecarMeta persistUploadFile` 及 `fa4d76a45` 的声明反查。

### Shot 生命周期

| 阶段、调用方与证据 | 单写边界与交接条件 |
|---|---|
| 文稿起草、改稿、撤销。`src/workbench/creation/storyboard/StoryboardPlanEditor.tsx:318`、`src/workbench/creation/storyboard/agentStoryboardDesign.ts:155`、`src/workbench/generationCanvas/agent/applyCanvasToolCall.ts:293`、`src/workbench/capability/storyboardPresent.ts:48` | UI、Agent 都交给 document slice 校验和分配稳定身份。按文稿、方案、shotId、修订定位，顺序不能当新身份。复用 `project.editable-draft-persistence` 和 `storyboard.subject-identity` |
| 文稿投影。`src/workbench/creation/storyboard/exec/applyStoryboardPlanProjection.ts:7-20`、`src/workbench/creation/storyboard/exec/storyboardActionGuard.ts:125`、`src/workbench/creation/storyboard/exec/storyboardOverrideActions.ts:21` | 更新已落的草稿节点，切项目后丢弃旧视图任务。未交接不自动建制作节点，已交接不可用旧草稿覆盖制作修订 |
| 创建制作候选。`electron/shared/agentCapabilities/verbs/draftShotsProjection.ts:54-73`、`electron/shared/contracts/productionRunTypes.ts:298-316` | 主进程在首次制作接收或出价时一次封存来源修订和候选，返回 runId、shotId、revision。Agent 直接建制作草稿从 Run 开始，不反造文稿草稿。重放同交接只取回原绑定 |
| 改候选、勾选、重做。`electron/productionRun/productionGenerationPlanEdits.ts:98`、`electron/productionRun/productionRunReducer.ts:257-263` | 仅 Run 命令可改执行镜头。待批修改失效对应旧报价，已批或在途保留原合同。草稿可另改下一版，须显式再交接，旧修订冲突重读 |
| 落画布、删除、撤销。`electron/productionRun/canvasLandingHost.ts:162`、`src/workbench/capability/multiShotCanvasLanding.ts:231-252`、`electron/productionRun/productionRunReducer.ts:365-370` | 绑定节点的制作 meta 仅保留 `{ runId, shotId }` 引用与带版本的派生快照。编辑转对应命令，解绑与恢复走显式事件，节点消失不等于取消。普通独立节点仍可编辑 |
| 交接、待批变更、解绑与恢复。`electron/productionRun/productionGenerationOperationStore.ts:125-242`、`electron/productionRun/productionActionIpc.ts:90-125`、`src/workbench/production/reportDetachedShotNodes.ts:28`、`src/workbench/production/reportReattachedShotNodes.ts:28` | 出价、移除、恢复和节点关系都提交 Run 命令。重放同一修订不得二次建节点。已授权镜不因移除草稿而丢失历史 |
| 结果、采用与历史。`src/workbench/capability/multiShotCanvasLanding.ts:345-346`、`electron/shared/contracts/productionRunTypes.ts:499` | D2 计划只记录交接，执行归单镜 Run，按 `production.shot-jobs`、`production.shot-phase` 投影。采用指向结果版本，迟到回原尝试，停止与收尾归 Run |

### Asset 生命周期

| 阶段、调用方与证据 | 单写边界与失败出口 |
|---|---|
| 导入、复制、下载。`electron/assets/assetsIpc.ts:166-220`、`electron/browser/media/browserViewMedia.ts:493`、`electron/assets/projectAssetStore.ts:313`、`electron/assets/projectAssetStore.ts:414` | IPC、浏览器、本地拖入、远端和跨项目复制只提请求。主进程复验来源、目标绑定和读取权限，目标项目产生独立身份，禁止按显示 URL 继承授权 |
| 上传与生成落地。`electron/assets/uploadContentStore.ts:129-153`、`electron/capabilityCore/generationOutputMaterializer.ts:33-48`、`electron/audioTaskRunner.ts:145`、`electron/video/extractVideoFrame.ts:186` | 内容哈希只在项目代次内串行复用。生成物复用 `electron/assets/generatedAssetStaging.ts:68` 的验证产物，经 `electron/assets/projectAssetStore.ts:154-185` 发布。上传模块退为私有字节存储，不能独立公布记录 |
| 来源与预览。`electron/assets/assetSidecar.ts:17-34`、`electron/assets/assetPreview.ts:293`、`electron/assets/uploadContentStore.ts:50` | 收回三处元数据直写。仓库统一合并允许的字段，来源归 `asset.project-source-evidence`。先暂存、校验、复验身份，再发布字节、必要来源和收据，最后广播。中途崩溃按记录补全，缺必要来源不可报成功，预览可重建 |
| 整理、列表。`electron/assets/assetFolders.ts:16-20`、`electron/assets/assetFolders.ts:71-89`、`src/workbench/assets/useAssetFolders.ts:67-75`、`electron/main.ts:530` | 把整表直存、乐观改完吞错换成带修订的整理命令。主进程确认后刷新，冲突重读。目录模块只解码，损坏不当空。删除文件夹仅解除归类 |
| 移除版本、延迟回收。`src/workbench/assets/removeAssetVersion.ts:9`、`src/workbench/assets/deleteAssetResult.ts:67-123`、`src/workbench/assets/pendingAssetDeletions.ts:12-31` → `src/workbench/assets/assetFileDeletion.ts:5-8` → `electron/workspace/workspaceFileDelete.ts:26` | UI 送显式删除与当前未保存引用，主进程复核持久引用、活动编辑与撤销期限，缺任一证据不删。退役素材绕过仓库直接送回收的能力，普通文件操作保持。到期重查后回收，失败保留待办、允许重试 |

## ★3 源头无错与单源演进

**Shot 唯一合同**　拟用判别联合 Shot 区分文稿草稿和制作版本。草稿从 `electron/shared/storyboard/storyboardPlanSchema.ts:47-100` 推导 PlanShot，替代 `electron/shared/storyboard/storyboardPlan.ts:100` 手写形状。制作分支只引用 ProductionGenerationShot，身份字段继续由 `electron/shared/generationShotEnvelope.ts:24-49` 定义。持久化与传输保留必要的窄投影，禁止互写。

| 同名声明实例 | 去向 |
|---|---|
| `electron/capabilityCore/appIntegrationCanvasShot.ts:106` 与 `src/workbench/api/taskApi.ts:326` 的 CanvasConsentShot | 从一份共享确认输入派生。`electron/shared/agentCapabilities/verbs/draftShotsProjection.ts:69` 的 PlanShot 是工具输入别名，改为明确的输入名 |
| `electron/capabilityCore/agentPanelSpendConfirmTestUtils.ts:446` 与 `electron/shared/agentCapabilities/verbs/draftShotsProjection.ts:57` 的 DraftShot | 测试辅助取真实输入的子集，不另定业务类型 |
| `src/workbench/creation/storyboard/storyboardActionCardModel.ts:1` 与 `src/workbench/generationCanvas/agent/storyboardLauncher.ts:43` 的 StoryboardShotMode，`electron/video/detectShotCuts.ts:67` 与 `src/workbench/generationCanvas/nodes/shotCutSelection.ts:9` 的 ShotCut | 模式共用枚举，检测区间按共享结果投影。区间不承担镜头生命周期 |
| `electron/assets/uploadContentStore.ts:129` 与 `electron/capabilityCore/generationOutputMaterializer.ts:33` 的 StoredAsset | 主进程以 `electron/assets/projectAssetStore.ts:38-53` 为现有记录依据，沿用 `electron/assets/assetPaths.ts:68-69` 的项目与相对路径身份，统一为共享 StoredAsset，落地器只取校验后的子集，绝对路径留在主进程 |
| `src/workbench/assets/assetTypes.ts:15-45` 与 `src/workbench/generationCanvas/nodes/director/model/assetCatalog/types.ts:6-11` | AssetKind 唯一媒体枚举为 image、video、audio、model3d。分开存储来源和媒体种类，AssetRef 为只读投影。导演台的动作、姿势、道具分类及以米计的尺寸、原点改用导演台专名，不混入媒体枚举 |
| `src/ui/browser/popover/BrowserAssetPopoverParts.tsx:9` 与 `src/workbench/assets/AssetTile.tsx:108` 的 AssetTileProps | 两处按组件命名，仅引用公共素材投影，不相互导入展示属性 |
| `electron/video/transcriptCache.ts:71` 与 `src/workbench/timeline/agent/mediaToolCall.ts:22` 的 ProjectMediaAsset | 以实际所需字段取共享媒体投影。组件私有 props 仍为展示参数，不赋予存储权 |

同提交删重复写者并调整 `production.shot-canvas-presence`、`asset.library-deletion`、`asset.deferred-file-deletion` 登记。取舍为多一次主进程确认，避免三处手动同步。单写靠只有主人能提交绑定和发布记录，消费侧拒绝把 meta、预览或旧目录当持久事实。

## ★4 全状态

空稿可加镜，空库可导入。加载显示导入或交接进度。成功可定位对应版本。失败保留草稿或原件。部分成功只补失败项。取消中停止后续、等待当前发布收尾。过期修订重读。能力不可用时重连文件或切可用模型。最大镜数滚动定位，最长双语文件名保留扩展名并可看全，文案走 i18n。

## 5 中途表

各格为所见 · 花费 · 回执。「无」指无付费提交，「原单」按原尝试结算，未决不承诺退还。

| 状态 | 停 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 草稿／待交接 | 留稿·无·方案 | 存稿·无·项目 | 本地编辑·无·方案 | 核修订·无·项目 | 同绑定·无·方案 |
| 制作／取消中 | 停余镜·原单·Run | 接管·原单·Run | 待核·原单·Run | 续查·原单·Run | 不增发·原单·Run |
| 导入／校验／整理 | 取消暂存·无·库 | 留断点·无·库 | 远端待取·无·库 | 补发布·无·库 | 同请求·无·库 |
| 失效／缺失／部分失败 | 留原件·无·库 | 留引用·无·项目 | 离线·无·库 | 重连·无·项目 | 单次重试·无·库 |
| 已入库／待回收 | 可撤·无·项目 | 保留待办·无·项目 | 核本地·无·库 | 重查引用·无·项目 | 单次回收·无·库 |

## 6 外部数据与失败

镜头按 ★3 的草稿、制作合同分层校验。文件、远端响应与标注冲突时走 `asset.generated-media-decode` 和预期种类验证，拒绝伪媒体，保留来源。跨项目身份变化立即停止发布，缺失文件按 ★0 重连，未知错误给诊断。

## ★7 性能

`tests/perf/scenarios/` 中 `canvas-select-shot-table-200`（200 镜）中位 27.7 / p95 28.5 ms，预算 100 ms。`asset-liveness-scan-worst`（600 节点各 20 版）27.7 / 30.7 ms，预算 50 ms。`pnpm run perf:scenarios -- --id asset-liveness-scan-worst` 同法复跑两项，补测改镜、归档、移除、撤销。反馈 ≤100 ms、p95 ≤150 ms，平移 p95 ≤33 ms，交互期间超过 50 ms 长任务为零，超预算不合。

## 8 真实条件

Windows、英文、最小窗口、真规模、干净安装、真付费、键盘全程均为 unverified。拍板图清单：不适用，沿用既有分镜、素材库和失效提示，不增改布局。

## ★9 验收与回滚

`pnpm exec vitest run electron/projects/storyboard.oldUser.test.ts electron/assets/assetSourceExits.parity.test.ts electron/assets/assetFolders.test.ts src/workbench/capability/storyboardPlacedShotLandsOnce.test.ts src/workbench/assets/assetDeletionMatrix.test.ts src/workbench/assets/assetLiveness.realStore.test.ts` 加中英两任务及 ★1c。

- **什么都不做红**。旧节点 meta 改模型后若能改已批请求、重复交接多建镜，或旧文件夹整表覆盖并发改名、预览覆盖来源、撤销后文件已丢，任一即红。
- **全部拦下红**。合法改稿和新修订必须能落一次，重复上传可复用，跨项目复制可单独打开。移除最后一个引用、撤销期结束且重查无引用时才可回收。注入写失败后修复重试必须成功。
- ⑩ Agent 所述与镜头参数逐项一致，⑪ 原模型和媒体种类都能选，⑫ 改稿、删除、撤销与重开符合预期。比对落盘、实际报文和成片，逃逸项附修复提交。回滚先停发布与清理、保全已发布内容，按 ★1c 核对后分别 revert 镜头或素材的完整切换提交，禁止重开并行写口。

## 独立验收

待 Mac1 定归属，实施由非作者线附编号、HEAD、报告链接和反例结果，交 `upgrade-path`、`run-e2e-chain`、`agent-intent-eval` 与 `perf-scenario`。触及确认和生成时在专用工作树先免费演练 `tests/ux/storyboard-agent-bulk-real.rehearsal.walk.mjs`，核拟定标记 `h2-shot-asset-owner-v1`，协调设单次硬上限跑最小 `tests/ux/storyboard-agent-bulk-real.paid.mjs`，三方对账再扩大，交 `spend-walks`、`spend-fault-injection` 与 `spend-paid-sample`。
