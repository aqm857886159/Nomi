# 类根因复盘：`scripts/` 技能工具引用门岗误判厂商 API 字段（2026-12-23）

**这一处的全图在哪**：表外（校验脚本内部；引用扫描 `scripts/skill-tool-references.ts`，入口 `scripts/check-skill-tool-binding.ts`）。

先有的特征测试：`scripts/check-skill-tool-binding.node-test.mjs`（22/22）与 `scripts/check-skill-tool-binding.realSchema.test.ts`（覆盖虚构动词、时间轴操作、与既有合法参数 `negative_prompt`）。

## 0. 一句话根因

`scripts/skill-tool-references.ts` 把 `SKILL.md` 正文里所有反引号包裹的裸 `snake_case` 默认当作 Nomi 工具调用，新引入的厂商官方视频指南包含厂商 API 字段名，没有区隔「非 Nomi 工具的第三方 API 字段」。

## 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `c9c8a56034` | 为防正文虚构动词，对所有反引号 `snake_case` 默认按工具核对，用静态 `values` 排除少量非工具词 | 静态词表维护 |
| 本次（PR `#2254`） | `flux-3-video-guide` 的 `start_video`/`draft_enhance`/`draft_cache` 与 `seedance-2-prompt-guide` 的 `generate_audio` 命中 `check:skill-tool-binding` | 外部厂商 API 参数撞上默认规则 |

## 2. 为什么这一类会一直出现

本仓 `scripts/` 目录近 14 天 fix 计数已触发目录级热点；针对这一门岗本身这是第 2 次触碰（前一次是引入检查 `c9c8a56034`）。根因在于零工具声明（`metadata.nomi.tools` 为空）的外部指南技能与带工具的工作流技能共用同一条「裸 `snake_case` = 动词调用」启发式规则，没有区分厂商参数来源。

三条体验铁律：不适用（本问题发生在仓内 CI 静态门岗对文档正文词法的判定，不涉及运行时参数一致性、模型入口列表或界面点击预期）。

## 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 后续引入新厂商模型指南（如新 API 字段为 `snake_case`）时会再次命中 `check:skill-tool-binding` | 新建零工具 `SKILL.md` 写入反引号厂商字段名并跑 `pnpm run check:skill-tool-binding` |
| 若强行删掉 `values` 约束或放松第 105 行，真虚构工具调用会漏检 | 跑 `scripts/check-skill-tool-binding.realSchema.test.ts` 中 `invent_a_shot` / `nomi_mock_tool` 用例 |

## 4. 靶子独立性检查

靶子是 `scripts/check-skill-tool-binding.ts` 与 `scripts/check-skill-tool-binding.realSchema.test.ts`，本次不修改任何判据逻辑（第 105 行原样保留），也不改动两份官方指南里的厂商 API 字段名。

## 5. 这一整块归谁

这一整块：随仓 `SKILL.md` 正文引用与工具注册表的静态一致性校验
归谁：我们唯一的主人 `scripts/skill-tool-references.ts:21`（`values` 集合与 `findInvalidSkillReferences`）
我们哪里绕开了它：没有绕开；本次沿用既有 `values` 登记处补入 4 个官方厂商 API 字段名（`start_video`、`draft_enhance`、`draft_cache`、`generate_audio`），不放宽第 105 行检测逻辑。

**成熟实现对照**

- `@earendil-works/pi-coding-agent`（`packages/coding-agent/src/core/skills.ts`）：技能加载器只校验 frontmatter 与路径结构，不对文档正文里的 `snake_case` 词做全局工具名猜测；若将来把「无工具声明的参考指南」与「调用工具的工作流」分开建模，可在 schema 层声明文档角色而不再靠词表。

## 6. 三条路对比 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `scripts/skill-tool-references.ts:21` 的 `values` 中补入 4 个官方厂商 API 字段名 | 1 行代码，零逻辑变更 | 新增含新厂商 `snake_case` 参数的指南时会再次需登记 | 极低 | 推荐（本次最小修复） |
| 换一种做法 | 按 `indexTier`/`kind` 或显式 `metadata.nomi.tools` 区分「参考文档」，或从供应商参数 schema 自动派生允许列表 | 需改门岗边界并重审逃逸面（如零工具技能误写虚构 Nomi 动词） | 需依赖新边界是否会漏检零工具技能里的真误导（如 `realSchema.test.ts:106` 用例） | 中 | 后续独立评估 |
| 删掉 | 删除 `name.includes('_')` 这条裸词启发式，只查显式调用语法 | 丢失正文未加「调用」前缀的虚构动词拦截 | 会漏掉 `realSchema.test.ts` 保护的回归场景 | 高 | 不推荐 |

推荐沿原方向修：本次 PR `#2254` 只为修复 CI `1/94` 误报，保留 `scripts/check-skill-tool-binding.realSchema.test.ts:106` 的全部拦截能力与官方指南原文准确性。

## 7. 用户要权衡的核心

在「不漏检零工具指南里写错的 Nomi 动词」与「不为每个新厂商 API 字段名手填一条词表」之间，本次先保住零漏检，将边界调整留给独立任务。

## 特征测试清单

- `scripts/check-skill-tool-binding.node-test.mjs`（22/22 通过）
- `scripts/check-skill-tool-binding.realSchema.test.ts`（保护未声明工具技能里的虚构动词仍报红）
- `pnpm run check:skill-tool-binding`（全仓 137 个 `SKILL.md` 实扫通过）
