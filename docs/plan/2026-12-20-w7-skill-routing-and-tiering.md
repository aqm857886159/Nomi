# W7 Phase 0：`<available_skills>` 路由分层与封面规格设计卡

> 状态：📋 方案待拍板（Lane 11 · docs-only · 分支 `docs/w7-phase0-skill-routing` · 基线 `d05b36289`）
> 约束：零花费、零批量导入技能、零 `marketing/` 改动；本地提交，挂起于 `#2132` 与盲审之后，不推不合。
> 关联真源：`docs/engineering/direction-checks/2026-12-13-agent-skill-visibility-and-library-search.md`、`docs/design/boards/2026-10-24/SkillLibrary.board.json`、`origin/handoff/mac2-site-1220:handoff-1220/library-batch/report.md`（简称 L1 报告）。

## 1. 目标与非目标

- **要做成什么**：在不抬高 `<available_skills>` 只减不增字节上限的前提下，让 W7 第一批（7 个来源）与后续第三方模型技能能按需被 Agent 发现和读取、在技能库/提示词库正确归位、不产生同模型重复入口，并锁定封面媒体规格与 4 项待协调拍板默认值。
- **不做**：本阶段不改 `skills/`、`agent-skills/`、`src/`、`electron/`、`marketing/`；不花钱生成封面；不引入新工具槽位或第二个技能发现器。

## 2. 单源主人边界（Impossible by Construction）

所有创作者技能消费面共用一条可见谓词与三处既有模块，禁止任何新出口手抄过滤或另建目录：

| 职责 | 唯一主人 | 关键契约与行号 |
|---|---|---|
| 创作者可见性谓词 | `electron/skills/skillStore.ts` | `isCreatorVisibleSkill`（L137）：排除 `curation.kind === "effect"` 与 `selectableInWorkbench === false`；用户导入默认可见；builtin 需 `selectableInWorkbench === true` 或有 `stages`。统管技能库/选择器（`skillIpc.ts:72`）、Agent 索引与读根（`laneDesktopRuntime.ts:205`）、MCP（`skillStore.ts:155-159`）及 `search_library`（`skillSearchTransportAdapters.ts:194`）。 |
| 目录发现、双语摘要与提示词渲染 | `electron/agentLane/laneSkillCatalog.mts` | `discoverSkillRecords`（委托 pi `loadSkillsFromDir`）、`resolveSkillIndexDescription`（L343，优先 `curation.summary[locale]`，缺省回退 frontmatter `description`）、`createLaneSkillIndexSource`（L395，fingerprint 含 `locale`，调 pi `formatSkillsForPrompt`）。**注意**：pi 1.10.0 的 `formatSkillsForPrompt` 无预算上限，Nomi 侧守字节。 |
| 按需检索（只读限流） | `electron/shared/agentCapabilities/librarySearch.ts` + `electron/capabilityCore/skillSearchTransportAdapters.ts` | `search_library`（占 `skill.read` 槽位，`kind: "image" \| "video" \| "skill"`，不增内部动词数）：`MAX_SEARCH_LIBRARY_ITEMS = 5`、`MAX_SEARCH_LIBRARY_SNIPPET_BYTES = 420`、`MAX_SEARCH_LIBRARY_TOTAL_BYTES = 3_200`；`detectContentLanguage(snippet)` 实测语言，同语言加权 `SAME_LANGUAGE_SCORE_BONUS = 3`。 |
| 读根与全文读取 | `electron/agentLane/laneNativeDesktop.mts` + pi `read` | `trustedSkillRoots` 来自 `skillIndex.current().trustedSkillRoots`（L47），在 `laneSkillCatalog.mts:412` 由**全部传入的 `records`** 派生。**硬边界**：Phase 1 把 Tier 1 技能移出 `promptSection` 时，必须继续保留其 `packageDir` 在 `trustedSkillRoots` 内，确保模型经 `search_library(kind="skill")` 命中后 `read` 可直接读全文与 `references/`。 |

**元数据分层字段选型（Phase 1 动码前二选一，禁双义）**：
- `disableModelInvocation` 已穿透 `laneSkillCatalog.mts:294,324,364,389` 直传 pi `formatSkillsForPrompt`，但在 Agent Skills 标准里语义是「禁止模型主动调用」，与「允许模型经 `search_library` 发现后调用」语义不同。
- **推荐**：Phase 1 在 `electron/shared/skillCuration.ts` 的 `skillCurationSchema` 新增可选字段 `indexTier: z.enum(["resident", "search-only"]).optional()`（默认 `"resident"`），仅在 `laneSkillCatalog.mts` 生成 `promptSection` 时过滤 `indexTier !== "search-only"`；`trustedSkillRoots`、`isCreatorVisibleSkill`、技能库 UI、MCP 与 `search_library` 全不受影响。如此把「可见性」与「是否常驻 `<available_skills>`」正交拆开，杜绝把 `disableModelInvocation` 当成路由开关的双义。

## 3. 常驻分层与字节预算策略

### 现状真值（`d05b36289`）
- `skills/` 共 **85** 个包：`33` 个 `kind: skill`，`52` 个 `kind: effect`（本机脚本直读 frontmatter 核实）。
- 只减不增 UTF-8 字节上限（`electron/agentLane/laneSkillCatalogLocale.test.ts:16-17`，路径归一为 `/skills/<dir>/SKILL.md`）：
  - **zh：`13_428` B**（此前 `13_132` B，因合入 `seedance-2-prompt-guide` 上调 `+296` B）
  - **en：`7_574` B**（此前 `7_295` B，因合入 `seedance-2-prompt-guide` 上调 `+279` B）
- **未验证**：本阶段未执行 `pnpm install` 与 vitest，当前精确余量尚未实测；L1 报告称「余量为 0」系推断。按单条 `+296 / +279` B 外推，若第一批 7 个库各占索引位将暴涨 `+2_072 / +1_953` B；即便合并入口仍净增 3 条（FLUX 3、Veo 3.1、H3），外推约 `+888 / +837` B，必撞字节天花板。

### 公开先例（L1 报告 §3）
- **Anthropic Agent Skills**：三级渐进披露（常驻名+短描述 → 命中读正文 → 按需读附件）。
- **Claude Code**：清单预算占上下文 1%，超限保留名字先丢低频描述。
- **OpenAI Codex**：上限 2%（默认 8,000 字符），超限先缩描述再省略。
- **pi 1.10.0**：全量输出无预算。

### 两层路由规则（严守 zh `13_428` / en `7_574` B 上限）

| 层级 | 准入条件 | 暴露面 | 硬预算 |
|---|---|---|---|
| **Tier 0 · 常驻索引** | 核心创作流程/编导/编剧方法论及已占位的唯一模型入口（现存 33 条内收敛，不扩总数） | `<available_skills>` + `search_library` + 技能库 + MCP + `read` | **≤ zh `13_428` B / en `7_574` B**（只减不增，禁止为新库上调） |
| **Tier 1 · 按需发现** | 所有新增第三方与单模型指南（如第一批 FLUX 3、Veo 3.1、H3 及二批模型指南）默认入此层 | `search_library(kind="skill")` + 技能库 + MCP（`local-authenticated`）+ `read`（**不进 `<available_skills>`**） | 单次返回 **≤ 5 条 / 420 B 摘要 / 3,200 B 总荷载** |
| **非技能索引** | 单条提示词配方（`curation.kind === "effect"`，如 LichAmnesia 44 条广告）；工程/宿主技能（`agent-skills/`） | `effect` 进提示词库（Q1），经 `search_library(kind="image" \| "video")` 检索；工程技能不进运行时 | 占 `<available_skills>` **0 字节** |

- **晋升纪律**：若将来某 Tier 1 技能确需升入 Tier 0，必须同 PR 合并或降级同等/更大字节的现有 Tier 0 条目，使门岗持续为绿。
- **用户导入技能**：默认维持 `origin === "user"` 可见与现有行为，不被此分层规则悄悄藏掉。

## 4. 同模型单入口收敛规则与封面媒体规格

### 4.1 同模型/同域单入口（禁止平行 `SKILL.md`）
1. **一模型族一家**：每个视频模型家族只保留 **1 个**顶层 `kind: skill` 包，其余社区指南一律并入该包 `references/`，不另起顶层目录。
2. **Seedance**：以 `bytedance/agentkit-samples`（Apache-2.0 + NOTICE，排除 `license: Proprietary` 子项）替换现有 `seedance-2-prompt-guide` 正文作为唯一 Seedance 入口；原 `dexhunter` 中文运镜表并入 `references/`。保留原 `directoryName` 句柄，老引用零断链。二批 `Emily2040` / `MapleShaw` / `alchaincyf` 后续同法并入 `references/`。
3. **分镜与短剧**：`zyz254009-crypto/script-to-shootable-storyboard`（MIT，丢弃 `scripts/*.mjs`）并入 `workbench-storyboard-planner/references/`；`xixihhhh/ai-short-drama-skill`（Dramake，MIT，丢弃 `delivery-qa` 与脚本）并入 `drama-short/references/`。
4. **第一批净增模型入口（FLUX 3 / Veo 3.1 / H3）**：各建 1 个规范包（厂商/实测 references 内置），默认标 `indexTier: "search-only"`（Tier 1），避免撞字节上限。
5. **广告提示词（LichAmnesia 44 条，CC-BY-4.0）**：保持 `curation.kind: "effect"`，落提示词库（`SkillLibrary.board.json` Q1），不占技能索引。
6. **入仓安检**：每包必须写明 `metadata.nomi.library.source`（钉死 40 位 commit SHA）与白名单许可（`MIT` / `Apache-2.0` / `CC0-1.0` / `CC-BY-4.0`）；第三方包默认剔除 `scripts/`、`bin/`、`hooks/`，防止无意触发 `requiresCodingTools: true`。

### 4.2 封面媒体规格（对齐 `SkillLibrary.board.json` 与 L1 报告 §4）
- **构图与暗色模式**：封面是真实产物，**图上不压文字或角标**（`SkillLibrary.board.json:45`）；暗色下「示意插画」切暗纸底浅线，真实照片/视频封面保持原样（Q8，`SkillLibrary.board.json:90-92`）。
- **视频封面标签硬约束**：一律先渲染静帧 `poster`（png/webp），`<video>` 必须设 `muted loop playsInline preload="none"`，**禁止 `autoplay`**。
- **桌面端 vs 官网分轨**：
  - **桌面端技能库条卡（`64×40`）**：`SkillLibrary.board.json` 拍板记录 `S-33` / `skill-lib.not-added` 明确标注「卡片悬停播放」**当前未加**（L370、L527-531）。Phase 1 默认保持静帧/首帧；**如决定在 W7 开启桌面端悬停播放**，须显式更新设计板清单与截图验收，不许静默偏离已拍板图。
  - **官网长列表（不在本 Phase 修改）**：进视口播放（`IntersectionObserver` + `preload="none"` + `poster`），对齐 YouMind / LibTV / PromptHero 实测做法。
- **素材合规**：仅认 `upstream-output`（仓库自带、作者自产、许可覆盖、人工逐张验过无第三方商标；LichAmnesia 44 条中 3 条含 Nike/Jordan 改生成）或 `local-output`（用该技能提示词在对应模型实跑）。排除 logo、二维码、截图、信息图与聚合仓转载视频。

## 5. 待协调拍板的 4 项决定（来自 L1 报告 §5）

| # | 议题 | 选项 | 推荐默认 | 代价 / 成本影响 | 解锁的 Phase 1 动作 |
|---|---|---|---|---|---|
| 1 | **Seedance 单入口** | A. 用火山官方版替换 `seedance-2-prompt-guide` 正文<br>B. 并存两份顶层入口 | **A（替换正文、保留句柄）** | `dexhunter` 中文运镜表需并入 `references/`；老用户与历史引用零断链，避免双入口争抢路由 | 入仓 `bytedance/agentkit-samples` Seedance 子集 |
| 2 | **zyz 与 Dramake 合并** | A. 分别并入 `workbench-storyboard-planner` 与 `drama-short` 的 `references/`<br>B. 各自独立成顶层包 | **A（并入既有宿主包）** | 需修改两个现有 builtin 技能内容并剔除上游脚本；省下 2 个顶层入口与索引位 | 合并 zyz / Dramake 文档资产 |
| 3 | **「不搬别人图/视频」vs「封面用真产出」边界** | A. 接受作者自产、开放许可覆盖、无商标的随仓素材<br>B. 连随仓自产素材也全部重新生成 | **A（复用合规随仓素材）** | 选 B 时第一批 42 条需改生成，按实付价多花约 **\$0.63**（原价高得多）；选 A 需保留 `source.url` + `revision` + `provenance: "upstream-output"` 溯源 | 锁定第一批封面清单（42 复用 + 9 生成） |
| 4 | **封面生成价格口径** | A. 按 APIMart `resolution_paid_prices` 实付价预算<br>B. 按原价预算 | **拍板前先核实账号实付档**；预算测算并列报双价 | `gpt-image-2` 实付 \$0.015 vs 原价 \$0.42816，差 **28 倍**。第一批 9 条：≈ **\$2.30** 实付 / \$6.49 原价；两批合计 62 条：≈ **\$4.04** 实付 / **\$30.24** 原价；广告 44 条若另配 5s 悬停样片需加 ≈ **\$12.57** 实付 / **\$17.60** 原价 | 签发付费演练→小批→全量封面生成授权 |

## 6. Phase 1 验证关与本阶段核验边界

- **Phase 1 零花费门岗（必绿）**：
  1. `electron/skills/skillStore.test.ts`（`isCreatorVisibleSkill` 多出口一致，含 Tier 1 的 `trustedSkillRoots` 可读）
  2. `electron/agentLane/laneSkillCatalogLocale.test.ts`（中英切换与 zh `13_428` / en `7_574` B 上限不破，含 Tier 1 被过滤出 `promptSection` 正反例）
  3. `electron/capabilityCore/skillSearchTransportAdapters.test.ts`（Tier 1 技能可被 `search_library(kind="skill")` 命中，5 条 / 3,200 B 截断）
  4. `electron/skills/builtinSkills.test.ts`（同模型单入口无重复、`source.revision` 40 位 SHA、白名单许可、无第三方脚本目录）
- **本阶段状态声明（P3）**：
  - **已验证**：`skillStore.ts`、`laneSkillCatalog.mts`、`laneNativeDesktop.mts`、`laneSkillCatalogLocale.test.ts`、`librarySearch.ts`、`skillSearchTransportAdapters.ts`、`skillCuration.ts`、`SkillLibrary.board.json`、`skills/` 数量（85 = 33 技能 + 52 效果）、L1 报告正文。
  - **未验证 / 推断**：当前 `<available_skills>` 精确字节余量（未装依赖未跑 vitest）；协调账号在 APIMart 的实际结算档位（实付 vs 原价）；D-1220 所指「4 个版权问题来源」精确名单。
  - **跳过**：付费生成、技能入仓、`marketing/` 改动、PR 推送（按任务边界）。
