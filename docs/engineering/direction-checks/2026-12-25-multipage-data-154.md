# 方向检查：自定义分页上的组框丢失与镜头编号仅限 shots（#154 Slice 1a，RW）

- 日期：2026-12-25
- 触发：`#154` Slice 1a（`fix-churn` 命中 `electron/shared/canvas/`、`src/workbench/capability/multiShotCanvasLanding.ts`、`src/workbench/generationCanvas/agent/applyCanvasToolCall.ts`、`src/workbench/generationCanvas/model/generationCanvasSchema.ts`、`src/workbench/generationCanvas/model/generationCanvasTypes.ts`）。
- 范围：Slice 1a 只修数据契约与共享编号判据，不引入双轨 `pages[]`，不碰 `deleteCategory`、`reconcileTimelineForDeletedNodes`、`activeCategoryId` 持久化或 `countShotUsage`（留后续切片）。

### 0. 一句话根因

`generationCanvasTypes.ts` 额外保留了一份硬编码 5 项的 `CATEGORY_IDS` 常量，`generationCanvasSchema.ts`、`applyCanvasToolCall.ts` 与 `electron/shared/canvas/shotNumbering.ts` 各自拿这份闭表或字面量 `'shots'` 当真源，导致自定义分页（如 `cat-6`）上的组框在读盘时被 zod 剥掉、Agent `groupCategoryId` 拒收自定义页、第二集分镜节点不参与连续编号。

### 1. 归类表：现象 → 直接原因 → 类

| 现象 | 直接原因 | 类 |
|---|---|---|
| 自定义分页（如 `cat-6`）上的组框重载后消失并落入 `hiddenUnknownGroupIds` | `generationCanvasSchema.ts:12` 用 `z.enum(CATEGORY_IDS)` 校验 `categoryId` | 重复闭表覆盖真实分页模型 |
| `create_canvas_nodes` 传自定义页 `groupCategoryId` 被丢弃 | `applyCanvasToolCall.ts:419` 只认硬编码 `CATEGORY_IDS`，未核对 `useWorkbenchStore.getState().categories` | 校验源头与项目分页真源分叉 |
| 自定义分页（如 Ep 2 / `cat-6`）里的镜头节点不获 `shotIndex`、成对首帧图解析不到 owner | `electron/shared/canvas/shotNumbering.ts:23,91` 硬编码 `=== 'shots'` / `!== 'shots'` | 领域判据硬编码单一内置页 id |
| `CATEGORY_IDS` 与 `projectCategories.ts` 的 `BUILTIN_CATEGORY_IDS` 并存 | `generationCanvasTypes.ts:20` 复制了 5 个内置分类字面量，`multiShotCanvasLanding.ts:497` 留死引用 `void CATEGORY_IDS` | 双真源漂移 |

### 2. 为什么之前没拦住

- 早期只有 5 个固定分类，`z.enum(CATEGORY_IDS)` 和 `=== 'shots'` 当时成立。自定义分页启用后，`canvasGuards.ts` 的 `isCategoryId` 放宽为非空字符串，但 Schema、Agent 入口与共享编号核仍沿用闭表 / `'shots'` 字面量。
- 等价测试 `electron/capabilityCore/nodeKindDomain.equivalence.test.ts` 此前只测 `'shots'`、`'cast'` 和缺省，未覆盖 `'cat-6'` 与 `'scene'` / `'prop'` / `'audio'`。

### 3. 这一整块归谁（P0）

这一整块：画布节点与组框的分类 id 契约、Agent `groupCategoryId` 准入以及跨分页镜头编号。
归谁：内置分类 id 真源归 `src/workbench/project/projectCategories.ts:41`（`BUILTIN_CATEGORY_IDS` / `BuiltinCategoryId`）；节点与组框 schema 归 `src/workbench/generationCanvas/model/generationCanvasSchema.ts:12`（`categoryIdSchema`）；镜头编号与分页判据归 `electron/shared/canvas/shotNumbering.ts:17`（`NON_SHOT_CATEGORY_IDS` / `isShotCategoryId`）。
我们哪里绕开了它：之前 `generationCanvasTypes.ts:20` 复制了 `CATEGORY_IDS`，`generationCanvasSchema.ts:12` 用闭表枚举，`applyCanvasToolCall.ts:419` 查闭表而非 `useWorkbenchStore.getState().categories`，`shotNumbering.ts:23,91` 直接比对 `'shots'`，`multiShotCanvasLanding.ts:33,497` 保留死引用 `void CATEGORY_IDS`。

### 4. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同类还会不会再出现 | 推荐 |
|---|---|---|---|---|
| 沿原方向修 | 在闭表和 `'shots'` 判断处逐个加特例 | 双真源仍在，新自定义页或新调用方继续漏 | 会 | 否 |
| 换做法 | 删 `CATEGORY_IDS`，复用 `projectCategories.ts` 的 `BuiltinCategoryId`；schema 改为 `z.string().trim().min(1)`；`applyCanvasToolCall` 按当前 `categories` 校验并 trim；`shotNumbering` 用纯函数 `isShotCategoryId` 排除非分镜内置页（`cast`/`scene`/`prop`/`audio`），不增加 `categories` 参数避免 8 个调用点缺参剥号 | 只改 5 个文件与 5 个测试文件 | 结构上消灭闭表双真源 | **是** |
| 引入新 `pages[]` 双轨 | 并行维护 `categories` 与 `pages[]` | 双写分叉、迁移成本高 | 会 | 否 |

### 5. 特征与回归测试

- `src/workbench/generationCanvas/model/generationCanvasSchema.test.ts`（`'cat-6'`、`'  cat-6  '` trim、`''`/`'   '` 拒收）
- `src/workbench/generationCanvas/model/shotNumbering.test.ts`（`isShotNumberedNode`、`backfillShotIndexes` 连续编号与幂等、`resolveShotIdentities` 首帧配对、`copyNodeToCategory` `'shots'`→`'cat-6'`）
- `electron/capabilityCore/nodeKindDomain.equivalence.test.ts`（补充 `'cat-6'`、`'scene'`、`'prop'`、`'audio'`）
- `src/workbench/generationCanvas/store/canvasSavedForm.test.ts`（`categoryId: 'cat-6'` 组框连续保存与重载两次不丢失）
- `src/workbench/generationCanvas/agent/applyCanvasToolCall.test.ts`（`groupCategoryId` 命中已存在 `'cat-6'` 与不存在 `'does-not-exist'` 回退默认分类）

### 6. 评审跟进：排片作用域与按钮计数收敛（`nomi-collab#154`）

- 根因：`planStoryboardTimeline` 只按 `isShotNumberedNode` 过滤全部节点，未按当前分页（`activeCategoryId`）收口，导致「复制到备选页」让「分镜」页计数/排片从 3 变成 4，切到「第二集」自定义页时也把第一集混进排片。
- 收敛：在 `storyboardTimelinePlan.ts` 提供唯一共享判据 `resolveStoryboardPageCategoryId` 与 `isStoryboardPageShot`（复用 `shotNumbering.ts` 的 `isShotCategoryId` 与 `isShotNumberedNode`；`cast`/`scene`/`prop`/`audio` 与缺省值统一落回 `'shots'`），按钮计数 `countArrangeableShots` 与排片规划器 `planStoryboardTimeline` 共用同一判据；显式 `nodeIds` 保持不变。
- `timeline-track-controls`（`status: under-review`, `reviewBy: 2027-01-19`）：本刀仅在 `TimelinePanel.tsx` 的 `handleArrange` 透传 `activeCategoryId` 参数，不扩建轨道控件。现在换不了 `react-timeline-editor` / `OpenCut` / `LTX Desktop` 的原因与 `self-written.json` 一致：画布和剪辑页共用同一轨道，拖入产物需保留采纳回执，候选组件的行和动作模型尚未与这份状态对齐；在 `2027-01-19` 前复查（当受控轨道能回放跨面拖放、标签列滚动、素材落点及快捷键焦点并共用撤销记录时替换）。
- 新增回归测试：`src/workbench/generationCanvas/agent/storyboardTimelinePlan.test.ts`、`src/workbench/timeline/arrangeableShots.test.ts`（覆盖 copy-to-备选 3 镜非 4、多集只排「第二集」2 镜、单页老项目不变、显式 `nodeIds` 不变）。
