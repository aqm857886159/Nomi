# `@modelcontextprotocol/server` 参考实现逐层对照

> 📎 R5.4（原 R29）第二份必交物 · 对照日期 2026-12-17 · 上游版本 `@modelcontextprotocol/server@2.3.0`（配套 `@modelcontextprotocol/node@2.1.1`、`@modelcontextprotocol/client@2.3.0`）
> **参考实现**：MCP 官方 TypeScript SDK v2（`McpServer` / `Server` / `StdioServerTransport` / `NodeStreamableHTTPServerTransport` / `createMcpHandler` / `serveStdio` / `fromJsonSchema` / `localhostHostValidation` / `localhostOriginValidation`），出处 `node_modules/@modelcontextprotocol/{server,node,client}/dist/` 与 <https://ts.sdk.modelcontextprotocol.io/v2/>（及 <https://github.com/modelcontextprotocol/typescript-sdk>）
> **四列表在**：[2026-10-05-mcp-official-sdk.md](../plan/2026-10-05-mcp-official-sdk.md)（两张表分工见 `docs/engineering-rules.md` R5.4（原 R29））
> **登记**：`docs/engineering/framework-boundaries.json` → `frameworks[id="mcp-server"].referenceConformance`

> **目录说明**：仓库内不存在 `electron/mcp/` 目录，Nomi 的 MCP 服务端实现位于 `electron/capabilityCore/mcp*.ts`、`electron/shared/mcp*.ts`、`electron/shared/agentCapabilities/mcpTransportNames.ts`、`src/desktop/mcpBridgeTypes.ts` 及 `src/ui/onboarding/`。文件名中的 `2026-12-12` 为登记欠账时约定的落盘路径（`framework-boundaries.json`），本次深度逐层核对日期为 `2026-12-17`。

## 为什么要这张表

四列表按我们自己列的能力清单走，只覆盖已经想到的那些。这张表把参考实现**完整拆开逐层摆在旁边**，照的是另一格：**压根没想到还有这一层**——没人会给自己不知道存在的东西列一行。

**目标不是一致。** 桌面本地优先、逐镜花钱确认由主进程签收据、画布/分镜/时间轴租约、被动发现不冷启动 Nomi，这些领域约束本来就要求我们不同。目标是**每一处不同都是看过它的做法之后有理由地不同**。

## 一屏摘要（本次核对结论）

1. **已接入的 SDK 主干扎实**：协议握手、版本协商（钉在 2025 家族）、JSON-RPC 路由、请求 id 关联、`AbortSignal` 取消、断连中止、stdio 分帧、AJV `fromJsonSchema` 校验、`StdioServerTransport`、`NodeStreamableHTTPServerTransport`、DNS 重绑定校验（`localhostHostValidation` / `localhostOriginValidation`）、`elicitation`（form + url 模式）均已由官方 SDK 承接。
2. **版本事实修正（2.3.0 vs 2.5.0）**：本仓实装 `@modelcontextprotocol/server@2.3.0` **已经自带** `2026-07-28` 无状态架构（`createMcpHandler`、`PerRequestHTTPServerTransport`、`serveStdio`、`inputRequired`、`server/discover`、`subscriptions/listen`、`requestStateCodec`）；Nomi 是**有意**把协商范围显式限定在 2025 家族（`electron/capabilityCore/mcpProtocol.ts:91-92,220`），等待审批改造完成再放开。SEP-2640 Skills 则是 **2.4.0** 引入、自定义 `logger` / OTel / `outputSchema` 自动文本序列化等属于 **2.5.0** 增量。
3. **检出 12 类真实「没想到」缺口**（均已绑定后续阶段前置门，见文末清单），其中高优先 5 条：
   - **G1 通用片段去除了生产必需的身份凭证**：`src/ui/onboarding/mcpGenericSnippet.ts:17-22` 剥掉 `NOMI_MCP_CLIENT` / `_PROOF` 并注释假定未签名连接可当 `external` 走完接入，但生产传输入口 `electron/capabilityCore/mcpNodeLauncher.ts:43-48` 与 `electron/capabilityCore/mcpProtocol.ts:168-177` 对无身份请求直接 fail-closed 回 `-32001`。
   - **G2 转发口校验跳过真实可执行文件启动**：`electron/capabilityCore/mcpVerify.ts:80-90` 识别到转发口后直接转调 `verifyHttpEntry`，跳过了命令行存在性与真实 `StdioClientTransport` 握手检查（`mcpVerify.ts:101-162`）。
   - **G3 目录变更通知与实际目录快照脱节**：`electron/productionRun/productionPlaybooks.ts:66-75` 注册 playbook 后发 `emitMcpToolCatalogChanged()`，但 `electron/capabilityCore/mcpToolCatalog.ts:292-295,401-425` 在模块加载期已将 `MCP_TOOL_SNAPSHOT` 与 `listProductionPlaybookNames()` 枚举冻结，重查 `tools/list` 拿不到新注册项。
   - **G4 HTTP 转发桥未消费单次请求 SSE 流中断回调**：`mcpHttpBridge.ts:149-186` 只在 `upstream.send()` 抛出时恢复，未接 `@modelcontextprotocol/client` 的 `onRequestStreamEnd`（`node_modules/@modelcontextprotocol/client/dist/index.d.cts:3608-3614`），POST 受理后 SSE 中途断流会导致下游宿主持久等待。
   - **G5 取消信号到达 RPC 边界后未透传给通用领域派发**：`electron/capabilityCore/rpcServer.ts:172-176` 已建 `requestController` 并透传给确认卡与画布读（`rpcServer.ts:238,276,284`），但通用 `dispatchAndEnrich` 调用（`rpcServer.ts:395-419`）未传入 `signal`。

## 参考实现逐层对照

> 判定三档：`一致` / `有意不同(领域约束理由)` / `没想到`。
> 九层中裁剪 `转录渲染`（理由见「裁剪说明」），保留八层：`工具` / `会话` / `上下文` / `模型与花费` / `控制流` / `扩展 API` / `观测与测试` / `安全`。

### 工具

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| 高层 `McpServer.registerTool` 静态注册工具，或低层 `Server.setRequestHandler('tools/list' \| 'tools/call')`（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:2542-2543,3374-3395`） | 走低层 `Server.setRequestHandler('tools/list' \| 'tools/call')`（`electron/capabilityCore/mcpProtocol.ts:330-331`）；并在传输入口 `guardMcpTransport` 先跑 `tolerateToolArguments` 还原模型二次序列化的 JSON 文本（`electron/capabilityCore/mcpProtocol.ts:151-159,192-199`） | 有意不同(领域约束：按 App 语言实时生成工具标题，付费审批须收口于唯一 `tools/call` 入口，且参数容忍钩子必须在 SDK schema 校验前运行，见 `docs/plan/2026-10-05-mcp-official-sdk.md:38-43`) | — |
| `fromJsonSchema` + 内置 AJV 校验 `tools/call` 入参（`node_modules/@modelcontextprotocol/server/dist/index.d.cts:807`，`node_modules/@modelcontextprotocol/server/dist/index.cjs:1786-1788`，`node_modules/@modelcontextprotocol/server/dist/ajvProvider-ZaoO9afR.cjs:7436-7476`） | 使用 SDK `specTypeSchemas.CallToolRequest` 校验信封，`fromJsonSchema` 编译并 WeakMap 缓存工具参数校验器（`electron/capabilityCore/mcpInputValidationDetails.ts:112-140`）；Zod→对外 JSON Schema 扁平超集投影留用 `mcpTransportSchemaFromZod.ts` 以保字节稳定（`electron/capabilityCore/mcpTransportSchemaFromZod.ts:29-38,136`） | 一致（校验引擎交 SDK；对外扁平投影属多态工具领域约束） | — |
| `registerTool` 支持声明 `outputSchema`，`tools/list` 原样广播，成功调用时校验 `structuredContent` 并由 `projectCallToolResult` 做 SEP-2106 投影（`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1774,1822-1829`，`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:3100-3114`） | 内部用 Zod 解析并构造 `structuredContent`（`electron/capabilityCore/mcpCanonicalToolResult.ts:21-31`、`electron/capabilityCore/mcpCapabilityProjection.ts:323-350`），但 `projectToolsList` 未输出 `outputSchema`，`callTool` 传入 `server.projectCallToolResult(publicToolReply(result), undefined)`（`electron/capabilityCore/mcpProtocol.ts:120-137,321`） | 没想到（客户端 SDK 无法启用基于 `outputSchema` 的响应校验：`node_modules/@modelcontextprotocol/client/dist/index.cjs:3883-3887,4278-4288`） | **G7：对外发布稳定工具输出契约 / 升级 SDK 2.5.0 前** |
| 工具注解支持四颗提示 `readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint`（`node_modules/@modelcontextprotocol/server/dist/src-BhnGYybN.cjs:1164-1167`） | 投影了 `readOnlyHint`、`destructiveHint`、`openWorldHint`（`electron/shared/agentCapabilities/modelFacingTools.ts:222-230`、`electron/capabilityCore/mcpToolCatalog.ts:159,257-259`、`electron/capabilityCore/mcpProtocol.ts:124-136`） | 一致（核心读写/破坏性语义已齐） | — |
| 工具注解中的 `idempotentHint` 可标明只读之外的幂等操作（`node_modules/@modelcontextprotocol/server/dist/src-BhnGYybN.cjs:1166`） | `McpEffectAnnotations` 联合类型未包含 `idempotentHint`（`electron/shared/agentCapabilities/modelFacingTools.ts:222-230`） | 没想到（当前仅凭 `readOnlyHint` 与 bridge 正则表判重发，未向外部宿主表达幂等写） | **G12：允许宿主依据工具注解做安全重试前** |
| `RegisteredTool.enable/disable/update/remove` 动态更新目录并自动触发 `notifications/tools/list_changed`（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:3572-3589`，`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:2145-2150`） | `registerProductionPlaybook` 调用 `emitMcpToolCatalogChanged()` 触发 `server.sendToolListChanged()`（`electron/productionRun/productionPlaybooks.ts:66-75`、`electron/capabilityCore/mcpProtocol.ts:231-233`），但 `MCP_TOOL_SNAPSHOT` 在模块加载期即冻结 `listProductionPlaybookNames()`（`electron/capabilityCore/mcpToolCatalog.ts:292-295,401-425`） | 没想到（通知发出了但 `tools/list` 仍回冻结快照；单测仅测了通知到达未测 enum 更新：`electron/capabilityCore/mcpProtocol.test.ts:77-94`） | **G3：开放运行时动态注册 playbook / 能力适配器前** |

### 会话

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `NodeStreamableHTTPServerTransport` 通过 `sessionIdGenerator` 维护有状态 `Mcp-Session-Id` 与 `onsessioninitialized` 注册（`node_modules/@modelcontextprotocol/server/dist/index.d.cts:501-509`，`node_modules/@modelcontextprotocol/server/dist/index.cjs:754-756`） | 每次已验身份的 `initialize` 分配 UUID 会话并建独立 `createNomiMcpServer`，绑定会话上限 32（优先驱逐非在途探针与最久空闲会话）（`electron/capabilityCore/mcpHttpServer.ts:91-137`） | 一致 | — |
| 2.3.0 同时提供无状态每请求工厂 `createMcpHandler`（GET/DELETE 默认 405，见 `node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:3930-3949`）与有状态 `NodeStreamableHTTPServerTransport`（`node_modules/@modelcontextprotocol/node/dist/index.d.cts:78-98`） | 刻意选用有状态的 `NodeStreamableHTTPServerTransport` 而非无状态 `createMcpHandler`（`electron/capabilityCore/mcpHttpServer.ts:16,121-128`） | 有意不同(领域约束：付费授权、画布方案信任 `mcpPlanTrust`、挑战去重与断连中止均按连接会话存亡，见 `docs/plan/2026-10-05-mcp-official-sdk.md:90`) | — |
| `NodeStreamableHTTPServerTransport` 处理独立 GET SSE 流、POST（SSE/JSON）与 `DELETE` 终止清理（`node_modules/@modelcontextprotocol/server/dist/index.cjs:533-549,783,861-871,914-920`） | 已建立会话后委托 `session.transport.handleRequest(req, res, body)`；`DELETE` 触发 SDK `transport.close()` → `nomi.onClose` 删 `sessions` 表项（`electron/capabilityCore/mcpHttpServer.ts:129-130,167-170`） | 一致 | — |
| `WebStandardStreamableHTTPServerTransportOptions.eventStore` 支持 `Last-Event-ID` 断流事件重放（`node_modules/@modelcontextprotocol/server/dist/index.d.cts:468-489,531`，`node_modules/@modelcontextprotocol/server/dist/index.cjs:542-545,944-960`） | 未配置 `eventStore`（`electron/capabilityCore/mcpHttpServer.ts:121-128`） | 没想到（2025 有状态 HTTP 下断线重连无法从 `Last-Event-ID` 续收事件） | **G12：承诺 HTTP 断流可恢复重放前** |
| `StreamableHTTPClientTransport` 暴露 `onRequestStreamEnd` 处理 POST 已被受理但 SSE 响应流意外结束（`node_modules/@modelcontextprotocol/client/dist/index.d.cts:3608-3614`，`node_modules/@modelcontextprotocol/client/dist/index.cjs:5620-5668,5803-5810`） | `bridgeStdioToHttp` 仅在 `await upstream.send(message)` 抛错分支做恢复，`send` 一旦 resolve 后 SSE 断流无兜底收口（`electron/capabilityCore/mcpHttpBridge.ts:149-186,215-218`） | 没想到（长调用 POST 受理后若 SSE 断流，Claude Desktop 等 stdio 宿主将干等到自身超时） | **G4：第 3/4 段转发口承载长耗时或断连恢复前** |
| `Server` 在完成 `notifications/initialized` 后触发 `oninitialized`（`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1035-1055`） | `mcpHttpServer.ts` 在 `transport.handleRequest` **之前**调用 `options.onClientConnected?.(...)`（`electron/capabilityCore/mcpHttpServer.ts:131-134`，接入 `mcpHttpDesktop.ts:33` → `mcpUsageRegistry.ts:57-63`） | 没想到（若后续 `handleRequest` 因 406/415/400 被 SDK 拒绝，账本仍已记为「已连接并刷新 lastSeenAt」） | **G6：第 4 段「AI 助手连接」状态展示正式收口前** |
| 会话驱逐 / 准入顺序：请求先经协议媒体协商与 JSON-RPC 校验再落会话，驱逐保护所有在途请求 | `mcpHttpServer.ts:111-134` 在 `transport.handleRequest`（406/415 校验，见 `index.cjs:706-716`）之前先执行 `evictIfFull()`；且 `inFlightCount()` 只计 `tools/call` 不计 `resources/read` / `prompts/get`（`electron/capabilityCore/mcpProtocol.ts:236,318-326,353`、`mcpProtocolResources.ts:55-118`） | 没想到（406 失败请求可能先挤掉合法空闲会话；进行中的资源读取可能被误驱逐） | **G9：生产 HTTP 高并发与会话生命周期加固前** |

### 上下文

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `ServerOptions.instructions` 在 `initialize` 中下发服务器工作流指引（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:2839`，`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1045,1352`） | `buildMcpInstructions(locale())` 按中英文返回使用指南与技能库引导，在构造 `Server` 时传入 `instructions`（`electron/capabilityCore/mcpProtocol.ts:96-106,219`） | 一致 | — |
| `ServerContext` 传递 `mcpReq.id`、`mcpReq._meta`、`mcpReq.signal` 等每请求上下文（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:2113-2206`） | 在 `callTool` / `resources/read` / `prompts/get` 读取 `ctx.mcpReq` 并通过 `MCP_REQUEST_SIGNAL` 随调用下传（`electron/capabilityCore/mcpProtocol.ts:54-66,307-320`、`electron/capabilityCore/mcpProtocolResources.ts:55-58,85-88`） | 一致 | — |
| 静态资源 + `ResourceTemplate`（`resources/templates/list` + `resources/read`）与带参数 `Prompt`（`prompts/list` + `prompts/get`）（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:3336-3343,3422-3448`） | 注册了 `ui://`、`skill://` 与 `nomi://project/.../artifact/...` 两类资源模板，以及带 `packageVersion` / `contentHash` 校验的技能 prompts（`electron/capabilityCore/mcpProtocol.ts:332-342`、`electron/capabilityCore/mcpProtocolResources.ts:42-118`、`electron/capabilityCore/mcpSkillResources.ts:14-50`） | 一致 | — |
| `roots/list` 向客户端询问工作区根目录（`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1570-1572`） | 不采纳客户端 `roots`；由 Nomi 本地项目库与 `nomi_session_open` 签发带 `leaseHandle` 的项目会话租约（`electron/capabilityCore/mcpProjectSessionTool.ts:4-29`、`electron/capabilityCore/rpcServer.ts:298-326`） | 有意不同(领域约束：本地项目库目录与写权限由 Nomi 租约权威裁决，客户端声明的 roots 不能授权写项目盘) | — |
| `resources/subscribe`、`unsubscribe` 与 `sendResourceUpdated` 推送单资源变更（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:752-754,3217`） | 未实现 `resources/subscribe`；制作 Run 进度通过 `nomi_read(target="run_events", waitMs, afterCursor)` 长轮询游标观察（`electron/capabilityCore/mcpToolCatalog.ts:95-97,149-156`） | 有意不同(领域约束：Run 事件持久化在项目事件日志，游标长轮询支持断连恢复且兼容不支持资源订阅的宿主) | — |
| `capabilities.resources.listChanged` / `prompts.listChanged` 与 `sendResourceListChanged` / `sendPromptListChanged`（`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1599-1607,1881,1937`） | 仅对 `tools` 声明并推送 `listChanged: true`；`resources: {}`、`prompts: {}` 未声明 `listChanged` 且无技能变更推送（`electron/capabilityCore/mcpProtocol.ts:217-220,231-242`、`mcpProtocolResources.ts:80-83`） | 没想到（会话期内新增/更新创作技能后，宿主无法收到刷新通知） | **G8：支持会话期内技能库实时刷新或接入 SEP-2640 Skills 前** |
| `completion/complete` + `completable` 为 Prompt 参数与 ResourceTemplate 变量提供自动补全（`node_modules/@modelcontextprotocol/server/dist/index.d.cts:5-50`、`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1839-1879`） | 未实现 `completion/complete`；Prompt 参数（`packageVersion`、`contentHash`）与两类模板变量（`skillFileTemplate`、artifact URI）均无服务端补全（`mcpPassiveDiscovery.ts:15-19`、`mcpProtocolResources.ts:42-53`） | 没想到 | **G12：需要交互式技能版本/产物 URI 补全前** |
| `ResourceNotFoundError` 专有错误携带 `{ uri }` 与 `-32602`（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:1612-1632`、`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1928`） | `mcpProtocolResources.ts:38-41,63-75` 对无效 URI、服务不可用和技能/产物未找到一律抛通用 `ProtocolError(InvalidParams)` | 没想到（标准 SDK 客户端无法通过 `data.uri` / `ResourceNotFoundError.isInstance` 区分「资源不存在」与「格式非法/不可用」） | **G11：标准化资源错误诊断与接入 SEP-2640 前** |

### 模型与花费

> **本层边界**：`@modelcontextprotocol/server` 不负责模型档案、供应商计价与钱包账本，本层仅对照 SDK 服务端提供的 `sampling/createMessage`、与花费/外部凭据强相关的 `elicitation` 及超时/审批边界。

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `server.createMessage`（`sampling/createMessage`）由服务端反向请客户端代跑 LLM 采样（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:3136-3158`、`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1449-1474`） | 不向客户端请求采样；图像/视频/音频生成与提示词规划全走 Nomi 自己的供应商适配器、Run 账本与按镜计价（`electron/capabilityCore/mcpSemanticGenerationFlow.ts:77-119`） | 有意不同(领域约束：Nomi 创作者使用自有 API Key、本地目录与逐镜生成账本，付费媒体生成不能委托外部 MCP 宿主采样) | — |
| `server.elicitInput({ mode: 'form' })` 向客户端弹表单收集用户决定，并按 schema 校验回执（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:3171`、`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1489-1536`） | `createElicitationClient.booleanConfirm` 检查 `elicitation.form` 能力并调用 `server.elicitInput`（`electron/capabilityCore/mcpElicitation.ts:39-70`），展示逐镜价格清单（`electron/capabilityCore/mcpGateConfirmation.ts:102-120`） | 一致 | — |
| `server.elicitInput({ mode: 'url' })` + `createElicitationCompletionNotifier` 支持带外 URL 填写与完成通知（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:3194`、`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1513-1518,1553-1559`） | `nomi_model_setup(connect_provider)` 走 `requestUrl` 打开本机安全填写页、轮询凭据就绪并发 `notifyComplete`（`electron/capabilityCore/mcpElicitation.ts:72-83`、`electron/capabilityCore/mcpCredentialElicitation.ts:140-174`） | 一致（避免 API Key 经过 AI 模型或 MCP 线缆） | — |
| `Protocol` 默认请求超时 `DEFAULT_REQUEST_TIMEOUT_MSEC = 60_000`（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:2028`，`node_modules/@modelcontextprotocol/server/dist/src-BhnGYybN.cjs:6060,6791`） | 付费门传入 `HUMAN_DECISION_TIMEOUT_MS = 2_147_483_647`（不替人按超时自动拒/批，见 `electron/capabilityCore/mcpElicitation.ts:8-13`、`electron/capabilityCore/mcpGateConfirmation.ts:185-187`）；文档与删除确认不传 `timeoutMs` 而沿用 SDK 60s（`electron/capabilityCore/mcpDocumentConfirmation.ts:17-25`、`electron/capabilityCore/mcpProtocolToolDispatch.ts:121-129`） | 有意不同(领域约束：付费决定在等真人点击，无墙钟自动失效；注：`mcpHttpServer.test.ts:181-196` 注释提到 5 分钟，实测推进 300s 仅覆盖默认 60s 已收尾的非付费或断线测试，付费超时未设为 5 分钟) | — |
| 客户端返回 `{ action: 'accept', content }` 即作为服务端工具继续执行依据（`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1520-1536`） | 客户端返回 `accept` 后，仍须经主进程 `verifyClientGenerationConfirmation` 独立核验挑战并签发 HMAC 收据（`approvalReceipt`）才可触发 `spendConfirmGrant`（`electron/capabilityCore/mcpGateConfirmation.ts:197-224`、`electron/capabilityCore/mcpSemanticGenerationFlow.ts:77-104`、`electron/capabilityCore/rpcServer.ts:385-395`） | 有意不同(领域约束：客户端回执不可自签花钱权限，真金扣费权唯一收口在主进程收据权威) | — |

### 控制流

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| 内建 `ping` 处理器自动应答（`node_modules/@modelcontextprotocol/server/dist/src-BhnGYybN.cjs:6253`） | 继承 `Server` 内建 `ping`；HTTP 转发桥用 `ping` 探活分辨「Nomi 没开 / 会话丢 / 连接复位」（`electron/capabilityCore/mcpProtocol.ts:217`、`electron/capabilityCore/mcpHttpBridge.ts:134-145`） | 一致 | — |
| `Server.request` 通过 `relatedRequestId` 把服务端请求关联到所属工具调用的 SSE 流（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:1875-1879`） | `requestIdBySignal` WeakMap 记录每次 `tools/call` 的 `ctx.mcpReq.id`，发 `elicitInput` / 完成通知时传 `relatedRequestId`（`electron/capabilityCore/mcpProtocol.ts:244-246,317`、`electron/capabilityCore/mcpElicitation.ts:40-42`） | 一致 | — |
| `ctx.mcpReq.notify` 发 `notifications/progress` 重置调用方空闲超时（`node_modules/@modelcontextprotocol/server/dist/src-BhnGYybN.cjs:6250,6500-6503`） | `createProgressReporter` 对长任务发单调递增进度与 10s 心跳，仅报真实阶段与已用时长（`electron/capabilityCore/mcpProtocol.ts:307-316`、`electron/capabilityCore/mcpProgress.ts:27-82`）；注：`mcpProgress.ts:41` 拒掉空串 `""` `progressToken` 与 SDK schema（`src-BhnGYybN.cjs:684`）有微小差异 | 一致 | — |
| `Protocol._onclose` 与 `_oncancel` 中止在途 `AbortController` 并抑制已取消请求的回包（`node_modules/@modelcontextprotocol/server/dist/src-BhnGYybN.cjs:6338-6341,6410-6426,6535-6553`） | 传输关闭触发 `nomi.onClose` 统计并释放会话；`AbortSignal` 传至 `mcpLoopbackRpcCall` 并在 `rpcServer.ts:172-176` 构造 `requestController`，传入确认卡与画布读（`rpcServer.ts:238,276,284`），**但通用 `dispatchAndEnrich` 未传入 `signal`**（`rpcServer.ts:395-419`） | 没想到（协议层响应已抑制、HTTP 连接已中断，但一般领域执行路径收不到 `AbortSignal`） | **G5：声称所有 MCP 领域调用支持端到端取消中止前** |
| `enforceStrictCapabilities` 检查出站请求是否获对端能力声明（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:2009-2016`） | 未设全局 `enforceStrictCapabilities`，而在 `mcpElicitation.ts:39-46,72-75` 显式检查 `elicitation.form` / `elicitation.url` 并回传可控拒绝语义 | 一致 | — |
| `debouncedNotificationMethods` 在同事件循环 tick 内合并重复列表变更通知（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:2017-2023`、`node_modules/@modelcontextprotocol/server/dist/src-BhnGYybN.cjs:6834-6844`） | 未配置 `debouncedNotificationMethods`（`electron/capabilityCore/mcpProtocol.ts:217-221`），每次 `emitMcpToolCatalogChanged()` 直接发通知（`mcpProtocol.ts:231-233`） | 没想到 | **G12：允许高频批量注册目录项前** |
| `2026-07-28` 协议取消服务端主动推请求，改为多轮 `inputRequired` + `inputResponse`（`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1268-1277`） | `SUPPORTED_PROTOCOL_VERSIONS` 显式钉在 2025 家族四个版本，暂不开 `2026-07-28`（`electron/capabilityCore/mcpProtocol.ts:91-92,220`） | 有意不同(领域约束：Nomi 付费确认、项目租约与挑战去重依赖连接态与即时弹框；多轮 `input_required` 审批需先独立设计与验证，见 `docs/plan/2026-10-05-mcp-official-sdk.md:12,90`) | — |

### 扩展 API

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| 工具 `_meta` 与静态 `ui://` 资源承载扩展应用（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:3336-3343,3383`） | 为 4 个 Run/操作工具声明 `_meta.ui.resourceUri` 与 `openai/outputTemplate`，并经 `resources/read` 暴露 `ui://nomi/live-draft.html`（`text/html;profile=mcp-app`）（`electron/capabilityCore/mcpProtocol.ts:117,126-135,281`、`electron/capabilityCore/mcpAppWidget.ts:22-26,214`、`mcpProtocolResources.ts:59-61`） | 一致 | — |
| `Protocol.setRequestHandler` 支持任意自定义方法扩展（`node_modules/@modelcontextprotocol/server/dist/src-BhnGYybN.cjs:6846-6869`） | 所有创作与制作动作统一收口进 `tools/call`（15+ 领域工具），不发明私有 JSON-RPC 方法（`electron/capabilityCore/mcpProtocol.ts:330-331`） | 有意不同(领域约束：标准 MCP 宿主只向模型暴露 `tools` / `resources` / `prompts`，私有方法绕开工具审批闸且宿主不可见) | — |
| 2.3.0 不含 SEP-2640 Skills；2.4.0 起提供 `SkillsExtension` / `loadSkills`（`node_modules/@modelcontextprotocol/server/package.json:22-105`） | 在 2.3.0 下通过 `resources/list` + `resources/templates/list`（`skill://`）+ `prompts/list` 暴露创作者技能库，并做 `packageVersion` / `contentHash` 一致性校验（`electron/capabilityCore/mcpProtocolResources.ts:42-118`） | 一致（2.3.0 下标准降级；2.4.0+ 对比见下节） | — |

### 观测与测试

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `StdioServerTransport` 暴露 `onerror` / `onclose`，`serveStdio` 提供统一 `onerror` 回调（`node_modules/@modelcontextprotocol/server/dist/stdio.d.cts:31,98-99`） | Electron stdio 与裸 Node 启动器均挂载 `mcp.server.onerror` 和 `mcp.onClose` 写结构化诊断事件（`electron/capabilityCore/mcpStdioServer.ts:370-375`、`electron/capabilityCore/mcpNodeLauncher.ts:100-108`） | 一致 | — |
| `NodeStreamableHTTPServerTransport` 与 `Protocol._onerror` 将传输与内部异常上抛到 `server.onerror`（`node_modules/@modelcontextprotocol/node/dist/index.cjs:177-183`、`node_modules/@modelcontextprotocol/server/dist/src-BhnGYybN.cjs:6428-6430`） | `mcpHttpServer.ts` 创建每条会话的 `nomi` 实例后未绑定 `nomi.server.onerror`（`electron/capabilityCore/mcpHttpServer.ts:116-136,244-254`） | 没想到（HTTP 传输或协议内部错误被静默吞掉，无主进程日志） | **G10：第 4 段生产 HTTP 诊断落盘前** |
| `Server` 提供 `logging/setLevel` 与 `sendLoggingMessage` 向客户端发送分级日志（`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1056-1078,1587-1592`；注：2026-07-28 已弃用，转向 stderr / OpenTelemetry） | 未声明 `capabilities.logging`，未接入 `sendLoggingMessage`（`electron/capabilityCore/mcpProtocol.ts:217-220`），仅本地写 stderr 或主进程 logger | 没想到（在 2025 家族协议下未决定是否向宿主开放协议级诊断日志；升级 2.5.0 时可结合 OTel 一起裁决） | **G12：决定宿主可见诊断日志策略 / 升级 SDK 2.5.0 前** |
| `InMemoryTransport.createLinkedPair` 用于进程内零管道单测（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:2753-2777`） | `createMcpProtocol` 封装 `InMemoryTransport.createLinkedPair` 驱动同一套 `createNomiMcpServer` 跑 4 连接器特征测试（`electron/capabilityCore/mcpProtocol.ts:365-387`、`electron/capabilityCore/mcpWireContract.test.ts`） | 一致 | — |
| `StdioClientTransport` 真起配置的命令行做握手验证（`node_modules/@modelcontextprotocol/client/dist/stdio.cjs:74-98`） | `verifyMcp` 对识别出的转发口（如 Claude Desktop）直接抽取目标 URL 调 `verifyHttpEntry`，提前返回成功，跳过可执行文件与脚本检查及真实 stdio 子进程拉起（`electron/capabilityCore/mcpVerify.ts:80-90,101-162`） | 没想到（HTTP 服务活着时，哪怕转发口脚本缺失或不可启动，UI 仍报接入成功） | **G2：第 4 段「AI 助手连接」状态可信度收口前** |
| 在 `oninitialized` 确认握手完成后登记客户端已连接 | `mcpHttpServer.ts:131-134` 在 `transport.handleRequest` **之前**触发 `onClientConnected` → `mcpUsageRegistry().connected(...)`（`electron/capabilityCore/mcpHttpDesktop.ts:33`、`mcpUsageRegistry.ts:57-63`） | 没想到（被 SDK 406/415 拒绝的非法初始化也会污染连接时间与展示状态） | **G6：第 4 段「AI 助手连接」状态展示正式收口前** |

### 安全

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `localhostHostValidation` 与 `localhostOriginValidation` 防 DNS 重绑定，非本机 Host/Origin 回 403（`node_modules/@modelcontextprotocol/server/dist/index.cjs:1520-1643`、`node_modules/@modelcontextprotocol/node/dist/index.cjs:26-47,74-95`） | `mcpHttpServer.ts` 仅监听 `127.0.0.1`，每个请求入口先后执行 `validateHost` 与 `validateOrigin`（`electron/capabilityCore/mcpHttpServer.ts:94-95,141,192`） | 一致 | — |
| Bearer/OAuth 鉴权（`verifyBearerToken` + 401 `WWW-Authenticate` 挑战，`node_modules/@modelcontextprotocol/server/dist/index.d.cts:62-175`） | 改用本地签名口令头 `x-nomi-mcp-client` + `x-nomi-mcp-client-proof` 与能力核 token 恒时比对（`electron/capabilityCore/security.ts:135-188`、`electron/capabilityCore/mcpHttpServer.ts:156-165`），HTTP 会话绑定开会话时的身份与 proof | 有意不同(领域约束：返回 401 Bearer 会诱导 Claude Code / Codex 触发不存在的 OAuth 登录流程；本地桌面端用 HMAC 签名头防跨客户端冒充，见 `docs/plan/2026-10-05-mcp-official-sdk.md:92`) | — |
| HTTP 转发客户端 `redirect: 'error'` 与目标校验（`node_modules/@modelcontextprotocol/client/dist/index.d.cts:3431-3444`） | `mcpHttpForwarder.ts:29-39` 设 `redirect: 'error'` 并校验请求 URL 与广告端口/PID 归属（`electron/capabilityCore/mcpHttpEndpoint.ts:143-151`） | 一致 | — |
| 客户端片段必须带齐传输所需身份，否则服务端无权放行 | `genericMcpSnippet` 主动剥离 `NOMI_MCP_CLIENT` 与 `NOMI_MCP_CLIENT_PROOF`（`src/ui/onboarding/mcpGenericSnippet.ts:17-22`，注释称未签名连接以 `external` 身份跑 `integration.*`），但生产入口 `mcpNodeLauncher.ts:43-48` 与 `guardMcpTransport`（`mcpProtocol.ts:168-177`）无身份即抛异常并回 `-32001` | 没想到（复制「通用配置」片段无法通过生产传输的握手鉴权，注释假设与实际 fail-closed 入口矛盾） | **G1：开放「其他客户端通用配置」/ AI 辅助接入引导修复前** |
| `StdioClientTransport` 默认仅继承 `getDefaultEnvironment()` 白名单环境变量（`node_modules/@modelcontextprotocol/client/dist/stdio.cjs:77-81`） | `mcpVerify.ts:54-59,146-150` 的 `buildSpawnEnv` 将完整的 `process.env` 合并传给子进程 | 没想到（当用户配置自定义客户端或第三方向命令行时，主进程环境中的无关变量会透传给探测子进程） | **G12：扩展自定义 MCP 客户端探测前** |
| 校验端对实例归属的证明级别应当一致 | 转发口校验 `mcp-http.json` 中的 PID 存活（`mcpHttpEndpoint.ts:111-125`），而 `mcpVerifyHttp.ts:19-31` 仅读静态端口/URL + proof 与 `mcpHttpListenState.ts:1-18`（服务未启动时同样为 `null`） | 没想到（两处验证对「是否连到当前 Nomi 实例」建立的保证级别不一致） | **G12：把 HTTP 校验结果作为与转发口等价的强证据前** |

### 裁剪说明

- **裁剪掉 `转录渲染` 一层**（登记在 `docs/engineering/framework-boundaries.json` → `frameworks[id="mcp-server"].referenceConformance.layers` 的八层中不含此层）：
  - `@modelcontextprotocol/server` 是面向外部 AI 宿主的协议服务端 SDK，只定义 JSON-RPC 消息格式、`CallToolResult` / `PromptMessage` / `ResourceContents` 结构（`node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:3247-3485`，`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:1758-1834`），**不负责**桌面 UI 或终端里的对话流转录渲染；渲染归外部客户端（Claude Code / Codex / Cursor / Claude Desktop）。
  - Nomi 唯一自带的 UI 片段是 `mcpAppWidget.ts` 里的 MCP Apps HTML iframe（`ui://nomi/live-draft.html`），属于**扩展资源交付与宿主互操作**，已归入上表「扩展 API」与「上下文」。
- **缩窄 `模型与花费` 边界**：保留服务端 SDK 涉及的 `sampling/createMessage`、`elicitation`（form/url）与请求超时边界，排除供应商模型计价/余额逻辑（SDK 不提供）。

---

## 上游 2.5.0 能力增量对比（无状态 Streamable HTTP 与 SEP-2640 Skills）

> 先纠正一条过时前提：登记债 `why` 中曾笼统将「无状态 Streamable HTTP」写进 2.5.0 增量；经实核本地 `node_modules/@modelcontextprotocol/server@2.3.0`，**无状态 Streamable HTTP（`2026-07-28`）在 2.3.0 已实装，而 SEP-2640 Skills 是 2.4.0 新增，可观测/输出校验增强是 2.5.0 新增。**

### 1. 已在当前 `2.3.0` 内、但 Nomi 刻意未启用的能力（无状态 Streamable HTTP / `2026-07-28`）

| 能力 | 2.3.0 实装证据 | Nomi 现状与未启用原因 | 升级前置条件 |
|---|---|---|---|
| `createMcpHandler` + `PerRequestHTTPServerTransport` + `2026-07-28` 无状态协议与 `server/discover` | `node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:3696-3725,3926-4167`，`node_modules/@modelcontextprotocol/server/dist/index.cjs:13-57,1326-1408` | `mcpProtocol.ts:91-92,220` 显式把 `SUPPORTED_PROTOCOL_VERSIONS` 钉死在 2025 家族；HTTP 用有状态的 `NodeStreamableHTTPServerTransport`（`mcpHttpServer.ts:121-128`） | **必须先改审批协议**：`2026-07-28` 禁止服务端主动推 `elicitation/create`（`mcp-BumlNux0.cjs:1268-1277`），必须先设计并验证基于 `inputRequired` + `requestState.verify`（`createRequestStateCodec`）的多轮付费确认与收据防重放模型 |
| `serveStdio`（同时兼容 2025 与 2026 协议的工厂入口） | `node_modules/@modelcontextprotocol/server/dist/stdio.d.cts:7-61` | 两条 stdio 入口直接把单一连接绑在 `createNomiMcpServer` + `StdioServerTransport`（`mcpStdioServer.ts:375`、`mcpNodeLauncher.ts:109`） | 与多轮 `inputRequired` 改造一起评估切换；不改 `McpHost` 唯一入口 |
| `subscriptions/listen` 与 `InMemoryServerEventBus`（现代替代 `list_changed` SSE） | `node_modules/@modelcontextprotocol/server/dist/createMcpHandler-DZmmlN8e.d.cts:3790-3878`，`node_modules/@modelcontextprotocol/server/dist/mcp-BumlNux0.cjs:115-172` | 当前仅走 2025 的 `notifications/tools/list_changed`（`mcpProtocol.ts:231-233`） | 放开 `2026-07-28` 时一并接入 |

### 2. `2.4.0` 新增：SEP-2640 Skills（官方技能扩展）

- **上游证据**：[typescript-sdk v2.5.0 server CHANGELOG.md#L43-L57](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/server/CHANGELOG.md#L43-L57)（确认 `2.3.0` 的 `node_modules/@modelcontextprotocol/server/package.json:22-105` 无 `ext/skills` 导出）。
- **核心能力**：`SkillsExtension`、`SkillCatalog`、`SkillFiles`、`memorySkillFiles`、`loadSkills(folder)`（`@modelcontextprotocol/server/ext/skills/node`），提供协议级 `skills/list`、`skills/get`、`resources/directory/read`、内置 `skill://` 模板与客户端 SHA-256 摘要校验（`SkillsClient`），且**同时支持 `2025-11-25` 与 `2026-07-28` 两代协议**。
- **与 Nomi 现状对比**：Nomi 当前在 `mcpProtocolResources.ts:42-118` 与 `mcpSkillResources.ts:14-50` 自写了 `skill://` URI 解析、列表暴露（`resources/list` + `prompts/list`）及 `packageVersion` / `contentHash` 校验。
- **结论**：可**独立于** `2026-07-28` 审批改造先行评估升级至 `2.4.0+` / `2.5.0`；需核实 Nomi 技能受众过滤（不暴露内部技能）与 Electron 打包资源路径能否映射为 `SkillSource`（见 `docs/engineering/prior-art-candidates.json` → `mcp-server-2-5-spec-and-skills`）。

### 3. `2.5.0` 新增：可观测性、输出校验与传输细节

| 2.5.0 增量 | 上游证据 | 对 Nomi 的意义 |
|---|---|---|
| 自定义诊断 `logger` 与可选 OpenTelemetry spans / duration / trace context | [server CHANGELOG.md#L7-L18](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/server/CHANGELOG.md#L7-L18) | 可直接桥接至 Nomi 主进程日志与 O-loop 追踪，替代 2026-07-28 弃用的 `logging/setLevel`（关联缺口 G10 / G12） |
| 编译期 `outputSchema` 校验 & `structuredContent` 自动序列化兜底文本 | [server CHANGELOG.md#L20-L28](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/server/CHANGELOG.md#L20-L28) | 2.3.0 对无 `content` 结果只补 `content: []`（`src-BhnGYybN.cjs:632-640`）；升 2.5.0 后可配合补齐 G7 的 `outputSchema` 声明，由 SDK 自动校验输出并与文本文案去重 |
| 实验性扩展 / 中间件、Ajv URI 处理更新、更严的 `x-mcp-header` 校验、tree-shaking | [server CHANGELOG.md#L24-L26,L32-L38](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/server/CHANGELOG.md#L24-L38) | 升级时须重跑 `mcpWireContract.test.ts` 与 `check:package-budget`，确认对自定义身份头（`x-nomi-mcp-client`）与包体无回归 |

---

## 「没想到」清单（实施阶段的前置门）

> 这不是待办列表，是闸：**那一格没补上，对应阶段不许开工**。

| # | 没想到的那一层 | 参考实现怎么做的 | 补在哪个阶段前 | 状态 |
|---|---|---|---|---|
| **G1** | 安全（通用接入配置） | 传输要求有效身份，客户端配置应携带可验证凭据或具备明确可用的匿名/受限路径；Nomi `genericMcpSnippet.ts:17-22` 剥除 `NOMI_MCP_CLIENT` / `_PROOF`，但 `mcpNodeLauncher.ts:43-48` 与 `mcpProtocol.ts:168-177` 直接 `-32001` 拒收 | 开放「其他客户端通用配置」/ AI 辅助接入引导修复前（第 3/4 段引导收口） | 未补 |
| **G2** | 观测与测试（转发口验证） | `StdioClientTransport` 真起配置命令验证可执行文件与握手（`client/dist/stdio.cjs:74-98`）；Nomi `mcpVerify.ts:80-90` 对转发口跳过命令/脚本检查直连 HTTP，存在假绿 | 第 4 段「AI 助手连接」状态可信度收口前 | 未补 |
| **G3** | 工具 / 扩展 API（活目录快照） | `McpServer.registerTool` 动态增改即生效并通知（`mcp-BumlNux0.cjs:2145-2150`）；Nomi `mcpToolCatalog.ts:292-295,401-425` 模块期冻结 `MCP_TOOL_SNAPSHOT`，`registerProductionPlaybook` 发通知但 `tools/list` 仍回旧枚举 | 开放运行时动态注册 playbook / 能力适配器前 | 未补 |
| **G4** | 会话（POST SSE 中途断流） | `@modelcontextprotocol/client` 提供 `onRequestStreamEnd` 处理 POST 受理后的 SSE 意外结束（`client/dist/index.d.cts:3608-3614`）；`mcpHttpBridge.ts:149-186` 仅处理 `send()` 同步/初期 reject | 第 3/4 段转发口承载长耗时调用或断连恢复前 | 未补 |
| **G5** | 控制流（领域级取消传播） | `Protocol._oncancel` 触发请求 `AbortSignal` 贯穿至业务执行（`src-BhnGYybN.cjs:6338-6341,6508-6521`）；`rpcServer.ts:395-419` 的 `dispatchAndEnrich` 未接 `requestController.signal` | 声称所有 MCP 领域调用支持端到端取消中止前 | 未补 |
| **G6** | 会话 / 观测与测试（握手后记账） | `Server.oninitialized` 仅在初始化握手完成时触发（`mcp-BumlNux0.cjs:1035-1055`）；`mcpHttpServer.ts:131-134` 在 `transport.handleRequest` 前提前记 `onClientConnected`，406/415 拒收也会刷新 `lastSeenAt` | 第 4 段「AI 助手连接」状态展示正式收口前 | 未补 |
| **G7** | 工具（`outputSchema` 对外契约） | `tools/list` 公布 `outputSchema` 且客户端/服务端按 schema 校验 `structuredContent`（`mcp-BumlNux0.cjs:1774,1822-1829`）；`mcpProtocol.ts:120-137,321` 省略 `outputSchema` 并传 `undefined` | 对外发布稳定工具输出契约 / 升级至 `@modelcontextprotocol/server@2.5.0` 前 | 未补 |
| **G8** | 上下文（技能资源/提示词实时通知） | 声明 `resources.listChanged` / `prompts.listChanged` 并推送变更通知（`mcp-BumlNux0.cjs:1599-1607`）；`mcpProtocol.ts:218` 仅工具开了 `listChanged` | 支持会话期内技能库热更新 / 接入 SEP-2640 Skills 前 | 未补 |
| **G9** | 会话（HTTP 准入与驱逐边界） | 媒体类型/请求校验先于会话资源分配，在途统计覆盖全部异步方法；`mcpHttpServer.ts:111-134` 先驱逐后 `handleRequest`，且 `inFlightCount()` 忽略 `resources/read` / `prompts/get`（`mcpProtocol.ts:236,353`） | 生产 HTTP 高并发与会话生命周期加固前 | 未补 |
| **G10** | 观测与测试（HTTP 错误回调） | `Protocol._onerror` 与 HTTP 传输异常上抛至 `server.onerror`（`node/dist/index.cjs:177-183`）；`mcpHttpServer.ts:116-136,244-254` 未装 `nomi.server.onerror` | 第 4 段生产 HTTP 诊断落盘前 | 未补 |
| **G11** | 上下文（资源未找到专有错误） | `ResourceNotFoundError` 携带 `{ uri }` 与 `-32602`（`createMcpHandler-DZmmlN8e.d.cts:1612-1632`）；`mcpProtocolResources.ts:38-41,63-75` 统一抛通用 `ProtocolError(InvalidParams)` | 标准化资源错误诊断与接入 SEP-2640 Skills 前 | 未补 |
| **G12** | 工具 / 会话 / 上下文 / 观测 / 安全（可选能力与边界精细化） | ① `idempotentHint`；② `eventStore` 断点重放；③ `completion/complete`；④ `debouncedNotificationMethods`；⑤ 协议级 `logging` / 2.5.0 OTel 裁决；⑥ `mcpVerify.ts:54-59` 子进程环境收敛至 `getDefaultEnvironment()` 与 `mcpVerifyHttp` 实例 PID 校验对齐 | 对应增强需求（安全重试、可恢复长流、交互补全、高频注册、O-loop 诊断、自定义客户端探测）立项前逐项裁决 | 未补 |

## 自检（交之前逐条问自己）

- [x] 每一格「它怎么做」都有 `file:line` 或官方 URL —— 全部引用已在本仓 `node_modules/@modelcontextprotocol/{server,node,client}` 与官方 v2.5.0 CHANGELOG 实核。
- [x] 全是 `一致`？没有。全是 `有意不同`？没有。三档判定均有真实分布（一致 14 处 / 有意不同 9 处 / 没想到 12 类）。
- [x] 每条 `有意不同` 的理由都是领域约束，不是偏好（本地项目租约、主进程签发花钱收据、无墙钟付费决定、App 语言现算标题、避免 401 OAuth 误导等）。
- [x] `没想到` 清单已按具体阶段绑定前置门（G1–G12），`docs/engineering/prior-art-candidates.json` 中的 `mcp-server-2-5-spec-and-skills` 已互链。
- [x] 登记表 `docs/engineering/framework-boundaries.json` 已填 `referenceConformance: { doc, verifiedAt, upstreamVersion, layers, note }`，并从 `referenceConformanceDebt` 中删除 `id: "mcp-server"`。
