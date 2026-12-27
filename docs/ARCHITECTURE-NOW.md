# 现在真正跑的是什么

> 状态：🚧 长期维护
> 最后核对：2026-12-27 · 代码基线 `origin/main@103a944a42`

动手前先读你要改的那一块：归谁、从哪进、别碰什么、怎么验。每一条都从代码里核过；写成 `文件#名字` 的直接搜名字。
在做什么看 `gh pr list --state open --limit 50`，计划在 `docs/plan/`，都不算现在跑的。

**每块都要的**
- 界面（`src/`）不直接 import 主进程（`electron/`），走 `src/desktop/bridge.ts`；两边都要用的放 `electron/shared/`。新增一处越界 `check:boundaries` 就红，它会说改走哪条路。
- 新建代码文件：在 `docs/engineering/self-written.json` 登记一条，或放进它列的领域目录；写完就跑 `node scripts/check-self-written.mjs`，不到一秒，别等推的时候才红。
- 类型：`node scripts/typecheck.mjs --incremental`，界面、主进程、测试一起查，和推送时跑的是同一条，第二次起半分钟左右。`npx tsc` 只看界面代码，过了不算过。
- 测试：`pnpm exec vitest run <改到的那几份>`；走查 `node tests/ux/<名字>.walk.mjs`，先 `pnpm build`。
- 界面文字按键从词典取，测试里也一样（`uiText`、`desktopT`），抄一句提交时就红。

## 剪辑

- **归谁**：怎么改只在 `src/workbench/timeline/kernel/timelineOperationRules.ts#applyOperationRule`；能做哪些操作、什么时候拒绝在 `electron/shared/timeline/timelineOperations.ts#TIMELINE_OPERATIONS`。
- **从哪进**：界面和助手都把操作递给 `src/workbench/timeline/timelineCommit.ts#commitTimelineEdit`；助手的工具表是 `electron/shared/timeline/timelineTools.ts#TIMELINE_TOOLS`，写入走 `src/workbench/timeline/agent/timelineCapabilityTarget.ts#executeTimelineWriteTarget`；分镜整批上轨走 `src/workbench/adoption/adoptStoryboardBatch.ts#adoptStoryboardBatch`。
- **读和存**：读内容用 `src/workbench/timeline/kernel/timelineReading.ts#readTimeline`；读写项目文件用 `src/workbench/timeline/kernel/timelineSavedForm.ts#loadTimeline` 和 `src/workbench/timeline/kernel/timelineSavedForm.ts#saveTimeline`，新版本写的、这一版认不出的内容照原样留着。
- **导出**：`src/workbench/export/renderManifest.ts#buildRenderManifestRequest` 出清单，成片只有 `electron/export/renderFilm.ts#renderFilm` 一条路。
- **别碰**：别手拼或直接改时间轴对象，类型不让过；要新的改法就加一种操作。界面不自己算落点和重叠。
- **怎么验**：`src/workbench/timeline/kernel/timelineKernel.test.ts`；导出跑 `electron/export/ffmpegFiltergraph.test.ts`；真窗走 `timeline-drag-real-shape`、`agent-timeline-ops`、`export-outcomes`。

## 助手

- **归谁**：一轮话怎么跑、断了重发、长对话怎么整理都是 pi 的；Nomi 只管排队的话、这一轮记在哪句话名下、重开以后怎么接：`electron/agentLane/laneHostDrive.mts#createLaneHostDrive`；对话文件由 `electron/agentLane/laneSession.mts#openLaneSession` 开。
- **从哪进**：`electron/agentLane/laneIpc.ts#registerAgentLaneIpc`；接上真模型和工具在 `electron/agentLane/laneDesktopRuntime.ts#createDesktopLaneDependencies`；面板读 `src/workbench/ai/lane/laneViewModel.ts#laneViewModel`，画在 `src/workbench/ai/v4/`。
- **工具**：模型看得到什么只看 `electron/shared/agentCapabilities/verbDeclarations.ts#VERB_DECLARATIONS`，应用内、外部客户端和检查都从它派生；真正执行在 `electron/capabilityCore/capabilityExecutorRegistry.ts#createMainCapabilityExecutorRegistry`。
- **该不该问创作者**：`electron/agentLane/laneApprovalGate.ts#createLaneApprovalGate`。助手的身份和铁律写在 `electron/harness/context/agentContext.ts#NOMI_AGENT_IDENTITY`。
- **别碰**：动词的先后会进提示词缓存，别重排；面板不重新排序；别在 pi 外面再包一层重试或压缩。
- **怎么验**：`pnpm run test:agent-runtime` 和改到的 `electron/agentLane/*.test.ts`；改工具说明跑 `pnpm run check:model-schema`；真模型任务见 `docs/engineering/model-facing-tool-checklist.md`。

## 画布

- **归谁**：节点、连线、分组都在 `src/workbench/generationCanvas/store/generationCanvasStore.ts#useGenerationCanvasStore`；React Flow 只管画，数据怎么递过去在 `src/workbench/generationCanvas/reactFlow/generationCanvasReactFlowAdapter.ts#toGenerationFlowNodes`。
- **从哪进**：界面是 `src/workbench/generationCanvas/components/GenerationCanvas.tsx#GenerationCanvas`；撤销、外部整张写回、装载都过 `src/workbench/generationCanvas/store/canvasDocumentCommit.ts#createCanvasDocumentActions`；没打开的项目由主进程 `electron/projects/projectCanvasWrite.ts#withCanvasOnDisk` 写。
- **判断各有一处**：能不能连线 `electron/shared/canvas/edgeAdmission.ts#validateReferenceEdge`，节点多大 `src/workbench/generationCanvas/nodes/nodeSizing.ts#resolveNodeVisualSize`，画整卡还是轻卡 `src/workbench/generationCanvas/components/canvasNodeLevelOfDetail.ts#shouldRenderFullNodeContent`，谁盖住谁 `src/workbench/generationCanvas/reactFlow/canvasLayerOrder.ts#CANVAS_LAYER`。
- **和时间轴**：节点删了、放回、换主图，片段跟着变只走 `src/workbench/generationCanvas/store/canvasTimelineBridge.ts#reconcileTimelineForNodeSetChange`。
- **别碰**：整写时位置和提示词取传进来的，生成状态和已经花钱得到的结果取此刻的，不许被撤销盖掉；别往 React Flow 自己的状态里存东西。
- **怎么验**：改到的那几份测试；真窗 `pnpm run test:canvas:critical`；动了拖动或缩放加 `pnpm run test:canvas-perf`。

## 花钱

- **归谁**：一次任务凭什么能发，准入只在 `electron/productionRun/runApprovedAdmission.ts#admitApprovedRequest` 造，发的必须就是创作者点头的那一份请求。
- **从哪进**：画布一镜 `electron/capabilityCore/appIntegrationCanvasShot.ts#createCanvasShotRuns`；一批 `electron/productionRun/productionGenerationSubmission.ts#createProductionGenerationSubmission`；所有能发请求的门登记在 `scripts/spend-token-doors.mjs#SPEND_TOKEN_DOORS`。
- **这一镜归谁发**：`electron/shared/decideShotClaim.ts#decideShotClaim`；点头还算不算数 `electron/shared/productionDispatchConsent.ts#dispatchConsentOpen`；等上一步产物时封好的请求怎么填 `electron/shared/canvas/approvedRequest.ts#matchApprovedRequest`。
- **发出去没有**：只问 `electron/outboundDispatchEvidence.ts#outboundRequestWasNeverWritten`；网络出口只有 `electron/vendor/vendorHttp.ts#requestVendor`，付费提交先过 `electron/productionRun/submissionOutbox.ts#createSubmissionOutbox`。
- **价钱**：算式 `electron/shared/contracts/shotPricingRule.ts#deriveShotPrice`，发送键上的约数 `src/workbench/generationCanvas/spend/useSendCost.ts#useSendCost`。
- **别碰**：结果不知道就不重发；别另造准入，也别现算指纹冒充点头那一刻的；价不知道就说不知道，不写 0。
- **怎么验**：改到的 `electron/productionRun/*.test.ts`；真窗 `agent-spend-card`、`agent-spend-confirm-executes`、`agent-spend-stop-midway`；真花钱先跑免费演练，见 `docs/engineering/commands.md`。

## 存盘

- **归谁**：项目文件的主进程写口只有 `electron/workspace/workspaceRepository.ts#updateWorkspaceProject`，锁里拿到现值再改；落到硬盘由 `electron/workspace/workspaceManifestTransaction.ts#withWorkspaceManifestTransaction` 一次换上。
- **从哪进**：界面哪些改动要存 `src/workbench/project/workbenchProjectSession.ts#subscribeWorkbenchProjectPersistence`；存进去的内容 `src/workbench/project/workbenchProjectContent.ts#readCurrentWorkbenchProjectContent`；跨进程 `electron/projects/projectsIpc.ts#registerProjectsIpc`。
- **读进来**：`src/workbench/project/projectNormalize.ts#normalizePayloadWithQuarantine`，一项坏了只隔离那一项；认不出的内容由 `src/workbench/project/savedFormMerge.ts#patchSaved` 原样写回。
- **项目在哪、是哪个**：`electron/workspace/workspaceProjectIdentity.ts#ensureWorkspaceProjectIdentity`。
- **别碰**：加一个要存的字段，同时在 `src/workbench/project/workbenchProjectContent.ts#PROJECT_SESSION_FIELD_ROLES` 归类；自动保存不写项目名；要不要真落盘只问 `electron/durability.ts#fsyncIfDurable`；读列表不删、不建项目。
- **怎么验**：`pnpm run test:save-fault-sweep`；拿旧版本真存的项目打开再存一遍；真窗 `project-save-draft-contract`、`save-item-quarantine`。

## 模型

- **归谁**：一个模型能填什么，看它的档案，只从 `electron/shared/modelArchetypes/entry.ts#resolveModelArchetype` 拿；这次按哪种方式发 `electron/shared/modelArchetypes/modeForInputs.ts#modeForInputs`；发哪些参数 `electron/shared/modelArchetypes/modeParams.ts#effectiveModeParams`。
- **从哪进**：界面 `src/workbench/generationCanvas/nodes/controls/archetypeMeta.ts#buildArchetypeInputParams`；拼成供应商要的样子 `electron/catalog/taskParams.ts#taskTemplateParams`；新模型接进来 `electron/catalog/catalogCommit.ts#commitOnboardedModelToCatalog`。
- **能不能用**：`electron/shared/modelAvailability.ts#deriveModelAvailability`；真发之前找到那一个 `electron/catalog/executableModel.ts#findExecutableModel`。
- **助手帮着接**：`electron/capabilityCore/modelOnboarding/`；密钥和认证阶段 `electron/integrationCertification/integrationSession.ts#IntegrationSessionService`。
- **别碰**：界面和请求都别按模型名猜参数；节点上存的方式只是偏好，放得下全部输入才算数；接上了不等于已经试通过。
- **怎么验**：`electron/shared/modelArchetypes/archetypeSingleEntry.structure.test.ts`、`pnpm run test:parity-matrix`（界面显示的和真发的是同一份）；接新模型真跑一次便宜的。

## 其余几块

| 子系统 | 现在跑的是什么 | 权威锚点 | 常见误解 |
|---|---|---|---|
| 文本调用 | 文本任务经 executeTextTask，单次模型调用归 pi-ai 接口 callModelOnce。 | `electron/ai/textStreamIpc.ts#registerTextStreamIpc`、`electron/textTaskRunner.ts#executeTextTask`、`electron/agentLane/laneModelCall.mts#callModelOnce` | 流式事件通道不拥有模型实现。 |
| O-loop 遥测 · 授权与生产 | 地区策略和设置决定授权。主进程接收结算回合，按授权版本和内容开关投影，渲染进程不能代发轨迹或任务终态。 | `electron/telemetry/regionPolicy.ts#telemetryRegionPolicy`、`electron/settings/telemetryIpc.ts#registerTelemetryIpc`、`electron/agentLane/laneDesktopRuntime.ts#createDesktopLaneDependencies`、`electron/telemetry/recordLaneTrajectory.ts#recordLaneTrajectory`、`electron/telemetry/trajectoryProjection.ts#projectTrajectorySubmission` | 手动反馈附件和独立轨迹是不同入口。 |
| O-loop 遥测 · 送达与分诊 | Outbox 单发到 `/v1/trajectories`，Worker 按共用 Schema 校验、清洗。雷达读 `trajectories/`，分别汇总任务终态和轨迹。 | `electron/telemetry/telemetryOutbox.ts#drain`、`electron/shared/contracts/trajectorySubmission.ts#trajectoryEnvelopeSchema`、`infra/feedback-worker/src/worker.mjs#fetch`、`scripts/intake-radar.mjs#run`、`scripts/lib/intake-radar/aggregate.mjs#buildIntakeReport` | 轨迹不能混入批量 events。缺样本不能推断成功。 |
| UI 设计系统 | 复用 src/design/ 的按钮等组件。业务引入 `@tabler/icons-react`，Vite alias 到精选白名单 `src/vendor/tablerIcons.ts`（控包体）。容器从 ICON_TIERS 对应档位设置尺寸、描边。 | `src/design/actions.tsx#WorkbenchIconButton`、`vite.config.ts`、`src/vendor/tablerIcons.ts#Icon360`、`src/design/iconTiers.ts#ICON_TIERS`、`src/design/iconTiers.ts#ICON_TIER_CLASSES` | 按钮内图标不单独传 size 和 stroke；业务代码不绕过 alias 新增未登记图标。 |
| 3D 导演台工作区 | DirectorEditor 统筹视口和镜头时间轴，编辑器持久化层写回画布节点。手机虚拟相机经单独 IPC。 | `src/workbench/generationCanvas/nodes/director/DirectorEditor.tsx#DirectorEditor`、`src/workbench/generationCanvas/nodes/director/DirectorViewShell.tsx#DirectorViewShell`、`src/workbench/generationCanvas/nodes/director/timeline/DirectorTimeline.tsx#DirectorTimeline`、`src/workbench/generationCanvas/nodes/director/directorEditorPersistence.ts#createDirectorEditorPersistence`、`electron/director/mobileBridgeIpc.ts#registerDirectorMobileIpc` | 旧 scene3d 只走迁移 `src/workbench/generationCanvas/nodes/director/migration/migrateScene3dNode.ts#migrateScene3DNode`，Agent 写入见 `src/workbench/generationCanvas/nodes/director/agent/applyDirectorWrite.ts#applyDirectorWrite`。 |
| 资源库与上传 | 资源库共用检索和最近使用排序。供应商调用前由资产接入层判断链接是否需要上传、选择候选。 | `src/workbench/library/libraryDiscovery.ts#matchesLibraryQuery`、`src/workbench/library/libraryDiscovery.ts#sortByLibraryUsage`、`electron/catalog/assetLocalization.ts#referenceNeedsUpload`、`electron/catalog/assetLocalization.ts#resolveAssetIngestionWithFallback` | 本地可见不代表供应商可读。 |
| 制作流程 | 阶段模板包含 assemble，运行与作业各有状态转移。 | `electron/productionRun/productionPlaybooks.ts#BRAND_PROMO`、`electron/productionRun/productionRunState.ts#transitionJob`、`electron/productionRun/productionRunState.ts#transitionRun` | 有阶段定义不代表所有任务都经过该阶段。 |
| 测试路由 | pathRules 推出 PR 类别下限，正文判据核对证据。定向测试另从变动文件选择测试并构造命令。 | `docs/engineering/test-routing.json#pathRules`、`docs/engineering/test-routing.json#categories`、`scripts/pr-judgement-lib.mjs#inferRoutes`、`scripts/pr-judgement-lib.mjs#checkRoutingEvidence`、`scripts/test-focused.mjs#selectFocusedTargets`、`scripts/test-focused.mjs#buildFocusedCommands` | 定向测试通过不能替代分类证据、独立验收或 CI。 |

## 给脚本查的索引

`scripts/build-capability-index.mjs` 直接读取此表。首列用空格分隔仓库相对路径，目录以 `/` 结尾，最长匹配优先。IPC 列注明跨进程边界，纯本地逻辑无需新增 IPC。末列给出第一条可运行的验证入口。

| 目标路径 | 子系统 | IPC / 边界 | 合同 | 验证 |
|---|---|---|---|---|
| electron/agentLane/ electron/shared/agentLane/ src/workbench/ai/ | Agent 会话 | electron/agentLane/laneIpc.ts | electron/shared/agentLane/laneDesktopContracts.ts | electron/agentLane/laneIpc.test.ts |
| electron/capabilityCore/ electron/shared/agentCapabilities/ | 工具与 MCP | electron/capabilityCore/mcpProtocol.ts | electron/shared/agentCapabilities/modelFacingToolRegistry.ts | electron/capabilityCore/mcpProtocol.test.ts |
| electron/ai/ electron/textTaskRunner.ts electron/agentLane/laneModelCall.mts electron/shared/agentLane/modelCallPort.ts | 文本调用 | electron/ai/textStreamIpc.ts | electron/shared/agentLane/modelCallPort.ts | electron/textTaskRunner.test.ts |
| electron/settings/telemetryIpc.ts electron/telemetry/ electron/shared/contracts/telemetry.ts electron/shared/contracts/trajectorySubmission.ts infra/feedback-worker/ scripts/intake-radar.mjs scripts/lib/intake-radar/ | O-loop 遥测 | electron/settings/telemetryIpc.ts | electron/shared/contracts/trajectorySubmission.ts | scripts/intake-radar.node-test.mjs |
| src/design/ src/vendor/tablerIcons.ts src/vendor/tablerIcons.d.ts | UI 设计系统 | 渲染层本地 | src/design/iconTiers.ts | src/design/iconTiers.test.ts |
| src/workbench/generationCanvas/ electron/projects/ | 生成画布与项目保存 | electron/projects/projectsIpc.ts | electron/shared/contracts/projectSaveFailure.ts | electron/projects/projectsIpc.test.ts |
| src/workbench/generationCanvas/nodes/director/ electron/director/ electron/shared/contracts/directorMobileBridge.ts | 3D 导演台工作区 | electron/director/mobileBridgeIpc.ts | electron/shared/contracts/directorMobileBridge.ts | src/workbench/generationCanvas/nodes/director/directorEditorPersistence.test.ts |
| electron/shared/modelArchetypes/ electron/shared/videoCapabilities/ electron/capabilityCore/generationResolveIpc.ts src/workbench/generationCanvas/nodes/controls/archetypeMeta.ts | 模型档案 | electron/capabilityCore/generationResolveIpc.ts | electron/shared/modelArchetypes/entry.ts | electron/shared/modelArchetypes/archetypeSingleEntry.structure.test.ts |
| electron/integrationCertification/ electron/localRuntime/ electron/shared/integrationContract.ts | 模型接入 | electron/integrationCertification/integrationSessionIpc.ts | electron/shared/integrationContract.ts | electron/integrationCertification/integrationSession.test.ts |
| src/workbench/timeline/ src/workbench/preview/ src/workbench/adoption/ | 时间轴与预览 | 项目保存 electron/projects/projectsIpc.ts | src/workbench/timeline/kernel/timelineKernel.ts | src/workbench/timeline/kernel/timelineKernel.test.ts |
| electron/export/ electron/shared/contracts/exportTypes.ts src/workbench/timeline/agent/exportToolCall.ts | 导出 | electron/export/exportJobIpc.ts | electron/shared/contracts/exportTypes.ts | electron/export/ffmpegFiltergraph.test.ts |
| electron/productionRun/ electron/shared/contracts/productionRunTypes.ts | 制作流程 | electron/productionRun/productionRunIpc.ts | electron/shared/contracts/productionRunTypes.ts | electron/productionRun/productionRunState.test.ts |
| docs/engineering/test-routing.json scripts/test-focused.mjs scripts/pr-judgement-lib.mjs scripts/check-pr-judgement.mjs | 测试路由 | 本地与 CI | docs/engineering/test-routing.json | scripts/test-focused.node-test.mjs |

架构变了，在同一个请求里改这一份；只写已经在跑的。
