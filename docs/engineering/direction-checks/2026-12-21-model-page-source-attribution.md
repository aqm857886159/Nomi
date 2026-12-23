# 方向检查：模型详情页出处行与说明小字棘轮的语义错配

**这一处的全图在哪**：表外（官网静态生成器 `scripts/marketing/library/` 与 `scripts/check-site-notes.mjs` 之间）。

### 0. 一句话根因

`scripts/marketing/library/model-detail-sections.mjs:500` 把模型页的「出处与核对日期」渲染成了说明小字 `note(...)`，与 `scripts/check-site-notes.mjs:96`「新登记的页面说明小字基线只能是 0」直接死锁，导致每新增一个模型页都会必红。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `8e08cbce8a` 引入 `check-site-notes` 棘轮门岗 | 门岗规定新页 `<p class="note">` 基线必须为 0，并把出处豁免放在 `.attribution`（`scripts/check-site-notes.mjs:40`） | 语义类与门岗契约错配 |
| `#1941` `seed-audio-1-5`（`run 50677344734`） | 新增 `/models/seed-audio-1-5.html` 与 `/en/models/seed-audio-1-5.html` 自动生成 1 条 `<p class="note">` 出处行，被 `check-site-notes` 拦下 | 语义类与门岗契约错配 |
| `92858d8557` / `dbd23bf0fe` / `891fc0438c` / `3ace255592` | 近 14 天连续在 `model-detail-sections.mjs` 与 `styles.mjs` 迭代模型页区块与说明文案，每次都碰到渲染壳层 | 热点修补 |

### 2. 为什么这一类会一直出现

「出处与核对日期」属于事实来源标注（与技能页 / 提示词页已用的 `.attribution` 完全同类），不是可删除的界面说明句。只要模板继续调用 `note()` 渲染出处，就必须为每个新模型页在 `note-baseline.json` 中破例上调基线，直接违背「只减不增」棘轮。

#### 三条体验铁律（类根因必须落到其中一条或明确不适用）

不适用（本问题位于官网静态生成器与发布门岗的语义契约层，不涉及桌面端草稿参数、模型档案入口覆盖或交互点击预期表）。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 以后每接入一个新模型，生成的中英详情页都会因出处行 1 > 0 在 `check:site · check-site-notes` 报红 | 新增任意模型并运行 `pnpm run build:site && node scripts/check-site-notes.mjs` |
| 每次有人为了过门岗去给新模型页登记 `note-baseline.json: 1`，都会被 `growthProblems`（`scripts/check-site-notes.mjs:96`）再次拦下 | 在 `note-baseline.json` 新增一条值为 `1` 的路径并运行 `node --test scripts/check-site-notes.node-test.mjs` |

### 4. 靶子独立性检查

- 尺子是 `scripts/check-site-notes.mjs`（独立门岗脚本，已明确写出 `.attribution` 用于 `事实：…出处与许可`）。
- 本次不是放松尺子：改动后 `scripts/marketing/note-baseline.json` 从 `126` 页严格收紧到 `110` 页（净删 16 条清零记录，其余模型页各减 1），`check-site-notes.mjs` 214 页零新增、零放宽。

### 5. 这一整块归谁（P0）

这一整块：官网静态页面的「事实出处标注」与「可删除说明小字」分流
归谁：仓库既有语义类名 `.attribution` 与门岗唯一主人 `scripts/check-site-notes.mjs:40`（`SMALL_TEXT_EXEMPT` 已登记 `.attribution` 为出处与许可容器；技能页与提示词页均使用 `scripts/marketing/library/common.mjs:171` 与 `scripts/marketing/library/prompts-pages.mjs:254`）
我们哪里绕开了它：`scripts/marketing/library/model-detail-sections.mjs:500` 在 `<div class="mp-sources">` 中绕开 `.attribution` 而调用了 `scripts/marketing/note.mjs` 的 `note()`。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `note-baseline.json` 给 `seed-audio-1-5` 加豁免或允许基线 1 | 破坏「新页基线只能是 0」棘轮 | 会：下个新模型页必再红 | 门岗形同虚设 | 否 |
| 换一种做法 | 改 `scripts/marketing/library/model-detail-sections.mjs:500` 用既有 `<p class="attribution">`，在 `scripts/marketing/library/styles.mjs` `.mp-sources .attribution` 保持像素级一致排版，并重算收紧 `scripts/marketing/note-baseline.json` | 一次重新生成全站 214 页 HTML 与收紧基线 | 不会：出处与说明小字彻底按语义分流，新模型页天然满足 `<p class="note">` 基线 0 | 低（全量 `check-site-notes` / `test:site` / `test:seo` 验证） | 是 |
| 删掉 | 删除模型详情页底部的 `mp-sources` 出处行 | 丢失模型能力与价格核对出处链接，用户无法核实来源 | 不会，但损害透明度与 SEO 可信度 | 高（违背事实可溯源原则） | 否 |

### 7. 用户要权衡的核心

模型页出处必须保留且不能占「说明小字」棘轮额度，改用门岗早已认可的 `.attribution` 一次分流是最干净的长期解。

## 特征测试清单（动结构前先锁住）

- `scripts/check-site-notes.node-test.mjs`（7/7 通过，含棘轮与新页基线=0 拦截）
- `scripts/check-site-notes.mjs`（真实 Chromium 1440 宽 214 页排版与基线核验通过）
- `pnpm run test:site && pnpm run test:seo`（36/36 SEO 与全部站点契约通过）
