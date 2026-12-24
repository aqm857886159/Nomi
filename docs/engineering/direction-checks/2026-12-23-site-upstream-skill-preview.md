# 方向检查：官网导出、预览署名与窄屏表格排版对第三方 `upstream-output` 技能包不一致

**这一处的全图在哪**：表外（`scripts/site/export-site-data.mts` → `scripts/marketing/library/skills-pages.mjs` → `scripts/marketing/library/styles.mjs` → `scripts/check-site-notes.mjs` / `scripts/check-site-orphan-lines.mjs`）。

### 0. 一句话根因

技能库元数据合同（`electron/shared/skillCuration.ts`）与官网模板（`scripts/marketing/library/skills-pages.mjs:126`）早已支持 `provenance: "upstream-output"`，但导出器（`scripts/site/export-site-data.mts:223`）、说明小字门岗（`scripts/check-site-notes.mjs`）和正文排版样式（`scripts/marketing/library/styles.mjs:67`）各自停留在「只有手绘插图或短英文路径」的旧假设上，导致新增带真实上游封面的第三方技能包一次撞红三道关。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `export-site-data.mts --check` 报 `public curated skills require a hand-drawn illustration` | `scripts/site/export-site-data.mts:223` 只放行 `illustration` / `local-output`，拒绝已获批准且带 `sourceUrl` 的 `upstream-output` 技能封面 | 导出契约与 Schema/模板分叉 |
| `check-site-notes` 报 10 处「说明小字 1 条，基线 0 条」 | `scripts/marketing/library/skills-pages.mjs:126` 用 `note()` 渲染 `upstream-output` 事实出处，而 `check-site-notes.mjs:40` 已把 `.attribution` 设为事实出处唯一出口 | 事实出处误走说明小字通道 |
| `check-site-orphan-lines` 报 4 处 `@390px` 横向溢出与 8 处表格短末行 | `scripts/marketing/library/styles.mjs:67` 的 `.prose code` 缺少 `overflow-wrap: anywhere`，长相对路径把窄屏表格撑出屏幕 | 共享排版层缺通用断行保护 |

### 2. 为什么这一类会一直出现

三份下游消费者（导出脚本、HTML 渲染器、CSS 样式表）各写了一份对「随仓技能包长得什么样」的隐式假设，只在首批内置技能上通过验证，没有在合同单源上约束 `upstream-output` 与长路径 Markdown 表格；每当批次引入新的第三方知识包，就会在官网构建阶段逐关暴露。

#### 三条体验铁律

- 不适用（⑩ ⑪ ⑫ 针对工作台生成意图、参数清单与交互点击）；本次为静态官网构建与门岗一致性修复，由 `pnpm run check:site`（36 项）和 `check-skills-format.mjs` 实测锁住。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 后续 W7 Batch 2A/3 再引入带 `upstream-output` 封面的第三方技能包，会在同一行 `export-site-data.mts:223` 再次报错 | `node --import tsx scripts/site/export-site-data.mts --check` |
| 任一新增技能包 `SKILL.md` 含长文件路径（如 `references/.../GUIDE.md`）时，390px 窄屏仍会横向溢出 | `pnpm run check:site` 中 `check-site-orphan-lines` |
| 若继续用 `note()` 输出图片出处，每加一个 `upstream-output` 技能就会新增 2 页撞红 `check-site-notes` 棘轮 | `node scripts/check-site-notes.mjs` |

### 4. 靶子独立性检查

- 门岗（`check-site-notes.mjs`、`check-site-orphan-lines.mjs`、`export-site-data.mts --check`）均为既有独立 CI 门岗，本次未改任何门岗判定逻辑或基线文件。
- 无「修对了反而掉分」：修复后 36 项 `check:site` 子项、7 项 `check-site-notes` 自测、7 项 `check-site-layout` 自测与 6 项 `check-site-no-lang-redirect` 自测全部通过。

### 5. 这一整块归谁（P0）

这一整块：随仓技能包到静态官网的导出、封面署名与移动端正文排版管线
归谁：`electron/shared/skillCuration.ts:31`（封面 `provenance` 单源 Schema）与 `scripts/site/export-site-data.mts:222`、`scripts/marketing/library/skills-pages.mjs:126`、`scripts/marketing/library/styles.mjs:67`
我们哪里绕开了它：原 `export-site-data.mts:223` 绕开 `skillCuration.ts:34` 已定义的 `upstream-output` 枚举；`skills-pages.mjs:126` 绕开 `check-site-notes.mjs:40` 的 `.attribution` 事实出处容器；`styles.mjs:67` 未与 `.prose pre`（第 68 行）对齐 `overflow-wrap: anywhere`

**成熟实现对照（必填）**　静态文档/站点生成器如 [Astro Starlight](https://github.com/withastro/starlight/blob/main/packages/starlight/style/markdown.css)（本仓 `marketing-docs` 已装 `@astrojs/starlight@0.42.6`）和 GitHub Markdown 样式统一在全局 `.prose` / `.sl-markdown-content` 基础规则里给行内代码与表格做溢出保护，并用 `<figure>` + `<figcaption>` 表达媒体署名，而非逐页维护基线。本次直接对齐同一套 CSS 断行属性与 `.attribution` 语义容器。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 逐包把 `upstream-output` 改为 `available-since: 0.25.1`、给基线加豁免、逐页改写表格文案 | 下个版本发版时仍会撞红 `export-site-data.mts:223` 与 `check-site-notes` | 会，发版与后续批次必复发 | 高 | 否 |
| 换一种做法 | 在唯一导出/渲染/样式主人收敛：`export-site-data.mts:222` 按 `skillCuration.ts` 放行带 `sourceUrl` 的 `upstream-output`；`skills-pages.mjs:126` 改用语义 `<figcaption class="attribution">`（对齐 `.mp-sources .attribution`）；`styles.mjs:67` 补 `overflow-wrap: anywhere`；同时修正 `director-beat-edit-kit/SKILL.md` 4 处窄格长词 | 改 2 份共享站点脚本、重生成 `marketing/` | 不会再因 `upstream-output` 署名或行内路径溢出报错；若未来引入新 `provenance` 枚举仍需同步导出校验 | 低 | 是 |
| 删掉 | 删除全部 5 张上游封面改为无图页面 | 丧失创作者技能库视觉辨识度，违背用户已拍板的上游 showcase 封面方案 | 不会，但体验倒退 | 中 | 否 |

### 7. 用户要权衡的核心

在共享导出/渲染/样式层一次对齐 `skillCuration.ts` 的 `upstream-output` 合同，既保住零付费真实上游封面与零基线放松，又消除后续批次的重复阻断。

## 特征测试清单（动结构前先锁住）

- `electron/skills/skillCuration.test.ts`（18/18）
- `electron/skills/builtinSkills.test.ts`（112/112）
- `electron/agentLane/laneSkillCatalogLocale.test.ts`（4/4）
- `pnpm run check:site`（36 项子检查含 `check-site-notes.node-test.mjs`、`check-site-orphan-lines.node-test.mjs`、`check-site-layout.node-test.mjs`、`check-site-no-lang-redirect.node-test.mjs`）
