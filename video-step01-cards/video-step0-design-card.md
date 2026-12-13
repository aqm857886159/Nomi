# P5 设计卡：视频体验整体重构 · 第 0 步《免费实测方案与独立真值反作弊验收卡》（M1 / M2 / M3）

> **审计基线（HEAD）**：`origin/main` @ `6c6463689fa8f26283779ae39770808a16586665`（短号 `6c64636`，`2026-12-14T01:44:06+08:00`）  
> **裁决依据**：PR `#1924` 第二十轮（三套渲染收成两套：预览 Chromium `<video>`+CSS 沿用 `#1913` 主时钟；导出 / Agent 读帧 / 成片核对归 FFmpeg；第 2 步整条删 Canvas 2D；按 0→5 步推进）与第二十一轮（统一 FFmpeg 6.1.1 方案 A + W1-E 归第 1 步第一片 `Composition`）。  
> **严格只读与卫生声明**：本文件为纯只读设计卡，零仓库代码修改、零提交、零本机路径、零外部私仓名、零客户原话。  
> **与第 1–5 步的顺序关系**：第 0 步**先于第 2–5 步一切架构代码改动**（与第 1 步设计卡并行提交评审）；M1/M2 正式双端实测依赖在途小 PR `chore/unify-ffmpeg-611` 合入或显式传入 FFmpeg 6.1.1 路径；M3 仅收集第 5 步条件门槛数据，**绝不提前立项第 5 步**。

```text
改动名：视频体验重构第 0 步：免费实测方案与独立真值反作弊验收卡（M1 导出 / M2 抽帧 / M3 WebCodecs 探测）
线/负责人：astra-video-factpack（设计卡只读起草；实现与 Mac/Windows 执行线由协调指派，独立验收为非实现线）
类别：[长跑][可打断][其他（纯离线只读测量量具与独立验收合同，0 改产品运行时路径）]
```

### 功能分类（按 `docs/engineering/test-routing.json` 路径规则）

- [ ] 新界面 / 改交互（第 0 步不修改任何 `src/**/*.tsx`、布局或可见文案）
- [ ] 花钱（全程零 API 调用、零模型费用，100% 本地离线复用仓库夹具 `tests/ux/fixtures/canvas-follow-hand-1080p15.mp4`）
- [x] 长跑 / 可打断（M1 60 秒 1080p 导出对比在最坏基线上可能耗时 120–210s，必须支持超时上限、`AbortSignal` 与子进程树 `terminateProcessTree` 终止清理）
- [ ] Agent 行为（第 0 步仅测量 M2 抽帧延迟与定义正例闭环合同，不修改 Agent 工具注册或提示词）
- [ ] 大数据量 / 画布 / 长列表（不改画布渲染）
- [ ] 生成效果（不改模型调用或生成参数）
- [ ] 数据格式（不修改 `project.json` 或任何用户持久化 Schema）
- [x] 新增功能 / 性能（新增 `tests/perf/` 与 `tests/ux/` 跨平台可重跑性能/验收量具，纳入 `tests/perf/scenarios/` 与 `node-json-bench.mjs` 口径）

---

## P5 设计卡全表（`docs/engineering/design-card.md` 9 格完整版）

| 格 | 结论 | 证据 / 依据 |
|---|---|---|
| **★0 先查别人** | ① **最佳先例（源码级真源）**：[FFmpeg 6.1.1 `libavfilter/vf_xfade.c`](https://github.com/FFmpeg/FFmpeg/blob/n6.1.1/libavfilter/vf_xfade.c#L134-L160) · 直接核对目标 6.1.1 版本 `xfade` 支持像素格式、时间基与混合权重 · **改了**原先直接假设 `yuv420p` 进 `xfade` 的做法，锁定仅 24 帧接缝窗升 `yuv444p` 后立即回 `yuv420p`；② [FFmpeg Filters `xfade` / `ssim` / `psnr` 与 accurate seek 文档](https://ffmpeg.org/ffmpeg-filters.html#xfade) · 明确双输入同时间基/分辨率要求、逐帧质量统计与输入端精确寻道 · **改了**整片平均 SSIM（改为 6 窗 + 最差帧）并引入单次输入寻道 A5 对照；③ [W3C WebCodecs 硬件加速规范](https://www.w3.org/TR/webcodecs/#hardware-acceleration) & [Electron BrowserWindow 页面可见性文档](https://www.electronjs.org/docs/latest/api/browser-window#page-visibility) · 明确 `prefer-hardware` 仅为提示、隐藏窗口节流会影响 rAF/呈现 · **确认了**静态支持、实际编码与硬件身份分离取证；④ [W3C CSS Images 3 `object-fit`](https://www.w3.org/TR/css-images-3/#the-object-fit) & [CSS Transforms 1](https://www.w3.org/TR/css-transforms-1/) · 明确替换元素内容先被内容盒裁剪再 `transform` · **改了**原先把 `object-cover + translate` 当作与 FFmpeg 数学等价的假设，直接导出反例 B。<br>**framework-boundaries 核查**：已核 `docs/engineering/framework-boundaries.json`，第 0 步仅拟在 `tests/perf/`、`tests/ux/` 新增量具，不命中已登记核心依赖区。<br>出口：`electron/export/mediaProbe.ts#terminateProcessTree` & `tests/perf/node-json-bench.mjs:18` · 外部长跑基准（如 FFmpeg 编码超预算或收到 `SIGINT`/`SIGTERM`）通过 `AbortSignal` 立即终止子进程树、清理临时目录、落盘明确失败/能力不可用回执（FFmpeg 版本不符退出码 `2`）且不污染仓库，用户/操作员传入正确 `--ffmpeg` 后可直接重跑；不新增或扩大任何产品侧挡人保护。 | 见文末 §5 `★0 先查别人` 全表；`docs/engineering/framework-boundaries.json` |
| **★1 用户怎么用** | **场景**：当 Mac 协调与 Windows 审计机（`#1920`）在动手重构第 2–5 步之前，希望用同一条零花费、跨平台、无副作用命令在真实设备（Mac Apple Silicon + Windows 核显）拿到 M1/M2/M3 硬数据并用独立真值锁死验收底线，以便做出不可推翻的架构裁决（确认第 4 步 FFmpeg 接缝窗在 Windows 核显达标、确认第 2 步删 Canvas 2D 后 Agent 读帧够快、客观判定第 5 步是否具备立项资格）。<br>**执行步骤（6 步）**：① 核验 `HEAD` 与 FFmpeg 6.1.1 + `xfade` 能力（不符立即退出码 `2`）→ ② 从仓内唯一真实 1080p24 夹具派生确定性 6×10s 素材与全范围 `yuvj420p` 色带 → ③ 交替跑 M1 `baseline-blend` vs `proto-xfade-veryfast`（1 次预热 + 5 轮），独立采集 6 窗 SSIM、`ffprobe` 色彩/音轨/帧数与完整解码 → ④ 跑 M2-A/B/C（10 时间点 × 5 轮）测 1080p 单帧延迟、384 KiB Base64 上限与像素 MAE → ⑤ 在隔离安静 Electron 43.4.1 窗口跑 M3 静态能力矩阵 + 3s 实解/实编画质对照 → ⑥ 输出零本机路径 JSON 回执与反作弊对照表。<br>**不做什么 + 已知坑**：不修改任何 `src/`/`electron/` 产品代码；不提前立项第 5 步；不从成片抽帧冒充 M2-C 延迟；不拿整片 SSIM 掩盖接缝缺陷；不把 FFmpeg 4.4 探索数或历史 `i9-13900H` 基线冒充 6.1.1 / `#1920` 核显真数；不误用 `512 KiB` JPEG（Base64 512 KiB 对应 JPEG 硬上限为 `384 KiB`）；不混淆 `33.000ms` rAF 间隔与 `33.333ms` 30fps 视频呈现间隔。<br>**3 条真实任务**：① Mac + `#1920` Windows 核显各跑一遍 M1 60s 3 转场（含 `realHandle` + `clone` + `yuvj420p`）；② 双端各跑一遍 M2-A/B/C 1080p 10 时间点单帧抽帧与像素回验；③ 双端各跑一遍 M3 Electron 43.4.1 WebCodecs 3s 真实 1080p30 样本探针。<br>**指标（Goals → Signals → Metrics）**：<br>- **M1 导出速度（主指标）**：目标「普通消费机导出不慢于交付底线」→ 信号「60s 3 转场 1080p24 墙钟倍率 `speedX = 60000 / elapsedMs`」→ Windows 核显 `>= 0.5×`（`<= 120,000ms`）、Mac `>= 2.0×`（`<= 30,000ms`），5/5 轮全达标；量具 `tests/perf/video-experience-bench.mjs --measurement M1`（登记为 `timeline-export-60s-3trans-{mac,win}`）。<br>- **M1 画质与合规（质量指标）**：目标「提速不降画质、不丢音、不偏色」→ 信号「6 独立窗口 SSIM + `ffprobe` 独立元数据 + 完整解码」→ 接缝窗均值 SSIM `>= 0.96` / 最差帧 `>= 0.94`，稳态/硬切窗 `>= 0.97`，`bt709/tv` 4 项齐全，音轨=1、帧数=1440、解码错误=0；量具同上 `independentOracle.mjs`。<br>- **M2 单帧抽帧（主指标）**：目标「第 2 步删 Canvas 2D 后 Agent 视觉读回不卡死」→ 信号「1080p 10 时间点端到端读回 `response` p95 与像素正确率」→ `< 150ms` 直接替换、`150–<500ms` 可接受、`> 1500ms` 须引入复用/缓存；像素正确率 `100%`（RGB MAE `<= 6`、JPEG `<= 384 KiB`）；量具 `tests/perf/video-experience-bench.mjs --measurement M2-{A,B,C}`（登记 `timeline-frame-ffmpeg-{direct,caption,seam}`）。<br>- **M3 条件门槛（护栏/资格指标）**：目标「客观判定第 5 步是否立项」→ 信号「Windows 核显真机 `frameGapP95 <= 33ms` 且不劣于 `<video>` + `ΔSSIM >= -0.01`（同码率 `<= 5%` 差）+ `avc1.640028`/`mp4a.40.2` 双可用」→ 全部满足才输出 `eligible_for_separate_step5_proposal = true`，否则保持两套方案；量具 `tests/perf/video-experience-bench.mjs --measurement M3`。 | 见正文 §1 / §2 / §3 / §4；现有基线 `tests/perf/scenarios/timeline-preview-play.json`、`timeline-frame-readback.json` |
| **★1b 连带界面** | **不适用**：第 0 步仅交付 CLI 只读测量与验收量具规范，不触碰任何渲染层组件、Agent 回执文案、任务中心行、Toast 或错误卡。 | 0 个 `src/` 文件改动 |
| **★1c 老用户** | **不适用（零存量迁移）**：第 0 步不改动任何用户项目文件（`project.json`）、本地设置、缓存格式或功能入口，老用户升级前后 100% 无感知。注：本卡 §4.2 冻结的 W1-E 夹具与保护对照表将直接交接给第 1 步 Slice 1a 用于验证真实旧项目（`tests/fixtures/old-user-data/`）的只读兼容迁移。 | 0 个持久化 schema 改动 |
| **★2 谁说了算** | **唯一主人与边界**：第 0 步量具拟归属 `tests/perf/video-experience-bench.mjs` + `tests/perf/video-experience/*`（测量引擎与独立真值 Oracle）及 `tests/ux/video-experience-acceptance.e2e.mjs`（端到端反作弊验收），通过既有 `tests/perf/node-json-bench.mjs` 接入 `scripts/perf-scenarios-drivers.mjs`（概念 `delivery.perf-scenarios`）；**严禁任何 `src/` 或 `electron/` 产品代码导入实验原型目录**。到点结束与超时清理归 Node 量具进程自身（`finally` 杀子进程树 + 删临时目录）。已用仓库 `scripts/door-map.mjs`（Codex 审计核出 35 条去重生产引用）核对全部相关概念主人（`preview.aspect-choice`、`timeline.content-revision`、`export.timeline-frame-sampling`、`preview.media-clock-sync`、`export.asset-probe`、`ffmpegFiltergraph.ts`、`ffmpegTextOverlayGraph.ts`、`clipFraming.ts`）并标出 6 处易遗漏分叉入口。 | 见正文 §5 `★2 唯一主人与门表`；`scripts/perf-scenarios-drivers.mjs:65–112` |
| **★3 源头无错与单源演进** | ① **防自测作弊的源头无错**：独立真值 `independentOracle.mjs` 与产品编译器物理隔离——禁止调用产品的画幅决策、字幕启用判定或取景函数生成期望结果，所有断言全部建立在独立解码像素、`ffprobe` 流信息与预先锁死的几何/颜色数学公式上；二进制能力检查 fail-closed（非 6.1.1 或缺 `xfade` 直接退出码 `2`，绝不静默退回 `blend`）；两个反例阈值（字幕 `MAE₀`/`Q_W`、取景 `MAE_R`/`D_R`/`Q_R`）在本卡动手前锁死，禁止事后调参。<br>② **单源演进衔接**：第 0 步的 `baseline-blend` 直接调用生产 `assertValidManifest` + `compileFfmpegFiltergraph` + `buildWebmToMp4Args`（零手抄旧图）；第 4 步生产编译器合入后，量具立刻删掉实验 `prototypeGraph` 改直调生产编译器，不留双轨。同时在本卡 §5 `★3` 提前给出与第 1 步对齐的 `VideoComposition`、`Handle`（`realHandle` / `clone` 判别联合）与画幅决策优先级。 | 见正文 §4 & §5 `★3 源头无错` |
| **★4 全状态** | 本步骤为 CLI/测试量具，定义完整 8 态机读回执（`status` 字段与退出码，零产品 UI 文案、零谈钱字眼）：<br>- **空**：夹具缺失或 SHA-256 校验不通过 → 退出码 `2`，报错指明缺失路径与期望哈希。<br>- **加载（运行中）**：按阶段向 stderr 打印结构化进度（`[M1 2/5 baseline]` 等），不阻塞事件循环。<br>- **成功**：退出码 `0`，写出合法 JSON（含 `head`、`machine`、`ffmpegVersion`、`ffmpegSha256`、`runs`、`noisy:false`、原始样本与独立校验全绿）。<br>- **失败**：任一硬门槛/像素/解码/变异断言未过 → 退出码 `1`，JSON 记录精确失败项、窗口与实测 vs 阈值。<br>- **部分成功**：不允许把部分通过判成整体成功——任一轮/任一窗/任一必测项失败整次 `status: "failed"`（M1 可选 `proto-hw` 除外，明确标 `advisory`）。<br>- **取消中**：收到 `SIGINT`/`SIGTERM` 或超时触发 `AbortSignal` → 调 `terminateProcessTree` 终止 FFmpeg/Electron 子进程树，等待退出后删除临时目录，退出码 `130`/`124`，不留半截 JSON 冒充成功。<br>- **过期**：检测到工作树 `HEAD` 或夹具哈希与声明不符、或 M2 读取到旧 revision 帧 → 标 `stale_mismatch` 失败。<br>- **能力不可用**：① M1/M2 遇 FFmpeg 非 6.1.1 或缺 `xfade` → 输出 `status: "capability_unavailable"`、缺失项列表与下一步（合并 `chore/unify-ffmpeg-611` 或传 `--ffmpeg <6.1.1路径>`），退出码 `2`；② M3 遇 `avc1.640028`/`mp4a.40.2` 不支持或硬件身份无法确认 → 记 `unsupported` / `hardware_unverified`，正常产出 `eligible_for_separate_step5_proposal: false` 回执。 | 见正文 §1.2、§1.10、§3.2、§3.6 |
| **5 中途表** | 详见下方独立「中途打断矩阵」（覆盖 5 个运行阶段 × 5 种打断：停止 / 关窗 / 断网 / 重启 / 连点重入；全程 **不扣费**，0 外部网络，临时目录位于系统隔离 `os.tmpdir()` 并以 `runId` 隔离）。 | 见下文「中途打断矩阵」 |
| **6 外部数据与失败** | 外部输入共 4 项：① **FFmpeg 6.1.1 & ffprobe**（[FFmpeg 官方文档](https://ffmpeg.org/ffmpeg-filters.html)）：偏差风险为平台构建缺 `xfade` 或默认按 BT.601 处理未标色源 → 前置能力门岗拦在编码前，显式锁 `bt709/tv`；② **仓库真实 MP4 夹具**（`canvas-follow-hand-1080p15.mp4`）：容器时长 `15.024s` 与视频流 `15.000s`（360 帧）有 24ms 差 → 按严格整数帧 360 帧切片并校验 SHA-256；③ **Chromium/Electron 43.4.1 WebCodecs**（[W3C WebCodecs](https://www.w3.org/TR/webcodecs/)）：`prefer-hardware` 可能被静默降级为软编/软解 → 强制独立验证硬件身份，未知记 `hardware_unverified`；④ **宿主 OS 负载与隐藏窗口节流**（[Electron BrowserWindow](https://www.electronjs.org/docs/latest/api/browser-window#page-visibility)）：高负载或后台节流污染时延 → 复用 `noisy` 负载判定并记录窗口可见性/节流状态，噪声样本不进基线。 | 见正文 §1.2、§1.3、§3.1–3.5 |
| **★7 性能** | ① **测量对象**：M1 60s 1080p24 3 转场导出（含音频）、M2-A/B/C 1080p 单帧抽帧（10 时间点 × 5 轮）、M3 3s 1080p30 WebCodecs 播放与同码率编码对照；② **最坏规模**：M1 60s 1,440 帧 6 输入 3 转场含 `realHandle`+`clone`+`yuvj420p`；M2 60s 1080p30 含取景+全画幅字幕+转场接缝中点；M3 1080p30 High@L4.0 6Mbps；③ **预算**：M1 Windows 核显 `<= 120,000ms`（`>= 0.5×`）、Mac `<= 30,000ms`（`>= 2.0×`）；M2 交互 `p95 < 500ms`（`< 150ms` 优、`> 1500ms` 阻断直替）；M3 `frameGapP95 <= 33ms`（另独立记 `presentedGapP95Ms`）；④ **驱动与场景登记**：复用 `tests/perf/node-json-bench.mjs` 与 `scripts/perf-scenarios-drivers.mjs`，拟登记 5 条场景（`timeline-export-60s-3trans-mac/win`、`timeline-frame-ffmpeg-direct/caption/seam`）初始标 `measurement.state: "pending"`，待统一 6.1.1 后双端实测填基线。 | 见正文 §5 `★7 性能场景与驱动接入`；`tests/perf/node-json-bench.mjs` |
| **8 真实条件** | - **macOS Apple Silicon（M5）**：探索性内存验证已完成（HEAD `6c64636` + 本机 FFmpeg 4.4 验通 W1-E 3/3 红、正例 AV、反例 A/B 与 M2-A 50 对抽帧）；**6.1.1 正式双端基准 `unverified`**（待 `chore/unify-ffmpeg-611` 合入或传入 6.1.1 实跑）。<br>- **Windows 核显真机（`#1920`）**：**`unverified`**（待本卡审过、量具落地后由 `#1920` 实跑 M1/M2/M3）。<br>- **英文界面 / 最小窗口 / 键盘全程 / 干净安装**：不适用（第 0 步无 UI 改动；M3 使用隔离 `BrowserWindow` 仅测编解码能力）。<br>- **真规模**：已用真实 1080p24 仓库夹具 `canvas-follow-hand-1080p15.mp4` 验证构造链；60s 正式 5 轮待 6.1.1 执行。<br>- **真付费**：不适用（100% 免费本地实测，零模型调用）。 | 见下文「本次已经取得的证据」表 |
| **拍板图清单** | **不适用**：纯只读测量与验收设计卡，不新增或改动任何可见界面元素与布局。 | 0 个 `.tsx` / `.board.json` 改动 |
| **★9 验收与回滚** | **验收线**：由非实现线按文末 **G0–G12 冻结清单**逐项独立复核：① 先验证「什么都不做」——W1-E 夹具（16:9 分镜 + 128×128 方图）在 `origin/main@6c64636` 必红（产出 `1080×1080`）；② 验证「全部拦下」——正例 `positive-av-preview` 必须产出真实可解码 H.264+AAC MP4 且 Agent/MCP 双入口可读回匹配帧；③ 验证两个**预锁阈值反例**（不许事后调参）——反例 A「字幕区间多 1 帧」（A1 `[10,21)` 与 A2 统一时基 `between` 变异在 f=20 必红：`MAE₀ <= 12 & Q_W <= 0.02` vs 实测 `253 / 1.00`）与反例 B「取景裁剪顺序对调」（插入 `crop=1080:1080:420:0` 必红：`MAE_R <= 20 & D_R >= 180 & Q_R >= 0.98` vs 实测 `169.33 / 0 / 0.00`）；④ 核验 M1/M2/M3 机读 JSON 均含真实 `HEAD`、夹具 SHA-256、FFmpeg 6.1.1 版本/摘要且零本机绝对路径。<br>**回滚**：第 0 步不修改任何产品路径，实现 PR 落地后若需撤销，单提交 `git revert <commit>` 即可无损移除全部测量脚本与场景登记。 | 见正文 §4 & 文末 `G0–G12 冻结清单` |

### 格 5 · 中途打断矩阵（状态 × 五种打断）

| 运行阶段 | 用户停 / `Ctrl+C` (`SIGINT`) | 关窗 / 终端断开 (`SIGTERM`) | 断网（全程离线） | 重启后重跑 | 连点 / 并发重入 |
|---|---|---|---|---|---|
| **能力检查与夹具派生** | 立即中止子进程、清理 `os.tmpdir()/nomi-video-step0-<runId>` · 不扣费 · 无有效 JSON 回执 | 进程组退出并清理临时目录 · 不扣费 · 无残余产物 | 完全不受影响（零外网请求）· 不扣费 · 正常继续 | 使用新 `runId` 隔离目录重跑 · 不扣费 · 结果独立 | 各自按 `runId` 隔离临时目录；建议配合 `with-gates-lock` 避免争抢 CPU 导致 `noisy:true` · 不扣费 · 噪声轮自动标 `noisy` |
| **M1 导出编码中（最长达 120–210s）** | `AbortSignal` 调 `terminateProcessTree` 杀 FFmpeg 进程树，删半截 `.mp4` · 不扣费 · 退出码 `130` | 同左，等子进程退出后清临时文件 · 不扣费 · 退出码 `143` | 完全不受影响 · 不扣费 · 正常完成 | 无全局锁污染，新 `runId` 直接重跑 · 不扣费 · 正常产出 | 并发编码会抬高宿主机负载使 `noisy=true`，正式基线拒绝接收噪声 JSON · 不扣费 · 回执标 `noisy:true` |
| **M2 单帧抽取中（50 次迭代）** | 中止当前 FFmpeg 进程并停止后续采样 · 不扣费 · 不写出不完整样本 JSON | 同左 · 不扣费 · 清理临时目录 | 完全不受影响 · 不扣费 · 正常完成 | 直接重跑 50 样本 · 不扣费 · 完整覆盖 | `runId` 隔离无文件冲突；并发受 `noisy` 护栏拦截 · 不扣费 · 噪声不入基线 |
| **M3 Electron WebCodecs 探针中** | 立即 `close()` 全部 `VideoFrame`、销毁隔离 `BrowserWindow` 与会话分区并退出子进程 · 不扣费 · 退出码 `130` | 同左，防孤儿 Electron 进程 · 不扣费 · 退出码 `143` | 主动阻断全部 `http(s)` 请求，断网无影响 · 不扣费 · 正常完成 | 独立 `partition: video-probe-<runId>` 零状态残留 · 不扣费 · 直接重跑 | 仅允许单实例安静窗口跑 M3，并发时标 `noisy:true` 不作资格依据 · 不扣费 · 回执标 `noisy` |
| **独立真值校验与写 JSON 阶段** | 中止 `ffprobe`/SSIM 子进程，不留半截目标 JSON（先写 `.tmp` 后原子重命名）· 不扣费 · 无损坏 JSON | 同左 · 不扣费 · 目标路径保持原状 | 完全不受影响 · 不扣费 · 正常完成 | 原子覆盖写出新回执 · 不扣费 · 完整 JSON | 指定不同 `--out` 或串行执行，原子重命名防交错 · 不扣费 · 完整 JSON |

---

# 完整可执行技术规范与预锁实验证据

## 先给结论

有三处技术事实必须写进设计卡，否则后续容易得到错误结论。

| 事项 | 核查结果 | 对方案的影响 |
|---|---|---|
| 转场时间语义 | HEAD 的转场从剪辑点开始，原型要求以剪辑点为中心 | 两者可以直接比较耗时。接缝画质必须另建同时间语义的独立参考 |
| Agent 抽帧 | M5 上真实 1080p24 素材的单次输入寻道明显快于现有两段寻道 | 第 2 步优先验证单次精确寻道，暂不需要决定常驻进程架构 |
| 字幕边界 | `between` 确实包含右端点，但本机 FFmpeg 4.4 原始生产图未在指定第 20 帧复现多帧。统一两路时基后稳定复现 | 保留 `[10,20)` 判据，同时增加受控变异。不得提前宣称 6.1.1 的原始生产图必红 |

### 本次已经取得的证据

| 检查项 | 结果 | 证据等级 |
|---|---|---|
| HEAD 与 `origin/main` | 完全一致 | 已验证 |
| 真实 MP4 夹具 | 1920×1080、24 fps、360 帧、视频流 15 秒 | 已验证 |
| W1-E 方形首图覆盖分镜画幅 | 自动模式连续三次输出 1080×1080；手动对照输出 1920×1080 | 生产函数链＋真实 MP4 内存实验 |
| 字幕区间反例 A | 受控闭区间连续三次多出第 20 帧 | 真实编码、解码、ROI 测量 |
| 取景反例 B | 正确输出红色，提前裁剪变异输出白色 | 真实编码、解码、ROI 测量 |
| 视频＋音频正例 | H.264 1920×1080、AAC、完整解码零错误 | 生产滤镜图内存实验 |
| M2-A 参数对照 | 完成 50 对实际 FFmpeg 抽帧 | 4.4 探索性数据，非正式基线 |
| FFmpeg 6.1.1 双端导出、Windows 核显、WebCodecs、真实 Agent 双入口 | 尚未运行 | 待测 |

本机可用的共享依赖实际提供 **FFmpeg 4.4、ffprobe n4.4.1**。FFmpeg 4.4 有 `xfade`，但依然不满足此次统一版本要求。后文所有 6.1.1 性能数字均为预锁目标。

---

# 1. M1 — FFmpeg 6.1.1 接缝窗导出实测

## 1.1 测量目标

确定普通消费级机器上，60 秒 1080p24、六段视频、三个转场、带声音的时间轴，能否通过局部转场合成达到交付速度，同时保持画质、颜色、音频和时间轴长度正确。

核心判据为：

```text
speedX=(60000) / (elapsedMs)
```

| 平台 | 实时倍率下限 | 60 秒成片耗时上限 | 性质 |
|---|---:|---:|---|
| Windows 核显真机，#1920 对应设备 | 0.5× | 120,000 ms | 硬门槛 |
| macOS Apple Silicon | 2.0× | 30,000 ms | 硬门槛 |
| 可选硬件编码 | 记录实际值 | 不设 | 探索性 |

计时包括 FFmpeg 进程启动、解码、滤镜、编码、音频处理、MP4 封装及 `faststart`。素材准备、能力检查和导出后的独立质检分别计时，不计入导出耗时。

正式测量每台机器每条主方案预热一次，采样五次。交替运行 baseline 和 prototype，保留全部样本。建议预锁五次均不超过平台硬上限，同时报告 median、p95、max。

---

## 1.2 二进制解析与能力门槛

### HEAD 现状

- `package.json` 使用 `@ffmpeg-installer/ffmpeg ^1.1.0`、`@ffprobe-installer/ffprobe ^2.1.2`。
- `electron/export/ffmpegRunner.ts:175–197` 按显式路径、环境变量、随包二进制、资源目录、PATH 查找。
- `electron/export/mediaProbe.ts:509–523` 定义 ffprobe 的解析入口。
- 当前 HEAD 尚未采用 `ffmpeg-static`。

第 0 步量具采用比生产环境更严格的解析规则。

| 优先级 | FFmpeg | ffprobe |
|---|---|---|
| 1 | `--ffmpeg <path>` | `--ffprobe <path>` |
| 2 | `NOMI_FFMPEG_PATH` | `NOMI_FFPROBE_PATH` |
| 3 | 已统一至 6.1.1 的随包二进制（按 Round 21 方案 A：`win32-x64`/`darwin-x64`/`linux-x64` 用 `ffmpeg-static@5.3.0` `b6.1.1`，`darwin-arm64` 用 Martin Riedl `1708546399_6.1.1`，经唯一 `scripts/ensure-ffmpeg-binary.mjs` 解析） | 明确配套的 ffprobe（`@ffprobe-installer/ffprobe`），记录独立版本和 SHA-256 摘要 |

**选中候选后立即校验。** 显式候选错误、版本错误、执行失败或缺滤镜，都不能继续向低优先级寻找另一份二进制。

必须实际执行：

```bash
ffmpeg -version
ffmpeg -hide_banner -filters
ffmpeg -hide_banner -encoders
ffmpeg -hide_banner -h filter=xfade
ffprobe -version
```

Node 校验核心可以直接采用以下逻辑：

```js
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

function inspect(binary, args) {
  const r = spawnSync(binary, args, {
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    timeout: 15000,
    maxBuffer: 8 * 1024 * 1024,
  })
  return {
    ok: !r.error && r.status === 0,
    text: `${r.stdout ?? ''}\n${r.stderr ?? ''}`,
  }
}

function resolveBenchmarkFfmpeg(explicit) {
  if (explicit !== undefined) return explicit.trim()
  if (process.env.NOMI_FFMPEG_PATH?.trim()) {
    return process.env.NOMI_FFMPEG_PATH.trim()
  }
  try {
    return require('ffmpeg-static')
  } catch {
    return null
  }
}

function checkCapabilities(binary) {
  if (!binary) return { ok: false, reason: 'missing_binary' }

  const version = inspect(binary, ['-version'])
  const filters = inspect(binary, ['-hide_banner', '-filters'])
  const encoders = inspect(binary, ['-hide_banner', '-encoders'])

  const versionMatch =
    /^ffmpeg version n?6\.1\.1(?=[\s+-]|$)/m.test(version.text)

  const required = [
    'xfade', 'concat', 'trim', 'atrim', 'split',
    'tpad', 'scale', 'format', 'overlay', 'blend',
    'acrossfade', 'aresample', 'apad', 'adelay',
    'ssim', 'psnr',
  ]

  const missing = required.filter(name =>
    !new RegExp(`^\\s*\\S{3}\\s+${name}\\s+`, 'm').test(filters.text)
  )

  const xfade =
    /^\s*\S{3}\s+xfade\s+VV->V\b/m.test(filters.text)

  const codecs = ['libx264', 'aac', 'mjpeg', 'png']
  const missingEncoders = codecs.filter(name =>
    !new RegExp(`^\\s*\\S{6}\\s+${name}\\s+`, 'm').test(encoders.text)
  )

  return {
    ok: version.ok && filters.ok && encoders.ok &&
      versionMatch && xfade &&
      missing.length === 0 && missingEncoders.length === 0,
    versionMatch,
    xfade,
    missing,
    missingEncoders,
  }
}
```

同时对 `xfade` 做一次 64×64、24 fps、双颜色输入的真实合成冒烟，确认滤镜能够初始化和执行。

失败回执示例：

```json
{
  "schemaVersion": 1,
  "measurement": "M1",
  "status": "capability_unavailable",
  "code": "ffmpeg_capability_unavailable",
  "requiredVersion": "6.1.1",
  "actualVersion": "4.1",
  "xfade": false,
  "missingFilters": ["xfade"]
}
```

退出码预锁为 `2`。不得产生有效性能样本，也不得自动改跑 `blend`。

`ffmpeg-static` 确有对应的 [6.1.1 二进制发布版本](https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1)。正式回执还应包含所选可执行文件的 SHA-256，避免包版本相同而实际二进制不同。

---

## 1.3 真实输入夹具与时间轴构造

### 已验证的仓库夹具

`tests/ux/fixtures/canvas-follow-hand-1080p15.mp4`

| 字段 | 实测值 |
|---|---|
| 文件大小 | 6,135,884 bytes |
| Git blob | `90d38de0f439e368f7262254a379eae9ef0f510a` |
| SHA-256 | `d23b9c61ef20a41e2f570ac7e740ab39a59570218d223ba21bfc8c2e7313be20` |
| 视频 | H.264 High，Level 4.0 |
| 分辨率 | 1920×1080 |
| 帧率 | `24/1` |
| 帧数 | 360 |
| 视频流时长 | 15.000000 s |
| 容器时长 | 15.024000 s |
| 像素格式 | `yuv420p` |
| 时间基 | `1/12288` |
| 音频 | AAC-LC，44,100 Hz，双声道 |
| 色彩标记 | 探测结果没有完整的 BT.709 标记 |

这里必须按视频流的 360 帧构造时间轴。使用容器时长循环会引入额外的时间偏差。

### 六段素材的预锁定义

所有区间统一采用零基、左闭右开。

| Clip | 源区间，帧 | 源区间，秒 | 时间轴区间，帧 | 后接 |
|---|---:|---:|---:|---|
| C1 | `[24,264)` | `[1,11)` | `[0,240)` | realHandle |
| C2 | `[72,312)` | `[3,13)` | `[240,480)` | 硬切 |
| C3 | `[120,360)` | `[5,15)` | `[480,720)` | clone |
| C4 | `[0,240)` | `[0,10)` | `[720,960)` | 硬切 |
| C5 | `[48,288)` | `[2,12)` | `[960,1200)` | realHandle |
| C6 | `[96,336)` | `[4,14)` | `[1200,1440)` | 结束 |

六个独立 `assetId`、六个独立输入 pad，引用同一份只读源文件。两条主方案保持相同的输入数量和解码方式，避免缓存复用造成额外变量。

### 三个转场的精确素材窗口

每个转场 24 帧，以剪辑点为中心，前后各 12 帧。

| 窗口 | 输出帧 | 左输入 | 右输入 |
|---|---|---|---|
| T1 | `[228,252)` | C1 源 `[252,276)` | C2 源 `[60,84)` |
| T2 | `[708,732)` | C3 源 `[348,360)`＋尾帧复制 12 次 | C4 首帧复制 12 次＋源 `[0,12)` |
| T3 | `[1188,1212)` | C5 源 `[276,300)` | C6 源 `[84,108)` |

realHandle 必须真正读取剪辑点外的源帧。

clone 只允许用于源物理边界已经没有帧可读的部分：

```text
tpad=stop_mode=clone:stop=12
tpad=start_mode=clone:start=12
```

成片帧数必须满足：

```text
6×228+3×24=1440
```

```text
1440/24=60.000 s
```

直接把六段各 10 秒的素材重叠三次 1 秒，会得到 57 秒成片。这种拼法直接判失败。

---

## 1.4 对照矩阵

| 属性 | `baseline-blend` | `proto-xfade-veryfast` | `proto-hw` |
|---|---|---|---|
| FFmpeg | 6.1.1 | 6.1.1 | 6.1.1 |
| 滤镜 | HEAD 生产编译器 | 24 帧局部接缝窗 | 与 prototype 共用 |
| 转场 | `tpad + gbrp + blend` | `xfade=transition=fade` | 同左 |
| 拼接 | 现有 overlay 结构 | 9 段 concat | 同左 |
| 视频编码 | libx264 medium | libx264 veryfast | 平台硬编 |
| CRF | 23 | 23 | 码率控制另记 |
| 音频 | 现有 `adelay + amix` | `acrossfade` | 同 prototype |
| 色彩 | 保留 HEAD 行为并记录 | BT.709 limited | 同 prototype |
| 阻塞性 | 性能对照 | 正式验收对象 | 仅记录 |

### baseline 必须直接调用生产函数

涉及以下源码：

- `electron/export/ffmpegFiltergraph.ts:147–157`
- `electron/export/ffmpegFiltergraph.ts:477–499`
- `electron/export/ffmpegFiltergraph.ts:560–585`
- `electron/export/ffmpegCommandBuilder.ts:93–107`

调用顺序：

```ts
assertValidManifest(manifest)

const filtergraph = compileFfmpegFiltergraph({ manifest })

const argv = buildWebmToMp4Args({
  inputPath: '',
  outputPath,
  profile: manifest.profile,
  filtergraph,
  noAudio: false,
})
```

本次已把上述六段输入送入 HEAD 的真实 manifest 校验与滤镜编译函数，结果为：

| 指标 | 实测 |
|---|---:|
| 输入数量 | 6 |
| `blend=all_expr` 数量 | 3 |
| warnings | 0 |
| filtergraph 字符数 | 5,755 |

### 必须区分的时间语义

HEAD 的以下两处行为相同：

- `src/workbench/timeline/timelineTransition.ts:83–98`
- `electron/export/ffmpegFiltergraph.ts:563–580`

均使用后一片段的起点作为转场起点。

因此旧方案的第一个转场在 `[10,11)`，新方案在 `[9.5,10.5)`，直接比较会把正常的镜头时序变化计为画质损失。

建议保留一条不参与速度排名的 `reference-centered`，专门给新原型评画质。

---

## 1.5 Prototype 的可执行滤镜图规格

FFmpeg 的 `xfade` 要求两侧输入具有相同的分辨率、像素格式、帧率和时间基。[官方滤镜文档](https://ffmpeg.org/ffmpeg-filters.html#xfade)

还有一个容易漏掉的版本细节。FFmpeg 6.1.1 的 `xfade` 原生接受 `yuv444p`、`gbrp` 等格式，不能假设 `yuv420p` 会原样进入滤镜。详见 [6.1.1 的 vf_xfade.c](https://github.com/FFmpeg/FFmpeg/blob/n6.1.1/libavfilter/vf_xfade.c#L134-L160)。

因此预锁：

- 非转场区域保持 `yuv420p`。
- 仅 24 帧接缝窗口转为 `yuv444p`。
- `xfade` 后立即转回 `yuv420p`。
- 所有视频分支 `settb=1/24,setpts=N`。
- 最终成片为 CFR 24 fps。
- 六段素材均采用同一色彩归一化规则。

以下为可放入独立 Node 量具的滤镜图生成核心。已在内存中校验其构造结果，尚未使用 6.1.1 执行。

```js
const starts = [24, 72, 120, 0, 48, 96]
const pairs = [0, 2, 4]

function prototypeGraph() {
  const g = []
  const video = []
  const audio = []

  for (const [i, s] of starts.entries()) {
    const right = i % 2
    const lo = Math.max(0, s - 12 * right)
    const hi = Math.min(360, s + 240 + 12 * (1 - right))

    const videoPad = i === 2
      ? ',tpad=stop_mode=clone:stop=12'
      : i === 3
        ? ',tpad=start_mode=clone:start=12'
        : ''

    const audioPad = i === 2
      ? ',apad=pad_len=24000'
      : i === 3
        ? ',adelay=24000S:all=1'
        : ''

    g.push(
      `[${i}:v]trim=start_frame=${lo}:end_frame=${hi},` +
      `setpts=PTS-STARTPTS,` +
      `scale=1920:1080:in_range=auto:out_range=tv:` +
      `in_color_matrix=bt709:out_color_matrix=bt709,` +
      `setsar=1,format=yuv420p${videoPad},` +
      `settb=1/24,setpts=N,split=2[b${i}][w${i}]`
    )

    g.push(
      `[b${i}]trim=start_frame=${right ? 24 : 0}:` +
      `end_frame=${right ? 252 : 228},setpts=N[v${i}]`
    )

    g.push(
      `[w${i}]trim=start_frame=${right ? 0 : 228}:` +
      `end_frame=${right ? 24 : 252},` +
      `setpts=N,format=yuv444p[x${i}]`
    )

    g.push(
      `[${i}:a]aresample=48000:first_pts=0,` +
      `atrim=start_sample=${lo * 2000}:end_sample=${hi * 2000}` +
      `${audioPad},asetpts=N/SR/TB[a${i}]`
    )
  }

  for (const i of pairs) {
    g.push(
      `[x${i}][x${i + 1}]` +
      `xfade=transition=fade:duration=1:offset=0,` +
      `trim=end_frame=24,settb=1/24,setpts=N,` +
      `format=yuv420p[m${i}]`
    )

    g.push(
      `[a${i}][a${i + 1}]` +
      `acrossfade=ns=48000:o=1:c1=tri:c2=tri[p${i}]`
    )

    video.push(`[v${i}][m${i}][v${i + 1}]`)
    audio.push(`[p${i}]`)
  }

  g.push(
    `${video.join('')}concat=n=9:v=1:a=0,` +
    `settb=1/24,setpts=N[vout]`
  )

  g.push(
    `${audio.join('')}concat=n=3:v=0:a=1,` +
    `asetpts=N/SR/TB[aout]`
  )

  return g.join(';')
}
```

对应 FFmpeg 参数：

```js
const args = [
  '-nostdin', '-hide_banner', '-v', 'error', '-xerror',
  ...starts.flatMap(() => ['-i', input]),
  '-filter_complex', prototypeGraph(),
  '-map', '[vout]',
  '-map', '[aout]',
  '-c:v', 'libx264',
  '-preset', 'veryfast',
  '-crf', '23',
  '-pix_fmt', 'yuv420p',
  '-r', '24',
  '-fps_mode', 'cfr',
  '-colorspace', 'bt709',
  '-color_primaries', 'bt709',
  '-color_trc', 'bt709',
  '-color_range', 'tv',
  '-c:a', 'aac',
  '-ar', '48000',
  '-ac', '2',
  '-b:a', '192k',
  '-movflags', '+faststart',
  output,
]
```

跨平台执行统一使用 Node `spawn`，参数数组、`shell:false`、`windowsHide:true`。避免依赖 Bash 重定向、系统特有转义和 Windows 的 `NUL` 设备。

### 音频长度的独立守恒

48 kHz、24 fps 时每帧恰有 2,000 个音频采样。

每一对转场素材：

```text
(252+252)×2000-48000=960000
```

三对合计：

```text
3×960000=2880000
```

对应 60 秒双声道音频。

无真实音频余量时，本卡选择补静音参与交叉淡化，并将这种情况单独记录。视频复制末帧的策略不能直接用于音频。

---

## 1.6 手机全范围色彩夹具

原视频没有完整色彩标记，因此不能独自证明全范围到有限范围的颜色转换正确。

单独增加一条 `phone-full-range` 合成输入，不并入 60 秒速度分母。

| 属性 | 固定值 |
|---|---|
| 尺寸 | 1920×1080 |
| 帧率 | 24 fps |
| 时长 | 2 秒，48 帧 |
| 输入 | 8-bit `yuvj420p`，`color_range=pc` |
| 矩阵 | BT.709 |
| 条带 | 六条垂直色带，每条 320 px |
| 输出 | `yuv420p`，BT.709，`tv` |

确定性生成原始 YUV 数据，六条带的输入码值如下。

| 色带 | Y | Cb | Cr | 输出期望 Y/Cb/Cr |
|---|---:|---:|---:|---|
| 黑 | 0 | 128 | 128 | 16 / 128 / 128 |
| 深灰 | 64 | 128 | 128 | 71 / 128 / 128 |
| 中灰 | 128 | 128 | 128 | 126 / 128 / 128 |
| 浅灰 | 192 | 128 | 128 | 181 / 128 / 128 |
| 白 | 255 | 128 | 128 | 235 / 128 / 128 |
| 彩色 | 128 | 96 | 192 | 126 / 100 / 184 |

参考公式：

```text
Y_{tv}=round(16+219Y_{pc}/255)
```

```text
C_{tv}=round(128+224(C_{pc}-128)/255)
```

实测命令模板：

```bash
ffmpeg -v error -i phone-full.mp4 -vf "scale=1920:1080:in_range=auto:out_range=tv:in_color_matrix=bt709:out_color_matrix=bt709,format=yuv420p" -c:v libx264 -preset veryfast -crf 23 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv phone-tv.mp4
```

每条带取中心 `160×400` 的 ROI，纵向 `[340,740)`，横向以该带中心为基准左右各 80 px。

**预锁通过条件**

- 输入先经独立探测确认确实为全范围。
- 每条 ROI 的 Y、Cb、Cr 均值与理论值的绝对误差分别 `≤3`。
- 黑、白色带的 Y 均值差至少 `213`。
- 不允许只改容器标记而保留全范围像素。
- 增加一次移除 range 转换的变异，必须至少有一个 ROI 失败。

FFmpeg 6.1.1 的 `scale` 确实支持 `auto`、`tv`、`pc` 等范围参数。[6.1.1 的 vf_scale.c](https://github.com/FFmpeg/FFmpeg/blob/n6.1.1/libavfilter/vf_scale.c#L937-L946)

原夹具缺失的色彩元信息在本实验中按 BT.709 SDR 解释。这是预先声明的测量假设。

---

## 1.7 分窗 SSIM / PSNR

### 独立参考

`reference-centered` 从真实源视频逐帧解码，按上述源帧索引、真实余量和 clone 数学定义独立合成。保存为无损 FFV1 或原始 YUV 参考。

转场第 `j` 帧，`j=0,\ldots,23`：

```text
p_j=j/24
```

```text
R_j=clip((1-p_j)L_j+p_jB_j)
```

在与候选一致的 8-bit BT.709 YUV444 域进行线性混合，最后统一采样为 YUV420。参考实现不得调用被测的 `xfade` 或生产滤镜编译函数。

另保留 baseline 对 prototype 的差值作诊断，明确标记 `different_transition_timing`。

### 固定窗口

| ID | 时间窗口，秒 | 帧窗口 | 帧数 |
|---|---|---|---:|
| `seam-real-1` | `[9.5,10.5)` | `[228,252)` | 24 |
| `cut-1` | `[19.5,20.5)` | `[468,492)` | 24 |
| `seam-clone` | `[29.5,30.5)` | `[708,732)` | 24 |
| `cut-2` | `[39.5,40.5)` | `[948,972)` | 24 |
| `seam-real-2` | `[49.5,50.5)` | `[1188,1212)` | 24 |
| `steady` | `[54,55)` | `[1296,1320)` | 24 |

### 精确采集命令

以第一条接缝为例：

```bash
ffmpeg -v error -i proto.mp4 -i reference-centered.mkv -filter_complex "[0:v]trim=start_frame=228:end_frame=252,settb=1/24,setpts=N,format=yuv420p,split=2[a][b];[1:v]trim=start_frame=228:end_frame=252,settb=1/24,setpts=N,format=yuv420p,split=2[c][d];[a][c]ssim=stats_file=seam-real-1.ssim.log[s];[b][d]psnr=stats_file=seam-real-1.psnr.log:stats_version=2[p]" -map "[s]" -map "[p]" -an -f null -
```

其余窗口仅替换 `start_frame`、`end_frame` 和统计文件名。

FFmpeg 的 SSIM 和 PSNR 均支持逐帧统计文件。[SSIM 官方文档](https://ffmpeg.org/ffmpeg-filters.html#ssim) · [PSNR 官方文档](https://ffmpeg.org/ffmpeg-filters.html#psnr)

每窗必须取得 24 条有效记录，且两侧帧序号完整对应。

### 建议冻结的首版画质预算

以下是本卡提出的验收值，尚无 6.1.1 双端校准数据。应在正式测量前冻结，结果出来后不得为通过而降低。

| 指标 | 转场窗 | 硬切窗、稳态窗 |
|---|---:|---:|
| SSIM All 平均 | ≥0.950 | ≥0.970 |
| 单帧 SSIM All 最小值 | ≥0.900 | ≥0.930 |
| 窗口 PSNR | ≥32 dB | ≥34 dB |
| 最差单帧 PSNR | ≥28 dB | ≥30 dB |
| 帧数 | 24 | 24 |

窗口 PSNR 必须从逐帧 MSE 聚合：

```text
PSNR_{window}
=10\log_{10}(255^2) / (\frac{1){24}\sum_{i=1}^{24}MSE_i}
```

禁止直接平均 dB 来替代上述公式。完全相同的帧可记录为 `perfectMatch:true`，避免向 JSON 写入 `Infinity`。

另报每窗的最差帧号、SSIM Y/U/V、PSNR Y/U/V。任一接缝失败即失败，整片平均分没有豁免权。

---

## 1.8 MP4 结构和解码验收

```bash
ffprobe -v error -count_frames -show_streams -show_format -of json out.mp4
```

```bash
ffmpeg -v error -xerror -i out.mp4 -map 0:v -map 0:a -f null -
```

| 断言字段 | Prototype 期望 |
|---|---|
| 视频流数量 | 1 |
| `codec_name` | `h264` |
| `width / height` | 1920 / 1080 |
| `pix_fmt` | `yuv420p` |
| `avg_frame_rate` | `24/1` |
| `nb_frames` | 1440 |
| `nb_read_frames` | 1440 |
| `sample_aspect_ratio` | `1:1` |
| 视频流时长 | 60 秒，容差 1 个视频时间基 tick |
| `audio_streams` | 1 |
| 音频编码 | AAC-LC |
| 采样率 / 声道 | 48,000 / 2 |
| 音频有效时长 | 60 秒，允许一个 AAC packet 的封装差异 |
| `color_space` | `bt709` |
| `color_primaries` | `bt709` |
| `color_transfer` | `bt709` |
| `color_range` | `tv` |
| 解码退出码 | 0 |
| 解码错误输出 | 空 |

`audio_streams` 通过 `streams.filter(s => s.codec_type === 'audio').length` 计算。

同时检查视频 PTS 严格递增、相邻帧时间差为 `1/24`。禁止用重复尾帧、额外 `-t 60` 或循环成片来掩盖滤镜图时长错误。

baseline 保留原有色彩和音频行为，缺失项照实记录。不得为了让对照组通过新合同而改写 baseline。

---

## 1.9 可选硬件编码探测

| 平台 | 编码器 |
|---|---|
| macOS | `h264_videotoolbox` |
| Windows Intel | `h264_qsv` |
| Windows NVIDIA | `h264_nvenc` |
| Windows AMD | `h264_amf` |

探测分三级：

1. `-encoders` 中存在。
2. 真实 3 秒 1080p24 编码成功，并且可完整解码。
3. 同滤镜图、限定目标码率下完成正式测量。

记录 `listed / initialized / encoded / decoded` 四个独立状态。编码器列出但初始化失败属于 `unavailable_at_runtime`。

硬编结果不影响 M1 软件编码方案的通过与否。

---

## 1.10 机读 JSON 合同

建议采用 JSON Schema 2020-12，统一外壳兼容现有 `node-json-bench`。

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "required": [
    "schemaVersion", "measurement", "variant",
    "head", "machine", "runs", "noisy",
    "metrics", "evidence", "status"
  ],
  "properties": {
    "schemaVersion": { "const": 1 },
    "measurement": { "enum": ["M1", "M2", "M3"] },
    "variant": { "type": "string", "minLength": 1 },
    "head": { "type": "string", "pattern": "^[a-f0-9]{40}$" },
    "machine": { "type": "string", "minLength": 1 },
    "runs": { "type": "integer", "minimum": 1 },
    "noisy": { "type": "boolean" },
    "status": {
      "enum": [
        "measured", "failed", "unsupported",
        "capability_unavailable", "invalid"
      ]
    },
    "metrics": {
      "type": "object",
      "additionalProperties": {
        "type": "array",
        "items": { "type": "number", "minimum": 0 }
      }
    },
    "evidence": {
      "type": "object",
      "required": ["fixtureSha256", "toolchain", "samples"],
      "properties": {
        "fixtureSha256": {
          "type": "string",
          "pattern": "^[a-f0-9]{64}$"
        },
        "toolchain": { "type": "object" },
        "samples": { "type": "array" },
        "windows": { "type": "array" },
        "checks": { "type": "object" },
        "decision": { "type": "object" }
      },
      "additionalProperties": false
    },
    "failure": { "type": "object" }
  },
  "additionalProperties": false
}
```

额外运行期合同：

- `status=measured` 时必须 `noisy=false`，不允许存在 `failure`。
- 所有 `metrics` 数组长度必须等于 `runs`，所有数值有限且非负。
- M1 的 `metrics.response` 存五次导出耗时，单位 ms。
- `evidence.samples[]` 保存每轮耗时、倍率、输出字节数、帧数、音轨数、色彩字段和解码结果。
- `evidence.windows[]` 保存窗口 ID、帧范围、逐帧 SSIM/PSNR、最差帧和汇总值。
- `toolchain` 只保留版本、平台、架构、二进制摘要、GPU 型号和驱动版本。
- 禁止序列化 FFmpeg 完整 argv、环境变量、`ffprobe.format.filename`、原始 stderr、用户名、文件 URL 和绝对路径。
- 输出前递归扫描所有键值，发现路径或宿主身份信息直接判 `invalid`。

能力不可用的回执独立保存，不交给性能驱动当成有效样本。

---

# 2. M2 — FFmpeg 单帧抽取延迟

## 2.1 现有基线的真实含义

`tests/ux/timeline-frame-readback.e2e.mjs:27–65` 的实际工作负载是：

- 64×64 VP8 三色源。
- 分别在 30、60 fps 下测三帧。
- 每帧重新加载媒体和执行生产合成。
- 生成 768×432 JPEG。
- 每轮取六次调用中最慢的一次。
- 计时不包含回执 JPEG 的再次解码与像素检查。

`tests/perf/scenarios/timeline-frame-readback.json` 已登记：

| 指标 | 数值 |
|---|---:|
| Mac M5 median | 4.2 ms |
| p95 | 29.2 ms |
| median 预算 | 100 ms |
| p95 预算 | 150 ms |
| runs | 5 |
| budgetStatus | proposed |

历史证据位于 `docs/qa/evidence/2026-12-12-timeline-frame-readback.json`，对应另一提交，且记录了 `dirty:true`。

**保留这条基线。** 它能证明小素材逐帧读回正确、交互足够快，证明范围不包含真实 1080p 长 GOP 视频。

### 当前读帧调用链

```text
preview_timeline / nomi_timeline_read(frame)
  → timeline.read
  → readTimelineSurface
  → renderTimelineFrame
  → loadAssets
  → seekFrame
  → drawTimelineFrame
  → JPEG Base64
  → previewResultSchema
```

源码依据：

- `src/workbench/timeline/agent/timelineFrameRead.ts:11–40`
- `src/workbench/export/timelineWebmExport.ts:187–219`
- `electron/shared/agentCapabilities/timelineRead.ts:194–210`

当前读帧入口已有单帧缓存、内容版本核验、项目绑定和取消保护。替换合成引擎时必须保留这些合同。

---

## 2.2 M2-A 单视频直抽

现有 `electron/video/extractVideoFrame.ts:162–175` 使用：

```text
coarse=\max(0,t-2)
```

```text
fine=t-coarse
```

并输出临时 PNG，再写入项目素材。

这条生产函数承担素材生成职责，Agent 预览读帧不应直接调用它，否则会把预览行为变成项目写入。

### 预锁参数对照

| 变体 | 寻道 | 编码 | 输出 |
|---|---|---|---|
| A1 | 两段 | JPEG q4 | pipe |
| A2 | 两段 | JPEG q4 | 临时文件 |
| A3 | 两段 | PNG | pipe |
| A4 | 两段 | PNG | 临时文件 |
| A5 | 单次输入端精确寻道 | JPEG q4 | pipe |

A1：

```bash
ffmpeg -nostdin -v error -ss 8 -i source.mp4 -ss 2 -an -sn -frames:v 1 -vf "scale=768:-2" -q:v 4 -f image2pipe -vcodec mjpeg pipe:1
```

A2：

```bash
ffmpeg -nostdin -v error -ss 8 -i source.mp4 -ss 2 -an -sn -frames:v 1 -vf "scale=768:-2" -q:v 4 -vcodec mjpeg -update 1 frame.jpg
```

A3：

```bash
ffmpeg -nostdin -v error -ss 8 -i source.mp4 -ss 2 -an -sn -frames:v 1 -vf "scale=768:-2" -f image2pipe -vcodec png pipe:1
```

A4 与 A3 相同，输出改为 `-update 1 frame.png`。

A5：

```bash
ffmpeg -nostdin -v error -ss 10 -i source.mp4 -an -sn -frames:v 1 -vf "scale=768:-2" -q:v 4 -f image2pipe -vcodec mjpeg pipe:1
```

FFmpeg 转码时默认启用 accurate seek，输入端寻道会从先前可寻址位置解码并丢弃目标时间之前的数据。[FFmpeg 官方寻道说明](https://ffmpeg.org/ffmpeg.html#Main-options)

因此两段寻道是否值得保留，应由正确性和耗时共同决定。

### 本次额外完成的真实抽帧实验

设备为 Apple M5，使用仓内原始 15 秒夹具和现有 FFmpeg 4.4。

采样帧：

```text
0, 1, 47, 48, 95, 120, 178, 239, 323, 359
```

每轮轮换起点，共五轮。独立启动 FFmpeg 进程，计入生成 JPEG 和 Base64 的时间。

| 实验 | 样本数 | p50 | p95 | max |
|---|---:|---:|---:|---:|
| 两段寻道，第一批 | 50 | 155.94 ms | 198.45 ms | 214.33 ms |
| 两段寻道，配对批次 | 50 | 488.20 ms | 897.33 ms | 978.14 ms |
| 单次输入寻道，同一配对批次 | 50 | 105.43 ms | 172.24 ms | 217.02 ms |

正确性检查：

- 两种寻道在十个采样点生成的 JPEG 逐字节一致。
- JPEG 大小为 17,723–26,813 bytes。
- 最大 Base64 长度为 35,752。
- 对照从源头顺序解码、按帧号取出的 RGB 参考，十点 MAE 为 1.900–2.326。

两批两段寻道的耗时明显波动，现场没有完成正式的安静窗口认证。这些结果只能用于选择下一轮参数，不能登记成正式 baseline。

**我的判断是先锁 A5 为优先候选。** 现有额外回退两秒的寻道策略有明确优化空间。

---

## 2.3 M2-B 取景＋全画幅透明字幕

这一条是第 2 步最重要的场景。

固定输入：

- 1920×1080、H.264 长 GOP。
- `fit:'cover'`。
- `scale:1.25`。
- `offsetX:0.10`。
- `offsetY:-0.05`。
- 全画幅 1920×1080 RGBA 字幕 PNG。
- 字幕在目标帧处于激活状态。
- 先进行全尺寸构图，完成字幕叠加后缩至 768×432。

几何参考：

```text
W'=2400,    H'=1350
```

```text
x=(1920-2400)/2+192=-48
```

```text
y=(1080-1350)/2-54=-189
```

FFmpeg 示例：

```bash
ffmpeg -nostdin -v error -ss 10 -i source.mp4 -i caption.png -filter_complex "[0:v]trim=end_frame=1,setpts=PTS-STARTPTS,scale=2400:1350:in_range=auto:out_range=tv[media];color=white:s=1920x1080:r=24:d=1[base];[base][media]overlay=x=-48:y=-189:shortest=1[framed];[1:v]setpts=PTS-STARTPTS[caption];[framed][caption]overlay=0:0:shortest=1,scale=768:432,format=yuvj420p[out]" -map "[out]" -an -frames:v 1 -q:v 4 -f image2pipe -vcodec mjpeg pipe:1
```

实际编译时处理色度采样造成的奇数坐标取整，并在验收中分别记录理论矩形和有效光栅位置。建议构图中间阶段使用 4:4:4，避免 `-189` 被 4:2:0 提前量化。

正式量具拆开两组：

| 组别 | 计入内容 |
|---|---|
| B-render | 已准备好字幕 PNG，测 FFmpeg 合成、编码及返回 |
| B-end-to-end | 快照、取景解析、字幕生成或读取、IPC、FFmpeg、Base64、Schema 校验全部计入 |

HEAD 的 `src/workbench/export/textOverlayPng.ts:16–31` 仍通过 Canvas 生成字幕 PNG。第 2 步若计划完全移除 Canvas 2D，需要明确字幕栅格化的后续唯一主人。预生成 PNG 的 B-render 无法证明这部分成本已经消失。

---

## 2.4 M2-C 转场接缝中点单帧

使用与 M1 完全一致的三个接缝。

第一处 realHandle 的 24 帧输入对应：

- 左源 `[252,276)`，起点 10.5 秒。
- 右源 `[60,84)`，起点 2.5 秒。
- 输出窗口中的第 12 帧为接缝中点。

```bash
ffmpeg -nostdin -v error -ss 10.5 -i source.mp4 -ss 2.5 -i source.mp4 -filter_complex "[0:v]trim=end_frame=24,settb=1/24,setpts=N,format=yuv444p[l];[1:v]trim=end_frame=24,settb=1/24,setpts=N,format=yuv444p[r];[l][r]xfade=transition=fade:duration=1:offset=0,trim=start_frame=12:end_frame=13,setpts=PTS-STARTPTS,scale=768:432[out]" -map "[out]" -an -frames:v 1 -q:v 4 -f image2pipe -vcodec mjpeg pipe:1
```

clone 场景：

```text
左源 [348,360) → tpad=stop_mode=clone:stop=12
右源 [0,12)   → tpad=start_mode=clone:start=12
```

三项都必须测：

1. realHandle 双视频。
2. clone 双视频。
3. 双视频转场叠加激活字幕，作为最坏交互场景。

禁止从导出完成的 MP4 中直接截取接缝作为 M2-C 性能样本。它只能作为视觉参考。

---

## 2.5 正式采样矩阵

### 生成 60 秒、24/30 fps 测试源

用真实夹具循环四次，按帧重建连续 PTS：

```bash
ffmpeg -v error -stream_loop 3 -i tests/ux/fixtures/canvas-follow-hand-1080p15.mp4 -an -vf "trim=end_frame=1440,settb=1/24,setpts=N,fps=24,format=yuv420p" -c:v libx264 -preset medium -crf 18 -g 48 -keyint_min 48 -sc_threshold 0 source-24.mp4
```

```bash
ffmpeg -v error -stream_loop 3 -i tests/ux/fixtures/canvas-follow-hand-1080p15.mp4 -an -vf "trim=end_frame=1440,settb=1/24,setpts=N,fps=30,format=yuv420p" -c:v libx264 -preset medium -crf 18 -g 60 -keyint_min 60 -sc_threshold 0 source-30.mp4
```

分别确认 1,440 和 1,800 个解码帧。30 fps 版本属于真实画面派生的 CFR 样本，不能声称其运动内容是原生 30 fps。

### 10 个时间点

令 `F` 为帧率。

| 序号 | 帧号 | 覆盖意图 |
|---|---:|---|
| 1 | `0` | 首帧 |
| 2 | `1` | 首 GOP 非关键帧 |
| 3 | `2F−1` | GOP 尾部 |
| 4 | `2F` | GOP 起点 |
| 5 | `10F` | 第一个转场中点 |
| 6 | `17F+7` | 前中段非关键帧 |
| 7 | `30F` | clone 转场中点 |
| 8 | `41F+5` | 后段非关键帧 |
| 9 | `50F` | 第三个转场中点 |
| 10 | `60F−1` | 最后一帧 |

M2-C 单独固定十个窗口内位置，24 fps 时为：

```text
T1: 0, 6, 12, 23
T2: 1, 12, 23
T3: 6, 12, 18
```

30 fps 按相同相对进度换算为 30 帧接缝窗，末帧统一取 `F−1`。

每个变体、每种帧率执行：

- 新进程首帧单独记录。
- 预热一次。
- 10 点 × 5 轮，共 50 个有效交互样本。
- 每轮循环平移三个采样位置。
- A/B 参数对照按轮交替顺序。
- 禁用结果缓存，保留操作系统自然文件缓存。
- 进程复用和命中缓存属于后续独立实验，不混入首次请求。

注意 `electron/video/extractVideoFrame.ts:89–116` 当前在 EOF 前预留 0.1 秒。这会使其不能直接代表按帧号读取时间轴最后一帧的合同。M2 必须通过实际解码帧验证 `60F−1`。

### 计时与像素验证

记录：

```text
snapshotMs
resolveMs
probeMs
spawnToFirstByteMs
spawnToCloseMs
readFileMs
base64Ms
ipcMs
totalMs
jpegBytes
base64Chars
decodedWidth
decodedHeight
rgbMae
```

计时使用 `process.hrtime.bigint()`，到完整 JPEG 已返回并通过结果 Schema 为止。独立解码验图另计。

每一帧至少满足：

- 输出恰有一张有效 JPEG。
- 16:9 输出为 768×432。
- 顺序解码参考的 RGB MAE `≤6`。
- 校准色块的主通道 `≥220`，其余通道 `≤40`。
- 字幕和取景另按第 4 节 ROI 合同核验。
- 非法帧号、过期 revision、取消请求不能发布旧帧。

### Base64 限额的准确换算

`electron/shared/agentCapabilities/timelineRead.ts:195–210` 限制的是 Base64 字符串长度。

```text
4⌈(B) / (3)⌉≤524288
```

所以：

```text
B≤393216 bytes=384\text{ KiB}
```

```js
const raw = jpeg.length
const encoded = jpeg.toString('base64')

assert(raw <= 393216)
assert(encoded.length <= 512 * 1024)
assert(encoded.startsWith('/9j/'))
```

直接把 JPEG 上限设置为 512 KiB 会放过超出当前 Agent 合同的图片。

---

## 2.6 第 2 步决策分叉

主判据取**双端、两种帧率、所有必测真实场景中的最差端到端 p95**。正确性先于性能。

| 最差 p95 | 决策 |
|---|---|
| `<150 ms` | 可以直接采用每请求启动 FFmpeg 的方案 |
| `150–<500 ms` | 交互可接受。优先落单次输入寻道、JPEG pipe、按窗口裁图 |
| `500–1500 ms` | 暂不直接替换。先优化寻道、探测缓存、字幕准备和无关滤镜分支 |
| `>1500 ms` | 必须验证常驻 worker、解码进程复用或带版本绑定的帧缓存 |
| 任意像素错误、超限、错项目、旧 revision | 阻断，与速度无关 |

额外保留冷启首帧指标，任何超过 1,500 ms 的冷启动请求都需单独调查。

**第 2 步当前判断：参数优化值得优先验证，直接删除现有 Canvas 读帧路径的证据仍不充分。** 尤其 M2-B、M2-C 和 Windows 核显结果尚缺。

---

# 3. M3 — WebCodecs 能力与三秒真实探针

## 3.1 第 0 步的边界

HEAD 锁定 Electron `43.4.1`，官方发布信息对应 Chromium `150.0.7871.224`。[Electron 43.4.1 发布记录](https://releases.electronjs.org/release/v43.4.1)

M3 只收集第 5 步是否具备立项资格的数据。

- 不增加产品运行时依赖。
- 不修改预览引擎。
- 不访问网络。
- 不使用模型服务。
- 不提前引入 WebCodecs 生产路径。

建议复用 `tests/ux/_launchApp.mjs` 的 `quietElectronSpawn`、隔离环境及安静窗口机制，使用独立 Electron 测量入口。

```js
const win = new BrowserWindow({
  show: false,
  focusable: false,
  width: 1920,
  height: 1080,
  webPreferences: {
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    backgroundThrottling: false,
    partition: `video-probe-${runId}`,
  },
})

win.webContents.setWindowOpenHandler(() => ({
  action: 'deny',
}))
```

同时阻断 HTTP(S) 请求，只允许受控本地样本和 Blob，退出时关闭窗口、释放所有帧并销毁隔离会话。

Electron 明确说明隐藏窗口与 `backgroundThrottling` 会影响可见性和帧调度。[BrowserWindow 官方文档](https://www.electronjs.org/docs/latest/api/browser-window#page-visibility)

因此隐藏窗口测量需要记录调度环境。若实际无法取得稳定的呈现回调，只能出能力回执，不能出正式播放资格结论。

---

## 3.2 静态能力矩阵

```js
async function probeCodecSupport() {
  const results = []

  async function probe(name, Constructor, config) {
    if (!Constructor?.isConfigSupported) {
      results.push({ name, status: 'unsupported' })
      return
    }

    try {
      const result = await Constructor.isConfigSupported(config)
      results.push({
        name,
        status: result.supported ? 'supported' : 'unsupported',
        requested: config,
        recognized: result.config,
      })
    } catch (error) {
      results.push({
        name,
        status: 'probe_error',
        errorName: error.name,
      })
    }
  }

  for (const hardwareAcceleration of [
    'prefer-hardware',
    'prefer-software',
  ]) {
    await probe(
      `h264-decode-${hardwareAcceleration}`,
      globalThis.VideoDecoder,
      {
        codec: 'avc1.640028',
        codedWidth: 1920,
        codedHeight: 1080,
        hardwareAcceleration,
      },
    )

    await probe(
      `h264-encode-${hardwareAcceleration}`,
      globalThis.VideoEncoder,
      {
        codec: 'avc1.640028',
        width: 1920,
        height: 1080,
        framerate: 30,
        bitrate: 6000000,
        hardwareAcceleration,
        avc: { format: 'avc' },
      },
    )
  }

  await probe('aac-lc-decode', globalThis.AudioDecoder, {
    codec: 'mp4a.40.2',
    sampleRate: 48000,
    numberOfChannels: 2,
  })

  await probe('aac-lc-encode', globalThis.AudioEncoder, {
    codec: 'mp4a.40.2',
    sampleRate: 48000,
    numberOfChannels: 2,
    bitrate: 192000,
  })

  return results
}
```

`VideoDecoderConfig` 不设置虚构的 `framerate` 字段。30 fps 由样本实际时间戳保证。

`prefer-hardware` 和 `prefer-software` 都是偏好提示。W3C 允许实现忽略这些提示，因此 `supported:true` 无法独立证明使用了硬件。[WebCodecs 硬件加速规范](https://www.w3.org/TR/webcodecs/#hardware-acceleration)

正式硬件资格需要 Chromium 媒体诊断、编码器实现信息或对应平台的硬件视频引擎活动证据。无法确认时记录 `hardware_unverified`。

---

## 3.3 三秒真实样本

```bash
ffmpeg -v error -i tests/ux/fixtures/canvas-follow-hand-1080p15.mp4 -filter_complex "[0:v]trim=start_frame=48:end_frame=120,setpts=PTS-STARTPTS,fps=30,format=yuv420p[v];[0:a]atrim=start=2:end=5,asetpts=PTS-STARTPTS,aresample=48000[a]" -map "[v]" -map "[a]" -c:v libx264 -profile:v high -level:v 4.0 -preset medium -b:v 6000k -g 30 -keyint_min 30 -sc_threshold 0 -c:a aac -ar 48000 -ac 2 -b:a 192k -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv -movflags +faststart probe-3s.mp4
```

先独立确认：

- 1920×1080。
- 90 帧，30 fps。
- H.264 High Profile，Level 4.0。
- AVC 配置记录确认为 `avc1.640028`。
- AAC-LC，48 kHz，双声道。
- 完整解码零错误。

WebCodecs 不负责 MP4 解封装。第 0 步可利用现成解封装工具或 ffprobe 的 packet 数据准备测试输入，避免自写完整 MP4 parser。

- AVC 长度前缀样本需要 `AVCDecoderConfigurationRecord`。
- AAC 原始访问单元需要 `AudioSpecificConfig`。
- 按解码顺序送入编码块，时间戳采用 PTS，换算为微秒。
- 正确处理 B 帧的 DTS/PTS 差异。

依据为 [W3C AVC 注册规范](https://www.w3.org/TR/webcodecs-avc-codec-registration/) 和 [W3C AAC 注册规范](https://www.w3.org/TR/webcodecs-aac-codec-registration/)。

---

## 3.4 实解与播放对照

每个可用配置预热一轮，正式五轮。每轮使用同一份 90 帧样本。

| 指标 | `<video>` | WebCodecs |
|---|---|---|
| 解码帧数 | 播放质量统计 | `VideoDecoder.output` |
| 实际呈现帧 | `requestVideoFrameCallback` | 统一呈现端的实际提交与呈现记录 |
| 帧间隔 | 实际呈现时间戳 | 同一时钟下的呈现时间戳 |
| 丢帧 | `getVideoPlaybackQuality()` | 缺失、过期丢弃及未呈现帧分别统计 |
| 主线程长任务 | `PerformanceObserver` | 同左 |
| UI 帧间隔 | rAF | rAF |
| 首帧延迟 | 启动至首帧呈现 | 同左 |

WebCodecs 探针必须：

- 限制 `decodeQueueSize`，不能一次无节制塞入全部帧。
- 按 30 fps 时间轴调度呈现。
- 解码后调用 `flush()`。
- 每个 `VideoFrame` 使用完立即 `close()`。
- 区分解码吞吐、呈现、主线程调度三个指标。

不能把 90 帧尽快解完后计算出来的输出回调间隔当成播放帧间隔。

### 33 ms 的数学问题需要显式锁定

30 fps 的理想视频帧间隔为：

```text
1000/30=33.333333… ms
```

严格的 `≤33.000 ms` 会使完全匀速的 30 fps 播放也可能无法通过。

与此同时，仓内 `tests/perf/canvas-scale-bench.mjs:222–229` 的 `frameGapP95` 使用 rAF，反映 UI 合成调度，已有 `timeline-preview-play` 的 33 ms 预算属于该口径。

建议原样保留指定红线，并输出两个独立字段：

```text
frameGapP95         主线程 rAF 间隔，沿用仓库指标
presentedGapP95Ms   实际视频帧呈现间隔
```

另输出 `decodedGapP95Ms`，仅供解码诊断。

本卡不擅自把 33 ms 放宽至 34 ms。若第 5 步要求 33 ms 专门约束实际视频呈现间隔，应按严格值返回结果，不能通过改测 rAF 来获得资格。

---

## 3.5 同码率 H.264 画质对照

输入固定为同一批独立解码得到的 90 帧原始画面。

| 属性 | WebCodecs | libx264 |
|---|---|---|
| 尺寸 | 1920×1080 | 相同 |
| 帧率 | 30 | 相同 |
| Profile / Level | High / 4.0 | 相同 |
| 目标码率 | 6 Mbps | 6 Mbps |
| GOP | 30 | 30 |
| 关键帧 | 0、30、60 | 相同 |
| 参考 | 相同无损帧 | 相同无损帧 |

libx264 使用预先指定的 medium 码率控制方案。两者按实际视频 packet 字节数计算码率，排除 MP4 封装和音频：

```text
R=(8\sum packetBytes) / (3)
```

建议预锁实际码率差：

```text
\frac{|R_{wc}-R_{x264}|}{R_{x264}}≤0.05
```

超出 5% 记为 `bitrate_not_comparable`，不得得出画质相当的结论。

独立解码两份输出，分别相对同一无损参考计算 SSIM：

```text
ΔSSIM =
SSIM(WebCodecs,Reference)
-
SSIM(libx264,Reference)
```

红线：

```text
ΔSSIM≥-0.01
```

仅在编码器静态支持且实际编码成功时计算。静态支持但 `configure`、`encode` 或 `flush` 失败，应记录对应阶段。

---

## 3.6 第 5 步立项前置条件

| 条件 | 必须满足 |
|---|---|
| 设备 | Windows 核显真机 |
| 播放 | `frameGapP95 ≤33 ms` 且不劣于同机 `<video>` |
| 丢帧 | 不高于同机 `<video>`，完整记录 90 帧去向 |
| 主线程 | 不增加长任务，目标为 0 |
| H.264 | 指定格式实际解码、编码成功 |
| AAC | 指定格式实际解码、编码成功 |
| 硬编身份 | 有证据确认 |
| 同码率 | 实际码率差 ≤5% |
| 画质 | `ΔSSIM ≥−0.01` |

只有全部满足时：

```text
eligible_for_separate_step5_proposal = true
```

其余任何情况，包括 `unsupported`、`unverified`、`not_comparable`，均保持现有两套方案的重构方向。

Mac 数据只用于对照，不能替代 Windows 核显资格。

---

# 4. 独立真值与防作弊验收

## 4.1 真值来源

核心要求是验收端能够独立判断什么画面应该出现。

| 事实 | 真值来源 | 被检查输出 |
|---|---|---|
| 项目画幅 | 预先固定的分镜方案、Composition | manifest 和 MP4 实际尺寸 |
| 字幕区间 | 整数帧区间 `[start,end)` | 独立解码后的像素 |
| 取景 | 预锁几何与校准图 | 预览、Agent JPEG、MP4 |
| 音频 | 夹具的已知轨道与输出混音合同 | 独立 probe、PCM 解码 |
| 色彩 | 已知 YUV 码值与转换公式 | 解码后的码值及元数据 |
| 转场 | 独立源帧索引与权重 | 接缝逐帧结果 |
| 文件可用性 | FFmpeg 独立完整解码 | 零报错 |

禁止直接调用产品的画幅选择、字幕判断或取景函数生成期望结果。

`Composition` 是拟引入的统一合成合同。当前指定 HEAD 中尚未发现承担上述全部语义的现成统一实现，设计卡不能将其描述为已经存在。

---

## 4.2 W1-E — 方形首图覆盖分镜画幅

### 固定输入

```json
{
  "storyboard": {
    "id": "plan1",
    "plan": {
      "aspectRatio": "16:9",
      "shots": [
        {
          "index": 1,
          "shotId": "shot-1",
          "shotKind": "image",
          "durationSec": 1
        }
      ]
    }
  },
  "timeline": {
    "fps": 30,
    "playheadFrame": 0,
    "visualClips": []
  },
  "firstAsset": {
    "kind": "image",
    "width": 128,
    "height": 128,
    "format": "png",
    "leftHalf": [255, 0, 0],
    "rightHalf": [0, 255, 0]
  },
  "resolution": "1080p"
}
```

额外条件：

- `previewAspect` 初始为 `undefined`。
- 首图属于对应分镜设计。
- `categoryId='shots'`、`shotIndex=1`。
- 图片真实解码尺寸为 128×128。
- 不调用手动画幅设置接口。
- 不直接构造已经具备正确画幅的导出 manifest。

### HEAD 生产链定位

```text
sendStoryboardToTimeline
  → planStoryboardTimeline
  → adoptStoryboardBatch
  → buildGenerationNodeTimelineClip
  → readImageAspectRatio
  → applyAdoption
  → createWorkbenchAdoptionPorts.commitTimeline
  → matchFirstVisualAspect
  → selectPreviewAspectRatio
  → createTimelineExportManifest
  → buildRenderManifestRequest
  → dimensionsForPreset
  → compileFfmpegFiltergraph
  → buildWebmToMp4Args
  → MP4
```

关键位置：

| 文件 | 作用 |
|---|---|
| `sendStoryboardToTimeline.ts:55–67` | 手动入口 |
| `sendStoryboardToTimeline.ts:84–106` | 批量、Agent 入口 |
| `adoptStoryboardBatch.ts:173–181` | 构造落轴 clip |
| `buildGenerationNodeTimelineClip.ts:29–31` | 写入图片真实比例 |
| `adoptionStorePorts.ts:26–42` | 采纳时选择预览画幅 |
| `previewAspectRatios.ts:40–59` | 空轴首图自动匹配 |
| `renderManifest.ts:34–43` | 将比例换算成输出尺寸 |
| `exportApi.ts:45–61` | 生成实际导出请求 |

### 已完成的红灯实验

我使用指定 HEAD 的生产函数，通过 TypeScript 内存加载逐个核对源码 Git blob，使用真实 PNG、真实 FFmpeg 编码和 ffprobe 解码检查。

| 场景 | 落轴 | 采纳后画幅 | manifest | MP4 | 结果 |
|---|---:|---|---|---|---|
| 自动模式，第 1 次 | 1 | 1:1 auto | 1080×1080 | 1080×1080 | 红 |
| 自动模式，第 2 次 | 1 | 1:1 auto | 1080×1080 | 1080×1080 | 红 |
| 自动模式，第 3 次 | 1 | 1:1 auto | 1080×1080 | 1080×1080 | 红 |
| `arrangeStoryboardToTimeline` | 1 | 1:1 auto | 1080×1080 | 1080×1080 | 红 |
| 手动 16:9 对照 | 1 | 16:9 manual | 1920×1080 | 1920×1080 | 绿 |

以上全部实际解码得到 30 帧 H.264，完整解码无报错。

**证据边界**　使用隔离的内存 Zustand 状态、历史记录适配器、通过真实 PNG 解码取得尺寸的 Image 适配器，以及可通过 pipe 返回的 fragmented MP4 封装。实际调用了生产送轴、采纳、比例选择、manifest、滤镜编译和编码参数构造函数。未运行完整 Electron UI、项目文件落盘和 export job 生命周期。

因此可以确认这一 HEAD 的生产函数链存在稳定红灯（按 Round 21 §2 裁决，W1-E 已从临时补丁剥离，直接由视频重构第 1 步第一片 `Composition` 唯一画幅真源根治，本夹具即第 1 步第一片的预锁红灯门禁）。完整桌面闭环仍需后续验收补齐。

### 重构后的硬断言

```ts
assert.equal(result.placed, 1)
assert.equal(clip.sourceAspectRatio, 1)

assert.equal(composition.aspectRatio, '16:9')
assert.equal(manifest.profile.width, 1920)
assert.equal(manifest.profile.height, 1080)

assert.equal(probedVideo.width, 1920)
assert.equal(probedVideo.height, 1080)
assert.equal(probedVideo.nb_read_frames, '30')
```

还应预锁以下保护对照：

1. 手动选择 9:16 后，方形首图不能改写选择。
2. 分镜方案为 1:1 时，导出的确为 1080×1080。
3. 无明确分镜画幅的旧项目，按已确定的旧项目策略处理。
4. 空轴、已有视觉片段、撤销回空轴、重做、关闭重开全部核验。

当前 `preview.aspect-choice` 概念登记和 `previewAspectOnInsert.test.ts` 本来就明确支持首图自动匹配。这里需要更新画幅决策的适用范围，保留已有显式选择和旧项目保护。

---

## 4.3 正例闭环 — 防止全部拒绝或空输出

建立 `positive-av-preview`：

- 真实 1080p 视频源。
- 选取源 `[48,72)`，共 24 帧。
- 保留音频。
- 16:9、1080p。
- 输出 H.264＋AAC。
- Agent 在同一项目、同一 revision 读取第 0、12、23 帧。

本次已经通过生产滤镜图完成该素材窗口的内存编码：

| 检查 | 实测 |
|---|---:|
| 视频尺寸 | 1920×1080 |
| 解码视频帧 | 24 |
| 视频编码 | H.264 |
| 音频编码 | AAC |
| 解码音频帧 | 45 |
| MP4 字节数 | 286,059 |
| 缩小至 64×36 后灰度均值 | 73.29 |
| 灰度标准差 | 58.45 |
| 完整解码 | 零错误 |

正式正例要求：

```text
16<μ_Y<240,     σ_Y≥15
```

同时独立解码音频，确认有效 PCM 样本存在，并对该已知有声音的真实窗口检查非静音。

Agent 两条入口均需执行：

```text
preview_timeline({frame: 12})

nomi_timeline_read({
  leaseHandle,
  frame: 12
})
```

检查：

- 返回标准 JPEG image block。
- 有效 Base64 且未超限。
- `projectId`、`revision`、`frame` 与请求实际目标一致。
- 解码图片尺寸与 metadata 一致。
- 图像像素和独立参考匹配。
- 文本回执不重复携带 Base64。
- 编辑时间轴后原缓存不能返回。
- 取消或切换项目后旧帧不能发布。

现有 `tests/ux/mcp-lease-project-binding.e2e.mjs:168–189` 已有真实 MCP 读图和图片像素校验的可复用骨架，应扩展它覆盖彩色媒体、取景和字幕边界。

本次未运行真实 Agent 和 MCP 双入口，不能将前述 MP4 正例等同于完整正例闭环。

---

## 4.4 反例 A — 字幕额外出现一帧

### 预锁夹具

| 属性 | 值 |
|---|---|
| 分辨率 | 1920×1080 |
| 帧率 | 30 fps |
| 总帧数 | 30 |
| 背景 | RGB `(0,0,0)` |
| 字幕图层 | 全画幅 RGBA PNG |
| 不透明白盒 | `[480,1440) × [800,960)` |
| 白盒颜色 | RGBA `(255,255,255,255)` |
| 其余区域 | alpha=0 |
| 字幕区间 | `[10,20)` |
| 检测 ROI | `[540,1380) × [830,930)` |
| ROI 像素数 | 84,000 |

使用白盒作为确定性字幕 alpha 覆盖掩码，隔离字体、抗锯齿、系统字体版本差异。另设真实文字字幕的端到端补充用例。

### 数学判据

令独立解码后 ROI 像素为 `P_i=(R_i,G_i,B_i)`。

相对于黑色背景的平均绝对误差：

```text
MAE_0=(1) / (3N)Σ(i=1..N) (R_i+G_i+B_i)
```

亮色像素比例：

```text
Q_W=(1) / (N)Σ(i=1..N) 1[\min(R_i,G_i,B_i)≥200]
```

预锁阈值：

| 预期 | MAE₀ | 亮色比例 |
|---|---:|---:|
| 有字幕 | ≥220 | ≥0.98 |
| 无字幕 | ≤12 | ≤0.02 |
| 中间区域 | 失败 | 失败 |

帧判定：

| 帧 | 期望 |
|---:|---|
| 9 | 无 |
| 10 | 有 |
| 19 | 有 |
| 20 | 无 |
| 21 | 无 |

正式验收遍历全部 30 帧，令：

```text
S={f |  Q_W(f)≥0.98}
```

必须：

```text
S={10,11,…,19}
```

### 源码风险

`electron/export/ffmpegTextOverlayGraph.ts:74` 使用：

```text
between(t,0.333333,0.666667)
```

第 20 帧的理想时间为：

```text
t_{20}=20/30=0.6666666667
```

因此按表达式直接计算：

```text
0.333333≤ t_{20}≤0.666667
```

表达式为真。

但这只是表达式层面的推导。真实 overlay 还经过 FFmpeg framesync，静帧默认 25 fps、主视频 30 fps、输入时间基和调度顺序都会影响最终启用行为。HEAD 的 `ffmpegGraphPrimitives.ts:32–65` 已专门记录这种端点风险。

### 本次真实编码、解码结果

| 滤镜条件 | f=19 MAE₀ | f=20 MAE₀ | f=20 亮色比例 | 判定 |
|---|---:|---:|---:|---|
| HEAD 原始图，FFmpeg 4.4 | 253 | 0 | 0 | 绿 |
| 两路统一 30 fps，保持 `between` | 253 | 253 | 1 | 红 |
| 两路统一 30 fps，采用精确半开时间条件 | 253 | 0 | 0 | 绿 |
| 原图右边界变异至 0.70 秒 | 253 | 253 | 1 | 红 |

受控闭区间和半开区间均已重复三次，结果一致。

分离裕度：

- 合法无字幕 MAE₀ 为 0，距离阈值 12。
- 错误多一帧 MAE₀ 为 253，超过无字幕上限 241。
- 合法与变异的亮色比例相差整整 1.0。

### 变异注入合同

固定两类变异：

**A1 — 直接模拟多一帧**

```text
[10,20) → [10,21)
```

保持其他图结构和输入不变，必须在 f=20 撞红。

**A2 — 闭区间语义变异**

在已统一帧率和时间基的参考合成链上：

```text
gte(t,10/30)*lt(t,20/30)
```

替换为：

```text
between(t,0.333333,0.666667)
```

必须在 f=20 撞红。

建议后续生产方案尽可能通过整数帧裁切和图分段实现可见窗口，避免多输入 overlay 的浮点边界依赖。直接把 `t` 改成 `n` 也需要实测，本次在原始异帧率图上单纯改为 `n` 已出现异常启用帧。

**验收报告必须区分原始 HEAD 是否复现、变异是否被抓住、修复后是否满足独立真值三件事。**

---

## 4.5 反例 B — 取景提前裁剪

### 固定校准图

尺寸 1920×1080，整高三色带：

```text
x ∈ [0,420)       RGB(255,0,0)
x ∈ [420,1500)    RGB(0,255,0)
x ∈ [1500,1920)   RGB(0,0,255)
```

目标 Composition：

```json
{
  "width": 1080,
  "height": 1080,
  "background": [255, 255, 255],
  "framing": {
    "fit": "cover",
    "scale": 1,
    "offsetX": 0.25,
    "offsetY": 0
  }
}
```

检测 ROI：

```text
x∈[40,230),    y∈[300,780)
```

```text
N=190×480=91200
```

### 独立几何推导

正确的 cover 系数：

```text
k=\max(1080/1920,1080/1080)=1
```

媒体矩形：

```text
W'=1920,    H'=1080
```

```text
x=(1080-1920)/2+0.25×1080=-150
```

```text
y=0
```

ROI 映射到源图：

```text
x_{src}=x_{dst}+150
```

于是：

```text
[40,230)arrow[190,380)
```

整块 ROI 完全处于红带内部。

### 正确与错误的图像位置

```text
正确顺序

源图       | RED |       GREEN       | BLUE |
平移后          ┌────1080 输出────┐
输出       | RED 270px | GREEN 810px |
探针         █████
             红色


先裁后移

cover 裁剪      |       GREEN       |
向右 270 px    | WHITE |    GREEN    |
探针             █████
                 白色
```

`src/workbench/preview/previewMediaFraming.ts:15–24` 将 `object-cover` 与元素级 `translate` 组合。`TimelinePreview.tsx:474–506` 的媒体元素宽高直接占满舞台。

CSS 规范明确限定替换元素的内容裁剪在其内容盒内，而 transform 发生在元素完成尺寸和定位之后。[CSS Images 3](https://www.w3.org/TR/css-images-3/#the-object-fit) · [CSS Transforms 1](https://www.w3.org/TR/css-transforms-1/)

相比之下：

- `clipFraming.ts:63–81` 算出完整媒体矩形。
- `ffmpegFiltergraph.ts:91–107` 使用完整媒体缩放后的位置表达式。

本次实际执行 `computeFramedRect` 得到：

```json
{
  "x": -150,
  "y": 0,
  "width": 1920,
  "height": 1080
}
```

实际执行 `framingToMediaStyle` 得到：

```text
translate(270px, 0px) scale(1)
```

### 量化公式

红色参考 MAE：

```text
MAE_R=(1) / (3N)
Σ(i=1..N) (|R_i-255|+|G_i|+|B_i|)
```

红通道优势度：

```text
D_R=(1) / (N)
Σ(i=1..N) (R_i-\max(G_i,B_i))
```

红色像素占比：

```text
Q_R=(1) / (N)Σ(i=1..N) 1[R_i≥200 ∧  G_i≤50 ∧  B_i≤50]
```

**预锁通过条件，全部同时满足：**

```text
mean(R)≥230,   mean(G)≤25,   mean(B)≤25
```

```text
MAE_R≤20
```

```text
D_R≥180
```

```text
Q_R≥0.98
```

### 本次真实 MP4 像素结果

取 f=0、15、29，三帧结果完全一致。

| 量具 | 正确生产滤镜 | 提前裁剪变异 | 预锁线 |
|---|---:|---:|---:|
| 平均 RGB | `(252,0,0)` | `(253,253,253)` | 红色 |
| 红色 MAE | 1.00 | 169.33 | ≤20 |
| 红通道优势度 | 252 | 0 | ≥180 |
| 红色像素占比 | 1.00 | 0.00 | ≥0.98 |
| 判定 | 绿 | 红 | — |

错误样本的 MAE 超过通过上限约 149，红通道优势度相差 252。该反例拥有足够大的编码误差容忍空间。

### 变异注入方式

保持输入、目标画幅、偏移、编码参数和探针不变，仅在媒体缩放后、平移前插入：

```text
crop=1080:1080:420:0
```

这会提前消除两侧可通过平移重新进入画面的源像素，模拟当前 DOM 取景顺序的风险。

正式验收至少覆盖：

- 主预览普通图片。
- 主预览普通视频。
- 转场图层。
- `TimelineMiniPreview`。
- Agent JPEG。
- MP4。

对于 768×768 Agent JPEG，将 ROI 按输出尺寸同比例投影，并向内取整，避免边界采样误差。

本次实测确认了正确生产导出图与提前裁剪变异的像素差异。真实 Chromium DOM 截图尚未执行，应在后续验收中直接截取舞台画面。

---

# 5. 设计卡 ★0 / ★2 / ★3 / ★7

## ★0　先查别人

| 权威出处 | 核心事实 | 改变或确认的决定 |
|---|---|---|
| [FFmpeg 6.1.1 vf_xfade.c 源码](https://github.com/FFmpeg/FFmpeg/blob/n6.1.1/libavfilter/vf_xfade.c) | 这是目标版本实际执行的转场实现，可核对支持像素格式、时间基和混合权重 | **改变**原先可能直接使用 YUV420 的方案，仅接缝窗升至 YUV444，参考权重用 `j/24` |
| [FFmpeg Filters 官方文档](https://ffmpeg.org/ffmpeg-filters.html#xfade) | `xfade` 双输入需匹配分辨率、格式、帧率和时间基，`acrossfade` 会重叠音频 | **确认**统一时间基、补足素材余量、独立验证总帧数及音频采样数 |
| [FFmpeg SSIM](https://ffmpeg.org/ffmpeg-filters.html#ssim) 与 [PSNR](https://ffmpeg.org/ffmpeg-filters.html#psnr) | 支持逐帧双输入质量统计 | **改变**整片平均评测，改为六个固定窗口和最差帧验收 |
| [FFmpeg accurate seek](https://ffmpeg.org/ffmpeg.html#Main-options) | 转码默认支持输入端精确寻道 | **改变**将两段寻道视为唯一方案的假设，引入 A5 单次寻道对照 |
| [W3C WebCodecs](https://www.w3.org/TR/webcodecs/#hardware-acceleration) | 硬件偏好允许被实现忽略 | **确认**静态支持、实际编码与硬件身份分别取证 |
| [W3C CSS Images](https://www.w3.org/TR/css-images-3/#the-object-fit) | 替换元素的内容受内容盒裁剪 | **改变**将对象适配和元素平移视为与完整媒体几何天然等价的判断 |
| [Electron BrowserWindow](https://www.electronjs.org/docs/latest/api/browser-window#page-visibility) | 隐藏窗口、节流和页面可见性影响调度 | **确认**使用隔离窗口并记录实际呈现回调和节流状态 |

第一条优先采用目标版本源码，因为它直接决定这次转场的实际像素运算、时基以及编译参数能否运行，证据强于基于其他版本的示例。

**能力不可用时的出口**　量具报告准确缺项、终止当前实验，允许指定正确版本后重新执行。第 0 步不新增产品侧阻挡，也不改变用户现有导出能力。

---

## ★2　唯一主人与门表

我使用 HEAD 的 `scripts/door-map.mjs` 扫描相关符号，共得到 35 条去重后的生产引用入口。以下是与此次重构直接关联的部分。

| 概念 | HEAD 登记或实际主人 | 必须覆盖的消费者 |
|---|---|---|
| 画幅选择 | `preview.aspect-choice`，`previewAspectRatios.ts` | 采纳桥、workbenchStore、撤销重做、主预览、检查器、顶部导出、Agent 导出和读帧 |
| 时间轴内容版本 | `timeline.content-revision`，`timelineKernel.ts` | 缓存、读帧、Agent、项目切换、旧结果拒绝 |
| 暂停帧采样 | `export.timeline-frame-sampling`，`timelineWebmExport.ts#seekFrame` | Canvas 读帧与 WebM 导出 |
| 预览媒体时钟 | `preview.media-clock-sync`，`previewMediaSync.ts` | 主预览、转场、迷你预览、播放同步 |
| 导出素材探测 | `export.asset-probe`，`exportAssetProbe.ts` | 资产元信息、音频存在性、导出计划 |
| FFmpeg 编译 | `ffmpegFiltergraph.ts#compileFfmpegFiltergraph` | `exportJobs.ts` |
| 字幕滤镜 | `ffmpegTextOverlayGraph.ts#buildTextOverlayGraph` | 主滤镜编译器 |
| 当前取景 | `clipFraming.ts` 数值计算、DOM 表现、FFmpeg 表达式 | 主预览、转场、迷你预览、Agent 和导出 |
| 性能登记 | `delivery.perf-scenarios` | 场景登记、统一驱动、PR 证据校验 |

### 需要特别纳入的遗漏入口

- `TimelinePanel.tsx:147` 通过 `arrangeStoryboardToTimeline` 进行批量拼片。
- `capabilityApplyHandler.ts` 有独立的 Agent 导出和读帧入口。
- `TimelineTransitionLayer.tsx:161–188` 当前会固定前一片段的末帧参与转场。
- `TimelineMiniPreview.tsx:106–121` 当前使用固定的 `aspect-video` 和 `object-contain`，不能假定它已消费完整取景几何。
- `renderManifest.ts` 与 `previewAspectRatios.ts` 各有一份画幅尺寸规则。
- `ffmpegFiltergraph.ts:60–83` 另有一份 framing 结构、默认值和清洗逻辑。

这些都属于后续统一合成合同需要收敛的实际分叉点。

### 第 0 步工具归属

建议目录结构如下，均为拟议文件，本次没有创建。

```text
tests/perf/
  video-experience-bench.mjs
  video-experience/
    capabilities.mjs
    fixtures.mjs
    exportM1.mjs
    frameM2.mjs
    webcodecsM3.mjs
    independentOracle.mjs
    evidenceSchema.mjs

tests/ux/
  video-experience-acceptance.e2e.mjs
```

边界要求：

- 性能量具负责准备输入、调用生产能力、计时和输出证据。
- 独立 oracle 只由测试消费。
- M1 prototype 仅存在于实验目录。
- 后续生产编译器落实后，量具改为直接调用生产编译器，删除对应实验实现。
- 禁止把原型目录引入 `src/` 或 `electron/` 产品模块。

### framework-boundaries 核查

当前 `docs/engineering/framework-boundaries.json` 登记的范围包括：

```text
electron/localSpeech/
electron/shared/localSpeech/
electron/agentLane/
electron/shared/agentLane/
electron/capabilityCore/
src/workbench/generationCanvas/
src/workbench/ai/v4/
src/workbench/ai/resident/
src/workbench/common/
src/workbench/promptLibrary/
```

以及部分更细的 React Flow / components 范围。

**第 0 步仅增加 `tests/perf/`、`tests/ux/` 量具和场景登记，不命中这些核心依赖区。**

后续若实际修改 generationCanvas、agentLane 或 capabilityCore 中的生产入口，则需要重新按命中的 framework scope 完成上游版本、官方文档和同类实现核查。

---

## ★3　源头无错

建议将后续的合成语义固化为一份不可变的、经过校验的 Composition 快照。

```ts
type FrameRange = Readonly<{
  startFrame: number
  endFrame: number
}>

type VideoComposition = Readonly<{
  revision: string

  canvas: Readonly<{
    width: number
    height: number
    fps: number
    background: string
  }>

  durationFrames: number
  visualSegments: readonly VisualSegment[]
  transitions: readonly TransitionWindow[]
  textLayers: readonly TextLayer[]
  audioTracks: readonly AudioTrack[]
}>
```

由唯一构造入口保证：

1. 画幅在构造阶段已解析，导出与 Agent 不再各自猜比例。
2. 所有时间区间使用整数帧、半开边界。
3. 取景使用完整媒体矩形，最终由画幅裁切。
4. 接缝在构造时明确每侧可用真实余量和缺失帧数。
5. 字幕可见性由同一帧区间决定。
6. 导出整个区间和读单帧只是编译范围不同。
7. 读帧结果必须对应发起请求时的项目、内容版本和播放素材版本。
8. 缺少有效输入时，不得生成占位空图冒充成功。

转场余量建议采用有区分的类型：

```ts
type Handle =
  | {
      kind: 'realHandle'
      sourceRange: FrameRange
    }
  | {
      kind: 'clone'
      sourceRange: FrameRange
      edge: 'start' | 'end'
      missingFrames: number
    }
```

画幅决策建议预锁优先级：

```text
明确的项目手动选择
  → 已建立的 Composition 画幅
  → 当前明确采纳的分镜整片画幅
  → 满足旧项目规则时的首次素材自动匹配
  → 默认 16:9
```

旧项目中已经存在的明确画幅不应由分镜采纳或重新探测随意改写。具体迁移规则需与第一步的真实旧项目样本一起验证。

针对 W1-E，最早应拦截的位置是采纳提交时的画幅决策。当前 `matchFirstVisualAspect` 只接收前后时间轴和现有 previewAspect，无法直接知道本次显式采纳的分镜整片画幅。

后续应从这处输入合同收敛，避免在 MP4 导出最后一步另补一个横屏判断。

---

## ★7　性能场景与驱动接入

### 当前仓库已经具备的能力

`tests/perf/node-json-bench.mjs` 和 `scripts/perf-scenarios-drivers.mjs:65–112` 已提供通用 Node 子进程适配：

```text
--instrument <script> --runs <N> --out <file> -- <args>
```

现有合同要求：

- `runs` 与调用方请求一致。
- `noisy` 必须显式为 `false`。
- `failure` 不得存在。
- 每个 metric 必须有且仅有 `runs` 个数值。
- 所有样本必须有限、非负。
- 通用适配器超时为 30 分钟。
- 只有 `metrics[0]` 作为主预算指标。

因此无需另建性能框架。

### 场景登记建议

| 场景 ID | 主指标 | 预算 | 用途 |
|---|---|---:|---|
| `timeline-frame-readback` | response | 100 / 150 ms | 保留原小素材合同 |
| `video-export-60s-3trans-mac` | response | 30,000 ms | M1 Mac |
| `video-export-60s-3trans-win` | response | 120,000 ms | M1 Windows |
| `timeline-frame-ffmpeg-direct` | response | p95 <500 ms | M2-A |
| `timeline-frame-ffmpeg-caption` | response | p95 <500 ms | M2-B |
| `timeline-frame-ffmpeg-seam` | response | p95 <500 ms | M2-C |
| `timeline-preview-play` | frameGapP95 | 33 ms | 保留现有播放基线 |
| `timeline-scrub` | frameGapP95 | 33 ms | 保留现有拖动基线 |
| `video-webcodecs-probe` | 独立条件回执 | 不设产品合并预算 | M3 |

当前已经存在的 Windows 历史基线：

| 场景 | median | p95 | 样本数 |
|---|---:|---:|---:|
| `timeline-preview-play` | 13.3 ms | 16.8 ms | 5 |
| `timeline-scrub` | 18.3 ms | 25.1 ms | 5 |

这些来自历史 `i9-13900H / 64GB` 登记数据，不能直接代替 #1920 当前指定核显设备的新测量。

### 登记示例

```json
{
  "id": "timeline-frame-ffmpeg-caption",
  "feature": "1080p 时间轴取景及全画幅字幕单帧 JPEG 读回",
  "script": "tests/perf/node-json-bench.mjs",
  "args": [
    "--instrument",
    "tests/perf/video-experience-bench.mjs",
    "--",
    "--measurement",
    "M2-B"
  ],
  "scale": "1080p24/30，60 秒，10 个定位点，包含非关键帧和片尾",
  "metrics": ["response"],
  "budget": 500,
  "budgetStatistic": "p95",
  "budgetStatus": "proposed",
  "budgetBasis": "真实媒体独立进程解码、字幕构图及 JPEG 返回的 Agent 交互上限",
  "measurement": {
    "state": "pending",
    "reason": "等待统一 FFmpeg 6.1.1 后的双端真实测量"
  }
}
```

注意现有 `judge` 按 `>` 判断超预算，因此业务合同中的严格 `<500 ms` 需要在量具内部额外断言，不能依赖登记表自动排除恰好 500 ms。

同理，M1 每轮都必须满足硬上限，不能只靠跨轮中位数。

### 统计方法

沿用 `scripts/perf-scenarios-lib.mjs:279–288` 的线性插值分位数：

```text
h=(n-1)q
```

```text
Q_q=x_{⌊ h⌋}
+(h-⌊ h⌋)
(x_{⌈ h⌉}-x_{⌊ h⌋})
```

保留高精度原始样本，判定前不进行四舍五入。展示时再按现有量具格式保留一位小数。

M2 每轮 10 点、五轮合计 50 点：

- 完整 50 点数据放入 `evidence.samples`。
- 驱动层每轮返回一次固定定义的统计量。
- 若门岗要直接判 50 个请求的总体 p95，应将 50 次请求明确登记为 50 个 samples，避免把五个轮内 p95 再误算成总体 p95。
- 最差场景、Base64、像素、音频和帧数作为独立硬断言。

### 双端调用形式

量具实现后，Mac 与 Windows 均使用相同的 Node 调用合同：

```bash
node tests/perf/video-experience-bench.mjs --measurement M1 --variant baseline-blend --runs 5 --out m1-baseline.json
```

```bash
node tests/perf/video-experience-bench.mjs --measurement M1 --variant proto-xfade-veryfast --runs 5 --out m1-proto.json
```

```bash
node tests/perf/video-experience-bench.mjs --measurement M2-B --runs 5 --out m2-caption.json
```

```bash
node tests/perf/video-experience-bench.mjs --measurement M3 --runs 5 --out m3-webcodecs.json
```

纳入正式性能登记后：

```bash
pnpm run perf:scenarios -- --id timeline-frame-ffmpeg-caption --runs 5
```

M1 的 Mac 和 Windows 场景需要由对应设备显式选择。不能在另一平台执行后产生伪造的通过记录。

以上为拟接入命令，本次只读审计没有创建这些脚本和输出文件。

---

# 第 0 步最终冻结清单

| 编号 | 预锁项目 | 失败条件 |
|---|---|---|
| G0 | 指定 HEAD、夹具 SHA-256、测量版本 | 任一身份不符 |
| G1 | FFmpeg 6.1.1＋真实 `xfade` | 缺失、版本错、初始化失败 |
| G2 | 60 秒、1440 帧、3 转场、2 硬切 | 时间或帧数错误 |
| G3 | realHandle 与 clone | 两种接缝有任一种未真实覆盖 |
| G4 | 六个独立画质窗 | 任一窗口或最差帧不达标 |
| G5 | BT.709 / TV 与全范围色带 | 缺标签或 ROI 码值错误 |
| G6 | Windows 核显 ≤120 秒，Mac ≤30 秒 | 任一必测平台不达标 |
| G7 | M2 的 A/B/C 实际读取 | 错帧、超限、过期或最差交互延迟超标 |
| G8 | W1-E | 明确的 16:9 分镜被方图覆盖 |
| G9 | 字幕 `[10,20)` | f19 缺失、f20 出现、变异未被抓住 |
| G10 | 取景三色带 | 红色 ROI 任一阈值失败 |
| G11 | 真 MP4＋Agent＋MCP 正例 | 拒绝、空帧、缺声音、错误回执 |
| G12 | WebCodecs 第 5 步资格 | 任一条件未满足则不取得资格 |

**最终建议：第 0 步先冻结上述素材、帧索引、ROI、统计方法和判定预算，再开展统一 6.1.1 的双端测量。**

已经有充分证据将 W1-E 和取景顺序纳入重构验收。字幕边界需要保留真实生产图与受控变异两组证据。M2 已有支持优先优化寻道参数的探索性数据。M1 双端速度、M2 完整合成延迟和 M3 硬件资格仍须实测，当前不提前判绿。