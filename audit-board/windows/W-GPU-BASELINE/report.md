# 预览播放 CPU 基线（A / B / C 三场景，Windows 真机，main `856859fbf`）

任务来源：PR #1920 里 12-16 02:09 的【Mac 协调】小任务——给「核显电脑上预览播放卡顿」量当前 main 的基线，重点看 B（生成页展开时间轴、迷你预览开着，再切预览页播放）与 C（迷你预览收起）的差别。

## 先说机器口径（很关键）

- **这台机器有独显，而且 Nomi 实际跑在独显上，不是核显。** 页面内实测 WebGL renderer：
  `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU (0x000028E0) Direct3D11 vs_5_0 ps_5_0, D3D11)`。
  所以下面这组数字是「独显笔记本（混合显卡，程序走 4060）」的基线，**不能直接当成「核显电脑」的数字**；同机 A/B/C 的对照关系仍成立。要核显机上的绝对数，得在核显机（或禁掉独显后）用同一套脚手架再跑，见末尾。
- 机器信息（原文 `machine-info.txt`）：LENOVO 21J8 笔记本；Windows 11 家庭版 中文版 10.0.26200，64 位；13th Gen Intel Core i9-13900H（14 核 20 线程，20 逻辑处理器）；内存 63.7 GB；显卡：Intel Iris Xe Graphics（驱动 32.0.101.6129，2048 MB）、NVIDIA GeForce RTX 4060 Laptop GPU（驱动 32.0.15.6626，4095 MB），另有 3 个虚拟显示器适配器（OrayIddDriver 17.1.58.818、AskLinkIddDriver 18.36.3.757、GameViewer 15.6.5.199）；显示器 3200×2000；页面 rAF 回调率约 162–163 /s（高刷屏，对应 160 Hz 级）。
- 被测构建：main `856859fbf`（D 盘独立工作树里干净构建）；应用视口 1440×900，中文、亮色，真实可见窗口（放行前台，不用屏外窗口，避免被节流）。被测之后 main 又前进（复核到 `42d9ddd13`），但 `git diff 856859fbf 42d9ddd13 -- src/workbench/preview src/workbench/timeline src/workbench/WorkbenchShell.tsx` 为空，预览/时间轴播放代码未变。

## 工程与播放内容

- 假世界（`buildWorld` 建空世界 + 手写 `project.json`，不碰真实资料、不花钱）：一个项目，时间轴 **6 段 × 300 帧 @30fps = 60.0 s**。
- 3 段不同源的 12 s 源素材，各 1920×1080 / 30 fps / h264 High / yuv420p（ffmpeg/ffprobe 信息与 sha256 见 `media/src-shapes.txt`）：
  - `srcA.mp4`：真实拍摄片段（手部/桌面人物）裁成 30 fps 的 12 s；
  - `srcB.mp4`：渐变生成；
  - `srcC.mp4`：`testsrc2` 测试图。
- 排法：A B C A B C 六段，硬切在 10 / 20 / 40 / 50 s，**30 s 处（第 3→4 段之间）一个 15 帧 dissolve 转场**。
- 场景（都在点「播放」前把前置状态摆好并截图核对）：
  - **A**：预览页直接播放；
  - **B**：先进生成页把时间轴展开，再把迷你预览点开（`result-B.json`：`timelinePanelVisible=true`、`miniPreviewBeforeSwitch=true`，截图 `v2/B/01-generation-before-switch.png` 右下角有展开的「画面小窗」），再切到预览页播放；
  - **C**：生成页时间轴展开、迷你预览保持收起成 pill（`miniPreviewPillVisible=true`，`v2/C/01-generation-before-switch.png` 右下角只有小胶囊），再切到预览页播放。

## 怎么量的

- **CPU**：PowerShell 采样器（`harness/sampler.ps1.txt`）每秒一次，用 `Win32_Process` 找 Nomi 主进程（root electron pid）下的全部 `electron.exe` 后代，累加各进程 `CPU` 秒数，一行 `unix_ms,elapsed_s,proc_count,total_cpu_s,cpu_pct_all_cores`。`cpu_pct_all_cores = ΔCPU秒 / Δ墙钟秒 / 20核 × 100`：100% = 1 个逻辑核跑满（20 核全满 = 2000%），1.7% ≈ 0.34 个核。CSV 原样附在 `v2/*/cpu-*.csv`。
- **卡顿/播放健康度**：页面内探针（`harness/audit-gpu-baseline.mjs.txt`）从点播放前开始记 rAF 间隔、longtask、6 种 video 事件（waiting / stalled / error / ended / seeking / playing）、`getVideoPlaybackQuality` 的总帧/掉帧；每约 1 秒采一次 `video.currentTime`、`paused`、`currentSrc`（`v2/*/page-samples-*.json`）。分析脚本 `harness/analyze.mjs.txt`。
- **口径修正**：初版 v1 在播放中截了 2 张图（点击后 ~1.5 s 与 ~28–30 s），截图本身造成约 1–2 秒的 CPU 尖峰（4.3–6.5%）和 218–248 ms 的 rAF 空档，而第二张正好压在 30 s 转场上，把转场点数据污染了。**主表用改过的 v2：60 s 播放窗口内不截屏、无其它注入动作**，只在窗口结束后截 `04-preview-after-60s.png`；v1（`v1/`）留作复现/对照，其均值与 v2 一致。每次运行都是新实例、冷启动后首次播放。

## 主结果（v2，每场景 1 次完整 60 秒）

### CPU（% = 全部 20 逻辑核的百分比）

| 场景 | 基线（播放前） | 起点 t≈0.4–0.6 s | t=10 s 切点峰 | t≈30 s 转场峰 | t=60 s 附近 | 0–60 s 均值（核当量） | 阶梯上涨 |
|---|---|---|---|---|---|---|---|
| A 预览页 | 0.46%（0.31–0.54） | 1.93% | **4.12%** @10.47 s | **3.59%** @30.68 s | 2.23% @60.03 s | 1.64%（19.44 CPU-s ≈ 0.32 核） | 无（斜率 −0.04 %/10 s） |
| B 迷你预览展开→切预览 | 0.41%（0.15–0.77） | 1.70% | **3.78%** @10.53 s | **3.38%** @30.71 s | 1.55% @60.02 s | 1.65%（19.84 CPU-s ≈ 0.33 核） | 无（−0.08 %/10 s） |
| C 迷你预览收起→切预览 | 0.27%（0.08–0.39） | 2.01% | **4.35%** @10.69 s | **3.93%** @29.88 s | 1.23% @60.16 s | 1.75%（21.14 CPU-s ≈ 0.35 核） | 无（−0.10 %/10 s） |

各段均值（0–5 / 5–10 / 10–30 / 30–60 s）：A 1.81 / 1.41 / 1.66 / 1.61%；B 1.45 / 2.07 / 1.72 / 1.60%；C 1.95 / 1.94 / 1.93 / 1.56%。全程基本平；除 10 s、30 s 两个主峰外，其余超过 2.5% 的采样窗口只有 13.7–15.5 s（2.2–2.6%）、20.6–20.8 s（2.2–2.5%）、40.8 s 2.0%、49.1 s 2.7%、55.97 s 2.94% 这类一秒级小毛刺。**没有阶梯式上涨。**

### 掉帧 / 主线程 / 事件

| 场景 | rAF 回调率（整段探针） | 播放窗口内 rAF 空档 >50 ms | 播放窗口内 longtask | 掉帧 / 计到总帧 | video 事件 |
|---|---|---|---|---|---|
| A | 162.8 /s | 0 次（+62.3 s、+62.7 s 的 122 / 218 ms 落在播放结束后的收尾，不在 60 s 窗口内） | 0 条 | 0 / 1756 | 6 次 `playing`，无 waiting / stalled；首帧在点击后 13 ms，之后第 2–6 段在边界后 4–83 ms |
| B | 162.3 /s | 1 次 97 ms（点击后 10.27 s，第一刀切点） | 0 条 | 2 / 1785（0.11%） | 6 次 `playing`，无 waiting / stalled；切换命中 +33 / +127 / +6 / +6 / +5 ms |
| C | 163.4 /s | 0 次（+62.2 s、+62.6 s 的 73 / 242 ms 在播放结束后） | 0 条 | 0 / 1787 | 6 次 `playing`，无 waiting / stalled；切换命中 +36 / +37 / +9 / +2 / +5 ms |

逐秒 sample 里 `video.currentTime` 每次采样（间隔 1.01–1.03 s）都前进约 1.0 s，没有出现「卡住再追帧」；播放到 60 s 后视频元素卸载（sample 里 videos 变 0），与 60 s 时长吻合。

### 初版 v1 复现（有截屏干扰，仅作对照）

- A：基线 0.36%，0–60 s 均值 1.75%（20.95 CPU-s），峰值 5.55%（在 30.03 s，与截屏重合），掉帧 4/1729，rAF 空档 4 次（点击后 +1.7 s 139 ms、+2.1 s 236 ms、+29.9 s 242 ms、+63.5 s 212 ms，前三次分别贴近两张截图的时刻）。
- B：基线 0.39%，均值 1.77%（21.22 CPU-s），峰值 6.49%（2.04 s，截屏），掉帧 0/1722，rAF 空档 3 次（+2.0 s 248 ms、+29.6 s 230 ms、+63.5 s 242 ms）。

即：v1 里看到的「转场 242 ms 空档 + 5.55% 尖峰」是截屏造成的，v2 去掉窗口内截屏后该时刻的 rAF 空档消失、CPU 峰降到 3.4–3.9%，说明**转场本身不产生可测的停顿**，只有 1 秒级 CPU 峰。

## B 与 C 的差别：没有差别，而且原因在结构上

- 实测 `meta`：B 切到预览页 1.5 s 后 `.workbench-timeline-minipreview` 计数 = **0**（`miniPreviewAfterSwitch: 0`，pill 也是 0）；C 同样是 0。B 与 C 的播放窗口数字（均值 1.65% vs 1.75%、峰值 3.78% vs 4.35%、掉帧 2 vs 0、rAF 空档 1 vs 0）差异都在单次采样噪声量级，没有方向性。
- 源码同因：`WorkbenchShell.tsx` 用 `hidden={!active}` 把生成页藏在预览页下面；`GenerationWorkspace.tsx:159` 是 `{active && !timelineCollapsed ? <TimelineMiniPreview active={active} /> : null}`；`TimelineMiniPreview.tsx:26` 是 `if (!active || !hasAnyClip) return null`。一切到预览页生成页 `active=false`，迷你预览连同里面的 `<video>` 一起卸载，**不存在「预览页播放时后台迷你预览继续跟帧」这条路径**。
- 结论：**在这台机器和当前 main 上，B 与 C 没有可测差别；按协调方假设（B 比 C 卡 → 后台迷你预览跟帧是主因）在当前产品结构下不成立。** 如果协调方想验的是别的入口（例如预览页里仍留着小窗 / 分屏 / 画中画），请指明入口名，我再按那个入口跑。需要确认。

## 卡顿描述（给「肉眼卡顿」那条）

我只能交仪表证据，没有第二个人盯屏看 60 秒。按仪表：**没有量到周期性卡顿，也没量到肉眼可感的掉帧**——全程掉帧 0–2 帧 / 1785 帧（≤0.11%），无 longtask，无 `waiting`/`stalled`，视频时间连续；可测的只有 CPU 的一秒级尖峰：**第一刀 10 s 处最大（3.8–4.4%，即约 0.8 核跑 1 秒）**，**30 s 转场次之（3.4–3.9%）**，20/40/50 s 切点只有 1.5–2.7% 小毛刺；rAF 只在 B 的第一刀出现一次 97 ms 空档（<100 ms）。这些没有造成掉帧堆积或等待事件。是否「肉眼完全无感」建议换到核显机上再确认。

## 局限与下一步

- 这台是独显机（走 RTX 4060），不是核显机；本报告只能给「有独显参照 + 同机 A/B/C 无差别」的结论。要真正的核显基线：
  1. 在纯核显机器上用同一套脚手架跑一遍（`harness/audit-gpu-baseline.mjs.txt` + `harness/sampler.ps1.txt`，把 3 段源素材放进 `--src` 目录即可，不花钱）；
  2. 或者在本机把 Nomi 设成省电显卡/临时禁用 RTX 4060 再跑——这要改系统设置、需要用户授权，且无人值守自动化不做。**需要确认走哪条。**
- 另：本机有 3 个虚拟显示器适配器（Oray / AskLink / GameViewer），首屏 3200×2000、rAF ~162/s，与普通 60 Hz 核显笔记本不同；换机复量时以那台机的显示器/刷新率为准。

## 目录

- `v2/{A,B,C}/`：主数据——`cpu-*.csv`（每秒 CPU）、`result-*.json`（meta/汇总/gaps/事件）、`page-samples-*.json`（每秒视频时间与源）、`04-preview-after-60s.png`；B/C 另有 `01-generation-before-switch.png`（切页前状态：B 有「画面小窗」，C 只有 pill）；
- `v1/{A,B}/`：初版（有截屏干扰）数据与 `02-preview-playing-early` / `03-preview-playing-mid` / `04-preview-after-60s` 截图（`03-preview-playing-mid` 可见预览舞台真的在播第 3 段 srcC 的彩条画面，时间轴上有 6 段与 15f 转场标记）；
- `harness/audit-gpu-baseline.mjs.txt`：一次跑一个场景的脚手架（播种、切页、探针、点播放、采样、写盘）；`harness/sampler.ps1.txt`：每秒 CPU 采样；`harness/analyze.mjs.txt`：汇总脚本；
- `media/src-shapes.txt`：3 段源素材的 sha256 / 字节数 / ffmpeg 信息；
- `machine-info.txt`：机器与显卡驱动原文。
