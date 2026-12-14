# 方向检查：右侧停靠 Nomi 面板左缘调宽与头部拖拽可发现性

**这一处的全图在哪**：表外。外壳三形态宿主 `src/ui/app-shell/shell/ShellAgentHost.tsx` 经唯一头部插槽 `src/ui/app-shell/shell/agentPanelHeaderSlot.ts`（`AgentPanelHeaderSlotContext`）接入唯一面板实现 `src/workbench/ai/v4/AgentPanelV4Panel.tsx`（`data-board="agent.header.crisp-single-tier"`）；四个工作区（`CreationWorkspace.tsx`、`StoryboardWorkspace.tsx`、`GenerationWorkspace.tsx`、`PreviewWorkspace.tsx`）的停靠右栏共用 `src/workbench/AssistantPane.tsx`（`[data-assistant-resize]`）。

### 0. 一句话根因

停靠形态下 `AssistantPane.tsx` 左缘分隔把手悬停仅做 `ink-20 -> ink-30` 弱变化且无全高导轨，同时 `ShellAgentHost.tsx` 与 `AgentPanelV4Panel.tsx` 在 `dock` 形态下既未挂头部拖动引导也未阻止头部品牌字被拖选，导致用户试图拖动面板头部时无移动且无反馈。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 此前 `AgentPanelV4Panel.tsx` 多轮修复（流条目身份 / 内联错误条） | 在同一面板壳层叠加视觉与交互修复，头部停靠态未通过 `AgentPanelHeaderSlotContext` 接管拖拽尝试与防选字 | 共享外壳与面板边界未统一停靠交互契约 |
| 创作右栏拖动可发现性 | `[data-assistant-resize]` 悬停对比度极低，且停靠头部拖动无反馈、还会选中 `"Nomi"` 字样 | 停靠分隔视觉反馈不足 + 停靠头部手势无单次引导 |

### 2. 为什么这一类会一直出现

`AgentPanelV4Panel.tsx` 同时承担流渲染与外壳头部挂载，而停靠 / 浮窗判定归 `ShellAgentHost.tsx`；若不把停靠头部手势回调、一次性提示状态与 `select-none` 明确收口在 `AgentPanelHeaderSlotContext` + 唯一 `AssistantPane` 边界上，局部样式或局部提示会在各工作区或浮窗/停靠切换时分叉。三条体验铁律：不适用（不涉参数抽取、模型档案清单或画布节点生成点击）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 再次拖动停靠头部时重复弹提示骚扰用户，或切换到浮窗后提示残留 | `src/ui/app-shell/shell/ShellAgentHost.dockDragHint.dom.test.tsx` 验证第 2 次拖动、重挂宿主及切换 `float` 后不再显示 |
| 在 `zh-CN` / `en` 拖拽停靠头部非控件区时触发浏览器选中 `"Nomi"` 文本 | `AgentPanelV4Panel.tsx` `<header>` 带 `select-none`，并在真 Electron 窗口截图核验无蓝底选区 |

### 4. 靶子独立性检查

- 尺子是 `node scripts/goal-red-on-base.mjs`（对照 `origin/main` 基线生产代码必报断言红）、`ShellAgentHost.dockDragHint.dom.test.tsx`、`AssistantPane.test.tsx` 与 `tests/ux/ui.mjs` 真实 Electron 窗口中英文双轨截图，与实现独立。
- 无「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：Nomi 桌面外壳右侧停靠面板的左缘宽度调整把手高亮、停靠态头部拖动尝试识别与一次性引导轻提示。
归谁：三形态形态真源与外壳宿主归 `src/ui/app-shell/shell/ShellAgentHost.tsx`（`AgentPanelHeaderSlotContext`）；停靠左缘调宽分隔条归 `src/workbench/AssistantPane.tsx`；面板头部与提示条呈现归 `src/workbench/ai/v4/AgentPanelV4Panel.tsx`（复用 `V4Row` 流式容器与 `src/design/` token）。
我们哪里绕开了它：未在 `AssistantPane` 之外或某个工作区单独实现第二个分隔条或第二个头部提示框，也未在 `AgentPanelV4Panel` 内自持持久已读状态；所有停靠工作区共用同一套边界。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 仅改某一个工作区（如 `CreationWorkspace`）加局部提示或硬编码 CSS | 小 | 会：生成/预览/分镜停靠面板依然无提示，且样式与提示状态容易分叉 | 中 | 否 |
| 换一种做法 | 在唯一 `AssistantPane.tsx` 增加 token-only 悬停高亮导轨与 `title`；在 `ShellAgentHost.tsx` 唯一管理 `DOCK_HEADER_DRAG_HINT_SEEN_KEY` 与 `dockDragHint`，经 `AgentPanelHeaderSlotContext` 交给 `AgentPanelV4Panel.tsx` 在 `<header>`（带 `select-none`）以 `4px` 阈值识别拖动并渲染 `V4Row` 轻提示 | 小 | 不会：全部停靠工作区与三形态切换共用同一宿主与唯一已读门控 | 低（单测、DOM 集成、门岗与真窗截图全覆盖） | 是 |
| 删掉 | 取消停靠态或让停靠面板头部直接拖动切浮窗 | 破坏创作三栏固定工作流布局 | 会破坏 10-08 拍板的三形态语义 | 高 | 否 |

### 7. 用户要权衡的核心

保持创作工作区默认的右侧稳定停靠布局不变，仅通过左缘悬停高亮与首次误拖头部时的一次性轻提示，把「拖左缘调宽 / 点右上切浮窗」两条已有能力自然交到用户手里。

## 特征测试清单

- `src/workbench/AssistantPane.test.tsx`：验证 `[data-assistant-resize]` 的 `cursor-col-resize`、`title`/`aria-label`、悬停/拖拽 token 高亮类、拖拽与键盘调宽（含基线断言红）。
- `src/ui/app-shell/shell/ShellAgentHost.dockDragHint.dom.test.tsx`：验证 `zh-CN` / `en` 首次拖动停靠头部显示 `[data-agent-dock-drag-hint]`、点击按钮/原地点击不误触、关闭/超时/切浮窗/二次拖动/重挂宿主均不再重复触发。
- `src/ui/app-shell/shell/ShellAgentHost.floatDrag.dom.test.tsx`、`src/ui/app-shell/shell/shellCanvasChrome.structure.test.ts`、`src/ui/input/resizeSeparatorGesture.structure.test.ts`：守住浮窗头部起拖、头部铬框结构与分隔条手势认领不回潮。
