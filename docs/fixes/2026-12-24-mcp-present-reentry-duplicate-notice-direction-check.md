# 方向检查：`present` 在途重入回 `observe` 与 `create` 重复在途提醒

**这一处的全图在哪**：表外（ACP S1 `docs/plan/2026-10-02-acp-agent-host.md` §2.5 / §3）。

### 0. 一句话根因

外部宿主对同一 `operationId` 在全部镜头已在途时重入 `present` 只收到 `GenerationScopeRefusal` 而非幂等 `observe`，且 `create` 在同内容运行已在途时不作非阻塞提醒，导致助手在重试或重提时缺少明确信号。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| Mac1 `#1924#issuecomment-8011622441` (1) | `generationDispatcher.ts` 未在 `GenerationScopeRefusal` 上判断「同 `operationId`、全镜在途、内容未改」 | 重入幂等判定缺位 |
| Mac1 `#1924#issuecomment-8011622441` (2) | `create` 回执未对照项目内同冻结内容且仍在途的 Run | 花钱前重复提醒缺位 |

### 2. 为什么这一类会一直出现

`GenerationPresentation` 未记录打开时的 `shotRevisions`，因此无法在同毫秒或编辑后无歧义证明「内容未改过」；而 `create` 入口拿不到项目内其他在途 Run 列表。

#### 三条体验铁律

| 铁律 | 适用情况 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用：本次不改意图抽取与草稿参数 | — |
| ⑪ 能选到 | 不适用：本次不改模型档案清单 | — |
| ⑫ 点了=以为的 | 适用：创作者已点生成且内容未改时，同 `operationId` 重入只回 `observe` 不再重复提交；内容改过必须拒绝并重走看卡 | `electron/capabilityCore/acpS1NonBlockingParity.test.ts`（Mac1 Case 1 / 2 / 2b / 2c / 3 / 3b） |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| `full_auto` 重试 `present` 时被 `GenerationScopeRefusal` 打回而非回 `observe` | `acpS1NonBlockingParity.test.ts` Case 3 断言连发与并发重试均回 `observe` 且仅提交 1 次 |
| 同内容草稿在上一单仍在途时被新建而无任何提醒 | `acpS1NonBlockingParity.test.ts` Case 3b 断言不拦创建且 `notice` 点名在途 `<operationId>` |

### 4. 靶子独立性检查

- 需求来自 Mac1 真机评审评论 `#1924#issuecomment-8011622441`。
- 新增测试同时锁住：开卡单卡不重提、在途未改回 `observe`、在途改稿拒收、缺 `shotRevisions` 旧数据 fail-closed、`direct` 并发仅提交 1 次、`create` 非阻塞提醒与不同内容/已取消不提醒。

### 5. 这一整块归谁（P0）

这一整块：MCP `present` 在途重入幂等与 `create` 重复在途非阻塞提醒
归谁：我们唯一的主人 `electron/capabilityCore/generationDispatcher.ts:388`（`idempotentObserveOnReentry`）、`electron/productionRun/productionGenerationPresentationEdits.ts:116`（`shotRevisions` 快照）与 `electron/productionRun/productionGenerationOperationStore.ts:181`（`findGeneratingDuplicate`，复用 `electron/productionRun/productionGenerationAuthorization.ts:90` 的 `stableAuthorizationJson`）
我们哪里绕开了它：原实现没有在 `GenerationPresentation` 上落盘 `shotRevisions`，也没有在 `productionGenerationOperationStore` 暴露基于现有冻结字段的在途去重提醒查询

**成熟实现对照（必填）**：Stripe Idempotency / Temporal Workflow Execution Reuse 与 MCP Tasks 规范（`https://modelcontextprotocol.io/specification/2025-11-25`）均区分「同操作 ID 的幂等重入观察」与「新请求创建时的业务侧提醒」。本层按镜头 `revision` 守付费确认边界与「不拦 `create` 只提醒」属于 Nomi 独有花钱语义，直接复用仓库既有的 `stableAuthorizationJson` 与 `generationPresentationOutcome`，不新造指纹、不设时间窗口。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只在工具描述里提醒模型别重试 | 仍会报错或漏提醒 | 会 | 高 | 不推荐 |
| 换一种做法 | `present` 记录 `shotRevisions` 并在 `GenerationScopeRefusal` 严格三条件全满足时回 `observe`；`create` 经 `stableAuthorizationJson` 对比在途冻结内容只附加 `notice` 不拦 | 小幅单源改动（无新哈希、无时间窗） | 在当前主路径封闭 | 极低 | 推荐 |
| 删掉 | 删掉 `create` 新建或重入路径 | 违反「`create` 不拦」约束 | 不会，但伤害创作者控制权 | 高 | 不推荐 |

### 7. 用户要权衡的核心

内容一字未改且全镜已在途时只回 `observe` 不重复扣费；只要改过一字或缺乏修订快照就必须重新看卡，新建同内容草稿只提醒不拦截。

## 特征测试清单

- `electron/capabilityCore/acpS1NonBlockingParity.test.ts`（`handles Mac1 re-entry: open card stays single, in-flight unchanged returns observe, edited content refuses, and duplicate create notifies non-blockingly`）
