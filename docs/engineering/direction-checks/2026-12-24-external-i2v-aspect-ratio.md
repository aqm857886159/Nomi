# 方向检查：图生视频比例推导与画布显式选择保护（RW）

**这一处的全图在哪**：表外（涉及 `electron/shared/aspectRatioValue.ts`、`src/workbench/capability/landedShotIntent.ts`、`src/workbench/generationCanvas/nodes/videoAspectSeed.ts`）。

### 0. 一句话根因

图生视频（I2V）默认比例的推导与回退顺序原先分散在画布与外部起草两处，且 `applyAgentRevision` 在模型未变、仅更换首帧导致派生比例变化时误删了 `aspect_ratio_user_set`，覆盖了创作者在画布上的显式选择。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 方形首帧在画布派生 `1:1`，外部草稿却省略比例 | 画布与外部 MCP/Agent 各自实现了一套比例挑选与回退顺序 | 双轨分叉 |
| 外部推荐路径把 `size=720p` 误当成比例键 | 外部推荐层保留了独立的比例键回退 | 双轨分叉 |
| Agent 换首帧把创作者显式选的 `auto` / `16:9` 改写为 `9:16` | `landedShotIntent.ts` 在 `changed.has('param:aspect_ratio')` 时无条件删除 `aspect_ratio_user_set` | 显式意图被派生值覆盖 |
| 换到无比例控件的 Kling 图生后仍显示旧比例 | 改稿只清标记，合并新模型参数时保留了旧比例键。用例 8 只测同模型换图，漏了换模型时目标无对应键的情况 | 旧模型的参数越过模型边界 |
| APIMart Seedance 2 手选 16:9 后换到 Kling 图生仍显示 16:9 | 用例 9 只手填了 `size`，漏掉控件同步写入、显示时优先读取的 `aspect_ratio` | 写入与清理对同一个比例的存储键认识不一致 |

### 2. 为什么这一类会一直出现

「派生默认值」与「创作者显式选择」没有在唯一共享入口分开表达，重新绑定时也未区分模型切换（需重置）与同模型换图（需保留显式选择）。

#### 三条体验铁律

| 铁律 | 类根因回答 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 外部草稿与画布节点均调用同一 `deriveVideoAspectDefault()`，输出一致 | `electron/shared/aspectRatioValue.census.test.ts`、`electron/capabilityCore/draftTimeParameterAdmission.test.ts` |
| ⑪ 能选到 | `size=720p` 不再被误判为比例，只认模型真实比例选项 | `electron/shared/aspectRatioValue.census.test.ts` |
| ⑫ 点了=以为的 | 用户显式选择 `auto` 或 `16:9` 后，Agent 同模型换首帧仍保留用户选择与 `aspect_ratio_user_set` | `src/workbench/capability/landedShotIntent.test.ts` 用例 8 |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 外部草稿与画布再次在方形首帧 / 无维度 / `auto` 上分叉 | 运行 `electron/shared/aspectRatioValue.census.test.ts` 与 `electron/capabilityCore/draftTimeParameterAdmission.test.ts` |
| 创作者选过 `auto` 或 `16:9` 后被 Agent 换图覆盖 | 运行 `src/workbench/capability/landedShotIntent.test.ts` |

### 4. 靶子独立性检查

- 独立验收线：`REV-EXTERNAL-I2V-RATIO-01` / `02` / `03`（`gpt-6.3-astra`，只读验收）抓出 `landedShotIntent.ts` 覆盖显式比例的真实缺陷。
- 无「修对了反而掉分」先例。

### 5. 谁早就做好了（整块归属）

- 这一整块：图生视频（I2V）默认比例推导与创作者显式比例选择保护（画布连线、外部 MCP/Agent 起草、节点重绑）。
- 归谁：仓内唯一共享函数 `electron/shared/aspectRatioValue.ts:1` 的 `deriveVideoAspectDefault()`，并由 `src/workbench/generationCanvas/nodes/aspectExplicit.ts:6` 的 `ASPECT_EXPLICIT_META_KEY` 记录用户显式选择。
- 我们哪里绕开了它：画布与外部起草各自维护了比例挑选与回退顺序，`electron/shared/videoCapabilities/recommendation.ts` 保留了独立的比例键回退，且 `src/workbench/capability/landedShotIntent.ts:188` 在模型未变、仅换首帧时误删了 `aspect_ratio_user_set`。

### 6. 结构性防复发

- 单一真相源：`electron/shared/aspectRatioValue.ts` 的 `deriveVideoAspectDefault()`。
- 登记：`docs/engineering/concept-owners/canvas.video-aspect-default.json` 与 `docs/engineering/concept-owners/generation.parameter-admission.json`。
- 合同：`docs/fixes/2026-12-24-external-i2v-aspect-ratio.root-cause.json`（`detected_by: "review"`）。
- `applyAgentRevision` 同模型换图时保留用户显式比例与标记。换模型时按旧档案控件的选项识别比例，只清除新模型未覆盖的旧比例键，显式标记由新模型决定。用例 9 同时验证 Kling 图生不残留比例、MAGI-2 采用派生比例、Agnes 的 `size` 清晰度保留。
- 控件写入与换模型清理共用比例别名。用例 9 通过 `parameterControlChangePatch` 写入真实控件的两个键，再从 `nodeAspectRatioValue` 验证显示结果。
