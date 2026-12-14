# 方向检查：`ParsedPrompt` 与内置提示词双语显示投影契约（RW）

**这一处的全图在哪**：表外（`electron/shared/contracts/` 近 14 天已有 5 个跨模块合约 fix 提交——`00da4bce9`、`643fc2db9`、`12f6d8483`、`252d06033`、`bacbc2539`——`promptLibrary.ts` 命中目录级第 6 个 fix 热点，无 `self-written` 登记命中；涉及跨层提示词合约 `electron/shared/contracts/promptLibrary.ts` → 内置包装配 `electron/promptLibrary/builtinPacks.ts` → 唯一标题显示边界 `src/workbench/promptLibrary/promptDisplay.ts` 与分组边界 `src/workbench/library/libraryGroups.ts`）。

### 0. 一句话根因

跨层共享契约 `ParsedPrompt`（`electron/shared/contracts/promptLibrary.ts:5`）与唯一显示投影函数 `promptDisplayTitle`（`src/workbench/promptLibrary/promptDisplay.ts:34`）只为带 `curation` 的精选技能效果定义了双语标题消费，未给非 `curation` 的内置提示词数据（`electron/promptLibrary/builtinExpressionPack.json`）预留可选英文标题字段与投影分支，导致英文界面直接把中文 `title` 渲染上屏。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `i18n-sweep.walk.mjs` 英文界面 `05-prompt-library` 报残余 CJK（如「喜悦 1/5 · 一丝笑意」） | `builtinExpressionPack.json:4` 只提供中文 `title`；`ParsedPrompt`（`promptLibrary.ts:5-11`）无 `titleEn` 字段，`promptDisplayTitle`（`promptDisplay.ts:34-38`）除 `curation?.title` 外直接透传 `prompt.title` | 内置静态内容未接入双语字段契约与唯一显示投影边界 |
| 历史同类：`curation` 条目英文切不跟、未命名写死中文 | `curatedPrompts.ts:19` 只取 `zh-CN`、`userPromptStore` 曾落盘本地化占位，显示边界缺少集中按 `i18n.language` 投影 | 存储/数据契约与 UI 显示语言耦合 |
| `electron/shared/contracts/` 近 14 天 5 个跨模块 fix | 共享契约目录汇聚多个独立域的类型补丁，缺域内字段完整度单测卡口 | 跨层共享契约缺全量字段回归守卫 |

### 2. 为什么这一类会一直出现

Nomi 的提示词库条目按来源分四类：`user`（用户自建，标题不翻译）、`builtin-curated-effects`（带双语 `curation` 的 44 条效果）、`builtin-expressions`（`builtinExpressionPack.json` 25 条静态 JSON，无 `curation`）以及还有外部公开源（`promptSources` 拉取与磁盘缓存）。分组层 `libraryGroup`（`src/workbench/library/libraryGroups.ts:13-21`）已为无 `curation` 的内置包做了双语分组名且保持 `source:builtin-expressions` 稳定 ID；但标题层 `promptDisplayTitle`（`promptDisplay.ts:34-38`）只读 `prompt.curation?.title` 与 `isUntitledPrompt`，漏掉了无 `curation` 的内置双语条目这一象限。

#### 三条体验铁律

本类属于提示词库内置静态条目的多语言显示投影一致性（⑩ ⑪ ⑫ 不适用），由 `src/workbench/promptLibrary/promptDisplay.test.ts`、`electron/promptLibrary/builtinPacks.test.ts` 与 `tests/ux/i18n-sweep.walk.mjs` / `library-layout.walk.mjs` 联合守卫。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 英文界面下打开「提示词库」，25 条表情预设标题全部泄漏中文 CJK | `node tests/ux/i18n-sweep.walk.mjs` |
| 若硬塞伪 `curation` 对象，`libraryGroup` 第 15 行会把分组 ID 从 `source:builtin-expressions` 改成 `category:...`，破坏分组折叠契约 | `npx vitest run src/workbench/library/libraryGroups.test.ts` 与 `node tests/ux/library-layout.walk.mjs` |
| 后续新增内置静态 JSON 包若只填 `title`，相同英文泄漏在所有 `promptDisplayTitle` 消费方同步重现（当前已以 `builtinExpressionPack.json` 含中英与分组单测兜底） | `npx vitest run src/workbench/promptLibrary/promptDisplay.test.ts`（当前 `builtinExpressionPack.json` 含中英与分组单测） |

### 4. 靶子独立性检查

真机尺子 `tests/ux/i18n-sweep.walk.mjs` 与 `tests/ux/library-layout.walk.mjs` 均独立于本轮修改前存在；`libraryGroups.test.ts:35-38` 锁住 `builtin-expressions` 稳定分组 ID，不存在「修对反掉分」。

### 5. 这一整块归谁（P0）

这一整块：内置与精选提示词双语字段合约与唯一本地化显示投影边界。
归谁：`i18next` `26.3.6`（`https://www.i18next.com/`，`package.json:368`）负责界面语言状态与翻译；跨层提示词数据结构唯一真相源归 `electron/shared/contracts/promptLibrary.ts:5`（`ParsedPrompt` / `LibraryPrompt`）；标题投影唯一主人归 `src/workbench/promptLibrary/promptDisplay.ts:34`（`promptDisplayTitle`）；分组标识与来源标签投影唯一边界归 `src/workbench/library/libraryGroups.ts:13`（`libraryGroup`）。
我们哪里绕开了它：`electron/promptLibrary/builtinExpressionPack.json:4` 新增 25 条内置表情预设时只写了中文 `title` 而未携带双语字段，`ParsedPrompt`（`electron/shared/contracts/promptLibrary.ts:5-11`）也未声明可选英文标题 `titleEn?: string`，同时 `src/workbench/promptLibrary/promptDisplay.ts:34-38` 只消费 `curation?.title`、对无 `curation` 的内置条目直接透传中文 `prompt.title`，绕开了统一显示投影契约。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `PromptCard` / `i18n` 词典按 `builtin-expr-*` id 特判映射标题 | 中（破坏单一数据流） | 会；其他消费方如 `agentSlashMenu` 仍漏中文 | 中 | 否 |
| 换一种做法 | 接入 `i18next@26.3.6`（`https://www.i18next.com/`）语言判定，保持 `sourceId === 'builtin-expressions'` 语义单源，在 `ParsedPrompt`（`promptLibrary.ts:5`）补可选 `titleEn?: string`、为 `builtinExpressionPack.json` 25 条补全 `titleEn`，并在唯一显示边界 `promptDisplayTitle`（`promptDisplay.ts:34`）收口非中文读取 `titleEn`；用全量 25 条单测钉死英文零 CJK | 低（1 个可选字段 + 唯一投影分支 + 25 条译文与单测） | 不会；所有消费方同步生效且全量单测防漏译 | 低 | **推荐（协调裁决采纳）** |
| 删掉 | 删除 `builtinExpressionPack.json` 或其英文展示 | 高（削减功能） | 以删功能代替修显示边界 | 高 | 否 |

### 7. 用户要权衡的核心

保持 `builtin-expressions` 无 `curation` 的现有分组身份，以最小可选契约字段 `ParsedPrompt.titleEn?: string` 补齐静态内置包双语能力并在 `promptDisplayTitle` 单点收口，用 25 条全量零 CJK 单测封死回潮。

## 特征测试清单（动结构前先锁住）

- `src/workbench/promptLibrary/promptDisplay.test.ts`（锁全量 25 条 `builtinExpressionPack.json` 在 `en` 零 CJK、`zh-CN` 保留原中文）
- `electron/promptLibrary/builtinPacks.test.ts`（锁 25 条 `builtin-expressions` 结构对齐）
- `src/workbench/library/libraryGroups.test.ts`（锁 `source:builtin-expressions` 分组 ID 稳定）
- `tests/ux/i18n-sweep.walk.mjs` 与 `tests/ux/library-layout.walk.mjs`
