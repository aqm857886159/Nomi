# 同行语言切换与「一问一页」答案页调查（查于 2026-12-19/20，用无头浏览器和 curl 只读访问公开页，没有登录）

| 同行 | 语言开关位置 | 支持语言 | 一问一页的帮助/答案页 |
|---|---|---|---|
| Runway | 页脚左侧一个写着「English」的按钮（aria-label「Change language」） | 页面 `hreflang` 列出：en、ja（`/ja`）、ko、fr、pt-BR（`/pt-br`）；`/ja` 访问 200 | 帮助中心 `https://help.runwayml.com/hc/en-us` 存在，但对 curl 和无头浏览器都返回 403/Cloudflare 验证，页面正文打不开，**确认不了**内容质量；但搜索 `site:help.runwayml.com` 返回了单篇文章 URL（Zendesk 文章页），例如 `https://help.runwayml.com/hc/en-us/articles/20821762056723`、`https://help.runwayml.com/hc/en-us/articles/37464713358099-Runway-Resources`，并按栏目分组（Getting Started、Troubleshooting、Account FAQ），搜索结果里有问句式标题（如「why is my generation stuck?」）。判断：**有单篇文章页，我只从搜索结果看到标题，没读到正文**。`https://runway.com/academy` 是 404，教程在 `https://academy.runwayml.com/`（200，教程和提示词指南，不是问答）。`https://runway.com/help` 404。 |
| Kling | 国际站 `https://kling.ai/` 页头右上角下拉，当前显示「English」。国内站 `https://klingai.com/` 只有中文（hreflang zh-CN） | 14 种：English、Español、Português、Deutsch、Français、日本語、한국어、Italiano、Русский、Bahasa Indonesia、ไทย、Tiếng Việt、Türkçe、Bahasa Melayu | `https://kling.ai/quickstart`（200）是「各型号使用指南」索引，子页如 `/quickstart/kling-4-model-user-guide`，是按型号的长指南，**不是一问一页**。`https://kling.ai/help` 重定向回首页，没有独立帮助中心。 |
| Krea | 查了 `https://www.krea.ai/` 首屏（应用壳，左侧栏），**没找到语言开关，确认不了在哪**（可能在登录后的设置里，我不登录） | 页面 `hreflang` 列出：en、es、pt-BR、ja、fr、de、ru、ko、it、tr、id（含 x-default），例如 `https://www.krea.ai/ja` | `https://www.krea.ai/docs`（200，有用户指南和开发者文档，带 `/docs/llms.txt`）、`https://www.krea.ai/blog`。`/faq`、`/help` 都是 404。**查了 docs、faq、help，没有一问一页的答案页。** |
| LibTV | `https://www.libtv.com/` 首屏是中文应用壳，1440 宽下**没看到语言开关**；脚本包里有字符串 `navLanguage: "语言"`，但我没找到它显示在哪，**确认不了**。`/en` 重定向回 `/`，页面没有 `hreflang` | 只见中文；没有证据支持其他语言 | `https://www.libtv.com/academy`（200，课程）。`/help` 404。站点地图有 597 条 `/detail/...`，是用户作品页，不是问答页。**查了 academy、help、sitemap，没有一问一页的答案页。** |

## 对 Nomi 的参考
- 语言开关：Runway 放页脚、Kling 放页头右上下拉；Nomi 现在页头的「中文 / English」文字链接加日语后是 3 个，样张放在页头上方一条细栏里，也可以改成 Kling 式下拉（语言继续增加到 6 种时更合适）。
- 一问一页：Runway 有帮助中心单篇文章页（见上，正文没读到）；Kling、Krea、LibTV 三家查了没有。所以「空位」只能说对这三家成立，Runway 是有的，样式可以参考它的 Zendesk 栏目分组。
- `hreflang`：Runway 和 Krea 都在每页声明了多语言 `hreflang`，Kling 国际站只声明 en 和 x-default。
- 上表以外我没有看登录后的界面，也没有看过 Runway 帮助中心正文。
