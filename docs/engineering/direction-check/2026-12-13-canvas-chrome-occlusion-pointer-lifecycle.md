# 方向检查：画布手势暂停/恢复边界与全局输入监听治理（RW）

**这一处的全图在哪**：表外（画布局部视口交互层：`src/workbench/generationCanvas/components/useCanvasChromeOcclusion.ts`、`src/workbench/generationCanvas/components/CanvasViewOptionsPopover.tsx`、`src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowPointer.ts`）

### 0. 一句话根因

把局部控件的手势生命周期收口挂到全局 `window` 监听或全局 `MutationObserver`，既触发全局模态输入层边界冲突（`modalInputLayerCensus`），又在手势回调引用变化时因 effect 重跑误取消进行中的拖拽/平移。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `useCanvasChromeOcclusion.ts` 旧实现手势期强制排布抖动 | 用 3 个全局 `MutationObserver` 监听整张画布 DOM 树与 viewport `style`，每次缩放/拖放触发 `getBoundingClientRect()` | 用全局旁路 Observer 替代局部生命周期协议 |
| `CanvasViewOptionsPopover.tsx` 缩放滑块触发 `modalInputLayerCensus` 失败 | 为兜底滑块释放给 `window` 挂全局 `pointerup`/`pointercancel`，未走 `<input type="range">` 原生指针生命周期 | 局部交互挂全局 `window` 监听绕开模态输入边界 |
| `useGenerationCanvasReactFlowPointer.ts` 中键辅助平移 1px 后中断 | `window` effect 依赖了随父级重渲变的 `handleCanvasPointerEnd`，重渲跑清理 `handleBlur()` 取消进行中平移 | effect 依赖易变回调导致手势期误清理 |

### 2. 为什么这一类会一直出现

画布底部控件（缩放滑块、浮层避让控制器、辅助平移器）需要在拖拽结束或宿主失焦时复位，若不把状态机绑定到持有该指针交互的宿主元素/refs（`onPointerUp`/`onLostPointerCapture`/`onBlur` + 稳定 ref），而是在组件 `useEffect` 里向全局 `window` 或 DOM `MutationObserver` 订阅，就会一方面绕开 `modalInputLayerCensus` 的输入层秩序，另一方面随 React 渲染重绑监听并把中途清理误当作拖拽终止。

#### 三条体验铁律

| 铁律 | 类根因落点 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用：纯视口手势与浮层避让生命周期，不改模型参数与生成期望 | — |
| ⑪ 能选到 | 不适用：不涉及模型档案选项与参数清单 | — |
| ⑫ 点了=以为的 | 适用：拖动缩放滑块、中键拖拽平移画布及拖卡停稳后浮条避让都必须跟手不中断、不抖动 | `src/workbench/modalInputLayerCensus.test.ts` + `src/workbench/generationCanvas/components/canvasChromeOcclusion.test.ts` + `src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowPointer.test.tsx` |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 继续在局部滑块/按钮组件内新增 `window.addEventListener('pointerup')` 会被 `modalInputLayerCensus` 拦截，或漏掉释放恢复 | `npx vitest run src/workbench/modalInputLayerCensus.test.ts` |
| 若在父壳重渲会刷新内联回调的 hook 中把回调放进 `useEffect` 依赖并做清理取消，拖拽首帧触发重渲时必定中断长拖 | `npx vitest run src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowPointer.test.tsx` |

### 4. 靶子独立性检查

- `src/workbench/modalInputLayerCensus.test.ts`（既有仓库级模态输入层普查守卫）、`tests/ux/canvas-follow-hand.perf.mjs`（既有画布结构手感探针）及 `tests/ux/canvas-chrome-occlusion-shadow.walk.mjs` 均早于本次修复存在，并非本线所写；靶子准确暴露了全局监听与中键拖拽中断问题，修复完全落在产品代码，未放宽任何守卫。

### 5. 这一整块归谁（P0）

这一整块：画布局部交互的手势生命周期暂停/恢复与输入层隔离
归谁：React 19 原生元素指针事件（`onPointerDown`/`onPointerUp`/`onPointerCancel`/`onLostPointerCapture`/`onBlur`）与 `src/workbench/generationCanvas/components/useCanvasChromeOcclusion.ts:1`（`CanvasChromeOcclusionScope`）/ `src/workbench/shortcutSurface.ts`（全窗命令统一入口）
我们哪里绕开了它：`src/workbench/generationCanvas/components/CanvasViewOptionsPopover.tsx:58` 曾在弹窗组件内部直接向 `window` 注册未登记的 `pointerup`/`pointercancel` 监听，`src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowPointer.ts:258` 曾把易变 `handleCanvasPointerEnd` 放进窗口监听 `useEffect` 依赖数组导致重渲期误清理。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `modalInputLayerCensus.ts` 白名单新增 `CanvasViewOptionsPopover.tsx` 例外 | 继续扩大全局监听特例表，破坏 `src/workbench/generationCanvas/**` 边界收敛 | 会：下次再在弹窗加全局监听仍会污染输入层普查 | 中 | 不推荐 |
| 换一种做法 | 按 React 19 元素生命周期与稳定 ref 收口：删掉 `CanvasViewOptionsPopover.tsx` 全局 `window` 监听，改用 `<input type="range">` 的 `onPointerUp`/`onPointerCancel`/`onLostPointerCapture`/`onBlur` 与卸载清理；`useGenerationCanvasReactFlowPointer` 用 ref 存回调将监听依赖收敛至 `[readOnly]` | 改动约 15 行局部组件与 hook 代码，需跑单测与真机走查 | 不会再因局部滑块触发 `modalInputLayerCensus` 或因回调身份变化误清平移 | 低 | 推荐 |
| 删掉 | 删掉 `zoom-slider` 期间的避让暂停通知 | 拖动缩放滑块时每 tick 触发 `getBoundingClientRect()` 测量，破坏 P0 零抖动目标 | 会出现回退到缩放期排布抖动 | 高 | 不推荐 |

### 7. 用户要权衡的核心

把局部滑块和指针手势的收尾绑定回宿主元素自身事件与稳定 ref，既守住模态输入层秩序、消除拖拽误中断，又不增加任何全局特例白名单。
