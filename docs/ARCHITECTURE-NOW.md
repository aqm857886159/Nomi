# 现在真正跑的是什么

> 状态：🚧 长期维护
> 最后核对：2026-12-12 · 代码基线 `origin/main@9b5f715cd`

先从目标文件找到跨层入口，再沿下表的代码锚点核实。旧方案、历史合同和未合入的 PR 都不能证明今天的运行路径。查在途改动用 `gh pr list --state open --limit 50`。

## 跨层架构索引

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
| electron/shared/timeline/ src/workbench/timeline/ src/workbench/preview/ src/workbench/adoption/ | 时间轴与预览 | 项目保存 electron/projects/projectsIpc.ts | electron/shared/timeline/kernel/timelineKernel.ts | src/workbench/timeline/kernel/timelineKernel.test.ts |
| electron/export/ electron/shared/contracts/exportTypes.ts src/workbench/timeline/agent/exportToolCall.ts | 导出 | electron/export/exportJobIpc.ts | electron/shared/contracts/exportTypes.ts | electron/export/ffmpegFiltergraph.test.ts |
| electron/productionRun/ electron/shared/contracts/productionRunTypes.ts | 制作流程 | electron/productionRun/productionRunIpc.ts | electron/shared/contracts/productionRunTypes.ts | electron/productionRun/productionRunState.test.ts |
| docs/engineering/test-routing.json scripts/test-focused.mjs scripts/pr-judgement-lib.mjs scripts/check-pr-judgement.mjs | 测试路由 | 本地与 CI | docs/engineering/test-routing.json | scripts/test-focused.node-test.mjs |

## 子系统现状

| 子系统 | 现在跑的是什么 | 权威锚点 | 常见误解 |
|---|---|---|---|
| Agent 会话 | 主进程注册 pi lane。面板订阅同一工作区，创作、分镜、生成、预览按当前页面提供停靠点。项目身份决定持久会话绑定。 | `electron/main.ts:367`、`electron/agentLane/laneIpc.ts:37`、`src/workbench/ai/v4/useAgentPanelV4Data.ts:134`、`src/workbench/WorkbenchShell.tsx:318`、`electron/shared/contracts/projectAgentContextBinding.ts:25` | 旧宿主的步数上限不适用。功能归因键不能推断独立历史。 |
| 工具与 MCP | 动词声明投影到模型可见注册表。内部 lane 区分原生和延迟工具，外部 MCP 从协议服务公开工具。付费能力另受边界限制。 | `electron/shared/agentCapabilities/verbDeclarations.ts:17`、`electron/shared/agentCapabilities/modelFacingToolRegistry.ts:94`、`electron/agentLane/laneToolCatalog.ts:44`、`electron/shared/agentCapabilities/paidBoundary.ts:84`、`electron/capabilityCore/mcpProtocol.ts:223` | 看到描述不代表有调用权限。 |
| 文本调用 | 文本任务经 executeTextTask，单次模型调用归 pi-ai 接口 callModelOnce。 | `electron/ai/textStreamIpc.ts:53`、`electron/textTaskRunner.ts:60`、`electron/agentLane/laneModelCall.mts:30` | 流式事件通道不拥有模型实现。 |
| O-loop 遥测 · 授权与生产 | 地区策略和设置决定授权。主进程接收结算回合，按授权版本和内容开关投影，渲染进程不能代发轨迹或任务终态。 | `electron/telemetry/regionPolicy.ts:3`、`electron/settings/telemetryIpc.ts:42`、`electron/settings/telemetryIpc.ts:63`、`electron/agentLane/laneDesktopRuntime.ts:220`、`electron/telemetry/recordLaneTrajectory.ts:15`、`electron/telemetry/trajectoryProjection.ts:184` | 手动反馈附件和独立轨迹是不同入口。 |
| O-loop 遥测 · 送达与分诊 | Outbox 单发到 `/v1/trajectories`，Worker 按共用 Schema 校验、清洗。雷达读 `trajectories/`，分别汇总任务终态和轨迹。 | `electron/telemetry/telemetryOutbox.ts:138`、`electron/shared/contracts/trajectorySubmission.ts:50`、`infra/feedback-worker/src/worker.mjs:91`、`scripts/intake-radar.mjs:78`、`scripts/lib/intake-radar/aggregate.mjs:705` | 轨迹不能混入批量 events。缺样本不能推断成功。 |
| UI 设计系统 | 复用 src/design/ 的按钮等组件。业务引入 `@tabler/icons-react`，Vite 指向 `src/vendor/tablerIcons`。容器从 ICON_TIERS 对应档位设置尺寸、描边。 | `src/design/actions.tsx:141`、`vite.config.ts:227`、`src/vendor/tablerIcons.ts:10`、`src/design/iconTiers.ts:10`、`src/design/iconTiers.ts:20` | 按钮内图标不单独传 size 和 stroke。 |
| 生成画布与项目保存 | GenerationCanvas 承载 React Flow，页面浮层由 GenerationPageLayer 挂载。项目保存和节点补丁有各自入口。 | `src/workbench/generationCanvas/components/GenerationCanvas.tsx:14`、`src/workbench/generation/pageLayer.tsx:25`、`electron/projects/projectsIpc.ts:96`、`electron/projects/projectsIpc.ts:125` | 生成页浮层不等于整窗遮罩。 |
| 3D 导演台工作区 | DirectorEditor 统筹视口和镜头时间轴，编辑器持久化层写回画布节点。手机虚拟相机经单独 IPC。 | `src/workbench/generationCanvas/nodes/director/DirectorEditor.tsx:289`、`src/workbench/generationCanvas/nodes/director/DirectorViewShell.tsx:68`、`src/workbench/generationCanvas/nodes/director/timeline/DirectorTimeline.tsx:70`、`src/workbench/generationCanvas/nodes/director/directorEditorPersistence.ts:35`、`electron/director/mobileBridgeIpc.ts:74` | 旧 scene3d 只走迁移 `src/workbench/generationCanvas/nodes/director/migration/migrateScene3dNode.ts:24`，Agent 写入见 `src/workbench/generationCanvas/nodes/director/agent/applyDirectorWrite.ts:270`。 |
| 模型档案 modelArchetypes | resolveModelArchetype 按模型、变体收窄档案，modeForInputs 匹配输入。参考槽来自模式声明，AssetReference 展示，buildArchetypeInputParams 组装请求。 | `electron/shared/modelArchetypes/entry.ts:213`、`electron/shared/modelArchetypes/modeForInputs.ts:194`、`electron/shared/videoCapabilities/types.ts:107`、`src/workbench/assets/AssetReference.tsx:103`、`src/workbench/generationCanvas/nodes/controls/archetypeMeta.ts:794` | 不能靠模型名在 UI 再猜一套参考槽。 |
| 模型接入 | 接入会话管理凭据和认证阶段。LocalAI 走外部运行时探测。 | `electron/shared/integrationContract.ts:4`、`electron/integrationCertification/integrationSession.ts:1088`、`electron/localRuntime/localAiExternalProbe.ts:273` | 发现模型不等于已通过生成认证。 |
| 资源库与上传 | 资源库共用检索和最近使用排序。供应商调用前由资产接入层判断链接是否需要上传、选择候选。 | `src/workbench/library/libraryDiscovery.ts:38`、`src/workbench/library/libraryDiscovery.ts:142`、`electron/catalog/assetLocalization.ts:485`、`electron/catalog/assetLocalization.ts:660` | 本地可见不代表供应商可读。 |
| 分镜落轴 | 规划选片后由采纳桥落轴，字幕优先读 subtitle 再读 dialogue，前镜头的转场随片段落轴。 | `src/workbench/generationCanvas/agent/storyboardTimelinePlan.ts:75`、`src/workbench/adoption/adoptStoryboardBatch.ts:82`、`src/workbench/adoption/adoptStoryboardBatch.ts:121`、`src/workbench/adoption/adoptStoryboardBatch.ts:219` | 只看 planner 会漏掉字幕与转场。 |
| 时间轴与预览 | TimelineState 分开保存轨道、文字及转场。内核校验并应用操作，PreviewInspector 读取选中片段，构图共用 fit、缩放和偏移计算。 | `electron/shared/timeline/timelineTypes.ts:80`、`electron/shared/timeline/kernel/timelineValidation.ts:119`、`electron/shared/timeline/kernel/timelineKernel.ts:542`、`src/workbench/preview/inspector/PreviewInspector.tsx:123`、`electron/shared/timeline/clipFraming.ts:65` | 未设构图时走 `electron/shared/timeline/clipFraming.ts:22` 的 contain 默认值。 |
| 文字叠层与音量 | 文字中心按归一化坐标吸附、换算像素，字体 ID 解析为字体栈。片段增益和淡入淡出按帧计算。 | `electron/shared/timeline/overlayTransform.ts:44`、`electron/shared/timeline/overlayTransform.ts:56`、`electron/shared/timeline/textFonts.ts:20`、`electron/shared/timeline/clipAudio.ts:51` | 编辑器屏幕像素不能直接写成导出坐标。 |
| 导出与媒体工具 | 任务经导出 IPC，FFmpeg 处理构图、音频、转场并在最后合成文字。Agent 的媒体读取与导出命令分开。 | `electron/export/exportJobIpc.ts:34`、`electron/export/ffmpegFiltergraph.ts:91`、`electron/export/ffmpegFiltergraph.ts:242`、`electron/export/ffmpegFiltergraph.ts:644`、`electron/shared/projectMediaQuery.ts:253`、`src/workbench/timeline/agent/exportToolCall.ts:173` | 声明转场不代表 FFmpeg 已实现该类型。任务回执不能证明画面质量。 |
| 制作流程 | 阶段模板包含 assemble，运行与作业各有状态转移。 | `electron/productionRun/productionPlaybooks.ts:42`、`electron/productionRun/productionRunState.ts:72`、`electron/productionRun/productionRunState.ts:83` | 有阶段定义不代表所有任务都经过该阶段。 |
| 测试路由 | pathRules 推出 PR 类别下限，正文判据核对证据。定向测试另从变动文件选择测试并构造命令。 | `docs/engineering/test-routing.json:127`、`scripts/pr-judgement-lib.mjs:234`、`scripts/pr-judgement-lib.mjs:312`、`scripts/test-focused.mjs:80`、`scripts/test-focused.mjs:112` | 定向测试通过不能替代分类证据、独立验收或 CI。 |

架构改变时在同一 PR 更新入口、锚点和误解列。只写已运行的路径，计划放在 `docs/plan/`。
