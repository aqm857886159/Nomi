# 官网问题清单（样张用）

- 基线：仓库 origin/main `c3d84fdb9f`（2026-12-19）。出处只写 origin/main 上存在的路径（逐条用 `git cat-file -e` 核过）。写 `scripts/marketing/*.mjs` 的，是官网内容的生成源（已合入），页面文案以它为准；能指到 `src/`、`skills/`、`electron/` 的都尽量指到。
- 联想词来源：`<本机路径>`（12-10，812 条）。每条原样词和来源标记都是脚本回 intent.md 逐字核过的，不是手抄。
- 排序依据：①搜索意图强弱（同簇联想词条数、是否疑问句、中英都有）；②Nomi 独有程度（别家讲不出来或讲不诚实的排前）；③答案能否不靠免责声明撑起来。
- **intent.md 里能诚实回答的题只挑出 20 道**，没凑到 30：剩下的要么 Nomi 没有这个能力，要么官网没有出处（见「不做」）。
- 每题的「一页一问」首段要求：40–60 字（英文 40–60 词）直接回答，带核对日期和出处。

## 结构化数据口径（已查 Google 官方文档，2026-12-19）
- FAQPage：Google 搜索中心文档页的更新记录写明 2026-06-15「Removing documentation for the FAQ rich result feature」，原句 "The FAQ rich result feature is no longer shown in Google Search results"（https://developers.google.com/search/docs/appearance/structured-data/faqpage ；页内另有 2026-05-08 的弃用提示）。
- QAPage：官方原句 "Users must be able to submit answers to the question."、"Don't use `QAPage` markup for content that has only one answer for a given question"、"Don't use `QAPage` markup for FAQ pages or pages where there are multiple questions per page."（https://developers.google.com/search/docs/appearance/structured-data/qapage）。我们的页面只有官方一个答案、用户不能提交答案，**不能用 QAPage**。
- 结论：问题页**不输出 FAQPage 也不输出 QAPage**，改用 TechArticle（与现有模型页一致）+ BreadcrumbList，带 `datePublished`/`dateModified`，可见的「核对日期」和「出处」写在正文里。现有站点的首页、快速上手、模型页还在输出 FAQPage（`marketing/en/quickstart.html` 等），Google 已不展示富结果，建议另起一单评估是否同步去掉；Bing 或 AI 检索对它的态度我没查到，不下结论。
- 局限：上面两页是我用网页抓取工具读到的，抓取工具有摘要环节，引文请验收线再点开原页核一次。

## 问题清单（20 题，按排序）

### 1. 怎么让 AI 视频里的同一个角色保持一致？
- 英文措辞：How do I keep the same character consistent across AI video shots?
- 原样联想词：`how to maintain character consistency in ai video`（G-en）；`ai视频怎么控制人物一致性`（百度）；`短剧ai角色一致性怎么保持`（百度）
- 一句话答案要点：开拍前在分镜表「跨镜头要一致的」区域生成并锁定角色/场景/道具参考卡，后续镜头用 @ 引用；一致性受所选模型能力限制，不承诺零漂移。
- Nomi 出处（origin/main）：`src/workbench/creation/storyboard/anchorZone/StoryboardAnchorZone.tsx`、`src/i18n/locales/storyboardEditor.ts`、`skills/director-consistency/SKILL.md`、`scripts/marketing/faq-page.mjs`
- 建议路径：`/answers/ai-video-character-consistency`（英文 `/en/answers/ai-video-character-consistency`）

### 2. 剧本怎么生成 AI 视频？从文稿到 MP4 的完整步骤是什么？
- 英文措辞：How do I turn a script into an AI video, step by step?
- 原样联想词：`剧本怎么生成ai视频`（百度）；`script to storyboard ai`（G-en）；`ai视频制作流程`（G-zh）
- 一句话答案要点：左侧文稿区写剧本或让 Nomi 拆成分镜表；锁定定妆卡；在画布/列表视图生成多版本并挑选；送入多轨时间轴，导出 MP4 到项目 exports/。
- Nomi 出处（origin/main）：`scripts/marketing/faq-page.mjs`、`scripts/marketing/features.mjs`
- 建议路径：`/answers/script-to-ai-video`（英文 `/en/answers/script-to-ai-video`）

### 3. AI 视频生成前能不能知道一镜要花多少钱？
- 英文措辞：Can I see what a shot will cost before I generate it?
- 原样联想词：`ai video cost calculator`（G-en）；`ai短剧制作成本`（G-zh）；`ai短剧制作要钱吗`（百度）
- 一句话答案要点：画布发送键旁的计费胶囊按当前模型、清晰度、时长做单次预估（APIMart 公开价口径，属预估）；Nomi 不加价、不经手资金，实际扣费以你接入的渠道为准。
- Nomi 出处（origin/main）：`src/workbench/generationCanvas/spend/SendCostAmount.tsx`、`scripts/marketing/faq-page.mjs`、`scripts/marketing/calculator-page.mjs`
- 建议路径：`/answers/ai-video-cost-before-generating`（英文 `/en/answers/ai-video-cost-before-generating`）

### 4. 小说怎么转成分镜脚本？
- 英文措辞：How do I turn a novel into a storyboard?
- 原样联想词：`小说转分镜脚本`（百度）；`小说推文视频怎么制作`（百度）；`小说分镜怎么和ai说`（百度）
- 一句话答案要点：内置「小说消化」技能把原著按结构方法拆解（结构、场景、对白范例）；「分镜规划」技能把故事规划成分镜方案存进当前文档供审阅，不出报价卡、不花额度；分镜表一行一镜，可逐行改。
- Nomi 出处（origin/main）：`skills/writer-novel-digester/SKILL.md`、`skills/workbench-storyboard-planner/SKILL.md`、`src/i18n/locales/storyboardEditor.ts`
- 建议路径：`/answers/novel-to-storyboard`（英文 `/en/answers/novel-to-storyboard`）

### 5. 什么是首尾帧生成视频？在 Nomi 里怎么用？
- 英文措辞：What is first-frame / last-frame video generation and how do I use it in Nomi?
- 原样联想词：`首尾帧生成视频是什么意思`（百度）；`首尾帧ai视频生成`（百度）；`ai storyboard image to video`（G-en）
- 一句话答案要点：每一镜可单独选文生视频、首帧或参考模式；跨镜承接时把上一镜产物接成下一镜的首帧。能否用尾帧取决于所选模型是否支持。
- Nomi 出处（origin/main）：`scripts/marketing/features.mjs`、`skills/director-consistency/SKILL.md`
- 建议路径：`/answers/first-last-frame-video`（英文 `/en/answers/first-last-frame-video`）
- 注意：「尾帧」是否支持随模型而定，页面必须按模型页写，不泛承诺。

### 6. AI 分镜脚本怎么写？分镜提示词怎么写？
- 英文措辞：How do I write an AI storyboard and shot prompts?
- 原样联想词：`ai分镜脚本怎么写`（百度）；`AI分镜提示词怎么写`（百度）；`ai分镜是什么意思`（百度）
- 一句话答案要点：分镜表一镜一行，同屏写提示词、首帧、模型、画幅和时长；「分镜规划」技能与导演技能给方法，提示词库给可复制范例。
- Nomi 出处（origin/main）：`skills/workbench-storyboard-planner/SKILL.md`、`scripts/marketing/features.mjs`
- 建议路径：`/answers/how-to-write-ai-storyboard`（英文 `/en/answers/how-to-write-ai-storyboard`）

### 7. 无限画布 AI 视频是什么？和普通视频工具有什么不同？
- 英文措辞：What is an infinite-canvas, node-based AI video tool?
- 原样联想词：`ai画布是什么`（百度）；`node based ai video generator`（G-en）；`无限画布AI`（百度）
- 一句话答案要点：镜头是画布上的节点，保留每次生成的历史版本，可并排对比、从任意一版派生下游节点；同一份镜头数据也能切到列表视图总览。
- Nomi 出处（origin/main）：`scripts/marketing/features.mjs`、`scripts/marketing/faq-page.mjs`
- 建议路径：`/answers/what-is-ai-video-canvas`（英文 `/en/answers/what-is-ai-video-canvas`）

### 8. 有开源、能本地用的 AI 视频制作软件吗？
- 英文措辞：Is there an open-source desktop AI video maker?
- 原样联想词：`开源的AI视频生成工具推荐`（百度）；`open source ai video editor`（G-en）；`ai video editor desktop app`（G-en）
- 一句话答案要点：Nomi 是 AGPL-3.0 开源桌面软件（macOS、Windows），项目是本机普通文件夹；生成云端模型时仍需联网，并非纯离线。
- Nomi 出处（origin/main）：`LICENSE`、`scripts/marketing/faq-page.mjs`
- 建议路径：`/answers/open-source-ai-video-desktop`（英文 `/en/answers/open-source-ai-video-desktop`）

### 9. 能让 Claude Code / Codex 通过 MCP 驱动 AI 视频生成吗？
- 英文措辞：Can Claude Code or Codex drive video generation through MCP?
- 原样联想词：`mcp video generation`（G-en）；`mcp server for video generation`（G-en）；`mcp video gen`（G-en）
- 一句话答案要点：软件内开启 MCP 服务后，外部助手可读画布、写分镜、发起任务，但看不到 API Key 原文。
- Nomi 出处（origin/main）：`electron/capabilityCore/mcpConfig.ts`、`scripts/marketing/faq-page.mjs`
- 建议路径：`/answers/mcp-video-generation`（英文 `/en/answers/mcp-video-generation`）

### 10. AI 短剧 / 漫剧怎么制作？
- 英文措辞：How do I make an AI short drama?
- 原样联想词：`ai短剧制作教程`（G-zh / 百度）；`how to make ai short drama`（G-en）；`ai漫剧怎么制作`（百度）
- 一句话答案要点：拆本、锁角色参考卡、逐镜生成、挑版本、时间轴合成；内置「短剧」技能是给 Agent 的做片方法（把故事做成有人物、有转折的短剧）。
- Nomi 出处（origin/main）：`skills/drama-short/SKILL.md`、`scripts/marketing/faq-page.mjs`
- 建议路径：`/answers/how-to-make-ai-short-drama`（英文 `/en/answers/how-to-make-ai-short-drama`）

### 11. 可灵和即梦（Seedance）哪个好用？
- 英文措辞：Kling vs Seedance: which should I use?
- 原样联想词：`可灵和即梦对比`（百度）；`seedance和可灵哪个好用`（百度）；`可灵 vs seedance`（G-zh）
- 一句话答案要点：不给唯一赢家：按任务选型（最长成片 / 重参考商业短片 / 多镜头 4K 等）；同一部片可逐镜混用不同模型，并排对比。
- Nomi 出处（origin/main）：`marketing/models/compare.html`、`scripts/marketing/faq-page.mjs`
- 建议路径：`/answers/kling-vs-seedance`（英文 `/en/answers/kling-vs-seedance`）
- 注意：出处是站点已发布的对比页，写前核其数据源脚本。

### 12. 可灵 3.0 每秒多少钱？
- 英文措辞：How much does Kling 3.0 cost per second?
- 原样联想词：`kling price per second`（G-en）；`可灵api价格`（G-zh）；`kling 3.0 api pricing`（G-en）
- 一句话答案要点：官方 720p 无声 $0.084/秒，APIMart 价 $0.0672/秒（2026-12-12 核对，预估）；价格会变，页面必须写核对日期。
- Nomi 出处（origin/main）：`scripts/marketing/prices.mjs`、`scripts/marketing/pricing-page.mjs`
- 建议路径：`/answers/kling-3-price-per-second`（英文 `/en/answers/kling-3-price-per-second`）
- 注意：价格会过期，须由脚本生成。

### 13. 怎么低成本试镜头，满意了再出高清？
- 英文措辞：How can I test shots cheaply before final renders?
- 原样联想词：`ai video cost per second`（G-en）；`ai video price`（G-en）
- 一句话答案要点：先用支持样片模式的规格出低成本草稿，确认景别、机位、节奏，再切 720p/1080p/4K 出正片；也可接魔搭免费额度或本地 ComfyUI。
- Nomi 出处（origin/main）：`scripts/marketing/faq-page.mjs`、`scripts/marketing/features.mjs`
- 建议路径：`/answers/cheap-ai-video-drafts`（英文 `/en/answers/cheap-ai-video-drafts`）

### 14. 怎么把本地 ComfyUI 接进视频画布？
- 英文措辞：How do I connect a local ComfyUI to the video canvas?
- 原样联想词：`comfyui视频工作流怎么搭`（百度）；`comfyui video workflow tutorial`（G-en）
- 一句话答案要点：设置 → 模型 → 其他接入方式 → 本地 ComfyUI，粘贴 workflow.json 或 API 导出；按标准节点解析，不兼容所有自定义插件。
- Nomi 出处（origin/main）：`src/ui/onboarding/workflowPage/ComfyuiWorkflowSettingsPage.tsx`、`scripts/marketing/faq-page.mjs`
- 建议路径：`/answers/connect-comfyui-to-nomi`（英文 `/en/answers/connect-comfyui-to-nomi`）
- 注意：只答「接入」一半，不教怎么搭 ComfyUI 图，页面开头写明。

### 15. AI 视频提示词怎么写？
- 英文措辞：How do I write AI video prompts?
- 原样联想词：`ai视频生成提示词怎么写`（百度）；`ai video prompt generator`（G-en）
- 一句话答案要点：站内提示词库按镜头、角色、构图等分类给可复制范例，Seedance 提示词指南给语法；写之前用 @ 绑定参考图。
- Nomi 出处（origin/main）：`skills/seedance-2-prompt-guide/SKILL.md`、`scripts/marketing/features.mjs`
- 建议路径：`/answers/how-to-write-ai-video-prompts`（英文 `/en/answers/how-to-write-ai-video-prompts`）

### 16. AI 视频软件要订阅吗？Nomi 怎么收费？
- 英文措辞：Do I need a subscription for AI video? How does Nomi charge?
- 原样联想词：`ai视频制作免费`（百度）；`ai短剧制作要钱吗`（百度）；`ai video generator commercial use free`（G-en）
- 一句话答案要点：软件免费、无账号、无点数套餐；你填自己的渠道 Key 直接与渠道结算，Nomi 不抽成。
- Nomi 出处（origin/main）：`scripts/marketing/faq-page.mjs`
- 建议路径：`/answers/ai-video-no-subscription`（英文 `/en/answers/ai-video-no-subscription`）
- 注意：与第 3 题同源，可并成价格簇的两页。

### 17. 怎么给成片加配乐和字幕并导出 MP4？
- 英文措辞：How do I add music and captions and export an MP4?
- 原样联想词：`ai制作mv`（百度）；`AI制作MV完整流程`（百度）；`ai music video maker`（G-en）
- 一句话答案要点：时间轴有图片、视频、配乐、文字字幕轨；可用 Suno V6 出纯音乐拖入，导出 1080p MP4 到项目 exports/。不做自动卡点。
- Nomi 出处（origin/main）：`scripts/marketing/faq-page.mjs`、`scripts/marketing/features.mjs`
- 建议路径：`/answers/export-ai-video-mp4-music-captions`（英文 `/en/answers/export-ai-video-mp4-music-captions`）
- 注意：只答「配乐+字幕+导出」；MV 自动卡点不承诺。

### 18. 同一部片能混用不同厂商的模型吗？
- 英文措辞：Can I mix models from different vendors in one film?
- 原样联想词：`视频大模型有哪些`（百度）；`视频大模型排行`（百度）
- 一句话答案要点：可以：分镜表每一行独立选模型与渠道，画布节点也可按镜头切可灵、Seedance、Veo 等。
- Nomi 出处（origin/main）：`scripts/marketing/faq-page.mjs`、`marketing/models/compare.html`
- 建议路径：`/answers/mix-video-models-per-shot`（英文 `/en/answers/mix-video-models-per-shot`）

### 19. 生成到一半断线，结果会丢吗？
- 英文措辞：What if generation drops mid-way? Do I lose the result?
- 原样联想词：`ai video workflow reddit`（G-en）
- 一句话答案要点：有上游任务重查与重新取回卡片，可重新拉取已跑完的成片；是否退费取决于上游，Nomi 不承诺免扣。
- Nomi 出处（origin/main）：`scripts/marketing/faq-page.mjs`
- 建议路径：`/answers/recover-interrupted-generation`（英文 `/en/answers/recover-interrupted-generation`）
- 注意：联想词弱（无直接对应词），排后。

### 20. Agent 会不会没经我同意就花钱？
- 英文措辞：Will the agent spend money without asking me?
- 原样联想词：`ai video workflow`（G-en）
- 一句话答案要点：默认「请求批准」档：可撤销操作直接做，生成与不可撤销动作先出确认卡；切到「直接生成」才连续执行，失败多次或超计划仍会停下问。
- Nomi 出处（origin/main）：`scripts/marketing/features.mjs`、`scripts/marketing/faq-page.mjs`
- 建议路径：`/answers/agent-spend-permission`（英文 `/en/answers/agent-spend-permission`）
- 注意：联想词弱，更像信任页，排后。

## 不做 / 只能部分答（单列）

| 原样联想词 | 为什么不做 |
|---|---|
| `ai视频角色替换软件`（百度） | 官网功能清单和仓库生成源里没有这个能力，不承诺。 |
| `ai视频插帧`（百度）、`视频ai补帧`（百度） | 同上：官网功能页没有，`scripts/marketing/` 里搜不到。 |
| `无限画布AI安卓版下载链接`（百度） | 做不到：FAQ 明写没有 iOS / Android，也没有浏览器在线版（`scripts/marketing/faq-page.mjs`）。可只在「Nomi 支持哪些系统」里一句话答。 |
| `ai storyboard generator free no sign up`（G-en） | 只能部分答：Nomi 不要账号，但要安装桌面端、还要自己的模型渠道 Key；不是「打开网页免登录就能试」。研究报告建议的「免注册在线工具页」需要另起设计，不在样张范围。 |
| `ai product video generator free without watermark`（G-en） | 水印取决于上游模型渠道，官网和仓库里没有出处，不写「无水印」。研究报告 §七 第 5 条说「无水印可商用」，目前没有可引的来源。 |
| `ai product video generator from image`（G-en）、`电商视频ai生成软件`（百度） | 只能部分答：站内能引的只有「品牌宣传」技能（`skills/brand-promo/SKILL.md`）和图生视频的通用步骤，研究报告说的「十余个电商镜头技能」在 origin/main 上没有对应出处。 |
| `ai视频制作软件排行榜前十名`（百度） | 自己给自己排名不可信；模型维度的选型已由第 11 题的对比页承接。 |
| `libtv平替`（G-zh / 百度） | 平替对比页目前在未合入的分支 `feat/site-alt-libtv`，origin/main 上没有，合入前没有可引出处；合入后可补一题。 |
| 精确对口型 / 唇形同步（无联想词，来自 FAQ 的限制项） | 官网明写目前不支持；只在相关页面里作为限制写一句。 |
