# 方向检查：整理画布弄坏分组框（画布分组交互第 6 刀，F5）

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 没有分组这一处）。全图写在这里：分组框的位置 = 两份真相（`NodeGroup.frameBounds` 矩形 + 成员各自 `node.position`），画出来的框 = 两者的并集（只长不缩，`model/canvasFrameBounds.ts`，现在经 `model/canvasGroupFrameRect.ts` 取）。会批量写节点坐标的口：`moveNode` / `moveNodes` / `moveSelectedNodes`（单拖成员 = 退组语义，不带框，合理）、`moveGroupNodes`（整块搬）、`arrangeGroup`（框内排，同事务并框）、`tidyCategory`（整理画布，本案）。

### 0. 一句话根因

框的位置有两份真相，「同一事务里一起走」这条不变量只写在 `moveGroupNodes` 的注释和代码里，而整理画布是另一条各自写 `node.position` 的路径，没有任何类型或共用写手逼它遵守。

### 1. 归类表：bug → 直接原因 → 类

> 说明：`fix-churn.mjs` 对「画布分组交互」报近 14 天 5 个 fix（`3aaed5c0c`、`bdb4ad260`、`063caef05`、`ad678aa4e`、`b88e4c82c`）。逐个 `git show --stat` 核过：只有 `b88e4c82c`（`canvasGraphActions.ts` 2 行，复制与参考模式回归）勉强沾边；其余四个是误命中——概念登记的 7 个文件里 `canvasNodeActions.ts` / `generationCanvasStore.ts` / `canvasWriteBoundary.ts` 是整个 store 的大文件，被无关 fix 顺手碰到。真正同类（框与成员走散）的历史是下面三条，来自代码注释与 09-06 拍板，不是 14 天窗口：

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 2026-09-06 `canvasGroupMoveActions.moveGroupNodes` 注释所记：框「越拖越大」，空框拖不动 | 只搬成员、`frameBounds` 钉在原地；框 = union，被拉长 | **A 框与成员走散**：只改了两份真相里的一份 |
| 2026-12-13 F5：整理后框纹丝不动、框外节点被排进框里、框内成员被拆开 | `tidyCategory` 把该类别所有节点交给 `tidyCanvasLayout`，只回写 `node.position`，没读 `state.groups` | **A 框与成员走散**：另一条写坐标的路径没守同一条不变量 |
| `b88e4c82c`（12-02）复制 / 参考模式 / 缩放闪白六项回归 | 与分组写入无关的回归集合，仅碰到 `canvasGraphActions.ts` 两行 | 误命中，无关 |
| `3aaed5c0c`、`bdb4ad260`、`063caef05`、`ad678aa4e` | 分别是缩放手柄 / 螺旋落点 / 付费找回 / 粘贴落点；碰的是大 store 文件 | 误命中，无关 |

### 2. 为什么这一类会一直出现

不是「某处没判断」，而是**表示层有两份真相、写入层有多条写口、守规矩靠每个写口的作者自觉**：`moveGroupNodes` 的作者写了长注释，`arrangeGroup` 自己手写了一遍 union，`tidyCategory` 的作者看不到这条规则（它躲在另一个文件的注释里）。新增任何「批量改坐标」的功能（整理、对齐、Agent 摆放）都会再长一条写口。铁律：⑫ 点了=以为的——用户点「整理」预期「每个框连同里面的东西一起排好」，实测框不动、成员被拆（复现报告截图 `18-f5-before` / `19-f5-after-tidy`）。⑩ ⑪ 不适用。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 下一个批量改坐标的功能（对齐 / 分布 / Agent 自动摆放）会再次只写 `node.position`，框与成员走散 | 往 store 里加一个批量写口，用 `tidyGroupFrames.test.ts` 同款场景跑：框外节点进框或成员离框即红 |
| 整组全选后走 `moveSelectedNodes`，只写 `node.position`，框会被拉长（待验证；若证实，进 §6 的同一个写手） | 在 store 测试里全选整组成员调 `moveSelectedNodes`，量 `frameBounds` 与成员位移是否相等 |

### 4. 靶子独立性检查

- 尺子是复现报告的真实场景（框里图片 + 视频，框外两文本 + 空图片）与本机 12-13 截图，由 L-fb-1213 独立线写，与本线实现独立。
- 「修对了反而掉分」的先例：没有；唯一风险是整理结果从「全部流式网格」变成「框占一整块」，所以加了「排齐不重叠」断言，防止「干脆整组不动」蒙混过关。

### 5. 这一整块归谁（P0）

这一整块：分组框与成员的位置同步（框随成员整块移动）
归谁：我们唯一的主人是 `src/workbench/generationCanvas/store/canvasGroupMoveActions.ts` 的 `translateGroupBlock`（本 PR 抽出）；框的矩形几何归 `src/workbench/generationCanvas/model/canvasFrameBounds.ts` + `model/canvasGroupFrameRect.ts`。现成方案：React Flow 子流程 `parentId` + `extent: 'parent'`，`@xyflow/react` 13.1.0（npm 最新 13.1.0），文档 https://reactflow.dev/learn/layouting/sub-flows （子节点坐标相对父节点，拖父带子；本次未用 Context7——本线没有该工具，改读官方文档页，该页未写父先于子的顺序与 `expandParent`，没核）。
我们哪里绕开了它：分组是独立 `state.groups` + 绝对坐标，框不是一个节点而是 `GroupFrame` 叠层（`components/generationCanvasGeometry.ts` `getCanvasGroupBoxes`）。是领域约束，不是历史遗留：框是用户画的矩形，可为空、只长不缩、成员拖出即退组、一个节点至多属于一个框；`parentId` 的语义是「子节点坐标相对父、父节点自身是节点」，这五条都得另写，且存档形状要整体迁移（老用户的 `groups[].nodeIds` + 绝对坐标 → `parentId` + 相对坐标）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| (a) 沿原方向：只在 `tidyCategory` 里补分组感知 | 在原 `node.position` 回写后再补一段框平移 | 小 | 会：下一个批量写口（对齐 / Agent 摆放）仍可只写成员；规则还是躲在注释里 | 低 | 否 |
| (b) 换做法：整理按「块」布局，落地与拖框共用同一个写手 | `tidyCanvasBlocks` 的输出类型里没有「成员坐标」，只有「散节点坐标 + 框左上目标」；落地走从 `moveGroupNodes` 抽出的 `translateGroupBlock`（成员 + `frameBounds` 同一草稿同一位移）；`getCanvasGroupBoxes` 与整理共用 `resolveGroupFrameRect`（画出来的框 = 整理时当整块的框，同一个矩形） | 新增 3 个小文件，`canvasNodeActions.ts` 净减 ~30 行；`moveGroupNodes` 行为不变 | 整理这条路径上「框与成员走散」在类型上写不出来；其余批量口（`moveSelectedNodes` 等）仍可只写成员——§3 第 2 条要验，若证实同一个 PR 改走同写手 | 中低：整理结果变了（框占一整块），已加「排齐不重叠」「非整组不动」断言 | **推荐** |
| (c) 删掉一份真相 | (c1) 框位置由成员包围盒推出 = 删掉 `frameBounds`；(c2) 改 React Flow 原生 `parentId` 子流程 | (c1) 空框与「只长不缩」是 09-06 用户拍板的产品语义，等于推翻拍板；(c2) 存档形状整体迁移 + 重写框叠层与退组手势 | 不会（只剩一份） | (c1) 改产品方向，要用户拍板；(c2) 老用户项目迁移大，无样张不可见回归多 | 否（先不做，列待办：若 §3 第 2 条证实 `moveSelectedNodes` 同样拉长，评估 (c1) 的最小可删单位） |

老用户怎么过：存档形状不变（`groups[].nodeIds` / `frameBounds` / 节点绝对坐标）；整理后坐标按新规则重排，是用户主动触发的动作。

### 7. 用户要权衡的核心

整理时分组框占一整块，导致整体排布比「全部打散成流式网格」更松（框内留白也占位）——换来的是框和里面的东西永远在一起，框外的永远不进框。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/store/tidyGroupFrames.test.ts`：修前提交（`test(canvas): characterize tidyCategory vs group frames before fix`）钉住现状（框不动、外部节点进框、成员被拆）；本 PR 翻成目标合同。
- `src/workbench/generationCanvas/store/generationCanvasStore.test.ts` 里 `moveGroupNodes` 与框矩形的既有用例（抽 `translateGroupBlock` 后全绿）。
- `src/workbench/generationCanvas/components/generationCanvasGeometry.test.ts`（`getCanvasGroupBoxes` 改走 `resolveGroupFrameRect` 后全绿）。
