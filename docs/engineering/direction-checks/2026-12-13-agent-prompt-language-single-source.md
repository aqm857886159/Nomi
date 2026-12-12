# 方向检查：Agent 生成提示词语言与共享能力说明的多处手写分叉

**这一处的全图在哪**：`docs/plan/2026-11-16-agent-writes-params-seam.md`（交接处 `agent-writes-params`）。本轮涉及的提示词语言链路是桌面 locale（`electron/desktopLocale.ts` / `src/i18n/index.ts`）→ 共享生成提示词语言规则 `electron/shared/agentCapabilities/promptLanguageRule.ts` → 主进程首尾语言铁律 `electron/harness/context/agentContext.ts` 与画布专长层 `src/workbench/generationCanvas/agent/canvasSystemPrompt.ts` 及创作技能 `skills/workbench-creation/SKILL.md`。

### 0. 一句话根因

生成提示词的语种规则没有从界面语言单一真源派生，而是在主进程身份提示词、渲染层画布专长层和创作技能正文三处各自手写具体语种字面量，导致英文界面被强插简体中文、中文创作技能又要求英文。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `d2bb622c1`（2026-09-10，源自 `docs/plan/2026-09-10-ux-feedback-triage.md` §6.3 第 160–163 行） | 当年因担心系统语言误判为 `en` 让中文用户拿到英文提示词，在 `agentContext.ts:92` 英文分支与 `canvasSystemPrompt.ts:17` 硬写「生成提示词一律简体中文」；现主进程语言即用户在界面选择的语言（`src/i18n/index.ts:54-65,80-92` 经 `nomi:i18n:set-locale` 同步，`electron/i18n.ts:26-33` `setDesktopLocale` + `writePersistedLocale` 持久化，`localeNormalize.equivalence.test.ts` 锁死同判据），误判前提已不存在 | 把「跟随用户语言」写死成单一语种字面量 + 两处重复手写 |
| `skills/workbench-creation/SKILL.md:92` | 创作技能正文保留早期「为每个场景输出英文提示词」，与主进程语言铁律正面冲突 | 技能正文重述并覆盖宿主语言真源 |
| `2c0ec32ea` / `14e4aa21f`（同目录近 14 天热点） | Agent 面能力/规则与主真源分叉，后在 `electron/shared/agentCapabilities/` 收成单源投影 | 主进程 / 渲染层 / Agent 多处各养一份规则 |

### 2. 为什么这一类会一直出现

主进程（`electron/`）与渲染层（`src/`）在拼装 Agent 系统提示词时分属两层（常驻首尾语言铁律 vs 当前工作面专长提示），再加上 `skills/` 里的内置工作流技能，若不在中立共享层（`electron/shared/agentCapabilities/`）提供按 `locale` 求值的唯一函数，每次修一端的语种反馈就会留下另一端的旧字面量互相打架。
体验铁律归属：**⑩ 说的=摆的**（用户在英文或中文界面对 Agent 说的语言预期，应与落到草稿节点的生成提示词语言一致，不跨语种强插他语）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 只删 `agentContext.ts:92` 而不收口 `canvasSystemPrompt.ts:17`，英文界面在生成画布面仍会被专长层带回简体中文提示词 | `npx vitest run src/workbench/generationCanvas/agent/canvasSystemPrompt.test.ts` |
| 只改系统提示词而不改 `skills/workbench-creation/SKILL.md:92`，中文界面挂载创作助手时仍会被要求写英文提示词 | `npx vitest run electron/harness/context/agentContext.test.ts` |

### 4. 靶子独立性检查

- 旧走查 `tests/ux/pr720-prompt-language.walk.mjs` 当年按 `d2bb622c1` 的错误规格写成「英文界面生成提示词仍须 ≥20 个汉字」；若不先对齐产品目标，正确修复反而会让旧走查判红。本轮已同步把该走查靶子更正为「英文界面回复与生成提示词均为英文、零中文串语」。

### 5. 这一整块归谁（P0）

这一整块：Agent 生成提示词（图 / 视频 / 音频 prompt）的默认语种派生规则。
归谁：`electron/shared/agentCapabilities/promptLanguageRule.ts:10` 的 `buildGenerationPromptLanguageRule`（吃 `electron/desktopLocale.ts:44` `getDesktopLocale()` 与 `src/i18n/index.ts:94` `getAppLocale()` 同步的唯一界面语言）。
我们哪里绕开了它：`electron/harness/context/agentContext.ts:92`、`src/workbench/generationCanvas/agent/canvasSystemPrompt.ts:17` 与 `skills/workbench-creation/SKILL.md:92` 曾三处各自硬编码具体语种句子。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只删 `agentContext.ts:92` 那一句英文例外，其余两处不动 | 最小但留残余冲突 | 会，从 `canvasSystemPrompt.ts:17`（硬写中文）和 `workbench-creation:92`（硬写英文）继续串语 | 中英两面仍各有一处打架 | 否 |
| 换一种做法 | 在 `electron/shared/agentCapabilities/promptLanguageRule.ts` 唯一算出「生成提示词跟随用户/界面语言，显式指定其他语言时照办」，`agentContext.ts` 与 `canvasSystemPrompt.ts` 共用同一函数，同提交对齐 `workbench-creation` 与走查靶子 | 新增 1 个纯函数模块与双端单测 | 不会：两处系统提示词物理共用同一函数，单测对旧句放回与空串均硬红拦截 | 低（纯字符串派生，零运行时副作用） | **是** |
| 删掉 | 彻底删掉所有关于生成提示词语言的说明，只留「回复语言」 | 模型在读到中文/英文技能或参考提示词时容易把节点 `prompt` 写成技能原文语种而非用户语种 | 会，跨语种技能触发时生成 `prompt` 语种随技能正文漂移 | 高（重现 `d2bb622c1` 之前用户被迫查词典的问题） | 否 |

### 7. 用户要权衡的核心

生成提示词默认跟随用户当前界面语言（方便创作者直接阅读和修改），仅在用户显式要求其他语言或给出逐字原文时按用户原话输出。

## 特征测试清单（动结构前先锁住）

- `electron/harness/context/agentContext.test.ts`（首尾标识、中英文回复语言铁律、`verbatim` 原文保留、生成提示词跟随用户语言及 `workbench-creation` 一致性）
- `src/workbench/generationCanvas/agent/canvasSystemPrompt.test.ts`（画布专长层中英文生成提示词同源校验）
- `tests/agent-runtime/lane-language-rule.test.mts`（真实 `lane` 首尾双锚装配校验）
