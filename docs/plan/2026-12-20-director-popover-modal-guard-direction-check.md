# 方向检查：导演台浮层迁移 `@floating-ui/react` 后的模态覆盖守卫

**这一处的全图在哪**：表外（`src/workbench/generationCanvas/nodes/director/panels/Popover.tsx` 与 `src/design/modalInputLayer.ts` 之间）。

### 0. 一句话根因

从自写 `canvasDocumentInput` / `canvasWindowInput` 监听迁到 `@floating-ui/react` `useDismiss` 时，丢掉了 `modalInputLayer` 覆盖判定与 Esc 的 `preventDefault()`，让模态层上的点击 / Esc 穿过边界去关底层浮层。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `67abdf37af`（目录计数） | 导演台与时间轴 nightly 走查、布局与渲染边界修复 | 与浮层模态覆盖无关 |
| `6fffd35ad4`（目录计数） | `DirectorCanvas` 切到 R3F 原生 `frameloop="demand"` | 与浮层模态覆盖无关 |
| 本提交（`REV-U-OVERLAY-01`） | `e40cdd8ec3` 用 `useDismiss` 替换 `canvasDocumentInput` / `canvasWindowInput` 后，不再读取 `modalInputLayerCovers` / `useRegionCoveredByModalInputLayer`，也未在 Esc 关闭时调用 `event.preventDefault()` | 迁移现成原语时漏接共享输入优先级边界 |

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
| 整窗模态（`openModalInputLayer(null)`）如 `PromptPreviewOverlay` / `TimelineShortcutsDialog` 用 `window` 冒泡监听 Esc；只要 `useDismiss` 保持 `bubbles.escapeKey: false`，它会在调 `onOpenChange` 前先 `event.stopPropagation()`，导致冒泡级整窗模态收不到 Esc | 在 `Popover.test.tsx` 中模拟 `openModalInputLayer(null)` 并挂 `window.addEventListener('keydown', ...)` 冒泡监听后派发 Escape |
| 后续再有原语迁到 `useDismiss` 时同样漏接 `modalInputLayer` | 在迁移评审与单元测试中统一断言 `openModalInputLayer(host)` 与 `openModalInputLayer(null)` 均不触发关闭 |

### 4. 靶子独立性检查

- 本问题由独立盲审 `REV-U-OVERLAY-01` 检出，不是实现线自评。
- 无「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：导演台锚定浮层在模态输入层覆盖时的关闭权裁决。
归谁：定位与嵌套关闭归 `@floating-ui/react` `useDismiss`（`node_modules/@floating-ui/react/dist/floating-ui.react.mjs:2581`）；模态覆盖唯一主人归 `src/design/modalInputLayer.ts:75`（`modalInputLayerCovers`）与 `src/design/modalInputLayer.ts:86`（`useRegionCoveredByModalInputLayer`）。
我们哪里绕开了它：`src/workbench/generationCanvas/nodes/director/panels/Popover.tsx` 在 `e40cdd8ec3` 迁移后绕开了 `modalInputLayer.ts`，未把覆盖判定接回 `useDismiss` 与 `onOpenChange`；且 `modalInputLayer.ts` 暂未为 `covers === null` 整窗层暴露关闭订阅，故整窗层当前靠同步 `modalInputLayerCovers` 拦截关闭。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `Popover.tsx` 用 `useRegionCoveredByModalInputLayer(host)` 关掉区域覆盖下的 `useDismiss`，并在 `outsidePress` 与 `onOpenChange` 里同步检查 `modalInputLayerCovers(refs.domReference.current)`，Esc 关闭时补 `event?.preventDefault()`；不改 `modalInputLayer.ts` | `useDismiss` 内部在 `escapeKeyBubbles: false` 时先于 `onOpenChange` 调用 `stopPropagation()`，对 `window` 冒泡监听的整窗层仍需后续在 `modalInputLayer.ts` 补订阅才能彻底解耦 | 不会再关掉底层 `Popover`；整窗冒泡 Esc 需后续跟进 | 低 | 推荐（本 PR 最小无扩散修复） |
| 换一种做法 | 扩展 `src/design/modalInputLayer.ts` 暴露全层订阅 hook，统一给 `useDismiss` 传 `enabled` | 超出本 PR「不动 `modalInputLayer.ts`」边界 | 彻底消灭整窗冒泡 Esc 风险 | 中（改动公共输入边界） | 后续 PR 评估 |
| 删掉 | 删掉 `Popover.tsx` 的 `useDismiss` 回到自写监听 | 丢失 FloatingTree 嵌套关闭与 LOC 下调收益 | 回到重复造轮子 | 高 | 不推荐 |

### 7. 用户要权衡的核心

本 PR 在不碰共享 `modalInputLayer.ts` 的前提下恢复了模态覆盖时不误关底层浮层的行为，`Popover.tsx` 仍从 115 行压到 112 行；整窗冒泡 Esc 的彻底解耦留给 `modalInputLayer.ts` 后续统一提供订阅口。

## 特征测试清单

- `src/workbench/generationCanvas/nodes/director/panels/Popover.test.tsx`：已覆盖区域覆盖（`openModalInputLayer(host)`）与整窗覆盖（`openModalInputLayer(null)`）下 Esc / 外部 `pointerdown` 均不关闭底层 `Popover`，以及解除覆盖后 Esc 正常 `preventDefault()` 并关闭。
