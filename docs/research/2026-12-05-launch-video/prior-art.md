# 【伙伴 · L-launch · G0】0.25 发版宣传片与多比例物料外部调研

日期：2026-12-05 · 基线：`origin/main@e2588d6b4` · 性质：只调研不改码（不建 PR）· 服务对象：`L-launch` G1/G2（Nomi 0.25 发版宣传片与多比例物料方案）

> 说明：本报告全部外部链接均于 2026-12-05 经实测 HTTP 200 校验，视频时长、像素分辨率、开源仓库 Star / License 与社媒原帖文案均来自官方公开页面、YouTube / Bilibili 元数据接口及 X oEmbed 接口实测；未直接公布内部工程文件或未提供独立分镜文本的视频，其段落节拍已按官方章节标记、视频描述或公开资料如实标明 `[实测]` 与 `[依据官方描述/章节推断]`，绝不脑补未见画面。
>
> **状态衔接注（`2026-12-05` `#1586#issuecomment-7440857994`）**：用户已指出「成本在前」一句尚未体现与竞品的区分，该主定位当前**作废并暂停**，正在通过 V-map「替换测试」与竞品核查重推新定位。本 `L-launch · G0` 外部参考调研按指令先交并停关等审；待新定位拍板后，`G1/G2` 再按新定位重写宣传片主主张与文案。

---

## 0. 要回答的问题

1. 模型公司（Kimi、Anthropic Claude）、AI 视频产品（Runway、可灵 Kling、Pika、Luma）与口碑开源工具（Zed、Supabase、ComfyUI Desktop / Ghostty）在发版时，如何安排宣传片时长、前 5 秒钩子、真界面录屏与生成画面的比例？
2. 它们在多比例物料（16:9 / 9:16 / 1:1 / 4:5）、字体动效、声音设计、结尾 CTA 与配套发版帖文案上有哪些可复制套路与常见踩坑？
3. 结合 Nomi 0.25 现有产品边界（**本地优先 + AGPL-3.0 开源 + `spendConfirmGrant` 逐批确认 + 本地加密密钥 + 多供应商/ComfyUI + MCP 协作**；注：原「成本在前」对外主定位按 `#7440857994` 暂作废重推，待用户拍板新定位后再写进 G2），**我们借什么、避开什么**，以及涉及外部工具/标准时的接入裁决是什么？

---

## 1. 结论先行（核心规律一览）

1. **「30–70 秒快节奏首屏片 + 2–4 分钟真工作流长片」双轨已成为主流**：X 与产品首页依赖 30–60 秒零废话短片抓完播（Kimi K3 teaser `36s`、Anthropic Claude Ship `46s`、Claude Whiteboards `58s`、Runway Gen-4.5 `69s`、Pika 1.0 `54s`、Luma `33s`）；但开发/创作工具的真正转化靠 2–4 分钟「真界面无删减录屏」（Claude Code `234s`、Zed Agentic Editing `286s`、Zed 1.0 `132s`、Supabase GA `177s`）。
2. **最高信任感来自「产品自己做自己的片」+「真 UI 不套假壳」**：Kimi K3 让模型从 56 条原始素材自剪自己的 `36s` 预告片，直接引爆 323 万+ X 观看；Anthropic Claude Code 全程跑真实终端和 diff，零 3D 抽象球体。对 Nomi 而言，用 Nomi 自己的分镜、生成画布、时间轴做出的发版片，比任何空泛炫技都更有说服力。
3. **AI 视频竞品的盲区是「只炫 5 秒单镜、不露成本与工程链路」**：Runway / Luma / Kling 的发版片极擅长「高电影感生成画面 + 强 Foley 拟音」，但几乎不展示工作区成本控制、失败重试与多镜编排细节；Nomi 恰恰可以用「真桌面工作台 + 费用确认卡片 + 真样片成片」打穿这个盲区。
4. **开源工具与强产品力团队极度克制「多比例硬裁」**：实测绝大多数头部发版主片以 **16:9（1920×1080 或 1280×720）** 作为唯一或主母版，只在 B 站/Shorts/小红书等竖屏信息流补充 9:16 切片或 1:1/4:5 静图卡；绝不把 16:9 桌面端录屏硬缩进 9:16 导致字糊到看不清。

---

## 2. 四类 11 个已验证外部参考全量拆解

### 类别一：Kimi（月之暗面）

#### 参考 1：Kimi K3 — Launch Teaser & Open Weights（自剪辑预告片 + 极简 X 首发）
- **实测可点击链接（均 HTTP 200）**：
  - 官方 X 首发帖：[Kimi_Moonshot/status/2077521842080817296](https://x.com/Kimi_Moonshot/status/2077521842080817296)（2026-07-15）
  - 公开归档镜像与播放页：[WhatShips: Kimi K3 — launch teaser](https://whatships.com/videos/kimi-k3-teaser/)
  - 后续开源权重预告：[WhatShips: Kimi K3 — open weights, coming soon](https://whatships.com/videos/kimi-k3-open-weights/) · [X 原帖](https://x.com/Kimi_Moonshot/status/2077821890207547467)
  - 配套技术博客：[Kimi K3 Tech Blog: Open Frontier Intelligence](https://www.kimi.com/en/blog/kimi-k3)
- **精确时长**：主预告片 **0:36（36 秒）**；后续开源权重短预告 **0:15（15 秒）**（来自 WhatShips 实测元数据，主片在 X 上快照播放量 `3,233,345`，15 秒片 `1,118,904`）。
- **节拍结构（按秒拆解）** `[依据 kimi.com/en/blog/kimi-k3 技术报告披露的自剪辑流程 + WhatShips 归档视频时长 0:36 推断段落]`：
  - `00–05s`（Hook）：强视觉节奏开场，高频切镜抓注意力，不铺垫公司介绍。
  - `05–24s`（能力证明）：从 56 条原始素材中筛选出的高密度画面做运动匹配剪辑（motion-matched cuts）与帧级卡点（frame-accurate beat sync），配合技术图形与交互体验碎片展示。
  - `24–32s`（核心反转/叙事点）：揭示该片由 Kimi K3 自身通过「vision in the loop」多轮自检自剪完成（博客明确说明：常规资深剪辑师需 1–2 个工作日完成此类高密度短片）。
  - `32–36s`（CTA）：极简落版「Kimi K3」与开源/发布预告。
- **产品展示方式**：**生成/交互成果画面 + 自剪辑元叙事（Meta-Proof）**，不靠枯燥 PPT，用作品本身的剪辑完成度证明多模态与长程 Agent 能力。
- **字体与动效风格**：克制的高对比技术字体与干脆硬切（hard cut / match cut），无廉价发光特效。
- **音乐 / 音效 / 旁白**：无冗长真人旁白，强节拍电子配乐 + 帧级卡点剪辑驱动呼吸感。
- **结尾行动号召（CTA）**：极简品牌落版 + 次日（07-16 / 07-27）接力帖引导至 `kimi.com` 与开源权重。
- **画面比例版本**：实测归档流为 **16:9（1920×1080）**；未见官方单独发布 9:16 竖版母带。
- **配套社媒文案风格 & 发布渠道**：
  - X oEmbed 实测原帖文案极度反套路：**首发帖零正文**（仅视频 `pic.twitter.com/vZrE9vCrU4`），第二帖仅 3 个词 `Meet Kimi K3`，第三帖 `Kimi K3 (open weights, coming soon)`；把长论证留给官网 Tech Blog（`kimi.com/en/blog/kimi-k3`）与 arXiv 技术报告（`arxiv.org/html/2607.24653v2`）。
  - 渠道：X (`@Kimi_Moonshot`) 首发视频爆破 → 官网长文博客 → Reddit (`r/LocalLLaMA`) / YouTube / B 站开发者二次扩散。

#### 参考 2：Kimi K2.5 — Visual Agentic Intelligence（官网内嵌直出短片矩阵 + 开源仓）
- **实测可点击链接（均 HTTP 200）**：
  - 官方发版技术博客（含全部内嵌直链 MP4）：[Kimi K2.5 Tech Blog](https://www.kimi.com/en/blog/kimi-k2-5)
  - 开源模型权重仓：[Hugging Face: moonshotai/Kimi-K2.5](https://huggingface.co/moonshotai/Kimi-K2.5) · 代码参考仓：[GitHub: MoonshotAI/Kimi-K2](https://github.com/MoonshotAI/Kimi-K2)（`11,122` stars，License：`NOASSERTION`/自定义开源协议）
  - 实测官网直链官方短片（通过 Python 解析 MP4 `mvhd`/`tkhd` 原子盒获得精确时长与分辨率）：
    - `Kimi all in one_compressed.mp4`：**33.67 秒**，`2212×1080`（约 2.05:1 超宽屏展示）
    - `100k review_compressed.mp4`：**21.25 秒**，`1920×1080`（16:9）
    - `CleanShot 2026-01-26 at 19.54.05_compressed.mp4`：**20.42 秒**，`2934×1650`（16:9 macOS Retina 真录屏，文件名保留 CleanShot 原始录屏戳）
    - `swarm-100_compressed.mp4`：**12.42 秒**，`1308×720`（~16:9 Agent Swarm 演示）
    - `sota1_compressed.mp4`：**5.55 秒**，`1920×1080`（16:9 SOTA 指标/动效卡片）
  - B 站社区扩散实测样本：[BV1KPFPzTEnL](https://www.bilibili.com/video/BV1KPFPzTEnL/)（`142 秒`，`1920×1080`，UP 主拆解 K2.5 100-Agent Swarm 与降本数据）
- **节拍结构（以 `Kimi all in one_compressed.mp4` 33.67s + 博客分段结构为例）**：
  - `00–05s`：直接给出视觉输入（视频/界面）→ 生成代码或办公产物的结果对照。
  - `05–20s`：多能力快切演示（网站重建、PDF/Excel/Word/Slide 生成、100 个子 Agent 并发工具调用）。
  - `20–34s`：真实工作流收束与跑分对比短卡（`5.55s` 独立 SOTA 卡片嵌入正文）。
- **产品展示方式**：**真界面录屏（CleanShot macOS 实录，甚至保留真实高分屏 `2934×1650` 比例）+ 网页内循环短片**，拒绝抽象 CG。把「单个大视频」拆成 16 个 5–34 秒的轻量化模块，分别嵌在博客对应段落旁。
- **字体与动效风格**：极简无衬线英文标题 + 网页原生卡片排版，录屏几乎不做花哨包装，靠操作流畅度本身说话。
- **音乐 / 音效 / 旁白**：官网内嵌 MP4 以**无声自动播放短片**为主，零旁白依赖，适合静音浏览与信息流传播。
- **结尾行动号召（CTA）**：页首与文末固定双按钮「Try Kimi」+ Hugging Face 下载 weights。
- **画面比例版本**：主片 **16:9（1920×1080 / 2934×1650）** + 一条 **2.05:1 超宽屏（2212×1080）** 适配官网横幅；未见官方 9:16 版本。
- **配套社媒文案风格 & 发布渠道**：数据硬核 + 场景直给（「256k context / 100 sub-agents / up to 1,500 tool calls / 成本与性能比」）；渠道覆盖官网博客、Hugging Face、GitHub、X (`@Kimi_Moonshot`)，中文区由科技媒体与 B 站 UP 主二次演绎传播。

---

### 类别二：Anthropic Claude

#### 参考 3：Claude 3.7 Sonnet + Introducing Claude Code（双片协同发版范式）
- **实测可点击链接（均 HTTP 200）**：
  - 官方发版页：[Anthropic News: Claude 3.7 Sonnet and Claude Code](https://www.anthropic.com/news/claude-3-7-sonnet)（2025-02-24）
  - 模型概念短片：[Claude 3.7 Sonnet with extended thinking (YouTube)](https://www.youtube.com/watch?v=t3nnDXa81Hs)（频道：`Anthropic`）
  - 工具实战长片：[Introducing Claude Code (YouTube)](https://www.youtube.com/watch?v=AJpK3YTTKZ4)（频道：`Anthropic`）
- **精确时长**（YouTube 元数据实测）：
  - 模型短片 `t3nnDXa81Hs`：**40 秒**（1280×720）
  - Claude Code 演示长片 `AJpK3YTTKZ4`：**234 秒（3 分 54 秒）**（1280×720）
- **节拍结构（按秒拆解）**：
  - **40s 模型短片 (`t3nnDXa81Hs`)** `[依据官方发布页与视频描述实测]`：
    - `00–08s`（Hook）：一句定义「Claude 3.7 Sonnet — first hybrid reasoning model」。
    - `08–25s`（对比演示）：展示「One model, two ways to think」——即时回复 vs 可见的分步 Extended Thinking 切换。
    - `25–35s`（场景覆盖）：数学、物理、前端开发与编码场景切换。
    - `35–40s`（CTA）：引导至 `anthropic.com/news/claude-3-7-sonnet`。
  - **3:54 Claude Code 实操片 (`AJpK3YTTKZ4`)** `[依据官方描述的 5 步工程任务序列]`：
    - `00–25s`（问题与承诺）：以前需 45+ 分钟手工完成的任务，终端里一次委托即可完成。
    - `25–65s`（步骤 1：理解代码库）：真实终端跑 Claude Code 解释陌生 Next.js 项目结构。
    - `65–130s`（步骤 2：新增功能）：修改多文件并展示真实 diff。
    - `130–185s`（步骤 3：写测试并修构建报错）：真实跑测试与 build error 修复循环。
    - `185–234s`（收尾与 CTA）：总结改动并引导 `claude.com/product/claude-code`。
- **产品展示方式**：**高度克制的真 UI / 真终端录屏**。模型片有轻量 UI 切换演示，工具片则是纯正终端实操录屏，连等待和报错修复过程都真实保留。
- **字体与动效风格**：Anthropic 经典暖米色/深炭灰底色 + 衬线/无衬线混排（Copernicus / Styrene 风格体系），转场极度干净克制，几乎不用炫技粒子特效。
- **音乐 / 音效 / 旁白**：40s 短片偏轻量环境电子底乐 + 清晰文字节奏；3:54 工具片由 Anthropic 工程师真人平实旁白讲解，像同事结对编程演示而非广告配音。
- **结尾行动号召（CTA）**：明确产品页 URL + 开发者平台（API / Bedrock / Vertex AI）与清晰价格锚点（`$3/M input, $15/M output`）。
- **画面比例版本**：官方 YouTube 与博客内嵌均为 **16:9（1280×720）**，未见为同一条片硬裁 9:16。
- **配套社媒文案风格 & 发布渠道**：克制、精准、去夸张（「One model, two ways to think」「completed tasks in one pass that would normally take 45+ minutes」）；渠道为 Anthropic 官网 Newsroom、YouTube `@anthropic-ai`、X `@AnthropicAI`、开发者文档。

#### 参考 4：Claude 4 / Claude Code + GitHub Actions & Claude Ship / Whiteboards（高频功能短片矩阵）
- **实测可点击链接（均 HTTP 200）**：
  - Claude 4 官方发版页：[Introducing Claude 4](https://www.anthropic.com/news/claude-4)（2025-05-22）
  - 页内嵌入工作流短片：[Claude Code + GitHub Actions (YouTube)](https://www.youtube.com/watch?v=L_WFEgry87M)
  - 新一代高频产品短片（2026-11）：
    - [WhatShips: Claude Ship](https://whatships.com/videos/claude-ship/) · [X 原帖 @ClaudeDevs](https://x.com/ClaudeDevs/status/2124959436640858475)
    - [WhatShips: Claude — Whiteboards, Sheets and Data](https://whatships.com/videos/claude-whiteboards-sheets-data/) · [X 原帖 @claudeai](https://x.com/claudeai/status/2120206365759094857)
- **精确时长**（实测）：
  - `Claude Code + GitHub Actions`：**29 秒**（1280×720）
  - `Claude Ship`：**46 秒**（1720×1080 / 1280×720，X 观看量 `4,007,941`）
  - `Claude Whiteboards, Sheets and Data`：**58 秒**（1920×1080，X 观看量 `11,940,634`）
- **节拍结构（以 29s / 46s / 58s 典型「单场景极速演示片」为例）**：
  - `00–05s`（触发点）：直接在一个具体工作场景中触发动作（如在 GitHub PR 评论区 `@claude`、或打开一张白板）。
  - `05–35s`（流畅执行过程）：用加速但可辨识的 UI 动效展示输入→思考→工具调用→产物生成（PR 补全 loading/error 状态、白板转表格与图表）。
  - `35–58s`（结果确认与品牌收尾）：展示最终可交付状态，落回简洁品牌字标。
- **产品展示方式**：**Stylized UI Motion（高保真真实产品界面 + 局部镜头平滑推拉缩放）**，每一帧都能看到真实操作路径，但去掉了死等耗时。
- **字体与动效风格**：暖色调纸感背景 + 高可读 UI 局部放大（zoom-in focus）+ 丝滑缓动曲线，无多余边框装饰。
- **音乐 / 音效 / 旁白**：极简无旁白配乐（节奏明快的极简电子/原声节拍）+ 轻量 UI 交互音效，专为 X 信息流无声/低声刷屏设计。
- **结尾行动号召（CTA）**：短片结尾仅留品牌标识，链接与 Beta 说明放在随帖文案或 Blog 索引页。
- **画面比例版本**：实测 MP4 分别为 **16:9（1920×1080 / 1280×720）** 与 **~16:10（1720×1080）**；全系均优先横屏 1080p，以便同时清晰容纳编辑器/PR/白板双栏 UI。
- **配套社媒文案风格 & 发布渠道**：
  - X oEmbed 实测原话：
    - Claude Ship：`Introducing Claude Ship (beta): Claude can review your pull requests, work on fixes, and approve the ones your team's policy allows. The goal is to help you ship code as fast as you can write it.`
    - Claude Whiteboards：`Starting to roll out today: Claude Whiteboards, Claude Sheets and Claude Data. Think a plan through on a board, build a tracker in a sheet, and tell a story with your data.`
  - 特点：**两句话讲完「是什么 + 给用户省什么/做成什么」**，零感叹号堆砌；渠道覆盖 X (`@claudeai`, `@ClaudeDevs`)、YouTube、Anthropic Newsroom。

---

### 类别三：AI 视频产品

#### 参考 5：Runway Gen-4.5 Image to Video & Runway Workflows（世界级视觉叙事 + 工作流切片）
- **实测可点击链接（均 HTTP 200）**：
  - Gen-4.5 官方片：[Introducing Gen-4.5 Image to Video | Runway (YouTube)](https://www.youtube.com/watch?v=AwKSrJFvdps)（频道：`Runway`，2026-01-21）
  - 工作流短片：[WhatShips: Runway Workflows — compositing, alpha, HDR](https://whatships.com/videos/runway-workflows/) · [X 原帖 @runwayml](https://x.com/runwayml/status/2100993913389539483)（2026-09-18/21；注：`runwayml.com` 308 跳转 `runway.com` 在本网络环境 TLS 超时，故只列实测 200 链接）
- **精确时长**（实测）：
  - `Introducing Gen-4.5 Image to Video`：**69 秒（1 分 09 秒）**（1280×720，含 YouTube 官方时间轴章节！）
  - `Runway Workflows`：**33 秒**（1920×1080，X 观看量 `23,295`）
- **节拍结构（`AwKSrJFvdps` 69 秒官方实测章节）**：
  - `00.0s – 12.3s`：**The creative vision**（建立电影感氛围与核心命题，慢镜定调）。
  - `12.3s – 26.2s`：**Introducing Gen-4.5**（正式点题，展示从静态图到连贯物理动态的跃迁）。
  - `26.2s – 48.9s`：**Capabilities and features**（高频快切展示不同运镜、光影、多主体动态与物理真实感）。
  - `48.9s – 69.0s`：**Bringing stories to life**（情绪升华与完整故事片感镜头连缀，落回 `runwayml.com`）。
- **产品展示方式**：**主片几乎纯靠生成成片说话**（电影级 24fps 生成镜头混剪），而功能向短片（`Runway Workflows` 33s）则切回**真实节点/管线界面演示**（展示 Alpha 通道、HDR 转换、深度图在一步内完成）。
- **字体与动效风格**：极细无衬线电影片名排版（居中、低饱和度白字、大留白），把全部视觉带宽让给生成画面本身。
- **音乐 / 音效 / 旁白**：史诗感氛围电子/新古典配乐 + 极重度后期拟音 Foley（风声、金属摩擦、镜头切换低频重击），旁白极少且呈纪录片低沉克制质感。
- **结尾行动号召（CTA）**：黑底白字落版 `runwayml.com`，YouTube 描述区极其极简（仅 `runwayml.com` 一行）。
- **画面比例版本**：YouTube 与 X 主发版片为 **16:9（1920×1080 / 1280×720）**；Runway 在社交分发与工具特性上支持并展示 **9:16、1:1、4:3** 多比例生成画幅，但在主力发版片仍以横屏电影感为主。
- **配套社媒文案风格 & 发布渠道**：
  - X oEmbed 实测原话（Runway Workflows）：`New in Runway, Ruby now supports alpha channels. Convert your footage to HDR while keeping the alpha channel fully intact. All in a single step.`
  - 渠道：YouTube `@RunwayML`、X `@runwayml`、官网 Research Blog。

#### 参考 6：Kling 3.0（可灵 AI）— "Everyone a Director. It's Time." & B 站官号
- **实测可点击链接（均 HTTP 200）**：
  - 全球发版片：[Kling 3.0 Model: Everyone a Director. It's Time. (YouTube)](https://www.youtube.com/watch?v=XD_7FNPhZQY)（频道：`Kling AI`，2026-02-04）
  - B 站官方共创样片：[可灵AI B站官方：100秒带你体验AI动画的多种风格](https://www.bilibili.com/video/BV1PMtozpEdB/)（UP 主：`可灵AI`）
  - 2.0 发布会录像参考：[Kling AI 2.0 Global Launch (YouTube)](https://www.youtube.com/watch?v=Yqvh3M12T_M)（`5080 秒` / ~84 分钟完整发布会）
- **精确时长**（实测）：
  - `Kling 3.0 Model` 全球主片：**114 秒（1 分 54 秒）**（1280×720）
  - `可灵AI` B 站官号短片 `BV1PMtozpEdB`：**101 秒（1 分 41 秒）**（`1928×1080`）
- **节拍结构（`XD_7FNPhZQY` 114 秒，`[依据官方 YouTube 描述的四项核心卖点分段推断]`）**：
  - `00–15s`（概念宣言 Hook）：提出「Everyone a Director」，确立从「单镜抽卡」转向「多镜头导演叙事」的代际跃迁。
  - `15–45s`（一致性能力）：演示多镜头切换中角色外貌、服装与关键元素锁死一致（Superb Consistency）。
  - `45–75s`（多镜连拍 + 原生多语种对白）：展示 15 秒长片段、2–6 镜连续调度与英/中/日/韩/西多角色原生对白口型同步（Upgraded Native Audio）。
  - `75–100s`（4K 图像系列模式与写实高峰）：高潮段强画面连切。
  - `100–114s`（CTA 与权益）：引导体验 Kling AI Web，强调 Ultra 会员抢先权限。
- **产品展示方式**：**纯生成样片多镜头故事线 + 角色对比展示**，偏「片场成品秀」，基本不露后台参数面板与单次生成花费/耗时。
- **字体与动效风格**：高冲击力大片级大字标题卡（Bold Sans + 荧光绿/白高亮关键词，呼应描述区的 `🟢` 视觉锚点）。
- **音乐 / 音效 / 旁白**：强调**模型原生对白音效 + 戏剧化影视配乐**，让模型自己开口说话来证明「原生音画同步」。
- **结尾行动号召（CTA）**：明确商业化分级引导（`Ultra subscribers get exclusive early access — now live on Web - Kling AI`）。
- **画面比例版本**：实测 YouTube 为 **16:9（1280×720）**，B 站官号为 **16:9（1928×1080）**。
- **配套社媒文案风格 & 发布渠道**：功能清单体（Emoji 圆点分 4 条核心能力 + 明确上线入口 + Hashtag `#Kling3 #KlingAI`）；渠道覆盖 YouTube `@Kling_ai`、B 站官方号「可灵AI」、Web 官网与海外社媒。

#### 参考 7：Pika 1.0 — "Introducing Pika 1.0, An Idea-to-Video Platform"
- **实测可点击链接（HTTP 200）**：
  - 官方发版片：[Introducing Pika 1.0, An Idea-to-Video Platform (YouTube)](https://www.youtube.com/watch?v=6b10jGNNbXQ)（频道：`Pika Labs`，2023-11-28；另补充 2026 年新作参考：[WhatShips: Enact by Pika](https://whatships.com/videos/pika-enact/) `2:30`）
- **精确时长**（YouTube 元数据实测）：**54 秒**（1280×720）。
- **节拍结构（54 秒，`[依据官方发布说明与公开评测拆解]`）**：
  - `00–08s`（Hook）：跨风格快切（3D 动画、二次元、写实电影、奇幻）建立「Idea-to-Video」高活力调性。
  - `08–36s`（UI + 生成融合演示）：这是全行业最经典的「**把编辑框直接叠在成片上**」的演示——框选画面局部改衣服（Modify Region，如把西装改成宇航服）、拖拽画幅向外扩图（Expand Canvas）、一键切换画幅比例（16:9 / 9:16 等）。
  - `36–48s`（节奏高潮）：多风格高频变身混剪，音乐推向顶点。
  - `48–54s`（CTA）：落版 `pika.art`，明确告知开放 Web 与 Discord 排队体验。
- **产品展示方式**：**产品交互框（UI Overlay）与生成视频同屏共振**——不是先放录屏再放样片，而是直接在电影感画面上叠加选取框与提示词输入动效，让观众 1 秒看懂「用户怎么控制 AI」。
- **字体与动效风格**：年轻化、富有弹性的现代无衬线字体，强 UI 选区框线条动效与遮罩擦除转场。
- **音乐 / 音效 / 旁白**：零旁白！由合作音乐人（官方直接署名 `Video by @MatanCohenGrumi / Music from @StrayBeatz3`）提供强律动 Hip-Hop/电子节拍，画面切换严格踩鼓点。
- **结尾行动号召（CTA）**：`Sign up at pika.art` + 博客深读 + Discord 社区入口，并在描述区大方署名导演与音乐作者（极强的创作者社区好感）。
- **画面比例版本**：主片 **16:9（1280×720）**，片内通过画幅扩展动效视觉化呈现 **9:16 / 16:9** 等多比例能力。
- **配套社媒文案风格 & 发布渠道**：简洁有力、创作者友好（`Create and edit your videos with AI` + 署名致谢）；渠道覆盖 YouTube `@Pika_Labs`、X `@pika_labs`、Web (`pika.art`)、Discord。

#### 参考 8：Luma Dream Machine — "Next Generation AI Video"
- **实测可点击链接（HTTP 200）**：
  - 官方发版片：[Introducing Luma Dream Machine - Next Generation AI Video (YouTube)](https://www.youtube.com/watch?v=Zb3tffmBPRE)（频道：`Luma`，2024-06-12）
- **精确时长**（YouTube 元数据实测）：**33 秒**（1280×720）。
- **节拍结构（33 秒，`[依据官方发布描述与短片时长结构推断]`）**：
  - `00–05s`（强视觉 Hook）：直接丢出最具物理冲击力的连续运镜镜头（零 Logo 前摇）。
  - `05–27s`（Prompt + 样片快切）：纯粹高质感生成视频连切（展示 3D 空间一致性、人物运动与光影），辅以轻量提示词/标题引导。
  - `27–33s`（即时转化 CTA）：打出口号与「今天即可免费试用」直达链接。
- **产品展示方式**：**100% 纯生成画面极速展示**（完全隐藏后台 UI，靠「33 秒零废话 + 当天开放免费用」引爆病毒传播）。
- **字体与动效风格**：极简白色无衬线浮层文字，低干预感。
- **音乐 / 音效 / 旁白**：纯动感电子配乐 + 过渡音效，无旁白，全靠节奏感驱动 33 秒一次看完。
- **结尾行动号召（CTA）**：极强转化率句式：`It’s available to everyone today! Try for free here https://lumalabs.ai/dream-machine`（摘自上述 YouTube 200 视频官方描述）。
- **画面比例版本**：实测 YouTube 为 **16:9（1280×720）**。
- **配套社媒文案风格 & 发布渠道**：零门槛普惠语气（`available to everyone today / Try for free`）；渠道覆盖 YouTube `@lumalabsai`、X、产品直达落地页。

---

### 类别四：口碑开源工具

#### 参考 9：Zed Editor — "Zed is 1.0" & "Introducing Agentic Editing in Zed"
- **实测可点击链接（均 HTTP 200）**：
  - 开源仓库：[github.com/zed-industries/zed](https://github.com/zed-industries/zed)（**96,428 stars**；多协议开源：编辑器主体 GPL-3.0 + UI/库 Apache-2.0 等，GitHub API 标记 `NOASSERTION`）
  - 1.0 里程碑主片：[Zed is 1.0 (YouTube)](https://www.youtube.com/watch?v=c6Bns1T77HM)（频道：`Zed Industries`，2026-04-29）· 配套博客：[zed.dev/blog/zed-1-0](https://zed.dev/blog/zed-1-0)
  - AI Agentic 能力发版片：[Introducing Agentic Editing in Zed (YouTube)](https://www.youtube.com/watch?v=7PMXUruAIdQ)（2025-05-06）· 配套博客：[zed.dev/blog/fastest-ai-code-editor](https://zed.dev/blog/fastest-ai-code-editor)
- **精确时长**（YouTube 元数据实测）：
  - `Zed is 1.0`：**132 秒（2 分 12 秒）**（1280×720）
  - `Introducing Agentic Editing in Zed`：**286 秒（4 分 46 秒）**（1280×720）
- **节拍结构（以 `Zed is 1.0` 132 秒为例，`[依据官方视频描述与博客架构对比推断]`）**：
  - `00–15s`（叙事 Hook）：「We've shipped more than a thousand versions of Zed, but all of them began with zero. Today, that changes.」——先讲老架构天花板（Electron/Chromium 的局限），引出「像做游戏引擎一样用 Rust + GPUI 从零重写」。
  - `15–55s`（工艺与性能证明）：真实高帧率编辑器操作录屏，凸显零卡顿、跨 Mac/Windows/Linux 原生运行与 5 年 100 万行 Rust 积累。
  - `55–105s`（核心能力演示）：AI Agent 面板、多文件协作与工作流实操演示。
  - `105–132s`（诚实收尾与邀请 CTA）：「1.0 doesn't mean done, and it doesn't mean perfect... If you tried it a while back and bounced, this is our invitation to try again.」引导至 `zed.dev/download`。
- **产品展示方式**：**真软件高帧率界面录屏 + 工程哲学叙事**，不拿假动效糊弄开发者；在 AI 功能博客中明确把「AI 能力也和编辑器一起 GPL 开源」作为核心信任锚点，对比「套壳闭源分叉」。
- **字体与动效风格**：极简代码等宽字体（Monospace）+ 现代无衬线标题，色调冷峻克制（深灰/蓝调），镜头推进干净利落。
- **音乐 / 音效 / 旁白**：`1.0` 里程碑片配轻电子氛围音乐 + 克制旁白/机械键盘微弱触感；`Agentic Editing` 长片则是团队核心成员直接对着真实代码库做无滤镜功能走查。
- **结尾行动号召（CTA）**：极其真诚的「邀请老用户回来再试一次」+ `Get started with Zed today: https://zed.dev/download`。
- **画面比例版本**：全部主片与嵌入演示为 **16:9（1280×720）**。
- **配套社媒文案风格 & 发布渠道**：**坦诚反营销（Anti-hype）+ 开源架构自豪感**（公开承认 1.0 不代表完美、直面「曾经卡顿/缺功能劝退过你，欢迎再试」）；渠道为官网博客、YouTube `@zeddotdev`、X `@zeddotdev`、GitHub Releases / Phoronix 等技术媒体。

#### 参考 10：Supabase — "Supabase is now GA" & Launch Week 模式
- **实测可点击链接（均 HTTP 200）**：
  - 开源仓库：[github.com/supabase/supabase](https://github.com/supabase/supabase)（**115,874 stars**，License：`Apache-2.0`）
  - GA 里程碑宣传片：[Supabase is now GA (YouTube)](https://www.youtube.com/watch?v=bRtdk8D4X8w)（频道：`Supabase`，2024-04-15）
  - 配套公告与 Launch Week 专题：[supabase.com/blog/general-availability](https://supabase.com/blog/general-availability) · [supabase.com/launch-week](https://supabase.com/launch-week)
- **精确时长**（YouTube 元数据实测）：**177 秒（2 分 57 秒）**（1280×720）；另有 Launch Week 每日技术视频约 15–23 分钟（如 `OpPOaJI_Z28` `1128s`、`CGZr5tybW18` `1397s`）。
- **节拍结构（`bRtdk8D4X8w` 177 秒，`[依据官方视频描述与模块清单推断]`）**：
  - `00–20s`（里程碑 Hook + 社会证明）：宣布结束 4 年 Beta 正式 GA，直接亮出企业背书（1Password、PwC、Johnson & Johnson）。
  - `20–145s`（模块化快速巡礼）：把庞大产品矩阵切成 6 个清晰模块逐一展示——Database → Auth → Realtime → Edge Functions → Vector (`pg_vector`) → Studio 控制台，每段都给真实 UI 或代码片段。
  - `145–177s`（生态与 CTA）：收口至「Build in a weekend, scale to millions」，引导 Product Hunt 投票、官网注册与 Discord 社区。
- **产品展示方式**：**暗黑模式 UI 动效包装 + Studio 真实界面巡礼 + 开发者工作流片段**，把枯燥的数据库底座做出游戏/极客硬件发布会的爽感。
- **字体与动效风格**：极具辨识度的黑底 + 品牌霓虹绿（`#3ECF8E` 系）+ 复古科技/Synthwave 视觉元素与模块化卡片动画。
- **音乐 / 音效 / 旁白**：高能量独立电子 / Synthwave 节奏配乐，剪辑点卡重拍，避开传统企业软件的沉闷感。
- **结尾行动号召（CTA）**：多入口联动——博客长文 (`supabase.link/special-announcement`) + **Product Hunt 冲榜直链** + 推荐下一条教程视频 + Discord / GitHub / X 矩阵。
- **画面比例版本**：主片 **16:9（1280×720）**；X 与官网卡片同步产出横幅静图与模块化短片段。
- **配套社媒文案风格 & 发布渠道**：极度社区化与连载化（「Launch Week」五天连发，把一次大发版拆成 5 天每天一个话题，附带 Hackathon 与 `#SupaLaunchWeek` 标签）；渠道覆盖 YouTube `@Supabase`、Product Hunt、X、Discord、GitHub、Instagram。

#### 参考 11：ComfyUI Desktop 1.2 & Ghostty 1.0（桌面化转型叙事 & 极致克制开源长文）
- **实测可点击链接（均 HTTP 200）**：
  - ComfyUI 开源仓库：[github.com/Comfy-Org/ComfyUI](https://github.com/Comfy-Org/ComfyUI)（**150,067 stars**，License：`GPL-3.0`）
  - Comfy Desktop 1.2 发版长帖：[Comfy Desktop becomes your front door to everything ComfyUI](https://blog.comfy.org/p/comfy-desktop-becomes-your-front)（2026-11-23）
  - Ghostty 开源仓库：[github.com/ghostty-org/ghostty](https://github.com/ghostty-org/ghostty)（**64,897 stars**，License：`MIT`）
  - Ghostty 1.0 发版宣言：[Ghostty 1.0 is Coming – Mitchell Hashimoto](https://mitchellh.com/writing/ghostty-is-coming)（2024-10-22）
- **精确时长**：两篇官方发版页均**未公布独立剪辑宣传片**（Comfy Desktop 1.2 以图文功能矩阵+应用内界面展示为主；Ghostty 1.0 以创始人技术长文 + 公开演讲切片为主，社区测评片约 7–9 分钟，如 `la_aVaC8yP4` `436s`、`E4MoFw3nw9o` `551s`）。
- **节拍 / 叙事结构（核心可借鉴逻辑）**：
  - **Comfy Desktop 1.2**：「从启动器变成首页前门」——先讲以前装环境/跑 `.bat`/面对复杂节点图的门槛，再直接列出 6 个「不打开节点图也能一键跑」的即用应用（Remove Background、SDR to HDR、Product Ads 等），最后点明「本地 GPU 或 Comfy Cloud 任选」。
  - **Ghostty 1.0**：开篇即明牌「期望管理（what to expect on day one vs future）」与「三难打破（Fast + Feature-rich + Platform-native GUI）」，用一张对比表直接击穿竞品取舍。
- **产品展示方式**：**零虚头巴脑，直击用户真实使用摩擦**（如 Comfy 从复杂节点图退一步给成品入口，Ghostty 用能力对比表立住工程信誉）。
- **结尾行动号召（CTA）**：直接下载安装包 / 开源仓库 Star 与试用。
- **画面比例版本**：官网静图横幅（16:9 / 博客头图）；无强行短视频切割。
- **配套社媒文案风格 & 发布渠道**：务实、真诚、预期透明（绝不承诺做不到的事）；渠道为 Substack Newsletter (`blog.comfy.org`)、创始人个人博客 (`mitchellh.com`)、GitHub Releases、社区 YouTube/Reddit 自发评测。

---

## 3. 自媒体来源（TikHub 核对与公开 API 补充说明）

- **TikHub 说明**：本轮为只读 G0 调研，未在会话环境中配置 `TIKHUB_API_KEY` 运行 `scripts/research/tikhub-search.mjs`；但已严格按照实测原则，直接调用 **Bilibili 公开接口（`api.bilibili.com/x/web-interface/view`）**、**X 官方 `publish.twitter.com/oembed`** 与 **YouTube 页面原生 `ytInitialPlayerResponse`** 核验了可灵官号（`BV1PMtozpEdB`）、Kimi K2.5 社区传播（`BV1KPFPzTEnL`）以及 `@Kimi_Moonshot` / `@ClaudeDevs` / `@claudeai` / `@runwayml` / `@pika_labs` 的一手发布文案与视频参数，无任何未核验猜测。

| 平台 | 实测样本链接 | 发布者 | 实测参数 / 观察到的真实传播信号 |
|---|---|---|---|
| Bilibili 官号 | [BV1PMtozpEdB](https://www.bilibili.com/video/BV1PMtozpEdB/) | 可灵AI | `101s`，`1928×1080`；B 站 AI 视频观众对「多风格动画直出成品」互动最高，片尾常挂超创作者署名 |
| Bilibili 社区 | [BV1KPFPzTEnL](https://www.bilibili.com/video/BV1KPFPzTEnL/) | 算泥suani | `142s`，`1920×1080`；中文区对「开源 + 降本 21 倍 + 并发干活」标题钩子极其敏感 |
| X (官方 oEmbed) | [@Kimi_Moonshot/2077521842080817296](https://x.com/Kimi_Moonshot/status/2077521842080817296) | `@Kimi_Moonshot` | `36s` `1920×1080`，零正文纯视频首发，快照 `3,233,345` 次观看；强视觉/强反转钩子本身即文案 |
| X (官方 oEmbed) | [@claudeai/2120206365759094857](https://x.com/claudeai/status/2120206365759094857) | `@claudeai` | `58s` `1920×1080`，两句话讲完功能与收益，快照 `11,940,634` 次观看 |

---

## 4. 外部工具 / 标准接入裁决（结合 `docs/engineering/self-written.json` 与现有栈）

| 外部工具 / 做法 / 标准 | 证据等级（R5） | 接入裁决 | 依据（`self-written.json` 与仓库现况） |
|---|---|---|---|
| **Kimi K3「用自家工作台自产自剪预告片」** | `measured-product`（323 万+ X 观看，官网实证） | **只学做法（进 G2 首选创意方向）** | 宣传片制作属于市场交付物而非产品内新增代码模块；Nomi 的核心护城河本身就是 `electron/productionRun/`（按镜头花钱编排）、`src/workbench/generationCanvas/`、`src/workbench/timeline/` 与 `electron/export/`，用自家发版构建产出样片最能印证 `self-written.json` 定义的领域价值 |
| **Kimi K2.5「博客直嵌轻量化自动循环 MP4」** | `measured-product`（实测 5–34s MP4 无壳直放） | **采纳做法（供官网 W-site 联动）** | 在官网页面直接内嵌轻量化静音 MP4，不额外引入重型前端播放器组件，符合 P0「不增多余复杂度」 |
| **Anthropic「40–60s 主片 + 3–4min 真工作流长片」双轨制** | `measured-product`（40s + 234s 官方组合） | **采纳做法（定死 G2 交付结构）** | 60–90s 主片抓社交首页转化，后续可配 3min 真录屏留给 YouTube/B 站/Docs，两轨互补 |
| **Pika 1.0「真实画面 + UI 选区框/操作条同屏叠加」** | `measured-product`（54s 行业标杆片） | **只学做法** | 适合用来表达 Nomi「画布节点参数 / 费用确认弹窗 / 时间轴裁切」与生成成片之间的因果关系 |
| **Playwright 录屏 + `@ffmpeg-installer/ffmpeg` 多比例压制** | `open-source-code`（仓库已有依赖） | **沿用仓库现有工具链，不新增通用代码模块** | 仓库 `package.json` 已自带 `playwright@1.60.0` 与 `@ffmpeg-installer/ffmpeg@^1.1.0`；录制与剪辑属于临时交付脚本（不新增进 `src/`/`electron/`，不触碰 `self-written.json` 与 `framework-boundaries.json` 边界） |
| **Remotion / 外部 SaaS 视频模板平台** | `official-spec` | **暂不接入仓库（只参考动效节奏）** | 0.25 仅需产出 1 套发版片与多比例切版，不值得在主仓库引入 Remotion 全家桶与构建维护债；如 Mac 侧人工剪辑或临时包装，留仓外处理即可 |
| **多比例母版规格标准（16:9 主片 + 9:16 竖版 + 1:1/4:5 物料）** | `measured-product`（X / YouTube / B 站 / 小红书实测规格） | **采纳标准** | 按平台规范做独立构图重构（而非暴力裁剪），保证手机端竖屏字号与成本数字清晰可读 |

---

## 5. 「我们借什么、避开什么」（面向 Nomi 0.25 专属收口；最终对外定位词待用户重推拍板）

Nomi 0.25 当前具备的产品能力底盘是：**开源（AGPL-3.0）、本地优先（项目/提示词/加密密钥落本机）的 AI 视频创作工作台，具备生成前逐批 `spendConfirmGrant` 确认、可接自带 Key 或本地 ComfyUI、以及被 Claude Code / Cursor 通过 MCP 调度等特性**（原「成本在前」一句话定位按 `#7440857994` 已暂停作废，待 V-map 替换测试重推后再定 G2 对外口号）。基于以上 11 个外部样本的实证，G1/G2 方案在节奏与工程取舍上可先遵循以下原则：

### 一、我们借什么（直接写进 G2 剧本与物料规范）

1. **借 Kimi K3 的「用自己做自己」元叙事 + 极致短钩子**：
   - 把 Nomi 0.25 的真桌面工作台（文稿分镜 → 生成画布节点 → 费用确认卡 → 时间轴剪辑 → 导出 MP4）拍成「这支片/这组镜头就是用 Nomi 自己排出来的」。前 5 秒直接给**成片高光镜头 + 一瞬间拉回到 Nomi 真实画布/价格确认卡**，制造强反差记忆点。
2. **借 Anthropic 的「克制真界面 + 真工程操作感 + 两句话高密度文案」**：
   - 真界面全部录自 **0.25 发版构建**，不套假 3D 样机框；展示用户最关心但竞品不敢拍的瞬间——比如生成前弹窗清楚标出「预估费用与模型选择」，或者 Claude Code / Cursor 通过 MCP 往 Nomi 画布里排镜头。X 首发帖学 Anthropic / Kimi 的极简风格：**两句话讲完「本地开源 AI 视频工作台 + 花钱透明可控」**，不写感叹号水帖。
3. **借 Pika 1.0 的「UI 控件与成片同屏因果」+ Runway 的「分节节奏与拟音呼吸感」**：
   - 借鉴 Pika 把「改参数 / 选参考 / 确认花费」的真实 UI 局部放大叠在对应生成镜头旁边，让观众秒懂「为什么用 Nomi 而不是裸网页抽卡」；借鉴 Runway Gen-4.5（`69s` 分 4 段：愿景 → 核心突破 → 多能力快切 → 故事成片），把 Nomi 主片严格控制在 **60–90 秒**，配可商用的强节奏电子配乐 + 干净 UI/镜头拟音，不要干巴巴念说明书。
4. **借 Zed 1.0 & Comfy Desktop 的「开源真诚与诚实期望管理」**：
   - 在 GitHub Release 正文、发版长帖与片尾明确讲清：**AGPL-3.0 开源、项目与密钥留本机、费用显示明确标注「预估（以供应商后台实扣为准）」**。学 Zed 的「邀请曾因门槛劝退的创作者再试一次」的坦诚口吻，不吹「一键取代好莱坞」。
5. **借 Supabase GA 的「多渠道一鱼多吃发布清单」**：
   - 同一批 0.25 实录素材与样片，按渠道分工输出：16:9 主片投 YouTube / B 站 / X / 官网；30s 9:16 竖版重排构图（上下分屏：上成片、下局部放大 UI/成本卡）投 Shorts / 小红书；15s 1:1 方版做单卖点切片；配合 1:1 / 4:5 静图卡、GitHub Release 横幅，中英两版对等。

### 二、我们避开什么（G1/G2 绝对红线）

1. **避开「AI 视频大厂式纯抽卡炫技片」（Luma / Kling 纯成品堆砌）**：
   - 只放 30 秒精美 AI 视频片段会让观众以为 Nomi 又是一个卖算力点数的新生成网站，完全淹没「多模型工作台 + 本地时间轴 + 成本可控 + MCP」的差异化护城河。
2. **避开「暴力中心裁切把 16:9 桌面端硬塞进 9:16 竖屏」**：
   - Nomi 是高信息密度的桌面工作台。竖屏 30 秒版本必须做**局部特写放大或上下分栏重组**（例如上半屏 16:9 样片、下半屏特写费用确认条或节点连线），禁止整屏缩小导致文字变成像素点。
3. **避开「冗长功能报菜名 + 无重点 5 分钟大杂烩」**：
   - 60–90 秒主片绝不试图塞进全部设置项与次要入口；只讲死 3 个核心场景（成本透明确认、从分镜/画布到导出成片一条龙、本地/自带 Key/ComfyUI + MCP），细节留给文档与后续单独功能短片。
4. **避开「虚构实扣金额、使用竞品素材或假界面录屏」**：
   - 一切金额标注「预估」（严守 `check:i18n` 与诚实披露规范），全部成片与界面均由 Nomi 0.25 发版构建真实跑出，绝不借用 Runway / 可灵 / 即梦现成宣传样片充数。
