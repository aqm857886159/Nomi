# 方向检查：画布图片裁剪/切图确认条收进 FloatingToolbarShell 与 Escape 退出

**这一处的全图在哪**：表外（`src/workbench/generationCanvas/nodes/NodeStageSurface.tsx` ↔ `src/workbench/generationCanvas/quickActions/ImageQuickActionsToolbar.tsx` ↔ `src/workbench/generationCanvas/nodes/render/ImageCropGridActionBar.tsx` ↔ `src/workbench/generationCanvas/nodes/NodeFloatingToolbar.tsx`）。

### 0. 一句话根因

画布节点进入裁剪 / 切图态后，一方面把既有的 `ImageQuickActionsToolbar` 整体置灰留在卡片上方，另一方面把「取消 / 确认裁剪」单独绝对定位在卡片正下方 `top-[calc(100%+8px)]`（不走 `FloatingToolbarShell` 的视口夹取与反向缩放）；竖图节点高度跨过视口下沿时，确认与取消按钮掉到屏幕外、上方浮条全灰且未接 `Escape` 退出，创作者卡在编辑态里。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 2026-10-11 用户走查 §5（从图内移到图外） | 为避开压住切图格子，把 `ImageCropGridActionBar` 挂在 `top-[calc(100%+8px)]` | 脱离唯一视口夹取浮条壳、在节点外再挂第二条未受控绝对定位浮条 |
| 本次竖图裁剪卡死（#356） | 竖图底边落在视口外时 `top-[calc(100%+8px)]` 裁出屏幕，`ImageQuickActionsToolbar` `busy = editGrid !== null` 全灰且无 `Escape` 处理 | 编辑态在画布上另起第二条无视口夹取的绝对定位条、而非复用 `FloatingToolbarShell` 原位切换 |

### 2. 为什么这一类会一直出现

画布节点的浮条行为有两个并存约定：`FloatingToolbarShell` 负责反向缩放与 `nextFloatingToolbarPlacement` 视口夹取；而部分子模式（如裁剪/切图）为了不遮图，在 `NodeStageSurface` 节点容器下额外写一条 `absolute top-[calc(100%+8px)]` 的独立浮条，既没有随节点上方浮条位收口，也没有接进 `modalInputLayer` 的 `useModalEscapeHandler` 唯一派发链。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑫ 点了=以为的 | 点「裁剪 / 切宫格」后，创作者预期在原地直接操作取景框，并在视野内找到「取消 / 确认裁剪」或按 `Escape` 退出 | `threeSurfacesParity.goal.test.tsx` 4a 断言画布宿主 `ImageCropGridActionBar` 返回空且 `ImageQuickActionsToolbar` 在 `FloatingToolbarShell` 内渲染 `Cancel` / `Confirm Crop` / `Confirm Split`；挂载 `NodeStageSurface`（`host="canvas"`）验证 `Escape` 仅在工作区活跃且未被模态遮盖时退出裁剪 |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 任何高度接近或超过视口的竖图、或在画布底边附近触发的编辑态，只要把控制条挂在 `top-[calc(100%+8px)]` 都会掉出视口 | `threeSurfacesParity.goal.test.tsx` 4a 断言 `ImageCropGridActionBar` 在 `canvas` 宿主返回空，且挂载 `NodeStageSurface`（`host="canvas"`）进入裁剪态时不存在 `top-[calc(100%+8px)]` 底条 |
| 新增同族编辑态若未接入 `useModalEscapeHandler`，就会与窗口级快捷键或上层弹层争抢 `Escape` | `node ./scripts/check-control-contract.mjs` 与 `NodeStageSurface.tsx` 唯一 `useModalEscapeHandler` 注册 |

### 4. 靶子独立性检查

- `src/workbench/generation/list/threeSurfacesParity.goal.test.tsx` 4a 原先断言画布 `ImageCropGridActionBar` 含 `top-[calc(100%+8px)]`——这正把缺陷本身钉成了通过条件；本次按真实用户目标重写为：画布裁剪/切图控制条必须住进 `FloatingToolbarShell`、不再生成 `top-[calc(100%+8px)]` 底挂条、`list-detail` 保持流式内联条不被裁切。

### 5. 这一整块归谁（P0）

这一整块：画布图片节点的裁剪 / 切图确认控制条与键盘 `Escape` 退出归属。
归谁：`src/workbench/generationCanvas/nodes/NodeFloatingToolbar.tsx:35`（`FloatingToolbarShell` 视口夹取浮条唯一宿主）、`src/design/modalInputLayer.ts:232`（`useModalEscapeHandler` 唯一 `Escape` 派发器）与 `src/workbench/generationCanvas/nodes/render/ImageCropGridActionBar.tsx:13`（`CropGridDecisionControls` 唯一 `DecisionBar` 控件投影）。
我们哪里绕开了它：`src/workbench/generationCanvas/nodes/NodeStageSurface.tsx:325` 此前在画布分支直接挂 `<ImageCropGridActionBar />`（`top-[calc(100%+8px)]`），绕开了 `FloatingToolbarShell` 的视口夹取；同时未通过 `useModalEscapeHandler` 接入 `Escape` 退出。

**成熟实现对照（必填）**：
- **L1（通用标准 / 定位原语）**：[`@floating-ui/dom`](https://floating-ui.com/docs/shift) 的 `shift` / `flip` 要求浮动工具条由统一浮层宿主做视口夹取，禁止按节点高度写死偏移；本仓已有 `FloatingToolbarShell` + `nextFloatingToolbarPlacement` 对等实现。
- **L2（同类业务取舍）**：Figma / tldraw 选中对象进入裁剪态时，主工具栏原位切换为裁剪确认/取消或直接由 `Escape` 退出，不在被裁节点正下方另悬第二条会掉出视口的条。
- **L3（UI/组件原语）**：复用本仓既有 `FloatingToolbarShell`、`DecisionBar`（`src/design/decisionBar.tsx`）与 `useModalEscapeHandler`（`src/design/modalInputLayer.ts`），零新增原生定位或全局监听。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 给 `top-[calc(100%+8px)]` 的 `ImageCropGridActionBar` 手写第二套视口夹取 | 复制一份 `nextFloatingToolbarPlacement`，双轨漂移且上方工具条仍然全灰 | 仍会在其他态出现双浮条或全灰卡死 | 中 | |
| 换一种做法 | 画布 `editGrid !== null` 时在 `ImageQuickActionsToolbar` 的 `FloatingToolbarShell` 槽位原位渲染共享 `CropGridDecisionControls`，删掉画布 `top-[calc(100%+8px)]` 底条，并经 `useModalEscapeHandler` + `workspaceInputSurfaceIsActive` 绑定 `Escape → cancelEdit`（`list-detail` 保留流式内联条） | 更新 `threeSurfacesParity.goal.test.tsx` 4a 与 `NodeStageSurface` props 透传 | 同一节点浮条只有一个 `FloatingToolbarShell` 宿主与一条 `Escape` 派发链，竖图不再掉出视口 | 低 | ✅ 推荐 |
| 删掉 | 去掉确认条、拖动即裁剪 | 误拖直接改图或切出 9 张节点，违背非破坏式裁剪契约 | 造成误操作 | 高 | |

### 7. 用户要权衡的核心

复用 `FloatingToolbarShell` 原位承载确认/取消并接上 `Escape` 退出，用单一视口夹取宿主彻底消灭竖图掉出屏幕和全灰卡死。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generation/list/threeSurfacesParity.goal.test.tsx`（4a：`list-detail` 内联条、`canvas` 宿主 `ImageCropGridActionBar` 为空且 `ImageQuickActionsToolbar` 在 `FloatingToolbarShell` 内渲染 `Cancel` / `Confirm Crop` / `Confirm Split`、挂载 `NodeStageSurface`（`host="canvas"`）验证 `Escape` 退出及活跃/模态遮盖守卫）
