# 方向检查：任务中心失败行的原因读不全（原因与模型名挤在同一行）

> 触发：`node scripts/fix-churn.mjs src/workbench/taskCenter/TaskCenterRow.tsx` 命中 `taskCenter/` 目录 14 天 4 个 fix，本刀是第 5 个。
> 写的线：L-failure-actions-finish。#1996 验收线报告 §九 读到「镜头 1」行原因被模型名 `doubao-seedance-2.0` 挤成「服务商拒绝了这…」，协调裁定另起小 PR 修。

**这一处的全图在哪**：任务中心行的文案主人是 `src/workbench/taskCenter/taskCenterEntries.ts`（失败原因文案只从 `generationCommon.ts` 那一份经 `projectGenerationFailure` 取），行组件 `TaskCenterRow.tsx` 只负责摆放。交接处：失败原因文案 → 任务中心行；表外的只有摆放这一层。

### 0. 一句话根因

行组件把「原因」和「模型名」放在同一条单行 flex 里并给原因写了 `truncate`，原因是这一行里最重要的信息却被排在最后让位；#1996 发现读不全时补了悬停 title，而不是让原因一直读得到。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 本刀：「镜头 1」行原因被省略号吃掉 | 原因 `truncate` + 模型名同行 `shrink-0` | 摆放：次要信息抢主要信息的宽度 |
| #1996 补悬停 title | 症状补丁，读不全仍在 | 同上（绕开而不是消除） |
| 目录里其余 3 个 fix（轮询推送、快照内联、主次按钮） | 与摆放无关 | 前缀撞上，非同类 |

### 2. 为什么这一类会一直出现

走查只断言按钮，没断言原因读得全；单测在 jsdom 里量不到宽度，只能断言有 title，于是 title 成了「通过」的证据。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 更长的模型名或英文原因再次把原因挤成省略号 | `tests/ux/failure-actions-one-table.walk.mjs` 的任务中心行 scrollWidth ≤ clientWidth 断言 |
| 有人再给原因加 title / 单行截断 | `taskCenterFailureLead.test.tsx` 断言无 title、无 truncate |

### 4. 靶子独立性检查

新断言量的是真窗口的 scrollWidth / clientWidth 和元素位置，不是同一份实现读自己。「藏掉原因」「删模型名」会让新断言红（原因要有宽高且含完整文案，模型名要有文字和宽度）。

### 5. 这一整块归谁（P0）

这一整块：任务中心失败行的原因展示
归谁：我们唯一的主人 src/workbench/taskCenter/taskCenterEntries.ts:186（行上的文案由它投影，原因取自 generationCommon.ts 的一份）
我们哪里绕开了它：行组件没有自己拼字也没有自己截字内容；绕开的是摆放——src/workbench/taskCenter/TaskCenterRow.tsx 原因 span 上的 `truncate` 和 title 补丁，本刀删除。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 加宽、缩模型名 | 仍是两项抢一行 | 会，换个长度又截 | 低 | 否 |
| 换一种做法 | 模型名进标题行，原因独占一行换行显示 | 行最多高一行 | 不会（原因不再与任何东西抢宽度） | 低 | 是 |
| 删掉 | 删模型名 | 创作者看不到哪个模型失败 | 不会 | 丢信息 | 否 |

老用户：只改布局，没有数据变化，不涉及老用户。

### 7. 用户要权衡的核心

原因读全比模型名位置更重要，行至多多一行（两行以内）。

## 特征测试清单

`src/workbench/taskCenter/taskCenterFailureLead.test.tsx`（#15–#20，原因以 T1 开头）、`TaskCenterPanel.redesign.test.tsx`。
