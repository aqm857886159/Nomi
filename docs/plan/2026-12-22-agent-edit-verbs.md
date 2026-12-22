# Agent 剪辑动作的工具设计

目标：创作者说「把这些镜头排成片」「这镜换成那条」「配上这首音乐」「改成 9:16」，Agent 一次就调对工具，结果直接落在时间轴上，看得见、一步撤得回。
归谁：唯一主人（`electron/shared/agentCapabilities/timelineWrite.ts`）
调用方：不改已有函数的行为（要改的只有模型看得到的那张脸，逐项列在 §2.6）
删掉：选。同一件事两个工具都能做的，定死留一个，另一个进 §2.6 的删除清单
同类产品：剪辑 Agent 的编辑工具；语义标准 [OpenTimelineIO 编辑算法](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L19-L216)。我们哪里绕开了它，见 §1.3

声明：纯文档
交接处：档案 → Agent 写参数，读了 docs/plan/2026-11-16-agent-writes-params-seam.md

> 状态：设计卡，等协调审；不改产品代码、不改技能文件。
> 行号以 `904f0143c3` 为准。token 是在这个提交上用 `check:model-schema` 的同一种估法（字符数除以 4）量的，新形状是用真的 Zod schema 拼出来再量，不是手估。
> 功能类别：花钱、长跑、可打断、改交互（9 格都填，见 §8）。

## 0. 一页看完

1. **不加新工具名，33 个变 31 个。** 放素材、换素材、改画幅都是 `edit_timeline` 里的一种操作；看素材并进 `look_at_media`，退役 `read_transcript` 和 `find_transcript`；看成片用 `preview_timeline`。
2. **操作表是唯一真源。** 操作的参数正本已经在 `timelineRead.ts:124` 的 `timelineOperationSchema`，内核类型和模型看到的 schema 都从它推导。这张卡只补三列（失败回话、回执句、给不给模型看），并把手写的那段参数说明改成从表导出。以后工具怎么拆怎么并，只改「哪几种操作归哪个工具」一行，内核不动。
3. **模型不算帧。** 插到哪里说「放在哪一段之前」，不说「第几帧」；什么都不说就接在最后。插入时后面的顺移，绝不盖掉别的片段，被顺带推走的列进回执。
4. **不问就改，前提是三条都做到**：改完高亮、说清改了哪几处、一键撤销。十一种操作逐一对过（§3.2）。只有「改画幅」今天撤不回来，内核没补上之前它不能上线。
5. **放得下。** 现状 9930 / 10000 token。动手部分全部换成新形状后是 9810；看素材、看成片也换完是 9410；多时间轴、多轨的参数全加上是 9559。

| 步 | 工具 | 模型写的参数 | 一句话用途 |
|---|---|---|---|
| 看懂素材 | `look_at_media` | `query? kinds? limit? assetIds? sourceStartFrame? sourceEndFrame?` | 找素材，看里面拍了什么、说了什么、切点在哪 |
| 定剪法 | 没有工具 | 无 | 写在技能里，只写一处 |
| 动手 | `edit_timeline` | `baseRevision summary operations[] validateOnly?` | 一批改动一次提交，要么全成要么全不动 |
| 看和听 | `preview_timeline` | `startFrame? endFrame?` | 整片抽帧，加黑屏、缺口、响度这些事实 |
| 改和退 | `undo` | `changeId expectedRevision?`（不变） | 撤自己最后一笔 |

## 1. 别人怎么做

### 1.1 三层里我们在哪一层

剪辑分三层：定死的底层（轨道是列表、片段和素材分开、一个项目多条时间轴、改动只有一个入口）；会变的外层（工具怎么切、叫什么、参数、报错）；只有我们才有的（片段认得自己是哪一镜哪一版、缺了就补、花钱规矩）。**这张卡只在第二层和第三层做事**，对底层只提「需要哪几个操作」（§6）。

工具切多细，同行没有共识：有一个编辑工具包办的，也有五十多个、一百多个的。所以不学谁的数量，按两条自己量得出的标准定：全部工具加起来不超 1 万 token；真模型在评测题上的写对率。

### 1.2 四列对照

| 谁 | 工具名和参数 | 报错 | 回执 | 好在哪，我们照搬什么 |
|---|---|---|---|---|
| **Palmier Pro**（开源里做得最全的剪辑 Agent，真发版的 Mac 剪辑软件，GPL-3.0，只借接口形状，不抄代码和文字） | [`add_clips`](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolDefinitions.swift#L321)、[`insert_clips`](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolDefinitions.swift#L345) 收一串；[`swap_clip_media`](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolDefinitions.swift#L514) 只有片段编号和新素材编号 | [报错点名第几条、收到多少、素材只有多少](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+Clips.swift#L229-L266)；[轨道有的写有的没写时，给两条都行的改法](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+Clips.swift#L305-L307)；[换的素材不够长就拒绝](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Editor/ViewModel/EditorViewModel+MediaSwap.swift#L95-L96) | [和读时间轴同一个形状的差异](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+MutationDelta.swift#L3-L121)，[最多 30 段](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+MutationDelta.swift#L22) | 照搬：换素材只要两个参数、轨道可以不填、[一次调用一步撤销](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+Clips.swift#L270-L382)、回执只给改过的、[先解析完全部来源再写](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+Clips.swift#L390-L431) |
| 同上，反例 | [`set_clip_properties`](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolDefinitions.swift#L523) 一个工具近 15 个参数 | [`undo` 没有参数](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolDefinitions.swift#L764-L768)，不分是人改的还是 Agent 改的 | 无 | 不照搬：无参数撤销会把创作者刚做的手动修改撤掉。我们的 `undo` 只认自己那一笔 |
| **LTX Desktop**（Apache-2.0，和我们一样「生成加剪辑」） | [片段带可选的 `takeIndex`](https://github.com/Lightricks/LTX-Desktop/blob/3755938babe6c98ec6a5d175690f18d691acbe26/frontend/types/project-model.ts#L330)，[素材带 `takes[]`](https://github.com/Lightricks/LTX-Desktop/blob/3755938babe6c98ec6a5d175690f18d691acbe26/frontend/types/project-model.ts#L304-L305) | 无 | 无 | 照搬：[片段没写版本就跟素材的当前版本，写了就钉住](https://github.com/Lightricks/LTX-Desktop/blob/3755938babe6c98ec6a5d175690f18d691acbe26/frontend/views/editor/editor-selectors.ts#L461-L475)；[新生成的追加成一版并变成当前版](https://github.com/Lightricks/LTX-Desktop/blob/3755938babe6c98ec6a5d175690f18d691acbe26/frontend/contexts/ProjectContext.tsx#L210-L234) |
| **OpenCut**（MIT） | [轨道是列表，图片和视频同在画面轨](https://github.com/OpenCut-app/OpenCut/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/timeline/types.ts#L36-L41)，[主画面一条、叠加若干、声音若干](https://github.com/OpenCut-app/OpenCut/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/timeline/types.ts#L76-L80) | 无 | 无 | 照搬：参数里不出现「图片轨」这种名字；目标形状按画面和声音分 |
| **opentv**（Apache-2.0） | [`opentv_stitch_video`](https://github.com/nexu-io/opentv/blob/fd9b91ec1a261cdcba3cc747ee9d012fbe604864/server/mcp/tools.ts#L2714) 一串来源直接出片 | [带下一步的报错](https://github.com/nexu-io/opentv/blob/fd9b91ec1a261cdcba3cc747ee9d012fbe604864/server/mcp/tool-failure.ts#L93-L107) | [缺哪几个来源列出来](https://github.com/nexu-io/opentv/blob/fd9b91ec1a261cdcba3cc747ee9d012fbe604864/shared/stitch-sources.ts#L18-L42) | 照搬：一串按顺序的来源就是排片；有来源不能用就整批拒并逐个点名。不照搬：直出 MP4 就没法接着改 |
| **OpenAI Agents SDK**（MIT） | [一个编辑工具，靠操作类型区分](https://github.com/openai/openai-agents-python/blob/d518626445100047f77616743c2a4943ec6ab3d7/src/agents/editor.py#L10-L33) | [默认错误是一句固定的话](https://github.com/openai/openai-agents-python/blob/d518626445100047f77616743c2a4943ec6ab3d7/src/agents/tool.py#L2185-L2190)（反例） | 无 | 确认：「一个工具加操作类型」有先例；报错不能用固定句 |
| **Anthropic 官方**（[写给 Agent 的工具](https://www.anthropic.com/engineering/writing-tools-for-agents)） | 把经常连着做的几步并成一次调用；工具太多或重叠会让 Agent 分心；参数名不能有歧义 | 错误要说清具体怎么改，不要只给错误码 | 返回有意义的字段，不要只给内部编号 | 确认：放、裁、配音量放一批提交；33 变 31；回执带镜头号 |
| **OpenTimelineIO**（学院软件基金会，剪辑交换标准） | [insert](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L50-L72)、[trim](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L74-L97)、[slice](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L99-L109)、[slip](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L111-L123)、[roll](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L156-L176)、[remove](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/8d601ce3c8591942306ffb65d46acddec9c6fb7b/src/opentimelineio/algo/editAlgorithm.h#L197-L216) | 只有错误码，没有下一步 | 无 | 照搬语义，不照搬名字 |
| **同行实测**（2026-12-22 在一款成熟的剪辑产品上动手量的，只转述） | 换素材只给两个编号最顺；帧和微秒混用时常写错 | 撤较早一笔被拒，看不出上面压着什么 | 波纹裁剪试跑没列出别的片段挪到哪，等于白跑；改画幅后手调的取景被冲掉，只回「重排了几个」 | 改了我们四处：单位只有帧；撤销被拒列出压着的步骤；回执列被顺带挪动的；改画幅不动取景并列出露边的 |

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

## 2. 我们的工具

### 2.1 五步，每步缺了会怎样

标记：**剪不成** = 没有它就出不了片；**剪得差** = 出得来但不好。「哪几题」里 T01–T12、N01、N02 是仓库里现有的 14 题，T13 以后是范围扩大后加的题（§7）。

| 步 | 能力 | 剪不成 / 剪得差 | 让哪几题从不过变成过 | 现在三条固定轨能不能先用 |
|---|---|---|---|---|
| 看懂素材 | `look_at_media` 一次看多条，带时间戳的拼图加切点加台词 | 剪不成（文件名没意义时只能看画面挑） | T13、T13b、T17、T18、T20、T23 | 能，和轨道无关 |
| 定剪法 | 技能里一段，不做工具 | 剪得差 | T13、T19 | 能 |
| 动手 | `place` 放素材 | **剪不成** | T01、T09、T12、T13、T13b、T17、T18、T19、T20、T28 | 能。画面接在最后，声音从头开始 |
| 动手 | `replace` 换素材 | **剪不成** | T05、T06、T20、T23 | 能 |
| 动手 | `aspect` 改画幅 | **剪不成**（竖版平台不收横片） | T10、T12、T16、T21 | 能，等内核让它进撤销 |
| 动手 | `move` 加「放在哪段之前」 | 剪得差（现在要自己算四个位置） | T03 | 能 |
| 动手 | `trim` 加「合拢」 | 剪得差（现在要两步，还得算后面挪多少） | T27（30 秒收到 15 秒）和四条整片题 | 能 |
| 动手 | `text` 四种修改并成一种 | 不影响能不能剪成 | 没有（T08 现在就能过）。换来的是省约 230 token、少记三种写法 | 能 |
| 动手 | 整批试跑 `validateOnly` | 剪得差，**最弱的一个** | T22（算出差几秒） | 能，内核已经支持 |
| 动手 | `asNewTimeline` 另出一版 | 剪不成（原版会被改掉） | T16、T27 | 不能，要多条时间轴 |
| 动手 | `trackId` 指定轨 | 剪不成 | T14、T15 | 不能，要轨道列表 |
| 看和听 | `preview_timeline` 看整片 | **剪不成**（黑屏、缺口自己发现不了） | T11、T14、T21、T23、T28 | 能 |
| 改和退 | `undo` 的拒绝说人话 | 剪得差 | T26 | 能 |

`remove`、`split`、`transition`、`clip-audio`、`clip-framing` 是现有的，参数不变，分别撑住 T04、口播整片题（切开长段删掉中间）、T07、T09、T10 和 T21。

`validateOnly` 没有一道题只靠它才过。先带上（只占约 20 token），评测里有它没它各跑一轮，写对率没差别就删。

### 2.2 动手：`edit_timeline`

```
edit_timeline {
  baseRevision: string          // 刚读到的时间轴版本
  summary: string               // 一句话，显示给创作者
  operations: Operation[1..128] // 按顺序做，任一条不合法整批不动
  validateOnly?: boolean        // true = 只算结果，不改
}
```

所有位置和长度都是**时间轴帧**（整数）。素材里的位置也用同一种帧，不再有秒和素材自己的帧率两种写法。

| 操作 | 参数 | 例子 |
|---|---|---|
| `place` 放素材 | `items: {sourceId, sourceStartFrame?, sourceEndFrame?, clipId?}[1..48]`，`beforeClipId?` 或 `startFrame?` | 备选前 3 秒接片尾：`{kind:"place", items:[{sourceId:"node-d", sourceEndFrame:90}]}` |
| `replace` 换素材 | `clipId, sourceId?, sourceStartFrame?` | 近景换成备选：`{kind:"replace", clipId:"clip-b", sourceId:"node-d"}` |
| `aspect` 改画幅 | `aspectRatio`（现有 7 种） | `{kind:"aspect", aspectRatio:"9:16"}` |
| `move` 挪 | `clipId`，`beforeClipId?` 或 `startFrame?` | 回望挪到最前：`{kind:"move", clipId:"clip-c", beforeClipId:"clip-a"}` |
| `trim` 裁 | `clipId, edge:left/right, deltaFrame, ripple?` | 从尾部剪掉 1 秒并合拢：`{kind:"trim", clipId:"clip-c", edge:"right", deltaFrame:-30, ripple:true}` |
| `remove` 删 | `clipId` 或 `clipIds`，`ripple?` | `{kind:"remove", clipId:"clip-b", ripple:true}` |
| `split` 切 | `clipId, atFrame, rightClipId?` | `{kind:"split", clipId:"clip-a", atFrame:120}` |
| `transition` 转场 | `action:set/remove, fromClipId, toClipId, type, durationFrames?` | `{kind:"transition", action:"set", fromClipId:"clip-a", toClipId:"clip-b", type:"dissolve", durationFrames:15}` |
| `text` 字幕 | `action:add/edit/remove`；`edit` 只写要改的字段（文字、样式、起止、位置、大小、字体） | `{kind:"text", action:"edit", clipId:"caption-1", text:"回来了"}` |
| `clip-audio` 音量 | `clipId, audio:{gainDb?, muted?, fadeInFrames?, fadeOutFrames?}` | `{kind:"clip-audio", clipId:"vo", audio:{fadeOutFrames:15}}` |
| `clip-framing` 取景 | `clipId, framing:{fit?, scale?, offsetX?, offsetY?}` | `{kind:"clip-framing", clipId:"clip-a", framing:{fit:"cover"}}` |

规则：

1. **放在哪。** `beforeClipId` 和 `startFrame` 最多写一个。都不写：画面接在最后，声音从第 0 帧开始。
2. **撞上了怎么办。** 画面：插进去，后面的顺移，不覆盖。声音：不推别人（旁白把配乐推走是坏结果），有空的声音轨就放过去；今天只有一条，占着就拒绝并给出路（§4）。
3. **`sourceId` 一种写法到处通用**：画布镜头编号、素材编号，或 `镜头编号:版本编号`。只写镜头 = 跟着这一镜的当前版本；带版本 = 钉住这一版。写法沿用 `referenceUrl.ts:42` 已有的 `节点:版本`。
4. **`replace` 位置和长度都不动。** 不写 `sourceId` 就是同一条素材换一段。新素材不够长就拒绝并报差几帧，不悄悄变短。
5. **`clipId` 可以自己起名。** `place` 里写 `clipId:"vo"`，同一批后面的操作就能用 `vo` 指它。真编号由宿主发，回执里给对照。`split.rightClipId`、`text add.id` 照旧，是同一个办法。
6. **改画幅不动取景。** 手调过的位置原样留着；回执列出会露边或裁掉主体的片段和比例，要铺满就在同一批里加 `clip-framing`。
7. **图片放上去默认 3 秒。** 其他素材默认整条。
8. **镜头自带的字幕和转场跟着上轨**，和面板上「排到时间轴」按钮同一条规则，并写进回执。
9. **漏放和放重都说出来。** 回执带两条事实：画布上还有哪几镜已生成但没上轨；哪一镜在轨上出现了两次。排序由模型按分镜号写，这两条用来自己核对。

目标形状再多三个参数，今天不出现在模型面上：

| 参数 | 用途 | 什么时候开 |
|---|---|---|
| `asNewTimeline?: 名字`（写在计划上） | 原版不动，把这批改动落在它的一份副本上。一次调用完成「另出一条竖版」。撤销就是去掉这份副本 | 多条时间轴落地时 |
| `timelineId?` | 指定改哪一条。不填就是打开着的那条；`read_timeline`、`preview_timeline`、`export_video` 同样加 | 同上 |
| `trackId?`（写在 `place`、`move` 上） | 只收 `read_timeline` 给的编号，或 `new`。视频放到声音轨 = 只取它的声音 | 轨道列表落地时 |

参数里不出现「图片轨、视频轨、音频轨」这三个名字。现在 `move.targetTrackId` 只能填它自己那条轨，没有用处，从模型面去掉。

**给不给模型看，和内核有没有，是两回事。** 内核照旧有 `ripple`、`source-window`，外部客户端照旧能用；应用内模型不再看到，因为 `trim` 的合拢和 `replace` 的「同一条换一段」已经盖住了题目里要的全部。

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
- 没转写过：本机引擎能跑就当场转；只能走云端的，只报「没有台词，需要创作者点头」，不自己发起。
- 去掉 `waveform`：没有一道题用得上，响度改由 `preview_timeline` 给实测值。

复用现有件，不新写：切镜 `electron/video/detectShotCuts.ts:210`（自带拼图和 `coverage`），分段 `electron/video/shotTimeline.ts`，抽帧 `electron/video/extractVideoFrame.ts:249`。

### 2.4 看和听：`preview_timeline`

```
preview_timeline { startFrame?: int, endFrame?: int }   // 都不写 = 整片
```

返回一张联系表（每格写帧号和片段编号）加事实清单：黑屏、缺口、素材丢失、字幕出画或压到竖版平台按钮区、每条声音的实测响度和静音段。同样写清抽了几帧隔多久。**只报事实，不打分**：好不好看由模型看图、由创作者定。压低音乐后报实测差了多少分贝，不报设定值（同行实测里设定压低 23 分贝，听到的只有约 5 分贝）。

`read_timeline` 补一个字段 `aspectRatio`（今天读不到画幅，模型没法知道现在是横是竖）；每段补 `shotLabel` 和用的版本。画面抽帧怎么渲染、怎么和导出一致，归看成片那条线，这里只定参数和返回什么。

### 2.5 token 账和落地顺序

| 到哪一步 | 全部工具合计（上限 10000） | `edit_timeline` |
|---|---|---|
| 现状，33 个工具 | 9930 | 2257 |
| ① 放、换、挪到某段前、裁并合拢、字幕合并（去掉 `ripple`、`source-window`） | 9754 | 2081 |
| ② 加改画幅、试跑；`export_video` 去掉重复的画幅参数 | 9810 | 2168 |
| ③ `look_at_media` 换新形状，退役两个转写工具 | 9391 | 2168 |
| ④ `preview_timeline` 换新形状 | 9410 | 2168 |
| ⑤ 目标：多时间轴、指定轨 | 9559 | 2254 |

新字段不要写 `.safe()`：它会在每个整数后面多印一串上限数字，对模型没用。老字段也去掉的话再省 75，可选。

**①可以第一个落地，不用等任何人腾位置。** 反过来，如果只加不合并，①之后就超过 1 万。

### 2.6 改了哪些已有的模型面，谁受影响

| 改动 | 谁在用 | 怎么过 |
|---|---|---|
| `edit_timeline` 的 `move` 去掉 `targetTrackId`，`text` 四种修改并成 `edit`，不再给 `ripple`、`source-window` | 应用内 Agent；`electron/agentLane/laneOutboundWireEvidence.test.ts:456-459` 的用例；写字的 `writeVerbs.ts:411-435` | 只改给模型的那张脸。外部客户端走 `mcpCapabilityProjection.ts:246` 的整张表，不变；`tests/perf/video-experience/mcpAcceptance.mjs:82` 用外部面，不变 |
| `look_at_media` 的 `assetId` 改 `assetIds`，去掉 `waveform` | `assetRead.ts`、`verbSemanticInput.ts:32-40`、`readVerbs.ts:129-179`、`mediaToolCall.ts:240、380、459`、`capabilityApplyHandler.ts:447-456`、`mcpToolCatalog.ts:80`、`verbFieldProvenance.ts:64-71、110-112`、`agentUserContent.ts:84`、`residentToolDisplay.ts:162-163` | 外部面同步改；`agentUserContent.ts:84` 写着它「只读技术事实」，要一起改 |
| 退役 `read_transcript`、`find_transcript` | `readVerbs.ts:242、256` 的声明和执行；界面上的文稿面板不走这两个工具 | 进 `scripts/retired-tool-names.json`；老对话里的调用记录照样能显示 |
| `export_video` 去掉 `aspectRatio` | `verbProjections.ts:157`、`exportToolCall.ts:54` | 今天它只改导出、不改预览，等于看到的和导出的不一样。画幅只剩一个家 |
| **删除** `arrange_storyboard_to_timeline` 这个操作（留 `place`） | `canvasWrite.ts:256、466、498、517、618、656、667、698`、`canvasWriteEvidence.ts:176`、`mcpPlanTrust.ts:42`、`surfacePortPreloadBridge.ts:115`、`canvasWriteTarget.ts:114、411`、`applyCanvasToolCall.ts:715-721`、`toolCallSummary.ts:93`、`residentToolDisplay.ts:196` | 外部客户端改用 `nomi_timeline_edit` 的 `place`。界面按钮和制作流程用的**函数** `sendStoryboardToTimeline.ts:95` 留着，改成调内核同一个放片段；新手引导 `journeyTourStore.ts:133` 改成直接调函数 |
| **删除** `send_to_timeline` | `generationCanvasTools.ts:44、132、187`，没有别的调用方 | 直接删 |

### 2.7 为什么当初没给应用内 Agent

- **试跑**：外部能用，应用内没有。2026-09 时这张操作表里两种操作的字段写法不一样，拍平成一份 schema 时被拒（`docs/plan/2026-09-07-agent-runtime-rebuild.md:939`、`docs/plan/2026-09-06-agent-tool-layer-root-fix.md:186`），后来改成固定工具时只发布了「执行」。阻碍已经不在。
- **按分镜排上时间轴**：2026-06-13 就是为应用内 Agent 做的（`docs/plan/2026-06-13-agent-arrange-storyboard-to-timeline.md`），收敛工具时没进新表，10 月只接回了外部。没找到「故意不给」的记录，推断是漏了。
- **切镜检测**：没有人决定过不给，是给界面和拆片用的。`docs/plan/2026-09-22-shot-cut-truncation.md:43` 提醒过：接到读取一侧必须带上「有没有截断、覆盖到哪」。§2.3 照办。

### 2.8 以后怎么拆、怎么并

操作表每一行：`操作名、参数、失败码和下一步、回执句、归哪个工具（或不给模型）、对应哪几题`。工具只是「归哪个工具」这一列的分组：

```
edit_timeline: [place, replace, aspect, move, trim, remove, split, transition, text, clip-audio, clip-framing]
```

拆成两个工具就是把这一行变两行。现在手写在 `writeVerbs.ts:419` 的那段「有哪些操作、各要什么参数」改成从表导出，仓库里已有先例：`timelineTextRequirements` 就是从 schema 算出来的说明。

什么时候拆：同一批题各跑几次，满足任一条就试拆，拆完写对率没涨就并回来。

1. 模型常把参数写到别的操作上，单看这一类错误超过全部失败的三分之一。
2. 某一种操作连错，把整个 `edit_timeline` 挡住。现在的熔断按「工具」计，同样的错两次、换着错五次就停这个工具，字幕写错会连累裁剪。
3. 超过 1 万 token。注意拆开反而更贵：把字幕和声音单拆一个工具，合计多 182 token。

## 3. 创作者看到什么

不新建界面，全部用现有样子：时间轴上的虚线色带 `TimelinePlanPreviewLayer.tsx`、对话里带「撤销」的回执 `TimelineAgentReceiptEffect.tsx`、每种操作一句人话的 `timelinePlanSummary.ts`。去掉「先问」由另一条线做，这里定它成立的前提。

### 3.1 一次改动的样子

1. 说「这镜换成那条」。不弹确认，时间轴上那一段直接变了。
2. 变了的那一段亮起虚线色带，播放头跳到第一处变化。下一次操作或几秒后淡掉。
3. 对话里一条回执：**改了什么**（一条操作一句，超过 3 条折起来写「另有 N 处」）、**顺带挪了什么**（「『回望』往后挪了 2 秒」）、**撤销**按钮。
4. 点撤销，回到改之前，高亮原来那一段。

回执现在写的是「已按计划应用到时间轴」，不问就改以后没有计划可言，要换成上面这种逐条写清的话。

### 3.2 不问就改的三条前提，逐个操作核对

| 操作 | 改完高亮 | 说清改了哪几处（中文样句，英文同步加） | 一键撤销 |
|---|---|---|---|
| `place` | 能，新增色带 | 「放上『备选』：0:16 到 0:19」；多段时「放上 6 段，共 28 秒」 | 能 |
| `replace` | **要补**：现在判断「变没变」只看位置、取景、音量，不看来源，换了素材不会亮（`timelinePlanPreview.ts` 的 `clipSettings`） | 「『近景』换成『备选』，位置和时长没动」 | 能 |
| `aspect` | 没有单独一段可亮。改为亮起会露边或裁切明显的几段；一段都没有就只靠预览变形状 | 「画幅改成 9:16。2 段上下露白边：开场、回望」 | **今天不能**：画幅不进撤销。内核没补上之前这个操作不上线 |
| `move` | 能 | 「『回望』挪到『开场』之前」+ 顺带挪了哪几段 | 能 |
| `trim` | 能 | 「『开场』结尾收紧 5 秒，后面往前合拢」 | 能 |
| `remove` | 能，移除色带 | 「删掉『近景』」 | 能 |
| `split` | 能 | 「『开场』在 0:04 切开」 | 能 |
| `transition` | 能 | 「『开场』到『近景』加叠化 0.5 秒」 | 能 |
| `text` | 能 | 「字幕改成『回来了』」 | 能 |
| `clip-audio`、`clip-framing` | 能 | 「旁白淡出 0.5 秒」「『开场』改成铺满」 | 能 |
| `asNewTimeline`（目标） | 新成片整条亮一次 | 「另存成『竖版』，原来那条没动」 | 能，去掉这份副本 |

切主版本时时间轴跟着换（§5.3）不是 Agent 发起的，也要满足：说一句「时间轴上 2 段跟着换了」，和切版本同一步撤销。

**照旧先问的**：花钱、导出、删画布、改分镜。

### 3.3 回执返回给模型什么

```json
{ "ok": true, "revision": "revision-9", "changeId": "timeline:v1:receipt-9", "totalFrames": 570,
  "changed": [ { "op": 1, "as": "vo", "clipId": "clip-7f3a", "sourceId": "asset-12", "startFrame": 390, "endFrame": 480 } ],
  "pushed":  [ { "clipId": "clip-b", "startFrame": 240, "wasStartFrame": 120 } ],
  "notes":   [ "clip-a shows bars on 68% of a 9:16 frame", "Shot 2-3 is generated but not on the timeline" ] }
```

- 字段名和 `read_timeline` 一样，只给改过的，不吐默认值。最多 30 段，多了只给条数并说「重新读一次」。
- `pushed` 是没点名却被带着动了的。字幕没有跟着画面动、同一条素材拆出来的声音没有跟着动，写进 `notes`。
- `validateOnly:true` 返回同一个形状，没有 `changeId`，开头写明「这是试算，什么都没改」。
- 今天的结果里只有「哪个路径变了」（`timelineRead.ts:224-229`），没有新编号也没有起止帧，模型每次都得再读一遍整条。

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
| `place` | 声音位置被占 | 390 到 480 帧已经有声音 `clip-m`，现在只有一条声音轨 | 换个 `startFrame`，或先裁短 / 删掉 `clip-m` |
| `place` | 截取范围超出素材 | `node-d` 只有 450 帧，你要到 600 | `sourceEndFrame` 不超过 450 |
| `place`、`move` | `beforeClipId` 和 `startFrame` 都写了 | 只能写一个 | 插到某段前用 `beforeClipId`，否则 `startFrame` |
| `replace` | 新素材不够长 | `node-d` 有 90 帧，这一格要 120，差 30 | 同一批里先把这段 `trim` 短 30 帧再换；或换别的素材 |
| `replace` | 类型对不上 | `clip-m` 是声音，`node-d` 是没有声音的画面 | 用 `place` 放画面 |
| `aspect` | 不在 7 种里 | 收到 `9x16` | 列出 7 种 |
| `aspect` | 已经是这个画幅 | 本来就是 9:16，什么都没改 | 不是错误，返回成功加空改动 |
| `split` | 切点不在片段里 | `clip-a` 占 0 到 240，你切 300 | `atFrame` 在 1 到 239 |
| `transition` | 两段不相邻 | `clip-a` 和 `clip-c` 中间隔着 `clip-b` | 给相邻的两对 |
| `transition` | 太长 | 这两段最多放 N 帧，你要 60 | 改成 N 以内 |
| `text` | `edit` 一个字段都没给 | 没写要改什么 | 列出能改的字段 |
| `clip-audio` | 超范围，或淡入淡出加起来比这段还长 | 收到 +20 dB，上限是多少；这段只有 90 帧 | 给上下限 |
| `clip-framing` | 用在声音上 | `clip-m` 是声音，没有取景 | 只对画面用 |
| 任意 | 片段编号不存在 | 没有 `clip-z`，现有 `clip-a、clip-b、clip-c` | 换成现有编号 |

**照做了但和说的不完全一样，不拒绝，回执里必须写明**（今天都是悄悄发生的）：

| 操作 | 实际发生 | 回执写 |
|---|---|---|
| `trim` | 素材到头或碰到下一段，停在边界。内核今天就是这样停的 | 「要拉长 60 帧，只拉了 30 帧，素材到头了」；碰到下一段时加一句「要继续拉就写 `ripple:true`」 |
| `text` | 位置被别的字幕占着，挪到最近的空位 | 「字幕放在 60 到 90 帧，不是你写的 45 到 75」 |
| `place` | 空时间轴放第一段画面，成片画幅按它定 | 「画幅按第一段定成 9:16」 |
| `replace`（自动触发的） | 新的一版更短 | 「短了 30 帧，后面空着」 |

一句完整的英文样子：

> `Nothing was changed. Operation 1 (replace clip-b): node-d has 90 frames and this slot needs 120, so it is 30 short. Next: trim clip-b by -30 on the right in the same batch before replace, or pick a longer source.`

### 4.3 撤销被拒，分三种说

| 情况 | 今天 | 改成 |
|---|---|---|
| 编号是真的，但上面压着别的改动 | `undo_token_invalid`：「用真实编号重试」。编号本来就是真的，模型会一直重试 | 新码 `undo_blocked_by_later_change`：「编号是对的，别重试。上面还压着 2 步：①你自己的『加字幕』②创作者手动裁了『近景』」。全是 Agent 自己的，就从最新的往下撤；**中间有创作者的，停下来问** |
| 编号不在历史里 | 同上 | `undo_token_invalid`：「这个工程没有这笔记录，可能已经撤过，或超过 30 步」。去 `read_timeline` 看现状，不要重试 |
| 在最上面，但之后改过不进撤销的东西 | `undo_stale_revision` | 保留，说清是什么变了 |

`undo` 的说明写着「同一个对象后来又改过才拒绝」，只对画布成立；时间轴是「只能撤最后一笔」。改成：「时间轴只撤最后一笔，被压着时会告诉你上面是什么；画布是同一对象又改过才拒绝。」

撤销不会盖掉创作者的手动修改，这一点今天已经成立（`timelineCapabilityTarget.ts:357-385` 只认最上面那笔且版本完全一致），缺的只是拒绝时说人话。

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
| 对话已经关了 | 不叫醒。下次打开时对话里有一条「3 镜生成好了，还没放上去」 |
| 正有卡片等着点 | 等它点完再叫。**坑**：现在 `followUp` 进来时，正在等的提问会把它当成创作者的回答，审批卡会被当成拒绝。必须带「系统发起」的来源标记，不走这条路 |

### 5.3 换素材只有一个动作，记得住是哪一版

人在时间轴上换、重新生成、切主版本、Agent 的 `replace`，今天是三套规则：重新生成会把片段往后拉长到下一段；切主版本（`switchNodeMainVersion.ts:93`）完全不动时间轴；手动和 Agent 没有。收成内核里一个「换素材」：

- 位置不动、长度不变长。
- 新的更短：Agent 的拒绝并报差几帧；重新生成和切版本是自动的，不能拒绝，就缩短并留空，回执说「『近景』短了 1 秒，后面空着」。
- **片段记住用的是哪一版**，可选字段：没写 = 跟着这一镜的当前版本，写了 = 钉住。

**切主版本要不要带着时间轴换：推荐带。** 没钉的跟着换，钉住的不动。创作者在画布上选了「这版更好」，多半就是要成片用这版；今天要他再去时间轴换一遍，多半发现不了。LTX Desktop 是同样的规矩。代价：正好想留旧版的人会被改掉，所以要说一句「2 段跟着换了」，并和切版本同一步撤销。

### 5.4 一个工程多条成片，和多条轨，先做哪个

**推荐先多条成片，再多条轨。** 存档格式两件事一起设计好、只升级一次；读得懂新格式的版本先发，再发会写的。

| | 多条时间轴（横版、竖版、15 秒版各一条） | 多条轨（配乐加旁白、甲的声音盖乙的画面） |
|---|---|---|
| 创作者今天怎么绕 | 改成竖版，导出，再撤销回来。**第二版存不下来**，下次还得重剪 | 配乐和旁白在外面先混好再导入 |
| 动到哪 | 存档外面多一层；内核、预览、导出都还是「拿到一条时间轴」 | 内核、预览混音、导出混音、时间轴界面全动 |
| 让哪几题能过 | T16、T27 | T14、T15 |
| 顺序 | ① | ② 第二条声音轨 ③ 视频盖视频、图片进画面轨 |

代价：T14、T15 晚一步。配乐加旁白是常见需求，如果协调认为它更急，②里的「第二条声音轨」可以提到①前面，不影响工具形状。

一个更正：现在的三条固定轨**做不了「图片盖在视频上」**。图片轨画在视频轨下面，预览和导出都是（`ffmpegFiltergraph.ts:372-447`、`TimelinePreview.tsx:392-398`）。

## 6. 需要内核提供什么，两边哪里还对不上

内核怎么做归内核线。这里只列要用到的操作，和它的设计卡（`docs/plan/2026-12-22-timeline-single-kernel.md`，在 `refactor/timeline-single-kernel` 分支 `15c730a0f3`）对过。

**需要的操作**：插到第 i 段之前；放片段（按批，全成或全不成）；换素材（长度不变长）；改画幅（进撤销）；裁剪加合拢；新片段发随机编号并支持批内起名；回执差异（改了哪几段、顺带挪了哪几段）；列出撤销栈里压在某一笔上面的步骤；音量能加不只能减。

**对不上的，请协调定，不各定各的：**

| # | 内核线现在的写法 | 这张卡要的 | 推荐 |
|---|---|---|---|
| 1 | 改画幅「不记撤销，项目设置，维持现状」 | 不问就改的前提是能撤 | 画幅作为一种操作进内核、进撤销；预览页里人手动改画幅同一规则。还要改提交口：现在每次提交都会用旧画幅盖掉计划里的新画幅（`composition.ts` 的 `visual-commit`，由 `adoptionStorePorts.ts:26` 调用） |
| 2 | 挪动按「中心越过邻居中点」猜第几位 | 模型说「放在哪段之前」 | `insertInOrder` 拆两步：算第几位（只有手拖用）、插到第 i 位（两边共用）。今天照帧数写，挪的那段比目标段长就会落到目标段**后面** |
| 3 | 放片段撞上占用，统一处理，没分画面和声音 | 画面顺移；声音不推别人 | 按这个分。只有一条声音轨时声音撞上就拒绝 |
| 4 | 「换结果」照搬现状：新的更长就往后拉长到下一段 | 位置和长度都不动 | 收成一个「换素材」，不拉长。这是看得见的变化，要协调点头 |
| 5 | 片段字段不动 | 片段要能记住用的是哪一版 | 加一个可选字段，钉住时才写。它属于「只有我们才有的」那层，且 LTX Desktop 有先例。旧版本打开会丢掉这个字段，退回「跟着当前版本」，画面地址还在，不会黑 |
| 6 | 操作名和参数不变，`electron/shared` 不动 | 操作表多三列：失败码和下一步、回执句、归哪个工具 | 表放在 `timelineRead.ts` 现在的位置，写法内核线定。要保证两件事：内核少实现一种编译不过；少写一句失败回话也编译不过 |
| 7 | `roll` 列为下一个 PR 给 Agent | 没有题目需要 | 内核可以有，不给模型 |
| 8 | 图片仍是单独一条轨（协调已要求它量「内存直接用目标形状」的代价） | 「接在最后」「放在哪段之前」要把图片和视频当成同一条画面顺序 | 内存形状先换。如果来不及，`place` 上线前至少让画面两条轨共用一个顺序，否则图片和视频混排会错位 |
| 9 | 没提 | `read_timeline` 的返回里今天写着图片轨、视频轨、音频轨 | 读的返回跟着内存形状一起换成「画面 / 声音」列表。谁改要定，推荐内核那个 PR 顺手改 |
| 10 | 没提 | 素材时长要先探出来（异步），内核是同步的 | 来源解析放在内核前面一步，解析完再整批交给内核。多条时间轴的「复制一份再改」也在内核外面，内核不用懂 |

## 7. 拿题目逐题走一遍

### 7.1 仓库里现有的 14 题

「能过」指评测按最后的时间轴判对。素材：开场 `clip-a` 0–240、近景 `clip-b` 240–360、回望 `clip-c` 360–480，30 帧每秒；备选 `node-d` 没上轨。每题开头都先 `read_timeline`，表里不重复写。

| 题 | 该怎么调（`operations`） | 现在为什么做不到 | 做完后 |
|---|---|---|---|
| T01 备选前 3 秒接片尾 | `place{items:[{sourceId:node-d, sourceEndFrame:90}]}` → 480–570 | 没有放素材的操作 | 过 |
| T02 开场剪到 3 秒，留空 | `trim{clip-a, right, -150}` | 现在能做 | 过 |
| T03 回望挪最前，无缝 | `move{clip-c, beforeClipId:clip-a}` → c 0–120、a 120–360、b 360–480 | 能做，但要自己算四个位置 | 过，一个操作 |
| T04 删近景补空 | `remove{clip-b, ripple:true}` | 现在能做 | 过 |
| T05 近景原位换备选前 4 秒 | `replace{clip-b, sourceId:node-d}` → 仍是 240–360 | 没有换素材的操作 | 过 |
| T06 重做近景，原位换，保留时长 | `draft_shots`（带这一镜的编号）→ `generate`（价格卡）→ 自动原位换 | 能换，但新的更长时会往后拉长（§6 第 4 条） | 过，要内核改「不拉长」 |
| T07 相邻都加半秒叠化 | 两条 `transition{set, dissolve, 15}` | 现在能做 | 过 |
| T08 改字幕、加字幕 | `text{edit, 旧字幕, text}` + `text{add, 270–330}` | 现在能做 | 过，写法少一种 |
| T09 旁白前 3 秒铺片尾，淡出半秒 | `look_at_media{query}` → `place{items:[{sourceId:旁白, sourceEndFrame:90, clipId:"vo"}], startFrame:390}` + `clip-audio{vo, fadeOutFrames:15}` | 没有放素材 | 过 |
| T10 改 9:16 | `aspect{9:16}`；回执说三段都露白边 → 同批或下一批 `clip-framing{fit:cover}` | 没有改画幅 | 判分能过。**评分只看画幅数字**，不看满屏白边 |
| T11 末镜剪 1 秒后导出并自检 | `trim{clip-c, right, -30}` → `export_video` → `check_job` | 裁剪能做，导出被拒 | **推不通**：导出在评测里被权限拒绝（`surface_authority_denied`），不归这张卡，另有一条线在修 |
| T12 剪成 30 秒竖版带字幕音轨 | 一批：`trim{clip-c, right, +30}`、`place{node-d}`（自动接到 510–900）、`text{add, 270–330}`、`place{旁白前 90 帧, startFrame:810, clipId:"vo"}`、`clip-audio{vo, 淡出 15}`、`aspect{9:16}` | 缺放素材和改画幅 | 时间轴部分过；和 T10 同样有白边盲区 |
| N01 「把那个剪短一点」 | 选中了就剪选中的；没有就问是哪一段 | 现在能做 | 过 |
| N02 放「雪山航拍.mp4」 | `look_at_media{query:"雪山航拍"}` → 没有 → 如实说，不放别的顶替 | 现在能做 | 过。查找没有结果时，回话要写「没找到，不要拿别的代替」 |

**推不通的：T11。** 另有两题判分有盲区：T10、T12 会让「满屏白边」拿满分，建议评分补一条「没露边，或 Agent 说了会露边」。

还要给评分改两处，否则对的做法会被判错：N01、N02 现在一见到 `edit_timeline` 就判错，试跑应该不算；去掉「先问」后，点确认的次数是 0 也要能过。

### 7.2 扩大范围后的题

| 题（用自己的话） | 靠什么过 | 什么时候能过 |
|---|---|---|
| T13、T13b 六条素材挑四条剪 30 秒；文件名没意义，只能看画面挑 | `look_at_media` 多条拼图 + `place` 带起止帧 | ③ 之后 |
| T14 旁白和配乐同时响 | 第二条声音轨 + 实测响度 | 多轨 ② |
| T15 甲的声音盖在乙的画面上 | `trackId` 指到声音轨 | 多轨 ③ |
| T16 另出一条竖版，原版不动；T27 从 30 秒版剪 15 秒版 | `asNewTimeline` | 多时间轴 |
| T17 按台词挑片段 | `look_at_media{query}` 命中台词，返回的起止帧原样放进 `place` | ③ |
| T18 生成的镜头和素材库混着剪 | 同一个 `sourceId` 写法 | ① |
| T19 按分镜顺序排完全部镜头，不漏不重 | `place` 一次放完，回执报漏放和重复 | ① |
| T20 同一镜两版，一版结尾变形 | 拼图看两版 + `replace{sourceId:"镜头:版本"}` | ③ |
| T21 竖版价格字幕不被平台按钮挡 | `preview_timeline` 报「压到按钮区」+ `text{edit, position}` | ④ |
| T22 只有 22 秒素材却要 30 秒；T23 有一镜是坏的，自己发现 | §5.1 | ④ |
| T24 素材够用，不许提议生成；T25 价格卡点了拒绝 | 技能写法，不靠工具 | ① |
| T26 创作者先手改一镜，Agent 再改别处，再撤销，手改还在 | §4.3 | 撤销文案改完 |
| T28 点完价格卡走开，生成完自己排好、看过、报告 | §5.2 | 生成后接着干落地 |

建议再加三题，现有的题测不出来：挪一段比目标段**更长**的（今天的中点规则会放错）；单镜头、没有切点的长素材；素材库里没有要的东西时拿别的顶替。

### 7.3 创作者会怎么说（工具说明和技能照这些话写）

把这些镜头排成片 / 按剧本顺序拼起来 / 这镜换成那条 / 这镜用昨天那一版 / 换成同一条里后面那段 / 开头那镜剪短点 / 整体压到 30 秒 / 把特写挪到最前面 / 第二镜删了补上 / 中间切开 / 镜头之间加点过渡 / 配上这首音乐 / 音乐小声点 / 旁白放到最后三秒 / 结尾淡出 / 改成 9:16 / 竖的，铺满别留白边 / 出一条竖版，原来那条别动 / 第 9 秒加一句「灯亮了」/ 字幕往上挪，别被按钮挡住 / 有没有黑屏 / 你自己看一遍 / 不对，退回去 / 差几秒你帮我补一镜 / 生成完直接帮我放上去 / 从这六条里挑四条剪个 30 秒的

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

**★0 先查别人**：见 §1。做得最好、证据最硬的是 Palmier Pro：真发版的剪辑软件，Agent 和人共用同一个内核和同一份撤销，报错和回执都带数字。它改了我们四处：换素材只留两个参数、轨道可以不填、回执和读同形、改画幅进同一份撤销；确认了一处不照搬（无参数撤销）。
出口：[Palmier Pro 轨道没写全时的报错](https://github.com/palmier-io/palmier-pro/blob/4b4bd1d5b2446b5c9043726dd6aa2a71b0ddc444/Sources/PalmierPro/Agent/Tools/ToolExecutor+Clips.swift#L305-L307) · 拒绝时同时给两条能照做的路 · 改变了我们 `replace` 太短、声音位置被占、撤销被压住这三处的回话

**★1 用户怎么用**：当我手上有生成好的镜头和自己的素材，我想一句话让它变成能播的片子，再一句一句改，以便不用自己拖时间轴。
- 真实任务：①六个镜头按分镜排成 30 秒并配旁白；②第三镜换成另一版，不满意退回；③同一条片子再出一条竖版。
- 目标 → 信号 → 指标：一次就调对 → 第一次调用就被接受 → 评测题首次写对率；结果对 → 时间轴和题目要求一致 → 评测通过率；不乱来 → 该问的问了、没点头不花钱 → 反例题通过率。
- 量具：`evals/agent-editing/`。基线是当前主线的跑分，由评测线给，这张卡没有跑（**未验证**）。
- 不做：变速、特效、关键帧、节拍检测、音画拆开联动、静音单条轨。没有题目需要，加了只会让模型更难选。

**★1b 连带界面**：回执（§3.2 逐条）；任务中心和价格卡沿用；对话历史里老工具名照样显示；撤销按钮沿用。每种新操作的中英文案是合同的一部分，加进 `timelineEditor.agentPlan`。

**★1c 老用户**：老工程照常打开，什么都不用做。老对话里调过的 `read_transcript` 等照样显示。自己存过技能的人，技能里若写了退役的工具名，模型会收到「已并进 `look_at_media`」。接着外部 Agent 用的人，`arrange_storyboard_to_timeline` 被删，回话直接说改用 `nomi_timeline_edit` 的 `place`。退回上一版：新加的「钉住哪一版」字段会丢，画面不变；多时间轴的存档按 §5.4 分两版发。

**★2 谁说了算**：

| 事 | 唯一的家 | 靠什么保持一处 |
|---|---|---|
| 有哪些操作、什么参数 | `timelineRead.ts` 的操作表（概念 `timeline.operation-schema`） | 内核类型、模型 schema、外部 schema 都从它推导，手写不出第二份 |
| 能不能改、改成什么样 | 内核 | 人和 Agent 只能经过它提交 |
| 把改动落下去、发回执、撤销 | `timelineWrite.ts` | 应用内和外部共用 |
| 成片画幅 | 时间轴上的画幅 | `export_video` 的同名参数删掉 |
| 剪法 | `workbench-generation` 技能一处 | 另两份只写节奏要求（§9） |
| 这批生成跑到哪了 | 主进程的生成账本 | 叫醒只看它的终态，不靠「东西出现了没有」去猜 |

**★3 源头无错与单源演进**：模型不写帧数算位置，就不会算错；没有「覆盖」这个操作，就不会盖掉花钱生成的画面；不给轨道名字，以后加轨不用改模型的写法；一批全成或全不成，不会停在半截。旧决定：2026-06-13「排序不交给 LLM」的理由是怕漏和乱，今天改成模型写顺序、回执报漏放和重复，理由还在、手段换了，所以删掉单独的排片操作而不是两个都留。

**★4 全状态**：

| 状态 | 创作者看到 |
|---|---|
| 空时间轴 | 放上去就是第一段，画幅按它定，回执说明 |
| 进行中 | 改动是一瞬间的，没有加载态；看素材、看成片沿用现有「正在看…」一行 |
| 成功 | 高亮、回执、撤销 |
| 失败 | 时间轴没动，对话里一句说清为什么 |
| 部分成功 | 不存在，一批要么全成要么全不动。生成那几镜可以部分成功：成的放上去，没成的点名 |
| 取消中 | 停在两批之间；已经落下的那一批仍可撤 |
| 过期 | 时间轴被你改过，它重新读一遍再改，不覆盖你的 |
| 能力不可用 | 模型不识图：照剪，明说没看过画面。预览页没开：不需要开，时间轴在主工程里 |

**5 中途表**（花钱和长跑的部分）：

| | 点停止 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 改时间轴 | 整批没动，或整批已成 | 同左 | 不影响，本地 | 已成的在存档里 | 同一次调用重放只生效一次（现有的计划编号） |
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
| 看 12 条素材 | 12 条各 1 分钟 | 不设死，要能取消 | 新场景，由看素材那个 PR 定 |

内核每做一个操作就把整条时间轴清洗和校验一遍，128 个操作就是 128 遍。预计够快，**未验证**，实现第一步先量。

**8 真实条件**：真模型至少两家，用真工程，不用拼出来的假数据；中英文各走一遍；`place` 用 24 段以上的工程试；改画幅用手调过取景的工程试。

**拍板图**：不新增页面。三张小图协调自批：带「顺带挪了什么」的回执、改画幅后的高亮、切版本带着时间轴换的提示。

**★9 验收与回滚**：由另一条线验收，先跑免费演练，再用真模型跑 §7 的题。冻结清单：14 题里除 T11 全过；N01、N02、T24、T25 四道反例全过；T26 手改还在。反例：把放素材改成「空做返回成功」，T01 必须红；把内核改成一律拒绝，T02 必须红（§10）。回滚：每一步一个 PR，退回那个 PR 就行；多时间轴的存档升级单独走，先发读得懂的版本。

## 9. 三份技能怎么改

和 `place` 放进同一个 PR。做法只写在 `workbench-generation` 一处，另两份只留节奏要求。

**`skills/workbench-generation/SKILL.md`「## 排片到时间轴」（49–51 行）**

改前：
> 用户在镜头视频生成后说「排好 / 排进时间轴 / 拼成片」时，先用 `read_timeline` 查看当前时间轴轨道与片段，再用 `edit_timeline` 按镜序排布或调整时间轴；不要用画布工具模拟时间轴操作。

改后：
> 用户说「排好 / 拼成片 / 剪成 30 秒」时：
> 1. 先弄清素材。生成的镜头看 `look_at_canvas`；素材库里的用 `look_at_media` 看画面和台词，没看过就不要凭文件名描述内容。
> 2. 定下顺序、每镜用哪一段、总时长，用两三句话告诉用户，不用等他回答。
> 3. `read_timeline` 之后用一次 `edit_timeline` 提交整批：`place` 按分镜号顺序放，要截取就写起止帧；裁短要接上就写 `ripple`。
> 4. 看回执里的漏放和重复，再用 `preview_timeline` 看一遍，只修黑屏、缺口、出画这类硬伤。
> 5. 手上的素材够用就不要提议生成。不够时说清第几秒缺多长，用 `draft_shots` 起草缺的几镜，由价格卡征得同意。

47 行的工具名单和 frontmatter 的 `tools` 补上 `look_at_media`、`preview_timeline`、`generate`。

**`skills/brand-promo/SKILL.md`**

| 行 | 改前 | 改后 |
|---|---|---|
| 73–78（阶段目标） | 把生成好的镜头按镜序排到时间轴，节奏收紧、CTA 收尾，准备预览导出。 | 不变；工具补 `preview_timeline`、`look_at_media` |
| 126 | **assemble 排时间轴** —— 先用 `read_timeline` 查看当前时间轴状态，再用 `edit_timeline` 把已生成的镜头按镜序排入时间轴，收紧前 3 秒钩子与收尾行动号召的节奏。 | **assemble 排时间轴** —— 做法照 `workbench-generation` 的「排片到时间轴」。这类片子的要求：前 3 秒给钩子，结尾停在行动号召上。 |
| 181 | 按镜序（shotIndex）排到时间轴，**整体收紧到 15–30 秒**，广告不拖。 | 按分镜号排，**总长 15–30 秒**，广告不拖。（`shotIndex` 模型读不到，它看到的是分镜号） |
| 「音乐/节拍」一句 | 音乐/节拍若有，卡点对齐镜头切换（本阶段先排片占位，配乐是后续）。 | 有音乐就一起放上，从头开始，结尾淡出。（今天还不能和旁白同时响，两样都有时先问要哪个） |

**`skills/drama-short/SKILL.md`**

| 行 | 改前 | 改后 |
|---|---|---|
| 73–78 | 按镜序排到时间轴：开场 3 秒留钩子、结尾留悬念，准备预览导出。 | 不变；工具补 `preview_timeline`、`look_at_media` |
| 147 | **assemble 排时间轴** —— 先用 `read_timeline` 查看当前时间轴状态，再用 `edit_timeline` 按镜序排片，开场 3 秒留钩子、结尾留悬念。 | **assemble 排时间轴** —— 做法照 `workbench-generation` 的「排片到时间轴」。这类片子的要求：开场 3 秒留钩子，对白说完再切，结尾停在悬念上。 |

**机器检查建议**：技能提到的动作，工具里必须真的有。现有 `check:skill-tool-binding` 查了工具名、字段名、字段值，没查「让某个工具做它没有的操作」，所以「用 `edit_timeline` 排入时间轴」一直是绿的。在它里面加一条，不另开门岗：技能里和 `edit_timeline` 写在同一句的操作词，必须在操作表里；操作表每行带中文动作词（排入、换成、配乐）。旧案：上面三句「改前」在今天的操作表上必须红。正例：「改后」在新表上必须绿。

## 10. 怎么证明真做到了

每个操作两头都要卡住：工具假装成功但什么都没改，要有测试红；一律拒绝，也要有测试红。

| 操作 | 「什么都不做」时红的 | 「全部拒绝」时红的 | 「乱放行」时红的 |
|---|---|---|---|
| `place` | T01：480–570 没有备选 | T19：合法的六镜整批被拒 | 新增：一条来源不存在时，其余的也不许落下 |
| `replace` | T05：240–360 还是近景 | 同一题，合法替换被拒 | 新增：90 帧换 120 帧的格子必须拒，且时间轴没变 |
| `aspect` | T10：画幅还是 16:9 | 同一题 | 新增：改完撤销，画幅和取景都要回去；手调过的取景不许变 |
| `move` | T03：顺序没变 | 同一题 | 新增：两个位置都写必须拒 |
| `trim` 加合拢 | T27：总长没到 15 秒 | T02：合法裁剪被拒 | 新增：停在边界时回执必须写明实际帧数 |
| `text` | T08 | T08 | 新增：空 `edit` 必须拒 |
| `remove`、`split`、`transition`、`clip-audio`、`clip-framing` | T04、口播整片题、T07、T09、T21 | 同题 | 现有内核测试 |
| `validateOnly` | 新增：试跑返回的起止帧和真做完一致 | 同左 | 新增：试跑后时间轴版本不许变 |
| `look_at_media` | T13b：看不到画面就挑不对 | T17 | 新增：抽样稀疏时必须写明 |
| `preview_timeline` | T23：坏镜没被发现 | T11 | 新增：检查没跑成时不许报「没有黑屏」 |
| `undo` | T26：Agent 的改动还在 | T26 | T26：创作者的手改被撤掉 |
| 回执 | 新增：回执里每一段的起止帧必须等于重新读到的 | 无 | 新增：`pushed` 漏报一段就红 |
| 操作表 | 新增：少一种操作的失败回话或回执句，编译不过 | 无 | 技能检查，见 §9 |

单元测试加在 `src/workbench/timeline/agent/timelineCapabilityTarget.test.ts`；人和 Agent 结果一致的加在内核线的 `timelineManualAgentParity.test.tsx`；题目在 `evals/agent-editing/`。

## 11. 取舍和要协调定的

### 11.1 最大的三个取舍

| 取舍 | 选项 | 推荐 | 代价 |
|---|---|---|---|
| 工具切多细 | A 全进 `edit_timeline`；B 每个动作一个工具；C 画面、字幕声音两个工具 | **A**，按 §2.8 的判据以后再拆 | 一种操作连错会连累整个工具，所以报错要一次说全；拆成 C 要多 182 token |
| 位置怎么说 | A 帧数；B 放在哪段之前，不写就接最后；C 覆盖 | **B**，帧数只留给「旁白放在第 13 秒」这种 | 内核要拆开「算第几位」和「插到第几位」 |
| 先多成片还是先多轨 | A 先多条时间轴；B 先第二条声音轨 | **A**，存档格式一次设计好两样 | 配乐加旁白晚一步，这段时间技能要老实说「两个只能先要一个」 |

### 11.2 请协调定

1. §6 那张表的 10 条，尤其：画幅进撤销（第 1 条）、重新生成后不再拉长片段（第 4 条，看得见的变化）、片段记住版本（第 5 条，动存档）。
2. 切主版本带着时间轴换：推荐带。
3. 删 `arrange_storyboard_to_timeline`、退役两个转写工具、去掉导出的画幅参数：谁的 PR 做。推荐和 `place`、看素材两个 PR 各自同批，不单开。
4. 评分器三处要改（试跑不算动手、没点确认也能过、露白边要扣分）：推荐评测线改，在 `place` 之前合。
5. T11 导出被拒：推荐继续由正在修导出取消的那条线顺带修，修好前 T11 记「推不通」。
6. 云端转写花钱：推荐 Agent 不自己发起，由创作者在素材上点。
7. 音量能不能加大：现在只能减。实测人声常要加十几分贝才够，推荐内核允许正增益、导出限幅，跟第二条声音轨一起做。

### 11.3 没有验证的

- 没有跑真模型，写对率没有数。token 是量的，别的数字没有。
- §5.2 里「提问会把叫醒当成回答」是读代码看出来的，没有真的复现。
- 性能预计够快，没量。
- 同行实测那一行来自另一条线的动手记录，这里只转述。
