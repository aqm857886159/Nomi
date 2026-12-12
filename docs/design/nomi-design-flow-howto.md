# 设计流程怎么用

可见改动按 [设计流水线](../engineering/design-pipeline.md) 执行。

## 五步摘要

| 步骤 | 做什么 | 防什么事故 |
|---|---|---|
| ① 先看真实样子 | 读完整外壳组件或真机截图 | 改现有 UI 脑补错位（栽过 3 次） |
| ② 查设计系统 + 复用 | Beautiful UI / AI Elements 整件复用，四步流水线 | 手搓重复，半年后不一致 |
| ③ 出样张 | 在 Claude Design 画布按设计系统出高保真稿，协调逐张核对。HTML / widget 只作 `exploration` | 先拼组件会限制设计 |
| ④ 走读与拍板 | 逐屏说明用途和状态，用户拍板后归档源码、截图及 `docs/design/boards/<日期>/<板名>.board.json`，跑 `check:board-parity` | 实现无依据 |
| ⑤ 实现与核账 | 设计实验室用生产组件和真实宿主数据复刻，覆盖异常态。按 `labScreen` 和 `data-mockup-region` 逐区对账，跑 `check:mockup-contracts` | 漏状态或实现漂移 |

## 外部参考来源（灵感 ≠ 复用）

步骤②先分清两类外部来源，别混用：

| 类型 | 来源 | 用途 | 边界 |
|---|---|---|---|
| **复用源**（可整件进代码） | Beautiful UI / AI Elements | 主工作台 React UI 整件复用 | 进代码前按 R5.3（原 R20）过 build-vs-buy + 授权核，符合 token 门岗 |
| **灵感源**（不搬码） | threeUI（`threeui.com/browse`） | Three.js/WebGL 特效组件与落地页商店：Hero、3D 场景、WebGL 背景、着色器按钮、文字动效、落地页整页 | 只参考，禁止把源码/CSS/GLSL/素材拷进 Nomi 仓库 |

**threeUI 适用面**（2026-09-07 登记）：营销站 `nomiaqm.com` 首屏与背景氛围、scene3d / 3D 导演台的氛围与微动效节奏；**不适用**主工作台高密度 UI（面板/表格/节点/时间线/设置——其上无对应素材）。营销站不在 `src/` token 门岗覆盖范围，scene3d 走既有 three/R3F 栈。

**使用规则**：
1. 只借鉴结构、质感、动效节奏、光照语言 → 在 Claude Design 画布按 Nomi 设计系统出高保真稿（回到步骤③），不照抄布局密度。
2. 授权红线：Community（免费）未声明开源/商用授权；Pro（$99/年 或 $199 终身）条款明示源码不进公开产物、不得再分发。Nomi 是公开 AGPL 仓库 → **任何档位的 threeUI 代码/截图都不入库**，要引用只放外链。
3. 任务涉及营销站或 3D 视觉时，步骤①先过一遍 `threeui.com/browse` 相关分类（Landing Pages / Hero / Backgrounds / Text Animation / Buttons）做结构参考，再动手。

## 常见问题

**Q：步骤⑤的区域挂点命名规范是什么？**
验收区域使用静态 `data-mockup-region="<区域 id>"`；每个区域必须在合同 `reconciliation` 中有且只有一行。其他 `data-*` 仍按功能域命名，例如 `data-agent-header`、`data-storyboard-plan-card`。

**Q：异常态漏画了会怎样？**
`check:mockup-contracts` 不会直接报异常态缺失（它检查几何/containment/order），但步骤⑤的 intent 层可以写「P0 缺口必须画」的断言。先查 `docs/design/agent-ui-state-coverage-gaps.md` 的 P0 列表。

**Q：设计系统 token 改了，需要重新产契约吗？**
如果只是语义（加新 token），不需要；如果是值变了（如 `spacing-4` 从 16px → 14px），需要重跑 `extract-design-spec.mjs` 更新 `.auto.mjs` 基线。

**Q：「逐件走读」格式有没有范本？**
有。参照 `docs/design/2026-09-02-agent-ui-v3-walkthrough.md`——那是经用户拍板认可的交付格式。

**Q：看中 threeUI 某个效果，能不能直接用？**
不能搬源（授权见「外部参考来源」红线）。要效果就走**手法自研**：分析它的结构/动效/光照语言 → 用 Nomi 已有 three/R3F 或 CSS 自己写一版，按获批画布稿实现。Nomi 已有 three@0.184 + @react-three/fiber，自研成本可控，且完全绕开授权与 R1 并行版问题。
