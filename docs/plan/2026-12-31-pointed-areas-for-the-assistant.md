# 设计卡：他圈过的地方，助手直接照着改；卡开着时打的字，走平常那条路

类别：[其他]（模型看得见的工具契约与回执；碰放行与扣钱，合之前由协调对着真请求看）
基准：本分支 `31d6051edd`（常驻工具总量 11349，上限 11355；`generate` 279 token）

> 遵守 `docs/engineering/model-facing-tool-checklist.md`：先调研、写进设计卡单独提交，再动代码。

## 0. 要解决的事

创作者在画布上圈一块，输入框里多一枚 ①，写「① 调亮」。现在有两处接不上：

1. 助手看得见 ① 是哪一块（上一笔已做），但调 `generate` 改一块时，只认画布上另画的那个框。他圈过了，还会被叫去再框一遍。
2. 问价卡、问话卡开着时他打字，这句话只作为一串字塞进工具结果。圈的画面、附件、「① 是哪张卡」全丢了，助手读到的是带地址的原文。

用户原话的方向：「agent 这部分更是这样，里面的内容可以点击、跳转素材等等」。协调定的规矩：**他圈过的，就不许再叫他框一遍**；同一张图圈几处，只改一次、只扣一份钱；照他圈的那一版改；报价卡上看得见用的是哪张图、哪一版、框在哪，和真发出去的一样。

分两份交。第一份：助手看得见他圈的那一块、回话里能点、卡开着时打字走平常那条路（第 0 节的第 2 条，和下面「卡开着时他打字」那张表）。第二份：照他圈的那一块直接去改（`marks` 参数、「哪种情形怎么走」那张表、第 3 节）。第二份合进来之前，圈了 ① 说「调亮」，去改时仍会请他在图上再框一遍。

## 0.1 调研原文

- Anthropic《Writing effective tools for AI agents》（2026-12-31 打开）：
  - 「Agents also tend to grapple with natural language names, terms, or identifiers significantly more successfully than they do with cryptic identifiers. We've found that merely resolving arbitrary alphanumeric UUIDs to more semantically meaningful and interpretable language (or even a 0-indexed ID scheme) significantly improves Claude's precision in retrieval tasks by reducing hallucinations.」→ 让助手写 ①② 的号，不让它抄卡片编号、版本号和坐标。
  - 「if a tool call raises an error (for example, during input validation), you can prompt-engineer your error responses to clearly communicate specific and actionable improvements, rather than opaque error codes or tracebacks」→ 每一种回绝都写清他圈了哪几个号、下一步怎么调。
  - 「input parameters should be unambiguously named」→ 新参数叫 `marks`（他标的号），不叫 `areas`（会和画布上另画的 `boxedArea` 混）。
- MCP 分页规范：本次不返回列表，不适用。
- pi 1.10.0 源码 `dist/agent-loop.js` 的 `runLoop`：一批工具跑完，把结果放进上下文后立刻取一次插话（`getSteeringMessages`），两样一起进**下一次**请求；没有插话也照样要发那一次。所以「工具结果 + 紧跟一条消息」不多跑一轮。前提是插话在卡收回之前就排进队。
- 官方文档（apimart generation.md）：三族改图接口都没说一张圈图能不能圈几块。GPT Image 2.6 的 `markup_url` 是与第一张同尺寸的独立透明 PNG；2.5 的 `mask_url`「Send one mask per request.」、「does not guarantee that pixels outside the mask boundary remain completely unchanged」。→ 「能收几处」只写真跑过、都改对的型号。

## 1. 逐项对照

| 维度 | 参考 | 这次 | 判定 |
|---|---|---|---|
| 指代怎么写 | Anthropic：给人看得懂的号，不给串 | `marks: [1]`；号到哪张图、哪一版、哪一块由主进程从他那句话里取 | 一致 |
| 框由谁给 | 同类产品多让模型回坐标 | 模型只能给号，给不了坐标 | 有意不同：框错一块就是白花一笔钱；他圈的才算数 |
| 找不到号 | Anthropic：报错要能照着做 | 回绝里写他圈了哪几个号、各在哪张卡，分不清就在对话里问「是 ① 还是 ②」 | 一致 |
| 一张图几处 | OpenFilm 每条标签各自成一次修改 | 一次改、一张新图、一份钱 | 有意不同：#155 定过「同图多条一起发，合并为 1 次生成」 |
| 卡开着时打字 | pi 自带的插话：排进队，跟在工具结果后面 | 同它：卡收回，结果只写事实，他那句话是紧跟的一条消息 | 一致；原来塞进工具结果，是我们自己多出来的一条路，这次删掉 |
| 工具说明的预算 | 上限不抬 | 先删旧话再加参数，正好 11355 | 一致 |

## 2. 核心格

| 格 | 结论 |
|---|---|
| ★1 目标 | 圈了就照圈的改，不再开框图的编辑器；同图几处一次改完；卡开着时说的话和平常说的一样完整。不做：圈外贴回原样（归 #520，「框外也可能微变」照旧写着）。 |
| ★1c 老用户 | 不加存盘字段。画布上自己画框的那条路、单块的提示词，一字不变。旧对话里存着的「他打了字」结果照样读得开，只是不再从里面取他的原话。 |
| ★2 唯一主人 | 号到哪一块：`electron/shared/pointedContext.ts`。这一轮他圈了哪些：`laneInputIntent.mts` 从已经读到的那句话算，和「先别生成」同一处。圈图、几处能不能收：`regionEdit.ts` + 型号档案的 `regionEdit`。他打的字：pi 的插话队列。 |
| ★3 源头无错 | 模型没有地方写坐标，写不出错框。带圈的那一问自己拿着那一版和框，后来换主图、另画草稿都碰不到它。他的话只有一个去处，不会出现两遍。 |
| ★4 边界 | 见下表。 |
| ★9 验收与回滚 | 真拼出来的请求：圈图、底图、价钱和问价卡并排；三个反例写回旧做法会红；`check:model-schema`、`check:tool-face`、`check:model-face-frozen` 过。真跑由协调来，总额 0.2 美元以内。回滚：各笔单独 revert，没有存盘变化。 |

### 哪种情形怎么走

| 他说的 | 助手调的 | 结果 |
|---|---|---|
| 圈 ①：「① 调亮」 | `marks:[1]` | 问价卡，画着那一版和 ① 那个框 |
| 圈 ①：「调亮」，助手没写号 | `shotIds:[那张卡]` | 那张卡上只圈了一处，就用它 |
| 圈 ①②，助手没写号 | `shotIds:[那张卡]` | 回绝：写明 ① 还是 ②，分不清就问他。不开编辑器 |
| 同图 ①②：「这两块都调亮」 | `marks:[1,2]` | 一次改，圈图上两块都标 |
| 同图 ①②：「① 调亮，② 换成红的」 | `marks:[1,2]`，按号分开写 | 一次改，圈图上写着 1、2 |
| ①② 在两张图上 | `marks:[1,2]` | 回绝：每张图各调一次 |
| 没有这个号 | `marks:[3]` | 回绝：他圈的是哪几个 |
| 号指的是整张卡、片段或时间 | `marks:[2]` | 回绝：它不是一块地方；整张重做用 `shotIds` |
| 助手问了以后他只回「①」 | `marks:[1]` | 用他最近圈过的那一句里的 ① |
| 这句话没圈，画布上也没画框 | `shotIds:[那张卡]` | 照旧打开框图的编辑器请他框 |
| 这句话圈了别处，助手却改这张 | `shotIds:[那张卡]` | 有他自己画好的框就用；没有就回绝，不开编辑器 |
| 圈完又换了主图 | `marks:[1]` | 照他圈的那一版改，卡上写第几版；改好的多一版，不顶掉他换上的主图 |
| 圈的那一版删了 | `marks:[1]` | 没发出去，照实说 |
| 连着的型号一次只收一处 | `marks:[1,2]` | 发之前就说：一次改一处，先改哪处 |

### 卡开着时他打字

| | 改前 | 改后 |
|---|---|---|
| 问价卡（镜头） | 结果里引他的原话 | 「他没有点，另外写了一句，是下一条消息。」加逐镜结局 |
| 问价卡（改一块） | 结果里引他的原话 | 「他没有点，另外写了一句，是下一条消息。没有发出，没有花钱。」 |
| 问话卡，在输入框里打字 | 结果正文就是他的话 | 「他用打字回答了，是下一条消息。」 |
| 问话卡，在卡上点选或在卡里写 | 结果正文就是他的话 | 不变 |
| 他那句话 | 只有字 | 平常的一条消息，画面、附件、说明都在，只出现一次 |

「好」「行」不算点头：收回报价的条件一直是「他打了字」，不看写的什么。

## 3. 工具说明：删了哪几句、加了哪几句

- 删：`for cards or boxed edits`；`Canvas: shotIds from look_at_canvas, no operationId.`（和参数说明重复）；`Pass one picture node id with change.`；`Edit only his boxedArea on picture shotIds[0] (omit operationId).`；`whether he approved, dismissed it or wrote instead`。
- 加：参数 `marks`「Numbers of areas he marked (①=1), one picture, all in one call.」；`change`「The edit for those areas; write ① …, ② … if they differ.」；「Area he marked (①): marks + change. Area he boxed on canvas: shotIds [picture id] + change.」
- 总量 11355，上限没动。

## 4. 拿来试的 20 句

1. ① 调亮 2. 调亮（圈了一处）3. 这块再暗一点 4. ① 这个杯子换成红的 5. 这两块都调亮 6. ① 调亮，② 换成木头的 7. 只改 ②，① 别动 8. ① 和 ② 颜色统一 9. 把 ① 里的字去掉 10. ① 参考 ② 的光（② 在另一张图）11. ③ 去掉（没有 ③）12. 换掉它（指整张卡）13. ① 不对，重来 14. 是 ①（回答助手的反问）15. 还是上次圈的那块，再亮一点 16. 问价卡开着：这块也调亮 17. 问价卡开着：好 18. 问价卡开着：先别生成 19. 圈完换了主图：① 调亮 20. 这块调亮，那块调暗（没带号）
