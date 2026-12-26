# 方向检查：只读画布边锚点缺失导致边整条消失（RW）

**这一处的全图在哪**：表外（只读节点渲染与边锚点投影边界位于 `src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowNodes.tsx` 与 `src/workbench/generationCanvas/reactFlow/generationCanvasReactFlowAdapter.ts`）。

> 触发：`src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowNodes.tsx` 近 14 天第 3 个 fix；目录 `src/workbench/generationCanvas/reactFlow/` 近 14 天第 28 个 fix 且曾出现 1 次 revert fix。

### 0. 一句话根因

只读画布把「隐藏交互连线手柄」和「移除 `@xyflow/react` 算边坐标必需的 Handle 锚点」混成同一条 `{!data.readOnly ? ... : null}` 条件，导致只读模式下 `@xyflow/system` 报 `008` 并丢掉全部边。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `tests/ux/react-flow-read-only.walk.mjs:109` 基线断言失败（Run `51239237160`） | `GenerationFlowNodeView` 在 `data.readOnly` 为真时卸载全部 4 个 `<Handle>`，但 `toGenerationFlowEdge` 仍引用 `source-right` / `target-left`；`@xyflow/system` 测量后将 `handleBounds` 写为 `{ source: null, target: null }`（真值，不回退 `node.handles`），触发 `error008` 并返回 `null` 边坐标 | 边锚点（几何事实）与手柄交互态（UI 能力）耦合 |
| `tests/ux/group-reference-direction.walk.mjs:246` 基线断言失败（Run `51239237160`） | 点连线选中时会取消选中 `target` 并卸载 `NodeGenerationComposer`；旧测试在卸载后才验 `.generation-canvas-v2-node__ref-section img` 为 0，属空洞通过 | 否定断言缺少「宿主要素仍已挂载」的前提 |

### 2. 为什么这一类会一直出现

`GenerationFlowNodeView`（`src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowNodes.tsx`）把边渲染所需的几何锚点（`Handle` 的 DOM 元素与 `data-handleid`）只挂在可编辑分支下；交互开关 `!data.readOnly` 一旦关闭，连几何锚点一并消失。此前 `react-flow-read-only.walk.mjs` 没有在 `expectAbsent('.generation-canvas-v2__edge-hit')` 前证明 `.react-flow__edge path` 存在，所以边整条丢失一直被掩盖成「绿灯」。

#### 三条体验铁律

| 铁律 | 适用性说明 |
|---|---|
| ⑫ 点了=以为的 | 不直接适用：本修复属只读渲染保真（不产生点击动作）与走查基线收紧；用户看得到的坏结果是只读画布丢边，已直接修进产品。 |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 任何只读预览 / 快照模式里只要含边，都会触发 `[nomi:canvas-kernel-error] {kernelCode: 008}` 且边不渲染 | `node tests/ux/react-flow-read-only.walk.mjs` |
| 若继续在未验证宿主挂载态的前提下写 `expectAbsent`，节点卸载或切走页签时仍会出现空洞假绿 | CI `Canvas Acceptance (Linux) (1)` 与 PR2 `proveProbe` 基线守卫 |

### 4. 靶子独立性检查

- 两个失败均由 PR2 引入的 `proveProbe` 基线守卫暴露，不是业务测试自证；
- 未削弱任何断言：`react-flow-read-only.walk.mjs` 原样保留 `proveProbe(win.locator('.react-flow__edge path'))` 与 `expectAbsent(source.locator('.generation-canvas-react-flow__handle'))`；
- `group-reference-direction.walk.mjs` 改为在 `target` 选中且参考区可见时取基线，断开后重选 `target` 并等 `[data-node-composer-references]` 可见后再验参考图清空，最后 `clearSelection()` 恢复未挂载前提，供后续重连断言使用。

### 5. 这一整块归谁（P0）

这一整块：React Flow 节点边锚点声明与只读态非交互化。
归谁：`@xyflow/react@13.1.0` 与 `@xyflow/system@1.0.2`（`node_modules/.pnpm/@xyflow+system@1.0.2/node_modules/@xyflow/system/dist/index.js`）及仓库唯一手柄 ID 常量 `src/workbench/generationCanvas/reactFlow/generationCanvasReactFlowAdapter.ts:59-62`。
我们哪里绕开了它：`src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowNodes.tsx:373-378`、`421-426` 在 `data.readOnly` 时直接返回 `null` 卸载 `<Handle>`，破坏了 `@xyflow/system` 对 DOM `handleBounds` 的测量前提。

**成熟实现对照**：
- React Flow 官方文档与源码（https://github.com/xyflow/xyflow ，`packages/system/src/utils/edges/positions.ts` 的 `getEdgePosition`；文档 https://reactflow.dev/api-reference/components/handle ）：节点只要被 DOM 测量过，`node.internals.handleBounds` 即为 `{ source, target }` 对象，边位置解析始终依赖已挂载的 `<Handle>`；官方只读模式推荐保持 `<Handle>` 存在并通过 `nodesConnectable={false}` / `isConnectable={false}` 与 `pointer-events: none` 禁用交互，而非卸载 `<Handle>`。
- 本仓已有的编组端口与不可用侧模式（`src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowNodes.tsx:197-204`、`251-252`）也明确写明：为了画旧边必须保留隐藏、不接指针的把手元素。
- Rete.js / ComfyUI LiteGraph 等节点图库的只读渲染（https://retejs.org/docs/ ）同样保留端口几何坐标槽位而禁用连线交互事件，不将「禁止交互」与「销毁锚点坐标」耦合。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `react-flow-read-only.walk.mjs` 跳过边基线检查或省略 `sourceHandle` | 掩盖真实丢边；且省略 `sourceHandle` 仍会被 `getEdgePosition` 返回 `null` | 会，所有只读画布继续丢边 | 高 | 否 |
| 换一种做法 | 在 `data.readOnly` 时挂载 `ReadOnlyEdgeAnchorHandle`（1×1 透明、`pointerEvents: 'none'`、`aria-hidden`、`tabIndex={-1}`、`isConnectable={false}`、`isConnectableStart={false}`、`isConnectableEnd={false}`，复用 `FLOW_*` 常量，不挂 `.generation-canvas-react-flow__handle` 交互类） | 每只读节点多 4 个 1×1 零交互 DOM 节点 | 不会再因 `readOnly` 缺锚点丢边；后续可考虑在 `GenerationCanvasReactFlowNodes.tsx` 将几何锚点与交互热区进一步解耦 | 低 | **推荐** |
| 删掉 | 删掉 `GenerationCanvas` 只读模式支持 | 破坏只读预览 / 快照能力 | — | 高 | 否 |

### 7. 用户要权衡的核心

只读画布必须同时满足「边能准确画出来」和「没有任何可交互连接手柄」，因此只读态保留 1×1 不可交互几何锚点，不挂载交互手柄样式与热区。

## 特征测试清单

- `tests/ux/react-flow-read-only.walk.mjs`：验证只读边绘制（`.react-flow__edge path`）、无边命中层（`.generation-canvas-v2__edge-hit`）、无交互手柄（`.generation-canvas-react-flow__handle`）。
- `tests/ux/group-reference-direction.walk.mjs`：验证断开前基线（2 张参考图）、断开后重选目标且参考区挂载时参考图清空、再次清空选区后未挂载生成框重连升格到改图。
- 静态校验：`node --check` 与 `eslint` 已通过；因当前宿主机 swap 压力约束，本轮未在本地运行 Electron/Playwright 走查。
