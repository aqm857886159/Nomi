# 旧版本落的用户目录

这里放的是旧版本**用它自己的真实函数**落到磁盘上的设置目录（真 service、真 store、真 promote、真卡登记），不是手写的形状。升级测试 `electron/catalog/upgradeKeepsWorkingModels.test.ts` 把它们当作「用户升级前的样子」，逐个模型核对三件事：还在模型列表里；发布的模式不少于主线；每个模式仍然只发一次 POST，路径和请求体和主线一字不差。

**这里所有的 Key 都是假的**（占位值，经 base64 存放，不通任何服务），所有地址都指向本机回环 `127.0.0.1:39017`。测试每次把目录拷到临时位置，把这个地址换成随机端口的假服务，仓库里的文件从不被改动，也不出网。

## 每份目录

| 目录 | 谁落的 | 怎么落的 | 里面有什么 |
|---|---|---|---|
| `catalogs/v0.20.0-wizard` | 0.20.0（目录格式 9，读取时会升到当前格式并留一份备份） | 在 0.20.0 的导出里跑 `generators/zzRelGen.ts.txt`：连接向导那条路，接 2 个图片模型和 3 个视频模型 | 图片 2、视频 3。图生图走对话接口，视频的文生和图生同一条路由 |
| `catalogs/v0.24.0-wizard` | 0.24.0（目录格式 13） | 同上，在 0.24.0 的导出里跑 `zzRelGen` | 图片 2、视频 3。一个图片模型的图生图是 multipart 上传 |
| `catalogs/v0.24.0-native-wire` | 0.24.0 | 先 `zzRelGen` 接 6 个模型，再在它的输出上跑 `generators/zzRelNative.ts.txt`（开机体检 `upgradeRelayModelsToNativeWire` 把其中一个视频行切到原生报文） | 上一份的 5 个，加一个带档案和原生报文的视频行 |
| `catalogs/v0.24.0-declared-card` | 0.24.0 | 在 0.24.0 的导出里跑 `generators/zzRelDeclared.ts.txt`：用真实的 `registerDeclaredProvider` 登记一张 AI 交的声明卡 | 视频 1，`card.json` 是登记它的那张卡（升级后重交卡用） |
| `catalogs/v0.24.0-wizard-audio` | 0.24.0 | `zzRelGen`，模型表换成音频 2 + 文本 1（`V_MODELS` 环境变量） | 音频 2、文本 1；带认证日志文件（`integration-certification/`）和备份，都是旧版本真实落下来的，原样保留 |
| `unverified-usable/v0.24.1/{saved-pending,failed-disabled,manual-disabled}`（不放在 `catalogs/` 下：那里每份都要逐模型录请求的 `expected.json`，这三份只证一次性修正） | 0.24.1（目录格式 13） | 已发的 0.24.1 真窗口（隔离资料 + 本机回环假中转）各走一遍：保存密钥时假服务不在线；验证时假服务回 401；验证通过后在设置里手动停用一个模型。只留下这一个连接的 `model-catalog.json`，别的连接裁掉，密钥换成假的 | 分别是「密钥待验证、连接被停用」「两个模型因自检失败被停用（一个有请求方式、一个没有）」「验证过、被手动停用」；`electron/catalog/unverifiedUsableOldUser.test.ts` 读它们 |
| `catalogs/v0.24.1-wizard` | 0.24.1（目录格式 13） | 在 0.24.1 的导出里跑 `zzRelGen`（`V_MODELS` 给的模型表与 v0.24.0-wizard 一致） | 图片 2 已接通，一个图片模型的图生图是 multipart 上传；视频 3 没接通——0.24.1 起连接向导不再替没声明协议的视频模型猜路由，这就是 0.24.1 用户这样接出来的真实样子，原样保留禁用与失败状态；带认证日志和备份，原样保留 |
| `catalogs/v0.25.2-wizard` | 0.25.2（目录格式 13） | 在发版冻结提交 `b0708de03c` 的导出里跑 `zzRelGen`，用向导连接默认 6 个模型 | 2 个图片模型各有文生图、图生图。图生图分别走 multipart 上传和对话接口。4 个视频模型未声明通用协议，保留原有禁用与失败状态。附认证日志和备份。 |
| `catalogs/v0.26.0-wizard` | 0.26.0（目录格式 13） | 在发版冻结提交 `9303d05081` 的导出里跑 `zzRelGen`，用向导连接默认 6 个模型 | 2 个图片模型各有文生图、图生图。图生图分别走 multipart 上传和对话接口。4 个视频模型未声明通用协议，保留原有禁用与失败状态。附认证日志和备份。 |

每份目录的 `expected.json` 是**从主线录的**，不是手写的：里面写着它录自哪个主线提交（`recordedFrom`）、读完目录后盘上的目录版本和留下的备份文件（`diskVersionAfterRead`、`backupFiles`），以及每个模型的 `listed`、`published`，和每个已发布模式发出的那一个请求（`modes.<taskKind>.request`，地址换成 `{{origin}}`，multipart 的边界去掉）。`v0.24.0-wizard/expected.hand-written-half-contract.json` 是同一份目录加「手写了半份能力合同」（只写文生，路由还有图生）那一格。

`via` 是这个请求怎么发的：`task` 是直接交一个任务；`canvas` 是图只能经档案的槽进请求的路由，用画布节点造的请求。写了 `unverified` 的模式不比对（要写明原因，并在 PR 里单列）；现在没有这样的模式。

## 默认助手（`default-assistant/`）

全新安装后第一次启动落下的目录，在那一版的导出里跑 `generators/zzDefaultAssistantGen.ts.txt`（真实的 `ensureBuiltinModelSeeds`，空设置目录）。只留 APIMart 连接和它的文本模型行，没有密钥。`electron/catalog/freshDefaultTextModel.test.ts` 读它们。

| 目录 | 谁落的 | 里面有什么 |
|---|---|---|
| `default-assistant/v0.25.1-fresh-apimart-text` | 0.25.1 | 还没有全新安装记号：默认靠 `deepseek-v4-pro` 的 2 |
| `default-assistant/v0.25.2-fresh-apimart-text` | 0.25.2 | `gemini-4-neon` 带着软件在全新安装时写的 `autoTextPriority: 3` |

## 文本模型行（`text-quirks/`）

| 目录 | 谁落的 | 怎么落的 | 里面有什么 |
|---|---|---|---|
| `text-quirks/{v0.24.0,v0.24.1}/{chat,anthropic,responses}` | 0.24.0、0.24.1（目录格式 13） | 在那一版的导出里跑 `generators/genTextQuirks.mjs.txt`（去掉 `.txt`）：它按 `text-quirks/connections.json` 每家起一个空设置目录，用 `zzRelGen` 的 `V_CONNECTIONS` 接一家中转（三家各走 Chat / Anthropic / Responses 一条协议），chat 那一份再用 `V_ANTIGRAVITY_MODELS` 经那一版真实的 Antigravity 同步落两行。只留下 `model-catalog.json`（认证日志、备份、适配器存档裁掉） | 每份中转文本行 6～11 行（加上内置的 34 行）：旧名字表里每一条怪癖（o1 / o3 温度、kimi-k2 温度 + `enable_thinking`、其余在请求里没效果的条目）、PDF 名单的每一族、对照行；chat 那一份另有 Antigravity 写下的文本行 3 行（两个模型 + `auto`，都带 `supportsPdfInput: false`）。`electron/catalog/modelDeclarationOldUser.test.ts`（修正后的声明）和 `electron/agentLane/modelRequestParity.test.ts`（出网字节对拍，金样 `tests/fixtures/model-request-parity/requests.json` 从主线录）读它们 |

## 素材（`assets/`）

升级前落在项目里的**生成素材**（文件 + 它的 `.meta`）同样用旧版本自己的真实函数落盘，不是手写的形状。`.meta` 里的 `originalUrl` 是服务商的临时链接，升级后「发链接还是传文件」的决定点读的就是它。

| 目录 | 谁落的 | 怎么落的 | 里面有什么 |
|---|---|---|---|
| `assets/v0.24.0-generated` | 0.24.0 | 在 0.24.0 的导出里跑 `generators/zzRefLinkGen.ts.txt`：真实的 `importRemoteAsset` 落一张生成图和它的 `.meta` | `manifest.json`（落盘后的相对路径与存下来的地址）、一张 PNG、它的 `.meta`（`originalUrl` 指向本机回环 `127.0.0.1:39017`，测试把它换成随机端口的假服务） |

用法：`electron/catalog/referenceLinkDelivery.matrix.test.ts` 的「老用户升级后」一组把它拷进一个真项目，走活着、失效、超过 48 小时三种链接状态。升级本身不迁移任何东西（目录版本不变），所以这份夹具只证明：升级后的决定点读得懂旧 `.meta`，且请求和升级前一字不差。

## 内置连接（`builtin-connection/`）

内置 APIMart 连接上的老用户目录，全部在 0.24.0 的导出里跑 `generators/zzBuiltinCardGen.ts.txt` 落下（真实的启动种子、设置页存密钥、AI 交卡登记、删整家）。密钥是假的，升级测试不发任何请求。

| 目录 | 谁落的 | 怎么落的 | 里面有什么 |
|---|---|---|---|
| `builtin-connection/v0.24.0-builtin-plain` | 0.24.0 | 打开应用 + 设置页存 APIMart 密钥 | 只有内置连接和内置模型，作对照 |
| `builtin-connection/v0.24.0-builtin-card` | 0.24.0 | 同上，再让 AI 交一张挂在内置地址上的卡（一个非内置视频模型） | 卡改写过的连接行（素材上传方式被卡覆盖）+ 卡模型；`card.json` 是那张卡 |
| `builtin-connection/v0.24.0-builtin-card-later-builtin` | 0.24.0 | 同上，卡里的模型是后来进了内置目录的那个 | 卡改写过的连接行 + 带卡认证标记的模型行；`card.json` 是那张卡 |
| `builtin-connection/v0.24.0-builtin-whole-deleted` | 0.24.0 | 存密钥后用 0.24.0 的删整家（`removeProvider`），再打开一次应用 | 连接行在、0 个模型、逐模型的删除记录、没有密钥 |

用法：`electron/capabilityCore/externalAgentGateReachConfirm.test.ts`（前三份：升级后连接就绪、内置模型与卡模型过门都到确认）、`electron/capabilityCore/builtinWholeDeletionReconnect.test.ts`（最后一份：升级后仍是删掉的，存一次密钥整家回来）。

## 素材来源（`asset-sources/`）

升级前落在项目里的**上传 / 连接器素材**的 `.meta`（来源字段长什么样），同样用旧版本自己的真实函数落盘。单放一个根，不放进 `assets/`：`assets/` 下的每个目录都被参考链接矩阵当成「带临时链接的生成图」遍历，形状不同。

| 目录 | 谁落的 | 怎么落的 | 里面有什么 |
|---|---|---|---|
| `asset-sources/v0.24.1-uploads` | 0.24.1（提交见 manifest.json） | 在 0.24.1 的导出里跑 `generators/zzUploadSidecarGen.ts.txt`：真实的 `importLocalFile` 走字节（画布 / 素材库拖入）和原生路径（访达复制粘贴 / 外部助手导入）两条路各落一份 | `manifest.json`（两份的相对路径、类型、内容哈希）、`assets/imported/sha256/<hash>/` 下一张 PNG 一张 JPG 和各自的 `.meta`（`kind: upload`，**没有来源字段**——0.24.1 本机导入不记来源，升级后它们就是「来源不知道」的老上传） |
| `asset-sources/v0.24.1-connector` | 0.24.1（提交见 manifest.json） | 在 0.24.1 的导出里跑 `generators/zzConnectorSidecarGen.ts.txt`：真实的连接器编排 `importTikhubShareUrl` 落一份分享链接导入的参考视频；只换掉出网（TikHub 链接解析、媒体取回）和钥匙解密，证据组装、落盘、清洗都是那一版的真函数 | `manifest.json`、`assets/reference/<日期>/` 下一段 MP4、它的预览图和 `.meta`（`sourceEvidence`：`source: connector`、`connectorId`、两条地址、`platform`、`usageStatus: rights_unknown`、`fetchedAt`；地址都指向本机回环或占位分享链接，没有真 Key） |

用法：`electron/assets/assetSourceExits.parity.test.ts`。`v0.24.1-uploads`：拷进一个真项目后再把同一份字节带着已知来源导入，核对老记录补上来源、不另起一条，且原有字段一个不少。`v0.24.1-connector`：拷进一个真项目后跨项目复制，读回副本落盘的 `.meta`，来源字段逐个等于源。

这两份的重生成同下面画布那段（导出 v0.24.1 到临时目录、链接依赖），生成器去掉 `.txt` 后分别放进导出里的 `electron/assets/zzUploadSidecarGen.test.ts`、`electron/connectors/zzConnectorSidecarGen.test.ts`，再跑 `V_COMMIT=$(git rev-parse v0.24.1) V_OUT=<目录> pnpm exec vitest run <那个文件>`。

## 项目库（`projects/`）

一个老用户的**项目库**：设置目录里的项目登记（`recent-workspaces.json`）、默认位置设置（`project-location.json`），加三个项目文件夹，同样用旧版本自己的真实函数落盘（项目的 `createProject`，含它当时的登记写入，和设置的 `writeProjectsRoot`），不是手写的形状。这里没有 Key、没有地址，只有项目清单和登记。

| 目录 | 谁落的 | 怎么落的 | 里面有什么 |
|---|---|---|---|
| `projects/v0.24.1-library` | 0.24.1（标签提交 `21beebc789803925e2540d1eb4bd3e6255790673`） | 在该版本原样导出中跑 `generators/zzProjectLibraryGen.ts.txt` 的 0.24.1 分支 | 两份正常的原生项目，另一个登记在册的外部项目暂时离线。`offline/` 里的原件用来模拟外盘接回。 |
| `projects/v0.24.0-library` | 0.24.0（清单带 `immutableProjectUuid`、`projectGeneration`） | 在 0.24.0 的导出里跑 `generators/zzProjectLibraryGen.ts.txt` | `userData/`（登记与默认位置设置）+ 三个项目：建在当时默认位置「文稿/Nomi Projects」里的、打开过的别处文件夹、建在应用数据目录下面的（默认位置最终停在那里，那时的版本没有任何拦截）；`manifest.json` 记着各项目的 id、文件夹、角色 |
| `projects/v0.20.0-library` | 0.20.0（清单没有上面那两个字段） | 同上，在 0.20.0 的导出里跑 | 同上 |
| `projects/v0.24.1-storyboard` | 0.24.1（源码提交见 manifest.json） | 在 v0.24.1 导出里跑 `generators/zzStoryboardGen.ts.txt`，真实编辑 store → normalizePayload → createProject/saveProject | 两镜、5/8秒、模型供应商、9:16整片与16:9逐镜覆盖、场、参考锚/绑定、首帧开关和草稿；由 `electron/projects/storyboard.oldUser.test.ts` 走真实读取和 hydration，核对不写项目盘 |
| `projects/v0.25.1-storyboard-words-only-cards` | 0.25.1（源码提交见 manifest.json） | 同上，在 v0.25.1 导出里跑同一个生成器，带 `V_RELEASE=v0.25.1`、`V_WORDS_ONLY=1` | 同上那份分镜，再加两张只有字的卡：一张「全片风格」（`kind: style`）、一张选了「仅提示词」的角色（`carrier: text`）。0.26 起不能再新建这两种；同一个测试核对照样打得开、不写盘，能改名、能删、能改成会出图的卡 |
| `projects/v0.26.0-storyboard-bare-model` | 0.26.0（源码提交见 manifest.json） | 同上，在 v0.26.0 导出里跑同一个生成器，带 `V_RELEASE=v0.26.0`、`V_SHOT_MODEL=MiniMax-H3` | 两镜只记着型号 `MiniMax-H3`，没记哪一家（外部助手交方案时只写型号，那一版就是这样存的），没有参考卡、没出过片；`tests/ux/storyboard-old-project-model.walk.mjs` 在真窗口打开，核对打开不写盘、按钮上先亮出这次用哪一家和价、点了才写下那一家 |
| `projects/v0.26.0-storyboard-vendor-gone` | 同上 | 同上，再加 `V_SHOT_VENDOR=metaso` | 同样两镜，记着 `metaso` 那一家；同一条走查在只接了 APIMart 时打开，核对直说这一家没接、按钮点不动、换一家要他自己点 |
| `projects/v0.21.0-shot-dialogue` | 0.21.0（源码提交见 manifest.json） | 在 v0.21.0 导出里跑 `generators/zzShotDialogueGen.ts.txt`：真实的分镜方案写画布 → 真实的发送链（只换掉出网那一步）出一条片子 → createProject/saveProject | 台词单独存在 `meta.dialogue` 里的七个节点：一镜图加视频（首帧连着）、出过片的一镜、自己写过字幕的、提示词里本来就有那句的、图片镜、没台词的。`sent-by-v0.25.1.json` 是 0.25.1 打开同一个项目真会发出去的提示词，由 `generators/zzShotDialogueReadBack.ts.txt` 在 v0.25.1 导出里录下（怎么放见文件头）；改完以后把新版本存过的项目再给它读一遍，用的也是这个。`electron/projects/shotDialogue.oldUser.test.ts` 读这两份 |
| `projects/v0.18.0-robot-example` | 0.18.0（源码提交见 manifest.json） | 在 v0.18.0 导出里跑 `generators/zzExampleTourGen.ts.txt`：那一版自己的新手引导从第一步演到最后一步 → `normalizePayload` → `createProject`/`saveProject` | 「示例：修好一个小机器人」：11 张有图的卡，图的地址还是那一版安装包里面的，盘上没有这些图；由 `electron/projects/robotExample.oldUser.test.ts` 走真实打开，核对 11 张图都落进项目、和随包原图一字节不差 |
| `projects/v0.25.0-timeline`、`projects/v0.25.1-timeline` | 0.25.0、0.25.1（源码提交见各自的 manifest.json） | 在那一版的导出里跑 `generators/zzTimelineGen.ts.txt`：那一版自己的素材转片段函数 → 真实编辑 store → normalizePayload → createProject/saveProject | 剪过的时间轴：三镜视频、一张压在视频下的图片、一张跨三镜的背景图、一张自己算一镜的图片、一段配乐、一段配音（只有一条声音轨，被旧版自己排到配乐后面）、三句字幕、一个转场，带素材文件；由 `electron/projects/timelineKeepOriginal.test.ts` 走真实打开、改一刀、存盘 |
| `projects/v0.25.1-multipage` | 0.25.1（源码提交见 manifest.json） | 在 v0.25.1 导出里跑 `generators/zzMultipageGen.ts.txt`：真实 `addCategory` / `addNodes` / `createGroup` / `buildClipFromAssetRef` → `normalizePayload` → `createProject`/`saveProject` | 默认「分镜」3 张视频卡（镜号 1–3）、自建页「第二集」（`cat-6`）2 张视频卡（无镜号）加 1 个包住两卡的组框（`categoryId: 'cat-6'`）、时间轴 2 段视频（`0-60`、`60-120`）；由 `electron/projects/v0251LegacyRoundtrip.oldUser.test.ts` 走打开 → 保存 → 重开，核对组框可见、分镜镜号与时间轴不变、第二集续号 4–5 且新增分镜为 6 不重号 |
| `projects/v0.25.1-area-edit-resaved` | 0.25.1（源码提交见 manifest.json） | `electron/projects/v0251LegacyRoundtrip.oldUser.test.ts` 最后一条第 1 步由新版存下的项目文件夹（底子是 `v0.24.1-readonly-open` 里的同一个项目），交给 v0.25.1 导出里的 `generators/zzAreaResaveGen.ts.txt`：那一版自己打开、改时间轴缩放、存一遍 | 只有 0.25.1 写出来的 `project.json`：三张卡，图片卡上有两版图和三条「改一块」记录（成了、断网没成、关窗时还在改）。由同一条测试核对：退回旧版用一阵，卡上一个字段不差，升回来还能对比和退回 |
| `projects/v0.24.1-multiturn-session` | 0.24.1（已发版打包 `Nomi.app`，Pi v4 会话格式，`header.v=4`、`storageVersion=1`） | 隔离临时 `userData/settings/projects` + 本机回环零花费假服务（`authType=none`），真实窗口新建项目完成 4 轮 Agent 对话后拷出 `.nomi/agent-sessions/` 的 jsonl（不含 trace 目录、字节未改，见 `manifest.json`） | 42 行、73,386 字节：1 条 v4 header + 17 条数组事务行 + 24 条单条记录，共 4 `nomi.input` + 4 `assistant` + 4 `nomi.ui.trace`（含否掉第 2 版、50 块预算、禁用霓虹色与俯拍修改）；由 `electron/agentLane/laneOldConversation.test.ts` 重开，核对人说的话条数、内容、顺序（界面读的和 pi 真发给模型的两路），老行一个字节不变，接着说一句再开还在 |
| `projects/main-77d70f23d-agent-task-card` | main 77d70f23d（不是发布标签；写这条记录的代码 v0.25.0..77d70f23d 无差异，核对命令见 manifest.json） | 在 77d70f23d 的源码上构建，跑 pb05 走查中文轨（隔离 profile、回环夹具、零花费），走查进行中把项目的 `.nomi/agent-sessions/` 拷出，只留会话 jsonl，字节未改 | 一份 Agent 会话：创作页和生成页各让 Agent 起草三镜并生成，`nomi.ui.task`（Agent 任务卡，2026-12-18 删）两条，挂在对话链中间；由 `tests/agent-runtime/lane-retired-task-note.test.mts` 重开，核对不投任务段、对话链不断、旧行原样留在盘上 |
| `projects/v0.25.1-canvas-log-damage` | 0.25.1（已发标签的源码构建，提交见 manifest.json） | 隔离资料目录、模拟钥匙串、不联网的真窗口：导入四张图，一张连到图片卡，另放两张画布上没有的进这张卡的参考区；三张图片卡写带电话、邮箱的提示词并改名；正常退出再打开，改名 0.3 秒后强行退出，重开后再改一次名，正常存盘；整个项目文件夹拷出，去掉小预览 | 被那一版弄坏的样子：四张图和卡上两张参考的地址是 `<path>`，电话、邮箱是 `«redacted»`；备份停在加后两张卡之前；图都还在盘上。`electron/workspace/canvasLogDamageRepair.oldUser.test.ts` 经真的读取打开（有备份、没备份各一遍），核对图、参考和字、不写盘；`tests/ux/canvas-log-repair.walk.mjs` 在真窗口里从打开一直走到补好出图。0.30.0 起随修补一起删 |
| `projects/v0.25.1-canvas-log-damage-edits` | 同上 | 同上，隔离真窗口：裁剪、旋转、翻转、切四格、拼总览图、在画板里放一张图画几笔，正常退出再打开，改名 0.3 秒后强行退出，重开后再改几次名，正常退出；整个项目文件夹拷出，去掉小预览 | 在 Nomi 里改出来的图和画板被弄坏的样子：这些图没有素材编号，备份停在做这些之前，只能靠文件名认。同一个测试和同一条走查读它：每张图各回到自己那个文件，画板如实显示丢失。0.30.0 起随修补一起删 |
| `projects/v0.24.1-builtin-voice`、`projects/v0.25.1-builtin-voice` | 0.24.1、0.25.1（源码提交见各自的 manifest.json） | 在那一版的导出里跑 `generators/zzBuiltinVoiceGen.ts.txt`：那一版自己的 `addNode` / `ensureArchetypeNodeMeta` / `applyArchetypeModeSwitch` / 任务结果转卡上结果 → `normalizePayload` → `createProject`/`saveProject` | 用自带配音「声音」（`nomi-audio`）做过的项目：没动过音色并已出声、换过音色和语速并已出声、只写了台词三张配音卡，加一张出过字的转写卡，带两段测试声音；由 `electron/projects/builtinVoiceRetire.oldUser.test.ts` 和 `tests/ux/tts-save-expected-kind-real.rehearsal.walk.mjs` 打开、换模型、再生成 |
| `projects/v0.25.1-text-node` | 0.25.1 正式版的真窗口（隔离资料、本机替身当模型、零花费） | 项目由脚本铺好；画布上的文本节点在窗口里新建、手打两句、点「续写」，关窗后把项目文件夹拷出，除根路径外一字未改 | 四个项目：续写写回待办 `todo`、高亮 `highlight`、表格 `table` 后没再碰的（那一版画面是空的，两句原文和续写都还在盘上），和变空以后打了一个字的 `typed-after-blank`（盘上只剩那个字，找不回来）；由 `src/workbench/generationCanvas/nodes/render/TextDocumentNode.browser.test.ts` 打开，核对看得见、接着打字一个字不少；真窗口走 `tests/ux/canvas-text-node-rich-blocks.walk.mjs` |
| `projects/v0.25.2-release-project`、`projects/v0.26.0-release-project` | 0.25.2、0.26.0（源码提交见各自的 `manifest.json`） | 在各自正式版代码导出里跑 `generators/zzReleaseProjectGen.ts.txt`：那一版自己的画布/时间轴 store、素材转片段、`normalizePayload` 与 `createProject`/`saveProject` 落盘，随后替换本机临时路径为占位符 | 默认分镜页 3 卡（1 图 + 2 视频）、自定义页「第二场」2 卡 + 1 组框、时间轴 2 视频 + 1 图 + 1 音 + 1 字幕 + 1 叠化，附随仓素材；由 `electron/projects/allOldProjectsRoundtrip.oldUser.test.ts` 随 `listOldProjectFiles()` 全量走「打开不写盘 → 保存 → 再打开」，且 `scripts/check-release-notes.ts` 门岗要求 0.26.0 起每个正式版必留真实项目样本 |

绝对路径落盘后统一换成占位符 `__OLD_USER_ROOT__`，测试把目录拷到临时位置时换回来，仓库里的文件从不被改动。生成器不带两样东西：锁文件（临时物），和同步基线 `workspace-sync-baseline.json`——它存的是清单内容的哈希，而清单里写着这台机器的绝对路径，换了根目录就对不上，只会在项目库里凭空报"另一台电脑改过"；基线只是缓存，缺了是正常状态。

`electron/projects/projectLocation.oldUser.test.ts` 单独核对 0.24.1。生成时 `V_RELEASE=v0.24.1`，`V_OUT` 指向不存在的绝对路径，保留原 Git 字节。只替换路径，不改登记中的 missing；原版和升级后都应认出失联卡，外盘接回时仍是同一项目。

本份样本从标签源码中提取了项目、登记、设置与原子写入模块。生成器在 Windows 隔离临时目录运行，使用这个标签的测试用持久化设置，目录接口指向合成用户。用 Node 的断言执行生成器的测试逻辑，实际文件均由 0.24.1 的产品函数写出。未使用发行版安装包，未模拟断电。九份 JSON 仅保留项目、备份、设置、登记和生成清单。

0.24.0 和 0.20.0 两份旧情境覆盖五件事：①什么都不做，三个项目（含应用数据目录里的）照常列出、读、存；②文件夹找不到了，卡片留着、登记不减、默认位置不被建回，改名后重开接回同一个项目；③默认位置在应用目录里，新建被拒、设置值原样，换成正常文件夹后新建成功；④挪出应用目录再打开接回，复制一份打开被拒、两边字节不变；⑤退回上一版，登记里每条的键集合和那个版本自己落的一致。任何一条不成立都是锁死老用户，停下上报。

## 画布生成节点（`canvas/`）

老项目**画布存盘片段**里生成节点的「方式」字段（`meta.archetype.modeId`）长什么样，用 0.24.1 自己的真实 store 写口造出来，不是手写的形状。

| 目录 | 谁落的 | 怎么落的 | 里面有什么 |
|---|---|---|---|
| `canvas/v0.24.1-mode-nodes` | 0.24.1 | 在 0.24.1 的导出里跑 `generators/zzCanvasModeGen.ts.txt`：真实的 `addNode` / `connectNodes` / `updateNode` + `applyArchetypeModeSwitch`（参数面板点分段）/ `copySelectedNodes` + `pasteNodes` / `disconnectEdge`，Agent 计划写入用 0.24.1 的 `buildPlannedNodeMeta`，最后 `readDocumentSnapshot()` 取存盘片段 | `canvas.json`（= 项目文件 `payload.generationCanvas`，原样）、`manifest.json`（每个节点在 0.24.1 里创作者怎么操作得到的 + 0.24.1 自己读它读出的方式 / 任务种类 / 钮状态） |
| `canvas/v0.24.1-retired-model-nodes` | 0.24.1 | 在 0.24.1 的导出里跑 `generators/zzRetiredModelNodesGen.ts.txt`：真实的 `addNode` + `ensureArchetypeNodeMeta` + `updateNode`，给节点选 2026-12-05 下架的 APIMart 模型（Nano Banana 第一代、Suno V5.5、Suno Sounds V5.5），`readDocumentSnapshot()` 取存盘片段 | `canvas.json`、`manifest.json`（每个节点选了哪个模型）。依赖照上面「重生成」的做法借主线 `node_modules`。`src/workbench/generationCanvas/store/retiredModelNodes.oldUser.test.ts` 读它 |

13 个生成节点：设计卡「生成方式按输入现算」★1c 的 8 种（`dc1`…`dc8`，其中 ⑥ 拆成 Agent 写改图 `dc6` 和 Agent 写首尾帧 `dc6b`）+ 4 个对照（`ctrl-*`：文生图无图、改图有图、文生视频、首帧有首帧），外加它们连着的来源图节点。节点 id 里的时间 / 随机数在生成时固定住了，重生成输出逐字节一致。分镜落地（`electron/` 里的 `multiShotCanvasLanding`）没有单独跑：它和 Agent 计划写的是同一份 meta 形状（`buildPlannedNodeMeta`），这里用后者。

重生成：

```
D=$(mktemp -d)                                  # 空目录
git archive v0.24.1 | tar -x -C "$D"
ln -s "$PWD/node_modules" "$D/node_modules"      # 或在导出里装依赖
cp tests/fixtures/old-user-data/generators/zzCanvasModeGen.ts.txt "$D/src/workbench/generationCanvas/store/zzCanvasModeGen.test.ts"
(cd "$D" && V_OUT="$PWD/../out" pnpm exec vitest run src/workbench/generationCanvas/store/zzCanvasModeGen.test.ts -t "lands generation")
# 把 out/canvas.json、out/manifest.json 放进 tests/fixtures/old-user-data/canvas/v0.24.1-mode-nodes/；先跑 pnpm run check:secrets
```

用法：`src/workbench/generationCanvas/store/canvasModeOldUser.{characterization,target,rollback}.test.ts`（读方式的口在 `tests/fixtures/old-user-data/canvas/canvasModeOldUser.testkit.ts`）——「今天的行为」特征测试（全绿）、「目标行为」测试（今天红的用 `it.fails` 登记并写明第几刀转绿）、「退回旧版本读得开」。

退回旧版本的手工一半（每次改造那一刀跑一次）：把主线读写后存回的画布片段写成文件，在 0.24.1 导出里用同一个生成器文件的第二段读回——`V_IN=<片段.json> V_MANIFEST=<夹具 manifest.json> V_REPORT=<输出> pnpm exec vitest run <生成器文件> -t "reads what"`，逐节点对 manifest 里录下的 0.24.1 读法；节点一个不少、方式读得出，除主线有意改了方式的格子外读法一致。

## Nomi 形态（`agent-form/`）

老用户本机 localStorage 里 Nomi 小球 / 浮窗 / 停靠那一串（键 `nomi:shell-agent-form:v1`，persist version 1，每页一个三值 `form` 加浮窗位置大小、小球位置），用 0.24.1 自己的 store 写口落出来，不是手写的形状。

| 目录 | 谁落的 | 怎么落的 | 里面有什么 |
|---|---|---|---|
| `agent-form/v0.24.1-local-storage` | 0.24.1（提交见 manifest.json） | 在 0.24.1 的导出里跑 `generators/zzAgentFormGen.ts.txt`：真实的 `setForm` / `setFloatRect` / `setBallPoint`，落完把那一串原样写出 | 四份：四页全小球、全浮窗、全停靠（3 种旧值 × 4 页 = 12 格），加一份各页不同（含一页没动过的默认）；每页的位置都不同，迁完逐页对得上才算没串页 |

重生成：同上面画布那段，把生成器拷成导出里的 `src/ui/app-shell/shell/zzAgentFormGen.test.ts`，`V_OUT=<目录> pnpm exec vitest run src/ui/app-shell/shell/zzAgentFormGen.test.ts`。

用法：`src/ui/app-shell/shell/agentFormStore.migrate.test.ts` 把每一串放进 localStorage 后让主线的 store 读：每页的摆法 + 收没收起对、此刻显示和升级前一样、位置大小原样；迁完落回去的那串再读一遍，逐字相等。

## 怎么跑

```
pnpm exec vitest run src/workbench/generationCanvas/store/canvasModeOldUser
pnpm exec vitest run electron/catalog/upgradeKeepsWorkingModels.test.ts
pnpm exec vitest run electron/catalog/modelDeclarationOldUser.test.ts electron/agentLane/modelRequestParity.test.ts
pnpm exec vitest run electron/projects/projectLocation.oldUser.test.ts
```

## 怎么给一个新版本补一份目录

1. 把那个版本的源码导出到一个空目录：`git archive <tag> | tar -x -C <空目录>`，装好依赖（或链接现成的 `node_modules`）。
2. 把 `generators/` 里要用的脚本复制进去，去掉 `.txt`，放到脚本里 import 的位置：`zzRelGen` 放 `electron/providerAdapter/zzRelGen.test.ts`；`zzRelNative`、`zzRelDeclared` 放 `electron/catalog/` 下；`zzRefLinkGen`（素材，输出目录由 `V_OUT` 给）放 `electron/assets/zzRefLinkGen.test.ts`；`zzProjectLibraryGen`（项目库，输出目录由 `V_OUT` 给、版本名由 `V_RELEASE` 给，如 `v0.24.0`）放 `electron/projects/zzProjectLibraryGen.test.ts`，导出里要带上 `tests/setup`、`tests/stubs`（0.24.0 的 vitest 配置用得着；0.20.0 没有 `tests/setup`，只有 `tests/stubs`）。（这里存成 `.ts.txt`，是为了不被本仓的测试和类型检查收进去。）
3. 用 vitest 跑那一个文件，输出目录由环境变量给：`zzRelGen` 用 `V_REL_ROOT`（可选 `V_MODELS`：JSON 数组，每项 `{modelKey, labelZh, kind}`），`zzRelNative` 用 `V_REL_ROOT`（读）和 `V_OUT`（写），`zzRelDeclared` 用 `V_OUT`，`zzProjectLibraryGen` 用 `V_OUT` 和 `V_RELEASE`。地址必须是 `http://127.0.0.1:39017`，Key 必须是假的。
4. 把输出目录整个放进 `catalogs/<版本>-<名字>/`（项目库放 `projects/<版本>-library/`）。先跑 `pnpm run check:secrets`，被拦就停下，不要绕过。
5. （目录类才有这一步；项目库和素材没有 `expected.json`，断言写在各自的测试里。）在**干净的主线检出**（不是改动分支）上录 `expected.json`：设 `NOMI_RECORD_OLD_USER_DATA=<本目录的绝对路径>` 和 `NOMI_RECORD_COMMIT=<主线提交的完整 40 位>`，把测试文件放进那个检出的 `electron/catalog/`，只跑 `-t "saved by an older release"` 那一组。录不出「每个已发布模式只发一次 POST」，说明夹具或脚本错了，先查，不要放过。录完把放进去的测试文件删掉。

主线以后有意改了目录版本或发出的请求，同样用这个办法重录，并在提交里写明为什么。

## 结果不明的画布 Run（`runs/`）

`runs/v0.24.0-canvas-unknown` 由 `v0.24.0`（`9f3bb3c575058156690c0663a6c88a0b28dfa2a2`）源码的 `setupCanvasShots`、`createCanvasShotRuns.submit`、真实 Run 仓库与提交出口落盘。只有供应商传输是假服务，在读取创建请求后丢掉回复；没有手写 Run 或占用索引。`manifest.json` 记录生成版本及身份。重放测试在 `electron/capabilityCore/appIntegrationCanvasShot.test.ts` 的 C7：拒绝新点击仍找得到原 Run，真人核对放行不发请求，下一次新意图只提交一次。

生成器是 `generators/zzLockExitGen.ts.txt`，复制到旧版导出的 `electron/capabilityCore/zzLockExitGen.test.ts`，设 `NOMI_OLD_RUN_OUT` 为输出目录、`NOMI_OLD_RUN_COMMIT` 为导出提交的完整 SHA，使用该导出的 vitest 运行。源码导出包含根目录 tsconfig、electron、src、scripts、tests/setup、tests/stubs，依赖可链接已有目录。只拷实际落盘的 `.nomi`；不包含活锁和任何用户资料，凭据机构仅使用测试假值。

`runs/v0.24.0-canvas-interrupted` 同样由上述 v0.24.0 源码运行 `generators/zzLockExitInterruptedGen.ts.txt` 生成：真实 POST 尚未回复时保存 Run，旧版第二次提交产生实际 `node_generation_in_flight`，由旧版画布 store 写进 `node.json`。未手写 Run/节点形状，复制时排除活锁。F10 回放在 `electron/capabilityCore/canvasOpenRuns.test.ts`：打开后成为结果不明；真人放行不发 POST，新的生成意图恰发一次。

## 内置目录声明快照（`curated/`）

`curated/v0.24.1-apimart` 由 `fb169414c1778e88bca35beacc0da9c54cb313d4` 的 `ensureBuiltinModelSeeds` 经真实目录写入函数落盘，再仅投影 APIMart 行，行内容未手写。没有凭据。生成器 `generators/zzCatalogSnapshot.ts.txt` 需要显式临时设置目录；`provenance.json` 记录来源。`apimartLatestContracts.test.ts` 对账每个旧身份、用户设置和旧音频映射。它证明目录兼容，不能替代真实旧作品的供应商执行验证。

### 分镜夹具生成与升级复验

把 `generators/zzStoryboardGen.ts.txt` 复制到那一版（v0.24.1、v0.25.1 或 v0.26.0）导出的 `electron/projects/zzStoryboardGen.test.ts`。设 `V_OUT` 为产物目录、`V_RELEASE` 为版本号（缺省 v0.24.1）、`V_SOURCE_REPO` 为含该 tag 的仓库，要带两张只有字的卡就再设 `V_WORDS_ONLY=1`；要两镜都点过同一个型号就设 `V_SHOT_MODEL`，连哪一家一起记下再设 `V_SHOT_VENDOR`（不设就只记型号，这时不带场次和参考卡），运行该文件。v0.26.0 起项目仓库只收「改哪一样」的命令，生成器按版本自己分。项目文件由那一版的仓库直接写进 `V_OUT`，脚本自己一个字不写；跑完用下面时间轴一节的同一条 `perl` 命令把根路径换成占位符。`manifest.json` 记录版本、来源提交、身份及编辑输入。地址为 example.invalid，不发送请求、不含凭据。

升级测试：`pnpm exec vitest run electron/projects/storyboard.oldUser.test.ts`。把夹具拷到临时目录后经真实主进程项目读取、renderer repository、hydration/service/store 打开；比较每镜与参考，项目文件字节和 mtime 不变，保存入口零调用。删除一个 durationSec 应红，恢复后绿。

### 示例项目夹具生成与升级复验

把 `generators/zzExampleTourGen.ts.txt` 复制到 v0.18.0 导出的 `electron/projects/zzExampleTourGen.test.ts`，在那份导出里装好依赖，设 `V_OUT` 为产物目录、`V_SOURCE_REPO` 为含这个 tag 的仓库，运行该文件。项目由那一版的引导自己搭出来，跑完把 `project/` 放到 `userData/Nomi Projects/robot-example/`，只换两处本机路径：项目位置换成 `__OLD_USER_ROOT__/userData/Nomi Projects/robot-example`；图片地址在测试里是源码目录 `…/src/workbench/onboarding/assets/robot/kid.jpg`，换成安装包里的样子 `file:///Applications/Nomi.app/Contents/Resources/app.asar/dist/assets/kid-Bv5PJ3l5.jpg`（文件名后面那 8 位是打包时算的，这里统一写同一个，不是那一版安装包里的真值）。

升级测试：`pnpm exec vitest run electron/projects/robotExample.oldUser.test.ts`。从 `resources/onboarding-demo/` 删掉任何一张图应红，放回后绿。

### 时间轴夹具生成与升级复验

把 `generators/zzTimelineGen.ts.txt` 复制到 v0.25.0（或 v0.25.1）导出的 `electron/projects/zzTimelineGen.test.ts`，在那份导出里装好依赖，设 `V_OUT` 为产物目录、`V_RELEASE` 为 `v0.25.0`（或 `v0.25.1`）、`V_SOURCE_REPO` 为含这两个 tag 的仓库，运行该文件。项目文件由那一版的仓库直接写进 `V_OUT`，脚本自己一个字不写；跑完用 `perl -pi -e 's{\Q$ENV{V_OUT}\E/library}{__OLD_USER_ROOT__/projects}g' "$V_OUT"/project/.nomi/*.json` 把里面记的本机目录换成占位符。每一段的位置、长短、排法都是那一版自己算的，素材是 `tests/ux/fixtures` 里的测试文件，不发送请求、不含凭据。

升级测试：`pnpm exec vitest run electron/projects/timelineKeepOriginal.test.ts src/workbench/timeline/kernel/timelineSavedForm.test.ts`。前一份拷到临时目录后经真实打开和自动保存改一刀，没改到的逐字节相同，存十次旁边也不多出原文件；后一份逐份核对读进来再存回去不变。真窗口里打开不写盘见 `tests/ux/open-writes-nothing.walk.mjs`。

退回 0.25.1 再保存也要验。用独立副本打开 `projects/v0.25.1-timeline`，在新版把第一镜调成横版、竖版和方版三种构图，分别设不同的缩放和偏移，停在方版后保存。用 0.25.1 打开同一份，改两次文稿，每次等保存完成。回新版后核对新文稿、三种画幅的取景和最后查看的画幅。只打开时，项目文件应逐字节不变。再主动删掉副画幅，重复往返，已删的不能复活。

`pnpm exec vitest run electron/workspace/workspaceTimelineAspects.test.ts` 检查上述保存边界。0.25.1 回存时只认识主画幅，兼容数据随同一份 `.nomi/project.json` 原子写入顶层 `timelineAspectsV1`。原有单画幅工程不增加字段。旧版换了素材、删了镜头或改过主画幅取景时，保留旧版这次的修改。这个测试用旧版写出的字段形态复现覆盖，发版前仍用安装版往返核验。

### 自带配音夹具生成

把 `generators/zzBuiltinVoiceGen.ts.txt` 复制到 v0.24.1（或 v0.25.1）导出的 `electron/projects/zzBuiltinVoiceGen.test.ts`，在那份导出里装好依赖，设 `V_OUT` 为产物目录、`V_RELEASE` 为那一版的标签、`V_SOURCE_REPO` 为含这两个 tag 的仓库、`V_SOUND` 为 `electron/providerAdapter/__fixtures__/certification-media/valid.wav`，运行该文件；路径换占位符的命令同上面时间轴那段。不发送请求、不含凭据。

## 匿名统计的同意与待发队列（`telemetry/`）

`telemetry/v0.24.1-outbox` 由 0.24.1（`21beebc789803925e2540d1eb4bd3e6255790673`）自己的 `writeTelemetrySettings` 与 `recordTelemetryEvent` 落盘：在 0.24.1 的 `electron/` 导出里用 tsx 跑 `generators/zzTelemetryOutboxGen.ts.txt`（显式临时设置目录、不配接收地址，什么都不发出去）。里面是开着统计、同意过告知范围 2 的设置文件，和 6 条当时各发送口形状的待发事件（生成完成带写死的 `attemptCountBucket`、没有补丁位）；`manifest.json` 记来源。没有内容、没有凭据，会话 id 是生成时随机的。回放在 `electron/telemetry/telemetryOutbox.test.ts` 的「0.24.1 开着统计」一条：升级后不重新确认、旧形状待发读出即丢不抛、新事件照常入队。

## 默认生成模型（`generation-defaults/`）

设置里「新建节点默认用哪个模型」的存盘文件 `generation-model-defaults.json`，用那一版自己的真实写口（`writeGenerationModelDefaults`）落盘。`model-catalog.json` 是同一版真实目录写口（`mutateCatalog` 空事务）落的空目录，只为让 `seedOldUserData` 认出这是一份设置目录；内置种子开机时会自己补，不进夹具。没有 Key、没有地址。

| 目录 | 谁落的 | 怎么落的 | 里面有什么 |
|---|---|---|---|
| `generation-defaults/v0.24.1-four-rows` | 0.24.1（已发版；提交见 manifest.json） | 在 0.24.1 的导出里跑 `generators/zzGenerationDefaultsV1Gen.ts.txt` | `schemaVersion: 1`，四类任务（文字出图 / 改图 / 文字出视频 / 图片出视频）各手选一个模型。11-28 起（SG-3）读到它不迁移、两行回到「自动」 |
| `generation-defaults/main-by-scene` | 主线 #1761 起、2026-12-05 删「按场景细分」之前的版本（未发版；提交见 manifest.json） | 在那一版的仓库根跑 `generators/zzGenerationDefaultsGen.ts.txt` | `schemaVersion: 2`，图片 / 视频两行手选过，另带「按场景细分」里选的改图、图片出视频（`byTaskKind`，没有读者用它挑模型） |

用法：`electron/settings/generationModelDefaults.oldUser.test.ts`（读设置的结果、读盘不回写、下次保存后的样子）；`src/workbench/settings/DefaultGenerationModelsSection.test.tsx`（`main-by-scene` 的文件经桥进渲染层，设置页只出两行、显示原值）。界面上看：`node tests/ux/ui.mjs up --vendor fake-apimart --data main-by-scene`，再 `goto model-settings` 点「AI 策略」。

## 导出任务（`export-jobs/`）

升级前留在项目里的导出记录，用旧版本自己的真实函数落盘，不是手写的形状。0.25.1 有一条「录屏导出」的路（渲染层录 WebM，再转成 MP4），新版删掉了；这份证明升级后老记录有明确的结局。

| 目录 | 谁落的 | 怎么落的 | 里面有什么 |
|---|---|---|---|
| `export-jobs/v0.25.1-screen-recorded` | 0.25.1（提交见 manifest.json） | 在 0.25.1 的导出里把 `generators/zzExportJobsGen.ts.txt` 放成 `electron/export/zzExportJobsGen.test.ts` 跑（`V_OUT` 是落到哪、`V_COMMIT` 是那一版的提交）：一次录屏导出真的转完，一次在录到一半时停住 | `manifest.json`（当时的项目目录、项目号、两个任务号）、`jobs/<任务号>/`（两份任务记录；没做完那份还有录到一半的 `input.webm`）、`exports/` 下做完的那份 MP4 |

用法：`electron/export/exportJobs.oldUser.test.ts` 把它拷进一个真项目，换掉项目目录、项目身份和成片的修改时间，再用新版打开：没做完的变成「失败，可以重新导出」，做完的照样在，之后还能再导一次。
