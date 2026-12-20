# 画布灯箱 Escape 归属与回调 ref 稳定性（2026-12-20）

**这一处的全图在哪**：表外。相关全图见模态输入层设计卡 [2026-10-31-modal-input-priority](../../plan/2026-10-31-modal-input-priority.md) 与概念主人 [ui.modal-input-layer](../concept-owners/ui.modal-input-layer.json)。

触发：`fix-churn` 命中 `src/workbench/generationCanvas/nodes/NodeMediaPreviewDialog.tsx`（近 14 天已有 `970b8a3b8` 与 `8eceabd64` 两个 fix，本次为第 3 个，来源为 Nightly `50607696791` 的 `modal-input-priority` `A8d` 阻断）。

### 0. 一句话根因

`NodeMediaPreviewDialog` 处理 `Escape` 时没有 `preventDefault()` 与 `stopPropagation()`，且把会随翻页重造的 `onClose` 放进 `useEffect` 依赖里，导致按键未在顶层消费并让监听 / 焦点在 `ArrowRight` 翻页时反复重建。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| Nightly `50607696791` · `modal-input-priority` `A8d`（本次） | `NodeMediaPreviewDialog.tsx:49` 只调 `onClose()`，未调 `event.preventDefault()` / `event.stopPropagation()`；`:64` 依赖 `onClose`，`NodeVersionCardsHost.tsx:232` 传内联闭包，`ArrowRight` 翻页时重建监听并重抢焦点 | 模态层按键未在自身边界完全消费；生命周期 effect 依赖易变回调 |
| `970b8a3b8` / `8eceabd64`（2026-12-17） | 画布格 `inert` 双写与还焦点归属分散 | 同文件近 14 天热点计数来源；机制与本次不同 |
| 抽查同构点 `NodeShotCutPanel.tsx:110`（本次仅记录未改） | 同样的裸 `if (event.key === 'Escape' && canvasLayerMayHandleInput(isTopLayer)) onClose()`，缺 `preventDefault()` / `stopPropagation()` 且依赖 `onClose` | 同类待跟进 |

### 2. 为什么这一类会一直出现

画布上三处手写模态灯箱（`NodeMediaPreviewDialog`、`NodeShotCutPanel`、`ScreenshotCropOverlay`）各自挂全局 `keydown` 监听、各自决定是否 `preventDefault()` / `stopPropagation()`、各自决定是否把 `onClose` 放进 ref，没有统一的「消费并阻断 Escape」契约；`versionGridCoverage.ts:79` 也明确依赖 `event.defaultPrevented` 判定 Escape 是否已被上层弹层处理。

三条体验铁律里落在 ⑫「点了=以为的」：创作者在版本灯箱里按一次 `Escape` 以为只关大图，实际按键穿透 / 未标记已消费导致后面的版本宫格也被收起。⑩、⑪ 不涉及。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 其他手写灯箱（如 `NodeShotCutPanel.tsx:110`）在同样条件按 `Escape` 仍会放行未消费的按键 | 给 `NodeShotCutPanel` 补同样的 `Escape` 单测与修复 |
| 若以后把 `onClose` 再次加回 `NodeMediaPreviewDialog` 的 effect 依赖，`ArrowRight` 翻页会重新触发监听拆装与焦点抢回 | `src/workbench/generationCanvas/nodes/NodeMediaPreviewDialog.test.tsx` 断言 `keydown` 监听只挂 1 次且不重调 `focus` |

### 4. 靶子独立性检查

- 靶子是 Nightly 真窗走查 `tests/ux/modal-input-priority.walk.mjs` `A8d`：按 `ArrowRight` 翻页后按 `Escape`，灯箱关而版本宫格仍开着。
- 本次不改走查、不改阈值，直接修产品并补聚焦单测。

### 5. 这一整块归谁（P0）

这一整块：画布格模态灯箱的 `Escape` 按键消费与翻页期间监听生命周期稳定。
归谁：DOM 标准 `KeyboardEvent.preventDefault()` / `stopPropagation()`（https://dom.spec.whatwg.org/#dom-event-preventdefault），层叠仲裁唯一主人是 src/design/modalInputLayer.ts:openModalInputLayer 与 src/workbench/shortcutSurface.ts:148。
我们哪里绕开了它：src/workbench/generationCanvas/nodes/NodeMediaPreviewDialog.tsx:49 在 `Escape` 分支未调用 `event.preventDefault()` 与 `event.stopPropagation()`，且 :63 把每次渲染新建的 `onClose` 放进 effect 依赖。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `NodeMediaPreviewDialog.tsx` 的 `Escape` 分支补 `preventDefault()` + `stopPropagation()`，把 `onClose` 放进 `onCloseRef`（与已有 `stepRef` 同构），补单测 | 改动极小，零新抽象 | 仅对 `NodeMediaPreviewDialog` 闭合；`NodeShotCutPanel.tsx:110` 仍待跟进 | 极低 | **推荐（本次 RC 最小止血）** |
| 换一种做法 | 抽共享 `useCanvasLayerKeydown` 把三个手写灯箱的监听、ref 稳定化与 `preventDefault/stopPropagation` 收口为一处 | 跨 3 个灯箱改动面更大，不适合作为 0.26 RC 最小修复 | 不会在已接入灯箱中再出现 | 中 | 否（留作 RC 后收敛） |
| 删掉 | 删掉灯箱 `Escape` 处理 | 破坏键盘关闭主路径 | — | 不可接受 | 否 |

### 7. 用户要权衡的核心

零取舍：创作者按 `Escape` 只关最上层灯箱，翻页时不丢焦点、不抖监听。

## 特征测试清单

- `src/workbench/generationCanvas/nodes/NodeMediaPreviewDialog.test.tsx`：修前 3/4 红（未调 `preventDefault`、`defaultPrevented` 为 `false`、`ArrowRight` 后监听被拆装），修后 4/4 绿。
- 相关回归：`src/workbench/generation/canvasCellInert.test.tsx`、`src/workbench/generationCanvas/nodes/versionCards/NodeVersionCards.test.ts`、`src/workbench/modalInputLayerCensus.test.ts`。
