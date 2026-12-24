# 方向检查：部分交接时 `nomi_read` 漏报未提交镜头（`unsubmittedShots`）

**这一处的全图在哪**：表外（ACP S1 `docs/plan/2026-10-02-acp-agent-host.md` §2.5 / §3）。

### 0. 一句话根因

`handleReadOperation` 只读取最后一次出价 `presentations.at(-1).handOvers`，从未对照草稿里全部纳入镜头 `current.shots`（`included !== false`）与历史各轮已受理交接，导致部分交接关单后把未提交镜头静默归零并误报 `succeeded / view_output`。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| Mac1 `#8010503610` Item 2 | `generationGateProjections.ts:276-337` 只遍历 `latest.handOvers` 且不与 `current.shots` 对账 | 状态投影只看末轮快照、漏看计划全集 |
| `mcpOperationResult.ts:22-25` | `isOperationTerminal` 仅认 `succeeded/failed/needs_attention/cancelled`，没有 quiescent 的部分完成态 | 终态词表缺「部分完成且无在途」一档 |

### 2. 为什么这一类会一直出现

草稿在 D2 第③步可以多轮部分勾选交接给画布，而 `handleReadOperation` 把「最后一轮卡片关单后的交接子集」当成「整份草稿的结果」。

#### 三条体验铁律

| 铁律 | 适用情况 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用：本次不改意图抽取与草稿参数 | — |
| ⑪ 能选到 | 不适用：本次不改模型档案清单 | — |
| ⑫ 点了=以为的 | 适用：创作者只勾选第 1 镜生成并关单后，外部助手读到的状态必须诚实区分已完成镜与未提交镜 | `electron/capabilityCore/acpS1NonBlockingParity.test.ts`（`reports unsubmittedShots across all presentations without claiming full success`） |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 3 镜草稿只交接第 1 镜并完成后，`nomi_read` 报 `succeeded / view_output`，助手漏拍第 2–3 镜 | `acpS1NonBlockingParity.test.ts` 断言 `executionState === "partial"`、`unsubmittedShots === ["shot-2", "shot-3"]` |
| 第 1 轮交接镜 1、第 2 轮交接镜 2 后，读面忘记镜 1 或误报 `not_started` | `acpS1NonBlockingParity.test.ts` 多轮用例断言仅剩 `["shot-3"]` 未提交 |

### 4. 靶子独立性检查

- 问题由真机验收 `#8010503610` Item 2 报出，非本次实现自造。
- 断言同时覆盖 `handleReadOperation`、`isOperationTerminal` 与 `operationOutcome` 文本/结构化输出。

### 5. 这一整块归谁（P0）

这一整块：多镜草稿跨多轮部分交接后的操作状态读面（`nomi_read`）
归谁：我们唯一的主人 `electron/capabilityCore/generationGateProjections.ts:257`（`handleReadOperation`）与 `electron/capabilityCore/mcpOperationResult.ts:22`（`isOperationTerminal`）
我们哪里绕开了它：`electron/capabilityCore/generationGateProjections.ts:286-288` 仅读取 `latest.handOvers` 而未聚合全部 `current.presentations`，也未对照 `current.shots` 计算 `unsubmittedShots`

**成熟实现对照（必填）**：Temporal Workflow 局部完成/取消与 MCP Tasks 规范（`https://modelcontextprotocol.io/specification/2025-11-25`）及本仓库 `electron/shared/productionGenerationPresentation.ts:255`（`standingShotIds` / `shotEverSent`）均以完整计划与跨轮历史账本为准，而非仅读最后一次交互快照。本层按镜头花钱与未提交草稿语义属于 Nomi 独有领域约束，保持单文件纯投影实现。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 仅在提示文本里补提醒 | 仍误报 `succeeded / view_output` | 会 | 高 | 不推荐 |
| 换一种做法 | 在唯一读面 `handleReadOperation` 聚合全轮 `presentations` 并对照 `current.shots` 计算 `unsubmittedShots`，新增 quiescent `partial` 态并纳入 `isOperationTerminal` | 2 个生产文件净增 +16 行 | 在该读面内封闭 | 极低 | 推荐 |
| 删掉 | 删掉部分勾选交接能力 | 破坏用户拍板的逐镜决定 | 不会，但回退产品功能 | 高 | 不推荐 |

### 7. 用户要权衡的核心

部分镜头已完成、剩余镜头尚未提交时，宁可明报 `partial` 与 `unsubmittedShots`，也绝不把半成品批次报成 `succeeded`。

## 特征测试清单

- `electron/capabilityCore/acpS1NonBlockingParity.test.ts`（`reports unsubmittedShots across all presentations without claiming full success`）
