# 方向检查：档案 → Agent 写参数，第 13 刀（技能教错字段名）

**这一处的全图在哪**：`docs/plan/2026-11-16-agent-writes-params-seam.md`（已在同 PR 更新成现状）。

### 0. 一句话根因

给模型看的字有四个写字的人（工具定义、拒收正文、手写提示、**技能正文**），前三个之间都没有引用关系，第四个连全图都没画；没有任何东西检查「文字里的字段名在这张脸的字段定义里真有」，所以每次改名只靠人记得顺手改文字。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 11-15 单句柄（`modelId`/`candidate` 收成 `model`） | 技能里的 `modelId`、`keyframe.modelKey` 没跟着改 | 文字里的旧名活过改名 |
| 轨迹 a0065655：13 镜 8 条 `keyframe.modelKey` 被拒，连错 3 次被收回工具 | 分镜技能照旧名教 | 同上 |
| 之前 12 次（拒收正文 / 索引 / 压缩提示里的 `providerId`、`vendorKey`） | 手写提示各写各的字段名 | 同上 |

### 2. 为什么这一类会一直出现

字段名有两个家（schema 与散文），散文那一份从来不回头对 schema。门岗只查性质与值，不查名字。

### 5. 这一整块归谁（P0）

这一整块：给模型看的字（技能正文 / 拒收正文 / 手写提示）里引用的字段名，要和模型面 schema 同源。
归谁：我们唯一的主人是模型面 Zod schema `electron/shared/agentCapabilities/verbs/writeVerbs.ts:1`（`draftShotSchema`）与其在 `electron/shared/agentCapabilities/modelVisibleJsonSchema.ts:97`（`toRuntimeJsonSchema`）的投影；对账用 Zod 4 自带的 `_def` 读法（Context7 `/colinhacks/zod`）。
我们哪里绕开了它：`skills/workbench-storyboard-planner/SKILL.md:80,146` 等技能正文手写了旧字段名，没人对账；本刀加 `scripts/skill-tool-binding-lib.mjs` 的 `findUnknownFieldNames` 让它从 schema 取键。

### 3. 方向

模型面只有一种名字，所有给模型看的字从 schema 对账：技能教错句整句删换成模型面名字（不加别名、不留新旧并存），门岗从 Zod 取键，名字对不上当场红。沿全图 §0 / §6 的方向，不加特例分支。

### 4. 复查

预测：此后技能 / 手写文字里再出现模型面没有的字段名，PR 当场红；轨迹里整轮出错能直接看到错误种类。量具：`check:skill-tool-binding` 与 `intake:radar` 读 `errorKinds`。复查日：0.25.1 发版前。
