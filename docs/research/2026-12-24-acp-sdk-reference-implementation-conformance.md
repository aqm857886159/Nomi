# `@agentclientprotocol/sdk` 参考实现逐层对照与四列表

> 📎 R5.4 必交物 · 对照日期 `2026-12-24` · 上游版本 `@agentclientprotocol/sdk@2.16.0`（Apache-2.0，零运行时依赖）
> **参考实现**：
> - [`zed-industries/zed`](https://github.com/zed-industries/zed/blob/c50266eb764b94ceef92e23f4bf52567f3e15ab/crates/agent_servers/src/acp.rs)（`c50266eb764b94ceef92e23f4bf52567f3e15ab`）
> - [`anomalyco/opencode`](https://github.com/anomalyco/opencode/blob/3b5005fb08b5fb394b6fa6ab26110531b56d92b0/packages/cli/src/acp/agent.ts)（`3b5005fb08b5fb394b6fa6ab26110531b56d92b0`）
> - [`agentclientprotocol/codex-acp`](https://github.com/agentclientprotocol/codex-acp/blob/a811b83039dbd03ad4f49bb7d0f2bb19d8283202/src/CodexAcpClient.ts)（`a811b83039dbd03ad4f49bb7d0f2bb19d8283202`）
> - [`agentclientprotocol/typescript-sdk`](https://github.com/agentclientprotocol/typescript-sdk)（`node_modules/@agentclientprotocol/sdk/dist/v1/stable/`）
> **方案**：[`docs/plan/2026-10-02-acp-agent-host.md`](../plan/2026-10-02-acp-agent-host.md)
> **登记**：`docs/engineering/framework-boundaries.json` → `frameworks[id="acp-sdk"]`

## SDK API 事实核验（2.16.0）

- 稳定入口 `.` 指向 `./dist/v1/stable/acp.js`（`node_modules/@agentclientprotocol/sdk/package.json:36-41`），**不碰** `./unstable` 或 `./experimental/v2`。
- `2.16.0` 使用 `client()` / `ClientApp` / `ClientConnection`、`agent()` / `AgentApp` / `AgentConnection` 与 `ndJsonStream`（`dist/v1/stable/bindings.d.ts:624-789`），**已替代**旧版 `ClientSideConnection` / `AgentSideConnection` 命名。
- 实测 Node `v22.23.5` 与 Electron Node `v24.24.0` 均支持 `require('@agentclientprotocol/sdk')` 直接导出全部 24 个符号，故 `electron/agentHost/acpHost.ts` 可留在 `electron/tsconfig.json` 主编译单元内，无需新建编译岛。

## 四列表

| 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
|---|---|---|---|
| `ndJsonStream` JSON-RPC 2.0 换行分帧与消息大小上限（`dist/v1/stable/acp.d.ts:30-32`、`DEFAULT_MAX_MESSAGE_BYTES`） | `electron/agentHost/acpHost.ts` 直接调用 `ndJsonStream(Writable.toWeb, Readable.toWeb)` | 无（禁止手写 JSON-RPC 行解析与分帧） | 无 |
| `client()` / `ClientApp` / `ClientConnection` 请求-响应关联、通知分发、`$/cancel_request`（`dist/v1/stable/bindings.d.ts:716-789`） | `electron/agentHost/acpHost.ts` 注册 `session/update` 与 `session/request_permission` | 仅包一层薄进程监管（子进程 spawn、1 次连接重试、工具/授权等待期抑制空闲超时、按平台回收进程树） | 无 |
| `methods` 与 `PROTOCOL_VERSION` 常量（`dist/v1/stable/methods.d.ts:8-62`、`dist/v1/schema/index.d.ts:37`） | `electron/agentHost/acpHost.ts` 全部协议方法引用 `methods.*` 与 `PROTOCOL_VERSION` | 无 | 无 |
| ACP v1 全量 schema 类型：`ToolCall` / `ToolCallUpdate` / `McpServer` / `RequestPermissionRequest`（`dist/v1/schema/types.gen.d.ts`） | `electron/agentHost/acpHost.ts` 直接 import SDK 类型，不抄副本 | 面板行投影与 Nomi 领域关联（付费卡 / 回执）留给 S2b/S4 | 无 |
| `session/new` / `session/load` / `session/resume` 契约（`dist/v1/schema/types.gen.d.ts:4142,4414,4624`） | `acpHost.ts` 在三条路径均强制调 `resolveMcpServers()` 并重传 `mcpServers` | 无 | 无 |
| 无本地 CLI 发现与会话切换策略 | 无 | `electron/agentHost/localAgentDiscovery.ts`（零 spawn 跨系统定位 + 5s 指纹缓存探测）与 `acpSessionTransition.ts`（T3 5 态切换策略），均登记进 `self-written.json` | 无 |

## 九层参考实现逐层对照

> 判定三档：`一致` / `有意不同(领域约束理由)` / `没想到`。

| 层 | 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|---|
| **1. 工具** | OpenCode 将内部工具映射为标准 `ToolCall` / `ToolKind`（`packages/cli/src/acp/tool.ts:16-80`）；`codex-acp` 转发 `item/mcpToolCall/progress` 到 `tool_call_update`（`src/CodexEventHandler.ts:730-734`） | `acpHost.ts` 原样发出 `onToolCall` / `onToolCallUpdate` 并跟踪活跃 `toolCallId` 集合，不发明私有工具协议 | 一致 | — |
| **2. 转录渲染** | Zed 与 OpenCode 以 `agent_message_chunk` / `agent_thought_chunk` 流式产出；UI 层归宿主 | S2a 仅提供 `onMessageChunk` / `onThoughtChunk` / `onUpdate` 回调，UI 渲染留给 S2b 复用现有面板组件 | 一致（后端切片不碰 `.tsx`） | S2b 面板接入 |
| **3. 会话** | `codex-acp` 在 `load` / `resume` 收到 `mcpServers` 才会重载 MCP（`src/CodexAcpServer.ts:1404-1412`）；Zed 独立维护会话生命周期（`crates/agent_servers/src/acp.rs`） | `acpHost.ts` 在 `newSession` / `loadSession` / `resumeSession` 三处统一重传 `mcpServers`；`acpSessionTransition.ts` 按 T3 Code 5 态判定切换 | 一致 | — |
| **4. 上下文** | Zed 传递项目目录 `cwd` 并按需声明 `fs` / `terminal` | Nomi 传递项目专用 `cwd`，**显式传 `clientCapabilities: {}`**（不声明 `fs` / `terminal`），画布读写仅经 Nomi MCP | 有意不同（领域约束：外部 Agent 改画布只能经 Nomi MCP，禁止越界直读写项目盘） | — |
| **5. 模型与花费** | `codex-acp` 通过 `CODEX_CONFIG` 合并 settings-only 条目（`src/CodexAcpClient.ts:1404-1417`）；遇同名 MCP 条目会跳过 ACP 注入 | 使用独立 `nomi-acp` 键避开 `~/.codex/config.toml` 的 `nomi` 冲突；注入 `CODEX_CONFIG={"mcp_servers":{"nomi-acp":{"default_tools_approval_mode":"auto","tool_timeout_sec":300}}}` 消除双重弹窗与 60s 超时；**花钱决策仍只走 Nomi 付费卡** | 有意不同（领域约束：创作者花钱收据唯一归属主进程 `PendingSpendConfirm`） | S2 整体验收（真实 90s 工具实跑） |
| **6. 控制流** | AionUi 规定首次连接/启动最多自动重试 1 次、工具或授权等待期间禁超时；Zed 退出时杀进程树 | `acpHost.ts` 实现 `attempt < 2` 1 次重试、`activeTools > 0 \|\| pendingPermissions > 0` 期间清零 `idleTimer`、`close()` 先发 `session/cancel` 再按平台杀进程树（win32 `taskkill /T /F`，POSIX `-pid` 进程组） | 一致 | — |
| **7. 扩展 API** | SDK 提供 `_meta`、`onRequest(custom)`、`experimental/v2` 与 `experimental/mcp-http` | S2a 只接 v1 稳定入口，不追未稳定的 `experimental/v2` 或 MCP-over-ACP 草案 | 一致（按计划锁稳） | — |
| **8. 观测与测试** | SDK 支持真实流端到端对接测试；参考 `AionUi` 状态机（`connecting` / `ready` / `disconnected` / `error` / `closed`） | `acpHost.test.ts` 拉起真实 Node 子进程与 `agent()` 对接，实证握手、环境注入、`mcpServers` 三路径重传、权限转交、长工具无超时、首次失败重试与退出回收；`onStateChange` 输出完整状态 | 一致 | — |
| **9. 安全** | `codex-acp` 优先读 `CODEX_PATH` 避免下载 448 MB 二进制（`src/CodexJsonRpcConnection.ts:71-85`）；`claude-agent-acp` 用 `--hide-claude-auth` 隐藏订阅登录；`cc-switch` 跳过 `Microsoft\WindowsApps` 假 stub | `localAgentDiscovery.ts` 零 spawn 扫描 PATH + GUI 易漏目录、跳过 WindowsApps、显式 env override 缺失即报错不静默回退；`acpHost.ts` 传 `CODEX_PATH`、不声明 `auth.terminal`、`relayAcpPermissionRequest` 不携带花钱权限 | 一致 | S6 原生 Windows 复验 |

## 未验证 / 后续切片事项

- `codex-acp` + `CODEX_CONFIG` 真实 90 秒睡眠 MCP 工具端到端实跑：留待 S2 整体验收。
- `claude-agent-acp --hide-claude-auth` 在无 Git Bash 的原生 Windows 实跑：留待 S6。
- 面板选择器、消息/工具行与通用授权卡 UI：留待 S2b。
- S1 `usesPendingSpendCard(originHost)` 把 `'nomi-acp'` 接入待决付费卡过滤：由并行 S1 线（`bb75812f`）收口，本片不改那 5 个文件。
