# 方向检查：压缩摘要输出上限被 Pi 1.10.0 忽略 `reserveTokens`

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

**这一处的全图在哪**：表外（关联概念登记 `docs/engineering/concept-owners/agent-lane.request-input-budget.json`）。

## 先查别人

- **依赖里已有？**：`node_modules/@earendil-works/pi-coding-agent`（1.10.0）的 `compact(...)` 已不把 `settings.reserveTokens` 用作摘要输出上限（仅用于压缩触发阈值），出站上限由调用方传入的 `streamFn` 控制。
- **仓库里已有？**：`electron/agentLane/laneModelProvider.mts:342-368` 已统一把 `options.maxTokens` 映射到四协议字段（`max_tokens` / `max_completion_tokens` / `max_output_tokens` / `config.maxOutputTokens`）；仅 `electron/agentLane/laneContextBudget.mts:262` 仍误以为改 `settings.reserveTokens` 能限制摘要输出。
- **生态里已有？**：Pi 官方仓 `session-manager` / `compaction` 拆分触发预算与输出参数，参考 https://github.com/earendil-works/pi/blob/4e58f324fae8ebfa98a3d45181fb248072a2afac/packages/coding-agent/src/core/session-manager.ts 。
- **TikHub 自媒体里怎么说？**：无涉（底层 SDK 参数契约失配，四协议离线截包已直接复现）。
- **结论**：删除 `laneContextBudget.mts:262` 的无效 `reserveTokens` 覆盖，改为在 `compact` 专用 `streamFn` 上统一传递 `min(5120, model.maxTokens, caller.maxTokens)` 并在 `onPayload` 兜底收紧 `requestBodyOverrides` 中的超大值；复用 `laneModelProvider.mts` 既有四协议映射，不碰公共 provider 代码。

### 0. 一句话根因

`laneContextBudget.mts:262` 试图通过覆写 `settings.reserveTokens = Math.min(5120, ...)` 限制压缩摘要输出长度，但 Pi 1.10.0 已忽略该字段用于输出限制，导致无上限/大上限模型在摘要阶段不受 `5,120` 约束。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `electron/agentLane/laneContextBudget.mts:262`（`agent-audit-master-xhigh.md` §3.5 / §6.1 ③） | 将触发阈值字段 `reserveTokens` 当作输出上限字段 | 依赖版本语义变更后的死代码 |

### 2. 为什么这一类会一直出现

没有直接断言四协议真实出站序列化请求体的上限字段，单测只校验了传给 `compact` 的 `settings.reserveTokens` 数值。

#### 三条体验铁律

- 不适用直接 UI 交互（属后台上下文压缩成本与截断稳定性护栏）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 长中文对话触发摘要时，高 `max_tokens` 或无上限模型会吐出超长摘要，拖慢响应并浪费成本 | `electron/agentLane/laneCompactionOutputCap.test.ts` 四协议截包矩阵在旧代码上必红 |

### 4. 靶子独立性检查

- 新测试直接经由 `createLaneModels` + 伪造 `fetch` 截取最终 HTTP JSON body，校验 `max_tokens` / `max_output_tokens` / `config.maxOutputTokens`，不测内部中间值。

### 5. 这一整块归谁（P0）

这一整块：上下文压缩摘要的出站输出 token 上限
归谁：我们唯一的主人：`electron/agentLane/laneContextBudget.mts`（限额策略） + `electron/agentLane/laneModelProvider.mts:342`（四协议字段映射）
我们哪里绕开了它：`electron/agentLane/laneContextBudget.mts:262` 在 `preparation.settings.reserveTokens` 上做无效钳制，而没有在 `streamFn` 的 `maxTokens` 通道传入上限。

**成熟实现对照**：
- Pi 固定版源码参考：https://github.com/earendil-works/pi/blob/4e58f324fae8ebfa98a3d45181fb248072a2afac/packages/coding-agent/src/core/session-manager.ts 。
- 直接复用仓内 `laneModelProvider.mts` 既有映射，零新依赖。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 保留 `reserveTokens` 覆盖再加注释 | 仍不生效 | 会 | 高 | 否 |
| 换一种做法 | 删无效 `reserveTokens` 覆盖；在 `compact` 专用 `capCompactionStreamFn` 传入 `min(5120, declared, caller)` 并钳制 `requestBodyOverrides` 超限字段 | 改 1 个生产文件 + 1 个四协议截包单测 | 不会（直测四协议出站 JSON） | 低（不改 `laneModelProvider.mts`，零撞 `#2188`） | **是** |
| 删掉 | 彻底不限摘要输出 | 长会话摘要耗时与花费失控 | 会 | 中 | 否 |

### 7. 用户要权衡的核心

在不触碰主请求参数和公共 provider 映射的前提下，让摘要流的 `5,120` 输出上限在四条协议上真正生效，且绝不抬高模型原本更小的默认限制（如 Anthropic `4,096` 或 `2,048`）。

## 特征测试清单

- `electron/agentLane/laneCompactionOutputCap.test.ts`（四协议 × 无声明 / 更小上限 / 更大上限 / `requestBodyOverrides` 膨胀）
- 回归：`electron/agentLane/lanePdfCompaction.test.ts`、`electron/agentLane/pi17RuntimeRegression.test.ts`
