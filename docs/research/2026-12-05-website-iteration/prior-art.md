# 【伙伴 · W-site · G0】0.25 官网改版、模型测评页与 SEO/GEO 外部调研

> 调研日期：2026-12-05  
> 调研范围：Nomi 现有官网 / 教程站架构盘点（只读），AI 视频产品官网、开源本地优先软件官网、模型测评与目录页、FAQ / Schema.org 与 Astro SEO 工具链、GEO 实证研究与 `llms.txt` 规范。  
> 验证口径：文内标明 `HTTP 200` 的全部外部 URL 均于 2026-12-05 实测联通；开源项目 Stars / License / 最近提交时间均经 `gh api` 实查；本地网络 TLS 握手超时或返回 403 的站点已明确标出，未虚标为 200。

---

## 一、Nomi 官网与教程站现状盘点（基线事实）

在比对外部方案前，先确认仓库内现有真源（`package.json` 版本 `0.24.1`，`AGPL-3.0-only`）：

1. **双引擎并存、统一清单收敛**：
   - **主站与三库**：`scripts/build-marketing-site.mjs` + `scripts/marketing/*`（自研零前端框架的静态 HTML 生成器），数据源唯一来自 `scripts/site/export-site-data.mts` 导出的 `marketing/data/site-data.json`（含模型能力、技能、提示词与表情预设，**明确不含价格与测评数据**）。
   - **教程站（`/docs`、`/en/docs`）**：`marketing-docs/` 为独立子项目，使用 `astro@7.3.8` + `@astrojs/starlight@0.42.6`（`build.format: 'file'`、`trailingSlash: 'never'`、内置 Pagefind 站内搜索），由 `scripts/build-marketing-docs.mjs` 搬运进 `marketing/`。
   - **唯一页面清单与路由换算**：`scripts/marketing/pages.mjs`（`sitePages()`）与 `scripts/marketing/routes.mjs` 统一产出页面、`marketing/sitemap.xml`（含 `xhtml:link` 中英 `hreflang`）及 `marketing/robots.txt`（已显式放行 `Googlebot`、`Bingbot`、`GPTBot`、`OAI-SearchBot`、`ChatGPT-User`、`PerplexityBot`、`ClaudeBot`、`Google-Extended`）。
2. **结构化数据与 GEO 现状缺口**：
   - `scripts/marketing/metadata.mjs`（主站和 `marketing-docs/src/components/Head.astro` 共用）目前输出 `WebSite`、`Organization`、`WebPage` / `CollectionPage`、`SoftwareApplication`（`offers.price = "0"`）、`BreadcrumbList`；`ItemList` 仅用于 `/models` 与 `/skills`；`FAQPage` 仅用于 `/quickstart`（`scripts/marketing/template.mjs`）。
   - **缺失项**：全站尚无 `VideoObject`（首页宣传片 `nomi-0.22-film.mp4` 及未来「作品」与模型实测视频页均未标记）、无 `Dataset`（模型测评数据）、无 `/llms.txt`（2026-09-28 旧计划 `docs/plan/2026-09-28-site-libraries-seo.md` 与 `docs/seo/README.md` 曾显式排除）。
3. **单源与视觉/IA 缺口（对照 12-05 锁定拍板）**：
   - **视觉**：`scripts/marketing/styles.mjs` 采用纸色底 `#faf9f6` / `#ffffff` 搭 Nomi 蓝 `#2e6cb4` 点阵画布，首页首屏宣传片嵌在浅色窗口框内，缺少「暗剧场看视频 / 亮面读文字」的对比容器设计。
   - **导航与页脚**：`scripts/marketing/shell.mjs` 的 `NAV_ITEMS` 当前为 `功能 · 模型 · 提示词 · 技能 · 上手 · 社区`（缺失「作品」「价格」与教程入口）；页脚有 `Releases`（指向 GitHub Releases），尚无面向创作者的网站/产品 Changelog 入口。
   - **指南双轨**：上手说明分散在 `/quickstart`（`scripts/marketing/content.mjs`）、`docs/guide/*.md`（如 `mcpGuideUrl` 直链 GitHub）与 `marketing-docs/src/content/docs/docs/`（当前仅 5 页且未进主导航）。
   - **Prompt / Skill 数据未完全单源**：`export-site-data.mts` 虽从 `skills/*/SKILL.md` 与 `electron/promptLibrary/` 导出，但 `scripts/marketing/library/copy.mjs` 仍单独维护分组导语 `groupIntro`、合集名称 `collectionLabels` 等手工文案；模型介绍 `marketing/content/models/*.md` 亦与 App 内目录分离维护。

---

## 二、五大领域外部调研实证

### 1. 头部 AI 视频产品官网（色彩层次、暗/亮分区、导航 IA 与定价结构）

| 产品 | 验证地址与状态 | 观察到的导航 IA 与转化结构 | 视觉策略与结构化数据观察 |
|---|---|---|---|
| **可灵 AI (Kling AI)** | `https://klingai.com/`（HTTP 200）；`https://app.klingai.com/` → `https://klingai.com/app/`（HTTP 200） | 首屏聚焦视频展示与单个高对比 CTA（`立即体验`），将创作工作区与营销展示直接打通。 | 深色视频展示画布让成片高饱和高亮突出；HTML 已部署完整 JSON-LD 图谱：`Organization`、`WebSite`、`WebPage`、`SoftwareApplication`、`ItemList`、`BreadcrumbList`。 |
| **即梦 AI (Jimeng)** | `https://jimeng.jianying.com/`（HTTP 200） | 顶栏直接按创作能力与商业转化平铺：`文生图 · 视频生成 · 短剧工作室 · 智能画布 · 探索 · 价格 · 下载桌面端 · 开启即梦`。 | 把「**探索（作品社区）**」「**价格**」「**下载桌面端**」并列放进一级导航，新访客一秒看清「能看样片、能算价钱、能下客户端」；根 HTML 暂未输出 JSON-LD。 |
| **Higgsfield AI** | `https://higgsfield.ai/`（HTTP 200）；`https://higgsfield.ai/llms.txt`（HTTP 200） | 顶栏涵盖 `Explore · Image · Video · Audio · MCP · API · Cinema Studio`，并在 `Creator Hub` 下单设 `Changelog`（带 RSS）与 `Help Center`。 | 首页用深色视觉画廊承载视频样片，文档/帮助中心提供干净阅读流与 Markdown 副本；JSON-LD 含 `Organization`、`WebPage`、`WebSite`（带 `SearchAction`）、`SiteNavigationElement`、`ItemList`。 |
| **Runway / Luma / Fal（补充参考）** | `runwayml.com` → `308 runway.com`（本地 TLS 超时）；`lumalabs.ai/dream-machine`、`fal.ai`（本地 TLS 超时，经公开检索核对） | Runway 与 Luma 均以全暗剧场（charcoal/black）展示高动态生成样片，顶栏固定「Product / Tools · Pricing · Academy/Docs」；Fal 则以开发者模型目录为入口，每张模型卡直接标示按秒/按次单价与并发 API。 | 商业视频平台全部按「月度积分包」定价（如 Runway Standard $12–$15/月、Pro $28–$35/月；Luma Plus $30/月、Pro $90/月），积分换算不透明——这恰是 Nomi「成本在前、原价直连」最锋利的对照靶点。 |

**对 Nomi 的核心启发**：头部 AI 视频网站全部用**深色高对比容器承接视频播放**（视频本身色彩饱和、暗场细节多，浅色边框会稀释画面反差），且均把**「作品/探索」与「价格」放到顶栏一级入口**。同时，商业产品均采用模糊积分制，Nomi 若在首页与「价格」页把「商业月费换算单条视频成本 vs 供应商原价 API」做成直观对照，辨识度极高。

---

### 2. 开源 / 本地优先软件官网（BYOK、零注册与成本透明表达）

| 产品 | 验证地址与状态 | 开源仓库与活跃度（`gh api`） | 视觉分区、导航 IA 与「开源 + 本地 + 透明定价」做法 |
|---|---|---|---|
| **Zed** | `https://zed.dev/`、`https://zed.dev/pricing`、`https://zed.dev/llms.txt`（均 HTTP 200） | `zed-industries/zed` · **96,428 stars** · Apache-2.0（部分组件 GPL/AGPL）· 最近推送 `2026-12-05` | 顶栏极简：`Extensions · Docs · Pricing · Sign up`；页脚明确提供 `Releases` 与 `Download`。`/pricing` 把 **Personal（Free：本地编辑器 + 自带 API Key + 接 Claude Code 等外部 Agent）** 与可选托管 **Pro（$10/月）** 彻底切开，直接证明「自带 Key 与外部 Agent 免费用」是主流开发者的信任基石。 |
| **Ollama** | `https://ollama.com/`、`https://ollama.com/pricing`、`https://ollama.com/llms.txt`（均 HTTP 200） | `ollama/ollama` · **189,217 stars** · MIT · 最近推送 `2026-12-05` | **典型浅色阅读面**（`<body class="bg-white">`）配高对比黑白单色代码块；顶栏把 **`GitHub 189.2K`** 徽章与 `Download · Models · Docs · Pricing` 放同一排。用一条命令 + 清晰模型库确立「本地跑模型极简」心智。 |
| **Obsidian** | `https://obsidian.md/`、`https://obsidian.md/pricing`（均 HTTP 200） | 闭源免费个人版（未计入 OSS 星数） | `<body class="theme-dark">` 展示软件界面，页脚明确单列 **`Changelog`**；`/pricing` 用一句大白话打消顾虑：个人本地使用永久免费、数据存本地文件夹，只对可选云同步收费。 |
| **Jan** | `https://www.jan.ai/`（HTTP 200） | `janhq/jan` · **46,451 stars** · Apache-2.0 · 最近推送 `2026-11-23` | JSON-LD `Organization`；首屏直接把「Open-Source」「运行本地开源模型」「连接云端 BYOK 模型」写在同一句话里，无注册摩擦。 |
| **ComfyUI / Comfy** | `https://comfy.org/`、`https://comfy.org/llms.txt`（均 HTTP 200） | `Comfy-Org/ComfyUI` · **150,067 stars** · GPL-3.0 · 最近推送 `2026-12-05` | JSON-LD 同时使用 `SoftwareApplication` 与 `SoftwareSourceCode`。其 `llms.txt` 用极清晰的结构区分「本地免费桌面端 / 托管云 / MCP Server / CLI / BYOK Partner Nodes」，明确告诉 Agent 同一份工作流 JSON 跨端通用。 |
| **Excalidraw** | `https://excalidraw.com/`（HTTP 200） | `excalidraw/excalidraw` · **136,937 stars** · MIT · 最近推送 `2026-12-05` | 打开即画板、数据默认存浏览器/本地文件、零登录门槛，用产品本身兑现 local-first 承诺。 |

**对 Nomi 的核心启发**：
- **「成本在前」的表达模板**：学 Zed `/pricing` 与 Obsidian `/pricing` 的二元结构——不是只写「我们免费不收费」，而是明确把「软件本体免费开源（AGPL-3.0）+ 自带 Key 按供应商原价直付 + 本地文件夹零账号」和「商业订阅产品每月抽成/锁模型」并排摊开在桌面上。
- **暗/亮双轨不冲突**：Ollama 证明文档/模型索引页用亮白纸面可读性最高；Obsidian 与视频产品证明媒体/软件舞台用深色最出片。Nomi 保留现有暖纸色 `#faf9f6` 作为阅读基座，把首屏视频窗、`作品` 展厅与模型实测视频对比区做成深色剧场（Dark Theater）区块，既守住品牌识别，又解决视频观感与长文阅读的矛盾。

---

### 3. 模型测评 / 对比 / 目录页（高信号、可复现、防薄页做法）

| 平台 | 验证地址与状态 | 核心做法与结构化信号 | 对 Nomi 模型测评页的启示 |
|---|---|---|---|
| **Artificial Analysis** | `https://artificialanalysis.ai/`、`https://artificialanalysis.ai/models`、`https://artificialanalysis.ai/video/arena`（均 HTTP 200） | 首页与指标页直接输出 **`Dataset` JSON-LD**（含 `variableMeasured`、`measurementTechnique`、`creator`）；视频榜（`Video Arena`）提供盲测 Elo 排行、任务维度分类（人物表现/物理运动/文字/动画）、生成耗时与单次成本；页脚单设 **`Methodology`** 解释测评方法论。 | **去薄页的根本方法不是多写形容词，而是产出不可替代的第一手可复现度量**。哪怕 Nomi 只测 10–15 个主力视频模型，只要固定 3–5 组标准分镜 Prompt/首帧图，实测并公开「实际耗时（s）、供应商原价（$/条 与 ¥/条）、成片 MP4 样本、参数支持边界、测试日期」，就能形成高信息密度且可引用的原生测评页。 |
| **OpenRouter Models** | `https://openrouter.ai/models`、`https://openrouter.ai/llms.txt`（均 HTTP 200） | JSON-LD 完整覆盖 `Organization`、`WebSite`、`BreadcrumbList`、`CollectionPage`、`ItemList`。每个模型页聚合「多供应商路由选择 + 单价 + 上下文/规格上限 + 实时延迟与吞吐」。 | Nomi 已经做到了从 `builtInCatalog.ts` 自动聚合「同一模型在哪些供应商可用」与参数并集；下一步只需把**「实测单条参考花费（标注供应商与核对日）+ 实测耗时 + 样片对比」**接进现有模型页模板，而不另起一套平行模型列表。 |
| **Replicate Explore** | `https://replicate.com/explore`、`https://replicate.com/llms.txt`（均 HTTP 200） | 按任务意图分类，卡片直接展示运行示例图、硬件档位与预估单次运行成本，清晰标出输入输出契约。 | 提示词与模型对比必须「输入 Prompt + 参数 + 实际生成结果」同屏对照，禁止空洞形容词。 |
| **LMArena（参考）** | `https://lmarena.ai/` → `https://arena.ai/`（HTTP 403 反爬拦截） | 公开检索确认其核心机制为双盲 A/B 人类偏好投票与分类榜单（含 Video / Vision）。 | Nomi 作为桌面端无需自建众包盲测平台，但可在模型测评页写明「同一参考图 + 同一运镜 Prompt 横向并排播放」的受控对比条件。 |

---

### 4. FAQ、Schema.org 结构化数据与 Astro/Vite SEO 工具链

| 规范 / 工具 | 验证地址与状态 | 开源信息（`gh api`） | 关键技术结论（2025–2026 实况） |
|---|---|---|---|
| **Google FAQ Rich Results 政策更新** | `https://developers.google.com/search/docs/appearance/structured-data/faqpage` → 301/重定向至 `https://developers.google.com/search/updates#removing-faq-rich-result`（HTTP 200）；`https://schema.org/FAQPage`（HTTP 200） | 标准规范 | **关键纠偏**：Google 已正式下线 FAQ 富媒体摘要展示并撤下了 `faqpage` 搜索指南文档；但 `schema.org/FAQPage` 仍是有效语义词表，且对 LLM/GEO 抽取精确 Q&A 仍有帮助。**结论**：保留真实现有问答的 `FAQPage` JSON-LD（确保与页面可见 `<details>` 逐字一致），但**不要把 FAQ 富结果当成 Google 传统搜索流量增长预期**。 |
| **Google VideoObject 指南** | `https://developers.google.com/search/docs/appearance/structured-data/video`、`https://schema.org/VideoObject`（均 HTTP 200） | 标准规范 | **当前仍全面生效的富结果通道**。首页宣传片、「作品」页案例、模型测评样片应输出 `VideoObject`（必填/建议：`name`、`description`、`thumbnailUrl`、`uploadDate`、`contentUrl`、`duration`），首页宣传片还可加 `Clip` 标记与功能片段秒数对应（`content.mjs` 里已有 `start/end` 秒数！）。 |
| **Google SoftwareApplication 指南** | `https://developers.google.com/search/docs/appearance/structured-data/software-app`、`https://schema.org/SoftwareApplication`（均 HTTP 200） | 标准规范 | Nomi 已有良好实现，需在 `0.25` 补充 `releaseNotes` 指向 Changelog/Releases，确保版本与截图更新同步。 |
| **Google 垃圾内容与有益内容政策** | `https://developers.google.com/search/docs/essentials/spam-policies`、`https://developers.google.com/search/docs/fundamentals/creating-helpful-content`（均 HTTP 200） | 标准规范 | **Scaled Content Abuse（规模化内容滥用）** 明确打击「为排名批量生成无增量价值的模板页」。Nomi 现有的「效果提示词按类合并、开源合集不逐条拆页、模型未写介绍不上线」原则完全正确；模型测评页与 Prompt/Skill 页若扩写，必须靠**真实跑出来的视频/参数/实测价格**支撑，绝不批量套模板凑页数。 |
| **Astro Starlight & `@astrojs/sitemap`** | `https://starlight.astro.build/`、`https://docs.astro.build/en/guides/integrations-guide/sitemap/`（均 HTTP 200） | `withastro/starlight` (**9,708 stars**, MIT, `2026-12-04`)；`withastro/astro` (**64,527 stars**, MIT, `2026-12-04`) | Nomi 的 `marketing-docs/` 已用 Starlight `0.42.6` 并自写了 `Head.astro` 对接 `metadata.mjs`；`@astrojs/sitemap` 被刻意跳过，统一由主站 `build-marketing-sitemap.mjs` 产出一份全站 `sitemap.xml`（避免双 sitemap 漂移）。 |
| **`google/schema-dts` & `jonasmerlin/astro-seo`** | GitHub 仓库已核 | `google/schema-dts` (**1,269 stars**, Apache-2.0, `2026-11-01`)；`jonasmerlin/astro-seo` (**1,427 stars**, MIT, `2026-08-28`) | `schema-dts` 可作为开发期 TS 类型约束（只做类型校验或生成 Schema 约束），防止新加 `VideoObject`、`Dataset` 写错字段名；`astro-seo` 功能已被 Nomi 自写共享的 `metadata.mjs` + `Head.astro` 覆盖，无需额外引入导致双轨元信息。 |

---

### 5. GEO（Generative Engine Optimization）实证证据与 `llms.txt`

| 来源 | 验证地址与状态 | 开源/学术元数据 | 实证结论与对 W-site 的直接含义 |
|---|---|---|---|
| **Aggarwal et al. (KDD 2024) — *GEO: Generative Engine Optimization*** | `https://arxiv.org/abs/2311.09735`（HTTP 200） | KDD 2024 论文（GEO-bench + 真实生成式搜索引擎验证） | 实测不同内容策略对生成式引擎回答中来源可见度（Position-Adjusted Word Count / Subjective Impression）的提升幅度：<br>1. **Quotation Addition（引用权威原话）**：Word Count **+40.9%**，Impression **+28.0%**；<br>2. **Statistics Addition（补充精确统计与量化数据）**：Word Count **+30.6%**，Impression **+22.8%**；<br>3. **Cite Sources（显式标注一手出处链接）**：Word Count **+27.5%**，Impression **+13.5%**；<br>4. **Keyword Stuffing（关键词堆砌）**：Word Count **-8.3%**（**负收益**）。<br>**结论**：AI 搜索引擎（Perplexity / ChatGPT Search / Google AI Overviews）优先引用**带量化实测数字、清晰出处链接、结构化对比表**的一手页面。Nomi 若把「成本原价对比数」「模型实测耗时与单条花钱数」「每条 Skill/Prompt 原始仓库 commit 与许可证出处」写实写透，天然命中 GEO 排名前三的有效因子。 |
| **`llms.txt` 官方规范 & 行业实采现状** | `https://llmstxt.org/`（HTTP 200）；`https://llmstxt.org/llms.txt`（HTTP 200） | `AnswerDotAI/llms-txt` · **2,713 stars** · Apache-2.0 · `2026-12-03` | 规范要求在域名根目录提供 `/llms.txt`（H1 项目名 + `>` 一句话定位 + `##` 分类 Markdown 链接清单 + 一句话摘要），可选 `/llms-full.txt` 与单页 `.md` 镜像。<br>**实证采用与局限**：2026-12-05 实测 **Zed、Ollama、ComfyUI、OpenRouter、Replicate、Higgsfield** 全部已上线 `/llms.txt`（均返回 `HTTP 200` 纯 Markdown）；但需诚实认知：目前服务器日志分析与 Google 官方口径均表明 `llms.txt` **不是传统搜索排序信号**，主要服务于 **Coding Agents（Claude Code / Cursor / Codex）、MCP 工具链与开发者检索**——这恰恰是 Nomi 核心用户的工具环境。 |

---

## 三、G0 外部对比总表

| 对象 | URL | 解决什么问题 | 许可证 | Stars / 维护活跃度 | 结论 |
|---|---|---|---|---|---|
| **可灵 AI (Kling)** | `https://klingai.com/` | 视频生成产品主站与完整 JSON-LD 图谱 | 专有商业 | 持续活跃（线上） | **只学做法**：深色视频舞台 + `SoftwareApplication` / `ItemList` 图谱 |
| **即梦 AI (Jimeng)** | `https://jimeng.jianying.com/` | 一级导航同时承接「探索作品 / 价格 / 桌面端下载」 | 专有商业 | 持续活跃（线上） | **只学做法**：导航把作品与价格放进顶栏一排 |
| **Higgsfield AI** | `https://higgsfield.ai/` | 视频创意套件 + `Changelog` RSS + `llms.txt` + `.md` 帮助中心 | 专有商业 | 持续活跃（线上） | **只学做法**：`SearchAction` + `llms.txt` + 文档 Markdown  twin |
| **Zed** | `https://zed.dev/` | 本地开源客户端 + BYOK / 外部 Agent 免费分层定价 | Apache-2.0（部分 GPL/AGPL） | 96,428 stars · `2026-12-05` | **只学做法**：`/pricing` 切分「自带 Key 免费」与付费托管；`llms.txt` 结构 |
| **Ollama** | `https://ollama.com/` | 亮面技术阅读 + 模型库 + GitHub 徽章与命令行即用 | MIT | 189,217 stars · `2026-12-05` | **只学做法**：亮底高对比文档阅读 + 顶栏 `GitHub` 信号 + `llms.txt` |
| **Obsidian** | `https://obsidian.md/` | 本地文件夹数据主权 + 个人永久免费 + 页脚 `Changelog` | 闭源免费个人版 | 持续活跃（线上） | **只学做法**：文件夹即项目承诺 + 页脚直达 Changelog |
| **ComfyUI / Comfy** | `https://comfy.org/` | 开源桌面端 + MCP / CLI / BYOK 一体化叙事与 `llms.txt` | GPL-3.0 | 150,067 stars · `2026-12-05` | **只学做法**：`SoftwareApplication + SoftwareSourceCode` 双 Schema 与生态说明 |
| **Artificial Analysis** | `https://artificialanalysis.ai/video/arena` | 独立视频模型盲测 Elo + 耗时/成本量化与 `Dataset` Schema | 专有平台 | 持续活跃（线上） | **只学做法**：`Dataset` JSON-LD + 公开 Methodology + 耗时/单价/样片同屏 |
| **OpenRouter Models** | `https://openrouter.ai/models` | 多供应商模型路由对比与标准目录 Schema | 专有平台 | 持续活跃（线上） | **只学做法**：单模型多供应商路由/定价聚合视图 |
| **Astro Starlight** | `https://starlight.astro.build/` | 多语教程站框架、侧边栏、步骤组件与 Pagefind 搜索 | MIT | 9,708 stars · `2026-12-04` | **直接接入**（已接入 `marketing-docs/`，建议承接全部教程指南单源） |
| **`@astrojs/sitemap` / `astro-seo`** | `https://docs.astro.build/en/guides/integrations-guide/sitemap/` | Astro 站点地图与 SEO Head 组件 | MIT | 64,527 / 1,427 stars · `2026-12` / `2026-08` | **不用（只学做法）**：Nomi 已有全站单源 `build-marketing-sitemap.mjs` 与 `metadata.mjs` |
| **`google/schema-dts`** | `https://github.com/google/schema-dts` | Schema.org JSON-LD TypeScript 类型定义 | Apache-2.0 | 1,269 stars · `2026-11-01` | **改造后用**（仅 devDependencies 做类型核对，避免手写拼错字段） |
| **`llms.txt` 规范** | `https://llmstxt.org/` | 面向 LLM / Coding Agent 的网站 Markdown 索引标准 | Apache-2.0 | 2,713 stars · `2026-12-03` | **直接接入（按规范脚本生成）**：由现有 `sitePages()` 单源输出 `/llms.txt` |
| **GEO KDD 2024 论文** | `https://arxiv.org/abs/2311.09735` | 生成式引擎引用机制的实证量化研究 | 学术论文 | KDD 2024 基准 | **只学做法**：用实测量化数字 + 出处引用取代空泛宣传词 |

---

## 四、工具与架构四栏对照表（它提供 / 我们用了 / 我们另写了 / 我们拆散了）

| 工具 / 规范 | 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
|---|---|---|---|---|
| **Astro + `@astrojs/starlight`**（`marketing-docs/`） | 多语 MDX 教程路由、侧边栏、Steps/Aside、代码块复制、Pagefind 离线搜索、默认 `<head>` 与 sitemap 挂钩 | 全部核心文档渲染、多语路由（`/docs` & `/en/docs`）、Pagefind 搜索、Steps/Aside 与代码块复制 | `scripts/build-marketing-docs.mjs` 与 `scripts/marketing/docs-site.mjs`（构建胶水、去除 `.html`、产物同步、逻辑文件名门岗）、`Head.astro`（接入统一 `metadata.mjs`） | 拆散了「教程站指南」与「主站 `/quickstart` + `docs/guide/*.md`」——当前同一批上手/MCP 指南分散在三处，需在 G1/G2 收回单源 |
| **`@astrojs/sitemap` & `astro-seo`** | Astro 专属 sitemap 生成与 `<head>` Meta/OG 封装 | 未接入（保留自写全站单源） | `scripts/build-marketing-sitemap.mjs`（统一主站 + 三库 + 教程站全部 URL、`xhtml:link` hreflang、内容哈希驱动 `lastmod`）与 `scripts/marketing/metadata.mjs` | 未拆散（主站非 Astro，反过来让 `Head.astro` 复用 `metadata.mjs`，保证全站 Meta/JSON-LD 单源） |
| **Schema.org（`SoftwareApplication` / `FAQPage` / `VideoObject` / `Dataset`）** | 全套结构化数据实体与关联属性标准 | `WebSite`、`Organization`、`WebPage`、`CollectionPage`、`SoftwareApplication`、`BreadcrumbList`、`ItemList`、`/quickstart` 的 `FAQPage` | `scripts/marketing/metadata.mjs` + `scripts/check-site-schema.mjs` + `scripts/seo/seo-audit.mjs` 手写 JSON 结构与校验 | **缺口**：`VideoObject`（已有 `FEATURE_SHOTS` 起止秒数与宣传片却未标）、`Dataset`（模型测评缺）尚未接入；`FAQPage` 仅在 `/quickstart`，未同步模型/价格常见问答 |
| **`llms.txt` 规范（`llmstxt.org`）** | `/llms.txt` Markdown 索引、可选 `/llms-full.txt` 与页面 `.md` 镜像 | 暂无（仅在 `scripts/model-radar.ts` 解析别人家的 `llms.txt`） | 计划新增的生成器可复用 `scripts/marketing/pages.mjs`（`sitePages()`）与 `marketing/data/site-data.json` 直接输出 | 之前在 `docs/plan/2026-09-28-site-libraries-seo.md` 与 `docs/seo/README.md` 明文排除，本次需在仓库规则文档同 commit 替换口径 |
| **模型与提示词/技能数据导出（`export-site-data.mts`）** | Nomi 内部唯一真源（App 模型目录、技能目录、`promptSources.ts`） | `models` 能力并集、`skills/*/SKILL.md`、`PROMPT_SOURCES`、表情预设 | `scripts/marketing/library/copy.mjs` 手工维护一组 `groupIntro` / `collectionLabels`；`marketing/content/models/*.md` 手写介绍 | **拆散了**：Prompt/Skill 的分组展示导语/标签散落在 `copy.mjs`，指南散落在 `docs/guide/` 与 `marketing-docs/`，定价与实测数据完全空白 |

---

## 五、对 W-site G1 / G2 的落地建议（对齐 12-05 已锁定拍板）

以下建议全部在不推翻 Nomi 零客户端运行时、单源清单（`sitePages()` + `site-data.json`）的前提下落地：

1. **视觉与信息架构（「成本在前」+ 暗剧场 / 亮纸面 + Nav / Footer）**：
   - **视觉分区**：保留 `#faf9f6` 暖纸底与 `#1e1b17` 墨字用于长文、模型参数表、技能/提示词说明与 `/docs` 教程；将首页宣传片、新建的 **`/works`（「作品」页）**、以及模型测评页的并排视频播放器放进统一的 **Dark Theater 容器**（深炭底 `#151311` + 无干扰窄边框 + 帧/秒标注），既发挥视频画面质感，又不让整站沦为千篇一律的黑底 SaaS。
   - **成本在前**：首页首屏副标题与紧邻的第二屏直接落「商业按月订阅+积分黑盒 vs Nomi 开源免费+自带 Key 原价直付」的可核验对照（遵循 GEO *Statistics Addition*，给出具体计算口径，例如「按某公开供应商 API 原价测算 10 秒 1080p 单条成本」，标明供应商名与核对日期，不代替供应商实时报价）。
   - **顶栏与页脚 IA**：
     - 顶栏调整为：`作品` · `功能` · `模型` · `提示词` · `技能` · `价格` · `教程`（共 7 项或将 `提示词/技能`、或把 `社区` 沉到页脚/首屏，确保英文版宽度在 `styles.mjs` 860px 断点以上不换行挤爆）。
     - 新增 **`/works`（作品）**、**`/pricing`（价格）**，并将 **`/docs`（教程）** 正式纳入顶栏；页脚 `Releases` 升级或新增 **`/changelog`（更新日志）**，聚合 `0.22 → 0.25` 版本节奏与官网重要评测更新。
2. **「指南单源」收敛方案（消灭 `/quickstart` + `docs/guide/` + `marketing-docs/` 三轨分叉）**：
   - 以 `marketing-docs/src/content/docs/`（Astro Starlight）为所有「教程与使用指南」的**唯一内容宿主**；`docs/guide/*.md` 保留开发者/内部或 CLI/MCP 技术规格定位（或由构建校验交叉引用），`/quickstart` 保留核心 4 步着陆与下载引导后，不再另养长篇路由/卡点双份文案（由 `routes` 链接直指 `/docs/*` 对应页面），并修正 `content.mjs` 中 `mcpGuideUrl` 外链 GitHub 的做法，改为站内 `/docs/mcp/connect-clients`。
3. **「Prompt / Skill 数据单源」收敛方案**：
   - 把 `scripts/marketing/library/copy.mjs` 中目前手工写的 `groupIntro`、`collectionLabels`、`vendorNames` 等元数据字段，收回到对应真源（如技能/效果分组元数据表、App `promptSources.ts`、`vendor` 注册表），由 `scripts/site/export-site-data.mts` 一次性导出进 `marketing/data/site-data.json`。官网生成器只负责排版与通用 UI 固定词（按钮、面包屑），不再在 `scripts/marketing/` 里维护第二份分组/合集目录。
4. **「模型测评页」防薄页设计（参考 Artificial Analysis + GEO 实证）**：
   - **不另建第二套模型页**：直接在现有 `/models/<slug>`（和总览 `/models` 的测评横评区）扩展「**Nomi 实测基准**」模块，受控评测 3–5 个统一场景（如：人物动作一致性、复杂运镜、物理水花/光影、中文提示词理解）：
     - 公开 **Test Set & Methodology**（固定 Prompt、固定首帧图、固定参数、供应商渠道、测试日期）；
     - 并排播放真实生成的 `<video>`（标记 `VideoObject` Schema）；
     - 展示可验证指标：**端到端生成耗时（秒）**、**按该供应商当期公布单价折算的实付费用（USD/条）**、**成功率 / 常见失败模式**。
     - 输出 **`Dataset` JSON-LD**（参考 Artificial Analysis 首页做法）关联测试集与 `measurementTechnique`，满足 Google Useful Content 原创增量要求与 GEO *Statistics Addition / Cite Sources*。
5. **FAQ、Schema.org 与 `llms.txt`（GEO 组合拳）**：
   - **Schema 升级**：
     - 首页宣传片、`/works` 案例、模型实测视频统一输出 `VideoObject`（首页宣传片结合 `FEATURE_SHOTS` 已有秒数加 `Clip` 章节）；
     - 模型测评区输出 `Dataset`；
     - `/pricing`（价格页）与核心 `/models/<slug>` 若有真实可见的问答块（如「Nomi 自己收不收模型费？」「同一模型哪家 Key 最便宜？」），可附带 `FAQPage` JSON-LD 服务 AI 搜索与问答抽取，但门岗与文案不依赖已下线的 Google FAQ 富媒体摘要。
   - **上线 `/llms.txt`（及可选 `/llms-full.txt`）**：
     - 同步更新 `docs/seo/README.md` 中旧的排除描述（遵守 P1 单源更新），在 `build-marketing-sitemap.mjs`（或同级脚本）从 `sitePages()` + `site-data.json` 自动生成 `marketing/llms.txt`：顶部 `# Nomi` + `>` 本地优先/原价直连定位，按 `Docs` / `Pricing & Benchmark` / `Models` / `Skills` / `Prompts` 分类列出精简索引与一两句摘要；并在 `scripts/seo/seo-audit.mjs` 与 `check:site` 中加入 `llms.txt` 新鲜度与死链核查（对齐 `robots.txt` 已放行的 `GPTBot` / `ClaudeBot` / `PerplexityBot`）。
