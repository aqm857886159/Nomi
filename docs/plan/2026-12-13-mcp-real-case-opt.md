# 外部助手真实创作流程修复

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

> **PR #1921 Part C 范围收口说明（2026-12-13）**：按协调拍板，本 PR 仅交付纯 Wave 2 MCP P0-M1..M8（协议投影、租约派发、错误单源化、重拉隔离、巨壳拆薄与 25 工具 `tools/list <= 48 KB`）；下方历史记录中的 Wave 1 时间轴共享迁移、`5c0a71092`（`trustedHosts -> direct`）与 `delegatedLocalApproval` 已从本 PR 生产代码正向撤离并另排后续设计与 PR，既有默认审批流保持不变。

## 设计卡

Part C（纯 Wave 2 MCP P0-M1..M8）的验收目标是统一协议投影、制作租约派发、双语错误单源化、回环重拉隔离、巨壳拆薄，以及在 25 工具现状下保持 `tools/list <= 48,000 B`。既有审批默认行为保持不变，传输验签失败即拒绝，破坏性操作与付费确认须经人工确认；停止、计划外和连续失败三次会阻止自动付费；等待只查原任务，最多 30 秒，超时不可重提。

### ★0 先查别人
- [MCP 2025-06-18](https://modelcontextprotocol.io/specification/2025-06-18/schema#toolannotations) 定义省略破坏性提示的默认值，直接决定客户端如何理解写入。明确发布三种效果，提示不充当许可。
- [Codex 配置](https://developers.openai.com/codex/config-reference/) 提供按服务器的 auto 模式。仅对已签名的本地委托沿用项目审批权。
- [资源模板](https://modelcontextprotocol.io/specification/2025-06-18/server/resources) 支持按 URI 发现和读取附件。沿用 SDK Server 和 ResourceTemplate。对照 [SDK 发布记录](https://github.com/modelcontextprotocol/typescript-sdk/releases) 与 framework-boundaries.json 的 2.5.0 升级项，已安装 2.3.0 有所需 API，本次未升级。退出条件为 SDK 升级时重跑握手、模板和授权矩阵。
- 对照已有 HTTP、Electron stdio、Node launcher 三个宿主。身份只取验签连接，clientInfo 只作标签。协议分帧归 SDK。
- [Higgsfield 接入指南](https://higgsfield.ai/creator-hub/help-center/integrations/how-do-i-connect-higgsfield-to-ai-agent)给出模型与参考输入的工作流。先查可用模式，再给真实画幅、速度或画质版本、时长、分辨率与首尾帧选择，尊重用户已给的偏好。
- [RunningHub 社区 MCP 目录](https://glama.ai/mcp/servers/tolatolatop/runninghub-mcp/schema)的 run_task_and_wait 将提交与有限等待衔接。Nomi 以同一任务号观察，超时交回最近状态。
- [Figma 的上下文与截图](https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/)和 [Blender MCP 的视口预览](https://github.com/ahujasid/mcp-for-blender/blob/main/addon.py)支持把可视证据和操作结果一起给用户。本地图片沿用 nativeImage 的单张 JPEG，编码后最多 64 KiB。
- [MCP Apps SEP-1865](https://blog.modelcontextprotocol.io/posts/2025-11-21-mcp-apps/)以工具元数据关联 UI 资源。现有内嵌面板增加单镜媒体、参数和费用标签，多镜沿用网格。无外部脚本或样式依赖。

### ★1 用户与指标
Case A 在无窗口时建项目、取租约、读空稿、写带换行列表的脚本、读回、加节点。Case B 演练在桌面查模型、纠正误参、预览时间轴。付费样本用 gpt-image-2，请求后按挑战或已提交回执继续，禁止重复提交。以原任务单为基线，目标为两个对拍文件 6/6、全部读目标可见、授权缺失写入零次，量具为 parity、nomiMcpApps 和确认测试。本次只改 MCP Apps 内嵌面板，桌面主界面不变。
- ★1b 外部助手的中英文错误、画布回执、项目句柄与模型清单可直接接续。内部 Agent 的请求金样未在本轮重录。
- ★1c 保留项目和模型数据，空稿读取不写盘，首次获准写入才持久化。内置配置沿用备份迁移，第三方自定义配置保留。
### ★2 唯一主人
[根因合同](../fixes/2026-12-13-mcp-real-case-opt.root-cause.json)将原 M1–M7 的 23 个入口扩展为 73 个读写引用，范围增加审批、任务观察与结果渲染。保留 mcp.canvas-write-routes 与 mcp.live-instance-forwarding。

|场景|决策与交付|
|---|---|
|打开会话|dispatcherProjectSession 返回 client、trustedHost、approvalMode 与 workflowHints，可信名单默认取 readAutomationPolicySettings。租约仍绑定已验证连接。|
|文稿、时间轴与画布写|沿用 `origin/main` 既有确认边界：文稿编辑、时间轴 `apply`/`undo`、画布删除与批加节点（`>=2` 且开窗支持表单）走客户端表单确认（按会话/租约隔离信任），不引入 `delegatedLocalApproval`。|
|破坏性动作与制作租约|外部制作任务写操作经 `dispatchProductionMethod` + `deriveProjectSessionScopes` 强制校验已验证连接与项目租约；降低信任限制仍走原付费门。|
|生成|真实 Run 和规划分支先创建挑战。可信且非 external 的宿主在 direct 模式由 spendDecisionByPolicy 按 Run 和交接重试事实判断。approveGateByPolicy 是唯一策略签发入口，未读到 Run 时沿用共享策略原有语义。|
|确认与启动|完整策略凭据随内部 handoff 传递，服务端决定并启动一次。request、不可信宿主或触发刹车时只问一个可用界面。对外不回显 handoff 或 receiptToken，保留继续观察所需的新租约。|
|观察与展示|gate request、execute、read operation 共用 waitForOperation 和 nomi_operation_read。零等待立即返回，最多 30 秒，间隔至多 750 毫秒，带 progressToken 时发进度。已完成、失败、需处理、取消和提交结果未知停止等待。只用同项目同任务的 Run 补全结果。文字和面板共享 generationView。|
### ★3 源头无错
沿用 2026-12-12 项目创作方案。删掉无注解写、重复语言查询、附件平铺与读空稿死循环。共享动词保留内部语义，按外部传输投影。删除确认或放宽金样都会掩盖真实错误。复发类在实现层漏查手写目录与实际返回路径，故检查 SDK 返回结果。
### ★4 状态
空稿返回空文本，加载期间可取消，已应用才报成功，部分完成保留结果，失败给字段和可选值，取消中不宣告完成，过期重领租约，无确认能力时提示连接签名配置或启用表单。
### ★5 中途
|阶段|停止|关窗|断网|重启|连点|
|---|---|---|---|---|---|
|本地编辑|未批准不写|核对绑定|回读项目|重领租约|查版本与收据|
|生成|查任务|查主进程|结果未知|按任务核账|只用原回执|
本地编辑不触发供应商提交。提交后的费用以原任务供应商记录为准，五种中断均不推断退款。
### ★6 外部数据
SDK 校验入参，Zod 校验操作。IPC 去壳后按登记码恢复，未知错误保留安全正文。资源版本及哈希继续校验。
### ★7 性能
25 工具目录压至 `<= 48,000 B`（`check:mcp-payload` 按 `name`/`title`/`description`/`inputSchema` 四字段计量，低于 `origin/main` 52,525 B 棘轮）。完整 SDK 响应另计。附件从首屏移出，同一实例连续调用在缓存期最多一次语言查询，固定语言为零。
### ★8 真实条件
Windows、最小窗口、键盘全程、干净安装、真实付费、真实桌面及 Codex 全链均 unverified。面板仅做 DOM 结构与协议验证，未在真实嵌入宿主做截图、播放或视觉验收。
### ★9 验收与回滚
此轮限定轻量验证，范围及结果见下表。回滚范围限 Option A 增量，保留已有 M1–M7 工作。本轮未提交。
|原任务|反例与通过条件|
|---|---|
|CI|过期 canvas_read 必红，lane 请求金样不变|
|M1|所有读、可逆写、付费及删除逐个核对|
|M2|受管 Codex 配置为 auto，所有已认证客户端可委托可撤写，伪造身份无委托|
|M3|错误 target 包含最后一个枚举，长枚举无截断|
|M4|固定语言优先，未固定时切语言及切实例可刷新|
|M5|无 IPC 包装、内部工具名或异语校验提示|
|M6|目录只列技能正文，模板下的附件、空文件可读，陈旧版本拒绝|
|M7|初稿读写、拒绝、画布回执、门与核账、时间轴、导出、项目句柄均按公开契约走|

### 功能分类
- [x] Agent 行为
- [x] 花钱

## 真实场景复现
- 用户的流程见 Case A、Case B 演练及付费样本。
- 我走的路径为目录、真实 SDK 请求、项目读写及回执测试。
- 差别为沙箱禁本机监听，独立真实桌面与付费复测未验证。
- 修前 failureExits.parity.test.ts 仅节点恢复动作变化，目录 11 个工具无注解。lane 本地回环受限。
- 本轮修前新增用例 6 条失败，命中分镜先弹窗和策略签发缺失。修后文稿、时间轴用真实临时项目落盘回读。分镜批写验证协议和合法回执。生成验证真实挑战、签名和 Run 核准，start 与供应商为测试替身。

## 独立验收
尚未进行。复查日 2026-12-27，任一反例复发即重开。

## 系统改进
- 旧案为 2026-12-12 项目创作。最早遗漏在实现阶段的 mcpToolCatalog.ts，契约派生工具与手写工具均容许缺注解。现在目录装配直接读取每个工具必有的效果，并用 nomiMcpApps.test.ts 核对实际 SDK 清单。
- 旧案的无表单拒绝和伪签名拒绝保持有效，正例必须签名写入并读回多行列表。白名单、项目租约及生成确认分开校验。复查目标为零遗漏、零误放。
- modelNameModeParity.test.ts 的外部生成工具指纹覆盖 gate 与 execute 等待字段、说明及 reconcile 必填条件。旧案保护授权缺失时的拒绝，本轮正例保护已认证写入和策略放行。
- 最早缺口在 mcpProtocol.ts 和 generationDispatcher.ts 的实现分支。已删除分镜先询问和真实挑战提前返回的路径。2026-12-27 复查同一矩阵，目标为可委托操作零次重复询问、每次批准一次启动、无权调用零次写入。任一不符重开。

## 本地验证记录

2026-12-13，基于未提交的 M1–M7 继续工作。未执行预检拉取、构建、合并、提交或真实扣费。此前 M1–M7 的负载和测试数属于旧实现，本表重新计量。

|检查|通过|失败|说明|
|---|---:|---:|---|
|check-mcp-payload|2|0|zh-CN 50960、en 51009 字节，限 51021|
|完整 tools/list 额外测量|—|—|含 annotations 和 _meta 的 result 分别为 53170、53219 字节。含 id=1 的 JSON-RPC 帧分别为 53204、53253。四字段预算不覆盖这些元数据。|
|check-model-schema|1|0|47 个工具，约 9512 / 10000 token，14 项存量，新增 0|
|check-tool-face|1|0|hard=0，四项棘轮为 6、17、15、0|
|check:concept-owners|61|0|493 个概念，新增第二写口 0|
|check:root-cause-contracts|55|0|本合同 0 警告，旧 timeline-text-plan-placement 合同 3 条警告|
|check:secrets|15612|0|已跟踪文件，另扫本轮 39 个文件，0 命中|
|Electron 与本轮测试类型|2|0|tsc --noEmit|
|文件体积|1|0|dispatcher 780、mcpProtocol 777、mcpToolResults 699 行为黄牌，红牌 0|
|内嵌面板 DOM|7|0|单图、标签、转义、多镜布局、媒体数量、视频控件与脚本错误|
|聚焦 Vitest|538|4|26 文件中 24 通过、2 失败，零跳过。四例均为监听 127.0.0.1 被沙箱以 EPERM 拒绝。|
|mcpWireContract|82|0|进程内及 stdio 管道，另有 82 个 HTTP 相关用例未选入|

### Vitest 分文件

指定 16 个文件共 376 通过、4 失败，另 10 个文件 162 通过、0 失败。两次放宽回环权限的申请都被运行环境拒绝。

|套件|通过|失败|
|---|---:|---:|
|approvalOneHome|38|3|
|capabilityApprovalTwoTiers|29|0|
|directGenerationBrakes.boundaries|7|0|
|dispatchAndEnrich|6|0|
|generationTransportAdapters|32|0|
|mcpCapabilityProjection|15|1|
|mcpConfig|53|0|
|mcpDocumentConfirmation|6|0|
|mcpEditingSurface|11|0|
|mcpHostMigration|46|0|
|mcpPlanConfirm|19|0|
|mcpPreviewImage|13|0|
|mcpProtocol|26|0|
|mcpResultEnrich|7|0|
|mcpSemanticGenerationConfirmation|11|0|
|mcpSemanticGenerationFlow|16|0|
|mcpSemanticOperationMatrix|8|0|
|mcpStoryboardPatchConfirm|7|0|
|mcpTimelineConfirmation|6|0|
|mcpToolResults|67|0|
|mcpVerify|16|0|
|modelNameModeParity|58|0|
|nomiMcpApps|17|0|
|nomiMcpProductionArtifacts|5|0|
|nomiMcpProductionRuns|7|0|
|nomiMcpSkills|12|0|

### 过程记录

|Vitest 阶段|通过|失败|跳过|
|---|---:|---:|---:|
|修前反例|0|6|20|
|首次联跑|70|12|0|
|回执展示核对，更新 6 个内联快照|45|1|187|
|扩至 24 文件|488|8|0|
|扩至 26 文件，暴露匿名夹具把未提供身份误写成验签失败|530|9|0|
|修正分镜夹具|7|0|0|
|真实临时项目矩阵|8|0|0|
|26 文件复跑|537|4|0|
|补充显式 decide 租约及写入回执断言|78|0|0|

首次模型检查有 1 处新增说明过短，补全后归零。概念检查首次 60 通过、1 失败，改用策略收据的决定字段后 61 通过。合同登记曾有 3 处共享边界归属错误，已对齐原主人。根因检查始终 55 通过，补齐入口后警告由 13 降到 5 再到 3。文件体积初查 3 处不合规，拆分并退出已达标基线后为 0。旧的载荷测量为 50710 与 50759 字节，当前值以上表为准。

### Option A 本轮变更文件

```text
docs/fixes/2026-12-13-mcp-real-case-opt.root-cause.json
docs/plan/2026-12-13-mcp-real-case-opt.md
electron/capabilityCore/approvalOneHome.test.ts
electron/capabilityCore/dispatchAndEnrich.test.ts
electron/capabilityCore/dispatcher.ts
electron/capabilityCore/dispatcherParams.ts
electron/capabilityCore/dispatcherProjectSession.ts
electron/capabilityCore/generationDispatcher.ts
electron/capabilityCore/generationGateProjections.ts
electron/capabilityCore/mcpAppWidget.ts
electron/capabilityCore/mcpCreativeGate.ts
electron/capabilityCore/mcpDocumentConfirmation.ts
electron/capabilityCore/mcpEditingSurface.test.ts
electron/capabilityCore/mcpGateConfirmation.ts
electron/capabilityCore/mcpGenerationToolCatalog.ts
electron/capabilityCore/mcpOperationResult.ts
electron/capabilityCore/mcpPlanConfirm.test.ts
electron/capabilityCore/mcpPlanTrust.ts
electron/capabilityCore/mcpProtocol.ts
electron/capabilityCore/mcpResultEnrichLive.ts
electron/capabilityCore/mcpSemanticGenerationConfirmation.test.ts
electron/capabilityCore/mcpSemanticGenerationFlow.test.ts
electron/capabilityCore/mcpSemanticGenerationFlow.ts
electron/capabilityCore/mcpSemanticOperationMatrix.test.ts
electron/capabilityCore/mcpStoryboardPatchConfirm.test.ts
electron/capabilityCore/mcpTimelineConfirmation.ts
electron/capabilityCore/mcpToolCatalog.ts
electron/capabilityCore/mcpToolResults.test.ts
electron/capabilityCore/mcpToolResults.ts
electron/capabilityCore/mcpToolResultsArtifact.ts
electron/capabilityCore/mcpToolResultsModelList.ts
electron/capabilityCore/mcpToolResultsRunHints.ts
electron/capabilityCore/mcpWireContract.test.ts
electron/capabilityCore/modelNameModeParity.test.ts
electron/capabilityCore/nomiMcpApps.test.ts
electron/capabilityCore/nomiMcpProductionRuns.test.ts
electron/capabilityCore/security.ts
electron/shared/agentCapabilities/directGenerationBrakes.ts
scripts/file-size-baseline.json
```

### 原 M1–M7 文件清单（历史范围）

```text
docs/ARCHITECTURE-NOW.md
docs/engineering/concept-owners/mcp.skill-discovery.json
docs/engineering/concept-owners/mcp.tool-effects.json
docs/fixes/2026-12-13-mcp-real-case-opt.root-cause.json
docs/plan/2026-12-13-mcp-real-case-opt.md
docs/plan/INDEX.md
electron/capabilityCore/documentSurface.ts
electron/capabilityCore/mcpCapabilityProjection.test.ts
electron/capabilityCore/mcpCapabilityProjection.ts
electron/capabilityCore/mcpConfig.test.ts
electron/capabilityCore/mcpConfig.ts
electron/capabilityCore/mcpDocumentConfirmation.test.ts
electron/capabilityCore/mcpDocumentConfirmation.ts
electron/capabilityCore/mcpGenerationToolCatalog.ts
electron/capabilityCore/mcpHostMigration.test.ts
electron/capabilityCore/mcpInputValidationDetails.ts
electron/capabilityCore/mcpInstanceBoot.ts
electron/capabilityCore/mcpLauncherLocale.test.ts
electron/capabilityCore/mcpNodeLauncher.ts
electron/capabilityCore/mcpPassiveDiscovery.ts
electron/capabilityCore/mcpProjectSessionTool.ts
electron/capabilityCore/mcpProtocol.ts
electron/capabilityCore/mcpSemanticOperationMatrix.test.ts
electron/capabilityCore/mcpSkillResources.ts
electron/capabilityCore/mcpStdioServer.ts
electron/capabilityCore/mcpTimelineConfirmation.test.ts
electron/capabilityCore/mcpTimelineConfirmation.ts
electron/capabilityCore/mcpToolCatalog.ts
electron/capabilityCore/mcpToolErrorResults.ts
electron/capabilityCore/mcpToolResults.test.ts
electron/capabilityCore/mcpToolResults.ts
electron/capabilityCore/mcpVerify.test.ts
electron/capabilityCore/modelNameModeParity.test.ts
electron/capabilityCore/modelSpecRead.ts
electron/capabilityCore/nomiMcpApps.test.ts
electron/capabilityCore/nomiMcpProductionArtifacts.test.ts
electron/capabilityCore/nomiMcpProductionRuns.test.ts
electron/capabilityCore/nomiMcpSkills.test.ts
electron/catalog/agentModelEntriesFromCatalog.ts
electron/catalog/modelCatalogListing.test.ts
electron/catalog/modelCatalogListing.ts
electron/shared/agentCapabilities/modelFacingTools.ts
electron/shared/agentCapabilities/paidBoundary.ts
electron/shared/agentCapabilities/verbs/onboardingVerbs.ts
electron/shared/agentCapabilities/verbs/readVerbs.ts
electron/shared/agentCapabilities/verbs/writeVerbs.ts
electron/shared/generationFailureCopy.ts
electron/shared/markdownToTiptap.ts
electron/shared/observability/errorTaxonomyDomains.ts
scripts/model-schema-baseline.json
src/workbench/observability/failureExits.parity.golden.json
tests/ux/full-walk/escapeLedger/UX-20261213-mcp-real-case-opt.json
tests/ux/mcp-skills-integration.e2e.mjs
```
