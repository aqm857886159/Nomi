# 设计卡：时间轴编辑规则收成一套（剪辑主线第 0 步，第 1 个 PR）

- 状态：🚧 已实现，待另一条线验收。7 件事协调已拍板（见「已拍板的 7 件」）；实现时和这张卡不同的地方单列一节，以那一节为准。
- 普查基线：`origin/main` 的 `904f0143c3`。普查各节的行号和文件名都是动手前的样子，不随实现改。
- 会红的测试：`src/workbench/timeline/timelineManualAgentParity.test.tsx`，动手前 20 条里 17 红 3 绿；现在 24 条全绿。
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
6. **hello-pangea/dnd（Apache-2.0，react-beautiful-dnd 的接班，还在维护）** · [get-reorder-impact.ts](https://github.com/hello-pangea/dnd/blob/main/src/state/get-drag-impact/get-reorder-impact.ts) · 拖列表项换次序时，往后拿被拖那项的末尾、往前拿它的开头，去比别人的中点。原作者[写过为什么改](https://dev.to/alexandereardon/overhauling-our-collision-engine-962)：原来比被拖那项的中心，大块碰小块时次序会乱 · **改了**：我们原来也比中心，长的一段永远排不到短的前面，现在照它比边。**没照搬**：它的代码要记住谁已经让过位，因为它拿让位以后的位置再比，不记就会来回闪；我们每一帧都从按下时的位置算，没有这个问题。它过了中点才换，我们到了中点就换：5 秒的拖到 10 秒的开头，吸附线正好让末尾停在中点上，不换就弹回原处。

出口：不涉及：没有新增、扩大或挪动会挡住人的保护。方向相反：现在 Agent 撞到别的片段会被拒，改完能放下。

**我们哪里绕开了它（内核 / OTIO 语义）**：手动侧 `src/workbench/timeline/timelineEdit.ts`（13 个写函数）、`timelineTextEdit.ts`（7 个）、`workbenchStore.ts` 里直接写转场和静音的 3 处、放上时间轴的 `adoption/adoptionApply.ts` 的 `insertClips`、剪辑节点的 `clipNodeSequence.ts` 的 `compactTimeline`，都没走内核。

## 五格

| 格 | 结论 | 证据 |
|---|---|---|
| ★1 用户怎么用 | 当我在剪一条片子，我想拖、点、让 Agent 改、在画布剪辑节点里改都得到同一个结果，以便不用记「哪种改法会出什么事」。真实任务：① 给配音加淡入淡出后切开，再继续剪；② 把同一张图连着放两次，删掉其中一段；③ 把裁掉的结尾再拉回来，手动和 Agent 各一次。不做：多轨、图片进视频轨、Agent 新增「放上轨 / 换来源 / 改画幅 / roll」（下一个 PR）、任何看得见的样子。指标：对拍测试 17 红变 0；能写时间轴内容的地方从 38 处变 1 处 | 量具：`pnpm exec vitest run src/workbench/timeline/timelineManualAgentParity.test.tsx`；写入口计数见「谁能写时间轴」 |
| ★1b 连带界面 | Agent 回执：撞到别的片段从「失败」变成「已移动」。顺带挪动了哪几段由内核的返回结果带出来（`shiftedClips`），怎么显示归「Agent 改时间轴不用先问」那条线的回执，不放确认卡。撤销按钮：只做过画面取景、字幕大小、对齐到镜头的，现在是灰的，改后能点 | `TimelinePanel.tsx:124`、`:411`；人工 |
| ★1c 老用户 | 存盘格式不动，`version` 仍是 1，退回上一版照样打得开。风险只有一个：内核原来会拒绝整条「本来就不合法」的时间轴，手动也跟着走内核的话，老项目反而更难改。现在载入时把重复的编号分开（「已拍板的 7 件」第 1 件），其余老毛病照原样读入，编辑时只拒绝这一步新带来的错误。打开不改就关，文件一个字节不变 | `projectPersistenceService.test.ts` 用真实 0.24.1 项目；`timelineSavedForm.test.ts` |
| ★2 谁说了算 | 内容与规则归 `kernel/timelineKernel.ts`；实时播放头归 `setTimelinePlayhead`（概念 `timeline.playhead-state`）；拖动落位归 `insertInOrder`（概念 `timeline.drop-placement`）。这个「1」靠「别处拿不到原料」保持：仓库状态里的时间轴改成只有内核能盖章的类型，别处写不进去 | `node scripts/door-map.mjs applyTimelineOperations`；「谁能写时间轴」 |
| ★3 源头无错与单源演进 | 换一种做法：手动侧整套删掉，全部改调内核；内核里错的那几条同时改对。不沿原方向补（时间轴目录、工作台状态和剪辑节点 60 天里已有 30 个修复提交）。以前定的「Agent 移动撞片段仍报错」（概念 `timeline.drop-placement` 的说明）不再服务创作者，一并替换。做法见「怎么在源头做不出来」 | `git log --full-history --since=60.days --oneline --no-merges -- src/workbench/timeline src/workbench/workbenchStore.ts 'src/workbench/generationCanvas/nodes/clipNode*.ts' \| grep -cE '^[0-9a-f]+ fix'`（30）；`check:self-written` |
| ★4 全状态 | 空时间轴：照旧。成功：三个入口结果相同。不成立的动作（切在片段外、裁到底）：什么都不变，Agent 收到原因，手动不弹东西。拖动中途取消：回到拖之前，不留撤销步。其余（加载、过期、能力不可用）：不适用：没有异步和模型参与。不改界面，拍板图不适用 | `timelineGesture.test.ts`；对拍测试 |
| ★7 性能 | 拖动片段原来就每帧跑内核；裁剪和字幕新变成每帧跑内核。最坏规模照现有场景 24 段，预算帧间隔 p95 ≤33ms、超过 50ms 的长任务 0 个 | `pnpm run perf:scenarios -- --id timeline-trim-history`（登记基线 p95 24.2ms，2026-11-23）；改后 p95 中位数 13.3ms，长任务 0。拖 2 秒里脚本花的总毫秒见下表，新场景 `timeline-trim-script-400` 盯着它 |
| ★9 验收与回滚 | 见「验收清单与反例」。回滚：revert 这一个 PR，数据不用回退 | 对拍测试；`git revert` |

拖边缘 2 秒，脚本总毫秒（每轮 5 次取中位数；main 和改后交替各 3 轮，修前 1 轮，同一台机器，2026-12-23）：

| 时间轴 | main | 第一版 | 改后 |
|---|---|---|---|
| 24 段 | 229 | 720 | 168 |
| 48 段 | 219 | 699 | 154 |
| 400 段 | 690 | 970 | 216 |

第一版慢在每动一下都整份重写、整条重画，见「拖动时屏幕上画什么」那一行。400 段时另有一笔 main 也在付的：每动一下给每段的两头翻译一遍吸附标签，现在吸上了才翻译那一个。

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

## 已拍板的 7 件

**1. 老项目里已经重复的编号，载入时给第二段换一个新编号。已定：换。** 任务书写了「老片段 id 一个不动」，但重复的编号留着，那两段永远拖不动。只动重复的第二段及以后，第一段和其他片段不动，转场留在第一段上。
新编号必须每次算出来都一样：原编号加 `~2`、`~3`，撞到已有的就往后数，不用随机数。否则没保存就关掉再开，编号会变，之前记下的编号全部失效。字幕今天遇到重复编号就是随机换的（`timelineMath.ts:175`），一起改成这个算法。测试：同一份坏项目载入两次，编号相同。

**2. 「同一素材放两次」抢在重构前单独修。已定：先修。** 已单独做完（PR #2189，已合入），素材库那一处改成随机编号。画布节点那一处（`buildClipFromGenerationNode.ts:79`）留在这个 PR，因为还要一起改防重登记，见「片段编号」。

**3. 撞到别的片段。已定：Agent 和剪辑节点都用预览页现在的拖动规则。** 预览页拖动的手感不变。微移每次 1 帧，实测结果和拖动规则一样，跟着收，不会有感觉。

```
原来            a[0,60)  b[60,120)  空  c[150,210)      动作：把 c 移到第 20 帧
预览页拖动      a[0,60)  c[60,120)  b[120,180)          插进去
Agent 现在      不动，报错                               → 改成上一行
剪辑节点现在    a[0,60)  b[60,120)  c[120,180)          → 改成预览页那一行
```

顺带挪走了别的片段，结果里必须列出是哪几段、从哪到哪。做法：内核的返回结果带 `shiftedClips`（片段编号、名字、轨、挪动前后的起始帧）；给模型的结果格式不变，仍是原来那条提醒 `move_inserted`。连带一处：失败时现在拿第一条诊断当原因（`timelineCapabilityTarget.ts:287`），提醒排在前面就会报错原因，改成拿第一条 `error`。

**4. 剪辑节点里删一段。已定：拆出去，这次不改。** 节点仍自动合拢，预览页仍留空隙。同一个 `remove` 操作加一个只有我们自己的代码能填的参数 `closeAllGaps`，节点传、预览页不传；节点自带的那套合拢算法（`compactTimeline`）删掉。

```
原来            a[0,60)  b[60,120)  空30  c[150,210)    动作：删 b
预览页 Delete   a[0,60)  空90              c[150,210)
预览页 ⇧Delete  a[0,60)  空30  c[90,150)
剪辑节点现在    a[0,60)  c[60,120)                       连创作者自己留的 30 帧空隙也没了
```

**5. Agent 改字幕时间。已定：只改时长的，拉到下一条开头为止；整条挪走的，照旧找最近的空位。**

```
原来            t1[0,30)  t2[40,70)                     动作：t1 改成 0–60
Agent 现在      t2[40,70)  t1[70,130)                   整条跳走，还说成功
建议            t1[0,40)  t2[40,70)                     回执写明实际停在 40
```

**6. 裁剪手柄错位。已定：这次一起改。** 按「从按下那一刻算总共拖了多少」来裁，不再一小步一小步累加。现在：右边往外拖 40 帧，碰到邻居只长了 10 帧，鼠标再退回原处，片段反而比原来短 30 帧。改后：鼠标退回原处，片段也回到原样。（状态层实测；真窗口没跑。）

**7. 「放上时间轴」的规则这个 PR 就进内核。已定：进，这个 PR 不给 Agent 开放。** 它自己有一套插入和重叠检查，不收进来，「能写的地方只剩 1 处」就做不到。放上轨、换来源给模型填哪些参数，由工具设计线定；写在哪、怎么写见「操作表的写法」。

## 怎么在源头做不出来

`workbenchStore` 里 `timeline` 的类型从 `TimelineState` 换成只有内核能造的 `KernelTimeline`：

```ts
declare class KernelStamp { private readonly stampedByKernel: true }
export type KernelTimeline = TimelineState & KernelStamp
```

- `{ ...state.timeline, tracks }` 展开后印章丢失，写回去编译不过。已单独验证：展开写和直接写对象都被编译器拒绝。
- 内核只给三扇门：载入（清洗加修复）、改（一组操作，和 Agent 同一个入口）、整份放回（撤销、补偿）。缩放这类不算内容的，用内核给的一个小函数。
- 撤销记在提交口：内容变了就记一步，一次手势合成一步。动作自己不再写「记撤销」。
- 还剩一个口子：有人写 `as KernelTimeline` 强转。ESLint 规则 `timeline-kernel-stamp` 拦住：内核目录以外出现类型断言、类型谓词或给它换名字都红，测试文件也算在内。
- 剪辑节点的混合轨（图片和视频在一条轨上）现在靠临时改类型骗过规则。轨道改成按「画面 / 声音」分以后，这条轨本来就合法，骗法删掉；节点的存法不动。

## 轨道在内存里用什么形状（量完定的）

**定：内存里这次就用目标形状，存盘仍写 `version: 1`。** 轨道种类从「图片 / 视频 / 音频」改成「画面 / 声音」；默认还是那三条，编号不变；界面照旧三行。

数法和数 38 处写入一样：临时改 `TimelineTrackType`，编译应用加 59 份时间轴相关的测试，再逐条看；编译器看不见的用搜索补。electron、评测、走查只搜没编译。数的时候带着 #2189 那几行，`buildClipFromAssetRef.ts` 的行号可能差一两行。

| 以后再改要动哪些 | 产品代码 | 说明 |
|---|---|---|
| 含义要变 | 27 处，10 个文件 | 内核 4（`:73`、`:148`、`:149`、`:286`）、`TimelineTrack.tsx` 9、`addAssetToTimeline.ts` 5、`timelineTypes.ts` 3，其余 6 个文件各 1。其中 5 处编译能过但行为是错的：`timelineKernel.ts:149`、`:286`，`timelineMath.ts:153`，`addAssetToTimeline.ts:54`、`:56` |
| 编译器看不见 | 10 处 | 「一类只有一条轨」6 处：`adoptGenerationNode.ts:87`、`:98`，`adoptionApply.ts:32`、`:62`、`:81`，`addAssetToTimeline.ts:60`；对外要保留旧名 4 处：`timelineCapabilityTarget.ts:119`、`:203`，`renderManifest.ts:147`，`TimelineTrack.tsx:205` |
| 只换类型名 | 11 处 | 把轨道种类借来当素材种类用：`buildClipFromAssetRef.ts` 6、`addAssetToTimeline.ts` 2、`ClipNode.tsx` 2、`timelineMath.ts` 1 |
| 不用动 | 13 处 | 只问「是不是声音」的比较 |
| 测试 | 113 处，47 个文件 | 手写的内存时间轴。另有走查读 `data-track-type` 18 处（保留旧名就不用动）、脚本按种类找轨 9 行 |

- 要动的合计 48 处、16 个文件，远不止载入和存盘两扇门。其中 31 处在这个 PR 反正要改的文件里。38 处写入本身和形状无关，不用重接。
- 十个操作里只有 `move` 自己问轨道种类，但每个操作开头都要过整条校验，所以 `:149` 一处管着全部十个。
- 最硬的一条理由是剪辑节点：探针把一段视频加一张图片的节点交给今天的内核，`split` 直接被拒（`clip_track_type_mismatch`）；全是视频时能切。照今天的形状做，「改类型骗过规则」就得从两个操作扩到全部操作。

**放不进旧格式的情况：这次没有，前提是下面这张表守住。** 旧格式按轨道编号收片段，对不上的不报错、直接丢。探针实测：图片放进 `videoTrack` 再载入，图片没了；两条视频轨只剩一条。所以默认三条轨各写明存盘时叫什么，内核用同一张表决定收什么、存盘用它写旧名：

```ts
// timelineTypes.ts，替换现在的 TIMELINE_TRACK_DEFINITIONS
{ id: 'imageTrack', type: 'visual', savedType: 'image' },
{ id: 'videoTrack', type: 'visual', savedType: 'video' },
{ id: 'audioTrack', type: 'audio',  savedType: 'audio' },
```

- 编号在表里的轨只收 `savedType` 那一种；不在表里的按画面 / 声音收。剪辑节点那条轨换一个自己的编号（只在内存里，不存盘），所以能混排；谁都不用记得传参数。
- 存盘、给模型看的结果、导出清单、`data-track-type`、界面三行、内容版本号都从这张表取旧名，不各写各的。版本号的数值不变。
- 以后放开「图片进视频轨」、多条轨时，改这张表和存盘格式，内核的操作不动。
- 载入收旧名，内存里的收新名，是两件事：`normalizeTimeline` 现在两种都在喂（`adoptionApply.ts:150`、`adoptionStorePorts.ts:26`、`composition.ts:18`、`:31`），拆成「载入」和「内存整理」两个函数。

## 有多少处默认「一个项目只有一条时间轴」

| | 数 | 在哪 |
|---|---|---|
| 直接读写工作台那一条 | 读 134 处、写 38 处，33 个文件 | `workbenchStore.ts` 最多，其次 `timelineClipWritesSlice.ts`、`TimelineClip.tsx`、`adoptionStorePorts.ts`、`TimelinePanel.tsx`、`capabilityApplyHandler.ts` |
| 把时间轴当参数传进来 | 115 个函数，37 个文件 | 内核两份 24 个，`timelineEdit.ts` 16，`timelineTextEdit.ts` 7 |
| 画布剪辑节点（现成的第二条） | 直接碰工作台那条 0 处；`clipNodeSequence.ts` 4 个函数、`clipNodeDragModel.ts` 2 个收参数，`clipNodeModel.ts:93` 自己造一条 | 默认「只有第一条轨」8 处 `tracks[0]`：`ClipNode.tsx:111`、`:285`、`:343`、`:354`，`ClipNodeTimeline.tsx:413`，`clipNodeSequence.ts:176`，`clipNodeTimelineLayout.ts:58`、`:87` |

读和当参数传是用编译器的类型数的，写用的是盖章那次的数。

**内核的操作是不是只吃传进来的那条：是。** 两份内核文件的函数都从参数拿时间轴；从它们一路引用到的 47 个仓库文件里没有任何仓库状态（store）。唯一够到全局的是默认字幕文字取翻译（`textLayout.ts:1`），和时间轴无关，搬家时留在内核外。

**今天的内核吃不吃得下第二条时间轴：图片和视频混排时吃不下。** 要改：`timelineKernel.ts:149`、`:286`（换形状后按画面 / 声音判断）；`clipNodeModel.ts:127`（换编号和种类）；`clipNodeSequence.ts:71–93`（骗法删掉）。8 处 `tracks[0]` 不用动，节点本来就只有一条轨。

绑死在一条上的是仓库状态这一侧（读、提交、撤销）。这次不为多条时间轴预先造东西：内核收什么改什么，工作台和节点各自提交、各自撤销。

## 操作表的写法

动手前的真源是给模型看的参数说明 `electron/shared/agentCapabilities/timelineRead.ts:124–141`（各行在 `:18–121`），内核的类型从它反推（`timelineKernel.ts:11–15`）。现在倒过来：操作表是真源，给模型看的从表里导出。

新家 `electron/shared/timeline/timelineOperations.ts`（electron 引用不到 `src/`，所以放 shared）。模型能用的操作一行一个，同一个操作有几种填法就列几份：

```ts
const TIMELINE_OPERATIONS = {
  move:   [moveOperationSchema],
  remove: [/* 单个 */, /* 多个 */],
  // ……今天的十个，顺序不变
}
```

只有我们自己代码用的，写在内核 `timelineOperationRules.ts` 的 `HostOperations` 里：`duplicate`、`shift`（多选一起拖）、`mute-track`、`place`、`set-source`，以及 `remove` 的 `closeAllGaps`。原来打算和模型那张表放在一起，改成分开：这几个操作要收真实的片段对象，electron 一侧用不到，放在 shared 反而给模型那边多一条能误导出的路。

- 模型填了只有我们能用的操作或字段，解析时就拒（`timelineHostOnlyOperations.test.ts`）。
- 内核的处理函数按两张表的合集逐个对应，少写一个编译不过。
- 地址、素材总长这类模型不该编的，只出现在 `place`、`set-source` 收的片段对象里。
- 给模型看的参数说明改前改后逐字节相同（18069 字节）。

`electron/shared/agentCapabilities/timelineRead.ts` 只把 `:18–141` 换成从表里导出（协调批准的破例），操作名和参数一个字不变。

## 谁能写时间轴（编译器数出来的）

做法：把 `workbenchStore.ts` 和 `timelineClipWritesSlice.ts` 里 `timeline` 字段改成 `KernelTimeline`，跑 `node_modules/.bin/tsc -p tsconfig.json --noEmit`，每个报错就是一处绕过内核的写入。实测 39 个报错、4 个文件，其中 `workbenchStore.ts:277` 只是整个对象的汇总，所以是 **38 处**。现在这个数是 0，内核是唯一的 1。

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
| `compactTimeline` / `editMixedVisualTrack` | seq 内部 | 删；前者变成内核 `remove` 的 `closeAllGaps` |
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
| insert :287 | 后面的整体后推 | 落在片段中间时它把那段切开，我们看它的边到没到邻居的中点，决定插前还是插后：镜头是整段生成的，没人想拖一下把别的镜头切断 | insert_1–8（1168–1559）里「插在接缝、插在末尾」的几条；切开的不搬 |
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

读取收成一个文件 `clipSource.ts`：从哪来（画布节点或素材）、背后是哪个节点、用的是哪一版。上表前五行都改成问它，存盘字段不动。最后两行仍直接用原字段：它们只拿它当一把不拆开的钥匙（前后两段是否同源、同一个镜头），不猜它是哪一种。「哪一版」照 LTX Desktop 的 `takeIndex`（`frontend/types/project-model.ts`）：同一个镜头重做过几次，片段要说得出用的是哪一次。今天没有存这个字段，用片段地址去节点的历次结果里比对得出（`timelinePlaybackUrl.ts:15–40` 已经这样做），比不到就返回「不知道」，不猜。推断、没实测：从素材库拖进来的画布产物，编号是 `asset:节点:结果`，删掉那个节点时时间轴上这段不会跟着摘。

## 实现时和这张卡不同的地方

| 事 | 现在的做法 | 为什么 |
|---|---|---|
| 放不进旧格式的情况 | 图片进视频轨：写入时当场拒绝，给出原因。同类第二条轨：没有任何操作能加轨，做不出来 | 不许载入时悄悄丢 |
| 读到不认识的轨、片段、字幕、转场 | 原样留着，编辑后存回原来的位置，界面不显示 | 以前三条固定轨以外的直接丢掉 |
| 老项目里已经重叠的片段 | 载入不修。只有这一步新带来的错误才拒绝，本来就有的不拦 | 载入时悄悄挪动片段，创作者看不出是谁动的；这样老项目照样能改 |
| 拖动、裁剪的每一帧 | 都从按下之前那份时间轴重算，整段手势记一步撤销。拖动中途画布删了节点，按下之前那份也跟着改 | 手柄不会和鼠标错开；撤销不会把已删节点的片段带回来 |
| 拖动时屏幕上画什么 | 算出来的值没变就不写仓库；没动的片段沿用原来那个对象，只重画拖着的这段和它挡到的。写在 `timelineCommit.ts` 一处 | 每帧都从按下之前重算，对象全是新的。第一版比的是对象，两秒的拖动写了 240 次，真正变的只有 23 次，整条时间轴跟着重画。校验仍每帧都跑：400 段时一次不到 0.5ms，留到松手才跑的话，拖着看见的和松手得到的会不一样 |
| 拖动停在哪 | 停在前后两段之间离落点最近的地方，换没换次序都一样；总空位不变 | 原来一律贴着后一段：往左拖 1 帧会跳到右边 20 帧；后面有空位时换过去，离吸附线 60 帧（见下） |
| 什么时候换次序 | 往后挪看它的末尾，往前挪、从别的轨过来看它的开头；这条边到了邻居的中点就换 | 原来拿它的中心比邻居的中点：10 秒的永远排不到 5 秒的前面，Agent 说「放到第 0 帧」也不行；两段一样长时正好对上，算没越过，弹回原处。换位要走的距离从「两段各一半」变成「邻居的一半」，手感变早 |
| 吸附线什么时候亮、写谁 | 片段的头或尾真停在那一帧才亮，写的是那一帧上现在是谁，那里没有别的边了就不亮。`heldSnap`，主时间轴和剪辑节点共用 | 剪辑节点原来就只在停住时亮，主时间轴碰到吸附点就亮。5 秒的拖过 10 秒的时，线写着「S2头」，却穿在 S2 正中间，片段在 150 像素外。换位以后 S2 的头成了尾，字还是按下时的「S2头」，两边都错 |
| 老项目里叠着的视频 | 照样切得开、挪得动；被挪的那段不再压着别人，后面的只让到放得下它 | 切开后重叠还是原来那些，只是换了编号，第一版当成新错误拒绝。挪的时候原来也会算出新的重叠，整步被拒 |
| 剪辑节点里拖一段 | 拖的过程中就看得到别的片段让位 | 和预览页同一条规则，松手前后一致 |
| 字幕「对齐到所在镜头」 | 留在这一镜里，两头对到镜头的起止，碰到相邻字幕就停 | 原来会盖住下一条字幕，重开后被盖的那条又被悄悄往后挪。补走查时发现第一版改法把它挪去了下一镜，当场改对 |
| 检查器里的滑杆 | 拖一次记一步撤销，Esc 回到按下之前 | 原来一格一步，要按几十次才回得去。拖配乐音量时面板也不再中途切走 |
| 给导出用的只读入口 | `kernel/timelineReading.ts` 的 `readTimeline`，MP4 导出已经改从它拿 | 剪映草稿导出器以后也从这里拿，不再各拆各的 |
| 换结果 | 一个函数 `fitReplacement`，照搬现状（拉到下一段为止） | 改成「位置和长度都不动」是看得见的变化，单独做 |
| 画幅 | 仍不记撤销 | 后面的「放上轨」PR 一起改 |
| OpenTimelineIO 的官方用例 | 这次没搬。裁到素材边界、切在两端、插在接缝和末尾由自己的测试覆盖 | 留给候选 `timeline-ts-edit-parity`：同一组操作两边各跑一遍，比抄几条更全 |

**只读入口拿不到的（要导出器自己处理）**：本机绝对路径（界面这一侧只有 `nomi-local://` 或远程地址，主进程换算，和 MP4 导出一样）；素材总长是放上时间轴那一刻量的，量失败时记的是默认长度，事后分不出来；图片没有总长；没有变速，恒为 1；帧率只有整数；远程地址的素材还没有本机文件。

### 和原来逐字段比过

同一批随机时间轴，旧规则和新规则各跑一遍。每种操作 2 万条，除下面几类外逐字段一致：手动左边拉过素材开头、Agent 的裁剪和撞片段（原来报错）、手动把字幕拉过下一条、微移。这几类都是「5 处分叉」里定了要改的。

拖动另有一份 4 万条的随机对比（2 到 5 段、长短不一、一半带空位）：11005 条结果不同，原来有 1140 条往反方向跳，现在 0 条；停下的位置离落点平均从 31.6 帧降到 22.9 帧。三个例子（`名字[起始帧,结束帧)`）：

| 原来的时间轴 | 动作 | 原来落在 | 现在落在 |
|---|---|---|---|
| `c0[10,63) c1[103,124) c2[162,231)` | c1 往左拖到 51 | 141（反而往右） | 63 |
| `c0[10,23) c1[65,102) c2[138,143)` | c1 往左拖到 0 | 101（反而往右） | 0，排第一 |
| `c0[0,37) c1[43,112) c2[136,173) c3[175,244) c4[246,283)` | c2 往左拖到 68 | 138（反而往右） | 43，排在 c1 前面 |

## 验收清单与反例（动手前冻结）

| 判据 | 反例（把实现改坏） | 应当 | 结果（反例红，还原后绿） |
|---|---|---|---|
| 拖到空位，片段停在目标帧，手动与 Agent 相同 | 什么都不做：拖动直接返回 | 红 | 已跑，红；还原后绿 |
| 同上 | 全部拦下：内核对移动一律拒绝 | 红 | 已跑，红；还原后绿 |
| 删除留空隙 / 合拢，手动与 Agent 相同，一步撤销 | 什么都不做、全部拦下 | 红 | 已跑，红；还原后绿 |
| 撞片段、转场、切开、裁剪、字幕、撤销、编号、删节点恢复共 17 条 | main 现状就是反例 | 红 | 已跑，17 红，逐条核过红在要测的那个差别上 |
| `timelineEdit.ts` 不存在 | 留一个转发壳 | 红 | 已跑，红 |
| 能绕过内核写时间轴的地方是 0 | 在 store 里展开写一次 `timeline` | 编译不过 | 已跑，展开、直接写仓库状态、拿去存盘都编译不过；强转由 ESLint 拦，7 种写法都红 |
| 载入坏的老项目后能改 | 去掉编号修复；把原有的错误也当成新错误拒绝 | 都红 | 已跑，都红。用真实 0.24.1 项目 |
| 同一份坏项目载入两次，编号相同 | 换成随机编号 | 红 | 已跑，红；片段和字幕各一条 |
| 工作台上内核操作能到达的状态，存盘再载入完全相同 | 让 `videoTrack` 收图片 | 红 | 已跑，红。另有 400 步随机操作，每步存一次读一次 |
| 不认识的轨和片段原样存回 | 存盘时丢掉它们 | 红 | 已跑，红 |
| 存出来的文件和改之前逐字节相同 | 存盘时写新轨道种类 | 红 | 已跑，红。用真实 0.24.1 项目 |
| 节点里图片视频混排，各种操作都能做 | 让节点那条轨只收视频 | 红 | 已跑，红 |
| 顺带挪动了别的片段，结果列出是哪几段 | 不列；全部片段都列 | 都红 | 已跑，都红 |
| 次序没变就停在两邻居之间最近的空位；拖动、方向键、Agent、剪辑节点各一条 | 恢复旧规则；把片段钉死不许动 | 都红 | 已跑，都红 |
| 等长、前短后长、前长后短、后面有空位，共 6 种挪法。拖动、方向键、Agent、剪辑节点各一条 | 恢复比中心；边正好到中点不算；从别的轨来的也看末尾 | 都红 | 已跑，红 28、5 / 4（往后 / 往前）、3 条 |
| 停在离落点最近的地方，总空位不变：三种排法、每一段、28 个落点 | 贴着前一段；贴着后一段；后面的少让一点 | 都红 | 已跑，红 45、61、62 条。总空位另在 400 步随机操作里每步查，少让一点就红；挪的是最后一段时，片尾由它自己定，不算 |
| 一帧一帧推过去换一次，原路推回来换一次 | 拿让位以后的位置比 | 红 | 已跑，5 种长短都红 |
| 老项目里叠着的，挪哪段、挪到哪都做得成，被挪的那段不压着别人 | 恢复旧规则；补位时不管压不压住前面 | 都红 | 已跑，旧规则 5 段都红，另一种红 4 条 |
| 真窗口：等长四段、前短后长、后面有空位，拖到吸附线亮了松手，起点停在线上；线亮着时片段一定停在线上；推过去换一次、推回来换一次 | 恢复旧规则 | 都红 | 已跑：旧规则上构建跑，三种落点和「换一次」都红；吸附线那条在换掉它的亮法之前红。改后中文浅色、英文深色都绿 |
| 真窗口：缩到最小、邻居只有 1 秒，手抖 3 像素不换位，推过去换一次、推回来换一次 | 不适用，这条是量数 | 记下第几个像素换 | 已量：6 像素换，按住 Shift 不吸附也是 6；平常缩放是 14 像素 |
| 线上的字：换位前「S2头」，换位后「S2尾」，推回来又是「S2头」 | 字按按下时的排法取 | 红 | 已跑，红；改后单测绿，真窗口中英都对 |
| 老项目里叠着的视频能切开 | 换了编号的旧重叠当成新错误 | 红 | 已跑，红 |
| 「对齐到所在镜头」留在本镜、不盖住相邻字幕，按钮和 Agent 相同 | 两头都动就当整条挪走 | 红 | 已跑，红；真窗口走查里先红后绿 |
| 检查器滑杆拖一次记一步 | 滑杆不走手势 | 红 | 已跑，红 |
| 删节点再撤销，转场不变两条 | 暂存时同一段存两份 | 红 | 已跑，红 |
| 给模型看的参数说明一个字节不变 | 把 `duplicate` 放进模型那张表 | 红 | 已跑，红 |
| 搬走的 6 份测试断言没放宽 | 改松任一断言 | 逐条对照原文件 | 已对照：断言没放宽。文件随规则搬进 `kernel/`，改名见方向检查的测试清单 |
| 自写登记的行数净减少，上限不上调 | — | `check:self-written` | 57814 → 57641 行，上限 57891 没动 |

重跑 main 上的红：`pnpm exec vitest run src/workbench/timeline/timelineManualAgentParity.test.tsx`。

## 走查

不改任何看得见的样子，但这些元素背后的动作全换了。找法：`git grep -l -- "<标记>" -- tests/ux`，标记为 `workbench-timeline-clip`、`data-clip-id`、`data-track-type`、`timeline-track`、`data-clip-node`。

- 主时间轴：`adoption-bridge`、`generated-video-export-restart`、`agent-selection-one-home`、`agent-timeline-ops`、`agent-timeline-receipt`、`arrange-draft-cta`、`asset-video-preview`、`audio-timeline`、`clip-drop-zoom`、`clip-gesture-ownership`、`dark-journey`、`editing-panel-system`、`editing-real-user-pass`、`i18n-sweep`、`ia-audit-shots`、`layout-timeline-panel-span`、`node-timeline-toolbar`、`preview-control-scope`、`preview-narrow-panels`、`project-readonly-open`、`shell-redesign`、`timeline-context-menu`、`timeline-drag-real-shape`、`timeline-toolbar-row`、`timeline-visual-feedback`、`video-ops`、`modal-input-priority`、`canvas-frame`（均为 `.walk.mjs`），`process-feedback-electron.e2e.mjs`、`notification-local-feedback.e2e.mjs`，全量检查里的 `m5-timeline-undo.json`。
- 剪辑节点：`clip-node-editing`、`clip-drop-zoom`、`clip-gesture-ownership`、`clip-label-under-handle`。
- 字幕轨原来没有任何走查，补了 `timeline-text-track.walk.mjs`：整条挪、拉长、拉过头再拖回、压到另一条、Esc、对齐到镜头、删除，每一步都按一次撤销，最后关掉重开。

## 登记改动

- `docs/engineering/self-written.json` 的 `timeline-edit-operations`、`timeline-text-overlay`、`timeline-gesture-review`：去掉删掉的文件。
- 同一份登记里收窄「Nomi 独有」。现状：时间轴目录 58 个非测试文件，16 个按文件名登记为独有，41 个已登记为「自写、待评估」，`kernel/timelineInsertInOrder.ts` 没人认领。
  - 留为独有 7 个（镜头和片段的关联、放上时间轴）：`TimelineGenerationFeedback.tsx`、`addAssetToTimeline.ts`、`addNodeToTimelineEnd.ts`、`buildClipFromAssetRef.ts`、`buildGenerationNodeTimelineClip.ts`、`timelineDragPayload.ts`、`timelinePlaybackUrl.ts`。
  - 移去「自写」并写明照谁做的：`timelineTypes.ts`、`composition.ts`（共 219 行，照 OpenTimelineIO 的轨道和片段），没人认领的 `timelineInsertInOrder.ts` 并进了内核的 `move`。
  - `agent/` 下 7 个文件 1068 行（把时间轴接给 Agent）：自写，现登记在「Nomi 独有」，这次没移。一起移会超过「自写」总行数上限，上限只许往下调。
  - 新文件 `clipSource.ts` 留为独有：镜头、素材和片段怎么对上，是我们自己的事。
  - `electron/shared/timeline/timelineOperations.ts` 和 `kernel/` 六个文件登记进 `timeline-edit-operations`。
- 概念：新增 `timeline.content-edit`（改时间轴内容和存盘读写只有内核一处）；`canvas.node-timeline-bridge`、`project.session-persistence`、`timeline.drop-placement`、`timeline.content-revision`、`timeline.operation-schema` 改指现在的位置。
- 边界：8 条旧根因合同声明的边界写进 `scripts/boundary-owners-ledger.json`，指到内核里的新位置。
- `src/workbench/timeline/agent/timelineCapabilityTarget.ts`：只改读轨道种类和失败原因三处，撤销、回执、先审声明不碰。
