# 方向检查：官网模型能力表与价格按供应商分层真源

**这一处的全图在哪**：表外。模型跨供应商档案能力由 `scripts/site/export-site-data.mts` 投影并写入 `marketing/data/site-data.json`；官网模型首页、对比页、排行榜对比表与详情页价格表由 `scripts/marketing/library/models-pages.mjs`、`scripts/marketing/library/model-detail-sections.mjs`、`scripts/marketing/library/model-charts.mjs`、`scripts/marketing/library/compare-page.mjs`、`scripts/marketing/model-pricing.mjs` 渲染，并受 `scripts/check-site-pricing.mjs` 门岗约束。触发点为概念「官网模型能力表」近 14 天第 4 个 `fix` 提交。

### 0. 一句话根因

`export-site-data.mts` 只输出跨供应商合并后的单值 `facts.durationSeconds` 与 `facts.resolutions`，官网价格模块和能力展示组件直接消费这一合并上限，导致多供应商同一模型（如 `MiniMax-H3` 在 APIMart 限 15 秒、在秘塔 AI 支持 30 秒）把秘塔 AI 的 30 秒外溢进 APIMart 美元按秒价格表并混掉两套币种与能力档位。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| PR #1980 合并前 `minimax-h3.html` APIMart 价格表印出 `30 秒 / $1.71 / $2.74` | `MAX_DURATION_BY_SLUG` 与 `renderPriceAndCautionsSection` 读取跨供应商并集 `facts.durationSeconds.max`（`30`），套用 APIMart 每秒美元单价算到 30 秒 | 跨供应商合并上限被单一计价渠道误用 |
| 英文模型库页 `/en/models`、`/en/models/compare`、`/en/models/minimax-h3` 出现中文 `秘塔 AI` | `scripts/marketing/library/copy.mjs` 的 `english.vendorNames` 缺 `metaso` 映射，回落到目录中文供应商名 | 供应商多语言显示名映射遗漏 |
| 此前 `veo-3-1`、`gemini-omni-1-1-flash` 官网能力表修补 | 按供应商或离散 `options` 差异没有结构化分通道字段，只能在展示侧逐处打补丁 | 官网真源缺少分供应商事实投影 |

### 2. 为什么这一类会一直出现

「至少有一家能做到」适合表达模型的全集能力，但价格表、按渠道上限和分辨率列表天然绑定具体供应商。只要 `site-data.json` 不保留分供应商集合（`durationByVendor` / `resolutionsByVendor`），每次接一家能力窗口或计价币种不同的新供应商，就会把别的渠道的上限乘进默认 APIMart 美元表，并触发英文页漏中文名、能力卡混写等连环问题。

#### 三条体验铁律

| 铁律 | 归类与说明 |
|---|---|
| ⑩ 说的=摆的 | 适用：官网宣称的 APIMart 15 秒 `$0.86 / $1.37` 与秘塔 AI 30 秒点数价必须和各自真实通道严格对应，不能把秘塔 30 秒写成 APIMart 价格。 |
| ⑪ 能选到 | 适用：模型详情规格表与索引卡片须同时真实列出 APIMart 与秘塔 AI 各自支持的时长与清晰度。 |
| ⑫ 点了=以为的 | 不直接适用：官网为静态文档页，不直接触发桌面端付费下单。 |

### 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 后续若 PR3 或其他供应商为某模型开通更高上限，默认 APIMart 价格表仍会错乘新上限 | 运行 `node --test scripts/marketing/library/models-pages.node-test.mjs scripts/check-site-pricing.node-test.mjs` |
| 新增中文内置供应商未补全 `english.vendorNames` 时，英文官网页面仍会漏出中文供应商名 | 渲染英文页面后检查 `/[\u4e00-\u9fff]/` |

### 4. 靶子独立性检查

- 门岗来自独立脚本 `scripts/check-site-pricing.mjs` 与 `scripts/check-site-locales.mjs`，并补充了 `models-pages.node-test.mjs` 与 `check-site-pricing.node-test.mjs` 的正反例。
- 不存在修对反而掉分的情况。

### 5. 这一整块归谁（P0）

这一整块：官网模型能力投影、多供应商分通道展示与官网单源价格表渲染。
归谁：`scripts/site/export-site-data.mts:75`（唯一从内置目录与模型档案导出官网真源 `site-data.json`）、`scripts/marketing/model-pricing.mjs:180`（唯一计算模型详情价格表与允许金额集合）与 `scripts/check-site-pricing.mjs:116`（唯一价格块校验门岗）。
我们哪里绕开了它：此前 `scripts/site/export-site-data.mts:85` 只合并写入 `facts.durationSeconds`，`scripts/marketing/model-pricing.mjs:36` 直接取并集最大值，未向 `site-data.json` 保留 `durationByVendor` / `resolutionsByVendor` 并在价格层按供应商隔离 APIMart 美元表与 `marketing/content/prices/metaso.json` 秘塔点数表。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `models-pages.mjs` 里对 `minimax-h3` 特判硬写 15 秒 | 每次接新供应商继续特判，违规加特例分支 | 一定会复发 | 极易与 `site-data.json` 漂移 | 否 |
| 换一种做法 | 在 `export-site-data.mts` 仅当供应商存在差异时产出 `durationByVendor` / `resolutionsByVendor`，`model-pricing.mjs` 固定按 `apimart` 自身时长算美元表并新增 `marketing/content/prices/metaso.json` 与 `data-vendor-price-table="metaso"` 独立校验，展示层通过 `common.mjs` 统一读取分供应商事实 | 需同步更新 `site-data.json` 导出、价格校验与对比页等消费者，并补全 `copy.mjs` 英文供应商名 | 同一类源头消灭（按供应商分源且单向校验） | 需重跑全站构建与门岗确认未分裂模型零漂移 | 是 |
| 删掉 | 从官网隐藏 `metaso` 渠道或删掉 `minimax-h3` 价格表 | 创作者无法在官网看到秘塔 AI 30 秒与点数计价事实 | 逃避问题 | 官网信息失真 | 否 |

### 7. 用户要权衡的核心

以 `site-data.json` 分供应商能力字段和 `prices/metaso.json` 分供应商含日期价表为唯一真源，默认继续展示 APIMart 15 秒美元价与能力基准，同时在折叠价表、规格行和括注里诚实完整展示秘塔 AI 的 30 秒能力与点数规则。

## 特征测试清单

- `scripts/marketing/library/models-pages.node-test.mjs`（断言 `minimax-h3` 中英页默认 APIMart 表仅含 `15 秒`/`$0.86`/`$1.37`、不含 `30 秒`/`$1.71`/`$2.74`，秘塔折叠块含 `2026-12-15` 点数及 `2K` `—`，英文页出现 `Metaso AI` 且零中文漏出）
- `scripts/check-site-pricing.node-test.mjs`（断言 `minimax-h3` 正例通过，篡改秘塔金额、一位小数或日期判红）
- `electron/catalog/metaso.test.ts`（锁定 `marketing/content/prices/metaso.json` 与 `electron/catalog/metasoPricingData.ts` 同源一致）
