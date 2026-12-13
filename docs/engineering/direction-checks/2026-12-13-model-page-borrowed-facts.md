# 方向检查：模型页「借来的事实」没有唯一主人（#1885 第 3 轮）

**这一处的全图在哪**：表外。官网模型页生成器 `scripts/marketing/library/`：变体关系存了两份——`marketing/content/works/<slug>.json` 的 `sameModelAs`（7 个变体共用母模型作品墙）与 `marketing/content/benchmarks/*.json` 的 `rows[].aliases`（3 个变体沿用母模型名次）；消费方各自匹配：`benchmarks.mjs:114`、`model-charts.mjs:32/36/82/365/468/486`、`works.mjs:194/199`。

### 0. 一句话根因

「这条事实（名次、作品、对比对手）属于哪个模型」没有一个归属解析器；每个消费方自己 `slug === x || aliases.includes(x)`，于是借来的事实一律被说成「当前模型自己的」。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 第 1 轮验收：HappyWan 页对比表挑了自己的变体 HappyWan Prime | 对比挑选只按名次挑，不知道 Prime 与 HappyWan 是同一模型 | 归属未解析 |
| 第 2 轮验收：happywan-prime / nano-banana-3-ext / nano-banana-2-1-ext 首屏写「Higgsfield 总榜第 N」，榜上测的是母模型 | `formatHeroLede` 经 aliases 命中行后直接套当前页名 | 归属未解析 |
| 第 2 轮验收：happywan-prime、kling-3-0-turbo、imagen-4-fast 等 7 个变体页「大家用它做了什么」放的是母模型作品 | `works.mjs:199` 读 `sameModelAs` 的作品，标题仍写「它」 | 归属未解析 |
| 第 1 轮验收：两段脚本换行拼接抛 TypeError，X 嵌入永不加载 | 字符串拼接组装脚本 | 已在第 2 轮结构上消灭（extraScripts 数组，一段一个 script 元素），不在本类 |

### 2. 为什么这一类会一直出现

变体关系是数据里的两个字段、代码里的七处匹配；每加一种「从别的模型借事实」的展示（名次、作品、价格、对比），就新写一处匹配，而匹配结果只有「命中 / 没命中」，不带「借自谁」，渲染层拿不到该说的主语。少的是一层：归属解析的结果要带着 owner 一路传到文案。

铁律：⑩ 说的=摆的 —— 页面说的「它第 1 / 大家用它做了什么」必须等于数据里真正被测 / 被用的那个模型。最小证据：alias 页与 sameModelAs 页的文案点名 owner 的测试收据。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 再加 AA 榜或价格对比的展示时，变体页会把母模型数字说成自己的 | `git grep -n "aliases\|sameModelAs" scripts/marketing` 出现解析器以外的新匹配 |
| 两份关系数据会分叉：nano-banana-2-1-ext 有名次 alias 却没有 sameModelAs；kling-3-0-turbo 有 sameModelAs 却没有名次 alias | 同上命令 + 对比两份数据的变体集合 |

### 4. 靶子独立性检查

- 尺子（验收）由协调在真浏览器上核，不是实现线自己写的测试。
- 没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：官网模型页里「借自同一模型其他档位的事实」的归属与表述
归谁：我们唯一的主人（领域数据：Nomi 自己维护的模型档位关系），落在 `scripts/marketing/library/benchmarks.mjs:114` 一处解析器；通用库里没有这个概念
我们哪里绕开了它：`model-charts.mjs:32/36/82/365/468/486` 与 `works.mjs:194/199` 各自再匹配一遍，结果不带 owner

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 formatHeroLede 和作品墙标题各加一个「是 alias 就换主语」判断 | 小 | 会：下一种借来的展示再漏 | 两份关系继续分叉 | |
| 换一种做法 | 一个解析器 `resolveFactOwner(slug)` → `{ ownerSlug, ownerName, borrowed }`，关系只认 works 的 `sameModelAs` 一份（删 benchmarks 的 `aliases`，给 nano-banana-2-1-ext 补 `sameModelAs`）；名次、作品、对比、图的消费方只拿解析器结果，借来的事实文案一律点名 owner；删掉七处内联匹配 | 中（一轮内可完成） | 不会：新展示只能经解析器拿到带 owner 的事实 | 低：页面文案只在变体页变 | ✅ |
| 删掉 | 变体页不展示借来的名次和作品 | 小 | 不会 | 变体页大片空白，创作者少了参考 | |

### 7. 用户要权衡的核心

无需用户拍板：变体页照样有名次和作品，只是说清「这是母模型的」。

## 特征测试清单

- `scripts/marketing/library/models-pages.node-test.mjs`：非变体页（happywan、seedance-2-5、nano-banana-3）首屏与作品墙标题逐字锁住；变体页点名 owner 的新用例；旧案（退回改动）必须红。
