# 方向检查：声明式付费创建禁止运行时兜底生成幂等键

**这一处的全图在哪**：表外。目录驱动付费创建共经三条交接：手动运行与画布提交入口 `electron/runtime.ts`（`dispatchTask` / `executeProfileOperation`）、画布传输桥 `electron/capabilityCore/canvasTransportProvider.ts`（`createCanvasTransportProvider`）与目录生成执行器 `electron/capabilityCore/apimartGenerationProvider.ts`（`submitForSelection`），三者共用 `electron/shared/generationIdempotencyKey.ts`（`BoundIdempotencyKey` / `requireBoundIdempotencyKey`）并在 `electron/vendor/vendorHttp.ts`（`requestVendor`）发送唯一 `Idempotency-Key`。

### 0. 一句话根因

在声明了 `idempotency` 的操作上允许引擎或传输入口缺省时临时生成 `crypto.randomUUID()`，等于让未绑定持久化付费身份的重试在服务端被识别为两笔全新请求，造成重复扣费风险。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 此前 `electron/runtime.ts` 与相关画布/参考修复 | 在同一任务执行入口持续叠加运行时兜底与局部兼容 | 入口边界缺类型与运行时强约束、靠局部兜底掩盖缺键 |
| 本次 PR1 审计意见（禁止运行时 UUID 兜底） | `executeProfileOperation`、`dispatchTask` 与 `submitForSelection` 对缺键回退 `randomUUID()`，且 `canvasTransportProvider.submit` 丢弃 `idempotencyKey` | 持久化付费身份未穿透至 HTTP 创建边界 |

### 2. 为什么这一类会一直出现

`runtime.ts` 同时服务无幂等声明的既有通道与声明了幂等的新通道，`canvasTransportProvider` 又在两台引擎之间转发请求；若不在类型与唯一解析边界把「声明幂等即必须持有持久化 `BoundIdempotencyKey`」设为不可表达的约束，调用链任一环节漏传都会被运行时 `randomUUID()` 静默吞掉，直到重放时重复扣费。三条体验铁律：不适用（不涉参数抽取、模型档案清单或画布点击预期，仅守住按次花钱幂等身份）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 任一声明 `create.idempotency` 的模型缺键重试时换发新 UUID，导致供应商重复扣费 | `electron/vendor/vendorHttp.test.ts`（含 `@ts-expect-error` 与零出网反例）、`electron/capabilityCore/apimartGenerationProvider.test.ts` 与 `electron/capabilityCore/generationProviderBootstrap.test.ts` 缺键即抛错、零 HTTP 出网 |
| 画布经 `ProductionRun` 走 `canvasTransportProvider.submit` 时丢失外层已持久化的幂等键 | `electron/capabilityCore/canvasTransportProvider.test.ts` 验证 `submit(request, key)` 将键透传至 `payload.request.extras.idempotencyKey` |

### 4. 靶子独立性检查

- 尺子是 `VendorRequestOptions` 编译期类型约束（`@ts-expect-error`）、本地 HTTP 回环零调用断言与 `electron/capabilityCore/apimartGenerationProvider.test.ts` 字节兼容回归，与业务实现独立。
- 无「修对了反而掉分」的先例；仅保留同步响应本地 `taskId` 的 `remote || randomUUID()`（非出网幂等键）。

### 5. 这一整块归谁（P0）

这一整块：声明式 `create.idempotency` 付费出网的持久化幂等键校验与类型绑定。
归谁：唯一键校验与品牌类型归 `electron/shared/generationIdempotencyKey.ts:4-15`（`BoundIdempotencyKey` / `requireBoundIdempotencyKey`）；HTTP 重放传输归 `electron/vendor/vendorHttp.ts:130-169`（`VendorRequestOptions` / `requestVendor`）；两台引擎创建入口分别归 `electron/runtime.ts:171-320`、`electron/capabilityCore/apimartGenerationProvider.ts:457-495` 与 `electron/capabilityCore/canvasTransportProvider.ts:100-112`。
我们哪里绕开了它：此前在 `runtime.ts` 与 `apimartGenerationProvider.ts` 绕开上游持久化身份使用 `randomUUID()` 兜底，并在 `canvasTransportProvider.ts` 忽略第二个参数；现已全部删除兜底并统一经 `requireBoundIdempotencyKey` fail-closed 拦在出网之前。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 仅在某个分支里加空串判断，仍保留 `randomUUID()` 兜底 | 小 | 会：重放或漏传键时继续静默生成新 UUID 导致双扣 | 高 | 否 |
| 换一种做法 | 删掉两台引擎全部幂等键 `randomUUID()` 兜底；抽出唯一 `BoundIdempotencyKey` 与 `requireBoundIdempotencyKey` 在编译期和出网前同时阻断；补齐 `canvasTransportProvider` 参数透传 | 小 | 不会：未声明幂等的既有通道零变化；声明幂等却缺键在 TS 与运行时同时失败、零 HTTP 出网 | 低（11 个测试套件 257/257 通过、5 份 typecheck 通过） | 是 |
| 删掉 | 放弃通用 `HttpOperation.idempotency` | 后续支持幂等重放的通道无法安全重试 | 会退化为盲目超时报错或人工对账 | 高 | 否 |

### 7. 用户要权衡的核心

未声明 `idempotency` 的既有通道行为保持完全不变；声明 `idempotency` 的创建操作必须携带持久化生成的幂等键，宁可在出网前报错阻断，也绝不临时拼新键重发造成重复扣费。

## 特征测试清单

- `electron/vendor/vendorHttp.test.ts`：`@ts-expect-error` 验证非品牌字符串或缺键无法开启 `retryOnIdempotentFailure`，运行时空串 / `\r\n` 报错且零出网。
- `electron/capabilityCore/apimartGenerationProvider.test.ts`：声明 `create.idempotency` 却未传键时抛出 `CatalogGenerationProviderError` 且零 HTTP 请求。
- `electron/capabilityCore/generationProviderBootstrap.test.ts`：`executeProfileOperation` 与 `runTask` 对声明幂等但缺键的场景在本地上传与请求之前直接失败、零 `fetch`。
- `electron/capabilityCore/canvasTransportProvider.test.ts`：`submit(request, idempotencyKey)` 自动补全 `payload.request.extras.idempotencyKey` 且不覆盖已有键。
