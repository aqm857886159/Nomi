# 模态输入层 Escape / 方向键统一派发（2026-12-20）

## 2026-12-21 复查 · Nightly 50734749811（`materialSitesEscape`）

`#2173` 在 `KEYBOARD_CONTROL_SELECTOR` 新增 `[aria-haspopup][aria-expanded="true"]`，本意是把原生菜单/下拉框的 `Escape` 留给控件本身；但内置浏览器工具条「素材网站」按钮声明 `aria-haspopup="dialog" aria-expanded="true"`，它弹出的 `[role="dialog"][aria-label="素材网站列表"]` 由宿主 `NomiBrowserDialog` 的 `useModalInputLayer` `onEscape` 关闭，被宽泛选择器误判为自带 Esc 处理的控件而穿透。将选择器收窄为 `[aria-haspopup]:not([aria-haspopup="dialog"]):not([aria-haspopup="false"])[aria-expanded="true"]`，同时保留 `aria-haspopup="menu"` 等原生下拉让路，并补充回归单测。

## 2026-12-21 复查 · Nightly 50694832702

目标取自原走查。选中节点后从版本宫格打开灯箱，右键翻一版，节点不动，第一次 Esc 关灯箱，第二次才收宫格。分镜行 6 的 @ 胶囊放大后一次 Esc 关预览，随后能悬停行间插入线。视频快进、输入法和模态内编辑、下拉操作都要留给控件。

| 修前从焦点元素按键 | 到 document 冒泡前发生的事 | 修前 jsdom 证据 |
|---|---|---|
| A8d，选中节点的灯箱关闭钮 | [React portal](https://react.dev/reference/react-dom/createPortal) 沿组件树冒泡到 React Flow 13.1.0 的 [NodeWrapper](https://github.com/xyflow/xyflow/blob/main/packages/react/src/components/NodeWrapper/index.tsx)，节点方向键先调用 preventDefault | 真 ReactFlow 内翻页回调 0 次，视频方向键也被取消 |
| 分镜 @ 胶囊放大 | 素材预览没接焦点，[ProseMirror](https://github.com/ProseMirror/prosemirror-view/blob/master/src/capturekeys.ts) 1.41.8 在编辑器取消键码 27 | 真 EditorView 聚焦后打开 AssetPreviewDialog，关窗回调 0 次 |

两处都在 #2141 新增的 defaultPrevented 检查处退出。A8d 先开宫格再点预览，NodeVersionCardsHost 的 effect 只依赖 expanded。反向挂载是单独的漏洞，先登记灯箱后登记宫格时旧 isTop() 返回 false。Mantine 在 window 捕获期自己关窗，无回调的模态必须继续挡住下层。

最早漏在派发设计。仅按挂载时间排栈并在冒泡阶段判断消费情况，混淆了前台控件和后台宿主。原单测直接发给 document 或手调监听，跳过了焦点元素。忽略 defaultPrevented 会误伤下拉框，也拦不住节点移动。恢复各自监听则重开双关路径。

沿用 `modal-input-layer` 唯一登记表，模态恒在非模态以上，同类保留打开顺序。唯一 document 监听在有模态时捕获，只有非模态时冒泡。已处理的事件、IME、编辑和菜单按键让路。关闭钮接住素材预览的焦点。画布灯箱用 [React Flow 的 nokey](https://github.com/xyflow/xyflow/blob/main/packages/system/src/utils/dom.ts) 隔离节点快捷键，连灯箱放行的视频键也不会被节点拦截。局部覆盖和工作区的共享读口仍由本仓负责，替换条件见 §5。

2026-12-28 复查两条原走查，预期上述两处失败均为 0，旧案「确认框上按 Esc 不关灯箱」和视频快进仍通过。任一失败重开。原走查未改，真窗由宿主协调复验。

## 2026-12-20 初查 · #2141

**这一处的全图在哪**：表外。相关全图见模态输入层设计卡 [2026-10-31-modal-input-priority](../../plan/2026-10-31-modal-input-priority.md) 与概念主人 [ui.modal-input-layer](../concept-owners/ui.modal-input-layer.json)。

触发：`fix-churn` 命中 `src/design/modalInputLayer.ts` / `src/workbench/generationCanvas/nodes/NodeMediaPreviewDialog.tsx`（近 14 天已有 `970b8a3b8` 与 `8eceabd64` 两个 fix，本次为第 3 个，来源为 Nightly `50607696791` 的 `modal-input-priority` `A8d` 阻断）。

### 0. 一句话根因

各个模态宿主各自挂 `document`/`window` 的 `keydown` 监听并各自判断自己是不是栈顶，导致一个 `Escape` 可以同时被两层处理或未消费穿透；且 `NodeMediaPreviewDialog` 把每次渲染新建的 `onClose` 放进监听/焦点 effect 依赖里，导致翻页时监听拆装、焦点抖动。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| Nightly `50607696791` · `modal-input-priority` `A8d`（本次） | 多个手写模态各自挂全局 `keydown`（`NodeMediaPreviewDialog`、`NodeShotCutPanel`、`ScreenshotCropOverlay`、`AssetPreviewDialog`、`PromptPreviewOverlay`、`ComfyuiWorkflowSettingsPage`、`NomiBrowserDialog`、`TimelineShortcutsDialog`），`NodeMediaPreviewDialog` 处理 `Escape` 时未 `preventDefault()`/`stopPropagation()` 且依赖易变的 `onClose` | 多监听器双派发 / 各自实现栈顶判断；生命周期 effect 依赖易变回调 |
| `970b8a3b8`（2026-12-17） | 画布格 `inert` 双写，改由 `modalInputLayer` 登记表 + `GenerationWorkspace` 单处渲染 | 同一模态输入层概念缺少唯一主人 |
| `8eceabd64`（2026-12-17） | 点名区域层关掉后还焦点分散在灯箱里，收进 `useModalInputLayer` 单处归还 | 同一模态输入层概念缺少唯一主人 |

### 2. 为什么这一类会一直出现

`modalInputLayer.ts` 之前只管「谁开着、盖住哪一格、算 `inert`、还焦点」，却把 `Escape` / 方向键留给每个宿主自己挂监听。结果每个新增或修改的模态都要自己记四件事：挂哪一阶段、查不查 `isTopLayer` / `isComposing` / `defaultPrevented`、调不调 `preventDefault` / `stopPropagation`、怎么把易变回调放进 ref。漏掉任何一件就会穿透或双关。

三条体验铁律里落在 ⑫「点了=以为的」：创作者在版本灯箱里按一次 `Escape` 以为只关大图，实际按键穿透 / 重复处理导致后面的版本宫格也被收起。⑩、⑪ 不涉及。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 只要还有手写模态各自挂 `document`/`window` `keydown` 监听，下次新增或修改灯箱/弹层就会再次漏掉 `isTopLayer`、`preventDefault`、`stopPropagation` 或 ref 稳定化 | `src/workbench/modalInputLayerCensus.test.ts` 已移除 6 个旧宿主全局监听条目，只保留 `src/design/modalInputLayer.ts` 唯一派发器；新模态自挂监听会直接红 |
| `ArrowRight` 翻页时若监听 effect 依赖内联回调，会反复拆装监听并重抢关闭钮焦点 | `src/workbench/generationCanvas/nodes/NodeMediaPreviewDialog.test.tsx` 断言翻页后 `keydown` 监听只挂 1 次、不重调 `focus` |

### 4. 靶子独立性检查

- 靶子是 Nightly 真窗走查 `tests/ux/modal-input-priority.walk.mjs` `A8d`：按 `ArrowRight` 翻页后按 `Escape`，灯箱关而版本宫格仍开着。
- 本次不改走查、不改阈值，直接修产品根因并补聚焦单测。

### 5. 这一整块归谁（P0）：现成库对比与是否切换

这一整块：模态层的栈、局部覆盖（灯箱只盖画布格）、`Escape` / 方向键栈顶派发、与 `inert` 配合的还焦点。
归谁：键盘事件标准归 DOM `KeyboardEvent.preventDefault()` / `stopPropagation()`（https://dom.spec.whatwg.org/#dom-event-preventdefault）；参考现成浮层实现为 React Aria Overlays（https://react-spectrum.adobe.com/react-aria/useOverlay.html）与 Radix `DismissableLayer`（https://github.com/radix-ui/primitives/tree/main/packages/react/dismissable-layer），Mantine `Modal` 见 https://mantine.dev/core/modal/；在 Nomi 仓内层叠与输入让路的唯一主人是 `src/design/modalInputLayer.ts:openModalInputLayer` 与 `src/workbench/shortcutSurface.ts:148`。
我们哪里绕开了它：8 个手写模态宿主（`NodeMediaPreviewDialog.tsx`、`NodeShotCutPanel.tsx`、`ScreenshotCropOverlay.tsx`、`AssetPreviewDialog.tsx`、`PromptPreviewOverlay.tsx`、`ComfyuiWorkflowSettingsPage.tsx`、`NomiBrowserDialog.tsx`、`TimelineShortcutsDialog.tsx`）各自绕开 `modalInputLayer.ts` 自挂 `document`/`window` 的 `Escape` 监听并各自判断栈顶与消费状态，且 `NodeMediaPreviewDialog.tsx` 把易变的 `onClose` 放进 effect 依赖。

**已核实 `package.json`**：
- `@react-aria/overlays`（React Aria）：**未安装**。
- `@radix-ui/react-dismissable-layer`：**未直接安装**（仅作为 `@radix-ui/react-context-menu` / `dropdown-menu` / `focus-scope` / `hover-card` / `tooltip` 的传递依赖存在；`@radix-ui/react-focus-scope` 1.1.16 已直接安装）。
- `@mantine/core` `^8.3.18` / `@mantine/modals` `^8.3.18`：已安装，但 Mantine Modal 只在 `window` 捕获期自管 `Escape`，无「当前开着哪些层」读接口，也不支持局部区域覆盖。

**它提供 / 我们自写了对比表**：

| 维度 | React Aria Overlays (`useOverlay` / `useModalOverlay`) | Radix `DismissableLayer`（+ `FocusScope`） | 我们自写（`src/design/modalInputLayer.ts`） |
|---|---|---|---|
| **栈与层叠** | **它提供**：内部 `visibleOverlays` 栈记录打开顺序，只派给栈顶 | **它提供**：模块级 `layers` 集合记录打开顺序，判定 `isHighestLayer` | **我们自写了**：`layers[]` 栈 + `closedDuring` 同事件保活 + **局部覆盖 `covers`**（灯箱只盖画布格、旁边时间轴仍可用，两个库都只有整窗概念） |
| **Escape 派发** | **它提供**：栈顶层消费 `Escape`（`stopPropagation` / `preventDefault`），`isComposing` 守卫 | **它提供**：`onEscapeKeyDown` 只派给最高层，支持 `preventDefault` 拦截 | **我们自写了（本次收口）**：唯一 `document` `keydown` 监听，一次只派给 `liveLayers().at(-1)` 并统一 `preventDefault` + `stopPropagation`，跳过 `isComposing` / `defaultPrevented`，支持 `canHandle`（切到预览页不吞键）与 `onArrow`（跳过 `<video>`） |
| **焦点归还** | **它提供**：`FocusScope` `restoreFocus` 在卸载时归还 | **它提供**：`FocusScope` `onUnmountAutoFocus` 归还 | **我们自写了**：仅针对 `covers` 非空的画布格层，在微任务（宿主摘掉 `inert` 后）且焦点落回 `body` 时归还；整窗 `DesignModal` 仍由 Mantine 管 |
| **与 Mantine 互通** | 不互通（Mantine Modal 不往它登记） | 不互通（Mantine Modal 不往它登记） | `DesignModal` 统一调 `useModalInputLayer`，手写模态全表由 `modalInputLayerCensus.test.ts` 钉死 |

**推荐**：
- **0.26 发行前**：保留本次在 `src/design/modalInputLayer.ts` 的唯一派发器收敛修复（改动最小、零新依赖、已把「两层处理同一个 `Escape`」变成结构上不可能）。
- **0.26 切版后**：**暂不整套切 React Aria / Radix `DismissableLayer`**——只要产品仍以 Mantine `Modal` 为弹窗主力且保留「灯箱只盖画布格、时间轴可用」这一领域约束，强切会形成双栈分叉；只有当弹窗体系整体迁出 Mantine、并确认能表达局部覆盖与外部读栈接口时，才按 `self-written.json` 的 `revisitWhen` 替换并删除本文件。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修（单文件止血） | 只在 `NodeMediaPreviewDialog.tsx` 补 `preventDefault()`/`stopPropagation()` 和 `onCloseRef` | 改动最小 | **会**：其它 7 个手写模态仍各自挂监听，继续靠人记 | 中 | 否（Mac1 `#7886202874` 明确否定） |
| **换一种做法（源头收口）** | `modalInputLayer.ts` 挂唯一 `document` `keydown` 监听，统一向 `liveLayers().at(-1)` 派发 `onEscape` / `onArrow`（含 `canHandle`、`preventDefault`、`stopPropagation`、ref 稳定化）；迁移 8 个模态宿主并删掉各自的 `Escape` 监听 | 跨 1 个内核 + 8 个调用点 + 普查测试 | **不会**：`modalInputLayerCensus` 拦住新增自挂监听，两层同时处理同一 `Escape` 在结构上造不出来 | 低 | **推荐（本次采用）** |
| 删掉并换三方库 | 引入 React Aria Overlays 或直接依赖 Radix `DismissableLayer` 替换 `modalInputLayer.ts` | 需同时替换 Mantine Modal 并另解局部覆盖与全局快捷键让路，风险远超 0.26 RC | 取决于是否双栈 | 高 | 否（0.26 后按 `revisitWhen` 复核） |

### 7. 用户要权衡的核心

零取舍：创作者按 `Escape` 永远只关最上层弹层；版本灯箱翻页不抖监听、不抢焦点；切到预览页或焦点在 `<video>` 上时按键不被误吞。

## 特征测试清单

- `src/design/modalInputLayer.test.ts` 使用 DOM 派发，覆盖模态与宫格两种打开顺序、冒泡阻断、无回调的模态、同事件关闭、失活让路、视频、IME、输入框、下拉及非模态消费顺序。
- `src/workbench/assets/AssetPreviewDialog.test.tsx` 从聚焦的 ProseMirror 打开预览，验证 Esc 只交给预览。
- `src/workbench/generationCanvas/nodes/NodeMediaPreviewDialog.test.tsx`：A8d（灯箱叠在版本宫格上按一次 `Escape` 只关灯箱，关闭后第二次 `Escape` 关宫格）、叠层上层抢先只关顶层、`ArrowRight` 内联回调不拆装监听且不重抢焦点、宿主失活放行、`<video>` 跳过方向键。
- 相关回归：`src/workbench/generation/canvasCellInert.test.tsx`、`src/workbench/generationCanvas/nodes/versionCards/NodeVersionCards.test.ts`、`src/workbench/modalInputLayerCensus.test.ts`（含 `addEventListener('keydown')` 只减不增基线反例/正例）、`src/workbench/shortcutSurface.modalLayer.matrix.test.ts`。

## 后续项（明确拆分）

### 本 PR 范围（#2141）

- 已完成：8 个手写模态宿主的 `Escape` / 方向键统一迁入 `src/design/modalInputLayer.ts` 唯一派发器（`NodeMediaPreviewDialog`、`NodeShotCutPanel`、`ScreenshotCropOverlay`、`AssetPreviewDialog`、`PromptPreviewOverlay`、`ComfyuiWorkflowSettingsPage`、`NomiBrowserDialog/View`、`TimelineShortcutsDialog` 的 Esc）。
- 已完成：补齐非模态 `openModalEscapeHandler` / `useModalEscapeHandler`（不拦工作区快捷键、不写 `inert`、不打断手势，共用栈顶 Esc 派发），并迁入 7 个可与画布格模态叠放的面板/浮层/菜单 Esc 监听：
  - `src/workbench/generationCanvas/nodes/NodeVideoClipPanel.tsx`
  - `src/workbench/generationCanvas/nodes/PanoramaViewer.tsx`
  - `src/workbench/generationCanvas/nodes/versionCards/NodeVersionCardsHost.tsx`（仅 Esc 监听；`useAltHeld` 保留在基线）
  - `src/workbench/generationCanvas/components/useCanvasFrameActions.ts`
  - `src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowMenus.ts`
  - `src/workbench/generationCanvas/nodes/whiteboard/useWhiteboardSelectionActions.ts`
  - `src/workbench/generationCanvas/nodes/parameterPanelPlacement.ts`
- 已完成：新增只减不增门岗 `scripts/keydown-listener-baseline.json`（在 `docs/engineering/debt-lists.json` 登记为 `kind: "capacity"`），接进既有门岗链 `src/workbench/modalInputLayerCensus.test.ts`（反例：新增监听 / 未下调基线判红；正例：存量不变且排除 `modalInputLayer.ts` 自身通过）。存量计数：46 → 39 处（35 文件，不含 `modalInputLayer.ts`、测试与 `src/devlab`）。

### `0.26` `U-overlay-adopt`（不在本 PR 修改，已记入基线存量）

- `src/design/useOverlayEscape.ts`（手写浮层 Esc 原语，有 `hasOpenDialogAbove` 仲裁）
- `src/workbench/settings/SettingsDialog.tsx`（2 处：捕获期标记 + 冒泡期 Esc）
- `src/ui/onboarding/ModelSettingsDetailDialog.tsx`（2 处：捕获期标记 + 冒泡期 Esc）
- `src/workbench/generationCanvas/nodes/director/panels/Popover.tsx`（导演台捕获期浮层 Esc；与之联动的 `DirectorEditor.tsx` / `useDismissOnEscape.ts` / `DirectorViewport.tsx` 因导演台外壳 `stopPropagation` 依赖捕获期，一并留给导演台 Esc 链与 `U-overlay-adopt` 收口）
- `src/workbench/timeline/TimelineShortcutsDialog.tsx`（Esc 已在本 PR 迁走，剩余 1 处为 `?` 帮助切换键）
- `UpdateDialog`（当前无 `addEventListener('keydown')`）

### 其它留在基线存量的非 Esc / 独立作用域监听

- 多键快捷键 / 移动 / 修饰键状态监听：`useCanvasShortcuts.ts`、`useCanvasFrameTool.ts`、`ClipNode.tsx`、`NodeVersionCardsHost.tsx`（`useAltHeld`）、`useGenerationCanvasReactFlowPointer.ts`（Space 平移）、`ViewCamera.tsx`、`useDirectorHotkeys.ts`、`TimelinePanel.tsx`、`ShellAgentHost.tsx`、`shortcutSurface.ts`、`canvasDropActiveFlag.ts`、`useProjectWindowLifecycle.ts`、`timelineGesture.ts`。
- 独立窗口 / 非画布模态：`NomiBrowserDialog.tsx`、`BrowserAssetOverlayApp.tsx`、`NomiBrowserAssetPopover.tsx`、`useBrowserAssetActions.ts`、`ApimartConnectPage.tsx`、`WorkflowNodeMenu.tsx`、`AssetLibraryPanel.tsx`、`GenerationListView.tsx`、`HandbookPanel.tsx`、`OnboardingSpotlight.tsx`、`EditingLayoutMenu.tsx`、`TaskCenterPanel.tsx`、`AnchoredPopover.tsx`、`CanvasPickModeLayer.tsx`（捕获期点选取消）。

### 补充说明（`timeline-track-controls` 命中）

`src/workbench/timeline/TimelineShortcutsDialog.tsx`（改为 `initialFocus="dialog"` 以消除 Mantine `Modal` 默认落焦在 `×` 关闭钮引发的 196px 聚焦环差异）因位于 `src/workbench/timeline/` 目录下触发自写登记 `timeline-track-controls` 复查提醒。该弹窗已完全委托 `@mantine/core` `Modal`，不涉及自写轨道控件；`timeline-track-controls` 本体仍按原 `under-review` 计划独立评估替换（待 `react-timeline-editor` 原型验收决策后切换）。
