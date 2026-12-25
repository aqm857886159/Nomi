# 方向检查：切开转场前面那一镜，新版写在转场上的内容就丢了（类根因复盘，RW）

- 日期：2026-12-23
- 触发：同一条线独立验收第一次没过；`node scripts/fix-churn.mjs src/workbench/timeline/kernel/timelineSavedForm.ts src/workbench/timeline/kernel/timelineOperationRules.ts`：`kernel/` 近 14 天 14 个修复，自写登记 `timeline-edit-operations` 近 30 天 14 个。
- 设计卡：`docs/plan/2026-12-23-timeline-keep-unknown.md`。上一份：`docs/engineering/direction-checks/2026-12-22-timeline-edit-rules-one-home.md`（规则收成一份，这份不重复）。
- 写的人：实现线自己。这是弱点：同一条线上一轮写的反例就漏了这一格。口径（没见过的转场读成硬切、跟着接缝走）由协调拍板，结果由另一条线再验。

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 没有登记「项目文件 ⇄ 时间轴」）。全图是 `src/workbench/timeline/timelineKeepEveryEdit.test.ts`：操作名从操作类型推出来，每个操作对片段、转场、字幕、整条轨、项目顶层五个位置各核一遍。

### 0. 一句话根因

新版写的内容没有长在东西自己身上，而是存盘时按编号、按接缝回文件里找那一行认回来；剪辑动作恰恰会换编号、换接缝，认不回来就丢，也没有任何一处会报错。

### 1. 归类表：bug → 直接原因 → 类

| 现象 | 直接原因 | 类 |
|---|---|---|
| 切开转场前面那一镜，转场上的新字段丢（手动、Agent 都是） | 切开后转场指着后半段的新编号，按接缝找不到原来那行，当成新加的写出去 | 按会变的键认回 |
| 同一刀，没见过类型的转场留在旧接缝上，和画面对不上；再点加号，同一条接缝变两条 | 整行读不懂，内存里没有它，动作动不到它 | 没有身体，跟不了 |
| 改转场时长，转场上的新字段靠巧合留下 | `transition set` 照三个已知字段重新拼一个，接缝没变才认得回 | 照字段重造 |
| 右键「复制」字幕，出来一条默认文字的新字幕，字、位置、字体、新版写的内容都没有 | 菜单那一项调的是「新建字幕」，只递了样式和时间 | 照字段重造 |
| 换素材（`set-source`）整个换成外来的片段 | 同上；现在唯一的调用方先展开了当前片段，才没丢 | 照字段重造 |
| 上一轮：切开、复制出来的后半段没有新字段 | 同一个根因。当时只给片段补了「身上带一份原样」，没有问转场和字幕 | 按会变的键认回 |
| 从分镜排 50 镜带台词，有一句的编号和看不到的轨上那段一样 | 东西进时间轴有两扇门：切开、复制查得到看不到的轨，排字幕那扇只查看得见的 | 同一条规矩两处各查各的 |
| 只有转场坏了，提示说「时间轴没能放进项目」 | 隔离记录里写了坏的是哪个字段，那句话没用，一律说「时间轴」 | 说的不是摆的 |

倒数第三行是关键：上一轮已经撞见这个根因，修成了片段的特例。两套认法并存，片段那套还替另一套遮住了漏洞。

### 2. 为什么这一类会一直出现

读的时候逐个字段抄，抄不到的留在旁边一张「行」表里，两边靠键对上。键是拿来排次序的，却被当成了身份。每多一个会换键的动作，就多一个会丢的格子，而丢的那一刻没有错误、没有提示，提示条还写着「都留着」。

规则那边也没有东西拦着：照已知字段拼一个新对象，类型完全合法。

| 铁律 | 这一类对应什么 | 证据 |
|---|---|---|
| ⑩ 说的=摆的 | 提示条说「都原样留着，用新版打开还在」，切一刀以后就不成立 | `timelineKeepEveryEdit.test.ts` 在旧实现上红的那些格 |
| ⑪ 能选到 | 不适用：没有模型和参数可选 | — |
| ⑫ 点了=以为的 | 点接缝上的加号以为是改这一条，存出来两条 | `kernel/timelineNewerFile.test.ts`「同一条接缝」 |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 下一个会换接缝的动作（整组复制、跨轨挪、把两段合成一段）同样丢转场上的内容 | 操作表多一行就会要求补例子；去掉「身上的原样」再跑，新例子红 |
| 字幕哪天也能切开或复制，新样式、描边丢在后半段 | 同上 |
| 有人给片段加一种新动作，照字段拼一个新片段，效果、混合方式没了 | 现在 `npx tsc` 直接报错：规则手里的对象必须带着「文件里的原样」那一格 |

### 4. 靶子独立性检查

- 旧反例只在片段的切开、复制上核过，是写实现的人按自己想到的动作列的。新表的操作名从 `TimelineOperation` 推出来，不由写的人挑；漏一个操作，类型检查就红。
- 记号写在每一层对象上，不是只写在「我知道会丢」的地方。
- 这张表第一版自己也漏了：拿「先切过」以后的样子当起点，丢的已经丢了；转场留在错的那一半上，两半同一个记号，看不出来。主例在旧实现上是绿的，先跑红才发现。现在一律对着原文件算，并核转场两头真的贴着。
- 什么都不做（旧实现）、全部拦下（不让剪）都要红，结果见设计卡「验收清单与反例」。
- 还有一格靠人：每个操作举哪几个例子。例子不够，仍可能漏；补法是独立验收那条线自己另挑动作。

### 5. 这一整块归谁（P0）

这一整块：旧版程序读到新版写的内容，编辑以后原样写回
归谁：我们唯一的主人 `src/workbench/timeline/kernel/timelineSavedForm.ts`（`loadTimeline` / `saveTimeline`）；做法照 OpenTimelineIO：认不出的字段放进对象自己的 `_dynamic_fields` https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/serializableObject.cpp#L80-L107
我们哪里绕开了它：上一轮设计卡写了「每个对象带着自己认不出的字段」，做的时候只有片段照做（`timelineSavedForm.ts` 的 `readOwnClip`）；转场（`readTransition`）、字幕（`readTextClip`）留在行表里按键认；`timelineOperationRules.ts` 的 `transition set` 和 `fitReplacement` 照字段重新拼。行号在 `50e16addb8` 上看，现在都改掉了

**成熟实现对照（必填）**

| 谁 | 怎么避免这一类 | 我们接了什么 |
|---|---|---|
| OpenTimelineIO · [editAlgorithm.cpp 第 556–564 行](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.cpp#L556-L564) | 切开时在原来那个对象上改长短，后半段是 `clone()`，认不出的字段跟着对象走；转场是轨道里自己的一个孩子，不靠两边片段的编号认 | 前两条照做：在原对象上改、后半段从它展开。第三条换不了：我们的转场存的是两头片段的编号，改存法要动存盘格式，老版本就读不出转场了 |
| Protocol Buffers · [Unknown Fields](https://protobuf.dev/programming-guides/proto3/#unknowns) | 认不出的字段在消息对象里，没见过的枚举值也留着；官方点名会丢的做法就是逐个字段抄进新对象 | 没见过的转场类型读成硬切，原值留在它身上 |

这次还碰了自写登记 `timeline-track-controls`（时间轴右键菜单那一份）：只有字幕「复制」一项，删掉它自己拼新字幕的三行，改成递内核的「复制」，菜单不再有自己的规则。换成 react-timeline-editor 这类现成组件治不了这一处：错在动作递错了，不在菜单怎么画。这份登记要不要换，照它自己的条件在 2027-01-19 复查（受控轨道能不能共用撤销记录）；现在不换，因为画布和剪辑页共用同一轨道，候选组件的行和动作模型对不上。

为什么现在不接现成的库：OpenTimelineIO 官方只有 C++ 和 Python 版；npm 上的 `timeline-ts` 不接的理由见上一份 §5，没有变，`timeline-edit-operations` 2027-01-19 复查时一起看。这里要的只是「对象带着自己的原样走」，展开运算符就能做到，要写的只有一条类型约束和写回。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 切开的时候顺手改行表里的键，或者只给转场再补一份 | 几行 | 会。下一个换编号、换接缝的动作照样漏；字幕还没补 | 低 | 否 |
| 换一种做法 | 只留一种认法：片段、字幕、转场的文件原样都长在自己身上，在读列表的唯一一处挂上；行只管先后。规则手里的类型必须带着这一格，照字段拼的对象编译不过，新来的东西只有一个入口 | 动四个产品文件，自写净增见设计卡 | 不会从剪辑动作里出来。剩一个口子是强转类型，由操作 × 位置的表兜底 | 没见过的转场变成看得见的硬切，点得到、改得了；成片画面不变，有逐帧测试 | **是** |
| 删掉 | 删掉「按键认回内容」这条路，只留按键排先后 | 含在上一行里 | — | — | 随「换一种做法」一起做 |

### 7. 用户要权衡的核心

没有要用户选的。协调定的两条：没见过的转场显示成硬切，只有创作者亲手换了类型才丢掉原来的；同一条接缝上永远只有一条转场。

### 8. 并进放镜头以后再核一遍（2026-12-25）

放镜头加了三种动作（放、插、换），规则拆成 `kernel/timelineOperationRules.ts`、`timelineOrder.ts`、`timelineClips.ts`，上面的旧函数名换了位置，结论没变：

- 三种动作都进了操作 × 位置表；表里少一种操作，类型检查就红。
- 新东西仍只从 `bringIn` 进来，新编号仍只从 `freeId` 发，没有第二套判断。
- 表多抓到一处：视频换成图片换了轨，写回时按新轨的类型读旧原文，读不出来，旧音量又回到文件里。根因还是「拿会变的东西（轨）当身份」；改成照它原来的类型读。

## 特征测试清单

- 新增 `src/workbench/timeline/timelineKeepEveryEdit.test.ts`：动手前先在旧实现上跑红。
- `timelineManualAgentParity.test.tsx`、`kernel/timelineTextClips.test.ts`：真菜单点「复制」字幕，和原来逐字段相同，排在后面最近的空位。
- `timelineKeepUnread.test.ts`：Agent 同一轮放、插、换三次，内容都在，一步 ⌘Z 退回。
- `kernel/timelineNewerFile.test.ts`：换过再换回、点加号、只有一处认不出，各一条；切开以后转场的次序和内容逐字节核。
- `src/workbench/adoption/adoptionBridge.test.ts`：50 镜带台词从分镜排好，编号零重复、一句不少；字幕撞号换一个，不退整批。
- `timelineKeepUnread.test.ts`：Agent 加字幕撞号退回；删节点再撤销，这一镜照样回来。
- `src/workbench/project/projectQuarantineNotice.test.ts`：只有转场或字幕坏掉，中英文都不许说时间轴没放进来。
- `electron/export/ffmpegFiltergraph.integration.test.ts`：清单多一条硬切，成片每一帧像素不变。
- 原地不动、继续守着：`kernel/timelineSavedForm.test.ts`、`timelineManualAgentParity.test.tsx`、`electron/projects/timelineKeepOriginal.test.ts`。
