# 方向检查（RW）：官网首页语言入口（按浏览器语言自动跳转 → 可关的建议条）

**这一处的全图在哪**：表外（官网首页脚本 `scripts/marketing/client.mjs` 的 `homeOnly` 段、渲染 `scripts/marketing/shell.mjs`、文案 `scripts/marketing/content.mjs`）。

触发说明：`fix-churn` 把这次改动的 `client.mjs` / `styles.mjs` / `shell.mjs` 归进「官网页面的字体与宣传片静帧加载」概念，近 14 天已有 2 个 fix。这次要修的问题（中英首页被爬虫并成一页）与字体、静帧加载不是同一类，只是改了同样的文件。下面按模板如实写，并写明为什么不是沿原方向再打补丁。

### 0. 一句话根因

站点用「读浏览器语言就把页面换走」来做语言选择，而爬虫不是人：Googlebot 以英文渲染 `/` 时被带去 `/en/`，两个首页对爬虫是同一页；缺的是「语言入口只能是页面上的可见链接，不能是自动跳转」这一层，当时没有门岗盯构建产物里的跳转。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| Search Console：Google 选 `/` 为 `/en/` 的规范页并判重复 | `localeBootstrapJs()` 内联进首页 head，`navigator.languages` 为英文时 `location.replace('/en/')` | 按访客环境改变页面去向，爬虫看不到全部版本 |

### 2. 为什么这一类会一直出现

做中英切换时只验证了「人看到的结果」，没人问「爬虫看到什么」；又没有门岗扫构建产物。脚本是自由 JS，类型系统拦不住它，所以只能由事后扫描（见 §5、§6）守住。

#### 三条体验铁律

| 铁律 | 回答 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用：不涉及 Agent 意图 | — |
| ⑪ 能选到 | 不适用：不涉及模型参数清单 | — |
| ⑫ 点了=以为的 | 建议条的链接去对应首页、关闭后不再出现；已用真实浏览器点过 | `scripts/check-site-no-lang-redirect.node-test.mjs`、PR 正文里的行为结果 |

### 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 以后任何页面再加按语言的自动跳转，会再次把另一语言页吞掉 | `node scripts/check-site-no-lang-redirect.mjs`：旧形状红、新建议条绿 |
| 上线几周后 `/en/` 不再被判为 `/` 的重复页 | Search Console 网址检查，复查日 2027-01-20 |

### 4. 靶子独立性检查

- 尺子是新门岗，与被改的脚本同一条线写的；所以反例用的是 origin/main 上真实存在过的首页产物（不是自造样例），正例用的是现在构建出的 222 个页面。
- 没有「修对了反而掉分」的先例。真正的靶子是 Search Console，上线后才有数据，所以写成预测与复查日，不拿本地绿灯顶替。

### 5. 这一整块归谁（P0）

这一整块：官网多语言版本的入口与搜索引擎收录
归谁：Google 搜索中心「Managing multi-regional and multilingual sites」（<https://developers.google.com/search/docs/specialty/international/managing-multi-regional-sites>，2026-12-20 打开）：避免自动按用户语言重定向，改用可见的语言链接，并用 hreflang 或 sitemap 声明版本关系；我们这边唯一主人是 `scripts/marketing/shell.mjs` 的 `renderLocaleHint` 与 `scripts/marketing/client.mjs` 的 `homeOnly` 建议条逻辑。
我们哪里绕开了它：`scripts/marketing/client.mjs` 的 `localeBootstrapJs()`（已在本 PR 删除）与 `scripts/marketing/shell.mjs` 对它的内联调用。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 保留跳转，给爬虫特判 | 要识别爬虫，且是第 3 个特例分支 | 会，识别永远追不上 | 高 | 不选 |
| 换一种做法 | 删跳转，改为可关的建议条，并加扫描构建产物的门岗 | 英文浏览器访客多点一次；新增 1 个门岗 | 门岗只认 `navigator.language(s)` 触发的跳转，别的语言来源要靠评审；脚本是自由 JS，无法在类型上让它写不出来 | 低 | 推荐 |
| 删掉 | 只留顶栏 EN/中文 小字 | 英文浏览器访客找不到英文版 | 不会 | 对英文访客不友好 | 不选 |

### 7. 用户要权衡的核心

让英文浏览器访客多点一次，换来中英两个首页都能被 Google 单独收录；用户已于 2026-12-20 拍板「照你推荐改」。

## 特征测试清单（动结构前先锁住）

- `scripts/check-site-no-lang-redirect.node-test.mjs`（旧形状红、新建议条与下载跳转绿）
- `tests/ux/marketing-home.static.mjs`（建议条存在、默认隐藏、不跳转）
