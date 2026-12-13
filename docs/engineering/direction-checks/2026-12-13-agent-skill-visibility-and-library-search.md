# 方向检查：Agent 技能可见性多轨分叉与提示词/技能按需检索收口

**这一处的全图在哪**：`docs/plan/2026-09-18-skill-loading-migration.md` 与 `electron/shared/agentCapabilities/verbDeclarations.ts`（能力核 22 动词单源声明）。本轮收口的是技能目录（`electron/skills/skillStore.ts` + `electron/agentLane/laneSkillCatalog.mts`）到四个消费面（技能库列表、`<available_skills>`、`read` 白名单、MCP）的唯一可见性谓词，以及模型侧按语言分轨检索库资产的 `search_library` 只读动词。

### 0. 一句话根因

创作者技能「谁可见」分散在三套谓词与两条并行读取工具（`read` vs `read_skill`）中，且开发侧技能混放进 `skills/`、提示词库对 Agent 零只读检索入口，导致非创作者包外泄、英文界面常驻索引串中文且模型无法主动查提示词配方。

### 1. 归类表：bug → 直接原因 → 类

| 问题 / 位置 | 直接原因 | 类 |
|---|---|---|
| `read`（49 条）vs `read_skill`（93 条）vs MCP（`public` 0 / `local-authenticated` 93） | `isSkillSelectableInWorkbench`、`isSkillVisibleTo`、`isSkillVisibleToMcp` 三处各写一套过滤，且 `read_skill` 绕过 `trustedSkillRoots` | 同一概念多处各养一份可见谓词 + 双轨工具 |
| `model-integration` / `release-media-pack` 出现在创作者技能库与 `<available_skills>` | 开发与发版技能直接放在创作者 `skills/` 目录且标了 `selectable-in-workbench: true` | 开发资产与创作者运行时资产混仓 |
| 英文界面 `<available_skills>` 与 MCP `INSTRUCTIONS` 仍出中文；Agent 查不到提示词库 | `toLaneSkillIndexEntry` 未读 `curation.summary[locale]`、`mcpProtocol.ts` 硬写中文常量；提示词库只接了渲染层 IPC 未接能力核 | 语言分轨与能力核只读投影缺失 |

### 2. 为什么这一类会一直出现

每当新增一个技能消费端（Workbench 选择器、pi `<available_skills>`、内嵌 `read_skill`、外部签名 MCP）或往 `skills/` 批量导入策展效果与工程技能时，如果没有「物理分目录（`skills/` vs `agent-skills/`）+ 唯一可见性纯函数 + 单一读取通道（pi `read`）」，新消费端就会默认拿全量 `readSkillRecords()` 或抄错过滤条件。
体验铁律归属：**⑨ 一物一家**（开发技能回 `agent-skills/`，单条配方回提示词库，创作者方法论技能留 `skills/`，Agent 读技能全文只走 `read` 一扇门）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 继续扩充提示词/效果包时，本地签名 MCP 与 `read_skill` 会把上百条 `effect-*` 全部灌给外部宿主与模型 | `npx vitest run electron/skills/skillStore.test.ts` |
| 接入更多双语/多子技能包后，`<available_skills>` 无字节上限棘轮会突破上下文预算并在英文界面串中文 | `npx vitest run electron/agentLane/laneSkillCatalogLocale.test.ts` |

### 4. 靶子独立性检查

- 旧题库 `tests/system/agent-tool-face-usecases.json`、`evals/datasets/skill-real-run-bank.json` 及 `tests/ux/model-integration-no-repo.mjs` 曾把 `read_skill`、已删重复包 `curated-film-storyboard`/`curated-multi-view` 及开发包 `model-integration` 当成期望靶子；本轮按收口后的真实产品契约同步更新为 `search_library` 与创作者技能（并显式断言 MCP **不**暴露 `model-integration`）。

### 5. 这一整块归谁（P0）

这一整块：创作者技能四处可见范围判定、`<available_skills>` 按界面语言摘要投影，以及 Agent 对提示词库/技能库的只读分轨检索。
归谁：`electron/skills/skillStore.ts:140` 的 `isCreatorVisibleSkill`、`electron/agentLane/laneSkillCatalog.mts:342` 的 `resolveSkillIndexDescription`，以及 `electron/shared/agentCapabilities/librarySearch.ts:53` + `electron/capabilityCore/skillSearchTransportAdapters.ts:216` 的 `search_library`。
我们哪里绕开了它：此前保留了绕过 `trustedSkillRoots` 的 `read_skill` 并行工具、`isSkillVisibleToMcp` 对 `local-authenticated` 无条件放行全量包，且把 `model-integration` / `release-media-pack` 混放在 `skills/`。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 保留 `read_skill`，在 `read_skill` 和 MCP 里各补一遍 `curation.kind !== 'effect'` 判断 | 改动小，但保留 `read` + `read_skill` 双工具与多处手写过滤 | 会，新出口或新字段仍会漏判，且多占 1 个工具槽位无法加 `search_library` | 中（工具面膨胀 + 双轨漂移） | 否 |
| 换一种做法 | 删 `read_skill` 统一走 pi `read`，唯一谓词 `isCreatorVisibleSkill` 统管五处出口（含 `resolveRequestedSkill`）与 MCP 集成走查，迁出 2 开发技能、删 7 重复 `curated-*`、8 广告配方转 `effect`（17 个退役 key 重试统一走诚实报错 `agent_skill_unavailable`，不留长期别名表；官网 34 个旧路径加 301 重定向并由 `scripts/build-marketing-site.mjs#validateRetiredPageRedirects` 唯一校验），在能力核同槽位注册 `PromptMediaType | "skill"` 派生、全库按相关度排且由 `detectContentLanguage(snippet)` 实测语言的 `search_library` | 需同步更新动词基线与重新生成官网静态数据 | 不会：双轨读取、手抄映射与按检索轨假定语言的副本物理消失，内部动词总数保持 22 不变 | 低（纯主进程策略、只读工具与官网静态数据，零 UI 组件改动） | **是** |
| 删掉 | 不提供 `search_library`，把所有提示词和技能塞进系统提示词 | 零新工具代码 | 会，系统提示词随库扩容线性爆表（>10k tokens）且跨语言串语 | 高（上下文爆炸） | 否 |

### 7. 用户要权衡的核心

Agent 只看到创作者真正该用的 32 条方法论技能（按界面语言出摘要，正文不再重复硬写提示词语言），读全文统一用 `read`，找提示词配方或技能用只读限流的 `search_library` 按当前语言轨同核检索；历史消息里引用 17 个退役 key 重试时诚实提示 `agent_skill_unavailable` 重选、不丢数据，官网 34 个旧地址全部 301 跳到新家。

## 特征测试清单（动结构前先锁住）

- `electron/skills/skillStore.test.ts`（五处出口同核一致性 + 17 个退役 key 重试统一走 `agent_skill_unavailable`）
- `electron/skills/builtinSkills.test.ts`（`skills/` 禁混入开发命令/外部宿主包、禁硬编码提示词语言、禁残留废弃协议，且校验 8 个广告配方均有真实非模板英文摘要；官网 34 条 301 跳转与孤儿页唯一由 `scripts/build-marketing-site.mjs` 校验，见第 3 轮方向检查 `2026-12-13-agent-library-second-homes.md`）
- `electron/agentLane/laneSkillCatalogLocale.test.ts`（中英摘要切换与 `<available_skills>` 只减不增字节上限）
- `electron/capabilityCore/skillSearchTransportAdapters.test.ts`（`search_library` 全库相关度检索与同语言加权、`detectContentLanguage(snippet)` 实测语言标签、无死值 `audio`、精确 5 条上限与 3200B 字节上限截断）
- `electron/capabilityCore/nomiMcpSkills.test.ts`（MCP `initialize` 中英双语 `instructions`）
