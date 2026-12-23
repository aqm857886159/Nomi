# 方向检查：同一个剪辑动作，手拖、Agent、剪辑节点各得各的结果（类根因复盘，RW）

- 日期：2026-12-22
- 触发：`node scripts/fix-churn.mjs src/workbench/workbenchStore.ts`：近 14 天 5 个修复、近 60 天 12 个；`src/workbench/timeline/kernel/timelineKernel.ts` 近 14 天 4 个；自写登记 `timeline-edit-operations` 近 30 天 6 个、`timeline-gesture-review` 3 个、`timeline-text-overlay` 1 个。
- 普查和设计：`docs/plan/2026-12-22-timeline-single-kernel.md`。这份只答方向，不重复表格。
- 写的人：实现线自己。方向本身先由另一条线独立盲审过，再由协调裁定，不是这条线自己选的。

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 没有登记「剪辑动作 → 时间轴内容」这条交接）。全图见设计卡的「谁能写时间轴」和「谁调了哪个写操作」。

### 0. 一句话根因

时间轴内容谁都能写：四批代码在不同月份各写了一套「移动、裁剪、切开、删除」，类型上又没有东西拦着，所以每修好一套，另外几套还是旧的。

### 1. 归类表：bug → 直接原因 → 类

`workbenchStore.ts` 近 14 天的 5 个修复，逐个看是不是同一个根因：**5 个里 1 个是，1 个沾边，3 个不是**。这个文件是大枢纽，热度主要来自别的类。

| 提交 | 直接原因 | 同一个根因吗 |
|---|---|---|
| `13e4d9711c`（12-16）拖动改成按序插入 | 界面拖动自带一套「找最近空位」，和内核不是一套 | **是**。只收了拖动这一个动作，微移、剪辑节点、Agent 都没跟上 |
| `4b48c7a878`（12-14）画幅谁说了算 | 画幅在时间轴外面另存一份 | 沾边：同是「同一件事存两份」，但那是画幅。12-15 的 `717fd6c735` 已并进时间轴 |
| `82afc390e1`（12-16）缩放适配到哪儿了 | 组件和仓库各记一份缩放状态 | 不是。视图状态，不是内容 |
| `ee72da767f`（12-13）集显机器播放卡顿 | 播放时钟和跳转混用一个字段 | 不是。播放同步 |
| `95f577c9a8`（12-13）对外工具说明 | 只改了引用路径（时间轴代码临时挪过一次家），当天由 `ca826383f9` 挪回 | 不是 |

这次在 main 上实测出来、还没人修的同类：

| 现象 | 直接原因 | 类 |
|---|---|---|
| Agent 移动撞到片段就失败，手拖能插进去 | 两套移动规则 | 规则多份 |
| 左边手动能拉过素材开头；右边 Agent 拉不回来 | 两套裁剪规则，各错一半 | 规则多份 |
| 切开带淡入淡出的配音后，整条轴改不动 | 手动侧不验结果就写进去，内核又拒绝整条不合法的轴 | 写入不经检查 |
| 字幕拉长压住下一条，之后 Agent 全部失败 | 同上 | 写入不经检查 |
| 取景、字幕大小、对齐到镜头撤销不了 | 每个动作自己记得写撤销，这几个忘了 | 撤销靠自觉 |
| 同一素材放两次，两段同一个编号 | 编号靠拼，写入时没人查重 | 写入不经检查 |

### 2. 为什么这一类会一直出现

四套规则的出生日期：`timelineEdit.ts` 2026-05-21，`clipNodeSequence.ts` 2026-08-14，`adoptionApply.ts` 2026-08-26，`timelineKernel.ts` 2026-08-29（给 Agent 用的，验得最严）。后来的每一套都是「前一套不合用，旁边再写一套」，没有一次回头把前面的收掉。

内核建好以后，手动侧没有非用它不可的理由：仓库里的 `timeline` 是普通对象，任何地方都能展开、改一下、写回去。用编译器数，这样的地方有 38 处。规则靠大家自觉统一，而 38 处里总有一处没跟上。

更糟的是严和松混在一起：手动侧写得进不合法的内容，内核看到不合法就整条拒绝。于是手动的一个小毛病会让 Agent 从此什么都改不了，而用户看到的只是「Agent 又失败了」。

| 铁律 | 这一类对应什么 | 证据 |
|---|---|---|
| ⑩ 说的=摆的 | Agent 把字幕改成 0–60，结果落在 70–130，还报成功 | 对拍测试「字幕」与设计卡第 5 件 |
| ⑪ 能选到 | 不适用：这里没有模型和参数可选 | — |
| ⑫ 点了=以为的 | 按撤销没反应；拉长、切开以后别的动作失灵 | `src/workbench/timeline/timelineManualAgentParity.test.tsx` |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 下一个 PR 给 Agent 加「放上轨、换来源、改画幅、roll」，手动侧没有对应规则，会再多出至少两处两边不一样 | 对拍测试给新操作各加一条，不收口就红 |
| 新加的手动动作里还会有忘记写撤销的 | `git grep -n recordTimelineChange -- src/workbench` 对照写动作清单；收口后这个函数只剩提交口一处 |
| 用户继续报「时间轴拖不动、删不掉」，查下来是编号重复或内容不合法 | 拿报告的项目跑 `validateTimeline` |

### 4. 靶子独立性检查

- 移动、删除、裁剪比的是两条真实入口的结果（界面调的 store 动作、Agent 真正走的写入函数）；另外加了「动作真的做成了」的断言，免得两边一起不动也算过。
- 其余的期望值是这条线写死的，依据分别是：裁剪停在素材开头、裁掉的能拉回来，有 OpenCut 的开源实现同向佐证；转场留在接缝上，沿用 2026-12-16 已定的「转场跟着接缝走」；切开后不留非法内容、撤销回到原样、两段编号不同、转场不重复，是「时间轴必须合法」和「一步撤销」本身的要求。
- 「压到别的片段」只要求两边一样、结果合法、片段真的动了，没有写死插在哪，因为归哪一种要协调定。
- 测试和复现是同一条线写的，这是弱点。停点 2 由另一条线验收。没有「修对了反而掉分」的先例。
- 提案说的 5 处分叉有 2 处按原话复现不了（删除漏记撤销：那个函数没人调用；切开被收到边界内：实际什么都不做），照实写进了设计卡，没有硬造测试。

### 5. 这一整块归谁（P0）

这一整块：把一次剪辑动作变成新的时间轴内容（移动、裁剪、切开、删除、插入、字幕、转场、撤销记在哪）
归谁：我们唯一的主人 `src/workbench/timeline/kernel/timelineKernel.ts:146`（`applyTimelineOperations`）；语义照 OpenTimelineIO `editAlgorithm.h`（提交 8d601ce3，https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h ）
我们哪里绕开了它：`src/workbench/timeline/timelineEdit.ts:101`（整套手动规则）、`src/workbench/timeline/timelineTextEdit.ts`、`src/workbench/workbenchStore.ts:530`（直接写转场）、`src/workbench/adoption/adoptionApply.ts:22`（放上时间轴）、`src/workbench/generationCanvas/nodes/clipNodeSequence.ts:96`（剪辑节点）；共 38 处能直接写。这是动手前的样子（行号在 `904f0143c3` 上），现在都改走内核，能直接写的是 0 处

**成熟实现对照（必填）**

| 谁 | 怎么避免这一类 | 我们能接什么 |
|---|---|---|
| OpenTimelineIO（Apache-2.0，链接见上） | 编辑算法只有一份，轨道不对外暴露可改的数组 | 十个操作的语义，和它仓库里 `test_editAlgorithm.cpp` 能搬的用例 |
| OpenCut classic（MIT）[commands.ts](https://github.com/OpenCut-app/OpenCut/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/core/managers/commands.ts) | 改动只能走一个执行口，撤销在口上记 | 「撤销记在提交口」；裁剪两头的边界算法 |
| LTX Desktop（Apache-2.0）[editor-actions.ts](https://github.com/Lightricks/LTX-Desktop/blob/3755938babe6c98ec6a5d175690f18d691acbe26/frontend/views/editor/editor-actions.ts) | 动作是纯函数，统一包一层记历史 | 同上，互相印证 |

为什么现在不直接装一个库：官方只有 C++ 和 Python 版。npm 上找到一个 TypeScript 移植版 [`timeline-ts`](https://www.npmjs.com/package/timeline-ts) 0.19.1（Apache-2.0，十个操作齐全），下载下来跑了五个小例子，暂不接，理由四条：

1. 裁剪越界它自己也有。它的 `trim` 不管素材有多长：只剩 70 帧时往左拉 90，得到从素材第 -20 帧开始的片段；200 帧的素材能拉成 360 帧。它的 `ripple` 左边会停住。边界仍要我们自己守。
2. 它的轨道是「片段、空隙」首尾相接，我们存的是每段的起始帧，存盘格式这次不能改，每次改动都要来回翻译。
3. 它没有我们的领域约束：Agent 试算与内容版本、花钱生成的片段不许被盖掉、配音淡入淡出、字幕、转场跟着接缝。
4. 2026-12-03 才发布，一个维护者，仓库 1 个星。

它的好处是能当尺子：同一组动作让它和内核各跑一遍，比结果。已登记成候选 `timeline-ts-edit-parity`（`docs/engineering/prior-art-candidates.json`），`timeline-edit-operations` 2027-01-19 复查时一起看。另一个 `opentimelineio`（个人发布的 0.1.0，不是官方包）只有数据结构，没有编辑算法。

六条自写登记：

- `timeline-edit-operations`：现在换不了的理由见上面四条。这次把它从五个文件收到内核一个目录，复查日 2027-01-19 不变，届时看对拍测试有没有新增的不一致。
- `timeline-gesture-review`：手势生命周期仍归 `timelineGesture.ts`，这次只拿走它旁边的内容写入（取景、声音）。
- `timeline-track-controls`：轨道、片段、手柄这些界面这次没重写，只把里面算结果的几行换成问内核要。现在换不了：画布剪辑节点和预览页共用同一套轨道，候选组件自带一份轨道数据，接进来等于又多一处能改时间轴的地方。这次把结果收进内核以后，界面只剩「把手势报上去、把结果画出来」，拖动和裁剪手势接下来由另一条线换成 interactjs。复查日 2027-01-19。
- `preview-media-stage`：只有取景框和字幕叠层的拖动碰到了，原来不记撤销，现在和拖片段走同一个编辑会话；画面怎么播、怎么合成没动。现在换不了：预览帧要和导出帧对得上，候选渲染器还没做过这个对照。复查日 2027-01-19。
- `timeline-snapping`：找最近吸附点的规则没动，只把「片段真停在那一帧，线才亮；写的是那一帧上现在是谁」收到 `snapping/`，主时间轴和剪辑节点共用一份。成熟方案是 interactjs 的 [snap](https://interactjs.io/docs/snapping/)：给目标和范围，它报告吸到了哪个点。它能换掉 `resolveSnap` 的找点和阈值；换不掉这一条，因为片段最后停在哪由内核定，它只知道指针吸没吸上。现在单换吸附，手势还是我们自己的，要在两套坐标之间来回换算，所以和 `timeline-track-controls` 的拖动、裁剪手势一起换。复查日 2027-01-19。
- `timeline-text-overlay`：排版和叠图不动，只有字幕的编辑规则（`timelineTextEdit.ts`）搬进内核，那个文件已删。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 17 条红各修各的，两边都改 | 小，约十几处小改 | 会。38 处还在，下一个新动作照样漏 | 低 | 否 |
| 换一种做法 | 手动侧全部改调内核；`timeline` 换成只有内核能造的类型，别处写不进去；撤销记在提交口。语义照 OpenTimelineIO。由这条线做，一个 PR | 中到大，至少动 17 个产品文件（现在引用这两份手动规则的），6 份测试搬家 | 「规则多份」和「忘记撤销」不会，写了编译不过。剩一个口子是强转类型，由 ESLint 规则 `timeline-kernel-stamp` 看住 | 老项目里不合法的内容会被内核拒绝，必须同时补载入修复 | **是** |
| 换成现成的库 | 装 `timeline-ts`，内核改成它的外壳 | 大：每次改动来回翻译两种模型，领域约束仍要自己写 | 「规则多份」会收掉，但手动侧能直接写状态这件事不变，仍要做「换一种做法」里的类型；裁剪越界会从库里出来 | 新包、单人维护 | 否，先当尺子 |
| 删掉 | 最小单位是 `timelineEdit.ts` 这一个文件，加上没人调用的 `removeTimelineClip`、`restoreTimeline` | 已含在「换一种做法」里 | 只删不换，手动剪辑就没了 | 高 | 随「换一种做法」一起做 |

### 7. 用户要权衡的核心

没有要用户选的。协调裁定的几处，创作者感觉得到的是这些：

- 剪辑节点里把一段拖到别的片段上，会插进去、后面的顺移，和预览页一样；原来是滑到后面最近的空位。
- 剪辑节点里删一段仍自动合拢，预览页仍留空隙。两边不同是有意保留的，做成同一个 `remove` 的一个参数，不是两套规则。
- 拖一段时停在前后两段之间离落点最近的地方；原来往左拖 1 帧可能跳到右边去。换位也比原来早，见第 8 节。
- 左边最多拉到素材开头，字幕最多拉到下一条开头，都不再越过去。

### 8. 「挪到哪、排第几」这一个判断改了三次（2026-12-23 补）

| 第几次 | 看到的 | 当时怎么改 |
|---|---|---|
| 一 | 往左拖 1 帧，跳到右边 20 帧 | 次序没变时单走一支，停在最近的空位 |
| 二 | 两段一样长，拖到后一段开头，弹回原处 | 往后挪时，中点正好对上也算越过 |
| 三 | 长的排不到短的前面；换过去停在吸附线右边 60 帧 | 换掉比的东西：拿被挪那段的边去比，不再拿中心；停的位置只剩一条规则 |

三次是同一个根因：拿中心比中点，本来就只在「两段一样长」附近才对。头两次都在这个错的比法上加特例，所以每次只对上报来的那一种长短。第三次把前两次加的两个分支都删了。

哪步本该拦住：设计时没查拖拽排序的现成做法。react-beautiful-dnd 几年前就因为同一个毛病改成比边。另外，测试里的片段全是一样长的，长短不一照不到；现在形状表加了长短混排，每一段都放到 28 个落点上，核它停在离落点最近的地方、总空位不变。

### 9. 「归哪一镜」和「回执说了谁」（2026-12-23 补，登记 `timeline-edit-operations`）

| 看到的 | 直接原因 | 这次怎么改 |
|---|---|---|
| 10 秒加 5 秒的片子，铺满全片的配乐归了第 1 镜，跟着它跑、跟着它删 | 只问「它有多少压在这一镜上」，没问「它还盖住了谁」 | 两头一起问：盖住的镜头里有两镜前后不重叠，就算铺底。只改 `shotUnder` 一处 |
| 字幕被压短，回执没说 | 每种让法各记一笔，字幕那种没记 | 删掉各记一笔，做完一步比一次「该在的位置」和「最后落在的位置」，只在一处说 |

- **哪步本该拦住**：随机测试。镜头都是 60 到 120 帧，差不多长，铺满全片的配乐从来不会过半压在一镜上。这和第 8 节是同一个漏法，那次只给换次序的形状表加了长短混排，没带到这里。现在随机片子一半长短差很多，并多两条判据：垫着两镜以上的一段不丢；变短的字幕回执里都有。旧写法 16 颗种子全红。
- **归谁**：没变，内核一处。没学「把谁连着谁存进片段」（Final Cut Pro、LTX Desktop），理由在设计卡。现在换不了现成方案：`timeline-ts` 只有轨道和片段，没有字幕，也没有「配音归哪一镜」。2027-01-19 复查时一起看。
- **为什么不算再加特例**：两处都是把条件或记法收成一条，没有按片子形状分支。归属规矩到此封口，再冒出特例先交协调。

### 10. 「加到末尾是第几帧」四处各算各的（2026-12-23 补）

同一类：规则多份。写内容的口收到内核了，「放在第几帧」这个数还是入口自己算好再交进来，内核只能照放。

| 谁在算 | 算成什么 | 创作者看到的坏结果 |
|---|---|---|
| `adoptStoryboardBatch.ts` 的 `timelineEndFrame`：「按顺序排好」、整框进时间轴、自动成片 | 所有轨最靠右的一帧，配乐也算 | 配乐比画面长 10 秒，新镜头放在配乐后面，中间 10 秒黑场 |
| `timelineMath.ts` 的 `findAppendFrame`：节点上的「加入时间轴」 | 这种类型自己那条轨的末尾 | 片尾是图片时加一段视频，视频叠到图片上 |
| `addAssetToTimeline.ts` 的 `findAssetAppendFrame`：素材库点一下 | 同上，调的是同一个 `findAppendFrame` | 全是视频的片子加一张图片，图片落在第 0 帧 |
| 内核 `placeInOrder`：Agent 不写位置 | 最后一个画面的末尾，图片和视频算同一层 | 没有，这份是对的 |

改法是删掉前三份。批量那三个入口的 `startFrame` 参数整个去掉，想算也没处写。单个的几条入口（节点按钮、素材库、预览页素材栏、不按 ⌥ 拖到轨道上）要先知道落点才能放，都问内核的 `appendFrame`，`placeInOrder` 用的也是它：画面接在最后一个画面后面，声音接在最后一段声音后面。

哪步本该拦住：单一内核那次的普查只问了「谁能写时间轴内容」，没问「写进去的位置谁定」，所以这三份没进清单。`timelineManualAgentParity.test.tsx` 现在有一组「把镜头接到片尾」，按钮和 Agent 逐字段比；换回旧算法，三个入口各两条加上对拍一条全红。单个的两条入口在 `addAssetToTimeline.test.ts`，每条四种片尾；把 `appendFrame` 改回「自己那条轨的末尾」，两条都红。

### 11. 重新生成的结果放多长（2026-12-23 补）

| 看到的 | 直接原因 | 这次怎么改 |
|---|---|---|
| 10 秒的镜头换成 4 秒，再换回 10 秒，停在 4 秒（合并前就有的能力，收成 `replace` 时丢了） | 长短只看「现在占多长」，没看「原来是不是放到素材末尾」 | 放到末尾的还放到末尾，最多到同轨下一段开头 |
| 裁掉开头 5 秒，换成 4 秒的，只剩 1 帧（老毛病） | 起点不许动，只能砍长短 | 不够长先从更靠前的地方放起，整条都不够才缩短 |
| 换短以后，上面的字幕被挪、被压短，再换回来也回不去 | 当成裁剪，走了「跟着镜头走」 | 只动那一镜，别的轨一帧不动 |

- **哪步本该拦住**：收成一个 `replace` 时，设计卡写了「长度不变长」，没有列出「换短、再换回来」这一步，测试也只换一次。现在按来回换来测：换完两次，存盘逐字段等于最初。
- **归谁**：没变，内核 `RULES.replace` 一处。Agent 换素材长短本来就不变，不受影响。

### 12. 拿画布镜头的编号去查素材（2026-12-23 补，登记 `timeline-media-read`）

| 看到的 | 直接原因 | 这次怎么改 |
|---|---|---|
| Agent 拿镜头「备选」的编号查素材，收到「执行失败，不要重复付费」，就停下不剪了 | 窗口里抛的是没登记过码的错。过窗口边界、过适配器时各换成一次笼统的码，原话丢了 | 登记一个码 `media_not_found`，带上我们自己写的一句话：是画布镜头就说清是哪个、编号直接给 `edit_timeline`；哪都没有就说找不到 |
| 查素材、改时间轴一分钱花不出去，失败了也提醒别重复付费 | 兜底那句对所有工具一样 | 从「这个工具发不发得出付费提交」派生，只对发得出的说。`generate` 一字未动 |

- **哪步本该拦住**：写错误的那一步。抛一个没登记码的错，编译和门岗都不响，到模型眼前才变成笼统的一句；测试只测了窗口里抛出什么，没有从窗口一路跑到模型读到的那句话。现在 `phase4SurfaceTransportAdapters.test.ts` 有一组整条路跑通的用例，把码去掉就红五条。
- **归谁**：编号是不是画布镜头，只有 `canvasSource` 一处认，查素材和改时间轴共用，原来 `resolveTimelinePlan.ts` 里那份删了。换不了现成方案的原因没变：ffprobe 只认文件，不知道这个编号是项目里的哪个镜头。2027-01-19 复查时，看媒体读取能不能整块换成现成库，这句「它是画布镜头」留在我们这边。
- **为什么不算再加特例**：没有按工具名或错误码加分支，一处是补登记，一处是改成派生。

## 特征测试清单

- 新增：`src/workbench/timeline/timelineManualAgentParity.test.tsx`（动手前 20 条里 17 红 3 绿，现在 24 条全绿）、`kernel/timelineSavedForm.test.ts`（存盘读写、老项目、绕不过内核）、`kernel/timelineReading.test.ts`、`clipSource.test.ts`、`agent/timelineHostOnlyOperations.test.ts`、`src/workbench/preview/inspector/PreviewInspector.sliders.test.tsx`。
- 随规则搬进 `kernel/`、断言没放宽：`timelineEdit.test.ts` 和 `timelineClipVisibleSpan.test.ts` 重新分成 `timelineTrimAndSplit.test.ts`、`timelineRemoveAndNudge.test.ts`，`timelineEditReconcile.test.ts` → `timelineReplace.test.ts`，`timelineGroupEdit.test.ts`，`timelineInsertPlacement.test.ts` → `timelinePlace.test.ts`，`clipFramingEdit.test.ts` → `timelineClipFraming.test.ts`，`timelineTextEdit.test.ts` 和 `timelineTextPlacement.test.ts` → `timelineTextClips.test.ts`、`timelineTextStore.test.ts`。
- 原地不动、继续守着：`src/workbench/timelineUndo.test.ts`、`timelineNodeReconcile.test.ts`、`timelineGesture.test.ts`、`kernel/timelineKernel.test.ts`、`kernel/timelineKernel.insertInOrder.test.ts`、`agent/timelineCapabilityTarget.test.ts`、`addAssetToTimeline.test.ts`、`adoption/adoptionBridge.test.ts`、`generationCanvas/nodes/clipNodeSequence.test.ts`。
- 真窗口：字幕轨补了 `tests/ux/timeline-text-track.walk.mjs`；裁剪手柄拉过头再拖回来在字幕轨那条里真拖。
