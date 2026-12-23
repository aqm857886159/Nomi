# 方向检查：`list_models` 未命中误报成功 & `exhausted()` 丢失连败归因

**涉及文件**：`electron/agentLane/laneModelRead.mts`、`electron/agentLane/laneRepeatedFailure.mts`

## 1. 现象与根因

1. `list_models` 查不存在或歧义的模型名时（`unknown_model_identity` / `ambiguous_model_vendor`），返回 `{ content, details: { errorCode, ... } }` 但缺 `isError: true`。Pi 1.10.0 将其记为成功工具调用，导致连败计数被清零且遥测看不到模型查名失败。
2. `laneRepeatedFailure.mts` 用单个 `lastTool` 记录最后失败的工具。工具 A 撞满熔断（同参 2 次或渐进 5 次）后，若工具 B 偶发失败 1 次，`lastTool` 被覆盖为未撞满的 B，`exhausted()` 返回 `undefined`，转提问时丢失 A 的重试次数与合法值提示。同时顶部注释仍写旧阈值「3」。

## 2. 修复方向（源头无错）

- `laneModelRead.mts`：保留既有 `content` / `details` 结构（不破坏 MCP / 应用内双面一致契约），在 `!found.ok` 时显式置 `isError: true`（利用 `@earendil-works/pi-agent-core` `AgentToolResult.isError` 原生字段）。
- `laneRepeatedFailure.mts`：用按插入序维护的 `blockedOrder: Set<string>` 取代单槽 `lastTool`，只在工具真的撞满时置尾，自身成功或 `reset()` 时移除；`exhausted()` 始终读 `blockedOrder` 尾部仍撞满的工具。

## 3. 预测与验证

- 预测：查不存在/歧义模型名不再清零 `list_models` 连败计数；`A 撞满 -> B 失败 1 次` 后 `exhausted()` 仍返回 A 的次数与合法值。
- 验证：`laneRepeatedFailure.test.ts`（10/10）、`modelSpecParity.class.test.ts`（15/15）、`laneDesktopAvailableModels.test.ts`（3/3）、`laneOutboundWireEvidence.test.ts`（12/12）。

## 5. 归属与绕开位置

这一整块：原生工具错误标记与回合内连续失败熔断归因。
归谁：`@earendil-works/pi-agent-core` 的 `AgentToolResult.isError` 原生契约（`node_modules/@earendil-works/pi-agent-core/dist/types.d.ts:55,65`）与 `electron/agentLane/laneRepeatedFailure.mts:99-159`。
我们哪里绕开了它：`electron/agentLane/laneModelRead.mts:87` 在 `unknown_model_identity` / `ambiguous_model_vendor` 时漏传 `isError: true`，导致上游把查名失败记作成功；`electron/agentLane/laneRepeatedFailure.mts:101,153-157` 用单槽 `lastTool` 覆盖了已撞满工具 A 的归因。
