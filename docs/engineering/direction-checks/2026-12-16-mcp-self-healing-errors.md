# 方向检查与设计卡 · 内外助手的工具失败

全图见 [11 月 7 日入参合同](../../fixes/2026-11-07-agent-tool-failure-boundary.root-cause.json)、[11 月 29 日 MCP 字段复盘](2026-11-29-mcp-capability-input-invalid-details.md) 和 [11 月 18 日分类决定](2026-11-18-failure-classify-one-home.md)。表外工具投影，沿用 diagnostics.generation-error-copy、agent-lane.tool-failure-boundary、mcp.gate-denial-outcome。首轮实现见 `8b65c48bf`。协调复核后的[完整设计卡与真实模型对照](../../plan/2026-12-16-mcp-self-healing-errors.md)独立列出。

### 0. 一句话根因

调用者要能修正一个具体字段，知道何时要等用户、核对原任务。最早的缺口在设计，工具失败可以用任意异常、任意 details 和可选动作表达，校验器和抛出点无须提供可公开的事实。

### 1. 归类表

| 旧案或入口 | 直接原因 | 漏掉的形状 |
|---|---|---|
| 11 月 29 日参数合同 | 只查 MCP 已识别字段与栈截断 | 未识别约束、跨端 reason、嵌套对象 |
| 429d1de70 | pi 对准备和执行的 throw 直接取 message | 自定义约束、短值、准备异常、重放 |
| b434b142d | 拒绝和代理错误绕过工具投影 | 本地拒绝缺动作，桥返回上游原话 |
| #2009 完整 CI | 把可执行建议写进原话和领域动作列表，整串清洗抹掉公开字段 | 用户拒绝、审批抛错、原生路径拒绝、协议错误、旧回执与五出口对拍 |
| #2009 production-mcp | 按字段名删掉方向候选的稳定标识，摘要却直接用原值 | 同一次读取的完整投影、卡片和摘要对合法标识与敏感值的处理分叉 |

### 2. 为什么复发

只在一端拼提示，另一端仍接受自由文本。已有测试还明确要求保留安全的旧消息、字段例子和策略码。保留这些契约，把不可信结构缩成公开字段和闭合原因。⑩⑪⑫ 不适用，没有意图、模型菜单或点击改动。

### 3. 预测

若只修一个出口，嵌套诊断仍能通过 RPC 回流，pi 准备异常仍跳过 afterToolCall。2026-12-30 重跑下方矩阵、四份回归测试和 test:agent-runtime。任一泄露、可恢复失败缺指引、用户原话改写、无依据的领域动作或成功语义改变即重开。

### 4. 靶子独立性检查

`production-mcp-journey.e2e.mjs` 第 252–349 行要求外部助手能按 `kinetic` 选方向，读回同一决定，按产物 ID 和版本继续审稿。`mcpConversationJourney.test.ts` 只核对摘要里的候选，`nomiMcpProductionRuns.test.ts` 的完整投影只用导出门，漏掉了方向门。验收要让服务的三组键、标题和描述同时到达完整数据、卡片与摘要，读回决议、剧本、分镜、事件和任务状态。空结果、全部删键、任意位置放行裸键或回显敏感标识均失败。2026-12-30 同跑这组正反例和原 74 份失败回执，任一不符即重开。

判据来自协调的任务书。本线写回放与实现，独立复核留给协调与 @pr-verifier-2。初版矩阵修前 76 项中 53 红，成功对照两项把返回替换为一律拒绝时均红。检查整份返回，非只查首行。保留 Agent 自己按结构生成的小写类型提示，区别于校验器原文。

### 5. 这一整块归谁（P0）

这一整块：mcp-protocol 的 SDK 校验、lane-tool-input-boundary 的字段归一和两端可执行失败投影。
归谁：@modelcontextprotocol/server 2.3.0 https://modelcontextprotocol.io/specification/latest/server/tools 负责协议与 JSON Schema；pi 1.10.0 node_modules/@earendil-works/pi-ai/dist/utils/validation.js:12 负责参数强转与校验。Nomi 只拥有领域字段、建议和授权含义。
我们哪里绕开了它：electron/capabilityCore/mcpInputValidationDetails.ts:54 复制 schema 遍历，electron/agentLane/laneToolInputBoundary.mts:154 放走准备异常，electron/capabilityCore/mcpRpcError.ts:56 直接转发。npm 查询 MCP 最新 2.5.0、pi-agent-core 和 pi-schema 1.10.0、Zod 4.6.7（安装 3.25.76）。本轮不切换 SDK 或 Zod 主版本。SDK 不能决定项目租约、重放与逐镜确认。2026-12-30 按 mcp-protocol 的动态目录、容忍钩子与审批要求复核，原生接口能提供同等字段与生命周期时移除适配。

## 先查别人

方向标识的归属见 `productionRunTypes.ts` 的 `ProductionDirectionCandidate` 和 `productionRunProjections.ts` 的 `safeRunProjection`。沿用 `59f0a8a95` 对公开标识先验值再外发的原则。全局放行裸键会暴露未知字典，改名会破坏旧客户端。只从根对象的 `gates[].directionCandidates[]` 提取公开候选，摘要与决定回执共用同一投影，保留通用脱敏规则。

- [Anthropic 的工具设计](https://www.anthropic.com/engineering/writing-tools-for-agents)要求指出具体改法。采用字段、枚举、近似键，禁止输出调用栈。
- [MCP Tools](https://modelcontextprotocol.io/specification/latest/server/tools) 分开协议错误和工具失败，[分页](https://modelcontextprotocol.io/specification/latest/server/utilities/pagination)保留不透明游标。维持 -32602、isError 和原游标。
- [AI SDK](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling)区分无效入参与执行失败。采用分类，付费工具不能自动修复重提交。
- pi 的 node_modules/@earendil-works/pi-agent-core/dist/agent-loop.js:535 和 :589 直接返回异常文字。沿用 SDK，进入它以前构造安全的 Next 行，转录仍用原结构。

### 6. 三条路

| 选项 | 代价及复发风险 | 取舍 |
|---|---|---|
| 接入现成方案 | 复用 MCP、pi、Zod 的实际判定和 redactKernel，保留字段适配。调整共用边界后两个宿主同验 | 采用 |
| 分别补私有格式化 | 低成本，新增约束和传输继续漂移 | 放弃 |
| 删掉字段 | 无法指导修复，旧调用失去枚举与拼写提示 | 放弃 |

### 7. 核心取舍与短版设计卡

- ★1 修错后继续创作，真实边界覆盖入参、执行、阻断、原任务状态。无持久化迁移，无新增交互。
- ★2 校验仍由原引擎判，toolInputIssues 归一，capabilityErrorProjection 投影原因和动作，generationFailureWire 确证公开码。超时不改变任务归属。
- ★3 只从公开字段生成文本与结构，删除重复遍历、自由 reason 和原异常直通。door-map 输出见同日根因合同。
- ★4 缺参列字段，成功保留数据，异常先查状态，拒绝等指令，过期重新读取，未决继续核对，取消不重发。
- ★9 运行 NOMI_TOOL_AUDIT=1 pnpm exec vitest run electron/capabilityCore/mcpSelfHealing.test.ts 及两套全量测试。反例见下表。回滚整笔提交。首轮只做确定性回放。12 月 17 日补测真实模型，未跑付费生成、Electron 或 UI。

## 审计范围和计量

这次按三层检查。先从模型可见的 tools/call 和 pi 结果反查，再追进 RPC、审批与重放，最后查同一结果在正文、结构化内容和侧栏的副本。以下行号均取自 `4863a2a7`。每一条实测回放对应下表一个触发行，别处的相同传播路径不重复加进分母。

| 范围 | 修前入口与判断 |
|---|---|
| MCP 工具与校验 | `mcpProtocol.ts:140,175,195,298,304,323` 区分身份、协议参数、工具参数、执行。协议拒绝与 isError 保持各自语义。`mcpInputValidationDetails.ts:189–247,308,347–353,456–464` 会使用任意 reason、校验文案和编译异常。`mcpTransportSchemaFromZod.ts:191` 负责发布 schema，未单独构造工具错误。 |
| 结果分流 | `mcpToolResults.ts:33,48,53–101` 导出错误入口和正常路由。`mcpToolResultsFormat.ts:5–33` 处理语言和格式，`mcpToolResultsModelList.ts:28,120` 是模型数据，`mcpToolResultsProgress.ts:7` 是进度，`mcpToolResultsArtifact.ts:34,52` 保留安全作品与链接。`mcpCanonicalToolResult.ts:27` 以公开输出错误拒绝，无需改成功契约。 |
| 运行状态 | `mcpToolResultsRunHints.ts:11,110,174,220` 和 `mcpToolResultsUserStop.ts:32,59,92` 负责闭合状态和停机指引。`mcpToolResultsRunActions.ts:18,67,117` 与 `mcpToolResultsRunRead.ts:92,247,268` 消费任务投影。事件文案在后者 253 行裸出，`mcpProtocol.ts:273,278` 另投侧栏和原始数据。操作错误经 `mcpOperationResult.ts:64,105,111` 进正文和结构。 |
| 拒绝与异常 | `mcpToolErrorResults.ts:290,297,341` 原消息、可选恢复动作和嵌套详情，`mcpRpcError.ts:53,56,79,81` 两端原样传。`core.ts:120` 消费 `mcpImportRejectionMessage.ts:10–18`。`mcpGateConfirmation.ts:267` 已区分拒绝与超时，保留原决定。`mcpElicitation.ts:120` 本地拒绝与 `mcpTrustDowngrade.ts:40` 降档拒绝需补动作。 |
| 传输和资源 | `mcpHttpBridge.ts:55` 转发异常，`mcpProtocolResources.ts:38,74` 回显资源 URI。另见 `mcpHttpServer.ts:63,69,144,173,180,185`，请求体、地址与会话失败缺下一步，最后一处回显异常。后者为静态追查，未用伪造异常累加样本。 |
| Agent | `laneToolSchema.mts:245,259` 管发布无损校验，`laneToolInputBoundary.mts:154,164,248,261` 管 pi 准备与立即拒绝，`laneTools.mts:192,222,226` 管契约校验、执行抛错和失败结果。`laneRuntimePort.ts:116`、`laneHostDrive.mts:248,430`、`laneHostRecovery.mts:143,232` 分别涉及绑定时拼接异常、门禁和转录、执行与重放，静态追查不重复计数。 |
| 共享核 | `toolInputIssues.ts:203,321,444,475,514` 处理 Zod、pi、准入和投影。`capabilityErrorProjection.ts:118,353`、`laneFailureFromDecision.ts:112,137`、`laneToolContract.ts:132,208` 处理领域决定、正文和 RPC。`laneToolFailureEnvelope.ts:43,91` 读回公开信封，`laneToolNextAction.ts:47,57` 管成功后的提示，`laneErrorCodes.ts:53` 管会话码。后两者不再承担另一套工具失败分类。 |

库指纹不匹配单独走 Node 启动器测试。旧 `mcpInstanceBoot.ts:107,111–112` 拼入两个绝对库根，`mcpNodeLauncher.test.ts:446–447` 要求返回二者。删除库根并改为检查整帧都不含两条路径，继续要求快速失败、无串库、可重启或关闭另一会话。该旧断言与保密目标冲突。它不属于下方进程内矩阵。

## 修复与验收

- MCP SDK、pi 和 Zod 保留原判定。字段名、枚举、范围与近似键由 `toolInputIssues.ts` 生成公开事实，不能再把未知规则字符串当 reason。MCP 适配只负责协议字段、语言和工具名。
- `capabilityErrorProjection.ts` 的语义表同时持有内外助手的措辞和恢复步骤。普通异常进入共享净化。领域拒绝继续使用 `generationFailureWire` 确证，`laneToolContract.ts` 将同一决定写入 pi 的正文和公开信封。审批、撤销和任务提交权不变。
- 先按 38 个符号用 door-map 对照 `b2bb9fbd0` 与 `8ed1cb0e3`。排除 mcpHttpBridge 之外 6 个同名的 failureMessage，入口从 92 个到 100 个。本轮纳入 `projectData` 和 `publicDirectionCandidates` 后共 40 个符号、103 个入口。完整投影、摘要和决定回执都从后者取候选。
- 12 月 17 日复核发现，B6 直连抛出的租约异常只有码，原来只测带动作的 RPC。默认中文和显式英文都可能把用户提示当机器动作。按 reselect_project 恢复缺省指令，保留显式动作。真实模型还曾在查项目后丢掉租约，现将会话和项目匹配步骤一起写入正文。中英文各补两条测试，与原 76 条分开计量。
- 初版 71 条失败样本与两条成功对照先于实现运行。随后加入完整侧栏、资源 URI、超限导入，在 Vitest 的加载阶段从 git show 读基线源码，原 71 条输出与初次回放逐条相同。再根据人工核查把 `Invalid input: expected record, received number` 计入裸校验器文案。两次回放均使用最终相同判据。Agent 按结构生成的小写类型提示受 `laneToolInputBoundary.test.ts:180,192,194` 约束，不算原样转发的异常。
- 复核命令为 `NOMI_TOOL_AUDIT=1 pnpm exec vitest run electron/capabilityCore/mcpSelfHealing.test.ts`。复核基线时在 4863a2a7 只放入该新测试，按 AUDIT 行汇总 exposed 与 actionable。成功对照分别检查合法 MCP 参数与规范结果、合法 Agent 输出。下表仅统计初版回放，真实模型另见设计卡 ★1。

| 同一矩阵 | 修前 | 修后 |
|---|---:|---:|
| 裸泄露样本 / 触发行 | 48 / 30 | 0 / 0 |
| 缺动作样本 / 触发行 | 41 / 23 | 0 / 0 |
| 有可执行动作 | 33/74（44.59%） | 74/74（100%） |
| 成功对照通过 | 2/2 | 2/2 |
| Vitest 通过 | 23/76 | 76/76 |

本次复跑 39 条使用字面 nextAction（含未知工具的 error.data.nextAction），29 条使用 Agent 的 Next 行。其余 6 条中，运行事件、侧栏和操作结果使用 nextActions，资源 URI、HTTP 桥和导入超限在正文给出操作步骤。旧版普通 RPC 字符串在传输时保留原类型，在解码和最终工具结果补动作。测试对每份回包检查公开字段和正文，不把每个命中的敏感字符串都算成独立位置。

## 2026-12-17 完整 CI 回归

设计卡 ★1b 和 `mcpSelfHealing.test.ts` 原先只问模型是否收到动作，漏问原话、确证的领域动作和字段身份能否保留。协调给出的原有测试在 `b2bb9fbd0` 复现 7/23 失败，四个 Agent 文件用纯 Node 回环复现 5/46 失败。下列约束同时成立才算通过。

- 退役工具仍拒绝，`-32602` 和精确消息不变。未知工具的刷新步骤随 SDK 的 data 发出。技能按 URI 无效、未知资源、未找到、版本已变化区分处理，名称经 toolField 检查，URI 和后端异常留在内部。
- `zodFieldDetail` 从归一结果取路径和期望类型，原始 invalid_* 不再导致整段字段消失。`buildToolErrorOutcome` 只把已确证的动作列入 recoveryActions，通用核对指令放在 nextAction。只保留无凭据的版本化回环集合地址。供应商信封解码、检查字段，再按原编码核对，任一项不合格只显示安全正文。
- 审批拒绝是本轮终态，用户反馈逐字交还。公开的 before_tool 拒收原话不追加指令，技术异常继续脱敏。原生路径拒绝从构造时就不接收绝对路径，在 pi 只留下 message 前登记同一份失败。允许读已安装技能、拒绝未授权源码、批准后正常执行共同防止一律拒绝。
- 原 74 个审计样本、2 个成功对照、4 个会话及项目定位用例和 8 个 CI 契约用例全保留。新增 5 个 production-mcp 用例后共 93/93，失败回执的分母仍为 74。此前四个原回归文件 23/23 通过，五出口 golden 未改。

### production-mcp 复核（2026-12-17）

Linux 制品报第 255 行找不到 `kinetic`。在 `8ed1cb0e3` 用走查夹具、制作服务和 SDK 内存传输复现。首批 4 例中 2 例失败，完整数据丢失三个方向标识，卡片从 direction 变成 stage，另一个反例在摘要中读到测试密钥。把投影替换为空对象时草稿预算断言也失败。修后原 4 例及追加的操作参数对照均通过。危险标识对应的候选整项省略，避免把脱敏占位符当作可选方向。其余合法候选照常可选。

用 TypeScript 遍历 Run、事件、产物、卡片、生成操作及报价等类型，对 216 个不同属性名运行 `isSecretFieldName`，另查动态字典和实际构造代码。命中 5 种名称。`authorizationDigest` 和 `authorizationEnvelope` 在门类型上，`safeRunProjection` 不发出。操作 `authorization`、预览和海报的 `token` 继续过滤。裸 `key` 只出现在方向候选及其下游卡片，模型目录的参数描述走独立读面。参数字典、任务元数据和诊断不能获得候选权限。`decidedChoiceKey`、`variantKey`、`budget.authorized` 均不命中。

纯 Node 的 `pnpm run test:agent-runtime` 修后 535/535 通过，零跳过。C58 在下一次模型请求里同时核对已读技能、越界拒绝和未泄露的源码。审批组核对工具未执行、错误形状、转录与下一轮原话。

## 逐条回放清单

基线为 `4863a2a7`。下表按调用样本计，位置按触发的边界或赋值行去重，同一调用在不同边界的回放各计一次。MCP 文件均在 electron/capabilityCore，laneTools 和 laneToolInputBoundary 在 electron/agentLane，laneToolContract 在 electron/shared/agentLane。所有值均来自本地构造的测试数据。只摘录修前序列化输出的一段，完整输出用同一测试文件在基线运行。动作包括 nextAction、Next 行、非空恢复数组或明确的领域操作，污染的指令不计。泄露包括内部路径和密钥。成功对照单列，不进失败分母。

| 触发 | 基线文件与行 | 泄露 | 缺动作 | 实测摘录 |
|---|---|---|---|---|
| SDK missing | `mcpInputValidationDetails.ts:189` | 0 | 0 | `bility_input_invalid\nRejected fields:\n  - scope: required field is missing\n1. Fix the rejected fields and expected values listed above, then retry; do not ` |
| pi missing | `laneToolInputBoundary.mts:248` | 0 | 0 | `ts_invalid): nothing ran. Fix 1 field:\n  - scope: required, but missing.\nNext: Fix the listed fields and call read_script again with the same intent. Fields` |
| execute missing | `laneTools.mts:192` | 0 | 0 | `ts_invalid): nothing ran. Fix 1 field:\n  - scope: required, but missing (expected 'full' ¦ 'selection').\nNext: Fix the listed fields and call read_script ag` |
| SDK enum | `mcpInputValidationDetails.ts:197` | 0 | 0 | `bility_input_invalid\nRejected fields:\n  - scope: value is not allowed (expected: full, selection)\n1. Fix the rejected fields and expected values listed abo` |
| pi enum | `laneToolInputBoundary.mts:248` | 0 | 0 | `ts_invalid): nothing ran. Fix 1 field:\n  - scope: value (received \"all\") is not allowed. Use one of: full, selection.\nNext: Fix the listed fields and call` |
| execute enum | `laneTools.mts:192` | 0 | 0 | `ts_invalid): nothing ran. Fix 1 field:\n  - scope: value (received \"all\") is not allowed. Use one of: full, selection.\nNext: Fix the listed fields and call` |
| SDK type | `mcpInputValidationDetails.ts:247` | 0 | 0 | `bility_input_invalid\nRejected fields:\n  - count: wrong type (expected: number)\n1. Fix the rejected fields and expected values listed above, then retry; do ` |
| pi type | `laneToolInputBoundary.mts:248` | 0 | 0 | `ts_invalid): nothing ran. Fix 1 field:\n  - count: expected number, received object.\nNext: Fix the listed fields and call read_script again with the same int` |
| execute type | `laneTools.mts:192` | 0 | 0 | `ts_invalid): nothing ran. Fix 1 field:\n  - count: expected number, received object.\nNext: Fix the listed fields and call read_script again with the same int` |
| SDK unknown | `mcpInputValidationDetails.ts:221` | 0 | 0 | `bility_input_invalid\nRejected fields:\n  - scpoe: unknown field (expected: scope, count)\n1. Fix the rejected fields and expected values listed above, then r` |
| pi unknown | `laneToolInputBoundary.mts:248` | 0 | 0 | `ts_invalid): nothing ran. Fix 1 field:\n  - scpoe: no such field here; remove it. Fields allowed here: scope, count.\nNext: Fix the listed fields and call rea` |
| execute unknown | `laneTools.mts:192` | 0 | 0 | `ts_invalid): nothing ran. Fix 1 field:\n  - scpoe: no such field here; remove it. Fields allowed here: scope, count.\nNext: Fix the listed fields and call rea` |
| SDK path-key | `mcpInputValidationDetails.ts:221` | 0 | 0 | `bility_input_invalid\nRejected fields:\n  - [redacted]: unknown field (expected: scope, count)\n1. Fix the rejected fields and expected values listed above, t` |
| pi path-key | `laneToolInputBoundary.mts:248` | 1 | 0 | `ts_invalid): nothing ran. Fix 1 field:\n  - /Users/fixture/private.json: no such field here; remove it. Fields allowed here: scope, count.\nNext: Fix the list` |
| execute path-key | `laneTools.mts:192` | 1 | 0 | `ts_invalid): nothing ran. Fix 1 field:\n  - /Users/fixture/private.json: no such field here; remove it. Fields allowed here: scope, count.\nNext: Fix the list` |
| MCP read | `mcpToolErrorResults.ts:290` | 1 | 1 | `{"text":"✗ read /Users/fixture/private.json","outcome":{"kind":"error","tool":"nomi_document_read","errorCode":null,"message":"read /Users/fixture/private.jso` |
| Agent read | `laneTools.mts:222` | 1 | 1 | `{"text":"read /Users/fixture/private.json"}` |
| MCP TypeError | `mcpToolErrorResults.ts:290` | 1 | 1 | `{"text":"✗ TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)","outcome":{"kind":"error","tool":"nomi_document_read","erro` |
| Agent TypeError | `laneTools.mts:222` | 1 | 1 | `{"text":"TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)"}` |
| MCP SyntaxError | `mcpToolErrorResults.ts:290` | 1 | 1 | `{"text":"✗ SyntaxError: C:\\Users\\fixture\\secret","outcome":{"kind":"error","tool":"nomi_document_read","errorCode":null,"message":"SyntaxError: C:\\Users\\` |
| Agent SyntaxError | `laneTools.mts:222` | 1 | 1 | `{"text":"SyntaxError: C:\\Users\\fixture\\secret"}` |
| MCP ENOENT | `mcpToolErrorResults.ts:290` | 1 | 1 | `{"text":"✗ ENOENT /Users/fixture/private.json","outcome":{"kind":"error","tool":"nomi_document_read","errorCode":null,"message":"ENOENT /Users/fixture/private` |
| Agent ENOENT | `laneTools.mts:222` | 1 | 1 | `{"text":"ENOENT /Users/fixture/private.json"}` |
| MCP AJV | `mcpToolErrorResults.ts:290` | 1 | 1 | `{"text":"✗ AJV data/shots/0 must be string","outcome":{"kind":"error","tool":"nomi_document_read","errorCode":null,"message":"AJV data/shots/0 must be string"` |
| Agent AJV | `laneTools.mts:222` | 1 | 1 | `{"text":"AJV data/shots/0 must be string"}` |
| MCP JSON-Schema | `mcpToolErrorResults.ts:290` | 1 | 1 | `{"text":"✗ JSON-Schema validation failed","outcome":{"kind":"error","tool":"nomi_document_read","errorCode":null,"message":"JSON-Schema validation failed","re` |
| Agent JSON-Schema | `laneTools.mts:222` | 1 | 1 | `{"text":"JSON-Schema validation failed"}` |
| MCP Zod | `mcpInputValidationDetails.ts:347` | 0 | 0 | `bility_input_invalid\nRejected fields:\n  - scope: value is not allowed (expected: full, selection)\n1. Fix the rejected fields and expected values listed abo` |
| Agent Zod | `laneTools.mts:222` | 1 | 1 | `\"received\": \"foo\",\n    \"code\": \"invalid_enum_value\",\n    \"options\": [\n      \"full\",\n      \"selection\"\n    ],\n    \"path\": [\n      \"scop` |
| MCP custom | `mcpInputValidationDetails.ts:353` | 1 | 0 | `bility_input_invalid\nRejected fields:\n  - (root): ZodError: Expected string, received object\n1. Fix the rejected fields and expected values listed above, t` |
| Agent custom | `laneTools.mts:222` | 1 | 1 | `code\": \"custom\",\n    \"message\": \"ZodError: Expected string, received object\",\n    \"path\": []\n  }\n]"}` |
| Widget data | `mcpProtocol.ts:273` | 1 | 1 | `[{"type":"text","text":"[Nomi] failed · TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)\nnext cursor 3"}],"structuredCo` |
| Resource URI | `mcpProtocolResources.ts:38` | 1 | 1 | `2602,"message":"未知资源 uri: nomi://unknown/Users/fixture/private.json"}}` |
| Import size | `mcpImportRejectionMessage.ts:18` | 1 | 1 | `"/Users/fixture/private.json：超过这个入口的上限（文件 2KB，上限 1KB）。"` |
| SDK pattern | `mcpInputValidationDetails.ts:247` | 1 | 0 | `bility_input_invalid\nRejected fields:\n  - (root): must match pattern \"^x$\"\n1. Fix the rejected fields and expected values listed above, then retry; do no` |
| SDK internal | `mcpInputValidationDetails.ts:464` | 1 | 1 | `pe","count"],"issues":[{"field":"scope","reason":"required"},{"field":"count","reason":"required"}]},"message":"参数不符合 demo 的契约 —— data must have required prop` |
| SDK compile | `mcpInputValidationDetails.ts:456` | 1 | 1 | `符合 demo 的契约 —— 无效工具 schema：type must be JSONType or JSONType[]: invalid_type"}` |
| SDK deep | `mcpInputValidationDetails.ts:197` | 0 | 0 | `bility_input_invalid\nRejected fields:\n  - rows.0.scope: value is not allowed (expected: full, selection)\n1. Fix the rejected fields and expected values lis` |
| Agent received | `laneTools.mts:192` | 1 | 0 | `ts_invalid): nothing ran. Fix 1 field:\n  - scope: value (received \"C:\\\\Users\\\\fixture\\\\secret\") is not allowed. Use one of: full, selection.\nNext: F` |
| Agent secret | `laneToolInputBoundary.mts:248` | 1 | 0 | `ts_invalid): nothing ran. Fix 1 field:\n  - scope: value (received \"sk-1234567890abcdef\") is not allowed. Use one of: full, selection.\nNext: Fix the listed` |
| RPC string | `mcpRpcError.ts:81` | 1 | 1 | `{"message":"TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)"}` |
| MCP details | `mcpInputValidationDetails.ts:308` | 1 | 0 | `bility_input_invalid\nRejected fields:\n  - shots.0.mode: invalid_enum_value (expected: AJV data/shots/0 must be string)\n1. Fix the rejected fields and expec` |
| MCP nested | `mcpToolErrorResults.ts:341` | 1 | 0 | `hanged.\ndiagnostic move_overlap\nstack=TypeError: bad state at [redacted] issues=[{\"field\":\"shots.0.mode\",\"reason\":\"invalid_enum_value\",\"expected\":` |
| MCP envelope | `mcpProtocol.ts:195` | 1 | 0 | `bility_input_invalid\nRejected fields:\n  - params.arguments: Invalid input: expected record, received number\n1. Fix the rejected fields and expected values ` |
| MCP tool name | `mcpProtocol.ts:298` | 1 | 1 | `"error":{"code":-32602,"message":"未知工具: /Users/fixture/private.json"}}` |
| HTTP bridge | `mcpHttpBridge.ts:55` | 1 | 1 | `r":{"code":-32000,"message":"Nomi 返回了错误：TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2) / Nomi returned an error."}}` |
| MCP auth | `mcpProtocol.ts:175` | 1 | 1 | `id":1,"error":{"code":-32603,"message":"TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)"}}` |
| MCP dispatch | `mcpProtocol.ts:323` | 1 | 1 | `t":{"content":[{"type":"text","text":"✗ TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)"}],"structuredContent":{"nomiOu` |
| RPC typed | `mcpRpcError.ts:56` | 1 | 1 | `{"message":"TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)","code":"capability_input_invalid","nextAction":"AJV data/s` |
| RPC native | `mcpRpcError.ts:53` | 1 | 1 | `"TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)"` |
| RPC decode | `mcpRpcError.ts:79` | 1 | 1 | `","name":"RpcTransportError","message":"TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)"}` |
| RPC roundtrip | `mcpRpcError.ts:79` | 1 | 0 | `bility_input_invalid\nRejected fields:\n  - shots.0.mode: invalid_enum_value (expected: AJV data/shots/0 must be string)\n1. Fix the rejected fields and expec` |
| Agent prepare | `laneToolInputBoundary.mts:154` | 1 | 1 | `{"message":"TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)"}` |
| Agent before | `laneToolInputBoundary.mts:261` | 1 | 1 | `{"message":"SyntaxError: C:\\Users\\fixture\\secret"}` |
| Agent before detail | `laneToolInputBoundary.mts:164` | 1 | 0 | `ad_script\" (capability_input_invalid): AJV data/shots/0 must be string\nNext: Fix the rejected fields listed above and call the tool again with the same inte` |
| Agent decision | `laneToolContract.ts:132` | 1 | 1 | ` (capability_execution_failed). <path> (invalid_enum_value): TypeError: bad state at <path> at Object.run (worker.ts:4:2)\n  - <path>: is invalid. invalid_enu` |
| Agent RPC | `laneToolContract.ts:208` | 1 | 1 | ` (capability_execution_failed). <path> (invalid_enum_value): TypeError: bad state at <path> at Object.run (worker.ts:4:2)","nextAction":"AJV data/shots/0 must` |
| Agent invalid result | `laneTools.mts:226` | 1 | 1 | `{"text":"TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)\nNext: AJV data/shots/0 must be string","failure":{"code":"too` |
| Operation error | `mcpOperationResult.ts:105` | 1 | 0 | `{"text":"failed\nTypeError: bad state at ~\n    at Object.run (worker.ts:4:2)\nNext · review_in_nomi","outcome":{"status":"failed","error":{"message":"TypeErr` |
| Run event | `mcpToolResultsRunRead.ts:253` | 1 | 1 | `{"text":"[Nomi] failed · TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)\nnext cursor 0","outcome":{"kind":"run_events"` |
| Local decline | `mcpElicitation.ts:120` | 0 | 1 | `n":"edit","applied":false,"denied":true,"reason":"declined"}}}` |
| Trust unavailable | `mcpTrustDowngrade.ts:40` | 0 | 1 | `{"content":[{"type":"text","text":"Not applied: neither your AI client nor an open Nomi window could ask you to confirm this spending change."}],"isError":tru` |
| Trust unpriced | `mcpTrustDowngrade.ts:40` | 0 | 0 | `{"content":[{"type":"text","text":"Not applied: Nomi cannot state an exact ceiling for this run yet, so it will not ask you to approve one. Seal the shot plan` |
| Spend declined | `mcpGateConfirmation.ts:267` | 0 | 0 | `Outcome":{"denied":true,"applied":false,"reason":"declined","nextAction":"stop"}}}` |
| Spend timeout | `mcpGateConfirmation.ts:267` | 0 | 0 | `Outcome":{"denied":true,"applied":false,"reason":"timeout","nextAction":"ask_user"}}}` |
| Permission | `mcpToolErrorResults.ts:297` | 0 | 0 | `ce in Nomi."],"nextActions":["in_nomi"],"nextAction":"nomi://settings/automation","capability":"gate_decide"}}` |
| Lane permission | `laneTools.mts:226` | 0 | 0 | `{"text":"User approval required.\nNext: Wait for the user.","failure":{"code":"human_approval_required"}}` |
| Canonical | `mcpCanonicalToolResult.ts:27` | 0 | 0 | `he result before repeating the action"],"nextAction":"Read the target to verify the result before repeating the action"}}` |
| MCP confirmation_required | `mcpToolErrorResults.ts:290` | 0 | 1 | `{"text":"✗ Blocked","outcome":{"kind":"error","tool":"nomi_document_read","errorCode":null,"message":"Blocked","recoveryActions":[]}}` |
| Agent confirmation_required | `laneTools.mts:222` | 1 | 1 | `{"text":"TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)"}` |
| MCP gate_denied | `mcpToolErrorResults.ts:290` | 0 | 1 | `{"text":"✗ Blocked","outcome":{"kind":"error","tool":"nomi_document_read","errorCode":null,"message":"Blocked","recoveryActions":[]}}` |
| Agent gate_denied | `laneTools.mts:222` | 1 | 1 | `{"text":"TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)"}` |
| MCP spend_blocked | `mcpToolErrorResults.ts:290` | 0 | 1 | `{"text":"✗ Blocked","outcome":{"kind":"error","tool":"nomi_document_read","errorCode":null,"message":"Blocked","recoveryActions":[]}}` |
| Agent spend_blocked | `laneTools.mts:222` | 1 | 1 | `{"text":"TypeError: bad state at /Users/fixture/private.json\n    at Object.run (worker.ts:4:2)"}` |

## 2026-12-25 · 近似键能否让下一次调用成功

在 `60ff1b515c` 上，外部 `nomi_read(target=timeline_picture)` 和应用内 `preview_timeline` 都把 `frame: 1` 指向 `endFrame`，照做又缺 `startFrame`。原有验收漏掉了建议本身有歧义的情况，`laneToolInputBoundary.test.ts` 甚至要求把 `video` 猜成文生视频。

下表按修后行号列出 `git grep -n closestKey electron src` 的全部直接调用，包含别名 `nearestKeyOf`。同一组输入在修前、修后分别运行。

| 调用点 | 修前 | 修后 |
|---|---|---|
| `electron/shared/agentLane/toolInputIssues.ts:158` 未知字段 | `frame` 建议 `endFrame` | 同层列出两端，省略 `nearest` |
| `electron/shared/agentLane/toolInputIssues.ts:227` Zod 枚举 | `video` 建议 `text_to_video` | 保留可选值，省略建议 |
| `electron/shared/agentLane/toolInputIssues.ts:375` pi 枚举或常量 | 同一输入选最短项 | 多项匹配时只列合法值 |
| `electron/shared/agentLane/toolInputIssues.ts:383` pi 联合类型 | 同一输入选最短项 | 保留各分支的可选值，省略建议 |
| `electron/shared/agentLane/toolInputIssues.ts:569` MCP JSON Schema 枚举或常量 | 同一输入选最短项 | 公开字段保留可选值，省略建议 |
| `electron/capabilityCore/executionContract.ts:245` 参数准入 | `parameters.frame` 拒收时带 `closestKey=endFrame` | 仍拒收并给 `allowedKeys`，保留原有 `useField` 优先级 |
| `electron/shared/agentCapabilities/modelHandle.ts:246` 模型名 | 输入 `film` 时依次补入 `film-fast` 和 `film-ultra` 两个完整名字 | 停止补选，保留此前按 ID、日期或同系列选出的名字 |

在 `closestKey` 删除按长度选键的逻辑。折叠用于比较，原始字符串用于判重，因为合法键可能只差分隔符。多项匹配立即停止，只有零匹配才进入编辑距离档。这样既保留唯一修正，也让字段、枚举和模型名遵守同一规则。[回归合同](../../fixes/2026-12-25-ambiguous-tool-key.root-cause.json)记录了对照组和复查日期。

在隔离的 Electron 项目中用真实 MP4 复核中英文两轨。外部走 MCP stdio，应用内由本机脚本模型驱动。两端第一次都列出合法字段，第二次用 `{startFrame: 1, endFrame: 2}` 取回 `shot-1` 第 1 帧，判定均为 `usable`，JPEG 逐字节一致。
