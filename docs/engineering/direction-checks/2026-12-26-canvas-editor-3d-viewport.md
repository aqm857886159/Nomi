# 方向检查：画布底排卡片编辑区可达与 3D 预览布局尺寸

**这一处的全图在哪**：表外（画布选择平移 `src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.ts` 与三维画布唯一入口 `src/workbench/generationCanvas/nodes/fencedCanvas.tsx`）。

### 0. 一句话根因

交互与渲染测量把祖先命中、未挂载默认高度、或入场缩放视觉矩形当作最终布局空间，导致底排卡片的生成按钮落出可见区、三维预览弹窗首帧留缝。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 底排卡片点击后「生成」不可见 / 第二次点击不再平移 | `target.closest('.react-flow__pane')` 把卡片点击误判为背景框选；重复点击已选卡片不触发订阅；未等延迟挂载的生成框即按 220px 默认高度测算 | 手势归属误判与未挂载测量失真 |
| 连点两张卡，第二下点空；按着 Shift 时两张都没选上（2026-12-27，云端走查红，真窗口复现） | 画布等编辑框挂上才挪，而第一次点卡一定先出骨架，React 把骨架至少压 300 毫秒，于是点完 350 毫秒起才右滑 157px，正落在点下一张的时候；块早就下载好也一样，因为重新 `import()` 要隔一个任务才还。改成先拉好的块当场交还（`src/ui/chunkBoundary.tsx`），按着 Shift 时不挪 | 挪画布的时刻落进下一次点击 |
| 3D 预览弹窗首帧右侧与底边留空 | 弹窗入场动画带 CSS 缩放，R3F 默认用 `getBoundingClientRect` 量出 392px 而非 404px 布局盒，动画结束后不重测 | 视觉变换矩形替代布局尺寸 |

### 2. 为什么这一类会一直出现

画布节点与生成框处于 React Flow 缩放坐标系与屏幕固定像素反缩放的混合坐标系中，且 `BaseGenerationNode` 对生成框做延迟挂载；若平移触发只看祖先类名或只听选区集合变更、并在生成框挂载前即量矩形，任何靠下卡片、长提示词卡片或时间轴 / 助手打开后的二次点击都会落出 `editingView`。三维预览侧若不统一按布局盒测量，任何带入场缩放的弹窗都会复现留缝。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑫ 点了=以为的 | 点击底排卡片（含适应视图、时间轴 / 助手开启后的首次与再次点击）后，提示词框与「生成」整块都在 `editingView` 内；打开 3D 预览弹窗首帧铺满容器 | `useSelectionComposerPan.test.ts` 与 `fencedCanvas.invariant.test.ts` |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 适应视图或时间轴 / 助手开启后，再次点击已选底排卡片不会平移，底栏被遮挡 | `npx vitest run src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.test.ts` |
| 延迟挂载的长提示词卡片按 220px 测算，生成按钮被时间轴与底栏裁切 | 同上（等待 `composerMounted` 测真实高度用例） |
| 编辑框已趁空闲拉好、按着 Shift 不挪以后，0.3 秒以内连点两张仍可能点空：选中后总要挪一下画布。要彻底没有，只能选中后不挪 | 真窗口：点 A，隔 100 / 300 / 500 毫秒按原位置点 B，看第二下落在谁身上 |
| 带入场缩放动画的 3D 预览弹窗首帧小一圈、留出右底缝 | `npx vitest run src/workbench/generationCanvas/nodes/fencedCanvas.invariant.test.ts` |

### 4. 靶子独立性检查

- `useSelectionComposerPan.test.ts` 直接断言用户可见结果（生成框顶底左右落入 `editingView`，以及版本网格展开、生成框不挂载时不等待也不平移）；`fencedCanvas.invariant.test.ts` 仅验证唯一入口向 `<Canvas>` 透传且不可覆盖 `resize={{ offsetSize: true }}`（真机 Electron / WebGL 弹窗首帧渲染仍未验证）；去掉修复逻辑即红，未见修对反降证据。

### 5. 这一整块归谁（P0）

这一整块：画布单选编辑区视口平移（自写登记 `canvas-selection-composer-viewport`）与三维画布布局尺寸测量。
归谁：`src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.ts:17`（复用 `selectionComposerViewport.ts` 与 `editingView`）和 `@react-three/fiber` 9.8.2 + `react-use-measure` 2.1.7（https://github.com/pmndrs/react-use-measure/blob/master/src/index.ts，经唯一入口 `src/workbench/generationCanvas/nodes/fencedCanvas.tsx:16` 透传 `offsetSize: true`）。
我们哪里绕开了它：`useSelectionComposerPan.ts:48` 用 `closest('.react-flow__pane')` 误拦了节点点击、未等待 `composerMounted`、也未处理已选卡再次点击；`fencedCanvas.tsx:19` 未显式开启 `resize.offsetSize`。

**成熟实现对照**：
- **L1**：`react-use-measure` `offsetSize: true`（https://github.com/pmndrs/react-use-measure/blob/master/src/index.ts）直接读取不受 CSS `transform` 影响的 `offsetWidth` / `offsetHeight`，无需自写动画监听或补发 `resize`。
- **L2**：React Flow `Pane`（https://github.com/xyflow/xyflow/blob/main/packages/react/src/container/Pane/index.tsx）包裹所有节点，区分背景与节点必须按目标本身匹配 `matches('.react-flow__pane')`。
- **L3**：`@floating-ui/react`（`0.27.20`）适用于相对参考节点定位的浮层（如 `AnchoredPopover` / `Popover`），但不能替 React Flow 平移画布相机；且 `docs/engineering/concept-owners/canvas.composer-placement.json` 已锁定生成框钉在节点正下方、不脱离节点自行翻转 / 夹取，因此 `canvas-selection-composer-viewport` 在生成框改为舞台停靠层或 React Flow 原生支持反缩放外接盒取景前保留自写。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在弹窗或走查里补发 `window.dispatchEvent(new Event('resize'))`、或在点击处加硬编码偏移 | 双轨维护且换窗口/缩放即失效 | 会，新弹窗和不同提示词高度继续漂 | 高 | 放弃 |
| 换一种做法 | `FencedCanvas` 唯一入口接入 `react-use-measure` `offsetSize: true`；`useSelectionComposerPan` 按 `matches('.react-flow__pane')` 区分背景、等待 `composerMounted` 量真实高度并复用同一 `scheduleReveal` 处理已选卡点击 | 极小改动且不增加非领域自写行数 | 不会在同入口复发；若未来新增不经 `FencedCanvas` 的 3D 画布，由 `fencedCanvas.invariant.test.ts` 拦截 | 低 | 推荐 |
| 删掉 | 删掉生成框延迟挂载或删掉选择自动平移 | 会拖慢选中响应或让底排卡完全不可达 | 会，直接损害体验 | 高 | 放弃 |

### 7. 用户要权衡的核心

不改变「生成框钉在节点正下方、宽度固定、不脱离节点自行翻转或夹取」的既有规则，仅在用户点击应挂载生成框的卡片时把真实挂载后的生成框完整平移进扣掉时间轴与助手面板的可见区，并让 3D 预览通过 `offsetSize: true` 按未缩放布局尺寸测量。

## 特征测试清单

- `src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.test.ts`
- `src/workbench/generationCanvas/reactFlow/selectionComposerViewport.test.ts`
- `src/workbench/generationCanvas/nodes/fencedCanvas.invariant.test.ts`
- `src/workbench/generationCanvas/nodes/composerCanvasPlacement.test.ts`
