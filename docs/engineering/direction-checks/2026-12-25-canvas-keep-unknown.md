# 方向检查：旧版打开含新版节点/连线/分组的画布后保存会静默丢内容（类根因复盘，RW）

- 日期：2026-12-25
- 触发：`nomi-collab#153`（旧版打开含未知节点/连线的画布并保存会丢失内容）。`node scripts/fix-churn.mjs` 提示 `projectNormalize.ts`、`projectRepository.ts`、`workbenchProjectContent.ts`、`timelineSavedForm.ts`、`workspaceRepository.ts`、`repository.ts` 及自写登记 `timeline-edit-operations` 为反复修热点。
- 相关前作：`docs/engineering/direction-checks/2026-12-23-timeline-content-on-the-item.md`、`docs/plan/2026-12-23-timeline-keep-unknown.md`。

### 0. 一句话根因

项目读盘归一化只把时间轴接进了「未知内容原样带着走」机制，画布仍然走只留认识字段的 `normalizeStoreSnapshot`；连着未知节点的边、引用未知节点的分组、未知顶层字段在打开瞬间被丢弃，下一次保存就会永久写回正本。

### 1. 归类表：现象 → 直接原因 → 类

| 现象 | 直接原因 | 类 |
|---|---|---|
| 打开含未知节点类型的项目，再改另一张认识的卡保存，未知节点从正本消失 | `canvasSnapshotNormalizer.ts:148` 对未知 `kind` 返回空数组，无 `unreadCanvasContent` 存根 | 读盘丢弃未知项 |
| 任一端点是未知节点的边消失 | `canvasSnapshotNormalizer.ts:178` 过滤 `!nodeIds.has(source) \|\| !nodeIds.has(target)` | 连带丢弃关系 |
| 分组里指向未知节点的 `nodeIds` / `inputLinks` / `outputLinks` 及组上未知字段被清 | `nodeGroupSchema.safeParse` 剥未知键并过滤未知 `nodeIds`；改组时覆盖原数组 | 写回覆盖未知引用 |
| 迁移动作给未知节点硬补 `categoryId` / `renderKind` | `projectCategoryMigration.ts` 与 `projectV51ToV60Migration.ts` 未跳过未知 `kind` | 迁移改写未知项 |
| `KeepOriginal` 只能挂一个域 | `KeepOriginal` 为单对象，`timeline` 与 `canvas` 同时存在时会互相覆盖 | 单域结构限制 |

### 2. 为什么之前没拦住

`#2324` 先在时间轴落地了 `timelineSavedForm.ts` 与单域 `keepOriginal`，没有抽出共享合并核，也没有给画布接上同样的存盘保留层。

### 3. 这一整块归谁（P0）

这一整块：旧版 Nomi 打开新版写入的项目文件（时间轴 + 画布），编辑认识的内容后原样写回未知内容，并在首次覆盖前按域原子留底原文件。
归谁：共用合并核 `src/workbench/project/savedFormMerge.ts`（`unseenIn` / `patchSaved` / `writeSavedItem` / `writeRows`），由 `src/workbench/timeline/kernel/timelineSavedForm.ts:1`（`loadTimeline` / `saveTimeline`）与 `src/workbench/generationCanvas/store/canvasSavedForm.ts:1`（`loadCanvas` / `saveCanvas`）共同调用；原文件留底归 `electron/workspace/workspaceRepository.ts:477`（`keepOriginalProjectFile`）。
我们哪里绕开了它：之前 `canvasSnapshotNormalizer.ts:148` 直接丢弃未知 `kind` 节点、`canvasSnapshotNormalizer.ts:178` 直接丢弃指向未知节点的边、`workbenchProjectContent.ts:24` 直接写回 `generation.readDocumentSnapshot()`、`projectNormalize.ts:267` 只挂单域 `keepOriginal`。

关于自写登记 `timeline-edit-operations`：此次只将 `timelineSavedForm.ts` 里与领域无关的存盘三方合并原语（`unseenIn`、`patchSaved`、`writeSavedItem`、`writeRows`、`orMalformed`、`formatUnrecognized`）抽进 `src/workbench/project/savedFormMerge.ts`，**零行为改动、零新增特例**，供时间轴与画布复用同一份实现（消除第二份）。`timeline-edit-operations` 本身仍按原复查日 2027-01-19 跟进，此处不替换 OpenTimelineIO/timeline-ts 的原因不变：官方无 JS 版，现有 `timeline-ts` 不守素材边界且轨道模型与存盘格式不兼容。

### 4. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同类还会不会再出现 | 推荐 |
|---|---|---|---|---|
| 沿原方向修 | 在 `canvasSnapshotNormalizer.ts` 里再抄一份保留逻辑 | 多一份重复合并代码，时间轴和画布继续分叉 | 会 | 否 |
| 换做法 | 抽出 `savedFormMerge.ts` 单一合并核；新增 `canvasSavedForm.ts` 与 `unreadCanvasContent`；升级 `KeepOriginal` 为 `readonly KeepOriginal[]` 支持多域并存；迁移跳过未知 `kind` | 改动集中在存读边界，不碰渲染/编辑动作 | 结构上时间轴与画布共用同一引擎 | **是** |
| 删掉校验 | 跳过所有画布规范化 | 损坏输入和老迁移会进实时画布 | 破坏现有不变量 | 否 |

### 5. 后续与边界

- 画布顶部提示条（对应 `PreviewWorkspace.tsx` 的 `timeline-newer-content`）需配合双语截图与视觉评审，留作独立小 UI PR；本次已将 `unreadCanvasContent` 暴露在 `useGenerationCanvasStore` 并接入 `keepOriginal` 多域留底。
- 特征与回归测试：`src/workbench/generationCanvas/store/canvasSavedForm.test.ts`、`src/workbench/assets/projectLivenessContent.census.test.ts`、`electron/projects/timelineKeepOriginal.test.ts`。
