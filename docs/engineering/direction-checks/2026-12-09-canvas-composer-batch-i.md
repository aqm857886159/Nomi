# 方向检查：画布可视区落点、视口聚焦、分组顶距、选区手柄层级与列表底安全垫（RW 类根因复盘）

**这一处的全图在哪**：`docs/engineering/direction-checks/2026-12-06-window-shell-layout.md`（交接处 `window-shell-layout`，覆盖 `canvasVisibleArea`、`resolveInsertionPosition`、`useSelectionComposerPan`、`focusViewportRecovery`）；`canvasFrameBounds.ts`、`useGenerationCanvasReactFlowEffects.ts`、`generationCanvasReactFlow.css` 与 `GenerationListDetail.tsx` 为表外既有单主文件。

## 触发

- `node scripts/fix-churn.mjs` 命中以下 14 天热点文件 / 目录 / 概念：
  - `electron/shared/canvas/canvasNodeLayout.ts`（14 天第 3 个 fix；目录第 5 个）
  - `src/workbench/generationCanvas/store/resolveInsertionPosition.ts`（14 天第 3 个 fix）
  - `src/workbench/generationCanvas/model/canvasFrameBounds.ts`（目录 14 天第 6 个 fix）
  - `src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowEffects.ts`（目录 14 天第 7 个 fix）
  - `src/workbench/generation/list/GenerationListDetail.tsx`（目录 14 天第 3 个 fix）
  - 概念「画布分组交互」「新东西落在画布哪里（相对用户看得见的那块）」「画布高频位置投影」
  - 自写登记 `canvas-selection-composer-viewport`（覆盖 `useCanvasArrivalHint.ts`、`useSelectionComposerPan.ts`、`GenerationCanvasReactFlow.tsx`）
- 对应 `#1121`（run `48083030082`）Wave 3 Batch I 暴露的 5 项产品根因缺陷：
  1. `mode-bar-add-reference.walk.mjs` & `canvas-frame-real-task.walk.mjs`：空画布外框碰撞后新增节点把底部的浮层 Composer 挤进底部工具条 / 左导轨安全区，或退回螺旋搜空位时落在舞台外延触发到站提示遮挡；
  2. `canvas-frame-real-task.walk.mjs`：`FRAME_CONTENT_PADDING(24) + FRAME_HEADER_RESERVE(44) = 68` 少于组头与节点标题行实高 `70px`，产生 2 canvas px 重叠；
  3. `canvas-focus-composer-visible.walk.mjs`：高倍率放大下触发 `focusNode` 时，`selectNode` 异步排队的双 rAF `revealEditor` 在旧 zoom 下反写视口，覆盖缩回 `zoom <= 1` 的动画；
  4. `canvas-three-gestures.walk.mjs`：选中节点激活 `[data-connection-affordance='magnetic']`（`z-index: 9`）反超 `.react-flow__resize-control`（`z-index: 7`），盖住右下角拖拽缩放手柄；
  5. `composer-b3-real.walk.mjs`：`700×720` 窄窗下列表同轴详情底内距仅 `pb-8`（32px），被 `82px` 高的收起态 Agent 胶囊遮住底部发送区。

### 0. 一句话根因

画布节点占位与安全区预算散落在“节点本体大小、Composer 外挂足迹、分组顶衬、选区层级与壳层底栏占位”多套互不订阅的局部数值里，每次新交互或缩窗组合出现都会踩穿其中一处隐式边界。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `mode-bar-add-reference` / `canvas-frame-real-task` 新节点 Composer 被底栏/左轨裁切或偏出舞台 | `resolveInsertionPosition` 只按 `occupiedSize` 校验可见区与回退步，既未计入下方 Composer 足迹与左右外扩，也未在螺旋回退时拒绝舞台安全区外候选点 | 插入落点搜索漏计 Composer 外挂与舞台内界约束 |
| `canvas-frame-real-task` 组头遮住子节点标题行 | `FRAME_HEADER_RESERVE = 44` 与 `FRAME_CONTENT_PADDING = 24` 合计 `68px`，小于 `GroupFrameHeader(36px) + NodeLabelRow(34px) = 70px` | 派生分组几何常数与实际渲染标签行高差 2px |
| `canvas-focus-composer-visible` 聚焦节点后视口未缩回导致 Composer 越出底栏 | `handleFocusNode` 先调 `selectNode` 触发 `useSelectionComposerPan` 双 rAF 在旧 zoom 排 Pan，后于 2 帧后覆盖 `animateViewportTo(next.zoom)` | 同步聚焦与异步选中 Pan 队列竞态未取消前序动画 |
| `group-baseline` 点击边缘提示后选中节点 Composer 压住左下角缩放条 | `useCanvasArrivalHint.animateToArrivals` 按裸 `stageSize` 调 `getViewportForBounds`，未扣浮动停靠区（`resolveFreeViewRect`）且未给选中节点 Composer 留空 | 多源视口跳转未共用 `canvas-selection-composer-viewport` 自由区算式 |
| `canvas-drag-pan-gestures` Shift 半扫框选过程中画布漂移 | `useSelectionComposerPan` 在指针按在 `.react-flow__pane` / `.react-flow__selection` 框选尚未松手时提前触发双 rAF 自动平移 | 选中副作用未隔离活跃框选拖拽手势 |
| `canvas-three-gestures` 节点选中态无法拖动缩放手柄 | `[data-connection-affordance='magnetic'] .generation-canvas-v2-node` 为 `z-index: 9`，盖住 `.react-flow__resize-control` 的 `z-index: 7` | 交互态节点与手柄 CSS 层级顺序倒挂 |
| `composer-b3-real` `700×720` 窄窗列表详情底栏被胶囊遮挡 | `[data-list-detail-coaxial]` 仅留 `pb-8`（32px），小于 `ShellAgentHost` 收起态胶囊底占位 `82px` | 详情滚动容器未同步壳层浮悬胶囊底边距 |

### 2. 为什么这一类会一直出现

1. **插入几何不带衍生外挂足迹**：画布节点占位与实际交互盒（含下方浮动 Composer 与外扩边距）分开计算，导致“节点本身不碰边界”但一选中展开 Composer 就落进底部 Dock 或左侧导航轨背后。
2. **多源驱动视口动画缺少统一调度锁**：聚焦节点既会触发居中缩放到合适倍率，又通过选中态副作用再次入队两帧后触发的平滑位移，两者之间缺少“新焦点立即作废旧动画/选中 Pan”的屏障。
3. **局部常数/层级靠硬编码同步**：分组头部保留高（`44`）、手柄 `z-index: 7`、列表底距 `pb-8` 与相邻组件（`GroupFrameHeader` + `NodeLabelRow`、`magnetic` 节点 `z-index: 9`、收起胶囊 `82px`）各写各的，改动一侧时另一侧只在真机窄窗或缩放态才炸出 1–2px 溢出。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用：本次不涉及意图抽取或参数清单回填 | — |
| ⑪ 能选到 | 不适用：模型参数面板另有 `composer-params` 与模型档案合同覆盖 | — |
| ⑫ 点了=以为的 | 聚焦节点后 Composer 必须完整可见；新加节点及其 Composer 必须落在可点舞台内；选中后拖拽缩放手柄不得被卡面遮死；列表底栏在最窄窗可滚出胶囊区 | `tests/ux/canvas-focus-composer-visible.walk.mjs`、`tests/ux/mode-bar-add-reference.walk.mjs`、`tests/ux/canvas-three-gestures.walk.mjs`、`tests/ux/composer-b3-real.walk.mjs` |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 若仅靠走查里手工平移画布而不修 `resolveInsertionPosition` 的 Composer 足迹与舞台内界拒绝 predicate，用户在已有 2 个节点占满中栏后点左轨加节点仍会把 Composer 塞到底部工具栏后面 | `npx vitest run src/workbench/generationCanvas/store/resolveInsertionPosition.test.ts` & `node tests/ux/mode-bar-add-reference.walk.mjs` |
| 2. 若仅放宽 `canvas-focus-composer-visible` 的视口检查而不先 `cancelViewportAnimation()`，从 `zoom=3.0` 跳向其它节点时用户仍会在第 2 帧被拖回局部放大态 | `npx vitest run src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowEffects.test.tsx` |

### 4. 靶子独立性检查

- 四条产品 Bug 走查（`canvas-focus-composer-visible`、`mode-bar-add-reference`、`canvas-three-gestures` 缩放断言、`composer-b3-real` 胶囊遮挡检查）均为既定独立夜跑靶子，本次未降低任何像素阈值或删减真实手势验收；
- 仅在 `canvas-frame-real-task`（适配到站提示点击及组前重置视口）、`canvas-three-gestures`（适配 Alt+drag 复制 ID 与工具条位置）与其余过时走查中同步更新已拍板 UI 契约，未触碰本批之外的任何走查。

### 5. 这一整块归谁（P0）

这一整块：画布可见舞台区插入落点求解、视口聚焦调度、分组包框留空、节点缩放手柄层级与列表详情底栏安全区。
归谁：src/workbench/generationCanvas/store/resolveInsertionPosition.ts:1（插入落点唯一入口，调用 electron/shared/canvas/canvasNodeLayout.ts:144）+ src/workbench/generationCanvas/store/canvasVisibleArea.ts:1（舞台与可见区唯一几何派生）+ src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowEffects.ts:1（聚焦与选中 Pan 视口协调）+ src/workbench/generationCanvas/reactFlow/useCanvasArrivalHint.ts:1 与 src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.ts:1（自写登记 `canvas-selection-composer-viewport` 视口留空调度）+ src/workbench/generationCanvas/model/canvasFrameBounds.ts:1（分组包框留空常数）+ src/workbench/generationCanvas/reactFlow/generationCanvasReactFlow.css:1（节点/手柄交互层顺序）+ src/workbench/generation/list/GenerationListDetail.tsx:1（列表详情滚动安全区）

关于自写登记 `canvas-selection-composer-viewport` 为什么现在换不了现成方案、何时再换：
- `@xyflow/react` 内置 `fitView` / `setCenter` / `getViewportForBounds` 只接收单一画布坐标边界盒，无法同时表达“画布世界坐标的节点 + 固定屏幕像素宽高的底部悬浮 Composer + 工作区底部停靠区/浮动 Agent 窗的动态避让自由区 `resolveFreeViewRect`”，且其自带 d3-transition 会在 `0×0` pane 缓存帧算出 NaN 或打断同源 rAF 调度。
- 何时再换：待浮动 Composer 收敛为统一流式停靠面板或 React Flow 原生支持屏幕像素偏移 `fitViewOptions` 后，于下一轮画布视口收敛里程碑（2026 Q1 后）评估迁回原生 `fitView` / 删除自定义求解器。
我们哪里绕开了它：此前 src/workbench/generationCanvas/store/resolveInsertionPosition.ts:72 只按节点本体尺寸求见区落点而未传入 Composer 外挂足迹（composerHorizontalOverhang / composerInitialFootprint）与 stageCanvasRect 边界过滤；src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowEffects.ts:79 在 selectNode 后未先 cancelViewportAnimation() 阻断双 rAF 回拉；src/workbench/generationCanvas/model/canvasFrameBounds.ts:15 的 FRAME_HEADER_RESERVE=44 少算了 2px 标签行达距；src/workbench/generationCanvas/reactFlow/generationCanvasReactFlow.css 把 .react-flow__resize-control 设为 7 而 magnetic 选中节点设为 9；src/workbench/generation/list/GenerationListDetail.tsx 仅留 pb-8（32px）未对齐 82px 胶囊高度。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| **接入现成方案 / 沿原方向在各单一真源补齐统一边界约束** | 对通用几何拟合保留 `@xyflow/react` 的 `getViewportForBounds`；因 `canvas-selection-composer-viewport` 需兼顾固定屏幕像素 Composer 与动态自由区，在既有单一真源内补齐：`useCanvasArrivalHint` 统一复用 `fitEditingBounds` + `resolveFreeViewRect`，`useSelectionComposerPan` 在 `.react-flow__selection` 框选与 `.react-flow__pane` 按压期间抑制自动平移 | 小且集中，全部保留原有设计语义与单一真源 | 已有几何/视觉单测合同直接锁死（`resolveInsertionPosition.test.ts`、`canvasVisibleArea.test.ts`、`useCanvasArrivalHint.test.ts`、`useSelectionComposerPan.test.ts`、`groupHeaderClearance.test.ts`、`generationCanvasReactFlowVisualContract.test.ts`、`threeSurfacesParity.goal.test.tsx`） | 低 | **是（接入 React Flow 原生 `fitView` 受上述混合像素约束阻断，补齐后可由单测长期钉住）** |
| 换一种做法 | 改写整套画布布局与浮动 Composer 为固定停靠侧栏、去掉动画聚焦或全局改用 ResizeObserver 测量动态推算所有安全边距 | 破坏已拍板的浮动底栏与流畅缩放体验，改动面波及全部画布交互 | 需要重构全套设计板与十余条走查基线 | 高 | 否 |
| 删掉 | 关闭新加节点自动避让 / 取消放大聚焦自动缩回 / 移除磁吸高层级 | 回到人工拖出遮挡区、放大态看不见底栏与手柄被压死的坏体验 | 用户每次连续创作都会撞进遮挡区 | 高 | 否 |

### 7. 用户要权衡的核心

维持浮动 Composer、流畅视口聚焦与收起态胶囊布局不变，把“Composer 外挂足迹、舞台边界、取消前序 Pan、2px 组头余量、手柄层级与 96px 底安全垫”一次性收口并写入各自真源合同与特征单测。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/store/resolveInsertionPosition.test.ts` & `canvasVisibleArea.test.ts`（含 Composer 足迹与 `stageCanvasRect` 边界落点回归）
- `src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowEffects.test.tsx` & `useSelectionComposerPan.test.ts`（`focusNode` 取消前序动画且不被旧 zoom 双 rAF 覆写）
- `src/workbench/generationCanvas/components/groupHeaderClearance.test.ts` & `generationCanvasGeometry.test.ts`（组头 + 标签行 `72 > 70` 余量合同）
- `src/workbench/generationCanvas/reactFlow/generationCanvasReactFlowVisualContract.test.ts`（`.react-flow__resize-control` 层级高于 `magnetic` 选中态节点）
- `src/workbench/generation/list/threeSurfacesParity.goal.test.tsx`（`pb-24` 对齐收起胶囊占位）
- `src/workbench/generationCanvas/reactFlow/useCanvasArrivalHint.test.ts`（`resolveArrivalViewport` 在 `group-baseline` 点边缘提示后在自由区保留选中节点 Composer 高度，不压左下角 `zoom-bar` / `[data-canvas-bottom-dock]`）
- `src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.test.ts`（`useSelectionComposerPan` 在 `.react-flow__selection` 框选或按住画布背景期间禁止触发自动平移，修复 `canvas-drag-pan-gestures` 半扫框选卡漂移）
- Batch I 全量 14 条夜跑走查 + `group-baseline` + `group-ports` + `core-smoke`（`used` + `empty`）实跑通过（零付费调用）
