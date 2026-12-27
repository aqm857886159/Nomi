# `@floating-ui/dom` + `@floating-ui/react` 参考实现逐层对照与四列表

> 📎 R5.4（原 R29）必交物 · 对照日期 2026-12-27 · 上游版本 `@floating-ui/dom@1.8.0` / `@floating-ui/react@0.27.20`
> **参考实现**：`@floating-ui/dom@1.8.0`（`node_modules/@floating-ui/dom/dist/floating-ui.dom.mjs`）与 `@floating-ui/react@0.27.20`（`node_modules/@floating-ui/react/dist/floating-ui.react.mjs`）及官方文档 `https://floating-ui.com/docs/computePosition`、`https://floating-ui.com/docs/useFloating`、`https://floating-ui.com/docs/useDismiss`。
> **登记**：`docs/engineering/framework-boundaries.json` → `frameworks[id="floating-ui"]`

## 四列表（2026-12-27 对照实装包源码）

| 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
|---|---|---|---|
| `computePosition` + `offset` / `flip` / `shift` / `size` 边界溢出计算与夹取（`node_modules/@floating-ui/dom/dist/floating-ui.dom.d.ts:119`、`https://floating-ui.com/docs/shift`、`https://floating-ui.com/docs/size`） | 节点浮条边界夹取与对称限宽（`src/workbench/generationCanvas/nodes/NodeFloatingToolbar.tsx#computeFloatingToolbarPlacement`）、上下文用量气泡（`src/workbench/ai/v4/AgentPanelV4Context.tsx#createContextPopoverMiddleware`）、提示词建议浮层（`src/workbench/assets/PromptSuggestionPanel.tsx`）、导演台弹层（`src/workbench/generationCanvas/nodes/director/panels/Popover.tsx`） | 节点浮条仍在 React Flow `scale(Z)` 节点子树内渲染以保 `group-has` / 拖拽隐身语义，因此按实测 DOM 净缩放（`rect.width / layoutWidth`）做本地位移换算与 `SETTLE_PX=2` 收敛阈（`NodeFloatingToolbar.tsx`）；存量 `src/design/anchoredPopoverPlacement.ts` 与 `src/workbench/generationCanvas/components/groupToolbarPlacement.ts` 留待 `#85` 后续切片迁移 | 无 |
| `autoUpdate`（IntersectionObserver + ResizeObserver 锚点追踪，默认 `animationFrame: false`；`node_modules/@floating-ui/dom/dist/floating-ui.dom.d.ts:62`） | 统一由 `src/design/AnchoredPopover.tsx#trackAnchoredPopover` 单入口导出（`popoverTracking.structure.test.ts` 锁死禁止他处直引或开启 `animationFrame`），供 `AnchoredPopover`、`PromptSuggestionPanel`、`Popover`、`AgentPanelV4Context` 共用 | 无 | 无 |
| `useFloating` + `useDismiss` + `useInteractions` + `FloatingTree` / `FloatingNode` / `FloatingPortal`（`node_modules/@floating-ui/react/dist/floating-ui.react.d.ts`、`https://floating-ui.com/docs/useDismiss`） | 点外关闭统一经 `src/design/overlayLayers.ts#useFloatingOutsideDismiss`（`pointerdown` + `capture: true`）；导演台嵌套弹层用 `FloatingTree` / `FloatingNode` / `FloatingPortal`（`director/panels/Popover.tsx`）；上下文用量气泡用 `useFloating`（`AgentPanelV4Context.tsx`） | 桌面模态遮罩覆盖门控与多层级 Esc 让位由 Nomi 自有 `modalInputLayer` / `overlayLayers` 仲裁（`useDismiss` 显式按场景接 `escapeKey`） | 焦点环沿用 Radix `@radix-ui/react-focus-scope`（`AnchoredPopover.tsx`），普通动作菜单沿用 Radix `WorkbenchMenu`（`src/design/menu.tsx`） |

## 参考实现逐层对照

> 裁剪至与定位/浮层交互库相关的三层：`控制流`、`扩展 API`、`观测与测试`（同步写进 `framework-boundaries.json` 的 `referenceConformance.layers`）。

### 控制流

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `useFloating` 结合 `whileElementsMounted: autoUpdate` 与中间件管线（`offset` → `flip` → `shift` → `size`），在 `size.apply` 改变尺寸后自动 `reset: { rects: true }` 重算坐标（`node_modules/@floating-ui/core/dist/floating-ui.core.mjs:186,1026`） | `AgentPanelV4Context` 与 `PromptSuggestionPanel` / 导演台 `Popover` 直接走 `useFloating` + `trackAnchoredPopover`；`NodeFloatingToolbar` 在节点内维持 `group-has` 与拖拽隐身不卸载语义，用 `computePosition` + `shift` + `size` 一次算出不动点位移并按实测净缩放换算，三次提交内停下（`NodeFloatingToolbar.tsx`） | 有意不同（领域约束：画布节点浮条挂在 React Flow 缩放子树内，须遵守 `group-has` 状态避让、拖拽 `visibility` 保留按钮忙态与反缩放恒定屏幕尺寸） | 不适用：已想到 |
| `useDismiss` 捕获阶段 `pointerdown` 关闭浮层并配合 `FloatingTree` 逐层关闭（`https://floating-ui.com/docs/useDismiss`） | 经 `src/design/overlayLayers.ts#useFloatingOutsideDismiss` 统一挂载，并叠加 `modalInputLayer` 遮罩让位检查（`director/panels/Popover.tsx`、`AnchoredPopover.tsx`） | 有意不同（领域约束：Nomi 桌面画布使用 d3-zoom 抢占 mousedown，且需与多层模态输入框共享 Esc 栈） | 不适用：已想到 |

### 扩展 API

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `computePosition` 支持 `VirtualElement` 与可组合的 `Platform` 覆盖，将 DOM 测量与核心溢出/翻边/夹取算法解耦（`node_modules/@floating-ui/dom/dist/floating-ui.dom.mjs:820`） | `NodeFloatingToolbar.tsx` 通过标准 `Platform` 覆盖将已测量的屏幕矩形与舞台边界（含 `avoidBottomDocks`）直接交给 `@floating-ui/dom` 的 `shift` + `size`，不自写单轴夹取与对称限宽算式；`PromptSuggestionPanel.tsx` 用 `VirtualElement` 锚定编辑器光标 | 一致 | 不适用：已想到 |

### 观测与测试

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| 上游在核心测试中用几何矩阵与虚拟平台验证中间件收敛与溢出边界，浏览器测试验证真实 DOM 布局 | 节点浮条配 `src/workbench/generationCanvas/nodes/NodeFloatingToolbar.placement.test.ts`（覆盖 `0.25 / 1 / 2.5` 及 13 档净缩放 × 贴边 × 窄视口取整折行矩阵，并绑定逃逸账本 `CRASH-20261006-toolbar-update-loop`）；上下文用量气泡配 `src/workbench/ai/v4/AgentPanelV4Context.placement.test.ts`；点外关闭与追踪约束由 `outsidePress.structure.test.ts`、`floatingDismiss.characterization.test.tsx` 与 `popoverTracking.structure.test.ts` 守卫 | 一致，增加领域回归 | 不适用：已想到 |

### 裁剪说明

九层中裁掉「工具」「转录渲染」「会话」「上下文」「模型与花费」「安全」六层：`@floating-ui/dom` 与 `@floating-ui/react` 仅为渲染层浮层定位与交互原语库，不涉及 Agent 工具执行、消息转录、持久化会话、模型上下文窗口、付费授权或进程沙箱。

## 「没想到」清单（实施阶段的前置门）

| # | 没想到的那一层 | 参考实现怎么做的 | 补在哪个阶段前 | 状态 |
|---|---|---|---|---|
| — | 无（本次 S0 退役两处手写夹取器；其余存量如 `anchoredPopoverPlacement.ts` / `groupToolbarPlacement.ts` 归 `#85` 后续切片追踪） | — | — | 已清零 |
