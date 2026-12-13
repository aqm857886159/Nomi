# 01 · 视频 / 预览 / 时间轴 / 导出 / Agent 文件地图

- **基线提交（HEAD）**：`4ba46d4430dedd40bd2470f52c8f6540f11cd138`（短号 `4ba46d443`，提交时间 `2026-12-14T00:54:51+08:00`，隔离只读 `origin/main`）
- **配套机读清单**：[`file-map.json`](./file-map.json)
- **口径说明**：
  - 覆盖范围：预览（`src/workbench/preview/`）、时间轴含 `agent/`（`src/workbench/timeline/`）、播放器（`src/workbench/player/`）、主进程导出（`electron/export/`）、渲染端导出与共享契约（`src/workbench/export/` + `electron/shared/contracts/export*` + 任务中心导出桥）、视频处理/拉片/转写/深度（`electron/video/`）、Agent（Lane）与 MCP 时间轴/导出工具链、以及画布/分镜→时间轴桥接层。
  - 行数（LOC）按 `len(text.splitlines())` 实算；`inbound callers` 扫描全仓 `src/` 与 `electron/` 全部跟踪生产代码文件（不含 `*.test.*`/`*.spec.*`/`src/devlab/`）的静态与动态 `import`/`export ... from`/`require` 解析结果；`concept-owners` 逐文件核对 `docs/engineering/concept-owners/*.json`（区分 `owner`、`write_api`、`allowed_consumers`）。
  - **边界说明**：3D 导演台拥有独立时间轴实现（`src/workbench/generationCanvas/nodes/director/timeline/*`，不在主编辑时间轴状态树内），本文聚焦主视频编辑/预览/导出链路，未混入 3D 导演台内部时间轴文件。

## 一、模块规模总览（脚本实算）

| 模块分类 | 生产文件数 | 生产代码 LOC | 配套测试文件数 | 登记为 owner/write_api 文件数 | 0 生产调用方文件数 |
|---|---:|---:|---:|---:|---:|
| 1. 预览工作区与检查器（`src/workbench/preview/`） | 25 | 3,864 | 10 | 9 | 0 |
| 2. 时间轴编辑与交互核心（`src/workbench/timeline/`，不含 `agent/`） | 48 | 6,473 | 36 | 5 | 0 |
| 3. 时间轴 Agent 前端适配层（`src/workbench/timeline/agent/`） | 8 | 1,554 | 6 | 1 | 0 |
| 4. 播放器时钟映射（`src/workbench/player/`） | 1 | 46 | 0 | 0 | 0 |
| 5. 主进程视频导出管线（`electron/export/`） | 19 | 4,616 | 20 | 2 | 0 |
| 6. 渲染端导出、共享契约与任务中心桥（`src/workbench/export/`、`electron/shared/contracts/export*` 等） | 11 | 1,214 | 4 | 2 | 1 |
| 7. 视频处理、拉片、转写与深度视频（`electron/video/`） | 18 | 3,680 | 20 | 1 | 0 |
| 8. Agent（Lane）与 MCP 时间轴/导出工具链（描述符、注册表、适配器、回执） | 30 | 8,896 | 0 | 7 | 0 |
| 9. 画布 / 分镜 → 时间轴桥接与剪辑节点（`src/workbench/generationCanvas/` 相关文件） | 12 | 1,559 | 0 | 2 | 0 |
| **合计** | **172** | **31,902** | **96** | **29** (16%) | **1** |

## 二、关键结构信号（实测发现）

1. **概念主人覆盖率偏低（29 / 172，约 16%）**：
   - `src/workbench/preview/`（9/25 登记）与近期修复区（如 `preview.media-clock-sync`、`timeline.playhead-state`、`export.timeline-frame-sampling`）已有明确 owner；
   - 但 `electron/export/` 19 个文件（4,616 LOC）中仅 **2** 个登记为 `owner/write_api`（`export.asset-probe` 与 `media.bounded-process`），核心 `ffmpegFiltergraph.ts`（671L）、`ffmpegCommandBuilder.ts`（137L）、`exportPlanner.ts`（191L）、`exportJobs.ts`（612L）均无独立渲染/色彩/转场语义 owner；
   - `src/workbench/timeline/` 48 个文件（6,473 LOC）仅 **5** 个登记为 `owner/write_api`，`timelineKernel.ts`（780L）、`timelineEdit.ts`（582L）、`timelineTransition.ts`（141L）等核心编辑与转场规则尚未全部收口。
2. **超大文件与高扇入枢纽（Top 10 LOC / Top 10 Fan-in，均由脚本实算）**：
   - **体积最大**：`timelineKernel.ts`（780L）、`capabilityApplyHandler.ts`（709L）、`TimelinePreview.tsx`（688L）、`mediaProbe.ts`（683L）、`ffmpegFiltergraph.ts`（671L）、`verifiedCapabilityInvocationRendererFactories.ts`（669L）、`ClipNodeTimeline.tsx`（662L）、`capabilityExecutorRegistry.ts`（660L）、`mcpProtocol.ts`（644L）、`modelFacingTools.ts`（623L）。
   - **扇入最高（生产调用方数）**：`timelineTypes.ts`（67）、`timelineMath.ts`（23）、`timelineRead.ts`（19）、`mediaProbe.ts`（17）、`timelineEdit.ts`（17）、`ffmpegRunner.ts`（16）、`previewAspectRatios.ts`（15）、`modelFacingToolRegistry.ts`（14）、`timelineWrite.ts`（14）、`modelFacingTools.ts`（13）。
3. **孤立死代码实测命中 1 处**：
   - `src/workbench/export/exportCopy.ts`（18L）：**0 个生产调用方**，仅被 1 个单测引用（`src/workbench/export/exportCopy.test.ts`），原导出提示文案已迁出但旧文件未清理。

## 三、逐文件完整明细（172 个生产文件）

### 1. 预览工作区与检查器（`src/workbench/preview/`）（25 文件 / 3,864 LOC）

| 相对路径 | LOC | 职责（一句话） | `concept-owners` 归属 | 生产调用方（inbound callers） |
|---|---:|---|---|---|
| `src/workbench/preview/EditingLayoutMenu.tsx` | 146 | 提供布局菜单，切换素材源、检查器和助手面板的显隐，应用四种预设或恢复默认布局。 | consumer: `ui.outside-press-dismiss` | `1`：`src/ui/app-shell/shell/ShellTopBar.tsx` |
| `src/workbench/preview/OverlaySelectionBox.tsx` | 134 | 为叠加内容提供可拖动选框和四角缩放手柄，移动时吸附参考线，取消时恢复原值。 | 未登记 | `1`：`src/workbench/preview/TimelinePreview.tsx` |
| `src/workbench/preview/PanelRail.tsx` | 47 | 为收起的面板渲染可点击的侧栏按钮，支持横排或竖排标签及可选状态点。 | **owner**: `preview.inspector-rail-and-controls` | `2`：`src/workbench/preview/PreviewSourcePanel.tsx`, `src/workbench/preview/inspector/PreviewInspector.tsx` |
| `src/workbench/preview/PreviewControlBar.tsx` | 137 | 显示当前和总时长，提供播放、逐帧步进、添加字幕或标题、音量及全屏控件。 | consumer: `timeline.playhead-state` | `2`：`src/workbench/preview/TimelinePreview.tsx`, `src/workbench/timeline/TimelinePanel.tsx` |
| `src/workbench/preview/PreviewSourcePanel.tsx` | 227 | 在画布镜头网格与项目素材库之间切换，支持点击镜头追加到轴尾或拖入时间轴。 | consumer: `preview.inspector-rail-and-controls` | `2`：`src/ui/app-shell/shell/ShellRail.tsx`, `src/workbench/preview/PreviewWorkspace.tsx` |
| `src/workbench/preview/PreviewWorkspace.tsx` | 348 | 组装可调尺寸的素材、预览、检查器、时间轴和助手面板，接入播放时钟驱动播放头。 | consumer (10): `editing.panel-collapse`, `editing.panel-drag-intent` 等 | `1`：`src/workbench/WorkbenchShell.tsx` |
| `src/workbench/preview/TimelinePreview.tsx` | 688 | 合成画面、转场、文字和配乐预览，支持拖动取景、编辑文字及可取消的 MP4 导出。 | consumer (3): `preview.media-clock-sync`, `timeline.playhead-state` 等 | `1`：`src/workbench/preview/PreviewWorkspace.tsx` |
| `src/workbench/preview/TimelineTransitionLayer.tsx` | 191 | 按转场进度叠加前一片段末帧与后一片段当前画面，同步视频位置和音量。 | consumer: `preview.media-clock-sync` | `2`：`src/workbench/preview/TimelinePreview.tsx`, `src/workbench/timeline/TimelineMiniPreview.tsx` |
| `src/workbench/preview/canvasShotSources.ts` | 138 | 筛选并缓存有地址的画布图片和视频，带镜号的按镜号排在前面，其余按坐标排序。 | 未登记 | `1`：`src/workbench/preview/PreviewSourcePanel.tsx` |
| `src/workbench/preview/editingPanelLayoutSlice.ts` | 314 | 管理剪辑面板布局、预设与撤销历史，区分持久化布局和助手临时折叠状态。 | **owner**: `editing.panel-collapse`, `editing.panel-keep` | `3`：`src/workbench/capability/capabilityApplyHandler.ts`, `src/workbench/preview/EditingLayoutMenu.tsx`, `src/workbench/workbenchStore.ts` |
| `src/workbench/preview/inspector/ClipTransitionFields.tsx` | 89 | 查找同轨前后片段，为入场和出场添加默认叠化或打开已有转场的选择器。 | 未登记 | `1`：`src/workbench/preview/inspector/PreviewInspector.tsx` |
| `src/workbench/preview/inspector/PreviewInspector.tsx` | 245 | 按选择显示整片画幅、导出与配乐设置，或编辑片段构图、音频、转场及文字样式。 | write_api: `preview.inspector-rail-and-controls` | `1`：`src/workbench/preview/PreviewWorkspace.tsx` |
| `src/workbench/preview/inspector/TextClipFields.tsx` | 86 | 通过加减按钮或百分比输入调整文字缩放并限制范围，提供字体选择。 | 未登记 | `1`：`src/workbench/preview/inspector/PreviewInspector.tsx` |
| `src/workbench/preview/panelLayout.ts` | 215 | 定义并校验布局预设和尺寸边界，按可用空间及优先级计算侧栏宽度、折叠状态与时间轴高度。 | **owner**: `editing.panel-drag-intent`, `editing.stage-frame`；consumer (3): `editing.panel-collapse`, `shell.assistant-dock-columns` 等 | `8`：`src/ui/app-shell/toastRightOffset.ts`, `src/workbench/history/historyMiddleware.ts`, `src/workbench/preview/EditingLayoutMenu.tsx` 等（完整见 `file-map.json`） |
| `src/workbench/preview/previewAspectRatios.ts` | 69 | 校验预览画幅，首次加入画面时匹配最接近的比例，撤销重做时保留手动设置。 | **owner**: `preview.aspect-choice` | `15`：`src/ui/app-shell/shell/ShellTopBar.tsx`, `src/workbench/adoption/adoptionStorePorts.ts`, `src/workbench/capability/capabilityApplyHandler.ts` 等（完整见 `file-map.json`） |
| `src/workbench/preview/previewControlTokens.ts` | 13 | 统一预览控制栏图标按钮的尺寸、颜色及悬停和禁用样式。 | 未登记 | `1`：`src/workbench/preview/PreviewControlBar.tsx` |
| `src/workbench/preview/previewExportFeedback.ts` | 42 | 导出成功时通知并提供文件定位入口，失败时按项目和预览状态选择内联或后台提示。 | **owner**: `preview.export-receipt` | `1`：`src/workbench/preview/TimelinePreview.tsx` |
| `src/workbench/preview/previewExportRequest.ts` | 113 | 按时间轴时长判断能否导出，派发导出与取消事件并提供进度状态订阅。 | **owner**: `preview.export-cancel-channel`, `preview.export-eligibility` | `2`：`src/ui/app-shell/shell/ShellTopBar.tsx`, `src/workbench/preview/TimelinePreview.tsx` |
| `src/workbench/preview/previewMediaFraming.ts` | 38 | 将片段构图转换为预览媒体的适配和变换样式，把拖动像素换算为归一化偏移。 | 未登记 | `2`：`src/workbench/preview/TimelinePreview.tsx`, `src/workbench/preview/TimelineTransitionLayer.tsx` |
| `src/workbench/preview/previewMediaSync.ts` | 215 | 按需同步媒体播放位置、音量和静音，判断播放头应跟随媒体时间、按计时推进或等待缓冲。 | **owner**: `preview.media-clock-sync` | `6`：`src/workbench/preview/PreviewWorkspace.tsx`, `src/workbench/preview/TimelinePreview.tsx`, `src/workbench/preview/TimelineTransitionLayer.tsx` 等（完整见 `file-map.json`） |
| `src/workbench/preview/previewStageLayout.ts` | 33 | 按目标宽高比计算容器内能容纳的最大预览舞台尺寸，并限制最大宽度。 | 未登记 | `1`：`src/workbench/preview/TimelinePreview.tsx` |
| `src/workbench/preview/previewStageSnapshot.ts` | 46 | 用活动片段与文字、量化后的增益和转场进度、播放及跳转状态生成舞台渲染键。 | write_api: `preview.media-clock-sync` | `1`：`src/workbench/preview/PreviewWorkspace.tsx` |
| `src/workbench/preview/timelineSubtitleTransitionContract.ts` | 171 | 校验草稿镜头连续性，要求成片长25至35秒、至少六个镜头、含字幕及至少两个显式转场。 | 未登记 | `1`：`src/workbench/capability/capabilityApplyHandler.ts` |
| `src/workbench/preview/usePreviewBgmPlayback.ts` | 71 | 让背景音乐跟随时间轴定位和播放暂停，按当前帧增益与主音量同步音量和静音。 | consumer: `preview.media-clock-sync` | `1`：`src/workbench/preview/TimelinePreview.tsx` |
| `src/workbench/preview/usePreviewVideoPlayheadSync.ts` | 48 | 跟踪片段和主动跳转，在暂停或切换时对齐视频位置，避免连续播放时逐帧跳转。 | consumer: `preview.media-clock-sync` | `4`：`src/workbench/generationCanvas/nodes/ClipNodePreview.tsx`, `src/workbench/preview/TimelinePreview.tsx`, `src/workbench/preview/TimelineTransitionLayer.tsx`, `src/workbench/timeline/TimelineMiniPreview.tsx` |

### 2. 时间轴编辑与交互核心（`src/workbench/timeline/`，不含 `agent/`）（48 文件 / 6,473 LOC）

| 相对路径 | LOC | 职责（一句话） | `concept-owners` 归属 | 生产调用方（inbound callers） |
|---|---:|---|---|---|
| `src/workbench/timeline/TimelineClip.tsx` | 472 | 展示片段缩略图和源素材裁剪范围，处理多选拖移、边缘裁剪、吸附及点击分割。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/TimelineTrack.tsx` |
| `src/workbench/timeline/TimelineContextMenu.tsx` | 164 | 按右键目标提供片段剪辑、文字对齐镜头、批量应用转场或轨道编排等操作。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/TimelinePanel.tsx` |
| `src/workbench/timeline/TimelineGenerationFeedback.tsx` | 16 | 按来源节点标识读取生成反馈，有消息时在时间轴片段上显示。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/TimelineClip.tsx` |
| `src/workbench/timeline/TimelineMiniPreview.tsx` | 154 | 在可折叠浮窗中显示播放头对应的静音视频帧、图片或转场，并记住折叠状态。 | consumer (4): `preview.media-clock-sync`, `timeline.playhead-state` 等 | `1`：`src/workbench/generation/GenerationWorkspace.tsx` |
| `src/workbench/timeline/TimelinePanel.tsx` | 572 | 组装标尺、轨道和工具栏，协调播放头吸附、缩放、快捷键、右键菜单与分镜编排。 | consumer: `timeline.playhead-state`, `workspace.input-surface` | `2`：`src/workbench/generation/GenerationWorkspace.tsx`, `src/workbench/preview/PreviewWorkspace.tsx` |
| `src/workbench/timeline/TimelineResizeHandle.tsx` | 72 | 用可聚焦的分隔条支持拖动和键盘调整时间轴高度，双击恢复默认值。 | write_api: `ui.resize-separator-gesture`；consumer: `workbench.timeline-panel-height`, `workspace.input-surface` | `1`：`src/workbench/generation/GenerationWorkspace.tsx` |
| `src/workbench/timeline/TimelineSeamHandle.tsx` | 56 | 在片段接缝显示默认叠化添加按钮，按转场校验结果禁用并提示原因。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/TimelineTrack.tsx` |
| `src/workbench/timeline/TimelineSecondaryAddRow.tsx` | 213 | 提供选取、上传或拖入配乐的入口，并可在播放头处新建并选中字幕。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/TimelinePanel.tsx` |
| `src/workbench/timeline/TimelineShortcutsDialog.tsx` | 44 | 在模态框中列出时间轴编辑和视图快捷键，支持按退出键或再次按帮助键关闭。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/TimelinePanel.tsx` |
| `src/workbench/timeline/TimelineTextTrack.tsx` | 199 | 渲染文字轨及片段数量，支持定位播放头、拖移文字和调整两端时间，取消时回滚。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/TimelinePanel.tsx` |
| `src/workbench/timeline/TimelineTrack.tsx` | 384 | 渲染轨道片段和分层转场标记，处理整轨静音、素材与生成节点拖放及落点提示。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/TimelinePanel.tsx` |
| `src/workbench/timeline/TimelineTransitionMarker.tsx` | 105 | 在片段边界标示转场类型、时长、连接及预览导出支持状态，点击切换转场选择器。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/TimelineTrack.tsx` |
| `src/workbench/timeline/TimelineTransitionPicker.tsx` | 86 | 提供五种转场的选择和移除，按较短片段限制非硬切时长，并提示不支持的类型。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/TimelineTransitionMarker.tsx` |
| `src/workbench/timeline/addAssetToTimeline.ts` | 137 | 校验拖入素材与轨道类型，探测时长和画幅，确认项目有效后按指定帧或轨尾添加片段。 | consumer: `asset.library-drop-materialization`, `workspace.input-surface` | `4`：`src/workbench/assets/AssetLibraryPanel.tsx`, `src/workbench/generationCanvas/nodes/ClipNode.tsx`, `src/workbench/timeline/TimelineSecondaryAddRow.tsx`, `src/workbench/timeline/TimelineTrack.tsx` |
| `src/workbench/timeline/addNodeToTimelineEnd.ts` | 15 | 通过采纳流程将生成节点追加到时间轴末尾并报告处理结果。 | consumer: `workspace.input-surface` | `2`：`src/workbench/generationCanvas/nodes/toolbarTimelineAction.ts`, `src/workbench/preview/PreviewSourcePanel.tsx` |
| `src/workbench/timeline/buildClipFromAssetRef.ts` | 58 | 按素材引用、帧率和起点构建媒体片段，图片固定三秒，音视频优先采用探测时长。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/addAssetToTimeline.ts` |
| `src/workbench/timeline/buildGenerationNodeTimelineClip.ts` | 37 | 从生成节点构建片段，探测图片或视频画幅，并按视频实测时长重算帧数和终点。 | consumer: `workspace.input-surface` | `2`：`src/workbench/adoption/adoptGenerationNode.ts`, `src/workbench/adoption/adoptStoryboardBatch.ts` |
| `src/workbench/timeline/clipAudio.ts` | 73 | 规范片段增益、静音与淡入淡出帧数，按当前帧的线性增益与主音量计算预览音量。 | consumer: `workspace.input-surface` | `9`：`src/workbench/export/renderManifest.ts`, `src/workbench/preview/TimelinePreview.tsx`, `src/workbench/preview/TimelineTransitionLayer.tsx` 等（完整见 `file-map.json`） |
| `src/workbench/timeline/clipFraming.ts` | 82 | 规范片段的适配方式、缩放和偏移，结合源素材与画布尺寸计算绘制矩形。 | consumer: `workspace.input-surface` | `12`：`src/workbench/export/renderManifest.ts`, `src/workbench/export/timelineWebmExport.ts`, `src/workbench/preview/TimelinePreview.tsx` 等（完整见 `file-map.json`） |
| `src/workbench/timeline/framingTarget.ts` | 61 | 仅在单选图片或视频片段时解析构图目标，无目标时提供默认构图。 | consumer: `workspace.input-surface` | `3`：`src/workbench/preview/TimelinePreview.tsx`, `src/workbench/timeline/agent/timelineCapabilityTarget.ts`, `src/workbench/timeline/kernel/timelineKernel.ts` |
| `src/workbench/timeline/kernel/timelineKernel.ts` | 780 | 校验时间轴与内容版本，逐项试算或整批应用剪辑操作，返回预览、差异和诊断。 | **owner**: `timeline.content-revision`；consumer: `workspace.input-surface` | `11`：`src/workbench/adoption/adoptionProposalKey.ts`, `src/workbench/adoption/adoptionReceipt.ts`, `src/workbench/ai/resident/ResidentComposerContext.tsx` 等（完整见 `file-map.json`） |
| `src/workbench/timeline/openTransitionPicker.ts` | 19 | 按前后片段标识查找转场标记，将其滚入视野并触发点击，返回是否找到标记。 | consumer: `workspace.input-surface` | `2`：`src/workbench/preview/inspector/ClipTransitionFields.tsx`, `src/workbench/timeline/TimelinePanel.tsx` |
| `src/workbench/timeline/overlayTransform.ts` | 63 | 限制叠加层中心与缩放范围，换算归一化坐标和像素，并计算水平、垂直居中吸附。 | consumer: `workspace.input-surface` | `6`：`src/workbench/preview/OverlaySelectionBox.tsx`, `src/workbench/preview/inspector/TextClipFields.tsx`, `src/workbench/timeline/textLayout.ts` 等（完整见 `file-map.json`） |
| `src/workbench/timeline/pulseSnap.ts` | 9 | 吸附时让目标元素短暂放大再复原，遵循减少动态效果的偏好。 | consumer: `workspace.input-surface` | `2`：`src/workbench/generationCanvas/nodes/ClipNodeTimeline.tsx`, `src/workbench/timeline/TimelineClip.tsx` |
| `src/workbench/timeline/snapping/index.ts` | 3 | 集中导出吸附点与结果类型、候选点构建、阈值换算和最近点解析函数。 | consumer: `workspace.input-surface` | `4`：`src/workbench/generationCanvas/nodes/ClipNodeTimeline.tsx`, `src/workbench/generationCanvas/nodes/clipNodeDragModel.ts`, `src/workbench/timeline/TimelineClip.tsx`, `src/workbench/timeline/TimelinePanel.tsx` |
| `src/workbench/timeline/snapping/resolveSnap.ts` | 35 | 按时间轴缩放将像素阈值换算为帧数，返回范围内最近的吸附点及帧偏移。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/snapping/index.ts` |
| `src/workbench/timeline/snapping/snapPoints.ts` | 51 | 从零帧、可选播放头和媒体片段首尾生成带标签的吸附点，支持排除指定片段。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/snapping/index.ts` |
| `src/workbench/timeline/snapping/snapTypes.ts` | 21 | 定义四类时间轴吸附点，以及包含命中点、目标帧和帧偏移的结果结构。 | consumer: `workspace.input-surface` | `3`：`src/workbench/timeline/snapping/index.ts`, `src/workbench/timeline/snapping/resolveSnap.ts`, `src/workbench/timeline/snapping/snapPoints.ts` |
| `src/workbench/timeline/textFonts.ts` | 30 | 将文字字体标识映射到字体栈，校验可选字体并为未知标识提供默认字体栈。 | consumer: `workspace.input-surface` | `3`：`src/workbench/preview/inspector/TextClipFields.tsx`, `src/workbench/timeline/agent/timelineCapabilityTarget.ts`, `src/workbench/timeline/textLayout.ts` |
| `src/workbench/timeline/textLayout.ts` | 151 | 定义标题和字幕的默认布局，按画面尺寸与缩放计算文字框，并按实测宽度换行。 | consumer: `workspace.input-surface` | `5`：`src/workbench/preview/TimelinePreview.tsx`, `src/workbench/preview/inspector/TextClipFields.tsx`, `src/workbench/timeline/agent/timelineCapabilityTarget.ts` 等（完整见 `file-map.json`） |
| `src/workbench/timeline/textOverlayCanvas.ts` | 61 | 在二维画布上测量并换行绘制居中文字，根据布局绘制半透明圆角底框。 | consumer: `workspace.input-surface` | `2`：`src/workbench/export/textOverlayPng.ts`, `src/workbench/export/timelineWebmExport.ts` |
| `src/workbench/timeline/timelineClipPreview.ts` | 47 | 选择图片片段或视频胶片条未就绪时的静态预览，区分可用静图、占位符和无媒体。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/TimelineClip.tsx` |
| `src/workbench/timeline/timelineClipWritesSlice.ts` | 85 | 管理片段拖动提交与手势回滚，写入构图和音频设置，更新持久化版本并记录音频历史。 | consumer: `workspace.input-surface` | `1`：`src/workbench/workbenchStore.ts` |
| `src/workbench/timeline/timelineDragPayload.ts` | 70 | 定义生成节点与时间轴片段的拖放格式，编解码载荷并校验类型和标识。 | consumer: `workspace.input-surface` | `4`：`src/workbench/generationCanvas/nodes/clipNodeDrop.ts`, `src/workbench/generationCanvas/nodes/toolbarTimelineAction.ts`, `src/workbench/preview/PreviewSourcePanel.tsx`, `src/workbench/timeline/TimelineTrack.tsx` |
| `src/workbench/timeline/timelineDropFeedback.ts` | 60 | 检查片段与轨道类型，计算合法落点、像素位置和时间码，类型不符时给出原因。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/TimelineTrack.tsx` |
| `src/workbench/timeline/timelineEdit.ts` | 582 | 实现帧与像素换算及片段增删、移动、分割、裁剪，按源节点暂存和恢复片段与转场。 | write_api: `canvas.node-timeline-bridge`, `project.session-persistence`；consumer: `workspace.input-surface` | `17`：`src/workbench/generationCanvas/nodes/clipNodeDragModel.ts`, `src/workbench/generationCanvas/nodes/clipNodeSequence.ts`, `src/workbench/generationCanvas/nodes/clipNodeTimelineLayout.ts` 等（完整见 `file-map.json`） |
| `src/workbench/timeline/timelineGesture.ts` | 124 | 管理指针捕获、移动、提交及中断清理，提供按手势令牌回滚时间轴编辑的方法。 | write_api: `canvas.gesture-lifetime`；consumer: `canvas.gesture-lifetime`, `workspace.input-surface` | `6`：`src/workbench/generationCanvas/nodes/ClipNodeTimeline.tsx`, `src/workbench/preview/OverlaySelectionBox.tsx`, `src/workbench/preview/TimelinePreview.tsx` 等（完整见 `file-map.json`） |
| `src/workbench/timeline/timelineMath.ts` | 260 | 创建并规范化时间轴，计算总帧数、适配缩放、活动片段、重叠情况与轨尾位置。 | consumer: `workspace.input-surface` | `23`：`src/workbench/WorkbenchShell.tsx`, `src/workbench/adoption/adoptGenerationNode.ts`, `src/workbench/adoption/adoptionApply.ts` 等（完整见 `file-map.json`） |
| `src/workbench/timeline/timelinePanelBounds.ts` | 68 | 按工具栏、标尺、主轨数量及滚动条预留空间推算面板默认高度，并限制可调范围。 | **owner**: `workbench.timeline-panel-height`；consumer: `workspace.input-surface` | `2`：`src/workbench/timeline/TimelineResizeHandle.tsx`, `src/workbench/workbenchStore.ts` |
| `src/workbench/timeline/timelinePlacement.ts` | 35 | 扫描已有片段之间和轨尾的可用区间，找出能容纳指定时长且最接近期望位置的起始帧。 | consumer: `workspace.input-surface` | `4`：`src/workbench/timeline/kernel/timelineKernel.ts`, `src/workbench/timeline/timelineEdit.ts`, `src/workbench/timeline/timelineMath.ts`, `src/workbench/timeline/timelineTextEdit.ts` |
| `src/workbench/timeline/timelinePlaybackUrl.ts` | 52 | 按片段地址优先匹配来源节点的历史结果，再核对当前结果，按需更新播放地址。 | consumer: `workspace.input-surface` | `4`：`src/workbench/export/exportApi.ts`, `src/workbench/preview/TimelinePreview.tsx`, `src/workbench/preview/TimelineTransitionLayer.tsx`, `src/workbench/timeline/agent/timelineFrameRead.ts` |
| `src/workbench/timeline/timelineShortcuts.ts` | 146 | 根据选区、分割模式和焦点解析并执行时间轴快捷键，注册撤销重做并避开输入控件。 | consumer: `workspace.input-surface` | `4`：`src/workbench/generationCanvas/nodes/ClipNode.tsx`, `src/workbench/history/historyMiddleware.ts`, `src/workbench/timeline/TimelinePanel.tsx`, `src/workbench/timeline/TimelineShortcutsDialog.tsx` |
| `src/workbench/timeline/timelineTextEdit.ts` | 125 | 增删和编辑文字片段，新增或移动时避开重叠，支持调整起止帧、字体、位置和缩放。 | consumer: `workspace.input-surface` | `2`：`src/workbench/timeline/kernel/timelineKernel.ts`, `src/workbench/workbenchStore.ts` |
| `src/workbench/timeline/timelineTimecode.ts` | 28 | 按帧率将帧号格式化为整秒或精确到百分之一秒的分秒时间码，并将帧差转为绝对秒数。 | consumer: `workspace.input-surface` | `2`：`src/workbench/preview/inspector/PreviewInspector.tsx`, `src/workbench/timeline/agent/timelinePlanSummary.ts` |
| `src/workbench/timeline/timelineTransition.ts` | 141 | 逐帧计算同轨叠化与淡入淡出的进度、透明度和背景，筛选可批量应用转场的接缝。 | consumer: `workspace.input-surface` | `8`：`src/workbench/export/timelineWebmExport.ts`, `src/workbench/preview/TimelinePreview.tsx`, `src/workbench/preview/TimelineTransitionLayer.tsx` 等（完整见 `file-map.json`） |
| `src/workbench/timeline/timelineTypes.ts` | 104 | 定义时间轴状态、媒体片段、文字、音频和转场类型，声明图片、视频和音频三条默认轨道。 | consumer: `workspace.input-surface` | `67`：`src/workbench/adoption/adoptGenerationNode.ts`, `src/workbench/adoption/adoptStoryboardBatch.ts`, `src/workbench/adoption/adoptionApply.ts` 等（完整见 `file-map.json`） |
| `src/workbench/timeline/timelineVisualFeedback.ts` | 186 | 计算源素材裁剪区间及占比，按轨道汇总转场连接、预览与导出支持状态及异常原因。 | consumer: `workspace.input-surface` | `8`：`src/workbench/timeline/TimelineClip.tsx`, `src/workbench/timeline/TimelinePanel.tsx`, `src/workbench/timeline/TimelineSeamHandle.tsx` 等（完整见 `file-map.json`） |
| `src/workbench/timeline/useTimelinePlaybackClock.ts` | 137 | 按媒体时间或累计帧数推进播放头，缓冲时等待，到达末尾时停播，并记录主动跳转序号。 | consumer: `preview.media-clock-sync`, `workspace.input-surface` | `2`：`src/workbench/generationCanvas/nodes/ClipNode.tsx`, `src/workbench/preview/PreviewWorkspace.tsx` |

### 3. 时间轴 Agent 前端适配层（`src/workbench/timeline/agent/`）（8 文件 / 1,554 LOC）

| 相对路径 | LOC | 职责（一句话） | `concept-owners` 归属 | 生产调用方（inbound callers） |
|---|---:|---|---|---|
| `src/workbench/timeline/agent/TimelinePlanPreviewLayer.tsx` | 45 | 按时间轴缩放比例绘制只读虚线色带，标出剪辑计划中新增、删除和修改的区间。 | consumer: `workspace.input-surface` | `1`：`src/workbench/ai/resident/timelineAgentSurface.tsx` |
| `src/workbench/timeline/agent/exportToolCall.ts` | 224 | 校验项目范围和时间轴版本后启动导出，支持查询任务、验证渲染结果和取消活动任务。 | consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/agent/phase4CapabilityTargets.ts` |
| `src/workbench/timeline/agent/mediaToolCall.ts` | 474 | 检索项目媒体、读取技术元数据、查询源帧区间引用，并限时计算分段波形峰值和均方根。 | **owner**: `asset.waveform-read-deadline`；consumer: `workspace.input-surface` | `1`：`src/workbench/timeline/agent/phase4CapabilityTargets.ts` |
| `src/workbench/timeline/agent/phase4CapabilityTargets.ts` | 116 | 校验素材读取和导出读写请求的参数及目标，转发工具调用并管理导出写操作的提案回执。 | consumer: `workspace.input-surface` | `2`：`src/workbench/NomiStudioApp.tsx`, `src/workbench/capability/capabilityApplyHandler.ts` |
| `src/workbench/timeline/agent/timelineCapabilityTarget.ts` | 400 | 读取时间轴或区间并试算计划，按版本与签名识别重复提交，核验写入和撤销结果。 | consumer: `workspace.input-surface` | `3`：`src/workbench/NomiStudioApp.tsx`, `src/workbench/capability/capabilityApplyHandler.ts`, `src/workbench/timeline/agent/timelineFrameRead.ts` |
| `src/workbench/timeline/agent/timelineFrameRead.ts` | 41 | 按项目、版本、画幅与帧号渲染并缓存单帧预览，拒绝已取消或快照过期的结果。 | consumer: `export.timeline-frame-sampling`, `workspace.input-surface` | `2`：`src/workbench/NomiStudioApp.tsx`, `src/workbench/capability/capabilityApplyHandler.ts` |
| `src/workbench/timeline/agent/timelinePlanPreview.ts` | 110 | 通过剪辑内核试算计划，对比片段区间与属性，生成片段增删改及新增转场的预览色带数据。 | consumer: `workspace.input-surface` | `3`：`src/workbench/ai/resident/timelineAgentSurface.tsx`, `src/workbench/timeline/agent/TimelinePlanPreviewLayer.tsx`, `src/workbench/timeline/agent/timelinePlanSummary.ts` |
| `src/workbench/timeline/agent/timelinePlanSummary.ts` | 144 | 将剪辑计划逐项转成本地化说明，引用片段名称和文字实际落点，并附原始操作数据。 | consumer: `workspace.input-surface` | `1`：`src/workbench/ai/resident/timelineAgentSurface.tsx` |

### 4. 播放器时钟映射（`src/workbench/player/`）（1 文件 / 46 LOC）

| 相对路径 | LOC | 职责（一句话） | `concept-owners` 归属 | 生产调用方（inbound callers） |
|---|---:|---|---|---|
| `src/workbench/player/timelinePlayback.ts` | 46 | 按类型查找活动片段，结合裁剪偏移换算媒体时间与时间轴帧并生成同步键。 | 未登记 | `3`：`src/workbench/export/timelineWebmExport.ts`, `src/workbench/preview/TimelinePreview.tsx`, `src/workbench/preview/previewMediaSync.ts` |

### 5. 主进程视频导出管线（`electron/export/`）（19 文件 / 4,616 LOC）

| 相对路径 | LOC | 职责（一句话） | `concept-owners` 归属 | 生产调用方（inbound callers） |
|---|---:|---|---|---|
| `electron/export/ensureExecutable.ts` | 29 | 在非 Windows 系统上检查并尝试补齐随附媒体工具的可执行权限。 | 未登记 | `9`：`electron/export/ffmpegRunner.ts`, `electron/export/mediaProbe.ts`, `electron/localSpeech/localSpeechTranscribe.ts` 等（完整见 `file-map.json`） |
| `electron/export/exportAssetProbe.ts` | 100 | 逐个探测非图片素材的时长和音轨信息，区分探测器不可用与素材不可读。 | **owner**: `export.asset-probe` | `1`：`electron/export/exportJobs.ts` |
| `electron/export/exportAuditManifest.ts` | 217 | 用摘要替换素材地址和文字图层内容，生成并校验记录执行后端的导出审计清单。 | 未登记 | `3`：`electron/export/exportJobManager.ts`, `electron/export/exportJobStore.ts`, `electron/export/exportJobs.ts` |
| `electron/export/exportJobIpc.ts` | 105 | 注册导出任务与临时输入的 IPC 接口，校验发送方并仅转发当前项目的任务事件。 | consumer: `identity.committed-project-selection` | `1`：`electron/main.ts` |
| `electron/export/exportJobManager.ts` | 518 | 按项目限制并发导出，保存并广播任务状态，核验执行凭据、成品路径和字节数。 | consumer: `identity.committed-project-selection`, `telemetry.task-settlement` | `6`：`electron/export/exportJobStore.ts`, `electron/export/exportJobs.ts`, `electron/export/exportTempInput.ts` 等（完整见 `file-map.json`） |
| `electron/export/exportJobStore.ts` | 97 | 保存并加载导出任务快照，记录结果、错误与日志，禁止改写已生效的审计清单。 | 未登记 | `1`：`electron/export/exportJobManager.ts` |
| `electron/export/exportJobs.ts` | 612 | 协调项目与制作流程的导出，选择滤镜图渲染或 WebM 转码并记录执行凭据。 | consumer: `export.asset-probe`, `identity.committed-project-selection` | `5`：`electron/backgroundLaunch.ts`, `electron/export/exportJobIpc.ts`, `electron/main.ts` 等（完整见 `file-map.json`） |
| `electron/export/exportManifest.ts` | 333 | 定义并校验主进程渲染清单，检查轨道、片段、转场、素材引用及 MP4 配置。 | 未登记 | `5`：`electron/export/exportAssetProbe.ts`, `electron/export/exportAuditManifest.ts`, `electron/export/exportJobs.ts` 等（完整见 `file-map.json`） |
| `electron/export/exportPaths.ts` | 84 | 创建导出和任务目录，生成不重名的成品与临时文件路径，校验项目内导出相对路径。 | 未登记 | `5`：`electron/export/exportJobManager.ts`, `electron/export/exportJobStore.ts`, `electron/export/exportJobs.ts` 等（完整见 `file-map.json`） |
| `electron/export/exportPlanner.ts` | 191 | 根据轨道内容、片段重叠和诊断信息生成导出后端建议及选择理由。 | 未登记 | `1`：`electron/export/exportJobs.ts` |
| `electron/export/exportTempInput.ts` | 76 | 限制 WebM 临时输入的分块与总大小，追加写入并计算文件摘要，支持清理。 | 未登记 | `1`：`electron/export/exportJobs.ts` |
| `electron/export/exportTypes.ts` | 75 | 定义导出预设、阶段和音视频配置，校验 MP4 编码、尺寸及音频模式组合。 | 未登记 | `7`：`electron/export/exportAuditManifest.ts`, `electron/export/exportJobManager.ts`, `electron/export/exportManifest.ts` 等（完整见 `file-map.json`） |
| `electron/export/ffmpegCommandBuilder.ts` | 137 | 按输入文件或滤镜图组装 FFmpeg 的 MP4 编码、音轨映射与进度参数。 | 未登记 | `1`：`electron/export/ffmpegRunner.ts` |
| `electron/export/ffmpegFiltergraph.ts` | 671 | 将时间轴清单编译成 FFmpeg 滤镜图，处理取景、叠层、转场和多轨混音。 | 未登记 | `3`：`electron/export/exportJobs.ts`, `electron/export/ffmpegCommandBuilder.ts`, `electron/export/ffmpegRunner.ts` |
| `electron/export/ffmpegGraphPrimitives.ts` | 84 | 定义滤镜图输入与错误类型，提供帧数转秒、数值格式化和限时循环静图的参数。 | 未登记 | `3`：`electron/export/exportJobs.ts`, `electron/export/ffmpegFiltergraph.ts`, `electron/export/ffmpegTextOverlayGraph.ts` |
| `electron/export/ffmpegProgress.ts` | 64 | 解析 FFmpeg 的帧数、帧率和速度，将输出时间换算为毫秒并计算完成比例。 | 未登记 | `4`：`electron/assets/videoImportNormalize.ts`, `electron/export/ffmpegRunner.ts`, `electron/export/mediaProbe.ts`, `electron/video/trimVideo.ts` |
| `electron/export/ffmpegRunner.ts` | 461 | 定位并运行 FFmpeg，处理导出进度与取消，校验临时文件后改名为 MP4 成品。 | 未登记 | `16`：`electron/ai/antigravityArtifacts.ts`, `electron/assets/assetPreview.ts`, `electron/assets/generatedMediaDecode.ts` 等（完整见 `file-map.json`） |
| `electron/export/ffmpegTextOverlayGraph.ts` | 79 | 按字幕和标题的可见帧区间生成限时循环的 PNG 输入及逐层叠加滤镜。 | 未登记 | `2`：`electron/export/exportJobs.ts`, `electron/export/ffmpegFiltergraph.ts` |
| `electron/export/mediaProbe.ts` | 683 | 探测文件或字节流的媒体元数据并试解码，限制子进程运行时间和输出量。 | **owner**: `media.bounded-process`；write_api: `export.asset-probe` | `17`：`electron/ai/antigravityArtifacts.ts`, `electron/assets/assetPreview.ts`, `electron/assets/generatedMediaDecode.ts` 等（完整见 `file-map.json`） |

### 6. 渲染端导出、共享契约与任务中心桥（`src/workbench/export/`、`electron/shared/contracts/export*` 等）（11 文件 / 1,214 LOC）

| 相对路径 | LOC | 职责（一句话） | `concept-owners` 归属 | 生产调用方（inbound callers） |
|---|---:|---|---|---|
| `electron/shared/contracts/exportJobManager.ts` | 3 | 在共享契约层重新导出主进程的导出任务快照类型，供各端复用。 | 未登记 | `3`：`src/workbench/taskCenter/TaskCenterButton.tsx`, `src/workbench/taskCenter/TaskCenterPanel.tsx`, `src/workbench/taskCenter/exportJobTaskCenter.ts` |
| `electron/shared/contracts/exportTypes.ts` | 40 | 统一导出任务状态和终态判断，定义取消异常并识别中止或跨进程取消错误。 | **owner**: `export.cancellation-verdict` | `6`：`electron/export/exportTypes.ts`, `electron/export/ffmpegRunner.ts`, `electron/shared/agentCapabilities/exportCapabilities.ts` 等（完整见 `file-map.json`） |
| `electron/shared/observability/exportFailure.ts` | 20 | 根据错误码和消息将导出失败归类为媒体、文件系统、编码或未知问题。 | 未登记 | `2`：`electron/export/exportJobManager.ts`, `src/workbench/export/exportApi.ts` |
| `src/workbench/export/exportApi.ts` | 227 | 构建时间轴清单并启动桌面 MP4 导出，按需分块传送 WebM，处理进度与取消。 | 未登记 | `5`：`src/workbench/capability/capabilityApplyHandler.ts`, `src/workbench/generationCanvas/nodes/ClipNode.tsx`, `src/workbench/preview/TimelinePreview.tsx` 等（完整见 `file-map.json`） |
| `src/workbench/export/exportCopy.ts` | 18 | 根据时间轴是否为空、录制进度和转码状态生成 MP4 导出按钮提示。 | 未登记 | `0` 生产（单测 1） |
| `src/workbench/export/exportTypes.ts` | 111 | 定义渲染端导出请求、含素材地址和文字图层的渲染清单及桌面导出结果类型。 | 未登记 | `3`：`src/workbench/export/exportApi.ts`, `src/workbench/export/renderManifest.ts`, `src/workbench/workbenchStore.ts` |
| `src/workbench/export/renderManifest.ts` | 207 | 按来源节点和地址区分素材，将时间轴片段、取景、音频、转场及输出配置组装为渲染清单。 | 未登记 | `1`：`src/workbench/export/exportApi.ts` |
| `src/workbench/export/textOverlayPng.ts` | 32 | 按导出尺寸将字幕和标题绘制成透明 PNG 图层，返回编码数据和起止帧。 | 未登记 | `1`：`src/workbench/export/exportApi.ts` |
| `src/workbench/export/timelineWebmExport.ts` | 454 | 在画布上逐帧合成素材、转场与文字，输出 JPEG 预览或录制无声 WebM。 | **owner**: `export.timeline-frame-sampling`；consumer: `export.timeline-frame-sampling` | `3`：`src/workbench/capability/capabilityApplyHandler.ts`, `src/workbench/export/exportApi.ts`, `src/workbench/timeline/agent/timelineFrameRead.ts` |
| `src/workbench/taskCenter/exportJobTaskAction.ts` | 16 | 按任务中心指令取消导出、在文件夹中显示成品或返回项目预览页。 | 未登记 | `1`：`src/workbench/taskCenter/TaskCenterPanel.tsx` |
| `src/workbench/taskCenter/exportJobTaskCenter.ts` | 86 | 将导出任务快照转换为本地化任务行，按状态设置分组、进度、失败原因和可用操作。 | consumer: `task-center.grouping` | `2`：`src/workbench/taskCenter/TaskCenterButton.tsx`, `src/workbench/taskCenter/TaskCenterPanel.tsx` |

### 7. 视频处理、拉片、转写与深度视频（`electron/video/`）（18 文件 / 3,680 LOC）

| 相对路径 | LOC | 职责（一句话） | `concept-owners` 归属 | 生产调用方（inbound callers） |
|---|---:|---|---|---|
| `electron/video/deconstructSpend.ts` | 71 | 将单次转写或批量拉片的模型明细和调用上限提交给付费确认流程，获取授权令牌。 | 未登记 | `1`：`electron/video/videoIpc.ts` |
| `electron/video/deconstructVideo.ts` | 535 | 检测切点并申请授权，并行执行逐镜画面分析和音轨转写，汇总分镜表与失败明细。 | consumer (4): `catalog.mode-serving`, `catalog.row-status` 等 | `2`：`electron/video/deconstructSpend.ts`, `electron/video/videoIpc.ts` |
| `electron/video/deconstructVisionLeg.ts` | 67 | 按明确指定、偏好、自动选择的顺序确定拉片读图模型，指定模型不可用时返回原因。 | 未登记 | `1`：`electron/video/deconstructVideo.ts` |
| `electron/video/depthVideoIpc.ts` | 70 | 注册深度视频任务的准备、帧读写、完成和取消接口，转发进度并在退出时清理任务。 | consumer: `host.quit-teardown` | `1`：`electron/video/videoIpc.ts` |
| `electron/video/depthVideoJob.ts` | 440 | 按项目管理深度视频任务，检查资源预算并抽帧，将回传的灰度帧编码为项目视频素材。 | **owner**: `video-depth.project-session-lock` | `1`：`electron/video/depthVideoIpc.ts` |
| `electron/video/depthVideoModelCache.ts` | 40 | 调用共享缓存按需下载并校验深度模型，提供本地路径、待下载字节数和进度。 | 未登记 | `2`：`electron/protocol/localRuntimeAssets.ts`, `electron/video/depthVideoJob.ts` |
| `electron/video/depthVideoPipeline.ts` | 121 | 构造视频探测、缩放抽帧与灰度帧编码参数，解析源视频尺寸和时长。 | 未登记 | `1`：`electron/video/depthVideoJob.ts` |
| `electron/video/detectShotCuts.ts` | 315 | 用 FFmpeg 检测切点，去重并按分数筛选，统计覆盖情况并尝试缓存切点拼图。 | 未登记 | `2`：`electron/video/deconstructVideo.ts`, `electron/video/videoIpc.ts` |
| `electron/video/extractAudioTrack.ts` | 146 | 探测视频音轨和时长，为转写提取单声道 MP3 并缓存结果，单独标记无音轨视频。 | 未登记 | `1`：`electron/video/understanding.ts` |
| `electron/video/extractVideoFrame.ts` | 292 | 解析本地或远程视频，将首尾帧或指定时刻的帧存为项目素材，并生成和缓存胶片条。 | consumer: `network.response-release` | `6`：`electron/video/deconstructVideo.ts`, `electron/video/depthVideoJob.ts`, `electron/video/detectShotCuts.ts` 等（完整见 `file-map.json`） |
| `electron/video/framesToVideo.ts` | 109 | 将 PNG 帧序列写入临时目录，按指定帧率合成运镜视频并保存为项目素材。 | 未登记 | `1`：`electron/video/videoIpc.ts` |
| `electron/video/framesToVideoArgs.ts` | 41 | 校验帧序列路径和帧率，生成将宽高补至偶数并编码为 H.264 的命令参数。 | 未登记 | `1`：`electron/video/framesToVideo.ts` |
| `electron/video/shotTimeline.ts` | 136 | 根据切点划分镜头并计算采样时刻，把对白归入起始镜头并标记跨镜延续。 | 未登记 | `2`：`electron/video/deconstructVideo.ts`, `electron/video/transcriptCache.ts` |
| `electron/video/transcriptCache.ts` | 349 | 定位项目音视频素材，按源指纹读写内存和磁盘转写缓存，并将时间戳换算为项目帧。 | 未登记 | `1`：`electron/video/understanding.ts` |
| `electron/video/trimVideo.ts` | 123 | 按指定区间裁剪视频并保存为项目素材，限制并发、上报进度并支持按任务号取消。 | 未登记 | `1`：`electron/video/videoIpc.ts` |
| `electron/video/trimVideoArgs.ts` | 45 | 按源视频时长调整裁剪区间，生成映射可选音轨并上报进度的 FFmpeg 转码参数。 | 未登记 | `1`：`electron/video/trimVideo.ts` |
| `electron/video/understanding.ts` | 622 | 选择转写模型，复用缓存或经授权提取音轨转写，支持按帧分页和跨素材检索对白。 | consumer (3): `audio.transcript-shape`, `catalog.mode-serving` 等 | `3`：`electron/capabilityCore/transcriptReadTransportAdapters.ts`, `electron/video/deconstructVideo.ts`, `electron/video/videoIpc.ts` |
| `electron/video/videoIpc.ts` | 158 | 注册抽帧、拼片、裁剪、拉片、转写及深度处理接口，校验发送方并转发进度和取消请求。 | consumer: `ipc.inflight-request-stop` | `1`：`electron/main.ts` |

### 8. Agent（Lane）与 MCP 时间轴/导出工具链（描述符、注册表、适配器、回执）（30 文件 / 8,896 LOC）

| 相对路径 | LOC | 职责（一句话） | `concept-owners` 归属 | 生产调用方（inbound callers） |
|---|---:|---|---|---|
| `electron/agentLane/laneDesktopTools.ts` | 274 | 组装桌面助手的文稿、画布、时间轴及扩展工具，管理写入审批和收据。 | consumer: `agent-lane.turn-generation-hold`, `skill.library-search` | `1`：`electron/agentLane/laneDesktopRuntime.ts` |
| `electron/agentLane/laneExtendedDesktopPorts.ts` | 400 | 分派扩展工具调用并核验写入授权，在生成前检查三维预演并等待付费决定。 | **owner**: `agent-lane.turn-generation-hold`；consumer: `agent-lane.awaiting-user`, `skill.library-search` | `1`：`electron/agentLane/laneDesktopTools.ts` |
| `electron/agentLane/laneExtendedTools.ts` | 236 | 绑定延迟加载的扩展工具，根据审批和执行结果向模型返回回执、下一步提示或失败原因。 | consumer: `agent-lane.awaiting-user`, `agent-lane.generate-receipt` | `1`：`electron/agentLane/laneExtendedDesktopPorts.ts` |
| `electron/agentLane/laneTimelineTools.ts` | 39 | 读取时间轴元数据或预览帧，检查模型图像支持与帧号，将预览图和元数据分开返回。 | 未登记 | `1`：`electron/agentLane/laneDesktopTools.ts` |
| `electron/agentLane/laneVerbTransport.ts` | 224 | 将工具动词转换为宿主方法和参数，解析草稿模型并区分生成与导出任务的查询和取消。 | 未登记 | `1`：`electron/agentLane/laneExtendedDesktopPorts.ts` |
| `electron/capabilityCore/capabilityExecutorRegistry.ts` | 660 | 复核能力调用的权限与输入，按契约分派读写端口，控制超时并校验返回结果。 | **owner**: `capability.execution-timeout` | `9`：`electron/capabilityCore/canvasReadExecutionRuntime.ts`, `electron/capabilityCore/canvasReadPortResolver.ts`, `electron/capabilityCore/canvasReadSurfacePort.ts` 等（完整见 `file-map.json`） |
| `electron/capabilityCore/mcpCapabilityProjection.ts` | 478 | 将显式获准的能力契约映射为 MCP 工具，解析租约和业务参数并规范返回结果。 | consumer: `agent.model-visible-schema` | `3`：`electron/capabilityCore/mcpToolCatalog.ts`, `electron/capabilityCore/rpcServer.ts`, `electron/capabilityCore/verifiedCapabilityInvocationSessionFactories.ts` |
| `electron/capabilityCore/mcpProtocol.ts` | 644 | 搭建 MCP 服务，校验连接与工具参数，协调人工确认并提供资源和提示词。 | **owner**: `mcp.passive-discovery` | `6`：`electron/capabilityCore/assetImportRoute.ts`, `electron/capabilityCore/mcpHttpServer.ts`, `electron/capabilityCore/mcpLoopbackRpcCall.ts` 等（完整见 `file-map.json`） |
| `electron/capabilityCore/mcpTimelineConfirmation.ts` | 105 | 在 MCP 应用或撤销时间轴编辑前请求人工确认，未获批准时返回拒绝原因。 | 未登记 | `1`：`electron/capabilityCore/mcpProtocol.ts` |
| `electron/capabilityCore/mcpToolCatalog.ts` | 396 | 汇总 MCP 工具目录，检查标题是否齐全及名称是否重复，按目标或动作路由调用。 | consumer: `agent.model-visible-schema` | `1`：`electron/capabilityCore/mcpProtocol.ts` |
| `electron/capabilityCore/phase4SurfaceTransportAdapters.ts` | 115 | 解析素材和导出工具别名，执行读取，并为启动或取消导出准备需审批的调用。 | write_api: `generation.parameter-admission` | `2`：`electron/agentLane/laneDesktopTools.ts`, `electron/agentLane/laneExtendedDesktopPorts.ts` |
| `electron/capabilityCore/projectSessionAuthority.ts` | 231 | 校验项目选择，签发和核验受限会话租约，另行授权生成任务的提交。 | 未登记 | `6`：`electron/capabilityCore/currentProjectResolver.ts`, `electron/capabilityCore/dispatcher.ts`, `electron/capabilityCore/projectSessionRuntime.ts` 等（完整见 `file-map.json`） |
| `electron/capabilityCore/timelineTransportAdapters.ts` | 177 | 将时间轴工具别名转换为读写请求，凭审批信息执行写入并返回字段级诊断。 | write_api: `generation.parameter-admission` | `2`：`electron/agentLane/laneDesktopTools.ts`, `electron/agentLane/laneExtendedDesktopPorts.ts` |
| `electron/capabilityCore/verifiedCapabilityInvocationRendererFactories.ts` | 669 | 校验项目会话或画布快照，为渲染端能力调用绑定执行目标、前置条件和复验逻辑。 | 未登记 | `1`：`electron/capabilityCore/verifiedCapabilityInvocation.ts` |
| `electron/shared/agentCapabilities/exportCapabilities.ts` | 198 | 定义导出任务查询、核验、启动与取消的参数和回执，仅向 MCP 开放读取能力。 | 未登记 | `12`：`electron/agentLane/laneVerbTransport.ts`, `electron/capabilityCore/capabilityExecutorRegistry.ts`, `electron/capabilityCore/mcpCapabilityProjection.ts` 等（完整见 `file-map.json`） |
| `electron/shared/agentCapabilities/modelFacingToolRegistry.ts` | 116 | 从动词声明注册模型工具，核对能力归属和付费边界，按内部或 MCP 用途筛选。 | **owner**: `agent.tool-identity` | `14`：`electron/agentLane/laneAskUserTool.ts`, `electron/agentLane/laneCanvasTools.ts`, `electron/agentLane/laneDesktopTools.ts` 等（完整见 `file-map.json`） |
| `electron/shared/agentCapabilities/modelFacingTools.ts` | 623 | 从动词声明派生工具描述和超时设置，合并 MCP 参数并检测内外定义差异。 | consumer: `agent.model-visible-schema` | `13`：`electron/agentLane/laneApprovalGate.ts`, `electron/agentLane/laneCanvasTools.ts`, `electron/agentLane/laneContextBudget.mts` 等（完整见 `file-map.json`） |
| `electron/shared/agentCapabilities/registry.ts` | 184 | 集中登记能力契约和各端别名，按操作判定副作用类别、计划复审要求及可撤销性。 | 未登记 | `11`：`electron/agentLane/laneApprovalGate.ts`, `electron/agentLane/laneExtendedDesktopPorts.ts`, `electron/agentLane/laneHostDrive.mts` 等（完整见 `file-map.json`） |
| `electron/shared/agentCapabilities/timelineRead.ts` | 412 | 定义时间轴全量与区间读取、单帧预览和编辑计划试算契约，校验操作、差异与诊断。 | 未登记 | `19`：`electron/agentLane/laneContextBudget.mts`, `electron/agentLane/laneTimelineTools.ts`, `electron/capabilityCore/capabilityExecutorRegistry.ts` 等（完整见 `file-map.json`） |
| `electron/shared/agentCapabilities/timelineVisuals.ts` | 36 | 约束片段取景与文字布局的缩放、位置和字体，提供局部更新校验规则。 | 未登记 | `5`：`electron/shared/agentCapabilities/timelineRead.ts`, `src/workbench/timeline/clipFraming.ts`, `src/workbench/timeline/kernel/timelineKernel.ts` 等（完整见 `file-map.json`） |
| `electron/shared/agentCapabilities/timelineWrite.ts` | 137 | 定义时间轴计划应用和撤销的输入、回执与复审规则，兼容旧版撤销令牌。 | 未登记 | `14`：`electron/agentLane/laneVerbTransport.ts`, `electron/capabilityCore/capabilityExecutorRegistry.ts`, `electron/capabilityCore/mcpCapabilityProjection.ts` 等（完整见 `file-map.json`） |
| `electron/shared/agentCapabilities/verbs/readVerbs.ts` | 270 | 声明画布、文稿、时间轴、媒体及任务等只读工具的参数校验、用法和能力映射。 | 未登记 | `2`：`electron/shared/agentCapabilities/verbDeclarations.ts`, `electron/shared/agentCapabilities/verbs/writeVerbs.ts` |
| `electron/shared/agentCapabilities/verbs/verbProjections.ts` | 274 | 从宿主契约派生模型可填的参数结构，指定由宿主补齐的操作名和计划标识。 | 未登记 | `3`：`electron/agentLane/laneVerbTransport.ts`, `electron/shared/agentCapabilities/verbs/readVerbs.ts`, `electron/shared/agentCapabilities/verbs/writeVerbs.ts` |
| `electron/shared/agentCapabilities/verbs/verbSemanticInput.ts` | 97 | 将时间轴和素材读取、文稿和画布写入的动词参数转换为对应的契约操作。 | 未登记 | `3`：`electron/agentLane/laneVerbTransport.ts`, `electron/shared/agentCapabilities/verbs/readVerbs.ts`, `electron/shared/agentCapabilities/verbs/writeVerbs.ts` |
| `electron/shared/agentCapabilities/verbs/writeVerbs.ts` | 526 | 声明文稿、画布、分镜生成、时间轴及导出等写工具的参数约束、副作用和后续动作。 | 未登记 | `2`：`electron/shared/agentCapabilities/verbDeclarations.ts`, `electron/shared/agentCapabilities/verbs/draftShotsProjection.ts` |
| `electron/shared/mcpToolDisplayTitles.ts` | 42 | 维护 MCP 工具名与中英文显示标题的映射，未命中时返回原工具名。 | 未登记 | `3`：`electron/shared/agentCapabilities/promptLanguageRule.ts`, `src/ui/onboarding/AssistantStatusBox.tsx`, `src/workbench/generationCanvas/agent/canvasSystemPrompt.ts` |
| `src/workbench/ai/resident/TimelineAgentReceiptEffect.tsx` | 55 | 监听助手新增的时间轴编辑记录并弹出撤销提示，仅在栈顶记录和版本仍匹配时允许撤销。 | 未登记 | `1`：`src/workbench/ai/ProjectAgentResidentShell.tsx` |
| `src/workbench/ai/resident/residentToolDisplay.ts` | 452 | 依据能力标识、操作及参数识别常驻助手工具，生成本地化名称、摘要、目标和审批详情。 | **owner**: `agent-panel.tool-display-label`；consumer: `agent.tool-identity` | `2`：`src/workbench/ai/v4/agentPanelV4Intervention.ts`, `src/workbench/ai/v4/useAgentPanelV4Data.ts` |
| `src/workbench/ai/resident/timelineAgentSurface.tsx` | 117 | 识别待审时间轴计划，生成轨道预览和操作摘要，并将选中片段转为可移除的对话引用。 | consumer: `agent.resident-selection`, `agent.tool-identity` | `3`：`src/workbench/ai/ProjectAgentResidentShell.tsx`, `src/workbench/ai/resident/ResidentComposerContext.tsx`, `src/workbench/ai/v4/useAgentPanelV4Data.ts` |
| `src/workbench/capability/capabilityApplyHandler.ts` | 709 | 接收主进程能力请求，核对项目绑定，分派文稿、画布、时间轴和制作导出操作及用户确认。 | consumer (3): `asset.library-deletion`, `canvas.spend-card-hand-over-op` 等 | `1`：`src/workbench/NomiStudioApp.tsx` |

### 9. 画布 / 分镜 → 时间轴桥接与剪辑节点（`src/workbench/generationCanvas/` 相关文件）（12 文件 / 1,559 LOC）

| 相对路径 | LOC | 职责（一句话） | `concept-owners` 归属 | 生产调用方（inbound callers） |
|---|---:|---|---|---|
| `src/workbench/generationCanvas/agent/sendFrameToTimeline.ts` | 57 | 读取画布分组成员和尺寸，按阅读顺序将可用片段批量追加到轴尾，统计放置与跳过数量。 | consumer: `workspace.input-surface` | `2`：`src/workbench/generationCanvas/components/useCanvasFrameActions.ts`, `src/workbench/generationCanvas/components/useCanvasGroupToolbar.ts` |
| `src/workbench/generationCanvas/agent/sendGenerationNodeToTimeline.ts` | 77 | 将单个生成节点放到指定帧或当前播放头，向智能体返回片段标识、重放状态或错误。 | consumer: `workspace.input-surface` | `1`：`src/workbench/generationCanvas/agent/generationCanvasTools.ts` |
| `src/workbench/generationCanvas/agent/sendStoryboardToTimeline.ts` | 107 | 按镜号批量放置分镜，手动发送从播放头开始，自动编排追加到轴尾。 | consumer: `workspace.input-surface` | `3`：`src/workbench/capability/capabilityApplyHandler.ts`, `src/workbench/generationCanvas/agent/applyCanvasToolCall.ts`, `src/workbench/timeline/TimelinePanel.tsx` |
| `src/workbench/generationCanvas/agent/storyboardTimelinePlan.ts` | 183 | 校验分镜范围，按镜号排列视频和独立静图，缺视频时用可用关键帧占位。 | consumer: `workspace.input-surface` | `2`：`src/workbench/adoption/adoptStoryboardBatch.ts`, `src/workbench/generationCanvas/agent/sendStoryboardToTimeline.ts` |
| `src/workbench/generationCanvas/model/frameTimelinePlan.ts` | 95 | 按成员高度中位数的一半分行，按阅读顺序筛选有结果的视频和剪辑节点并记录跳过原因。 | consumer: `workspace.input-surface` | `1`：`src/workbench/generationCanvas/agent/sendFrameToTimeline.ts` |
| `src/workbench/generationCanvas/model/timelineDragAffordance.ts` | 13 | 排除只读状态和全景节点，仅允许可构建片段的图像、视频或音频结果拖入时间轴。 | **owner**: `canvas.node-timeline-drag`；consumer: `workspace.input-surface` | `2`：`src/workbench/generationCanvas/nodes/NodeFloatingToolbar.tsx`, `src/workbench/generationCanvas/nodes/toolbarTimelineAction.ts` |
| `src/workbench/generationCanvas/nodes/ClipNodePreview.tsx` | 141 | 预览剪辑节点当前帧的图片或视频，同步播放头并提供播放、静音和拖动定位控件。 | consumer: `preview.media-clock-sync`, `workspace.input-surface` | `1`：`src/workbench/generationCanvas/nodes/ClipNode.tsx` |
| `src/workbench/generationCanvas/nodes/ClipNodeTimeline.tsx` | 662 | 渲染剪辑节点的单轨时间轴，处理素材拖入、片段移动与裁剪吸附及播放头拖动。 | consumer (3): `canvas.clip-axis-drop`, `canvas.clip-gesture-geometry` 等 | `1`：`src/workbench/generationCanvas/nodes/ClipNode.tsx` |
| `src/workbench/generationCanvas/nodes/clipNodeExport.ts` | 43 | 构建整片或逐段导出任务，分段时按起始帧排序并将各片段移至零帧。 | consumer: `workspace.input-surface` | `1`：`src/workbench/generationCanvas/nodes/ClipNode.tsx` |
| `src/workbench/generationCanvas/nodes/clipNodeTimelineLayout.ts` | 103 | 计算剪辑节点时间轴的视口、帧与像素换算、片段位置及胶片缩略图偏移。 | consumer: `workspace.input-surface` | `1`：`src/workbench/generationCanvas/nodes/ClipNodeTimeline.tsx` |
| `src/workbench/generationCanvas/nodes/toolbarTimelineAction.ts` | 42 | 为合格节点提供工具栏操作，点击追加到轴尾，拖动时写入节点载荷。 | consumer: `workspace.input-surface` | `2`：`src/workbench/generationCanvas/nodes/NodeDetailActionsMenu.tsx`, `src/workbench/generationCanvas/nodes/NodeFloatingToolbar.tsx` |
| `src/workbench/generationCanvas/store/canvasTimelineBridge.ts` | 36 | 注册时间轴同步接口，比较画布节点标识集合并通知节点删除与恢复。 | **owner**: `canvas.node-timeline-bridge`；consumer: `workspace.input-surface` | `5`：`src/workbench/generationCanvas/store/canvasDocumentCommit.ts`, `src/workbench/generationCanvas/store/canvasGraphActions.ts`, `src/workbench/generationCanvas/store/canvasNodeActions.ts` 等（完整见 `file-map.json`） |
