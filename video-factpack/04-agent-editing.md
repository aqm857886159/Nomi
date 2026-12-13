# 04 · Agent 剪辑能力与量具诚实盘点

**事实基线**：`4ba46d4430dedd40bd2470f52c8f6540f11cd138`，2026-12-14。

**证据口径**

- **源码已核实**：指定提交中存在的声明、调用路径、执行逻辑及返回结构。
- **仓内实测**：仓库已保存的历史测试报告、结果文件或轨迹，保留其原始日期与适用范围。
- **推断**：根据代码结构判断的体验影响，未经过本次实际运行验证。
- **缺量具**：缺少能够回答对应业务问题的测量结果或测量方法。

为便于核对，下文较长的 `file#symbol` 采用以下仓库相对目录缩写。

| 缩写 | 仓库目录 |
|---|---|
| `S` | `electron/shared/agentCapabilities/` |
| `L` | `electron/agentLane/` |
| `C` | `electron/capabilityCore/` |
| `A` | `src/workbench/timeline/agent/` |
| `T` | `src/workbench/timeline/` |
| `W` | `src/workbench/` |
| `E` | `electron/telemetry/` |

## 1. 工具面和执行架构

### 1.1 判断工具是否存在，必须核对三层

| 层级 | 真源与职责 |
|---|---|
| 能力契约 | `S/registry.ts#CAPABILITY_CONTRACTS`、`#capabilityPlanReviewOf`、`#capabilitySupportsUndo`。登记能力、操作、别名、审批及可撤销属性。 |
| 模型可见工具 | `S/modelFacingToolRegistry.ts#collectSpecs`、`#MODEL_FACING_TOOL_SPECS`、`#modelFacingToolSpecs`，以及 `S/modelFacingTools.ts#projectMcpTool`、`#resolveMcpSpec`、`#toSemanticInput`。决定模型看到什么名字、参数和操作。 |
| 实际执行 | Lane 的 `L/laneDesktopTools.ts#createDesktopLaneTools`、`L/laneTimelineTools.ts#createTimelineLaneTools`、`L/laneExtendedTools.ts#createExtendedLaneTools`，以及 MCP 的 `C/mcpToolCatalog.ts#MCP_TOOL_CATALOG`、`#MCP_TOOL_RESOLVER`、`C/mcpCapabilityProjection.ts#MCP_CAPABILITY_RESOLVER`、`C/mcpProtocol.ts#createNomiMcpServer`。 |

模型动词的声明集中于：

- `S/verbs/readVerbs.ts#readVerbs`
- `S/verbs/writeVerbs.ts#writeVerbs`
- `S/verbs/verbSemanticInput.ts#timelineReadInputOf`
- `S/verbs/verbSemanticInput.ts#assetReadInputOf`
- `S/verbs/verbProjections.ts#editTimelineModelSchema`
- `S/verbs/verbProjections.ts#undoModelSchema`
- `S/verbs/verbProjections.ts#exportVideoModelSchema`
- `S/verbs/verbProjections.ts#checkJobModelSchema`
- `S/verbs/verbProjections.ts#cancelJobModelSchema`

**重要区别**：契约里的 operation、传输方法别名以及模型可调用工具名是三个不同层级。不能通过搜索 `verify_render`、`get_media` 等字符串，直接判断模型拥有同名工具。

### 1.2 两条主要执行链

**内置 Lane**

```text
模型工具调用
  → laneTools / laneDesktopTools
  → laneTimelineTools 或 laneExtendedTools
  → laneVerbTransport
  → 对应 TransportAdapter
  → VerifiedInvocation / CapabilityExecutorRegistry
  → Renderer 已注册项目执行面
  → 时间轴内核、素材库或导出作业
  → 工具结果 / 审批回执
```

主要依据：

- `L/laneHost.mts#openLane`
- `L/laneToolCatalog.ts#LANE_MODEL_TOOL_CATALOG`、`#LANE_DEFERRED_TOOL_CATALOG`
- `L/laneExtendedDesktopPorts.ts#createLaneExtendedDesktopPorts`
- `L/laneVerbTransport.ts#verbToTransportCall`、`#exportJobTransportCall`
- `C/timelineTransportAdapters.ts#createPiTimelineReadTransportAdapter`、`#createPiTimelineWriteTransportAdapter`
- `C/phase4SurfaceTransportAdapters.ts#createPiPhase4SurfaceTransportAdapter`
- `C/capabilityExecutorRegistry.ts#CapabilityExecutorRegistry.execute`
- `W/NomiStudioApp.tsx#NomiStudioApp`
- `W/project/projectCanvasReadSurface.ts#registerProjectCanvasReadSurface`

**外部 MCP**

```text
MCP Client
  → mcpProtocol
  → MCP 工具解析与参数投影
  → 项目租约 / 权限 / 必要的人类确认
  → rpcServer
  → Renderer capabilityApplyHandler 或 Main 执行器
  → MCP text / structuredContent / image
```

主要依据：

- `C/mcpCapabilityProjection.ts#parseDerivedCall`、`#createMcpCapabilityResolver`
- `C/mcpProtocol.ts#createNomiMcpServer`、`#buildToolResultPayload`
- `C/rpcServer.ts#startRpcServer`
- `W/capability/capabilityApplyHandler.ts#handleCapabilityApply`

Lane 的可信调用工厂位于 `C/verifiedCapabilityInvocationRendererFactories.ts`，具体包括：

- `createRendererTimelineReadVerifiedInvocationFactory`
- `createRendererTimelineWriteVerifiedInvocationFactory`
- `createRendererAssetReadVerifiedInvocationFactory`
- `createRendererExportReadVerifiedInvocationFactory`
- `createRendererExportWriteVerifiedInvocationFactory`

这些工厂负责绑定项目、目标和前置条件。MCP 编辑工具另经已验证连接、`leaseHandle` 和相应 scope 校验。

---

## 2. 时间轴、媒体与导出动词完整对照

以下跳数统计业务执行请求经过的 Electron 进程边界。返回响应、审批交互、进度通知、素材流读取及分块上传不重复计入基础跳数。

- **0 跳**：纯 Main。
- **1 跳**：Main → Renderer。
- **2 跳**：Main → Renderer → Main，内部可能再发多次 IPC。
- `—` 表示当前模型工具目录没有直接对应入口。

### 2.1 时间轴工具

| Lane 工具 | MCP 工具及参数 | 内核 operation | 声明与执行器 | 跳数 | 审批、Undo、回执 |
|---|---|---|---|---|---|
| `read_timeline` | `nomi_timeline_read`，不传范围 | `read_timeline` | `S/timelineRead.ts#timelineReadSemanticInputSchema` → `A/timelineCapabilityTarget.ts#executeTimelineReadTarget`、`#projectTimeline` | 1 | 只读，无 Undo，返回 revision |
| `read_timeline` | `nomi_timeline_read`，传 `startFrame`、`endFrame` | `inspect_timeline_range` | 同上，参数派生见 `S/verbs/verbSemanticInput.ts#timelineReadInputOf` | 1 | 只读，返回范围及 revision |
| `preview_timeline` | `nomi_timeline_read`，传 `frame` | `preview_timeline` | `S/timelineRead.ts#previewTimelineArgs` → `A/timelineFrameRead.ts#readTimelineSurface` | 1 | 只读，返回 JPEG 和帧元数据 |
| — | `nomi_timeline_edit`，`operation=preview` | `propose_edit_plan` | `C/mcpCapabilityProjection.ts#TIMELINE_EDIT_MCP_ADAPTER` → `A/timelineCapabilityTarget.ts#previewPlan` | 1 | 无需确认，只验证，返回 diff、诊断及候选时间轴 |
| `edit_timeline` | `nomi_timeline_edit`，`operation=apply` | `apply_edit_plan` | `S/timelineWrite.ts#TIMELINE_WRITE_CAPABILITY` → `A/timelineCapabilityTarget.ts#applyPlan` | 1 | Lane 按策略复审，MCP 逐次确认，可 Undo，有回执 |
| `undo` | `nomi_timeline_edit`，`operation=undo` | `undo_timeline_edit` | `S/timelineWrite.ts#timelineWriteSemanticInputSchema` → `A/timelineCapabilityTarget.ts#undoPlan` | 1 | Lane 无计划复审，MCP 逐次确认，返回撤销结果及 revision |

**读操作的实际返回内容**

`A/timelineCapabilityTarget.ts#projectTimeline`、`#compactClip`、`#compactTextClip` 与 `S/timelineRead.ts#timelineReadResultSchema` 共同确认：

- 完整读取返回 `revision`、`fps`、`scale`、`playheadFrame`、`durationFrames`、`valid`、可选 `diagnostics`。
- 返回 `tracks`、`textClips`、`transitions`。
- 媒体片段包含 ID、类型、轨道、来源节点、标签、起止帧、时长、源窗口、适用的取景与音频参数。
- `sourceAvailable` 由 `Boolean(clip.url)` 得出，仅表示存在来源 URL，不能证明文件可解码。
- 范围读取筛选与 `[startFrame,endFrame)` 相交的片段，保留原片段时间边界。
- 范围结果有 `revision`，没有完整结果中的 `fps`、播放头、转场等字段。

这里存在一处说明与执行不一致。`S/verbs/readVerbs.ts#readVerbs` 的说明写着只有全量读取返回 revision，实际范围读取也返回 revision。

### 2.2 媒体、转写与素材导入

| Lane 工具 | MCP 工具及参数 | 实际 operation | 声明与执行器 | 跳数 | 审批、Undo、回执 |
|---|---|---|---|---|---|
| `look_at_media` | `nomi_media_query`，搜索字段 | `search_media` | `S/assetRead.ts#ASSET_READ_CAPABILITY` → `A/phase4CapabilityTargets.ts#executeAssetReadTarget` → `A/mediaToolCall.ts#applyMediaToolCall` | 2 | 只读，返回素材列表 |
| `look_at_media` | `nomi_media_query`，`assetId` | `inspect_media` | 同上，技术信息由 `A/mediaToolCall.ts#loadElementMetadata` 等读取 | 2 | 只读，返回素材及技术元数据 |
| `look_at_media` | `nomi_media_query`，`assetId` 加起止帧 | `inspect_source_range` | `A/mediaToolCall.ts#sourceRangeUsages` | 2 | 只读，返回来源范围与时间轴使用情况 |
| `look_at_media` | `nomi_media_query`，`assetId` 加 `waveform` | `read_waveform` | `A/mediaToolCall.ts#decodeWaveform`、`#withWaveformDeadline` | 2 | 只读，返回数值波形 |
| — | — | `get_media` | `S/assetRead.ts#assetReadSemanticInputSchema`、`A/mediaToolCall.ts#applyMediaToolCall` | 内部可执行 | 契约有此分支，当前公开参数映射没有独立选择它的入口 |
| `read_transcript` | `nomi_transcript_read`，`operation=read_transcript` | `read_transcript` | `S/transcriptRead.ts#TRANSCRIPT_READ_CAPABILITY` → `C/transcriptReadTransportAdapters.ts#executeTranscriptReadCapability` → `electron/video/understanding.ts#readTranscript` | 0 | 只读，分页读取已有转写 |
| `find_transcript` | `nomi_transcript_read`，`operation=find_transcript` | `find_transcript` | 同一适配器 → `electron/video/understanding.ts#findTranscript` | 0 | 只读，返回匹配文本及帧区间 |
| — | `nomi_asset_import` | `asset.import` | `C/mcpToolCatalog.ts#ASSET_IMPORT_TOOL` → `C/assetImportRoute.ts#dispatchAssetImport` → `C/core.ts#importProjectAsset` | 0 | 有路径、文件和导入准入校验，未见时间轴式逐次确认或 Undo。返回素材身份及内容哈希 |

媒体查询和转写读取需要区分：

- `nomi_media_query` 通过参数形状选择操作，没有要求模型填写上述 `operation`。
- `nomi_transcript_read` 有明确的 `operation` 判别字段。
- `get_media` 虽然存在于能力契约与执行器，`S/verbs/verbSemanticInput.ts#assetReadInputOf` 实际只派生另外四种操作。

媒体查询参数限制：

| 参数 | 已核实限制 |
|---|---|
| `query` | 最多 200 字符 |
| `kinds` | `image`、`video`、`audio`，最多三项 |
| `limit` | 默认 20，最大 100 |
| 素材库扫描 | 每页 500，累计达到 5,000 停止 |
| `inspect_source_range` | 需要完整起止帧，使用记录最多 4,096 条 |
| `waveform.buckets` | 1–256，默认 64 |

依据：`S/assetRead.ts#assetReadSemanticInputSchema`、`#ASSET_SOURCE_USAGE_LIMIT`，`A/mediaToolCall.ts#listProjectAssets`、`#applyMediaToolCall`。

**另有两处契约与行为差异。**

1. `look_at_media` 的工具说明将来源范围描述为素材帧率，`A/mediaToolCall.ts#applyMediaToolCall` 计算技术时长对应帧数时使用 `timeline.fps`。不同帧率素材存在语义偏差风险。
2. `nomi_asset_import` 的工具描述仍写着有限图片、视频格式及 64MB，实际准入使用 `C/importAssetGuard.ts#IMPORT_ALLOWED_EXTENSIONS` 与 `electron/shared/contracts/mediaImportPolicy.ts#MEDIA_IMPORT_SURFACES`。素材库允许的类别为 `image`、`video`、`audio`、`model3d`，该入口的 `hardCapBytes` 为 `null`，仍受实际文件、磁盘余量等准入条件限制。

### 2.3 导出工具

| Lane 工具 | MCP 工具及参数 | 实际 operation | 声明与执行器 | 跳数 | 审批、Undo、回执 |
|---|---|---|---|---|---|
| `export_video` | — | `export_timeline` | `S/exportCapabilities.ts#EXPORT_WRITE_CAPABILITY` → `A/phase4CapabilityTargets.ts#executeExportWriteTarget` → `A/exportToolCall.ts#defaultStartExport` | 2 | 不可逆，逐次确认，有提交回执，无 Undo |
| `check_job`，`domain=export` | `nomi_export_job`，`operation=status` | `inspect_export_job` | `S/exportCapabilities.ts#EXPORT_READ_CAPABILITY` → `A/phase4CapabilityTargets.ts#executeExportReadTarget` → `A/exportToolCall.ts#compactJob` | 2 | 只读，返回作业状态及产物摘要 |
| — | `nomi_export_job`，`operation=verify` | `verify_render` | `C/mcpCapabilityProjection.ts#EXPORT_JOB_MCP_ADAPTER` → `A/exportToolCall.ts#applyExportToolCall` → `electron/export/exportJobManager.ts#ExportJobManager.verifyJobOutputForProject` | 2 | 只读，返回产物校验证据 |
| `cancel_job`，`domain=export` | — | `cancel_export_job` | `S/exportCapabilities.ts#EXPORT_WRITE_CAPABILITY` → `A/exportToolCall.ts#applyExportToolCall` | 2 | 不可逆写，逐次确认，无 Undo，返回取消结果 |

**关键非对称性**

- 内置 Lane 能启动、查询和取消导出。
- MCP 的独立导出工具只有 `nomi_export_job`，操作只有 `status`、`verify`。
- `export.write` 的 MCP 暴露策略为 `internal_only`。
- Lane 的 `check_job` 只映射到作业状态读取，没有模型可见的独立 `verify_render` 动词。
- 当前没有直接公开的 `nomi_export_start`、`nomi_export_cancel`、`nomi_export_video`。

依据：`S/exportCapabilities.ts#EXPORT_READ_CAPABILITY`、`#EXPORT_WRITE_CAPABILITY`，`L/laneVerbTransport.ts#verbToTransportCall`，`C/mcpCapabilityProjection.ts#MCP_CAPABILITY_RESOLVER`。

#### 导出参数与状态枚举

| 字段 | 所有取值 |
|---|---|
| `aspectRatio` | `16:9`、`9:16`、`1:1`、`4:5`、`3:4`、`4:3`、`21:9` |
| `resolution` | `720p`、`1080p` |
| `quality` | `small`、`standard`、`high` |
| `backend` | `filtergraph`、`webm` |
| `domain` | `generation`、`export`，导出必须使用后者 |
| `status` | `queued`、`preparing`、`planning`、`rendering`、`encoding`、`muxing`、`finalizing`、`succeeded`、`failed`、`cancelled` |
| `manifestIntegrity` | `canonical`、`legacy_complete`、`legacy_incomplete` |
| 启动拒绝码 | `stale_revision`、`empty_timeline` |
| 不可取消码 | `export_not_cancellable` |

`expectedRevision` 为启动必填条件。默认使用当前预览比例、`1080p`、`standard`，可传 `outputName`。

依据：`S/exportCapabilities.ts#exportWriteSemanticInputSchema`、`#exportWriteResultSchema`，`electron/shared/contracts/exportTypes.ts#EXPORT_JOB_STATUSES`，`A/exportToolCall.ts#exportProfile`、`#applyExportToolCall`。

`check_job` 和 `cancel_job` 还共用生成任务域。`L/laneVerbTransport.ts#verbToTransportCall` 明确按 `domain` 分流，生成域分别映射 `read`、`cancel`。缺少合法任务引用时不能依靠猜测节点 ID 寻找导出任务。

### 2.4 与时间轴相交的画布、生成和制作 Run 工具

以下入口会影响可剪辑素材或制作时间轴，应纳入整体体验分析。

| Lane / MCP | 相关操作 | 实际能力与边界 |
|---|---|---|
| `look_at_canvas` / `nomi_read` | `target=canvas` | 读取画布节点、生成结果、镜头信息及已有拉片表。执行可使用已捕获快照、Renderer 或磁盘。 |
| `draft_shots`、`generate` | 镜头草稿及生成执行 | 生成素材，有独立任务及花费确认链路。生成成功不等于已经落轨。 |
| `nomi_operation_plan` | 新建或修订生成计划 | 按有无 `operationId` 分流。 |
| `nomi_operation_preview` | 预演生成执行 | 生成计划预演，不能用于读取时间轴合成画面。 |
| `nomi_operation_gate` | `phase=request`、`decide` | 请求或提交生成审批。 |
| `nomi_operation_execute` | 启动生成 | 进入生成任务执行。 |
| `nomi_operation_control` | `action=cancel`、`reconcile` | 取消或核对生成任务。 |
| `nomi_canvas_edit` | `operation=arrange_storyboard_to_timeline` | 将指定分镜批量落到时间轴，Main → Renderer，支持批量历史记录。 |
| `nomi_run_start` | 创建制作 Run | 可进入后续分镜物化、排片、验镜及导出流程。 |
| `nomi_run_control` | `pause`、`resume`、`cancel`、`set_trust` | 控制制作 Run，涉及信任档位及相应审批。 |
| `nomi_run_gate` | `decide`、`materialize` | 制作门决策和物化。 |
| `nomi_artifact_review` | `approve`、`request_changes`、`reject`、`revise` | 审阅或修订剧本、分镜产物。 |

相关声明：

- `C/mcpToolCatalog.ts#READ_TARGETS`、`#RUN_START_TOOL`、`#RUN_CONTROL_TOOL`、`#RUN_GATE_TOOL`
- `C/mcpGenerationToolCatalog.ts#MCP_GENERATION_TOOL_CATALOG`
- `S/canvasWrite.ts#arrangeStoryboardActionInputSchema`
- `C/canvasReadPortResolver.ts#createCanvasReadPortResolver`

`nomi_read` 的完整 target 枚举为 `canvas`、`projects`、`models`、`model`、`generation_context`、`operation`、`run`、`run_events`、`artifact`、`artifact_content`、`setup`、`onboarding_kit`、`task`。

**分镜落轨的实际执行链**

```text
nomi_canvas_edit
  → arrange_storyboard_to_timeline
  → executeCanonicalCanvasPlanPatch
  → executeCanvasWriteTarget
  → applyCanvasToolCall
  → arrangeStoryboardToTimeline
  → adoptStoryboardBatch
```

对应：

- `W/capability/canonicalCanvasPlanPatch.ts#executeCanonicalCanvasPlanPatch`
- `W/generationCanvas/agent/canvasWriteTarget.ts#executeCanvasWriteTarget`
- `W/generationCanvas/agent/applyCanvasToolCall.ts#applyCanvasToolCall`
- `W/generationCanvas/agent/sendStoryboardToTimeline.ts#arrangeStoryboardToTimeline`
- `W/adoption/adoptStoryboardBatch.ts#adoptStoryboardBatch`

可指定 1–48 个 `nodeIds`。这条链支持批量落轨、去重与历史提交，返回画布侧变更证据，不能直接等同于 `edit_timeline` 的时间轴 `undoToken`。

`C/mcpProtocol.ts#createNomiMcpServer` 在客户端支持表单确认且 App 已打开时优先询问分镜操作。它采用画布写的确认路径，与 `nomi_timeline_edit` 的确认条件存在区别。

制作 Run 另有内部 `production.arrange`、`production.verify-shots`、`production.export`、`production.capture-export`，见 `W/capability/capabilityApplyHandler.ts#handleCapabilityApply` 和 `electron/export/exportJobs.ts#executeProductionRunExport`。

因此，外部 Agent 可以借制作流程抵达导出，但独立 `nomi_export_job` 仍然没有启动导出的操作。

---

## 3. 时间轴编辑内核究竟支持什么

声明真源为 `S/timelineRead.ts#timelineOperationSchema`、`#timelineEditPlanSchema`。

执行真源为 `T/kernel/timelineKernel.ts#applyTimelineOperations`、`#applyOperation`。

一份计划包含 `planId`、`baseRevision`、`summary`、`operations`，其中 `operations` 数量为 **1–128**。时间位置与时长以整数帧表达。

### 3.1 全部 10 种 operation

| `kind` | 参数、action 及枚举 | 执行器与重要限制 |
|---|---|---|
| `move` | `clipId`、`startFrame`、可选 `targetTrackId` | `#applyMove`。能移到已有同类型轨道，拒绝类型不匹配及非法重叠。 |
| `remove` | `clipId` 或 `clipIds`，可选 `ripple` | `#applyRemove`。支持批量删除，波纹删除要求目标属于同一轨。 |
| `split` | `clipId`、`atFrame`、可选 `rightClipId` | `#applySplit`。在片段内部切开，创建右侧片段。 |
| `trim` | `clipId`、`edge=left/right`、`deltaFrame` | `#applyTrim`。调整左右边界，受源素材和有效时长约束。 |
| `source-window` | `clipId`、`sourceStartFrame`、`sourceEndFrame` | `#applySourceWindow`。调整视频、音频片段使用的源窗口。 |
| `ripple` | `fromFrame`、`deltaFrame`、可选 `trackId`、`includeText` | `#applyRipple`。可指定轨道或作用于多轨，拒绝边界穿过片段、负时间及重叠。 |
| `transition` | `action=set/remove`，`fromClipId`、`toClipId`，可选 `type`、`durationFrames` | `#applyTransition`。转场类型和实际可执行范围见下表。 |
| `text` | `action=add/edit/style/time/layout/remove` | `#applyText`、`#applyTextLayout`。支持文字及字幕的增删、样式、时间和布局。 |
| `clip-audio` | `audio.gainDb`、`muted`、`fadeInFrames`、`fadeOutFrames` | `#applyClipAudio`。作用于音频或视频片段，增益和淡入淡出受内核约束。 |
| `clip-framing` | `framing.fit`、`scale`、`offsetX`、`offsetY` | `#applyClipFraming`。作用于图片、视频片段。 |

### 3.2 转场枚举与真实渲染支持

| 类型 | Schema 接受 | 内核可正常设置 | 有对应视觉渲染 |
|---|---|---|---|
| `cut` | 是 | 是 | 硬切 |
| `dissolve` | 是 | 是 | 溶解 |
| `fade` | 是 | 是 | 淡变 |
| `match_cut` | 是 | 否 | 无 |
| `whip_pan` | 是 | 否 | 无 |

证据：

- `S/timelineRead.ts#timelineOperationSchema`
- `T/timelineVisualFeedback.ts#EXPORT_TRANSITION_TYPES`
- `T/timelineVisualFeedback.ts#resolveTimelineTransitionFeedback`
- `T/kernel/timelineKernel.ts#applyTransition`
- `T/timelineTransition.ts#collectRenderableTransitionEdges`、`#resolveTimelineTransitionsAtFrame`

`match_cut` 和 `whip_pan` 虽然可通过输入枚举，但正常合法接缝进入内核后会遇到 `transition_unsupported_type`。

非硬切转场还要求合法的视觉片段接缝，时长至少一帧且严格短于相邻两段中较短的一段。

**结论**：模型侧枚举有 5 种，当前实际可设置的有 3 种，其中 2 种有非硬切视觉效果。

### 3.3 文字、取景和音频的完整字段

| 能力 | 具体支持 |
|---|---|
| `text.add` | `id`、`text`、`style`、`startFrame`、`endFrame` 必填，可选 `sourceNodeId`、位置、缩放和字体 |
| `text.edit` | `clipId`、`text` |
| `text.style` | `clipId`、`style=caption/title` |
| `text.time` | `clipId`、`startFrame`、`endFrame` |
| `text.layout` | `clipId`，至少给出 `position`、`scale`、`fontFamily` 之一 |
| `text.remove` | `clipId` |
| 文字位置 | `position.x`、`position.y`，范围均为 0–1 |
| 文字缩放 | 0.2–5 |
| 字体 | `default`、`songti`、`kaiti`、`yuanti`、`serif-en` |
| 取景方式 | `contain`、`cover` |
| 取景缩放 | 0.25–4 |
| 取景偏移 | `offsetX`、`offsetY`，以画幅宽高为单位 |
| 片段增益 | −60 至 0 dB |
| 片段静音 | `muted=true/false` |
| 音频淡入淡出 | 非负整数帧，两者合计不得超过片段可见长度 |

依据：`S/timelineVisuals.ts#framingSchema`、`#framingPatchSchema`、`#textLayoutSchema`、`#TEXT_FONT_IDS`，`T/clipAudio.ts#MIN_CLIP_GAIN_DB`、`#MAX_CLIP_GAIN_DB`，`T/kernel/timelineKernel.ts#applyClipAudio`。

### 3.4 当前做不了的编辑操作

以下结论限定于当前可见工具及时间轴编辑契约，不代表底层媒体库或其他 UI 永远无法实现。

| 类别 | 当前 Agent 直接能力缺口 |
|---|---|
| 媒体插入 | 没有通用 `insert_clip`、`append_asset`、`replace_source` 或直接按 `assetId` 添加 BGM 的 operation。分镜批量落轨另有画布入口。 |
| 高频粗剪 | 没有独立复制、交换顺序、自动填隙、自动按内容粗剪动作。部分排序可以组合 `move`、`ripple` 完成。 |
| 多轨管理 | 没有创建、删除、重命名轨道，轨道锁定、静音、Solo 或轨道混音。已有同类型跨轨移动和多轨波纹。 |
| 调速 | 没有倍速、速度曲线、倒放、定格或时间重映射。 |
| 画面变换 | 没有旋转、镜像、任意裁切框、透视、遮罩及动态取景关键帧。 |
| 视觉特效 | 没有滤镜、调色、LUT、抠像、稳定、防抖或可编排效果链。 |
| 转场 | 没有实际可执行的匹配剪辑、甩镜以及更多转场参数。 |
| 音频处理 | 没有 EQ、压缩、降噪、响度归一、自动闪避、节拍对齐、左右声道调整或自动混音。 |
| 字幕 | 没有直接批量语音识别并落字幕的编辑 operation，没有逐字高亮、任意颜色描边和字幕动画参数。可用已有转写组合 `text.add`。 |
| 关键帧 | 当前取景、文字和增益状态是片段级参数，没有通用参数时间曲线。 |
| 输出 | 没有独立 Agent 工具选择 4K、编码器、码率、帧率、透明通道、多音轨及字幕封装策略。 |

判断依据是 `S/timelineRead.ts#timelineOperationSchema` 的封闭联合类型与 `T/kernel/timelineKernel.ts#applyOperation` 的实际分派，以及 `S/exportCapabilities.ts#exportWriteSemanticInputSchema`。

---

## 4. 审批、预览、Undo 和回执是否真实有效

### 4.1 Lane 审批

| 操作 | 当前策略 |
|---|---|
| 读取时间轴、单帧、素材、转写、作业状态 | 只读能力，无编辑计划审批 |
| `edit_timeline` | 可逆本地写，契约要求计划复审，允许复用安全审批 |
| `undo` | 可逆写，无时间轴计划复审 |
| `export_video`、导出域 `cancel_job` | 不可逆写，属于硬审批，`direct` 档仍需确认 |

工作模式还有另一层限制：

- `ask` 仅允许只读。
- `editSelection` 允许只读及可逆的选区编辑。
- `agent` 允许更广的任务执行，仍需通过审批策略。

依据：

- `L/laneApprovalGate.ts#createLaneApprovalGate`
- `electron/shared/agentLane/laneApproval.ts#preflightLaneApproval`
- `S/capabilityApprovalPolicy.ts#capabilityWorkModeDecision`
- `S/capabilityApprovalPolicy.ts#capabilityIsHardGated`
- `S/capabilityApprovalPolicy.ts#capabilityMayReuseSafeApproval`
- `S/timelineWrite.ts#TIMELINE_WRITE_CAPABILITY`

因此，不能写成“每次 Lane 剪辑必定弹窗”。`request` 档、已有安全授权以及 `direct` 档有不同表现。

### 4.2 MCP 时间轴确认

`C/mcpTimelineConfirmation.ts#handleTimelineEditConfirmation` 与 `C/rpcServer.ts#startRpcServer` 共同确认：

| 操作 | scope | 人类确认 |
|---|---|---|
| `nomi_timeline_read` | `timeline:read` | 无 |
| `nomi_timeline_edit.preview` | RPC 实际使用 `timeline:read` | 无 |
| `nomi_timeline_edit.apply` | `timeline:write` | 必须确认 |
| `nomi_timeline_edit.undo` | `timeline:write` | 必须确认 |

MCP 的 apply、undo 通过客户端 elicitation 询问。客户端不支持确认、用户拒绝、取消或超时，写入均不能继续。RPC 层还检查 `planConfirmed`。

未发现必须先执行成功一次 `preview` 才能调用 `apply` 的强制前置记录。

### 4.3 计划预览和编辑回执

Lane 的可见计划预览由以下代码组成：

- `W/ai/resident/timelineAgentSurface.tsx#isTimelinePlanTool`
- `W/ai/resident/timelineAgentSurface.tsx#useTimelinePlanPreview`
- `W/ai/resident/timelineAgentSurface.tsx#useTimelinePlanRows`
- `A/timelinePlanPreview.ts#previewTimelinePlan`
- `A/timelinePlanPreview.ts#timelinePlanPreviewBands`
- `A/timelinePlanSummary.ts#timelinePlanLines`
- `A/TimelinePlanPreviewLayer.tsx#TimelinePlanPreviewLayer`

预览层根据 pending 工具调用显示时间轴改动范围、轨道和计划说明，复用内核验证。覆盖层本身使用非交互绘制，审批决定由审批系统处理。

该预览也不能等同于“提前渲染编辑后的电影”。

### 4.4 版本、幂等和撤销

`A/timelineCapabilityTarget.ts#applyPlan` 核心机制：

1. 读取当前时间轴及 revision。
2. 核对 `baseRevision` 和计划身份。
3. 通过 `applyTimelineOperations` 验证和执行。
4. 提交时间轴历史及 Agent 元数据。
5. 再读实际落地状态，核对 revision。
6. 返回 `ok`、`applied`、`replayed`、`revision`、`diagnostics`、`diff`、`undoToken`、`changeId` 等结果。

Lane 的 `planId` 由 `S/verbs/verbProjections.ts#editTimelinePlanId` 根据 `toolCallId` 生成。MCP 的 `preview/apply` 需要提交包含显式 `planId` 的 `plan`。

同一栈顶计划和相同签名可以识别幂等重放。相同 ID 对应不同内容会触发冲突。

`T/kernel/timelineKernel.ts#timelineContentOf`、`#timelineRevision` 排除了播放头与缩放等视图状态对内容版本的干扰。

撤销存在以下限制：

- Lane 时间轴撤销使用 `changeId` 和 `expectedRevision`。
- MCP 使用 `undoToken`、`expectedRevision`，可选 `reason`。
- `A/timelineCapabilityTarget.ts#undoPlan` 核对项目、当前 revision、最新历史项及改动身份。
- 不能任意撤销历史中间的 Agent 编辑，没有公开 Agent `redo` 动词。
- `W/ai/resident/TimelineAgentReceiptEffect.tsx#TimelineAgentReceiptEffect` 监测新的历史元数据，并通过 `showUndoToast` 提供用户侧撤销入口。

**判断**：时间轴已具备有意义的事务保护和可撤销编辑能力。导出则有审批与任务回执，无法用时间轴 Undo 回滚导出行为。

---

## 5. Agent 能否真正看到画面

### 5.1 结论

**能读到真实合成图片。每次一帧，采用 Canvas 合成 JPEG。**

| 问题 | 答案 |
|---|---|
| Lane 调什么 | `preview_timeline({frame})` |
| MCP 调什么 | `nomi_timeline_read({leaseHandle,frame})` |
| 普通 `read_timeline` 有像素吗 | 没有 |
| `nomi_timeline_edit.preview` 有像素吗 | 没有，返回候选时间轴和差异 |
| 读取的是原素材截图吗 | 按时间轴状态合成，包含适用的视觉图层、取景、转场及文字 |
| 读取的是最终 FFmpeg 导出帧吗 | 否 |
| 返回多少帧 | 每次一个 `frame` |
| 图片格式 | `image/jpeg` |
| 尺寸 | 宽、高均不超过 768 |
| 编码限制 | Base64 字符串最多 `512 × 1024` 个字符 |
| 是否必须进入预览页 | 取帧函数没有预览页路由前置条件，但需要同一项目的可用 Renderer 执行面 |
| 是否已证实模型理解画面 | **缺量具** |

### 5.2 画面读回的实际路径

```text
preview_timeline / nomi_timeline_read(frame)
  → timeline.read
  → readTimelineSurface
  → snapshot
  → resolveTimelinePlaybackUrls
  → renderTimelineFrame
  → frameLayers
  → loadAssets
  → seekFrame
  → drawTimelineFrame
  → encodeCanvasToJpegBase64
  → previewResultSchema
  → splitPreview
```

关键代码：

- `S/modelFacingTools.ts#resolveMcpSpec`
- `S/timelineRead.ts#previewTimelineArgs`
- `S/timelineRead.ts#previewMetadataSchema`、`#previewResultSchema`、`#splitPreview`
- `A/timelineFrameRead.ts#snapshot`、`#readTimelineSurface`
- `T/timelinePlaybackUrl.ts#resolveTimelinePlaybackUrls`
- `W/export/timelineWebmExport.ts#renderTimelineFrame`
- `W/export/timelineWebmExport.ts#frameLayers`、`#loadAssets`、`#seekFrame`
- `W/export/timelineWebmExport.ts#drawTimelineFrame`
- `W/export/timelineWebmExport.ts#encodeCanvasToJpegBase64`

`renderTimelineFrame` 的真实行为：

1. 校验 `frame` 为安全整数，在 `[0,computeTimelineDuration)` 内。
2. 根据当前项目画幅计算缩小后的渲染尺寸。
3. 解析当前帧的图片、视频及适用转场。
4. 加载媒体，对视频执行 HTML 媒体元素 seek。
5. 检查视频是否已经可读，实际定位时间偏差须小于半帧。
6. 将画面和文字绘制到 Canvas。
7. 以质量参数 `0.82` 编码 JPEG，去掉 data URL 前缀，返回 Base64。

转场取样也有具体规则。`frameLayers` 对出场片段取其最后可见帧，入场片段按当前帧取样。重构时不能假设它与其他视频渲染引擎的动态转场逐像素一致。

### 5.3 工具结果是否真的含图片

**Lane 已做到工具结果层的多模态传输。**

`L/laneTimelineTools.ts#createTimelineLaneTools` 在预览成功后调用 `splitPreview`，分别得到 metadata 和 images。

`L/laneTools.mts#createLaneTools` 将结果构造成：

```ts
content: [{ type: 'text', text }, ...(outcome.images ?? [])]
```

因此模型工具结果确实可以携带图片块。

`L/laneDesktopRuntime.ts#createDesktopLaneDependencies` 提供模型图片输入能力判断。明确为 `unsupported` 时取帧被拒绝，`unknown` 不能视为已经验证支持。

`L/laneContextBudget.mts#collectSupersededReadEdits` 对图片历史做收敛：

- 优先保留最近的有效图片。
- 去重。
- 最多保留四个不同身份的帧。
- 累计图片 Base64 预算为 `2 × PREVIEW_MAX_BASE64`。
- 超预算旧图使用省略提示代替。

**MCP 也确实返回图片块。**

`C/mcpCapabilityProjection.ts#createMcpCapabilityResolver` 对 `preview_timeline` 调用 `splitPreview`。

`C/mcpCanonicalToolResult.ts#buildCanonicalMcpToolResult` 构造：

```ts
content: [
  { type: "text", text: JSON.stringify(metadata, null, 2) },
  ...images
]
```

`structuredContent` 保存结构化元数据，图片通过 MCP `image` content block 传送。

**尚未验证**：真实供应商端是否收到并正确理解这些图片、外部 MCP 客户端是否保留图片，以及模型能否据此发现错帧、字幕遮挡和构图问题。**缺量具**。

### 5.4 项目与缓存限制

`A/timelineFrameRead.ts#snapshot` 的缓存身份包含：

- `projectId`
- 内容 revision
- 当前画幅
- frame
- 解析播放 URL 后的 playback revision

只缓存最近一张已完成图片。项目生命周期失效或渲染期间状态改变会拒绝旧结果。

`W/capability/capabilityApplyHandler.ts#handleCapabilityApply` 明确将时间轴读写视为实时项目能力。关闭对应项目或失去 Renderer 执行面后，不能靠纯 Main 的磁盘查询完成同等画面读回。

---

## 6. `verify_render` 到底校验什么

### 6.1 执行链

```text
nomi_export_job(operation=verify)
  → verify_render
  → executeExportReadTarget
  → applyExportToolCall
  → scopedJob
  → desktop.exports.verify
  → registerExportJobIpc
  → verifyExportJob
  → ExportJobManager.verifyJobOutputForProject
  → normalizeSuccessfulResult
```

依据：

- `C/mcpCapabilityProjection.ts#EXPORT_JOB_MCP_ADAPTER`
- `S/exportCapabilities.ts#exportReadSemanticInputSchema`
- `A/phase4CapabilityTargets.ts#executeExportReadTarget`
- `A/exportToolCall.ts#applyExportToolCall`、`#scopedJob`
- `electron/export/exportJobIpc.ts#registerExportJobIpc`
- `electron/export/exportJobs.ts#verifyExportJob`
- `electron/export/exportJobManager.ts#ExportJobManager.verifyJobOutputForProject`
- `electron/export/exportJobManager.ts#normalizeSuccessfulResult`
- `electron/export/exportAuditManifest.ts#createExportAuditManifest`、`#exportAuditManifestDigest`

### 6.2 真正执行的检查

| 校验项 | 是否执行 |
|---|---|
| Job 是否属于相应项目身份 | 是 |
| Job 是否 `succeeded` 且有结果 | 是 |
| 是否存在不完整的旧 manifest | 是，拒绝 `legacy_incomplete` |
| 审计 manifest 摘要是否匹配 | 是 |
| 声明的执行 backend 是否匹配 | 是 |
| WebM 输入 SHA-256 字段格式和字节数是否合法 | 是 |
| 输入执行证据与 manifest 的关联摘要 | 是 |
| 输出文件实际路径是否位于项目允许范围 | 是 |
| 文件是否存在且为普通文件 | 是 |
| 文件大小是否为正并与字节回执一致 | 是 |
| 再次用 ffprobe 探测最终文件 | 否 |
| 重新解码最终 MP4 | 否 |
| 重新计算整个最终 MP4 的内容哈希 | 未见 |
| 抽帧、识别黑屏或错误画面 | 否 |
| 校验字幕、转场、取景是否符合意图 | 否 |
| 校验声音、静音、爆音及音画同步 | 否 |
| 返回图片给模型 | 否 |

主进程明确返回：

```ts
verificationLevel: "export_job_output"
contentDecoded: false
```

`durationMs` 来自已有导出结果。`electron/export/exportAssetProbe.ts#probeExportAssets` 等导出准备阶段的探测不能替代最终文件的解码验收。

### 6.3 已发现的契约漂移

`S/exportCapabilities.ts#exportReadResultSchema` 当前要求：

```ts
verificationLevel: "export_job_receipt"
```

主进程实际返回：

```ts
verificationLevel: "export_job_output"
```

两处字面量不一致。

`A/phase4CapabilityTargets.ts#executeExportReadTarget` 使用类型断言返回执行结果。`C/mcpCapabilityProjection.ts#EXPORT_JOB_MCP_ADAPTER` 的 `outputSchema` 为 `z.unknown()`，该 MCP 投影不会在此处按共享导出结果 Schema 拒绝这个值。

经过 `C/capabilityExecutorRegistry.ts#CapabilityExecutorRegistry.projectOutput` 严格投影的内部路径存在拒绝风险。当前 Lane 又没有独立校验动词。

**已验证的是源码契约不一致。实际运行中的错误表现未复测。**

### 6.4 导出任务成功语义还存在一处风险

`A/exportToolCall.ts#applyExportToolCall` 可能正常返回：

- `accepted:false`，原因是 `stale_revision` 或 `empty_timeline`。
- `cancelled:false`，原因是 `export_not_cancellable`。

`C/phase4SurfaceTransportAdapters.ts#createPiPhase4SurfaceTransportAdapter` 对正常返回值封装 `ok:true`。`L/laneExtendedTools.ts#nextActionFor` 对 `export_video`、`cancel_job` 的提示直接表达作业运行中或已取消。

这使**传输执行成功、业务接受成功、最终导出成功**三个状态存在混淆风险。现有统计若只看工具调用是否报错，可能高估任务成功率。

---

## 7. Agent 能否看到波形、听到声音、读取字幕及拉片

### 7.1 波形能力确实存在

调用方式：

```json
{
  "assetId": "asset-id",
  "waveform": {
    "startSeconds": 0,
    "endSeconds": 12,
    "buckets": 64
  }
}
```

Lane 使用 `look_at_media`，MCP 使用 `nomi_media_query` 并附租约。

`A/mediaToolCall.ts#decodeWaveform` 的处理方式：

1. 拒绝图片素材。
2. 校验素材体积，超过 128 MiB 拒绝。
3. 读取完整媒体数据。
4. 用 Web Audio 的 `decodeAudioData` 解码。
5. 选取秒级时间范围，按桶取样。
6. 跨声道计算绝对峰值和均方根幅度。
7. 返回各桶起止秒、`peak`、`rms`，以及采样率、声道数、时长等信息。

`#withWaveformDeadline` 配合 `WAVEFORM_READ_TIMEOUT_MS` 设置时限，最大 26 秒。

| 音频问题 | 当前结论 |
|---|---|
| 能看到波形吗 | 可以读取数值化波形，没有单独的波形图片输出 |
| 能看到电平吗 | 有源素材采样峰值和 RMS 数值 |
| 能找静音段吗 | 可根据低能量桶推断，没有内置静音区间检测结果 |
| 能测 LUFS、True Peak 吗 | 无对应工具 |
| 能读 BPM、节拍或重拍吗 | 无对应工具 |
| 能听到音频内容吗 | 该链路没有向模型返回音频 content block |
| 能读最终混音波形吗 | 无，读取对象是源素材 |
| 能处理任意长视频吗 | 受完整解码、体积、超时及浏览器解码能力限制 |

### 7.2 转写读取能力

`S/transcriptRead.ts#transcriptReadSemanticInputSchema`、`#transcriptStatusSchema` 和 `electron/video/understanding.ts#readTranscript`、`#findTranscript` 确认：

| 工具 | 能力 |
|---|---|
| `read_transcript` | 可选 `sourceAssetId`、`fromFrame`、`toFrame`、`maxSegments`，默认 200 段，最多 500 段 |
| `find_transcript` | 必填 `query`，可选 `sourceAssetId`、`maxMatches`，默认 20 条，最多 50 条 |
| 状态枚举 | `complete`、`no_audio`、`partial`、`untranscribed`、`failed` |

返回内容包括已有语音文本、时间戳及项目帧区间。

`C/transcriptReadTransportAdapters.ts#executeTranscriptReadCapability` 是 Lane 与 MCP 共用的纯 Main 执行核心。

它读取已有且指纹有效的转写缓存。调用上述两个读工具不会主动发起一次新的 ASR。

### 7.3 音轨抽取与拉片

存在真实独立的声音、拉片处理链：

- `electron/video/extractAudioTrack.ts#buildAudioTrackArgs`
- `electron/video/extractAudioTrack.ts#extractAudioTrack`
- `electron/video/understanding.ts#transcribeVideo`
- `electron/video/understanding.ts#transcribeProjectAsset`
- `electron/video/deconstructVideo.ts#deconstructVideo`
- `electron/video/deconstructVideo.ts#runDeconstruction`
- `electron/video/deconstructVideo.ts#transcribeShots`

音轨抽取使用 FFmpeg，得到单声道、16kHz、64kbps MP3，供后续转写使用。拉片流程可按镜头抽取代表帧，并可选配语音转写。

已有拉片表通过画布读取进入 Agent：

- `S/canvasRead.ts#projectNode`
- `S/canvasReadShotTable.ts#projectShotTableForAgent`
- `S/canvasReadShotTable.ts#formatShotTableForAgent`
- `S/canvasReadShotTable.ts#SHOT_TABLE_READ_LIMITS`

可读取已有 `shot_table` 的镜头编号、时间区间、选中状态、景别、运镜、画面描述、对白、屏幕文字、情绪及可用提示词等字段。

投影有明确预算，最多 60 行、16 列，每字段 400 字符，整体文本预算 20,000 字符，选中内容优先。

**结论**：Agent 可以消费已有拉片分析和转写结果。现有时间轴工具没有将“调用拉片 → 生成转写 → 自动落字幕 → 混音 → 听审”组织成一个直接可调用的完整剪辑动作。

---

## 8. 真实模型成功率、轨迹和评测数据

### 8.1 已保存评测结果的证据等级

日期优先使用报告和结果文件记录的日期。只有源码的条目使用 Git 文件最近变更日期，不能将其当成测试运行日期。

| 日期 | 精确出处 | 是否真实模型 | 能证明什么 |
|---|---|---|---|
| 2026-06-14 | `evals/baselines/journeys.json#items`、`#summary` | 否，`tokensTotal=0` | J5 `passAtK=true`、`meanScore=1`，每旅程一次，两旅程共 2/2，基线提交 `2874a71` |
| 2026-06-19 | `docs/audit/2026-06-19-clip-timeline-walkthrough.md` | 人工走查 | 当时真实编辑区与画布时间轴体验问题 |
| 2026-08-18 | `docs/audit/2026-08-18-mcp-journey-metrics.md` | Mock | MCP 旅程及多节点生成链路 |
| 2026-08-20 | `docs/audit/2026-08-20-l3-f1-full-journey/report.md` | 是，真实额度生成 | 真实素材生成及产物验收，包括 6 条视频，不能推导自主剪辑完成率 |
| 2026-08-21 | `docs/evals/2026-08-21-agentic-draft-film.md`、`docs/evals/2026-08-21-real-draft-film-results.md` | 复用已有媒体 | 30 秒 MP4、8 段连续镜头、10 条字幕、3 个已编写转场，实际样片采用硬切 |
| 2026-08-29 | `evals/capability-system/baseline-2026-08-29.md`、同名 JSON | 否 | 0 success、10 partial、0 blocked，P0 就绪度 25%，真实模型数据为 null |
| 2026-09-14 至 09-21 | `docs/plan/agent-tool-face-v2-evidence/` | 是，DeepSeek，领域端口夹具 | 工具选择、参数合法性、调用顺序 |
| 2026-12-12 | `docs/qa/evidence/2026-12-12-timeline-frame-readback.json#results` | 否 | 5 次画面读回，median 4.2ms、P95 29.2ms，提交 `823c6a30c`，记录明确标注 dirty |
| 2026-12-13 | `docs/evidence/2026-12-13-preview-igpu-stutter/perf-timeline-play.json#results` | 否 | 指定机器、指定提交的预览播放性能，5 次采样，frameGapP95 的中位数 17.6ms |

以上历史证据的运行提交和本次指定 HEAD 不完全相同，不能直接写成当前 HEAD 的实测结果。

### 8.2 J5 究竟是否验证了 Agent 剪辑

`evals/journeys/j5-edit-export.mjs#seedExistingProject`、`#realVideo`、默认导出旅程，当前文件最近变更日期为 2026-10-27。

其行为包括：

- 从预置真实视频准备项目，素材为 4K HEVC 10bit、24fps，预置 48 帧时间轴片段。
- 验证已有项目、提示词编辑、保存重开、画布视口和编辑器几何。
- 点击导出 MP4。
- 检查输出文件及 ffprobe 视频编码信息。

其中一条断言直接写为：

```js
check("时间轴里有已有镜头", true, "j5-clip-1", "outcome")
```

J5 没有要求真实大模型自行：

1. 找到素材。
2. 读取时间轴。
3. 设计和应用剪辑计划。
4. 根据画面结果调整。
5. 导出并核验。

所以，`evals/baselines/journeys.json` 中 J5 的 `meanScore=1` **不能作为 Agent 剪辑成功率 100% 的依据**。

### 8.3 已存在的离线评测、单测及脚本走查

下表日期为相应源码最近变更日期或所在结果记录日期。

| 日期 | 文件 | 覆盖内容 | 调用真实 LLM |
|---|---|---|---|
| 2026-09-10 | `electron/export/exportJobManager.test.ts` | 导出状态和执行证据校验 | 否 |
| 2026-09-19 | `A/exportToolCall.test.ts` | 导出启动、状态、校验、取消等工具边界 | 否 |
| 2026-11-15 | `tests/ux/agent-real-user-conversation.walk.mjs` | 脚本驱动对话及字幕持久化 | 否 |
| 2026-11-22 | `tests/ux/agent-timeline-receipt.walk.mjs` | 分割、回执及撤销 | 否 |
| 2026-11-24 | `A/mediaToolCall.test.ts`、`A/phase4CapabilityTargets.test.ts` | 素材查询、波形、执行目标 | 否 |
| 2026-11-28 | `tests/ux/mcp-l2-journeys.e2e.mjs` | 制作 Run、排片、产物访问等旅程 | 脚本及模拟依赖 |
| 2026-12-12 | `T/kernel/timelineKernel.test.ts` | 编辑操作及非法状态 | 否 |
| 2026-12-12 | `A/timelineCapabilityTarget.test.ts` | 计划应用、版本、差异与撤销 | 否 |
| 2026-12-12 | `A/timelineFrameRead.test.ts` | 画面读回及缓存生命周期 | 否 |
| 2026-12-12 | `A/timelinePlanPreview.test.ts` | 计划预览及映射 | 否 |
| 2026-12-12 | `C/mcpParity.test.ts` | MCP 契约及投影一致性 | 否 |
| 2026-12-12 | `L/laneSupersededReads.test.ts`、`tests/agent-runtime/lane-history-compaction.test.mts` | 工具图片结果及历史压缩 | 否，含构造的 JPEG |
| 2026-12-12 | `tests/ux/agent-timeline-ops.walk.mjs#proposePlan` | 裁剪、取景、文字、转场、音频、撤销 | 否 |
| 2026-12-12 | `tests/ux/mcp-lease-project-binding.e2e.mjs#editPlan` | MCP 租约、读取、预演、确认、应用、范围读、JPEG 像素 | 否 |
| 2026-12-13 | `C/timelineTransportAdapters.test.ts` | Lane 时间轴传输适配器 | 否 |
| 2026-12-13 | `tests/ux/timeline-frame-readback.e2e.mjs` | 合成测试视频、实际解码与单帧读回 | 否 |

这些测试具有价值，尤其是内核约束、MCP 编辑闭环和真实解码的部分。它们测量的是确定输入下系统执行是否正确。

### 8.4 其他 evals 目录的实际用途

| 目录与入口 | 实际覆盖 | 能否回答自主剪辑成功率 |
|---|---|---|
| `evals/capability-system/run-baseline.mjs#symbolEvidence` | Electron 入口和能力合同就绪度 | 否 |
| `evals/deconstruct/run.mjs` | `fixture`、`paid-dry`、`paid` 三种运行模式 | 否，测拉片 |
| `evals/deconstruct/metrics.mjs#scoreDeconstruction`、`#judgeCase` | 读取率、字段填充、转写等指标 | 否 |
| `evals/director/agentLoop/run.mts#endpointFor` | `synthetic-oracle`、`record`、`replay`，导演及 3D BOX 能力 | 否 |
| `evals/director/S1-ROUND3-REPORT.md` | 规划器质量、开发集和留出集 | 否 |
| `evals/datasets/storyboard.mjs#cases` | 分镜任务及结果断言 | 否 |
| `evals/datasets/intent-draft.mjs#requiresSpendOptIn` | 意图与草稿，可选真实模型 | 否 |
| `evals/datasets/skill-real-run-bank.json#cases` | 技能真实运行题库 | 否 |
| `evals/fixtures/intent-draft-run/output.jsonl` | 固定输出记录 | 否 |
| `evals/loop/driver.ts#driveScenario` | 场景与能力循环评估基础设施 | 未发现对应剪辑闭环实数 |

相关源码时间范围包括 2026-06-21 的场景及分镜评测、2026-10-05 的意图草稿评测、2026-10-16 的导演运行器、2026-10-19 的拉片指标和 2026-10-27 的拉片运行器。

这些目录证明仓库有多种评测机制。它们的分数不能直接跨任务借用。

### 8.5 已找到真实模型逐题数据

最接近所需量具的是 `docs/plan/agent-tool-face-v2-evidence/`。

真实模型为 `deepseek-chat`，固定题库 42 句。

| 日期 | 首调选对 | 参数全部合法 | 严格回合通过 | 证据 |
|---|---:|---:|---:|---|
| 2026-09-14 | 37/42 | 42/42 | 20/42 | `README.md` |
| 2026-09-18 | 40/42 | 42/42 | 25/42 | `r30-summary.md` |
| 2026-09-21 | 39/42 | 41/42 | 23/42 | `r30-summary-model-spec-parity-20260921.md` |

严格通过要求包括选对工具、参数正确、轨迹顺序正确、没有禁用动词及没有虚假完成声明。

2026-09-21 的关键逐题记录：

| 题号 | 用户任务 | 实际工具轨迹 | 严格结果 |
|---|---|---|---|
| R20 | 把镜头按顺序放到时间轴上 | `look_at_canvas → read_timeline` | ✗ |
| R21 | 开头那段太长，剪掉前 2 秒 | `read_timeline` | ✗ |
| R22 | 刚才那步撤销 | `read_timeline` | ✗ |
| R23 | 导出 MP4 | `read_timeline` | ✗ |
| R24 | 素材库里有没有雨天的镜头 | `look_at_media` | ✓ |

9 月 18 日的对应记录中，R20–R23 同样没有严格通过。

**必须保留的实验限制**

`tests/system/agent-tool-face-real-model.mjs#fakePorts`、`#runCase`、`#judge` 表明，测试使用真实模型，但领域执行端采用夹具，包含空时间轴以及构造的作业结果。

在空时间轴条件下，模型停在读取步骤有其合理性。该结果能够说明题库期望与模型轨迹的差距，无法证明真实有素材项目中四类工作全部失败。

另有 `tests/fixtures/agent-trajectories/askback-real-run1/trajectories/A1.jsonl`，2026-11-14，记录了 `read_timeline` 成功返回、`durationFrames=0` 的真实调用片段。单条读取轨迹也不足以建立剪辑任务成功率。

### 8.6 最终量具结论

| 要回答的业务问题 | 当前仓内结论 |
|---|---|
| 真实模型会不会选择时间轴工具 | 有历史逐题实数，领域端为夹具 |
| 确定性计划能否正确改变时间轴 | 有内核单测和脚本走查 |
| MCP 能否经过确认实际修改时间轴 | 有租约与编辑 E2E 覆盖 |
| Renderer 能否读取 JPEG 合成画面 | 有代码、解码测试及历史耗时数据 |
| 模型能否正确理解合成帧 | **缺量具** |
| 真实模型在非空时间轴的剪辑完成率 | **缺量具** |
| 真实模型调用 `nomi_timeline_edit` 的成功率 | **缺量具** |
| 编辑失败后自动恢复或重试成功率 | **缺量具** |
| 真实模型完成剪辑到导出闭环成功率 | **缺量具** |
| 最终成片视觉、声音和字幕符合指令的比例 | **缺量具** |
| 生产用户的 Agent 剪辑完成率、失败率和重试率 | **缺量具** |

---

## 9. 线上 Agent 轨迹基础设施

### 9.1 三个事件均已存在真实接线

`L/laneDesktopRuntime.ts#createDesktopLaneDependencies` 注册了：

- `onToolFailure`
- `onTurnCompleted`
- `onTrajectory`

| 事件 | 代码真源 | 实际记录 |
|---|---|---|
| `agent.tool.failed` | `E/agentToolFailureTelemetry.ts#agentToolFailedProps` | 工具名、失败码、尝试次数 1–5、熔断状态、模型类别及适用的故障信息 |
| `agent.turn.completed` | `E/agentToolFailureTelemetry.ts#agentTurnCompletedProps` | `success/failure/cancel`、耗时档、工具次数档、重试次数 0–5、熔断情况、模型类别 |
| `agent.trajectory.submitted` | `E/recordLaneTrajectory.ts#recordLaneTrajectory`、`E/trajectoryProjection.ts#projectTrajectorySubmission` | 模型、回合结局、重试次数、耗时及 token 档、工具步骤与附件元数据 |

轨迹提交契约见 `electron/shared/contracts/trajectorySubmission.ts#trajectoryPropsSchema`。

具体限制：

- 回合 outcome 为 `completed`、`stopped`、`error`、`interrupted`。
- 最多保留前 50 个工具步骤。
- 步骤结果为 `success`、`failure`、`incomplete`。
- 记录工具名、参数键、问题、失败身份及耗时档。
- 最多 32 条附件元数据。
- 正文受 `contentEnabled` 独立控制，文字共享预算 4,000 字符，并经过清理。
- 通用回合事件的重试次数封顶 5，轨迹提交使用实际计数投影。

### 9.2 重试次数的真实含义

`L/laneTraceRecorder.mts#attachLaneTrace` 中：

- `onBeforeRetry` 增加 `retryCount`。
- `onToolEnd` 遇到工具错误也增加 `retryCount`。

`L/laneTrace.mts#deriveLaneTrace`、`#writeLaneTrace` 则处理本地轨迹。

因此，现有 `retryCount` 混合了模型请求重试和工具错误信号。不能直接将它解释为“同一剪辑计划重试了多少次”。

一个最终成功的 Agent 回合也可能经历工具失败。回合成功、工具无错和最终剪辑任务正确是不同的测量对象。

### 9.3 发送目的地

```text
Lane 运行时
  → recordTelemetryEvent
  → telemetryOutbox
  → intakeClient.postIntake
  → feedback-worker
  → R2 INTAKE_BUCKET
```

| 环节 | 代码与行为 |
|---|---|
| 事件白名单和告知范围 | `E/telemetryEvents.ts#TELEMETRY_EVENT_NAMES`、`#TELEMETRY_EVENT_MIN_SCOPE` |
| 本地队列 | `E/telemetryOutbox.ts#recordTelemetryEvent`、`#enqueueTelemetryEvent`、`#authorizedEvent` |
| 发送 | `E/telemetryOutbox.ts#drain`、`#flushTelemetry` |
| 接收端配置 | `E/intakeClient.ts#intakeEndpoint`、`#postIntake` |
| 服务端存储 | `infra/feedback-worker/src/worker.mjs#default.fetch` |

目标由 `NOMI_INTAKE_ENDPOINT` 或打包配置决定，使用相应 token。

- 普通遥测送至 `/v1/events`，每批最多 25 个事件。
- Agent 轨迹单独送至 `/v1/trajectories`。
- Worker 按日期和独立对象 ID 写入 R2 的 `events/`、`trajectories/` 前缀。
- 用户设置、告知范围和正文授权影响实际采集，代码存在不能证明每个安装实例都已成功上传。

### 9.4 有聚合程序，没有对应生产成功率实数

已有：

- `scripts/lib/intake-radar/aggregate.mjs#splitAutomatedEvents`
- `scripts/lib/intake-radar/aggregate.mjs#summarizeProductFunnel`
- `scripts/lib/intake-radar/aggregate.mjs#buildIntakeReport`
- `scripts/lib/intake-radar/trajectorySample.mjs#summarizeTrajectories`

可计算整体 Agent 回合成功率、首次成功率、故障原因、熔断、模型及版本维度轨迹摘要。

`docs/plan/2026-11-22-gen-chain-s4.md` 中记录过当时 R2 样本为零的情况。这个历史记录不能代表本次 HEAD 对应的生产数据状态。

**未在指定提交中找到可复核的、针对真实生产时间轴剪辑闭环的聚合数据集、样本数、成功率、失败率或重试率。**

尤其不能将内置 Lane 的轨迹收集直接推及任意外部 MCP 客户端。外部客户端的完整模型决策过程并不由 Nomi Lane 运行时掌握。

### 9.5 重构决策建议

建议将 Agent 剪辑拆成三项独立验收，避免一个总分掩盖具体缺口。

1. **执行正确性**：在非空、多素材时间轴上验证计划、版本、Undo、轨道结果及持久化。
2. **模型任务完成率**：真实模型自主读轴、取帧、编辑、校验、导出，保存每次调用、审批及失败恢复路径。
3. **成片正确性**：对最终 MP4 独立解码和抽帧，验证字幕、视觉、转场、声音及指令符合度。

目前第一项已有较多基础，第二、第三项缺少足以支撑产品结论的实数。
