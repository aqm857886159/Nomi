# 方向检查：长对话压缩后丢失创作者原话 + `nomi.input` 角色归一

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

**这一处的全图在哪**：表外（关联概念登记 `docs/engineering/concept-owners/agent-lane.request-input-budget.json`、`docs/engineering/concept-owners/agent-lane.provider-input.json`）。

## 先查别人

- **依赖里已有？**：Pi 1.10.0（`@earendil-works/pi-coding-agent`）的 `compact()` 只产出摘要文本，不自动保留摘要区间内的创作者原话；且 `node_modules/@earendil-works/pi-coding-agent/dist/core/compaction/compaction.js:201`（`estimateTokens`）、`node_modules/@earendil-works/pi-coding-agent/dist/core/compaction/compaction.js:256`（`isCutPointMessage`）、`node_modules/@earendil-works/pi-coding-agent/dist/core/compaction/compaction.js:270`（`isTurnStartMessage`）与 `node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.js:238`（`projectContextEntry`）、`node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.js:259`（`buildSessionProjection`）只识别 `user` / `assistant` / `toolResult` / `custom` 等内置角色，对 `nomi.input` 一律估 `0`、不认切点、不认回合起点、忽略 `context_edit` 文本替换。→ **改了**视图归一边界（先转 `user` 视图再进 Pi 投影与压缩）。
- **仓库里已有？**：`electron/agentLane/laneContextBudget.mts:414`（`maybeCompactLaneSession`）是唯一调用 `estimateProjectedContextTokens` / `prepareCompaction` / `compact` 的入口；`session.manager.getBranch()` 保存从根到叶的完整会话分支，是唯一原话真源（无需第二份持久化）。→ **确认了**唯一主人落在 `electron/agentLane/laneContextBudget.mts:99`（`normalizeLaneBranchForPi`）与 `electron/agentLane/laneContextBudget.mts:373`（`formatCreatorWordsForCompaction`）。
- **生态里已有？**：
  - OpenAI Codex（https://github.com/openai/codex/blob/main/codex-rs/core/src/compact.rs）：通过 `collect_user_messages` 在压缩时从原始历史中过滤并保留用户消息，与摘要（`SUMMARY_PREFIX`）一起重建上下文。→ **确认了**从会话分支确定性保留创作者原话的做法。
  - OpenCode（https://github.com/anomalyco/opencode/blob/dev/packages/core/src/session/compaction.ts）：通过结构化摘要模板（`## Objective`、`## Important Details`、`## Work State`）保留目标、约束与决策。→ **确认了**在 `electron/agentLane/laneContextBudget.mts:407`（`COMPACTION_DOMAIN_INSTRUCTIONS`）明确补齐否掉的版本、预算上限与创作禁忌。
- **TikHub 自媒体里怎么说？**：无涉（上下文预算与 Pi 角色契约问题，离线重放已直接复现）。
- **结论**：拆成两个独立提交，先留原话、再做视图归一：
  1. **Commit 1（留原话）**：在 `electron/agentLane/laneContextBudget.mts:373` 新增 `formatCreatorWordsForCompaction(rawBranch, firstKeptEntryId)`，从当前分支按时间顺序逐句带上创作者原话并标清 `第 N 句：`，超长整条略过并注明「这一句太长没带，原文在文稿里或可重读」（不截半句）；摘要附加要求补「否掉的版本 / 预算 / 禁忌」。
  2. **Commit 2（视图归一）**：保留既有持久化 `role: 'nomi.input'`（零跨 18 个文件和走查的磁盘格式震荡、零双算法），在 `buildSessionProjection` / `estimateProjectedContextTokens` / `prepareCompaction` 之前经唯一入口 `electron/agentLane/laneContextBudget.mts:99`（`normalizeLaneBranchForPi`）派生 Pi 可识别的 `user` 视图，并用 `electron/agentLane/laneContextBudget.mts:120`（`projectCompactionMessages`）严格 1:1 映射回原始 `LaneInputMessage` 调 `providerContent(..., { mode: 'compaction' })`。

### 0. 一句话根因

40 镜长对话压缩时，只有最近 1 条消息落在保留尾段，此前 21 句创作者原话全靠摘要模型转述，「第 2 版不要」「别超过 50 块」「不要霓虹色」「镜 04 俯拍」四句全部丢失；同时 `nomi.input -> user` 转换晚于 `buildSessionProjection` / `estimateProjectedContextTokens` / `prepareCompaction`，导致 Pi 对 `nomi.input` 估 `0`、不认切点与回合起点、忽略 `context_edit` 文本替换。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `I-agent-keeps-creator-words` Commit 1（`laneContextBudget.mts`） | `appendCompaction` 仅拼接 `result.summary` 与 `current`，未确定性保留历史创作者原话，摘要指令也缺三项约束 | 压缩后关键约束无确定性保留 |
| `I-agent-keeps-creator-words` Commit 2（`laneContextBudget.mts`） | `nomi.input -> user` 发生在 `prepareCompaction` 之后而非之前 | 自定义持久化角色与第三方投影引擎的转换边界滞后 |

### 2. 为什么这一类会一直出现

已有回归测试要么只用 `{ role: 'user' }`（`pi17RuntimeRegression.test.ts`），要么传 `force: true`（`lanePdfCompaction.test.ts`），未在真实 `nomi.input` + 40 镜长对话上以占位摘要检验压缩后原话留存、阈值触发、split-turn 与 usage 失效重估。

#### 三条体验铁律

- 不适用直接 UI 交互（属后台上下文压缩记忆与预算护栏）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 长对话压完后创作者说过的禁忌、预算、否掉的版本丢失，或后续 `nomi.input` / 失效 usage 锚点下估算为 0 不触发压缩 | `laneKeepsCreatorWords.test.ts`、`laneInputViewNormalization.test.ts` |

### 4. 靶子独立性检查

- `laneKeepsCreatorWords.test.ts` 使用占位摘要 `'summary placeholder'`（确保四句不可能靠摘要模型蒙过），真走 `openLaneSession` / `recordSupersededReadEdits` / `maybeCompactLaneSession`；测「什么都不做」红（0/4）、「全部拦下」红（>60k）、修后绿（4/4、压后 <40k、后 5 轮不重压、超长整条略过不截半句）。
- `laneInputViewNormalization.test.ts` 直比 `role: 'user'` 与 `role: 'nomi.input'` 在 Pi 1.10.0 的真实估算、触发、切点、split-turn 与 `context_edit` 行为，并打开打包版 `v0.24.1`（v4 4 轮真对话，8 条消息：4 `nomi.input` + 4 `assistant`）和 `v0.25.1`（v3 多轮）真实会话文件验证条数、字数、顺序与投影文本不变且可继续回复。

### 5. 这一整块归谁（P0）

这一整块：对话压缩后的创作者原话保留与 Pi `nomi.input` 视图归一
归谁：唯一主人 `electron/agentLane/laneContextBudget.mts`
我们哪里绕开了它：原实现没有从分支真源收集创作者原话，且在 `prepareCompaction` 之后才将 `nomi.input` 转为 `user`。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 调高 Pi `keepRecentTokens` 到 20,000，或自写估算器 | 压完即回 60k 线马上再压 / 与 Pi 双轨漂移 | 会 | 高 | 否 |
| 换一种做法 | 从 `session.manager.getBranch()` 确定性保留原话（超长整条略过），并在 `buildSessionProjection` 前经 `normalizeLaneBranchForPi` 归一为 `user` 视图 | 改 1 个生产文件 + 2 个回归测试文件；零磁盘格式迁移 | 不会（原话单一真源、估算切点全走 Pi 内核） | 低 | **是** |
| 删掉 | 改磁盘格式将新写入全改成 `custom_message` | 牵动 18 个生产文件及多条 `tests/ux` 走查对 `role: 'nomi.input'` 的断言 | — | 中高 | 否 |

### 7. 用户要权衡的核心

在不改 60k 压缩触发线、不改磁盘格式、不另存第二份原话的前提下，让 40 镜长对话压缩后四句关键约束 100% 确定性留存（压后仍 < 40k，后 5 轮不重压，超长整条略过），并让 Pi 1.10.0 对 `nomi.input` 的估算、切点、split-turn 与 `context_edit` 行为和 `role: 'user'` 完全一致。

## 特征测试清单

- `electron/agentLane/laneKeepsCreatorWords.test.ts`（Commit 1：修前 2/3 红 → 修后 3/3 绿）
- `electron/agentLane/laneInputViewNormalization.test.ts`（Commit 2：修前 4/4 红 → 修后含真实 v0.24.1 / v0.25.1 会话回放全绿）
- 回归：`lanePdfCompaction.test.ts`、`laneCompactionOutputCap.test.ts`、`laneSupersededReads.test.ts`、`pi17RuntimeRegression.test.ts`、`laneDriveFailure.test.ts`、`tests/agent-runtime/lane-context-budget.test.mts`
