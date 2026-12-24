# 类根因复盘：Agent 改完时间轴，回执的话和播放头对不上真结果

第 0–3 节的代码按 `f847a27665` 读，第 4–6 节按 `6eda7fa0af` 读（已合进「放镜头、换镜头」的改动）。「跑过」= 用那个提交的写口和回执函数直接跑出来的，没开应用窗口；其余是读代码。
触发：应用内 Agent 改时间轴不再先问之后，独立验收两次没过，共四处；`src/workbench/timeline/agent/` 14 天内这是第 3 个 fix。

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 没有这一段）。全图：Agent 的操作 → 内核算出新时间轴（`src/workbench/timeline/kernel/timelineKernel.ts:179`）→ 写口存盘、记回执、定落点（`src/workbench/timeline/agent/timelineCapabilityTarget.ts:313-328`）→ 三个出口：高亮（`src/workbench/timeline/agent/timelinePlanPreview.ts:125`）、回执的话（`src/workbench/timeline/agent/timelinePlanSummary.ts:148`）、播放头（`src/workbench/timeline/agent/timelinePlanPreview.ts:113`）。

### 0. 一句话根因

改完以后「改了什么、该看哪儿」没有一份从前后两条时间轴算出来的名单，三个出口各猜一遍：话抄 Agent 的参数，落点拿改之前的帧号去新时间轴上夹。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 删掉最后两段，播放头在片尾外（1b3dd01ebf、00e04e6a5d 已修） | 被删那段用改之前的帧号（`src/workbench/timeline/agent/timelinePlanPreview.ts:97`），直接当落点 | 落点靠猜 |
| 有整片长的配乐，删最后一段停在黑场 | 上一条补的那道夹用了含声音的总长（`src/workbench/timeline/agent/timelinePlanPreview.ts:114`） | 落点靠猜，补丁的漏 |
| 跟着镜头删掉的字幕没写（f847a27665 已修） | 一条操作一句话（`src/workbench/timeline/agent/timelinePlanSummary.ts:156`），操作里没有的就没有话 | 话抄参数 |
| 开头剪短 1 秒，写成「开头延长 1.00 秒」 | 方向只看参数正负，不分左右（`src/workbench/timeline/agent/timelinePlanSummary.ts:107`） | 话抄参数 |

### 2. 为什么这一类会一直出现

- **话的来源错了。** `src/workbench/timeline/agent/timelinePlanSummary.ts:7-16` 写明这些句子是给人「批准之前」核对计划用的。不再先问以后，它成了改完的事实说明，来源却没换。内核会夹住、会腾位置、会带走字幕，参数里都看不见。
- **前后差有两份，回执一份都没用。** 内核的 `diffTimelines`（`src/workbench/timeline/kernel/timelineKernel.ts:78`）按数组位置比，删一段后面全算变了，只给模型看；高亮自己按片段再比一遍（`src/workbench/timeline/agent/timelinePlanPreview.ts:87-110`），又漏了改转场和删转场（`:54-66`）。
- **片长有三种意思，只有一种有名字。** 总长归 `computeTimelineDuration`（`src/workbench/timeline/timelineMath.ts:24`），12 处产品调用里只有落点用错。最后一个画面藏在内核的 `soundPastPicture` 里（`src/workbench/timeline/kernel/timelineKernel.ts:123-126`）。最后看得见的一帧没有函数。
- **最早该拦的是设计卡。** `docs/plan/2026-12-23-agent-timeline-no-ask.md:28` 写「改了哪几处……现算」，高亮是，回执不是，没人核；反例表（`:40-48`）没有「说反、说多、停在黑场」。

| 铁律 | 类根因要回答的问题 | 证据 |
|---|---|---|
| ⑩ 说的=摆的 | 破了。回执每一句要和前后两条时间轴的差逐项一致 | 跑过：延长 20 秒被下一镜挡住，一帧没动，回执仍写「结尾延长 20.00 秒」 |
| ⑪ 能选到 | 不适用，这里没有可选参数 | 无 |
| ⑫ 点了=以为的 | 破了。点「查看」以为会看到改动，实际停在黑场或第 0 帧 | 跑过：有配乐时删最后一段停在 360，最后一帧画面是 359 |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 没动却说动了，还多一步空撤销 | 两镜相接，让 Agent 把前一镜结尾延长 20 秒。写口已跑过：内容没变，播放头从 300 跳到 0，回执写「延长 20.00 秒」 |
| 回执露出内部编号 | 让 Agent 剪掉一镜中间 2 秒（切、切、删）。写口已跑过：回执写「删除 a-split」 |
| 只改或只去掉转场，没有高亮，播放头跳回片头 | 只让 Agent 去掉一个转场。写口已跑过：300 跳到 0（`src/workbench/timeline/agent/timelineCapabilityTarget.ts:328` 的 `?? 0`） |

在 `6eda7fa0af` 上又跑了一遍：第一条的话已经改对（「要拉长 20.00 秒，只拉了 0.00 秒」），空撤销和跳回片头还在；后两条照旧。

### 4. 靶子独立性检查

- 尺子和实现是同一处猜的：走查用 `trimShortenEnd` 加参数里的秒数拼期望（`tests/ux/agent-timeline-ops.walk.mjs:226`），只试了右边。
- **修对了反而会红**：`src/workbench/timeline/agent/timelinePlanPreview.test.ts:138-151` 同一批先加字幕、再改它的字体，要求出两句；按结果说，只该有一句。先改这一处。
- 扩测试表时，期望手写或从前后两份算，不许从操作参数拼，否则和实现一起错。

### 5. 这一整块归谁（P0）

这一整块：时间轴改完之后的「改动名单」——谁、怎么变的、现在在哪；高亮、回执、落点都只是它的显示。
归谁：我们唯一的主人，改动名单 `src/workbench/timeline/agent/timelineReceipt.ts:43`（`timelineChanges`；没了的看 `:36`，要的和落的差看 `:109`、`:117`），从改之前和改之后的两条时间轴算；规则内核只管算出新时间轴（`src/workbench/timeline/kernel/timelineKernel.ts:115`）。
我们哪里绕开了它：`src/workbench/timeline/agent/timelinePlanSummary.ts:107-168` 仍从操作造句，只有「顺带」那几句读名单；`src/workbench/timeline/agent/timelinePlanPreview.ts:42-99` 自己再比一遍，漏了改转场和去掉转场；`src/workbench/timeline/agent/timelinePlanPreview.ts:103` 用总长代替最后看得见的一帧；`src/workbench/timeline/agent/timelineCapabilityTarget.ts:352-354` 比不出来就当第 0 帧。

**成熟实现对照**
- [prosemirror-changeset](https://github.com/ProseMirror/prosemirror-changeset)：改动名单由起始文档和当前文档得出，删掉的段用旧坐标、加进的段用新坐标，分两组字段。第一处 bug 就是把旧坐标当新坐标用。可借做法，它只认自己的文档结构，接不进来。
- [OpenTimelineIO](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/main/src/opentimelineio/timeline.cpp)：画面轨和声音轨各有取法（`video_tracks`、`audio_tracks`），不混成一个「片长」。同样只借做法。
- 自写的理由是领域约束：「开头剪短、结尾剪短、字幕跟着走、切成两半」是镜头层的意思，通用的数据比对只能说出哪个字段变了。

**自写登记为什么现在换不了、哪天换**
- `timeline-edit-operations`：这次只动内核里「改没改过」那一句。比的是播放时真用的取景、音量、字体和转场，没写的要先补成我们自己的默认值；OpenTimelineIO 和 timeline-ts 都没有这几样设置，换过去这一句仍得自己写。复查日 2027-01-19 不变，和候选 `timeline-ts-edit-parity` 一起看，对拍时加一条「没变化的操作两边都算没变」。
- `timeline-text-overlay`：排版和叠图不动。只把「新字幕默认写什么字」从 `src/workbench/timeline/textLayout.ts` 挪到唯一用它的 `src/workbench/workbenchStore.ts`，内核读字幕默认位置时就不会带进界面文案。换不换现成排版仍按登记，2027-01-19 看那组中英混排、长行、缩放样例。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 第一版改法：落点只按画面和字幕算片长；裁剪分左右；平移写前移、后移；5 种片子 × 11 个动作的测试表 | 最小，几十行 | **会，只补了这几处。** 在 `f847a27665` 上用它的代码跑 20 种改法：修好 5 种，3 种本来就对，剩 12 种对不上 | 那张测试表就算全绿也拦不住这 12 种：表里没有夹住、转场、同批两步，也不核秒数 | |
| 换一种做法 | 改了什么只从名单来；操作只用来认点名了谁、比要的和落的差在哪。高亮、回执、落点都读这一份 | 名单已经有了，不新写。产品代码约 +210/−190 行，测试约 +140/−40 行（都是估）；同批的中间步骤不再逐条写 | 不会说反、说多；新增一种变化而没有句子时，由测试表判红 | 一镜中间剪掉一截，要看前后两半的素材接不接得上，约 15 行，最容易出错 | **推荐** |
| 删掉 | 只删回执里的逐条句子，留高亮和撤销；存盘格式不变，老用户不受影响 | 画布页和文稿页没有高亮，看不出改了什么 | 话不会再错，落点还会 | 不再先问的前提「改了哪里看得见」不成立 | |

**名单在，但只接了一半。** 在 `6eda7fa0af` 上跑 26 种改法（原来 20 种、放镜头和换镜头等 3 种、补 3 种）：时间轴结果全对，回执和落点 10 种对、16 种不对。原来 20 种里对的从 3 种到 7 种，靠的是「顺带」几句读了名单、比了要的和落的、裁剪分了左右；另有 2 种换成应用内能用的写法才对，合计 9 种。不对的 16 种里，12 种错在三个出口，2 种是内核把没变当成了改过，2 种是名单里没有。这 26 种专挑容易错的，不代表出错比例。

**从这里到消掉整类，最小还差三件**，由同一位写手在同一个 PR 里按这个顺序做：
1. 名单补齐：每一项带上改之前和改之后的样子；补两样现在没有的，只变短、开头没挪的字幕，和两头都在、接缝被拆开的转场（现在只写在给模型的英文里，`src/workbench/timeline/agent/timelineReceipt.ts:172`）。新加的字段只留给界面，给模型的结果格式不收多余字段（`electron/shared/agentCapabilities/timelineWrite.ts:36-54`）。同一次提交把名单登记进 `docs/engineering/concept-owners/timeline.content-edit.json`。
2. 三个出口只读它：
   - 话：一项一句，时间、秒数、「合拢」都取落下的值；转场没给时长就写实际播的长度。高亮：删掉自己那遍比较。
   - 落点：被删的换算到新时间轴上的接缝；片长只算画面和字幕，起名「最后看得见的一帧」。片尾只剩标题卡算看得见，有意留的空隙照停。
   - 没变：写口认内核的约定，交回原来那个对象就是没变（`src/workbench/timeline/kernel/timelineKernel.ts:20`）。不记撤销步、不留撤销钮、播放头不动；回执说没做到的那句，没有就说时间轴没有变化。不能退回普通工具行，它写的是「把调整写入当前时间线」（`src/i18n/locales/agentResident.ts:81`）。内核也有漏：去掉本来没有的转场、把音量写成原来的 0 dB，会把「没写」补成默认值，算成改过；改 `src/workbench/timeline/kernel/timelineKernel.ts:148` 那句比较，把没写和默认值当成一样（在副本里试过，没有新增红灯）。
3. 测试表：扩成这 26 种，期望手写，核话、秒数、高亮、播放头、撤销步。操作种类对着 `electron/shared/timeline/timelineOperations.ts:85` 的操作表核，应用内能用的缺一种就红。把按操作造句的旧写法放回去必须红。

### 7. 用户要权衡的核心

不用用户选：产品代码净多约 20 行，换来回执不会再说一件没发生的事；代价是 Agent 一批里先做后改的中间步骤不再列出，只列最后的结果。

### 8. 落地时和上面不同的三处

- 名单从 `timelineReceipt.ts` 搬进自己的文件 `src/workbench/timeline/agent/timelineChanges.ts`，单独登记（`docs/engineering/concept-owners/timeline.edit-changes.json`）；给模型的回执也改成读它。
- 有意留的空隙不再照停：播放头只有一条规矩，那一帧画面和字幕都没有，就退到前面最近看得见的一帧，前面没有再往后找。
- 没有变化是内核一处判的（`src/workbench/timeline/kernel/timelineShown.ts` 的 `looksSame`），手动拖回原位、数值写成一样也不多记一步撤销。
- 单测和走查全绿以后，看真窗口截图又找出两处，同一次补上：
  - 「时间轴没有变化」那一行被折进「用了 N 个工具」，创作者看不到。走查没拦住，因为它读的是折起来的字也算数的整块文本。改成有话说的行自己带一个「单独留着」，收起规则只认它；走查改成必须看得见，测试表每一种改法都核这一行没被折进去。
  - 新字幕要的地方被旧字幕占着、旧字幕随后又删了，理由写成了「最后一段会紧接着前一段」。字幕从不往前靠，这句只对片段成立；现在说「当时那里被占着」，给模型的那句也跟着对了。测试表原来没有这种先占后删的字幕，补了一种。

### 9. 同一类的又一处：「按顺序排好镜头」

- 现象：一镜都没出好时，右键空轨点「按顺序排好镜头」，出来的是「该节点还没生成画面，先点「生成」」。创作者没在看任何一个节点。
- 直接原因：工具条「更多」里那一项先数过能排几个，排不了就是灰的、写着原因；右键那一项没数，点下去借了画布单个节点的话。同一件事两处各判一遍。
- 改法：这一项只在 `src/workbench/timeline/arrangeableShots.ts` 的 `arrangeMenuItem` 拼一次，两个菜单都拿它，右键不再有自己的判断。排好一部分时，还差哪几镜从分镜和时间轴现算，接在同一句后面。
- 登记 `timeline-track-controls`：菜单本身已经用组件库的，这次只删掉右键那一项自己的判断。整套轨道界面现在换不了：画布和剪辑页共用一条轨，候选组件（[react-timeline-editor](https://github.com/xzdarcy/react-timeline-editor)、[OpenCut](https://github.com/OpenCut-app/OpenCut)）自带一份轨道数据，还没对齐我们这一份；而且「能排几镜、还差哪几镜」是分镜的意思，换了界面也得自己写。复查日 2027-01-19 不变：用受控轨道回放跨面拖放和撤销。

## 特征测试清单（动结构前先锁住）

- 已钉住：`src/workbench/timeline/agent/timelineReceipt.test.ts`（名单、要的和落的差）；`src/workbench/timeline/agent/timelineCapabilityTarget.test.ts`（一轮合成一步）；`src/workbench/timeline/agent/timelinePlanPreview.test.ts`（点名挪的才标）。
- 同一个 PR 里新加：第一版改法的落点表 `src/workbench/ai/resident/timelineLandingTable.test.ts`（长配乐、旁白、片尾卡、空隙，左右裁剪和平移的方向）；第 3 件在它上面扩。
- 没钉住：只动转场、同批两步、没有变化的写入、只变短的字幕、被拆开的接缝；由上面第 3 件补齐。
