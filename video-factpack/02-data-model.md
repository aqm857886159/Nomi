# 02-data-model.md — 数据模型与多份表示盘点

> **分析基线**　`4ba46d4430dedd40bd2470f52c8f6540f11cd138`  
> **分析范围**　主编辑时间轴、分镜与画布送入、项目持久化、预览、导出、Agent / MCP、相关独立时间轴。  
> **验证方式**　读取指定提交的源码、追踪生产调用关系、抽取该提交的纯函数进行内存对照。未修改任何文件，未启动 Electron，未执行真实媒体编码。  
> **证据等级**　「源码确认」表示有直接实现依据。「内存实证」表示已用该提交的函数运行构造输入。「风险」表示代码允许出现该结果，尚未确认真实用户项目发生过该结果。

---

## 0. 核心结论

| 问题 | 核实结果 |
|---|---|
| 主时间轴的编辑真源在哪里？ | Renderer 进程的 Zustand `useWorkbenchStore.timeline`，类型为 `TimelineState`。 |
| 主时间轴有几条轨？ | 固定三条媒体轨，分别为 `image`、`video`、`audio`。另有独立的 `textClips[]` 和 `transitions[]`。 |
| 成片画幅存在哪里？ | `useWorkbenchStore.previewAspect`，与 `timeline` 平级。`TimelineState` 自身没有项目画幅。 |
| 是否有 `aspectLocked`？ | 没有。`previewAspect.source === 'manual'` 承担手动选择后的保留语义。 |
| 是否有 `timelineContentRevision`？ | 没有该存储字段。内容版本由 `timelineRevision(timeline)` 即时计算。 |
| 分镜 16:9 是否决定成片 16:9？ | **不能保证。** 分镜画幅进入生成参数，排片时没有传递分镜画幅。成片画幅可能由首个实际视觉素材决定。 |
| Agent 能否通过 `nomi_timeline_edit` 增加视频？ | 不能直接新增媒体。排入分镜走画布写能力，时间轴编辑能力负责已有媒体的编辑及文字增删。 |
| 预览与导出是否直接读取同一份数据？ | 都从主时间轴出发，随后分别生成 DOM 播放状态、Renderer 导出请求、Canvas 帧、主进程执行清单及 FFmpeg 图等表示。 |
| 画布 ClipNode 是否共享主时间轴？ | 共享部分类型、编辑函数、播放时钟和导出能力，拥有独立的节点内持久化数据和混合单轨投影。 |
| 3D 导演台是否共享主时间轴？ | 独立工程、独立 Store、独立时间语义和轨道模型。 |

**最重要的发现是，当前系统中不存在一个同时持有剪辑内容、成片画幅、播放状态、导出规格和版本身份的统一对象。**

其中，W1-E 最直接关联的是 `StoryboardPlan.aspectRatio`、`TimelineClip.sourceAspectRatio`、`WorkbenchState.previewAspect` 三个不同的字段，以及它们之间缺失的画幅传递关系。

---

## 1. 主编辑时间轴数据结构

### 1.1 根对象与 Store 边界

核心定义位于：

- `src/workbench/timeline/timelineTypes.ts#TimelineState`
- `src/workbench/workbenchStore.ts#WorkbenchState`
- `src/workbench/workbenchStore.ts#useWorkbenchStore`
- `src/workbench/workbenchStoreLifetime.ts#workbenchStoreLifetime`

`TimelineState` 的实际结构如下。

```ts
type TimelineState = {
  version: 1
  fps: number
  scale: number
  playheadFrame: number
  tracks: TimelineTrack[]
  textClips: TimelineTextClip[]
  transitions?: TimelineTransition[]
}
```

与时间轴相关的 Store 字段分散在根对象及其平级状态中。

| 字段 | 存放位置 | 语义与默认值 | 持久化 |
|---|---|---|---|
| `version` | `timeline` | 固定 `1` | 是 |
| `fps` | `timeline` | 默认 30，允许导入其他正有限数值 | 是 |
| `scale` | `timeline` | 编辑时间轴缩放，默认 1 | 经过 `persistedTimelineScale` 投影 |
| `playheadFrame` | `timeline` | 快照中的播放头，默认 0 | 保存时被实时播放头覆盖 |
| `tracks` | `timeline` | 固定三条媒体轨 | 是 |
| `textClips` | `timeline` | 字幕与标题数组，默认 `[]` | 是 |
| `transitions` | `timeline` | 转场边数组，可缺省 | 是 |
| `timelinePlayheadFrame` | Store 平级 | 实时播放头 | 合并至 `timeline.playheadFrame` |
| `timelinePlayheadSeekEpoch` | Store 平级 | 显式寻道代际号，初始 0 | 否，窗口生命周期 |
| `persistedTimelineScale` | Store 平级 | 用户确认的缩放值 | 合并至 `timeline.scale` |
| `previewAspect` | Store 平级 | `{ratio, source}` 或 `undefined` | 是，独立字段 |
| `timelinePlaying` | Store 平级 | 当前播放状态 | 否 |
| `selectedTimelineClipIds` | Store 平级 | 媒体片段选区 | 否 |
| `selectedTextClipId` | Store 平级 | 文字选区 | 否 |
| `timelineHistory` | Store 平级 | 时间轴撤销及重做记录 | 否 |
| `detachedTimelineClips` | Store 平级 | 随画布节点删除而摘下的片段 | 否 |
| `editingPanelLayout` | 布局 Slice | 剪辑工作区面板布局 | 是 |
| `timelinePanelCollapsed`、`timelinePanelHeight` | Store 平级 | 时间轴面板窗口状态 | 否 |
| `timelineSnapEnabled` | Store 平级 | 吸附开关 | 否 |
| `exportResolution`、`exportQuality` | Store 平级 | 导出档位与质量 | 否，窗口生命周期 |
| `persistRevision` | Store 平级 | 触发保存的变更计数 | 否，进程生命周期 |

默认值和清洗逻辑：

- `src/workbench/timeline/timelineMath.ts#createDefaultTimeline`
- `src/workbench/timeline/timelineMath.ts#normalizeTimeline`
- `src/workbench/timeline/timelineMath.ts#normalizeFps`
- `src/workbench/workbenchStore.ts#projectTimeline`

`normalizeTimeline` 会将根版本重建为 1，非法 FPS 回退 30，缩放至少为 0.1，播放头转换为非负整数。

**该提交的主时间轴没有以下字段：**

```text
aspectRatio
previewAspectRatio
aspectLocked
contentRevision
timelineContentRevision
durationFrames
```

其中 `previewAspectRatio` 可以在局部变量名中出现，实际项目状态字段为 `previewAspect`。

### 1.2 三种容易混淆的版本号

| 版本 | 定义与生成位置 | 实际用途 |
|---|---|---|
| 时间轴内容版本 | `src/workbench/timeline/kernel/timelineKernel.ts#timelineRevision` | Agent 编辑前置条件、采纳提案、编辑后校验 |
| Store 保存计数 | `src/workbench/workbenchStore.ts#useWorkbenchStore` | 自动保存订阅 |
| 项目磁盘版本 | `src/workbench/project/projectRecordSchema.ts#WorkbenchProjectSummary`、`electron/workspace/workspaceRepository.ts#saveWorkspaceProject` | 持久化记录的版本控制 |

时间轴内容版本计算链：

```text
TimelineState
  → normalizeKernelTimeline
  → timelineContentOf
  → stableJson
  → 32 位哈希
  → 8 位十六进制字符串
```

精确锚点：

- `src/workbench/timeline/kernel/timelineKernel.ts#normalizeKernelTimeline`
- `src/workbench/timeline/kernel/timelineKernel.ts#timelineContentOf`
- `src/workbench/timeline/kernel/timelineKernel.ts#timelineRevision`
- `src/workbench/adoption/adoptionProposalKey.ts#timelineRevisionOf`

`timelineContentOf` 显式剔除根级 `scale` 和 `playheadFrame`。轨道、片段、URL、源窗口、文字、取景、音频、转场都参与内容版本计算。

`previewAspect` 位于 `TimelineState` 外部，因此也不会进入内容版本。

**内存实证：** 同一时间轴仅改变播放头和缩放，计算前后的版本均为 `2112c36c`。

这意味着仅修改项目画幅，也不会使基于该时间轴内容版本的 Agent 计划自动过期。

### 1.3 播放头实际存在两份数值

锚点：

- `src/workbench/workbenchStore.ts#snapshotTimelineWithPlayhead`
- `src/workbench/workbenchStore.ts#recordTimelineChange`
- `src/workbench/workbenchStore.ts#travelTimeline`
- `src/workbench/workbenchStore.ts#useWorkbenchStore.setTimelinePlayhead`
- `src/workbench/adoption/adoptionStorePorts.ts#readWorkbenchTimeline`
- `src/workbench/adoption/adoptionStorePorts.ts#readWorkbenchTimelineSnapshot`

运行时分工如下。

| 操作 | `timelinePlayheadFrame` | `timeline.playheadFrame` | `timelinePlayheadSeekEpoch` |
|---|---|---|---|
| 正常播放推进 | 更新 | 不要求同步 | 不增加 |
| 手动跳转到不同帧 | 更新 | 不要求同步 | 增加 |
| 设置同一帧 | 不变 | 不变 | 不增加 |
| 常规历史记录 | 使用实时值 | 构造快照时合并 | 通常不变 |
| Undo / Redo | 从历史恢复 | 从历史恢复 | 增加 |
| `setTimeline` | 从输入重建 | 从输入重建 | 增加 |
| 项目保存 | 读取实时值 | 写盘时覆盖 | 不保存 |

`readWorkbenchTimeline()` 返回原始 `state.timeline`，而 `readWorkbenchTimelineSnapshot()` 会合并实时播放头。

只读原始 `TimelineState` 的调用方可能看到旧播放头。该差异直接影响吸附、提案预览、历史快照以及项目保存时的状态理解。

### 1.4 成片画幅

定义：

- `src/workbench/preview/previewAspectRatios.ts#PreviewAspect`
- `src/workbench/preview/previewAspectRatios.ts#PREVIEW_RATIOS`
- `src/workbench/preview/previewAspectRatios.ts#selectPreviewAspectRatio`
- `src/workbench/preview/previewAspectRatios.ts#matchFirstVisualAspect`

```ts
type PreviewAspect = {
  ratio: PreviewAspectRatio
  source: 'auto' | 'manual'
}
```

当前支持七档。

| ratio | 宽高比 |
|---|---:|
| `16:9` | 1.7778 |
| `9:16` | 0.5625 |
| `1:1` | 1 |
| `4:5` | 0.8 |
| `3:4` | 0.75 |
| `4:3` | 1.3333 |
| `21:9` | 2.3333 |

`previewAspect` 缺省时，`selectPreviewAspectRatio` 返回 `PREVIEW_RATIOS[0].value`，即 **16:9**。

手动选择画幅的实际写入路径：

```text
PreviewInspector
  → setPreviewAspectRatio(ratio)
  → previewAspect = { ratio, source: 'manual' }
  → persistRevision + 1
```

锚点：

- `src/workbench/preview/inspector/PreviewInspector.tsx#PreviewInspector`
- `src/workbench/workbenchStore.ts#useWorkbenchStore.setPreviewAspectRatio`

`manual` 会阻止后续首素材自动匹配。代码中没有独立的锁定布尔字段。

### 1.5 轨道

定义：

- `src/workbench/timeline/timelineTypes.ts#TimelineTrack`
- `src/workbench/timeline/timelineTypes.ts#TimelineTrackType`
- `src/workbench/timeline/timelineTypes.ts#TIMELINE_TRACK_DEFINITIONS`
- `src/workbench/timeline/timelineTypes.ts#getTrackTypeForClipType`

```ts
type TimelineTrack = {
  id: string
  type: 'image' | 'video' | 'audio'
  label: string
  clips: TimelineClip[]
}
```

固定轨道如下。

| ID | type | 内容 | 合成语义 |
|---|---|---|---|
| `imageTrack` | `image` | 图片片段 | 图片底层 |
| `videoTrack` | `video` | 视频片段，可携带原声 | 位于图片层上方 |
| `audioTrack` | `audio` | 独立音频、配乐 | 与视频原声混合 |
| 无独立 track ID | `textClips[]` | 字幕、标题 | 视觉媒体上方 |

源码确认：

- 没有 `overlay` 类型媒体轨。
- 没有第二条视频轨。
- 没有独立 `bgm`、`voiceover`、`sfx` 轨道类型。
- 没有轨道自身的 `muted`、`gain`、`locked`、`hidden` 字段。
- 不同媒体轨可以发生时间重叠。
- 常规编辑和采纳逻辑会限制同轨重叠。

`src/workbench/timeline/timelineMath.ts#normalizeTimeline` 每次根据固定定义重建三条轨道。对每个定义只寻找第一条 ID 或 type 匹配的持久化轨道，再过滤类型不符合的片段。

因此，仅在 JSON 中增加第二条视频轨，无法经过当前主时间轴的载入过程完整保留。

### 1.6 媒体片段

定义：

`src/workbench/timeline/timelineTypes.ts#TimelineClip`

```ts
type TimelineClip = {
  id: string
  type: 'image' | 'video' | 'audio'
  sourceNodeId: string
  label: string

  startFrame: number
  endFrame: number
  frameCount: number
  offsetStartFrame: number
  offsetEndFrame: number

  text?: string
  url?: string
  thumbnailUrl?: string
  sourceAspectRatio?: number

  audio?: TimelineClipAudio
  framing?: ClipFraming
}
```

#### 时间与源窗口

| 业务概念 | 实际表示 |
|---|---|
| 时间轴入点 | `startFrame` |
| 时间轴出点 | `endFrame`，右边界不包含 |
| 可见时长 | `endFrame - startFrame` |
| 素材全长 | 视频和音频使用 `frameCount` |
| 静帧时长 | 图片使用 `frameCount` |
| 源素材入点 | `offsetStartFrame` |
| 源素材出点 | `frameCount - offsetEndFrame` |
| 左侧已裁掉长度 | `offsetStartFrame` |
| 右侧已裁掉长度 | `offsetEndFrame` |
| 可恢复的源素材手柄 | 由两端 offset 和素材全长推导 |
| 原素材宽高比 | `sourceAspectRatio` |
| 画布来源 | `sourceNodeId` |
| 素材库来源 | `sourceNodeId = asset:${asset.id}` |
| 导出资产 ID | 导出阶段另行计算 |

不存在直接存储的 `in`、`out`、`sourceIn`、`sourceOut`、`duration`、`assetId`、`trim`、`handles`。

正常时间关系为：

```text
timelineRange = [startFrame, endFrame)

visibleFrames = endFrame - startFrame

sourceWindow = [
    offsetStartFrame,
    frameCount - offsetEndFrame
)

videoMediaSeconds =
    (offsetStartFrame + max(0, playheadFrame - startFrame))
    / max(1, fps)
```

锚点：

- `src/workbench/timeline/timelineEdit.ts#clipVisibleFrames`
- `src/workbench/timeline/timelineEdit.ts#resizeClipEdge`
- `src/workbench/timeline/timelineEdit.ts#splitClipAtFrame`
- `src/workbench/timeline/timelineVisualFeedback.ts#resolveTimelineSourceWindow`
- `src/workbench/player/timelinePlayback.ts#resolveVideoClipMediaTimeSeconds`

`resolveTimelineSourceWindow` 对图片显示完整源窗口。对视频、音频会额外夹取边界，保证反馈层中的窗口至少有一帧。

**注意：** `normalizeClip` 会分别清洗以上多个时间字段，但没有通过一个唯一公式全面重建它们。现有 UI 与 Agent 对这些字段的维护规则存在差异，详见第 5 节。

#### 全片时长

`src/workbench/timeline/timelineMath.ts#computeTimelineDuration`

遍历全部媒体轨与 `textClips`，取最大的 `endFrame`，空轴返回 0。

因此，配乐尾巴或超出视觉内容的字幕都能延长普通时间轴的总时长。

### 1.7 媒体取景与变换

定义：

- `src/workbench/timeline/clipFraming.ts#ClipFraming`
- `src/workbench/timeline/clipFraming.ts#DEFAULT_CLIP_FRAMING`
- `src/workbench/timeline/clipFraming.ts#resolveClipFraming`
- `src/workbench/timeline/clipFraming.ts#computeFramedRect`
- `electron/shared/agentCapabilities/timelineVisuals.ts#framingSchema`

```ts
type ClipFraming = {
  fit: 'contain' | 'cover'
  scale: number
  offsetX: number
  offsetY: number
}
```

| 字段 | 默认值 | 语义 |
|---|---:|---|
| `fit` | `contain` | 适应或填充 |
| `scale` | 1 | 缩放范围 0.25–4 |
| `offsetX` | 0 | 相对画框宽度的平移比例 |
| `offsetY` | 0 | 相对画框高度的平移比例 |

`contain` 使用较小的宽高缩放因子，`cover` 使用较大的因子，再应用 `scale` 和相对偏移。

写入侧：

- `src/workbench/timeline/timelineClipWritesSlice.ts#createTimelineClipWritesSlice`
- `src/workbench/timeline/timelineEdit.ts#setClipFraming`

预览侧：

- `src/workbench/preview/previewMediaFraming.ts#framingToMediaStyle`
- `src/workbench/preview/previewMediaFraming.ts#mediaFitClass`
- `src/workbench/preview/previewMediaFraming.ts#framingOffsetFromDrag`

导出侧：

- `src/workbench/export/renderManifest.ts#buildClip`

非默认取景在导出清单中改名为 `transform`。

媒体片段没有 `overlayTransform` 字段。当前媒体取景模型也没有旋转、关键帧、不透明度等字段。

### 1.8 音频

定义：

- `src/workbench/timeline/timelineTypes.ts#TimelineClipAudio`
- `src/workbench/timeline/clipAudio.ts#resolveClipAudio`
- `src/workbench/timeline/clipAudio.ts#clipAudioGainAtFrame`

```ts
type TimelineClipAudio = {
  gainDb?: number
  muted?: boolean
  fadeInFrames?: number
  fadeOutFrames?: number
}
```

| 字段 | 默认 | 约束 |
|---|---:|---|
| `gainDb` | 0 | -60 至 0 dB |
| `muted` | false | 片段级静音 |
| `fadeInFrames` | 0 | 非负，最多为片段可见时长 |
| `fadeOutFrames` | 0 | 非负，最多为扣除淡入后的剩余时长 |

增益按 `10^(gainDb/20)` 转换，淡入淡出按帧计算线性系数。

#### 两种音频来源

| 来源 | 存储 | 预览 | 导出 |
|---|---|---|---|
| 视频原声 | `videoTrack.clips[].audio` | `TimelinePreview` 中的视频元素及同步逻辑 | FFmpeg 探测视频音流并参与混音 |
| BGM / 独立音频 | `audioTrack.clips[].audio` | `usePreviewBgmPlayback` | 独立音频输入参与混音 |

关联锚点：

- `src/workbench/preview/TimelinePreview.tsx#TimelinePreview`
- `src/workbench/preview/usePreviewBgmPlayback.ts#usePreviewBgmPlayback`
- `src/workbench/timeline/clipAudio.ts#resolvePreviewMediaVolume`
- `src/workbench/timeline/timelineClipWritesSlice.ts#createTimelineClipWritesSlice`
- `electron/export/ffmpegFiltergraph.ts#buildAudioGraph`
- `electron/export/ffmpegFiltergraph.ts#clipAudioProcessingFilters`

**轨道静音的实际语义**见 `src/workbench/workbenchStore.ts#useWorkbenchStore.setTimelineTrackMuted`。

该操作遍历目标轨当前所有片段，分别设置 `clip.audio.muted`。图片轨和空轨直接忽略。

所以轨道静音没有形成一个持续生效的轨道属性，随后新增的片段不会天然继承此前的静音操作。

视频预览中的总音量、总静音还存在组件局部状态，这部分不进入成片内容模型。

### 1.9 转场

定义：

`src/workbench/timeline/timelineTypes.ts#TimelineTransition`

```ts
type TimelineTransition = {
  fromClipId: string
  toClipId: string
  type: 'cut' | 'dissolve' | 'fade' | 'match_cut' | 'whip_pan'
  durationFrames?: number
}
```

转场存放在 **`timeline.transitions[]` 根级独立数组**。

- 没有独立转场 ID。
- 没有持久化的 seam 实体。
- 没有转场自身的 `trackId`、`startFrame`、`endFrame`。
- 利用 `fromClipId`、`toClipId` 定位两个片段。
- 接缝位置、所属轨道、实际起止帧由片段推导。

写入与 UI：

- `src/workbench/workbenchStore.ts#useWorkbenchStore.setTimelineTransition`
- `src/workbench/workbenchStore.ts#useWorkbenchStore.removeTimelineTransition`
- `src/workbench/timeline/TimelineSeamHandle.tsx#TimelineSeamHandle`
- `src/workbench/timeline/TimelineTransitionPicker.tsx#TYPES`
- `src/workbench/timeline/timelineTransition.ts#collectApplicableSeams`

#### 声明能力与执行能力

| type | 可存储 | 选择器包含 | 预览实际效果 | FFmpeg 实际效果 |
|---|---|---|---|---|
| `cut` | 是 | 是 | 硬切 | 硬切 |
| `dissolve` | 是 | 是 | 叠化 | 叠化 |
| `fade` | 是 | 是 | 经黑场淡入淡出 | 经黑场淡入淡出 |
| `match_cut` | 是 | 是 | 硬切 | 忽略效果并产生警告 |
| `whip_pan` | 是 | 是 | 硬切 | 忽略效果并产生警告 |

源码依据：

- `src/workbench/timeline/timelineTransition.ts#collectRenderableTransitionEdges`
- `src/workbench/timeline/timelineTransition.ts#resolveTimelineTransitionsAtFrame`
- `src/workbench/timeline/timelineTransition.ts#resolveOpacities`
- `src/workbench/timeline/timelineVisualFeedback.ts#resolveTimelineTransitionFeedback`
- `electron/export/ffmpegFiltergraph.ts#collectVisualTransitionGroups`

可渲染转场需要同时满足：

1. 类型为 `dissolve` 或 `fade`。
2. 两端均为视觉媒体。
3. 两端位于同一条轨道。
4. 前片 `endFrame` 等于后片 `startFrame`。
5. 持续帧数为正整数且严格短于两侧较短片段。
6. 同一个片段不能重复承担互相冲突的入边或出边。

缺省时长：

```text
min(15, floor(min(前片时长, 后片时长) / 2))
```

转场区间从后片起点开始。前片末帧参与合成，后片从自身起点继续播放。

显式 `cut` 是有意义的创作元数据。普通硬切接缝和显式声明的 `cut` 在制作流程验收中存在差别。

### 1.10 字幕与文字片段

定义：

`src/workbench/timeline/timelineTypes.ts#TimelineTextClip`

```ts
type TimelineTextClip = {
  id: string
  sourceNodeId?: string
  text: string
  style: 'caption' | 'title'
  startFrame: number
  endFrame: number
  position?: { x: number; y: number }
  scale?: number
  rotation?: number
  fontFamily?: string
}
```

文字位于 `timeline.textClips[]`，独立于三个媒体轨。

| 属性 | 实际能力 |
|---|---|
| 样式 | `caption`、`title` |
| 来源 | 可选 `sourceNodeId`，分镜生成字幕会填写 |
| 时间 | `[startFrame, endFrame)` |
| 位置 | 归一化中心坐标 `x/y`，0–1 |
| 缩放 | 0.2–5 |
| 旋转 | 类型存在，载入可以保留，目前预览和 Canvas 绘制未实际应用 |
| 字体 | `default`、`songti`、`kaiti`、`yuanti`、`serif-en` |
| 字号 | 由样式、画框宽度和缩放共同计算 |
| 折行 | 运行时排版 |
| 背景 | 由样式预设和渲染实现决定 |
| 颜色、描边、阴影、字间距 | 没有逐文字片段的独立模型字段 |

布局锚点：

- `src/workbench/timeline/overlayTransform.ts#OverlayTransform`
- `src/workbench/timeline/textLayout.ts#getTextLayoutSpec`
- `src/workbench/timeline/textLayout.ts#resolveOverlayTransform`
- `src/workbench/timeline/textLayout.ts#resolveTextBox`
- `src/workbench/timeline/textLayout.ts#wrapTextToWidth`
- `src/workbench/timeline/textFonts.ts#resolveFontStack`
- `electron/shared/agentCapabilities/timelineVisuals.ts#TEXT_FONT_IDS`

预设参数如下。

| 属性 | caption | title |
|---|---:|---:|
| 默认中心 | `(0.5, 0.86)` | `(0.5, 0.5)` |
| 字号占画框宽度 | 0.04 | 0.062 |
| 最大宽度比例 | 0.82 | 0.86 |
| 字重 | 600 | 600 |
| 行高 | 1.3 | 1.2 |
| 背景 | 有 | 有 |

字号最低 11px，文字框最大宽度上限为画框宽度的 96%。

#### 预览与导出的文字排版

| 路径 | 实现 |
|---|---|
| DOM 预览 | `src/workbench/preview/TimelinePreview.tsx#TimelinePreview` |
| Canvas 绘制 | `src/workbench/timeline/textOverlayCanvas.ts#drawTextBox` |
| 导出 PNG | `src/workbench/export/textOverlayPng.ts#renderTextOverlays` |

DOM 使用 `white-space: pre-wrap` 和 `word-break: break-word`。Canvas 使用 `wrapTextToWidth` 处理显式换行、按词断行与长词逐字拆分。

两者共享部分几何计算，但背景实现分别使用主题色混合及固定 RGBA 颜色。

手动新建文字使用 `src/workbench/timeline/timelineTextEdit.ts#addTextClip`，默认持续 3 秒，通过 `nearestLegalStart` 避免与已有文字片段重叠。

---

## 2. 三种时间轴的模型边界

### 2.1 对比

| 维度 | 主编辑时间轴 | 画布 ClipNode | 3D DirectorTimeline |
|---|---|---|---|
| 编辑真源 | `WorkbenchState.timeline` | `node.meta.clip` | `node.meta.directorProject` 与导演台 Store |
| 持久化对象 | `TimelineState` | `ClipNodeMeta` | `DirectorProject` |
| 时间单位 | 帧 | 秒与帧并存 | 秒，30fps 网格量化 |
| FPS | 项目时间轴字段 | 默认 30 | `DIRECTOR_FPS = 30` |
| 轨道 | 图片、视频、音频 | 单条混合视觉轨 | 对象、角色、相机及各类子轨 |
| 文字 | `textClips` | 投影为空数组 | 独立场景模型 |
| 画幅 | 项目 `previewAspect` | 导出调用固定 16:9 | `DirectorProject.exportRatio` |
| 撤销 | Workbench 时间轴历史 | 画布节点编辑历史 | Director 独立历史 |
| 输出 | 主成片 MP4 | 整段或分段视频结果 | 截图、视频等导演台产物 |
| 与主轴关系 | 真源 | 共享部分实现，独立数据 | 独立领域模型 |

### 2.2 画布 ClipNode

主要锚点：

- `src/workbench/generationCanvas/nodes/clipNodeModel.ts#ClipNodeMeta`
- `src/workbench/generationCanvas/nodes/clipNodeModel.ts#ClipNodeSource`
- `src/workbench/generationCanvas/nodes/clipNodeModel.ts#clipNodeTimeline`
- `src/workbench/generationCanvas/nodes/clipNodeSequence.ts#clipNodeTimelineFromMeta`
- `src/workbench/generationCanvas/nodes/clipNodeSequence.ts#clipNodeMetaFromTimeline`
- `src/workbench/generationCanvas/nodes/clipNodeSequence.ts#editMixedVisualTrack`
- `src/workbench/generationCanvas/nodes/ClipNode.tsx#ClipNode`

节点持久化结构：

```ts
type ClipNodeMeta = {
  nodeRole: 'clip'
  sourceNodeIds: string[]
  clips: ClipNodeSource[]
  excludedSourceNodeIds?: string[]
  selectedClipId?: string
}
```

`ClipNodeSource` 持有：

```text
id
sourceNodeId?
type: image | video
label
url
thumbnailUrl?
durationSeconds
trimStart
trimEnd
timelineStartFrame?
timelineEndFrame?
offsetStartFrame?
offsetEndFrame?
```

`clipNodeTimeline()` 临时生成的 `TimelineState` 具有以下特点：

- `version: 1`
- 默认 `fps: 30`
- `scale: 1`
- `playheadFrame: 0`
- 只有 `videoTrack`
- 该轨可以同时容纳图片与视频
- `textClips: []`

ClipNode 编辑后再通过 `clipNodeMetaFromTimeline` 转回节点数据。

```text
node.meta.clip
    ⇄ ClipNodeSource[]
    ⇄ 单轨 TimelineState 投影
    → ClipNodePreview / ClipNodeTimeline
    → buildClipNodeExportTasks
    → exportTimelineToMp4
    → 视频节点产物
```

导出部分：

- `src/workbench/generationCanvas/nodes/clipNodeExport.ts#buildClipNodeExportTasks`
- `src/workbench/generationCanvas/nodes/ClipNode.tsx#ClipNode`
- `src/workbench/generationCanvas/nodes/clipNodeOutput.ts#buildClipNodeOutputPatch`

ClipNode 调用 `exportTimelineToMp4` 时显式传入 `aspectRatio: '16:9'`。

**边界结论：** 这是第二份独立的剪辑内容模型，运行时借用了主时间轴类型。其混合轨投影无法直接经主时间轴的 `normalizeTimeline` 无损往返，因为后者会过滤 `videoTrack` 中类型为 `image` 的片段。

### 2.3 3D 导演台

主要锚点：

- `src/workbench/generationCanvas/nodes/director/DirectorNode.tsx#DirectorNode`
- `src/workbench/generationCanvas/nodes/director/model/directorTypes.ts#DirectorProject`
- `src/workbench/generationCanvas/nodes/director/model/directorTypes.ts#DirectorScene`
- `src/workbench/generationCanvas/nodes/director/model/directorStore.ts#TimelineEditContext`
- `src/workbench/generationCanvas/nodes/director/model/directorStore.ts#createDirectorStore`
- `src/workbench/generationCanvas/nodes/director/model/storeTimelineActions.ts#createTimelineActions`
- `src/workbench/generationCanvas/nodes/director/model/timelineTracks.ts#buildTimelineTracks`
- `src/workbench/generationCanvas/nodes/director/timeline/DirectorTimeline.tsx#DirectorTimeline`

`DirectorProject` 当前版本为 3，包含：

```text
version
activeSceneId
scenes[]
exportRatio
exportResolution
outputs
assets
```

场景中包含对象、相机、灯光及：

```text
timelineTrackOrder[]
timelineTrackPins[]
timelineTrackFolds[]
```

导演台运行状态：

```ts
type TimelineEditContext = {
  currentTime: number
  autoKey: boolean
  totalDuration: number
  isPlaying: boolean
}
```

`timelineTracks.ts#TrackFamily` 定义五类子轨：

```text
trajectory
action
bone
lookat
closeup
```

`TimelineClipView` 使用 `startTime`、`endTime` 表示时间区间。

`src/workbench/generationCanvas/nodes/director/model/timeGrid.ts#DIRECTOR_FPS` 定义 30fps 网格。

**边界结论：** DirectorTimeline 是第三套独立时间模型。它编辑的是场景实体及动画行为，产物可以通过画布视频结果继续流入主轴。没有发现将导演台的轨道和动画片段直接转换成主轴 `TimelineClip[]` 的共享工程模型。

---

## 3. 分镜与画布送入时间轴的全部入口

为便于阅读后续大量锚点，以下使用仓库相对目录缩写。每个缩写均可直接替换为对应路径。

| 缩写 | 实际目录 |
|---|---|
| `W/` | `src/workbench/` |
| `T/` | `src/workbench/timeline/` |
| `C/` | `src/workbench/generationCanvas/` |
| `P/` | `src/workbench/preview/` |
| `E/` | `electron/export/` |
| `A/` | `electron/shared/agentCapabilities/` |

### 3.1 写入路径总览

生产代码可以归入四类写入机制。

| 写入机制 | 核心锚点 | 适用内容 |
|---|---|---|
| 批量采纳 | `W/adoption/adoptStoryboardBatch.ts#adoptStoryboardBatch` | 分镜排片、整框排片 |
| 单节点采纳 | `W/adoption/adoptGenerationNode.ts#adoptGenerationNode` | 节点按钮、画布拖放、预览来源、内部 Agent 单节点操作 |
| 素材直接插入 | `T/addAssetToTimeline.ts#addAssetToTimeline` | 素材库、独立音频、本地导入 |
| 编辑内核与 Store action | `T/kernel/timelineKernel.ts#applyTimelineOperations`、`W/workbenchStore.ts#useWorkbenchStore` | Agent 编辑、主轴已有内容编辑、文字新增 |

前两类均汇入：

```text
AdoptionPlacement[]
    → buildAdoptedTimeline
    → applyAdoption
    → createWorkbenchAdoptionPorts.commitTimeline
    → normalizeTimeline
    → matchFirstVisualAspect
    → Workbench Store
```

素材直接插入采用另一条路径：

```text
AssetRef
    → buildAssetTimelineClip
    → buildClipFromAssetRef
    → addTimelineClipAtFrame
    → addClipAtFrame
    → matchFirstVisualAspect
    → Workbench Store
```

### 3.2 逐入口清单

下表中「自动匹配」均指基于实际视觉素材 `sourceAspectRatio` 执行 `matchFirstVisualAspect`。所有这些入口都没有显式把分镜方案画幅写入项目画幅。

| 编号 | 触发入口 | 输入格式 | 转换与写入锚点 | 落点规则 | 画幅与来源 |
|---|---|---|---|---|---|
| I01 | 时间轴工具栏 AI 拼片，以及时间轴右键菜单 | 当前 `activeStoryboardId` 或空范围 | `T/TimelinePanel.tsx#TimelinePanel.handleAiArrange` → `C/agent/sendStoryboardToTimeline.ts#arrangeStoryboardToTimeline` → `W/adoption/adoptStoryboardBatch.ts#adoptStoryboardBatch` | 全媒体轨尾部追加 | 自动匹配，保留实际节点 ID |
| I02 | Agent / MCP 画布排入分镜 | `operation: arrange_storyboard_to_timeline`、`nodeIds[]` | `A/canvasWrite.ts#arrangeStoryboardActionInputSchema` → `C/agent/applyCanvasToolCall.ts#applyCanvasToolCall` → `C/agent/sendStoryboardToTimeline.ts#arrangeStoryboardToTimeline` | 全媒体轨尾部追加 | 自动匹配，保留实际节点 ID |
| I03 | Production Run 自动组装 | `production.arrange`、`shotNodeIds[]` | `W/capability/capabilityApplyHandler.ts#handleCapabilityApply` → `C/agent/sendStoryboardToTimeline.ts#arrangeStoryboardToTimeline` | 全媒体轨尾部追加 | 自动匹配，另生成制作合同 |
| I04 | 新手引导示范排片 | `applyCanvasToolCall('arrange_storyboard_to_timeline', {})` | `W/onboarding/journeyTourStore.ts#useJourneyTourStore` → `C/agent/applyCanvasToolCall.ts#applyCanvasToolCall` | 调用排片规则 | 自动匹配 |
| I05 | 手动选中分镜发送函数 | `readonly string[]` 节点 ID | `C/agent/sendStoryboardToTimeline.ts#sendStoryboardToTimeline` → `W/adoption/adoptStoryboardBatch.ts#adoptStoryboardBatch` | 实时播放头 | 自动匹配，保留实际节点 ID。未发现生产调用方 |
| I06 | 画布整框发送 | `groupId` | `C/components/useCanvasFrameActions.ts#useCanvasFrameActions` → `C/agent/sendFrameToTimeline.ts#sendFrameToTimeline` → `C/model/frameTimelinePlan.ts#planFrameTimelineUnits` | 全媒体轨尾部追加 | 自动匹配，保留成员节点 ID |
| I07 | 节点浮动工具栏、详情操作 | 当前 `GenerationCanvasNode` | `C/nodes/toolbarTimelineAction.ts#useToolbarTimelineAction` → `T/addNodeToTimelineEnd.ts#addGenerationNodeToTimelineEnd` | 对应媒体轨尾部 | 自动匹配，保留节点 ID |
| I08 | 预览来源面板镜头点击 | `CanvasShotSource.nodeId` → 实时节点 | `P/PreviewSourcePanel.tsx#ShotGrid` → `T/addNodeToTimelineEnd.ts#addGenerationNodeToTimelineEnd` | 对应媒体轨尾部 | 自动匹配，保留节点 ID |
| I09 | 工具栏或预览镜头拖入时间轴 | `TimelineGenerationNodeDragPayload` | `T/TimelineTrack.tsx#TimelineTrack.handleDrop` → `W/adoption/adoptGenerationNode.ts#adoptGenerationNode` | 默认轨尾，Alt 按光标 | 自动匹配，保留节点 ID |
| I10 | 画布直接拖动节点至时间轴 | 实时节点、指针坐标 | `C/nodes/useNodeDragResize.ts#useNodeDragResize` → `T/timelineEdit.ts#clientXToFrame` → `W/adoption/adoptGenerationNode.ts#adoptGenerationNode` | 光标帧 | 自动匹配，保留节点 ID |
| I11 | React Flow 画布拖动结束 | 节点及指针坐标 | `C/reactFlow/canvasDragWriteback.ts#commitCanvasNodeDragStop` → `W/adoption/adoptGenerationNode.ts#adoptGenerationNode` | 光标帧 | 自动匹配，保留节点 ID |
| I12 | 内部画布工具 `send_to_timeline` | `nodeId, options` | `C/agent/generationCanvasTools.ts#generationCanvasTools.send_to_timeline` → `C/agent/sendGenerationNodeToTimeline.ts#sendGenerationNodeToTimeline` | 指定帧，缺省实时播放头 | 自动匹配，保留节点 ID |
| I13 | 预览来源面板素材库激活 | `AssetRef` | `W/assets/AssetLibraryPanel.tsx#AssetLibraryContent.activateAsset` → `T/addAssetToTimeline.ts#addAssetToTimelineEnd` | 对应媒体轨尾部 | 自动匹配，来源为 `asset:` 合成 ID |
| I14 | 素材库拖入轨道 | `AssetLibraryDragPayload` | `T/TimelineTrack.tsx#TimelineTrack.handleAssetDrop` → `T/addAssetToTimeline.ts#tryAddAssetFromDragData` | 光标帧，校验轨道类型 | 自动匹配，来源为 `asset:` 合成 ID |
| I15 | 音频添加行拖放、选曲、本地导入 | 音频 `AssetRef` 或拖拽数据 | `T/TimelineSecondaryAddRow.tsx#TimelineSecondaryAddRow` → `T/addAssetToTimeline.ts#addAssetToTimeline` | 拖放使用播放头，选曲和本地导入在空音轨时从 0 开始，否则使用播放头 | 音频不决定画幅，来源为 `asset:` 合成 ID |
| I16 | 预览添加字幕或标题、时间轴添加字幕 | `style, startFrame` | `P/TimelinePreview.tsx#TimelinePreview.addText`、`T/TimelineSecondaryAddRow.tsx#TimelineSecondaryAddRow` → `T/timelineTextEdit.ts#addTextClip` | 播放头附近合法位置 | 不改变画幅，通常无来源节点 |
| I17 | Agent `nomi_timeline_edit` | `preview / apply / undo`，编辑计划或撤销凭据 | `T/agent/timelineCapabilityTarget.ts#executeTimelineWriteTarget` → `T/kernel/timelineKernel.ts#applyTimelineOperations` | 由 operation 决定 | 无媒体新增和画幅操作，新增文字可有 `sourceNodeId` |

I05 需要特别标记。源码中保留了从播放头发送选中分镜的函数及说明，但在该提交生产源码的调用搜索中，没有找到该函数的实际调用方。当前 AI 拼片调用的是 I01 中的 `arrangeStoryboardToTimeline`。

### 3.3 分镜排片格式与选片规则

核心锚点：

- `C/agent/storyboardTimelinePlan.ts#StoryboardTimelineUnit`
- `C/agent/storyboardTimelinePlan.ts#StoryboardTimelineScope`
- `C/agent/storyboardTimelinePlan.ts#planStoryboardTimeline`
- `electron/shared/canvas/shotNumbering.ts#isShotNumberedNode`

规划器的输入为：

```ts
planStoryboardTimeline(
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
  scope?: {
    nodeIds?: readonly string[]
    storyboardDesignId?: string
  }
)
```

输出单位：

```ts
type StoryboardTimelineUnit = {
  nodeId: string
  shotIndex: number
  role: 'video' | 'placeholder' | 'still'
}
```

**该结构没有 `aspectRatio`、`shotId`、分镜方案对象、目标成片尺寸或目标画幅。**

#### 选片规则

1. `isShotNumberedNode` 选择镜头类节点，默认分类为 `shots`。
2. 镜号主体类型包括 `image`、`video`、`shot`、`keyframe`。
3. 排除标记为 `referenceSheet` 或 `storyboardKeyframe` 的镜号主体。
4. 显式选中多个设计范围时，可以返回 `mixed_storyboard_scope`。
5. 无明确范围且存在多个设计时，可以返回 `ambiguous_storyboard_scope`。
6. 有可用视频结果时，优先使用视频。
7. 视频缺失时，从入边寻找 `first_frame`、`reference` 或未声明 mode 的图像来源。
8. 使用首个符合条件的图像来源作为占位，沿用视频镜号。
9. 已被所选视频引用的图片不会再次作为独立静帧排入。
10. 其余可用纯图片作为 `still`。
11. 最终按 `shotIndex`、画布 Y 坐标、节点 ID 排序。

占位策略的重要后果：

```text
视频节点 V
  shotIndex = 3
  无可用视频结果
  首帧来源 = 图片节点 K

排片单位
  nodeId = K
  shotIndex = 3
  role = placeholder

落轴媒体片段
  sourceNodeId = K
  type = image
```

该占位片段的来源关联实际指向图片节点 K。

后续视频节点 V 生成成功，不会仅凭相同镜号自动把 K 对应的图片片段替换为视频。

### 3.4 批量采纳桥

核心锚点：

- `W/adoption/adoptStoryboardBatch.ts#adoptStoryboardBatch`
- `W/adoption/adoptStoryboardBatch.ts#timelineEndFrame`
- `W/adoption/adoptStoryboardBatch.ts#partitionUnitsByTimelinePresence`
- `W/adoption/adoptStoryboardBatch.ts#storyboardCaptionText`
- `W/adoption/adoptStoryboardBatch.ts#transitionFromNode`
- `W/adoption/adoptionApply.ts#buildAdoptedTimeline`
- `W/adoption/adoptionApply.ts#applyAdoption`
- `W/adoption/adoptionStorePorts.ts#createWorkbenchAdoptionPorts`

基本落点格式：

```ts
type AdoptionPlacement = {
  clip: TimelineClip
  trackType: TimelineTrackType
  startFrame: number
}
```

执行步骤：

1. 读取时间轴和画布节点。
2. 根据产物及时间轴版本查询采纳提案。
3. 按已有媒体 `sourceNodeId` 去除已排入的单位。
4. 异步构建每个片段，探测实际素材信息。
5. 在图片与视频轨之间共用一个 `cursor`。
6. 每放入一个片段，执行 `cursor = clip.startFrame + clip.frameCount`。
7. 从节点元数据生成字幕与显式转场。
8. 校验轨道存在、片段 ID 唯一、时长合法、同轨无重叠。
9. 整批一次提交并压入一层撤销记录。
10. 验证实际写入时间轴与预期归一化结果是否一致，失败时尝试补偿。

#### 字幕生成

按以下优先级取非空字符串：

```text
node.meta.subtitle
    ↓ 缺失
node.meta.dialogue
```

输出：

```ts
{
  id: `storyboard-caption-${sanitizedNodeId}`,
  sourceNodeId: unit.nodeId,
  text: caption,
  style: 'caption',
  startFrame: clip.startFrame,
  endFrame: clip.endFrame
}
```

已有相同 `sourceNodeId` 的文字会阻止重复添加。

#### 转场生成

读取前一个实际放入的节点 `meta.transition`，把它映射到当前批次相邻的两个已放入片段。

```ts
{
  fromClipId: previous.clipId,
  toClipId: next.clipId,
  type,
  durationFrames?
}
```

没有显式元数据的接缝不会自动补成 `cut`。

当相邻单位分别落在图片轨和视频轨时，转场元数据仍可能被构造，但当前渲染器的同轨条件会阻止它产生混合效果。

#### 两种不同的尾部

| 函数 | 计算范围 |
|---|---|
| `W/adoption/adoptStoryboardBatch.ts#timelineEndFrame` | 所有媒体轨，包含音频，不包含文字 |
| `T/timelineMath.ts#computeTimelineDuration` | 所有媒体轨和文字 |

所以整批追加位置可能落在现有字幕尾部之前，也可能因为已有长配乐而被推迟。

### 3.5 整框排片

锚点：

- `C/components/FrameContextMenu.tsx#FrameContextMenu`
- `C/components/CanvasGroupToolbar.tsx#CanvasGroupToolbar`
- `C/components/useCanvasGroupToolbar.ts#useCanvasGroupToolbar`
- `C/components/useCanvasFrameActions.ts#useCanvasFrameActions`
- `C/agent/sendFrameToTimeline.ts#readFrameTimelineMembers`
- `C/agent/sendFrameToTimeline.ts#sendFrameToTimeline`
- `C/model/frameTimelinePlan.ts#planFrameTimelineUnits`
- `C/model/frameTimelinePlan.ts#orderFrameMembersForReading`

输入为框 ID，读取框内的：

```ts
{
  node: GenerationCanvasNode,
  rect: { x, y, width, height }
}
```

与分镜排片不同，顺序来自画布位置。

- 使用成员高度中位数的一半作为同行容差。
- 先按顶部 Y 坐标分行。
- 行内按 X 坐标排列。
- 坐标相同时使用节点 ID 稳定排序。
- 只接受视频执行类型或 `kind === 'clip'` 的节点。
- 需要可用的 `result.url`。

随后构造 `role: 'video'` 的单位，复用批量采纳桥。

框本身的宽高和框成员排布不会建立成片画幅。

### 3.6 单节点生成结果转换

锚点：

- `C/model/buildClipFromGenerationNode.ts#buildClipFromGenerationNode`
- `C/model/buildClipFromGenerationNode.ts#resolveSelectedResult`
- `C/model/buildClipFromGenerationNode.ts#resolveClipType`
- `C/model/buildClipFromGenerationNode.ts#pickClipUrl`
- `C/model/buildClipFromGenerationNode.ts#resolveFrameCount`
- `T/buildGenerationNodeTimelineClip.ts#buildGenerationNodeTimelineClip`
- `src/media/videoDurationProbe.ts#readVideoMetadata`
- `src/media/videoDurationProbe.ts#readImageAspectRatio`

转换规则：

| 数据 | 取值规则 |
|---|---|
| 来源 | `node.id` |
| 片段 ID | 由节点 ID、结果、媒体类型和起始帧构造 |
| 标签 | `node.title` → `node.prompt` → `node.id` |
| 媒体类型 | `categoryId === 'audio'` 优先，其后使用结果类型和节点执行类型 |
| URL | `result.url` → `providerUrl` → `thumbnailUrl` |
| 图片时长 | `meta.imageDurationSec`，缺省 3 秒 |
| 视频、音频初始时长 | `result.durationSeconds` → `meta.videoDuration` → 5 秒 |
| 视频最终时长 | 文件元数据探测成功时使用实际时长 |
| 图片宽高比 | 真实图片固有宽高 |
| 视频宽高比 | 真实视频宽高 |
| 音频宽高比 | 不探测 |

底层纯构造器支持通过 `resultId` 在历史结果中选择版本。

但生产采纳函数 `W/adoption/adoptGenerationNode.ts#runAdoptGenerationNode` 会先检查当前 `node.result.url`，然后围绕当前结果计算采纳身份。

单节点采纳不会像批量分镜采纳一样自动生成字幕和转场。

### 3.7 单节点按钮、拖放和 Agent 的格式差异

#### 节点按钮与预览来源

锚点：

- `C/nodes/NodeFloatingToolbar.tsx#ToolbarTimelineButton`
- `C/nodes/NodeDetailActionsMenu.tsx#NodeDetailTimelineButton`
- `C/nodes/toolbarTimelineAction.ts#useToolbarTimelineAction`
- `C/model/timelineDragAffordance.ts#canDragGenerationNodeToTimeline`
- `P/canvasShotSources.ts#selectCanvasShotSources`
- `P/PreviewSourcePanel.tsx#ShotGrid`
- `T/addNodeToTimelineEnd.ts#addGenerationNodeToTimelineEnd`

预览来源面板把有可用视觉结果的节点投影为 `CanvasShotSource`，包括没有镜号的可用节点。

点击时重新查找实时节点，调用：

```ts
adoptGenerationNode(node, {
  placement: { kind: 'append' }
})
```

`append` 使用对应轨道的 `findAppendFrame`。

异步探测完成后，单节点采纳会重新读取轨道末尾并调整位置。贴尾操作还通过 `appendChain` 串行处理。

#### 生成节点 HTML 拖放

定义：

`T/timelineDragPayload.ts#TimelineGenerationNodeDragPayload`

```ts
{
  kind: 'generationNode',
  nodeId: string,
  node: GenerationCanvasNode,
  resultId?: string
}
```

MIME：

```text
application/x-tapcanvas-generation-node
```

`TimelinePanel` 负责组织轨道，具体 drop 处理位于：

- `T/TimelineTrack.tsx#TimelineTrack.resolveDropPreview`
- `T/TimelineTrack.tsx#TimelineTrack.handleDrop`
- `T/timelineDropFeedback.ts#buildTimelineDropPreview`

拖放预览优先查找实时节点，找不到才使用载荷内节点。默认按轨尾定位，Alt 使用光标位置。

**源码确认的格式差异：** 预览构造器接收可选的 `resultId`，实际提交 `adoptGenerationNode` 时只传入节点和落点，没有继续传递这个 `resultId`。

#### 内部 Agent 单节点工具

`C/agent/sendGenerationNodeToTimeline.ts#SendGenerationNodeToTimelineOptions`

```ts
{
  fps?: number
  startFrame?: number
  resultId?: string
  trackType?: 'image' | 'video'
}
```

当前适配器真正转发的是 `startFrame`，缺省使用实时播放头。

`fps`、`resultId`、`trackType` 虽出现在 options 类型中，没有转入当前采纳调用。

该入口属于 `generationCanvasTools.send_to_timeline` 内部工具面，不能据此认定外部 MCP 提供同名公开工具。

### 3.8 素材库与独立音频

主要锚点：

- `W/assets/assetLibraryDrag.ts#AssetLibraryDragPayload`
- `W/assets/assetLibraryDrag.ts#parseAssetLibraryDrag`
- `W/assets/assetLibraryMaterialize.ts#materializeAssetLibraryItems`
- `T/addAssetToTimeline.ts#assetRefFromDragPayload`
- `T/addAssetToTimeline.ts#buildAssetTimelineClip`
- `T/addAssetToTimeline.ts#addAssetToTimeline`
- `T/addAssetToTimeline.ts#addAssetToTimelineEnd`
- `T/buildClipFromAssetRef.ts#buildClipFromAssetRef`

拖放 MIME：

```text
application/x-nomi-asset-ref
```

载荷：

```ts
{
  kind: AssetKind,
  name: string,
  renderUrl: string,
  thumbUrl?: string,
  dimensions?: AssetDimensions,
  origin: AssetOrigin,
  dragAnchor?: {
    xRatio: number,
    yRatio: number
  }
}
```

素材库支持序列化多项，但该时间轴 drop 路径通过 `parseAssetLibraryDrag` 取单项进行处理。

跨项目素材先通过 `materializeAssetLibraryItems` 转成本项目可使用的素材。

生成片段时：

```ts
sourceNodeId = `asset:${asset.id}`

id = `clip-${sourceNodeId}-${asset.kind}-${startFrame}`
```

图片默认 3 秒，视频默认 5 秒，音频默认 10 秒。视频和音频优先使用探测到的时长。

`assetRefFromDragPayload` 对项目来源使用相对文件路径作为身份，对画布来源使用节点 ID 作为素材身份。最终仍会添加 `asset:` 前缀。

**由此产生两种不同的反向关联。**

| 同一个画布产物的进入方式 | 最终 `sourceNodeId` |
|---|---|
| 从画布节点发送 | `node.id` |
| 从素材库中的画布资产发送 | `asset:${node.id}`，或物化后的资产身份 |

按原始节点 ID 执行删除和重生成对账时，两者不会等价命中。

素材插入也绕过了 `adoptionApply` 的重复 ID 检查，详见第 5 节。

### 3.9 Agent / MCP 编辑入口

公开契约：

- `A/timelineRead.ts#timelineOperationSchema`
- `A/timelineRead.ts#timelineEditPlanSchema`
- `A/timelineRead.ts#timelineEditPlanModelSchema`
- `A/timelineWrite.ts#timelineWriteSemanticInputSchema`
- `electron/capabilityCore/mcpCapabilityProjection.ts#timelineEditMcpInput`
- `electron/capabilityCore/mcpCapabilityProjection.ts#TIMELINE_EDIT_MCP_ADAPTER`

计划格式：

```ts
{
  planId: string
  baseRevision: string
  summary: string
  operations: TimelineOperation[]  // 1–128
}
```

当前 operation 集合：

| kind | 支持行为 |
|---|---|
| `move` | 移动已有片段 |
| `remove` | 删除片段 |
| `split` | 分割已有片段 |
| `trim` | 调整片段边缘 |
| `source-window` | 调整源素材窗口 |
| `ripple` | 涟漪调整 |
| `transition` | 修改转场 |
| `text` | `add / edit / style / time / layout / remove` |
| `clip-audio` | 修改片段音频 |
| `clip-framing` | 修改片段取景 |

没有新增视频、图片、独立音频、轨道或项目画幅的 operation。

外部 MCP 的三类输入：

```ts
{
  leaseHandle,
  projectId?,
  operation: 'preview' | 'apply',
  plan
}
```

```ts
{
  leaseHandle,
  projectId?,
  operation: 'undo',
  undoToken,
  expectedRevision,
  reason?
}
```

`preview` 映射为 `propose_edit_plan`，`apply` 映射为 `apply_edit_plan`，`undo` 映射为 `undo_timeline_edit`。

应用和撤销的确认入口为 `electron/capabilityCore/mcpTimelineConfirmation.ts#handleTimelineEditConfirmation`。

应用内模型工具 `edit_timeline` 使用另一层模型可见输入，隐藏 `planId` 和内部 operation，由宿主补齐：

- `A/verbs/verbProjections.ts#editTimelineModelSchema`
- `A/verbs/verbProjections.ts#editTimelinePlanId`
- `A/verbs/verbProjections.ts#editTimelineHostFill`

宿主生成 `plan-${toolCallId}`。

执行链：

```text
timeline.read / timeline.write
    → capabilityApplyHandler
    → timelineCapabilityTarget
    → applyTimelineOperations
    → createWorkbenchAdoptionPorts.commitTimeline
    → Store
    → 校验实际 revision
```

`applyPlan` 写入撤销元数据、变更身份及版本。`undoPlan` 会校验项目、历史栈顶、撤销凭据及当前版本。

### 3.10 删除级联、恢复与重生成

该提交没有找到名为 `timelineNodeReconcile` 的独立生产实现。实际职责分布在以下文件。

| 行为 | 入口 | 执行 |
|---|---|---|
| 删除单节点 | `C/store/canvasNodeActions.ts#createCanvasNodeActions.deleteNode` | `C/store/canvasTimelineBridge.ts#reconcileTimelineForDeletedNodes` |
| 删除选中节点 | `C/store/canvasNodeActions.ts#createCanvasNodeActions.deleteSelectedNodes` | 同上 |
| 删除框及成员 | `C/store/canvasGraphActions.ts#createCanvasGraphActions.deleteGroup` | `deleteNodes` 为真时执行 |
| 剪切画布节点 | `C/store/generationCanvasStore.ts#useGenerationCanvasStore.cutSelectedNodes` | 删除来源片段 |
| 整图替换、撤销、重做 | `C/store/canvasDocumentCommit.ts#createCanvasDocumentActions` | `C/store/canvasTimelineBridge.ts#reconcileTimelineForNodeSetChange` |
| 原地重新生成 | `C/runner/generationRunController.ts#confirmAndRunSingleNode` | `W/workbenchStore.ts#useWorkbenchStore.reconcileTimelineForUpdatedNodes` |
| 批量生成完成 | `C/runner/generationRunController.ts#runGenerationNodesBatch` | 当前结果身份仍匹配时回填 |

`W/workbenchStore.ts` 在初始化完成后调用 `C/store/canvasTimelineBridge.ts#registerTimelineReconciler` 注册工作台 Store。

#### 删除

```text
nodeIds[]
    → detachClipsBySourceNodeIds
    → 从媒体轨摘下相同 sourceNodeId 的片段
    → 摘下关联转场
    → stashDetachedClips
    → detachedTimelineClips
```

锚点：

- `T/timelineEdit.ts#detachClipsBySourceNodeIds`
- `T/timelineEdit.ts#stashDetachedClips`
- `W/workbenchStore.ts#useWorkbenchStore.reconcileTimelineForDeletedNodes`

暂存上限为 500 个来源条目。

**文字不会随该删除路径一起摘下。** 即使分镜字幕具有相同的 `sourceNodeId`，`textClips` 仍会保留。

#### 恢复

锚点：

- `T/timelineEdit.ts#takeDetachedClips`
- `T/timelineEdit.ts#reattachClips`
- `W/workbenchStore.ts#useWorkbenchStore.reconcileTimelineForRestoredNodes`

恢复规则：

- 按恢复的节点 ID 取出暂存片段。
- 已存在相同 clip ID 时跳过。
- 找回原轨。
- 原位置被占时，使用最近合法位置。
- 转场两端均存在时才尝试恢复。
- 暂存内容属于会话状态，项目关闭重开后不能依靠这份数据恢复。

#### 重新生成

锚点：

- `C/runner/generationRunController.ts#regenerateNodeInPlace`
- `C/model/buildClipFromGenerationNode.ts#applyRegeneratedResultToClip`
- `T/timelineEdit.ts#updateClipsBySourceNodeId`

更新同一来源节点的全部媒体片段。

- 图片保留用户设定的时间长度，更新结果 URL 等信息。
- 视频和音频根据新时长更新 `frameCount`，夹取裁剪窗口。
- 保证至少一帧可见。
- 不移动 `startFrame`。
- 防止新时长压到下一片段。
- 没有在该回填路径重新执行视频宽高比探测和项目画幅匹配。
- 不自动重建对应分镜字幕。

生成变体路径会先复制一个新节点，因此新节点与原时间轴片段拥有不同的来源身份。

#### 播放 URL 的另一层解析

`T/timelinePlaybackUrl.ts#resolveTimelineClipPlaybackUrl`、`T/timelinePlaybackUrl.ts#resolveTimelinePlaybackUrls` 还存在一层读取时解析。

优先匹配节点历史中与冻结 URL 对应的结果，再判断当前结果是否与该 URL 对应。找不到匹配时保留片段已有 URL。

这意味着画布结果、时间轴冻结 URL、实际播放和导出所用 URL 可能同时存在。

---

## 4. W1-E 专项——分镜 16:9 为什么可能导出成 1:1

### 4.1 三个画幅数据的所有权

| 数据 | 定义 | 实际用途 |
|---|---|---|
| 分镜方案画幅 | `electron/shared/storyboard/storyboardPlan.ts#StoryboardPlan` 的 `aspectRatio` | 方案及镜头生成默认参数 |
| 镜头画幅覆盖 | `electron/shared/storyboard/storyboardShotScope.ts#effectiveShotAspect` | 决定镜头实际生成参数 |
| 素材固有画幅 | `T/timelineTypes.ts#TimelineClip.sourceAspectRatio` | 插入时根据实际图像、视频尺寸探测 |
| 项目成片画幅 | `P/previewAspectRatios.ts#PreviewAspect` | 预览画框及普通导出尺寸 |
| 单片取景 | `T/clipFraming.ts#ClipFraming` | 素材如何放入既定成片画框 |
| 导出规格 | `W/export/exportTypes.ts#RendererRenderManifestRequest` 的 `profile.width/height` | 编码目标尺寸 |

### 4.2 分镜画幅确实参与生成

精确锚点：

- `electron/shared/storyboard/storyboardShotScope.ts#planDefaultAspect`
- `electron/shared/storyboard/storyboardShotScope.ts#shotAspectOverride`
- `electron/shared/storyboard/storyboardShotScope.ts#effectiveShotAspect`
- `electron/shared/storyboard/storyboardShotScope.ts#resolveShotParams`
- `electron/shared/storyboard/storyboardShotScope.ts#resolveKeyframeParams`
- `electron/shared/storyboard/storyboardShotScope.ts#setPlanDefaultAspect`
- `C/agent/storyboardPlan.ts#storyboardPlanToCreateNodesArgs`

分镜方案的默认画幅可以来自显式 `aspectRatio`，也可以通过镜头公共参数及 profile 派生。镜头可以通过 `params.aspect_ratio` 覆盖方案默认值。

新建方案存在项目画幅传入分镜的路径：

```text
项目 previewAspect
    → selectPreviewAspectRatio
    → createEmptyStoryboardPlan
      或 withDefaultStoryboardAspect
    → StoryboardPlan.aspectRatio
```

锚点：

- `W/workbenchDocumentSlice.ts#createWorkbenchDocumentSlice`
- `W/creation/storyboard/agentStoryboardDesign.ts#upsertAgentStoryboardDesign`
- `C/agent/storyboardPlan.ts#createEmptyStoryboardPlan`
- `C/agent/storyboardPlan.ts#withDefaultStoryboardAspect`

目前能确认这一方向的初始化关系。

### 4.3 画幅在送入时间轴时断开

```text
StoryboardPlan.aspectRatio = 16:9
             │
             ▼
   resolveShotParams / resolveKeyframeParams
             │
             ▼
       画布生成节点及产物
             │
             ▼
     planStoryboardTimeline
             │
             ▼
 { nodeId, shotIndex, role }
             │
             │  此处没有方案 aspectRatio
             ▼
 buildGenerationNodeTimelineClip
             │
             ▼
 实际媒体元数据 → sourceAspectRatio
             │
             ▼
      matchFirstVisualAspect
             │
             ▼
       Store.previewAspect
             │
             ▼
    selectPreviewAspectRatio
             │
             ▼
  dimensionsForPreset → 导出 profile
```

分镜排片过程中没有发现将以下任意数据传递给采纳桥的参数：

```text
StoryboardPlan.aspectRatio
effectiveShotAspect
目标成片画幅
目标成片尺寸
```

即使用户明确将分镜改为 16:9，排片阶段仍由项目既有画幅与实际素材尺寸决定后续行为。

### 4.4 自动匹配的真实算法

源码：

`P/previewAspectRatios.ts#matchFirstVisualAspect`

等价逻辑：

```ts
if (aspect?.source === 'manual')
  return aspect

if (timelineHasVisualClips(previous))
  return aspect

first = 下一份时间轴中开始最早的视觉片段
// 起始帧相同则 video 优先

if (!first?.sourceAspectRatio)
  return aspect

closest = 候选画幅中使下式最小的一项
  abs(log(sourceAspectRatio / candidateRatio))

return {
  ratio: closest.value,
  source: 'auto'
}
```

该函数只在此前时间轴没有视觉片段，并且画幅没有手动指定时，尝试采用第一份视觉素材的比例。

由此可以确认以下行为。

| 场景 | 最终画幅 |
|---|---|
| 空轴，首个实际视觉素材为 16:9 视频 | 自动 16:9 |
| 空轴，首个实际视觉素材为方形占位图 | 自动 1:1 |
| 空轴，同一帧同时开始方图与横视频 | 视频优先，自动 16:9 |
| 已有方形视觉片段且项目为自动 1:1，追加 16:9 分镜 | 保留 1:1 |
| 项目手动选过 1:1，首片为横视频 | 保留 1:1 |
| 项目手动选过 16:9，首片为方图 | 保留 16:9 |
| 全新空轴，首片探测不到比例，也没有历史画幅 | 保持未设置，选择器返回 16:9 |
| 空轴保留旧自动 1:1，首片探测不到比例 | 保留旧 1:1 |
| 空轴保留旧自动 1:1，首片成功测得横视频 | 重新匹配为 16:9 |

**重要排除项：** 单纯的素材比例探测失败，不能解释一个完全新建、没有历史画幅的项目为什么会默认导出 1:1。该提交的缺省画幅是 16:9。

另一个细节是，首次插入的视觉片段探测不到比例时，后续加入其他片段会遇到 `timelineHasVisualClips(previous)` 的提前返回，没有自动重新寻找第一个可测量素材的逻辑。

### 4.5 导出读取的是项目画幅

普通 UI 导出：

```text
P/PreviewWorkspace.tsx#PreviewWorkspace
    → selectPreviewAspectRatio
    → PreviewStagePlayer
    → P/TimelinePreview.tsx#TimelinePreview.handleExport
    → W/export/exportApi.ts#exportTimelineToMp4
    → W/export/exportApi.ts#createTimelineExportManifest
    → W/export/renderManifest.ts#buildRenderManifestRequest
    → W/export/renderManifest.ts#dimensionsForPreset
```

Agent 导出：

- `T/agent/exportToolCall.ts#applyExportToolCall`
- `T/agent/exportToolCall.ts#defaultStartExport`
- `T/agent/exportToolCall.ts#defaultRuntime`

Agent 显式提供 `aspectRatio` 时优先使用该参数，否则读取项目画幅。

Production Run：

- `W/capability/capabilityApplyHandler.ts#handleCapabilityApply`
- `production.export`
- `production.capture-export`

这两个 production 操作同样读取 `selectPreviewAspectRatio(state)`。

没有在上述普通成片导出链路中发现再次读取分镜方案画幅的逻辑。

### 4.6 内存实证

抽取本提交的以下原始函数并在内存中组合执行：

- `T/timelineMath.ts#createDefaultTimeline`
- `W/adoption/adoptionApply.ts#buildAdoptedTimeline`
- `T/timelineMath.ts#normalizeTimeline`
- `P/previewAspectRatios.ts#matchFirstVisualAspect`
- `P/previewAspectRatios.ts#selectPreviewAspectRatio`
- `W/export/renderManifest.ts#buildRenderManifestRequest`

构造 30fps 时间轴，方图固有比例为 1，横视频固有比例为 `16/9`，导出档位为 `1080p`。

| 输入 | 计算出的 `previewAspect` | 导出请求尺寸 |
|---|---|---:|
| 首个方图，随后横视频 | `auto / 1:1` | **1080 × 1080** |
| 首个横视频 | `auto / 16:9` | 1920 × 1080 |
| 已有自动方形视觉内容，再加入横视频 | `auto / 1:1` | **1080 × 1080** |
| 手动 16:9，再加入方图和横视频 | `manual / 16:9` | 1920 × 1080 |
| 手动 1:1，再加入横视频 | `manual / 1:1` | **1080 × 1080** |
| 首片无比例，后续横视频，初始画幅未设置 | `undefined`，选择器为 16:9 | 1920 × 1080 |
| 方图和横视频同帧开始 | `auto / 16:9` | 1920 × 1080 |

这组对照证明，**首个方形视觉素材足以把普通导出请求推导为方形，即使后续视觉素材全部为横视频。**

这里构造的是已经完成媒体探测的片段输入，没有使用真实用户媒体文件。

### 4.7 WebM 回退路径另有尺寸换算差异

这条问题与 W1-E 的画幅选择需要分别记录。

涉及函数：

- `W/export/renderManifest.ts#dimensionsForPreset`
- `W/export/exportApi.ts#exportTimelineToMp4`
- `W/export/timelineWebmExport.ts#resolveExportCanvasSize`
- `E/exportJobs.ts#resolutionFromProfile`
- `E/exportJobs.ts#aspectRatioFromProfile`
- `E/ffmpegRunner.ts#exportDimensionsForPreset`

Renderer 清单中的 1080p 指定 `1:1` 时得到 `1080×1080`。

Canvas 回退路径使用固定宽度 1920 推导画框，得到 `1920×1920`。

主进程再根据清单尺寸反推分辨率档位：

```ts
Math.max(profile.width, profile.height) <= 1280
    ? '720p'
    : '1080p'
```

于是 `1080×1080` 被反推为 `720p`。

**内存实证：**

| 1080p 请求画幅 | Renderer 清单 | WebM Canvas | 主进程回退转码目标 |
|---|---:|---:|---:|
| 16:9 | 1920 × 1080 | 1920 × 1080 | 1920 × 1080 |
| 1:1 | 1080 × 1080 | 1920 × 1920 | **720 × 720** |

以上是尺寸函数的实算结果，尚未运行 FFmpeg 生成最终文件。

该换算会进一步改变分辨率，但没有把 16:9 主动改成 1:1。

### 4.8 W1-E 根因判断

**已经由源码和内存实证确认的结构性根因：**

> 分镜创作画幅没有进入排片合同。时间轴使用实际首素材自动推定项目画幅，并优先保留已有视觉内容对应的画幅。预览和导出继续消费这份项目画幅，因此分镜设定与成片画幅可以长期分离。

**尚不能从源码确定的现场分支：**

1. 出问题的项目此前是否已经持有 `previewAspect: {ratio:'1:1', source:'manual'}`。
2. 排片前是否已有视觉片段和自动 1:1 画幅。
3. 第一份实际排入的单位是否为方形关键帧占位图。
4. 素材未能测量宽高比时，是否保留了此前的方形画幅。
5. 导出是否来自指定画幅的 Agent 调用。
6. 实际执行后端为 filtergraph 还是 WebM。

精确复盘单次用户事故需要对齐以下已有数据：

```text
分镜 plan.aspectRatio
排片前 payload.previewAspect
排片前 timeline.tracks
排片 sent[].nodeId / role / startFrame
首个视觉片段 sourceAspectRatio
导出 manifest.profile.width / height
导出 manifest.execution.backend
最终文件实际视频流尺寸
```

不能在缺少这些现场数据的情况下，把某一个触发分支写成已经确定的用户事故原因。

---

## 5. 同一条时间轴在系统中有几份表示

### 5.1 计数口径

本次按独立定义、生成规则、生命周期或消费契约拆分，确认 **42 项与主时间轴直接相关的数据表示及状态投影**。

其中包括实时真源、快照、局部投影、序列化合同、渲染表示、执行计划和审计记录。这个数字不表示运行时同时存在 42 份完整且可编辑的 `TimelineState` 深拷贝。

另列 6 项独立或相邻模型，避免将 ClipNode、3D 导演台、拉片结果或者纯 UI 状态误计成主时间轴副本。

### 5.2 ① Renderer Store、编辑与历史

| 编号 | 表示名称及精确定义 | 生命周期 | 由谁写 | 由谁读 | 与编辑真源的差异及漂移风险 |
|---|---|---|---|---|---|
| 01 | 主时间轴 `T/timelineTypes.ts#TimelineState` | 当前项目会话 | `W/workbenchStore.ts#useWorkbenchStore`、`W/adoption/adoptionStorePorts.ts#createWorkbenchAdoptionPorts` | `T/TimelinePanel.tsx#TimelinePanel`、`P/PreviewWorkspace.tsx#PreviewWorkspace` | 编辑内容真源，缺少项目画幅和实时播放头完整语义 |
| 02 | 实时播放头及寻道代际 `W/workbenchStore.ts#WorkbenchState` | 播放头随项目，代际随窗口 | `W/workbenchStore.ts#useWorkbenchStore.setTimelinePlayhead` | `P/PreviewWorkspace.tsx#PreviewStagePlayer` | 与根对象 `playheadFrame` 可以暂时不一致 |
| 03 | 项目画幅 `P/previewAspectRatios.ts#PreviewAspect` | 项目级，持久化 | `P/previewAspectRatios.ts#matchFirstVisualAspect`、`W/workbenchStore.ts#useWorkbenchStore.setPreviewAspectRatio` | `P/previewAspectRatios.ts#selectPreviewAspectRatio` | 独立于时间轴内容版本和分镜画幅 |
| 04 | 编辑布局 `P/panelLayout.ts#EditingPanelLayout` | 项目级布局，另有窗口覆盖 | `P/editingPanelLayoutSlice.ts#commitLayout` | `P/editingPanelLayoutSlice.ts#displayEditingPanelLayout`、`P/PreviewWorkspace.tsx#PreviewWorkspace` | 展示区域大小不等于成片规格，存在保存布局与实际显示布局之分 |
| 05 | 规范化内核时间轴与内容版本 `T/kernel/timelineKernel.ts#normalizeKernelTimeline`、`#timelineContentOf` | 每次验证、读写及计算版本 | `T/kernel/timelineKernel.ts#timelineRevision`、`#applyTimelineOperations` | `T/agent/timelineCapabilityTarget.ts#applyPlan`、`W/adoption/adoptionProposalKey.ts#timelineRevisionOf` | 排序并剔除视图字段，未覆盖项目画幅 |
| 06 | zundo 时间轴快照 `W/history/historyMiddleware.ts#Frame`、`#createTimelineHistory` | 项目会话，30 层 | `W/workbenchStore.ts#recordTimelineChange`、`W/adoption/adoptionStorePorts.ts#createWorkbenchAdoptionPorts` | `W/workbenchStore.ts#travelTimeline`、`T/agent/timelineCapabilityTarget.ts#undoPlan` | 保存时间轴与可选 Agent 元数据，画幅通过旅行规则另行维护 |
| 07 | 删除暂存 `T/timelineEdit.ts#DetachedClips` | 项目会话，上限 500 个来源条目 | `T/timelineEdit.ts#stashDetachedClips` | `T/timelineEdit.ts#takeDetachedClips`、`#reattachClips` | 仅存媒体与相关转场，文字未同步摘下，组合恢复存在重复边风险 |
| 08 | 采纳位置、提案及版本身份 `W/adoption/adoptionTypes.ts#AdoptionPlacement`、`#AdoptProposal` | 单次事务及短期注册表，上限 200 条 | `W/adoption/adoptionProposalRegistry.ts#registerAdoptionProposal` | `W/adoption/adoptionProposalRegistry.ts#lookupAdoptionProposal`、`#proposalIsLanded` | 包含产物版本、目的地、clip IDs 和 revision，不能恢复完整时间轴 |

`EditingPanelLayout` 具体字段：

```text
sourceWidth
inspectorWidth
assistantWidth
timelineHeight
visibility.source
visibility.inspector
visibility.assistant
preset
```

默认宽度分别为 300、240、390，时间轴高度为 260。

`P/editingPanelLayoutSlice.ts#createEditingPanelLayoutSlice` 维护布局及显示覆盖，`W/history/historyMiddleware.ts#createLayoutHistory` 单独保留 20 层布局历史。

采纳提案身份由 `W/adoption/adoptionTypes.ts#AdoptionProposalKey` 定义：

```text
runId
contractHash
artifactId
artifactVersion
baseRevision
destination
```

---

### 5.3 ② 项目持久化与恢复

| 编号 | 表示名称及精确定义 | 生命周期 | 由谁写 | 由谁读 | 与编辑真源的差异及漂移风险 |
|---|---|---|---|---|---|
| 09 | 保存内容投影 `W/project/workbenchProjectContent.ts#WorkbenchProjectContent` | 每次构造保存内容 | `W/project/workbenchProjectContent.ts#readCurrentWorkbenchProjectContent` | `W/project/workbenchProjectSession.ts#readCurrentWorkbenchProjectPayload` | 合并实时播放头，替换用户确认的 scale，独立保存画幅 |
| 10 | 保存队列快照 `W/project/workbenchProjectSession.ts#QueuedWorkbenchProjectSave` | 保存排队至完成 | `W/project/workbenchProjectSession.ts#subscribeWorkbenchProjectPersistence` | `W/project/workbenchProjectSession.ts#createProjectSaveQueue` | 包含捕获时的 payload 和画布事件游标，可能落后于实时状态 |
| 11 | 项目记录 `W/project/projectRecordSchema.ts#WorkbenchProjectPayload`、`#WorkbenchProjectRecordV1` | 项目磁盘生命周期 | `W/project/projectRepository.ts#saveProjectRecord`、`electron/projects/repository.ts#saveProject` | `W/project/projectRepository.ts#readLocalProjectAsync`、`W/project/projectNormalize.ts#normalizeRecord` | 经规范化、媒体 URL 迁移和字段清洗 |
| 12 | Workspace 清单及恢复备份 `electron/workspace/workspacePaths.ts#workspaceProjectFile`、`#workspaceProjectBackupFile` | 磁盘项目及旧版本 | `electron/workspace/workspaceRepository.ts#saveWorkspaceProject` | `electron/workspace/workspaceRepository.ts#readWorkspaceProjectAsync`、`#recoverWorkspaceProject` | 备份具有独立 revision，恢复时可能回到历史内容 |
| 13 | 素材存活扫描投影 `W/assets/projectLivenessContent.ts#readLoadedProjectLivenessContent` | 扫描期间 | `W/project/workbenchProjectContent.ts#readCurrentWorkbenchProjectContent`、`W/assets/projectLivenessContent.ts#closedProjectLivenessContent` | `W/assets/pendingAssetDeletions.ts#loadedProjectReferences` | 会话活跃时额外扫描撤销历史与删除暂存，引用集合大于当前轴 |

#### 真实项目文件结构

`W/project/projectRecordSchema.ts#WorkbenchProjectPayload` 和 `W/project/workbenchProjectContent.ts#readCurrentWorkbenchProjectContent` 确认的核心形态：

```json
{
  "version": 1,
  "payload": {
    "workbenchDocuments": [],
    "activeDocumentId": "...",
    "timeline": {
      "version": 1,
      "fps": 30,
      "scale": 1,
      "playheadFrame": 0,
      "tracks": [
        { "id": "imageTrack", "type": "image", "label": "图片轨", "clips": [] },
        { "id": "videoTrack", "type": "video", "label": "视频轨", "clips": [] },
        { "id": "audioTrack", "type": "audio", "label": "音频轨", "clips": [] }
      ],
      "textClips": []
    },
    "previewAspect": {
      "ratio": "1:1",
      "source": "auto"
    },
    "generationCanvas": {},
    "categories": [],
    "storyboardDesignsByDocumentId": {},
    "editingPanelLayout": {}
  }
}
```

上例是 Renderer 项目载荷的结构示意，省略其他项目字段。Workspace V2 还具有自己的外层项目记录及版本字段。

实际存放位置包括：

- 旧项目的 `project.json`。
- Workspace 项目的 `.nomi/project.json`。
- Workspace 恢复备份 `.nomi/project.backup.json`。
- 非桌面存储分支由 `W/project/projectStorage.ts#writeJson` 处理。

#### 保存时哪些字段被剥离或替换

| 字段 | 行为 |
|---|---|
| `timeline.playheadFrame` | 替换为 `timelinePlayheadFrame` |
| `timeline.scale` | 替换为 `persistedTimelineScale` |
| `previewAspect` | 作为与 timeline 平级的 payload 字段保存 |
| `editingPanelLayout` | 独立保存 |
| `timelinePlaying` | 不保存 |
| `timelinePlayheadSeekEpoch` | 不保存 |
| `timelineHistory` | 不保存 |
| `detachedTimelineClips` | 不保存 |
| `selectedTimelineClipIds`、`selectedTextClipId` | 不保存 |
| `timelineSnapGuide`、`timelineSplitMode` | 不保存 |
| `timelinePanelCollapsed`、`timelinePanelHeight` | 不保存为项目内容 |
| `exportResolution`、`exportQuality` | 不保存为项目内容 |
| `persistRevision` | 不保存 |
| 画布节点选区 | 使用 `readDocumentSnapshot()` 排除会话选区 |

`W/project/workbenchProjectSession.ts#subscribeWorkbenchProjectPersistence` 同时订阅工作台和画布的 `persistRevision`，保存防抖为 700ms。

播放头正常推进本身不会增加 `persistRevision`。保存时能够合并实时播放头，并不意味着每次播放头变化都会独立触发保存。

#### 加载回填与清洗

主要执行路径：

```text
readLocalProjectAsync
    → normalizeRecord
    → normalizePayloadWithQuarantine
    → buildPayload
    → normalizeTimeline
    → normalizePreviewAspect
    → restoreWorkbenchProjectPayload
    → setTimeline
```

涉及锚点：

- `W/project/projectNormalize.ts#buildPayload`
- `W/project/projectNormalize.ts#normalizePayloadWithQuarantine`
- `T/timelineMath.ts#normalizeTimeline`
- `T/timelineMath.ts#normalizeClip`
- `T/timelineMath.ts#normalizeTextClip`
- `P/previewAspectRatios.ts#normalizePreviewAspect`
- `W/project/workbenchProjectSession.ts#restoreWorkbenchProjectPayload`

| 原始数据 | 加载结果 |
|---|---|
| 无 timeline | 创建默认时间轴 |
| 非法 fps | 30 |
| 无 textClips | `[]` |
| 无 transitions | 可继续缺省 |
| 缺少某条媒体轨 | 根据固定定义补出空轨 |
| 多条相同 type 的媒体轨 | 固定定义只匹配第一条 |
| 媒体片段缺少 id 或 sourceNodeId | 丢弃该片段 |
| 片段类型与轨道类型不一致 | 丢弃该片段 |
| 缺少 offset | 0 |
| 媒体 `text?` | 当前 `normalizeClip` 没有重新输出这个字段 |
| 图片中的 `audio` | 不保留 |
| 音频中的 `sourceAspectRatio` | 不保留 |
| 重复文字 ID | 重新生成唯一 ID |
| 重叠文字片段 | 调整至最近合法位置 |
| 非法文字 style | `caption` |
| 非法文字时长 | 至少 1 帧 |
| 非法转场类型或缺少端点 | 丢弃该转场 |
| 非法 durationFrames | 去掉该可选字段 |
| 无效 previewAspect | `undefined`，选择器回退 16:9 |

媒体 URL 还可能经过：

- `W/project/projectMediaMigration.ts#upgradeWorkbenchProjectMediaUrls`
- `W/project/projectMediaMigration.ts#localizeWorkbenchProjectDataUrls`

项目恢复时建立新的历史对象，清空删除暂存，并恢复画布独立快照。

**现有项目画幅在加载时只被校验和恢复。** 加载路径没有根据分镜方案或已有视觉片段重新确定项目画幅的步骤。

另外，`W/workbenchPersistence.ts#SerializedWorkbenchState`、`W/workbenchPersistence.ts#serializeWorkbenchState` 保留了一份较窄的序列化结构，包含文档、timeline、generationCanvas，没有 `previewAspect`。本次未找到它在生产源码中的实际调用方，不能将其认作当前项目主保存路径。

---

### 5.4 ③ 预览、播放、几何与反馈层

| 编号 | 表示名称及精确定义 | 生命周期 | 由谁写 | 由谁读 | 与编辑真源的差异及漂移风险 |
|---|---|---|---|---|---|
| 14 | 当前帧活动媒体和文字 `T/timelineMath.ts#resolveActiveClipsAtFrame`、`#resolveActiveTextClipsAtFrame` | 当前预览帧 | `P/PreviewWorkspace.tsx#PreviewStagePlayer` | `P/TimelinePreview.tsx#TimelinePreview` | 只保留当前时间区间内的活动项 |
| 15 | 舞台渲染订阅键 `P/previewStageSnapshot.ts#buildPreviewStageRenderKey` | 每次状态订阅计算 | `P/previewStageSnapshot.ts#buildPreviewStageRenderKey` | `P/PreviewWorkspace.tsx#PreviewStagePlayer` | 播放中省略逐帧播放头，音量和转场进度分桶 |
| 16 | 播放时钟与媒体同步状态 `P/previewMediaSync.ts#PreviewVideoMediaClockBridge`、`#MediaPlayheadSyncTracker` | 播放器挂载期间 | `P/usePreviewVideoPlayheadSync.ts#usePreviewVideoPlayheadSync`、`P/previewMediaSync.ts#syncMediaElementPlayhead` | `T/useTimelinePlaybackClock.ts#useTimelinePlaybackClock`、`P/previewMediaSync.ts#resolvePreviewMediaClockStatus` | 媒体秒数、缓冲状态和实时帧之间转换 |
| 17 | 预览取景和画框几何 `P/previewStageLayout.ts#fitPreviewStageSize`、`P/previewMediaFraming.ts#framingToMediaStyle` | 组件尺寸及编辑期间 | `P/TimelinePreview.tsx#TimelinePreview` | `P/TimelinePreview.tsx#TimelinePreview` | DOM 尺寸、CSS object-fit 与导出像素几何分别执行 |
| 18 | 转场活动边 `T/timelineTransition.ts#ResolvedTimelineTransition` | 当前转场区间 | `T/timelineTransition.ts#resolveTimelineTransitionsAtFrame` | `P/TimelineTransitionLayer.tsx#TimelineTransitionLayer`、`W/export/timelineWebmExport.ts#frameLayers` | 过滤不可渲染的元数据，派生实际帧区间和进度 |
| 19 | 播放 URL 解析投影 `T/timelinePlaybackUrl.ts#resolveTimelinePlaybackUrls` | 导出或单帧读取期间 | `T/timelinePlaybackUrl.ts#resolveTimelineClipPlaybackUrl` | `W/export/exportApi.ts#createTimelineExportManifest`、`T/agent/timelineFrameRead.ts#snapshot` | 可用节点历史或当前结果 URL 替换冻结 URL，按需复制轨道 |
| 20 | 主轴缩略预览及摘要 `T/TimelineMiniPreview.tsx#TimelineMiniPreview`、`W/generation/TimelineStrip.tsx#TimelineStrip` | 生成工作区显示期间 | `T/timelineMath.ts#computeTimelineDuration`、`T/timelineMath.ts#resolveActiveClipsAtFrame` | `W/generation/GenerationWorkspace.tsx#GenerationWorkspace` | MiniPreview 使用固定 `aspect-video` 和 contain，不能代表完整剪辑舞台 |
| 21 | 片段缩略、裁剪和接缝反馈 `T/timelineClipPreview.ts#TimelineClipPreviewMedia`、`T/timelineVisualFeedback.ts#TimelineTransitionFeedback` | 时间轴组件显示期间 | `T/timelineClipPreview.ts#resolveTimelineClipPreviewMedia`、`T/timelineVisualFeedback.ts#resolveTimelineSourceWindow`、`#resolveTimelineTransitionFeedback` | `T/TimelineClip.tsx#TimelineClip`、`T/TimelineSeamHandle.tsx#TimelineSeamHandle` | 使用展示层夹取和派生状态，可能掩盖底层不一致的源窗口 |
| 22 | 吸附点及拖放预览 `T/snapping/snapPoints.ts#buildSnapPoints`、`T/timelineDropFeedback.ts#buildTimelineDropPreview` | 单次拖动或缩放手势 | `T/TimelineClip.tsx#TimelineClip`、`T/TimelineTrack.tsx#TimelineTrack.resolveDropPreview` | `T/snapping/resolveSnap.ts#resolveSnap`、`T/TimelineTrack.tsx#TimelineTrack.handleDrop` | 吸附点读取根对象播放头，拖放预览时长可能早于真实视频探测 |

#### 当前没有统一的 `resolvePlaybackState`

指定提交的生产源码中未找到该符号。

现有播放状态是多个函数共同派生的结果：

```text
TimelineState
+ timelinePlayheadFrame
+ timelinePlayheadSeekEpoch
+ timelinePlaying
+ previewAspect
+ generationCanvas.nodes
    │
    ├─ resolveActiveClipsAtFrame
    ├─ resolveActiveTextClipsAtFrame
    ├─ resolveTimelineTransitionsAtFrame
    ├─ resolveTimelineClipPlaybackUrl
    ├─ resolveClipFraming
    ├─ resolvePreviewMediaVolume
    └─ resolveTextBox
              │
              ▼
         TimelinePreview
```

`buildPreviewStageRenderKey` 由以下内容构成：

- 播放状态。
- 寻道代际。
- 暂停时的精确播放头。
- 活动媒体片段 ID。
- 音频增益乘 1000 后取整。
- 转场进度乘 60 后取整。
- 活动文字 ID。

这是降低播放期间 React 重渲染频率的订阅键，不能用于证明两份时间轴内容相同。

---

### 5.5 ④ Renderer 导出请求、文字 PNG 与 WebM

| 编号 | 表示名称及精确定义 | 生命周期 | 由谁写 | 由谁读 | 与编辑真源的差异及漂移风险 |
|---|---|---|---|---|---|
| 23 | Renderer 导出清单 `W/export/exportTypes.ts#RendererRenderManifestRequest` | 单次导出请求 | `W/export/renderManifest.ts#buildRenderManifestRequest` | `W/export/exportApi.ts#createTimelineExportManifest`、`E/exportJobs.ts#tryBuildFiltergraphExport` | 引入 assetId 和绝对源窗口，删除编辑字段，画幅变为 profile 尺寸 |
| 24 | 文字透明 PNG `W/export/exportTypes.ts#RendererTextOverlay` | 导出请求及临时文件寿命 | `W/export/textOverlayPng.ts#renderTextOverlays` | `E/exportJobs.ts#writeTextOverlayFiles`、`E/ffmpegTextOverlayGraph.ts#buildTextOverlayGraph` | editable text、字体和几何已经栅格化 |
| 25 | Canvas 图层、媒体缓存及逐帧读入 `W/export/timelineWebmExport.ts#TimelineWebmExportOptions`、`#TimelineAssetCache` | 单次 Canvas 渲染 | `W/export/timelineWebmExport.ts#loadAssets`、`#frameLayers`、`#seekFrame` | `W/export/timelineWebmExport.ts#drawTimelineFrame` | 直接消费解析 URL 后的 TimelineState，拥有独立画幅及坐标换算 |
| 26 | WebM 录制与临时输入 `E/exportTempInput.ts#ExportTempInputChunk` | 录制至转码结束 | `W/export/timelineWebmExport.ts#exportTimelineToWebm`、`E/exportTempInput.ts#appendExportTempInputChunk` | `E/exportTempInput.ts#finishExportTempInput`、`E/ffmpegRunner.ts#transcodeWebmFileToMp4` | 合成画面已扁平化，当前路径没有保留成片音频混音 |

#### Renderer 清单的真实类型名

`W/export/renderManifest.ts` 的主要输出函数为 `buildRenderManifestRequest`。

它的返回类型是：

```ts
RendererRenderManifestRequest
```

`NomiRenderManifestV1` 定义在主进程 `E/exportManifest.ts`。

Renderer 请求结构：

```ts
{
  version: 1,
  projectId,
  createdAt,
  timeline: {
    fps,
    durationFrames,
    range: { startFrame, endFrame },
    tracks,
    transitions?
  },
  profile,
  assets,
  textOverlays?,
  diagnostics
}
```

#### 字段转换

| 编辑模型 | Renderer 清单 |
|---|---|
| `clip.id` | `clip.id` |
| `clip.sourceNodeId` | 参与计算 `assetId` |
| `clip.url` | `assets[assetId].url` |
| `clip.startFrame/endFrame` | 保留 |
| `clip.offsetStartFrame` | `sourceStartFrame` |
| `clip.frameCount - offsetEndFrame` | `sourceEndFrame`，最低不小于 `sourceStartFrame + 1` |
| `clip.framing` | 非默认时输出 `transform` |
| `clip.audio` | 非默认时输出 `audio` |
| `track.type` | `kind` 和 `type` |
| 空媒体轨 | 被过滤 |
| `textClips` | 单独转换为 PNG |
| `transitions` | 复制端点、类型和可选时长 |
| `sourceAspectRatio` | 不直接保留为片段输出字段 |
| 项目画幅 | `profile.width`、`profile.height` |
| `playheadFrame`、`scale` | 不进入成片清单 |

资产映射由 `W/export/renderManifest.ts#resolveAssetIds` 完成。

同一 `sourceNodeId` 下：

```text
第一个不同 URL   → nodeId
第二个不同 URL   → nodeId#2
第三个不同 URL   → nodeId#3
```

通过 `Map<clipId, assetId>` 回填到导出片段中。

因此，编辑层片段 ID 唯一性直接影响导出资产引用。

#### 文字栅格化

`W/export/exportApi.ts#createTimelineExportManifest` 在清单基础上附加：

```ts
manifest.textOverlays =
  renderTextOverlays(
    timeline,
    manifest.profile.width,
    manifest.profile.height
  )
```

每个有效文字片段输出：

```ts
{
  id,
  startFrame,
  endFrame,
  pngBase64
}
```

PNG 是完整画幅的透明图，文字位置、尺寸和折行都已固化。

#### WebM 的读入形态

WebM 分支读入的是解析 URL 后的时间轴、画幅和 Canvas 宽度。

它重新执行：

```text
当前帧活动片段选择
    → 转场采样
    → 图片与视频素材定位
    → drawFramedMedia
    → drawTextBox
    → Canvas captureStream
    → MediaRecorder
    → WebM Blob
```

它不会依靠 FFmpeg 执行清单中的 `transform` 或预生成文字 PNG 来完成绘制。

---

### 5.6 ⑤ 主进程导出、执行与审计

| 编号 | 表示名称及精确定义 | 生命周期 | 由谁写 | 由谁读 | 与编辑真源的差异及漂移风险 |
|---|---|---|---|---|---|
| 27 | 主进程执行清单 `E/exportManifest.ts#NomiRenderManifestV1` | 任务准备至执行 | `E/exportJobs.ts#tryBuildFiltergraphExport`、`E/exportAssetProbe.ts#probeExportAssets` | `E/exportManifest.ts#assertValidManifest`、`E/ffmpegFiltergraph.ts#compileFfmpegFiltergraph` | URL 解析为本地文件引用，补入探测结果和实际音频配置 |
| 28 | 后端规划结果 `E/exportPlanner.ts#ExportPlan` | 规划调用期间 | `E/exportPlanner.ts#planExport` | `E/exportJobs.ts#startExportJob`、`#executeProductionRunExport` 调用该函数 | 有五种理论后端，当前调用点没有用返回结果控制执行分支 |
| 29 | FFmpeg 滤镜图 `E/ffmpegFiltergraph.ts#FfmpegFiltergraphPlan` | 内存准备至编码 | `E/ffmpegFiltergraph.ts#compileFfmpegFiltergraph` | `E/ffmpegRunner.ts#renderFiltergraphToMp4` | 片段变成输入、滤镜表达式、输出标签和警告，无法直接反向编辑 |
| 30 | 审计清单 `E/exportAuditManifest.ts#ExportAuditManifestV1` | 任务与磁盘证据生命周期 | `E/exportAuditManifest.ts#createExportAuditManifest` | `E/exportJobStore.ts#ExportJobStore.create`、`E/exportJobManager.ts#ExportJobManager.verifyJobOutputForProject` | 用摘要代替素材定位信息及 PNG 内容，保留原始时间结构和有效 profile |
| 31 | WebM 执行清单 `E/exportAuditManifest.ts#deriveWebmExecutionManifest` | WebM 规划期间 | `E/exportAuditManifest.ts#deriveWebmExecutionManifest` | `E/exportPlanner.ts#planExport` | `tracks: []`、`assets: {}`，实际画面已交给 Renderer 录制 |
| 32 | 导出任务快照 `E/exportJobManager.ts#ExportJobSnapshot` | 任务执行和历史查询 | `E/exportJobManager.ts#ExportJobManager.createJob`、`#ExportJobManager.updateJob` | `E/exportJobManager.ts#ExportJobManager.listJobsForProject`、`T/agent/exportToolCall.ts#compactJob` | 携带审计清单、状态、进度、结果及错误，脱离实时编辑内容 |
| 33 | 导出任务磁盘副本 `E/exportJobStore.ts#ExportJobStore` | 磁盘任务历史 | `E/exportJobStore.ts#ExportJobStore.create`、`#ExportJobStore.save` | `E/exportJobStore.ts#ExportJobStore.loadJob`、`#ExportJobStore.loadRecentJobs` | 独立 `manifest.json` 与含 manifest 的 `job.json`，规范审计清单禁止变更 |

#### 主进程执行清单

`E/exportManifest.ts#NomiRenderManifestV1` 的关键内容：

```text
version
projectId
createdAt
timeline
  fps
  durationFrames
  range
  tracks
  transitions?
profile
assets
diagnostics?
```

这里的 `NomiRenderAsset` 包含本地文件引用及可选的媒体探测信息。

`E/exportManifest.ts#assertValidManifest` 要求时间轴及 profile 的 FPS 为 1–120 的整数。

主编辑层的 `normalizeFps` 接受正有限小数，因此存在编辑模型可以持有、导出清单拒绝的 FPS。

#### 真正的后端选择机制

`E/exportPlanner.ts#ExportBackend` 定义：

```text
ffmpeg-direct
ffmpeg-filtergraph
ffmpeg-webm-transcode
remotion-frame-render
webm-fallback
```

但实际生产执行过程由 `E/exportJobs.ts#tryBuildFiltergraphExport` 的结果控制。

```text
prepared 有值
    → filtergraph

prepared 为 null
    → 满足回退条件时使用 webm
```

`startExportJob` 和 `executeProductionRunExport` 虽然调用 `planExport`，没有消费其返回值来选择后端。

此外：

- 无法解析成可用本地素材时，可以进入 WebM 回退。
- 清单结构无效会直接抛错。
- 素材探测失败会直接抛错。
- 滤镜图编译异常会记录错误并返回 `null`。

#### 音频配置的二次生成

Renderer 请求最初使用：

```ts
audioCodec: 'none'
audioMode: 'mute'
```

主进程执行：

```text
probeExportAssets
    → anyHasAudio
    → profileWithAudio
```

探测到音频时，配置更新为 AAC、mixdown、192 kbps。

`E/ffmpegFiltergraph.ts#buildAudioGraph` 生成视频原声及独立音频的裁剪、延迟、音量、淡入淡出和混音逻辑。

WebM 回退的主进程转码则走无音频配置。

因此，读 Renderer 初始清单中的 `audioMode: mute`，不能直接推断默认导出一定静音。

#### 执行图

`E/ffmpegFiltergraph.ts#FfmpegFiltergraphPlan`

```ts
{
  inputs: FfmpegFiltergraphPlanInput[]
  filterComplex: string
  videoOutputLabel: string
  audioOutputLabel?: string
  warnings: string[]
}
```

任务准备完成后，`E/exportJobs.ts#preparedFiltergraphExports` 以 job ID 保存执行清单和已经编译的滤镜图。

文字 PNG 写入后，使用实际文件输入再次生成图。该内存执行态与持久化审计清单不是同一种可恢复对象。

#### 导出审计清单

`E/exportAuditManifest.ts#createExportAuditManifest`：

- 克隆原始 timeline。
- 采用有效 profile。
- 保存执行 backend。
- 以 `sourceDigest` 替代素材定位字符串。
- 以 `contentDigest` 替代文字 PNG Base64。
- 进行校验和深冻结。

这里的 `sourceDigest` 来自素材定位字符串的摘要，不能直接等同于素材文件字节的内容哈希。

任务持久化时：

```text
manifest.json
    └─ ExportAuditManifestV1

job.json
    └─ ExportJobSnapshot
         └─ manifest: ExportAuditManifestV1
```

这就是同一导出审计清单在磁盘上的两份表示。

---

### 5.7 ⑥ Agent / MCP 读视图与提案预览

| 编号 | 表示名称及精确定义 | 生命周期 | 由谁写 | 由谁读 | 与编辑真源的差异及漂移风险 |
|---|---|---|---|---|---|
| 34 | 完整 Agent 读视图 `A/timelineRead.ts#projectedTimelineFields` | 单次读取 | `T/agent/timelineCapabilityTarget.ts#projectTimeline` | `A/timelineRead.ts#timelineReadResultSchema`、`electron/capabilityCore/mcpCapabilityProjection.ts#TIMELINE_READ_MCP_ADAPTER` | 隐藏素材 URL 和项目画幅，派生源窗口、有效样式、内容版本 |
| 35 | 区间读视图 `A/timelineRead.ts#timelineRangeSchema` | 单次区间查询 | `T/agent/timelineCapabilityTarget.ts#executeTimelineReadTarget` | `A/timelineRead.ts#timelineReadResultSchema` | 仅输出相交媒体和文字，不输出完整转场和全局状态 |
| 36 | 单帧 JPEG 及缓存 `A/timelineRead.ts#previewResultSchema`、`T/agent/timelineFrameRead.ts#lastFrame` | 单个已完成帧，受项目生命周期限制 | `W/export/timelineWebmExport.ts#renderTimelineFrame` | `T/agent/timelineFrameRead.ts#readTimelineSurface`、`A/timelineRead.ts#splitPreview` | Canvas 像素结果，缓存键额外包含画幅及播放 URL 版本 |
| 37 | 编辑计划与内核预演 `A/timelineRead.ts#timelineEditPlanSchema`、`T/kernel/timelineKernel.ts#TimelineApplyResult` | 计划创建至应用或失效 | `T/agent/timelineCapabilityTarget.ts#previewPlan`、`T/kernel/timelineKernel.ts#applyTimelineOperations` | `T/agent/timelineCapabilityTarget.ts#applyPlan` | `validateOnly` 生成预演轴，依赖基准 revision |
| 38 | 编辑差异视图 `A/timelineRead.ts#timelineDiffResultSchema` | 提案或应用回执 | `T/agent/timelineCapabilityTarget.ts#projectTimelineDiff` | `A/timelineWrite.ts#timelineWriteResultSchema` | 仅输出路径、变化类型，过滤 URL，最多 4096 项 |
| 39 | 居民助手提案色带及摘要 `T/agent/timelinePlanPreview.ts#TimelinePlanPreviewBand`、`T/agent/timelinePlanSummary.ts#TimelinePlanLine` | 待审核操作存在期间 | `T/agent/timelinePlanPreview.ts#timelinePlanPreviewBands`、`T/agent/timelinePlanSummary.ts#timelinePlanLines` | `T/agent/TimelinePlanPreviewLayer.tsx#TimelinePlanPreviewLayer`、`W/ai/resident/timelineAgentSurface.tsx#useTimelinePlanRows` | 从操作重新预演，未在该视觉函数传入计划 revision，有损表达转场修改 |
| 40 | MCP 传输与应用内语义投影 `electron/capabilityCore/mcpCapabilityProjection.ts#TIMELINE_EDIT_MCP_ADAPTER` | 单次工具交互 | `electron/capabilityCore/mcpCapabilityProjection.ts#parseDerivedCall`、`A/verbs/verbProjections.ts#editTimelineHostFill` | `W/capability/capabilityApplyHandler.ts#handleCapabilityApply`、`electron/capabilityCore/mcpCanonicalToolResult.ts#buildCanonicalMcpToolResult` | 租约、操作别名、计划身份和结构化返回经过多层投影 |

#### 完整读视图

`T/agent/timelineCapabilityTarget.ts#projectTimeline` 返回：

```ts
{
  revision,
  fps,
  scale,
  playheadFrame,
  durationFrames,
  valid,
  diagnostics?,
  tracks,
  textClips,
  transitions
}
```

每个媒体片段通过 `compactClip` 转换：

```ts
{
  id,
  type,
  trackId,
  sourceNodeId,
  label,
  startFrame,
  endFrame,
  durationFrames,
  sourceWindow,
  text?,
  framing?,
  audio?,
  sourceAvailable
}
```

与编辑模型的主要差异：

| 编辑模型 | Agent 读视图 |
|---|---|
| `url`、`thumbnailUrl` | 删除 |
| 是否有 URL | `sourceAvailable: Boolean(clip.url)` |
| `offsetStartFrame`、`offsetEndFrame`、`frameCount` | 转为 `sourceWindow` |
| 图片源窗口 | `null` |
| 视觉取景 | 补齐有效 framing |
| 音频 | 原数据存在时解析 |
| `sourceAspectRatio` | 不输出 |
| 项目 `previewAspect` | 不输出 |
| 文字 rotation | 不输出 |
| 文字字体和变换 | 补入解析后的字体、位置和缩放 |

`sourceAvailable` 只证明片段有 URL 字符串，不能证明地址可访问或文件可解码。

#### MCP 读工具的三种输入

`A/modelFacingTools.ts#projectMcpTool` 明确保留 `nomi_timeline_read` 的三种互斥输入形态。

| 输入，省略租约字段 | 映射操作 |
|---|---|
| `{}` | `read_timeline` |
| `{startFrame, endFrame}` | `inspect_timeline_range` |
| `{frame}` | `preview_timeline` |

单帧视觉读取的返回包含项目 ID、帧、revision、画幅及 JPEG 结果。

`T/agent/timelineFrameRead.ts#snapshot` 的缓存键为：

```ts
[
  projectId,
  revision,
  aspectRatio,
  frame,
  playbackRevision
]
```

这段代码说明，单靠时间轴内容 revision 不足以唯一确定当前像素画面。

MCP 输出通过 `buildCanonicalMcpToolResult` 转换为 JSON 文本及结构化结果。单帧视觉读取额外通过 `splitPreview` 分离图片内容和元数据。

#### 提案预演存在两种入口

| 正式提案预演 | 居民助手色带预演 |
|---|---|
| `T/agent/timelineCapabilityTarget.ts#previewPlan` | `T/agent/timelinePlanPreview.ts#previewTimelinePlan` |
| 传入 `expectedRevision: plan.baseRevision` | 仅传入 `validateOnly: true` |
| 使用完整计划 | 从待审核工具中抽取 operations |
| 返回预演轴、诊断、diff | 生成变化区域及视觉色带 |
| 执行严格计划契约 | `timelinePlanOperations` 逐项过滤无法解析的操作 |

色带中的转场逻辑位于 `T/agent/timelinePlanPreview.ts#transitionBands`。

它只展示新增端点组合，缺省持续时间用 1 帧。实际渲染器的缺省转场时长为最多 15 帧，同时还会检查两侧片段长度。

同一对片段修改已有转场类型、移除转场等行为，不能由当前新增边色带完整表达。

---

### 5.8 ⑦ 其他业务投影

| 编号 | 表示名称及精确定义 | 生命周期 | 由谁写 | 由谁读 | 与编辑真源的差异及漂移风险 |
|---|---|---|---|---|---|
| 41 | 助手选区、素材源区间引用 `W/ai/resident/residentContextSnapshot.ts#ResidentTimelineClipSelection`、`#ResidentTimelineTextSelection` | 发送对话上下文或查询期间 | `W/ai/resident/residentContextSnapshot.ts#residentSelectionInput`、`T/agent/mediaToolCall.ts#sourceRangeUsages` | `W/ai/resident/ResidentComposerContext.tsx#captureResidentSendContext`、`T/agent/mediaToolCall.ts#applyMediaToolCall` | 仅保留选区身份或素材使用区间，不具备完整时间轴语义 |
| 42 | Production Run 成片合同及组装快照 `P/timelineSubtitleTransitionContract.ts#DraftFilmTimeline` | 组装验收及制作档案 | `P/timelineSubtitleTransitionContract.ts#draftFilmTimelineFromState`、`electron/productionRun/productionRunDriverOps.ts#createDriverOps` | `P/timelineSubtitleTransitionContract.ts#validateDraftFilmTimeline`、`#assertDraftFilmReady`、`W/capability/capabilityApplyHandler.ts#handleCapabilityApply` | 将来源节点 ID 转为 shotId，媒体时长与普通轴不同，要求唯一与连续 |

#### Production Run 是额外重要的一份时间轴合同

`P/timelineSubtitleTransitionContract.ts#DraftFilmTimeline`

```ts
{
  fps,
  durationFrames,
  clips: [
    {
      shotId,
      startFrame,
      endFrame
    }
  ],
  subtitles: [
    {
      startFrame,
      endFrame,
      text,
      style
    }
  ],
  transitions: [
    {
      fromShotId,
      toShotId,
      type,
      durationFrames?
    }
  ]
}
```

实际转换：

```text
TimelineClip.sourceNodeId → DraftFilmClip.shotId

fromClipId → 查询对应片段 → sourceNodeId → fromShotId
toClipId   → 查询对应片段 → sourceNodeId → toShotId
```

合同的 `durationFrames` 来自全部媒体轨末帧，不包含独立文字末帧。

验收要求包括：

- 视觉片段有唯一 `shotId`。
- 片段从第 0 帧开始连续覆盖成片。
- 不允许剪辑间隔或视觉时间重叠。
- 转场连接相邻镜头。
- 显式转场不能重复。
- 字幕不得超出成片时间。

`assertDraftFilmReady` 在上述基础上进一步要求：

- 时长 25–35 秒。
- 至少 6 个镜头。
- 至少 1 条字幕。
- 至少 2 个显式转场，包括已显式声明的硬切。

`W/capability/capabilityApplyHandler.ts#handleCapabilityApply` 只在带有效 `runId` 的制作导出中执行这套成片验收。

组装阶段记录：

```text
.nomi/runs/{runId}/timeline-v{planVersion}.json
```

写入对象包含 `arrangement` 与 `timelineContract`。

后续 `production.export` 和 `production.capture-export` 会重新读取当前 Workbench Store，再生成清单或 Canvas 输入。因此组装时保存的合同和实际导出时读取的时间轴可能处于不同编辑时刻。

`E/exportJobs.ts#executeProductionRunExport` 还会在制作运行目录写入：

```text
manifest.json
export-execution.json
```

后者包含构建身份、后端、审计清单摘要以及输出信息。

---

### 5.9 独立或相邻模型，不计入上述 42 项主轴表示

| 编号 | 名称与定义 | 生命周期 | 由谁写 | 由谁读 | 边界 |
|---|---|---|---|---|---|
| X1 | `C/nodes/clipNodeModel.ts#ClipNodeMeta` | 画布节点生命周期 | `C/nodes/ClipNode.tsx#ClipNode`、`C/nodes/clipNodeSequence.ts#clipNodeMetaFromTimeline` | `C/nodes/clipNodeModel.ts#readClipNodeMeta` | 独立节点内剪辑内容 |
| X2 | `C/nodes/clipNodeModel.ts#clipNodeTimeline` | 节点编辑与导出期间 | `C/nodes/clipNodeSequence.ts#clipNodeTimelineFromMeta` | `C/nodes/ClipNodeTimeline.tsx#ClipNodeTimeline`、`C/nodes/clipNodeExport.ts#buildClipNodeExportTasks` | 复用 TimelineState 的混合单轨投影 |
| X3 | `C/nodes/director/model/directorTypes.ts#DirectorProject` | 导演台工程生命周期 | `C/nodes/director/model/directorStore.ts#createDirectorStore`、`C/nodes/director/DirectorNode.tsx#DirectorNode.handleProjectChange` | `C/nodes/director/model/timelineTracks.ts#buildTimelineTracks` | 独立三维工程与动画模型 |
| X4 | `electron/video/shotTimeline.ts#ShotBoundary` | 拉片分析任务 | `electron/video/shotTimeline.ts#buildShotBoundaries` | `electron/video/shotTimeline.ts#assignSegmentsToShots`、`electron/video/deconstructVideo.ts#runDeconstruction` | 源视频分析时间段，按秒处理 |
| X5 | `electron/video/transcriptCache.ts#ProjectedTranscriptSegment` | 转录查询和缓存期间 | `electron/video/transcriptCache.ts#projectTranscriptSegments` | `electron/video/understanding.ts#readTranscript` | 将转录秒数转换为项目帧，读取持久化项目 FPS 及资产引用 |
| X6 | `P/previewExportRequest.ts#PreviewExportState` | 预览导出期间 | `P/previewExportRequest.ts#publishPreviewExportState`、`P/TimelinePreview.tsx#TimelinePreview` | `src/ui/app-shell/shell/ShellTopBar.tsx#ShellTopBar`、`P/previewExportRequest.ts#usePreviewExportState` | 只有状态、进度和取消信息，不保存时间轴内容 |

另外，`W/taskCenter/exportJobTaskCenter.ts#buildExportJobTaskRows` 会把导出任务投影为任务中心列表行，供 `TaskCenterButton`、`TaskCenterPanel` 消费。这属于导出任务的展示投影，没有生成新的剪辑内容。

`electron/projects/projectOpenTimeline.ts`、`W/project/projectOpenTimeline.ts` 中的 timeline 指项目打开性能追踪，也不属于视频剪辑数据。

---

## 6. 表示之间的完整转换流向

```mermaid
flowchart TD
    SB["分镜方案 StoryboardPlan<br/>aspectRatio / shots"]
    GEN["画布节点 GenerationCanvasNode<br/>result / history / meta"]
    AS["素材库 AssetRef"]
    FR["画布框 groupId"]
    PLAN["StoryboardTimelineUnit[]<br/>nodeId / shotIndex / role"]
    FP["FrameTimelineUnit[]"]
    CLIP["TimelineClip<br/>sourceAspectRatio / sourceNodeId"]
    AD["采纳桥 AdoptionPlacement[]"]
    STORE["Workbench Store<br/>timeline"]
    ASPECT["previewAspect<br/>ratio / source"]
    LIVE["实时播放头<br/>SeekEpoch / Playing"]
    HIST["Undo / Redo<br/>DetachedClips"]
    SAVE["WorkbenchProjectPayload"]
    DISK["project.json<br/>备份"]
    PRE["PreviewStagePlayer<br/>活动片段 / 渲染键"]
    DOM["TimelinePreview<br/>DOM / Media / Audio"]
    URL["解析播放 URL 后的 TimelineState"]
    MAN["RendererRenderManifestRequest"]
    PNG["文字透明 PNG"]
    MAIN["NomiRenderManifestV1"]
    FF["FfmpegFiltergraphPlan"]
    CAN["Canvas 逐帧合成"]
    WEBM["WebM 临时输入"]
    MP4["MP4"]
    AUD["ExportAuditManifestV1"]
    JOB["ExportJobSnapshot<br/>manifest.json / job.json"]
    READ["Agent 完整读视图 / 区间 / JPEG"]
    EDIT["编辑计划与 validateOnly"]
    BAND["提案色带 / 摘要"]
    RUN["DraftFilmTimeline<br/>制作合同"]
    CN["ClipNodeMeta<br/>混合单轨投影"]
    DIRECTOR["DirectorProject<br/>独立三维时间轴"]

    SB -->|"生成画幅参数"| GEN
    GEN --> PLAN
    FR --> FP
    PLAN --> CLIP
    FP --> CLIP
    GEN -->|"单节点"| CLIP
    CLIP --> AD
    AD --> STORE
    AS -->|"buildClipFromAssetRef"| STORE
    AD -->|"首视觉素材匹配"| ASPECT
    AS -->|"首视觉素材匹配"| ASPECT

    STORE <-->|"历史旅行与恢复"| HIST
    STORE --> SAVE
    ASPECT --> SAVE
    LIVE --> SAVE
    SAVE --> DISK
    DISK -->|"normalize / restore"| STORE
    DISK -->|"恢复已保存画幅"| ASPECT

    STORE --> PRE
    LIVE --> PRE
    PRE --> DOM
    ASPECT --> DOM

    STORE --> URL
    GEN --> URL
    URL --> MAN
    ASPECT --> MAN
    STORE --> PNG
    PNG --> MAN
    MAN --> MAIN
    MAIN --> FF
    FF --> MP4

    URL --> CAN
    ASPECT --> CAN
    CAN --> WEBM
    WEBM --> MP4

    MAN --> AUD
    MAIN --> AUD
    AUD --> JOB

    STORE --> READ
    LIVE --> READ
    CAN -->|"单帧 JPEG"| READ
    READ --> EDIT
    EDIT -->|"审核预览"| BAND
    EDIT -->|"正式应用"| STORE

    STORE --> RUN

    CN -->|"独立导出结果"| GEN
    DIRECTOR -->|"截图或视频产物"| GEN
```

图中需要重点关注的缺失连接是：

```text
StoryboardPlan.aspectRatio
    ── 未形成排片画幅合同 ──
WorkbenchStore.previewAspect
```

另一个关键边界是 `TimelineState` 到 Canvas 和 FFmpeg 的渲染分叉。两条路径共享上游部分输入，后续存在独立的几何、音频和编码参数计算。

---

## 7. 多份表示带来的五项结构性债

### D1. 成片画幅缺少贯穿创作、编辑和导出的统一身份

**优先级：P0，直接关联 W1-E。**

代码证据：

- `electron/shared/storyboard/storyboardShotScope.ts#effectiveShotAspect`
- `C/agent/storyboardTimelinePlan.ts#StoryboardTimelineUnit`
- `P/previewAspectRatios.ts#matchFirstVisualAspect`
- `T/kernel/timelineKernel.ts#timelineRevision`
- `W/export/renderManifest.ts#dimensionsForPreset`

当前至少存在三份不同来源的画幅事实。

1. 分镜希望生成的画幅。
2. 素材实际生成出的固有画幅。
3. 用户预览及导出使用的成片画幅。

其中第一项无法通过排片对象传递到第三项。第三项又没有进入时间轴内容 revision。

**可见后果：**

- 明确设为 16:9 的分镜仍可能导出方片。
- 首个占位图能够决定整片画幅。
- 已有视觉内容能够长期保留旧画幅。
- Agent 基于旧画幅读到的内容版本，在用户修改画幅后仍可能有效。

**已完成内存验证。**

---

### D2. 编辑层时间窗口有多套维护规则，UI 与 Agent 会产生不同结果

**优先级：P0。**

代码证据：

- `T/timelineEdit.ts#resizeClipEdge`
- `T/kernel/timelineKernel.ts#applyTrim`
- `T/timelineMath.ts#normalizeClip`
- `T/timelineVisualFeedback.ts#resolveTimelineSourceWindow`
- `W/export/renderManifest.ts#buildClip`

同一个媒体片段同时存储时间轴边界、素材全长及两端裁剪量。UI 和内核各自维护这些数据。

构造输入：

```text
type = video
startFrame = 90
endFrame = 150
frameCount = 90
offsetStartFrame = 10
offsetEndFrame = 20
```

原始可见区间为 `[90,150)`，源窗口为 `[10,70)`。

**内存实证：**

| 操作 | UI `resizeClipEdge` | Agent `applyTrim` |
|---|---|---|
| 左边缘向前延长 30 帧 | `[60,150)`，offsetStart = 0 | `[80,150)`，offsetStart = 0 |
| 右边缘延长 10 帧 | `[90,160)`，offsetEnd = 10 | `[90,150)`，offsetEnd = 20 |

左侧延长时，UI 允许开始位置继续向前移动，同时把源偏移截到 0。内核使用现有左侧素材手柄限制延长范围。

右侧延长时，内核按当前已裁剪的源末端计算上限，UI 则允许释放已裁掉的右侧素材。

这会让同一个剪辑意图在手动操作和 Agent 操作中得到不同时间结构，随后又被预览反馈和导出清单分别解释。

---

### D3. 片段身份、素材身份、节点身份和分镜身份承担了互相冲突的职责

**优先级：P0。**

代码证据：

- `T/buildClipFromAssetRef.ts#buildClipFromAssetRef`
- `T/addAssetToTimeline.ts#addAssetToTimelineEnd`
- `T/timelineEdit.ts#addClipAtFrame`
- `W/adoption/adoptionApply.ts#buildAdoptedTimeline`
- `W/export/renderManifest.ts#resolveAssetIds`
- `P/timelineSubtitleTransitionContract.ts#draftFilmTimelineFromState`

#### 实证 A：素材重复贴尾可以产生重复片段 ID

`addAssetToTimelineEnd` 先按 `startFrame: 0` 构造片段，之后才计算真实轨尾。

`addClipAtFrame` 调整片段位置时没有重新生成 ID。

对同一图片素材连续执行两次对应的纯函数组合：

```text
第一个片段
  id = clip-asset:same-image-0
  startFrame = 0

第二个片段
  id = clip-asset:same-image-0
  startFrame = 90
```

两个片段位置不同，ID 完全相同。

批量采纳的 `buildAdoptedTimeline` 会拦截重复 ID，素材直接插入路径没有经过这项检查。

这也会影响按 `clip.id` 构建映射的导出、编辑定位和 Agent 验证。

#### 实证 B：分割片段后制作合同出现重复镜头

同一视频片段通过 `T/timelineEdit.ts#splitClipAtFrame` 分割后，两段保留同一来源节点。

转换为 `DraftFilmTimeline` 后：

```json
[
  { "shotId": "nB", "startFrame": 90, "endFrame": 120 },
  { "shotId": "nB", "startFrame": 120, "endFrame": 150 }
]
```

`P/timelineSubtitleTransitionContract.ts#validateDraftFilmTimeline` 实际返回重复镜头错误。

普通编辑层允许对同一素材进行分割和复用，制作验收层却将来源节点身份作为唯一镜头身份。

---

### D4. 画布删除恢复需要维护媒体、文字、转场和暂存之间的额外一致性

**优先级：P1。**

代码证据：

- `C/store/canvasTimelineBridge.ts#reconcileTimelineForNodeSetChange`
- `T/timelineEdit.ts#detachClipsBySourceNodeIds`
- `T/timelineEdit.ts#stashDetachedClips`
- `T/timelineEdit.ts#takeDetachedClips`
- `T/timelineEdit.ts#reattachClips`

构造：

```text
节点 nA → 片段 A
节点 nB → 片段 B

转场 A → B，dissolve

字幕 cap
  sourceNodeId = nA
```

同时删除 nA、nB，再一起恢复。

**内存实证结果：**

| 时刻 | 媒体 | 转场 | 字幕 |
|---|---|---|---|
| 删除前 | A、B | 一条 A→B | cap |
| 删除后 | 空 | 空 | cap 仍存在 |
| 恢复后 | A、B | **两条相同 A→B** | cap |

重复转场产生的机制：

1. `stashDetachedClips` 按来源节点分桶。
2. 每个来源条目保存同一批 `detached.transitions`。
3. `takeDetachedClips` 使用 `flatMap` 合并各来源转场。
4. `reattachClips` 只与恢复前已有转场比较，没有对本次恢复集合内部去重。

最终导致一条原始转场在恢复后出现两次。

同时删除媒体并没有清除它的分镜字幕。该行为是否符合长期产品语义还需要由重构方案明确，但当前数据行为已经可以确认。

---

### D5. 预览、Canvas、FFmpeg 和审计清单具备独立的输出解释规则

**优先级：P0，直接影响所见即所得。**

代码证据：

- `P/TimelinePreview.tsx#TimelinePreview`
- `T/textOverlayCanvas.ts#drawTextBox`
- `W/export/renderManifest.ts#buildRenderManifestRequest`
- `W/export/timelineWebmExport.ts#drawTimelineFrame`
- `E/exportJobs.ts#tryBuildFiltergraphExport`
- `E/exportPlanner.ts#planExport`
- `E/ffmpegFiltergraph.ts#compileFfmpegFiltergraph`
- `E/exportAuditManifest.ts#createExportAuditManifest`

已确认的差异：

| 维度 | 当前分叉 |
|---|---|
| 目标尺寸 | Renderer 清单、Canvas 固定宽度、主进程回退反推档位分别计算 |
| 音频 | DOM 预览与 FFmpeg 支持原声和配乐，Canvas WebM 回退为无声 |
| 文字 | DOM 原生折行、Canvas 手动折行、FFmpeg 读取预栅格化 PNG |
| 转场 | 类型和选择器提供五类，当前只有两种混合效果真正执行 |
| FPS | 编辑层接受正有限数值，主进程清单要求 1–120 整数 |
| 后端 | `ExportPlan` 声明五种后端，实际执行主要由是否得到 prepared filtergraph 决定 |
| 审计 | 保存有效 profile 和原始时间结构，但不保存可直接重建执行图的全部素材定位及 PNG 数据 |

其中已经通过纯函数实算确认，方形 1080p 请求的 WebM 回退转码尺寸可能变为 720×720。

这说明目前的「导出成功」「清单合法」「预览正常」分别证明了不同阶段的局部成立，无法单独证明最终视频与剪辑预览保持一致。

---

## 8. 重构需要优先明确的模型边界

以下是建立在上述证据上的工程判断，尚未作为实现方案拍板。

| 优先级 | 需要明确的唯一所有权 | 当前冲突 |
|---|---|---|
| P0 | 成片画幅及输出规格 | 分镜方案、首素材自动匹配、项目画幅、导出参数 |
| P0 | 片段时间窗口和合法编辑规则 | UI `timelineEdit` 与 Agent `timelineKernel` |
| P0 | 片段实例、素材、来源节点、叙事镜头各自的身份 | `id`、`sourceNodeId`、`assetId`、`shotId` 混用 |
| P0 | 已确定的渲染规格及实际输出能力 | DOM、Canvas、FFmpeg、ExportPlan、审计合同 |
| P1 | 来源删除、替换、撤销的级联范围 | 画布 Store、主轴 Store、暂存、字幕、转场 |
| P1 | 内容版本覆盖的输出相关字段 | 时间轴哈希未包含项目画幅，单帧读取另建缓存键 |

对于 ClipNode 与 3D 导演台，重构应分别判断哪些能力值得共享。

ClipNode 与主轴均属于媒体剪辑，已经共享部分编辑代码和导出能力，值得优先核对时间窗口、轨道合同与渲染规格能否统一。

DirectorTimeline 面向场景动画、实体行为和相机时间，其独立领域模型有明确依据。它与主轴之间更适合先明确输出素材、时间单位、画幅和来源身份的交接合同。

---

## 9. 验证状态

| 项目 | 状态 |
|---|---|
| 指定 HEAD 校验 | 已验证，完整 SHA 一致 |
| 核心实体字段、类型和默认值 | 已通过源码验证 |
| 分镜、画布、框、素材库、拖放与 Agent 写入入口 | 已通过生产源码调用关系核查 |
| 持久化、恢复、预览与两条导出链 | 已通过源码验证 |
| W1-E 方图优先和已有画幅保留 | 已通过内存纯函数对照验证 |
| 1080p 方形请求在 WebM 回退中的尺寸变化 | 已通过尺寸函数验证 |
| 重复素材片段 ID | 已通过内存纯函数验证 |
| 删除恢复后的重复转场与字幕保留 | 已通过内存纯函数验证 |
| UI 与 Agent 裁剪差异 | 已通过内存纯函数验证 |
| 分割片段导致制作合同重复镜头 | 已通过内存纯函数验证 |
| W1-E 真实用户项目具体触发分支 | 尚未验证，缺少该次项目及导出现场数据 |
| Electron 实际播放、视觉截图、真实媒体解码与 FFmpeg 最终文件 | 未执行 |
| 文件修改 | 无 |

**最终判断：** 当前主时间轴确实有一个编辑内容真源，但围绕它存在多份保存状态、编辑内核、来源关联、预览和导出合同。视频体验整体重构最需要优先消除的是那些会改变创作者成片结果的语义分叉。W1-E 已经提供了一条可以复现的直接证据，说明这一问题从分镜交接到导出规格贯穿了整条制作链。