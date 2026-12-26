# 方向检查：`draft_shots` 参数冲突错用 `wrong_verb` 导致自指

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

**这一处的全图在哪**：表外（关联概念登记 `docs/engineering/concept-owners/agent-lane.tool-failure-boundary.json`）。

## 先查别人

- **依赖里已有？**：`@earendil-works/pi-schema`（1.10.0）只校验 JSON Schema 形状，无法表达跨字段冲突（如 `durationSec` 与 `parameters.duration` 不一致）或禁止特定嵌套键；`laneToolContract.ts` 已提供专门的 `toolArgumentsRejected` 字段级错误构造器。
- **仓库里已有？**：`electron/shared/agentLane/laneToolContract.ts:138` 已有 `toolArgumentsRejected(toolName, issues)`；`electron/shared/agentCapabilities/verbs/writeVerbs.ts:127` 误用了 `wrongVerbFailure({ attempted: "draft_shots", useInstead: "draft_shots", ... })`。
- **生态里已有？**：PydanticAI 将可自纠的参数错归类为字段级 `ModelRetry` 而非切工具，见 https://github.com/pydantic/pydantic-ai/blob/main/pydantic_ai_slim/pydantic_ai/exceptions.py ；工程原则见 https://www.anthropic.com/engineering/writing-tools-for-agents 。
- **TikHub 自媒体里怎么说？**：无涉（内部错误信封语义 bug，源码与审计直接复现）。
- **结论**：复用仓内 `toolArgumentsRejected`，并在唯一构造器 `wrongVerbFailure` 增加 `attempted === useInstead` 运行时断言，源头杜绝任何自指报错。

### 0. 一句话根因

`rejectDuplicateShotFacts` 把同一工具内的参数位置/冲突错误错编码为 `wrong_verb`（且 `useInstead === attempted`），导致报错文案要求模型「改用 `draft_shots` 替代 `draft_shots`」，且缺少精确字段路径 `shots.<i>.parameters.*`。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `electron/shared/agentCapabilities/verbs/writeVerbs.ts:127`（`agent-audit-master-xhigh.md` §6.1 ②） | `wrongVerbFailure({ attempted: "draft_shots", useInstead: "draft_shots" })` | 错选错误类型导致自指提示 |
| `electron/shared/agentLane/laneToolContract.ts:153` | `wrongVerbFailure` 未禁止 `attempted === useInstead` | 缺构造期不变量 |

### 2. 为什么这一类会一直出现

没有在 `wrongVerbFailure` 唯一构造器上强制 `attempted !== useInstead`，导致调用方误用它报告同工具参数冲突时能静默通过测试，甚至被旧单测固化为 `code: 'wrong_verb'`。

#### 三条体验铁律

- **⑩ 说的=摆的**：参数错误必须准确指出冲突字段路径（`shots.0.parameters.aspectRatio` / `shots.0.parameters.duration`）与唯一合法位置，不误导模型切换工具。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 未来任何新动词再把参数冲突套进 `wrongVerbFailure` 自指，会再次产出「用自己替代自己」的错误 | `wrongVerbFailure` 构造期断言在单测中直接抛错拦截 |

### 4. 靶子独立性检查

- 旧单测 `laneToolInputBoundary.test.ts:155,312,365` 与 `laneOutboundWireEvidence.test.ts:443-444` 锁定了错误的 `wrong_verb` 码；本次同步改为 `tool_arguments_invalid` 并新增 `not.toMatch(/Use draft_shots instead/)` 断言。

### 5. 这一整块归谁（P0）

这一整块：工具入参拒收与错动词拒绝的唯一构造契约
归谁：我们唯一的主人：`electron/shared/agentLane/laneToolContract.ts:138,153`
我们哪里绕开了它：`electron/shared/agentCapabilities/verbs/writeVerbs.ts:127` 对同工具字段冲突调用了 `wrongVerbFailure` 并传入相同的 `attempted` 与 `useInstead`。

**成熟实现对照**：
- PydanticAI（https://github.com/pydantic/pydantic-ai/blob/main/pydantic_ai_slim/pydantic_ai/exceptions.py ）与 Anthropic *Writing effective tools for agents*（https://www.anthropic.com/engineering/writing-tools-for-agents ）：参数问题明确反馈字段路径与修复建议，只有真正跨工具错调才建议改用其他工具。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只改提示文案不改错误码 | 仍走 `wrong_verb` 分支，渲染层仍拼 `Use draft_shots instead.` | 会 | 高 | 否 |
| 换一种做法 | 改用 `toolArgumentsRejected` 带精确 `shots.<i>.parameters.*` 路径，并在 `wrongVerbFailure` 加 `attempted === useInstead` 构造期抛错 | 改 2 生产文件 + 4 测试/基准 | 不会（构造器层面物理拦截） | 低 | **是** |
| 删掉 | 取消 `rejectDuplicateShotFacts` 拒收 | 会重新出现 `parameters.aspectRatio` 被静默吞掉的旧 bug | 退回静默丢参 | 高 | 否 |

### 7. 用户要权衡的核心

在不放松「比例与时长单一家」防呆的前提下，把自相矛盾的「请改用 `draft_shots`」变成精确字段路径报错，并在构造器层面永久杜绝同类自指。

## 特征测试清单

- `electron/shared/agentCapabilities/verbs/draftShotsProjection.test.ts`（含 `shots.0.parameters.aspectRatio` 路径断言、零自指断言、`wrongVerbFailure` 自指抛错断言及正例放行）
- `electron/agentLane/laneToolInputBoundary.test.ts`
- `electron/agentLane/laneOutboundWireEvidence.test.ts`
