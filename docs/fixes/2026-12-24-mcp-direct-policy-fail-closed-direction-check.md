# 方向检查：MCP 非阻塞出卡与直接生成策略收口（REV-ACP-S1-01）

**这一处的全图在哪**：表外（ACP S1 `docs/plan/2026-10-02-acp-agent-host.md` §2.5 / §3）。

### 0. 一句话根因

`finalizePresentedPlan` 在 `present` 写入 `policySnapshot.mode === "direct"` 之后才校验宿主可信度与交接依赖，且在 `withHandedOverAttempts` 读取关联 `canvasRunId` 后没有复查 `readFailed`，导致这两条路径的 fail-closed 没有在第一时间把卡标成 `policyDecisionState: "failed"`。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| REV-ACP-S1-01 缺陷 1 | `generationDispatcher.ts` 在不可信宿主/缺 `handOverToCanvas` 时仍向 `present` 传 `approvalPolicy`，且提前 `return baseResult` 未调 `markFailed()` | 策略写入与资格检查顺序倒置 |
| REV-ACP-S1-01 缺陷 2 | `withHandedOverAttempts(run, readRunSafely)` 内部读关联 `canvasRunId` 抛出时置位了 `readFailed`，调用处未二次检查 `readFailed` | 失败标志未被所有读点消费 |
| REV-ACP-S1-01 缺陷 3 | `stalePresentationSweep.test.ts` 仍断言 `"semantic-mcp"` 不收回 | 测试滞后于单源 `usesPendingSpendCard` |

### 2. 为什么这一类会一直出现

「写下 `direct` pending 状态」和「判定是否有资格/是否读齐了全部交接账本」发生在两个相邻步骤里；只要任何一个分支提前返回或漏读 `readFailed`，卡片就会等到 `policyDecisionDeadlineAt` 过期才露出来。

#### 三条体验铁律

| 铁律 | 适用情况 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用：本次不改参数意图抽取 | — |
| ⑪ 能选到 | 不适用：本次不改模型档案清单 | — |
| ⑫ 点了=以为的 | 适用：创作者预期不可信宿主或读账本失败时立刻看到待确认卡，而非静默等待或自动扣费 | `electron/capabilityCore/mcpSemanticGenerationConfirmation.test.ts` 断言 `projectPendingSpendConfirm(persisted)` 立即可见 |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 不可信宿主在 `direct` 档位下调用 `nomi_operation_gate`，卡被 `policyDecisionDeadlineAt` 压住 30s 不显示 | `mcpSemanticGenerationConfirmation.test.ts` `{ direct: true, trusted: false }` 断言 `projectPendingSpendConfirm(persisted)` 立即可见 |
| 关联 `canvasRunId` 读盘失败时，刹车统计静默漏算历史失败次数并可能误走自动交接 | `mcpSemanticGenerationConfirmation.test.ts` `canvas-run-read-error` 断言 `handOver` 0 次调用、`markPolicyDecisionFailed` 1 次调用 |

### 4. 靶子独立性检查

- 缺陷由独立评审线 `REV-ACP-S1-01` 指出，非实现线自审。
- 新增与收紧的断言均为真实用户可见结果（`projectPendingSpendConfirm` 立即可见、读失败零交接、`semantic-mcp` 重启收回）。

### 5. 这一整块归谁（P0）

这一整块：MCP `nomi_operation_gate phase=request` 的非阻塞出卡与直接生成策略收尾
归谁：我们唯一的主人 `electron/capabilityCore/generationDispatcher.ts:435`（`finalizePresentedPlan`）与 `electron/shared/productionGenerationPresentation.ts:304`（`usesPendingSpendCard`），参考外部规范 `https://developers.openai.com/codex/mcp`
我们哪里绕开了它：`electron/capabilityCore/generationDispatcher.ts:384` 未在传入 `approvalPolicy` 前核验宿主可信度与 `handOverToCanvas`，且 `electron/capabilityCore/generationDispatcher.ts:482` 在 `withHandedOverAttempts` 后未复查 `readFailed`

**成熟实现对照（必填）**：Codex MCP 文档（`https://developers.openai.com/codex/mcp`）明确宿主对工具调用设有限时超时；本仓库既有的 `pi` lane（`electron/capabilityCore/generationTransportAdapters.ts:439`）与 `PendingSpendConfirm`（`electron/productionRun/productionPendingSpend.ts:90`）已经实现了「先落节点、出卡即返回、读失败 fail-closed」的单引擎。保留本层薄编排属于 Nomi 独有的按镜头花钱与人证语义约束，不自写通用协议层（已使用官方 `@modelcontextprotocol/server@2.5.0`）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `generationDispatcher.ts` 收口 `approvalPolicy` 准入、前置 `markFailed`、复查 `readFailed` 并补齐单测 | 改动极小（3 个源码/测试文件） | 在本边界内已封闭 | 极低 | 推荐（REV-ACP-S1-01 增量修复） |
| 换一种做法 | 另建 MCP 专用的策略状态机 | 新增并行版，违反 P1 | 会产生双轨漂移 | 高 | 不推荐 |
| 删掉 | 删掉 MCP 直接生成策略交接 | 失去全自动档位与 `pi` lane 的一致性 | 不会，但回退用户能力 | 中 | 不推荐 |

### 7. 用户要权衡的核心

花钱路径宁可立刻退回付费卡等人点，也绝不在宿主不可信或账本未读齐时替用户决定或让卡片沉默 30 秒。

## 特征测试清单

- `electron/capabilityCore/mcpSemanticGenerationConfirmation.test.ts`（含 `{ direct: true, trusted: false }` 与 `canvas-run-read-error`）
- `electron/productionRun/stalePresentationSweep.test.ts`（`semantic-mcp` 收回、`canvas` 不收回）
- `electron/capabilityCore/acpS1NonBlockingParity.test.ts`
