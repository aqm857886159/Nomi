# 内置对话模型补推理档位表（设计卡 · 12-05）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

目标：除 GPT-6 Astra / 6.1 Sol 之外，**上游真按档推理**的内置对话行也声明档位表。这样 Agent 模型菜单里有「推理」那一行，选的档真发到上游，上游也真按这一档想。没被证明的行不声明，菜单里也就没有这一行。

分两步交：

- **第 1 步（本 PR）**：修「关」、把档位守卫从 Astra / Sol 两行扩成按行点名主人，加上这张卡。不改目录文件：下架老模型那条线也在改 `electron/catalog/`，它还没开 PR。
- **第 2 步（等下架 PR 合入、#1797 合入、协调批付费以后）**：先写聊天协议那一族的选档走查，再逐行付费低 / 高对照，过的行才进 `apimartTexts.ts`。

## 调研：内置对话行 × pi 目录 × APIMart 协议

APIMart 协议（文档原文，12-05 读）：

- Chat `POST /v1/chat/completions`（https://docs.apimart.ai/en/api-reference/texts/general/chat-completions.md）：请求体只列了 model / messages / temperature / max_tokens / stream / top_p / 惩罚项 / stop / n，**没写任何推理参数**。用量只有 prompt / completion / total，没写推理 token。
- Responses `POST /v1/responses`（…/texts/openai/responses.md）：同样**没写** `reasoning`。但 12-05 真跑时，Astra / Sol 对请求顶层的 `reasoning.effort` 原样回显，上游也按档推理（#1791）。所以「文档没写」≠「不收」，只能逐行真跑定。
- Claude Messages `POST /v1/messages`（…/texts/general/claude-messages.md）：写了 `thinking`（对象，内部字段没写）。原文让用「标准模型名 + 这个参数」，不要用平台的 `-thinking` 别名；`output_tokens_details.thinking_tokens` 是「可能出现」。页面上列的模型只有 4.x。
- Qwen 3.8 Max 专页（…/texts/qwen3.8-max/guide.md）：原文「Thinking cannot be turned off」。和 pi 出品方表里 `off: null` 一致。

pi 在 APIMart 这种不认识的主机上会自动认成通用格式（`pi-ai dist/api/openai-completions.js:1232-1250`：`supportsReasoningEffort: true`、`thinkingFormat: "openai"`）。所以 Chat 行选了档就发顶层的 `reasoning_effort: <表里的值>`。选「关」时，只有表里 `off` 是字符串才发（`:656-661`）。这就是通用 OpenAI 协议的写法，不用为哪家写特例。

每一行的主人是**出品方自己在 pi 里那张表**。同一个 id 在 pi 里有 3–6 张不同的表，是各家中转站各写各的，比如 OpenRouter 能替 DeepSeek 关推理，所以它那张表写了 `off: "none"`。下表由 `getSupportedThinkingLevels` 从 pi 1.7.0 算出，不是手抄。下架那条线要删的 `deepseek-v4-flash`、`gemini-3.5-flash` 已除去。

| 行 | 主人（pi 文件） | 主人的表（null 已去） | 「关」 | 菜单会出的档 | APIMart 路径 | 判断 |
|---|---|---|---|---|---|---|
| gpt-6.1-terra | openai | off→none low medium high xhigh max | "none" | 关/低/中/高/超高/最高 | Chat | 候选，待付费对照 |
| gpt-6-luna | openai | 同上 | "none" | 同上 | Chat | 候选，待付费对照 |
| gemini-4-argon | google | low medium high | null | 低/中/高 | Chat | 候选，待付费对照 |
| gemini-3.8-flash | google | low medium high | null | 低/中/高 | Chat | 候选，待付费对照 |
| qwen3.8-max | qwen-token-plan | low medium xhigh | null | 低/中/超高 | Chat | 候选（专页：关不掉） |
| qwen3.8-flash | qwen-token-plan | low medium xhigh | null | 低/中/超高 | Chat | 候选，待付费对照 |
| glm-5.3 | zai | low high max | null | 低/高/最高 | Chat | 候选，待付费对照 |
| glm-5.3-flash | zai | low high max | null | 低/高/最高 | Chat | 候选，待付费对照 |
| kimi-k3 | moonshotai | low high max | null | 低/高/最高 | Chat | 候选，待付费对照 |
| grok-4.7 | xai（Responses 那组） | low medium high xhigh | null | 低/中/高/超高 | Chat | 候选，待付费对照 |
| deepseek-v4-pro | deepseek | high max | **没写** | 关/高/最高 | Chat | **不声明**：「关」在通用格式下什么都不发，界面写关、上游照默认推理 |
| minimax-m3 | minimax（`MiniMax-M3`） | （没有表） | 没写 | 关/最小/低/中/高 | Chat | **不声明**：主人没给表 |
| deepseek-v4.1-flash、qwen3.8-27b、qwen3.8-2.4t-a95b、step-3.7-flash | 出品方在 pi 里没有这一行 | — | — | — | Chat | **不声明**：没有主人，各家中转表互相打架 |
| claude-opus / sonnet / haiku-5-5、fable-5.1 | anthropic | opus / sonnet：low…max，off null；haiku：off 没写；fable：只有 xhigh / max | — | — | Chat | **单列一项，本次不做**（见下） |

**要协调先定的一处（起步档）**：GLM 5.3 / 5.3 Flash、Kimi K3 的出品方表没有「中」。按 #1791「新对话从中起、再夹档」，pi 往上夹到「高」，所以这几行新对话默认更贵、更慢（复盘 `direction-checks/2026-12-05-agent-thinking-level-start.md` 预测 1）。推荐照 #1791 不变，菜单上显示的就是「高」，显示即发送；代价写进付费对照的报告。另一个办法是给这几行写按行起步档，但那会重开 #1791 已定的规则，本卡不做。

### Claude 四行：单列，代价

Chat 页没写推理参数。`thinking` 只写在 Messages 原生接口上，而且页面列的是 4.x。想让 Claude 真按档想，得把这四行改走 `textProtocol: "anthropic"`（Messages）。代价：

- **老用户目录要迁**：0.24.x 存的行没有这一格。先例是 `gpt6ResponsesUpgrade.test.ts`：真实旧目录升级后补上，要交 upgrade-path 证据。
- **对拍金样要重录**：四行的 Agent、单发、流式三个调用方都换协议，请求体整段变。
- **老会话**：Chat 时期的历史回放到 Messages，以后带 thinking 签名的条目要原样回传。中途换协议，老会话的回放没验证过。
- **Haiku 的「关」没写、Fable 只有超高 / 最高**：照第 ③ 条规则 Haiku 不能声明。Fable 11-08 两次 402，至今没真跑通。
- **读图、缓存**：Messages 的图片和缓存写法与 Chat 不同，2026-11-08 的读图声明要按新协议再问一次。

建议：等第 2 步 Chat 族的结果出来，再按 Claude 的使用量决定做不做。要做就开单独 PR，带一次付费 Messages 回显。

## ★0 先查别人

- `pi-ai dist/api/openai-completions.js:652-661`：通用格式选档就发 `reasoning_effort = 表[档]`；「关」只在 `表.off` 是字符串时发，没写就什么都不发 · **改了**：第 ③ 条规则，「关」没写的行不许声明（DeepSeek V4 Pro、MiniMax M3、Claude Haiku 因此落选）。
- `pi-agent-core dist/agent.js:310`、`agent-loop.js:105,138`：pi 把「关」投成 `reasoning: undefined`，靠协议层发 `表.off` 来真关 · **改了**：我们在 `sdkModelForCall` 把「没提档」摘成普通请求，「关」也一起被摘掉了。现在照 pi 的约定，`undefined` 就是「关」，provider 不再摘；「没提档 = 普通请求」只属于一次性调用，在它唯一的主人 `callModelOnce` 里交给 pi 不推理的那份模型。pi 的类型（`SimpleStreamOptions.reasoning` 不收 `'off'`）也说明「关」只能这么表达。
- OpenRouter 在 pi 里的表（`openrouter.json`，`thinkingFormat: "openrouter"`）：它能替 DeepSeek / Kimi 关推理，所以写了 `off: "none"`，出品方表里没有 · **确认了**：主人取出品方那张，不取任何中转站的。同一个 id 各家表互相打架，正是中转层各写各的。
- APIMart 文档（上面四页）：Chat 页没写推理参数，Qwen 专页写「关不掉」，Messages 页写了 `thinking` · **确认了**：逐行付费低 / 高对照才算数，文档和 pi 的表都不够。
- OpenAI 推理指南（`apimartTexts.ts:102-110` 已引）：Sol 不支持 none / minimal · **确认了**：出品方表就是事实来源，`piReasoningParity` 原来那条规则对。
- 出口：不涉及：没有新增、扩大或挪动挡人的保护。不声明的行照旧能用，只是没有「推理」那一行。

## ★1 用户怎么用

当我在 Agent 底栏用 GPT-6.1 Terra 写分镜，碰到难题想让它多想一会儿，我打开模型菜单，在「推理」那一行选「高」再发送，以便它真的多想，不是只换了个标签。

1. 打开模型菜单，选 GPT-6.1 Terra。
2. 「推理」那一行出现，档位是 pi 出品方表算出来的那几档，起步档是「中」（#1791）。
3. 选「高」后发送：请求带 `reasoning_effort: "high"`，上游推理 token 比「低」多。
4. 选「关」后发送：请求带 `reasoning_effort: "none"`，上游推理 token ≈ 0。
5. 换到 DeepSeek V4.1 Flash（不声明的行）：菜单里没有「推理」那一行。

不做：不动底栏组件（`src/workbench/ai/v4/`）；不改起步档规则（`laneThinkingStart.mts`）；不碰 Claude 走 Messages（单列）；不为 APIMart 写任何特例分支。

已知坑：GPT-6 这一代按题目难度自适应，简单题高档也可能是 0 推理 token。量具的题沿用 `agent-gpt6-responses-real.paid.mjs` 的那道四位数题（唯一解 6633）。

真实任务：① 文稿 + 那道题在 Terra 上分别选低 / 高；② 同样在 Kimi K3 上选低 / 高；③ Terra 选「关」。

| 指标 | 目标 | 量具 |
|---|---|---|
| 主：声明行上游真按档推理 | 每个声明行 高档推理 token > 低档；「关」≈ 0 | 第 2 步要写的 Chat 族选档走查（未验证：缺量具，本 PR 不交） |
| 质量：下拉的档 = pi 出品方表 | 100% 行 | `electron/catalog/piReasoningParity.test.ts` |
| 质量：发出去的参数 = 所选档 | 每个声明行、每一档 | `electron/agentLane/laneModelDeclaration.test.ts` + `modelRequestParity.test.ts` 金样 |
| 护栏：没声明的行不出「推理」行 | 0 行误出 | #1797 的 `agent-panel-mechanics.walk.mjs`（回归截图一次） |
| 护栏：文本任务 / 单发请求体不变 | 金样逐字节不变 | `modelRequestParity.test.ts` |

★1b 连带界面：模型菜单「推理」那一行（#1797，数据来自声明，界面不动）、模型钮上的档名后缀。Agent 回执和错误卡不变。上游拒收 `reasoning_effort` 时，现有失败卡照常显示上游原话；不声明的行不会发这个参数。

★1c 老用户：真实旧数据（`tests/fixtures/old-user-data`）里没有任何存过的档（`thinking_level_change`），`laneLegacyImportLane.mts:20` 的 `'off'` 只是快照里的投影，不落盘。所以第 2 步声明以后，老会话在这些行上从「中」起步，按 #1791 的规则。以前是不带参数，上游按自己的默认档。这是一处行为变化，第 2 步用 `seedOldUserData` 跑一次真实旧数据确认。目录本身不用迁：内置行的 `meta` 每次启动由种子写（同 Astra / Sol，`gpt6ResponsesUpgrade.test.ts` 已证）。本 PR 的「关」修复只作用于声明了 `off` 字符串的行，现在内置一行都没有，所以对老用户零变化（金样逐字节不变）。

## ★2 谁说了算

- 「这个模型有哪几档、每档发什么值」：唯一主人是 pi 的出品方目录。我们这边的唯一声明处是 `apimartTexts.ts` 的 `meta.thinkingLevelMap`，`piReasoningParity.test.ts` 逐档对照主人。「主人是哪张表」也只写在一处：测试里的 `PI_OWNER`。
- 「这条对话此刻是哪一档」：唯一主人是 `laneThinkingStart.mts`（#1791），本次不动。
- 「这次请求发不发推理参数」：两个调用方各管各的。lane（`createLaneStreamFn`）永远带 lane 的档，「关」是 `undefined`，由 pi 发 `map.off`。一次性调用（`callModelOnce`，文本任务 / 单发 / 编译器全经它，`check:llm-stream-owner` 守着只此两处调 `streamSimple`）从不选档，交给 pi 的是 `withoutReasoning(model)`。provider 不再猜调用方的意思。
- 证据：`git grep -n "models.streamSimple(" -- electron` 只有这两处。

## ★3 源头无错与单源演进

- 「关」：以前「提了关」和「没提档」到 `streamSimple` 是同一个值（`undefined`），下游分不开，只好一起摘。现在「没提档」由唯一知道这件事的调用方（`callModelOnce`）自己表达，provider 里「夹档后是不是关」那条判据删掉，不是多加一条分支。第一版曾在 lane 接缝把「关」补成 `reasoning: 'off'`，越过了 pi 的类型约定，CI 的 electron 构建拦下了（vitest 不查类型），已改成现在这样。
- 档位表：一行声明推理就必须点名主人、逐档相等、「关」写明。三条写成一个纯函数 `reasoningDeclarationProblems`，每条带旧案和正例。「照抄了一张会撒谎的表」也造不出来：DeepSeek V4 Pro 照抄主人仍红。
- 以前定过：11-22 模型能力一处声明（`docs/plan/2026-11-22-model-meta-declaration.md`）；12-05 #1791 档位照 pi。两条都仍服务长期价值，本次沿原方向扩，不换不删。

## ★4 全状态

- 没声明的行：菜单里没有「推理」那一行，请求不带推理参数（现状）。
- 声明行 · 低 / 中 / 高 / …：发对应值，模型钮带档名。
- 声明行 · 关（只有表里 `off` 是字符串的行才会出现）：发真关的值，模型钮不带后缀（#1797）。
- 上游拒收这个参数（能力不可用）：现有失败卡显示上游原话，下一步是在模型菜单把档调低、换到「关」或换模型。付费对照没过的行一律不声明，正常不会走到这一步。
- 加载 / 取消中 / 过期：和现状一样，本次不涉及。

## 5 中途表 · 6 外部数据 · 8 真实条件

- 中途：选档是本地的 lane 命令，发出以后的打断（停 / 关窗 / 断网 / 重启 / 连点）和没选档时完全一样。花费照上游实扣，推理 token 按输出价计费（Qwen 专页写明），预估面板已经按输出价估。
- 外部数据：APIMart 对 `reasoning_effort` 有三种可能：收下并照做、收下但忽略（#1787 那种）、拒收 400。第一种是目标；第二种由付费对照里「高档推理 token 不大于低档 = 红」拦；第三种由对照里回合出错 = 红拦。
- 真实条件：真付费（第 2 步，协调跑）、英文界面截图（第 2 步回归一次）。Windows、最小窗口：`unverified`，界面组件不变。

## ★9 验收与回滚

实现自验清单（反例 → 结果 → 证据）：

| 项 | 反例 | 结果 / 证据 |
|---|---|---|
| lane 选「关」发 `表.off` | 旧代码：选关被摘成普通请求 | 新测试在旧代码上 2 红、新代码上全绿（`laneModelDeclaration.test.ts`「Agent lane · … 选了「关」」，Chat 不带任何 compat，和 APIMart 一样） |
| 没提档的调用方不变 | 文本任务 / 单发 / 流式误发 `reasoning_effort` | `modelRequestParity.test.ts` 金样逐字节不变；`laneModelDeclaration.test.ts` 单发三协议「没选档 → 没有推理参数」 |
| 声明行档位 = 出品方表 | 只写 `reasoning: true`（#1787）；照抄「关」没写的表（DeepSeek V4 Pro）；没主人的行（Step） | `piReasoningParity.test.ts` 三条旧案红、Terra 正例过 |
| （第 2 步）发出去的参数 = 所选档 | 声明了但请求里没参数 | 对拍金样新增声明行的 lane 请求，带 `reasoning_effort` |
| （第 2 步）上游真按档推理 | 假上游「吞档」：收下参数、推理 token 不变 → 必须红；假上游拒收 → 必须红 | Chat 族选档走查，演练档全绿后协调付费，每行低 / 高各一次 |
| （第 2 步）不支持的行没有推理行 | — | #1797 `agent-panel-mechanics` 回归截图（中英） |
| （第 2 步）老会话 | 真实旧数据 | `seedOldUserData` 打开老会话：从「中」起步，请求带 medium |

付费（第 2 步）：先免费演练，再由协调付费。按每次输出上限 4k token、10 行 × 低 / 高（Terra / Luna 加「关」）估算，最贵的 Kimi K3（$12/M 输出）一次约 $0.05，全部合计 < $1，单次跑硬上限 $1。一次一行，批量前先报协调。

回滚：revert 本 PR 的提交。`callModelOnce` 的 `withoutReasoning` 与 provider 的摘法一并回去，内置行行为不变（现在没有声明了「关」字符串的行）。
