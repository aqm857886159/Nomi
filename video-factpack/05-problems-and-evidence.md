# 05 · 问题清单与多维证据（脱敏版）

- **基线提交（HEAD）**：`4ba46d4430dedd40bd2470f52c8f6540f11cd138`（短号 `4ba46d443`，提交时间 `2026-12-14T00:54:51+08:00`，隔离只读 `origin/main`）
- **脱敏声明**：本文严格遵守公开分支规范——零本机路径、零外部私仓名、零用户反馈原话；用户反馈条目仅保留归档编号、状态、关联 PR/合同路径与一句话客观概括。

---

## 一、PR `#1920`（Windows 体验审计取证板 W1）中与视频 / 预览 / 时间轴 / 导出有关的条目

> 证据来源：PR `#1920`（Win11 26200、3200×2000 @ 200% 缩放、RTX 4060 + Iris Xe、64 GB，评论 #2–#7，`audit-board/windows/W1/`，2026-12-13）。

| 编号 | 分类 | 客观现象与证据 | 状态（截至 `HEAD@4ba46d443`） |
|---|---|---|---|
| **W1-E** | 预览 / 导出画幅不一致 | 分镜页整片画幅设为 `16:9`，导入首段素材进入时间轴后，预览与导出面板显示 `Canvas ratio 1:1`，最终导出 MP4 实测为 `1080×1080` 方图；中英文界面均复现。直接原因是分镜画幅组件未同步写入 `workbenchStore.previewAspect`，插入首片段时被 `matchFirstVisualAspect` 按测试桩 `16×16` PNG 的 `1:1` 比例覆写。 | **未修（已在派工队列中）** |
| **W1-D** | 画布 → 时间轴入口 | 编组浮条「进时间轴」在编组含未出图节点时直接 `disabled` 且无任何禁用原因提示（同组「生成整组」「生成全部」仍可点），点击无反馈超时 15s；只能绕道单选图片节点走单卡浮条。 | **未修（已登记）** |
| **W1-FFmpeg 版本分叉** | 导出 / 媒体解码基线 | Windows 实机随包 `@ffmpeg-installer/win32-x64@4.1.0` 输出首行为 `ffmpeg version N-92722-gf22fcd4483 (2018)`（4.1 构建，缺少 FFmpeg 4.3 引入的原生 `xfade` 滤镜，且 `movenc` 与 macOS 4.4 存在差异）；macOS 随包为 4.4。 | **在途小 PR 收窄为「全端统一 FFmpeg 6.1.1」，尚未合入 `main`** |
| **W1-解码取证（已结案）** | 视频/图像结果解码 | 首轮（旧构建产物）在 Windows 复现 `decode_failed`；重建后连续 7 次出图全部通过，且用产品原命令（`-protocol_whitelist file,pipe,data` + `-frames:v 1 -f framehash`）直跑 83B 16×16 PNG 及正反斜杠路径均退出码 0，已结案为旧产物引起。 | **已结案（非 16×16 下限问题）** |
| **W1-正向基线（别改坏）** | 端到端闭环 | 「出图 → 加入时间轴 → 预览 → 导出 MP4」整条基础闭环在 Windows 中英文双轨均可产出可播 MP4（`1080×1080 / 30fps / 1.00s / h264`，本机 ffmpeg 解码退出码 0）。 | **已验证（回归基线）** |

> 注：W1 其余项中，W1-A（仅英文画布失败卡「Technical details」挤入溢出菜单失联）、W1-B（`provider_task_failed` 缺人话原因）、W1-C（首次出图主进程冻结 `4075ms` + 无生成中信号）、W1-F（隐私卡实测位于空态流内不挡输入）均主要属于画布/生成/壳层体验，不直接改动时间轴/导出管线。

---

## 二、用户反馈与逃逸账本（预览 / 时间轴 / 导出 / 视频处理 · 仅编号与一句话概括）

> 数据真源：`tests/ux/full-walk/escapeLedger/*.json`（全仓共 195 条）及对应 `docs/fixes/*.root-cause.json`、`docs/engineering/direction-checks/*`。下方仅列出直接涉及预览、时间轴、导出、视频导入/拉片/剪辑节点的条目（严格零原话）。

| 编号 / 归档号 | 状态 | 修复 PR | 一句话客观概括 | 关联合同 / 复盘 |
|---|---|---|---|---|
| `USER-20261213-preview-igpu-stutter` | `fixed` | `#1913` | 核显设备连续播放预览视频时，0.3s 漂移硬寻道与稳态逐帧重渲造成周期性卡顿及 CPU 尖峰。 | `docs/fixes/2026-12-13-preview-igpu-stutter.root-cause.json` |
| `FB-20261009-clip-gesture-ownership` | `fixed` | `#1145` | 剪辑节点与时间轴在播放头重叠、未选中拖动、缩放手柄对齐及手势中断场景下拖动失灵或卡死。 | `docs/fixes/2026-10-09-clip-gesture-ownership.root-cause.json` |
| `FB-20261009-clip-drop-zoom` | `fixed` | `#1149` | 画布节点或素材库拖入剪辑节点无响应，缩小画布后窄片段难命中且拖到轴边缘不自动滚动，取景拖动被打断后状态异常。 | `docs/fixes/2026-10-09-clip-drop-zoom.root-cause.json` |
| `FB-20261012-node-timeline-notch` | `reviewed` | — | 图片/视频节点悬停中部时间轴入口交互异常，后按产品决策废弃该入口并迁移至节点工具栏「加入时间轴」按钮。 | `docs/fixes/2026-10-12-node-timeline-toolbar.root-cause.json` |
| `REAL-20261011-02` | `fixed` | `#1188` | 删除绑定视频节点的分镜行并撤销后，画布节点恢复但时间轴上被级联摘除的片段未随撤销恢复。 | `docs/fixes/2026-10-11-node-delete-undo-timeline-clips.root-cause.json` |
| `REAL-20261012-02` | `fixed` | `#1199` | 剪辑节点时间轴选中片段时，两侧 16px 拖拽手柄遮挡片段标签首字符。 | `docs/fixes/2026-10-12-clip-label-under-handle.root-cause.json` |
| `USER-20261026-import-transcode` | `fixed` | `#1347` | 本地非直播视频导入同步转码期间无真实进度且占满 CPU，应用退出后可能遗留孤儿 FFmpeg 进程。 | `docs/fixes/2026-10-27-import-transcode-hogs-and-orphans.root-cause.json` |
| `USER-20261011-deconstruct-vision-leg` | `fixed` | `#1171` | 视频拉片拆解表的视觉画面分析分支失败且缺失读图模型选择入口。 | `docs/fixes/2026-10-11-deconstruct-vision-leg.root-cause.json` |
| `AUD-20261027-deconstruct-cancel` | `fixed` | `#1353` | 分镜表视频拆解点击取消后界面显示已取消，但主进程抽帧、音轨提取与读图调用仍在后台跑完并扣费。 | `docs/fixes/2026-10-27-deconstruct-cancel.root-cause.json` |
| `USER-20261016-video-result-not-retrieved` | `fixed` | `#1222` | 中转渠道视频任务在上游完成结算后未能自动拉回画布，手动重新拉取后无错误原因说明。 | `docs/fixes/2026-10-16-relay-video-result-retrieval.root-cause.json` |
| `USER-20261030-relay-video-protocol` | `fixed` | `#1392` | 自定义中转视频返回字节流或无文件 multipart 时无法正确解码与取回成品。 | `docs/fixes/2026-10-30-relay-video-protocol.root-cause.json` |
| `FB-NF-1113-0001-media-timeout` | `fixed` | `#1673` | 媒体拉取与 Agent 通道超时边界未分层，引发媒体任务超时中断。 | `docs/fixes/2026-11-24-fc-media-and-lane-timeout-hierarchy.root-cause.json` |
| `USER-20261107-window-half-screen` | `fixed` | `#1520` | 半屏窄窗下工作台与预览区侧栏宽度写回机制导致主舞台被过度挤压。 | `docs/fixes/2026-11-08-assistant-width-writeback.root-cause.json` |
| `USER-20261113-main-thread-sync-wait` | `reviewed` | — | 主进程文件写入与锁竞争存在同步阻塞等待；目前仅导出收尾改名已异步化，其余保存与记账热路径同步等待仍为存量债。 | `docs/engineering/direction-checks/2026-11-13-main-thread-sync-wait.md` |
| `DIR-CHK-20261121-timeline-music-upload` | `fixed` | `06273533a` | 时间轴「+ 配乐 → 上传本地文件」传入空回调，选完音频文件后不落轨且无任何反馈。 | `docs/engineering/direction-checks/2026-11-21-timeline-music-upload.md` |
| `RC-20261024-export-probe-silent-audio` | `fixed` | — | `ffprobe` 探测失败被静默吞成「无音轨」，导致损坏素材或缺失 `ffprobe` 时仍产出无声 MP4 并报成功（现已收口为 `exportAssetProbe.ts` 硬失败）。 | `docs/fixes/2026-10-24-export-probe-failure-silent-audio.root-cause.json` |
| `RC-20261212-autosave-playhead-perf` | `fixed` | `#1890` | 60fps 播放头更新无条件替换整条 `timeline` 引用并放大自动保存序列化开销，现已隔离标量 `timelinePlayheadFrame`。 | `docs/fixes/2026-12-12-autosave-playhead-perf.root-cause.json` |
| `RC-20261212-timeline-frame-sampling` | `fixed` | `#1893` | 预览读帧与 WebM 导出在 30/60fps 及转场端点采样不一致，现已收口共用 `seekFrame` 且删除相邻帧跳过捷径。 | `docs/fixes/2026-12-12-timeline-frame-sampling.root-cause.json` |

> **未结清的结构性信号**：逃逸账本中的 `PLAN-S2-07`（`status: candidate`，真实任务性能问题未被测试提前捕获）与 `USER-20261113-main-thread-sync-wait`（`status: reviewed`）均仍开放；近期新增的核显预览卡顿（`USER-20261213-preview-igpu-stutter`）与 Windows 导出画幅错位（W1-E）均是在用户/真机阶段才暴露。

---

## 三、夜跑（Nightly Walkthroughs）在预览 / 时间轴 / 导出 / 视频模块的红灯与波动

> 数据真源：Issue `#1121` 最新夜跑 `run 49009758797`（`SHA cf94b684f`，`2026-12-12T20:15:08Z`，完整性 `complete`：总计 `439` 条，绿 `404`、红 `29`、跳过 `6`、缺失 `0`）。

### 3.1 最新夜跑中与视频 / 时间轴 / 预览 / 导出直接相关的红灯（8 / 70）

在全仓匹配视频、预览、时间轴、导出、剪辑节点、拆解与 3D 导演台的 **70 条**夜跑走查中，**8 条当前为红灯**（其中主编辑/视频处理侧 **5 条**，3D 导演台独立时间轴/资产侧 **3 条**）：

| 走查脚本 | 所属域 | 退出码 / 耗时 | 首次变红时间（SHA） | 上次绿 | `cf94b684f..HEAD` 动向 |
|---|---|---:|---|---|---|
| `tests/ux/clip-gesture-ownership.walk.mjs` | **时间轴 / 剪辑节点手势** | `1` / `88s` | `2026-11-16`（`620403e92`） | **从未绿过** | 未修复（仍在红） |
| `tests/ux/shot-cuts.walk.mjs` | **视频拉片切点检测** | `1` / `37s` | 首次即红 | **从未绿过** | 未修复（仍在红） |
| `tests/ux/shot-table-vision-leg.walk.mjs` | **视频拆解视觉分析** | `1` / `15s` | `2026-12-09`（`24a349895`） | `2026-12-08` | 未修复（仍在红） |
| `tests/ux/video-depth-real-task.walk.mjs` | **视频深度派生** | `1` / `72s` | 首次即红 | **从未绿过** | **PR `#1929`（`29d398a2`）已合入 `HEAD`，待下次夜跑验证** |
| `tests/ux/canvas-frame.walk.mjs` | **画布视频节点创建** | `1` / `12s` | `2026-12-10`（`203a656f9`） | `2026-12-09` | 未修复（仍在红） |
| `tests/ux/director-assets.walk.mjs` | 3D 导演台（独立于主时间轴） | `1` / `80s` | `2026-11-21`（`c07a31df3`） | `2026-11-11` | 未修复 |
| `tests/ux/director-j5-splat-valley.walk.mjs` | 3D 导演台（独立于主时间轴） | `1` / `100s` | `2026-12-05`（`bad1f4439`） | `2026-12-04` | **PR `#1929`（`29d398a2`）已合入 `HEAD`，待下次夜跑验证** |
| `tests/ux/director-layer-in-page.walk.mjs` | 3D 导演台（独立于主时间轴） | `1` / `494s` | `2026-11-25`（`8ac07cffb`） | `2026-11-24` | 未修复 |

### 3.2 主工作台预览 / 时间轴 / 导出走查的通过情况与高频波动项

- **当前为绿但历史上多次变红（高波动风险）**：
  - `tests/ux/agent-video-landing-paid.rehearsal.walk.mjs`（历史 5 次红灯周期，最近解决 `2026-12-11`）
  - `tests/ux/node-timeline-toolbar.walk.mjs`（历史 4 次红灯周期，最近解决 `2026-12-05`）
  - `tests/ux/video-clip-reopen.walk.mjs`（历史 3 次红灯周期，最近解决 `2026-12-06`）
  - `tests/ux/audio-reference-connect.walk.mjs`（历史 3 次红灯周期，最近解决 `2026-12-12`）
  - `tests/ux/clip-node-editing.walk.mjs`、`tests/ux/shot-table-node.walk.mjs`、`tests/ux/video-mode-revert.walk.mjs`（各 2 次红灯周期）
  - `tests/ux/director-j6-outputs.walk.mjs`（历史 7 次红灯周期，12-11 曾因无桌面运行时 MP4 编码提示失败，12-12 恢复）
- **当前持续为绿的核心主工作台走查（14 条）**：`agent-runtime-video-export`、`agent-timeline-ops`、`agent-timeline-receipt`、`audio-timeline`、`clip-drop-zoom`、`feel-timeline-export`、`layout-timeline-panel-span`、`preview-control-scope`、`preview-export-busy`、`preview-narrow-panels`、`timeline-context-menu`、`timeline-toolbar-row`、`timeline-transition-preview`、`timeline-visual-feedback`。
- **覆盖盲区（关键缺口）**：现有 40+ 条预览/时间轴/导出走查**均未对「预览画面 vs 导出 MP4 逐帧像素/画幅/色彩元数据（`bt709/tv`）/转场接缝帧」做端到端一致度断言**，也无 Windows 核显真机播放掉帧门岗，导致 W1-E（16:9→1:1）、`unspecified` 色彩标记、210s 转场导出慢退化与核显卡顿全部逃逸过夜跑。

---

## 四、性能实测数据汇总（已验证 vs 未验证）

### 4.1 预览与时间轴交互性能（`tests/perf/scenarios/` + `docs/evidence/`）

| 场景 ID | 规模与量具 | 预算 | 历史 Windows 基线（i9-13900H / 64GB，2026-10-16） | 最新 macOS M5 实测（16GB） | 证据路径与诚实状态 |
|---|---|---:|---|---|---|
| `timeline-preview-play` | 24 视频片段 / 96 节点，播 4s，`frameGapP95` + `longTasks` | `<= 33ms` / `0` | 中位 `13.3 ms`，p95 `16.8 ms`（`94724f860`） | `#1890` 后（12-12）：中位 `17.6 ms`，p95 `17.7 ms`，`longTasks=0`<br>`#1913` 后（12-13）：中位 `17.6 ms`，p95 `17.6 ms`，`fps=60.1`，`longTasks=0` | `docs/evidence/2026-12-13-preview-igpu-stutter/perf-timeline-play.json`<br>**状态**：macOS **已验证**；**Windows 核显真机 GPU profiler 实测未验证**（`#1913` 用 400ms 解码滞后单测夹具验证 0 次硬寻道） |
| `timeline-scrub` | 24 视频片段 / 96 节点，拖标尺 2s，`frameGapP95` | `<= 33ms` | 中位 `18.3 ms`，p95 `25.1 ms`（`94724f860`） | 未补跑同机新数 | `tests/perf/scenarios/timeline-scrub.json`（已验证基线，无 `#1913` 后复测） |
| `timeline-trim-history` | 24 视频片段 / 96 节点，连续修剪 2s，`frameGapP95` | `<= 33ms` | 无 | 中位 `23.2 ms`，p95 `24.2 ms`（2026-11-23，`979710b79`） | `tests/perf/scenarios/timeline-trim-history.json` |
| `timeline-frame-readback` | 30/60fps × 3 帧，合成 `768×432` JPEG，取最慢帧 `response` | `<= 100ms`（p95 `<= 150ms`） | 无 | 中位 `4.2 ms`，p95 `29.2 ms`（首帧冷启 `35.4 ms`，后 4 轮 `4.0–4.4 ms`） | `docs/qa/evidence/2026-12-12-timeline-frame-readback.json`（已验证） |

> **残余已知播放卡顿风险**：虽然 `#1890` 与 `#1913` 已隔离 `playheadFrame`、删除 0.3s 漂移硬寻道并加入 `buildPreviewStageRenderKey`，但实测与审计仍发现播放期存在：`PreviewControlBar` 10Hz 时间码更新的布局/i18n 开销、转场期内 `previewStageSnapshot` 每帧新对象/重渲、同源连续切段寻道与 `readyState===0` 竞态（已在独立小 PR 收窄修复），以及时间轴缩略图与解码负载（详见 `03-renderers-and-parity.md`）。

### 4.2 视频导出性能基准（60s 1080p24 实测 · 来源 PR `#1924` Comment #12 / #33 / #46）

> **基线对齐确认**：测试运行于 `origin/main@a0c8440c1f`（macOS arm64、随包 `ffmpeg 4.4`、仓库 1080p24 真实视频夹具 `tests/ux/fixtures/canvas-follow-hand-1080p15.mp4`）；自 `a0c8440c1f` 至 `HEAD@4ba46d443`，`electron/export/ffmpegFiltergraph.ts` 与 `ffmpegCommandBuilder.ts` **0 行改动**，以下基线数字在 `HEAD@4ba46d443` 仍然成立。

| 基准场景 | 管线 / 编码配置 | 实测墙钟耗时 | 实时倍率 | 色彩元数据（`ffprobe`） | 关键发现 |
|---|---|---:|---:|---|---|
| **短片 Case A**（3s 720p24，1 视频+音频） | 现状默认 `filtergraph` + `libx264 medium` | `518.8 ms`（冷启 `1,578.2 ms`） | `5.78×` | — | `probeExportAssets` 热 `30.3 ms` / 冷 `509.9 ms` |
| **短片 Case B**（6s 1080p24，4 片段 2 转场 2 叠加） | 现状默认 `filtergraph` + `libx264 medium` | `16,681.7 ms` | **`0.36×`** | — | 仅 6 秒短片带 2 处转场已慢于实时 2.8 倍 |
| **短片 Case C**（10s 1080p24，8 片段 3 转场 4 叠加） | 现状默认 `filtergraph` + `libx264 medium` | `18,961.5 ms` | **`0.53×`** | — | 同上，瓶颈全在 `ffmpeg` 滤镜图而非 `probe`（`38.2 ms`） |
| **60s Structure A**（6×10s 1080p24 全硬切） | **现状默认**：`color=white` + 6×`overlay` + `libx264 medium crf 23` | `21,858.0 ms` | `2.74×` | **`unspecified / unspecified`** | `SSIM 0.9222`（vs `concat -c copy` 参考 `119.0 ms / 504×`）；`probeExportAssets` 6 段串行耗时 `120.46 ms` |
| **60s Structure B**（6×10s 1080p24，3 转场 + 2 硬切） | **现状默认**：`buildTransitionVisualGraph`（全 20s 片段走 `format=gbrp` + 单线程解释器 `blend=all_expr`）+ `libx264 medium` | **`209,841.0 ms`（约 210s / 3 分 30 秒）** | **`0.29×`（慢于实时 3.4 倍）** | **`unspecified / unspecified`** | **最严重性能瓶颈**：整段片段而非接缝窗进入 `gbrp` + `blend=all_expr` |
| **60s Structure B（对照：仅换硬件编码）** | 同旧滤镜图 + `h264_videotoolbox -b:v 6M` | **`399,044.6 ms`（6 分 39 秒）** | **`0.15×`** | `bt709 / tv` | 证明**不改滤镜图直接开硬编反而更慢近 2 倍** |
| **60s Structure B（对照：仅接缝 24f + `concat` 原型）** | 仅 24f 接缝窗混合 + `concat` + `libx264 veryfast` | `18,224.8 ms`（硬编 VT q65: `13,939.0 ms`） | `3.29×`（VT: `4.30×`） | `bt709 / tv` | 仅做对照参考；**Windows 60s 基准尚未实测（`unverified`）** |

> **诚实缺口**：`tests/perf/scenarios/` 目前**尚无任何已登记的视频导出性能场景**（仅有 `timeline-preview-play`、`timeline-scrub`、`timeline-trim-history`、`timeline-frame-readback`）；Windows 机器上的 60s 导出基准与核显预览实测均为 **`未验证`**。

---

## 五、近 14 天修复次数实算（`scripts/fix-churn.mjs`）

> **计量方式**：在隔离工作树 `origin/main@4ba46d443` 上直接调用仓库真源 `node scripts/fix-churn.mjs` 与其导出函数（`FIX_WINDOW_DAYS = 14`，窗口 `2026-11-29T16:54:51Z .. 2026-12-14T00:54:51+08:00`；规则仅计数 `--no-merges` 且提交头匹配 `^(fix|hotfix)(\(|:|!)` 或 `revert fix` 的提交；目录触发热点阈值：近 14 天已有 `>= 2` 个 fix 且涉及源码文件数 `<= 6`；自写登记单位窗口 30 天、阈值 `>= 1`）。为避免漏看 `perf/feat/style` 改动，同时列明近 14 天非 `fix` 提交数及近 30 天 `fix` 提交数作为补充参照。

### 5.1 逐目录 / 核心文件 14 天修复次数（`scripts/fix-churn.mjs` 实算）

| 目标目录 / 文件 | 14 天 `fix` 数（真源） | 14 天 `revert fix` | 14 天 `fix` 涉源码文件数 | `fix-churn.mjs` 热点判定 | 14 天非 `fix` 提交数（`perf/feat/style/chore`） | 30 天 `fix` 数（参照） |
|---|---:|---:|---:|---|---:|---:|
| `src/workbench/timeline/` | **2** | 0 | 3 | **🔴 HIT 热点（下一次为第 3 个 fix，须先做方向检查）** | 4（含 `#1890` perf、`#1892/#1893` feat、`#1910` style） | **8** |
| `src/workbench/preview/` | **1** | 0 | 9 | 未命中（仅 1 次 `fix`，且涉 9 文件 > 目录上限 6） | 6（含 `#1890` perf、`#1910` style、`#1909` chore 等） | **5** |
| `src/workbench/timeline/agent/` | **0** | 0 | 0 | 未命中 | 3（`#1890`、`#1892`、`#1893`） | 2 |
| `src/workbench/player/` | **1** | 0 | 1 | 未命中 | 0 | 1 |
| `src/workbench/export/` | **1** | 0 | 1 | 未命中 | 2 | 1 |
| `electron/export/` | **0** | 0 | 0 | 未命中 | 2（`#1909` chore、遥测 feat） | 1 |
| `electron/video/` | **1** | 0 | 1 | **🔴 HIT 热点（自写单位 `video-transcript-asset-cache` 30d 已有 1 个 fix，下一次为第 2 个）** | 3（含 E-edit 2B 转写 feat） | 2 |
| `electron/shared/agentCapabilities/`（目录级） | **5** | 0 | 4 | **🔴 HIT 热点（下一次为第 6 个 fix）**；但 `timelineRead/Write/Visuals` 与 `exportCapabilities` 单文件 14d fix 均为 `0` | — | — |
| `electron/capabilityCore/timelineTransportAdapters.ts` | **1** | 0 | 1 | 未命中 | 0 | 1 |
| `electron/capabilityCore/phase4SurfaceTransportAdapters.ts` | **1** | 0 | 1 | 未命中 | 1 | 1 |
| `electron/agentLane/laneTimelineTools.ts` | **0** | 0 | 0 | 未命中 | 1 | 0 |
| `electron/capabilityCore/mcpTimelineConfirmation.ts` | **0** | 0 | 0 | 未命中 | 0 | 0 |
| `src/workbench/ai/resident/timelineAgentSurface.tsx` | **0** | 0 | 0 | 未命中 | 0 | **4**（11-17 集中连修 4 次） |
| `src/workbench/ai/resident/TimelineAgentReceiptEffect.tsx` | **0** | 0 | 0 | 未命中 | 0 | 0 |

### 5.2 近 14 天命中视频 / 预览 / 时间轴 / 导出域的全部 `fix` 提交实录

1. `ee72da767`（`2026-12-13`）：`fix(preview): eliminate iGPU 0.3s hard-seek stutter loop and per-frame re-renders (#1913)` — 触及 `src/workbench/preview/`（9 生产文件）、`src/workbench/timeline/useTimelinePlaybackClock.ts`、`src/workbench/player/timelinePlayback.ts`。
2. `67abdf37a`（`2026-12-08`）：`fix(director,timeline): repair Wave 3 Batch C nightly walkthroughs and layout/render bounds` — 触及 `src/workbench/timeline/TimelinePanel.tsx`、`timelinePanelBounds.ts`。
3. `2af5e6c77`（`2026-12-12`）：`fix(timeline): encode preview frame via async toBlob and add explicit readback failure checks` — 触及 `src/workbench/export/timelineWebmExport.ts`。
4. `b681243f9`（`2026-12-13`）：`fix(observability): register TranscriptErrorCode in errorTaxonomyDomains` — 触及 `electron/video/`（并触发自写单位 `video-transcript-asset-cache` 热点）。
5. `429d1de70`（`2026-12-13`）：`fix(agent): closed-union error projection, compact tool failure rows, and adaptive retry fuse (#1904)` — 触及 `electron/capabilityCore/timelineTransportAdapters.ts`、`phase4SurfaceTransportAdapters.ts`。

> **口径解读**：表面看 `electron/export/` 近 14 天 `fix=0`、`src/workbench/preview/` 近 14 天 `fix=1`，并不是因为两块没有问题——而是因为导出问题（210s 慢导出、`bt709` 缺失、FFmpeg 4.1/4.4 平台分叉）与画幅错位（W1-E）刚刚在 12-13 基准与 Windows 审计中集中暴露、尚未合入修复；而 `src/workbench/timeline/`（14 天 2 fix / 30 天 8 fix）与 `src/workbench/preview/`（30 天 5 fix + 14 天 6 个非 fix 改动，含 `#1890` 性能修补）实际上是**高频修补区**。
