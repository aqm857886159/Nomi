# 方向检查：导演台浮层迁移 `@floating-ui/react` 后的模态覆盖守卫

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

**这一处的全图在哪**：表外（`src/workbench/generationCanvas/nodes/director/panels/Popover.tsx` 与 `src/design/modalInputLayer.ts` 之间）。

### 0. 一句话根因

从自写 `canvasDocumentInput` / `canvasWindowInput` 监听迁到 `@floating-ui/react` `useDismiss` 时，丢掉了 `modalInputLayer` 覆盖判定与 Esc 的 `preventDefault()`，让模态层上的点击 / Esc 穿过边界去关底层浮层。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `67abdf37af`（目录计数） | 导演台与时间轴 nightly 走查、布局与渲染边界修复 | 与浮层模态覆盖无关 |
| `6fffd35ad4`（目录计数） | `DirectorCanvas` 切到 R3F 原生 `frameloop="demand"` | 与浮层模态覆盖无关 |
| `REV-U-OVERLAY-02`（整窗层） | `useRegionCoveredByModalInputLayer` 刻意忽略 `covers === null`；整窗 `DesignModal`（如导演台 `SceneMenu.tsx:53` → `SceneObjectsTab.tsx:134-147,210` 的 `confirmDialog`，走 Mantine `useWindowEvent('keydown', ...)` 冒泡）和 `PromptPreviewOverlay.tsx:98` 开着时，`useDismiss` 保持 `enabled: true` + `bubbles.escapeKey: false`，在调 `onOpenChange` 前先 `event.stopPropagation()`，把 Esc 拦死在 `document` | 缺覆盖整窗与区域的响应式订阅口 |

### 2. 为什么这一类会一直出现

`canvasWindowInput` / `canvasDocumentInput` 把「宿主在前台」和「没被模态盖住」打包在一起；换成 `@floating-ui/react` `useDismiss` 后，它只接 `enabled` 与 `onOpenChange`，不自动感知 Nomi 的 `modalInputLayer`。迁移时只接了 `useGenerationPageLayerActive()`，漏接了 `modalInputLayer`。

#### 三条体验铁律

| 铁律 | 判定 |
|---|---|
| ⑩ 说的=摆的 | 不适用（非参数 / 草稿一致性） |
| ⑪ 能选到 | 不适用（非模型参数清单） |
| ⑫ 点了=以为的 | 适用：模态 / 确认框开着时点模态外或按 Esc，用户预期只作用于最上层模态，底层导演台浮层不应被关掉 |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 整窗模态（`openModalInputLayer(null)`）如 `DesignModal`（Mantine `useWindowEvent('keydown', ...)`，`window` 冒泡，如 `SceneObjectsTab` 的 `confirmDialog`）与 `PromptPreviewOverlay.tsx:98` 曾被 `useDismiss` 拦死在 `document`；本提交已在 `src/design/modalInputLayer.ts` 新增共享 `useModalInputLayerCovers` 并接入 `Popover.tsx` 解绑 `useDismiss`，此缺口已关闭 | `Popover.test.tsx` 中在 `openModalInputLayer(null)` 下挂 `window.addEventListener('keydown', ...)` 冒泡监听并派发 Escape，断言收到一次且内外 `Popover` 均不关 |
| 后续再有原语迁到 `useDismiss` 时同样漏接 `modalInputLayer` | 在迁移评审与单元测试中统一断言 `openModalInputLayer(host)` 与 `openModalInputLayer(null)` 均不触发关闭 |

### 4. 靶子独立性检查

- 本问题由独立盲审 `REV-U-OVERLAY-01` 检出，不是实现线自评。
- 无「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：导演台锚定浮层在模态输入层覆盖时的关闭权裁决。
归谁：定位与嵌套关闭归 `@floating-ui/react` `useDismiss`（`node_modules/@floating-ui/react/dist/floating-ui.react.mjs:2581`）；模态覆盖唯一主人归 `src/design/modalInputLayer.ts:75`（`modalInputLayerCovers`）与 `src/design/modalInputLayer.ts:86`（`useRegionCoveredByModalInputLayer`）。
我们哪里绕开了它：`src/workbench/generationCanvas/nodes/director/panels/Popover.tsx` 在 `e40cdd8ec3` 迁移后绕开了 `modalInputLayer.ts`，未把覆盖判定接回 `useDismiss` 与 `onOpenChange`；首轮补丁又误用只认区域层的 `useRegionCoveredByModalInputLayer`。现已在 `modalInputLayer.ts` 提取共享 `layerCovers` 谓词并新增 `useModalInputLayerCovers`，同时保留 `useRegionCoveredByModalInputLayer` 的 `inert` 语义不变。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只在 `Popover.tsx` 用 `useRegionCoveredByModalInputLayer(host)` + 同步 `modalInputLayerCovers` | `covers === null` 时 `useDismiss` 仍会在 `document` 冒泡期先 `stopPropagation()`，挡死 `DesignModal` / `PromptPreviewOverlay` 的 `window` 冒泡 Esc | 仍会吞掉整窗模态 Esc | 高 | 不推荐 |
| 换一种做法 | 在 `src/design/modalInputLayer.ts` 提取共享 `layerCovers` 谓词并导出 `useModalInputLayerCovers(target)`，不改 `useRegionCoveredByModalInputLayer` 的 `inert` 语义；`Popover.tsx` 用 `useModalInputLayerCovers(host)` 驱动 `useDismiss` 的 `enabled`，并保留同步 `modalInputLayerCovers` 挡同一事件 `closedDuring` | 仅在 `modalInputLayer.ts` 增一个 4 行响应式 hook（总行数仍低于 128 基线） | 不会再出现整窗 / 区域层误关或吞 Esc | 低 | 推荐（已落地） |
| 删掉 | 删掉 `Popover.tsx` 的 `useDismiss` 回到自写监听 | 丢失 FloatingTree 嵌套关闭与 LOC 下调收益 | 回到重复造轮子 | 高 | 不推荐 |

### 7. 用户要权衡的核心

本提交在 `src/design/modalInputLayer.ts` 以共享 `layerCovers` 谓词补上 `useModalInputLayerCovers`（不改变 `useRegionCoveredByModalInputLayer` 的 `inert` 语义），彻底解除 `openModalInputLayer(null)` 期间 `useDismiss` 吞 `window` 冒泡 Esc 的问题；`modalInputLayer.ts` 仍 ≤ 128 行，`Popover.tsx` 仍为 112 行。

## 特征测试清单

- `src/design/modalInputLayer.test.ts`：覆盖 `useModalInputLayerCovers`（区域层、整窗层、`target === null`）与 `useRegionCoveredByModalInputLayer` 不认整窗层。
- `src/workbench/generationCanvas/nodes/director/panels/Popover.test.tsx`：已覆盖区域覆盖（`openModalInputLayer(host)`）与整窗覆盖（`openModalInputLayer(null)`）下 Esc / 外部 `pointerdown` 均不关闭底层嵌套 `Popover`，且整窗覆盖下 `window` 冒泡 `keydown` 收到一次 Esc；解除覆盖后 Esc 正常 `preventDefault()` 并关闭。
