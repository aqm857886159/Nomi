# 设计卡：时间轴编辑规则收成一套（剪辑主线第 0 步，第 1 个 PR）

- 状态：停点 1，只有设计、普查和会红的测试，产品代码一行没改。协调点头后才实现。
- 普查基线：`origin/main` 的 `904f0143c3`。下面的行号都是这个提交上的。
- 会红的测试：`src/workbench/timeline/timelineManualAgentParity.test.tsx`，20 条，在 main 上 17 红 3 绿。
- 方向检查：`docs/engineering/direction-checks/2026-12-22-timeline-edit-rules-one-home.md`

```
改动名：时间轴编辑规则收成一套    线：I-timeline-kernel    类别：[其他]（不花钱、不长跑、没有新界面）
```

## 先查别人

1. **OpenTimelineIO 的编辑算法（最好的一家：影视行业交换格式的标准库，十个操作的语义写成了接口文档，并各有逐帧的官方测试）** · [editAlgorithm.h](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h) 与同目录 `.cpp`（两份都读完） · 编辑规则只有一份纯函数，界面不参与；轨道是「片段和空隙首尾相接」的序列，所以删除留不留空隙是一个参数，不是两套代码 · **改了**：删除、合拢合成一个操作加一个参数；**确认了**：裁剪要受素材长度和邻居两头约束。
2. **OpenCut classic（MIT，已归档）** · [compute-resize.ts](https://github.com/OpenCut-app/OpenCut/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/timeline/group-resize/compute-resize.ts) · 左边最多拉到「左邻居」和「素材开头」里更靠右的一个，右边最多拉到「右邻居」和「素材剩余长度」里更靠左的一个 · **改了**：我们两边各错一半，左边照 Agent 现在的写法，右边照手动现在的写法。
3. **OpenCut classic 的写入口** · [commands.ts](https://github.com/OpenCut-app/OpenCut/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/core/managers/commands.ts) · 所有改动只能走 `CommandManager.execute`，进门就记撤销 · **改了**：撤销不再由每个动作自己记得写，放进唯一的提交口。
4. **LTX Desktop（Apache-2.0）** · [editor-actions.ts](https://github.com/Lightricks/LTX-Desktop/blob/3755938babe6c98ec6a5d175690f18d691acbe26/frontend/views/editor/editor-actions.ts) 与 `editor-store.tsx` · 每个动作统一套一层 `setStateWithHistory`，前后快照不同就记一步 · **确认了**：「漏记撤销」应当在结构上做不出来。它的左边裁剪和我们手动侧有同一个毛病（`resizeClip` 不看素材开头），这一条不学。
5. **`timeline-ts` 0.19.1（Apache-2.0，OpenTimelineIO 的 TypeScript 移植）** · [npm](https://www.npmjs.com/package/timeline-ts) · 十个操作齐全，能在界面进程里跑 · **没接**：它的 `trim` 不守素材边界（实测 200 帧素材能拉成 360 帧），轨道模型和我们的存盘格式不同，2026-12-03 才发布。登记成候选 `timeline-ts-edit-parity`，收口后拿它当对照尺子。理由见方向检查第 5 节。

出口：不涉及：没有新增、扩大或挪动会挡住人的保护。方向相反：现在 Agent 撞到别的片段会被拒，改完能放下。

**我们哪里绕开了它（内核 / OTIO 语义）**：手动侧 `src/workbench/timeline/timelineEdit.ts`（13 个写函数）、`timelineTextEdit.ts`（7 个）、`workbenchStore.ts` 里直接写转场和静音的 3 处、放上时间轴的 `adoption/adoptionApply.ts` 的 `insertClips`、剪辑节点的 `clipNodeSequence.ts` 的 `compactTimeline`，都没走内核。

## 五格

| 格 | 结论 | 证据 |
|---|---|---|
| ★1 用户怎么用 | 当我在剪一条片子，我想拖、点、让 Agent 改、在画布剪辑节点里改都得到同一个结果，以便不用记「哪种改法会出什么事」。真实任务：① 给配音加淡入淡出后切开，再继续剪；② 把同一张图连着放两次，删掉其中一段；③ 把裁掉的结尾再拉回来，手动和 Agent 各一次。不做：多轨、图片进视频轨、Agent 新增「放上轨 / 换来源 / 改画幅 / roll」（下一个 PR）、任何看得见的样子。指标：对拍测试 17 红变 0；能写时间轴内容的地方从 38 处变 1 处 | 量具：`pnpm exec vitest run src/workbench/timeline/timelineManualAgentParity.test.tsx`；写入口计数见「谁能写时间轴」 |
| ★1b 连带界面 | Agent 回执：撞到别的片段从「失败」变成「已移动」，用现成的成功文案，不新增（推断，停点 2 看真回执）。撤销按钮：只做过画面取景、字幕大小、对齐到镜头的，现在是灰的，改后能点 | `TimelinePanel.tsx:124`、`:411`；人工 |
| ★1c 老用户 | 存盘格式不动，`version` 仍是 1，退回上一版照样打得开。风险只有一个：内核会拒绝整条「本来就不合法」的时间轴，今天的载入不修这些。实测载入后仍在的：片段编号重复、片段重叠、转场指着不存在的片段；字幕重叠和过长的淡入淡出会被修好。所以载入时要补一步修复（见「要协调定」第 1 件），否则手动也会跟着拒绝，老项目反而更难改。停点 2 用真实旧版本的数据验 | 探针：`normalizeTimeline` 后跑 `validateTimeline`；`timelineMath.ts:139` |
| ★2 谁说了算 | 内容与规则归 `kernel/timelineKernel.ts`；实时播放头归 `setTimelinePlayhead`（概念 `timeline.playhead-state`）；拖动落位归 `insertInOrder`（概念 `timeline.drop-placement`）。这个「1」靠「别处拿不到原料」保持：仓库状态里的时间轴改成只有内核能盖章的类型，别处写不进去 | `node scripts/door-map.mjs applyTimelineOperations`；「谁能写时间轴」 |
| ★3 源头无错与单源演进 | 换一种做法：手动侧整套删掉，全部改调内核；内核里错的那几条同时改对。不沿原方向补（时间轴目录、工作台状态和剪辑节点 60 天里已有 30 个修复提交）。以前定的「Agent 移动撞片段仍报错」（概念 `timeline.drop-placement` 的说明）不再服务创作者，一并替换。做法见「怎么在源头做不出来」 | `git log --full-history --since=60.days --oneline --no-merges -- src/workbench/timeline src/workbench/workbenchStore.ts 'src/workbench/generationCanvas/nodes/clipNode*.ts' \| grep -cE '^[0-9a-f]+ fix'`（30）；`check:self-written` |
| ★4 全状态 | 空时间轴：照旧。成功：三个入口结果相同。不成立的动作（切在片段外、裁到底）：什么都不变，Agent 收到原因，手动不弹东西。拖动中途取消：回到拖之前，不留撤销步。其余（加载、过期、能力不可用）：不适用：没有异步和模型参与。不改界面，拍板图不适用 | `timelineGesture.test.ts`；对拍测试 |
| ★7 性能（现在先记下，停点 2 必交） | 拖动片段今天已经每帧跑内核；裁剪和字幕会新变成每帧跑内核。最坏规模照现有场景 24 段，预算帧间隔 p95 ≤33ms、超过 50ms 的长任务 0 个 | `pnpm run perf:scenarios -- --id timeline-trim-history`（登记基线 p95 24.2ms，2026-11-23）；改后数：未测 |
| ★9 验收与回滚 | 见「验收清单与反例」。回滚：revert 这一个 PR，数据不用回退 | 对拍测试；`git revert` |

## 5 处分叉：在 main 上的实测

| # | 提案里的说法 | main 上的结果 | 现在手动 | 现在 Agent | 建议统一成 | 创作者会感到 |
|---|---|---|---|---|---|---|
| 1 | 移动：避让 vs 硬拒 | **复现** | 插进去，后面的顺移 | 报 `move_overlap`，什么都没动 | 手动这套（`insertInOrder`） | 让 Agent「把第三段挪到前面」不再失败 |
| 2 | 删除：`removeTimelineClip` 漏记撤销 | **用户碰不到**：这个函数没有任何产品代码调用。Delete 键、右键、Agent 三者结果相同，都能一步撤销 | 留空隙；⇧Delete 合拢 | 同左，带 `ripple` 合拢 | 现状，死函数删掉 | 没有变化 |
| 3 | 切开：静默收到边界内 | **说法复现不了**：切在片段外时手动什么都不做，不会收到边界。但同一个动作上另有真毛病（下一行） | 什么都不做 | 报 `split_out_of_range` | 都不改内容，Agent 拿到原因 | 没有变化 |
| 3b | （新发现）切开带淡入淡出的片段 | **复现** | 切成了，但淡入淡出加起来比片段还长，**之后拖动、右键删除都没反应，Agent 也全被拒** | 切不开 | 淡入归左半、淡出归右半，各自收到片段长度以内 | 加过淡入淡出的配音切开后还能接着剪 |
| 4 | 裁剪：左边没守住素材开头 | **复现** | 左边能拉出 90 帧，素材只有 70 帧 | 左边正确 | 左边照 Agent | 左边拉到素材开头就停，不再拉出没画面的一段 |
| 4b | （新发现）右边裁掉的拉回来 | **复现**，错的是内核 | 拉得回来 | 拉不回来 | 右边照手动 | 让 Agent「把结尾放长一点」能成 |
| 5 | 字幕拉长不防重叠 | **复现** | 压住下一条；没重开前 Agent 的任何修改都会失败，重开后下一条被悄悄往后挪 | 整条字幕跳到别处，还报成功 | 拉到下一条开头就停 | 字幕不会叠，也不会自己跑 |

普查时顺带发现、同一个根因的（都有会红的测试）：

| 现象 | 创作者怎么碰到 |
|---|---|
| **同一份素材在素材库点两次「加到末尾」，两段拿到同一个编号** | 之后拖动、右键删除没反应；裁一段两段一起变；按 Delete 两段一起没；Agent 改不了。原因：编号里带的是固定的第 0 帧（`addAssetToTimeline.ts:98`） |
| 画面取景、字幕大小、右键「对齐到所在镜头」撤销不了 | 做完按撤销，没反应或退掉更早的一步 |
| 同一个节点放在开头、拖走、再放到开头，第二次放不上 | 提示「时间轴已变化」，重试仍然一样 |
| 一起删掉两个相邻节点再撤销，中间的转场变成两条 | 之后转场改不干净 |
| 移动或切开后，转场指着已经不挨着的片段 | 转场位置不对或不出现 |

只从代码看出、没写测试的：吸附用的是存盘那份播放头，不是正在走的那个（探针实测播放头在 100、吸附点在 0）；裁剪碰到邻居后往回拉，手柄会和鼠标错开。

## 要协调定的事

**1. 老项目里已经重复的编号，载入时给第二段换一个新编号。推荐：换。** 任务书写了「老片段 id 一个不动」，但重复的编号留着，那两段永远拖不动。只动重复的第二段及以后，第一段和其他片段不动，转场留在第一段上。不同意的话，这类项目只能一直坏着。

**2. 「同一素材放两次」要不要抢在重构前单独修。推荐：先修。** 两处构造编号改成随机，约十行；老用户现在就会碰到，重构还要些时间。

**3. 撞到别的片段。推荐：Agent 和剪辑节点都用预览页现在的拖动规则。** 预览页拖动的手感不变。微移每次 1 帧，实测结果和拖动规则一样，跟着收，不会有感觉。

```
原来            a[0,60)  b[60,120)  空  c[150,210)      动作：把 c 移到第 20 帧
预览页拖动      a[0,60)  c[60,120)  b[120,180)          插进去
Agent 现在      不动，报错                               → 改成上一行
剪辑节点现在    a[0,60)  b[60,120)  c[120,180)          → 改成预览页那一行
```

**4. 剪辑节点里删一段。推荐：和预览页一样留空隙，⇧Delete 才合拢。** 代价：习惯了节点里自动合拢的人会看到空隙；⇧Delete 在节点里现在按了没反应，要一起接上（`ClipNode.tsx:495` 旁边加一行，不碰键盘监听）。另一个选择是只合拢被删的这一段，好处是不留空隙，代价是同一个 Delete 键在两个地方结果不同。

```
原来            a[0,60)  b[60,120)  空30  c[150,210)    动作：删 b
预览页 Delete   a[0,60)  空90              c[150,210)
预览页 ⇧Delete  a[0,60)  空30  c[90,150)
剪辑节点现在    a[0,60)  c[60,120)                       连创作者自己留的 30 帧空隙也没了
```

**5. Agent 改字幕时间。推荐：只改时长的，拉到下一条开头为止；整条挪走的，照旧找最近的空位。**

```
原来            t1[0,30)  t2[40,70)                     动作：t1 改成 0–60
Agent 现在      t2[40,70)  t1[70,130)                   整条跳走，还说成功
建议            t1[0,40)  t2[40,70)                     回执写明实际停在 40
```

**6. 裁剪手柄错位。推荐：这次一起改。** 按「从按下那一刻算总共拖了多少」来裁，不再一小步一小步累加。现在：右边往外拖 40 帧，碰到邻居只长了 10 帧，鼠标再退回原处，片段反而比原来短 30 帧。改后：鼠标退回原处，片段也回到原样。（状态层实测；真窗口没跑。）

**7. 「放上时间轴」的规则这个 PR 就进内核。推荐：进，但不给 Agent 开新操作。** 它自己有一套插入和重叠检查，不收进来，「能写的地方只剩 1 处」就做不到。给 Agent 开放留在下一个 PR。

## 怎么在源头做不出来

`workbenchStore` 里 `timeline` 的类型从 `TimelineState` 换成只有内核能造的 `KernelTimeline`：

```ts
declare class KernelStamp { private readonly stampedByKernel: true }
export type KernelTimeline = TimelineState & KernelStamp
```

- `{ ...state.timeline, tracks }` 展开后印章丢失，写回去编译不过。已单独验证：展开写和直接写对象都被编译器拒绝。
- 内核只给三扇门：载入（清洗加修复）、改（一组操作，和 Agent 同一个入口）、整份放回（撤销、补偿）。缩放这类不算内容的，用内核给的一个小函数。
- 撤销记在提交口：内容变了就记一步，一次手势合成一步。动作自己不再写「记撤销」。
- 还剩一个口子：有人写 `as KernelTimeline` 强转。停点 2 加一条检查，内核目录以外出现这个写法就红。
- 剪辑节点的混合轨（图片和视频在一条轨上）现在靠临时改类型骗过规则。内核按「这条轨收哪些类型」判断，节点传自己的，骗法删掉；节点的存法不动。

## 谁能写时间轴（编译器数出来的）

做法：把 `workbenchStore.ts` 和 `timelineClipWritesSlice.ts` 里 `timeline` 字段改成 `KernelTimeline`，跑 `node_modules/.bin/tsc -p tsconfig.json --noEmit`，每个报错就是一处绕过内核的写入。实测 39 个报错、4 个文件，其中 `workbenchStore.ts:277` 只是整个对象的汇总，所以是 **38 处**。停点 2 完成后这个数是 0，内核是唯一的 1。

| 文件 | 处 | 位置 |
|---|---|---|
| `workbenchStore.ts` | 32 | 撤销重做、整份放入、画幅 / 清晰度 / 质量、放片段、拖、成组移、删（3 个）、转场（2 个）、静音、节点删 / 恢复 / 更新（3 个）、裁、切、复制、微移、缩放（2 个）、字幕（7 个） |
| `timelineClipWritesSlice.ts` | 3 | 手势取消、取景、声音 |
| `adoption/adoptionStorePorts.ts` | 2 | 提交、失败补偿 |
| `workbenchStoreLifetime.ts` | 1 | 切项目清空 |

内核目录以外自己写着编辑规则的函数：`timelineEdit.ts` 13、`timelineTextEdit.ts` 7、`workbenchStore.ts` 3、`clipNodeSequence.ts` 3、`timelineMath.ts` 3（载入清洗）、`adoptionApply.ts` 2、`buildClipFromGenerationNode.ts` 1（重新生成后换结果）、`projectMediaMigration.ts` 1（载入时换素材地址）。

## 42 种时间轴表示

判法：**派生视图** = 从真源算出来或整份复制，自己不改内容；**可写副本** = 自己存一份会被单独改再写回的内容，或自己带一套改内容的规则。
结果：真源 1（01）；**可写副本 3（02、07、08）**；派生视图 36；已并进真源 1（03）；不是时间轴内容 1（04）。
路径缩写：W = `src/workbench`，T = `W/timeline`，P = `W/preview`，E = `electron/export`，A = `electron/shared/agentCapabilities`。

| # | 表示 | 现在的位置 | 判定 | 真源 / 处置 |
|---|---|---|---|---|
| 01 | 主时间轴 | T/timelineTypes.ts:82 | 唯一真源 | 类型换成只有内核能盖章 |
| 02 | 实时播放头 | W/workbenchStore.ts:123 | **可写副本**（视图状态） | 和存盘的 `timeline.playheadFrame` 是两份，吸附读错了那份。以实时那份为准，存盘时才写进去；吸附改读实时那份 |
| 03 | 项目画幅 | P/previewAspectRatios.ts（旧） | 已并进 01 | 现在是时间轴自己的字段（`composition.ts:83`），不用再做 |
| 04 | 编辑区布局 | P/panelLayout.ts:11 | 不是时间轴内容 | 面板大小，另有主人，不动 |
| 05 | 规范化与内容版本 | T/kernel/timelineKernel.ts:120、646、652 | 派生视图 | 01 |
| 06 | 撤销快照 | W/history/historyMiddleware.ts:78 | 派生视图 | 01 的整份快照，只整份放回 |
| 07 | 删节点时的暂存 | T/timelineEdit.ts:167 | **可写副本** | 存着摘下的片段，之后拼回去，转场会拼出两份。规则进内核，每条转场只存一次 |
| 08 | 放上时间轴的提案 | W/adoption/adoptionTypes.ts:30、51 | **可写副本**（规则） | 提案本身是记录；`buildAdoptedTimeline` 是第二套插入规则，进内核 |
| 09 | 保存内容 | W/project/workbenchProjectContent.ts:7 | 派生视图 | 01 加实时播放头 |
| 10 | 保存队列 | W/project/workbenchProjectSession.ts:183 | 派生视图 | 09 的快照 |
| 11 | 项目记录 | W/project/projectRecordSchema.ts:132、151 | 派生视图 | 01 的存盘形态，只在载入时整份读回 |
| 12 | 项目文件与备份 | electron/workspace/workspacePaths.ts:161、166 | 派生视图 | 11，只整份恢复 |
| 13 | 素材是否还在用 | W/assets/projectLivenessContent.ts:47 | 派生视图 | 01、06、07 |
| 14 | 当前帧的片段和文字 | T/timelineMath.ts:236、243 | 派生视图 | 01、02 |
| 15 | 舞台渲染键 | P/previewStageSnapshot.ts:13 | 派生视图 | 01、02 |
| 16 | 媒体同步状态 | P/previewMediaSync.ts:28、52 | 派生视图 | 02 与播放器时钟 |
| 17 | 取景几何 | P/previewStageLayout.ts:6、previewMediaFraming.ts:15 | 派生视图 | 01 |
| 18 | 当前转场 | T/timelineTransition.ts:8 | 派生视图 | 01 |
| 19 | 播放地址 | T/timelinePlaybackUrl.ts:38 | 派生视图 | 01 与画布节点 |
| 20 | 缩略预览 | T/TimelineMiniPreview.tsx:22、W/generation/TimelineStrip.tsx:12 | 派生视图 | 01 |
| 21 | 片段缩略与接缝 | T/timelineClipPreview.ts:8、timelineVisualFeedback.ts:29 | 派生视图 | 01 |
| 22 | 吸附点与落点预览 | T/snapping/snapPoints.ts:19、timelineDropFeedback.ts:32 | 派生视图 | 不写内容，但自己重算了一遍落位规则；改成问内核「放这里会怎样」 |
| 23 | 导出请求 | W/export/exportTypes.ts:77 | 派生视图 | 01、19 |
| 24 | 文字图片 | W/export/exportTypes.ts:69 | 派生视图 | 01 |
| 25 | 导出图层与缓存 | W/export/timelineWebmExport.ts:20、44 | 派生视图 | 01、19 |
| 26 | 录制临时文件 | E/exportTempInput.ts:7 | 派生视图 | 25 |
| 27 | 执行清单 | E/exportManifest.ts:5 | 派生视图 | 23 |
| 28 | 导出规划 | E/exportPlanner.ts:18 | 派生视图 | 27 |
| 29 | 滤镜图 | E/ffmpegFiltergraph.ts:18 | 派生视图 | 27 |
| 30 | 审计清单 | E/exportAuditManifest.ts:22 | 派生视图 | 27 |
| 31 | WebM 执行清单 | E/exportAuditManifest.ts:198 | 派生视图 | 30 |
| 32 | 导出任务 | E/exportJobManager.ts:76 | 派生视图 | 导出那一刻的记录 |
| 33 | 导出任务存盘 | E/exportJobStore.ts:20 | 派生视图 | 32 |
| 34 | Agent 读到的整条轴 | A/timelineRead.ts:296、T/agent/timelineCapabilityTarget.ts:101 | 派生视图 | 01 |
| 35 | Agent 读到的一段 | A/timelineRead.ts:163 | 派生视图 | 34 |
| 36 | 单帧图片 | T/agent/timelineFrameRead.ts:25、A/timelineRead.ts:181 | 派生视图 | 25 |
| 37 | 编辑计划与预演 | A/timelineRead.ts:143、T/kernel/timelineKernel.ts:50 | 派生视图 | 计划是输入，预演由内核算 |
| 38 | 编辑差异 | T/agent/timelineCapabilityTarget.ts:148、A/timelineRead.ts:233 | 派生视图 | 37 |
| 39 | 提案色带与摘要 | T/agent/timelinePlanPreview.ts:14、timelinePlanSummary.ts:17 | 派生视图 | 37，已经走内核 |
| 40 | 对外工具的投影 | electron/capabilityCore/mcpCapabilityProjection.ts:264 | 派生视图 | 37、38 |
| 41 | 选区与素材引用 | W/ai/resident/residentContextSnapshot.ts:31、T/agent/mediaToolCall.ts:357 | 派生视图 | 01 |
| 42 | 成片合同 | P/timelineSubtitleTransitionContract.ts:32 | 派生视图 | 01 |

表外两条：画布剪辑节点的内容（`generationCanvas/nodes/clipNodeModel.ts:26`）是节点自己的作品，不是主时间轴的副本，存法不动，规则改用内核；它转成时间轴的那一步（同文件 :93）是派生视图。

## 谁调了哪个写操作（函数一级）

重跑：`for s in $(grep -oE "^export (async )?(function|const) [A-Za-z_]+" src/workbench/timeline/timelineEdit.ts | awk '{print $NF}'); do echo "== $s"; git grep -nw "$s" -- src electron | grep -vE "\.test\.tsx?:|import "; done`，换文件名即可数另外几份。单个符号用 `node scripts/door-map.mjs <符号>`。store = `workbenchStore.ts`，slice = `timelineClipWritesSlice.ts`，seq = `clipNodeSequence.ts`。

| 现在的写函数 | 谁在调 | 去处 |
|---|---|---|
| `addClipAtFrame` | store:445 | 内核「放片段」 |
| `moveClipToLegalFrame` | seq:97 | 删，用 `insertInOrder` |
| `applyClipStartFrames` / `clampGroupDelta` | store:467 / `TimelineClip.tsx`:207 | 内核「成组移动」 |
| `removeClipById` / `removeClipsByIds` | seq:129、store:494 / store:505 | 删，用内核 `remove` |
| `splitClipAtFrame` | seq:101、store:617 | 删，用内核 `split` |
| `duplicateClipById` | seq:143、store:629 | 内核「复制」 |
| `nudgeClipById` | seq:153、store:641 | 删，用 `insertInOrder` |
| `resizeClipEdge` | `clipNodeDragModel.ts`:97、seq:105、store:607 | 删，用内核 `trim` |
| `setClipFraming` | `timelineKernel.ts`:562、slice:59 | 搬进内核，反向引用消失 |
| `detachClipsBySourceNodeIds` / `stashDetachedClips` / `takeDetachedClips` / `reattachClips` | store:571 / 577 / 585 / 587 | 内核「摘下 / 放回」 |
| `updateClipsBySourceNodeId` | store:595 | 内核「换结果」 |
| `withClipStartFrame` / `resolveLegalInsertStart` | `timelineDropFeedback.ts`:43 / 45 | 删，问内核 |
| `resolveLegalStartFrame` | `clipNodeDragModel.ts`:69 | 删，问内核 |
| `addTextClip` / `moveTextClip` / `resizeTextClip` | store:708 / 727 / 740 | 内核 `text` |
| `updateTextClipText` / `updateTextClipFont` / `updateTextClipTransform` / `removeTextClip` | store:719 / 779 / 768 / 750，内核:528 / 514 / 513 / 527 | 搬进内核 |
| store 直接写转场 / 静音 | store:531、546 / 557 | 内核 `transition` / 新增一条「静音」 |
| `buildAdoptedTimeline` ← `applyAdoption` | `adoptGenerationNode.ts`:150、`adoptStoryboardBatch.ts`:245 | 内核「放片段」 |
| `compactTimeline` / `editMixedVisualTrack` | seq 内部 | 删 |
| `applyTimelineOperations` | `timelineCapabilityTarget.ts`:171、283，`timelinePlanPreview.ts`:101 | 保留，唯一的「改」 |
| `applyTimelineOperation` | `timelineInsertInOrder.ts`:28、44、49，slice:69，store:520 | 收进内核内部 |
| `insertInOrder` | store:459 | 保留 |
| `setTimelineScale` | store:688、698 | 内核给的视图小函数 |

只换家、不改行为的几何函数（`frameToPixel`、`pixelToFrame`、`clientXToFrame`、`clipVisibleFrames`、`clampTimelineScale`、标尺两个）搬到 `kernel/timelineGeometry.ts`，用它们的有 `TimelineClip`、`TimelinePanel`、`TimelineTrack`、`TimelineTextTrack`、`TimelineSeamHandle`、`TimelineTransitionMarker`、`TimelinePlanPreviewLayer`、`resolveSnap`、`timelineDropFeedback`、`ClipNodeTimeline`、`clipNodeTimelineLayout`、`clipNodeDragModel`、`useNodeDragResize`、`canvasDragWriteback`。

界面动作从哪来（store 动作 ← 调用处；重跑：`git grep -nwE "<动作名>" -- src electron | grep -vE "workbenchStore.ts|timelineClipWritesSlice.ts|\.test\.tsx?:"`）：

| store 动作 | 调用处 | 记撤销 |
|---|---|---|
| `dragTimelineClipTo` / `moveTimelineClips` / `resizeTimelineClip` | `TimelineClip`:217 / 214 / 108 | 手势起点记 |
| `removeSelectedTimelineClips` / `removeTimelineClips` | `TimelinePanel`:119、238、406、`timelineShortcuts`:128 / `TimelineContextMenu`:82–90、`TimelinePanel`:244、`timelineShortcuts`:138–143 | 记 |
| `removeTimelineClip`、`restoreTimeline` | **没有产品调用方，直接删** | 前者不记 |
| `splitTimelineClip` / `duplicateTimelineClip` / `nudgeTimelineClip` | `TimelineClip`:336、`TimelineContextMenu`:73、74、`TimelinePanel`:239–241、404、405、`timelineShortcuts`:129–131 | 记 |
| `addTimelineClipAtFrame` | `addAssetToTimeline`:88、108（← `AssetLibraryPanel`:389、`TimelineSecondaryAddRow`:106、132、轨道拖放） | 记 |
| `moveTimelineTextClip` / `resizeTimelineTextClip` | `TimelineTextTrack`:40 / 72；`TimelineContextMenu`:114 / 115 | 轨道拖动记，**右键对齐不记** |
| `updateTimelineTextClipTransform` | `TimelinePreview`:509、`TextClipFields`:23 | **不记** |
| `setTimelineClipFraming` | `TimelinePreview`:320、326、`PreviewInspector`:115 | **不记** |
| `updateTimelineTextClip` / `…Font` / `addTimelineTextClip` / `removeTimelineTextClip` | `TimelinePreview`:220 / `TextClipFields`:24 / `TimelinePreview`:198、`TimelineContextMenu`:98、`TimelineSecondaryAddRow`:48 / `TimelineContextMenu`:117、`TimelinePanel`:237、`timelineShortcuts`:127 | 记 |
| `setTimelineTransition` / `removeTimelineTransition` / `setTimelineTrackMuted` / `setTimelineClipAudio` | `ClipTransitionFields`:73、`TimelineContextMenu`:132、`TimelineSeamHandle`:51、`TimelineTransitionPicker`:58–75 / `TimelineContextMenu`:134、`TimelineTransitionPicker`:79 / `TimelineTrack`:248 / `PreviewInspector`:116、`TimelineContextMenu`:80 | 记 |
| `setCompositionAspect` / `…Resolution` / `…Quality` | `StoryboardPlanEditor`:522、`sendStoryboardToTimeline`:47、`PreviewInspector`:112 / 119 / 120 | 不记（项目设置，维持现状） |
| `reconcileTimelineForDeletedNodes` / `…Restored…` / `…Updated…` | `canvasGraphActions`:627、`canvasNodeActions`:362、578、`generationCanvasStore`:136 / `canvasDocumentCommit`:296 / `generationRunController`:409、582 | 不记（跟着画布撤销走） |
| 剪辑节点 8 个动作 | `ClipNode.tsx`:284、342、353、363、371、383、390 | 画布撤销，一次一步 |

## 对照 OpenTimelineIO 的十个操作

结构差别只有一个来源：它的轨道是片段和空隙首尾相接的序列，删掉一个东西后面自然跟上；我们存的是每段的起始帧，空隙是算出来的。存盘格式这次不动，所以「后面跟不跟上」要显式写。源码行号指 `8d601ce3` 的 `editAlgorithm.cpp`，测试行号指同一提交的 `tests/test_editAlgorithm.cpp`。

| 操作 | 照搬什么 | 哪里不同，为什么 | 能搬的官方用例 |
|---|---|---|---|
| overwrite :61 | 暂无这个动作 | 创作者拖动从不吃掉别的片段：每段是花钱生成的，盖掉等于丢画面 | 不搬 |
| insert :287 | 后面的整体后推 | 落在片段中间时它把那段切开，我们按中点决定插前还是插后：镜头是整段生成的，没人想拖一下把别的镜头切断 | insert_1–8（1168–1559）里「插在接缝、插在末尾」的几条；切开的不搬 |
| trim :398 | 只动自己，不挪别人 | 它不看素材长度，我们两头都停在素材边界：越界就是没有画面 | trim_1–3（1721、1760、1805） |
| slice :489 | 切在开头等于不切；切在外面报错；后半段是完整的一份 | 它把跨在切点上的转场删掉，我们让转场跟着挨着接缝的那半；淡入淡出要分给两半，它没有这个概念 | slice_1、slice_2（398、433） |
| slip :588 | 对应我们的 `source-window`：换取景段，长度不变，停在素材边界 | 无 | slip（1624） |
| slide :620 | 暂无 | 没有入口，也没人要；不为凑齐而写 | 不搬 |
| ripple :668 | 裁剪停在素材边界的算法 | **同名不同义**：它是「裁一段、后面跟上」，我们的 `ripple` 是「某帧之后整体平移」。改名会动 Agent 的操作名（不在本次范围），只在内核里写明 | ripple_1–4（1852–1893）里的边界值，用来验 `trim` |
| roll :719 | 暂无，下一个 PR | 届时照它：两边一起动，各留至少一帧 | roll_1–4（1907–1949），下一个 PR |
| fill :814 | 暂无 | 「放进空隙并对齐长度」没有入口 | 不搬 |
| remove :916 | 一个操作一个参数：留空隙或合拢 | 它不管转场，我们把指着被删片段的转场一起删：否则留下坏数据 | remove_0（2107） |

搬来的用例在文件头写明出处、提交号和 Apache-2.0。

## 第 3、4 条调研（这次不改）

**片段编号。** 现在编号由「来源 + 类型 + 起始帧」拼成：`buildClipFromAssetRef.ts:46`、`buildClipFromGenerationNode.ts:79`；切开和复制在后面加 `-split`、`-copy`，只在本轨内查重（`timelineKernel.ts:355`、`timelineEdit.ts:46`）。按截取、匹配、替换几种写法搜过，没有代码把主时间轴的片段编号拆开来读（导出的 `ffmpegFiltergraph.ts:113` 只是把特殊字符换掉），放上时间轴的防重记的是当时的编号、不重算，所以新片段改成随机编号是安全的（字幕已经是随机的）。剪辑节点里 `clip-` 前缀会被拆（`clipNodeSequence.ts:19`、`ClipNode.tsx:307`），它是节点自己的约定，不受影响。
注意：只换随机编号修不好「同一节点原位再放」。那条先被防重登记拦成「时间轴已变化」（`adoptionProposalRegistry.ts` 的 `lookupAdoptionProposal`），还要加一条：原来那段已经不在那个位置，就当成新的一次。

**片段从哪来（`sourceNodeId`）。** 写入有两种：画布节点编号（`buildClipFromGenerationNode.ts:112`）、`asset:素材编号`（`buildClipFromAssetRef.ts:42`，项目文件的素材编号就是相对路径）。提案里的三种写法落到同一个字段上，读的地方各猜各的：

| 读的地方 | 怎么猜 |
|---|---|
| `mediaToolCall.ts:353` | 三种都试，还先比素材地址 |
| `timelinePlaybackUrl.ts:15`、`TimelineClip.tsx:41`、`TimelinePanel.tsx:353` | 只当节点编号，找不到就算没有 |
| `timelineEdit.ts:188`、`:274` | 只当节点编号，相等才算 |
| `renderManifest.ts:110`、`:131` | 不分辨，直接当素材编号 |
| `timelineSubtitleTransitionContract.ts:58` | 不分辨，直接当镜头编号 |
| `previewVideoStagePlan.ts:48` | 只比前后两段是否相同 |

建议下一步加一个读取函数，返回 `{ 类型: 画布节点, 编号 }` 或 `{ 类型: 素材, 路径 }`，字段不动。推断、没实测：从素材库拖进来的画布产物，编号是 `asset:节点:结果`，删掉那个节点时时间轴上这段不会跟着摘。

## 验收清单与反例（动手前冻结）

| 判据 | 反例（把实现改坏） | 应当 | 停点 1 的结果 |
|---|---|---|---|
| 拖到空位，片段停在目标帧，手动与 Agent 相同 | 什么都不做：拖动直接返回 | 红 | 已跑，红；还原后绿 |
| 同上 | 全部拦下：内核对移动一律拒绝 | 红 | 已跑，红；还原后绿 |
| 删除留空隙 / 合拢，手动与 Agent 相同，一步撤销 | 什么都不做、全部拦下 | 红 | 已跑，红；还原后绿 |
| 撞片段、转场、切开、裁剪、字幕、撤销、编号、删节点恢复共 17 条 | main 现状就是反例 | 红 | 已跑，17 红，逐条核过红在要测的那个差别上 |
| `timelineEdit.ts` 不存在 | 留一个转发壳 | 红 | 停点 2 写 |
| 能绕过内核写时间轴的地方是 0 | 在 store 里展开写一次 `timeline` | 编译不过 | 类型单独验证过；接进产品在停点 2 |
| 载入坏的老项目后能改 | 去掉载入修复 | 红 | 停点 2 写，用真实旧版本数据 |
| 搬走的 6 份测试断言没放宽 | 改松任一断言 | 逐条对照原文件 | 停点 2 |
| 自写登记的行数净减少，上限不上调 | — | `check:self-written` | 停点 2 |

重跑 main 上的红：`pnpm exec vitest run src/workbench/timeline/timelineManualAgentParity.test.tsx`。

## 停点 2 前要跑的走查（这次只列名单）

不改任何看得见的样子，但这些元素背后的动作全换了。找法：`git grep -l -- "<标记>" -- tests/ux`，标记为 `workbench-timeline-clip`、`data-clip-id`、`data-track-type`、`timeline-track`、`data-clip-node`。

- 主时间轴：`adoption-bridge`、`agent-runtime-video-export`、`agent-selection-one-home`、`agent-timeline-ops`、`agent-timeline-receipt`、`arrange-draft-cta`、`asset-video-preview`、`audio-timeline`、`clip-drop-zoom`、`clip-gesture-ownership`、`dark-journey`、`editing-panel-system`、`editing-real-user-pass`、`i18n-sweep`、`ia-audit-shots`、`layout-timeline-panel-span`、`node-timeline-toolbar`、`preview-control-scope`、`preview-narrow-panels`、`project-readonly-open`、`shell-redesign`、`timeline-context-menu`、`timeline-drag-real-shape`、`timeline-toolbar-row`、`timeline-visual-feedback`、`video-ops`、`modal-input-priority`、`canvas-frame`（均为 `.walk.mjs`），`process-feedback-electron.e2e.mjs`、`notification-local-feedback.e2e.mjs`，全量检查里的 `m5-timeline-undo.json`。
- 剪辑节点：`clip-node-editing`、`clip-drop-zoom`、`clip-gesture-ownership`、`clip-label-under-handle`。
- 没有走查量到的：字幕轨（没有任何走查用 `timeline-text-track`），停点 2 补一条。

## 停点 2 的登记改动

- `docs/engineering/self-written.json` 的 `timeline-edit-operations`、`timeline-text-overlay`、`timeline-gesture-review`：去掉删掉的文件。
- 概念：`canvas.node-timeline-bridge` 与 `project.session-persistence` 指着 `timelineEdit.ts` 的函数，改指内核；`timeline.drop-placement` 去掉「Agent 暂未接」。
- `electron/shared/agentCapabilities/**` 不动，操作名和参数都不变。
