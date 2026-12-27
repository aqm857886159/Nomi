# P0 · 收窄自写登记的领域边界（2026-12-20）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

## 目标与验收

Step 0 前先收窄豁免范围。评审者需要看到每一项新增通用能力的现成方案和取舍。旧表给目录开了永久豁免，`validateRegistry` 只查路径存在，`pathMatches` 还把裸路径当目录。基线 `fa4d76a45` 处于阻断期，四个通用样本仍全部放行。只拆六处会在其他目录复发，删掉所有领域豁免又会误拦真正的镜头授权。

- 源头限制 `domainRoots` 为精确文件或具体文件名词干。目录、跨目录通配、短词干均为登记错误。通用区优先，既有自写条目的到期、增厚判据不变。
- 反例用真实登记表，在时间轴、播放器、预览、导出分别加 `genericSlipEdit.ts`、`genericClock.ts`、`genericFrameBuffer.ts`、`genericMuxer.ts`，四个都须报未登记。正例用制作流程的生成授权和采纳入口，均须放行。
- 复查日 2027-01-19。重跑 `node --test scripts/check-self-written.node-test.mjs` 和 `node scripts/check-self-written.mjs`。漏拦、误拦或陈旧登记均重开。F0 裁决前保留 A4 导出改动空间，新增登记只用 `under-review`，不预判替换。

## 先查别人

- [OpenTimelineIO 编辑算法](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/main/src/opentimelineio/algo/editAlgorithm.h)提供 overwrite、insert、trim、slice、slip、slide、ripple、roll、fill、remove。按帧对照操作结果，另验镜头身份与显式硬切。
- [react-timeline-editor](https://github.com/xzdarcy/react-timeline-editor) 的 Timeline 接收行、动作和效果。用现有片段投影试验受控编辑，检查手势中断和撤销。
- [OpenCut](https://github.com/OpenCut-app/OpenCut) 提供完整编辑器及 Editor API。对照工作区与编辑命令的分工，评估可单独接入的部分。
- [LTX Desktop 的 Video Editor](https://github.com/Lightricks/LTX-Desktop/blob/main/docs/gen-space-and-video-editor.md) 将 AI 补空、快捷键和 FFmpeg 导出接到时间轴。对照生成结果进入剪辑的边界。
- [MLT 框架](https://www.mltframework.org/docs/framework/) 用 producer、playlist、multitrack、transition 与 consumer 组织媒体和播放。用同一剪点的画面和声音验算预览。
- [FFmpeg 滤镜图](https://ffmpeg.org/ffmpeg-filters.html)、[命令行](https://ffmpeg.org/ffmpeg.html)和 [ffprobe](https://ffmpeg.org/ffprobe.html) 已提供混合、进度及媒体探测。评估可从本地任务、探测与渲染代码中删掉哪些重复逻辑。

延续[剪辑引擎评审](2026-08-28-editing-engine-review.md)与[剪辑节点方案](2026-10-09-video-node-next.md)的单一时间轴约束。现有实现含通用编辑和 Nomi 规则时，按主要职责逐文件判定。只有直接承担领域语义的文件保留豁免，混合界面和导出管线进入复查。六处没有独立签发 `spendConfirmGrant` 的实现。

## 分组与去向

以门禁的代码扩展名和测试排除规则清点，保留类型与接线文件。六处共 113 个，领域 20 个，通用 93 个。表内组名对应 [自写登记表](../engineering/self-written.json) 的条目 ID，每组的接入障碍和复查条件见该条目。现成组件须先验证适配，已有方案对照表示已登记参考实现（prior art），尚未裁定替换。

| 复查组 | 主要职责 | 文件数 | 目标 |
| --- | --- | ---: | --- |
| `timeline-edit-operations` | 剪切、移动、裁边、插入与区间计算 | 5 | OTIO 10 算法 |
| `timeline-track-controls` | 轨道、片段、手柄、菜单与快捷键 | 12 | 现成组件 |
| `timeline-snapping` | 吸附、落点与辅助线 | 6 | 现成组件 |
| `timeline-gesture-review` | 片段手势、提交与撤销 | 2 | 已有方案对照 |
| `timeline-transitions` | 接缝选择、转场可用性与混合 | 7 | 现成组件 |
| `timeline-text-overlay` | 字幕编辑、排版与叠图 | 7 | 已有方案对照 |
| `timeline-media-read` | 素材元数据、波形和源区间引用 | 1 | 已有方案对照 |
| `timeline-playback-clock` | 播放时钟、分割续播与视频同步 | 4 | 现成组件 |
| `preview-audio` | 片段增益、淡变、配乐与音频输出 | 3 | 现成组件 |
| `preview-media-stage` | 画面取景、预览舞台、媒体层与帧快照 | 13 | 现成组件 |
| `preview-editor-panels` | 预览布局、控制条及属性面板 | 8 | 现成组件 |
| `export-job-lifecycle` | 导出任务、订阅、进度、取消与结果核验 | 8 | 已有方案对照 |
| `export-render-manifest` | 渲染清单、审计、输出档位与后端规划 | 6 | 已有方案对照 |
| `export-input-probe` | 本地输入、临时文件、路径与媒体探测 | 5 | 已有方案对照 |
| `export-encode-pipeline` | 画面合成、命令生成、转码与进度解析 | 6 | 已有方案对照 |

原有 `timeline-pointer-session` 同时覆盖画布手势，保持原样。`timelineGesture.ts` 在本次按时间轴写入复查，只计一次。复查按能力分组，`fix-churn` 会把同组文件的修补一起统计。

## 逐文件判定

| 文件 | 领域依据或复查组 |
| --- | --- |
| `electron/capabilityCore/timelineTransportAdapters.ts` | 领域 · 将 Pi 时间轴读写绑定到 Nomi 项目、审批凭据和提案回执 |
| `electron/export/ensureExecutable.ts` | 复查 · `export-input-probe` |
| `electron/export/exportAssetProbe.ts` | 复查 · `export-input-probe` |
| `electron/export/exportAuditManifest.ts` | 复查 · `export-render-manifest` |
| `electron/export/exportJobIpc.ts` | 复查 · `export-job-lifecycle` |
| `electron/export/exportJobManager.ts` | 复查 · `export-job-lifecycle` |
| `electron/export/exportJobStore.ts` | 复查 · `export-job-lifecycle` |
| `electron/export/exportJobs.ts` | 复查 · `export-job-lifecycle` |
| `electron/export/exportManifest.ts` | 复查 · `export-render-manifest` |
| `electron/export/exportPaths.ts` | 复查 · `export-input-probe` |
| `electron/export/exportPlanner.ts` | 复查 · `export-render-manifest` |
| `electron/export/exportTempInput.ts` | 复查 · `export-input-probe` |
| `electron/export/exportTypes.ts` | 复查 · `export-render-manifest` |
| `electron/export/ffmpegCommandBuilder.ts` | 复查 · `export-encode-pipeline` |
| `electron/export/ffmpegFiltergraph.ts` | 复查 · `export-encode-pipeline` |
| `electron/export/ffmpegGraphPrimitives.ts` | 复查 · `export-encode-pipeline` |
| `electron/export/ffmpegProgress.ts` | 复查 · `export-encode-pipeline` |
| `electron/export/ffmpegRunner.ts` | 复查 · `export-encode-pipeline` |
| `electron/export/ffmpegTextOverlayGraph.ts` | 复查 · `timeline-text-overlay` |
| `electron/export/mediaProbe.ts` | 复查 · `export-input-probe` |
| `src/workbench/timeline/TimelineClip.tsx` | 复查 · `timeline-track-controls` |
| `src/workbench/timeline/TimelineContextMenu.tsx` | 复查 · `timeline-track-controls` |
| `src/workbench/timeline/TimelineGenerationFeedback.tsx` | 领域 · 已采纳片段按画布节点展示再生成进度，保留原剪辑位置 |
| `src/workbench/timeline/TimelineMiniPreview.tsx` | 复查 · `timeline-track-controls` |
| `src/workbench/timeline/TimelinePanel.tsx` | 复查 · `timeline-track-controls` |
| `src/workbench/timeline/TimelineResizeHandle.tsx` | 复查 · `timeline-track-controls` |
| `src/workbench/timeline/TimelineSeamHandle.tsx` | 复查 · `timeline-track-controls` |
| `src/workbench/timeline/TimelineSecondaryAddRow.tsx` | 复查 · `timeline-track-controls` |
| `src/workbench/timeline/TimelineShortcutsDialog.tsx` | 复查 · `timeline-track-controls` |
| `src/workbench/timeline/TimelineTextTrack.tsx` | 复查 · `timeline-track-controls` |
| `src/workbench/timeline/TimelineTrack.tsx` | 复查 · `timeline-track-controls` |
| `src/workbench/timeline/TimelineTransitionMarker.tsx` | 复查 · `timeline-transitions` |
| `src/workbench/timeline/TimelineTransitionPicker.tsx` | 复查 · `timeline-transitions` |
| `src/workbench/timeline/addAssetToTimeline.ts` | 领域 · 素材采纳绑定动作签发的项目，区分画布与导入来源并记录采纳 |
| `src/workbench/timeline/addNodeToTimelineEnd.ts` | 领域 · 从指定生成节点向片尾采纳并反馈采纳回执 |
| `src/workbench/timeline/agent/TimelinePlanPreviewLayer.tsx` | 领域 · 在正式轨道上只读叠加尚未批准的 Agent 提案 |
| `src/workbench/timeline/agent/exportToolCall.ts` | 领域 · 将绑定项目与时间轴修订号的 Agent 导出指令映射为任务及核验回执 |
| `src/workbench/timeline/agent/mediaToolCall.ts` | 复查 · `timeline-media-read` |
| `src/workbench/timeline/agent/phase4CapabilityTargets.ts` | 领域 · 为绑定项目的 Agent 导出写入核对提案回执，避免重复执行 |
| `src/workbench/timeline/agent/timelineCapabilityTarget.ts` | 领域 · 以时间轴修订号和审批回执校验 Agent 提案，再经采纳端口提交 |
| `src/workbench/timeline/agent/timelineFrameRead.ts` | 领域 · 按项目、修订号和播放源核对 Agent 预览帧，拒绝返回过期画面 |
| `src/workbench/timeline/agent/timelinePlanPreview.ts` | 领域 · 以审批所用的试执行结果投影 Agent 计划影响的片段区间 |
| `src/workbench/timeline/agent/timelinePlanSummary.ts` | 领域 · 将 Agent 编辑提案转成按片段名和秒数逐项核对的审批摘要 |
| `src/workbench/timeline/buildClipFromAssetRef.ts` | 领域 · 采纳素材库条目时用 asset: 身份映射到片段来源，区分生成节点 |
| `src/workbench/timeline/buildGenerationNodeTimelineClip.ts` | 领域 · 按画布节点和指定产物版本构造采纳片段并对齐产物实长 |
| `src/workbench/timeline/clipAudio.ts` | 复查 · `preview-audio` |
| `src/workbench/timeline/clipFraming.ts` | 复查 · `preview-media-stage` |
| `src/workbench/timeline/composition.ts` | 领域 · 调和手动设置、分镜和首个采纳画面的画幅优先权，撤销不能覆盖分镜决定 |
| `src/workbench/timeline/framingTarget.ts` | 复查 · `preview-media-stage` |
| `src/workbench/timeline/kernel/timelineKernel.ts` | 复查 · `timeline-edit-operations` |
| `src/workbench/timeline/openTransitionPicker.ts` | 复查 · `timeline-transitions` |
| `src/workbench/timeline/overlayTransform.ts` | 复查 · `preview-media-stage` |
| `src/workbench/timeline/pulseSnap.ts` | 复查 · `timeline-snapping` |
| `src/workbench/timeline/snapping/index.ts` | 复查 · `timeline-snapping` |
| `src/workbench/timeline/snapping/resolveSnap.ts` | 复查 · `timeline-snapping` |
| `src/workbench/timeline/snapping/snapPoints.ts` | 复查 · `timeline-snapping` |
| `src/workbench/timeline/snapping/snapTypes.ts` | 复查 · `timeline-snapping` |
| `src/workbench/timeline/textFonts.ts` | 复查 · `timeline-text-overlay` |
| `src/workbench/timeline/textLayout.ts` | 复查 · `timeline-text-overlay` |
| `src/workbench/timeline/textOverlayCanvas.ts` | 复查 · `timeline-text-overlay` |
| `src/workbench/timeline/timelineClipPreview.ts` | 复查 · `preview-media-stage` |
| `src/workbench/timeline/timelineClipWritesSlice.ts` | 复查 · `timeline-gesture-review` |
| `src/workbench/timeline/timelineDragPayload.ts` | 领域 · 画布采纳拖放协议携带节点和产物版本，区分已有片段的移动 |
| `src/workbench/timeline/timelineDropFeedback.ts` | 复查 · `timeline-snapping` |
| `src/workbench/timeline/timelineEdit.ts` | 复查 · `timeline-edit-operations` |
| `src/workbench/timeline/timelineGesture.ts` | 复查 · `timeline-gesture-review` |
| `src/workbench/timeline/timelineMath.ts` | 复查 · `timeline-edit-operations` |
| `src/workbench/timeline/timelinePanelBounds.ts` | 复查 · `timeline-track-controls` |
| `src/workbench/timeline/timelinePlacement.ts` | 复查 · `timeline-edit-operations` |
| `src/workbench/timeline/timelinePlaybackUrl.ts` | 领域 · 以来源节点的当前及历史产物核对片段，回放采纳的版本 |
| `src/workbench/timeline/timelineShortcuts.ts` | 复查 · `timeline-track-controls` |
| `src/workbench/timeline/timelineTextEdit.ts` | 复查 · `timeline-text-overlay` |
| `src/workbench/timeline/timelineTimecode.ts` | 复查 · `timeline-edit-operations` |
| `src/workbench/timeline/timelineTransition.ts` | 复查 · `timeline-transitions` |
| `src/workbench/timeline/timelineTypes.ts` | 领域 · 硬切必须显式记录，Agent 不得将缺失转场当成创作者的剪辑决定 |
| `src/workbench/timeline/timelineVisualFeedback.ts` | 复查 · `timeline-transitions` |
| `src/workbench/timeline/useTimelinePlaybackClock.ts` | 复查 · `timeline-playback-clock` |
| `src/workbench/player/timelinePlayback.ts` | 复查 · `timeline-playback-clock` |
| `src/workbench/preview/EditingLayoutMenu.tsx` | 复查 · `preview-editor-panels` |
| `src/workbench/preview/OverlaySelectionBox.tsx` | 复查 · `preview-media-stage` |
| `src/workbench/preview/PanelRail.tsx` | 复查 · `preview-editor-panels` |
| `src/workbench/preview/PreviewControlBar.tsx` | 复查 · `preview-editor-panels` |
| `src/workbench/preview/PreviewMediaHost.tsx` | 复查 · `preview-media-stage` |
| `src/workbench/preview/PreviewSourcePanel.tsx` | 领域 · 把分镜编号的画布产物接到拖入或点击追加的采纳入口 |
| `src/workbench/preview/PreviewVideoStage.tsx` | 复查 · `preview-media-stage` |
| `src/workbench/preview/PreviewWorkspace.tsx` | 复查 · `preview-editor-panels` |
| `src/workbench/preview/TimelinePreview.tsx` | 复查 · `preview-media-stage` |
| `src/workbench/preview/TimelineTransitionLayer.tsx` | 复查 · `timeline-transitions` |
| `src/workbench/preview/canvasShotSources.ts` | 领域 · 按画布镜头身份及出片结果选择可采纳镜头，复用分镜标号 |
| `src/workbench/preview/editingPanelLayoutSlice.ts` | 复查 · `preview-editor-panels` |
| `src/workbench/preview/inspector/ClipTransitionFields.tsx` | 复查 · `timeline-transitions` |
| `src/workbench/preview/inspector/PreviewInspector.tsx` | 复查 · `preview-editor-panels` |
| `src/workbench/preview/inspector/TextClipFields.tsx` | 复查 · `timeline-text-overlay` |
| `src/workbench/preview/panelLayout.ts` | 复查 · `preview-editor-panels` |
| `src/workbench/preview/previewAspectRatios.ts` | 复查 · `preview-media-stage` |
| `src/workbench/preview/previewAudioOutput.ts` | 复查 · `preview-audio` |
| `src/workbench/preview/previewControlTokens.ts` | 复查 · `preview-editor-panels` |
| `src/workbench/preview/previewExportFeedback.ts` | 复查 · `export-job-lifecycle` |
| `src/workbench/preview/previewExportRequest.ts` | 复查 · `export-job-lifecycle` |
| `src/workbench/preview/previewMediaFraming.ts` | 复查 · `preview-media-stage` |
| `src/workbench/preview/previewMediaSync.ts` | 复查 · `timeline-playback-clock` |
| `src/workbench/preview/previewStageLayout.ts` | 复查 · `preview-media-stage` |
| `src/workbench/preview/previewStageSnapshot.ts` | 复查 · `preview-media-stage` |
| `src/workbench/preview/previewVideoStagePlan.ts` | 复查 · `preview-media-stage` |
| `src/workbench/preview/timelineSubtitleTransitionContract.ts` | 领域 · 按片段来源还原镜头并验收成片的连续镜头、字幕和显式转场 |
| `src/workbench/preview/usePreviewBgmPlayback.ts` | 复查 · `preview-audio` |
| `src/workbench/preview/usePreviewVideoPlayheadSync.ts` | 复查 · `timeline-playback-clock` |
| `src/workbench/export/exportApi.ts` | 复查 · `export-job-lifecycle` |
| `src/workbench/export/exportCopy.ts` | 复查 · `export-job-lifecycle` |
| `src/workbench/export/exportTypes.ts` | 复查 · `export-render-manifest` |
| `src/workbench/export/renderManifest.ts` | 复查 · `export-render-manifest` |
| `src/workbench/export/textOverlayPng.ts` | 复查 · `timeline-text-overlay` |
| `src/workbench/export/timelineWebmExport.ts` | 复查 · `export-encode-pipeline` |

## 其余 69 处

在每个实际目录内拆分。非测试代码文件不超过八个时仅列精确文件，较大目录合并已有的同概念文件，其余逐文件列出。通用区、既有排除项和已登记的通用文件不补领域豁免。移除两个已无源码匹配的旧词干 `electron/capabilityCore/spendDecision*` 和 `electron/capabilityCore/policySpend*`。旧项目数据、运行时代码和既有自写条目均不迁移。
