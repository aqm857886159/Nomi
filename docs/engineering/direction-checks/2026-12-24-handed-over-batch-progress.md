# 方向检查：外部批次交接给画布后的进度单源投影（2026-12-24）

## 1. 触发原因
- `electron/capabilityCore/generationDispatcher.ts`、`generationGateProjections.ts`、`mcpOperationResult.ts`、`productionRunService.ts` 等文件近 14 天修复次数达到阈值。
- 根因：D2 Step 3 / ACP S1 将外部多镜生成改为「父 `ProductionRun` 保持 `draft`，每镜作为独立画布单镜 `ProductionRun` 执行」后，读面没有同步收敛出单一进度主人。

## 2. 症状与类根因
- 外部 Agent 开 6 镜并全部生成完成后：
  - `nomi_read(target="run")` 仍读父 Run 自己的旧阶段与预算，报「草稿 · 预算上限 0 · 已花费 0 · 下一步：定创意方向（尚未花费）」。
  - `nomi_read(target="operation")` 有另一套重复的 `handOvers` 循环，且 `generationDispatcher.ts` 把已完成状态硬覆盖成 `view_output`，不提示 `arrange_storyboard_to_timeline`。
- 类根因：缺少「这一批做到哪了」的单一纯函数主人，多个读面各自推导且相互漂移。

## 3. 方向判断（保留 / 替换 / 删除）
- **选：收成唯一纯函数主人（`shared-core`），删除重复逻辑**。
  - 在 `electron/shared/productionGenerationPresentation.ts` 定义 `knownRunBudget`（自 `productionRunProjections.ts` 迁入并原路再导出）与 `projectHandedOverBatchProgress`。
  - 在 `electron/capabilityCore/mcpToolResultsRunHints.ts` 定义双语 `formatBatchProgressLines`。
  - 删除 `electron/capabilityCore/generationGateProjections.ts` 中重复的 `presentations`/`handOvers` 循环。
  - `generationDispatcher.ts`、`mcpToolResultsRunRead.ts`、`mcpOperationResult.ts` 全部只消费 `batchProgress`，不再硬覆盖 `nextAction`。
- **不选**：只改 `mcpToolResultsRunHints.ts` 的草稿文案（会误伤真正未开始的草稿，且双读面仍会继续漂移）。
- **外部工具表字节约束**：不修改任何工具说明或 schema（`tools/list` 净增 0 字节）。

## 4. 特征测试与回归判据
- `electron/capabilityCore/handedOverBatchProgress.test.ts`：
  - 6/6 完成（含实付已结算与 `reserved > 0` 两种真实账本）中英双轨：两读面均不出现「尚未花费」「定创意方向」，返回全部 6 个 `nodeId`、预算/上限与 `arrange_storyboard_to_timeline`。
  - 5 完成 + 1 运行中 / 1 未提交：两读面均不得提示可排片。
  - 打开的确认卡（`awaiting_user`）：两读面一致，不误报「定创意方向」。
  - 真正未开始的草稿（无 `presentations`）：照旧报草稿 / 「定创意方向（尚未花费）」。
- `dispatchSemanticGeneration` 保留 `arrange_storyboard_to_timeline`，不再被覆盖为 `view_output`。

### 5. 这一整块归谁（P0）

这一整块：外部 Agent 读取「已交给画布的多镜生成批次」做到哪了、花了多少、下一步做什么。
归谁：我们唯一的主人 `electron/shared/productionGenerationPresentation.ts:413`（`projectHandedOverBatchProgress`）与 `electron/capabilityCore/mcpToolResultsRunHints.ts:171`（`formatBatchProgressLines`）。
我们哪里绕开了它：`electron/productionRun/productionRunProjections.ts:107` 此前只读父 Run 自己的 `status`/`budget`/`stages`（忽略 `handOvers` 与子画布 Run），`electron/capabilityCore/generationGateProjections.ts:276` 另写了一套重复的 `handOvers` 循环且不带 `nodeIds`/预算，`electron/capabilityCore/generationDispatcher.ts:416` 把已完成状态硬覆盖成 `view_output`。
