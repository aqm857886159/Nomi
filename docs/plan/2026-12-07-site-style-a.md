# 官网换风格 A「片场暗房」——设计卡（PR-1 风格系统 + 首页）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：官网风格 A + 首页重排（中英）   线/负责人：官网线（Claude）   类别：[其他]（静态官网，不碰 App；门岗算出流程档位：标准）
```

来源决定：D-1207-site-style-a（用户选 A 稿、授权协调自定直接上线）、D-1206-positioning-headline（中文主句与副句）、D-1206-site-sample-five（英文主句候选 A、价格只放一张表）。说法出处：宣传片事实卡 `nomi_growth/video/2026-12-06-film-facts.md`（仓外，§1 / §5 / §6 / §7 / §9）。本仓公开，卡里不写金额，金额只在 `scripts/marketing/prices.mjs`。

## ★0 先查别人

- Google Fonts 入门文档 https://developers.google.com/fonts/docs/getting_started · 已知要用哪些字时在请求里带 `text=`，文件可小到原来的一成；`display=swap` 让字体加载时先用本机字 · **确认了**：中文衬线只按页面标题算 `text=` 子集（`serifSubset`），与 Inter / JetBrains Mono 各一条非阻塞样式表。
- Chrome 团队「Improved font fallbacks」https://developer.chrome.com/blog/font-fallbacks · 用本机字加 `size-adjust` / `ascent-override` / `descent-override` 去贴近网络字的字宽和上下沿，换字时不跳行 · **改了**：第一次量出英文首页 CLS 从 0.0003 涨到 0.0068（宋体的拉丁字母比 Noto Serif SC 窄约 20%），于是给标题回退字加一张只管拉丁字母的 Georgia Bold 面，比例和上下沿在本机按 Noto Serif SC 量过。
- web.dev「Video performance」https://web.dev/learn/performance/video-performance · 海报图预载、视频 `preload="none"` 到要播才拉数据 · **确认了**：宣传片位海报就是首屏最大元素并预载；循环片只在文件存在时才出、`preload="none"`，减少动效档不自动播。
- APIMart 公开价格页（模型详情页的「当前价格 / 官方价」两列，2026-12-07 未登录取）· 它自己就把官方价和它的价并排 · **确认了**：价格表格式「官方价划线 → APIMart 价」；**改了**：只收事实卡 §9 里官方价被厂商原页核到的三家行，APIMart 自标但对不上厂商原页的行一行不放。
- 本仓旧坑 `docs/fixes/2026-12-06-homepage-resource-loading.root-cause.json` · 首屏字体同步加载、首屏外媒体抢带宽，LCP 曾到 6.7 秒 · **确认了**：沿用那次的「首屏只预载一张海报、字体非阻塞」不变式，换了海报和字体后合同同提交更新。
- 出口：不涉及：静态官网，没有新增、扩大或挪动挡创作者的保护；`check-site-pricing` 只拦仓库作者，本次把「全站不许写价」放宽为「价只有一个家」，出错时报文件名和金额。

## ★1 用户怎么用

- 当一个第一次听说 Nomi 的创作者点进官网时，我想 10 秒内知道它为什么值得下载，以便决定装不装。
- 步骤：①读首屏主句「不收订阅费的商业级 AI 视频画布」和副句 → ②看宣传片位（海报是片尾静帧；片子到了就是循环底片 + 播放键）→ ③往下 01 价格：同样模型、官方价划线、APIMart 价 → ④ 02 是你的：内置 APIMart / 中转站与自定义 API / 本地或云端 ComfyUI，开源 → ⑤ 03 好用：可交互画布演示（点选/拖动三镜节点看提示词、切换模型算预估花费胶囊，点生成引导「在 Nomi 中打开」）+ 完整画布真截图 → ⑥下载区三个平台的直接下载，社区文案对齐开源本地优先画布定位，页脚含教程入口。
- 不做什么：不点名竞品；不写「一定更便宜 / 按原价 / 失败不扣」等禁用说法；价格只写核得到的行；英文主句沿用候选 A，副句从中文直译不加新说法；不改 App、README、切版清单。
- 已知坑：宣传片文件还没到（协调后补），片位只能先显示海报；价格会漂（事实卡 §5），表上带核对日期；中文衬线字体首访要从 Google Fonts 拉。
- 真实任务：①手机 390 宽中文首访，第一屏看到主句和下载键；②英文浏览器打开 `/` 被送到 `/en/`，读到英文主句和价格表；③关掉 JavaScript 打开首页，海报、下载、GitHub 都还在。
- 指标（目标 → 信号 → 指标 → 量具）：
  - 首屏快：首屏最大元素出现时间 LCP，中文首页不比改前差 → Lighthouse 13.7.0 冷启移动端本机跑 3 次取中位（改前 3677 ms）。
  - 换字不跳：CLS ≤ 改前或 < 0.01 → 同一 Lighthouse 结果。
  - 三件事都在：首页按顺序有片位、价格表（≥3 行、官方价划线）、三种接法、画布截图、下载 → `tests/ux/marketing-home.static.mjs` 与 `tests/ux/marketing-home.visual.mjs`（1440 / 390 / 320 中英）。
  - 旧口号清零：marketing/ 下「模型按原价 / 按原价 / Models at their real price / no markup / 0 抽成」命中数 0 → 静态测试里的旧口号循环 + 本机 grep。
  - 搜索与分享：SEO 审计全绿 → `pnpm run test:seo`、`pnpm run seo:audit -- --base-url`。
  - 「10 秒读懂」本身：未验证：缺量具（没有真人首访记录，只能靠首屏顺序和文字长度推断）。
- ★1b 连带界面：分享卡（`og:image`，1200×630）同步换成 A 风格，主句直接读 `content.mjs`；features / models / prompts / skills / quickstart / docs 换了共用页头页脚和暗色变量，正文版式留给 PR-2；`check-site-pricing` 报错文案改为「官网价格只有一个家」。
- ★1c 老用户：网站没有用户数据。被外链引用的旧资源照常可用：`/assets/promo-0.22/` 的宣传片、静帧、JPEG 分享图都还在（README 还在用 0.22 片子和封面）；只删了两张已无任何页面引用的浅色封面 `cover-{zh,en}-light.webp`（全仓引用扫描为 0）。旧首页的锚点 `#top`、`#film`、`#price`、`#features`、`#open`、`#community` 在新首页上都还在（另加 `#download`）。

## ★2 谁说了算

- 官网上的价格 → 唯一主人 `scripts/marketing/prices.mjs`（`PRICE_ROWS`、`renderPriceTable`），新登记 `docs/engineering/concept-owners/site.price-table.json`；消费者只有 `template.mjs`（首页 01 段）、`check-site-pricing.mjs`、`tests/ux/marketing-home.static.mjs`。表外任何页面写价，`check-site-pricing` 照旧判红；表内金额必须来自 `PRICE_AMOUNTS`、日期必须是 `PRICE_CHECKED`、必须带 `PRICE_NOTES` 那句小字。
- 首页文案 → `scripts/marketing/content.mjs`（中英一处）；分享卡读同一份 `hero.titleLines`。
- 字体加载、海报预载 → `scripts/marketing/shell.mjs` `renderDocument`（全站同一个 `<head>`）；回退字面 → `scripts/marketing/styles.mjs` 基础样式。
- 宣传片文件在不在 → `template.mjs` 构建时看 `marketing/assets/video/` 下文件是否存在（测试可注入 `siteFileExists`），页面不在运行时去猜。
- 全部家：首页一处价格表（同一事实 1 处）；旧首页的「同一个模型，别多付几倍」对比条、六段宣传片分段、hero-meta 都删了，没有第二处说价格。

## ★3 源头无错与单源演进

- 价格只能经 `renderPriceTable` 出：表外金额门岗拦，表内金额与 `PRICE_ROWS` 对账；伪造的表（结构变了）不放行（`scripts/check-site-pricing.node-test.mjs` 4 条反例）。
- 片位：没有片子文件就不出播放键和 `<video>`，所以「点了播不出来」这条路造不出来；海报永远在。
- 旧决定：方案 §5.1「官网页面不写价格」→ 改为「价格只有一个家」（D-1206-site-sample-five 第 2 条），在概念登记里写明替换；旧样式（浅色变量、旧首页 hero / 分段 / 对比条 / logo 图）同 PR 删掉，不留两套。
- 复用：下载区沿用 `library/common.mjs` 的 `renderDownloadBand`（加 `id`），不另写一份。

## ★4 全状态

- 宣传片文件没到：只显示海报（片尾静帧），无播放键、无循环片，控制台无 404。
- 文件到了：循环片静音铺底，点播放键原地出声开播，播放键和循环片让开；减少动效 / 省流量时循环片不自动播。
- 不开 JavaScript：海报、下载链接、GitHub 链接都在；片子存在时播放键是普通链接直达 mp4。
- Google Fonts 拉不到：标题用本机宋体 / Georgia，正文用 PingFang / Arial，字宽按网络字缩放过，不跳行。
- 最长文字：英文副句、价格表最长行（GPT Image 2 · image output / per 1M tokens）在 320 宽不横向溢出（视觉测试 320 档）。
- 能力不可用：不适用：静态页，没有要模型或外部资源才能做的动作。

## ★7 性能

- 新增的用户操作：首屏海报显示、（片子到后）点播放。
- 最坏规模：手机冷启、4G 模拟（Lighthouse 默认移动端）。
- 预算：中文首页 LCP 不比改前（3677 ms）差，CLS < 0.01，TBT 0。
- 量具：`lighthouse@13.7.0` 冷启移动端，本机静态服务，改前 main（`cbc708c2c`）与改后各 3 次；数字见 PR 正文。

## ★9 验收与回滚

验收清单（动手前写定，实现线自验，验收线只核这份）：

1. `pnpm run build:site` 生成物与提交一致（CI `check:site` 的 `--check`）。
2. 首页中英：主句、副句、两个按钮、片位、01 / 02 / 03、下载、社区按顺序在；`tests/ux/marketing-home.static.mjs`。
3. 价格表 ≥3 行、官方价带删除线、带核对日期和「金额为预估」小字；表外写价判红；`scripts/check-site-pricing.node-test.mjs`。
4. 旧口号在 marketing/ 下 0 命中。
5. 片位两态：文件不在时只有海报；文件在时播放键与循环片出现、能播；`scripts/marketing/home-features-quickstart-resources.node-test.mjs`（注入 `siteFileExists`）+ 视觉测试（临时放入片子文件跑过一次）。
6. 1440 / 390 中英真截图，自己 Read 过；320 不横向溢出；`tests/ux/marketing-home.visual.mjs`。
7. Lighthouse：中文首页 LCP ≤ 改前，CLS < 0.01。
8. `pnpm run test:site`、`pnpm run test:seo`、`check:root-cause-contracts`、`check:concept-owners`、`check:boundary-owners` 绿。

反例 → 结果：

| 反例 | 应得结果 | 证据 |
|---|---|---|
| 在价格表外（比如 features 页）写同样的金额 | `check-site-pricing` 判红 | node test「表外同样的金额照旧判红」 |
| 表里日期改成旧日期 / 删掉小字 / 编一个金额 | 判红 | node test 三条 |
| 仿造 `data-price-table` 但结构不同的块 | 不被剥离，金额照旧判红 | node test「结构变了不放行」 |
| 片子文件不在却出播放键 | 静态测试与 node test 判红 | `siteFileExists: () => false` 用例 |
| 什么都不改（旧首页） | 首页静态测试判红 | 改前 main 的产物 + 新测试：`MARKETING HOME FAIL: Chinese headline is the approved one` |

回滚：revert 本 PR 的提交即回到旧首页（旧资源都还在，只删了两张无引用的浅色封面，revert 会一起恢复）。
