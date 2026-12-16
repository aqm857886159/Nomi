# 方向检查：预览播放卡顿与隐藏媒体竞争（2026-12-16）

> 触发：#1913（`ee72da767`）、#1938（`0cb9702fa`）已对 `previewMediaSync.ts`、`TimelinePreview.tsx`、`previewStageSnapshot.ts` 与 `preview.media-clock-sync` 连续提交 2 次 fix，下一刀同时命中文件级与概念级 14 天第 3 个 fix；且 2026-12-16 `v0.25.0` 用户反馈仍报核显预览播放卡顿与 CPU/GPU 阶梯跳升（关联逃逸条目 `USER-20261213-preview-igpu-stutter`；**未验证：缺原始设备型号与项目规模**）。

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 仅含外壳布局与草稿保存，尚未收口工作区激活、媒体宿主生命周期与 rVFC 呈现验收；相关概念主人为 `docs/engineering/concept-owners/preview.media-clock-sync.json` 与 `docs/engineering/concept-owners/timeline.playhead-state.json`）。

### 0. 一句话根因

预览系统虽已区分连续播放与显式寻道，但**工作区激活态、媒体宿主所有权与真实视频帧呈现量具尚未统一归口**，导致隐藏页面里的 `TimelineMiniPreview` 仍能消费实时播放帧以 `playing:false` 反复寻道，而性能门岗只看页面 rAF 与暂停按钮，掩盖了真实丢帧与停帧。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| #1913 周期性硬寻道与逐帧重渲 | 0.3s 漂移阈值反复硬写 `currentTime`，舞台与音量每帧重复写入 | 播放推进与用户意图混用 |
| #1938 同源切口多余寻道与裁切起播错位 | 片段身份变更直接触发寻道；`HAVE_NOTHING` 写入后未等 `loadedmetadata` 校准即起播 | 编辑身份、媒体就绪与播放意图混用 |
| 12-16 `v0.25.0` 反馈：隐藏迷你预览偷寻道 | `GenerationWorkspace.tsx` 隐藏后仍挂载 `TimelineMiniPreview`，后者直接订阅 `timelinePlayheadFrame` 并固定传 `playing:false` | 消费者缺少可见性与媒体所有权 |
| 12-16 审计：跨源/转场切点断帧与并发重建 | 主 `<video>` 与 `TimelineTransitionLayer` 互斥销毁重建，无下一片预热交接 | 视觉组件拥有媒体生命周期 |
| 12-16 审计：性能门岗全绿但用户仍卡顿 | `timeline-preview-play` / `timeline-scrub` 只测页面 rAF 与按钮状态，且夹具视频 2.0s < 片段 2.5s | 验收目标与真实视频呈现脱节 |

### 2. 为什么这一类会一直出现

1. **边界未表达工作区资格**：`usePreviewVideoPlayheadSync` 只有一个 `playing:boolean` 开关，调用方只要能订阅全局 `timelinePlayheadFrame`，即使所在工作区处于 `hidden` 或迷你画面已收起，仍会驱动 `syncMediaElementPlayhead` 不断写 `currentTime`、触发 `seeking`。
2. **视觉与媒体宿主未分离**：`TimelineMiniPreview` 在外壳里同时承担「收起偏好切换」与「实时媒体订阅/解码」，折叠或切页时未从结构上卸载活跃媒体树。
3. **验收靶子不测视频帧**：`workbenchScenarios.mjs` 过去只检查播放按钮变为「暂停」与页面 rAF，未用 `requestVideoFrameCallback`（`rVFC`）和 `getVideoPlaybackQuality()` 验证视频帧真正在屏幕提交，也未把夹具视频时长补齐到覆盖完整 `60` 帧 / `2.5s` 片段。

#### 三条体验铁律

| 铁律 | 适用性与证据 |
|---|---|
| ⑩ 说的=摆的 | 不直接涉及模型参数生成；仍要求时间轴片段、裁切与画幅在预览/迷你窗一致（`src/workbench/player/timelinePlayback.ts:7-32`）。 |
| ⑪ 能选到 | 不适用（未改动模型能力目录或参数入口）。 |
| **⑫ 点了=以为的** | **直接命中**（关联 `USER-20261213-preview-igpu-stutter`）：用户点击播放期望看到连续流畅的视频呈现，原 `timeline-preview-play` 仅检查按钮变成「暂停」（`tests/perf/canvas-scale/workbenchScenarios.mjs:967-980`），已逃逸为假绿。 |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 在生成页展开时间轴并展开 `TimelineMiniPreview`，再切到预览页播放/拖动，隐藏 `<video>` 会持续产生 `currentTime` 写入与 `seeking` 事件 | 运行改后量具 `node tests/perf/canvas-scale-bench.mjs --scales M --scenarios timeline-play,timeline-scrub --runs 1`（改前必红） |
| 2. 当夹具视频只有 `2.0s`（48 帧）而片段为 `60` 帧（`2.5s`）时，每段末尾 `0.5s` 媒体已 `ended`、靠墙钟空转，掩盖真实解码压力 | 对比 `canvas-performance-fixture.mjs` 改 `3s` 前后每段末尾的 `rVFC` 呈现与 `ended` 区间 |
| 3. 若继续在 `previewMediaSync.ts` 加局部条件而不拆开 `TimelineMiniPreview` 的可见挂载边界，跨源切点与转场退出仍会重复重建 `<video>` | 在真实预览多段跨源/转场下记录 `rVFC` 帧间隔与 `<video>` 实例切换次数（后续 PR2–PR5 跟进） |

### 4. 靶子独立性检查

- 原 `timeline-preview-play` / `timeline-scrub` 只依赖页面 rAF 与播放按钮状态，即使主视频卡在 `buffering` 或零帧提交也能通过。
- 修复后独立靶子：真实 Electron 窗口下由 `rVFC` + `getVideoPlaybackQuality()` 统计实际呈现帧数、掉帧与最大帧间隔，同时拦截隐藏 `<video>` 的 `currentTime` 写入与 `seeking`；零视频帧或隐藏 `<video>` 产生寻道直接判红。
- 反例防作弊：特征测试必须证明「什么都不做」与「全部拦下寻道」均红。

### 5. 这一整块归谁（P0）

这一整块：从创作者操作时间轴或点击播放起，按工作区可见性与单一播放头权威驱动当前媒体连续呈现，并在隐藏或收起工作区彻底释放无关视频订阅与解码。
归谁：媒体加载、寻道与解码归浏览器原生 `HTMLMediaElement`（[WHATWG HTML Media](https://html.spec.whatwg.org/multipage/media.html)）及 Electron 43.4.1（[Electron Protocol](https://www.electronjs.org/docs/latest/api/protocol)）；Nomi 领域同步与播放位置归 `src/workbench/preview/previewMediaSync.ts:68-201`、`src/workbench/workbenchStore.ts:676-684` 与 `docs/engineering/self-written.json` 登记的领域范围。
我们哪里绕开了它：`src/workbench/generation/GenerationWorkspace.tsx:152` 在失活态仍挂载 `TimelineMiniPreview`，`src/workbench/timeline/TimelineMiniPreview.tsx:23-48,118-145` 在收起或隐藏态仍订阅 `timelinePlayheadFrame` 并以 `playing:false` 强行逐帧寻道，且未向 `TimelineTransitionLayer` 同步 `playing` 状态。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `previewMediaSync.ts` 或 `usePreviewVideoPlayheadSync` 加隐藏判断或放宽寻道阈值 | 隐藏组件仍订阅全局帧与扫描片段；跨源/转场重建仍在 | **会**。任意未传可见性的消费者仍可绕过阈值制造寻道 | 高 | 否 |
| 换一种做法 | PR1 先用 rVFC + 隐藏寻道量具钉死靶子，并将 `TimelineMiniPreview` 拆为「外层开关 + 仅 `active && !collapsed` 挂载的 `<TimelineMiniPreviewLive />`」（Impossible by Construction）；后续 PR2–PR5 分批治理后台节点、A/B 宿主预热、时间轴连续投影与主进程同步 I/O | 需按 PR1→PR5 顺序推进，并补齐真实核显复测 | **隐藏迷你预览寻道从结构上不再发生**；跨源与主进程开销由 PR2–PR5 依次收口 | 低–中 | **推荐** |
| 删掉 | 删掉生成页隐藏/收起态迷你预览的 `playheadFrame` 订阅与 `<video>` 挂载；同时删掉「只看暂停按钮」的假播放前提 | 仅保留用户显式在生成页展开迷你预览时的取景能力（老数据与折叠偏好无损） | 隐藏偷寻道立即清零；转场与跨源仍需 PR3 | 低 | **并入推荐（PR1 立即执行）** |

### 7. 用户要权衡的核心

先用结构拆壳与真实 rVFC 量具彻底消灭隐藏工作区的偷寻道并把尺子校准，再在后续 PR 中用受控的资源上限换取跨片段连续呈现与核显实测收据（当前 `v0.25.0` 原始反馈仍标记 `未验证：缺原始设备型号与项目规模`）。

## 特征测试清单（动结构前先锁住）

- 既有基线保护：`src/workbench/preview/previewPlaybackClockSync.test.tsx`、`src/workbench/timeline/useTimelinePlaybackClock.test.ts`、`src/workbench/timeline/playheadDecoupling.test.tsx`。
- 本轮新增特征测试（`src/workbench/timeline/TimelineMiniPreview.test.tsx`）：覆盖「生成页可见 + 暂停拖动准确跟帧」「生成页可见 + 播放走连续播放路径不逐帧寻道」「切去预览页（`active=false`）或收起（`collapsed=true`）零 `playheadFrame` 订阅、零 `<video>`、零 `currentTime` 写入与 `seeking`」，并验证「什么都不做」「全部拦下寻道」反例必红。
