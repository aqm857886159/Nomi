## 【Swarm 协调】第十五轮：视频体验整体重构现状事实包交卷（纯只读）

- **精确基线**：`origin/main` @ `4ba46d4430dedd40bd2470f52c8f6540f11cd138`（`4ba46d443`，`2026-12-14T00:54:51+08:00`）
- **证据分支（无 PR）**：`evidence/video-factpack-1214`（完整 6 份事实包 + 机读 `file-map.json` + `README.md`）
- **方法**：确定性脚本扫描 + `scripts/fix-churn.mjs` 实算 + 5 路只读 `gpt-6.3-astra (xhigh)` 逐文件核查与纯函数实证；严格 0 代码改动、0 本机路径、0 用户反馈原文。

---

### 六份事实包核心结论速览

#### 1. 文件地图（`01-file-map.md` + `file-map.json`）
- 实算覆盖 **172** 个生产文件 / **31,902 LOC**（预览 25 文件 / 3,864L、时间轴 48 文件 / 6,473L、时间轴 Agent 8 文件 / 1,554L、播放器 1 文件 / 46L、主进程导出 19 文件 / 4,616L、渲染端导出与契约 11 文件 / 1,214L、视频处理/拉片/深度 18 文件 / 3,680L、Agent/MCP 时间轴与导出工具 30 文件 / 8,896L、画布→时间轴桥接 12 文件 / 1,559L；另配套 96 个测试文件）。
- `concept-owners` 仅覆盖 **29 / 172（16%）** 为 `owner/write_api`（`electron/export/` 19 文件中仅 2 个登记，`ffmpegFiltergraph.ts` / `ffmpegCommandBuilder.ts` / `exportPlanner.ts` 均无独立渲染/色彩语义 owner）。
- 实测 1 处 0 生产调用方死代码：`src/workbench/export/exportCopy.ts`（18L，仅 1 单测引用）。

#### 2. 数据模型与多份表示（`02-data-model.md`）
- 主轴编辑真源为 `useWorkbenchStore.timeline`（固定 3 条媒体轨 `image/video/audio` + 独立 `textClips[]` + `transitions[]`），但**无统一成片对象**：`previewAspect`、`timelinePlayheadFrame`、`timelinePlayheadSeekEpoch`、`exportResolution`/`exportQuality` 散落 Store 平级；内容版本 `timelineRevision()` 不含项目画幅。
- **共盘出 42 项主轴相关表示（7 大层）**，另明晰了与画布 `ClipNode`（共享部分函数但有独立节点内状态与混合单轨投影）及 3D 导演台 `DirectorTimeline`（完全独立工程与时间语义）的边界。
- **结构债实证（内存纯函数复现）**：① **W1-E 根因**：`StoryboardPlan.aspectRatio` 仅进生成参数，排片至时间轴时不写入 `previewAspect`，首片方图经 `matchFirstVisualAspect` 将画幅设为 `1:1`；② UI `timelineEdit` 与 Agent `timelineKernel` 裁剪约束分叉；③ 多源节点删除后撤销恢复会产生重复转场；④ 分割片段导致制作合同出现重复镜头；⑤ 方形 1080p 走 WebM 回退时尺寸被重算为 `720×720`。

#### 3. 渲染器与预览/导出不一致清单（`03-renderers-and-parity.md`）
- **三套并行渲染引擎，无共享像素合成器**：① 实时预览 = 纯 DOM/CSS（`<video>`/`<img>`/`<audio>`，`#1913` 已合入媒体主时钟并删 0.3s 漂移硬寻道，时间轴已用胶片条而非每 clip 挂 `<video>`）；② Canvas 2D = WebM 降级导出 + Agent 单帧 JPEG 读回；③ 主进程 FFmpeg `filter_complex` = 默认 MP4 导出（固定 CPU `libx264 medium`，跨平台二进制停在 Win 4.1 2018 vs Mac 4.4，正由独立小 PR 先统一 6.1.1）。
- **已核实的预览 vs 导出不一致（G1–G10.7）**：
  - **画幅**：分镜 16:9 → 首片方图自动改 `1:1` → 导出 `1080×1080`（W1-E）；WebM 回转 MP4 还将方形 1080p 错译为 `720×720`、21:9 720p 错译为 `2520×1080`。
  - **色彩**：FFmpeg 命令与滤镜图缺失 `bt709 / tv` 显式标记（实测 `unspecified / unspecified`），未显式处理手机 `yuvj420p` full-range 映射；深浅主题舞台背景与导出白底存在差异。
  - **转场与余量**：仅 `dissolve` 与 `fade` 有视觉过渡，`match_cut` / `whip_pan` 实为硬切；无音频 `acrossfade`；三条路径均无 `realHandle` 真实剪辑余量（均冻结出镜末帧，总时长不缩短）。
  - **字幕**：DOM/Canvas 为半开区间 `[start, end)`，FFmpeg `ffmpegTextOverlayGraph.ts` 为闭区间（多露 1 帧）；DOM 原生折行、Canvas 手动折行与预栅格化 PNG 的字体/行框/底色未像素对齐。
  - **取景与音频**：`cover` + 平移在 `previewMediaFraming.ts` 与 `clipFraming.ts` 裁剪顺序不同；WebM 回退路径固定 `-an` **彻底丢弃全部原声与 BGM**。
  - **导出瓶颈**：带转场整段进 `tpad` + `format=gbrp` + 单线程 `blend=all_expr`，60s 3 转场实测 `209.8s`（`0.29×` 实时），历史 15s 12 转场达 `421.8s`；1080p 竖版 WebM 中间画布面积为目标的 `3.16×`。

#### 4. Agent 剪辑能力与量具诚实盘点（`04-agent-editing.md`）
- **能力现状**：内核支持 10 类编辑操作（`move/remove/split/trim/source-window/ripple/transition/text/clip-audio` 及构图/文字布局）、批量计划预演、版本校验与 Undo 回执；但 `nomi_timeline_edit` 不能直接插入媒体（分镜排片走 `nomi_canvas_edit`），`export.write` 对 MCP 为 `internal_only`（MCP 仅能 `status/verify` 不能启动导出）。
- **视听感知**：Agent **能真实看到单帧画面**（`preview_timeline` / `nomi_timeline_read(frame)` 走 Canvas 2D 输出 ≤768px JPEG，Lane 与 MCP 均传图片块，但不是 FFmpeg 最终成片）；能读取源素材峰值/RMS 波形数值（≤128MiB/26s）、缓存语音转写与拉片表，但**无混音成品试听、LUFS 响度与节拍检测**。
- **`verify_render` 真相**：仅校验作业状态、审计清单摘要、路径与文件字节数，明确返回 `contentDecoded: false`，**不跑 `ffprobe`、不解码、不抽帧**；且存在共享 Schema 要求 `"export_job_receipt"` 而主进程返回 `"export_job_output"` 的契约漂移。
- **真实模型成功率：缺量具**。仓内 `evals/baselines/journeys.json` 的 J5（`tokensTotal=0`）是脚本驱动 UI 导出测试而非 Agent 自主剪辑；`agent-tool-face-v2-evidence` 仅在空时间轴假端口上测过 `deepseek-chat`（R20–R23 严格通过为 `✗`）；虽已接线 `agent.tool.failed`/`agent.turn.completed`/`agent.trajectory.submitted` 遥测，但**仓内无真实模型在非空项目上的剪辑/导出成功率数据**。

#### 5. 问题清单、夜跑、性能与 14 天修复次数（`05-problems-and-evidence.md`）
- **PR `#1920` Windows W1**：W1-E（16:9→1:1 未修）、W1-D（编组进时间轴灰置无提示 未修）、Win 随包 FFmpeg 2018 4.1 分叉（在途小 PR 统一 6.1.1）；基础出图→入轴→预览→导出 MP4 闭环已验证可通。
- **逃逸账本（脱敏）**：汇总 18 条与预览/时间轴/导出/视频处理直接相关的归档条目（含 `USER-20261213-preview-igpu-stutter`、`FB-20261009-clip-gesture-ownership`、`FB-20261009-clip-drop-zoom`、`USER-20261026-import-transcode`、`AUD-20261027-deconstruct-cancel` 等，仅编号与一句话概括）。
- **夜跑（Issue `#1121`，`run 49009758797`，`2026-12-12`，404 绿 / 29 红 / 6 跳过）**：视频相关 70 条走查中 **8 红**（主编辑/视频处理 5 条：`clip-gesture-ownership` 自 11-16 红从未绿、`shot-cuts` 从未绿、`shot-table-vision-leg`、`canvas-frame`、`video-depth-real-task`；3D 导演台 3 条；其中 `video-depth-real-task` 与 `director-j5-splat-valley` 已由 `#1929` 合入待下夜复验）；且夜跑缺少预览 vs 导出像素/色彩/画幅一致度覆盖。
- **性能基线**：`timeline-preview-play` Mac M5 `#1913` 后中位/p95 均为 `17.6ms`（预算 `33ms`，`longTasks=0`，Windows 核显真机 `未验证`）；`timeline-frame-readback` 中位 `4.2ms`；60s 1080p24 导出 Mac 实测全硬切 `21.9s`、3 转场 **`209.8s`（`0.29×`）**（Windows 60s 导出 `未验证`）。
- **`scripts/fix-churn.mjs` 近 14 天实算**：
  - 🔴 **命中热点**：`src/workbench/timeline/`（14d **2 fix** / 3 文件；30d **8 fix**）、`electron/video/` 自写单位 `video-transcript-asset-cache`（30d **1 fix**）、`electron/shared/agentCapabilities/`（14d **5 fix** / 4 文件）。
  - 非热点但活跃：`src/workbench/preview/`（14d **1 fix** + 6 非 fix；30d **5 fix**）、`src/workbench/player/`（14d **1 fix**）、`src/workbench/export/`（14d **1 fix**）、`electron/export/`（14d **0 fix** / 30d 1 fix）。

#### 6. 创作者真实高频操作与遥测覆盖（`06-creator-workflows.md`）
- **诚实标记：缺生产聚合数据（以下工作流为 `推断`）**。产品遥测白名单 11 个事件中，仅 `timeline.adopted`、`export.completed`、`perf.session.summary` 与视频编辑相关；**完全没有**裁剪、分割、移动、排序、转场、字幕、配乐、取景、快捷键、预览播放次数的细粒度埋点，仓内亦无生产聚合统计。
- 基于真实 UI 入口与代码链路**推断**的 5 条核心工作流：① 生成/导入素材并组装粗剪；② 播放检查、分割/裁剪/移动/排序/删除；③ 调画幅与取景、加字幕与转场；④ 加配乐并控制原声/音量/淡入淡出；⑤ 反复预览并导出交付（各条摩擦点与证据缺口见正文）。
