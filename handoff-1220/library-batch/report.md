# 技能库 / 提示词库搜集结论（L1，2026-12-20）

## 结论

1. **查了 53 个库**：收 20（含已入仓 1 个，第一批 7、第二批 12），只引用不收 5，不收 28。共抽读原文 254 条；Midjourney 文档、PromptHero、Civitai 三处原文或条款读不到，按停点记不收。
2. **第一批 7 个**：火山引擎 Seedance 官方技能、BFL FLUX 3 Video 官方技能、Google Veo 官方指南、H3 分镜实测、剧本转可拍分镜、Dramake 短剧、广告视频提示词续收 44 条（理由见下表）。
3. **封面**：
   - 第一批：直接可用 42 条，都是仓库自带素材，随仓库许可，已看过。要生成 9 条，按实付价约 **$2.30**，按原价约 $6.49。
   - 两批合计：直接可用 46 条（其中 1 条未看），要生成 62 条，按实付价约 **$4.04**，按原价约 $30.24（略超 $30）。
   - 广告 44 条如果各加一条 5 秒悬停样片，另需约 $12.57，按原价约 $17.60，以上合计都不含这一项。
4. **必须先做路由**：
   - 按测试注释推算，`<available_skills>` 的字节上限 zh 13428 / en 7574 就等于现值，余量为 0。这是推断，没有实测。
   - 第一批如果各占一个索引位，按入仓 seedance-2-prompt-guide 那次的增量外推（每个 +296 / +279），估计 zh 加 2072、en 加 1953 字节。
   - 即使按第一节把入口合并，仍会净增 3 个（FLUX 3、Veo、H3），不先做路由，门岗一样会拦。
5. **要协调拍板**：见第五节，共 4 项。最重要的是 Seedance 只留一个入口：推荐用火山官方版替换 `seedance-2-prompt-guide`。

## 一、第一批推荐与入库方式

| # | 库（许可） | 为什么先收 | 入库方式 | 封面 |
|---|---|---|---|---|
| 1 | bytedance/agentkit-samples 的 Seedance 子集（Apache-2.0 + NOTICE） | 火山引擎官方，Seedance 是主力模型；带官方指南、排障、典型效果等 6 篇参考，中文，无脚本依赖 | 替换 `seedance-2-prompt-guide`，成为唯一的 Seedance 入口 | 生成：图 + Seedance 480P 5 秒 |
| 2 | black-forest-labs/skills（MIT） | 厂商官方，写法具体、可验证；Nomi 已接 FLUX 3 Video | 1 个入口 + 6 篇 references | 生成：图 + FLUX 3 HD 5 秒 |
| 3 | Google Veo 官方提示指南（CC BY 4.0） | 页脚写明 CC BY 4.0，可以改写入仓（可灵、MiniMax、Runway 的官方指南都没有开放许可）；Nomi 已接 Veo 3.1 | 1 个技能，注明署名和改动 | 生成：图 + Veo 3.1 Lite 5 秒 |
| 4 | phileiny/h3-storyboard-skill（MIT） | H3 分镜与表演的实拍结论，每条标了「已验证 / 推断」，现有技能里没有这一层 | 1 个技能，繁体转简体 | 生成：图 + H3 768P 5 秒 |
| 5 | zyz254009-crypto/script-to-shootable-storyboard（MIT） | 把剧本「编译」成可拍的分镜，四档修改权限，默认不改剧情 | 并进 `workbench-storyboard-planner` 的 references；`scripts/*.mjs` 不随装 | 生成 1 条 |
| 6 | xixihhhh/ai-short-drama-skill（Dramake，MIT） | 用角色、道具、声音的设定表锁一致性，按模型选路；仓里有作者自产样片 | 并进 `drama-short` 的 references；`delivery-qa` 和脚本不收 | 直接用 `last-letter.mp4`（540×960，低于官网 640 档） |
| 7 | LichAmnesia/awesome-ad-video-prompts 续收 44 条（CC BY 4.0） | 已收 8 条的同源续收，覆盖 10 类广告；作为 effect 不占索引 | 44 个 effect | 41 条直接用原图；3 条原图带耐克或乔丹商标，改为生成 |

- 备选：zenstory-ai/drama-skills（MIT，6k★）。它依赖 Python 脚本，又和 `drama-short` 正面重叠，放第二批。
- Emily2040、MapleShaw、花叔这三个 Seedance 库：等唯一入口定下来后，再并进它的 references。
- Sora 2 指南：许可干净，但 Nomi 没有接 Sora，所以放第二批。

## 二、封面

- **直接可用的条目**：
  - LichAmnesia 52 张图，拼成缩略联系表全部看过，没有文字和水印。其中 5 张带第三方商标：耐克勾 3 张，乔丹飞人标或乔丹 4 鞋型 2 张；这 5 张中有 2 张属于已入仓的条目。所以 44 条里 41 条可以直接用；已入仓的 8 条中，可以把 6 条的自绘封面换成原图。
  - Dramake 样片 1 条，看过第 3 秒帧。
  - shuohao 角色设定图、Emily 纸扇图、花叔白模六格图各 1 张，都看过。
  - Sora 3 张产出 gif，已确认文件在钉住的 SHA 下，但没下载看。
- **不算封面的**：logo、二维码、截图、信息图，以及聚合仓转载的社交媒体视频。
- **生成方案**：
  - 技能每个出 1 张图 + 1 条 5 秒样片，用技能自己写的提示词，在对应模型上跑出来，这就是「真产出」。
  - 提示词每条出 1 张图。
- **单价**（https://api.apimart.ai/api/pricing/model?model=<id>（2026-12-20 实取 resolution_paid_prices，美元；与仓库 priceSnapshot asOf 12-14 一致））：
  - gpt-image-2 2K：$0.015/张，原价 $0.42816；
  - H3 768P 5 秒：$0.2856；
  - Seedance 2.0 480P 5 秒：$0.33；
  - Veo 3.1 Lite 720P 5 秒：$0.1875；
  - FLUX 3 HD 5 秒：$0.75。
  - 实付价和原价，哪个适用于协调的账号，本线没有核实。
- **秘塔**：秘塔快照只有积分价（MiniMax-H3 768p 10.2 积分/单位、MiniMax-H3-Image 4.37 积分/张，electron/catalog/priceSnapshot.json），仓库无积分换美元汇率，未换算。

## 三、技能路由的公开先例

| 家 | 做法 | 出处 |
|---|---|---|
| Anthropic Agent Skills | 三级渐进披露：常驻只放名字和描述（约 100 tokens/个），命中后才读正文（建议 < 5k tokens），附件用到才读 | https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview |
| Claude Code | 技能清单预算为上下文的 1%；名字永远保留，超出时先丢最少用技能的描述；单条描述截到 1,536 字符；可设 name-only / off | https://code.claude.com/docs/en/skills |
| OpenAI Codex | 0.176.0 起，初始清单只给名字和位置；上限为上下文的 2%（未知时 8,000 字符）；超出时先缩描述，再省略技能并告警；可用 `$名字` 显式调用 | https://developers.openai.com/codex/skills |
| pi 1.10.0（Nomi 用的） | `formatSkillsForPrompt` 把所有未禁用的技能全部列出，没有预算 | `node_modules/@earendil-works/pi-coding-agent/dist/core/skills.js:283` |

三家的共同点是：常驻部分只放名字和极短的触发语，正文按需读，预算按比例算。Nomi 已经有 `search_library`（最多 5 条、3,200 字节），可以直接借来用：第三方技能默认只进 `search_library`，不进常驻索引；同一模型的多份指南收成一个入口加 references。

## 四、同类产品的封面做法

服务端 HTML 实测，各家的共同点：
- 先出静帧（png / webp / poster）；
- `<video>` 都设了 `muted loop playsInline preload="none"`，没有 `autoplay`，播放靠脚本触发。

到底是悬停播放还是进视口播放，HTML 里看不出，下表的判断按 class 名推断。

| 产品 | 网址 | 做法 |
|---|---|---|
| LibTV | https://www.libtv.com/ | 静帧上叠一层 `opacity-0` 的 video，带淡入过渡；推断是悬停淡入播放 |
| Higgsfield 预设页 | https://higgsfield.ai/camera-controls | 65+ 运镜预设，每个是 webp 静帧加 10 秒 mp4；推断是悬停或进视口播放 |
| PromptHero | https://prompthero.com/seedance-prompts | video 带 640 宽的 webp poster；推断是悬停播放 |
| Krea | https://www.krea.ai/ | hero 区是带 poster 的静音循环背景，卡片悬停时放大；推断 hero 区自动播放 |
| YouMind | https://youmind.com/seedance-2-0-prompts | 页面文案写明「Auto-play in viewport」（已验证） |
| Civitai | https://civitai.com/videos | 客户端渲染；用户设置里 `autoplayGifs` 默认开（设置项已看，实际行为未看） |
| TapNow | https://www.tapnow.ai | 首页没有 `<video>` 标签，只有一个自动轮播的功能区；模板库要登录，没看 |
| Anthropic skills 仓 | https://github.com/anthropics/skills | 纯文本，没有封面 |

对 Nomi 的建议：先出静帧，`preload="none"`；桌面端悬停播放，官网长列表进视口播放。这样列表放很多条时也不会预载视频。

## 五、待协调拍板

1. **Seedance 只留一个入口**：推荐用火山官方版替换 `seedance-2-prompt-guide`。老用户感觉不到变化，入口名不变，只是内容换成官方版。代价是 dexhunter 版的中文运镜表要并进 references。
2. **zyz 并进 `workbench-storyboard-planner`，Dramake 并进 `drama-short`**：这样会改动已有技能的内容；如果不并，各自要多占一个索引位。
3. **11-24「别人的图和视频不搬」和 D-1220「封面用真产出」的边界**：本表只把作者自产、随仓库许可的素材算作直接可用。如果连这类也要求自己重新生成，第一批的 42 条要改为生成，按实付价多花约 $0.63。
4. **价格口径**：实付价和原价最多差 28 倍（gpt-image-2）。按原价算，两批合计约 $30.24。

## 六、未核实

- D-1220 说的「4 个有版权问题的来源」：推断是 `electron/promptLibrary/promptSources.ts` 里的 4 个（evolink、youmind-nano-banana-pro、imgedify、seedance-2），决定原文没写是哪 4 个。
- 三处原文读不到：Midjourney 文档返回 403，PromptHero 条款页 404，Civitai 条款页 403。TapNow 模板库要登录，没看。
- bytedance 同仓的 `byted-ind-ecom-product-video-prompt`：frontmatter 写的是 `license: Proprietary`，已排除。第一批收的两个技能，frontmatter 都没有这一行。

## 附：总表（53 个）

完整字段在 `candidates.json`，包括许可原文、钉了 SHA 的链接、5 条抽样路径和重叠 slug。

| 库 | 许可 | 结论 | 条目 | 封面 | 理由 |
|---|---|---|---|---|---|
| dexhunter/seedance2-skill 4680★ | MIT | 收·已入仓 | 1 | 已入仓 | 已收。 |
| bytedance/agentkit-samples 509★ | Apache-2.0 | 收·一批 | 2 | 生成 2 ≈$0.69 | 火山引擎官方出品的 Seedance 2.0 提示词优化与写作方法，中文，含真实排障案例；Seedance 是 Nomi 主力视频模型，许可干净。 |
| black-forest-labs/skills 154★ | MIT | 收·一批 | 7 | 生成 1 ≈$0.77 | 厂商官方、写法可验证（例：年代感要点名录制设备和可核对的瑕疵，而不是写「复古」），自带路由表；Nomi 已接 FLUX 3 Video。 |
| docs.cloud.google.com | CC-BY-4.0 | 收·一批 | 1 | 生成 1 ≈$0.20 | Google 官方指南，页脚写明 CC BY 4.0，可改写入仓；可灵、MiniMax、Runway 的官方指南都没有开放许可；Nomi 已接 Veo 3.1。 |
| phileiny/h3-storyboard-skill 206★ | MIT | 收·一批 | 1 | 生成 1 ≈$0.30 | 把剧本拆成 H3 镜头、导演表情和表演的实拍归纳，每条标了是否有对照实验，是现有技能里没有的一层；Nomi 已接 MiniMax H3。 |
| zyz254009-crypto/script-to-shootable-storyboard 112★ | MIT | 收·一批 | 1 | 生成 1 ≈$0.30 | 把剧本「编译」成可拍、可剪的分镜，修改权限分四档、默认不改剧情，规则细到轴线和动作相位；中文。 |
| xixihhhh/ai-short-drama-skill 155★ | MIT | 收·一批 | 9 | 直接用 1 | 角色 / 道具 / 声音圣经锁一致性，按模型选路（H3、Seedance、Wan），中文；仓里自带作者自产样片，可直接当封面。 |
| LichAmnesia/awesome-ad-video-prompts 86★ | CC-BY-4.0 | 收·一批 | 44 | 直接用 41；生成 3 ≈$0.04 | 10 类广告场景（产品、UGC、前后对比、开箱 ASMR、奢品、餐饮等），每条带时间码和仓库内配图，封面零成本。 |
| Emily2040/seedance-2.0 8665★ | MIT | 收·二批 | 20 | 直接用 1 | 最全面的 Seedance 技能（8.6k 星），导演式意图 + 契约表；但与第一批的火山官方版和已入仓 dexhunter 版高度同题，排第二批避免三份 Seedance 指南并存。 |
| zenstory-ai/drama-skills 6009★ | MIT | 收·二批 | 12 | 生成 1 ≈$0.30 | 中文短剧全流程，质量高（6k 星）；但依赖 Python 脚本和固定目录，且与 drama-short 同题，要先定替换关系。 |
| MapleShaw/seedance2.0-prompt-skill 858★ | MIT | 收·二批 | 31 | 生成 1 ≈$0.34 | 中文、每个 case 带主理人反馈和迭代，实测味足；与其他 Seedance 指南重叠。 |
| eternityspring/shuohao-skills 7811★ | Apache-2.0 | 收·二批 | 7 | 直接用 1 | 小说到角色设定与形象提示词，每条附原文引文；示例《渡口》原创；仓里有作者自产角色设定图。 |
| smixs/visual-skills 961★ | CC-BY-4.0 | 收·二批 | 1 | 生成 1 ≈$0.34 | 按模型分的图像 / 视频提示框架，英文；有俄文混入的质量问题，要清洗。 |
| jnMetaCode/ai-shortfilm-prompts 622★ | MIT | 收·二批 | 27 | 生成 27 ≈$0.41 | 作者原创、五段式结构、中英双份；camera-move-library 已拆成 effect-camera-01..30，其余范例未收。 |
| YvonneMovingon/short-drama-skills 114★ | MIT | 收·二批 | 7 | 生成 7 ≈$0.10 | 短剧分镜拆分提示，按戏的类型分（对话、打斗、抒情）；「上万创作者跑过」的说法无法核实，只当写法参考。 |
| alchaincyf/seedance-skill 92★ | MIT | 收·二批 | 3 | 直接用 1 | 「只问三件事、其余推断后让用户否决」和参考图六要素是实测结论，可并进现有入口。 |
| naqashmunir21/awesome-suno-prompts 134★ | CC0-1.0 | 收·二批 | 13 | 生成 13 ≈$0.20 | 配乐是视频链路一环，Nomi 已接 Suno v5.5 / v6；CC0 最干净。 |
| MiniMax-AI/skills 14023★ | MIT | 收·二批 | 1 | 生成 1 ≈$0.01 | 厂商官方的配乐提示写法；Nomi 已接 MiniMax Music 3。 |
| fal-ai-community/skills 298★ | MIT | 收·二批 | 2 | 生成 2 ≈$0.03 | Kling / HappyHorse 的分模型写法正好是 Nomi 已接模型；其余技能绑 fal 运行时。 |
| openai/openai-cookbook | MIT | 收·二批 | 1 | 直接用 1（未看） | 官方、许可干净；Nomi 未接 Sora，但分镜式写法通用，排第二批。 |
| YouMind-OpenLab/awesome-seedance-2-prompts 2301★ | CC-BY-4.0 | 只引用不收 | 107 | — | 内容是 X 帖子聚合，提示词和视频的权利在各发帖人，仓库许可盖不住；按 D-1220 这类来源只引用。 |
| ZeroLu/awesome-seedance 2930★ | MIT | 只引用不收 | 31 | — | 每条注明来自 X 用户或 Replicate 博客，videos/*.mp4 按 X 作者命名；仓库 MIT 只能管整理部分。 |
| kling.ai | 未写开放许可 | 只引用不收 | 1 | — | 可灵官方写法（结构、运镜、原生音频、多镜头、文字渲染），没有开放许可，不能拷正文。 |
| platform.minimax.io | 未写开放许可 | 只引用不收 | 6 | — | H3 官方示例（品牌片、短剧、电商、游戏、动画），没有开放许可。 |
| academy.runwayml.com | © 2026 Runway AI, Inc. | 只引用不收 | 1 | — | Runway 官方提示指南，版权保留。 |
| LeoYeAI/seedance-skills 72★ | MIT | 不收 | 29 | — | Emily2040/seedance-2.0 的分叉旧版：174 个路径里 172 个与上游同名，同尺寸只有 52 个；应取上游。 |
| suihe1/short-drama-production 192★ | Apache-2.0 | 不收 | 8 | — | shuohao 衍生：技能同名，novel-* 下 4 张素材字节数与 shuohao 完全相同（154436 / 129052 / 169114 / 46594），却没带上游 NOTICE；从上游 shuohao 取。 |
| VanGong1999/screen-creative-skills 560★ | MIT | 不收 | 31 | — | 内容薄，多为「功能 / 使用场景」模板化的剧本评估，和视频生成弱相关；web-search 依赖联网；与 writer-review / writer-structure 重叠。 |
| Supreme-Ultimate/novel-to-script-team 194★ | MIT | 不收 | 26 | — | 强依赖 ../../references、knowledge/ 和 outputs 目录结构，改造量接近重写；与 writer-* / director-* 大面积重叠。 |
| nexu-io/opentv 1596★ | Apache-2.0 | 不收 | 18 | — | 18 个技能深度绑定 opentv_* 工具（opentv_batch_build_workflow、opentv_run_node 等）；README 说的 210+ 模板放在 R2 / CDN，钉住的 SHA 里只有 4 个 template.json。 |
| OSideMedia/higgsfield-ai-prompt-skill 973★ | MIT | 不收 | 36 | — | 围绕 Higgsfield 平台预设名和 MCP 模型写的（如「Always reference camera controls by their exact preset name」），离开 Higgsfield 用不上；仓库已归档。是否适配 Nomi 里的 Higgsfield DoP 未验证。 |
| higgsfield-ai/skills 2227★ | MIT | 不收 | 9 | — | higgsfield CLI 包装，要装 CLI、登录、花 Higgsfield 积分。 |
| runwayml/skills 83★ | MIT | 不收 | 7 | — | 面向开发者接入 Runway API / MCP，不是创作方法。 |
| heygen-com/skills 611★ | MIT | 不收 | 4 | — | HeyGen 数字人与翻译 API 调用。 |
| krea-ai/skills 31★ | MIT | 不收 | 4 | — | 只能经 Krea MCP 调用，带「You are Krea」人设；仓内 13 张图是评测输入，不是产出。 |
| elevenlabs/skills 635★ | MIT | 不收 | 14 | — | 以 SDK / REST 调用代码为主，Nomi 已有接入；提示写法部分很薄。 |
| pexoai/pexo-skills 843★ | MIT | 不收 | 20 | — | 把请求转给 Pexo 托管代理，要 Pexo key 和积分。 |
| SamurAIGPT/Generative-Media-Skills 81★ | MIT | 不收 | 73 | — | 所有技能经 muapi.ai 调用，要其 key。 |
| digitalsamba/agent-video-toolkit 3086★ | MIT | 不收 | 17 | — | 给编程 Agent 用的 ffmpeg / Blender / Remotion / Playwright 工具技能，不是创作者面向的方法。 |
| openai/skills 30500★ | 根目录无 LICENSE；speech / transcribe / imagegen 各自 LICENSE.txt 为 Apache-2.0 | 不收 | 3 | — | 仓里没有视频技能；相关的三个是 OpenAI 自家 CLI 语音 / 图像工具。 |
| anthropics/skills 209793★ | 根目录无 LICENSE；algorithmic-art / canvas-design / slack-gif-creator 各自 LICENSE.txt 为 Apache-2.0 | 不收 | 3 | — | 与视频链路无关；只在报告里作技能格式与路由先例引用。 |
| google/skills 26271★ | Apache-2.0 | 不收 | 250 | — | 250 个技能基本是 Google Cloud 运维类，与视频无关。 |
| google-gemini/gemini-skills 6959★ | Apache-2.0 | 不收 | 6 | — | 6 个技能是 Gemini API 开发，与视频创作无关。 |
| remotion-dev/skills 9801★ | 仓库无任何 LICENSE 文件 | 不收 | 14 | — | 许可证看不清，按停点不收；Remotion 本体是公司许可。 |
| beshuaxian/higgsfield-seedance2-jineng 1111★ | 无 | 不收 | 15 | — | 许可证看不清，按停点不收。 |
| songguoxs/awesome-video-prompts 609★ | 无 LICENSE 文件 | 不收 | 50 | — | 无许可证；内容是 X 帖子转载（每条注明来源 @xxx）。 |
| OpenMontageInc/OpenMontage 89698★ | AGPL-3.0 | 不收 | 141 | — | AGPL 不在允许清单（MIT / Apache / CC0 / CC-BY）。 |
| liu-kaining/Awesome-Veo3-Prompts 78★ | MIT | 不收 | 30 | — | 提示词以真实品牌商标为主体（Apple AirPods、Nike Swoosh、Corona、Chewy），出处未注明、疑似转载。 |
| rangling/sora2-prompt-guide 34★ | CC0-1.0 | 不收 | 11 | — | SEO 文章，不是方法库：教买邀请码，示例用《英雄联盟》等第三方 IP。 |
| Yf040528/ecommerce-video-prompts 2★ | MIT | 不收 | 13 | — | 号称 285 条，实为 39 个品类 × 7 种结构换名词（抽到的几类几乎逐字相同），独立模板只有 7 + 6 = 13 种；FrameFlow 导流，2 星，11-09 新建。 |
| docs.midjourney.com | 未读到原文 | 不收 | 0 | — | 读不到原文，不猜许可；Nomi 也未接 Midjourney。 |
| prompthero.com | 未读到条款原文 | 不收 | 0 | — | 用户投稿站，条款读不到，按停点不收；只作同类封面做法参考。 |
| civitai.com | 未读到条款原文 | 不收 | 0 | — | 用户投稿站，条款读不到，按停点不收；只作同类封面做法参考。 |

- **扫到但未评的**（不计入上面的 53 个）：liangdabiao、aicontentskills、makernice、Reviral-ai、tengbot、apimartnsksu / dtasnt 的 sora-2-prompts、the-beating-light、LevyW-R、Traveller06、konka0812、Kanvis-chen、crawfordxx、62656456、coinluu。
- **复现**：在 `/private/tmp/claude-501/s/098721816668/scratchpad/L1/build/` 下依次跑 `build_candidates.py`、`validate.py`、`build_report.py`，都用 `python3 -I`。手填的部分在 `entries.py`。原始材料在上级目录的 `shas.tsv`、`trees/`、`lic/`、`samples/`、`peers/`、`media/lich-check/`。
