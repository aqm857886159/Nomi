# RW · Agent 对话推理档位：起步档 / 夹档 / 换模型取档（2026-12-05）

**这一处的全图在哪**（表外：`docs/engineering/seams.json` 未登记，本线只许建这一份文件，登记交协调）：档位钮 `src/workbench/ai/v4/AgentPanelV4Context.tsx:194` → 改档与发送回带 `src/workbench/ai/v4/useAgentPanelV4Actions.ts:92`、`:161` → `electron/agentLane/laneDesktopRuntime.ts:259` → 宿主改档落盘 `electron/agentLane/laneHost.mts:472-483`；开对话时可选档 `laneHost.mts:144`、起步档 `laneHost.mts:170`；只读预览 `electron/agentLane/laneHistory.mts:31-41`；换模型带档 `electron/agentLane/laneWorkspace.mts:179`、`:203`；声明进 pi 模型 `electron/agentLane/laneModelProvider.mts:237`，「关」改成不发参数 `laneModelProvider.mts:259`；能力声明 `electron/catalog/apimartTexts.ts:112-115` → `electron/ai/vendorModelConnection.ts:75-86`。核查基线：分支 `claude/paid-2dcat-check`，含已暂存未提交的 `laneThinkingStart.mts`（被评对象）。

### 0. 一句话根因

「这条对话此刻用哪一档」没有唯一的主人。pi 的取档分四步：存过用存的、没存过用默认档、再夹档、把起步档写进会话。我们只接了「夹档」这一步，前三步都拿一个 `off` 顶替，而 `off` 在我们这里同时表示「没存过」「关闭」「不发参数、由上游按默认来」三件事。所以能力表每改一次（#1787 开推理、#1791 照实写档位表），夹出来的起步档就跟着变，下游只能猜这个 `off` 是哪一种，再补一个特例。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `3a89403be` #1769（12-02，推理钮上线） | 起步档 = `clamp(saved \|\| 'off')`；起步档不落盘（`laneHost.mts:476` 只在值变了才写） | A：起步档没有主人，「没存过」被当成 `off` |
| `1d0b549ee` / `874229ac2` #1787（12-05） | 只给 Astra / Sol 写了 `reasoning:true`，pi 于是给出关、最小、低、中、高五档。点「关」只是剥掉参数，上游照默认推理（见 #1791 正文）；「最小」上游不认 | B：能力声明靠手抄，比主人（pi 档位表）少；C：`off` 一词多义，界面写「关闭」，实际发的是上游默认（违反铁律 ⑫） |
| `bf546b237` #1791（未合） | 照 pi 补上档位表，可选档里去掉了 `off`，没存过档的会话被夹到「低」。比起以前不带参数，推理是否变少：**未验证** | A |
| 暂存的 `laneThinkingStart.mts:22-26` | 加特例：`off` 且关不掉就从「中」起步，另抄一份 pi 常量，配一条漂移测试 | A 的第 3 个补丁：在下游猜 `off` 是哪种意思 |

触发如实写：
- `fix-churn` 对 `laneHost.mts` 报「14 天内第 3 个 fix」，但前两个（`643fc2db9`、`cd456aad4`，11-27）讲的是输入准入，和档位无关。真正触发的是「同一概念上线后第 3 轮修补」加「第三个特例分支」。
- 命中的自写登记：`lane-host-seams`（laneHost）、`lane-session-io`（laneHistory）、`lane-context-config`（laneModelProvider）。`laneThinkingStart.mts` 还没登记。
- 逃逸账本：grep 无此条。这个问题是协调付费抽查时发现的，用户 12-05 拍板「必须解决」。

### 2. 为什么这一类会一直出现

- **存储**：pi `SessionManager` 在没存过档时，投影出来的值也是 `"off"`（`session-manager.js:147`）。pi 自己用 `sdk.js:86` 查有没有 `thinking_level_change` 条目，并在 `sdk.js:293-302` 把起步档写进会话。我们在 `laneHost.mts:170` 和 `laneHistory.mts:31` 直接读这个投影值；渲染层发送时回带的是同一档，`laneHost.mts:476` 也就不写。结果是老会话永远处在「没存过」状态，每次打开都按当时的能力表重算。
  - 依据：v0.24.1 代码里没有 `appendThinkingLevelChange`；推理钮没进过任何已发版本；`tests/fixtures/old-user-data/projects/v0.24.1-readonly-open` 里 3 份真实会话都没有档位条目。不过这 3 份只有会话头，「有对话的老会话也没有档位条目」是读码推断。
- **请求**：pi 的 `off` 是真关。Responses 发 `effort = map.off ?? "none"`（`pi-ai/dist/api/openai-responses.js:295-297`），Chat 发 `map.off` 字符串（`openai-completions.js:656-661`）。我们在 `laneModelProvider.mts:259` 把 `off` 改成了不发参数，界面上却写「关闭 · 直接回复，更快响应」（`src/i18n/locales/agentPanelV4.ts:81`、`:90`）。
- **决定**：用户 11-22 批的是「默认『模型默认』（不发推理参数）」（决定账 D-1122-reasoning-control-a）。11-27 协调把它改写成「声明了档的模型没手选时发默认档」（D-1122-reasoning-protocol-delegated）。现在的代码两条都沾：能关的模型走前一条，关不掉的走后一条。
- **能力**：档位表是逐行手抄的（`apimartTexts.ts:112-115`），26 个内置对话行里只写了 2 行。pi 的表按「模型 × 协议」给：`deepseek-v4-pro` 在 pi 两家供应商的表里，一张能关、一张关不掉。所以第 3 刀每声明一行，都会出现一次「表变了，起步档跟着变」。

铁律：⑫ 适用：界面写「关闭」，实际发的却是上游默认；起步时显示的档和发出去的档必须是同一个。⑪ 部分适用：可选档已经从声明自动派生、界面不手抄，缺口在声明本身只覆盖了 2 行。⑩ 不适用：这一块没有意图抽取。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 第 3 刀给「没有中档、又关不掉」的行写声明后（`kimi-k3`、`glm-5.3`、qwen 表的 `deepseek-v4-pro`），新对话从「中」被 pi 往上夹成「高」：默认更贵、更慢，又要第 4 个特例 | 本线在 scratchpad 里用 pi 的 `clampThinkingLevel` 实算过，三行起步都是 `high`。可补单测：`startingThinkingLevel(kimi 表, undefined) === 'high'` |
| 声明一行能关的模型（pi 表里 `gpt-6.1-terra` 写的是 `off:"none"`，`claude-haiku-5-5` 也能关）：新对话显示「关闭」，请求里却一个推理参数都不带，上游照自己的默认推理 | 现状已被 `electron/agentLane/laneModelDeclaration.test.ts:93` 钉成「不带推理参数」。改成断言 `reasoning.effort:"none"` 就会红 |
| 换模型时档位跳动：持久对话在 Astra 上显示「中」（没落盘），把全局模型换成能关的模型后变「关闭」，换回来又是「中」；pi 换模型时会重新取档（`agent-session.js:2268-2282`） | 照 `laneThinkingLevel.test.ts` 的写法：`openLane(Astra)` 关掉后，用能关的声明再打开，断言 `level === 'off'` |

协调新补的证据（E 报告，属推断）：APIMart 的 Claude Messages 原生接口文档写了 `thinking` 字段，Claude 四行可以照 GPT-6 的先例改走这个接口，直接用 pi 的 anthropic 档位表。但 effort / `output_config` 是否透传没有查，声明前要先做一次付费回显核对。走 chat-completions 的行，文档里找不到依据，继续不声明。

### 4. 靶子独立性检查

- 起步档没有独立的靶子。`gpt6Responses.test.ts` 里的起步期望，和 `tests/fixtures/model-request-parity/requests.json` 中 GPT-6 两行的 lane 金样，每一轮都是同一条修补线跟着实现改的：先是不带参数，然后 `low`（`bf546b237` / `2989921f5`），再到 `medium`（未提交）。靶子跟着子弹走。
- 独立的靶子有两个：`piReasoningParity.test.ts` 对照 pi 的数据文件；付费走查 R11 / R12 读上游回显和推理 token。但付费真跑只测了高、低两档。「不带参数时上游按『中』推理」这一条**未验证**，而整个特例就建在它上面。
- 「修对了反而掉分」有先例：#1791 低档 R4 的推理 token 为 0，被改记为「未验证」。
- 靶子本身有错：对关不掉推理的模型，11-22 的「模型默认（不发参数）」在 pi 的档位词汇里表达不出来，界面没法如实显示用的是哪一档。应当先按第 7 节把起步规则重新定一次，再改测试期望。

### 5. 这一整块归谁（P0）

这一整块：Agent 对话的推理档位，包括模型能推理到哪几档（能力声明）、一条对话从哪档起步、改档与换模型后落在哪档、请求里每档发什么。
归谁：pi 1.7.0 已有整套：能力与夹档见 `node_modules/@earendil-works/pi-ai/dist/models.js:717-751`，内置档位表在 `pi-ai/dist/providers/data/*.json`；取档与起步落盘见 `node_modules/@earendil-works/pi-coding-agent/dist/core/sdk.js:121-143`、`:293-302`；换模型重新取档见 `pi-coding-agent/dist/core/agent-session.js:2119-2134`、`:2268-2282`。我们这边应当只有一个主人，即一处取档函数，今天是暂存的 `electron/agentLane/laneThinkingStart.mts:22`。
我们哪里绕开了它：`electron/agentLane/laneHost.mts:170` 与 `electron/agentLane/laneHistory.mts:31` 直接读投影出来的 `"off"`，没有 `sdk.js:86`、`:123-126` 的「存没存过」判断，也没有 `sdk.js:135-136` 的默认档；`laneHost.mts:476-479` 只在档位变化时落盘，没有 `sdk.js:293-302` 的起步落盘；`laneWorkspace.mts:203` 换模型时只搬非 `off` 的临时会话档，没有像 `agent-session.js:2268` 那样重新取档；`laneModelProvider.mts:259` 把 `off` 改成了不发参数；`apimartTexts.ts:112-115` 手抄了 pi 的档位表。

`lane-host-seams` 为什么现在换不了：pi 的取档规则只存在于 `createAgentSession` 里。我们搜过的三个名字中，`pi-coding-agent/dist/index.js:24` 只导出了 `SettingsManager`，`DEFAULT_THINKING_LEVEL` 和 `findInitialModel` 都没导出。整体换成 `AgentSession` 要等 (b) 的评估做完。哪天换：(b) 评估结论出来时，或 pi 导出这条规则时。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 保留协调那版特例 | 最小，已写好 | 会。第 3 节的三条预测都会出现，每声明一类新档位表就要再加一个特例 | 特例建在未验证的「上游默认 = 中」上；照抄的常量要靠漂移测试守 | 否 |
| 换一种做法 (a) | 照 `sdk.js:121-143`，在我们唯一一处写 `startingThinkingLevel(model, hasEntry, saved, D, perModel)`：查会话里有没有 `thinking_level_change` 条目，有就用存的，没有就按「按行起步档 > 默认档 D」取，最后交给 pi 夹档。`laneHost` 打开、`laneHistory` 预览、`laneWorkspace` 换模型三处都调它（换模型时「当前档」作最后兜底，同 `agent-session.js:2279`）。起步档在第一次真实发送时连同消息一起落盘：#1781 规定老项目只读打开不写盘，所以不照 `sdk.js:293-302` 在打开时写；靠「查条目」就能消掉歧义，落盘只是把起步档钉住。删掉特例分支、照抄的常量和漂移测试（D 是我们自己的产品值）。由协调派一条写线，一个 PR 交「取档一处 + 三个调用点 + 特征测试」 | 约 10 行规则仍要自写（pi 没导出），登记进 `lane-host-seams`，用对照 `sdk.js` 各分支的特征测试守。这属于事后对照，因为 pi 不导出规则，无法从源头复用 | 「没存过」被查条目区分开、首次发送后钉住，「起步档跟着表变」写不出来。剩两个口子：① `off` = 不发参数（`laneModelProvider.mts:259`）要连带照 pi 改成发 `map.off`，会动单发请求体，单列处理，先跑对拍再做一次付费回显；② 没有「中」档的行会被夹到「高」，靠按行起步档的数据解决 | `laneModelDeclaration.test.ts:93` 和对拍金样会按设计变红，必须重录并写清原因；D 取「关」时要偏离 pi（见下表） | **是** |
| 换一种做法 (b) | 改用 pi `AgentSession` / `SettingsManager`，取档、换模型、改档、落盘全交给 pi | 它自带 agent 循环、扩展运行时、资源加载、压缩与会话写盘，和 `laneHost` / `laneHostDrive.mts:337`、审批门、custom entry、按项目绑定的工作区整段重叠。10-01 参考报告写明这一项「没有评估」（`docs/research/2026-10-01-pi-coding-agent-reference-conformance/report.md:36`、`:262`） | 档位这一类彻底消失；只借 `SettingsManager.inMemory`（`settings-manager.js:251`）拿不到取档规则 | 引擎层未知多：老会话的 custom entry、审批、耐久性能否接上，都没核过 | 否：单列评估，不进 #1791 |
| 删掉 | 最小单位：删 `laneThinkingStart.mts:24-25` 的特例分支、照抄的常量和漂移测试，回到 #1791 原样。「按钮改灰 / 删推理钮」已被用户 12-05 否决（D-1205），不列 | 关不掉推理的模型默认推理变少：从「上游默认」变成「低」，上游默认是不是「中」未验证 | 会，A 类和三条预测都留着 | 默认推理变浅、Agent 质量下降，看不见 | 否 |

四种会话升级后（「没存过」= 全部已发版老会话；「存过关」只出现在 12-02 之后的开发构建里；能关的内置行今天 0 行，关不掉的是 Astra / Sol）：

| 路 | 没存过 + 关不掉 | 没存过 + 能关 | 存过关 + 关不掉 | 存过关 + 能关 |
|---|---|---|---|---|
| 沿原方向修 | 中 | 「关闭」（实为不发参数） | 中 | 「关闭」（同左） |
| (a)，D = 中 | 中 | 中（今天影响 0 个内置行） | 低（pi 夹档） | 关 |
| (a)，D = 关 + 按行起步档 | 按行起步档（要偏离 `sdk.js:123-126`：pi 对「有消息、无条目」的老会话只用全局默认，照搬的话 Astra 会落到「低」） | 关 | 低 | 关 |
| 删掉 | 低 | 「关闭」（不发参数） | 低 | 「关闭」（不发参数） |

推荐 (a)：成熟规则现成就有。我们独有的只有「默认档取什么」这一个产品值，不构成必须写特例的领域约束。结构修法和第 7 节的选择互不依赖：两种选择都写成数据（D 加按行起步档），不写成代码分支。

### 7. 用户要权衡的核心

推荐新对话（含所有老对话）统一从「中」起步：同 pi 与 Claude Code 5.5 系，显示即发送、换模型不跳档、不用逐个模型补数据。代价是以后接入的能关推理的模型，新对话也会默认推理（多花一点、慢一点），没有「中」档的模型会被夹到「高」。另一条路「能关的默认关、关不掉的逐行写起步档」接近 Codex 按模型给建议档的做法（它建议 Astra 用 Light），更省钱，但每接一个关不掉推理的模型都要多写一格，漏写就会悄悄落到最低档。

另需一并定：11-22 用户批的「模型默认（不发参数）」和 11-27 协调改写的「未手选发默认档」两条说法不一致。

## 特征测试清单（动结构前先锁住）

已钉住：
- `electron/agentLane/laneThinkingStart.test.ts`（未提交）：钉协调特例与 pi 常量漂移。
- `electron/agentLane/gpt6Responses.test.ts`（未提交改动）：Astra / Sol 新会话显示与发送同为「中」，带 effort 和 include。
- `electron/agentLane/laneModelDeclaration.test.ts:93`、`:121`、`:149-170`：声明了推理、没选档时，lane 和单发都不带任何推理参数。(a) 与连带改动会让它按设计变红。
- `electron/agentLane/laneThinkingLevel.test.ts`：可选档预览、非法档拒收、改档落盘、重开还原。
- `electron/catalog/piReasoningParity.test.ts`、`electron/catalog/gpt6ResponsesUpgrade.test.ts`：档位表等于 pi 的；真实 0.24.x 目录升级后带上档位表。
- `electron/agentLane/modelRequestParity.test.ts` + `tests/fixtures/model-request-parity/requests.json`：出网请求对拍，GPT-6 两行 lane 已重录。

没钉住（原因：今天没有一条产品规则可以当期望，按第 4 节先定规则再钉）：
- 用带 `thinking_level_change` 条目的会话夹具，区分「没存过」和「存过关」。
- 持久对话换全局模型后的起步档（预测 3）。
- 起步档何时落盘。

## 实现记录（协调补，第 3 版，#1791 CI 红后）

(a) 的「第一次真实发送时把起步档钉进会话」落地后反而造出同一类错：默认聊天模型是非推理的（只有「关」），第一次发送就把夹出来的「关」钉成这条对话的档；同一对话换到关不掉推理的 GPT-6.1 Sol，`clamp('off')` 往上夹成「低」——又一次「没选过」被当成「选了关」。CI 上 `tests/agent-runtime/lane-slice.test.mts` 的投影金样因多写一条条目整体错位，是同一处的症状。

改为：**会话里只存用户亲手选的档，起步档不落盘**。没选过的对话每次都按当前模型从默认档「中」夹（`laneHost.mts`、`laneHistory.mts` 同调 `laneThinkingLevel(model, savedThinkingLevel(session))`）；换模型带档只带用户选过的（`LaneHandle.chosenThinkingLevel`，`laneWorkspace.mts` 不再读按模型夹出来的投影值）。这里偏离 pi `sdk.js:293-302`（pi 新会话即写起步档），领域理由：pi 的默认档对任何模型都有意义，而我们的默认聊天模型不推理、同一对话换模型是常态，钉住夹出来的值会把「关」带到推理模型上。上面三条「没钉住」由 `laneThinkingLevel.test.ts` 补上：非推理模型聊过再换 Sol 仍为「中」、亲手选的「高」跨模型保留、首次发送前换模型不带夹出来的档（换回旧行即红，实测 `Received: "low"`）。

## 实现记录（第 4 刀：口子 ①「关 = 不发参数」，12-05 晚，分支 `claude/builtin-reasoning-levels`）

照第 6 节 (a) 写明的连带改动收口子 ①，不是沿原方向再补：
- 不在 `sdkModelForCall` 里再猜「夹出来的 off 是哪种」：pi-agent-core 把「关」投成 `reasoning: undefined`（`agent.js:310`、`agent-loop.js:105,138`），到 `streamSimple` 时和「调用方没提档」分不开。照 pi 的约定（`SimpleStreamOptions.reasoning` 的类型不收 `'off'`），`undefined` 就是「关」，所以 provider 的 `streamSimple` 不再摘，由 pi 发 `map.off`；「没提档 = 普通请求」只属于一次性调用，挪到它唯一的主人 `callModelOnce`（laneModelCall.mts）里，交给 pi 不推理的那份模型（`withoutReasoning`）。第一版曾在 lane 接缝补 `reasoning: 'off'`，越过 pi 的类型约定，被 CI 的 electron 构建拦下，已改。
- 预测 2 兑现成测试：`laneModelDeclaration.test.ts`「Agent lane · … 选了「关」」在旧代码上两条协议都红（`expected undefined to be 'none'`），新代码上绿；对拍金样逐字节不变（今天内置没有一行声明了 `off` 字符串）。
- 能力声明那一侧（第 2 节「能力」）：`piReasoningParity.test.ts` 改成按行点名出品方主人，「关」必须写明，照抄一张「关」没写的表也红（DeepSeek V4 Pro）。
- 预测 1 仍在：Kimi K3、GLM 5.3 的出品方表没有「中」，按 #1791 新对话会被 pi 夹到「高」。逐行声明前交协调定（设计卡 `docs/plan/2026-12-05-builtin-reasoning-levels.md`）。
