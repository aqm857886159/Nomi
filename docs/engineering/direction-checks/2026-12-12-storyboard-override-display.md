# 分镜行里的画布覆盖值如何显示

**这一处的全图在哪**　`docs/engineering/seams.json` 的 `archetype-panel-request`，见 `docs/plan/2026-11-15-archetype-single-entry.md`。分镜行从档案取控件，徽标只读生效值，不参与请求组装。

### 0. 一句话根因

徽标只拿到画布节点，缺少分镜计划和模型目录，直接把用于比较和写回的原值当成了创作者决定采纳或放弃时看到的名称。

### 1. 归类表

`fix-churn.mjs` 查到近 14 天 `StoryboardShotRow.tsx` 已有 2 次修复，所在目录共 6 次。两次改动同在分镜行，触发原因各异。

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 3aad6efee | 切换模式同时重算行参数，丢失原选择 | 行组件越权写值 |
| 9ecd4e011 | 行按钮和快捷键未遵循缺必填参考的执行状态 | 入口漏接状态 |
| Astra Plan Audit #2 | 正文和悬浮提示都把 `t2i` 当名称 | 展示绕过档案 |

### 2. 为什么这一类会一直出现

每个字段独立标记覆盖。只读节点会把未覆盖的旧模型当成当前模型，只读计划又会漏掉画布编辑。选项菜单可以建议替代项，徽标若借用这个默认选择，就会把别家同名模型说成当前选择。

⑩、⑪、⑫ 均不直接覆盖这次显示问题。意图、可选项和按钮行为可以全部正确，文字仍然读不懂。应在徽标同时核对正文、标题、原值和操作字段。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 新参数的内部枚举还会出现在两处文字里 | 只覆盖 `params.size=adaptive`，让节点模型过期，按计划中的 Seedance 档案核对中文“自动”和英文“Auto” |
| 旧项目缺少原供应商时可能显示另一家的名称 | 在目录保留同键异厂模型，移除原供应商，核对两处均提示不可用且采纳、放弃仍传原字段 |

### 4. 靶子独立性检查

审计和修前 Electron 复现独立于新增组件测试。实现线编写的测试固定预期名称，未用待测格式化函数生成答案。修前中英两轨都显示 `imagen-4`、`ux-local`、`t2i`，提示词“夜景”应保留。复测对照 Imagen 4 档案，`params.size` 应显示 `16:9`，未声明的 `params.aspect_ratio` 应显示不可用。未见修对反而掉分的证据。

### 5. 这一整块归谁（P0）

这一整块：分镜行展示画布已覆盖的生效值，供创作者逐项取舍。
归谁：`src/workbench/creation/storyboard/shotRow/shotRowModel.ts:114` 的 `effectiveShotValue` 决定值来源。模型和供应商沿用 `src/workbench/common/useDedupedModelSelect.ts:76`、`:44`，模式沿用 `src/workbench/creation/storyboard/shotRow/shotReferenceCells.ts:91`，参数沿用 `src/workbench/generationCanvas/nodes/composerHeadlineSummary.ts:40`。
我们哪里绕开了它：修前 `src/workbench/generationCanvas/nodes/StoryboardOverrideBadge.tsx:18` 直接字符串化 `nodeShotField`，第 27 行将同一原值送入正文和标题。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同类问题还会从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 给已知键逐项补译名 | 每次改档案都要同步 | 新模型、枚举和语言 | 同键异厂误译 | 否 |
| 换一种做法 | 本次由分镜行传计划和目录，徽标按生效身份复用现有显示函数，两处共用结果 | 需要核对供应商和模式 | 共用显示函数自身缺译仍需核对 | 无法确认名称时只能提示不可用 | 是 |
| 删掉 | 只删值说明，保留逐项操作，旧数据无需迁移 | 老用户须回画布查值 | 此处不再露键 | 多项并列时容易选错 | 否 |

### 7. 用户要权衡的核心

保留画布原值和逐项选择权，目录无法确认时明确提示不可用，避免创作者依据猜出的名称做决定。

## 特征测试清单

- `src/workbench/generationCanvas/nodes/StoryboardOverrideBadge.test.tsx` 覆盖中英文字、原值、未知选项和两个操作。实现线记录修前 10 例失败，扩充后 12 例通过。
- `src/workbench/creation/storyboard/exec/storyboardOverrides.integration.test.ts` 覆盖计划同步、采纳、放弃和撤销。
