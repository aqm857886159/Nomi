# 06 · 遥测覆盖范围与创作者操作盘点

**事实基线**：`4ba46d4430dedd40bd2470f52c8f6540f11cd138`，2026-12-14。

> **无仓内真实聚合遥测数据，以下高频工作流为基于产品入口与代码路径的推断。**
>
> 这里的“无”限定于能够证明生产用户时间轴编辑行为频率、成功率及操作顺序的仓内数据。仓库存在遥测实现、聚合脚本、历史走查和开发环境性能结果。

为便于核对，下文较长的 `file#symbol` 采用以下仓库相对目录缩写：

| 缩写 | 仓库目录 |
|---|---|
| `S` | `electron/shared/agentCapabilities/` |
| `L` | `electron/agentLane/` |
| `C` | `electron/capabilityCore/` |
| `A` | `src/workbench/timeline/agent/` |
| `T` | `src/workbench/timeline/` |
| `W` | `src/workbench/` |
| `E` | `electron/telemetry/` |

## 1. 真实遥测事件覆盖范围

### 1.1 产品遥测事件完整清单

真源：

- `electron/telemetry/telemetryEvents.ts#TELEMETRY_EVENT_NAMES`
- `electron/telemetry/telemetryEvents.ts#TELEMETRY_EVENT_MIN_SCOPE`
- `electron/telemetry/telemetryEvents.ts#TelemetryProps`
- `electron/shared/contracts/telemetry.ts`
- `electron/shared/contracts/taskSettlement.ts#SETTLED_TASKS`

当前白名单共 **11 个事件**。

| 事件 | 最低告知范围 | 与视频体验的关系 |
|---|---:|---|
| `app.started` | 1 | 启动、版本、系统、语言及上次退出情况 |
| `onboarding.step` | 1 | 新手接入与首次生成 |
| `generation.completed` | 1 | 生成结果，可区分视频、图片、音频等能力 |
| `timeline.adopted` | 1 | 素材或生成结果成功落入时间轴 |
| `export.completed` | 1 | 导出结果及粗粒度耗时 |
| `update.action` | 1 | 更新流程 |
| `agent.tool.failed` | 1 | Agent 工具失败 |
| `agent.turn.completed` | 1 | Agent 回合结局 |
| `perf.session.summary` | 2 | 界面交互与长帧性能汇总 |
| `task.settled` | 3 | 主进程任务终态，覆盖视频生成、拉片、导入及导出 |
| `agent.trajectory.submitted` | 3 | Agent 回合步骤和工具轨迹 |

当前 `TELEMETRY_SCOPE_VERSION=3`。

**没有独立的 `timeline.edited`、`clip.trimmed`、`preview.played` 等事件。**

### 1.2 `timeline.adopted` 的所有生产调用位置

事件主体定义于 `W/adoption/adoptGenerationNode.ts#trackTimelineAdopted`。

生产发送位置如下，未计测试及事件类型声明。

| 精确位置 | 触发条件 | 计数单位 |
|---|---|---|
| `W/adoption/adoptGenerationNode.ts#runAdoptGenerationNode`，第 158 行 | 单个生成节点成功新落轨 | 新片段 |
| `W/adoption/adoptStoryboardBatch.ts#adoptStoryboardBatch`，第 258 行 | 分镜批量采纳成功 | 每个成功 placement |
| `T/addAssetToTimeline.ts#addAssetToTimeline`，第 89 行 | 素材插入指定位置成功 | 新片段 |
| `T/addAssetToTimeline.ts#addAssetToTimelineEnd`，第 110 行 | 素材追加至时间轴末尾成功 | 新片段 |

事件只有两个业务字段：

```ts
{
  capability,
  source
}
```

`electron/shared/contracts/telemetry.ts#TIMELINE_ADOPTED_SOURCES` 的 source 全部取值为：

- `canvas`
- `storyboard`
- `agent`
- `import`

`CapabilitySlot` 为 `text`、`image`、`image-edit`、`video`、`audio`、`3d`。

**统计边界**

- 生成节点和分镜采纳避免将幂等重放重复记入新落轨。
- 批量排片可能产生多条事件。
- `W/generationCanvas/agent/sendStoryboardToTimeline.ts#arrangeStoryboardToTimeline` 按调用选项决定 `agent` 或 `storyboard` 来源。
- 没有片段 ID、素材 ID、项目内具体落点、时长、原始手势或后续是否删除。
- 无法区分用户点击加入、拖入后又删除、最终保留至导出的完整过程。

因此，这一事件适合回答“有多少片段被采纳”，不适合直接回答“多少创作者使用了剪辑功能”或“多少次生成最终进入成片”。

### 1.3 `export.completed` 的真实发送范围

唯一生产发送实现：

`W/export/exportApi.ts#exportTimelineToMp4` 内部的 `trackExport`，第 92 行。

实际调用入口：

| 调用位置 | 入口 |
|---|---|
| `W/generationCanvas/nodes/ClipNode.tsx#handleExport`，第 410 行 | 画布 ClipNode 导出 |
| `W/preview/TimelinePreview.tsx#handleExport`，第 306 行 | 预览工作区导出 |
| `A/exportToolCall.ts#defaultStartExport`，第 129 行 | Agent 启动导出 |

事件字段：

| 字段 | 真实值 |
|---|---|
| `format` | 该调用点固定为 `mp4` |
| `durationBucket` | `<1s`、`1-5s`、`>5s` |
| `result` | `success`、`failure`、`cancel` |
| 故障身份 | 失败时可附分类身份 |

虽然 `E/telemetryEvents.ts#ExportFormat` 允许 `mp4`、`webm`、`gif`、`unknown`，当前该公共导出函数发送的是 MP4。

**已发现的统计边界和潜在偏差**

1. 桌面桥缺失、开始前已取消以及 manifest 构建错误发生在主要 `try` 之前，不一定进入 `trackExport`。
2. `exportApi.ts` 第 136 行附近，`startJob` 后检测到取消，会先上报 `cancel` 并抛错。第 205 行附近的 catch 又可能上报一次 `cancel`。存在重复取消计数路径。
3. 上述事件没有区分预览页、ClipNode、Agent 三个入口。
4. 没有 `backend`、分辨率、画幅、质量、项目时长、片段数等字段。
5. 所有超过五秒的导出共用一个耗时档。
6. 制作 Run 有独立导出执行链，不能假设所有导出都经过此 Renderer 事件。

### 1.4 `task.settled` 提供另一条任务结算证据

`electron/shared/contracts/taskSettlement.ts#SETTLED_TASKS` 完整任务类型为：

```text
model.connect
image.generate
video.generate
sample.upscale
image.layers
video.deconstruct
asset.import
video.export
agent.turn
```

终态结果为 `success`、`failure`、`cancelled`。

| 视频相关任务 | 实际结算位置 |
|---|---|
| `video.generate`、`sample.upscale` | `electron/tasks/generationSettlement.ts#observeGenerationSubmission`、`#consume` |
| `asset.import` | `electron/assets/assetsIpc.ts#observeAssetImport` |
| `video.deconstruct` | `electron/video/deconstructVideo.ts#deconstructVideo` |
| `video.export` | `electron/export/exportJobManager.ts#ExportJobManager.saveAndEmit` |
| `agent.turn` | `electron/agentLane/laneDesktopRuntime.ts#createDesktopLaneDependencies` |

公共发送函数为 `E/taskSettlement.ts#recordTaskSettlement`。

`ExportJobManager.saveAndEmit` 在作业第一次从活动状态进入终态时记录 `video.export`，有独立状态转换判断。

`task.settled(video.export)` 与 `export.completed` 的观察位置、计数时机和取消枚举不同。两者不能直接相加，也不能未经核对就互作一一对应的分母。

### 1.5 生成遥测

生产入口：

- `W/api/taskApi.ts#trackGenerationOutcome`
- `W/api/generationTelemetry.ts#generationTrackPayload`

`generation.completed` 可记录：

- 生成能力类别。
- 结果与总耗时档。
- `mode`，取值为 `text`、`image`、`firstLast`、`reference`、`other`、`none`。
- `modelClass`，取值为 `builtin`、`custom`、`local`。
- 提交耗时、等待耗时。
- 上游状态。
- `failureStage`，取值为 `submit`、`wait`、`fetch`、`land`。
- 适用的故障分类。

生成遥测能反映视频生成链路的健康度，无法单独反映生成结果是否满足剪辑目的。

---

## 2. 预览播放和性能到底记录了什么

### 2.1 `perf.session.summary`

主要接线：

| 文件 | 职责 |
|---|---|
| `src/main.tsx` 中的 `startPerfCollector()` | 启动渲染性能采集 |
| `W/WorkbenchShell.tsx#WorkbenchShell` | 绑定工作台场景 |
| `W/observability/perfScene.ts#bindPerfScene`、`#readPerfScene` | 读取当前页面及画布规模 |
| `W/observability/perfCollector.ts#createPerfCollector`、`#collector` | 采样、分档及发送 |
| `electron/settings/telemetryIpc.ts#withMainProcessFacts` | 补充主进程停顿信息 |

直接事件发送位于 `W/observability/perfCollector.ts#collector` 第 198 行。

数据包括：

| 字段 | 能解释的问题 |
|---|---|
| `interactionP75`、`interactionP95` | 交互延迟分档 |
| `longFramesPerMin` | 每分钟长动画帧分档 |
| `longestFrame` | 最长动画帧分档 |
| `observedMinutes` | 观察窗口时长 |
| `page` | 汇总时所在工作区，包括预览 |
| `nodes`、`imageNodes` | 画布节点规模分档 |
| `generating` | 当前是否有生成任务 |
| `cpuCores`、`memoryGb` | 硬件能力分档 |
| `mainStallMax`、`mainStallCount` | 主进程最大停顿及次数分档 |

采集使用浏览器 `event` 与 `long-animation-frame` 观察器。观察窗口不足一分钟不发送，支持隐藏、离页及周期性汇总。

两个观察器无法完整支持时，代码允许不出汇总。

**局限**

- `page` 取汇总时的当前场景。
- 不记录该窗口每一秒属于哪个页面。
- 不记录视频解码 FPS、丢帧、音画同步误差、首帧时间或 seek 延迟。
- 不能可靠地将一次长帧归因于播放、拖动、裁剪或调整取景。

### 2.2 `videoPlaybackTelemetry.ts` 的真实归宿

`src/media/videoPlaybackTelemetry.ts#recordVideoPlaybackState`、`#buildVideoPlaybackTelemetry` 构造 `preview.video.state`。

实际调用位置：

| 文件 | 调用点 | phase |
|---|---|---|
| `W/preview/TimelinePreview.tsx#TimelinePreview` | 第 509、517、520 行 | `error`、`metadata`、`canplay` |
| `T/TimelineMiniPreview.tsx#TimelineMiniPreview` | 第 128、132、135 行 | `error`、`metadata`、`canplay` |

记录字段：

- `phase`
- `host`，实际为 URL 的协议名
- `readyState`
- `networkState`
- 可选 `mediaErrorCode`

处理路径为：

```text
recordVideoPlaybackState
  → desktop.events.append
  → eventLogRepository.appendEvents
  → logInfo
```

`electron/events/eventLogRepository.ts#appendEvents` 第 227–233 行明确识别并过滤：

- `preview.video.state`
- `preview.local.response`

后一事件还来自 `electron/protocol/localProtocol.ts#handleNomiLocalRequest` 的本地资源异常响应。

上述事件被转入日志，不作为普通项目事件写入项目事件流，也没有出现在产品遥测白名单中。

**结论**：文件名中的 Telemetry 容易造成误判。当前可以获得部分本地视频加载诊断信息，没有建立生产用户预览播放频率统计。

### 2.3 有本地性能证据

| 文件 | 能证明什么 |
|---|---|
| `docs/evidence/2026-12-12-autosave-playhead-perf/perf-timeline-play.json` | 指定开发场景播放性能 |
| `docs/evidence/2026-12-13-preview-igpu-stutter/perf-timeline-play.json` | 指定机器与提交的预览播放帧间隔 |
| `docs/qa/evidence/2026-12-12-timeline-frame-readback.json` | Agent 单帧读回耗时 |

这些是受控测量，可以为性能优化提供参照。不能据此推断真实用户设备分布、日常播放次数或线上卡顿比例。

---

## 3. 哪些创作者行为没有埋点

以下“无”限定为没有对应的独立产品遥测事件，或现有事件字段无法辨认该行为。部分操作仍有历史栈、项目状态、本地日志或 Agent 轨迹。

| 创作者行为 | 现有可见数据 | 缺失程度 |
|---|---|---|
| 从画布加入时间轴 | `timeline.adopted` | 有成功计数，缺入口及后续保留情况 |
| 导入视频、图片、音频 | `task.settled(asset.import)`、落轨采纳 | 有任务结果，缺完整操作链 |
| 拖动片段 | 无专属事件 | **缺量具** |
| 调整片段顺序 | 无专属事件 | **缺量具** |
| 分割镜头 | 无专属事件 | **缺量具** |
| 拖动左右边缘裁剪 | 无专属事件 | **缺量具** |
| 修改源窗口 | 无专属事件 | **缺量具** |
| 删除、波纹删除、复制 | 无专属事件 | **缺量具** |
| 跨轨移动及多选操作 | 无专属事件 | **缺量具** |
| 添加、删除、批量应用转场 | 无专属事件 | **缺量具** |
| 添加字幕、标题、修改文字 | 无专属事件 | **缺量具** |
| 调整字幕时间、位置、字号或字体 | 无专属事件 | **缺量具** |
| 添加 BGM | 可观察部分音频采纳 | 无法辨认具体配乐意图及后续修改 |
| 音量、静音、音频淡入淡出 | 无专属事件 | **缺量具** |
| 调取景、缩放、画面偏移 | 无专属事件 | **缺量具** |
| 快捷键使用 | 无专属事件 | **缺量具** |
| 吸附、时间轴缩放、滚动 | 无专属事件 | **缺量具** |
| 点击播放、暂停、重播 | 只有部分加载诊断 | **缺量具** |
| 拖动播放头、逐帧检查 | 无专属事件 | **缺量具** |
| 预览播放时长和播放频率 | 无专属事件 | **缺量具** |
| 用户 Undo、Redo | 历史栈存在 | 生产使用率缺量具 |
| 查看 Agent 计划、拒绝、改完再撤销 | Agent 侧有部分轨迹 | 无完整创作者决策漏斗 |
| 更改导出比例、质量和分辨率 | 导出结果存在 | 参数偏好缺量具 |
| 导出成功后打开、播放、发现问题并重导 | 无完整关联 | **缺量具** |

特别应避免以下错误推断：

- `timeline.adopted` 次数多，不能证明用户在时间轴进行了大量编辑。
- `preview.video.state=canplay` 不能证明用户点击开始播放。
- `perf.session.summary.page=preview` 不能证明整段采集窗口都在预览。
- `export.completed=success` 不能证明成片质量合格。
- `agent.turn.completed=success` 不能证明用户认可 Agent 的剪辑结果。

---

## 4. 遥测聚合程序实际能算什么

`script` 层已有 `scripts/lib/intake-radar/aggregate.mjs#summarizeProductFunnel`。

其中主要计算口径如下：

| 指标 | 现有计算方式 | 解释限制 |
|---|---|---|
| Agent 回合成功率 | 成功回合数 ÷ 全部回合数 | 包含不同任务类型 |
| Agent 一次成功率 | `success` 且 `retryCount=0` 的回合数 ÷ 全部回合数 | 重试计数混合多类错误 |
| 生成采纳率 | 非 `import` 的 `timeline.adopted` 数量 ÷ `generation.completed` 成功数量 | 事件数量比，未按素材身份逐一关联 |
| 导出成功率 | 成功导出事件 ÷ 导出事件总数 | 受触发范围和可能的重复取消影响 |
| 自动化污染隔离 | `#splitAutomatedEvents` 区分自动化与普通事件 | 仍需相应真实输入数据 |

生成采纳率的现有计算没有逐个素材身份关联。一次批量排片、历史项目中的素材采纳、生成与采纳跨时间窗口等情况，都可能影响比值。

**仓内没有足以回答以下问题的生产汇总实数：**

- 创作者最常用的五个剪辑动作。
- 视频生成成功后有多少最终进入成片。
- 每个成片平均需要几次裁剪、几次预览和几次导出。
- 多大比例创作者使用字幕、BGM 或转场。
- Agent 剪辑后有多少用户立即撤销。
- 新手在哪里放弃剪辑或导出。

以上均为 **缺量具**。

---

## 5. 基于真实入口推断的五条核心创作者工作流

下列优先顺序依据产品主路径、操作依赖及已有入口覆盖，不代表生产用户频率排名。

### 工作流一：生成素材或导入素材，组装第一版时间轴

**创作者目标**：把已生成或已有的镜头按顺序组成可播放的粗剪。

```text
生成画布 / 素材库 / 预览素材面板
  → 点击加入或拖入
  → 片段落轨
  → 单个追加或分镜批量排片
  → 播放检查
```

| 操作入口 | 精确代码 |
|---|---|
| 画布节点工具栏加入与拖动 | `W/generationCanvas/nodes/toolbarTimelineAction.ts#useToolbarTimelineAction` |
| 预览素材面板镜头网格 | `W/preview/PreviewSourcePanel.tsx#ShotGrid` |
| 追加至时间轴末尾 | `T/addNodeToTimelineEnd.ts#addGenerationNodeToTimelineEnd` |
| 生成节点拖放编码与解码 | `T/timelineDragPayload.ts#encodeTimelineGenerationNodeDragPayload`、`#decodeTimelineGenerationNodeDragPayload` |
| 时间轴轨道接收拖放 | `T/TimelineTrack.tsx#handleDrop` |
| 单节点采纳 | `W/adoption/adoptGenerationNode.ts#runAdoptGenerationNode` |
| 素材直接落轨 | `T/addAssetToTimeline.ts#addAssetToTimeline`、`#addAssetToTimelineEnd` |
| AI 排片按钮、上下文菜单 | `T/TimelinePanel.tsx#handleAiArrange` |
| 分镜排序和落轨计划 | `W/generationCanvas/agent/storyboardTimelinePlan.ts#planStoryboardTimeline` |
| 批量提交 | `W/adoption/adoptStoryboardBatch.ts#adoptStoryboardBatch` |

**已核实的行为**

- 工具栏和镜头网格均支持点击追加与拖放。
- 拖入已有轨道需要验证轨道类型。
- 批量排片根据分镜和已有镜头状态生成放置计划，有顺序、占位、跳过已在时间轴节点等处理。
- `handleAiArrange` 直接调用 `arrangeStoryboardToTimeline`，该按钮本身没有发起新的大模型剪辑推理。

**摩擦点，推断**

1. 生成结果、素材库、时间轴片段具有不同身份和入口，用户需要理解“生成好”和“已经进时间轴”的区别。
2. 单个追加、拖动定位及整组排片的放置语义不同。
3. AI 排片主要解决确定性组装，不能据此承诺按叙事、节奏、声音或画面质量自动粗剪。
4. 内置 Agent 缺任意素材直接插入时间轴的通用动词，创作者可能仍需手动完成第一版组装。

**现有证据**：成功落轨事件。  
**缺量具**：入口使用比例、首次落轨耗时、重复尝试、拖放拒绝率及最终素材保留率。

### 工作流二：播放检查，分割、裁剪、移动、排序和删除

**创作者目标**：去掉多余画面，调整镜头长度与顺序，把粗剪压缩到目标节奏。

| 操作入口 | 精确代码 |
|---|---|
| 播放头拖动 | `T/TimelinePanel.tsx#beginScrub` |
| 片段拖动 | `T/TimelineClip.tsx#beginDrag` |
| 左右边缘裁剪 | `T/TimelineClip.tsx#beginResize` |
| 上下文菜单 | `T/TimelineContextMenu.tsx#TimelineContextMenu` |
| 快捷键解析 | `T/timelineShortcuts.ts#resolveTimelineShortcut` |
| 快捷键执行 | `T/timelineShortcuts.ts#dispatchTimelineShortcut`、`#executeTimelinePanelShortcutAction` |
| Undo / Redo | `T/timelineShortcuts.ts#registerTimelineHistoryShortcut` |
| 播放时钟 | `T/useTimelinePlaybackClock.ts#useTimelinePlaybackClock` |
| 预览播放控制 | `W/preview/TimelinePreview.tsx#togglePlayback` |

#### 已核实快捷键

| 快捷键 | 实际动作 |
|---|---|
| `S` | 在播放头处分割主选中片段 |
| `Cmd/Ctrl + D` | 复制主选中片段 |
| `Delete / Backspace` | 删除选中片段，选中文字时优先处理文字 |
| `Shift + Delete / Backspace` | 波纹删除主选中片段 |
| `Q` | 波纹删除当前相关轨道中，结束帧不晚于播放头的完整片段 |
| `W` | 波纹删除当前相关轨道中，开始帧不早于播放头的完整片段 |
| `← / →` | 播放头逐帧移动 |
| `Shift + < / >` | 主选中片段前后微移一帧 |
| `N` | 切换吸附 |
| `- / _` | 缩小时间轴 |
| `= / +` | 放大时间轴 |
| `0` | 适应时间轴 |
| `Esc` | 退出分割模式 |
| `?` | 快捷键帮助 |

`Q/W` 的实现值得单列。`#executeTimelinePanelShortcutAction` 按整段片段的起止帧过滤后删除，跨越播放头的片段不会因此被就地裁掉半段。

**摩擦点，推断**

- 常见专业剪辑软件用户可能预期 `Q/W` 直接裁到播放头，当前实现的操作结果存在学习成本。
- 普通删除支持选中集合，波纹删除快捷键使用主选中项，批量操作语义不统一。
- 拖动和裁剪必须协调播放头、选区、轨道及吸附状态。
- UI 已有片段复制能力，Agent 的编辑操作集合没有对应直接动作。

**现有证据**：内核测试、脚本走查、历史栈。  
**缺量具**：实际操作频次、按键与拖动占比、误操作率、跨轨失败和撤销原因。

### 工作流三：调整画幅和取景，添加字幕与转场

**创作者目标**：形成可交付的视觉构图，让观众看清内容、字幕和镜头衔接。

| 操作 | 精确代码 |
|---|---|
| 播放头位置添加字幕 | `T/TimelineSecondaryAddRow.tsx#addText` |
| 添加字幕、标题及编辑内容 | `W/preview/TimelinePreview.tsx#addText`、`#beginEditText`、`#commitEditText` |
| 调整文字片段时间 | `T/TimelineTextTrack.tsx#beginDrag`、`#beginResize` |
| 检查器修改文字、取景、画幅 | `W/preview/inspector/PreviewInspector.tsx#PreviewInspector` |
| 接缝转场入口 | `T/TimelineSeamHandle.tsx#TimelineSeamHandle` |
| 转场检查器 | `W/preview/inspector/ClipTransitionFields.tsx#ClipTransitionFields` |
| 转场候选接缝 | `T/timelineTransition.ts#collectApplicableSeams` |
| 转场合法性 | `T/timelineVisualFeedback.ts#resolveTimelineTransitionFeedback` |

**已核实的行为**

- 文字支持 `caption` 和 `title`。
- 可调整文字内容、时间、位置、缩放及有限字体。
- 图片和视频支持 `contain/cover`、缩放及偏移。
- `PreviewInspector` 取对应选中集合中找到的首个片段进行对象编辑。
- 取景缩放滑杆范围为 0.5–3，内核和 Agent 契约范围为 0.25–4。
- 转场需要合法接缝，支持针对适用接缝进行处理。

**摩擦点，推断**

1. 画幅是成片级状态，取景是片段级状态，两者需要用户理解不同作用范围。
2. UI 滑杆与 Agent 合法取景范围不完全一致，可能出现 Agent 设置后用户难以用同一控件复现的值。
3. 字幕内容编辑、时长编辑和布局编辑分布在预览、文字轨与检查器。
4. 当前转场可视能力有限，Schema 中出现的两种高级转场无法正常应用。
5. 已有静态取景参数，缺镜头运动与关键帧编辑。

**现有证据**：控件、内核、帧读取及相应测试。  
**缺量具**：取景使用率、字幕平均修改次数、转场使用率、批量应用需求和预览后返工率。

### 工作流四：添加背景音乐，控制原声、音量和淡入淡出

**创作者目标**：让画面、对白和音乐在预览与导出中正确配合。

| 操作 | 精确代码 |
|---|---|
| 选择或上传音乐 | `T/TimelineSecondaryAddRow.tsx#TimelineSecondaryAddRow` |
| 配乐放置位置 | `T/TimelineSecondaryAddRow.tsx#musicPlacement` |
| 音频拖放 | `T/TimelineSecondaryAddRow.tsx#onDrop` |
| 片段音量、静音和淡变 | `W/preview/inspector/PreviewInspector.tsx#PreviewInspector` |
| 音频状态解析 | `T/clipAudio.ts#resolveClipAudio`、`#resolvePreviewMediaVolume` |
| 舞台播放 | `W/preview/PreviewWorkspace.tsx#PreviewStagePlayer` |
| BGM 播放同步 | `W/preview/usePreviewBgmPlayback.ts#usePreviewBgmPlayback` |
| 视频原声同步 | `W/preview/TimelinePreview.tsx#TimelinePreview`、`W/preview/previewMediaSync.ts#syncMediaElementAudio` |

**已核实的行为**

- 音频轨为空时，通过音乐选择入口加入的第一段配乐从第 0 帧开始。
- 非空时，音乐放置位置使用播放头。
- 收起的音频行接受素材拖放，使用播放头位置。
- 检查器对象类别包括 `video`、`image`、`text`，音频片段没有独立对象类别。
- 成片级配乐滑杆读取第一条音乐片段的增益，修改时遍历所有音乐片段写入相同 `gainDb`。
- 视频片段可调整自己的音量、静音和淡入淡出。

**摩擦点，推断**

1. 首次点击添加音乐与直接拖放音乐可以得到不同起始时间。
2. 选择某个音频片段时，检查器没有与视频片段对等的独立音频对象面板。
3. 多段配乐原本具有不同增益时，成片级滑杆会统一修改，可能覆盖已经完成的局部调整。
4. 源素材波形读取已存在，缺音乐节拍、对白避让和最终混音分析。
5. 尚无证据证明 Agent 能用听觉或混音数据完成最终声音验收。

**现有证据**：音频素材采纳、片段状态和部分内核约束。  
**缺量具**：配乐使用率、音量调整次数、原声静音比例、混音返工、音画同步问题及最终静音成片比例。

### 工作流五：反复预览，设置导出参数并交付

**创作者目标**：确认最终画面和声音，生成可以在目标平台使用的成片。

```text
预览工作区
  → 播放、定位和微调
  → 选择画幅、分辨率和质量
  → 顶栏导出
  → 创建导出 manifest
  → Main 导出作业
  → 进度、取消或完成
  → 打开成片
```

| 操作 | 精确代码 |
|---|---|
| 顶栏导出入口 | `src/ui/app-shell/shell/ShellTopBar.tsx#ShellTopBar` |
| 判断能否导出 | `W/preview/previewExportRequest.ts#canExportPreviewTimeline` |
| 发起及取消 | `W/preview/previewExportRequest.ts#requestPreviewExport`、`#requestPreviewExportCancel` |
| 导出状态 | `W/preview/previewExportRequest.ts#publishPreviewExportState` |
| 执行导出 | `W/preview/TimelinePreview.tsx#handleExport` |
| 导出 manifest | `W/export/exportApi.ts#createTimelineExportManifest` |
| MP4 导出 | `W/export/exportApi.ts#exportTimelineToMp4` |
| Canvas WebM 路径 | `W/export/timelineWebmExport.ts#exportTimelineToWebm` |
| 主进程作业 | `electron/export/exportJobIpc.ts#registerExportJobIpc` |
| 结果反馈 | `W/preview/previewExportFeedback.ts#reportPreviewExportSuccess`、`#reportPreviewExportFailure` |

时间轴存在有效时长即可进入导出判断，文字片段也参与时长计算。

实际导出存在两条主要执行路径：

| 路径 | 实际处理 |
|---|---|
| `filtergraph` | 主进程根据导出计划使用 FFmpeg 路径完成视频处理 |
| `webm` | Renderer 录制 Canvas WebM，分块通过 IPC 发送，再由主进程完成 MP4 转换 |

`W/export/exportApi.ts#exportTimelineToMp4` 还包含在已经获得 WebM Blob、后续转换失败时保留或下载 WebM 的处理。该次 MP4 导出仍然可能被记录为失败。

**摩擦点，推断**

- UI 预览、Agent 单帧读回和实际 MP4 导出存在不同的渲染路径，当前证据不足以全面证明三者一致。
- `filtergraph` 和 `webm` 的执行位置、资源压力及失败形态不同，现有 `export.completed` 没有 backend 字段。
- 导出任务被接受、文件存在、文件可播放及最终内容正确需要分别验证。
- 所有超过五秒的导出时间进入同一耗时档，难以定位长视频导出的真实等待体验。

**现有证据**：导出事件、作业终态、manifest、文件及历史 ffprobe 测试。  
**缺量具**：首次导出成功率、各 backend 实际失败率、长视频等待分布、导出后重剪重导比例及最终内容正确率。

---

## 6. 对视频体验整体重构的事实判断

| 重构议题 | 当前已具备 | 当前最关键的缺口 |
|---|---|---|
| 第一版粗剪 | 单节点采纳、分镜批量排片、时间轴内核 | 通用素材插入能力及从创作意图到剪辑结果的真实验收 |
| Agent 视觉闭环 | Canvas 合成 JPEG、Lane 图片结果、MCP 图片块 | 最终导出画面回读，以及真实模型视觉判断量具 |
| Agent 声音闭环 | 源素材波形、缓存转写、音量和淡变 | 最终混音分析、声音验收及节拍能力 |
| 创作者编辑体验 | 拖放、快捷键、检查器、历史、预览与导出 | 缺可证明实际高频动作和返工原因的遥测 |
| 导出可靠性 | 作业状态、审计清单、文件检查 | 解码验收、渲染一致性及可靠的分入口统计 |
| Agent 成功率 | 工具层真实模型题库、确定性执行测试、R2 轨迹基础设施 | 非空真实项目上的模型自主剪辑和导出闭环基准 |

**最终判断**：当前仓库已有可以继续建设的时间轴编辑内核、真实单帧读回、音频数值分析和导出执行基础。重构时最容易被高估的是 Agent 自主完成任务的可靠性，最容易被误读的是采纳与性能事件能够解释的创作者行为范围。

现有证据足以确认上述能力边界和测量缺口。关于真实用户频率排序、真实模型自主剪辑完成率及最终成片质量通过率，统一标记为 **缺量具**。
