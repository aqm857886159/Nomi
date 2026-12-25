# 方向检查：付费生成恢复不变量（#251）

**这一处的全图在哪**：表外（涉及打开项目恢复编排、返工门拒后的镜状态派生、画布 open-index 恢复隔离）。

### 0. 一句话根因

恢复编排与状态派生混用了「面向正常准入的 fail-closed 读口 / 原始最大 attempt」，导致重启恢复顺序倒置、被拒返工盖住已出片尝试、以及单条坏画布索引打断整项目恢复。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| #251 Item 1A | `appIntegration.ts` 把 `resumeUnfinishedRuns` 放在 `listRuns` / 观察循环之后 | 启动恢复顺序倒置 |
| #251 Item 1B | `isSemanticSingleShot` 先按 `readyJob` / `attentionJob` 短路，后判 `hasWorkToWatch` | 历史终态覆盖在途任务 |
| #251 Item 2 | `generation.reauthorize` 提前推进 `shot.attemptCount`；`shotCountsTowardBatch` / `deriveProductionShotState` / `resumeOutlook` 直接读取含 `production_gate_rejected` 的 `latestJobForShot` | 返工未批准态污染批次归属与镜头阶段 |
| #251 Item 3 | `recoverOrphans` 与 `listRuns` 直接调用 fail-closed 的 `openCanvasRuns` / `read`，未在恢复边界隔离损坏索引或单条坏目录 | 恢复边界与准入 fail-closed 边界混淆 |

### 2. 为什么这一类会一直出现

「最新一次尝试」同时承担了三个语义：① 最高 attempt 计数（防 jobId/claim 碰撞）；② 鉴权门拒权归属（`decideShotClaim`）；③ 这一镜目前是否有已交付的批次成果（`shotCountsTowardBatch` / `deriveProductionShotState` / `resumeOutlook`）。「读目录/索引」也同时承担了正常准入（必须 fail-closed）与打开项目恢复（单条损坏不能阻塞其余合法 Run）。

#### 三条体验铁律

不适用（本单修复恢复与状态归属不变量，无新增参数、入口清单或交互目标）。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 重开项目时，若存在 `ready` 旧作业 + `polling` 新作业，`settleSingleShotCompleted` 会抢先结算掉在途付费任务 | `electron/capabilityCore/appIntegrationRunObservation.test.ts` |
| 返工门被拒后，已出片镜头从批次总数消失、`deriveProductionShotState` 回 `null`、批次调度找不到原 `ready` job | `electron/productionRun/productionMultiShotSchema.test.ts`、`electron/shared/productionShotPhase.test.ts` |
| `.nomi/canvas-runs/open` 损坏或单条 `canvas-*` 快照损坏时，整个项目列表与其余合法在途画布 Run 无法恢复 | `electron/productionRun/productionRunRepository.test.ts`、`electron/capabilityCore/canvasOpenRunsRecovery.test.ts` |

### 4. 靶子独立性检查

- 三个修复均按不变量（恢复顺序、已付成果保留与 max attempt 保留、恢复隔离且准入 fail-closed）直接编写断言，同时验证反例（非返工 detach、中间失败尝试、`openCanvasRuns`/`read` 仍抛错）。
- 无「修对了反而掉分」的历史冲突；仅更新 `productionMultiShotSchema.test.ts` 中原先锁定「未批准即提前推进 `attemptCount`」的旧断言。

### 5. 这一整块归谁（P0）

这一整块：付费生成 Run 的启动恢复、返工状态派生与画布 open-index 恢复隔离。
归谁：Nomi 唯一领域主人 — `electron/capabilityCore/appIntegrationRunObservation.ts:226`（`reconcileOpenProjectRuns`）、`electron/shared/productionShotJobs.ts:105`（`effectiveJobForShot`）、`electron/productionRun/canvasShotRunIndex.ts:110`（`openCanvasRunsForRecovery`）。
我们哪里绕开了它：原 `appIntegration.ts:381` 内联了无法单测且顺序倒置的恢复循环；`productionShotJobs.ts:120` 与 `productionShotPhase.ts:206` 绕开了未批准返工过滤直接读 `latestJobForShot`；`appIntegrationCanvasShot.ts:788` 与 `productionRunRepository.ts:655` 在恢复/列表里裸调了准入用的 fail-closed `openCanvasRuns`。

**成熟实现对照（必填）**　领域独有的多态付费生成状态机无现成通用库可直接替换。对照 **L1** SQLite/WAL 事务恢复模型（恢复阶段先 replay 再开放观察，单条坏记录隔离而不吞主读路径错误）、**L2** Temporal Workflow History / Reconcile 模式（区分「最新尝试号」与「有效业务结果」并保留 fail-closed 读取）、**L3** 不涉及 UI 原语。开源参考：Temporal TypeScript SDK workflow history replay 语义（https://github.com/temporalio/sdk-typescript）。本次按相同分层把恢复编排、有效作业投影和恢复专用索引包装收成唯一主人。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在每个调用点散落 `try/catch` 和 `errorCode !== 'production_gate_rejected'` 判断 | 极低 | 会，新增读者还会漏判 | 高 | 否 |
| 换一种做法 | 抽出唯一 `reconcileOpenProjectRuns`、`effectiveJobForShot`、`openCanvasRunsForRecovery`，并将 `attemptCount` 推进推迟到审批通过 | 小且聚焦 | 大幅收敛，所有调用方共享唯一边界 | 低 | 是 |
| 删掉 | 删掉崩溃恢复 / 返工 / open-index | 丢失付费任务恢复与性能基线 | — | 不可接受 | 否 |

### 7. 用户要权衡的核心

把「恢复时的单条坏数据容错」与「正常读写的 fail-closed」显式分成两个具名出口，避免为了不炸启动而放松 K3/准入安全边界。

## 特征测试清单

- `electron/capabilityCore/appIntegrationRunObservation.test.ts`（Item 1A/1B）
- `electron/productionRun/productionMultiShotSchema.test.ts`（Item 2 审批前后与拒门端到端）
- `electron/shared/productionShotPhase.test.ts`（Item 2 `ready`/`adopted` 正例与 `canvas_claimed`/中间失败反例）
- `electron/productionRun/productionRunRepository.test.ts`（Item 3 `listRuns` 隔离 + `openCanvasRuns`/`read` fail-closed）
- `electron/capabilityCore/canvasOpenRunsRecovery.test.ts`（Item 3 `recoverOrphans` 隔离 + `canvasOpenRuns` fail-closed）
