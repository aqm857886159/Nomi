# 4.2b Q-provenance-portal：ProvenancePanel 迁移至 DesignModal Portal

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

改动名：ProvenancePanel 迁移至 DesignModal Portal | 线/负责人：provenance-portal-fix | 类别：[其他]

### 功能分类
- [x] 新界面 / 改交互
- [ ] 花钱
- [ ] 长跑 / 可打断
- [ ] Agent 行为
- [ ] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [ ] 数据格式
- [ ] 新增功能 / 性能

## 设计卡

| 格 | 结论 | 证据 |
|---|---|---|
| ★1 用户怎么用 | 当创作者在画布选中节点并从浮条「更多 ⋯ → 生成记录」打开 `ProvenancePanel` 时，弹窗应居中铺满整个应用视口（而非被 `.react-flow__viewport` 的 `transform` 截在节点卡内）；不改交互入口与文案；老用户项目/节点数据完全兼容，无存量迁移。 | `tests/ux/full-walk/playbooks/pb13-node-toolbar-actions.walk.mjs` |
| ★2 谁说了算 | 唯一展示入口在 `NodeStageSurface.tsx`（`provenanceOpen` 本地态，由 `NodeFloatingToolbar` 触发）；`ProvenancePanel` 只读 `node.result?.provenance`，弹窗 Portal、遮罩、Esc、焦点陷阱与输入层登记统一归 `DesignModal`（`src/design/overlays.tsx`）。 | `node scripts/door-map.mjs ProvenancePanel` |
| ★3 源头无错与单源演进 | **源头无错（shared-core）**：删除 `ProvenancePanel.tsx` 内手写 `fixed inset-0 z-[210]` 与本地 `useOverlayEscape`/`useModalInputLayer`，改用 `DesignModal`（默认 `withinPortal={true}` 挂到 `document.body`），从结构上保证永远不被祖先 CSS `transform` 劫持 `fixed` 包含块；同级节点浮层 `NodeMediaPreviewDialog` 与 `NodeShotCutPanel` 已通过 `createPortal(..., .workbench-generation__canvas)` 脱离变换层。 | `src/workbench/modalInputLayerCensus.test.ts`、`pnpm run check:root-cause-contracts` |
| ★4 全状态 | 无 provenance 时显示 `unavailable` 及三条原因说明；有 provenance 时显示 provider / model / actualCost / time / seed / prompt（含复制）/ negativePrompt / params / vendorRequestId；加载中/取消中/能力不可用：不适用（同步只读节点结果）。文案全部沿用 `generationCommon.provenance.*` 与 `common.close`。 | `ProvenancePanel.test.tsx` |
| ★9 验收与回滚 | **验收清单与反例**：① `ProvenancePanel.test.tsx` 在带 CSS `transform` 祖先下渲染 `ProvenancePanel`，断言 `[role="dialog"]` 不在该祖先子树内且位于 `document.body` Portal 中，Esc 与关闭按钮均触发 `onClose`，保留 `NODE_SCROLL_REGION_CLASS_NAME`；② `modalInputLayerCensus.test.ts` 全绿（`ProvenancePanel.tsx` 从手写 `LAYER_HOSTS` 迁出并由 `DesignModal` 覆盖）；③ `pb13-node-toolbar-actions.walk.mjs` 真窗打开「生成记录」且不被节点卡裁切；④ `node scripts/pre-push-contracts.mjs` 全绿。**回滚**：`git revert <commit>`。 | `pnpm exec vitest run src/workbench/generationCanvas/nodes/ProvenancePanel.test.tsx src/workbench/modalInputLayerCensus.test.ts` |
