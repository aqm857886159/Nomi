# 方向检查：导出画面的哪一帧由谁决定（RW）

**这一处的全图在哪**：表外（时间轴清单 → `electron/export/ffmpegFiltergraph.ts` → FFmpeg → 成片）。命中的自写登记：`export-encode-pipeline`（画面）和 `timeline-text-overlay`（字幕），都在 `docs/engineering/self-written.json`。

### 0. 一句话根因

时间轴是整数帧，画面图却用小数秒开关每段画面，而 FFmpeg 的那个开关由两路输入共用：缺的是「一段画面占哪几帧」的唯一写法。

### 1. 归类表：bug → 直接原因 → 类

`export-encode-pipeline` 近 30 天的 fix，除这一刀外按路径能列出下面前 3 个；它们和这一刀不是同一类。`timeline-text-overlay` 工具计 1 个，按路径只查到 1 个功能提交和 2 个清理提交，没找到它数的是哪一个。

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `7d4aec209c` 取消导出被当成失败 | 先看退出码、后看取消信号 | 任务取消，与画面无关 |
| `2af5e6c772` 时间轴取帧读回空图 | 渲染层 Canvas 画面图的编码失败没报 | 第二套画面图（待删） |
| `1a4657e0f5` 报错写死中文 | 文案没走 i18n | 文案，与画面无关 |
| 这一刀：切点、转场尾、片尾闪一帧白 | overlay 的 `enable` 按 6 位小数的秒判断，又被后到的一路输入改写 | 用秒决定显示哪一帧 |
| 这一刀：转场组里重帧、少末帧 | 每段各自 `trim` 秒、`setpts` 秒，再叠一次 `fps` | 用秒决定显示哪一帧 |
| 这一刀：相接的两条字幕同屏一帧、或晚一帧换 | overlay 用 `between(t,a,b)` 闭区间开关，预览是左闭右开的整数帧 | 用秒决定显示哪一帧 |

### 2. 为什么这一类会一直出现

同一件事写了三套（硬切、转场、字幕），每套都把整数帧换成秒，再在六处各自比较。秒写不准 1/30，写准了也没用：FFmpeg 6.1.1 `libavfilter/avfilter.c` 的 `consume_update` 对**每一路**输入的每一帧都重算 `is_disabled`，overlay 合成时读到的是最后一次的结果。改成按帧号 `n` 判断同样错，因为片段自己的 `n` 从 0 数（实测 30fps 六个切点每个露白 9–11 帧）。

#### 三条体验铁律

不适用：不涉及意图、参数可选项和点击。对应的是「导出的画面就是时间轴上摆的画面」，由逐帧身份测试守。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 提前半帧之类的补法会在别的帧率多出一帧隔壁片段 | 在旧实现上改 `enable` 的偏移，跑 `npx vitest run electron/export/ffmpegFiltergraph.integration.test.ts` |
| 任何新加的「按秒显示」都会在某些切点错一帧 | 同一条测试扫 5 种时间轴帧率 × 5 种素材帧率 |
| 字幕留着 `between(t,…)` 不改，相接的两条会同屏一帧或晚一帧换 | 旧写法扫 20 个接点：30fps 2 个同屏、4 个晚换；24fps 1 个同屏、11 个晚换（2026-12-22 实测，本次一起改掉） |

### 4. 靶子独立性检查

- 期望值按「时间轴帧号 → 素材帧号」直接算，不读滤镜串，也不从旧成片取。
- 旧实现在现在这版测试上 59 红（片段 54、字幕 5），都是画面对不上；只有声音那条绿。片段的坏实现都红：不保持末帧、不留取整余量、余量给大、取最近一张、裁剪多留 3 帧、末帧常驻。空隙必须露底板，所以「全部糊住」过不了。
- 字幕的坏实现都红：改回按秒开关、全不显示、全程显示。期望值直接用预览自己的 `resolveActiveTextClipsAtFrame`。
- 取整余量原先定 1 毫秒，补了 240 帧素材后变红：25fps 时间轴上，下一张只晚 0.83 毫秒，会被提前拿到。素材文件只存整毫秒，取整最多晚半毫秒，所以收到 501 微秒。
- 第一版测试漏了「素材不够长」，去掉末帧保持仍全绿；补了素材末尾的片段后变红。

### 5. 这一整块归谁（P0）

这一整块：把时间轴清单合成为逐帧画面
归谁：FFmpeg 6.1.1（随包，`scripts/ensure-ffmpeg-binary.mjs`）的 framesync 与 `fps` / `tpad` / `trim`，出处 https://github.com/FFmpeg/FFmpeg/blob/n6.1.1/libavfilter/framesync.c ；我们唯一的主人是 `electron/export/ffmpegGraphPrimitives.ts` 的 `placeOnTimeline`
我们哪里绕开了它：旧 `electron/export/ffmpegFiltergraph.ts` 443、579、590、604、610 行和 `electron/export/ffmpegTextOverlayGraph.ts` 自己用秒开关画面；framesync 本来就按主输入逐帧配对，次输入没有帧时直通底板，不需要开关

**成熟实现对照**

- MLT（Shotcut、Kdenlive 的引擎）：播放列表每一项存整数的 `frame_in` / `frame_out` / `frame_count`，空隙是一段显式的 blank，转场进度也按整数帧算。https://github.com/mltframework/mlt/blob/v7.30.0/src/framework/mlt_playlist.c
- libopenshot：片段虽按秒存，取帧前先 `round(秒 × fps)` 变成整数帧再比较。https://github.com/OpenShot/libopenshot/blob/v0.4.0/src/Timeline.cpp#L1008
- editly：整条片子按 `totalFramesWritten` 逐帧推进，转场进度 = 整数帧 ÷ 转场帧数。https://github.com/mifi/editly/blob/dc46674052eacd15ef6e0f563a58eb378b3804ad/src/index.ts

三家都在比较之前就回到整数帧。能直接接入的是 FFmpeg 自带的配对，本次已接。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 开关提前半帧，或改用 `n` | 改 6 处 | 会：24fps 多一帧；`n` 每个切点露白 9–11 帧 | 高 | 否 |
| 换一种做法 | 接入 FFmpeg 6.1.1 framesync 自带的配对：每段先统一到时间轴帧率、裁成恰好 N 张、按整数帧落位；硬切、转场、字幕共用一个 `placeOnTimeline`；`enable` 全部删掉 | 三个产品文件 +114 / −233 行；素材与时间轴帧率不同时改取「不晚于该时刻的最近一张」 | 不会：画面和字幕都没有「按秒显示」可写，测试断言整张图里没有 `enable=` 和 `/TB` | 低 | 是 |
| 删掉 | 最小单位是 `enable` 开关和第二套转场画面图（本次已删）。整条自写编译换成 MLT 可以连带删掉更多 | MLT 要随包带三平台原生库，且导出、音频、字幕、进度都要重接 | 不会 | 高：为一个已经能根治的毛病换引擎 | 本次只删开关 |

**为什么现在不整块换、哪天换**：FFmpeg 就是现成方案，留下的自写部分只是把 Nomi 的片段、取景和转场翻译成滤镜。`export-encode-pipeline` 登记的裁决日 2027-01-19 不变。`timeline-text-overlay` 也一样：字幕什么时候出现，这次已经交给 FFmpeg 的配对；留着自写的是字怎么排、怎么画。换成 FFmpeg 自带的字幕滤镜，换行和字体会和预览不一样，所以要等登记里写的那组中英混排、长行、缩放样例在两边对齐，裁决日同样是 2027-01-19。另一套画面图 `src/workbench/export/timelineWebmExport.ts` 由「Agent 看成片」那条线删。

### 7. 用户要权衡的核心

没有需要用户权衡的：时间轴上摆了什么，导出就是什么。

## 特征测试清单（动结构前先锁住）

- `electron/export/ffmpegFiltergraph.integration.test.ts`：每一帧显示哪张画面、哪几条字幕，片段音频
- `electron/export/ffmpegFiltergraph.test.ts`：取景、分流、转场分组、告警
- `tests/perf/video-experience/video-experience.node-test.mjs`：转场数、输入数、裁切反例
