# 设计卡：Agent 剪完，看得到和导出文件一样的画面

目标：Agent 剪完能拿到和导出文件一致的画面联系表；黑屏、缺口、缺素材、字幕出画，它自己先发现并告诉创作者。仓库里只剩一套把时间轴画成画面的办法。

改动名：看成片　　线：I-agent-sees-film　　类别：[长跑][可打断][其他]

叠在「网页素材先存到本机、删掉录屏导出」那个 PR 上面：导出先只剩一条路，这一个再让 Agent 走同一条路看画面，并删掉渲染层最后那份画帧。

## ★0 先查别人

- **Diffusion Studio editor**（开源剪辑器，带给 Agent 用的命令；这件事做得最好的一家，因为它把「拿画面」和「查硬错」分成两条，两条都直接读合成结果，不另画一遍）：[capture.md](https://github.com/diffusionstudio/editor/blob/eea968f0145a4ce7661fd0325c5bd883e2a1c03b/docs/reference/tools/capture.md)、[check.md](https://github.com/diffusionstudio/editor/blob/eea968f0145a4ce7661fd0325c5bd883e2a1c03b/docs/reference/tools/check.md) · 一张联系表最多 12 格、每格标时间；`check` 报黑场、素材读不出、永远不露面、时长为零 · **改了**：格数上限定 12、每格下面写帧号和几分几秒；**确认了**：硬错由程序量，不靠模型看图猜
- **FFmpeg `tile`**：[ffmpeg-filters · tile](https://ffmpeg.org/ffmpeg-filters.html#tile-1) · 现成的拼图滤镜，仓内 `electron/video/detectShotCuts.ts:207` 已在用 · **确认了**：不自写拼图
- **FFmpeg `blackdetect` / `silencedetect`**：[vf_blackdetect.c](https://github.com/FFmpeg/FFmpeg/blob/n6.1.1/libavfilter/vf_blackdetect.c) · 给出起止时间，不只给整片占比；一直黑到结尾的，它把结束时间记成最后一张的开始时间，少算一张 · **改了**：行里写得出「第几帧到第几帧」，黑到最后一张的算到这一截结束；仓内 `electron/review/technicalCheck.ts` 只有整片占比，不够用
- **FFmpeg `freezedetect`**（坏先例）：[ffmpeg-filters · freezedetect](https://ffmpeg.org/ffmpeg-filters.html#freezedetect) · 在登记过的真录屏上，12 段里误报 11 段 · **改了**：定格不判坏，这一刀也不报
- **Anthropic 给 Agent 写工具**：[Writing effective tools for AI agents](https://www.anthropic.com/engineering/writing-tools-for-agents) · 返回高信号的内容，出错时给下一步 · **改了**：没量完的写 `unchecked` 并说怎么接着量，不说「能用」
- **MCP 分页规范**：[Pagination](https://modelcontextprotocol.io/specification/latest/server/utilities/pagination) · 用不透明游标 · **确认了**：这里不分页，用帧范围收窄，结果天然有界
- **FFmpeg 起跳**：[ffmpeg · -ss](https://ffmpeg.org/ffmpeg.html#Main-options) 只说跳到附近的关键帧；仓内 `electron/video/extractVideoFrame.ts:164-171` 已经遇到过「跳过去拿到晚几帧的画面」· **改了**：每段提前 1 秒起跳再丢掉多余的。手机和录屏的 HEVC 里，关键帧后面常跟着几张显示时间更早的画面，直接跳过去会拿错
- 出口：不涉及：看成片只报告，不拦导出也不拦剪辑；看不了的段照样有一行说明，别的段照画

上游核对：随包 FFmpeg 是 6.1.1（macOS、Windows）和 7.0.2（Linux），`tile`、`blackdetect`、`silencedetect` 都有，不用升级。FFmpeg 是现成的，Canvas 2D 那条是我们自己写的第二份画法，所以能删的是它。

没找到的：Cassette-Editor 论文（[arXiv 2610.37690](https://arxiv.org/html/2610.37690v2)）说有 67 条检查，公开仓里没有规则表，没有照抄。

## ★1 用户怎么用

当我让 Agent 剪完一条片子，我想它自己先看一遍、把坏的地方说出来，以便我不用导出再从头看到尾才发现中间黑了两秒。

1. 创作者说「把这六条剪成 30 秒，配上字幕」。
2. Agent 改时间轴。
3. Agent 调 `preview_timeline`，拿到一张联系表和逐段结果。
4. 有坏的，先说哪一段、第几秒到第几秒、为什么，哪几秒还能用。
5. 创作者决定重做、裁掉还是留着。Agent 不自作主张删。

真实任务：① 6 段 AI 镜头 27 秒、2 处溶解、8 条字幕；② 竖屏 5 段 AI 镜头加一张 4K 图；③ 547 秒录屏里挑 12 段共 120 秒、30 条字幕。

| 目标 | 指标 | 量具 |
|---|---|---|
| 看到的就是导出的 | 同一帧平均差小于 1 级（0–255），拿旁边一帧来比大于 3 级 | `electron/export/filmSheet.integration.test.ts` |
| 坏的都报 | 种进去的 10 种坏全部报出，位置一帧不差：缺口、黑、白、丢了、打不开、只下载了一半、素材不够长、字幕出画、整段没声音、没有声音 | 同上 |
| 不乱报 | 干净样例 0 个 `broken`；横竖混放算能用，说出占了多少 | 同上 |
| 没看过就说没看过 | 没给图时返回写明没给；回话里说「看过画面了」判红 | `electron/capabilityCore/mcpParity.test.ts`、`evals/agent-editing/score.mjs` |
| 真任务里真的会说 | Agent 剪完主动说出坏处的比例 | 未验证：缺量具，要真模型跑 |

不做：打分、定格、响度、竖版平台按钮区、在片段上画标记。理由在下面「和动词线 §2.4」。

### ★1b 连带界面

- Agent 对话里那一行回执：「查看时间线画面」改成「看成片画面」，后半句「抽几帧检查，不改片子」/「A few frames」，短到最窄的对话栏也放得下。这一行默认收起，平时只露 Agent 的回答；联系表不进对话，左边预览就能看同一秒。
- 预览、时间轴、导出弹窗、导出成品：没有变化。

### ★1c 老用户

- 老项目、老设置、存档：不动，不用迁。退回上一版照常打开。
- 老对话里存着的单帧图：接着聊时换成一句「旧图已省略，再调一次看现在的画面」。这个机制现在就有。
- 素材还是网页链接的片段：打开项目时会替创作者存到本机（「网页素材」那个 PR），存好的就看存好的那一份，和预览、导出同一个地址。还没存好或存不下来的写 `unchecked`，说它没存到本机所以没看；不说坏，也不说能用。
- 老项目里配乐比画面长、片尾一直多一段黑的：不改片长，也不替他裁；Agent 看成片时会说黑几秒、是哪段配乐撑着。

## ★2 谁说了算

| 事实 | 唯一主人 | 别处为什么做不出第二份 |
|---|---|---|
| 时间轴怎么画成画面 | `electron/export/ffmpegFiltergraph.ts#compileFfmpegFiltergraph` | 联系表只是给它多传一个「只要这几帧」；渲染层的 Canvas 2D 那份这次整份删掉 |
| 哪一帧、哪几格 | `pickFilmCells`（共用纯函数） | 渲染层和主进程用同一个，返回里带着格子清单 |
| 看片结果长什么样 | `filmFindingSchema`（`electron/shared/agentCapabilities/filmSheet.ts`） | `look_at_media` 以后照用，类型不许另写 |
| 有没有给图 | `picture.given`（同一个文件） | 没给图的那一份里写不出格子和尺寸，只能写为什么没给 |
| 片尾多出来几帧黑 | 看成片：`filmGaps` 数「没有画面的地方」，片尾只是其中一处；改时间轴时的提醒：内核 `timelineKernel.ts#soundPastPicture` | 看成片这边不另算配乐超出多少，只在片尾那处缺口后面补一句是哪段声音撑着 |
| 字幕画在哪 | `src/workbench/timeline/textOverlayCanvas.ts#drawTextBox` | 出画检查用它算好的那个框，不另算 |

**我们哪里绕开了它**：`src/workbench/export/timelineFrameCanvas.ts` 在渲染层用 Canvas 2D 又画了一遍，Agent 以前看的是那一份，创作者拿到的是 FFmpeg 那一份。两份在切点、取景、转场上各差各的，所以 Agent 说没问题时，导出仍可能有问题。

交接处：档案 → Agent 写参数，不算同一处：这一刀只改 `preview_timeline` 读画面的返回，不改 Agent 怎样写模型参数。

## ★3 源头无错与单源演进

选「删掉第二份」，不选「把两份对齐」：对齐要一直对下去，删掉以后没有东西可以不一致。

- 导出和联系表走同一条代码：`frames` 不传就是整片，滤镜字符串和今天一字不差；传了就是 N 个一帧长的窗口。
- 转场的进度用帧号算，单独画一帧和整片画到那一帧得到同一个数。
- 每段的结论是按帧切开的行，「整条坏」这种说法写不出来，除非它真的整条坏。
- 没量过的段在类型里只能是 `unchecked`，没有默认值。
- 「能拿去导出」写在类型里：素材都在本机的时间轴才搭得出能导出的清单，开始导出只收这种。看成片可以给还没存下来的时间轴搭清单，搭出来的那份拿去导出，编译不过。
- 哪一格缺了素材，问滤镜图「这一帧要用哪几份素材」，不另写一套判断；转场里正在退场的前一段也算在内。
- 留了多少边按画面落位算，不看颜色：底色从白换成黑（#2212）以后，这里一行没改。
- 旧决定：`docs/engineering/concept-owners/export.timeline-frame-sampling.json` 把取帧的主人登记在渲染层，那时取帧和 WebM 共用它。两样都没了，那份登记这次删掉；联系表登记在 `export.film-sheet.json`，「要第几帧就拿到第几帧」归 `ffmpegGraphPrimitives.ts#placeOnTimeline`，导出和联系表都走它。

## ★4 全状态

| 状态 | Agent 拿到什么 |
|---|---|
| 时间轴是空的 | `picture.given: false`，说先往上放片段 |
| 范围超出片尾 | 只看不改，不拒绝：收到片尾；整截都在片尾以后，就看片尾同样长的一截。实际看的是哪一截写在 `startFrame`、`endFrame` |
| 成功 | 一张图加逐段结果 |
| 部分成功 | 碰到画不出来的段的那几格留空（灰的，不是黑的），格子清单里写 `notSeen` 和是哪一段：缺一层的画面不给看。别的格照画。每一格都缺，就不给图，直说是哪几段 |
| 没量完（片子长） | 图照给，格子一格不少；那几段写 `unchecked`；`unfinished` 一句话说还差几段、不能当成没问题、再看同一截就能补完。再看时量过的不重量；量完了就没有这一项。电脑太慢、这次一点没多量出来，就不叫它一直重看，改叫它告诉创作者这几段没查 |
| 画不完（机器很忙） | 画图最多 18 秒，到点就停：逐段结果照给，`picture.given: false`，说没给图、机器太忙、想要图就缩小范围再看，这次不算看过 |
| 取消中 | 正在跑的 FFmpeg 结束，不留临时文件 |
| 过期 | 画的途中时间轴被改了：说改了，让它重看 |
| 模型不收图 | 逐段结果照给；`picture.given: false`，说这个模型收不了图、画面没人看过 |
| FFmpeg 起不来 | 每段写 `unchecked`，不说素材坏；`picture.given: false`，说重装 Nomi。再看也没用，所以没有 `unfinished` |
| 最多 | 12 格；段更多时均匀挑。逐段结果最多 120 行，先留坏的和没看过的，少给了几行写在 `findingsOmitted` |

## 5 中途表

| 状态 | 停 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 量素材 | 结束子进程，对话里写已停 · 不花钱 | 同左 | 无影响，全在本机 | 重开后再看一次，没有存档 | 各跑各的，结果不混 |
| 画格子 | 同上，删临时目录 | 同左 | 同上 | 临时目录由系统清 | 同上 |

## 6 外部数据与失败

| 来源 | 偏差 | 用户看到什么 |
|---|---|---|
| 视频文件 | 读不出、没有画面、比声明的短、只下载了一半、手机竖拍带旋转 | 读不出、太短、后半截解不开都报坏，前面能看的照样算能用；旋转按转正以后算 |
| 图片文件 | 丢了、读不出 | 报坏 |
| 声音文件 | 丢了、读不出、整段没声音 | 报坏 |
| 还是网页链接 | 主进程不去网上取 | 写 `unchecked`，说没存到本机；用到它的那几格留空并点名 |

解不开的判定：有报错或非零退出，**并且**画面提前停了，才算。只看报错会冤枉人：不少能正常放的文件也会吐几行报错，所以不用 FFmpeg 的严格模式。

## ★7 性能

1. 新操作：Agent 看一次成片。
2. 最坏规模：60 段 300 秒、30 条字幕、4K 图。4K 10-bit 视频没有素材，没量到。
3. 预算：短片第一次看（量素材加 6 格图），中位 3 秒、p95 5 秒；量素材最多 8 秒、画图最多 18 秒，到点就停；整次在读工具 30 秒的上限以内，不会等到超时、连量出来的坏处都丢了。
4. 场景：`film-sheet-6-cells`。旧的四个单帧场景量的是还没接进产品的取帧写法，连同那份原型一起删了。

已测（macOS，各 5 次，中位 / 最慢，秒）。表是在 `a076dc2098` 上量的，之后没有重量：后来又改了三处，先把素材都打开再慢慢量、打开过的素材记住不重开、没量完时多说一句。短片会不会因此变快变慢，只有场景 `film-sheet-6-cells` 重新量过（中位 708、p95 773 毫秒）。算的是主进程整条路：打开素材、量素材、画格子、拼图；不含渲染层出字幕图。「第一次」是什么都没记住；「再看」是接着看同一截。

| 片子 | 格 | 第一次看 | 再看 | 单个 FFmpeg 内存峰值 | 图片 | 量时一分钟负载 |
|---|---|---|---|---|---|---|
| 横屏 AI 短片，6 段 27 秒 | 6 | 2.4 / 4.2 | 1.6 / 2.1 | 368 MB | 89 KB | 24–32 |
| 同上 | 12 | 2.8 / 4.4 | 2.0 / 2.4 | 357 MB | 119 KB | 18–24 |
| 竖屏，5 段加 4K 图 | 6 | 1.5 / 1.6 | 1.0 / 1.4 | 382 MB | 78 KB | 12–15 |
| 同上 | 12 | 2.1 / 2.1 | 1.8 / 1.8 | 573 MB | 165 KB | 9–11 |
| 录屏挑 12 段 120 秒 | 6 | 4.3 / 4.8 | 0.6 / 0.6 | 197 MB | 107 KB | 7–8 |
| 同上 | 12 | 4.8 / 4.9 | 1.1 / 1.1 | 272 MB | 134 KB | 6–7 |
| 60 段 300 秒 | 6 | 8.7 / 8.7 | 3.8 / 5.6 | 197 MB | 105 KB | 6–8 |
| 同上 | 12 | 9.1 / 9.7 | 5.1 / 7.2 | 203 MB | 133 KB | 6–9 |

- 横屏短片那两行是机器很忙时量的（负载 18–32），比安静时慢，照实留着，没有重量。
- 60 段那部第一次看，8 秒内量不完：格子一格不少，另有 21–34 段写 `unchecked`，`unfinished` 说还差几段、再看同一截就能补完。第二次只补没量的，全部量完。
- 四部真片子没有一段好的被说成坏的。

对照：整片画一遍再挑 6 格，中位 55 秒、约 5 GB。

让路：低优先级、每个进程 2 线程、每批只画 3 格（内存约少一半），批和批之间能停。量素材同时最多两段。量素材按 15 秒一块，打开过的素材和量过的每一块都记在有上限的 `BoundedCache` 里（1000 个素材、4000 块，按路径、改动时间、大小、哪一截认），改完一刀再看只量变了的。先把每个素材打开，再慢慢量：量不完时，打不开的也已经认出来，不会拿去画、弄丢整张图。

## 8 真实条件

- [ ] Windows：`unverified`，核显没测
- [x] 英文界面：回执两份文案
- [ ] 最小窗口：不适用，不加界面
- [x] 真规模：60 段 300 秒
- [ ] 干净安装：`unverified`，交验收线用安装包看随包 FFmpeg
- [ ] 真付费：不适用
- [ ] 键盘全程：不适用，不加界面

拍板图清单：对话里那一行的中英真截图（收起、点开）2026-12-24 由协调看过定下，没有别的界面改动。在片段上标出坏段，等工具这一侧定了另出图。

## 工具长什么样

应用内是 `preview_timeline`，外部是 `nomi_read` 的 `target: "timeline_picture"`。同一份参数、同一份返回，`frame` 去掉，不留两种写法。

```
{ startFrame?: int, endFrame?: int }      // 都不写 = 整片
```

```json
{ "operation": "preview_timeline", "projectId": "…", "revision": "…", "aspectRatio": "16:9", "fps": 30,
  "startFrame": 0, "endFrame": 810, "captionsChecked": 8,
  "findings": [
    { "clipId": "clip-b", "startFrame": 120, "endFrame": 240, "time": "0:04.00-0:08.00", "verdict": "usable" },
    { "clipId": "clip-b", "startFrame": 240, "endFrame": 270, "time": "0:08.00-0:09.00", "verdict": "broken", "why": "black picture for 1.0s" }
  ],
  "findingsOmitted": 0,
  "picture": { "given": true, "width": 1536, "height": 616, "cells": [{ "frame": 119, "clipId": "clip-a" }] } }
```

没给图时最后一项是 `"picture": { "given": false, "why": "…" }`，没有尺寸也没有格子。没量完时多一项 `"unfinished": "Clips not fully measured yet: 29. …"`。

坏分两种来源，写法不同。能用的也可以带一句话：横竖混放写「180x320 picture fills 32% of the 320x180 frame」，由创作者定，Agent 不自己去裁。

| 谁判的 | 哪些 | 怎么说 |
|---|---|---|
| 程序量的 | 黑、白、解不开、缺素材、缺口（片尾多一段黑也算，另说是哪段配乐撑着）、素材不够长停在末帧、字幕出画、整条声音没声音 | 写进 `findings`，带数字 |
| 模型看图看的 | 人物变形、动作没做完、脸不像 | 只写在回话里，说「看起来」，不许说成确定，不进 `findings` |

判定线：黑、白连续 0.5 秒以上（更短的段按整段九成）；留边占画面 10% 以上才提一句；字幕框越界超过画面 1%；标题卡盖着的空隙不算缺口。

### 和动词线 §2.4

参数和返回同一份，两边对过（`docs/plan/2026-12-22-agent-edit-verbs.md` §2.4）。那边只写结论，理由在这里：

| 定的是 | 理由 |
|---|---|
| 图上写帧号和几分几秒（`frame 299 · 0:12.46`），逐段结果每行带 `time` | 工具统一用帧；创作者问的、听的都是第几秒，不让模型自己换算。用现成的 `frameTimecode`，写到 0.01 秒：格子总取每段最后一帧，只到 0.1 秒的话，空隙前那一帧会写成和空隙开头同一个时间 |
| 片段编号不写在图上，在 `cells` 里 | 编号太长，竖屏一格只有 246 像素，写不下；帧号在一张图里不会重 |
| 画面段和声音段都有行，一段可以多行；字幕只列坏的，另给 `captionsChecked` | 只坏结尾 1 秒的要拆成两行；60 条字幕全列要几千 token |
| 留边算能用，加一句占了多少 | 横竖混着放很常见；报成坏，Agent 会自己去裁，可能把人头裁掉 |
| 不报压没压到平台按钮区 | 默认字幕位置本来就在里面，会条条都报；平台官方没给统一的像素数 |
| 响度、静音段不做，只报整条没声音 | 响度要另跑一遍，单独做 |

### 工具必读清单

- 改名要搜技能和提示词：动词名没变；`frame` 的旧说法按下面的清单全改。
- 给不出图要给下一步：空时间轴、过期、模型不收图、FFmpeg 起不来，各带一句能照做的话。
- 「没有」和「过期」分开：分开。
- 走查参数：`check:walkthrough-tool-args`。
- 20 句用户会说的话：剪完帮我看一遍 / 有没有黑屏 / 中间是不是断了 / 字幕出去了吗 / 第三段后面怎么黑了 / 开头两秒是空的？ / 导出前检查一下 / 为什么这里有黑边 / 竖屏的塞进横屏了吧 / 最后一个镜头完整吗 / 有没有素材丢了 / 转场那里看着对吗 / 10 秒到 15 秒看一下 / 这条能直接发吗 / 配乐还在吗 / 结尾是不是卡住了 / 标题挡住脸了吗 / 每个镜头都给我看一眼 / 刚才改完有没有改坏 / 哪几秒能用
- 参考实现逐层对照：参数（Diffusion Studio 给时间点列表，我们给范围，因为模型不必先算点）；图（一致，最多 12 格）；检查（它分 error / warning，我们分能用 / 坏 / 没看过，因为创作者要的是哪几秒能留）。
- 只按通用标准：没有供应商特例。门岗：`check:model-schema`、`check:mcp-tool-refs`、`check:walkthrough-tool-args`。

### `frame` 的调用方，全部换掉

应用内：`verbs/readVerbs.ts`、`verbs/verbFieldProvenance.ts`、`timelineRead.ts`、`laneTimelineTools.ts`、`laneContextBudget.mts`、`capabilityExecutorRegistry.ts`、`capabilityApplyHandler.ts`、`residentToolDisplay.ts`、`modelFacingTools.ts`（靠「有没有 `frame`」猜是哪个动词，改成看 `target`）。
外部目录（放最后一个提交）：`mcpToolCatalog.ts`、`mcpParity.test.ts`。
测试和夹具：`laneOutboundWireEvidence`、`laneSupersededReads`、`timelineTransportAdapters`、`timelineRead`、`surfacePortPreloadBridge`、`projectCanvasReadSurface`、`timelineFrameRead`、`lane-history-compaction`、`agent-tool-face-usecases.json`、`model-face-baseline.json`、`mcp-lease-project-binding.e2e.mjs`、`timeline-frame-readback.e2e.mjs`、`tests/perf/video-experience/**`、`check-model-schema.node-test.mjs`、`evals/agent-editing/**`。
文档：`docs/guide/capability-core-cli-mcp.md`。
技能和提示词：搜过，没有写 `frame` 的。

## 要删的

| 这个 PR 删 | 行数 |
|---|---|
| `src/workbench/timeline/agent/timelineFrameRead.ts` 和测试：旧取帧 | 41 + 58 |
| `src/workbench/export/timelineFrameCanvas.ts` 和测试：渲染层那份画帧 | 273 + 214 |
| `tests/perf/video-experience/frameM2.mjs`、`frameReceiver.mjs` 和四个旧场景：没接进产品的第三套取帧原型 | 311 + 98 |

## 叠在哪个 PR 上

导出前把网页素材存到本机、删掉录屏导出：设计和实测在 `docs/fixes/2026-12-23-remote-media-export-direction-check.md` 和 `docs/plan/2026-12-23-export-one-render-path.md`。那个先合。

## ★9 验收与回滚

验收线照这张表跑，先把实现换成两种坏版本，两种都要红。

| 反例 | 期望 |
|---|---|
| 什么都不做：每段都报能用 | 红 |
| 全部拦下：每段都报坏 | 红 |
| 问整片，只给一格 | 红 |
| 每格错一帧 | 红 |
| 整条报坏、或整条报好（只有结尾 1 秒黑） | 红 |
| 素材里有黑但已经剪掉，仍报坏 | 红 |
| 配乐比画面长：不报片尾的黑、不说哪段配乐、把没那么长的声音也点名、看中间一截却说成片尾 | 红 |
| 没量到却写能用 | 红 |
| 夜景、淡入、转场、标题卡、手机竖拍、手动取景、横竖混放报坏 | 红 |
| 横竖混放一个字都不提 | 红 |
| 没给图，返回里却不写没给 | 红 |
| 到点没画完，却不说没给图、为什么、怎么再看、这次不算看过，少一句 | 红 |
| 画图没有时限，等到读工具超时 | 红 |
| 没量完，却不说还差几段、不能当成没问题、怎么补完，少一句 | 红 |
| 没量完就少给格子，或让一个打不开的素材弄丢整张图 | 红 |
| 再看一次把量过的又量一遍 | 红 |
| 一点没多量出来，还叫 Agent 一直重看 | 红 |
| 没量完那句话没送到应用内或外部的 Agent | 红 |
| 手机竖拍不按转正以后算，多说一句假的留边 | 红 |
| 问过片尾就拒绝，或时间轴变了还给旧画面 | 红 |
| 没给图，模型回话说「我看过画面了」 | 红 |
| 声音文件丢了不报 | 红 |
| 应用内和外部对同一范围给的图或行有一个字段不同 | 红 |
| 把整片那条路的滤镜字符串改了一个字 | 红 |
| 还是网页链接的段写成坏、或写成能用 | 红 |
| 用到网页链接的那一格给黑帧，或给缺了那一层的画面，或转场里还缺着前一段却照给 | 红 |
| 拿没存本机的时间轴搭清单去开始导出 | 编译红 |
| 坏图片、没有画面的视频不报 | 红 |
| 格子上或逐段结果里没写几分几秒，或写错 | 红 |
| 清单里的素材没有地址，导出却点名一个内部占位名 | 红 |

还要在真 App 里看：播放时跑一次，预览不掉帧。

**没验证**：真模型会不会自己来看、说得对不对。等评测额度充值后放进剪辑评测里量：问「第 12 秒是不是空了」「剪完了吗」这类题，记它看没看、说的那几秒和逐段结果对不对得上。

回滚：整个 PR 一起退。不动存档，退回去没有东西要迁。

### 功能分类
- [ ] 新界面 / 改交互
- [ ] 花钱
- [x] 长跑 / 可打断
- [x] Agent 行为
- [ ] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [ ] 数据格式
- [x] 新增功能 / 性能
