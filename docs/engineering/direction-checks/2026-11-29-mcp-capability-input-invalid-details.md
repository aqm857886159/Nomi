# 方向检查：MCP `capability_input_invalid` 错误投影丢失被拒字段细节（RW）

**这一处的全图在哪**：表外（涉及 `mcp-protocol` 自写登记条目，状态 `to-replace`，以及 `diagnostics.generation-error-copy` 的 MCP 受众投影 `electron/capabilityCore/mcpToolErrorResults.ts`）。

### 0. 一句话根因

MCP 协议层参数校验（`validateToolArguments`）只抛带 `code: 'capability_input_invalid'` 的纯文本 `Error`、不附带结构化被拒字段 `details`，而统一错误投影层（`buildToolErrorOutcome`）对 `codeOnly` 码抑制原始 `error.message` 且缺少结构化字段格式化与脱敏渲染，导致外部 MCP 宿主每次传错参数只看到一句空洞文案（甚至谎称「被拒的字段名在 details 里」）。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 外部 MCP 调 `nomi_canvas_edit` / `nomi_document_read` 传错 `operation`/`scope`/多余键 | `validateToolArguments` 未把 JSON Schema 校验 issue 提取为结构化 `details`，`buildToolErrorOutcome` 抑制 `rawMessage` 后不渲染被拒字段 | MCP 输入校验与错误投影契约断裂 |
| `mcpRpcError.ts` 跨回环 RPC 丢失 `details` | `rpcErrorWirePayload` / `RpcTransportError` 未透传 `details` 字段 | MCP 跨传输错误投影不一致 |
| `mcp-connection-truthfulness.walk.mjs` line 79 超时 | 走查脚本硬编码旧文案 `创作助手\|Creative assistant`，未用共享壳层入口 `createBlankProject` | 走查脚本未复用共享壳层定位器 |

### 2. 为什么这一类会一直出现

`@modelcontextprotocol/server` v2.3.0 的 `fromJsonSchema` 将 Ajv 校验错误扁平化为单条 `issues[0].message`（如 `data/operation must be equal to one of the allowed values`），既不含允许枚举值也不含未知键名；同时 `electron/shared/generationFailureWire.ts` 将 `capability_input_invalid` 归为 `codeOnly`（防私密路径泄露），于是 `buildToolErrorOutcome` 丢掉 `rawMessage` 后没有任何结构化字段信息可渲染。如果不把「从 JSON Schema 提取安全结构化字段诊断」与「在 `buildToolErrorOutcome` 统一双语脱敏渲染」收进同一个共享边界，每加一个工具或字段都会重复出现「报错不告诉模型错在哪个字段」。

#### 三条体验铁律

本类属于外部 MCP 宿主协议错误可读性，不涉及画布意图抽取 / 模型参数清单 / 目录点击预期（⑩ ⑪ ⑫ 不适用）；由 `electron/capabilityCore/mcpToolResults.test.ts`、`electron/capabilityCore/mcpRpcError.test.ts` 与 `tests/ux/mcp-l1-handshake.e2e.mjs`（C3）作为硬门回归。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 外部 MCP 调任意带枚举/必填约束的工具传错参数时，模型只能盲猜重试 | `node tests/ux/mcp-l1-handshake.e2e.mjs`（C3 `badArgs` 断言） |
| GUI 打开模式下经本地回环 RPC 返回的 `capability_input_invalid` 丢失 `details` | `npx vitest run electron/capabilityCore/mcpRpcError.test.ts` |

### 4. 靶子独立性检查

- 特征测试与 E2E 断言覆盖真实的 `MCP_TOOL_RESOLVER` 工具 schema 与真实 in-Electron stdio 握手（`tests/ux/mcp-l1-handshake.e2e.mjs` C3），不针对内部实现细节，不存在「修对反掉分」。

### 5. 这一整块归谁（P0）

这一整块：MCP 工具入参 JSON Schema 校验与 `capability_input_invalid` 双语错误投影（关联自写登记 `mcp-protocol`）。
归谁：协议与校验引擎归 `@modelcontextprotocol/server@2.3.0`（`fromJsonSchema` / `Server`，`node_modules/@modelcontextprotocol/server/package.json:1`）；近似键与 Zod issue 抽取复用仓库共享核 `electron/shared/agentLane/toolInputIssues.ts:73`；MCP 错误投影唯一主人归 `electron/capabilityCore/mcpToolErrorResults.ts:12` 与 `electron/capabilityCore/mcpInputValidationDetails.ts:1`。
我们哪里绕开了它：原 `electron/capabilityCore/mcpProtocol.ts:122` 在调用 `fromJsonSchema` 后只把扁平字符串塞进 `Error.message` 而未产出结构化 `details`，同时 `mcp-protocol` 仍保留动态目录/审批钩子（因 `registerTool` 暂不支持按 App 语言动态计算 title、入参容忍钩子与统一付费审批闸，计划在 `@modelcontextprotocol/server` 开放动态目录/前置钩子后按 `docs/engineering/self-written.json` 中 `mcp-protocol` 退出条件替换）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 仅改 `generationFailureCopy.ts` 文案或在单个工具里拼报错 | 低 | 会；所有经 `validateToolArguments` 拒收的工具仍不印字段名与可选值 | 低 | 否 |
| 换一种做法 | 保持 `@modelcontextprotocol/server@2.3.0` 校验引擎 + 复用 `toolInputIssues.ts` 的 `closestKey`/`zodIssuesOfError`，在共享核 `electron/capabilityCore/mcpInputValidationDetails.ts` 统一提取/脱敏/渲染被拒字段，并收敛到 `buildToolErrorOutcome` + `mcpRpcError.ts` 透传；顺带把 `validateToolArguments` 迁出 `mcpProtocol.ts` 使其降至 797 行退表 | 中（新增 1 个纯模块 + 单元测试 + 契约） | 不会；所有 MCP 工具校验拒绝均经同一共享边界产出脱敏字段路径与可选值 | 低（严格脱敏+长度封顶，不泄露私有路径或凭据） | **推荐** |
| 删掉 | 删掉 `capability_input_invalid` 脱敏投影、直接透传 `rawMessage` | 低 | 会导致私有路径/内部异常原文泄露给外部宿主（破坏既有安全契约） | 高 | 否 |

### 7. 用户要权衡的核心

在保持 `capability_input_invalid` 零私有信息泄露的前提下，在共享 MCP 错误边界统一提取并渲染脱敏后的被拒字段与可选值，让外部 MCP 客户端能一次看清改哪个字段，同时把 `mcpProtocol.ts` 瘦身至红线以下。

## 特征测试清单（动结构前先锁住）

- `electron/capabilityCore/mcpToolResults.test.ts`（含 `capability_input_invalid` 中英双语、未知字段、无 details 兜底、脱敏与长度封顶）
- `electron/capabilityCore/mcpRpcError.test.ts`（回环 RPC 透传 `details`）
- `electron/capabilityCore/mcpProtocol.test.ts`（`validateToolArguments` 边界契约）
- `tests/ux/mcp-l1-handshake.e2e.mjs`（真实 stdio 进程 C3 断言）
