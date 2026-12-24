# 方向复盘：分镜首帧持久化状态与作者 Schema 边界（2026-12-24）

## 1. 现象

在真实 Electron 窗口启动 `feat/storyboard-keyframe-refs`（`f8a00493f8`）时，中/英文均在首窗创建前抛出异常。原因是 `electron/shared/agentCapabilities/generationPlanSchemas.ts` 在构造宿主作者与模型入参 Schema 时，直接展开了 `planShotSchema.shape.keyframe.unwrap().shape` 的全部持久化字段，导致内部维护字段 `autoReferenced` 被无条件带入作者 Schema；而该内部字段没有模型可见说明，在模块导入阶段触发校验抛错。

## 2. 类别与根因

- 这一整块：分镜草稿持久化结构（`planShotSchema`）与对外作者/模型契约（`storyboardAuthorFieldsSchema`、`storyboardModelFaceSchema`）之间的嵌套字段投影。
- 归谁：见 `electron/shared/agentCapabilities/generationPlanSchemas.ts:80-100` 与 `electron/shared/storyboard/storyboardPlanSchema.ts`（Zod Schema 原生 `.pick()`）。
- 我们哪里绕开了它：此前只从顶层 `planShotSchema` 排除了 `autoReferenced`，嵌套 `keyframe` 却直接展开整份持久化 `.shape`，每当编辑器给 `keyframe` 增加内部台账字段就会静默漏进宿主与模型 Schema。

## 3. 修法与防止复发

- 改为白名单投影：`authorKeyframe` 从持久化 `keyframe` 仅 `.pick({ enabled, prompt, modelKey, modelVendor, modeId })` 并显式扩展 `params` 与 `referenceBindings`；`keyframeModelFace` 再从 `authorKeyframe.pick({ enabled, prompt, modeId })` 派生。
- 新增 `electron/shared/agentCapabilities/generationPlanSchemas.test.ts`，锁定顶层与嵌套 `autoReferenced` 均保留在项目存档、但拒绝出现在宿主作者和 `draft_shots` 模型入参 Schema 中。
- 后续若编辑器再新增内部状态字段，不会再自动泄漏进对外 Schema（源头不可造出）。
