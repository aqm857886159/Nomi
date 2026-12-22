# 方向检查：官网说明小字与图文两栏对齐（2026-12-20）

**这一处的全图在哪**：表外。官网生成器 `scripts/marketing/*.mjs` 到 `marketing/**` 的单向生成，门岗入口 `scripts/check-site.mjs`。

### 0. 一句话根因

「说明性小字不影响简洁、图文两栏要对齐」只写在设计系统里，官网生成器既没有唯一出口也没有门岗，每个页面类型各写各的小字、各自拼两栏外壳，所以每次都回到原样。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 首页价格区左文右表高度差 107px | 两栏外壳 `split` 顶对齐、左右内容量不等 | 两栏外壳各页自写，无对齐量具 |
| 各页下方小字（`mp-hero-note`、`spec-note`、`ctaNote`、`sampleHint` 等） | 每页类型各写一份说明段落，无统一出口 | 小字无唯一出口、无基线 |
| 本次命中的「字体 / 静帧加载」「版本日期」概念 | 重新生成 213 个页面产物时被连带改动，不是这两处的逻辑缺陷 | 生成物连带，非同类 |

### 2. 为什么这一类会一直出现

规则（设计系统 §1.5.2 第 5 条）只有文字，没有「写了小字就红」的结构。落到铁律：⑫ 点了=以为的不适用，本类是页面文案与布局，不涉及意图、档案或点击。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 新页面类型再各自加一段小字 | `node scripts/check-site-notes.mjs`：任一生成页 `.note` 数超出 `note-baseline.json` 即红 |
| 新页面自拼两栏外壳导致左右不齐 | `node scripts/check-site-layout.mjs`：按计算布局识别两栏，1440 与 1024 宽中线差 > 8px 即红 |

### 4. 靶子独立性检查

量具是新写的（计算布局 + 中线），用旧首页形态（左栏长 107px）做反例确认变红，用现页面做正例确认不误伤，见 `scripts/check-site-layout.node-test.mjs`。没有评测掉分先例。

### 5. 这一整块归谁（P0）

这一整块：官网静态页的说明小字出口与图文两栏外壳
归谁：我们唯一的主人，小字 `scripts/marketing/note.mjs`（`note()`），两栏 `scripts/marketing/styles.mjs` 的 `.pair` 与 `.cols`；页面生成是领域内自写，通用的浏览器布局由 Playwright 计算样式量出（`scripts/check-site-layout.mjs`）
我们哪里绕开了它：本次之前各页类型自写段落与外壳，见 `scripts/marketing/features.mjs`、`template.mjs`、`library/model-detail-sections.mjs` 的旧写法，本 PR 同提交删除

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 逐页手删小字、手调间距 | 小 | 会，无量具 | 回弹 | 否 |
| 换一种做法 | 唯一出口 + 基线棘轮 + 计算布局门岗 | 一次性铺开 213 个产物 | 不会：写小字或错位两栏构建即红 | 门岗误报，已用反例 / 正例核对 | 是 |
| 删掉 | 只删不需要的说明，不加门岗 | 小 | 会 | 同上 | 否 |

### 7. 用户要权衡的核心

页面更简洁，代价是以后新增说明小字必须先证明「删了用户会做错事」。

## 特征测试清单

`scripts/check-site-layout.node-test.mjs`、`scripts/check-site-notes.node-test.mjs`、`scripts/check-site-pricing.node-test.mjs`、`tests/ux/marketing-*.static.mjs`。
