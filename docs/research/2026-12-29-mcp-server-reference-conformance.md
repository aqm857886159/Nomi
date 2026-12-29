# MCP 服务端 2.5.0 参考实现核对

2026-12-29，按已安装包的声明与源码映射静态核对。沿用[原接入约定](../plan/2026-10-05-mcp-official-sdk.md)，[旧对照](2026-12-12-mcp-server-reference-conformance.md)保留 2.3.0 当时的判断（[旧 Server](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.3.0/packages/server/src/server/server.ts)、[旧 McpServer](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.3.0/packages/server/src/server/mcp.ts)）。下文 SDK 行号取对应安装包 dist/*.mjs.map 的 sourcesContent，仓内省略路径的文件均在 electron/capabilityCore/。服务端只交付协议消息，转录渲染由宿主负责，故核对其余八层。本文不作客户端实测结论。

## 版本与影响

- 84261d2fc9 已升级依赖。package.json:240–242、pnpm-lock.yaml:55–63、8470–8495 和实装一致。server、client 与间接依赖 core 从 2.3.0 到 2.5.0。2.3.1 的 server 和 client 记录只指向 core 补丁。[服务端变更](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/server/CHANGELOG.md)与[客户端变更](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/client/CHANGELOG.md)。
- [Node 适配器](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/middleware/node/CHANGELOG.md)从 2.1.1 到 2.1.2，server 同伴范围为 ^2.4.0，@hono/node-server 接受 1.x 或 2.x 的指定范围，当前锁为 2.1.13。每个会话各有一个 Server 和传输的约束在 2.1.1 已有。
- [2.4.0](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/server/CHANGELOG.md#L37-L63)引入技能扩展。旧协议下某些对象根引用或对象联合不再套 result，工具目录和响应必须用同一输出契约。SDK 自带 Ajv 所用的 fast-uri 从 3.1.0 经 3.1.8 到 3.1.9，部分不合法引用会编译失败，不能放过无效 schema。客户端 OAuth 刷新 scope 与同意提示是可选项，转发端仍拒绝重定向（mcpHttpForwarder.ts:65–69）。
- [2.5.0](https://github.com/modelcontextprotocol/typescript-sdk/releases/tag/v2.5.0)新增可选 ToolCallback 输出类型检查、实验性请求中间件及可选 OpenTelemetry。高层 McpServer 可在省略 content 时把 structuredContent 补成文本，显式给空数组仍不补。低层 Server 和已经附带文字、图片的领域回执不能据此删校验。x-mcp-header 类型和数值检查也有变化，未在本入口找到此映射，未开放 2026-07-28。

## @modelcontextprotocol/server@2.5.0 边界四列表

| 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
|---|---|---|---|
| [Server](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/server/src/server/server.ts) 的握手、请求和结果投影，server.ts:347–354、1043–1054 | mcpProtocol.ts:180–200、317–342 在一条连接内注册并投影 | — | [McpServer](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/server/src/server/mcp.ts) 的固定注册与校验（mcp.ts:343–351、420–447）未整体采用。动态工具按同一目录解析，输出经过本地展示才校验，mcpToolCatalog.ts:449–462、mcpCanonicalToolResult.ts:22–43 |
| [stdio](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/server/src/server/stdio.ts) 与 [Node HTTP](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/middleware/node/src/streamableHttp.ts) 负责分帧和消息收发 | mcpHttpForwarder.ts:29–31、65–69，mcpHttpServer.ts:96–98、120–149 | mcpAppWidget.ts:378–379、490 的嵌入页消息仍有三处原始字面量，scripts/mcp-jsonrpc-literal-cap.json 只允许这三处 | 桌面端须校验签名、安排冷启动和恢复断流，保留 mcpHttpBridge.ts:276–319 双向衔接，不接管分帧 |
| [Protocol.use](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/core-internal/src/shared/protocol.ts) 按方法在参数校验前包裹请求，protocol.ts:2018–2053 | 仍用 Server 的校验与信号，mcpProtocol.ts:194–197、317–321 | 旧的 tools/call 参数预处理和三类请求计数现与新钩子部分重叠，mcpProtocol.ts:116–124、157–164、183–198 | 连接级认证要在所有带编号的请求入 SDK 前完成，精确方法中间件不能等价替换 mcpProtocol.ts:133–156 |
| [SkillsExtension](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/packages/server/src/ext/skills/extension.ts) 在 McpServer 上附加技能、目录与资源模板，extension.ts:121–149 | mcpPassiveDiscovery.ts:110–134 使用标准资源与提示词列表 | — | nomi-skill:// 以包版本和哈希固定文件，mcpSkillResources.ts:14–50、mcpProtocolResources.ts:85–105。接标准技能发现前须证明旧 URI、权限与已删除版本行为一致 |

## 参考实现逐层对照

| 层 | 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|---|
| 工具 | Server.projectCallToolResult 按协议投影。高层另做输出检查和补文，server.ts:1043–1054、mcp.ts:1377–1387 | mcpPassiveDiscovery.ts:41–45 公布可选 outputSchema。mcpProtocol.ts:293–321 解析同一工具并校验展示后的成功结果，再交 SDK。mcpInputValidationDetails.ts:111–117 共用 fromJsonSchema | 有意不同（领域约束） | — |
| 会话 | NodeStreamableHTTPServerTransport.handleRequest 接受每个会话的请求，streamableHttp.ts:78–95、192–202 | mcpHttpServer.ts:96–149 每会话新建一对实例，初始化成功才登记，探针不记为用户连接。默认 32 个会话，优先移出空闲探针，不逐出在途工作 | 一致 | — |
| 上下文 | ServerOptions.instructions、列表变更通知和按方法去抖，server.ts:99、1356，protocol.ts:1806 | mcpPassiveDiscovery.ts:16–32 限定四个历史修订，mcpProtocol.ts:206–226 只向已握手会话刷新三类列表。离线被动发现只给静态资源，mcpPassiveDiscovery.ts:137–149 | 一致 | — |
| 模型与花费 | Server.createMessage 是采样，elicitInput 是询问，server.ts:1085–1115、1202。协议不签发 Nomi 花费凭证 | mcpElicitation.ts:47–79 要求表单明确同意，URL 单独协商。mcpGateConfirmation.ts:140–172 按挑战去重，未知费用与免费分开，信任上限无效拒绝。mcpWireContract.test.ts:471–525 区分待确认与已有授权 | 有意不同（领域约束） | — |
| 控制流 | protocol.ts:816、912–938 取消或断连时中止请求，2018–2053 允许逐方法中间件 | mcpProtocolToolDispatch.ts:71–79、194–214 沿用同一信号。mcpHttpBridge.ts:46、290–316 对断流未明的 tools/call 不盲重发。原参数钩子与在途计数仍早于此次升级 | 没想到 | 下次改请求入口或升级 SDK 前，用始终调用 next 的 Protocol.use 原型比较容忍、畸形信封、三类在途计数及取消。确认无认证或错误码倒退再删重叠代码 |
| 扩展 API | extension.ts:121–149 的技能扩展按需启用，attach 仍属实验接口 | mcpProtocolResources.ts:49–83 按租约或技能身份读取，缺失走 ResourceNotFoundError。保留现有客户端资源和提示词契约，不新增 SEP-2640 或自定义结果类型 | 有意不同（领域约束） | — |
| 观测与测试 | server.ts:328 显式打开才启用 OTel。inMemory.ts:16–29 支持内存传输 | mcpPassiveDiscovery.ts:141–155 用内存传输，mcpVerify.ts:141–169 用正式客户端探测，mcpHttpServer.ts:138–144 收错误。未启用 OTel，避免额外传播跟踪上下文 | 有意不同（领域约束） | — |
| 安全 | Node 中间件 hostHeaderValidation.ts:51、originValidation.ts:52 检查本机来源 | mcpHttpServer.ts:97–98、154–191 先检查来源、正文与签名，再验证会话身份。src/ui/onboarding/mcpGenericSnippet.ts:8–15 缺签名不给配置。mcpProtocol.ts:134–155 在入站处再次拒无身份请求 | 一致 | — |

## 旧问题与复查点

- G1 和 G7 旧文的缺口已有对应代码。复核位置为 mcpConfig.test.ts:190–235、mcpCanonicalToolResult.test.ts:11–33、mcpWireContract.test.ts:241–322。后者只说明现有契约有检查入口，不能外推为每项工具都有输出 schema。
- G8、G12 的列表刷新、去抖和读写提示见 mcpWireContract.test.ts:574–603、mcpPassiveDiscovery.ts:29–31、electron/shared/agentCapabilities/modelFacingTools.ts:214–220。idempotentHint 不授权自动重放写操作。未见此入口启用 eventStore、补全或协议日志，不能据安装版本宣称已支持。
- 将来迁移中间件时，先看 mcpWireContract.test.ts:278–322、358–417、525 及 mcpHttpBridge.test.ts:138–170。仅对已验证的请求调用 next，不能短路成功结果校验，也不能把认证延至握手之后。
