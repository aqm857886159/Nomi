# 03-renderers-and-parity.md

> **Nomi 视频体验整体重构 · 事实包 03**
>
> **代码基线** `4ba46d4430dedd40bd2470f52c8f6540f11cd138`，已通过 `git rev-parse HEAD` 核实。
>
> **分析方式** 全程只读。直接读取指定 Git 对象中的源码、测试、根因合同及提交历史，并在内存中执行从该提交提取的纯函数，核验画幅、转场、裁剪、字幕边界及 FFmpeg 滤镜图生成结果。未创建或修改任何文件。
>
> **验证边界** 本文区分源码事实、纯函数实测、仓库历史实测和尚待真机验证的风险。未运行会写入缓存或产物的完整测试套件，未启动 Electron，未重新编码真实视频。

## 0. 核心结论

Nomi 当前有三套实际承担成片表现的渲染实现，分别由 Chromium DOM、Chromium Canvas 2D 和主进程 FFmpeg 执行。它们共享同一份时间轴数据，但没有共享最终像素合成器。

| 维度 | A. 实时预览 | B. WebM / Agent 读帧 | C. FFmpeg MP4 |
|---|---|---|---|
| 执行环境 | Electron 渲染进程 | Electron 渲染进程 | Electron 主进程启动 FFmpeg |
| 画面合成 | DOM + CSS | HTMLCanvasElement 2D | FFmpeg filter_complex |
| 视频解码 | Chromium `<video>` | Chromium `<video>` + `VideoFrame` | FFmpeg 解码器 |
| 时钟 | 单视频媒体时钟，其他情况墙钟 | 主线程逐帧 seek + 定时器 | PTS、time_base、输出 fps |
| 图层 | 图片 → 视频 → DOM 文字 | 图片 → 视频 → Canvas 文字 | 白底 → 图片 → 视频 → PNG 文字 |
| 音频 | `<video>` 原声 + `<audio>` 配乐 | **无声** | AAC 混音或无音轨 |
| 转场 | 两个 DOM 媒体层 | 两次 drawImage | tpad + gbrp + blend |
| 字幕 | CSS 原生排版 | Canvas measureText / fillText | 全画幅 PNG + overlay |
| 输出 | 显示器上的实时画面 | WebM 或单帧 JPEG | H.264 MP4 |
| 硬件加速 | Chromium 自行决定 | Chromium 自行决定 | 当前命令固定 CPU libx264 |

**本次核查最重要的十项结论如下。**

1. **主预览是 DOM 渲染器。** 没有使用 Canvas 或 WebGL 作为成片实时合成器。
2. **#1913 已合入。** 单视频播放改由 `video.currentTime` 驱动，删除了 0.3 秒漂移硬寻道机制。
3. **时间轴视频片段已使用胶片条。** 当前 `TimelineClip.tsx` 不再为每个视频片段挂载 `<video preload="metadata">`。
4. **分镜画幅和成片画幅属于两份独立状态。** 分镜的 `16:9` 不会自动锁定成片的 `16:9`。首个方形视觉素材可以将项目画幅自动设为 `1:1`。
5. **WebM 路径确定丢失全部音频。** 即使原来的时间轴包含视频原声和 BGM，主进程转 MP4 时也明确使用 `-an`。
6. **WebM 回转 MP4 还存在两个可复现的尺寸错误。** 方形 1080p 会被重新解释成 720×720，21:9 的 720p 会被重新解释成 2520×1080。
7. **时间轴只声明五种转场。** 实际具备连续视觉效果的只有 `dissolve` 和 `fade`。`match_cut`、`whip_pan` 最终硬切。
8. **转场没有使用真实素材余量。** 三条路径都以冻结出镜末帧为核心，总时长不因转场缩短。
9. **字幕存在明确的时间边界差异。** DOM / Canvas 使用半开区间，FFmpeg 文字 overlay 使用闭区间。字体、折行、底色、圆角也没有达到像素一致。
10. **当前导出的主要架构瓶颈有历史实测证据。** 连续转场重复处理此前已合成的全部画面，独立验收曾测得同一条 15 秒视频从无转场的 1.9 秒增至 12 个转场的 421.8 秒。字幕输入时长问题已经修复，转场累积成本仍在。

### 0.1 证据标记

- **【源码确认】** 指定 HEAD 可以直接确定的行为。
- **【纯函数实测】** 本次直接执行指定 HEAD 中的纯函数所得结果。
- **【历史实测】** 仓库已记录的真实素材、真实 FFmpeg 或真实 Chromium 测量。
- **【已修复】** 当前 HEAD 已包含对应修复实现及回归证据。
- **【待实测】** 有明确代码依据的风险，尚未完成端到端像素、波形或跨平台验证。

### 0.2 路径约定

为方便逐项定位，下文使用以下仓库相对路径缩写。行号全部对应指定 HEAD。

| 缩写 | 仓库相对目录 |
|---|---|
| `W/` | `src/workbench/` |
| `P/` | `src/workbench/preview/` |
| `T/` | `src/workbench/timeline/` |
| `X/` | `src/workbench/export/` |
| `E/` | `electron/export/` |
| `R/` | `docs/fixes/` |
| `O/` | `docs/engineering/concept-owners/` |

文中 `文件#符号 L起–止` 表示具体源码定位。

---

# 1. 三套渲染引擎全景

## 1.1 共同的数据模型

三条路径共同消费 `TimelineState`。

**源码**

- `T/timelineTypes.ts#TimelineTrackType` L3–5
- `T/timelineTypes.ts#TimelineClip` L32–52
- `T/timelineTypes.ts#TimelineTextClip` L61–78
- `T/timelineTypes.ts#TimelineState` L80–92
- `T/timelineTypes.ts#TIMELINE_TRACK_DEFINITIONS` L94–99
- `T/timelineMath.ts#normalizeTimeline` L146–215

当前时间轴的正式媒体轨固定为三条。

| 顺序 | 轨道 | 内容 |
|---|---|---|
| 0 | `imageTrack` | 图片 |
| 1 | `videoTrack` | 视频及片内原声 |
| 2 | `audioTrack` | 独立音频、BGM |

字幕和标题使用独立的 `textClips[]`。转场使用 `transitions[]`。

`normalizeTimeline` 按固定轨道定义查找并规范化媒体轨。当前没有任意数量的视觉叠加轨、独立特效轨、可排序文字图层或关键帧轨道。

`TimelineClip` 目前可以表达：

- 时间轴起止帧 `startFrame`、`endFrame`
- 素材完整帧数 `frameCount`
- 素材两端裁掉的帧数 `offsetStartFrame`、`offsetEndFrame`
- 素材 URL、缩略图、来源节点
- 素材原始宽高比 `sourceAspectRatio`
- 片段音频处理 `audio`
- 取景参数 `framing`

没有正式的媒体片段 `playbackRate`、旋转、色彩校正、混合模式、透明度曲线或真实转场余量字段。

### 统一的时间轴区间

```text
媒体有效帧    startFrame ≤ f < endFrame
文字有效帧    startFrame ≤ f < endFrame

时间轴总帧数 D
= max(所有媒体 clip.endFrame，所有 textClip.endFrame)

时间轴总秒数
= D / fps
```

**证据**

- `T/timelineMath.ts#computeTimelineDuration` L218–228
- `T/timelineMath.ts#resolveActiveClipsAtFrame` L239–244
- `T/timelineMath.ts#resolveActiveTextClipsAtFrame` L246–249

音频尾巴和片尾字幕都可以撑长成片。转场没有参与总时长计算。

---

## 1.2 A. 实时预览渲染器

### A1. 渲染技术与 DOM 结构

**【源码确认】主预览使用 DOM 媒体元素及 CSS 合成。**

核心文件为 `src/workbench/preview/TimelinePreview.tsx`。

`TimelinePreview` 的实际结构可以简化为：

```text
stage <div>
├── canvas <div>                  背景和空态
├── <img>                         图片，z=1
├── TimelineTransitionLayer       图片转场，z=1
├── <video>                       视频，z=2
├── TimelineTransitionLayer       视频转场，z=2
├── <audio>                       隐藏的 BGM
└── text-layer <div>              文字，z=3
    ├── <div>                     普通字幕
    ├── OverlaySelectionBox       选中的文字
    └── <textarea>                编辑中的文字
```

名称包含 `workbench-preview-player__canvas` 的元素实际为 `<div>`。

| 位置 | 当前行为 |
|---|---|
| `P/TimelinePreview.tsx#TimelinePreview` L100–145 | 解析当前图片、视频、音频、转场与取景 |
| 同文件 L228–257 | 实测容器尺寸，监听布局变化 |
| 同文件 L399–405 | 计算图片和视频 CSS 取景样式 |
| 同文件 L419–463 | 舞台、背景、空隙提示 |
| 同文件 L474–493 | 图片和图片转场 |
| 同文件 L494–537 | 视频和视频转场 |
| 同文件 L538–548 | 隐藏 BGM `<audio>` |
| 同文件 L550–645 | 字幕、标题、编辑与选中状态 |

视频元素具有以下属性：

```tsx
<video
  crossOrigin="use-credentials"
  playsInline
  preload="auto"
  style={videoStyle}
/>
```

当前画面表现由这些机制完成：

- `object-fit: contain / cover`
- `transform: translate(...) scale(...)`
- 转场层 `opacity`
- 舞台 `overflow-hidden`
- DOM 字体、背景、边框
- Chromium 自身的视频解码与页面合成

没有发现主预览媒体内容上的统一颜色 `filter` 管线，也没有 WebGL shader、视频纹理合成器或逐帧 Canvas 绘制循环。

页面个别控件的模糊、阴影和选择效果属于编辑器 UI。

### A2. 舞台像素尺寸

**证据**

`P/previewStageLayout.ts#fitPreviewStageSize` L4–33。

默认舞台最大宽度为 `1040` CSS px。计算方式为：

```text
ratio = ratioWidth / ratioHeight
width = min(containerWidth, 1040, containerHeight × ratio)
height = width / ratio

最终 width、height 均向下取整
```

因此，即使用户选择 1080p 导出，预览也不会直接以 1920×1080 的实际输出像素进行显示。

这会影响：

- 字号的整数舍入
- 细线与边框宽度
- 亚像素平移
- 缩放采样
- 小尺寸文字的最小字号

### A3. #1913 合并后的播放时钟

**【已修复】**

提交 `ee72da767`，PR #1913。

历史故障是墙钟持续推进播放头，视频解码落后超过 0.3 秒后不断发生硬 seek，引发解码管线刷新与进一步卡顿。同时，预览组件此前存在逐帧 React 重渲染。

根因合同：

- `R/2026-12-13-preview-igpu-stutter.root-cause.json` L4–7、30–34
- `O/preview.media-clock-sync.json` L9–45

#### A3.1 `seekEpoch` 区分主动寻道和连续播放

`W/workbenchStore.ts#setTimelinePlayhead` L684–691。

```ts
setTimelinePlayhead(frame, source = 'seek')
```

| 操作 | 更新播放头 | 增加 `timelinePlayheadSeekEpoch` |
|---|---|---|
| 普通播放 tick | 是 | 否 |
| 用户拖动播放头 | 是 | 是 |
| 用户逐帧移动 | 是 | 是 |
| 跳到其他帧 | 是 | 是 |
| 重复设置相同帧 | 否 | 否 |
| 整体设置或恢复时间轴 | 是 | 是 |

整体设置与恢复证据：

- `W/workbenchStore.ts#setTimeline` L413–418
- `W/workbenchStore.ts#restoreTimeline` L700–705

`P/PreviewWorkspace.tsx#PreviewStagePlayer` L137–160 明确将自动推进标记为：

```ts
setTimelinePlayhead(frame, 'playback')
```

因此不再通过猜测媒体时间漂移量来识别用户是否拖动过播放头。

#### A3.2 素材时间与时间轴帧之间的换算

`W/player/timelinePlayback.ts#resolveVideoClipMediaTimeSeconds` L7–15。

```text
素材时间
= (offsetStartFrame + max(0, playheadFrame - startFrame))
  / max(1, fps)
```

反向换算由 `#resolveTimelineFrameFromMediaTime` L23–33 完成：

```text
时间轴帧
= clamp(
    startFrame + round(video.currentTime × fps) - offsetStartFrame,
    startFrame,
    endFrame
  )
```

`#buildClipPlaybackSyncKey` L40–46 使用：

```text
clip.id | mediaUrl | startFrame | offsetStartFrame
```

取景变化不会改变该身份，从而避免用户移动构图时触发视频重新寻道。

#### A3.3 什么时候写入 `currentTime`

**证据**

- `P/usePreviewVideoPlayheadSync.ts#usePreviewVideoPlayheadSync` L35–47
- `P/previewMediaSync.ts#syncMediaElementPlayhead` L64–148

当前允许同步的位置包括：

1. 暂停状态。
2. 媒体元素重新挂载。
3. 当前片段身份改变。
4. `seekEpoch` 改变。
5. 从暂停进入播放。

目标时间与当前时间差达到 `0.001` 秒时才写入。

媒体仍处在 `readyState === 0` 且目标时间非零时，额外注册一次 `loadedmetadata` 回调，再次应用目标时间。

持续播放期间，即使解码明显落后，也没有原来的 0.3 秒强制 seek 分支。

#### A3.4 主时钟状态机

**证据**

- `P/TimelinePreview.tsx` L141–171
- `P/previewMediaSync.ts#resolvePreviewMediaClockStatus` L150–193
- `T/useTimelinePlaybackClock.ts#useTimelinePlaybackClock` L77–136
- `T/useTimelinePlaybackClock.ts#advanceTimelinePlayback` L18–25

```text
requestAnimationFrame
        │
        ├── media-time
        │   └── 读取单个活动 video.currentTime
        │       → 换算时间轴帧
        │
        ├── buffering
        │   └── 冻结播放头
        │       → 清空累计小数帧
        │       → 重置墙钟起点
        │
        └── wall-clock
            └── 累计 elapsedMs × fps
                → 取整数帧，保留小数余量
```

| 场景 | 当前时钟 |
|---|---|
| 单个已就绪、正在播放的视频 | `media-time` |
| 视频正在 seek | `buffering` |
| 视频 `readyState < 2` | `buffering` |
| 视频元素未挂载完成 | `buffering` |
| 媒体身份或 seekEpoch 尚未应用 | `buffering` |
| 视频暂停但时间轴仍要求播放 | `buffering` |
| 视频转场双层 | `wall-clock` |
| 图片、无视频、空隙 | `wall-clock` |
| 活动视频已经 ended | `wall-clock` |

视频时钟模式下，时间轴跟随视频解码进度。转场和静态画面走另一条时间推进路径。

到达 `D` 后停止，`D-1` 是最后一个实际活动帧。

`P/TimelinePreview.tsx#togglePlayback` L355–363 在片尾重新开始播放时将播放头复位至 0。

### A4. `buildPreviewStageRenderKey` 离散指纹

**证据**

- `P/previewStageSnapshot.ts#buildPreviewStageRenderKey` L6–7、22–46
- `P/PreviewWorkspace.tsx#PreviewStagePlayer` L120–171
- `P/PreviewControlBar.tsx#PreviewTimecode` L64–84

主舞台订阅一个经过量化的字符串：

```text
playing
| seekEpoch
| pausedFrame
| 活动媒体 ID 与音量桶
| 转场端点与进度桶
| 活动文字 ID
```

具体规则：

| 字段 | 计算规则 |
|---|---|
| 播放状态 | `1 / 0` |
| 主动寻道 | `seekEpoch` |
| 暂停帧 | 暂停时记录准确帧，播放时固定 `-1` |
| 图片 | clip ID |
| 视频、音频 | clip ID + `round(gain × 1000)` |
| 转场 | 两端 clip ID + `round(progress × 60)` |
| 字幕 | 当前活动文字 ID |

稳定播放普通视频时，大部分连续帧具有相同的指纹，Zustand 可以跳过舞台组件重渲染。

时间码另行订阅播放头，显示到小数点后一位。

**仍存在的边界**

- selector 在 store 更新时仍会计算活动片段、文字、转场和增益。
- 非常长的转场存在多个播放帧共享一个进度桶的情况。
- FFmpeg 按自身 PTS 执行表达式，Canvas 按每个离散帧计算转场，二者没有使用该 60 桶量化。

### A5. BGM 与片内原声同步

**证据**

- `P/TimelinePreview.tsx` L83–85、173–181、538–548
- `P/usePreviewBgmPlayback.ts#usePreviewBgmPlayback` L24–70
- `P/previewMediaSync.ts#syncMediaElementAudio` L199–215
- `T/clipAudio.ts#resolvePreviewMediaVolume` L63–73

视频原声由活动 `<video>` 自己播放。独立 BGM 使用一个隐藏 `<audio>`。

两者共用 `syncMediaElementPlayhead`，具有相同的显式 seek 规则。

BGM 的实际驱动仍是：

```text
timelinePlaying = true   → audio.play()
timelinePlaying = false  → audio.pause()
```

音量差超过 `0.001` 才更新 `media.volume`。静音属性也仅在发生改变时写入。

**【待实测】音画同步仍有一个结构性风险。**

单视频发生解码缓冲时，播放时钟会冻结时间轴帧，但 `timelinePlaying` 没有因此自动变为 `false`。BGM hook 没有接入视频的 `buffering` 状态，也没有稳定播放期间的持续相位校准。

因此，视频长时间卡住、BGM 持续播放后，存在声音领先的可能。#1913 的回归测试证明删除了反复硬寻道，尚不能证明所有缓冲场景的音画长期同步。

### A6. 转场双层

`P/TimelineTransitionLayer.tsx#TransitionFrame` L34–119。

`P/TimelineTransitionLayer.tsx#TimelineTransitionLayer` L137–189。

视频转场时，常规主 `<video>` 被替换为两层媒体。

| 图层 | 采样帧 | 播放状态 |
|---|---|---|
| 出镜 A | `max(A.startFrame, A.endFrame - 1)` | 固定暂停 |
| 入镜 B | 当前 `playheadFrame` | 跟随 `playing` |

两层都有自己的媒体元素、URL 修复 hook、取景样式和音量处理。

转场中的视频不再作为单视频主时钟。实际转场曲线、音频边界和冻结帧问题见 G3、G4。

### A7. 缩略图与时间轴条现状

**【源码确认】`TimelineClip.tsx` 已无逐片视频元素。**

证据：

- `T/TimelineClip.tsx#TimelineClip` L53–55、238–277、383–427
- `T/timelineClipPreview.ts#resolveTimelineClipPreviewMedia` L27–47

当前视频片段调用：

```ts
useFilmstrip(clip.type === 'video' ? clip.url : '')
```

胶片条就绪后采用 CSS 背景图：

```text
backgroundImage    = 胶片条 JPEG
backgroundRepeat   = no-repeat
backgroundSize     = 完整源 frameCount 对应像素宽度
backgroundPosition = -offsetStartFrame 对应像素位置
```

片段被裁掉的开头对应背景图横向移动。

未就绪或抽取失败时使用可信静态缩略图，缺失时显示片段底色。选中状态也不会改回 `<video>`。

#### 胶片条生成链

- `src/media/useFilmstrip.ts#request` L18–59
- `src/media/useFilmstrip.ts#resolveFilmstripRequest` L77–109
- `electron/video/extractVideoFrame.ts#buildFilmstripArgs` L215–238
- `electron/video/extractVideoFrame.ts#extractVideoFilmstripToAsset` L241–280

```text
缓存键 = projectId + videoUrl
渲染进程并发上限 = 2
抽取格数 = 16
每格高度 = 54 px
```

FFmpeg 参数核心：

```text
fps = 16 / max(0.2, durationSeconds) × 1.02
scale=-2:54
tile=16x1
-frames:v 1
-q:v 5
```

主进程另有会话缓存和进行中请求去重。

`P/PreviewSourcePanel.tsx#ShotCover` L34–56 也复用胶片条缓存中的第一格。

**测试和历史证据**

- `T/timelineClipPreview.test.ts` L23–47
- `electron/video/buildFilmstripArgs.test.ts` L7–25
- 提交 `b967e0076`，胶片条归位项目缓存区与素材库真实首帧。

#### 仍然存在 `preload="metadata"` 的地方

需要区分以下使用场景。

| 位置 | 用途 |
|---|---|
| `T/TimelineMiniPreview.tsx` L118–135 | 生成画布的当前活动视频小窗 |
| `src/media/videoDurationProbe.ts` L13–39 | 插入素材时创建的临时元数据探测元素 |
| `T/TimelineClip.tsx` | 当前无视频元素 |
| `P/TimelinePreview.tsx` L494–521 | 主播放器使用 `preload="auto"` |

生成画布的小窗也不是完整主预览的缩小复刻。

`W/generation/GenerationWorkspace.tsx` L151–152 在时间轴展开时挂载 `TimelineMiniPreview`。

`T/TimelineMiniPreview.tsx` L21–51、106–151 的常规媒体固定 `aspect-video`、`object-contain`、静音、暂停同步。它没有主预览的文字层和 BGM，普通片段也没有应用完整取景样式。

### A8. 预览回归测试

| 测试 | 核查内容 |
|---|---|
| `P/previewPlaybackClockSync.test.tsx` L215 | 模拟 400ms 解码落后，持续播放零硬 seek |
| 同文件 L278 | `currentTime` 驱动播放头、缓冲暂停、显式 seek |
| 同文件 L376 | metadata 未就绪时的非零裁剪起点 |
| 同文件 L421 | 舞台重渲染与音量写入隔离 |
| 同文件 L498 | 非恒等取景才挂 transform |
| 同文件 L554–608 | 多消费端时钟矩阵及旧漂移阈值检查 |
| `T/useTimelinePlaybackClock.test.ts` L19–50 | 小数帧积累和播放终点 |

---

## 1.3 B. Canvas 离屏渲染器

### B1. 入口及实际触发条件

文件 `src/workbench/export/timelineWebmExport.ts` 同时承担：

1. WebM 录制。
2. Agent / MCP 的时间轴单帧读取。

另外，`textOverlayPng.ts` 使用类似的离屏 Canvas 为 FFmpeg 生成字幕 PNG。

这里的“离屏”指未挂到可见页面的 `HTMLCanvasElement`，当前没有使用 Worker 中的 `OffscreenCanvas`。

#### MP4 导出入口

`X/exportApi.ts#createTimelineExportManifest` L45–62。

`X/exportApi.ts#exportTimelineToMp4` L78–87、125–202。

实际执行顺序：

```text
解析时间轴素材 URL
    ↓
构造 render manifest
    ↓
提前栅格化所有文字 PNG
    ↓
desktop.exports.startJob()
    ↓
读取主进程返回的 backend
    ├── filtergraph
    │   └── finishTempInput(jobId)
    │       直接读取源文件导出
    │
    └── webm
        └── exportTimelineToWebm()
            → 分块上传
            → finishTempInput(jobId)
            → FFmpeg 转 MP4
```

**关键事实**：渲染进程没有自行决定哪种素材走 WebM。路由发生在主进程 `E/exportJobs.ts#startExportJob`。

| 条件 | 实际结果 |
|---|---|
| 所有素材能够本地解析，清单合法，探测成功，滤镜图编译成功 | `filtergraph` |
| 存在无法本地解析的素材 URL | 整条时间轴成为 WebM 候选 |
| 无媒体轨、无 assets，例如只有文字 | WebM 候选 |
| 主进程预编译 filtergraph 抛错 | 记录错误，返回 WebM 候选 |
| 清单结构校验失败 | 抛错 |
| 已解析素材 ffprobe 不可用 | 抛错 |
| 已解析素材读不出 | 抛错 |
| FFmpeg 真正编码失败 | 当前作业失败，没有重新启动 Canvas 录制 |

WebM 候选还需要通过审计清单校验。并非所有非法输入都可以成功降级。

详见 C2。

`X/exportApi.ts` L18、186–196 规定 WebM 数据按 **1 MiB** 分块发送。

L202–225 规定已有 WebM Blob 后，如果上传或转码发生非取消错误，会下载 WebM，并向调用方报告 MP4 失败。

#### Agent 单帧读取入口

`T/agent/timelineFrameRead.ts#readTimelineSurface` L25–41。

仅 `input.operation === 'preview_timeline'` 进入该路径。

```text
readTimelineSurface
    → snapshot
    → 检查单帧缓存
    → renderTimelineFrame
        → frameLayers
        → loadAssets
        → seekFrame
        → drawTimelineFrame
        → JPEG
    → 复核时间轴 revision
    → 返回结果
```

缓存键由以下字段组成：

```text
projectId
timelineRevision
aspectRatio
frame
playbackRevision
```

只缓存最近完成的一帧，且其生命周期信号必须仍然有效。不会共享其他调用者尚未完成的请求。

渲染完成后，如果时间轴在此期间变化，则返回 `capability_target_stale`。取消返回 `capability_cancelled`。

**测试**

`T/agent/timelineFrameRead.test.ts` L30–57。

### B2. Canvas 尺寸

`X/timelineWebmExport.ts#resolveExportCanvasSize` L58–79。

```text
width = max(320, floor(requestedWidth))
height = round(width × ratioHeight / ratioWidth)
```

`X/exportApi.ts` L169–173 固定传入：

- 720p → 宽度 1280
- 1080p → 宽度 1920

竖版、方形也按这个宽度展开。

例如：

| 设置 | 中间 Canvas 尺寸 |
|---|---:|
| 1080p，16:9 | 1920×1080 |
| 1080p，9:16 | 1920×3413 |
| 1080p，1:1 | 1920×1920 |
| 1080p，4:5 | 1920×2400 |
| 720p，9:16 | 1280×2276 |

这里已经与最终 MP4 profile 的尺寸定义出现差异。

### B3. 媒体加载及解码

`X/timelineWebmExport.ts#waitForMedia` L89–115。

`#loadAssets` L126–157。

完整 WebM 导出会提前加载所有轨道中的媒体片段。

| 媒体 | 加载规则 |
|---|---|
| 图片 | `new Image()`，按照 URL 去重 |
| 视频 | 每个 clip ID 创建独立的 `<video>` |
| 音频 | 没有加载分支 |
| 缺少 URL | 跳过 |
| 超时 | 单次等待 5000ms |

视频使用：

```ts
video.crossOrigin = 'anonymous'
video.muted = true
video.playsInline = true
video.preload = 'auto'
```

即使多个片段复用同一视频 URL，也会按照 clip ID 创建多个视频元素。

相比之下，Agent 单帧读取只加载当帧需要的图片、视频和转场端点。

### B4. 帧选择与精确采样

**【已修复】PR #1893，提交 `530376f3a`。**

证据：

- `X/timelineWebmExport.ts#frameLayers` L159–171
- `#seekFrame` L173–188
- `#renderTimelineFrame` L190–217
- `O/export.timeline-frame-sampling.json` L9–26
- `R/2026-12-12-timeline-frame-sampling.root-cause.json` L4–24

每帧首先构建图片和视频两个图层。

普通视频采样当前时间轴帧。转场时同时采样：

```text
A.sampleFrame = max(A.startFrame, A.endFrame - 1)
B.sampleFrame = 当前 frame
```

随后将每个视频 seek 到帧区间内部：

```text
start = (offsetStartFrame + frame - startFrame) / fps
time  = start + min(0.001, 0.25 / fps)
```

例如 60fps 的第 1 帧：

```text
理论起点 = 0.016666... 秒
实际 seek = 0.017666... 秒
```

这避免了容器以毫秒为时间基时，目标时间早于实际帧时间戳而读到上一帧。

`seekFrame` 等待 `seeked` 后还要求：

- `video.seeking === false`
- `readyState >= HAVE_CURRENT_DATA`
- 有效的 `videoWidth`、`videoHeight`
- `abs(currentTime - targetTime) < 0.5 / fps`

不满足时抛出 `Timeline frame unavailable`。

### B5. Canvas 2D 合成

**证据**

- `X/timelineWebmExport.ts#drawFramedMedia` L232–245
- `#drawClipMedia` L247–274
- `#drawTimelineFrame` L281–299

绘制顺序：

1. `clearRect`。
2. 填充背景，默认 `#ffffff`。
3. 绘制活动图片或图片转场。
4. 绘制活动视频或视频转场。
5. 绘制全部活动文字。

图片采用 `naturalWidth`、`naturalHeight`。

视频采用：

```ts
const decoded = new VideoFrame(video)
try {
  drawFramedMedia(
    context,
    decoded,
    decoded.displayWidth,
    decoded.displayHeight,
    size,
    clip,
  )
} finally {
  decoded.close()
}
```

使用 `VideoFrame` 固定已经解码的画面，避免脱离 DOM 的视频在首次绘制时仍呈现 poster。

取景采用 `computeFramedRect`，再调用：

```ts
context.drawImage(source, rect.x, rect.y, rect.width, rect.height)
```

转场设置 `globalAlpha` 进行合成。

文字统一调用：

`T/textOverlayCanvas.ts#drawTextBox` L19–61。

### B6. WebM 录制与音频

**【源码确认】WebM 导出完全无声。**

`X/timelineWebmExport.ts#exportTimelineToWebm` L334–454。

```ts
const stream = canvas.captureStream(options.timeline.fps)
const recorder = new MediaRecorder(stream, { mimeType })
```

未发现：

- `AudioContext`
- `MediaStreamAudioDestinationNode`
- `createMediaElementSource`
- `stream.addTrack(audioTrack)`
- Web Audio 混音
- BGM 或视频音频轨提取

`#resolveRecorderMimeType` L301–314 的选择顺序：

1. `video/webm;codecs=vp9`
2. `video/webm;codecs=vp8`
3. `video/webm`
4. 浏览器默认 MediaRecorder 格式

没有显式指定录制视频 bitrate 或硬件编码器。

主进程在 `E/ffmpegRunner.ts#transcodeWebmFileToMp4` L374–380 再次指定：

```ts
noAudio: true
```

因此 WebM → MP4 也没有恢复音频的机会。

### B7. 帧步进机制

`X/timelineWebmExport.ts` L373–445。

```text
recorder.start()

frame = 0
循环：
    await seekFrame(frame)
    drawTimelineFrame(frame)

    若 frame == D-1
        结束循环
    否则
        frame += 1
        setTimeout(tick, 1000/fps)

recorder.stop()
```

这是一条受墙钟、浏览器媒体解码和主线程调度共同影响的录制路径。

单次循环的实际时间约为：

```text
seek 耗时
+ 解码就绪等待
+ 绘制耗时
+ 定时器等待
+ 主线程调度延迟
```

没有使用指定 PTS 的编码队列，也没有逐帧向 MediaRecorder 确认编码成功。

**【待实测】**

- 录制时间可能超过时间轴名义时长。
- 播放器首次 seek 前已经启动录制。
- 最后一帧绘制完立即停止录制。
- 主线程阻塞可能影响捕获帧的数量和持续时间。
- 代码循环正好执行 D 次不能证明 WebM 内部正好有 D 个编码帧。

### B8. Agent 读帧的输出

`X/timelineWebmExport.ts#renderTimelineFrame` L190–230。

只接受：

```text
安全整数 frame
0 ≤ frame < D
```

长边目标为 768px，输出 `image/jpeg`，质量 `0.82`。

单帧读取的结果经过：

```text
Canvas 合成 → JPEG 编码 → Base64
```

它获得的是 Canvas 渲染器的结果。无法用来直接证明当前 DOM 舞台或最终 MP4 的实际像素。

### B9. 测试证据

| 测试 | 覆盖范围 |
|---|---|
| `X/timelineWebmExport.test.ts` L76–103 | dissolve、fade 黑色中点、未支持转场硬切 |
| 同文件 L110 | AbortSignal 取消录制 |
| 同文件 L262–296 | 单帧只加载活动素材、纯文字、排他结束帧、解码就绪 |
| `X/exportApi.test.ts` L38、76、145、183、241 | 后端路由、初始 profile、URL 解析、失败处理 |
| 同文件 L421、498 | filtergraph / WebM 取消 |
| `T/agent/timelineFrameRead.test.ts` L30–57 | 缓存、revision 变化、取消 |
| `tests/ux/timeline-frame-readback.e2e.mjs` L27–68 | 真实 Chromium，30/60fps 红绿蓝三帧读回 |

最后一项能检测相邻帧错误和首帧白屏，但测试的对象是 `renderTimelineFrame`，没有对 DOM 播放结果和 MP4 进行同帧比对。

---

## 1.4 C. 主进程 FFmpeg MP4 导出管线

### C1. 完整流水线

```text
ShellTopBar
  ↓
previewExportRequest.requestPreviewExport
  ↓
TimelinePreview.handleExport
  ↓
exportApi.exportTimelineToMp4
  ↓
resolveTimelinePlaybackUrls
  ↓
renderManifest.buildRenderManifestRequest
  ↓
textOverlayPng.renderTextOverlays
  ↓
IPC start-job
  ↓
exportJobs.startExportJob
  ↓
tryBuildFiltergraphExport
  ├── 解析本地素材
  ├── assertValidManifest
  ├── probeExportAssets
  │     └── mediaProbe / ffprobe
  ├── profileWithAudio
  ├── 再次 assertValidManifest
  └── compileFfmpegFiltergraph 预编译
  ↓
createExportAuditManifest
  ↓
planExport
  ↓
创建持久化导出任务
  ↓
写入字幕 PNG
  ↓
重新编译最终 filtergraph
  ↓
IPC finish-temp-input
  ↓
ffmpegRunner
  ├── renderFiltergraphToMp4
  └── transcodeWebmFileToMp4
  ↓
ffmpegCommandBuilder.buildWebmToMp4Args
  ↓
spawn FFmpeg
  ↓
partial MP4 → 正式 MP4
  ↓
任务完成回执
```

### C2. 从预览按钮到渲染清单

| 步骤 | 代码证据 | 实际职责 |
|---|---|---|
| 顶栏按钮 | `src/ui/app-shell/shell/ShellTopBar.tsx` L440–449 | 发起导出或取消 |
| 导出事件 | `P/previewExportRequest.ts#requestPreviewExport` L106–108 | 派发无画幅参数的事件 |
| 可导出判断 | 同文件 `#canExportPreviewTimeline` L17–19 | `D > 0` |
| 导出执行 | `P/TimelinePreview.tsx#handleExport` L289–318、347–351 | 读取当前项目、画幅、清晰度、质量、节点 |
| 解析素材 | `T/timelinePlaybackUrl.ts#resolveTimelinePlaybackUrls` L18–52 | 解析当前结果、历史结果、供应商 URL |
| 构建清单 | `X/renderManifest.ts#buildRenderManifestRequest` L153–207 | 生成 tracks、assets、transitions、profile |
| 文字栅格化 | `X/textOverlayPng.ts#renderTextOverlays` L16–32 | 生成 PNG Base64 |
| 桌面桥 | `electron/preload/mediaBridge.ts` L213–220 | IPC 方法映射 |
| IPC | `E/exportJobIpc.ts#registerExportJobIpc` L34–81 | 校验调用方及当前授权项目，转发任务 |

`X/renderManifest.ts#resolveAssetIds` L58–81 按来源节点与 URL 共同建立唯一素材映射。

同一节点生成的两个不同结果现在可以具有两个独立 asset ID；同一节点同一结果被切成多段仍共享素材。

`#buildClip` L118–139 将裁剪转换成源帧区间：

```ts
sourceStartFrame: clip.offsetStartFrame
sourceEndFrame: Math.max(
  clip.offsetStartFrame + 1,
  clip.frameCount - clip.offsetEndFrame,
)
```

**【已修复】** 旧实现曾把 `offsetEndFrame` 直接当成 `sourceEndFrame`，导致未裁片段得到非法源窗口，失去 FFmpeg 主路径。

回归证据：

- `X/renderManifest.test.ts` L73–122
- 同文件 L194–251，验证同节点不同 URL 不合并。

初始 renderer manifest 固定：

```text
container   = mp4
videoCodec  = h264
audioCodec  = none
audioMode   = mute
pixelFormat = yuv420p
```

其中音频值只是主进程探测前的初始状态。成功探测后会重新确定。

### C3. `filtergraph` 和 `webm` 的真实后端决策

**决定位置**

- `E/exportJobs.ts#tryBuildFiltergraphExport` L149–231
- `E/exportJobs.ts#startExportJob` L313–363

#### 第一阶段：判断能否直接读取素材

满足下列条件才继续构建 FFmpeg 计划：

- raw manifest、timeline、profile、assets 为对象。
- timeline tracks 非空。
- assets 非空。
- 全部资产类型为 image、video、audio。
- 所有资产 URL 都能解析到真实存在的本地文件。
- fps、durationFrames 有限且为正。

本地 URL 解析：

`electron/assets/localAssetFile.ts#absolutePathFromLocalAssetUrlAnyProject` L38–57。

它使用 `nomi-local://asset/` URL 自带的项目归属，因此跨项目拖入、仍指向原项目的素材可以进入 FFmpeg 主路径。

只要其中一个素材无法解析，整条时间轴都会失去该主路径。

#### 第二阶段：结构校验和探测

`E/exportManifest.ts#assertValidManifest` L285–321。

`E/exportJobs.ts` L176–203 先生成一份临时无音频清单并验证，之后执行实际探测，再更新 profile 并重新验证。

非法清单在这里直接抛错。

#### 第三阶段：预编译

`E/exportJobs.ts` L204–230。

先以合成的临时 PNG 路径预编译滤镜图，预编译成功后保存计划和警告。

预编译错误会记录：

```text
filtergraph_compile_failed_fell_back_to_webm
```

随后返回 `null`。

这里完成的是滤镜图字符串构造和代码级校验，没有实际启动 FFmpeg 来检查当前安装包是否具备所有滤镜。

#### 第四阶段：审计和作业创建

`E/exportJobs.ts` L329–355：

```ts
const backend = prepared ? "filtergraph" : "webm"
```

还存在两层保护：

- renderer 不允许直接提供 `absolutePath`。
- 存在未解析素材的 WebM 请求，需要符合现有 renderer 兼容清单特征。

`#isCurrentWebmTransitionRendererManifest` L93–98 检查 diagnostics warnings 中是否出现 `webm`、`capture`、`renderer`、`unresolved`、`unsupported tracks` 等文字。

当前 `X/renderManifest.ts` L24–28、168 默认生成的警告包含 `Renderer request`，符合该识别规则。

**额外发现**：这段兼容判断依赖警告文本内容。它会影响是否准许未解析素材进入 WebM 分支。

### C4. ffprobe 探测

`E/exportAssetProbe.ts#probeExportAssets` L68–100。

当前是明确的串行实现：

```ts
for (const [assetId, asset] of Object.entries(assets)) {
  if (asset.kind === "image") continue
  const probe = await probeMediaMetadata(...)
}
```

图片跳过。视频、音频逐个调用 FFprobe。

`E/mediaProbe.ts#probeMediaMetadata` L525–573。

核心命令为：

```text
-v error
-protocol_whitelist file,pipe,data
-print_format json
-show_format
-show_streams
```

默认限制：

| 项目 | 设定 |
|---|---:|
| 单次探测超时 | 15 秒 |
| stdout 上限 | 256 KiB |
| stderr 上限 | 64 KiB |

`E/mediaProbe.ts#parseFfprobeJson` L425–478 可以读取：

- 首条非封面视频流
- 第一条音频流
- 时长
- 宽、高
- `avg_frame_rate` 或 `r_frame_rate`
- 视频 codec
- `pix_fmt`
- 音频 codec、采样率、声道数

但 `E/exportAssetProbe.ts#withProbe` L54–60 实际写回导出素材记录的探测数据只有：

```text
hasAudio
durationSeconds
audioCodec
```

源色彩信息没有进入当前导出计划。探测出的源 fps、视频宽高和 pixelFormat 也没有在这一层写回。

#### 探测失败的当前语义

**【已修复】PR #1319，提交 `9f2804985`。**

- FFprobe 不可用 → `probe_unavailable`
- 素材读取失败 → `asset_unreadable`
- 主动取消 → `ExportCancelledError`

不能取得确定探测结果时，导出停止在创建编码任务之前。

证据：

- `E/exportAssetProbe.test.ts` L47–87、144–202
- `E/exportJobs.probeFailure.test.ts` L146–277
- `O/export.asset-probe.json` L9–33
- `R/2026-10-24-export-probe-failure-silent-audio.root-cause.json` L7–38

这里需要与更早的 URL 解析失败区分。URL 无法解析可能进入 WebM，而已解析文件在 FFprobe 阶段失败会停止导出。

### C5. 音频 profile

`E/exportJobs.ts#profileWithAudio` L133–140。

```text
任一素材 hasAudio = true
    → audioCodec = aac
    → audioMode = mixdown
    → audioBitrateKbps = 192

全部素材无音轨
    → audioCodec = none
    → audioMode = mute
```

判断依据是素材有没有音轨。片段即使被用户静音，其源素材仍可能包含音轨，因此全片静音也可能输出一条内容为静音的 AAC 流。

### C6. `exportPlanner.ts` 的实际作用

`E/exportPlanner.ts#planExport` L34–90 声明了以下规划结果：

| 标识 | 对应条件 |
|---|---|
| `ffmpeg-webm-transcode` | WebM 过渡清单 |
| `remotion-frame-render` | React、文字、特效等特殊轨道 |
| `ffmpeg-direct` | 简单无重叠视频剪切 |
| `ffmpeg-filtergraph` | 基础图像、视频合成 |
| `webm-fallback` | 其余合法清单 |

`#isSimpleVideoCutsOnly` L150–162 判断简单视频剪切。

**【源码确认】当前生产导出并没有执行这些规划结果中的全部后端。**

`E/exportJobs.ts` L329–348 已经先得到 `prepared`、确定实际 backend，随后调用：

```ts
planExport(executionManifest)
```

返回结果未赋值。

`#executeProductionRunExport` L241–248 同样如此。

因此：

- `ffmpeg-direct` 目前没有接通直接复制输出。
- `remotion-frame-render` 没有接通生产渲染。
- 即使只有一个未裁剪视频，也会走当前 filtergraph 重编码。
- 实际生产后端仍是 `filtergraph` 或 `webm`。

测试 `E/exportPlanner.test.ts` L59–199 验证的是规划器分类逻辑。不能由此证明生产链已具备 stream copy 快速导出。

### C7. 视觉、文字和音频滤镜图

统一入口：

`E/ffmpegFiltergraph.ts#compileFfmpegFiltergraph` L623–671。

内部主要职责如下。

| 函数 | 行号 | 职责 |
|---|---:|---|
| `collectReferencedClips` | 168–193 | 检查素材引用，复用输入编号 |
| `collectVisualTransitionGroups` | 201–280 | 验证转场，构造连续转场组 |
| `buildInputs` | 283–304 | 视频输入、静态图片循环输入 |
| `buildAudioGraph` | 312–375 | 原声、音频轨、增益、淡入淡出、混音 |
| `buildBasicVisualGraph` | 380–453 | 普通画面逐片段合成 |
| `sourceTrimFilter` | 456–475 | 源时间裁剪 |
| `buildTransitionClipFrame` | 477–500 | 将转场参与片段铺入完整画幅 |
| `buildTransitionVisualGraph` | 502–620 | 冻结延展和连续转场混合 |
| `compileFfmpegFiltergraph` | 623–671 | 拼接图像、字幕和音频链 |

基础视觉处理：

```text
color=white
    ↓
各素材 trim
    ↓
setpts 到时间轴位置
    ↓
scale
    ↓
按轨道与时间顺序 overlay
    ↓
文字 PNG overlay
    ↓
format=yuv420p
```

重复使用同一素材时，以 `split` 和 `asplit` 显式分流。

图片输入与字幕 PNG 输入共用：

`E/ffmpegGraphPrimitives.ts#loopedStillInput` L54–84。

统一生成：

```text
-loop 1 -t <受限的可见窗口秒数>
```

文字层合成由：

`E/ffmpegTextOverlayGraph.ts#buildTextOverlayGraph` L40–79。

### C8. 编码器和实际命令参数

**证据**

- `E/ffmpegCommandBuilder.ts#QUALITY_CRF` L14–18
- `#buildWebmToMp4Args` L54–137
- `E/ffmpegRunner.ts#renderFiltergraphToMp4` L413–439
- `#transcodeWebmFileToMp4` L357–391

尽管构造器函数名为 `buildWebmToMp4Args`，它实际上同时服务两条 MP4 路径。

| 参数 | Filtergraph MP4 | WebM 回转 MP4 |
|---|---|---|
| 容器 | MP4 | MP4 |
| 视频编码器 | `libx264` | `libx264` |
| preset | `medium` | `medium` |
| small CRF | 28 | 28 |
| standard CRF | 23 | 23 |
| high CRF | 18 | 18 |
| 帧率 | `-r profile.fps` | `-r profile.fps` |
| 像素格式 | 滤镜链末尾 `format=yuv420p` | `-vf` 内 `format=yuv420p` |
| 音频 | AAC，生产默认 192k，或 `-an` | `-an` |
| 网络优化 | `-movflags +faststart` | 相同 |
| 进度 | `-progress pipe:2 -nostats` | 相同 |
| 硬件编码参数 | 无 | 无 |
| 硬件解码参数 | 无 | 无 |
| stream copy / concat | 无 | 无 |

基础 filtergraph 输出参数可概括为：

```text
-y
-progress pipe:2
-nostats
-i <素材...>
-filter_complex <生成的滤镜图>
-map <视频输出>
-map <音频输出>
-r <fps>
-c:v libx264
-preset medium
-crf 23
-c:a aac
-b:a 192k
-movflags +faststart
<MP4>
```

无音频时使用 `-an`。

WebM 回转额外采用：

```text
scale=W:H:force_original_aspect_ratio=decrease,
pad=W:H:(ow-iw)/2:(oh-ih)/2:color=black,
format=yuv420p
```

**当前没有启用 VideoToolbox、NVENC、QSV、AMF 或其他显式硬件编码路径。**

### C9. 运行、输出与回执

`E/exportJobs.ts#finishExportTempInput` L470–569。

有预编译计划时直接执行：

```text
renderFiltergraphToMp4
```

没有计划时读取临时 WebM 文件，获取其字节数和摘要，再执行：

```text
transcodeWebmFileToMp4
```

`E/ffmpegRunner.ts#defaultRunProcess` L200–214 使用子进程执行。

`#runFfmpegMp4Export` L304–355 处理：

- stderr 和进度解析
- 取消
- FFmpeg 退出码
- partial 文件存在性与大小
- Windows 文件占用时的重命名重试
- 正式文件落位
- 清理 partial 文件

成功回执最终进入 `E/exportJobManager.ts#normalizeSuccessfulResult` L161–207。

**需要特别注意**：当前回执验证不是解码后视觉验证，详见 G10。

---

## 1.5 FFmpeg 二进制来源与跨平台差异

### C10. npm 依赖和 lockfile

`package.json` L281–282：

```json
"@ffmpeg-installer/ffmpeg": "^1.1.0",
"@ffprobe-installer/ffprobe": "^2.1.2"
```

`pnpm-lock.yaml` L41–46 锁定 wrapper 包版本：

- `@ffmpeg-installer/ffmpeg@1.1.0`
- `@ffprobe-installer/ffprobe@2.1.2`

`package.json` L427–431 配置了 FFmpeg 与 FFprobe 的 `asarUnpack`。

平台依赖来自 `pnpm-lock.yaml` L8416–8425、8451–8460。

| 平台 | FFmpeg 平台 npm 包 | FFprobe 平台 npm 包 |
|---|---:|---:|
| macOS arm64 | 4.1.5 | 5.0.1 |
| macOS x64 | 4.1.0 | 5.1.0 |
| Windows x64 / ia32 | 4.1.0 | 5.1.0 |
| Linux x64 / ia32 | 4.1.0 | 5.2.0 |
| Linux arm | 4.1.3 | 5.2.0 |
| Linux arm64 | 4.1.4 | 5.2.0 |

**平台 npm 包版本与实际可执行文件报告的 FFmpeg 版本必须分开记录。**

仓库内部已有明确记录：

`R/2026-08-29-cross-platform-image-decoder-selection.root-cause.json` L5–6、105。

`electron/assets/videoImportNormalize.ts` L38–45。

| 平台 | 仓库记录的随包 FFmpeg 版本 |
|---|---|
| Apple Silicon | FFmpeg 4.4 |
| Intel macOS | FFmpeg 4.1 |
| Windows | FFmpeg 4.1 |
| Linux | FFmpeg 4.1 |

本次没有启动可执行文件重新核实各平台实际 version、build configuration 或滤镜列表。

### C11. 可执行文件解析顺序

`E/ffmpegRunner.ts#resolveFfmpegPath` L175–198。

```text
显式传入路径
→ NOMI_FFMPEG_PATH
→ @ffmpeg-installer 提供的随包程序
→ packaged resources 候选
→ asar unpacked 候选
→ PATH
```

`E/mediaProbe.ts#resolveFfprobePath` L494–523。

```text
显式传入路径
→ NOMI_FFPROBE_PATH
→ @ffprobe-installer 随包程序
→ FFmpeg 同目录候选
→ PATH
```

因此某台机器实际运行的二进制可能受环境变量或资源布局影响。

测试：

- `E/ffmpegRunner.test.ts` L23–51
- `E/ffmpegCommandBuilder.test.ts` L29–50、87–129

### C12. 当前 4.1 / 4.4 兼容代码

| 兼容问题 | 当前处理 | 证据 |
|---|---|---|
| 旧 Windows FFmpeg 缺少 xfade | 使用 `blend=all_expr` | `E/ffmpegFiltergraph.ts#transitionBlendExpression` L149–158 |
| 旧版 amix 兼容 | 补齐各轨时长后 `amix`，再 `volume=N` | 同文件 L306–375 |
| Linux 重复使用同一输入 | 显式 `split` / `asplit` | 同文件 L327–344、395–408、540–551 |
| Opus / FLAC 封装差异 | 需要换 MP4 容器时保守转 AAC | `electron/assets/videoImportNormalize.ts` L38–45、71–84 |
| 4.1 管道 WebP 分包 | 显式 demuxer 和 `-frame_size` | `electron/ai/antigravityArtifacts.ts#imageDecoderInputArgs` L12–15、75–81 |
| 长时间进度输出 | `stderrMode: tail` 处理受限进程 | `E/mediaProbe.ts` L35–42、`electron/assets/videoImportNormalize.ts` L280–286 |

旧版音频混音兼容变更还可追溯至 `docs/plan/2026-08-16-v0.20.0-release.md` L9，PR #92 的发布合并提交 `9b46301cf`。

**【待实测】转场还有一个容易遗漏的兼容风险。**

当前生产转场强依赖 `tpad`。FFmpeg 上游将该滤镜列入了 [4.2 版本变更记录](https://raw.githubusercontent.com/FFmpeg/FFmpeg/n4.2/Changelog)。

仓库虽然为旧版缺失 `xfade` 作了兼容，但没有在上述运行路径发现对 `tpad` 能力的运行时检测。

仅凭平台包名称不能断言随包二进制一定缺少 `tpad`。实际需要核对 Windows、Linux、Intel Mac 随包构建的滤镜表。若缺少该滤镜，故障将发生在真正编码阶段，JS 滤镜图预编译无法发现。

---

## 1.6 导入阶段的视频归一化

`electron/assets/videoImportNormalize.ts` 位于正式时间轴导出之前，会影响预览和后续导出的源文件。

### 判断逻辑

`#videoNeedsPlayabilityTranscode` L48–62。

当前检查：

- 本机是否支持视频 codec
- 容器扩展名是否属于可播集合
- 存在音轨时，音频 codec 是否可播

容器集合为 `mp4`、`m4v`、`mov`、`webm`、`ogg`、`ogv`。

音频集合为 `aac`、`mp3`、`opus`、`vorbis`、`flac`。

视频 codec 支持情况读取本机的 `playableVideoCodecs()`。

### 三类执行结果

| 情况 | 当前行为 |
|---|---|
| 本来即可播放 | 无需生成归一化文件 |
| 视频可播且可放进 MP4 | 视频 stream copy，必要时音频转 AAC |
| 视频不可播或探测失败 | 整段视频重编码 |

`#playableMp4Plan` L71–84。

允许视频复制的集合：

```text
h264 / hevc / vp9 / av1
```

允许音频复制的集合：

```text
aac / mp3
```

`#remuxArgsForPlayableMp4` L128–139 明确选择首条视频流和可选首条音频流：

```text
-map 0:v:0
-map 0:a:0?
-c:v copy
-c:a copy 或 aac
-movflags +faststart
```

`#transcodeArgsForPlayableMp4` L106–122 的完整重编码参数：

```text
-threads max(1, CPU核心数 - 2)
-c:v libx264
-preset veryfast
-crf 18
-pix_fmt yuv420p
-vf scale=trunc(iw/2)*2:trunc(ih/2)*2
-c:a aac
-b:a 192k
-movflags +faststart
```

`#normalizeToPlayableMp4` L245–299 对完整重编码设置低优先级。

**重要区别**：导入阶段存在真实的 stream copy 优化。当前成片 MP4 导出没有复用这条快速路径。

测试：

- `electron/assets/videoImportNormalize.test.ts` L29–83、110–140
- PR #1347，提交 `450a01cd2`

---

# 2. Preview / Export Parity Gaps 完整核查

## 总表

| 编号 | 差异 | 当前结论 |
|---|---|---|
| G1 | 分镜画幅与成片画幅 | 两份独立状态，存在可复现错配路径 |
| G2 | 色彩空间、色彩范围 | 没有明确统一策略，偏色幅度待实测 |
| G3 | 转场类型、视觉合成、音频 | 两种有效视觉效果，无自动音频交叉淡化 |
| G4 | 转场余量和时间语义 | 三者均采用冻结末帧，无真实余量 |
| G5 | 字幕和标题 | 排版、颜色、时间边界等均有差异 |
| G6 | 取景几何 | 基准公式一致，CSS 预裁剪和像素取整不同 |
| G7 | 原声和配乐 | DOM、FFmpeg 部分对齐，WebM 确定无声 |
| G8 | 帧率、时间戳、空隙、解码 | 时钟、采样、背景和帧边界存在差异 |
| G9 | 性能 | 字幕输入成本已修，累计转场成本仍存在 |
| G10 | 其他发现 | 回执、PNG 写入、不同预览入口、素材 URL 等 |

---

## G1. 分镜 16:9 → Canvas ratio 1:1 → 1080×1080

**结论：画幅错配具有完整的代码证据。#1920 W1-E 的具体现场触发条件仍未取得独立证据。**

### G1.1 分镜画幅的所有者

`W/creation/storyboard/StoryboardFilmAspect.tsx#StoryboardFilmAspect` L12–35。

分镜工具栏显示：

```ts
const aspect = planDefaultAspect(plan)
```

用户改变画幅后执行：

```ts
onChange(setPlanDefaultAspect(plan, value))
```

真正的分镜规则位于：

`electron/shared/storyboard/storyboardShotScope.ts`。

| 函数 | 行号 | 行为 |
|---|---:|---|
| `planDefaultAspect` | 96–99 | 优先 `plan.aspectRatio`，缺省时从共同镜头画幅或片种推导 |
| `effectiveShotAspect` | 125–128 | 镜头独立覆盖优先，否则用整片画幅 |
| `setPlanDefaultAspect` | 249–261 | 写入 `plan.aspectRatio`，清理继承旧默认的镜头值 |

新建分镜存在从项目画幅读取默认值的入口：

`W/workbenchDocumentSlice.ts#addStoryboardDesign` L263–270。

```ts
createEmptyStoryboardPlan(selectPreviewAspectRatio(state))
```

这说明新建分镜能继承当前成片画幅。

没有在上述修改分镜画幅的实现中看到反方向写入 `previewAspect`。

关联历史为 PR #1736，提交 `c4fb32056`。

### G1.2 成片画幅的所有者

`P/previewAspectRatios.ts` L14–69。

```ts
type PreviewAspect = {
  ratio: PreviewAspectRatio
  source: 'auto' | 'manual'
}
```

当前可选比例为以下七种：

```text
16:9
9:16
1:1
4:5
3:4
4:3
21:9
```

`#selectPreviewAspectRatio` L36–38：

```ts
return state.previewAspect?.ratio ?? PREVIEW_RATIOS[0].value
```

没有保存画幅时默认 `16:9`。

`W/workbenchStore.ts`：

- L368，`previewAspect: undefined`
- L382–383，默认导出 `1080p`、`standard`
- L440–444，手动设画幅后标记 `source: 'manual'`

### G1.3 分镜发送到时间轴的完整链路

#### 手动发送与整片编排

`W/generationCanvas/agent/sendStoryboardToTimeline.ts`：

- `#sendStoryboardToTimeline` L55–68
- `#arrangeStoryboardToTimeline` L84–107

手动发送从当前播放头开始。整片编排从现有时间轴末尾追加。

均调用：

```text
planStoryboardTimeline
→ adoptStoryboardBatch
```

两处传入的是节点、镜头范围、开始帧和采纳上下文，未传递分镜 `plan.aspectRatio` 作为成片比例约束。

#### 素材实际选择

`W/generationCanvas/agent/storyboardTimelinePlan.ts#planStoryboardTimeline` L133–172。

选择顺序：

1. 有视频结果时使用视频。
2. 缺视频但有可用关键帧时使用关键帧占位。
3. 独立图片镜头使用静态图片。
4. 缺失产物的镜头跳过。
5. 按 `shotIndex` 等条件排序。

因此，时间轴第一张实际可用画面可能是视频，也可能是关键帧占位图或独立静态图片。

#### 实际素材宽高比

`W/adoption/adoptStoryboardBatch.ts#adoptStoryboardBatch` L173–186。

调用：

```ts
await buildGenerationNodeTimelineClip(node, {
  fps: timeline.fps,
  startFrame: cursor,
})
```

`T/buildGenerationNodeTimelineClip.ts#buildGenerationNodeTimelineClip` L23–37：

- 图片调用 `readImageAspectRatio(clip.url)`。
- 视频调用 `readVideoMetadata(clip.url)`。
- 将成功探测的比例写入 `clip.sourceAspectRatio`。

具体测量见 `src/media/videoDurationProbe.ts`：

| 函数 | 行号 | 比例来源 |
|---|---:|---|
| `readVideoMetadata` | 13–39 | `videoWidth / videoHeight` |
| `readImageAspectRatio` | 47–64 | `naturalWidth / naturalHeight` |

两类读取都有 8 秒超时。

该比例来自实际被解码的素材尺寸，分镜中记录的目标画幅没有参与这里的比例计算。

#### 写入时间轴并自动匹配

`W/adoption/adoptStoryboardBatch.ts` L244–245 调用：

```ts
applyAdoption(ports, placements, { textClips, transitions })
```

`W/adoption/adoptionApply.ts#applyAdoption` L115–130 写入 `ports.commitTimeline`。

`W/adoption/adoptionStorePorts.ts#createWorkbenchAdoptionPorts.commitTimeline` L23–42：

```ts
const timeline = normalizeTimeline(next)
const previewAspect = matchFirstVisualAspect(
  base,
  timeline,
  current.previewAspect,
)
```

`T/timelineMath.ts#normalizeClip` L73–74 会保留合法的 `sourceAspectRatio`。

### G1.4 素材库单片插入同样会自动匹配

`T/addAssetToTimeline.ts#buildAssetTimelineClip` L64–75 同样读取素材实际比例。

`#addAssetToTimeline` L81–91 和 `#addAssetToTimelineEnd` L94–111 最终调用：

```ts
store.addTimelineClipAtFrame(...)
```

`W/workbenchStore.ts#addTimelineClipAtFrame` L445–457 在确认插入成功后调用：

```ts
matchFirstVisualAspect(
  state.timeline,
  timeline,
  state.previewAspect,
)
```

因此两种插入方式都使用相同的成片画幅自动选择逻辑。

### G1.5 自动匹配算法逐项核对

`P/previewAspectRatios.ts#matchFirstVisualAspect` L40–60。

```ts
if (aspect?.source === 'manual' || timelineHasVisualClips(previous)) {
  return aspect
}
```

只有同时满足以下条件才自动判断：

- 当前没有手工锁定画幅。
- 原时间轴没有任何图片或视频片段。

之后：

1. 跳过音频轨。
2. 找开始帧最早的视觉片段。
3. 开始帧相同则视频优先。
4. 读取该片段 `sourceAspectRatio`。
5. 比例无效则保留当前状态。
6. 按对数距离挑选最接近的预设比例。

```text
distance = abs(log(素材宽高比 / 候选宽高比))
```

返回：

```ts
{ ratio: closest.value, source: 'auto' }
```

这正是仓库在 2026-11-24 主动引入的行为。

**根因合同及测试**

- `O/preview.aspect-choice.json` L9–31
- `R/2026-11-24-preview-ux3.root-cause.json` L3–10
- `P/previewAspectOnInsert.test.ts` L25–81
- `T/addAssetToTimeline.test.ts` L114–137
- `T/buildGenerationNodeTimelineClip.test.ts` L20–48
- PR #1670，提交 `7361dbbf5`

原始修复目标是避免第一张竖图或方图仍被默认横版画幅包住。

当前问题在于该自动选择没有读取已经明确设定的分镜画幅。

### G1.6 `Canvas ratio` 的真实来源

`P/inspector/PreviewInspector.tsx#PreviewInspector` L110–111、159–160。

```ts
const aspectRatio = useWorkbenchStore(selectPreviewAspectRatio)
const setAspectRatio = useWorkbenchStore(
  state => state.setPreviewAspectRatio
)
```

英文 UI 文案：

`src/i18n/locales/timelinePreview.ts` L135。

```text
aspectRatio: 'Canvas ratio'
```

主舞台同样读取：

`P/PreviewWorkspace.tsx#PreviewWorkspace` L177–178、288–291。

因此，当 Inspector 显示 `Canvas ratio = 1:1` 时，成片画幅状态本身已经为 `1:1`。

### G1.7 为什么最终是 1080×1080

顶栏 `requestPreviewExport()` 只派发事件，没有自行携带分镜画幅。

`P/TimelinePreview.tsx#handleExport` L306–313 将当前舞台的 `aspectRatio` 传入：

```ts
exportTimelineToMp4({
  timeline,
  aspectRatio,
  projectId,
  resolution: exportResolution,
  quality: exportQuality,
  generationNodes,
})
```

`X/renderManifest.ts#dimensionsForPreset` L34–43：

```text
base = 720p ? 720 : 1080

横版或方形
width  = even(base × ratio)
height = even(base)

竖版
width  = even(base)
height = even(base / ratio)
```

`1:1` 与 `1080p` 得到：

```text
width  = 1080
height = 1080
```

`E/exportManifest.ts#assertValidProfile` L127–141 只检查生产 profile、正偶数宽高和 fps 等约束。

1080×1080 是合法 profile。

它不会读取分镜计划，也不会尝试恢复 16:9。

最后 `E/ffmpegFiltergraph.ts#buildBasicVisualGraph` L380–385 直接构造：

```text
color=white:size=1080x1080:rate=30:duration=...
```

### G1.8 本次纯函数实测

**【纯函数实测】**

直接执行指定提交中的 `matchFirstVisualAspect`、`selectPreviewAspectRatio`、`buildRenderManifestRequest` 和 `compileFfmpegFiltergraph`。

| 原状态 | 插入素材 | 实际匹配结果 |
|---|---|---|
| 空时间轴，未手选 | 方形图片 | `1:1 / auto` |
| 空时间轴，未手选 | 同帧 16:9 视频和方形图片 | `16:9 / auto` |
| 空时间轴，手选 16:9 | 方形图片 | `16:9 / manual` |
| 原时间轴已有方形画面 | 再加入 16:9 视频 | 原有 `1:1 / auto` 保留 |
| 无有效视觉比例 | 无 | 选择器默认 `16:9` |

方形首素材案例同时验证了：

```text
previewAspect = { ratio: '1:1', source: 'auto' }
manifest.profile.width  = 1080
manifest.profile.height = 1080
filtergraph base        = 1080x1080
```

该路径能够完整解释：

```text
分镜 16:9
    ↓ 未约束成片比例
时间轴首次入轨素材为方形
    ↓ 自动选择
Canvas ratio 1:1
    ↓ 1080p profile
MP4 1080×1080
```

### G1.9 画幅会跨项目重开保留

- `W/project/workbenchProjectContent.ts` L14–24，保存 `previewAspect`
- `W/project/projectNormalize.ts` L292–297，恢复合法值
- `W/project/workbenchProjectSession.ts#restoreWorkbenchProjectPayload` L20–26
- `W/workbenchStore.ts#setTimeline` L413–418

所以已有方形状态或手选方形状态也可以解释后续出现的 `1:1`。

不能仅凭最终的方形 MP4 倒推出第一镜必定是方形。

### G1.10 PR #1920 W1-E 的证据边界

**【未独立核验】**

当前 HEAD、本地可见 Git 引用及提交历史中，未找到足以确认 #1920 W1-E 现场过程的原始记录。

尝试使用 GitHub 只读 API 查询该 PR 时，自动审批拒绝了该读取操作，返回 `approval request failed`，没有附加具体拒绝原因。

因此本事实包可以确认：

- 分镜画幅和成片画幅独立。
- 当前存在从方形首素材自动进入 `1:1` 的确定路径。
- 已保存或已手选的 `1:1` 也会保留。
- `1:1 + 1080p` 在 filtergraph 主路径确定生成 1080×1080。

尚不能确认 #1920 当时第一镜的实际尺寸、画幅此前的保存状态、是否有人手动改过 Canvas ratio，以及现场实际选择的导出 backend。

### G1.11 新发现：WebM 回转 MP4 的尺寸二次解释

**【纯函数实测，明确错误】**

`E/exportJobs.ts#resolutionFromProfile` L452–454：

```ts
return Math.max(profile.width, profile.height) <= 1280
  ? "720p"
  : "1080p"
```

它使用**长边是否超过 1280**反推出分辨率档位。

而 renderer manifest 的 `dimensionsForPreset` 使用短边 720 或 1080 生成目标尺寸。

两套规则并不互逆。

调用位置：

- `E/exportJobs.ts#finishExportTempInput` L521–534
- `E/exportJobs.ts#executeProductionRunExport` L267–279
- `E/ffmpegRunner.ts#exportDimensionsForPreset` L83–92
- `E/ffmpegRunner.ts#exportProfileFromLegacyOptions` L94–108

本次实际运行全部 7 种画幅 × 2 种分辨率组合，得到以下参数结果。

| 画幅 | 720p 目标 | WebM 回转后 MP4 目标 | 1080p 目标 | WebM 回转后 MP4 目标 |
|---|---:|---:|---:|---:|
| 16:9 | 1280×720 | 1280×720 | 1920×1080 | 1920×1080 |
| 9:16 | 720×1280 | 720×1280 | 1080×1920 | 1080×1920 |
| 1:1 | 720×720 | 720×720 | 1080×1080 | **720×720** |
| 4:5 | 720×900 | 720×900 | 1080×1350 | 1080×1350 |
| 3:4 | 720×960 | 720×960 | 1080×1440 | 1080×1440 |
| 4:3 | 960×720 | 960×720 | 1440×1080 | 1440×1080 |
| 21:9 | 1680×720 | **2520×1080** | 2520×1080 | 2520×1080 |

两个错配的推导过程：

```text
1:1 / 1080p

manifest = 1080×1080
max      = 1080 ≤ 1280
重新判断 = 720p
最终目标 = 720×720
```

```text
21:9 / 720p

manifest = 1680×720
max      = 1680 > 1280
重新判断 = 1080p
最终目标 = 2520×1080
```

这是一个独立于分镜画幅问题的实际后端不一致。

以上测量是生产函数生成的编码参数，未实际编码并用 FFprobe 再读成品。

---

## G2. 色彩空间、色彩范围和偏色

**结论：当前没有建立 Chromium 与 FFmpeg 之间明确统一的色彩处理合同。**

### G2.1 关键参数检查

对以下文件逐项检查：

- `E/ffmpegCommandBuilder.ts#buildWebmToMp4Args` L54–137
- `E/ffmpegFiltergraph.ts#framingFilters` L91–101
- `E/ffmpegFiltergraph.ts#buildTransitionClipFrame` L477–500
- `E/ffmpegFiltergraph.ts#compileFfmpegFiltergraph` L623–671
- `electron/assets/videoImportNormalize.ts#transcodeArgsForPlayableMp4` L106–122
- `electron/assets/videoImportNormalize.ts#remuxArgsForPlayableMp4` L128–139

| 色彩控制 | FFmpeg 主导出 | WebM 回转 | 导入完整重编码 |
|---|---|---|---|
| `-colorspace bt709` | 无 | 无 | 无 |
| `-color_primaries bt709` | 无 | 无 | 无 |
| `-color_trc bt709` | 无 | 无 | 无 |
| `-color_range tv` | 无 | 无 | 无 |
| 显式 `in_range / out_range` | 无 | 无 | 无 |
| 显式输入输出矩阵转换 | 无 | 无 | 无 |
| `yuv420p` | 滤镜 format | 滤镜 format | `-pix_fmt` |
| 显式 `yuvj420p` | 无 | 无 | 无 |
| 转场中间 RGB | `gbrp` | 浏览器 Canvas | 无统一设置 |

`E/mediaProbe.ts#MediaProbeMetadata` L14–28 和 `#parseFfprobeJson` L425–478 能读取 `pix_fmt`，没有将完整的 primaries、transfer、matrix、range 作为导出色彩语义传递。

### G2.2 `yuvj420p` 与 `yuv420p` 的实际证据

仓库中存在 `yuvj420p` 的测试输入：

- `electron/assets/assetPreview.test.ts` L59
- `electron/assets/previewRequests.test.ts` L23

它们证明系统知道该像素格式可能出现，但没有证明当前导出主动把视频输出为 `yuvj420p`。

FFmpeg 对 `AV_PIX_FMT_YUVJ420P` 的定义是 JPEG 全范围格式，并建议改用 `YUV420P` 与独立的 `color_range` 信息。[FFmpeg 4.4 像素格式定义](https://ffmpeg.org/doxygen/4.4/pixfmt_8h_source.html)

因此：

- 固定 `format=yuv420p` 不能独立证明范围已经按预期转换。
- 仅补充输出色彩标签也不能证明像素数值已经正确转换。
- 当前管线没有明确处理 full range、limited range 及不同颜色矩阵之间的对应关系。

### G2.3 三套渲染器的颜色路径

```text
DOM 预览
素材 → Chromium 媒体解码 → 浏览器页面合成 → 显示器

Canvas / WebM
素材 → Chromium 媒体解码 → VideoFrame
     → Canvas 2D → VP9/VP8
     → FFmpeg 再转 H.264

FFmpeg 主路径
素材 → FFmpeg 解码 → scale / overlay
     → 必要时 gbrp / blend
     → yuv420p → H.264
```

WebM 路径额外经过浏览器录制和第二次有损编码。

**【待实测】** 对全范围 JPEG、带不同色彩标签的视频、无标签 YUV、HDR 和 10-bit 素材，当前代码没有提供可证明的跨端色彩等价性。

不能仅凭缺少 BT.709 参数就声称所有输出一定发灰、一定黑位漂移，或给出具体的颜色误差。

### G2.4 已经真实发生并修复的转场偏色

**【已修复】PR #517，提交 `714c868f1`。**

`E/ffmpegFiltergraph.ts` L136–147 记录了真实事故。

旧版 fade 在 YUV 平面上直接将各分量乘到 0。U、V 的中性色度应位于中点，直接逼近 0 导致接缝出现亮绿色。

历史走查记录的异常像素为：

```text
rgb(0, 138, 0)
```

当前修复：

```ts
const TRANSITION_BLEND_FORMAT = "gbrp"
```

并在 L573–574 将两个 `tpad` 输出都转换成 `gbrp` 后执行 `blend`。

回归证据：

- `E/ffmpegFiltergraph.test.ts` L602–609
- `tests/ux/editing-real-user-pass.walk.mjs` L606–626

该修复解决了 fade 中点闪绿的问题。它没有建立整个视频管线的统一色彩管理。

### G2.5 额外确认：背景颜色存在主题差异

实时预览舞台使用 `--nomi-paper`。

`src/theme/nomi-tokens.css`：

- L4，亮色 `oklch(1 0 0)`
- L107，暗色 `oklch(0.235 0.007 80)`

Canvas 导出：

`X/timelineWebmExport.ts` L68–70 固定 `#ffffff`。

FFmpeg：

`E/ffmpegFiltergraph.ts` L385、494、510 固定 `color=white`。

因此，暗色模式下的图片留边、视频留边、空隙以及转场纸色背景存在确定的颜色来源差异。

---

## G3. 全部转场类型与实际实现

### G3.1 当前完整枚举

**【源码确认】正式时间轴转场枚举只有五种。**

`T/timelineTypes.ts#TimelineTransitionType` L7–21：

```ts
type TimelineTransitionType =
  | 'cut'
  | 'dissolve'
  | 'fade'
  | 'match_cut'
  | 'whip_pan'
```

其他核查位置：

- `T/TimelineTransitionPicker.tsx#TYPES` L10
- `T/timelineMath.ts#normalizeTimeline` L193–205
- `W/adoption/adoptStoryboardBatch.ts#transitionFromNode` L91–103
- `E/exportManifest.ts#NomiRenderTransition` L22–26
- `E/exportManifest.ts#assertValidTransitions` L219–237
- `P/timelineSubtitleTransitionContract.ts` L133–150

`slide`、`wipe`、`dip_to_black` 均没有进入这些正式枚举。

### G3.2 四条路径完整对照

| 类型 | Preview DOM | WebM Canvas | FFmpeg | 音频 |
|---|---|---|---|---|
| `cut` | 硬切 | 硬切 | 不生成转场组，硬切 | 按片段边界切换 |
| `dissolve` | A 固定，B 透明度递增 | 同一进度，A/B 两次绘制 | `tpad + gbrp + blend` | 无自动交叉淡化 |
| `fade` | A 淡至黑，B 从黑淡入 | 黑底，两阶段透明度 | `tpad + gbrp + blend` | 无自动淡出淡入 |
| `match_cut` | 硬切 | 硬切 | 警告，硬切 | 按边界切换 |
| `whip_pan` | 硬切 | 硬切 | 警告，硬切 | 按边界切换 |
| `slide` | 无正式实现 | 无正式实现 | 非法枚举 | 无 |
| `wipe` | 无正式实现 | 无正式实现 | 非法枚举 | 无 |
| `dip_to_black` | 无该枚举 | 无该枚举 | 非法枚举 | 无 |

当前 `fade` 实际承担了经过黑场的视觉效果。

非法类型在 `normalizeTimeline` 时会被过滤掉。绕过该规范化直接构造导出清单，则会被主进程校验拒绝。

### G3.3 转场成立条件

`T/timelineTransition.ts#collectRenderableTransitionEdges` L32–59。

`E/ffmpegFiltergraph.ts#collectVisualTransitionGroups` L201–280。

两者主要条件一致：

- 两端都是视觉片段。
- 两端位于同一视觉轨。
- `from.endFrame === to.startFrame`。
- 同一出镜只能有一条有效出边。
- 同一入镜只能有一条有效入边。
- 时长是正整数。
- 时长必须严格小于两侧较短片段的帧数。
- 只有 `dissolve`、`fade` 进入连续合成。

没有显式指定时长时：

```text
d = min(15, floor(min(A时长, B时长) / 2))
```

界面 `T/timelineVisualFeedback.ts` L92–168 还会检查数组顺序及是否真正相邻。

### G3.4 DOM / Canvas 曲线

`T/timelineTransition.ts#resolveOpacities` L61–71。

`#resolveTimelineTransitionsAtFrame` L77–101。

转场窗口位于入镜 B 的开头：

```text
start = B.startFrame
end   = B.startFrame + d
p     = (frame - start) / d

start ≤ frame < end
```

#### dissolve

```text
A.opacity = 1
B.opacity = p
backdrop  = paper
```

两个完整、不透明且尺寸相同的画面叠加时，对应：

```text
A × (1-p) + B × p
```

#### fade

```text
p < 0.5
    A.opacity = 1 - 2p
    B.opacity = 0

p ≥ 0.5
    A.opacity = 0
    B.opacity = 2p - 1

backdrop = black
```

`P/TimelineTransitionLayer.tsx` L150–189 将上述曲线应用于两层 DOM。

`X/timelineWebmExport.ts#drawTimelineFrame` L281–299 复用相同的转场解析结果。

### G3.5 FFmpeg 实际使用 `blend`

`E/ffmpegFiltergraph.ts#transitionBlendExpression` L149–158。

```text
p = clamp((T-offset)/duration, 0, 1)
```

dissolve：

```text
A*(1-p) + B*p
```

fade：

```text
if(p < 0.5, A*(1-2*p), B*(2*p-1))
```

实际滤镜位于 `#buildTransitionVisualGraph` L573–578：

```text
tpad=stop_mode=clone:stop_duration=...
format=gbrp

tpad=start_mode=clone:start_duration=...
format=gbrp

blend=all_expr=...:eof_action=repeat:shortest=0
```

**当前生产实现没有生成 `xfade=`。**

`E/ffmpegFiltergraph.test.ts` L542 的测试标题仍包含 `xfade`，但 L566–569 的实际断言要求 `blend` 和两条 `tpad`。

这是一处会误导阅读者的旧测试名称。

### G3.6 本次转场纯函数实测

测试时间轴：

```text
fps = 30

A = [0, 30)
B = [30, 60)
转场长度 = 6 帧
```

| 时间轴帧 | dissolve A/B opacity | fade A/B opacity |
|---:|---:|---:|
| 29 | 无转场 | 无转场 |
| 30 | 1 / 0 | 1 / 0 |
| 33 | 1 / 0.5 | 0 / 0 |
| 35 | 1 / 0.8333 | 0 / 0.6667 |
| 36 | 无转场，正常 B | 无转场，正常 B |

同时运行 `compileFfmpegFiltergraph` 核实：

| 类型 | `blend` | `tpad` | `acrossfade` |
|---|---|---|---|
| cut | 否 | 否 | 否 |
| dissolve | 是 | 是 | 否 |
| fade | 是 | 是 | 否 |
| match_cut | 否 | 否 | 否 |
| whip_pan | 否 | 否 | 否 |

`match_cut` 和 `whip_pan` 均产生不支持该效果、保留硬切的警告。

### G3.7 真正存在的视觉差异：转场背景与图层

虽然曲线一致，三套实现的合成顺序仍不同。

#### DOM

`P/TimelineTransitionLayer.tsx` L92–119。

每个 `TransitionFrame` 外面都包裹完整舞台大小的纸色背景 `<div>`。

#### Canvas

`X/timelineWebmExport.ts` L287–292。

只在该转场图层开始时填充一次背景，随后直接绘制 A、B 的原始取景矩形。

#### FFmpeg

`E/ffmpegFiltergraph.ts#buildTransitionClipFrame` L492–498。

给每个转场参与片段先铺一张完整白底，再把整个片段转换成完整画幅的视频流。

`#buildTransitionVisualGraph` L603–609 将整个转场组合成到下方画面上。

**【纯函数实测】** 构造图片底轨覆盖 0–60 帧，上层两个视频各 30 帧并在中间 dissolve，FFmpeg 生成了：

- 一张两秒全局白底。
- A、B 各自的一秒全画幅白底。
- 下层图片从 0 到 2 秒合成。
- 上层转场组从 0 到 2 秒以 `overlay=0:0` 覆盖。

由此得到以下实际差异：

| 场景 | DOM | Canvas | FFmpeg |
|---|---|---|---|
| 上层视频 contain 留边，底层有图片，转场窗口外 | 普通视频透明区域可露出图片 | 可露出图片 | 转场组完整白底会遮挡图片 |
| 入镜 B 没铺满整个画幅 | B 的纸色背景参与透明度合成 | 未覆盖区域可能继续看到 A | B 已经铺满白底 |
| fade 黑场附近的媒体留边 | 纸色背景随端点透明度变化 | 未绘制区域保持黑底 | 白底参与 RGB 混合 |

这是一个需要用不同画幅素材、下层图片和负偏移进行真实逐帧验收的高价值差异。

### G3.8 转场音频

`P/TimelineTransitionLayer.tsx#TransitionFrame` L56–85、161–185。

A 使用 `playing={false}`，因此冻结且不继续播放声音。

B 使用当前播放状态，从接缝起就开始播放自己的声音，即使 B 的画面透明度仍为 0。

FFmpeg 的 `buildAudioGraph` 没有读取视觉转场进度。

因此：

- dissolve 视觉渐变，原声在接缝切换。
- fade 画面可以全黑，B 的原声仍可能从黑场开始前就响起。
- BGM 按自己的音频片段时间运行。
- 没有 `acrossfade`。
- 没有自动根据视觉转场生成音量包络。

该限制在 `R/2026-08-28-clip-audio-preview-export-parity.root-cause.json` L51–53 被明确列为延后能力。

### G3.9 新发现：界面允许“声明成功”，实际没有连续过渡

#### 情况一：`cut` 切换为其他类型可能只得到 1 帧

`T/TimelineTransitionPicker.tsx` L36–38、58：

```text
当前类型为 cut → currentDuration = 0
选中非 cut 类型 → max(1, currentDuration) = 1
```

如果从显式硬切直接选择 dissolve 或 fade，就可能写入一帧转场。

根据实际进度公式，一帧转场唯一的活动帧进度为 0。下一帧已退出转场窗口。

视觉上缺少中间混合帧。

#### 情况二：接缝按钮可能读取了另一条转场的反馈

`T/TimelineSeamHandle.tsx` L39–42：

```ts
resolveTimelineTransitionFeedback(
  [track],
  [...其他已有转场, candidate]
)[0]
```

候选项添加在数组末尾，读取的却是第一项。

`T/timelineVisualFeedback.ts#resolveTimelineTransitionFeedback` L117–172 按输入顺序返回 `map` 结果。

本次纯函数验证：

```text
已有合法 A→B 转场
候选 B→C 时长 15 帧
C 只有 10 帧

反馈结果 = [null, invalid_duration]
按钮读取 = null
实际渲染器 = 不渲染 B→C
```

`W/workbenchStore.ts#setTimelineTransition` L537–550 又允许直接写入该转场元数据。

因此存在 UI 可以写入转场，实际渲染器因不合法而忽略的路径。该结论已核验反馈函数和渲染判断，尚未执行真实点击走查。

### G3.10 转场验收证据

- `T/timelineTransition.test.ts` L35–97
- `X/timelineWebmExport.test.ts` L76–103
- `E/ffmpegFiltergraph.test.ts` L542–610
- `tests/ux/timeline-transition-preview.walk.mjs` L203–228
- `tests/ux/editing-real-user-pass.walk.mjs` L599–630
- `P/timelineSubtitleTransitionContract.test.ts` L80–104

现有真实预览走查验证双图片层、透明度及黑场中点。真实导出走查验证接缝附近有混合帧、画面确实压暗。

尚未证明 DOM、Canvas、FFmpeg 在相同视频端点上的每帧像素一致。

---

## G4. 真实剪辑余量、冻结帧和总时长

### G4.1 当前没有 `realHandle` 机制

**【源码确认】**

`T/timelineTypes.ts#TimelineClip` L32–52 虽然具备：

```text
frameCount
offsetStartFrame
offsetEndFrame
```

这些字段可以描述未使用的素材余量，但当前转场解析器没有利用它们扩展端点的采样窗口。

`T/timelineTransition.ts` L32–59、77–101 只读取片段可见起止帧、连接关系及转场长度。

### G4.2 三套引擎如何获得出镜末帧

| 引擎 | 出镜 A | 入镜 B |
|---|---|---|
| DOM | 固定 seek 到 `A.endFrame-1`，暂停 | 从 B 当前时间轴帧播放 |
| Canvas | 每个转场帧重新采样 `A.endFrame-1` | 对 B 当前帧 seek |
| FFmpeg | 按源窗口 trim，随后 `tpad stop_mode=clone` | 按源窗口 trim，随后 `tpad start_mode=clone` 对齐 |

证据：

- `P/TimelineTransitionLayer.tsx` L161–185
- `X/timelineWebmExport.ts#frameLayers` L159–171
- `E/ffmpegFiltergraph.ts#sourceTrimFilter` L456–475
- `#buildTransitionVisualGraph` L563–584

### G4.3 本次裁剪余量实测

构造：

```text
时间轴 fps = 30

A 在轴上 [0,30)
A 源窗口 [12,42)

B 在轴上 [30,60)
B 源窗口 [9,39)

转场时长 = 6 帧
```

FFmpeg 生成的实际源窗口：

```text
A trim=start=0.4:end=1.4
B trim=start=0.3:end=1.3
```

随后生成：

```text
A tpad=stop_mode=clone:stop_duration=1
B tpad=start_mode=clone:start_duration=1
```

转场混合长度依然为 0.2 秒。

这里有两个重要事实：

1. A 没有继续读取源第 42 帧之后的真实素材。
2. B 没有读取源第 9 帧之前的真实素材。

`tpad` 的延展长度也不限于 6 帧。它要把两条输入扩展到整个累计组合的时长，便于在统一时间轴上执行 blend。

### G4.4 时间轴总长

假设：

```text
A = 30 帧
B = 30 帧
d = 6 帧
```

当前时间轴：

```text
frame   0            29 30    35 36              59
        ├────── A ─────┤├─────── B ───────────────┤
                        ├转场区间┤

D = 60
```

不会得到 54 帧。

三套实现从名义时间语义上都维持原片段总长。

**仍待核验的是实际编码帧。**

- DOM 的媒体时间反向换算采用 `round`。
- Canvas 采用时间区间内部采样。
- FFmpeg 使用按秒截断、PTS、fps 和 framesync。
- WebM 捕获受墙钟影响。

上述差异可能导致实际首尾源帧不同。仅凭 `D=60` 无法断言所有后端最终编码文件都恰好 60 帧。

`tests/ux/editing-real-user-pass.walk.mjs` L603 当前用约 15 秒、误差小于 1.2 秒作为时长判据，没有做到逐帧数量验收。

---

## G5. 字幕与 `textClips`

### G5.1 实际渲染链路

```text
TimelineTextClip
    ↓
textLayout.resolveTextBox
    ├── DOM
    │    └── CSS 排版与原生折行
    │
    └── Canvas drawTextBox
         ├── WebM / Agent
         │    └── 直接画到最终画布
         │
         └── textOverlayPng
              └── PNG Base64
                   → 写文件
                   → FFmpeg overlay
```

FFmpeg 当前不执行文字排版。

未发现这条 MP4 管线使用 `drawtext`、`subtitles`、ASS 字幕渲染或 `mov_text` 字幕流。

导出字幕属于烧录到视频画面中的文字。

### G5.2 共用的文字几何

`T/textLayout.ts#getTextLayoutSpec` L25–30。

| 参数 | caption | title |
|---|---:|---:|
| 默认字号 | 画布宽度 × 0.04 | 画布宽度 × 0.062 |
| 默认最大宽度 | 画布宽度 × 0.82 | 画布宽度 × 0.86 |
| 默认中心 X | 0.5 | 0.5 |
| 默认中心 Y | 0.86 | 0.5 |
| 字重 | 600 | 600 |
| 行高 | 1.3 | 1.2 |
| 背景卡 | 有 | 有 |

`#resolveTextBox` L57–73：

```text
fontSizePx
= max(11, round(W × fontSizeFrac × scale))

maxWidthPx
= round(min(W × 0.96, W × maxWidthFrac × scale))

centerX = position.x × W
centerY = position.y × H
```

文字缩放范围为 `0.2–5`。

证据：

- `T/overlayTransform.ts` L9–35
- `electron/shared/agentCapabilities/timelineVisuals.ts` L4–8

### G5.3 字体与 CJK 回退

`T/textFonts.ts` L12–29。

当前五组字体：

| ID | 字体栈 |
|---|---|
| `default` | Inter、PingFang SC、Hiragino Sans GB、Microsoft YaHei、system-ui、sans-serif |
| `songti` | Songti SC、STSong、SimSun、Source Han Serif SC、serif |
| `kaiti` | Kaiti SC、STKaiti、KaiTi、serif |
| `yuanti` | Yuanti SC、PingFang SC、system-ui、sans-serif |
| `serif-en` | Georgia、Times New Roman、Songti SC、serif |

未知字体 ID 回退到默认栈。

DOM 与 Canvas 使用同一个字体栈解析器。

但 CJK 字体依赖操作系统和本机实际安装情况。该实现没有为项目封存一套固定的跨平台中文字形文件。

因此，同一台机器共享字体栈可以降低漂移，不能证明不同操作系统、不同字体版本下字形或断行完全相同。

### G5.4 折行算法并不相同

#### DOM

`P/TimelinePreview.tsx` L559–586、631–641：

```ts
whiteSpace: 'pre-wrap'
wordBreak: 'break-word'
textAlign: 'center'
```

交给浏览器 CSS 排版。

#### Canvas

`T/textOverlayCanvas.ts#drawTextBox` L19–34：

```ts
const content = (clip.text || '').trim()
```

随后：

```text
innerMaxWidth = maxWidthPx - fontSizePx × 1.4
```

调用：

`T/textLayout.ts#wrapTextToWidth` L84–144。

算法为：

1. 按显式换行分段。
2. 空段保留为空行。
3. 按普通半角空格分词。
4. 逐词贪心装入当前行。
5. 超长词按 Unicode 字符逐个拆分。
6. 使用 `ctx.measureText()` 确定宽度。

这已经修复旧版逐字拆开英文单词的问题。

仍存在如下差异：

| 输入 | DOM | Canvas |
|---|---|---|
| 首尾空格及换行 | `pre-wrap` 可以保留 | `.trim()` 删除 |
| 首部缩进 | CSS 布局处理 | 分词和拼接可能去掉缩进 |
| 中文标点禁则 | 浏览器排版处理 | 手工按字符宽度拆分 |
| 长 URL | 浏览器断行 | 按字符贪心 |
| Emoji 组合、组合字符 | 浏览器字形排版 | `for...of` 按码点拆分 |
| 行宽 | CSS 实际盒模型 | 减去 1.4em 的固定预算 |

测试：

- `T/textLayout.test.ts` L5–44
- `T/textOverlayCanvas.test.ts` L35–62

这些测试使用等宽度量或假 Canvas context，主要证明 Canvas 按自己的折行函数绘制，没有测量真实 DOM 的最终行框。

### G5.5 字体颜色、背景、描边、阴影

| 属性 | DOM Preview | Canvas / PNG |
|---|---|---|
| 文字颜色 | `var(--nomi-ink)` | `rgb(29,29,31)` |
| 背景色 | `--nomi-paper` 的 86% | `rgba(248,247,243,0.86)` |
| 背景框边线 | `1px solid --nomi-line-soft` | `rgba(29,29,31,0.10)`，1px |
| 圆角 | `--nomi-radius`，10px | `fontSize × 0.32` |
| 横向 padding | 0.7em | 0.7em |
| 纵向 padding | 0.32em | 0.32em |
| 垂直定位 | CSS 行框 | `textBaseline='middle'` |
| 字形描边 | 无 | 无 |
| 字形阴影 | 无 | 无 |
| 编辑状态阴影 | 有编辑器反馈 | 不进入输出 |
| 暗色模式响应 | 有 | 固定颜色 |

证据：

- `P/TimelinePreview.tsx` L564–586、589–610
- `T/textOverlayCanvas.ts` L19–61
- `src/theme/nomi-tokens.css` L4–15、77、104–118

**【源码确认】** Canvas 内的硬编码色值已经和当前设计 token 不完全一致。

即使在亮色模式下，DOM 的纯白纸色与 Canvas 的米白背景也存在差异。

### G5.6 文字缩放、旋转及 DPI

文字位置和 scale 由共享几何计算。

`rotation` 字段存在于：

- `T/timelineTypes.ts#TimelineTextClip` L72–77
- `T/timelineMath.ts#normalizeTextClip` L114–116
- `T/textLayout.ts#resolveOverlayTransform` L33–40
- `T/textLayout.ts#resolveTextBox` L63–71

实际 DOM 只应用中心平移：

```css
transform: translate(-50%, -50%);
```

Canvas 在 `T/textOverlayCanvas.ts` L41 明确说明旋转预留。

FFmpeg 直接叠加已经栅格化的 PNG。

因此当前旋转字段能够保存和传递，三套成片表现没有落实文字旋转。

字号方面，DOM 按舞台 CSS px 计算，PNG 按导出 profile 像素计算，WebM 按中间 Canvas 像素计算。

没有显式的统一 DPR 栅格化流程。

例如字幕 scale=1、宽度为 240px 时：

```text
240 × 0.04 = 9.6
受最小字号限制 → 11px
```

导出宽度 1080px 时：

```text
1080 × 0.04 = 43.2
实际 → 43px
```

两者相对画幅宽度已经不同。小尺寸预览可能显示出相对更大的字幕。

### G5.7 PNG 栅格化与 FFmpeg 叠加

`X/textOverlayPng.ts#renderTextOverlays` L16–32。

每条非空文字：

1. 创建单独 Canvas。
2. 宽高为完整导出 profile。
3. 调用 `drawTextBox`。
4. 调用 `toDataURL('image/png')`。
5. 生成 PNG Base64。
6. 保存对应起止帧。

`E/exportJobs.ts#writeTextOverlayFiles` L109–127 将每张 PNG 同步写入任务目录。

`E/ffmpegTextOverlayGraph.ts#buildTextOverlayGraph` L40–79：

```text
-loop 1
-t <可见窗口长度 + 余量>
-i <文字PNG>

setpts=PTS-STARTPTS+窗口起点/TB
overlay=0:0:eof_action=pass:enable='between(t,start,end)'
```

所有文字最终位于视觉合成链最上层。

### G5.8 明确存在的一帧字幕边界差异

**【源码确认 + 纯函数实测】**

DOM 与 Canvas：

`T/timelineMath.ts#resolveActiveTextClipsAtFrame` L246–249。

```ts
clip.startFrame <= frame && frame < clip.endFrame
```

FFmpeg：

`E/ffmpegTextOverlayGraph.ts` L73–75。

```text
between(t,start,end)
```

FFmpeg 的 `between` 包含左右端点。[FFmpeg 表达式定义](https://ffmpeg.org/ffmpeg-utils.html#Expression-Evaluation)

以 30fps 的字幕 `[0,30)` 为例：

| 帧 | DOM / Canvas | FFmpeg 时间表达式 |
|---:|---|---|
| 0 | 显示 | 命中 |
| 29 | 显示 | 命中 |
| 30 | 已撤下 | `between(1,0,1)` 仍命中 |

本次运行纯函数实际获得：

```text
resolveActiveTextClipsAtFrame(timeline, 30) = []
```

而生成的图包含：

```text
enable='between(t,0,1)'
```

当相邻字幕共用接缝，且 FFmpeg 输出恰好有 `t=1` 的帧时，前后两条字幕都能在该帧进入 overlay。

实际视觉是否明显取决于第二条字幕覆盖范围、透明背景、时间基及该时间点的输出帧。

这一差异已有明确的谓词依据。

### G5.9 `export-text-overlay-cost` 的修复状态

**【已修复】PR #837，提交 `3c99bdffd`。**

旧问题：

```text
每条字幕生成一张全画幅 PNG
每张 PNG 以整个视频时长循环
每条字幕只靠 enable 决定何时可见
```

上游仍在全片持续生成静帧，成本随字幕数和全片帧数相乘。

当前代码：

`E/ffmpegTextOverlayGraph.ts` L20–25、62–74。

```text
streamStart = max(0, start - 0.2)
streamEnd   = min(end, timelineSeconds) + 0.2

-t = max(streamEnd - streamStart, 1/fps)
```

`E/ffmpegGraphPrimitives.ts#loopedStillInput` L54–84 统一处理循环静帧。

**已经修复的是每条字幕输入流持续整片的问题。**

仍然保留：

- 每条文字一张全画幅 PNG。
- 每条文字一个静帧输入流。
- 每条文字一级 FFmpeg overlay。
- Base64 编码和跨进程传输。
- 同步 PNG 文件写入。
- 长 overlay 链的内存占用。

证据：

- `R/2026-09-21-export-text-overlay-cost.root-cause.json` L5–7、255–260
- `docs/plan/2026-09-21-export-text-overlay-cost.md` L164–207
- `E/ffmpegFiltergraph.test.ts` L370–400、427–540

具体历史性能见 G9。

---

## G6. 取景、裁剪、缩放、位移、旋转和图层

### G6.1 共同取景语义

`T/clipFraming.ts#DEFAULT_CLIP_FRAMING` L24：

```ts
{
  fit: 'contain',
  scale: 1,
  offsetX: 0,
  offsetY: 0
}
```

`#resolveClipFraming` L35–44。

媒体缩放允许 `0.25–4`，偏移使用画幅宽高的归一化分数。

`electron/shared/agentCapabilities/timelineVisuals.ts` L4–15 也采用相同的范围。

没有在该生产链中找到独立名为 `aspectFit` 的共用成片合成器。相关实际责任分别位于 `clipFraming`、`previewMediaFraming` 和 FFmpeg 表达式中。

### G6.2 Canvas 数学模型

`T/clipFraming.ts#computeFramedRect` L63–82。

设：

```text
W,H    = 输出画幅尺寸
sw,sh  = 素材尺寸
s      = scale
ox,oy  = offsetX, offsetY
```

则：

```text
containFactor = min(W/sw, H/sh)
coverFactor   = max(W/sw, H/sh)

factor = fitFactor × s

w = sw × factor
h = sh × factor

x = (W-w)/2 + ox×W
y = (H-h)/2 + oy×H
```

Canvas 直接把原始素材绘制到该矩形，超出画布的部分由 Canvas 裁切。

### G6.3 FFmpeg 数学模型

`E/ffmpegFiltergraph.ts#resolveClipFraming` L67–84。

`#framingFilters` L91–101。

`#framingOverlayPosition` L103–108。

```text
scale:
factor = min/max(W/iw,H/ih) × scale

overlay:
x = (main_w-overlay_w)/2 + offsetX × main_w
y = (main_h-overlay_h)/2 + offsetY × main_h
```

普通视频和图片执行 `scale + overlay`。

没有在当前媒体取景主链执行独立的：

```text
crop=
pad=
rotate=
```

超出画面的裁切依靠 overlay 输出边界完成。留白由下层画面或全局白底提供。

WebM 回转 MP4 使用的 `pad` 属于最终整张成片的再适配。

### G6.4 DOM 取景模型

`P/previewMediaFraming.ts#framingToMediaStyle` L14–20。

```ts
transform: `translate(${offsetX}px, ${offsetY}px) scale(${framing.scale})`
```

`#mediaFitClass` L22–25：

```text
contain → object-contain
cover   → object-cover
```

媒体元素始终 `w-full h-full`，先让浏览器按元素盒子完成 object-fit，再对整个元素变换。

恒等变换省略 transform 和 `will-change-transform`，该项已由 #1913 优化。

### G6.5 三者基准数学一致，但执行顺序不同

普通居中、无额外平移的场景，三者使用相同的适应或填充几何目标。

例如 `100×100` 图片进入 `320×180` 画幅：

| 参数 | 目标矩形 |
|---|---|
| contain | `(70, 0, 180, 180)` |
| cover | `(0, -70, 320, 320)` |
| contain + scale 0.5 | `(115, 45, 90, 90)` |

测试 `T/clipFraming.test.ts` L45–73 已明确验证这些几何结果。

但 DOM 中的替换元素会先把 object-fit 内容裁切到自身内容盒内，CSS transform 随后作用于完成布局的元素。[CSS Images 的 object-fit 规则](https://www.w3.org/TR/css-images-3/#the-object-fit) 和 [CSS Transforms 的布局关系](https://www.w3.org/TR/css-transforms-1/#module-interactions)

Canvas 和 FFmpeg 则保留完整缩放后的源矩形，最后才在输出画幅边界裁切。

#### 可复现的几何反例

**【纯函数实测 + CSS 规则推导】**

```text
源素材 = 200×100
画幅   = 100×100
fit    = cover
scale  = 1
offsetX = -0.1
offsetY = 0
```

本次实际执行 `computeFramedRect` 得到：

```text
x = -60
y = 0
width = 200
height = 100
```

Canvas / FFmpeg 完整媒体矩形为：

```text
[-60, 140)
```

因此输出的 `[0,100)` 仍有素材覆盖。

DOM 元素在 object-cover 后，200px 的内容先被裁到元素自身的 100px 宽盒子，再将这个盒子向左移动 10px。

结果是右侧可能露出 10px 背景，且无法直接看到原始画面先前被 object-fit 裁掉的那部分。

同类问题还会发生在：

- `cover + scale < 1`
- `cover + 非零 offset`
- 素材画幅与舞台差异非常大
- 需要通过拖移重新构图的横转竖、竖转横场景

这是优先级很高的几何一致性风险。应通过带坐标格的真实素材进行 DOM 截图与导出帧比对。

### G6.6 非整数像素与负偏移

Canvas `drawImage` 接受浮点目标矩形。

DOM transform 同样可以接收小数 CSS px。

FFmpeg：

- `formatNumber()` 只保留最多六位小数。
- `scale` 的输出宽高最终是整数像素。
- `overlay` 的坐标还涉及整数转换和色度子采样对齐。

FFmpeg 4.4 的 `normalize_xy` 源码对坐标执行整数转换及色度对齐。[FFmpeg 4.4 vf_overlay.c](https://ffmpeg.org/doxygen/4.4/vf__overlay_8c_source.html)

因此，即使三者输入相同的归一化偏移，也不能保证亚像素平移或负偏移时边缘完全相同。

当前没有发现统一的三端像素舍入合同。

### G6.7 主轨和 overlay 轨

实际媒体叠加结构固定为图片在下、视频在上、文字最上。

`E/ffmpegFiltergraph.ts#buildBasicVisualGraph` L387–393 根据：

```text
trackIndex
startFrame
clip.id
```

排列视觉合成顺序。

DOM / Canvas 对每个视觉类型只选择第一个当前活动片段：

- `W/player/timelinePlayback.ts#findClipByType` L3–5
- `X/timelineWebmExport.ts#selectClip` L85–87

而 FFmpeg 继续处理全部视觉片段。

正常编辑中的同轨放置限制会降低同轨重叠的发生概率。但 `normalizeTimeline` L151–167 对媒体片段主要执行清洗与排序，没有在此处统一消除媒体重叠。

对旧工程、外部构造时间轴或异常重叠数据，存在 DOM / Canvas 只取第一段、FFmpeg 将多段继续叠加的差异。

转场期间的完整白底遮挡属于另一个图层问题，见 G3.7。

### G6.8 旋转

当前媒体 `ClipFraming` 没有 rotation 字段。

`OverlayTransform.rotation` 仅存在于文字预留结构中，尚未落到渲染。

因此当前正式媒体取景功能只有：

```text
contain / cover
scale
offsetX
offsetY
```

不存在可证明的三端媒体旋转一致性实现。

---

## G7. 音频一致性

### G7.1 片段音频模型

`T/clipAudio.ts` L3–13、24–36。

```text
gainDb         = -60 到 0
muted          = false
fadeInFrames   = 0
fadeOutFrames  = 0
```

淡入淡出总时长不能超过片段可见时长。

`#gainFromDecibels` L46–48：

```text
gain = 10^(gainDb/20)
```

`#clipAudioGainAtFrame` L51–60：

```text
relative = frame - startFrame
remaining = endFrame - frame

fadeInGain  = min(1, relative / fadeInFrames)
fadeOutGain = min(1, remaining / fadeOutFrames)

最终 gain = 10^(gainDb/20) × min(fadeInGain, fadeOutGain)
```

未启用相应淡化时增益为 1。

### G7.2 预览端

`P/TimelinePreview.tsx` L83–85 设置播放器本地监听状态：

```ts
volume = 1
muted = false
```

`T/clipAudio.ts#resolvePreviewMediaVolume` L63–73：

```text
实际 DOM 音量
= masterVolume × clipAudioGainAtFrame
```

需要区分两类音量控制：

| 控件 | 当前作用范围 |
|---|---|
| 播放器总音量、播放器静音 | 仅预览监听 |
| 视频或音频片段的 gainDb、muted 和淡化 | 写入片段，可进入 FFmpeg |
| Inspector 的 Music volume | 对音乐片段写入 gainDb |

最后一项证据为 `P/inspector/PreviewInspector.tsx` L161。

因此用户把预览播放器静音后导出仍然有声音，符合当前数据作用范围。

### G7.3 WebM

**全部无声。**

证据见 B6。

这同时影响：

- 视频源音频。
- BGM。
- 片段音量。
- 淡入淡出。
- 整片静音与非静音的区别。

### G7.4 FFmpeg 音频链

`E/ffmpegFiltergraph.ts#clipAudioProcessingFilters` L34–55。

`#buildAudioGraph` L312–375。

源音频来自：

```text
独立音频轨 clip
或 asset.kind === audio
或带 hasAudio=true 的视频 clip
```

每条源处理顺序：

```text
atrim=start: end
→ asetpts=PTS-STARTPTS
→ volume
→ afade in
→ afade out
→ adelay
→ 必要时 apad
→ 必要时 atrim 到时间轴总长
```

片段静音：

```text
volume=0
```

非零衰减：

```text
volume=10^(gainDb/20)
```

时间轴偏移：

```text
startMs = round(startFrame / fps × 1000)
adelay=startMs|startMs
```

单音频源直接输出 `[aout]`，没有 `amix`，也没有多源情况下的全时长补齐。

多源：

```text
apad,atrim=end=<timelineDuration>
```

随后：

```text
amix=inputs=N:duration=longest:dropout_transition=0,
volume=N
```

该处理用于兼容旧版 FFmpeg，并恢复未归一化的混合音量。

### G7.5 无音轨、静音和缺失素材

| 情况 | 预览 | FFmpeg 主路径 |
|---|---|---|
| 视频无原声，无 BGM | 无声 | `-an` |
| 视频无原声，有 BGM | BGM 播放 | AAC 混入 BGM |
| 视频有原声，片段 muted | 原声静音 | 原声滤镜 `volume=0` |
| 所有片段静音但源素材有声音 | 无声 | 可能保留静音 AAC |
| 音频从时间轴中间开始 | 到活动位置开始播放 | `adelay` |
| 单一音轨早于画面结束 | 音轨结束后无声 | 音频流可以提前结束 |
| FFprobe 探测失败 | 浏览器可能仍可播放 | 明确停止导出 |
| BGM URL 无法本地解析 | 视 Chromium 可播放性 | 可能整体进入无声 WebM |

没有生成统一的 `anullsrc` 静音占位轨。

没有自动使用 `acrossfade`。

### G7.6 名义增益一致与实际波形差异

**已具备的一致性**

- 同样的分贝换算。
- 同样的最大增益限制。
- 同样的片段静音语义。
- 同样的线性淡化目标。
- 片段裁剪与音频源窗口共同进入 manifest。

**尚未统一的实现**

1. DOM 音量跟随时间轴帧和离散指纹更新。
2. FFmpeg `afade` 在音频处理链中执行。
3. 时间轴帧以秒表示，`adelay` 进一步舍入到毫秒。
4. BGM 和视频原声使用两个独立 HTML 媒体元素。
5. 视频缓冲不会自动阻止 BGM 继续前行。
6. 转场音频没有自动与视觉曲线相乘。
7. 未发现统一混音限幅器或多源响度管理。

### G7.7 真实音频测试的覆盖边界

根因合同：

`R/2026-08-28-clip-audio-preview-export-parity.root-cause.json` L34–53。

测试：

- `T/clipAudio.test.ts` L26–61
- `X/renderManifest.test.ts` L161–193
- `E/exportManifest.test.ts` L147–199
- `E/ffmpegFiltergraph.test.ts` L205–369
- `E/ffmpegFiltergraph.integration.test.ts` L38–119
- `tests/ux/audio-timeline.walk.mjs` L117–145

其中真实 FFmpeg 集成测试构造一段设置为 `-6dB` 且带前后淡化的音频，编码后使用 FFprobe 确认 AAC，再比较中间 0.75–1.25 秒的平均音量。

允许衰减范围为：

```text
-7 dB < attenuation < -5 dB
```

真实 UI 走查也检查 `<audio>` 发生时间推进，以及 MP4 存在 AAC 音轨。

目前没有由这些测试证明持续播放 30 分钟后的音画漂移、转场期间波形一致，或 WebM 带有声音。

---

## G8. 帧率、时间戳、空隙、静态图片、倍速和解码器

### G8.1 帧率定义存在入口差异

`T/timelineMath.ts#normalizeFps` L18–30：

```text
默认 fps = 30
有限且大于 0 的数值予以保留
```

`E/exportManifest.ts#assertValidProfile` L140：

```text
profile.fps 必须为 1–120 的整数
```

`#assertValidManifest` L295：

```text
timeline.fps 必须为 1–120 的整数
```

因此：

| fps | 时间轴规范化 | 当前 MP4 清单校验 |
|---:|---|---|
| 24 | 保留 | 接受 |
| 25 | 保留 | 接受 |
| 30 | 保留 | 接受 |
| 60 | 保留 | 接受 |
| 120 | 保留 | 接受 |
| 23.976 | 保留 | 拒绝 |
| 29.97 | 保留 | 拒绝 |
| 59.94 | 保留 | 拒绝 |
| 240 | 保留 | 拒绝 |

这是一处明确的数据模型和生产导出约束不一致。

需要区分源视频的 29.97fps 与时间轴本身设置为 29.97fps。前者可以在 30fps 时间轴上作为素材读取，后者会遭遇上述清单限制。

### G8.2 VFR、高帧率和源帧语义

`T/buildGenerationNodeTimelineClip.ts#withVideoDuration` L12–20：

```text
frameCount = round(durationSeconds × timelineFPS)
```

`T/buildClipFromAssetRef.ts` L33–42 采用类似方式。

因此，时间轴中的源帧数主要以时间轴 fps 离散化，并没有保存完整的源视频 PTS 表。

`E/mediaProbe.ts` L448–475 虽然能读取源平均帧率和名义帧率，但导出素材探测写回没有保存这一层完整时间映射。

以 60fps 视频进入 30fps 时间轴为例，时间轴每帧的目标源时间间隔约为 33.33ms。

| 渲染器 | 帧选择方式 |
|---|---|
| DOM 播放 | Chromium 按原媒体时间播放，播放头反算到时间轴 |
| DOM 暂停 | 显式设置素材时间 |
| Canvas | 目标时间加微小偏移后 seek |
| FFmpeg | trim、setpts、滤镜图时间同步、最终 `-r` |

对 VFR 或非整数源帧率，三者可能选择不同的临近解码帧。

目前没有同一套源 PTS 索引和解码帧选择合同。

### G8.3 暂停帧采样

**【已修复的部分】**

`export.timeline-frame-sampling` 合同已将 WebM 和 Agent 读帧收口到同一个 `seekFrame`。

原始问题：

- 60fps 绿色帧读成前一个红色帧。
- 首帧有时读成白色。
- `seeked` 事件本身不足以证明目标像素正确。

证据：

- `R/2026-12-12-timeline-frame-sampling.root-cause.json` L4–24
- `O/export.timeline-frame-sampling.json` L9–26
- `X/timelineWebmExport.ts` L173–188、262–270
- `tests/ux/timeline-frame-readback.e2e.mjs` L27–68

**仍然存在的差异**

`P/previewMediaSync.ts#syncMediaElementPlayhead` L113–145 的 DOM 暂停 seek 使用理论帧时间，没有使用 Canvas 那条 `+min(0.001,0.25/fps)` 规则。

DOM 也没有使用 `new VideoFrame(video)` 固定像素。

因此，当前合同覆盖的暂停采样消费者是 WebM 和 Agent，不能扩大解释为整个实时 DOM 和最终 MP4 均已逐帧一致。

### G8.4 FFmpeg 时间基和六位小数

`E/ffmpegGraphPrimitives.ts#secondsFromFrames` L28–30：

```text
seconds = frames / fps
```

`#formatSeconds` L43–46：

```ts
Number(seconds.toFixed(6)).toString()
```

本次纯函数实测：

```text
1/30 → 0.033333
2/30 → 0.066667
```

`#formatNumber` L48–52 同样最多保留六位小数。

该文件 L39–41 的注释已明确指出，滤镜时间基的取整可能改变端点帧是否命中。

普通视觉 clip 使用：

```text
gte(t,start) * lt(t,end)
```

字幕使用：

```text
between(t,start,end)
```

转场又使用 `T` 和秒数计算进度，且经过 `fps`、`settb=AVTB`。

三者并没有完全统一到整数帧编号上。

### G8.5 空隙是否黑屏

**【源码确认】当前主导出视觉空隙默认是白色。**

| 场景 | DOM | Canvas | FFmpeg |
|---|---|---|---|
| 无活动媒体 | 编辑器空隙提示 | 默认白色 | 默认白色 |
| 只有 BGM | 空隙提示，音频播放 | 白色、无声 | 白色 + AAC |
| 只有文字 | 空态/空隙背景上叠文字 | 白色上绘制文字 | 标准顶栏可能进入 WebM 路径 |
| contain 留边 | 页面纸色或下层画面 | 白色或下层画面 | 白色或下层画面 |
| fade 中点 | 黑色 | 黑色 | RGB 混合至黑 |
| WebM 最终画幅补边 | 不适用 | 中间画布 | FFmpeg `pad` 固定黑色 |

证据：

- `P/TimelinePreview.tsx` L419–463
- `X/timelineWebmExport.ts` L68–70、281–299
- `E/ffmpegFiltergraph.ts` L385、510
- `E/ffmpegCommandBuilder.ts` L65

所以“空隙一定导出黑屏”不符合当前 HEAD。

用户看到的黑边仍可能来自 WebM 二次适配、切实际素材、fade 黑场或其他解码问题，需要按实际后端判断。

### G8.6 图片静态帧

`W/generationCanvas/model/buildClipFromGenerationNode.ts`：

- `#DEFAULT_IMAGE_SECONDS` L10，默认 3 秒。
- `#resolveFrameCount` L59–74，支持 `imageDurationSeconds`。
- L104–107，读取 `node.meta.imageDurationSec`。

`T/buildClipFromAssetRef.ts` L5–9、33–42 对普通素材库图片默认同样为 3 秒。

三端处理：

| DOM | Canvas | FFmpeg |
|---|---|---|
| 图片元素在活动窗口内持续显示 | 每帧重新 drawImage | `-loop 1 -t` 后 `trim`、`setpts`、`overlay` |

FFmpeg `E/ffmpegFiltergraph.ts#buildInputs` L283–304 将同一静态素材的循环输入时长设置为消费该素材的最长片段时长。

`E/ffmpegGraphPrimitives.ts` L54–84 明确避免统一添加 `-framerate`，原因是过去的逐帧验证发现改变静帧输入时间基会翻转部分叠加边界。

图片渲染方式已经避免了每一个图片素材都生成全片时长的输入。

### G8.7 倍速

`T/timelineTypes.ts#TimelineClip` L32–52 没有正式倍速字段。

当前三个实现没有形成如下共同语义：

- DOM `playbackRate`
- Canvas 按倍速重映射源时间。
- FFmpeg `setpts` 倍速表达式及音频 `atempo`。

当前 `setpts` 主要用于把裁剪后的素材移动到时间轴位置。

因此，时间轴正式媒体播放速度应按 1× 理解。不能将改变片段长度直接视为实现了倍速变换。

### G8.8 解码器和素材 URL 差异

#### DOM

`P/TimelinePreview.tsx` L112–119 解析当前视频 URL，并使用：

```ts
useVideoPlaybackHeal({ rawUrl: videoUrl })
```

`src/media/useVideoPlaybackHeal.ts` L68–104 在特定解码错误下，可以对本地视频调用 `ensurePlayable`，并临时切至修复后的播放 URL。

#### 导出

`X/exportApi.ts#createTimelineExportManifest` L51 重新执行：

```ts
resolveTimelinePlaybackUrls(...)
```

`T/timelinePlaybackUrl.ts` L18–52 对所有媒体片段执行 URL 解析。

主预览普通图片实际直接读取 `imageClip.url`，BGM 直接读取 `audioClip.url`。导出会重新解析所有片段。

此外，预览视频采用 `crossOrigin="use-credentials"`，Canvas 加载视频和图片采用 `anonymous`。

因此存在三类实际风险：

1. 预览当前使用的修复 URL 没有通过当前组件直接传给导出。
2. 旧工程的图片或音频 URL 在导出解析后可能与 DOM 当前 URL 不同。
3. 依赖凭证的远程素材可能在 DOM 可播放，在 Canvas 加载或像素读取时失败。

这三项有源码依据，具体哪些实际素材会触发仍需真机复现。

---

## G9. 导出性能基线与架构瓶颈

### G9.1 FFprobe 串行探测

**【源码确认】**

`E/exportAssetProbe.ts#probeExportAssets` L75–98。

每个非图片 asset 顺序等待一次 FFprobe。

按素材数量 N，准备阶段的探测时间近似：

```text
Tprobe = Σ probeTime(asset_i)
```

同一节点同一 URL 经 manifest 合并后只保留一个 asset。不同节点即使指向相同 URL，也不保证在这一层按 URL 全局合并。

现有逻辑没有：

- 批量 FFprobe。
- 有界并行探测。
- 利用导入时探测数据直接跳过本次探测。
- 可见的跨任务媒体元数据缓存。

探测的好处是避免静默丢失原声，代价是导出准备时间会随独立素材累积。

### G9.2 普通视频始终进入解码、合成和重编码

`E/ffmpegFiltergraph.ts#buildBasicVisualGraph` L380–453。

每段素材都会进入以下处理：

```text
trim
→ setpts
→ scale
→ overlay
→ format
→ libx264
```

输入参数 `E/ffmpegFiltergraph.ts#buildInputs` L294–302 为普通视频生成空的 `inputArgs`。

没有在每个视频输入上预先加入针对剪辑窗口的 `-ss` 快速寻址。

重复素材复用的部分已经有优化：

- `collectReferencedClips` L168–193，输入编号按 asset ID 复用。
- `buildBasicVisualGraph` L395–408，视频 split。
- `buildTransitionVisualGraph` L540–551，转场素材 split。
- `buildAudioGraph` L327–344，音频 asplit。

因此更准确的描述是，每个片段都需要独立的滤镜处理分支，同素材可共享输入。不能简单描述成每个片段必定重新开启一个完整独立解码器。

最终仍统一重编码整个成片。

### G9.3 CPU 编码固定参数

`E/ffmpegCommandBuilder.ts` L93–104、121–134。

```text
libx264
preset medium
CRF 28 / 23 / 18
```

当前没有按机器能力选择硬件编码器，没有根据简单剪切跳过重新编码，也没有生产路径上的 concat stream copy。

这会使以下简单场景仍承担完整编码成本：

- 单视频无修改导出。
- 多个 H.264 视频直接顺序拼接。
- 同分辨率、同帧率视频的基础剪切。
- 只调整音频但不改变画面的导出。

### G9.4 字幕性能的真实历史基线

**【历史实测，已修复主要时间成本】**

来源：

- `docs/plan/2026-09-21-export-text-overlay-cost.md` L149–207
- `R/2026-09-21-export-text-overlay-cost.root-cause.json` L5–7、255–260

文档于 2026-09-22 对新旧版本交替各运行三次，记录中位数与范围。

#### 15 秒校准素材

| 字幕数 | 修复前中位耗时 | 修复后中位耗时 | 修复前峰值内存中位 | 修复后峰值内存中位 |
|---:|---:|---:|---:|---:|
| 2 | 7.5s | 2.5s | 0.93GB | 0.92GB |
| 60 | 293.1s | **9.1s** | 6.06GB | 5.07GB |

60 条字幕耗时改善约 32 倍。

内存波动范围重叠，仓库合同明确没有确认可复现的内存改善。

#### 202.9 秒完整素材

| 字幕数 | 修复后耗时中位 | 峰值内存中位 |
|---:|---:|---:|
| 2 | 26.5s | 0.94GB |
| 60 | 66.0s | 4.26GB |
| 120 | 69.8s | 4.72GB |

独立验收方对于 120 条字幕测得的峰值内存为 6.43GB。

当前必须保留的判断是：字幕多导致的几十倍时间放大已被修复，但多级 overlay 的内存占用仍可能很高。

#### 当前性能门岗

`tests/ux/real-media-export-overlay-cost.probe.mjs` L39–45、191–228。

主要判据：

```text
素材片长 = 15 秒
时间轴 fps = 30
字幕数 = 2 与 60

每条静帧输入不超过自身可见窗口 + 1秒
输出帧数 = 450
60条字幕 / 2条字幕耗时倍数 ≤ 8
```

`E/ffmpegGraphPrimitives.ts` L63–65 和 `scripts/check-heavy-path.mjs` L176–192 还对循环静帧输入的构造位置进行约束。

根因合同 L258–259 说明实际逐帧等价验证曾在 macOS arm64 的随包 FFmpeg 4.4 上完成，真实素材性能探针依赖本机素材，没有覆盖全部平台的逐帧验证。

### G9.5 连续转场仍然是高成本路径

**【历史实测 + 当前源码确认】**

`E/ffmpegFiltergraph.ts#buildTransitionVisualGraph` L558–585。

核心循环：

```text
previous = 已合成的全部前序片段
current  = 新加入的片段

previous 尾部克隆 current 的完整长度
current  头部克隆 previous 的累计长度

对两条完整流做逐像素 blend
previous = 本轮全部输出
```

每增加一个转场，前面已经处理过的画面继续进入下一层混合。

设每段片长近似相等，连续转场数为 k。

```text
处理量与 1 + 2 + ... + k 同阶
```

即：

- 固定每个片段时长时，累计处理量约为 `O(k²)`。
- 固定总片长时，整体滤镜处理量随连续转场数近似线性增加。

#### 历史测量一

`docs/plan/2026-09-21-export-text-overlay-cost.md` L153–158。

同一 15 秒校准素材：

| 转场数 | 耗时 |
|---:|---:|
| 0 | 3.7s |
| 2 | 45.2s |
| 6 | 141.5s |
| 12 | 278.2s |

#### 独立验收测量

`R/2026-09-21-export-text-overlay-cost.root-cause.json` L256。

15 秒，1080×1920，dissolve：

| 转场数 | 独立验收耗时 |
|---:|---:|
| 0 | 1.9s |
| 1 | 46.1s |
| 2 | 91.7s |
| 6 | 190.9s |
| 12 | **421.8s** |

第一个转场即出现约 24 倍的时间增长。

**当前 HEAD 仍保留同样的累计 tpad + blend 结构。**

同时，历史合同中“没有一键全加转场”的描述已经过时。

当前存在：

- `T/TimelineContextMenu.tsx` L119–134，套用到所有接缝。
- `T/timelineTransition.ts#collectApplicableSeams` L117–140。
- `W/workbenchStore.ts#setTimelineTransition` L537–550，支持转场数组批量写入。

因此当前用户已经可以通过一次批量操作构造较长的连续转场链。

以上性能数字均为仓库历史结果。没有将它们当作指定 HEAD 的新鲜实测值。

#### 补充：60 秒 1080p24 近期实测对照（2026-12-13，PR `#1924` Comment #33）

在同一套 `ffmpegFiltergraph.ts` / `ffmpegCommandBuilder.ts` 逻辑（`origin/main@a0c8440c1f`，至本基线 `HEAD@4ba46d443` 零改动）下，macOS arm64 60s 1080p24 实测全硬切为 `21,858 ms`（`2.74×` 实时），含 3 处转场骤增至 **`209,841 ms`（约 210s，`0.29×` 实时）**，仅换 `h264_videotoolbox` 不改滤镜图反而恶化至 `399,045 ms`（`0.15×`）；完整实测表见 [`05-problems-and-evidence.md`](./05-problems-and-evidence.md) §4.2。

### G9.6 WebM 路径性能

`X/timelineWebmExport.ts` L126–157、334–445。

主要成本包括：

1. 并行加载完整时间轴的视觉素材。
2. 每个视频片段创建单独媒体元素。
3. 每个活动视频帧进行 seek。
4. 转场期间同时处理两个视频端点。
5. 每帧 Canvas 2D 合成。
6. 逐帧 `VideoFrame` 创建和关闭。
7. `setTimeout(1000/fps)` 墙钟等待。
8. MediaRecorder 编码 WebM。
9. 完整 Blob 保留及 IPC 分块传输。
10. FFmpeg 再次解码 WebM 并编码 MP4。

1080p 竖版中间画布为 1920×3413，约 655 万像素。

目标 MP4 1080×1920 约 207 万像素。

单按中间画布面积计算，竖版 WebM 绘制约为目标像素数的 **3.16 倍**。随后还要缩小至目标尺寸。

这是由现有宽度与画幅计算直接推导出的额外工作量，并非实际 FPS 或 GPU 性能测量。

---

# 3. 主动补充发现

## G10.1 导出回执无法证明成片内容正确

`E/exportJobs.ts#finishExportTempInput` L481、547–553。

写入成功结果时使用：

```text
durationMs = manifest.durationFrames / manifest.fps × 1000
```

该时长来自清单。

`E/exportJobManager.ts#normalizeSuccessfulResult` L161–207 检查：

- 审计清单摘要。
- 执行 backend 是否匹配。
- WebM 输入摘要和字节数。
- 执行关联摘要。
- 输出文件是否属于对应项目。
- 文件是否存在。
- 文件是否非空。
- 回执字节数是否正确。

`#verifyJobOutputForProject` L398–420 明确返回：

```ts
verificationLevel: "export_job_output"
contentDecoded: false
```

所以当前 `verify_render` 成功仍不能证明：

- 真实视频分辨率正确。
- 成片真实时长与 manifest 一致。
- 没有缺帧。
- 音轨包含预期内容。
- 字幕全部出现。
- 预览与导出颜色相同。
- 转场没有退化。

这也解释了为什么尺寸错配、静音、画面偏差可能与成功回执同时存在。

## G10.2 字幕 PNG 写入失败可能被跳过

`X/textOverlayPng.ts#renderTextOverlays` L16–30。

当无法获取 Canvas context、PNG Base64 为空时，直接跳过对应文字。

主进程：

`E/exportJobs.ts#writeTextOverlayFiles` L109–127。

```ts
try {
  fs.writeFileSync(...)
} catch {
  return
}
```

PNG 写入失败后，该条字幕不会出现在最终 `out` 数组内。

`#startExportJob` L349–355 随后使用实际成功写入的文件重新编译 filtergraph。

因此存在这种执行路径：

```text
原始 manifest 携带字幕 PNG
→ 审计清单保存对应摘要
→ 某张 PNG 写入失败
→ 最终 filtergraph 缺失该文字输入
→ 其余导出仍可能完成
```

当前没有在上述位置看到“预期字幕数必须等于实际成功落盘字幕数”的强制一致性检查。

这是高价值的内容完整性缺口。

## G10.3 Filtergraph 预编译警告未必进入持久化审计清单

`E/exportJobs.ts` L214–219 将不支持的转场等警告写入 `prepared.manifest.diagnostics`。

但 L342–346 创建审计清单时，传入的是：

```text
raw.manifest
effectiveProfile = prepared.manifest.profile
```

`E/exportAuditManifest.ts#createExportAuditManifest` L170–195 的 diagnostics 来源为 `raw.diagnostics`。

因此预编译阶段新生成的转场降级警告，没有通过这条字段复制路径自动进入最终持久化审计清单。

这会影响事后排查“转场为什么只剩硬切”。

## G10.4 Agent 导出、Production Run 和剪辑节点的默认参数不同

| 入口 | 画幅 | 分辨率 / 质量 |
|---|---|---|
| 主预览顶栏 | 当前 `previewAspect` | store 中的用户选择 |
| Agent `export_timeline` | 请求显式指定，缺省读当前画幅 | 缺省 1080p / standard |
| Production Run | 当前 `previewAspect` | 默认 1080p / standard |
| 画布 ClipNode 导出 | 固定 16:9 | 固定 1080p / standard |

证据：

- `P/TimelinePreview.tsx#handleExport` L306–313
- `T/agent/exportToolCall.ts#defaultStartExport` L121–147
- 同文件 `#applyExportToolCall` L173–204
- `W/capability/capabilityApplyHandler.ts` L656–693
- `W/generationCanvas/nodes/ClipNode.tsx#handleExport` L399–417

ClipNode 的局部预览：

`W/generationCanvas/nodes/ClipNodePreview.tsx` L35–60、77–95。

它固定 `aspect-video`、`object-contain`，默认静音，图片优先使用 thumbnailUrl。

`ClipNode.tsx` L148–155 调用 `useTimelinePlaybackClock` 时也没有传入主预览的 `readMediaClock`。

因此不同入口的“预览”和“导出”不能默认视为具有完全相同的设置及播放语义。

## G10.5 Production Run 的转场数量合同允许显式硬切

`P/timelineSubtitleTransitionContract.ts#validateDraftFilmTimeline` L101–159。

`#assertDraftFilmReady` L161–170。

Production Run 对约 30 秒成片要求：

- 时长在 25–35 秒。
- 至少 6 个镜头。
- 画面连续覆盖全片。
- 至少一条字幕。
- 至少两条明确声明的转场。

这里的计数采用 `input.transitions.length`。

测试：

`P/timelineSubtitleTransitionContract.test.ts` L80–104。

测试明确允许两条作者声明的 `cut` 满足转场数量要求。

同时 `match_cut`、`whip_pan` 也属于合法类型。

因此 Production Run 的转场数量验收不能证明成片包含两个实际的连续视觉过渡。

## G10.6 纯文字和纯音频时间轴的路由不同

`P/previewExportRequest.ts#canExportPreviewTimeline` 只检查 `D > 0`。

`X/renderManifest.ts#buildRenderManifestRequest` L165–178 会过滤没有媒体片段的轨道。

因此：

- 纯文字时间轴具有正时长，但没有媒体 tracks 和 assets，可以进入 WebM 路径。
- 纯音频时间轴具有媒体 tracks 和 assets，素材可本地解析、探测成功时可以走 FFmpeg 白底 + 音频导出。
- 文案层面的“可导出”不能推导出最终采用的 backend 或是否带音频。

## G10.7 Production Run 的 WebM 捕获重新读取状态

`W/capability/capabilityApplyHandler.ts` L656–693 将生产导出拆为：

```text
production.export
production.capture-export
```

两个调用都从 `useWorkbenchStore.getState()` 读取当前时间轴和画幅。

`E/exportJobs.ts#executeProductionRunExport` L241–279 在无法构建 filtergraph 时调用 `input.captureWebm()`。

该分支具有两次获取渲染状态的机会。若两次调用之间项目时间轴发生变化，需要结合更上层的任务冻结或 revision 约束判断是否能够保证同一份输入。

上述局部函数没有直接复用第一次构造 manifest 时持有的完整 renderer 时间轴快照。

**【待实测】** 这是一项需要核对生产任务并发编辑保护的输入一致性风险。

---

# 4. 已修复事项与仍然存在的差异

| 问题 | 指定 HEAD 状态 | 证据 |
|---|---|---|
| 核显播放发生 0.3 秒漂移硬 seek | 已修复 | #1913，`ee72da767` |
| 稳态播放逐帧重渲染主预览 | 已加入离散订阅 | #1913，`previewStageSnapshot.ts` |
| 每个时间轴 video clip 挂视频元素 | 当前已换成胶片条 | `TimelineClip.tsx` L53–55、241–266 |
| Agent / WebM 60fps 相邻帧读错 | 已修复共同暂停采样 | #1893，`530376f3a` |
| ffprobe 失败静默当无音轨 | 已修复 | #1319，`9f2804985` |
| 片段 offsetEnd 被当成源结束帧 | 已修复 | `renderManifest.ts` L125–135 |
| 同节点不同结果共用错误 URL | 已修复 | `renderManifest.ts` L58–81 |
| fade 中点闪绿 | 已修复 | #517，`714c868f1` |
| 字幕静帧输入持续整个视频 | 已修复 | #837，`3c99bdffd` |
| 字幕多时高内存 | 仍存在 | `export-text-overlay-cost` 合同 L255 |
| 首个方形素材自动改成片画幅 | 当前正式行为 | #1670，`7361dbbf5` |
| 分镜显式画幅约束最终成片 | 当前链路未实现 | `sendStoryboardToTimeline` → `matchFirstVisualAspect` |
| WebM 中间录制缺音频 | 仍存在 | `timelineWebmExport.ts` L353–360 |
| WebM 回转错误识别分辨率 | 已由纯函数复现 | `exportJobs.ts` L452–454 |
| 明确统一色彩空间与范围 | 未实现 | `ffmpegCommandBuilder.ts`、`ffmpegFiltergraph.ts` |
| match_cut / whip_pan 实际效果 | 未实现，硬切 | `ffmpegFiltergraph.ts` L242–244 |
| 真实素材转场余量 | 未实现 | `ffmpegFiltergraph.ts` L563–578 |
| 自动音频 acrossfade | 未实现 | 音频根因合同 L51–53 |
| 字幕结束帧半开区间统一 | 未实现 | `ffmpegTextOverlayGraph.ts` L74 |
| cover 后平移的裁剪顺序统一 | 存在结构差异 | `previewMediaFraming.ts` 与 `clipFraming.ts` |
| 连续转场重复全时长混合 | 仍存在 | `ffmpegFiltergraph.ts` L563–584 |
| 生产硬件编码 / 快速拼接 | 未接通 | `ffmpegCommandBuilder.ts`、`exportJobs.ts` |
| 成品回执解码验证 | 未实现 | `exportJobManager.ts` L398–420 |

---

# 5. 当前验证能力与重构验收缺口

现有测试分布在不同层次，分别证明组件逻辑、生成参数和部分真实产物行为。

| 验证能力 | 已有证据 | 当前无法保证 |
|---|---|---|
| 视频播放时钟 | `previewPlaybackClockSync.test.tsx` | 长时间真机音画同步 |
| 取景数学 | `clipFraming.test.ts` | CSS、Canvas、FFmpeg 最终像素一致 |
| 转场曲线 | `timelineTransition.test.ts` | 实际视频端点逐帧一致 |
| Canvas 读帧 | `timeline-frame-readback.e2e.mjs` | 同帧 DOM 和 MP4 等价 |
| 字幕折行 | `textLayout.test.ts`、`textOverlayCanvas.test.ts` | 真实字体下 DOM 与 PNG 行框一致 |
| 音频增益 | `ffmpegFiltergraph.integration.test.ts` | 多路混音、转场、持续播放波形一致 |
| FFmpeg 视觉导出 | `editing-real-user-pass.walk.mjs` | 每一帧严格对齐 |
| 字幕成本 | `real-media-export-overlay-cost.probe.mjs` | 连续转场成本和跨平台峰值内存 |
| 作业验证 | `verifyJobOutputForProject` | 解码后分辨率、音轨、字幕和画面真实性 |

根据本次发现，至少需要以下共同输入才能充分检验重构后的三条表现。

| 测试素材 | 应核查的结果 |
|---|---|
| 16:9 分镜，首镜为方形占位图 | 分镜、Inspector、实际导出分辨率 |
| 七种画幅 × 两档分辨率 × 两种后端 | 实际 MP4 宽高与请求 profile |
| 带帧号的 30/60fps 视频 | 首帧、末帧、接缝、主动 seek |
| 23.976 / 29.97 / VFR 视频 | 源时间映射与实际输出帧 |
| Full range 与 limited range 色阶图 | 黑位、白位、颜色矩阵和输出标签 |
| 横版视频进入方形或竖版画幅 | contain、cover、正负偏移、缩小后取景 |
| 视频下方存在图片且视频留边 | 转场窗口内外图层遮挡 |
| 五种声明转场 | 实际视觉效果及音频边界 |
| 两段具有显著剪辑余量的动态视频 | 冻结帧与真实余量的实际使用情况 |
| 中英文、长 URL、Emoji、相邻字幕 | 折行、字体、背景框和结束帧 |
| 视频原声、BGM、无声素材、片段静音 | 实际音轨、增益包络与同步 |
| 仅文字、仅 BGM、含时间空隙 | 背景色、总时长与后端 |
| 15 秒连续 0/1/2/6/12 个转场 | 墙钟时间、峰值内存和正确帧数 |

以上为依据本次代码差异推导的验收范围，未将其标为已经通过的测试。

---

# 6. 事实包最终判断

Nomi 当前最根本的预览与导出一致性问题，可以归纳到五个已经获得源码证据的边界。

| 边界 | 当前事实 |
|---|---|
| 成片意图 | 分镜画幅、项目预览画幅、导出入口参数和 WebM 分辨率还原分别持有部分决定权 |
| 像素合成 | DOM、Canvas、FFmpeg 各自执行裁剪、背景、透明度和图层组合 |
| 时间与采样 | 媒体时钟、墙钟、暂停 seek、FFmpeg PTS 并存 |
| 声音 | DOM 实时播放、FFmpeg 离线混音、WebM 无声 |
| 完成验收 | 作业回执验证文件和执行证据，尚未验证解码后的内容等价 |

**其中最值得优先纳入视频体验整体重构的，是画幅决定权、WebM 无声与尺寸错配、转场累积成本、字幕边界、取景预裁剪以及成品解码验收。**

这些问题均已经能够定位到具体的数据所有者、执行分支或代码合同。色彩偏差程度、缓冲后的实际音画漂移、各平台 `tpad` 可用性，以及 #1920 W1-E 的原始现场触发条件，仍应保留为未完成实证的项目。