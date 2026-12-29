# 方向检查：NomiAgentFigure SVG 眨眼覆盖旋转与 panelGreeting 贴边间距

**这一处的全图在哪**：表外。形象几何与眨眼只在 `src/design/identity.tsx` 的 `NomiAgentFigure` 一份定义，动效 keyframes 在 `tailwind.config.ts:940-968`，空对话全身档宿主在 `src/workbench/ai/v4/AgentPanelV4Panel.tsx:616-630`。

### 0. 一句话根因

把静态 SVG 几何变换（`transform="rotate(...)"`）和 CSS 动画变换（`transform: scaleY(...)`）挂在同一 `<ellipse>` 节点上，以及把用于贴合边框的负外边距（`-mb-[1px]`）放进带 `gap-1` / `gap-1.5` 的父级 flex 容器，导致两处视觉效果在运行期相互覆盖。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `REV-BRAND-FIGURE-125-01`（`src/design/identity.tsx:226-237`） | `<ellipse>` 同时带 SVG `transform="rotate(-11 cx cy)"` 与 CSS `animate-nomi-agent-blink`（`transform: scaleY(...)`），眨眼期间 CSS `transform` 覆盖 SVG presentation attribute，`-11°` 倾斜消失并在 `unread`（偏移 `dx=-22, dy=-22`）下跳位 | 同一节点混用两套变换层 |
| `REV-BRAND-FIGURE-125-01`（`tailwind.config.ts:940`） | 注释仍写已退役的 `NomiAgentFace` | 重命名遗留注释漂移 |
| `REV-BRAND-FIGURE-125-01`（`src/workbench/ai/v4/AgentPanelV4Panel.tsx:616-628`） | `panelGreeting` 的 `-mb-[1px]` 直接位于 `flex-col gap-1`（有错误条时 `gap-1.5`）下，实际留下 `3px` / `5px` 缝隙，未贴合输入框上边 | 负 margin 抵消对象被父级 flex gap 干扰 |

### 2. 为什么这一类会一直出现

SVG 1.1 的 presentation attribute `transform` 在 CSS Transforms 规范里会被同名 CSS 属性整条覆盖，不会自动合成。同时，多个模块在 Tailwind 里靠 `-mb-[1px]` 微调贴边，若宿主后来改了或存在 `gap-*`，贴边语义会静默退化。

体验铁律：⑩⑪ 不适用。⑫ 适用：静态截图看不到 `idle` / `unread` 20 秒一次的 `600ms` 眨眼瞬间，只有在运行期触发 `data-blink` 或审查 SVG 变换分层时才能发现。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| `idle` / `unread` 每 20 秒眨眼时眼睛瞬间摆正（丢失 `-11°`），`unread` 还会横向/纵向跳动 | 在桌面窗口或浏览器测试中对 `[data-nomi-agent-face]` 添加 `data-blink`，对比 `<g>` 与 `<ellipse>` 在 `scaleY(0.1)` 下的计算边界盒 |
| `AgentPanelV4Panel` 空对话（尤其出现 `errorBanner` 时）全身小人浮在输入框上方 `3px`/`5px`，没有像 `libraryFirstRun` 一样稳稳站在卡片上沿 | 量 `[data-v4-panel-greeting]` 的 `bottom` 与 `[data-v4-block="composer"]` 的 `top`，应差 `1px` 重叠（`bottom - top === 1`） |

### 4. 靶子独立性检查

- 既有测试 `src/design/agentFaceBlink.browser.test.ts` 只检查 `data-blink` 属性的添加与移除，不校验旋转角与位置稳定性。
- 本次复盘源于独立评审 `REV-BRAND-FIGURE-125-01`，不是实现者自审。

### 5. 这一整块归谁（P0）

这一整块：Nomi 折纸小人形象（`NomiAgentFigure`）的 SVG 眼部姿态与动效分层，以及 `panelGreeting` 与输入框的贴边排版。
归谁：唯一主人 `src/design/identity.tsx:222`（`renderFigureEyes`）与 CSS Transforms Module Level 1 规范（https://www.w3.org/TR/css-transforms-1/#svg-transform ）；`panelGreeting` 宿主排版归 `src/workbench/ai/v4/AgentPanelV4Panel.tsx:616`。
我们哪里绕开了它：`src/design/identity.tsx:226-237` 在旧版中把静态旋转 `rotate(-11 ...)` 与 CSS 眨眼动画 `scaleY(...)` 写在同一个 `<ellipse>` 上；`src/workbench/ai/v4/AgentPanelV4Panel.tsx:610-619` 把 `-mb-[1px]` 放在带 `gap-1`/`gap-1.5` 的父级里，未像 `src/workbench/library/ProjectLibraryPage.tsx:309-313` 那样用无 gap 的 `flex-col` 包裹贴边两件。

**成熟实现对照**

- L1：[CSS Transforms 1 · Transform Attributes](https://www.w3.org/TR/css-transforms-1/#svg-transform) 规定 CSS `transform` 属性作为演示属性覆盖同元素上的 SVG `transform`；标准解法是静态几何变换放外层 `<g>`，动态动画放内层元素。
- L2：无第三方业务库约束，这是项目唯一品牌形象组件；`ProjectLibraryPage.tsx:309-313` 已使用无 gap 容器 + 负 margin 实现 `libraryFirstRun` 贴卡片上沿。
- L3：沿用 Tailwind `origin-center` + `[transform-box:fill-box]`，使 `<ellipse>` 以自身 fill-box 中心 `(c[0]+dx, c[1]+dy)` 为基准缩放，不受非零 `viewBox` 原点（`300 76` / `270 76`）影响。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `@keyframes nomi-agent-blink` 里写死 `rotate(-11deg) scaleY(...)` | 需把角度与旋转中心复制进 CSS | 会：`unread` 偏移、`idle`/`unread` 不同圆心、未来改 `FIGURE_EYE_TILT` 都会再次错位 | 高 | |
| 换一种做法 | 外层 `<g>` 承载静态 `rotate(${FIGURE_EYE_TILT} ${c[0]} ${c[1]})`，内层 `<ellipse>` 承载 `blinkClass`（`fill-box` + `origin-center`）；`panelGreeting` 与 composer 用无 gap `flex shrink-0 flex-col` 包裹 | 净增 3 行 | 不会：两层变换物理隔离，贴边两件不受外层 `gap` 影响 | 低 | ✅ |
| 删掉 | 删除眨眼动效或全身欢迎档 | 违反已拍板 `BrandFigure.board.json` 行为 | 不会，但砍掉了已拍板体验 | 产品体验回退 | |

### 7. 用户要权衡的核心

没有。只修复 SVG 眨眼时的角度丢失/跳位、更新过期注释、并让空对话纸人真正贴合输入框上沿。

## 特征测试清单

- `src/design/agentFaceBlink.browser.test.ts`：覆盖 `data-blink` 定时添加/移除与减弱动效抑制（本次按任务约束未跑 vitest / Electron / build）。
- `src/ui/app-shell/shell/ShellNomiEntry.wiring.test.tsx`：覆盖收起态胶囊眨眼与姿态接线（本次未跑）。
- `src/workbench/ai/v4/agentPanelV4Blocks.test.ts`：覆盖 `data-v4-block="composer"` 存在性与顺序（本次未跑）。
- 视觉几何断言（`data-blink` 中 `<ellipse>` 保持 `-11°` 不跳位、`panelGreeting` 与 composer 重叠 `1px`）留待合入验证 / 浏览器走查实测。
