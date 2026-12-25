# 错误卡与危险主动作 hover 对比度

交接处表外。设计依据见 `src/design/actions.tsx:261`、`src/design/tokens.ts:4` 与 `src/theme/nomi-tokens.css:25-27,126-128`。修前 `fix-churn` 命中 `NodeErrorReport.tsx`、`src/design/` 与 `scripts/`，本次只收口主动作危险态的 hover 对比度与零容忍门岗。

## 0. 一句话根因

错误卡与决定栏各自手写危险按钮底色和 hover 类，绕过了 `WorkbenchButton` 变体唯一宿主；门岗第 8 类只查 `text-white` / `bg-nomi-accent text-white`，没拦住「浅字 token 配 `-soft` 交互底」。

## 1. 归类表：bug → 直接原因 → 类

| 问题 | 直接原因 | 类 |
| --- | --- | --- |
| 画布错误卡主按钮 hover 文字与底色失明 | `NodeErrorReport.tsx:407` 手写 `text-nomi-paper bg-workbench-danger hover:bg-workbench-danger-soft` | 绕过变体宿主 |
| `WorkbenchButton` danger 变体 hover 对比度仅靠降低透明度 | `src/design/actions.tsx:275-278` 写了 `hover:opacity-90`，未切换到高对比度 `danger-ink` | 交互态未走 token 阶梯 |
| `DecisionBar` 危险主动作兜底硬写旧底色与同色 hover | `src/design/decisionBar.tsx:90,96` 保留 `variant="primary"` 再叠 `bg-workbench-danger hover:bg-workbench-danger` | 重复定义危险态外观 |
| `confirmDialog` 的 `snap-tag` 覆写将被 `hover:enabled:bg-nomi-danger-ink` 压掉 | `src/design/confirmDialog.tsx:151` 用 `hover:bg-[var(--nomi-snap-tag)]`（特异性低于 `hover:enabled:`） | 覆写选择器特异性失配 |

## 2. 为什么这一类会一直出现

组件局部覆写按钮外观时，CI 只校验 token 名字是否存在（`check:tokens` 存量棘轮），不校验同一行内「浅前景 × `-soft` 交互背景」是否构成失明组合。按体验铁律 ⑫ 复核：错误卡与确认框的可点主动作不仅要看得见文字，悬停与禁用态也必须维持清晰可辨且符合预期状态；⑩ ⑪ 的模型参数不涉及本次改动。

## 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
| --- | --- |
| 其它失败卡片或新弹窗继续手写 `text-nomi-paper hover:bg-*-soft` | `node ./scripts/check-design-tokens.mjs`（零容忍规则立即报红） |
| 禁用态危险按钮悬停时出现背景色闪烁 | `src/design/actions.tsx` 使用 `hover:enabled:bg-nomi-danger-ink disabled:hover:bg-nomi-danger` |
| `confirmDialog` 危险钮 hover 退回 `danger-ink` | `src/design/confirmDialog.tsx:151` 与 `variant="danger"` 同用 `hover:enabled:` |

复查日：2027-01-25，量具为 `scripts/check-design-tokens.mjs` 与 `scripts/primaryColorScan.test.mjs`；若再次出现同类漏网组合则升级扫描覆盖多行 className。

## 4. 靶子独立性检查

- 错误卡实底与 hover 对比度问题来自用户可见交互反馈。
- 单测 `scripts/primaryColorScan.test.mjs` 同时验证正例（`NodeErrorReport` 原写法与 `hover:enabled:bg-nomi-danger-soft` 命中）与反例（注释、`text-workbench-danger hover:bg-workbench-danger-soft` 放行），避免扫描器过宽误伤。
- `NodeErrorReport.retrievalSource.test.tsx` 同步断言 `unknownResult` 命中 `bg-nomi-ink` 与 `hover:enabled:bg-nomi-accent`，不改写验收意图。

## 5. 这一整块归谁（P0）

这一整块：工作台主动作与危险动作按钮的底色、前景与 hover/disabled 交互态样式
归谁：`src/design/actions.tsx:261`（`WORKBENCH_BUTTON_VARIANT`）与 `src/design/tokens.ts:4`（`WORKBENCH_BUTTON_PRIMARY_CLASS`），令牌源在 `src/theme/nomi-tokens.css:25-27,126-128`
我们哪里绕开了它：`src/workbench/generationCanvas/nodes/NodeErrorReport.tsx:407` 与 `src/design/decisionBar.tsx:90,96` 手写危险背景与 hover 类，`src/design/confirmDialog.tsx:151` 的 hover 选择器特异性低于 `hover:enabled:`。

**成熟实现对照**：
- **L1**（标准/工具）：[Tailwind CSS hover/enabled modifiers](https://tailwindcss.com/docs/hover-focus-and-other-states#enabled) 区分 `hover:enabled:` 与禁用态，避免禁用按钮触发悬停色变；CSS 选择器特异性规范要求覆写层与基类保持同级伪类。
- **L2 / L3**（组件原语）：[Mantine Button](https://github.com/mantinedev/mantine/blob/master/packages/%40mantine/core/src/components/Button/Button.tsx) 与 [Radix Themes Button](https://www.radix-ui.com/themes/docs/components/button) 均由单一按钮变体宿主统一声明前景、底色与交互态，业务卡片不直接手写状态配色。Nomi 已具备唯一宿主 `WorkbenchButton`，本次直接收口而非自写新抽象。

## 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
| --- | --- | --- | --- | --- | --- |
| 沿原方向修 | 只把 `NodeErrorReport.tsx:407` 的 `hover:bg-workbench-danger-soft` 改成深一点的颜色 | 仍保留手写样式分叉，`DecisionBar` 和其它处还会再犯 | 会 | 中 | 否 |
| 换一种做法 | 统一收口到 `WorkbenchButton` `primary` / `danger`（`hover:enabled:bg-nomi-danger-ink` + `disabled:hover:bg-nomi-danger`），并在 `check:design-tokens` 加零容忍 `countLightTextOnSoftHover` | 需同步对齐 `confirmDialog.tsx:151` 的 `hover:enabled:` 特异性 | 单行浅字×`-soft` 交互底被门岗零容忍阻断 | 低 | 是 |
| 删掉 | 删除 `NodeErrorReport` 主动作危险色提示 | 弱化真实失败与未知结果的视觉区分 | 不适用 | 高 | 否 |

## 7. 用户要权衡的核心

不改变任何功能与入口；代价极小（`src/design/actions.tsx` 净减 3 行），同时消除错误卡 hover 失明并在门岗层阻断同类回归。暗色模式既有 `--nomi-snap-tag` 对比度（约 4.21:1）单列观察，不混入本次修复。

## 特征测试清单（动结构前先锁住）

- `scripts/primaryColorScan.test.mjs`（正反例单元测试，3/3 通过）
- `src/workbench/generationCanvas/nodes/NodeErrorReport.retrievalSource.test.tsx`（`unknownResult` 与取回主按钮断言，14/14 通过）
