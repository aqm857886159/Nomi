# MCP 与内置助手的工具失败恢复

并行线 #3 · 长跑 / 可打断（涉及导入拒绝回执，未改任务执行）· #1924 的 7776782270、7777867542 · [方向检查](../engineering/direction-checks/2026-12-16-mcp-self-healing-errors.md)

## ★0 先查别人

- [Anthropic《Writing Effective Tools for Agents》](https://www.anthropic.com/engineering/writing-tools-for-agents)最贴近这次目标。它把具体改法与真实代理的任务评测连起来。确认保留字段、合法值和近似键，改用下一次调用和最终结果分别计分。
- [MCP Tools 错误规范](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#error-handling)区分协议错误和工具失败。确认未知工具走 JSON-RPC，工具入参或业务失败返回 `isError: true` 和模型可读的 `content`，结构化动作留在 `nomiOutcome`。
- [Vercel AI SDK](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling#tool-call-repair)把失败反馈给下一步。确认让模型修正参数，禁止传输层擅自重发。对照 [SDK 发布记录](https://github.com/modelcontextprotocol/typescript-sdk/releases) 和 [接入决定](2026-10-05-mcp-official-sdk.md)，本机 / npm 为 MCP server 2.3.0 / 2.5.0、pi-agent-core 1.10.0 / 1.10.0、Zod 3.25.76 / 4.6.7。复用 SDK 校验，删重复遍历。升级不能替 Nomi 判断项目授权、动态目录和确认结果。
- 仓内依据为 `electron/shared/agentLane/toolInputIssues.ts`、`electron/shared/agentCapabilities/capabilityErrorProjection.ts`、`electron/shared/agentLane/laneToolContract.ts`、`electron/capabilityCore/mcpToolErrorResults.ts` 和 [diagnostics.generation-error-copy.json](../engineering/concept-owners/diagnostics.generation-error-copy.json)。B6 直连缺少显式动作时，用户提示占了机器指令的位置。恢复两者的独立职责。

出口：不涉及：沿用原有校验、会话有效期和授权条件。修正被拒字段即可再调，租约过期重选项目并新开会话，拒绝后等用户新指令。

## ★1 用户怎么用

创作者让助手列项目、读指定项目文稿或在连接过期后再读画布。选择目标 → 调用工具 → 收到失败 → 修字段或取回当前项目及新租约 → 重调 → 核对实际内容。只读夹具不触发创作或生成。只凭模型自述或拿到租约都不能证明读到了目标。

**量具与样本** 2026-12-17，工作树外 `real-model-self-heal-eval.mjs` 用 Codex CLI 0.177.4 的 `gpt-6.3-astra`（low）分别连接 `684856c82` 和本线修复版。每题独立进程，同一英文提示、同一首调、最多五次调用。Node SDK stdio 只公开 `nomi_read`、`nomi_document_read`、`nomi_session_open`，沿用真实目录、校验和错误投影。临时项目 Harbor Cut 使用真实文稿读取和到期租约，句柄以固定别名隔离随机值。未知 ID 由夹具在验证租约后送文稿仓库读出 `project_not_found`，未走完整桌面分派。逐条对照 Codex 的工具完成事件和服务端回包，首调错参、错误类型和时序都要匹配。

**工具写对率** 衡量收到报错后的下一次调用，目标 6/6。缺 `target`、枚举 `projectz`、拼错 `targte`、`page` 传字符串必须直接读对项目列表。未知项目须取回正确 ID，租约过期须打开对应会话。后两项另列直接读到原目标的严格口径。**回合成功率** 以五次内读到列表、文稿首句或节点标题为准，目标 6/6。仅返回新会话不算完成。

| 同题对照 | 首调按指定原因失败 | 工具写对率（含必要前置调用） | 紧接着完成原调用 | 回合成功率 | 总调用 |
|---|---|---|---|---|---|
| 改前 `684856c82` | 6/6 | 6/6（100%） | 4/6（66.67%） | 6/6（100%） | 14 |
| 改后全量复测 | 6/6 | 6/6（100%） | 4/6（66.67%） | 6/6（100%） | 14 |

两组四种错参均在第二次调用修正。另两题分别先列项目、开新会话，再用正确的 `projectId` 和有效 `leaseHandle` 读取，均在第三次调用成功。两项主指标差值均为 0 个百分点。

**中间结果** 第一版修复实测下一步 5/6（83.33%）、直接完成 4/6、最终 6/6，共 16 次调用。过期后先查列表，文稿重调漏掉 `leaseHandle`。因此在可读正文写明新开会话、核对项目和使用有效句柄的步骤。每类每版各一次，样本仅代表这组受控错参，不能推断生产提升。护栏用 `NOMI_TOOL_AUDIT=1` 审计 74 份失败回执，要求裸泄露和缺动作均为 0/74，成功对照 2/2。

**★1b** MCP 的 `content` 和 `recoveryActions` 随 zh-CN / en 显示重选项目和开会话的步骤，`nextAction` 指导助手开新会话。pi 错误回执保留 Next 和字段。无新增通知、任务卡或撤销入口。证据见 `mcpSelfHealing.test.ts`。

**★1c** 旧项目、设置、模型、入口和数据格式均不变。旧 RPC 字符串仍能读，结构化动作保留。升级和回退均无迁移。证据见 `mcpRpcError.test.ts`。

## ★2 谁说了算

SDK / pi 判定入参，toolInputIssues 归一，generationFailureWire 确证公开码，capabilityErrorProjection 给出安全建议，MCP 与 lane 只投影各自的回执。项目权限仍由会话服务判定，超时以原任务最终结果为准。涉及错误文案、lane 失败、确认拒绝、实例转发、被动发现五个概念。入口与消费者见[根因合同](../fixes/2026-12-16-mcp-self-healing-errors.root-cause.json)和 `node scripts/door-map.mjs buildToolErrorOutcome readDiscovery toolFailureAdvice`。

## ★3 源头无错与单源演进

沿用 [11 月入参合同](../fixes/2026-11-29-mcp-capability-input-invalid-details.root-cause.json)。保留可修字段，删除第二套遍历及原异常直出。工具、RPC 共用一次动作选择，可信显式动作优先，缺省动作按已确认的恢复类别生成。协议文件只交给 SDK 发出。用 `check:self-written`、`check:concept-owners` 和 B6 验证。

## ★4 全状态

空入参指出必填项，加载等原请求，成功保留数据，失败列修法，部分成功核对已有结果，取消中等待终态，过期重新开会话，能力不可用时重连并刷新目录。中英文同一决定。长输入只展示前 6 条、字段段落最多 600 字符。证据见 `mcpInputValidationDetails.ts` 与工具回执测试。

## ★5 中途表

每格均为只读请求，不发生成。已收到的回执在原客户端，断开前未收到的结果保持未知。

| 状态 | 停止 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 在途 | 请求取消，查原结果 | 连接关闭，中止在途 | 重连后重读 | 重建会话再读 | 按请求号分开收 |
| 已返回 | 留原回执 | 不追加动作 | 不重放 | 重新读取现状 | 新请求单独校验 |
| 已拒绝或过期 | 停在提示 | 无挂起授权 | 重连核对状态 | 重新选择项目 | 拒绝仍有效 |

证据为 `mcpProtocol.ts` 的请求取消和 `mcpRpcError.test.ts` 的回执，窗口行为仅作设计约定。

## ★6 外部数据与失败

[MCP](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) 收到错参时只给受限字段事实。pi 的准备、执行异常和 RPC 嵌套诊断均经脱敏。资源 URI 不回显，未知异常先核对状态，不能推断为密钥问题。证据见 `mcpSelfHealing.test.ts`。

## ★7 性能

不适用。无新增交互、模型请求或轮询。失败信息受字段数、深度及字数上限约束，见 `mcpToolErrorResults.ts`。

## ★8 真实条件

macOS 纯 Node，真实 Codex 客户端经 stdio 读取临时项目，中英文回执由 Vitest 验证。Windows、英文界面、最小窗口、真规模、干净安装、真实付费和键盘全程均为 unverified。拍板图不适用，未改界面。

## ★9 验收与回滚

独立验收报告待协调线复核。按 B6 原流程开会话、推进到过期时间、直连读画布。修前第 337 行收到中文提示，修后存在开新会话动作，读端零调用，原断言 2/2 通过。⑩⑪⑫ 无意图路由、模型菜单、点击变更。回退时先 revert 本次补齐提交，再 revert `8b65c48bf`，保留主线合并，无数据变更。

| 反例或对照 | 自验结果 | 证据 |
|---|---|---|
| 裸租约异常、带动作的 RPC、两种语言 | 恢复同一项目，保留明确动作和本地化提示，四组测试共 161 条通过 | B6、mcpSelfHealing、mcpRpcError |
| 参数、嵌套异常、拒绝、超时 | 74/74 有指引，0/74 泄露路径或原始校验栈，未决不重发 | NOMI_TOOL_AUDIT 与 lane 测试 |
| 一律拒绝或伪造空画布 | 成功数据原样返回，过期不能得到空画布 | 两条成功对照、B6 |
| 协议层再写错误组装 | 相对 `684856c82`，mcpProtocol 净减 2 行，mcpProtocolResources 净增 0 行 | git diff --numstat、check:self-written、check:filesize |
