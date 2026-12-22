# 方向检查：MCP 目录刷新、取消透传与资源缺失语义收口（G3 + G5 + G11）

**这一处的全图在哪**：表外（整块方案与接 SDK v2 映射在 `docs/plan/2026-10-05-mcp-official-sdk.md`；自写登记条目 `mcp-protocol`，`docs/engineering/self-written.json`）。

### 0. 一句话根因

Nomi 已经接入官方 `@modelcontextprotocol/server` v2，但适配边界各自留了一截旧假设：目录在模块加载期冻结成单份快照，回环 RPC 没把请求 `AbortSignal` 传进通用派发上下文，资源读取把「查无此物」和「服务不可用」折叠成同一枚通用 `InvalidParams`。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `#2023` G3（动态 playbook 不可见/不可调） | `productionPlaybooks.registerProductionPlaybook` 发了 `emitMcpToolCatalogChanged()`，但 `mcpToolCatalog.ts` 在模块加载期冻结 `MCP_TOOL_SNAPSHOT` 与 `listProductionPlaybookNames()` | 适配边界只接通知未刷新读面 |
| `#2023` G5（RPC 取消信号断在 `dispatchAndEnrich` 前） | `rpcServer.ts` 已把 `requestController.signal` 传给确认卡与 `canvas.read`，却漏传给 `dispatchAndEnrich`，且 `DispatchContext` 缺 `signal` | 适配边界丢掉请求上下文信号 |
| `#2023` G11（缺失技能/产物不带 `ResourceNotFoundError`） | `mcpProtocolResources.ts` 对找不到的技能/产物抛通用 `ProtocolError(InvalidParams)`，未用 SDK 自带的 `ResourceNotFoundError` | 适配边界丢掉 SDK 标准错误身份 |

### 2. 为什么这一类会一直出现

`mcp-protocol` 处于从早先手写协议迁移到官方 `@modelcontextprotocol/server` v2 的收尾期：协议帧与取消生命周期已经由 SDK `Server` 接管，但下游 Nomi 自己的工具目录、回环 RPC 派发、资源查询映射三段胶合代码仍是各自接进来的。每当协议层或注册表新增一条运行时能力（动态 playbook、长轮询/素材转码中止、区分资源不存在与故障），只改发射端或只改单个路由就会在另一端的适配层漏接。

三条体验铁律：不适用（属于 MCP 协议/RPC 传输边界，不涉及创作者画布参数或界面点击预期）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 后续新增动态能力/playbook 后，`tools/list` 仍吐出启动期旧枚举，`tools/call` 拒掉合法新值 | `npx vitest run electron/capabilityCore/mcpToolCatalog.test.ts` |
| 客户端在 `asset.import` 或 `production.events` 长轮询中途断连，主进程继续转码或空等完整 `waitMs` | `npx vitest run electron/capabilityCore/rpcServerCancel.test.ts` |
| 外部 MCP 客户端收到 `-32602` 却看不到 `data.uri`，无法通过 SDK `ResourceNotFoundError.isInstance` 区分缺资源与服务端异常 | `npx vitest run electron/capabilityCore/mcpProtocolResources.test.ts` |

**复查日 2026-12-31**：复查上述三套回归测试与 `mcpWireContract.test.ts` 在 CI 持续全绿，确认无新的绕过 `MCP_TOOL_RESOLVER`、`dispatchAndEnrich` 或 `ResourceNotFoundError` 的并行分支。

### 4. 靶子独立性检查

- 三个回归套件均基于公开线协议/入口契约构造（真实 `createMcpProtocol` JSON-RPC 帧、真实 `startRpcServer` HTTP 中断、SDK `ProtocolError.fromError` + `ResourceNotFoundError.isInstance` 品牌还原）。
- 本次先行写红三套目标测试并观察其在未修前红灯（缺枚举、未收 `AbortSignal`、缺 `{ uri }`），且包含正常请求/合法读取的正向断言以防「全部拦下」假绿。

### 5. 这一整块归谁（P0）

这一整块：MCP 工具目录动态投影、请求取消透传与资源读取错误规范化（自写登记 `mcp-protocol`，状态 `to-replace`）。
归谁：官方 `@modelcontextprotocol/server` 2.3.0（`Server`、`ProtocolError`、`ResourceNotFoundError`、`ctx.mcpReq.signal`，文档 https://ts.sdk.modelcontextprotocol.io/v2/ 与 https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation ）；以及 Nomi 唯一派发与目录主人 `electron/capabilityCore/mcpToolCatalog.ts:434`（`MCP_TOOL_RESOLVER`）、`electron/capabilityCore/mcpResultEnrichLive.ts:69`（`dispatchAndEnrich`）、`electron/capabilityCore/mcpProtocolResources.ts:42`（`registerMcpResourceAndPromptHandlers`）。
我们哪里绕开了它：`electron/capabilityCore/mcpToolCatalog.ts` 原第 401–425 行在加载期永久冻结 `MCP_TOOL_SNAPSHOT` 绕开了动态目录刷新；`electron/capabilityCore/rpcServer.ts` 原第 395–419 行调 `dispatchAndEnrich` 漏传 `requestController.signal`；`electron/capabilityCore/mcpProtocolResources.ts` 原第 74–75 行直接抛普通 `ProtocolError(InvalidParams)` 绕开了 SDK `ResourceNotFoundError`；`mcp-protocol` 登记中剩下的胶合（动态按语言/租约投影、本地回环 HTTP 鉴权、宿主配置文件迁移）因领域约束目前无法整包替换，待各宿主全面切至 Streamable HTTP 且不再依赖本地回环桥接时再移除剩余 `to-replace` 桥段（预计 `mcpHttpBridge.ts` 随宿主升级下线时一并复审）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在单点调用里手写特例补丁（只刷新某次 `tools/list` 字符串、只给 `asset.import` 单独加监听、只对某一个技能 URI 拼 `{ uri }`） | 小 | 会，新的动态注册/取消路线/产物类型照样漏 | 局部补丁与测试漂移 | 否 |
| 换一种做法 | 接入 `@modelcontextprotocol/server` 2.3.0 原生 `ResourceNotFoundError`（https://ts.sdk.modelcontextprotocol.io/v2/ ）并在唯一边界收口：`MCP_TOOL_RESOLVER` 按 `listProductionPlaybookNames()` 与目录事件缓存刷新，`DispatchContext.signal` + `throwIfRequestAborted` + `pollWithBackoff(signal)` 统一透传取消 | 需补根因合同与概念登记 | 同一类不会再从已有工具/资源/RPC 路线冒出 | 需确保 `mcpHttpServer.ts` / `mcpHttpBridge.ts` 与既有 4 参数调用兼容 | 是 |
| 删掉 | 删掉动态 playbook 注册、RPC 取消或 `resources/read` 资源暴露 | 丢掉动态流程、取消中止与技能/产物读取能力 | 不会，但直接破坏创作者与外部 Agent 能力 | 功能回退，不可接受 | 否 |

### 7. 用户要权衡的核心

无功能回退：不增加任何新配置，沿用官方 SDK 错误品牌与 Nomi 单源派发边界即可一次修复三处泄漏，无需用户拍板。

## 特征测试清单

- `electron/capabilityCore/mcpToolCatalog.test.ts`：未变更引用缓存稳定；`registerProductionPlaybook` 后有序枚举与 `tools/list` / `tools/call` 同步生效。
- `electron/capabilityCore/rpcServerCancel.test.ts`：正常 RPC 请求照常通过且收非中止信号；HTTP 中止经 `dispatchAndEnrich`、`dispatch`、`asset.import`、`production.events`、`generationDispatcher` 立即收敛为 `capability_cancelled`。
- `electron/capabilityCore/mcpProtocolResources.test.ts`：缺失技能/产物返回 `ResourceNotFoundError`（含 `{ uri }` 与 `isInstance` 还原），非法 URI 与服务不可用保留 `ProtocolError(InvalidParams)`。
- `electron/capabilityCore/mcpWireContract.test.ts`、`electron/capabilityCore/mcpProtocol.test.ts`、`electron/capabilityCore/rpcServer.test.ts`：全量特征回归。

## 2026-12-21 复查工具目录的发布结果

外部助手需要从清单直接起草、修改指定镜头并安全核对未知提交。主线将时间轴读取并入 `nomi_read` 后，分支新增的两个取消工具仍须单列。合并时只看两侧工具数会漏掉说明重复和字段变动。首次实测英文清单 48,074 字节，超过 47,174 字节的预算。压缩说明又让 `reconcile` 丢了必填 `outcome` 的提示。

沿用 `MCP_TOOL_RESOLVER` 统一发布。草稿的嵌套参数引用顶层 `parameters`，将模型选取和编辑地址写在工具说明里，给出包含租约的起草示例。保留核对的必填提示与专用取消入口。提高上限会让每次发现都携带重复信息，合回控制工具又会让暂停和取消共享风险标记。

2027-01-03 用 `check:mcp-payload` 和 `mcpWireContract.test.ts` 复核双语清单，用 `mcpToolResults.test.ts` 与 `mcpModelIdentityVocabulary.test.ts` 复核可执行示例、缺失结果的拒绝和取消隔离。任一语言超预算、合法起草失败或普通控制能取消时重开。

## 2026-12-22 合并后复查

主线的多镜编辑测试发现，压缩说明后只展示字段的宿主看不到镜号来源。保留工具说明里的顶层定位规则，在同一个编辑 schema 的 `shotId` 上标明取自 `shots[].shotId`。缩短重复说明可以保留字段提示和原预算。标题校验只读名称、标题和双语标题，避免新增取消工具的派发类型干扰缺标题检查。

2027-01-03 一并复查 `productionGenerationOperationStore.test.ts`、`mcpModelIdentityVocabulary.test.ts` 和 `mcpToolCatalog.test.ts`。字段来源缺失、修改模型时丢失目标镜号、空标题通过或正常目录被拒绝，任一出现即重开。
