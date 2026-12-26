# 方向检查：本地轨迹混计重试与工具失败、误归因 `tool_retry_stopped` 与漏计 `cacheWrite`

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

**涉及文件**：`electron/agentLane/laneTraceRecorder.mts`、`electron/agentLane/laneTrace.mts`

## 1. 现象与根因

1. **G1 混计**：`laneTraceRecorder.mts` 用单个 `retryCount` 同时累加 `onBeforeRetry`（传输重发）与 `onToolEnd(isError)`（工具失败）。
2. **G6 误归因**：`laneTraceRecorder.mts:229` 在 `!breakerTripped` 且 `status === 'failed'` 时，只要 `hadToolError` 为真就硬编码 `tool_retry_stopped`。
3. **模型归属漂移**：`note.model` 直接引用传入对象而非在 `onRunStart` 冻结快照。
4. **`requestInputs` 漏计 `cacheWrite`**：`laneTrace.mts:169,187` 只加了 `input + cacheRead`，低估提示缓存写入时的单次请求输入。

## 2. 修复方向

- 仅扩展本地 Layer 1 `LaneTraceRun`（可选字段 `transportRetries`、`toolErrorCount`，保留既有 `retryCount` 兼容旧读取方，不改任何出站 Scope 1 遥测契约）。
- 在 `noteToolFailure` 记录真实 `lastToolFailureProblem`，`!breakerTripped` 失败时不再假报 `tool_retry_stopped`。
- 在 `onRunStart` 冻结 `frozenModel` 快照。
- `requestInputs` 改为 `input + cacheRead + cacheWrite`。

## 3. 预测与验证

- 预测：1 次传输重试 + 1 次非熔断工具失败后 `transportRetries=1, toolErrorCount=1, stopped=false`，失败归因等于真实工具码；`requestInputs` 含 `cacheWrite`。
- 验证：`electron/agentLane/laneTraceRecorder.test.ts`。

## 4. 归属与绕开位置

这一整块：本地运行轨迹计数、失败归因与请求输入估算。
归谁：`electron/agentLane/laneTraceRecorder.mts:101-264` 与 `electron/agentLane/laneTrace.mts:169,187`。
我们哪里绕开了它：原实现把 `onBeforeRetry` 与 `onToolEnd(isError)` 叠加进同一 `retryCount`；在 `!breakerTripped` 失败路径硬编码 `tool_retry_stopped`；`requestInputs` 漏加 `usage.cacheWrite`。
