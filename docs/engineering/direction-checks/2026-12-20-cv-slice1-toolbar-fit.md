# 方向检查：画布工具条、全览留白与底栏重排（CV Slice 1）

**这一处的全图在哪**：表外（涉及 `CanvasGroupToolbar` / `groupToolbarPlacement`、`useSelectionComposerPan` / `selectionComposerViewport`、`InlineParameterBar`、`GenerationStatusBar` / `NodeLabelRow` / `CanvasArrivalHint`）。

### 0. 一句话根因

画布外置控件（组工具条、节点上方标题行、状态条、底栏测量）各自按局部假设写布局与测量，缺少与舞台可用宽度 / 外置高度 / 同帧合并的单源约束。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `CanvasGroupToolbar`（P0-2） | `w-max` 阻断 `flex-wrap`，超宽时 `resolveGroupToolbarShiftX` 返回 `0` 放弃水平夹取 | 窄舞台失守 |
| `fitView` 漏 `NodeLabelRow`（P1-1） | 全览边界只取 `getNodesBounds` + `groupBoxes`，漏掉节点上方 `34` 单位外置标题 | 局部边界漏算 |
| `status-pill-en` / `CanvasArrivalHint`（P1-5） | `[overflow-wrap:anywhere]` 仅写在调用方 `NodeGenerationStatus`，直调方与宿主 `overflow-hidden` 会硬裁英文消息 | 样式规则未下沉唯一宿主 |
| `InlineParameterBar` 同步重排（P1-2） | 无依赖 `useLayoutEffect` 每次渲染重建 `ResizeObserver` 且回调直调 `flushSync(fit)` | 同帧重复测量与同步布局抖动 |

### 2. 为什么这一类会一直出现

`canvas-selection-composer-viewport`、底栏让位与外置标签都是按「宽屏中文默认尺寸」逐点修补，单测锁定局部状态（如旧 `groupToolbarPlacement.test.ts` 甚至断言窄窗返回 `0`），未从唯一宿主约束舞台边距、外置高度和 rAF 合并测量。

#### 三条体验铁律
- ⑩ 说的=摆的：不适用（布局与测量问题）。
- ⑪ 能选到：不适用（未改模型参数清单）。
- ⑫ 点了=以为的：相关——700px 英文组工具条不可点与顶边标题被裁会破坏可点/可见预期，需在真机窄窗中英走查补验。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 窄窗英文组工具条两端仍会伸出舞台 | `npx vitest run src/workbench/generationCanvas/components/groupToolbarPlacement.test.ts` |
| 顶边节点手动 `fitView` 后标签行被上沿裁切 | `npx vitest run src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.test.ts` |
| 底栏连续 resize 通知触发多次同步测量/布局 | `npx vitest run src/workbench/generationCanvas/nodes/InlineParameterBar.resize.test.tsx` |

### 4. 靶子独立性检查

- 本轮修复由 `cv-canvas-audit-stage1.md`（独立只读审计）识别，Mac1 `#7885613370` 拍板切片范围。
- 旧测试 `groupToolbarPlacement.test.ts` 固化了「窄窗不移动」的错误行为，本轮同步更新为夹紧断言。

### 5. 这一整块归谁（P0）

这一整块：画布选中/全览视口、外置工具条与生成底栏的可用空间布局（含自写登记 `canvas-selection-composer-viewport`）
归谁：React Flow (`@xyflow/react` 13.1.0, `package.json`) 提供 `getNodesBounds` / `fitView` 与节点坐标系；业务外置层（节点上方 `34` 单位 `NodeLabelRow`、避开激活生成浮框的组工具条、可折行底栏）唯一主人分别为 `src/workbench/generationCanvas/reactFlow/selectionComposerViewport.ts`、`src/workbench/generationCanvas/components/groupToolbarPlacement.ts`、`src/workbench/generationCanvas/nodes/GenerationStatusBar.tsx`、`src/workbench/generationCanvas/nodes/InlineParameterBar.tsx`
我们哪里绕开了它：未绕开 React Flow，但 `canvas-selection-composer-viewport`（当前状态 `justified`，近 30 天第 14 次 fix 且含 1 次 revert fix）仍存在领域专属的外置标题/浮框避让需求；目前无法直接用 `@xyflow/react` 原生 `fitView` 替换（不理解 Nomi 外置 `NodeLabelRow` 与浮框遮挡），待 `P0-U1b` 外壳安全区定稿后于 `2027-01-19` 复核是否可进一步收口到 `fitView` padding/bounds 统一适配器。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在每个调用方继续加特殊宽度与 `flushSync` 补丁 | 高，每新增入口都会漏 | 会，新调用方仍无断行或夹取 | 持续回归 | 否 |
| 换一种做法 | 复用 `@xyflow/react` 13.1.0 视口能力，把窄窗夹取、外置 `34` 单位留白、断行和 rAF 合并测量收口进各唯一宿主（后续等 `P0-U1b` 再统一外壳安全区） | 中，改 9 个文件并补 5 份单测 | 组工具条/直调状态条/底栏同步重排不会再出现；窄窗 600px 生成框留给 `P0-U1b` | 低，未触碰 `NodeGenerationComposer` | 是 |
| 删掉 | 删掉外置 `NodeLabelRow` 与组工具条浮层 | 会丢失标题与快捷组操作 | 不会，但创作者主路径受损 | 高 | 否 |

### 7. 用户要权衡的核心

在不重做 `P0-U1b` 外壳安全区的前提下，先把四个已实锤的窄窗裁切/漏白/重复测量收进各自唯一宿主，并把与 `P0-U1b` 重叠的 600px 生成框留待统一避让。

## 特征测试清单

- `src/workbench/generationCanvas/components/groupToolbarPlacement.test.ts`
- `src/workbench/generationCanvas/components/groupTimelineDisabledReason.test.tsx`
- `src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.test.ts`
- `src/workbench/generationCanvas/nodes/InlineParameterBar.resize.test.tsx`
- `src/workbench/generationCanvas/nodes/canvasLabelLayout.test.tsx`

## 2026-12-23 复查 · 分镜参考图悬停

原判据只数同帧测量次数，漏掉了相邻帧互相触发。方式收为图标时，NomiSelect 用 Tooltip 包裹菜单并重建按钮。旧引用丢了两道 4px 间距，展开和收起反推的全宽相差 8px。摘要用实宽减尺子字宽也会把字距差带进下一轮。两者都让当前档位改变下一次判断的依据。

保留按帧合并。InlineParameterBar 观察稳定的身份组，每次量当前方式按钮，用实物扣实字算外框，尺子只提供候选字宽。恢复同步刷新或延长等待都不能让两档算出同一宽度。

独立判据沿用 asset-tile-badges-visible 原走查。406px 分镜行加 0.2px 字距，第三张参考图修前连续 120 帧上下跳 68px，修后 121 帧静止。2027-01-19 复查 resize 单测和 Ubuntu 原走查，若固定尺寸连测仍切档或参考图再次等不到稳定帧，重开本复盘。
