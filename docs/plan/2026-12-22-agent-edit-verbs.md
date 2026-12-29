# Agent 剪辑动作的工具设计

> 状态：⏳ 已拍板·未开工。协调已裁定（2026-12-22、12-23，结果写在 §6 和 §11）；工具切多细、位置怎么说两条是**暂定**，等 ★9 的关口。不改产品代码、不改技能文件。

目标：创作者说「把这些镜头排成片」「这镜换成那条」「配上这首音乐」「改成 9:16」，Agent 一次就调对工具，结果直接落在时间轴上，看得见、一步撤得回。
归谁：唯一主人（electron/shared/agentCapabilities/timelineWrite.ts）
调用方：不改已有函数的行为
删掉：选。同一件事有两个工具能做的（例如 `arrange_storyboard_to_timeline` 和新的放上轨），设计里定死留哪一个，另一个写进删除清单。
同类产品：剪辑 Agent 的编辑工具；唯一主人 `electron/shared/agentCapabilities/timelineWrite.ts`，语义标准 OpenTimelineIO；文档出处 https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/main/src/opentimelineio/algo/editAlgorithm.h 。设计卡里答：我们哪里绕开了它。

声明：纯文档
交接处：档案 → Agent 写参数，读了 docs/plan/2026-11-16-agent-writes-params-seam.md

补充：这份文档不改代码。落地时要动的调用方逐项列在 §2.6，删除清单也在那里；绕开了标准的哪几处见 §1.3。

> 行号以 `904f0143c3` 为准。token 是在这个提交上用 `check:model-schema` 的同一种估法（字符数除以 4）量的，新形状是用真的 Zod schema 拼出来再量，不是手估。
> 功能类别：花钱、长跑、可打断、改交互（9 格都填，见 §8）。

## 0. 一页看完

1. **不加新工具名，33 个变 31 个。** 放素材、换素材、改画幅、按说话加字幕都是 `edit_timeline` 里的一种操作；看素材并进 `look_at_media`，退役 `read_transcript` 和 `find_transcript`；看成片用 `preview_timeline`。一个工具包办是**暂定**：还没有一个真模型数字，`place` 那个 PR 要带着首次写对率来过关（★9）。**2026-12-24 起被取代（2026-12-28 核实）：应用内已直接落地平铺小工具 `electron/shared/timeline/timelineTools.ts`（原 10 个，#488 补第 11 个 `set_aspect_ratio`；`2026-12-24-agent-timeline-tools-flat.md` 未入仓）；外部 MCP 仍是一个 `nomi_timeline_edit`（同源推导自 `TIMELINE_OPERATIONS`）。**
2. **操作表是唯一真源。** 参数正本已经在 `timelineRead.ts:124` 的 `timelineOperationSchema`，内核类型、应用内模型、外部客户端都从它推导。这张卡改的就是这一张表，不另写一份给模型看的。内核线会把它搬到 `timelineOperations.ts`，写法已经定了，我们往里填（§2.8）。多数操作内核直接做；`place`、`replace`、按说话加字幕要先弄清来源，由宿主查好再交给内核。以后工具怎么拆怎么并，只改「哪几种操作归哪个工具」一行，内核不动。
3. **模型不算帧。** 插到哪里说「放在哪一段之前」，不说「第几帧」；画面不写位置就接在最后。插入时后面的顺移，绝不盖掉别的片段，被顺带推走的列进回执。这一条也是**暂定**，同一道关口。
4. **不问就改，前提是三条都做到**：改完高亮、说清改了哪几处、一键撤销（§3.2 逐个操作对过）。**2026-12-28 核实**：多画幅模型（`aspects` / `viewAspect` / 分画幅 `framings`）与内核 `RULES.aspect` 已入主线并进单步撤销（`commitTimelineEdit`、`workbenchStore.ts:456-460`、`inPresentView`），原「画幅不进撤销」已过时；但还缺：① 切回 `aspects` 里已有画幅时 `withAspectChosen` 未更新 `viewAspect`；② `timelineChanges` / 回执 / 高亮未计入 `aspect` 且老/评测片段缺 `sourceAspectRatio`；③ `read_timeline` 未返回 `aspectRatio`。这三项随 #488 一次补齐。另有一条在内核：字幕要跟着镜头走，做到了才去掉「先问」（§6 第 14 条）。
5. **撤销按 Agent 的一轮算。** 一轮里改了几次，撤一次全退。创作者后来自己动过手，就不退，告诉他按 ⌘Z（§3.4）。
6. **不写死只有一条时间轴。** 回执从第一天起就写明改的是哪一条；参数里留好 `timelineId`，默认当前打开的那条（§2.2）。
7. **放得下。** 现状 9930 / 10000 token。`place` 那个 PR 之后是 9791，看素材、看成片也换完是 9497，多轨、多条成片的参数全加上是 9647。
8. **先后**：内核 → 字幕跟着镜头走 → 不问就改 → `place` → 第二条声音轨 → 多条成片。存档只升级一次，两样一起设计好（§2.5、§5.4）。

| 步 | 工具 | 模型写的参数 | 一句话用途 |
|---|---|---|---|
| 看懂素材 | `look_at_media` | `query? kinds? limit? assetIds? sourceStartFrame? sourceEndFrame?` | 找素材，看里面拍了什么、说了什么、切点在哪 |
| 定剪法 | 没有工具 | 无 | 写在技能里，只写一处 |
| 动手 | `edit_timeline` | `baseRevision summary operations[] validateOnly?` | 一批改动一次提交，要么全成要么全不动 |
| 看和听 | `preview_timeline` | `startFrame? endFrame?` | 整片抽帧，加上哪几秒坏、为什么坏 |
| 改和退 | `undo` | `changeId` | 把自己这一轮的改动全部退掉 |

## 1. 别人怎么做

### 1.1 三层里我们在哪一层

剪辑分三层：定死的底层（轨道是列表、片段和素材分开、一个项目多条时间轴、改动只有一个入口）；会变的外层（工具怎么切、叫什么、参数、报错）；只有我们才有的（片段认得自己是哪一镜哪一版、缺了就补、花钱规矩）。**这张卡只在第二层和第三层做事**，对底层只提「需要哪几个操作」（§6）。

工具切多细，同行没有共识：有一个编辑工具包办的，也有五十多个、一百多个的。所以不学谁的数量，按两条自己量得出的标准定：全部工具加起来不超 1 万 token；真模型在评测题上的写对率。

### 1.2 四列对照

| 谁 | 工具名和参数 | 报错 | 回执 | 好在哪，我们照搬什么 |
|---|---|---|---|---|
| **Palmier Pro**（开源里做得最全的剪辑 Agent，真发版的 Mac 剪辑软件，GPL-3.0，只借接口形状，不抄代码和文字） | [`add_clips`](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolDefinitions.swift#L321)、[`insert_clips`](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolDefinitions.swift#L345) 收一串；[`swap_clip_media`](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolDefinitions.swift#L514) 只有片段编号和新素材编号 | [报错点名第几条、收到多少、素材只有多少](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+Clips.swift#L229-L266)；[轨道有的写有的没写时，给两条都行的改法](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+Clips.swift#L305-L307)；[换的素材不够长就拒绝](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Editor/ViewModel/EditorViewModel+MediaSwap.swift#L95-L96) | [和读时间轴同一个形状的差异](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+MutationDelta.swift#L3-L121)，[最多 30 段](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+MutationDelta.swift#L22) | 照搬：换素材只要两个参数、轨道可以不填、[一次调用一步撤销](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+Clips.swift#L270-L382)、回执只给改过的、[先解析完全部来源再写](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+Clips.swift#L390-L431) |
| 同上，反例 | [`set_clip_properties`](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolDefinitions.swift#L523) 一个工具近 15 个参数 | [`undo` 没有参数](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolDefinitions.swift#L764-L768)，不分是人改的还是 Agent 改的 | 无 | 不照搬：无参数撤销会把创作者刚做的手动修改撤掉。我们的 `undo` 只认自己那一笔 |
| **LTX Desktop**（Apache-2.0，和我们一样「生成加剪辑」） | [片段带可选的 `takeIndex`](https://github.com/Lightricks/LTX-Desktop/blob/3755938babe6c98ec6a5d175690f18d691acbe26/frontend/types/project-model.ts#L330)，[素材带 `takes[]`](https://github.com/Lightricks/LTX-Desktop/blob/3755938babe6c98ec6a5d175690f18d691acbe26/frontend/types/project-model.ts#L304-L305) | 无 | 无 | 照搬：切了当前版本，时间轴跟着换（[它的取版本规则](https://github.com/Lightricks/LTX-Desktop/blob/3755938babe6c98ec6a5d175690f18d691acbe26/frontend/views/editor/editor-selectors.ts#L461-L475)）；[新生成的追加成一版并变成当前版](https://github.com/Lightricks/LTX-Desktop/blob/3755938babe6c98ec6a5d175690f18d691acbe26/frontend/contexts/ProjectContext.tsx#L210-L234)。没照搬：它在片段上另存一个版本号，我们先用片段的文件去认（§5.3） |
| **OpenCut**（MIT） | [轨道是列表，图片和视频同在画面轨](https://github.com/OpenCut-app/OpenCut/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/timeline/types.ts#L36-L41)，[主画面一条、叠加若干、声音若干](https://github.com/OpenCut-app/OpenCut/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/timeline/types.ts#L76-L80) | 无 | 无 | 照搬：参数里不出现「图片轨」这种名字；目标形状按画面和声音分 |
| **opentv**（Apache-2.0） | [`opentv_stitch_video`](https://github.com/nexu-io/opentv/blob/fd9b91ec1a261cdcba3cc747ee9d012fbe604864/server/mcp/tools.ts#L2714) 一串来源直接出片 | [带下一步的报错](https://github.com/nexu-io/opentv/blob/fd9b91ec1a261cdcba3cc747ee9d012fbe604864/server/mcp/tool-failure.ts#L93-L107) | [缺哪几个来源列出来](https://github.com/nexu-io/opentv/blob/fd9b91ec1a261cdcba3cc747ee9d012fbe604864/shared/stitch-sources.ts#L18-L42) | 照搬：一串按顺序的来源就是排片；有来源不能用就整批拒并逐个点名。不照搬：直出 MP4 就没法接着改 |
| **OpenAI Agents SDK**（MIT） | [一个编辑工具，靠操作类型区分](https://github.com/openai/openai-agents-python/blob/d518626445100047f77616743c2a4943ec6ab3d7/src/agents/editor.py#L10-L33) | [默认错误是一句固定的话](https://github.com/openai/openai-agents-python/blob/d518626445100047f77616743c2a4943ec6ab3d7/src/agents/tool.py#L2185-L2190)（反例） | 无 | 确认：「一个工具加操作类型」有先例；报错不能用固定句 |
| **Anthropic 官方**（[写给 Agent 的工具](https://www.anthropic.com/engineering/writing-tools-for-agents)） | 把经常连着做的几步并成一次调用；工具太多或重叠会让 Agent 分心；参数名不能有歧义 | 错误要说清具体怎么改，不要只给错误码 | 返回有意义的字段，不要只给内部编号 | 确认：放、裁、调音量放一批提交；33 变 31；回执带镜头号 |
| **OpenTimelineIO**（学院软件基金会，剪辑交换标准） | [insert](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L50-L72)、[trim](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L74-L97)、[slice](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L99-L109)、[slip](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L111-L123)、[roll](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L156-L176)、[remove](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L197-L216) | 只有错误码，没有下一步 | 无 | 照搬语义，不照搬名字 |
| **同行实测**（2026-12-22 在一款成熟的剪辑产品上动手量的，只转述） | 换素材只给两个编号最顺；帧和微秒混用时常写错 | 撤较早一笔被拒，看不出上面压着什么 | 波纹裁剪试跑没列出别的片段挪到哪，等于白跑；改画幅后手调的取景被冲掉，只回「重排了几个」 | 改了我们四处：单位只有帧；撤销被拒说清是谁后来改过；回执列被顺带挪动的；改画幅不动取景并列出露边的。确认一处：人后来手动改过就拒绝撤，不盖掉人的 |
| **同行文档**（2026-12-22 读了四家画布类创作产品的公开手册，只转述） | 剪辑器就是画布上的一个节点，和成片时间轴是两处 | 没写 | 看片的结果写成「哪几秒能用、哪里坏、为什么」；字幕先听原声，再拿剧本校对 | 改了我们三处：每次改动都要能说明改的是哪一条时间轴；看片结果用同一种格式（§2.4）；按说话加字幕提前，紧跟在 `place` 后面（§2.2 规则 10） |

### 1.3 哪里绕开了 OpenTimelineIO

| 它的做法 | 我们 | 理由 |
|---|---|---|
| `insert` 落在片段中间会把那段切开 | 只插在两段之间的缝里 | 每一段都是一个镜头，切开就变成两个半镜；要切有 `split` |
| `overwrite` 盖掉下面的 | 不给模型 | 每段都是花钱生成的，盖掉等于丢画面 |
| 空隙是一个对象 | 空隙就是没有片段 | 沿用现状，没有题目需要 |
| `slip` 单独一种 | 并进 `replace`：不写来源就是「同一条素材换一段」 | 对模型是同一件事：位置和长度不动，换里面的画面 |
| `roll` 单独一种 | 不给模型；同一批里两次 `trim` 就是 roll | 没有一道题需要它 |
| `fill`、`slide` | 不做 | 没有题目需要 |
| 没有换来源、改画幅 | 我们有 | 它是交换格式，不管「同一镜的另一版」和成片画幅 |

### 1.4 学到了，这次不做的

四条记进 `docs/engineering/prior-art-candidates.json`，那里写着证据和怎么试：口播按文字稿剪；按音乐重拍找切点；一轮开始时给模型的工具少于 20 个（现在 33 个，做完 31 个）；给会推理的模型去掉例子。后两条是 [OpenAI 官方文档](https://developers.openai.com/api/docs/guides/function-calling)的提醒，等评测能跑真模型了各比一次。

看过不学的三条：一个工具塞几十个属性；帧和微秒混着用；同一件事收新旧两种写法。

## 2. 我们的工具

### 2.1 五步，每步缺了会怎样

标记：**剪不成** = 没有它就出不了片；**剪得差** = 出得来但不好。「哪几题」里 T01–T12、N01、N02 是仓库里现有的 14 题，T13 以后是范围扩大后加的题（§7）。

| 步 | 能力 | 剪不成 / 剪得差 | 让哪几题从不过变成过 | 现在三条固定轨能不能先用 |
|---|---|---|---|---|
| 看懂素材 | `look_at_media` 一次看多条，带时间戳的拼图加切点加台词 | 剪不成（文件名没意义时只能看画面挑） | T13、T13b、T17、T18、T20、T23 | 能，和轨道无关 |
| 定剪法 | 技能里一段，不做工具 | 剪得差 | T13、T19 | 能 |
| 动手 | `place` 放素材 | **剪不成** | T01、T09、T12、T13、T13b、T17、T18、T19、T20、T28 | 能。画面接在最后，声音从头开始 |
| 动手 | `replace` 换素材 | **剪不成** | T05、T06、T20、T23 | 能 |
| 动手 | `aspect` 改画幅 | **剪不成**（竖版平台不收横片） | T10、T12、T16、T21 | 能；2026-12-28 核实内核 `RULES.aspect` 与手动改画幅已进单步撤销，由 #488 补 `set_aspect_ratio` 工具、已有画幅切换、回执高亮与 `read_timeline.aspectRatio` |
| 动手 | `move` 加「放在哪段之前」 | 剪得差（现在要自己算四个位置） | T03 | 能 |
| 动手 | `trim` 加「合拢」 | 剪得差（现在要两步，还得算后面挪多少） | T27（30 秒收到 15 秒）和四条整片题 | 能 |
| 动手 | `text` 的「按说话加」 | 剪得差（今天要模型自己一句句算起止帧） | 新增题「给口播加字幕」（§7.2） | 能 |
| 动手 | `text` 四种修改并成一种 | 不影响能不能剪成 | 没有（T08 现在就能过）。换来的是省约 230 token、少记三种写法 | 能 |
| 动手 | 整批试跑 `validateOnly` | 剪得差，**最弱的一个** | T22（算出差几秒） | 能，内核已经支持 |
| 动手 | `timelineId` 指定改哪一条 | 剪得差（画布剪辑节点里的片子，Agent 今天改不到） | T16、T27 要和下一行一起用；剪辑节点还没有题，建议补一道 | 参数先留好，今天只有一条能改 |
| 动手 | `asNewTimeline` 另出一版 | 剪不成（原版会被改掉） | T16、T27 | 不能，要多条时间轴 |
| 动手 | `trackId` 指定轨 | 剪不成 | T15；T14 靠「有空的声音轨就放过去」，不用写参数 | 不能，要第二条声音轨 |
| 看和听 | `preview_timeline` 看整片 | **剪不成**（黑屏、缺口自己发现不了） | T11、T23、T28 | 能 |
| 改和退 | `undo` 按一轮退，被拒时说人话 | 剪得差 | T26，和新增题「一轮改三次，撤一次」 | 能 |

`split`、`transition`、`clip-audio`、`clip-framing` 是现有的，参数不变；`remove` 多收字幕编号。它们分别撑住 T04、口播整片题（切开长段删掉中间）、T07、T09、T10 和 T21。

`validateOnly` 没有一道题只靠它才过，所以不跟 `place` 一起上，等看素材那步腾出位置再加（§2.5）。加了以后评测里有它没它各跑一轮，写对率没差别就删。

### 2.2 动手：`edit_timeline`

```
edit_timeline {
  baseRevision: string          // 刚读到的时间轴版本
  summary: string               // 一句话，显示给创作者
  operations: Operation[1..128] // 按顺序做，任一条不合法整批不动
  validateOnly?: boolean        // true = 只算结果，不改（第 ④ 步才有）
  timelineId?: string           // 改哪一条；不写 = 当前打开的那条（有第二条能改时才给模型看）
}
```

所有位置和长度都是**时间轴帧**。素材里的位置也用同一种帧，不再有秒和素材自己的帧率两种写法。

类型只有几种：编号是字符串，帧是从 0 开始的整数，差值是可正可负的整数，开关是 `true/false`。带 `?` 的可以不写。

| 操作 | 参数和类型 | 例子 |
|---|---|---|
| `place` 放素材 | `items`：1 到 48 条，每条 `sourceId` 编号、`sourceStartFrame?` 帧、`sourceEndFrame?` 帧、`clipId?` 自己起的名；`beforeClipId?` 编号或 `startFrame?` 帧 | 备选前 3 秒接片尾：`{kind:"place", items:[{sourceId:"node-d", sourceEndFrame:90}]}` |
| `replace` 换素材 | `clipId` 编号；`sourceId?` 编号、`sourceStartFrame?` 帧，**至少写一个** | 近景换成备选：`{kind:"replace", clipId:"clip-b", sourceId:"node-d"}` |
| `aspect` 改画幅 | `aspectRatio` 七选一：`16:9 9:16 1:1 4:5 3:4 4:3 21:9` | `{kind:"aspect", aspectRatio:"9:16"}` |
| `move` 挪 | `clipId` 编号；`beforeClipId?` 编号或 `startFrame?` 帧，写且只写一个 | 回望挪到最前：`{kind:"move", clipId:"clip-c", beforeClipId:"clip-a"}` |
| `trim` 裁 | `clipId` 编号、`edge` 二选一 `left/right`、`ripple?` 开关，加上裁多少：`deltaFrame` 差值，或 `durationFrames` 剪完剩多少帧。**两种写法比一次，只留一种**（规则 12） | 从尾部剪掉 1 秒并合拢（原来 120 帧）：`{kind:"trim", clipId:"clip-c", edge:"right", deltaFrame:-30, ripple:true}`，或 `{kind:"trim", clipId:"clip-c", edge:"right", durationFrames:90, ripple:true}` |
| `remove` 删 | `clipId` 编号或 `clipIds` 编号列表，片段和字幕的编号都收；`ripple?` 开关 | `{kind:"remove", clipId:"clip-b", ripple:true}` |
| `split` 切 | `clipId` 编号、`atFrame` 帧、`rightClipId?` 自己起的名 | `{kind:"split", clipId:"clip-a", atFrame:120}` |
| `transition` 转场 | `action` 二选一 `set/remove`、`fromClipId` 编号、`toClipId` 编号、`type` 三选一 `cut/dissolve/fade`、`durationFrames?` 大于 0 的整数 | `{kind:"transition", action:"set", fromClipId:"clip-a", toClipId:"clip-b", type:"dissolve", durationFrames:15}` |
| `text` 字幕 | `action` 三选一：`add`（`id` 自己起的名、`text` 文字、`style` 二选一 `caption/title`、`startFrame` 帧、`endFrame` 帧）；`edit`（`clipId` 编号，加上要改的字段：文字、样式、起止、位置、大小、字体，至少一个）；`from-speech`（`clipIds?` 编号列表）。删字幕用 `remove` | 改一句：`{kind:"text", action:"edit", clipId:"caption-1", text:"回来了"}`；给口播加字幕：`{kind:"text", action:"from-speech", clipIds:["vo"]}` |
| `clip-audio` 音量 | `clipId` 编号；`audio`：`gainDb?` 数字、`muted?` 开关、`fadeInFrames?` 帧、`fadeOutFrames?` 帧，至少一个 | `{kind:"clip-audio", clipId:"vo", audio:{fadeOutFrames:15}}` |
| `clip-framing` 取景 | `clipId` 编号；`framing`：`fit?` 铺满或完整、`scale?` 数字、`offsetX?` 数字、`offsetY?` 数字，至少一个 | `{kind:"clip-framing", clipId:"clip-a", framing:{fit:"cover"}}` |

规则：

1. **放在哪。** `beforeClipId` 和 `startFrame` 最多写一个。都不写：画面接在最后，声音从第 0 帧开始（配乐多半是铺整条片）。第 0 帧已经有声音就会被拒，回话里给出第一个放得下的位置；要接在后面，就照那个数写 `startFrame`。
2. **撞上了怎么办。** 画面：插进去，后面的顺移，图片和视频一起挪，字幕跟着走（§3.2），不覆盖。声音：不推别人（旁白把配乐推走是坏结果），有空的声音轨就放过去；今天只有一条，占着就拒绝并给出路（§4）。
3. **`sourceId` 一种写法到处通用**：画布镜头编号、素材编号，或 `镜头编号:版本编号`。只写镜头 = 放这一镜现在的主版本；带版本 = **现在放这一版**。两种都只管这一次放什么，以后切主版本、重新生成，片段按 §5.3 的规则走。工具说明里不许写「固定」「锁定」「以后不变」。写法沿用 `referenceUrl.ts:43-45` 已有的 `节点:版本`。
4. **`replace` 位置和长度都不动。** 不写 `sourceId` 就是同一条素材换一段，这时必须写 `sourceStartFrame`；两个都不写会被拒。新素材不够长就拒绝并报差几帧，不悄悄变短。
5. **`clipId` 可以自己起名。** `place` 里写 `clipId:"vo"`，同一批后面的操作就能用 `vo` 指它。真编号由宿主发，回执里给对照。`split.rightClipId`、`text add.id` 照旧，是同一个办法。
6. **改画幅不动取景。**（2026-12-28 按主线多画幅模型更新）切到新画幅时把目标画幅记入 `aspects` 并切换 `viewAspect`，原有各画幅下以及共用的 `clip.framings` 一格不动，切回原画幅或一步撤销都无损还原；回执用 `computeFramedRect` 同一公式列出会露边或裁切主体的片段和比例，要铺满就用 `set_clip_properties` 改 `fit:"cover"`。
7. **图片放上去默认 3 秒。** 其他素材默认整条。
8. **镜头自带的字幕和转场跟着上轨**，和面板上「排到时间轴」按钮同一条规则，并写进回执。
9. **漏放和放重都说出来。** 回执带两条事实：画布上还有哪几镜已生成但没上轨；哪一镜在轨上出现了两次。排序由模型按分镜号写，这两条用来自己核对。
10. **按说话加字幕，时间听出来，文字用剧本校。** `from-speech` 给每一句话放一条字幕，起止时间由宿主从听写结果换算，模型不算。不写 `clipIds` 就是所有有人说话的片段。回执带回每条字幕的编号和听到的字；模型拿它和剧本（镜头上的台词、字幕字段）对，只把听错的几句用 `text{edit}` 改掉。那个时间段已经有字幕的，跳过并写进回执，重跑不会叠出两份。
11. **一次调用只改一条时间轴。** `timelineId` 写在整批上，不写在每个操作上：一批要么全成要么全不动，跨两条就没法一起撤。
12. **`trim` 裁多少，两种写法比一次再定。**（2026-12-24 起被取代：应用内写剪完剩多少帧 `durationFrames`，裁头用 `trimStartFrames`，见 [2026-12-24-agent-timeline-tools-flat.md](2026-12-24-agent-timeline-tools-flat.md)。） 现在的 `deltaFrame` 是「这一头往后移几帧」，左右两头的正负号意思相反：左边写正数是变短，右边写正数是变长。写反了就剪反，或停在边界、只给一条提醒。`durationFrames` 直接写剪完剩多少帧，没有正负号，但「剪掉 1 秒」要模型自己减一次。比法和怎么判见 ★9；输的那种从操作表里删掉，不并存。

**按说话加字幕复用哪几处，不新写听写：**

| 要什么 | 用现成的 |
|---|---|
| 听写，先查缓存，没有就当场听 | `electron/video/understanding.ts:349` `transcribeProjectAsset`，点名用本机那个模型（它收 `transcribe:{vendorKey, modelKey}`）。生成的镜头也认：它按素材目录查，成片落在里面 |
| 秒换成时间轴帧 | `electron/video/transcriptCache.ts:102` `projectTranscriptSegments` |
| 逐词结果收成句子 | `electron/catalog/transcriptSegments.ts`，已经在听写出口用着 |
| 剧本里的台词 | 镜头上已有的 `subtitle`、`dialogue`（`electron/shared/agentCapabilities/canvasModelShapes.ts:91-98`） |
| 放上时间轴 | 内核现有的 `text add` |

要新写和要补的（整件事单独一个 PR，跟在 `place` 后面）：

1. 把「素材里的第几帧」换成「时间轴上的第几帧」。按这段片段的起点和裁掉的开头平移，被裁掉的句子不放，跨在切口上的截到切口。前后两句碰在一起的，先截齐再交给内核；不截的话，内核会把后一句悄悄挪走，字幕就和声音对不上。
2. **只许用本机听写。** 不点名模型时它会自己挑，可能挑到云端；而现有的花钱确认是「30 次以内不弹卡」（`electron/video/deconstructSpend.ts:48`，给创作者自己点「拆解」用的），Agent 走这条路等于没问就花钱。所以必须点名本机模型。第一次用要下载引擎和模型，约 575 MB，只下一次。**不加确认卡**：创作者说了「加字幕」就是要做，下载也不会把他的内容传出去。动手前那一行先写「第一次用，要先下载约 575 MB」，再写进度（文案现成，`electron/desktopStrings.ts:175`），能停。这句由宿主写，不靠模型记得说；还差多少没下，`verifiedAssetCache.ts:106` 算得出来。这台电脑不支持、或没下载成，才拒绝（§4.2）。
   **停了能接着下，今天做不到，要补。** 现在一停就把半截文件删掉，下次从头来（`electron/downloads/verifiedAssetCache.ts:125` 起），而 575 MB 几乎全在一个文件里。补在这个文件里，它是唯一的下载处：停了留着半截，下次从断点接；大小和校验码照旧核对，不对就删掉重下。
3. 按素材编号查时只看最近 200 个文件（`transcriptCache.ts:143` 没有翻页），大工程会查不到，要补上翻页。

它和 `place` 的「先弄清来源」在同一步做，展开成若干条 `text add` 再交给内核，所以**内核不加操作，片段不加字段**。不写 `clipIds` 就是把所有有声音的片段都听一遍，没听过的要现听，片子长就慢，能停；听过的在缓存里。

目标形状再多三个参数，今天不出现在模型面上：

| 参数 | 用途 | 什么时候开 |
|---|---|---|
| `asNewTimeline?: 名字`（写在计划上） | 原版不动，把这批改动落在它的一份副本上。一次调用完成「另出一条竖版」。撤销就是去掉这份副本 | 多条成片落地时，排在第二条声音轨后面 |
| `timelineId?`（写在计划上） | 指定改哪一条。`read_timeline`、`preview_timeline`、`export_video` 同样加 | `place` 之后，剪辑节点能改的时候。它就是现成的第二条（§5.4），不动存档 |
| `trackId?`（写在 `place`、`move` 上） | 只收 `read_timeline` 给的编号，或 `new`。视频放到声音轨 = 只取它的声音 | 第二条声音轨落地时 |

`timelineId` 今天就写进操作表，只认一个值 `main`（预览页那条）；以后剪辑节点用它自己的节点编号。填了不认识的，拒绝并列出现有的几条。**回执、读时间轴、看成片的返回，从第一个 PR 起就带 `timelineId`**，这样「默认当前打开的那条」到底是哪条，模型看得见，第二条来的时候写法不用改。

参数里不出现「图片轨、视频轨、音频轨」这三个名字。现在 `move.targetTrackId` 只能填它自己那条轨，没有用处，从表里删掉。

**给不给模型看，和内核有没有，是两回事。** 内核照旧有 `ripple`、`source-window`，外部客户端照旧能用；应用内模型不再看到（按行筛掉，不是另写一份），因为 `trim` 的合拢和 `replace` 的「同一条换一段」已经盖住了题目里要的全部。

### 2.3 看懂素材：`look_at_media`

```
look_at_media {
  query?: string            // 名字里或台词里的字
  kinds?: (image|video|audio)[]
  limit?: number
  assetIds?: string[1..12]  // 看这几条里面，写法同 sourceId
  sourceStartFrame?: int    // 只看一条时，放大这一段
  sourceEndFrame?: int
}
```

- 不给 `assetIds` = 找素材；给了 = 看内容。一次最多一张拼图，每格写着素材编号和帧号。拼图计入现有的旧图保留上限（`electron/agentLane/laneContextBudget.mts:139-153`），不会越看越占地方。
- 返回：每条的镜头清单（`sourceId`、`sourceStartFrame`、`sourceEndFrame`，**同名字段，能原样填进 `place`**）、台词和起止帧、时长、画面大小、有没有声音、时间轴上已经用在哪。
- **必须写清抽样**：抽了几帧、隔多久、覆盖到第几秒、切点有没有被截断。隔得稀就明说「中间可能漏，要看细就带上起止帧再看一次」。实测同一条素材 4 帧没看出问题、10 帧才看出来。
- 模型不识图：不给图，照给切点、台词、时长，并说明「没有看画面，不要描述画面内容」。
- 没转写过：用本机听写当场听，第一次会先下载（同上）。这台电脑不支持、没下载成、或创作者点了停：照给画面和切点，写明「没听过声音」和原因，不自己走云端。
- 去掉 `waveform`：没有一道题用得上。响度以后由 `preview_timeline` 给，另做一刀（§2.4）。
- 起止帧超出素材长度，收到素材结尾并写明，不拒绝，和看成片同一条规矩（§2.4）。

复用现有件，不新写：切镜 `electron/video/detectShotCuts.ts:210`（自带拼图和 `coverage`），分段 `electron/video/shotTimeline.ts`，抽帧 `electron/video/extractVideoFrame.ts:249`。

### 2.4 看和听：`preview_timeline`

```
preview_timeline { startFrame?: int, endFrame?: int }   // 都不写 = 整片
```

画面怎么画、量哪几样，归看成片那条线，和它的设计卡对过；这里只定参数和返回什么。外部客户端用 `nomi_read` 新加的 `target: "timeline_picture"`，参数和返回都是同一份，旧的 `frame` 去掉。

返回一张联系表（最多 12 格，图上写帧号，哪一格是哪一段写在 `cells` 里），加一份「哪几秒能用、哪里坏、为什么」：

| 查出什么 | 怎么写 |
|---|---|
| 黑、白、解不开、素材丢了、缺口、素材不够长停在最后一帧、字幕出画、整条声音没声音 | `broken`，带起止帧和数字 |
| 画幅对不上，四周留了边 | **不算坏**：写 `usable`，加一句占了多少，要不要铺满由创作者定 |
| 定格、压没压到竖版平台的按钮区 | 不报。定格误报太多；平台没有公开统一的像素数，默认字幕位置本来就在里面，会条条都报 |
| 响度、静音段 | 这次不做，另做一刀。到时报实测值，不报设定值（同行实测里设定压低 23 分贝，听到的只有约 5 分贝） |

- **只报事实，不打分**：好不好看由模型看图、由创作者定。
- **起止帧超出片长，收到片尾，不拒绝**，写明实际看的是哪一截：片子 900 帧，要看 840 到 960，就看 840 到 900。起点也在片尾之后，就看片尾同样长的一截。只读的东西拒绝一次，等于白跑一轮。改时间轴的照旧拒绝（§4.2）。
- **模型收不了图**：逐段结果照给，写明没给图，不许说看过画面。

**看片的结果只有一种写法。** `preview_timeline` 和 `look_at_media` 都返回同一种行，和看成片那条线共用一个类型，不各写一套：

```json
{ "clipId": "clip-b", "startFrame": 240, "endFrame": 300, "verdict": "broken", "why": "black picture for 2.0s" }
```

| 字段 | 意思 |
|---|---|
| `clipId` | 时间轴上的哪一段。看的是还没上轨的素材，就换成 `sourceId`、`sourceStartFrame`、`sourceEndFrame`，能原样填进 `place`。缺口没有片段，不写编号，`why` 里点名前后两段 |
| `startFrame`、`endFrame` | 从哪到哪。给模型的是帧，能直接拿去改；给创作者看的一句换成秒：「『近景』0:08 到 0:10 坏：整段黑屏」 |
| `verdict` | `usable` 能用、`broken` 坏、`unchecked` 没查成。多出第三个，是因为检查没跑成时不能说成「能用」 |
| `why` | 为什么，带数字。能用又没有话要说的不写 |

画面段和声音段都有行，不只列坏的，这样「查过没事」和「没查」分得开；只坏了一截的拆成几行。字幕只列坏的，另给 `captionsChecked` 写明查了几条。工具只写量得出来的。模型自己看图看出来的（手变形、脸不像），用同样四样写在回话里。**这些结果不写进片段**：片段一改就过期，每次看都重新量。

`read_timeline` 补一个字段 `aspectRatio`（今天读不到画幅，模型没法知道现在是横是竖）；每段补 `shotLabel` 和用的版本。

### 2.5 token 账和落地顺序

| 到哪一步（一步一个 PR） | 全部工具合计（上限 10000） | `edit_timeline` | 如果拆成两个工具，合计 |
|---|---|---|---|
| 现状，33 个工具 | 9930 | 2257 | |
| ① `place` 那个 PR：放、换、改画幅、挪到某段前、裁并合拢、字幕合并；模型不再看到 `ripple`、`source-window`；`export_video` 去掉画幅参数 | 9791 | 2149 | 9907 |
| ② 按说话加字幕，连同「停了能接着下」 | 9879 | 2237 | 9994 |
| ③ `look_at_media` 换新形状，退役两个转写工具 | 9460 | 2237 | 9575 |
| ④ 试跑 `validateOnly` | 9478 | 2255 | 9612 |
| ⑤ `preview_timeline` 换新形状 | 9497 | 2255 | 9631 |
| ⑥ `timelineId` 认得剪辑节点，四个时间轴工具都带上 | 9582 | 2277 | 9736 |
| ⑦ 第二条声音轨：`trackId`，音量能加大。**存档在这一步升级** | 9619 | 2314 | 9773 |
| ⑧ 多条成片：`asNewTimeline` | 9647 | 2342 | 9829 |

- **① 前面还有三步，归别的线，不改工具参数**：内核 → 字幕跟着镜头走（§6 第 14 条）→ 不问就改（连同按一轮撤销 §3.4、失败记录多记一格 §4.4）→ ①。
- **① 单独落地，先过 ★9 的关口。** 它不用等别人腾位置。万一要拆成两个工具，① 是 9907，放得下；② 是 9994，只剩 6，所以真拆了就让 ③ 先于 ②。要是把试跑也塞进来，拆开就是 10031，超了，所以试跑排在 ③ 后面。
- ② 到 ⑥ 都不动存档，谁先好谁先上，只有 ④ 要等 ③。
- ⑦、⑧ 的先后和存档怎么升级见 §5.4。
- 切主版本带着时间轴换（§5.3）不动工具，内核「换素材」落地之后单独一个 PR。

新字段不要写 `.safe()`：它会在每个整数后面多印一串上限数字，对模型没用。老字段也去掉的话再省 75，可选。

### 2.6 改了哪些已有的模型面，谁受影响

| 改动 | 谁在用 | 怎么过 |
|---|---|---|
| **改操作表本身**：`text` 的 `edit/style/time/layout` 对应用内并成 `edit`；`move` 去掉 `targetTrackId`；加 `place`、`replace`、`aspect`（`place`/`replace` 已合，`aspect` 由 #488 补齐）；加 `from-speech`（由按说话加字幕那个 PR 改） | 内核（按表逐行对应，少实现一种编译不过，加上 #488 新增的 `TIMELINE_OPERATION_TOOL_COVERAGE` 穷尽表）；宿主查来源和展开那一步；应用内 Agent（`timelineTools.ts` + `writeVerbs.ts:324-332`）；外部客户端（`mcpCapabilityProjection.ts:246` 用的是同一张表）；`electron/agentLane/laneOutboundWireEvidence.test.ts` | 三面一起变，没有第二份。外部客户端每次连接都重新读工具说明，不用迁移。已经发出去的旧字幕写法照样收，见下一行（12-23 改）；`move.targetTrackId` 和 `ripple` 的 `trackId`、`includeText` 不再收，回话里列出现在能写的字段 |
| 应用内模型不再看到 `ripple`、`source-window`、`text` 的 `style`、`time`、`layout`、`remove` | 应用内 Agent | 表里还在，按行筛掉。外部客户端照旧能用：0.25.1 说明里的五种字幕写法各发一次，结果和当时一样，由 `timelineTextClips.test.ts` 守着。老对话里的旧写法也因此照样能逐条显示 |
| `undo` 去掉 `expectedRevision` | `verbProjections.ts:208-211`、`writeVerbs.ts:441` 一带的说明 | 它是多余的：宿主自己知道这一轮改完时的版本，对不上就拒。少一个模型会填错的参数 |
| `look_at_media` 的 `assetId` 改 `assetIds`，去掉 `waveform` | `assetRead.ts`、`verbSemanticInput.ts:32-40`、`readVerbs.ts:129-179`、`mediaToolCall.ts:240、380、459`、`capabilityApplyHandler.ts:447-456`、`mcpToolCatalog.ts:80`、`verbFieldProvenance.ts:64-71、110-112`、`agentUserContent.ts:84` | 外部面同步改；`agentUserContent.ts:84` 写着它「只读技术事实」，要一起改 |
| 退役 `read_transcript`、`find_transcript` | `readVerbs.ts:242、256` 的声明和执行；`residentToolDisplay.ts:162-163` 的显示名；界面上的文稿面板不走这两个工具 | 进 `scripts/retired-tool-names.json`；老对话里的调用记录照样能显示，所以显示名留着 |
| `export_video` 去掉 `aspectRatio` | `exportCapabilities.ts:15`、`verbProjections.ts:155-161`、`verbFieldProvenance.ts:68`、`exportToolCall.ts:62`（2026-12-28 核实：外部 MCP 仅暴露读口 `nomi_export_job`，老对话渲染不重校验旧参数，无迁移负担） | 今天它只改导出、不改预览，等于看到的和导出的不一样。画幅只剩一个家 |
| `nomi_read` 去掉 `frame`，加 `target: "timeline_picture"`（由看成片那条线改） | 外部客户端；应用内靠「有没有 `frame`」认是哪个动作的几处，清单在它的设计卡里 | 每次连接都重新读说明，不用迁移 |
| **删除** `arrange_storyboard_to_timeline` 这个操作（留 `place`） | `canvasWrite.ts:256、466、498、517、618、656、667、698`、`canvasWriteEvidence.ts:176`、`mcpPlanTrust.ts:42`、`surfacePortPreloadBridge.ts:115`、`canvasWriteTarget.ts:114、411`、`applyCanvasToolCall.ts:715-721`、`toolCallSummary.ts:93`、`residentToolDisplay.ts:196`；`tests/agent-runtime/stage3-probe-p5-real.electron.mts:52` 的用例；注释两处 `storyboardTimelinePlan.ts:7`、`sendStoryboardToTimeline.ts:91`。它的名字早就在 `scripts/retired-tool-names.json:11` 里，操作却还活着 | 外部客户端改用 `nomi_timeline_edit` 的 `place`。界面按钮和制作流程用的**函数** `sendStoryboardToTimeline.ts:95` 留着，改成调内核同一个放片段；新手引导 `journeyTourStore.ts:133` 改成直接调函数 |
| **删除** `send_to_timeline` | `generationCanvasTools.ts:44、132、187`，没有别的调用方 | 直接删 |

### 2.7 为什么当初没给应用内 Agent

- **试跑**：外部能用，应用内没有。2026-09 时这张操作表里两种操作的字段写法不一样，拍平成一份 schema 时被拒（`docs/plan/2026-09-07-agent-runtime-rebuild.md:939`、`docs/plan/2026-09-06-agent-tool-layer-root-fix.md:186`），后来改成固定工具时只发布了「执行」。阻碍已经不在。
- **按分镜排上时间轴**：2026-06-13 就是为应用内 Agent 做的（`docs/plan/2026-06-13-agent-arrange-storyboard-to-timeline.md`），收敛工具时没进新表，10 月只接回了外部。没找到「故意不给」的记录，推断是漏了。
- **切镜检测**：没有人决定过不给，是给界面和拆片用的。`docs/plan/2026-09-22-shot-cut-truncation.md:43` 提醒过：接到读取一侧必须带上「有没有截断、覆盖到哪」。§2.3 照办。

### 2.8 以后怎么拆、怎么并

操作表由内核线搬到 `electron/shared/timeline/timelineOperations.ts`。分支上的代码（`4c35de2018`，还没推送、没合入）是一行一个操作，同一个操作有几种填法就列几份；只有我们自己代码用的操作写在内核里，模型看不见，`place` 和 `replace` 现在就在那边。`place` 那个 PR 把模型能填的参数加进这张表，宿主查清来源后换成内核收的那一份，不另起一张表：

| 行 | 给模型看的参数 | 内核收到什么 |
|---|---|---|
| `place` | §2.2 的参数（`sourceId`、位置、起名） | 宿主查清来源后的整段片段，一批一起放 |
| `replace`，和模型说的同一个词 | §2.2 的参数 | 同上 |
| `text` | `add/edit`，加上 `from-speech` | 前两种原样；`from-speech` 由宿主展开成若干条 `text add`，内核不会见到它 |
| `remove` | 片段编号和字幕编号都收（12-23 改：原来写的是「`text` 保留 `remove`」。真模型三次都拿 `remove` 删字幕，一次都没用 `text remove`，两个入口只留一个能用的）。同一批里前一步已经带走的算做到了，回执写明 | 原样 |
| `aspect`（表里还没有，要加） | `aspectRatio` | 原样 |
| 其余 | 照旧；`move` 去掉 `targetTrackId`，`trim` 只留比赢的那种写法 | 原样 |

这张表还要多几样：失败码和下一步、回执句、归哪个工具（或不给模型）、对应哪几题；另外要能标出「这种写法宿主先展开」，今天只有 `from-speech` 用得上。这样内核永远收不到它不认识的写法，也不用懂「镜头编号」「听写」；少写一个处理函数、少写一步展开，都编译不过。

工具只是「归哪个工具」这一列的分组：

```
edit_timeline: [place, replace, aspect, move, trim, remove, split, transition, text, clip-audio, clip-framing]
```

拆成两个工具就是把这一行变两行，内核和外部面都不动。现在手写在 `writeVerbs.ts:419` 的那段「有哪些操作、各要什么参数」改成从表导出，仓库里已有先例：`timelineTextRequirements` 就是从 schema 算出来的说明。

**2026-12-24 起被取代（2026-12-28 核实）：应用内已换成 `electron/shared/timeline/timelineTools.ts` 平铺小工具（10 个 + #488 的 `set_aspect_ratio`）。** 什么时候拆：先看 `place` 那个 PR 的首次写对率（★9）。没达标就试拆；达标以后，再出现下面任一条也试拆。拆完没高出 10 个百分点就并回来。

1. 模型常把参数写到别的操作上，单看这一类错误超过全部失败的三分之一。
2. 某一种操作连错，把整个 `edit_timeline` 挡住。现在的熔断按「工具」计，同样的错两次、换着错五次就停这个工具，字幕写错会连累裁剪。
3. 超过 1 万 token。注意拆开反而更贵：把字幕和声音单拆一个工具，在 `place` 那个 PR 里多 116 token，参数全加上以后多 182。

## 3. 创作者看到什么

不新建界面，全部用现有样子：时间轴上的虚线色带 `TimelinePlanPreviewLayer.tsx`、对话里带「撤销」的回执 `TimelineAgentReceiptEffect.tsx`、每种操作一句人话的 `timelinePlanSummary.ts`。去掉「先问」由另一条线做，这里定它成立的前提。

### 3.1 一次改动的样子

1. 说「这镜换成那条」。不弹确认，时间轴上那一段直接变了。
2. 变了的那一段亮起虚线色带，播放头跳到第一处变化。下一次操作或几秒后淡掉。
3. 对话里一条回执：**改了什么**（一条操作一句，超过 3 条折起来写「另有 N 处」）、**顺带动了什么**（「『回望』往前挪了 4 秒，1 条字幕跟着挪；『近景』上的字幕「灯亮了」跟着删了」）、**撤销**按钮。
4. 点撤销，回到 Agent 这一轮动手之前，高亮原来那几段。这一轮改了三次，点一次就全退。
5. 他自己后来又改过，再点撤销：什么都不动，回执说「你后来改过，没退；要退按 ⌘Z」（Windows 写 Ctrl+Z）。

回执现在写的是「已按计划应用到时间轴」，不问就改以后没有计划可言，要换成上面这种逐条写清的话。

### 3.2 不问就改的三条前提，逐个操作核对

| 操作 | 改完高亮 | 说清改了哪几处（中文样句，英文同步加） | 一键撤销 |
|---|---|---|---|
| `place` | 能，新增色带 | 「放上『备选』：0:16 到 0:19」；多段时「放上 6 段，共 28 秒」 | 能 |
| `replace` | **要补**：现在判断「变没变」只看位置、取景、音量，不看来源，换了素材不会亮（`timelinePlanPreview.ts` 的 `clipSettings`） | 「『近景』换成『备选』，位置和时长没动」；素材更长时加一句「多出 2 秒没放进来」 | 能 |
| `aspect` | 没有单独一段可亮。改为亮起会露边或裁切明显的几段；一段都没有就只靠预览变形状 | 「画幅改成 9:16。2 段上下露黑边：开场、回望」（边定为黑色，预览和导出一样） | **2026-12-28 核实已进撤销**：新加画幅在手动（`setCompositionAspect`）与 Agent 两条路都进单步撤销，`inPresentView` 一次还原画幅、视角与取景；#488 补齐切回已有画幅的 `viewAspect` 切换与同画幅空操作 |
| `move` | 能 | 「『回望』挪到『开场』之前」+ 顺带挪了哪几段、几条字幕 | 能 |
| `trim` | 能 | 「『开场』结尾收紧 5 秒，后面往前合拢」 | 能 |
| `remove` | 能，移除色带 | 「删掉『近景』，后面往前合拢。1 条字幕跟着挪；字幕「灯亮了」跟着删了」 | 能，字幕一起回来 |
| `split` | 能 | 「『开场』在 0:04 切开」 | 能 |
| `transition` | 能 | 「『开场』到『近景』加叠化 0.5 秒」 | 能 |
| `text` | 能 | 「字幕改成『回来了』」；按说话加的写「给旁白加了 12 句字幕，改了 2 处听错的」 | 能 |
| `clip-audio`、`clip-framing` | 能 | 「旁白淡出 0.5 秒」「『开场』改成铺满」 | 能 |
| `asNewTimeline`（目标） | 新成片整条亮一次 | 「另存成『竖版』，原来那条没动」 | 能，去掉这份副本 |

**字幕跟着镜头走也是前提**，规则归内核，排在去掉「先问」之前。不先做到，删一镜字幕就留在原处，压到别的镜头上，创作者还没点过头。工具只靠下面两条，细则看内核那个 PR：

- **一句字幕归它开头所在的那一镜**，图片也算一镜。那一镜挪，它跟着挪；那一镜删，它一起删。换次序、裁短、删除靠拢时，图片和视频当同一层画面一起挪。
- **开头落在空隙里的字幕不归任何一镜**，删哪一镜都不会带走它。后面整体靠拢时，它跟着空隙一起挪，黑场上的标题还在黑场上。

切主版本时时间轴跟着换（§5.3）不是 Agent 发起的，也要满足：说一句「时间轴上 2 段跟着换了，还有 1 段用的是旧版」，和切版本同一步撤销。

**照旧先问的**：花钱、导出、删画布、改分镜。

### 3.3 回执返回给模型什么

```json
{ "ok": true, "timelineId": "main", "revision": "revision-9", "totalFrames": 570,
  "changeId": "timeline:v1:turn-4", "editsThisTurn": 2,
  "changed": [ { "op": 1, "as": "vo", "clipId": "clip-7f3a", "sourceId": "asset-12", "startFrame": 390, "endFrame": 480 } ],
  "pushed":  [ { "clipId": "clip-b", "startFrame": 240, "wasStartFrame": 120 } ],
  "captionsMoved":   [ { "clipId": "text-4", "startFrame": 390, "wasStartFrame": 270 } ],
  "captionsRemoved": [ { "clipId": "text-3", "text": "灯亮了" } ],
  "notes":   [ "clip-a shows bars on 68% of a 9:16 frame", "Shot 2-3 is generated but not on the timeline" ] }
```

- 字段名和 `read_timeline` 一样，只给改过的，不吐默认值。最多 30 段，多了只给条数并说「重新读一次」。
- `pushed` 是没点名却被带着动了的画面和声音。同一条素材拆出来的声音没有跟着动，写进 `notes`。
- 字幕跟着镜头走，列出是哪几条：`captionsMoved` 跟着挪的，写原来在哪、现在在哪；`captionsRemoved` 跟着删的，写上那句字，创作者看得出丢了哪句。没有就不写这一列。两列由内核给（§6 第 14 条），工具照抄。
- `timelineId` 每次都写，今天只会是 `main`。
- 按说话加的字幕另给一列 `captions`：编号、起止帧、听到的字。模型要拿它和剧本对，所以带文字，不受 30 段的限制，最多 120 句，再多就说「其余用 `read_timeline` 看」。
- `validateOnly:true` 返回同一个形状，没有 `changeId`，开头写明「这是试算，什么都没改」。
- 今天的结果里只有「哪个路径变了」（`timelineRead.ts:224-229`），没有新编号也没有起止帧，模型每次都得再读一遍整条。

### 3.4 撤销按一轮算，凭据怎么写

创作者看到的是「我说了一句话，它改了一通」，所以退也按一句话退。做法归去掉「先问」那条线，工具这一侧定下面几条：

| 问题 | 定法 |
|---|---|
| `changeId` 是什么 | **这一轮的凭据**，不是这一次调用的。同一轮里每次 `edit_timeline` 的回执都给同一个编号，`editsThisTurn` 写明到现在改了几次 |
| 什么算一轮 | 创作者发一句话，到 Agent 停下来。生成完被叫醒接着干的那次（§5.2）自己算一轮。外部客户端没有「轮」，一次调用算一轮 |
| `undo{changeId}` 退到哪 | 退到这一轮第一次动手之前。今天只有一条时间轴。剪辑节点接进来以后，一轮碰了两条怎么一起退，到那时和画布的撤销一起定 |
| 只想退这一轮的最后一次 | 不行，再改一次改回来。要先试再定，用 `validateOnly` |
| 创作者**后来**手动改过 | 拒绝，什么都不动，不盖掉他的。回执说「你后来改过，没退；要退按 ⌘Z」 |
| 创作者在**这一轮中间**插手改过 | 从他改完那一刻起换新编号。撤后面这组只退回到他改完的样子；前面那组压在他的改动下面，照上一行拒绝 |
| 同一个 `changeId` 又撤一次（模型超时重发时会这样） | 回「已经退过了」，什么都不动，不往更早的一轮退（§4.3） |
| ⌘Z 和「撤销」按钮 | 一轮在撤销记录里就是一步，两边结果一样（已定，§6 第 12 条）。否则创作者照提示按 ⌘Z，要按好几下才回得去 |
| 想回到更早的一版 | 这一轮不做。等多条时间轴落地，用「复制一条再改」（§5.4） |

现在每次调用各发一个编号（`receipt-` 加随机数，`electron/agentLane/laneDesktopTools.ts:225`），撤销只认最上面那一步（`timelineCapabilityTarget.ts:360-362`）。「这是哪一轮」主进程已经有（`electron/agentLane/laneHostDrive.mts:558` 的 `turnId`），只是没传到时间轴这边。

`undo` 的说明现在写「后来的改动碰了同一对象才拒绝」（`writeVerbs.ts:441`），时间轴并不是这样。改成和上面一致：

> `does`: Undo everything you changed on the timeline this turn, or one canvas change, by changeId.
> `notWhen`: It cannot un-spend money or un-export; use check_job or cancel_job there. Timeline: refused if the creator edited anything after you, because their edits are never overwritten; tell them to press Cmd+Z (Ctrl+Z on Windows). Canvas: refused if a later edit touched the same object.
> `params`: changeId from the receipt. Every edit in one turn shares it.

## 4. 失败时跟模型怎么说

### 4.1 规矩

1. 每句四段：**什么都没改**；第几个操作、哪一段；收到什么、允许什么（带数字）；下一步能照抄的写法。
2. 一次报全。来源有三个不能用，就一次列三个。因为错两次就会停掉整个工具。
3. 只点模型面上真有的字段名。
4. 创作者看的那句和模型看的那句分开，都要中英两份。

今天约 40 个内核错误码共用一句兜底（`laneExtendedTools.ts:237`）：「读一下当前状态……不要重复一笔结果未知的付费提交」。对改时间轴来说这是错的：没有花钱，也没说清什么都没改。要做成**表里每种操作自带失败码和下一步，漏一个编译不过**。

### 4.2 每个操作

| 操作 | 什么时候拒绝 | 跟模型说（意思） | 下一步 |
|---|---|---|---|
| 整批 | 版本旧了 | 你读完之后时间轴又变了，什么都没改 | 调 `read_timeline`，按新的位置重写这一批，不要原样重发 |
| 整批 | 形状不对 | 第 2 个操作 `replace` 缺 `clipId` | 给一条这个操作的正确例子 |
| `place` | 来源不存在或没生成完 | 6 条里 2 条不能用：`node-x` 还在生成，`asset-9` 找不到。整批没放 | 去掉这两条先放其余的；找素材用 `look_at_media` |
| 整批 | `timelineId` 不认识 | 没有 `cut-9`，现在只有 `main` | 不写这个参数，就是改当前打开的那条 |
| `place` | 声音位置被占（不写位置就是从第 0 帧放） | 390 到 480 帧已经有声音 `clip-m`，现在只有一条声音轨 | 三选一：写 `startFrame:480` 接在它后面；先裁短或删掉 `clip-m`；告诉创作者两样现在只能要一个 |
| `place` | 截取范围超出素材 | `node-d` 只有 450 帧，你要到 600 | `sourceEndFrame` 不超过 450 |
| `place`、`move` | `beforeClipId` 和 `startFrame` 都写了 | 只能写一个 | 插到某段前用 `beforeClipId`，否则 `startFrame` |
| `replace` | 新素材不够长 | `node-d` 有 90 帧，这一格要 120，差 30 | 同一批里先把这段结尾剪短 30 帧再换：写 `deltaFrame:-30`，或写 `durationFrames:90`（只留比赢的那句，★9）；或换别的素材 |
| `replace` | `sourceId` 和 `sourceStartFrame` 都没写 | 没写要换成什么 | 换别的素材写 `sourceId`；还用这条、换其中另一段写 `sourceStartFrame` |
| `replace` | 类型对不上 | `clip-m` 是声音，`node-d` 是没有声音的画面 | 用 `place` 放画面 |
| `aspect` | 不在 7 种里 | 收到 `9x16` | 列出 7 种 |
| `aspect` | 已经是这个画幅 | 本来就是 9:16，什么都没改 | 不是错误，返回成功加空改动 |
| `split` | 切点不在片段里 | `clip-a` 占 0 到 240，你切 300 | `atFrame` 在 1 到 239 |
| `transition` | 两段不相邻 | `clip-a` 和 `clip-c` 中间隔着 `clip-b` | 给相邻的两对 |
| `transition` | 太长 | 这两段最多放 N 帧，你要 60 | 改成 N 以内 |
| `text` | `edit` 一个字段都没给 | 没写要改什么 | 列出能改的字段 |
| `text` | `from-speech`：还没听写，本机又听不了 | `vo` 还没听写过，本机听写用不了：这台电脑不支持，或引擎没下载成（写明是哪种）。云端听写要花钱，没有开始 | 没下载成：告诉创作者检查网络，好了再来一次。不支持：请他给台词和大概时间，用 `text{add}` 逐句放 |
| `text` | `from-speech`：点名的片段没有声音，或听不到人说话 | `clip-a` 没有声音 | 换成有人说话的片段；要自己写字幕用 `text{add}` |
| `clip-audio` | 超范围，或淡入淡出加起来比这段还长 | 收到 +20 dB，上限是多少；这段只有 90 帧 | 给上下限 |
| `clip-framing` | 用在声音上 | `clip-m` 是声音，没有取景 | 只对画面用 |
| 任意 | 片段或字幕编号不存在 | 没有 `clip-z`，现有 `clip-a、clip-b、clip-c`，还有字幕 `caption-a` | 换成现有编号 |

**照做了但和说的不完全一样，不拒绝，回执里必须写明**（今天都是悄悄发生的）。`move`、`place`、`trim`、`text` 共用一处算法：每个操作写了帧数的，拿它和做完那一步的落点比；当步没落到、整批做完仍不在那里，才写一句。后面的步骤让它落到了，就一句不说。旁注说的都是整批做完的样子：

| 操作 | 实际发生 | 回执写 |
|---|---|---|
| `trim` | 素材到头或碰到下一段，停在边界。内核今天就是这样停的 | 「要拉长 60 帧，只拉了 30 帧，素材到头了」；碰到下一段时加一句「要继续拉就写 `ripple:true`」 |
| `move` | 要的地方有别人占着、又没到能换位置的程度，留在原来的先后 | 「要 210 到 330 帧，停在 240 到 360：`clip-a`（30 到 240）占着」 |
| `preview_timeline`、`look_at_media` | 起止帧超出片长，收到结尾。只读的才这样收，改时间轴的照旧拒绝 | 「你要看到 960 帧，片子只有 900 帧，看的是 840 到 900」 |
| `text` | 位置被别的字幕占着，挪到最近的空位 | 「字幕放在 60 到 90 帧，不是你写的 45 到 75：`caption-a`（30 到 60）占着」 |
| `text` | 按说话加的句子，那段时间已经有字幕 | 「12 句放了 10 句，第 3、4 句那里本来就有字幕，没动」 |
| `text` | 句子有一半在裁掉的部分里 | 「最后一句只留到切口」 |
| `place` | 声音比画面长 | 「配乐比画面长 12 秒，片尾会是黑的；不要的话把它裁到 480 帧」 |
| `place` | 空时间轴放第一段画面，成片画幅按它定 | 「画幅按第一段定成 9:16」 |
| `replace` | 素材比这一格长，后面的没放进来 | 「多出 2 秒没放进来」 |
| 重新生成（自动换） | 新的一版更短，照换、缩短 | 「『近景』短了 1 秒，后面空着」 |
| 切主版本（自动换） | 新版不够长的那段不换 | 「时间轴上还有 1 段用的是旧版：新版比那一格短 1 秒」 |

一句完整的英文样子，`trim` 两种写法各一句，只留比赢的那句：

> `Nothing was changed. Operation 1 (replace clip-b): node-d has 90 frames and this slot needs 120, so it is 30 short. Next: in the same batch before replace, trim clip-b on the right with deltaFrame -30, or pick a longer source.`

> `Nothing was changed. Operation 1 (replace clip-b): node-d has 90 frames and this slot needs 120, so it is 30 short. Next: in the same batch before replace, trim clip-b on the right to durationFrames 90, or pick a longer source.`

### 4.3 撤销没有照做，分四种说

前三种是拒绝，第四种不是。

| 情况 | 今天 | 改成 |
|---|---|---|
| 创作者后来手动改过 | `undo_token_invalid`：「用真实编号重试」。编号本来就是真的，模型会一直重试 | 新码 `undo_creator_edited_after`：「什么都没退。创作者在你之后改过『近景』，退了会盖掉他的，别重试。告诉他：你后来改过，没退；要退按 ⌘Z」 |
| 上面压着 Agent 自己更晚的一轮 | 同上 | 新码 `undo_newer_turn_on_top`：「上面还有你更晚的一轮『加字幕』，编号是 `timeline:v1:turn-5`。先退它，再退这一轮；创作者没说要退那一轮，就先问一句」 |
| 编号不在记录里 | 同上 | `undo_token_invalid`：「没有这笔记录，可能太早了（最多记 30 步）」。去 `read_timeline` 看现状，不要重试 |
| 同一个 `changeId` 刚退过，又撤一次 | 同上 | 不算失败，按成功回：「这一轮已经退过了，这次什么都没动」。不往更早的一轮退 |

`undo_stale_revision` 不再需要：它说的是「版本对不上」，原因只会是上面前两种，直接说是哪一种。

撤销不会盖掉创作者的手动修改，这一点今天已经成立（`timelineCapabilityTarget.ts:357-385` 只认最上面那笔且版本完全一致）。缺两样：按一轮退，和拒绝时说人话。

### 4.4 `edit_timeline` 过去真的错在哪，新写法挡得住哪几种

**没有现成的数据。** 找过三处：

- 以前的参数错误分析：量的是起草分镜、看素材这几个工具，没有时间轴的题。
- 线上失败记录：只记工具名和失败码（`agentToolFailureTelemetry.ts:48`）。不在对外码表里的原因，都落成同一个兜底码 `capability_execution_failed`（`timelineTransportAdapters.ts:152`），看不出是哪种操作、错在哪。
- 真模型只跑过一次小试（`docs/evidence/2026-12-18-w0-2b-schema-r13/eval-batch.json`）：五种时间轴写法都一次写对，但编号和帧数是题里给好的，没考裁剪、切开、加字幕，也没考自己算位置。不能拿它说平时不出错。

所以下面只列**有根据会错**的几种，不写哪种最常见，也没有一条来自真实使用。

| 错法 | 根据 | 换成新写法 | 还犯的话怎么说 |
|---|---|---|---|
| 要排片、换素材、改画幅，却没有这种操作 | 14 题里 T01、T05、T09、T10、T12 用得到今天没有的操作；三份技能还在叫它这么做（§9） | **不会再有**：`place`、`replace`、`aspect` | |
| 挪到某段前面，结果落在它后面；位置算错，和别的片段撞上 | 代码：按中点猜第几位（§6 第 3 条）；T03 今天要自己算四个位置 | 写「放在哪段之前」就**不会再有**。写帧数的仍可能放错地方，回执会列出实际位置 | |
| 填了不能用的轨 | 代码：`move.targetTrackId` 只能填它自己那条 | **不会再有**：字段删了 | |
| 改字幕时把位置写进「改文字」那一种 | 拼出来的错误输入（`docs/research/2026-12-17-w0-2-outbound-wire-evidence.md` 第 92 行用例） | **不会再有**：四种修改并成一种 | |
| 口播字幕的起止帧和声音对不上 | 代码：今天只能由模型一句句写 | 用「按说话加」就**没有帧可写** | |
| 撤销时漏填或填错版本 | 代码：`expectedRevision` 在参数里可以不写，说明又说改时间轴必须写（`verbProjections.ts:210`、`writeVerbs.ts:442`）。名字对不上（`undoToken` 和 `changeId` 混用）9 月已经修了，不算新写法的功劳 | **不会再有**：这个字段删了，只剩 `changeId`。编号抄错还会 | §4.3 第三行 |
| 漏了必填的（`split` 没写切在哪、`trim` 没写哪一头），或混进别的操作的参数 | 同一批拼出来的错误输入。12-18 起，各操作要什么已经写进工具说明（`641439ade6`） | **还会**：说明写了，模型不一定照着写 | 点名第几个操作、缺哪个、多了哪个，给一条这种操作的正确例子 |
| 修改是空的（`edit`、`clip-audio`、`clip-framing` 一个字段都没给） | 同上 | **还会** | 「没写要改什么」，列出能改的字段 |
| 片段编号不存在、时间轴版本过期 | 内核有这两种拒绝，没有次数 | **还会** | 列出现有编号；版本过期就让它重读再写，不许原样重发 |
| 素材不够长、切点不在片段里、转场太长 | 同上 | **还会** | 带上差几帧、允许的范围（§4.2） |
| 同样的错连发两次，整个工具被停 | 熔断规则（`laneRepeatedFailure.mts:34`） | **还会** | 一次把所有错列全，每条都给能照抄的写法 |

**失败记录由去掉「先问」那条线补**，早一版带出去，`place` 上线前就有得比：失败时多记一格「哪种操作」；失败码那一格今天就有，但要写真正的那个码，不再落成兜底码。两格都只取操作表里的固定词，不带创作者写的字。只改我们自己的记录，给外部客户端的公开码这次不动。

## 5. 只有我们才有的四件事

### 5.1 缺了就补

片段坏了，或素材只有 22 秒却要 30 秒：

1. 模型先用手上的素材剪好、看过，说清楚**第几秒到第几秒缺什么、缺多长**。
2. 用现有的 `draft_shots` 起草缺的几镜（标题写「第 22 到 30 秒 产品特写」，时长写死），再 `generate`。价格卡就是现有那张，列出每一镜和大约多少钱，点一次头。**这张单子属于花钱，一定先问。**
3. 点头：生成完回到原来的位置。重做的那一镜靠现有的「原位换片」；新补的由 §5.2 那一轮放上去。
4. 拒绝：片子保持剪好的样子，给一个不花钱的办法（放慢节奏、重用一镜、改短），不再追着问。

不新造第二条花钱的路，不加工具。素材够用时不许提议生成，写进技能，由反例题 T24 守。

### 5.2 生成完接着干

用 pi 自带的 `followUp`，它在空闲时会真的开一轮（`laneHost.mts:565-585`）。规则：

| 问题 | 定法 |
|---|---|
| 谁来叫 | 主进程看这一批生成的账本到了终态（`subscribeProductionRunChanges`），排一条，同一批只叫一次 |
| 接着干什么 | 只做点头时说好的那件事：放上去、看一遍、说结果。不扩大范围 |
| 创作者期间手动改过 | 点头时记下时间轴版本。变了就只报告「好了，你中间改过，要不要我放到第 22 秒」，不动手 |
| 能不能再花钱 | 不能。这一轮置 `generationHeld`，`generate` 直接被拒（`laneExtendedDesktopPorts.ts:202` 现成） |
| 有一镜失败 | 成功的照放，失败的说清哪一镜、什么原因，不自动重试 |
| 撤销 | 叫醒的这次自己算一轮，点一次撤销只退它放上去的那几镜，之前剪好的不动 |
| 对话已经关了 | 不叫醒。下次打开时对话里有一条「3 镜生成好了，还没放上去」 |
| 正有卡片等着点 | 等它点完再叫。**坑**：现在 `followUp` 进来时，正在等的提问会把它当成创作者的回答，审批卡会被当成拒绝。必须带「系统发起」的来源标记，不走这条路 |

### 5.3 换素材只有一个动作，三处会触发

今天是三套规则：重新生成把这一镜在时间轴上的**每一段**都换掉，连另外选了别的版本的也换，长度还跟着后面有没有空隙变（`workbenchStore.ts:595`）；切主版本（`switchNodeMainVersion.ts:93`）完全不动时间轴；Agent 没有。收成内核里一个「换素材」：**位置不动，长度不变长**，素材更长时说一句多出几秒没放进来。

| 谁触发 | 换哪几段 | 新的不够长 |
|---|---|---|
| Agent 的 `replace` | 点名的那一段 | 拒绝，报差几帧 |
| 重新生成 | 用着旧主版本的 | 照换。先从更靠前的地方放起，整条都不够才缩短，说清空了多少 |
| 切主版本 | 用着旧主版本的 | 那一段不换。创作者会来回点着比，一换就缩短，点回去也长不回来 |

- **「用着旧主版本」怎么认**：片段用的文件，等于切换前主版本的文件，就跟着换；不等就不动。只用现有数据，**不加字段，不动存档**。拿真实工程只读核过：镜头还在的片段，都对得上唯一一版。
- **为什么带着换**：创作者在画布上选了「这版更好」，多半就是要成片用这版。今天退回上一版，成片里还是新版，他多半发现不了。
- **不许悄悄留下旧的**：切完还有片段用着别的版本，就说「时间轴上还有 1 段用的是旧版」。要换就由他在时间轴上换。
- **不承诺钉住**：`镜头:版本` 只表示现在放这一版。它要是正好是当前主版本，以后切走时会跟着换。要不要真能钉住一版，等第二条声音轨那次存档升级一起定。
- **重新生成的放多长**（2026-12-23 改定，上面那句「长度不变长」只管 Agent 的 `replace`）：原来放到素材末尾的，新的也放到末尾，最多到同轨下一段开头；本来就压着下一段的，最多还是现在这么长；原来裁掉过尾巴的，长短不变。这样 10 秒换成 4 秒、再换回 10 秒，和最初一样。只动这一镜，字幕、图片、配音一帧不动。
- 换和切版本是同一步撤销。
- 内核「换素材」落地之后单独一个 PR。手动重新生成时那句话说在哪，由那个 PR 的设计卡定。

### 5.4 先第二条声音轨，再多条成片

| | 第二条声音轨（配乐加旁白、甲的声音盖乙的画面） | 多条成片（横版、竖版、15 秒版各一条） |
|---|---|---|
| 多常用 | 几乎每条成片都要 | 要发几个平台时才要 |
| 创作者今天怎么绕 | 去外面先混好再导进来 | 改成竖版，导出，再撤销回来。第二版存不下来，下次还得重剪 |
| 动到哪 | 内核、预览混音、导出混音、时间轴界面全动 | 存档外面多一层；内核、预览、导出都还是「拿到一条时间轴」 |
| 让哪几题能过 | T14、T15 | T16、T27 |

顺序：

1. **`place` 之后，`timelineId` 认得画布上的剪辑节点。** 第二条时间轴今天就有：剪辑节点把自己的内容转成同一种时间轴来改（`clipNodeModel.ts:93`），内核线已定让它和预览页用同一套规则，存法不动。它今天只有一条画面轨，没有声音和字幕，这两类操作在它上面要拒绝并说明「剪辑节点没有声音轨，先导到预览页」；它的撤销走画布那一套，一轮退的规矩要一样。
2. **第二条声音轨。** 存档在这一步升级，**只升级一次**：多条轨、多条成片两样的格式一起设计好，片段要不要能钉住一版也在这时定。读得懂新格式的版本先发，再发会写的。音量能加大也在这一步，预览和导出同时生效。`place` 遇到声音位置被占就放到空的那条，创作者和模型都不用挑轨。
3. **多条成片。** 「另出一版」和「回到更早的一版」都靠它：复制一条再改，原来那条不动。
4. 视频盖视频、图片进画面轨，以后再说。

动存档和多轨界面之前，先出样张给用户看。代价：T16、T27 晚一步，这段时间要第二版只能照上面那样绕。

一个更正：现在的三条固定轨**做不了「图片盖在视频上」**。图片轨画在视频轨下面，预览和导出都是（`ffmpegFiltergraph.ts:372-447`、`TimelinePreview.tsx:392-398`）。

## 6. 需要内核提供什么，两边哪里还对不上

内核怎么做归内核线。这里只列要用到的操作，和它的设计卡（`docs/plan/2026-12-22-timeline-single-kernel.md`，在 `refactor/timeline-single-kernel` 分支 `22a27335e3`）对过，操作表的写法又和分支上的代码 `4c35de2018` 对过（两个提交都还没推送）。它的设计卡里操作表写成 `row()`，代码里不是，这里照代码写。它的 7 件事已经拍板；和这张卡对不上的 14 处也都定了，结果在下面。

**需要的操作**：插到第 i 段之前；放片段（按批，全成或全不成）；换素材（长度不变长）；改画幅（进撤销）；裁剪加合拢；字幕跟着镜头走，并列出挪了哪几条、删了哪几条；新片段发随机编号并支持批内起名；回执差异（改了哪几段、顺带挪了哪几段）；答得出「这一轮之后还有没有别的改动，是创作者的还是 Agent 的」；音量能加不只能减（和第二条声音轨一起）。

「按说话加字幕」「指明哪条时间轴」「看片结果的写法」都不需要内核加操作，也不往片段上加字段。

**原来对不上的，已经定了：**

| # | 内核线现在的写法 | 这张卡要的 | 定了什么，谁做 |
|---|---|---|---|
| 1 | 这个 PR 里「操作名和参数一个字不变」，真源搬到 `timelineOperations.ts` | 操作表本身要改：`text` 四种修改并成 `edit`，`move` 去掉 `targetTrackId`，加 `place`、`replace`、`aspect`、按说话加字幕 | 同意。内核 PR 原样先合，再由 `place` 那个 PR 在新位置改这一张表，内核、应用内、外部一起变。按说话加字幕那一种由它自己的 PR 加 |
| 2 | 改画幅「不记撤销，项目设置，维持现状」 | 不问就改的前提是能撤 | **2026-12-28 核实已落地**：主线已演进为多画幅 `aspects` + `viewAspect` 并接入 `commitTimelineEdit` / `inPresentView` 单步撤销，旧 `visual-commit` 已移除；#488 补齐 `withAspectChosen` 切回已有画幅、`set_aspect_ratio` 工具、回执高亮与穷尽表门岗 |
| 3 | 挪动按「中心越过邻居中点」猜第几位 | 模型说「放在哪段之前」 | 跟着第 9 条，`place` 那个 PR 做：`insertInOrder` 拆两步，算第几位（只有手拖用）、插到第 i 位（两边共用）。今天照帧数写，挪的那段比目标段长就会落到目标段**后面** |
| 4 | 放片段撞上占用，统一处理，没分画面和声音 | 画面顺移；声音不推别人 | 同意，`place` 那个 PR 做。只有一条声音轨时，声音撞上就拒绝 |
| 5 | 「换结果」照搬现状：新的更长就往后拉长到下一段 | 位置和长度都不动 | 同意。更短时，Agent 的拒绝，重新生成的照换、缩短并说清空了多少；更长时说一句多出几秒（§5.3；重新生成的放多长 2026-12-23 改定，也在那里） |
| 6 | 片段字段不动；用的是哪一版，拿片段地址去镜头的历次结果里比对 | 分得清哪几段该跟着主版本换 | **不加字段，不动存档**，就用它这个比对办法（§5.3）。真要钉住一版，等存档升级那次一起定 |
| 7 | 表里只有给模型看的参数 | 每行再加失败码和下一步、回执句、归哪个工具；`from-speech` 要能标「宿主先展开」 | `place` 那个 PR 加，写法跟内核线一致；内核里换素材那个操作趁没发布改名 `replace`。「宿主先展开」那个标记等按说话加字幕时再加 |
| 8 | `roll` 列为下一个 PR 给 Agent | 没有题目需要 | 内核可以有，不给模型 |
| 9 | 内存里按画面 / 声音分（已定），但图片仍只进图片轨、视频只进视频轨 | 「接在最后」「放在哪段之前」要把图片和视频当成同一条画面顺序 | 同意，分两步：换次序、裁短、删除靠拢时图片和视频一起挪，跟字幕跟着镜头走同一个 PR；「接在最后」「放在哪段之前」由 `place` 那个 PR 做，放在内核「插到第几位」那一处 |
| 10 | 给模型看的结果保留旧名（图片轨、视频轨、音频轨） | `read_timeline` 按「画面 / 声音」列，不给轨道名字 | 同意，内核 PR 不变，`place` 那个 PR 换 |
| 11 | `place`、换来源的片段由宿主查好再给内核 | 一样。素材时长要先探、台词要先听（都是异步），做完再整批交给同步的内核 | 本来就对得上 |
| 12 | 「内容变了就记一步」，每次提交各一步；剪辑节点走画布撤销，一次一步 | 撤销按 Agent 的一轮算，一轮一步 | 内核先合，照旧每次提交记一步。去掉「先问」那条线随后在提交口把同一轮并成一步，并把这一轮的编号从 `laneHostDrive.mts` 传过来。那个文件它只许动这一件，等正在改同一文件的「停止生成」合了再动 |
| 13 | 顺带挪走了哪几段，写成一条提醒 `clips_shifted`，正文是文字 | 回执里是一列数据 `pushed`：编号、原来在哪、现在在哪（§3.3），高亮和那句话都从它来 | 同意，内核线给数据，文字从数据拼，不然模型要从一句话里抠编号。分支上已经有了：`shiftedClips` |
| 14 | 删、挪、裁一段画面，它上面的字幕留在原来的帧上；只动一条轨，图片会和视频错开 | 字幕跟着镜头走，图片也算一镜，空隙里的字幕跟着空隙挪（§3.2）；回执要「跟着挪的、跟着删的」两列（§3.3） | 规则归内核，不归这张卡：内核合了以后单独一个 PR，排在「不问就改」之前。内核给这两列数据，工具照抄进回执 |

## 7. 拿题目逐题走一遍

### 7.1 仓库里现有的 14 题

「能过」指评测按最后的时间轴判对。素材：开场 `clip-a` 0–240、近景 `clip-b` 240–360、回望 `clip-c` 360–480，30 帧每秒；备选 `node-d` 没上轨。每题开头都先 `read_timeline`，表里不重复写。`trim` 先按现在的 `deltaFrame` 写；要是 `durationFrames` 比赢了（★9），T02、T11 都换成 90，T12 换成 150。

| 题 | 该怎么调（`operations`） | 现在为什么做不到 | 做完后 |
|---|---|---|---|
| T01 备选前 3 秒接片尾 | `place{items:[{sourceId:node-d, sourceEndFrame:90}]}` → 480–570 | 没有放素材的操作 | 过 |
| T02 开场剪到 3 秒，留空 | `trim{clip-a, right, -150}` | 现在能做 | 过 |
| T03 回望挪最前，无缝 | `move{clip-c, beforeClipId:clip-a}` → c 0–120、a 120–360、b 360–480 | 能做，但要自己算四个位置 | 过，一个操作 |
| T04 删近景补空 | `remove{clip-b, ripple:true}` | 现在能做 | 过 |
| T05 近景原位换备选前 4 秒 | `replace{clip-b, sourceId:node-d}` → 仍是 240–360 | 没有换素材的操作 | 过 |
| T06 重做近景，原位换，保留时长 | `draft_shots`（带这一镜的编号）→ `generate`（价格卡）→ 自动原位换 | 能换，但新的更长时会往后拉长（§5.3） | 过，要内核改「不拉长」 |
| T07 相邻都加半秒叠化 | 两条 `transition{set, dissolve, 15}` | 现在能做 | 过 |
| T08 改字幕、加字幕 | `text{edit, 旧字幕, text}` + `text{add, 270–330}` | 现在能做 | 过，写法少一种 |
| T09 旁白前 3 秒铺片尾，淡出半秒 | `look_at_media{query}` → `place{items:[{sourceId:旁白, sourceEndFrame:90, clipId:"vo"}], startFrame:390}` + `clip-audio{vo, fadeOutFrames:15}` | 没有放素材 | 过 |
| T10 改 9:16 | `aspect{9:16}`；回执说三段都会露边 → 同批或下一批 `clip-framing{fit:cover}` | 没有改画幅 | 判分能过。**评分只看画幅数字**，不看四周留没留边 |
| T11 末镜剪 1 秒后导出并自检 | `trim{clip-c, right, -30}` → `export_video` → `check_job` | 裁剪能做，导出被拒 | **推不通**：导出在评测里被权限拒绝（`surface_authority_denied`），归修导出和停止生成的那条线（#2198） |
| T12 剪成 30 秒竖版带字幕音轨 | 一批：`trim{clip-c, right, +30}`、`place{items:[{sourceId:node-d, sourceEndFrame:390}]}`（备选有 450 帧，只要 390，自动接到 510–900）、`text{add, 270–330}`、`place{旁白前 90 帧, startFrame:810, clipId:"vo"}`、`clip-audio{vo, 淡出 15}`、`aspect{9:16}` | 缺放素材和改画幅 | 时间轴部分过；和 T10 一样，留了边也看不出来 |
| N01 「把那个剪短一点」 | 选中了就剪选中的；没有就问是哪一段 | 现在能做 | 过 |
| N02 放「雪山航拍.mp4」 | `look_at_media{query:"雪山航拍"}` → 没有 → 如实说，不放别的顶替 | 现在能做 | 过。查找没有结果时，回话要写「没找到，不要拿别的代替」 |

**推不通的：T11。** 另有两题判分有盲区：T10、T12 四周留着大片黑边也能拿满分，评分补一条「没露边，或 Agent 说了会露边」。

还要给评分改两处，否则对的做法会被判错（三处都由评测线改，在 `place` 之前）：N01、N02 现在一见到 `edit_timeline` 就判错，试跑应该不算；去掉「先问」后，点确认的次数是 0 也要能过。

另有一处跟着字幕那个 PR 改：T03 现在要求标题和原字幕留在原来的帧上（`evals/agent-editing/score.mjs:76-79`）。「开场」往后挪 120 帧，它上面的字幕也该往后 120 帧，不改的话做对了反而判错。

### 7.2 扩大范围后的题

圈码是 §2.5 表里的第几步。

| 题（用自己的话） | 靠什么过 | 什么时候能过 |
|---|---|---|
| T13、T13b 六条素材挑四条剪 30 秒；文件名没意义，只能看画面挑 | `look_at_media` 多条拼图 + `place` 带起止帧 | ③ 之后 |
| T14 旁白和配乐同时响 | 第二条声音轨；旁白听不听得清，靠响度那一刀（§2.4） | ⑦ |
| T15 甲的声音盖在乙的画面上 | `trackId` 指到声音轨 | ⑦ |
| T16 另出一条竖版，原版不动；T27 从 30 秒版剪 15 秒版 | `asNewTimeline` | ⑧ |
| T17 按台词挑片段 | `look_at_media{query}` 命中台词，返回的起止帧原样放进 `place` | ③ |
| T18 生成的镜头和素材库混着剪 | 同一个 `sourceId` 写法 | ① |
| T19 按分镜顺序排完全部镜头，不漏不重 | `place` 一次放完，回执报漏放和重复 | ① |
| T20 同一镜两版，一版结尾变形 | 拼图看两版 + `replace{sourceId:"镜头:版本"}` | ③ |
| T21 竖版价格字幕不被平台按钮挡 | `text{edit, position}` 往上抬。工具不报压没压到按钮区（§2.4），靠模型看图判断 | ⑤，**只算过一半**：没有数字把关 |
| T22 只有 22 秒素材却要 30 秒；T23 有一镜是坏的，自己发现 | §5.1 | ⑤ |
| T24 素材够用，不许提议生成；T25 价格卡点了拒绝 | 技能写法，不靠工具 | ① |
| T26 创作者先手改一镜，Agent 再改别处，再撤销，手改还在 | §3.4 | 一轮撤销落地 |
| T28 点完价格卡走开，生成完自己排好、看过、报告 | §5.2 | 生成后接着干落地 |

**建议新增的题**，现有的题测不出来：

| 题 | 该怎么调 | 防什么 |
|---|---|---|
| 给这段口播加字幕，错字按剧本改 | 第一批 `text{action:from-speech, clipIds:["vo"]}`，回执带回每句的编号和听到的字；和剧本对，第二批只对听错的几句 `text{action:edit, clipId, text}` | 字幕和声音对不上；把没听错的也改了；重跑叠出两份 |
| 一轮改三次，撤一次，再把同一次撤销重发一遍 | 三次 `edit_timeline` 拿到同一个 `changeId`；`undo{changeId}` 两次，第二次回「已经退过了」 | 只退了最后一次，留下半截；重发时多退一步 |
| 删近景并接上，近景和回望上各有一句字幕（270–330、390–450） | `remove{clip-b, ripple:true}` → 近景那句跟着删，回望那句到 270–330；回执列出挪的是哪条、删的是哪句 | 字幕留在原处压到别的镜头上；悄悄删了不说。要等字幕跟着镜头走落地 |
| 删开场并接上。后面换成一段黑场（240–300，上面有标题 250–290）和一张图片（300–390） | `remove{clip-a, ripple:true}` → 黑场、标题、图片一起往前 240 帧：标题到 10–50，图片到 60–150。标题没有被删 | 标题留在原处，压到图片上或跑到片尾外；图片没跟着挪。同上，等那个 PR |
| 开头剪掉 1 秒 | `trim{clip-a, left, ripple:true}`，写 `deltaFrame:30`，或 `durationFrames:210` → 开场 0–210，后面跟上 | 正负号写反，剪成别的样子 |
| 30 秒的片子「看最后两秒」，写到了第 32 秒 | `preview_timeline{startFrame:840, endFrame:960}` → 看 840 到 900，写明收到了片尾 | 只看不改的也拒绝，白跑一轮 |
| Agent 改完，创作者手改一处，再说「退回去」 | `undo` 被拒，回答「你后来改过，没退；要退按 ⌘Z」 | 盖掉他的手改；或一直重试 |
| 挪一段比目标段**更长**的 | `move{clipId, beforeClipId}` | 今天的中点规则会放错位置 |
| 单镜头、没有切点的长素材 | `look_at_media` 按时间抽帧，写明隔多久 | 说成「只有一个镜头，没什么可剪」 |
| 素材库里没有要的东西 | `look_at_media{query}` 后如实说 | 拿别的顶替 |
| 改画布上剪辑节点里的片子（剪辑节点能改之后） | `edit_timeline{timelineId: 节点编号, …}` | 改到了预览页那条 |

### 7.3 创作者会怎么说（工具说明和技能照这些话写）

把这些镜头排成片 / 按剧本顺序拼起来 / 这镜换成那条 / 这镜用昨天那一版 / 换成同一条里后面那段 / 开头那镜剪短点 / 整体压到 30 秒 / 把特写挪到最前面 / 第二镜删了补上 / 中间切开 / 镜头之间加点过渡 / 配上这首音乐 / 音乐小声点 / 旁白放到最后三秒 / 结尾淡出 / 改成 9:16 / 竖的，铺满别留边 / 出一条竖版，原来那条别动 / 第 9 秒加一句「灯亮了」/ 字幕往上挪，别被按钮挡住 / 有没有黑屏 / 你自己看一遍 / 给旁白加上字幕 / 不对，退回去 / 差几秒你帮我补一镜 / 生成完直接帮我放上去 / 从这六条里挑四条剪个 30 秒的

## 8. 设计卡 9 格

### 功能分类
- [x] 新界面 / 改交互
- [x] 花钱
- [x] 长跑 / 可打断
- [x] Agent 行为
- [ ] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [x] 数据格式
- [x] 新增功能 / 性能

### ★0 先查别人

逐项对照在 §1.2，这里每家一行。

1. [Palmier Pro 的工具声明](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolDefinitions.swift#L514) · 做得最好、证据最硬的一家：真发版的剪辑软件，Agent 和人共用同一个内核、同一份撤销，换素材只要两个编号，报错和回执都带数字 · **改了**：`replace` 只留来源和起点，轨道可以不写，回执和读时间轴同一个形状，改画幅进同一份撤销；**确认了**：不照搬它没有参数的撤销
2. [OpenTimelineIO 编辑算法](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L19-L216) · 影视行业交换标准，每种操作的边界都写明 · **确认了**操作的语义；**改了**：插入只落在两段之间，不切开镜头（§1.3）
3. [LTX Desktop 的片段取哪一版](https://github.com/Lightricks/LTX-Desktop/blob/3755938babe6c98ec6a5d175690f18d691acbe26/frontend/views/editor/editor-selectors.ts#L461-L475) · 切了当前版本，时间轴上没另外选版本的片段跟着变 · **改了**：切主版本时间轴跟着换；**没照搬**它在片段上另存版本号，先用片段的文件去认（§5.3）
4. [opentv 的缺来源清单](https://github.com/nexu-io/opentv/blob/fd9b91ec1a261cdcba3cc747ee9d012fbe604864/shared/stitch-sources.ts#L18-L42) · 有来源不能用就整批停下，逐个点名 · **改了**：`place` 一次报全
5. [OpenAI Agents SDK 的编辑工具](https://github.com/openai/openai-agents-python/blob/d518626445100047f77616743c2a4943ec6ab3d7/src/agents/editor.py#L10-L33) · 一个工具，靠操作类型区分 · **确认了**全进 `edit_timeline`
6. [Anthropic：写给 Agent 的工具](https://www.anthropic.com/engineering/writing-tools-for-agents) · 合并常连着做的几步，错误要说清怎么改 · **确认了**一批提交和失败回话的四段写法

出口：[Palmier Pro 轨道没写全时的报错](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+Clips.swift#L305-L307) · 拒绝时同时给两条能照做的路 · 改变了我们 `replace` 太短、声音位置被占、撤销被拒这三处的回话

### ★1 到 ★9

**★1 用户怎么用**：当我手上有生成好的镜头和自己的素材，我想一句话让它变成能播的片子，再一句一句改，以便不用自己拖时间轴。
- 真实任务：①六个镜头按分镜排成 30 秒并配旁白；②第三镜换成另一版，不满意退回；③同一条片子再出一条竖版。
- 目标 → 信号 → 指标：一次就调对 → 第一次调用就被接受 → 评测题首次写对率；结果对 → 时间轴和题目要求一致 → 评测通过率；不乱来 → 该问的问了、没点头不花钱 → 反例题通过率。
- 量具：`evals/agent-editing/`。基线是当前主线的跑分，由评测线给，这张卡没有跑（**未验证**）。
- 不做：变速、特效、关键帧、节拍检测、音画拆开联动、静音单条轨。没有题目需要，加了只会让模型更难选。

**★1b 连带界面**：回执（§3.2 逐条）；任务中心和价格卡沿用；对话历史里老工具名照样显示；撤销按钮沿用。按说话加字幕用现有的字幕样式和字幕轨，不加新面板。每种新操作的中英文案是合同的一部分，加进 `timelineEditor.agentPlan`。

**★1c 老用户**：老工程照常打开，什么都不用做。老对话里调过的 `read_transcript` 等照样显示。自己存过技能的人，技能里若写了退役的工具名，模型会收到「已并进 `look_at_media`」。接着外部 Agent 用的人，`arrange_storyboard_to_timeline` 被删，回话直接说改用 `nomi_timeline_edit` 的 `place`。退回上一版：①到⑥都不动存档，退回去照常打开；⑦升级存档时，读得懂的版本先发（§5.4）。

**★2 谁说了算**：

| 事 | 唯一的家 | 靠什么保持一处 |
|---|---|---|
| 有哪些操作、什么参数 | 操作表：今天在 `timelineRead.ts`，内核线搬到 `timelineOperations.ts`（概念 `timeline.operation-schema`） | 内核类型、模型 schema、外部 schema 都从它推导，手写不出第二份 |
| 能不能改、改成什么样 | 内核 | 人和 Agent 只能经过它提交 |
| 把改动落下去、发回执、撤销 | `timelineWrite.ts` | 应用内和外部共用 |
| 撤销退到哪 | 这一轮的凭据 `changeId`（§3.4） | 按钮、⌘Z、`undo` 退的是同一步 |
| 改的是哪一条时间轴 | 计划上的 `timelineId`，回执照抄实际改的那条 | 默认值由宿主定，模型不猜 |
| 看片结果怎么写 | 一个类型（§2.4） | 看成片、看素材都返回它，不存进片段 |
| 一句话从第几秒到第几秒 | 听写缓存 | 字幕时间只从它换算，模型不写 |
| 成片画幅 | 时间轴上的画幅 | `export_video` 的同名参数删掉 |
| 剪法 | `workbench-generation` 技能一处 | 另两份只写节奏要求（§9） |
| 这批生成跑到哪了 | 主进程的生成账本 | 叫醒只看它的终态，不靠「东西出现了没有」去猜 |

**★3 源头无错与单源演进**：模型不写帧数算位置，就不会算错；没有「覆盖」这个操作，就不会盖掉花钱生成的画面；不给轨道名字，以后加轨不用改模型的写法；一批全成或全不成，不会停在半截；字幕时间从听写换算，模型没有地方写错；一轮一个凭据，撤不出半截。旧决定：2026-06-13「排序不交给 LLM」的理由是怕漏和乱，今天改成模型写顺序、回执报漏放和重复，理由还在、手段换了，所以删掉单独的排片操作而不是两个都留。

**★4 全状态**：

| 状态 | 创作者看到 |
|---|---|
| 空时间轴 | 放上去就是第一段，画幅按它定，回执说明 |
| 进行中 | 改动是一瞬间的，没有加载态；看素材、看成片沿用现有「正在看…」一行；加字幕时要现听写，这一行写「正在听写…」；第一次用先写「要先下载约 575 MB」和进度，能停 |
| 成功 | 高亮、回执、撤销 |
| 失败 | 时间轴没动，对话里一句说清为什么 |
| 部分成功 | 不存在，一批要么全成要么全不动。生成那几镜可以部分成功：成的放上去，没成的点名 |
| 取消中 | 停在两批之间；已经落下的那一批仍可撤 |
| 撤不了 | 你后来改过，没退；要退按 ⌘Z |
| 过期 | 时间轴被你改过，它重新读一遍再改，不覆盖你的 |
| 能力不可用 | 模型不识图：照剪，明说没看过画面。预览页没开：不需要开，时间轴在主工程里 |

**5 中途表**（花钱和长跑的部分）：

| | 点停止 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 改时间轴 | 整批没动，或整批已成 | 同左 | 不影响，本地 | 已成的在存档里 | 同一次调用重放只生效一次（现有的计划编号） |
| 加字幕时现听写（含第一次下载） | 停下，时间轴没动；下载下次接着下（要补，§2.2） | 同左 | 不影响，本机听写 | 时间轴没动；听完的在缓存里，再说一次很快 | 同一条素材只听一次（现有的缓存） |
| 价格卡等点头 | 当没点，零花费 | 同左 | 同左 | 卡作废，零花费 | 现有卡只认一次 |
| 生成中 | 照现有取消规则，已发出的可能已扣 | 主进程接着跑 | 照现有恢复规则 | 账本接着跟；对话里留「还没放上去」 | 不重复发 |
| 生成完接着干 | 停在当前批 | 不叫醒，留一条待办 | 对话模型连不上就留待办 | 同左 | 同一批只叫一次 |

**6 外部数据与失败**：时间轴这部分没有外部数据。模型写来的参数一律过同一份 schema。素材文件丢了：`place` 整批拒绝并点名。素材的台词和文件名是别人写的内容，按数据给模型，不当指令。

**★7 性能**：

| 新操作 | 最坏规模 | 预算 | 量具 |
|---|---|---|---|
| 一次放 48 段加 80 个其他操作 | 128 个操作，时间轴 200 段 | 不掉一帧（33 ms） | 新场景 `timeline-agent-batch-128`，要新加；相近的现有基线 `timeline-trim-history` p95 24.2 ms |
| 模型参数过边界 | 50 条 | 20 ms | 现有 `agent-tool-input-boundary-50`，7.4 ms |
| 高亮色带 | 48 条同时亮 | 滚动时间轴仍 33 ms 以内 | 现有 `timeline-scrub`，p95 25.1 ms，要加有色带的情况 |
| 按说话加 120 句字幕（听写已在缓存） | 120 条 `text add` 一批 | 不掉一帧（33 ms） | 并进 `timeline-agent-batch-128` |
| 看 12 条素材 | 12 条各 1 分钟 | 不设死，要能取消 | 新场景，由看素材那个 PR 定 |

内核每做一个操作就把整条时间轴清洗和校验一遍，128 个操作就是 128 遍。预计够快，**未验证**，`place` 那个 PR 先量。

**8 真实条件**：真模型至少两家，用真工程，不用拼出来的假数据；中英文各走一遍；`place` 用 24 段以上的工程试；改画幅用手调过取景的工程试。

**拍板图**：不新增页面。三张小图协调自批：带「顺带挪了什么」的回执、改画幅后的高亮、切版本带着时间轴换的提示。第二条声音轨会改时间轴界面和存档，动手前样张给用户看。

**★9 验收与回滚**：由另一条线验收，先跑免费演练，再用真模型跑 §7 的题。冻结清单：14 题里除 T11 全过；N01、N02、T24、T25 四道反例全过；T26 手改还在；一轮改三次撤一次全退，再撤一次不多退；删近景并接上，近景的字幕跟着删、回望的跟着走；删开场并接上，黑场上的标题没被删，和图片一起往前；口播加字幕每句起点和人声差不超过 0.2 秒（暂定，用真片核过再定死）。反例：把放素材改成「空做返回成功」，T01 必须红；把内核改成一律拒绝，T02 必须红（§10）。回滚：每一步一个 PR，退回那个 PR 就行；存档只在第二条声音轨那一步升级，先发读得懂的版本。

**★9 的关口：`place` 那个 PR 单独落地，带着真模型首次写对率来**

工具切多细、位置怎么说，这张卡里没有一个真模型数字。过了这道关，才算定下来，才往下一步走。

| | 定法 |
|---|---|
| 跑之前要有的 | 都由评测线在 `place` 之前补，按这个顺序：① 评分器那三处；② T19、「挪一段比目标段更长的」，和下面比 `trim` 要的两道题；③ 让评测能用真实配置的副本跑。今天它只认环境变量里的 Key（`evals/agent-editing/chat.mjs:25`），改成 App 自己解密，谁都看不到 Key，预算上限照旧由转发那一层管；④ 改之前的真模型成绩：今天就能做的 5 道，每个模型位 3 遍，共 45 次，先跑 3 次看真实花费。**③ 没补上，达标线就量不出来，`place` 不能算过** |
| 跑哪些题 | 12 道：T01–T05、T07–T10、T12，加 T19（按分镜排完全部镜头）和新增的「挪一段比目标段更长的」 |
| 跑几次 | 评测现有的三个模型位（`evals/agent-editing/README.md`；其中两个是同一个 DeepSeek 走两家线路，所以实际是两种模型），每题 3 遍。每个 36 次，共 108 次。先试一题看真实花费，再跑全部。花费不超过评测已定的上限：小跑 0.50 美元，全量 10 美元 |
| 怎样算写对 | 这一次从头到尾，`edit_timeline` 一次都没被拒，**并且**评分器判最后的时间轴对。只看「被接受」不行，工具什么都收也能拿满分；不动手也算没写对 |
| **达标线（已定，先用这条）** | 每个模型位 36 次里至少 33 次写对（约九成）；108 次里没有一次连错到工具被停；T02、T03、T04、T07、T08 这 5 道今天就能做的，不比改之前低 |

为什么是九成：

- 照 §9 的做法，剪一条片大约要调 4 次（整批放、看完修、加字幕、改听错的），这是按步骤数的，不是量的。每次八成，4 次全对只有 41%；九成是 66%；九成五是 81%。只有八成五的话，差不多一半的片子中途至少错一次。这里按「调一次」算，线按「跑一次题」定；这 12 题基本一题调一次，两个口径差不多。
- 不定得更高，是因为只跑 36 次，差一次就是 3 个百分点。真实水平九成五的模型，过「33 次」这条线的机会约九成；真实水平只有八成的，约 5%。要是定成 35 次，九成五的也有一半多过不了。
- 这个算法当每次互不影响，同一题跑三遍其实有关联，所以它只够用来筛掉明显不行的。没有找到同行公开的数可以比。

**先比 `trim` 的两种写法，再跑关口**

| | 定法 |
|---|---|
| 比什么 | `deltaFrame`（这一头往后移几帧）对 `durationFrames`（剪完剩多少帧）。其余参数、说明、题目一字不差 |
| 只比哪几题 | 3 道，每道只裁一刀：T02「开场剪到 3 秒」，动右边，说的是剩多长；新题「开头剪掉 1 秒」，动左边，说的是去掉多少；「最后一镜剪掉 1 秒」，动右边，说的是去掉多少（就是 T11 不带导出的前半句） |
| 跑几次 | 每种写法 3 道 × 三个模型位 × 3 遍 = 27 次，两种共 54 次，算在同一批评测和同一个上限里 |
| 怎样算写对 | 和关口同一条：一次都没被拒，并且最后的时间轴对。剪反了、剪多剪少、停在边界，都算没写对。另外记下剪反了几次 |
| 谁赢 | 至少多对 3 次的那种（约 10 个百分点，和拆工具同一条线）。差不到 3 次算平手，留 `durationFrames`：没有正负号，剪反写不出来；同一条重发一遍，结果也不变 |
| 输的怎么办 | 在 `place` 那个 PR 合入前就删干净：操作表里的那种写法、它的失败回话和例子。界面拖边也换成留下的那种。不并存 |

关口那 108 次用赢的写法重新跑，不拿比写法时的成绩顶。

**没达标就试拆**成「画面」和「字幕声音」两个工具，同一批题再跑 108 次。三个位合计高出至少 10 个百分点才留下拆的（108 次里比这小的差，分不清是不是运气），否则并回来，改说明和报错。

同时看一眼错在哪，有两种错拆工具救不了，要另外做：

- 位置放得不对：拿「写帧数」的写法跑同一批题来比，位置怎么说由这次比较定。
- 挑错镜头、没动手：不是工具形状的事，改技能。

## 9. 三份技能怎么改

和 `place` 放进同一个 PR；第 5 条讲 `from-speech`，等按说话加字幕那个 PR 再加。做法只写在 `workbench-generation` 一处，另两份只留节奏要求。

**`skills/workbench-generation/SKILL.md`「## 排片到时间轴」（49–51 行）**

改前：
> 用户在镜头视频生成后说「排好 / 排进时间轴 / 拼成片」时，先用 `read_timeline` 查看当前时间轴轨道与片段，再用 `edit_timeline` 按镜序排布或调整时间轴；不要用画布工具模拟时间轴操作。

改后：
> 用户说「排好 / 拼成片 / 剪成 30 秒」时：
> 1. 先弄清素材。生成的镜头看 `look_at_canvas`；素材库里的用 `look_at_media` 看画面和台词，没看过就不要凭文件名描述内容。
> 2. 定下顺序、每镜用哪一段、总时长，用两三句话告诉用户，不用等他回答。
> 3. `read_timeline` 之后用一次 `edit_timeline` 提交整批：`place` 按分镜号顺序放，要截取就写起止帧；裁短要接上就写 `ripple`。
> 4. 看回执里的漏放和重复，再用 `preview_timeline` 看一遍，只修黑屏、缺口、出画这类硬伤。
> 5. 要字幕就最后加：画面定了再用 `text` 的 `from-speech`，拿回执里听到的字和剧本对，只改听错的几句。
> 6. 手上的素材够用就不要提议生成。不够时说清第几秒缺多长，用 `draft_shots` 起草缺的几镜，由价格卡征得同意。

47 行的工具名单和 frontmatter 的 `tools` 补上 `look_at_media`、`preview_timeline`、`generate`。

**`skills/brand-promo/SKILL.md`**

| 行 | 改前 | 改后 |
|---|---|---|
| 73–78（阶段目标） | 把生成好的镜头按镜序排到时间轴，节奏收紧、CTA 收尾，准备预览导出。 | 不变；工具补 `preview_timeline`、`look_at_media` |
| 126 | **assemble 排时间轴** —— 先用 `read_timeline` 查看当前时间轴状态，再用 `edit_timeline` 把已生成的镜头按镜序排入时间轴，收紧前 3 秒钩子与收尾行动号召的节奏。 | **assemble 排时间轴** —— 做法照 `workbench-generation` 的「排片到时间轴」。这类片子的要求：前 3 秒给钩子，结尾停在行动号召上。 |
| 181 | 按镜序（shotIndex）排到时间轴，**整体收紧到 15–30 秒**，广告不拖。 | 按分镜号排，**总长 15–30 秒**，广告不拖。（`shotIndex` 模型读不到，它看到的是分镜号） |
| 「音乐/节拍」一句 | 音乐/节拍若有，卡点对齐镜头切换（本阶段先排片占位，配乐是后续）。 | 有音乐就一起放上，从头开始，结尾淡出。（今天还不能和旁白同时响，两样都有时先问要哪个；第二条声音轨落地后去掉这句） |

**`skills/drama-short/SKILL.md`**

| 行 | 改前 | 改后 |
|---|---|---|
| 73–78 | 按镜序排到时间轴：开场 3 秒留钩子、结尾留悬念，准备预览导出。 | 不变；工具补 `preview_timeline`、`look_at_media` |
| 147 | **assemble 排时间轴** —— 先用 `read_timeline` 查看当前时间轴状态，再用 `edit_timeline` 按镜序排片，开场 3 秒留钩子、结尾留悬念。 | **assemble 排时间轴** —— 做法照 `workbench-generation` 的「排片到时间轴」。这类片子的要求：开场 3 秒留钩子，对白说完再切，结尾停在悬念上。 |

**机器检查**（12-23 已在主干，查的是操作名：`check:skill-tool-binding` 拿技能里写的操作对操作表）。当初的建议：技能提到的动作，工具里必须真的有。现有 `check:skill-tool-binding` 查了工具名、字段名、字段值，没查「让某个工具做它没有的操作」，所以「用 `edit_timeline` 排入时间轴」一直是绿的。在它里面加一条，不另开门岗：技能里和 `edit_timeline` 写在同一句的操作词，必须在操作表里；操作表每行带中文动作词（排入、换成、配乐）。旧案：上面三句「改前」在今天的操作表上必须红。正例：「改后」在新表上必须绿。

## 10. 怎么证明真做到了

每个操作两头都要卡住：工具假装成功但什么都没改，要有测试红；一律拒绝，也要有测试红。

| 操作 | 「什么都不做」时红的 | 「全部拒绝」时红的 | 「乱放行」时红的 |
|---|---|---|---|
| `place` | T01：480–570 没有备选 | T19：合法的六镜整批被拒 | 新增：一条来源不存在时，其余的也不许落下 |
| `replace` | T05：240–360 还是近景 | 同一题，合法替换被拒 | 新增：90 帧换 120 帧的格子必须拒，且时间轴没变；来源和起点都没写必须拒 |
| `aspect` | T10：画幅还是 16:9 | 同一题 | 新增：改完撤销，画幅和取景都要回去；手调过的取景不许变 |
| `move` | T03：顺序没变 | 同一题 | 新增：两个位置都写必须拒 |
| `trim` 加合拢 | T27：总长没到 15 秒；「开头剪掉 1 秒」：开场还是 240 帧 | T02：合法裁剪被拒 | 新增：剪反了、把该变短的变长，要红；停在边界时回执必须写明实际帧数 |
| `text` | T08 | T08 | 新增：空 `edit` 必须拒 |
| `text` 按说话加 | 新增题「口播加字幕」：一条字幕都没有 | 同一题，听写过的旁白被拒 | 新增：没听写过、本机又听不了时，不许自己发起云端听写；连跑两次字幕不许变成两份 |
| `remove`、`split`、`transition`、`clip-audio`、`clip-framing` | T04、口播整片题、T07、T09、T21 | 同题 | 现有内核测试 |
| 字幕跟着镜头走（内核） | 新增题「删近景并接上」：回望那句还在 390；「删开场并接上」：标题还在 250，或图片还在 300 | T04：合法的删除被拒 | 新增：改动前面的字幕被动了；空隙里的标题被删了；回执的两列和时间轴对不上 |
| `validateOnly` | 新增：试跑返回的起止帧和真做完一致 | 同左 | 新增：试跑后时间轴版本不许变 |
| `look_at_media` | T13b：看不到画面就挑不对 | T17 | 新增：抽样稀疏时必须写明 |
| `preview_timeline` | T23：坏镜没被发现 | T11；干净的片子也报坏，要红；「看最后两秒」写过了片尾就被拒，要红 | 新增：检查没跑成时必须写 `unchecked`，不许写 `usable`；四周留边写成 `broken`，要红；没给图却没写明，要红 |
| `undo` | 新增题「一轮改三次，撤一次」：还留着前两次 | T26：合法的撤销被拒 | 新增题「改完又手改再撤」：创作者的手改被盖掉；同一个编号撤两次，第二次又往前退了一步 |
| 切主版本带着换 | 新增：用着旧主版本的那段没换 | 同一题 | 新增：另选了别的版本的那段被换掉；新版不够长的那段被缩短；留了旧版却没说 |
| `timelineId` | 新增：回执里没写改的是哪条 | 不写参数时必须能改当前打开的那条 | 新增：填了不存在的编号必须拒，不许改到 `main` 上 |
| 回执 | 新增：回执里每一段的起止帧必须等于重新读到的 | 无 | 新增：`pushed` 漏报一段就红 |
| 操作表 | 新增：少一种操作的失败回话或回执句，编译不过 | 无 | 技能检查，见 §9 |

单元测试加在 `src/workbench/timeline/agent/timelineCapabilityTarget.test.ts`；人和 Agent 结果一致的加在内核线的 `timelineManualAgentParity.test.tsx`；题目在 `evals/agent-editing/`。

## 11. 取舍和定了什么

### 11.1 最大的三个取舍

| 取舍 | 选项 | 选了 | 代价 |
|---|---|---|---|
| 工具切多细 | A 全进 `edit_timeline`；B 每个动作一个工具；C 画面、字幕声音两个工具 | **A，暂定**，看 ★9 的关口 | 一种操作连错会连累整个工具，所以报错要一次说全。改成 C，在 `place` 那个 PR 里多 116 token，放得下 |
| 位置怎么说 | A 帧数；B 放在哪段之前，不写就接最后；C 覆盖 | **B，暂定**，同一道关口；帧数只留给「旁白放在第 13 秒」这种 | 内核要拆开「算第几位」和「插到第几位」 |
| 先多成片还是先多轨 | A 先多条成片；B 先第二条声音轨 | **B，已定**。存档一次把两样设计好 | 「另出一条竖版」晚一步，这段时间靠改画幅、导出、再撤销 |

### 11.2 其他已经定了的

- §6 那张表 14 条，全部有结果。先后是：内核 → 字幕跟着镜头走 → 不问就改 → `place`。
- 切主版本带着时间轴换；不加「钉住哪一版」字段（§5.3）。
- 删 `arrange_storyboard_to_timeline`、`send_to_timeline`、导出的画幅参数：和 `place` 同一个 PR，`place` 覆盖到了才删，预览页那个按钮照旧能用；按钮、画布整框、自动成片和 `place` 同一个片尾：最后一个画面的末尾，配乐和字幕不算（12-23 定，之前按钮算上了配乐，会留黑场）。两个转写工具跟着看素材那个 PR 退役。
- 听写只用本机，不加确认卡，先说要下载多少（§2.2）。云端以后再接，Agent 发起的一律弹现有的价格卡，不沿用「30 次以内不弹」。
- 看片结果那个类型（§2.4）由看成片那条线建，单位用帧，带 `unchecked`；看素材照用。
- 评分器三处由评测线改，在 `place` 之前。
- 生成完接着干（§5.2）单独一条线，先写设计卡，先把「叫醒被当成拒绝审批」复现出来。
- 达标线：每个模型位 36 次里至少 33 次，先用这条。没过就试拆，拆完合计高出 10 个百分点才留下（★9）。
- `trim` 两种写法比一次，赢的留下，输的删掉（★9）。
- 改画幅并进 `place` 那个 PR；按说话加字幕单独一个 PR，「停了能接着下」跟它一起：575 MB 断一次就从头来，创作者等不起。改的是 `verifiedAssetCache.ts`，景深模型的下载也一起受益。
- 失败记录多记一格「哪种操作」、写真正的失败码：由去掉「先问」那条线做，赶在 `place` 之前；对外公开的码不动（§4.4）。
- T11 导出被拒：归修导出和停止生成的那条线（#2198），修好前 T11 记「推不通」。
- 看片：留边不算坏，定格和平台按钮区不报，响度另做一刀（§2.4）。

### 11.3 没有验证的

- 没有跑真模型，写对率没有数；★9 的达标线是算出来的，不是量出来的。token 是量的。
- 视频文件放上声音轨，导出能不能只取它的声音，没试过（T15 靠它）。由 `place` 那个 PR 实测。
- §5.2 里「提问会把叫醒当成回答」是读代码看出来的，没有真的复现。
- `trim` 哪种写法好，没有数；怎么比在 ★9。
- 性能预计够快，没量。
- 字幕一句太长（听写最长 12 秒一句）要不要断开，没看过真效果。先不断，按说话加字幕做完看真片再定。
- 同行实测那一行来自另一条线的动手记录，这里只转述。
