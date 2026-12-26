# 方向检查：`list_models` 未命中误报成功 & `exhausted()` 丢失连败归因

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

**涉及文件**：`electron/agentLane/laneModelRead.mts`、`electron/agentLane/laneTools.mts`、`electron/agentLane/laneHostRecovery.mts`、`electron/agentLane/laneRepeatedFailure.mts`

## 1. 现象与根因

1. `list_models` 查不存在或歧义的模型名时（`unknown_model_identity` / `ambiguous_model_vendor`），返回 `{ content, details: { errorCode, ... } }` 但缺 `isError: true`。Pi 1.10.0 将其记为成功工具调用，导致连败计数被清零且遥测看不到模型查名失败。且仅补 `isError: true` 不登记 `rememberToolFailure` 时，宿主 `settleLaneToolResult`（`laneHostRecovery.mts:155-180`）会把它误判成未登记的原生异常，并用通用 `tool_execution_failed` 覆盖掉 `content` 与 `details`。
2. `laneRepeatedFailure.mts` 用单个 `lastTool` 记录最后失败的工具。工具 A 撞满熔断（同参 2 次或渐进 5 次）后，若工具 B 偶发失败 1 次，`lastTool` 被覆盖为未撞满的 B，`exhausted()` 返回 `undefined`，转提问时丢失 A 的重试次数（`askReason` 仅消费 `exhausted().attempts`）。同时顶部注释仍写旧阈值「3」。

## 2. 修复方向（源头无错）

- `laneTools.mts`：导出既有 `rememberToolFailure`（不另建登记表）。
- `laneModelRead.mts`：在 `!found.ok` 时同步登记 `rememberToolFailure(toolCallId, ...)` 并显式置 `isError: true`，保留原始 JSON `content`（含 `errorCode` / `candidates` / `recoveryActions`），让 `settleLaneToolResult` 准确记录结构化失败、更新熔断计数与遥测码。
- `laneHostRecovery.mts`：`replayInterruptedToolCalls` 同步透传 `res.isError === true`，防止崩溃重放吞掉 `list_models` 的错误标记。
- `laneRepeatedFailure.mts`：用按插入序维护的 `blockedOrder: Set<string>` 取代单槽 `lastTool`，只在工具真的撞满时置尾，自身成功或 `reset()` 时移除；`exhausted()` 始终读 `blockedOrder` 尾部仍撞满的工具。

## 3. 预测与验证

- 预测：经真 `openLane()` 调用 `list_models` 查不存在/歧义模型名时，模型收到 `isError: true` 且保留完整 `errorCode` / `candidates` / `recoveryActions`（不被替换成 `tool_execution_failed`），连败计数不再被清零；`A 撞满 -> B 失败 1 次` 后 `exhausted()` 仍返回 A 的次数与合法值。
- 验证：`laneRepeatedFailure.test.ts`、`modelSpecParity.class.test.ts`、`laneDesktopAvailableModels.test.ts`（含真 `openLane()` 未命中回归）、`laneOutboundWireEvidence.test.ts`、`tsc -p electron/tsconfig.pi.json --noEmit`、`eslint`。

## 4. 归属与绕开位置

这一整块：原生工具错误标记、宿主结果收口与回合内连续失败熔断归因。
归谁：`@earendil-works/pi-agent-core` 的 `AgentToolResult.isError` 原生契约（`node_modules/@earendil-works/pi-agent-core/dist/types.d.ts:386`；`AfterToolCallResult.isError` 在第 73 行）、`electron/agentLane/laneHostRecovery.mts:155-185` 与 `electron/agentLane/laneRepeatedFailure.mts:99-159`。
我们哪里绕开了它：`electron/agentLane/laneModelRead.mts:87` 在 `unknown_model_identity` / `ambiguous_model_vendor` 时既未登记 `rememberToolFailure` 也漏传 `isError: true`；`electron/agentLane/laneHostRecovery.mts:240,249-251` 在纯读重放时写死 `isError = false`；`electron/agentLane/laneRepeatedFailure.mts:101,153-157` 用单槽 `lastTool` 覆盖了已撞满工具 A 的归因。

## 5. 模板对齐

这一整块：同上（原生工具错误标记、宿主结果收口与回合内连续失败熔断归因）。
归谁：`@earendil-works/pi-agent-core` `AgentToolResult.isError`（`node_modules/@earendil-works/pi-agent-core/dist/types.d.ts:386`）。
我们哪里绕开了它：`laneModelRead.mts` 漏传 `isError: true` 且未走既有 `rememberToolFailure` → `settleLaneToolResult` 收口通道；`laneRepeatedFailure.mts` 用单槽 `lastTool` 覆盖了已撞满工具。
