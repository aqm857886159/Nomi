# React Flow 13.1.0 × Nomi 生成画布：参考实现逐层对照

> 对照日期 2026-12-16 · 上游 `@xyflow/react` **13.1.0**（`@xyflow/system` 1.0.2）· 我们：`src/workbench/generationCanvas/reactFlow/`（唯一的 `<ReactFlow>` 在 `GenerationCanvasReactFlowViewport.tsx`）
> 参考实现 = reactflow.dev 的官方 API 文档、Learn 指南（无障碍、测试、性能、子流）与 examples（暗色模式、撤销重做、保存恢复）。同类各取一行：tldraw（`colorScheme` 用户偏好；`components.ErrorFallback` / `ShapeErrorFallback`，回退组件收 `TLErrorFallbackProps { error, editor? }`）、Excalidraw（`theme: "light" | "dark"`，默认 light，宿主传了就由宿主全权控制，`UIOptions.canvasActions.toggleTheme` 打开时用户才可切；props 文档里没有 onError，也没有错误边界）。
> 子流（sub-flows）那一层不重查：2026-09-07 已在 12.11.5 上逐条查过，见 `docs/research/2026-09-07-react-flow-subflows-vs-frame.md`（结论 B：保留自己的框投影，`extent:'parent'` 与 `expandParent` 两条语义和产品正面相反）。13.1.0 没有改父子语义，那份结论照用。
> 文件名里的 10-07 是登记欠账时约定的落点，不是对照日期。

## 一屏总结

1. **内核这一层我们基本照官方用。** 节点 / 边类型模块级定义并 memo、只渲染视口内元素、自定义连线预览、受控边加非受控节点，都和官方 Learn 指南一致。
2. **几处「有意不同」都有领域理由，且早有记录。** 框不用子流（09-07 那份）；连线合法性在产品层判（`isValidConnection` 登记为 unused）；视口动画逐帧直写，不用 `setViewport({ duration })`（d3-zoom 在面板宽 0 时算出 NaN，走查约 30% 白屏，见 `useReactFlowViewportAnimation.ts` 头注释）；撤销 / 保存走 Zustand 文档（R23：业务真相源不在内核里）。
3. **这次补齐的三格**：
   - `onError` 接到渲染层日志主人。原来正式版里内核报错一条不留。
   - `ariaLabelConfig` 走 i18n（zh / en）。
   - 光暗不传 `forceColorMode`。官方暗色示例用它，但 13.1.0 的样式表本来就按 `<html data-theme>` 定 `color-scheme`，主题主人只有一个。
4. **「没想到」四条**，见文末清单。其中两条影响用键盘 / 读屏的创作者：
   - 节点上按 Tab 打开的是添加菜单，焦点不会走到下一个节点。
   - 每条边有两个焦点停靠点。内核那个按回车选不中，名字还是英文 id。

## 0. 读了什么、没读什么

**读了**
- 13.1.0 的 `dist/index.d.ts`（`ReactFlowProps`）。
- `@xyflow/system` 1.0.2 的 `dist/index.js`：`defaultAriaLabelConfig`、`createDevWarn`、错误码 error001–016。
- `@xyflow/react` 的 `dist/index.js`：EdgeWrapper 的键盘与 aria 属性，NodeWrapper 的读屏说明。
- `dist/style.css` 的 `[data-theme]` 规则。
- reactflow.dev：API reference `<ReactFlow>`（onError / forceColorMode / ariaLabelConfig / disableKeyboardA11y / nodesFocusable / edgesFocusable）、Learn「Accessibility」「Testing」、Examples「Dark Mode」。
- tldraw.dev：`TldrawEditorBaseProps`、`TLEditorComponents`、`TLErrorFallbackProps`。
- Excalidraw SDK props 页。

**没读 / 没实测**
- 官方「Undo and Redo」「Helper Lines」是 Pro 示例，没拿到源码，只按公开说明对照。
- 没在读屏软件（VoiceOver）里实听。键盘与读屏两条「没想到」按源码和 DOM 属性推断。
- 单个节点渲染抛错会拖垮整个工作台：按代码推断（画布内没有错误边界），没造崩溃实测。

## 参考实现逐层对照

判定三档：`一致` / `有意不同(理由)` / `没想到`。九层裁掉「上下文」「模型与花费」「安全」三层：React Flow 是交互内核，不碰模型上下文、不花钱，也没有自己的安全面。裁剪写死在登记的 `layers` 里。下面六层按画布的意思读：
- 工具 = 节点 / 边 / 把手的类型注册；
- 转录渲染 = 画面渲染与主题；
- 会话 = 状态归属与持久化；
- 控制流 = 指针与键盘交互；
- 扩展 API = 内核留给宿主的扩展口；
- 观测与测试 = 报错去向与测试方式。

### 工具

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `nodeTypes` / `edgeTypes` 定义在组件外，否则每次渲染都是新对象，dev 下报 error002；自定义节点用 `memo` | `GenerationCanvasReactFlowNodes.tsx:564-565` 模块级导出，`React.memo` 配自定义比较器（`sameGenerationFlowNodeRender`） | 一致 | — |
| 把手 `<Handle>` 自带 `aria-label`（默认 "Handle"，经 `ariaLabelConfig['handle.ariaLabel']` 可换） | 把手组件自己传本地化 `aria-label`（`GenerationCanvasReactFlowNodes.tsx:189`）；内核那一键也给了中文 / 英文兜底（`canvasKernelProps.ts`） | 一致 | — |
| `isValidConnection` 在内核层判连线合法 | 不用；合法性由产品层判（槽位类型 × 产物类型），判定点在 `onConnect` 与槽位组件，登记为 unused | 有意不同（内核层再判一次会出现「内核说不行、产品说行」的分叉） | — |

### 转录渲染

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| 性能指南：大图开 `onlyRenderVisibleElements`，节点组件 memo，不在节点里订阅整张 nodes | `onlyRenderVisibleElements` 打开；节点外壳按 id 订阅（v13 pubSub）；远景走轻量 DOM LOD | 一致 | — |
| 暗色：官方示例在 `<ReactFlow forceColorMode={colorMode}>` 上传 `'light' \| 'dark' \| 'system'`，内核据此给根节点挂类名 | 不传。13.1.0 不传时根节点不挂 light / dark 类，样式表按 `[data-theme='dark'] .react-flow` 定 `color-scheme`，而 `<html data-theme>` 的唯一主人是 `src/theme/colorScheme.ts` 的 `applyNomiColorScheme`。真窗实测：zh 亮读回 `color-scheme: light`，en 暗读回 `dark`，根节点类名只有 `react-flow` | 有意不同（主题只有一个主人，再传一份就是第二条主题线；`canvasKernelProps.test.tsx` 钉住上游那条规则） | — |
| tldraw：主题是编辑器自己的用户偏好 `colorScheme: 'light' \| 'dark' \| 'system'`（默认 light）；Excalidraw：宿主传 `theme` 就全权控制，用户可切要另开 `toggleTheme` | 同上：画布不持有主题，跟着应用壳 | 有意不同（两家都是「编辑器是整个应用」，主题住编辑器里；我们的画布只是工作台的一块，主题归应用壳） | — |
| 边的标签、连线预览可自定义（`EdgeLabelRenderer`、`connectionLineComponent`） | 用 `EdgeLabelRenderer` 和自定义连线预览 `CanvasBatchConnectionLine` | 一致 | — |

### 会话

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| 两种用法：受控（`nodes` + `onNodesChange` + `applyNodeChanges`，或 `useNodesState`）和非受控（`defaultNodes`，内核持有） | 节点非受控（`defaultNodes`），由 `canvasNodeProjectionSync.ts` 把 Zustand 的投影对齐进内核；边受控（`edges`，没有 `onEdgesChange`） | 有意不同（R23：Zustand 是业务真相源，内核只放投影；节点非受控是为了拖动不经 React 每帧重渲） | — |
| 拖动经 `onNodesChange` 的 position change 回写 | 拖动期 `canvasDragDraft.ts` 直写内核 `nodeLookup` 并自己 `publishNodes`，松手时一次回写（`canvasDragWriteback.ts`） | 有意不同（高频投影：拖动不进 Zustand、不进历史；已在 `canvas.high-frequency-projection` 概念登记、带到期例外） | — |
| 保存恢复示例：`rfInstance.toObject()` 存 nodes / edges / viewport | 存的是 Nomi 的项目文档（节点领域数据、框、分类），视口单独落盘；不用 `toObject` | 有意不同（存盘对象是领域模型，不是内核快照） | — |
| 撤销重做示例（Pro）：对 nodes / edges 做快照栈 | 撤销在画布 store 里（`canvasStoreTypes.ts` 的 `undo`），覆盖内核看不见的状态（框、生成结果、分类） | 有意不同（同上，历史属于文档不属于内核） | — |

### 控制流

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| 无障碍指南：Tab 在所有可聚焦节点和边之间循环；回车 / 空格选中，Esc 清除；选中后方向键移动（Shift 加速）；`nodesFocusable` / `edgesFocusable` 默认 true | 节点可聚焦（`focusable: !readOnly`）、回车选中、方向键移动（`canvasDragWriteback.ts` 收方向键回写）都在；但焦点在节点上时，画布快捷键把 Tab 当成「打开添加节点菜单」（`useCanvasShortcuts.ts:184`，它的可交互选择器不含 `role="group"`），焦点走不到下一个节点 | **没想到** | 下一次画布键盘 / 读屏改动前：先定 Tab 的归属（节点上走焦点、空白处开菜单，或换一个开菜单的键），再动别的键位 |
| 边：内核的 `g.react-flow__edge` 可聚焦，回车把它加进内核的选中，`aria-label` 缺省是 `Edge from <source> to <target>` | 我们自己的边组件另有一条 `role="button"` 的命中路径（`GenerationCanvasReactFlowNodes.tsx` 的 `GenerationFlowEdgeView`），回车走 `onEdgeClick` 设 `activeEdge`，Delete 才删得掉；内核那个 `g` 也还可聚焦，但边是受控的、没有 `onEdgesChange`，回车选中被丢掉，名字是英文 id | **没想到** | 同上一条，一起做：每条边只留一个焦点停靠点（关掉内核那个，或让它就是我们的命中路径），名字走 `canvas.edge.*` 文案 |
| 删除：`deleteKeyCode` 默认 Backspace，内核删选中元素 | `deleteKeyCode={null}`，删除走画布快捷键（`useCanvasShortcuts.ts:157`）：还覆盖框、`activeEdge`，多选删除给撤销提示 | 有意不同（删除对象比内核看到的多，且要接撤销提示） | — |
| 框选：`selectionMode` 默认 Full（整张落进框才选中） | `SelectionMode.Partial` | 有意不同（2026-06-14 拍板：扫到就算选中） | — |
| 视口动画：`setViewport` / `fitView` 带 `duration`，走 d3-zoom 过渡 | 自研逐帧直写（`useReactFlowViewportAnimation.ts`），用户手势一开始就取消 | 有意不同（d3-zoom 在面板宽 0 时每帧算出 NaN，节点被判不可见；退出条件写在该文件头注释与 `docs/fixes/2026-09-25-canvas-no-auto-viewport.root-cause.json`） | — |

### 扩展 API

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| 子流：`parentId` + `extent: 'parent'` + `expandParent` + `type: 'group'` | 不用；框是 Zustand 里的显式成员名单，经 `ViewportPortal` 投影 | 有意不同（见 2026-09-07 那份 §4.1、§4.2：两条父子语义和产品正面相反） | — |
| `NodeToolbar`、`NodeResizer`、`ViewportPortal`、`Background` 等组件 | 用 `NodeToolbar`、`NodeResizer`、`ViewportPortal`；不用 `MiniMap`、`Controls`，缩放控件是设计系统自己的（`controlsHelp`） | 有意不同（控件要走 token 与双模式；内核控件的读屏文案仍经 `ariaLabelConfig` 本地化，日后启用也不是英文） | — |
| `ariaLabelConfig`：内核自带读屏文案可整体替换或本地化 | `useCanvasKernelAriaLabels()` 返回完整 `AriaLabelConfig`，文案住 `generationCommon.canvas.aria.kernel.*`，按 Nomi 实际键位写 | 一致 | — |

### 观测与测试

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `onError`：「不让应用炸掉，先往 console 打一条，再调这个回调」。缺省实现只在 development 打 | 接 `reportCanvasKernelError` → `src/desktop/rendererLog.ts`（主进程落盘、随反馈带走），按「码 + 原文」去重、上限 50 条 | 一致 | — |
| tldraw：编辑器内置错误边界，整体回退 `components.ErrorFallback`，单个图形回退 `ShapeErrorFallback`——一个图形坏了不拖垮编辑器；Excalidraw props 文档里没有 onError，也没有错误边界 | 画布内没有错误边界。最近的一层是工作台整块的 `lazyWithChunkBoundary('工作台')`（`src/ui/chunkBoundary.tsx`），所以一个节点渲染抛错，整个工作台都会降级 | **没想到**（按代码推断，未实测） | 下一次动节点外壳（`GenerationFlowNodeView`）前：节点级错误边界，回退成占位卡并进 `logRendererError`；量具见文末 |
| 测试指南：端到端用 Playwright / Cypress，不用额外配置；单测要先 `mockReactFlow()`，统一打桩 `ResizeObserver`、`DOMMatrixReadOnly` 等 | 端到端是 Electron 真窗走查（`tests/ux/*.walk.mjs`）；jsdom 单测各文件自己打桩 `ResizeObserver`，没有共用的一份 | **没想到** | 下一次新增渲染真内核的 jsdom 单测前：收成一个共用的测试桩模块（照官方 `mockReactFlow` 的清单） |

## 「没想到」清单（每条带量具）

待办编号由协调抄进私有待办时给。

| # | 问题 | 影响谁 | 量具（修好的判据，什么都不做必须红） | 补在哪个阶段前 |
|---|---|---|---|---|
| X1 | 焦点在节点上按 Tab 打开添加菜单，焦点不移到下一个节点 | 用键盘或读屏的创作者，到不了第二张卡 | jsdom 真内核单测：画两个节点，聚焦第一个按 Tab，`document.activeElement` 应是第二个节点的 wrapper，添加菜单不出现；空白处按 Tab 仍开菜单 | 下一次画布键盘 / 读屏改动前 |
| X2 | 每条边两个焦点停靠点；内核那个按回车选不中，名字是英文 id | 用键盘或读屏的创作者，会听到 `Edge from n1 to n2`，读到的说明（`edge.a11yDescription`，只挂在内核那个点上）还告诉他按回车可选中，按了却没反应 | 单测：一条边在 Tab 序列里恰好出现一次，名字等于 `canvas.edge.select` 的当前语言文案，按回车后 `activeEdge` 被设上 | 与 X1 同一刀 |
| X3 | 画布内没有错误边界，一个节点渲染抛错会降级整个工作台 | 所有创作者：一张坏数据的卡会让整块工作台不可用 | 单测：让一个节点的渲染抛错，其他节点和画布仍可见，坏卡显示占位，`logRendererError` 收到一条 | 下一次动节点外壳前 |
| X4 | jsdom 单测各自打桩 `ResizeObserver`，没有照官方 `mockReactFlow` 的共用桩 | 维护者：新测试漏桩就假红或假绿 | 量的是收敛：`rg "stubGlobal\('ResizeObserver'" src` 在画布目录下归零，改为引用共用桩 | 下一次新增渲染真内核的 jsdom 单测前 |
