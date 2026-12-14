# 设计卡 · 秘塔 Metaso 内置供应商

立项 2026-12-14 ｜ 接口与价目核对 2026-12-15 ｜ 责任线为模型目录与生成链路，Mac 协调人负责实机抽样。

**目标**　创作者主动选择秘塔后，能用同一个账户从提示词、参考素材做到可复用的成片，提交前知道预估是否可靠，提交后查得到产物和实际用量。本文是实施与验收合同，当前交付仅含设计卡。

### 功能分类

- [x] 花钱
- [x] 长跑 / 可打断
- [x] 数据格式
- [x] 新界面 / 改交互（沿用设置、生成框和任务中心）
- [x] Agent 行为
- [x] 大数据量 / 画布 / 长列表
- [x] 生成效果
- [x] 新增功能 / 性能

## ★0 先查别人

1. [秘塔原生与兼容协议](https://metaso.cn/minimax-h3/api-docs/llms.txt) L44–62、2451–2488、[公开价目](https://metaso.cn/api/h3/prices) · 原生 `/api/minimax/v2/*` 是这条创作流程的最佳入口，能串起独立增强、再生成、生图、终态轮询与逐单用量。Ark `/api/v3/contents/generations/tasks` 用角色数组、返回 `id` 和 `content.video_url`，通用 Generic `/api/v1/video/generations` 用分开的 URL 字符串数组、返回 `metadata.url`，OpenAI `/api/openai/v1/videos` 用 `input_reference` 或表单。兼容协议的查询与幂等空间各自独立，均无回调 · **确认了**只用原生协议，所有任务按创建协议恢复，桌面端由轮询覆盖终态。
2. `electron/catalog/minimaxOfficial.ts:32`、`electron/catalog/apimartVendor.ts:48`、`apimartVideos.ts:427`、`apimartTexts.ts:264`、`agnesVendor.ts:4`、`agnesVideos.ts:53`、`agnesImages.ts:56`、`builtinVendorSeeds.ts:116`、`seedBuiltins.ts:328`、`src/config/knownVendors.ts:94` · MiniMax 官方档案用 `minimax-h3-official-content` 组装 `content[]`。APIMart 分开声明 `credentialProbe`、`accountBalance`、`publicPricing`，将 `MiniMax-H3-Context-IR` 与 `MiniMax-H3-Regeneration` 设为独立操作。Agnes 分开声明视频和图片映射，播种与发布共读 `CURATED_VENDOR_CONTRACTS`，设置读 `KNOWN_VENDORS` · **改了**直接套用官方转换的方案。保留角色编码，按档案决定混用、比例和输出类型，秘塔图片也走异步查询。
3. [秘塔鉴权、任务状态与错误处理](https://metaso.cn/minimax-h3/api-docs/llms.txt) L64–81、1490–1497、3678–3690，`electron/catalog/minimaxOfficial.ts:89`、`electron/vendor/vendorHttp.ts:193`、`electron/spendConfirmGrant.ts:60`、`electron/capabilityCore/mcpGateConfirmation.ts:102`、`scripts/check-i18n-no-cost-claims.mjs:52` · 官方 MiniMax 映射以任务号取回结果。秘塔同参同 `Idempotency-Key` 复用原任务，明确失败才适用预扣退还规则。Nomi 区分未知报价和已知小计，一批批准一次 · **确认了**提交身份、授权凭据、结算证据分别保存，超时先对账，界面区分退款规则与到账事实。
4. [公开价目快照](https://metaso.cn/api/h3/prices)（2026-12-15）、`electron/shared/contracts/vendorPricePreview.ts`、`electron/spendQuote.ts` · H3 六行费率、输入图、Context IR 和 H3-Image 可按最终参数在本地计算。**确认了不逐次询价**。秘塔只向 D-1213 的唯一带日期本地价表提供数据。HappyWan、Seedance 和 `fast_mode=true` 优先队列由 Mac 协调人后续一次性采样入同表，入表前提示「估不出」并允许提交，完成后查实际用量与流水。

出口：`electron/catalog/credentialProbePolicy.ts:59`、`electron/spendConfirmGrant.ts:60`、`electron/capabilityCore/mcpGateConfirmation.ts:102` · `credentialProbePolicy` 只调声明 `cost: "free"` 的余额探测，限流后可稍后刷新，草稿保留。估算不确定先提示再允许继续（warn before allow when estimate uncertain），用户可取消或改参数重发 · 确认沿用 `spendConfirmGrant` 的逐批授权与 `spendConfirmationMessage` 的已知、部分未知、全未知三态。取消不授权，改参只在本地重算，单镜不多弹一次。

## ★1 用户怎么用

当我在画布上接续上个镜头时，我想选秘塔做一张首帧、试出一段视频，再决定要不要增强或升到 2K，以便只为选中的操作提交任务。

1. 在模型设置中打开「秘塔 / Metaso」，从 [H3 控制台](https://metaso.cn/minimax-h3-console) 接入自己的账户。保存只查余额，另查账户可用模型。
2. 在原模型选择器里选渠道、型号和模式。新手从 H3 文生视频的具体比例起步，熟手可选素材、尾帧、声音和高级参数。
3. 需要改图时按顺序放入参考图，选尺寸和格式。生图成功后把同账户文件用作首帧，也可直接从已有素材开始。
4. 需要审稿时单独执行 Context IR，编辑回填文本。H3 视频的随片增强默认关闭，开关值始终显式发送。只选独立增强时不创建视频。
5. 发送键显示本地预估的点数和价表日期。改参数立即本地重算。H3 达到 16 秒时，行内和提示气泡都写「超过 15 秒整条按双倍计」。缺价时先显示「估不出」，仍可点击发送。手动单镜无额外弹窗，批量或 Agent 在原确认卡核对范围。
6. 从任务中心继续看进度、停止或恢复。将成片和尾帧保存进项目，符合条件的 768P 有声结果可另选 2K 再生成，完成后按任务号核对 `usage` 与 `transactions`。

**真实任务脚本（待走查）**　A. 新账户以「清晨茶园，镜头缓慢向前」做 4 秒横屏短片，重开项目播放。B. 用本人产品照、包装照和背景照编辑主图，串联首尾帧、参考图和独立扩写，再用有声 768P 成片升到 2K。C. 旧项目保留 APIMart 节点，另用现场录音做 HappyWan 45 秒纯音频参考，切换 Seedance 2.5 核对 30 秒边界。A 为单片实机样本，B/C 为完整走查目标，不自动发起额外订单。

**边界与已知坑**　不代开账户、不代充值、不代上传到第三方、不自动切渠道。相同显示名不代表相同参数。静音片不能升 2K，只有签名链接不能保证重开可用，取消等待也不能推断远端已取消。

| 场景 | 证据 | 必须满足的断言（均待验证，空样本失败） |
|---|---|---|
| A · 文生视频 | 回环收件、项目文件、Mac 单片记录 | ★9 的 H3 请求逐字段相等，重开项目能播放本地成片。Mac 实机另验 `480p 4s`、27.28 credits 和流水。 |
| B · 编辑、增强与升清 | 回环请求及回读 | 三图编辑产物可接首帧。独立 Context IR、2K 源任务和源文件各命中 ★9 一份精确报文，分别取回文本、两条 2K 成片。 |
| C · 切换渠道与边界 | 回环收件、`upgrade-path` | HappyWan 2s 单尾帧与 45s 纯音频各收一份精确请求。Seedance 2.5 的 30s 可发、31s 零创建。APIMart 请求与旧默认项差异为 0。 |
| 报价与提示 | 中英发送键、提示气泡、HTTP 记录 | 768P 的 15s/16s × 5/6 张图逐格核对「价格快照与核账」表的点数和 2026-12-15 日期。≥16s 两处均显示「超过 15 秒整条按双倍计」。连续 20 次改参，估算与价目 HTTP 请求均为 0。 |
| 授权与重放 | 手势、弹窗、回环订单计数 | 缺价先警告，点击仍能提交，单镜额外确认弹窗为 0。超时后同 UUID 重试只创建 1 单，409 保留原键，未授权创建数为 0。 |

### ★1b 连带界面

| 入口 | 用户看到的事实与下一步 |
|---|---|
| 设置、模型选择器 | 连接状态、余额读取时间、账户可用型号、渠道。连接失败可重查或返回设置，原选择保留。 |
| 画布、分镜、批量卡 | 显示真实模式、媒体位、整数时长、本地点数与价表日期。超限定位到具体素材。增强只回填可编辑文本，升清指向源片。 |
| Agent / MCP | 回执「已提交提示词增强 / Prompt enhancement submitted」与「已提交视频生成 / Video generation submitted」分开，附模型、任务号和可查入口。只在产物就绪后报完成。 |
| 任务列表、通知、错误卡、撤销 | 同一任务展示排队、生成、取消中、待核实或已保存。通知跳回该项。撤销只改变画布，远端任务仍从任务中心查看。 |

### ★1c 老用户与新安装

- **新安装默认值零变化**。只增加可主动选择的内置连接，保持原推荐顺序、APIMart 推荐标记、默认供应商、默认模型、首次启动与自动选模规则。未配置的秘塔连接不参与执行选择。
- **APIMart 和现有用户零行为变化**。不迁移项目、节点、映射、密钥、快捷入口、历史订单、模型别名或启停状态。保留手改地址、删除记录及 `suppressedBuiltinModels`。遇到同名自建连接，按归属与官方地址核验，不能接管、改写或借用凭据。
- `applyBuiltinSeeds` 仅补归属明确的新行，重复启动无漂移。升级失败仍可沿原连接工作。回退后原项目、模型和已落地媒体可读，新型号无法执行时保留参数与记录，可手选可用渠道。以 `tests/fixtures/old-user-data/` 下的 `builtin-connection`、`catalogs`、`generation-defaults` 和 `canvas` 生成升级前、两次启动后、回退后的 `upgrade-path` 对照，禁用真实凭据。

## ★2 谁说了算

按 `docs/engineering/concept-owners/` 核对六组职责。主进程持有连接、执行与账务事实，渲染进程和 Agent 只消费投影。

| 事实 | 唯一写入者与消费者 |
|---|---|
| 连接与可用性 | `catalog.builtin-connection-scope`、`catalog.credential-availability`。在 `electron/catalog/builtinVendorSeeds.ts` 注册 `metaso`、裸域 `https://metaso.cn`、Bearer、`credentialMode: "direct-key"` 和只读探针。按内置归属、官方源、有效凭据及发布契约判就绪。实际运行沿用系统 `safeStorage`，前端只收状态。 |
| 展示和身份 | `settings.known-vendor-credential-form` 复用设置表单。`src/config/knownVendors.ts` 和 `src/assets/vendor-logos/index.ts` 承载双语名称、控制台链接与图标，名称和图标由 Mac 协调人拍板。`electron/catalog/seedBuiltins.ts` 从模型声明派生映射。`electron/shared/modelCanonicalIds.ts` 管跨渠道归一，`electron/catalog/seedModelIdentity.ts` 管生命周期。 |
| 模式与参数 | `generation.variant-resolution`、`generation.parameter-reference-contract`、`generation.parameter-admission`。按供应商、模型、变体与模式读同一档案，`compileParameters` 为 UI、Agent、MCP 提供相同约束。 |
| 提交与恢复 | `generation.provider-bootstrap` 装配就绪项，`production.shot-generation-ownership` 认领单镜。Run 保存意图、原渠道、参数指纹、任务号和状态，后台按原任务追到终态。窗口消失不代表用户取消。 |
| 余额和价格 | `catalog.vendor-account-balance` 的 `balanceReader` 串行查余额。**D-1213 独占带日期本地价表和报价契约**，`spend.price-estimate-keys` 从最终请求投影计价字段。秘塔仅交价表数据，发送键与确认卡读同一结果，显示点 / credits 和价表日期。 |
| 批准与回执 | `spend.confirmation-requirement` 判定是否问人。主进程核验原手势或批次授权，任务中心只凭远端终态和流水更新实际用量。 |

入口复核用 `git grep -n -E 'buildProfileHttpRequest|createCatalogGenerationProvider|spendConfirmationRequirement' -- electron src`，覆盖手动发送、分镜、Agent、MCP、报价与任务恢复。实施前重跑 `node scripts/door-map.mjs buildProfileHttpRequest createCatalogGenerationProvider spendConfirmationRequirement`，逐入口比对实际发出的报文和最终回执。

## ★3 源头无错与单源演进

**只走一条目录驱动的通用协议路径**。以 `HttpOperation` 声明秘塔 `/api/minimax/v2/*` 的操作。手动调用由 `electron/runtime.ts` 的 `executeProfileOperation` 执行，语义生成由 `electron/capabilityCore/apimartGenerationProvider.ts` 的 `CatalogGenerationProvider`（工厂 `createCatalogGenerationProvider`）执行。两入口共用 `electron/catalog/profileHttpRequest.ts` 的 `buildProfileHttpRequest`、`electron/tasks/requestTransforms.ts` 的命名转换、封存请求体与 `sendProfileJson`。**runtime、provider 与 `electron/capabilityCore/generationProviderBootstrap.ts` 中秘塔专属协议分支为零**。不注册第二个执行器，不走兼容网关或厂商 MCP 旁路。

1. **身份与形状**。目录中 H3 归 `minimax h3`，增强与再生成的目录键独立，线上均发 `MiniMax-H3`。Seedance 2.0 三档作为可选变体，2.5 单列。变体决定精确线上 ID，渠道决定档案，不能只凭名称命中另一家。参考 `electron/shared/videoCapabilities/` 下 `minimaxH3Apimart.ts`、`minimaxH3Regeneration.ts`、`happywan.ts`、`seedanceApimart.ts`、`seedance25Apimart.ts` 的结构，保留原渠道行为。
2. **参数与转换**。模式用可判别联合表达，角色、数量、依赖、尺寸和时长在上传与批准前校验。首尾帧与参考图混用单列合法模式，源任务与源视频二选一。从 MiniMax 官方转换中提取纯函数，让各档案共用媒体编码。原转换会拒绝混用并强制自适应，`electron/catalog/apimartMinimaxH3.ts` 也拒绝混用，均不能直接套用。转换须同步、纯且幂等，二次校验已成形的 `content[]` 不重包，不接受旁路注入。批准哈希命中原封存体才可提交。
3. **现有缺口**。通用 provider 的模式表缺 `prompt_refine`，恢复声明中 `submitIdempotency` 与 `cancel` 当前均为 false。按操作声明补齐通用文本结果、取消、幂等与附属产物能力，按实际任务判定，不给图片误报可取消。新增声明与读取方同步验收，不改其他渠道默认行为。
4. **素材**。同类按输入顺序编号。验证公网 URL、内联数据和同账户文件引用，跨账户不得透传文件 ID。按最终 UTF-8 JSON 算 64 MiB，超限给出压缩或换本人已授权公网链接的操作，不静默删素材。
5. **计价与恢复分开**。参数编译后只把计价字段交给 D-1213 本地计算。草稿、改参、发送、恢复均不发估算或价目 HTTP 请求。终态轮询和任务后的 `usage`、`transactions` 读取独立于预估，缺价也须留实际回执。

### 范围拆分与交付顺序

**PR1 → PR2 → PR3，本轮发版前全部交齐并验收，合进 main 不等于发版。** 每个 PR 正文写明「本 PR / 下一 PR」，按矩阵列出本次交付与下一步。PR3 的下一步是三份合验和发版检查。

| 顺序 | 交付边界 | 验收重点 |
|---|---|---|
| PR1 通用层 | `vendorHttp` 在首次发送前绑定单个 UUID 作为 `Idempotency-Key`，按操作声明启用重试、取消与恢复，补 `prompt_refine` 模式和文本回读。 | APIMart 与现有渠道的请求头、请求体等报文字节完全一致，不注入新头或改变重试行为。 |
| PR2 秘塔、H3 与图片 | 内置播种、连接、余额、可用模型、任务与结算。H3 覆盖 `t2v`、`first`、`firstlast`、`ref`、`firstlast+ref`，独立 Context IR、2K 再生成（`source_task_id` 或 `base_video` 文件）、`MiniMax-H3-Image`。 | 核对 H3 快照数据、完整报文、下载重开和逐单回执。 |
| PR3 HappyWan 与 Seedance | `happywan` 2–45s、单尾帧、纯音频参考、`seed`，以及 `seedance-2.0-mini`、`seedance-2.0-fast`、`seedance-2.0`、`seedance-2.5`。 | 变体、角色和上下界逐一收件，未入表时告知后可发，完成后查实耗。 |

**三份 PR 均不得改动** D-1213 的价表实现、归属或报价契约，以及画布参考投影与参数控件（`NodeParameterControls` 等参考映射层）。仅通过已有声明接入，秘塔只提交价表数据。不得接触任何真实 API 密钥。

## 模型接入

### R5.1 官方能力矩阵

出处的行号对应 2026-12-15 获取的 `llms.txt`。「本 PR」指该行标注的实施 PR 应交付的内容，编号对应上方拆分顺序，当前均待实施和实测。共用能力由首次接入的 PR 交付，后续型号复用。下表中「视频创建」统一为 `POST /api/minimax/v2/video_generation`。固定比例为 `21:9`、`16:9`、`4:3`、`1:1`、`3:4`、`9:16`。引用数量不含提示词。

| 官方能力 | 出处 | 精确请求、限制与结果 | Nomi 落点 | 状态 / 后续 |
|---|---|---|---|---|
| 创建幂等与重放 | [请求头 L68–75、冲突 L3678–3690](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 首发前绑定一个 UUID，重试同体同键。同键异参 409 保留原键并停发。 | `vendorHttp` 与 Run 持久化 `Idempotency-Key` | 本 PR · [PR1](../../docs/plan/2026-12-14-metaso-builtin-vendor-design-card.md#范围拆分与交付顺序) |
| 取消与恢复能力 | [任务集合 L1423–1497](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 按操作声明可取消、可恢复和提交幂等能力，按原任务号恢复。 | 通用 provider 能力声明与读取 | 本 PR · [PR1](../../docs/plan/2026-12-14-metaso-builtin-vendor-design-card.md#范围拆分与交付顺序) |
| 文本增强模式 | [独立增强 L806–843](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 文本结果独立回读，不触发视频创建。 | 通用模式表 `prompt_refine` | 本 PR · [PR1](../../docs/plan/2026-12-14-metaso-builtin-vendor-design-card.md#范围拆分与交付顺序) |
| 账户可用模型 | [模型矩阵 L142–175](https://metaso.cn/minimax-h3/api-docs/llms.txt) | `GET /api/minimax/v1/models` 读 `data[].id`、`owned_by`。空列表、读取失败和未配置分开表示。 | 设置和模型可用性投影 | 本 PR · PR2 |
| 素材与角色 | [输入规范 L225–252](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 公网 HTTP(S)、Base64 Data URI、`mm_file://<file_id>`。视频类文本为 `{type:"text",text}`，媒体为 `{type:"image_url",image_url:{url},role}`，视频、音频分别换为 `video_url`、`audio_url`。按序引用图片1、视频1、音频1，可加 @。 | 参考输入通道、角色数组合并字段、发送前检查 | 本 PR · PR2 |
| H3 素材规格 | [素材硬性规格 L229–235](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 图 JPG/JPEG/PNG/WebP/HEIC/HEIF ≤30 MiB，单边 256–5760 px。视频 MP4/MOV、H.264/H.265、AAC/MP3，≤50 MiB，单边 256–5760 px。图和视频宽高比 0.4–2.5。音频 WAV/MP3/M4A ≤15 MiB。音视频单段 2–15s，分组总长见各型号。 | 素材元数据预检 | 本 PR · PR2 |
| MiniMax-H3 文生、图生 | [视频创建 L302–333](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 视频创建，`model: "MiniMax-H3"`，`content[]` 至少一条非空文本。纯文本或 `first_frame`、`last_frame` 各至多 1 张。必填 `ratio`，文生禁止 `adaptive`，图生和参考可用自适应或固定比例。 | H3 档案，`text_to_video`、`image_to_video` | 本 PR · PR2 |
| H3 多模态参考 | [模型矩阵 L164、角色 L320–322](https://metaso.cn/minimax-h3/api-docs/llms.txt) | `reference_image` ≤9 张，`reference_video` ≤3 段合计 ≤15s，`reference_audio` ≤3 段合计 ≤15s。音频不能单独参考，须有图或视频。 | 参考模式的分组计数与依赖校验 | 本 PR · PR2 |
| H3 首尾帧 + 参考图混用 | [混用示例 L565–624](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 首尾帧与 `reference_image` 共 ≤9 张，同请求禁视频和音频。两帧加 7 张可发，另加 1 张拦下。 | 混合模式、共用媒体编码 | 本 PR · PR2 |
| H3 清晰度、时长与开关 | [Body L322–331](https://metaso.cn/minimax-h3/api-docs/llms.txt) | `resolution` 为 `480p`、`512p`、`768P`、`1080p`、`2K`，`duration` 整数 4–30s，2K 为 4–15s。`fast_mode` 优先通道、`generate_tail_frame`、`aigc_watermark` 默认 false。`context_ir_enabled` 始终显式序列化为 JSON 布尔值 `true` 或 `false`，默认 `false`。 | 增强开关、优先队列、尾帧和水印。≥16s 行内和提示气泡均显示「超过 15 秒整条按双倍计」 | 本 PR · PR2 |
| H3 声音 | [无声规则 L341–344、689–742](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 顶层 `generate_audio` 只收 JSON 布尔值，默认 true。五种模式均可 false，移除全部音轨，费用相同，无音轨成片不能用于 2K 再生成。 | 声音开关、产物音轨事实与升清资格 | 本 PR · PR2 |
| MiniMax-H3-Context-IR | [独立增强 L806–843](https://metaso.cn/minimax-h3/api-docs/llms.txt) | `POST /api/minimax/v2/h3_context_ir`，`model: "MiniMax-H3"`、同角色 `content[]`、`duration` 4–30s、`ratio` 同 H3。无 `resolution`、无 `fast_mode`。按视频任务号查询，`task_type=h3_context_ir`、`modality=text`、`task.content.prompt`。 | `promptRefineOnly`、`prompt_refine`、可编辑文本回填 | 本 PR · PR2 |
| MiniMax-H3-Regeneration · 源任务 | [再生成 L1048–1074](https://metaso.cn/minimax-h3/api-docs/llms.txt) | `POST /api/minimax/v2/video_regeneration`，`model: "MiniMax-H3"`、`resolution: "2K"`，可选 `aigc_watermark` 默认 false，省略 `fast_mode`。仅传 `source_task_id` 作为来源，须同账户、7 天内、成功、有声 768P、≤15s，部分账户需白名单。 | 成片操作、源任务选择与权限提示 | 本 PR · PR2 |
| MiniMax-H3-Regeneration · 源文件 | [源片规格 L1082–1097](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 同端点，来源改为 `content[]`，与任务号互斥。查询源任务加 `return_result_prompt=true`，读 `task.result_prompt` 为最终文本，带原有全部素材和原角色，最后加唯一 `role: "base_video"`。源片有音轨、24 fps、宽高均为 32 的倍数、面积 768×768 至 768×1344、107–362 帧且步长 17、≤15s。结果 `task.task_type=regeneration`。 | 源片导入、媒体探测、结果来源记录与 2K 预览 | 本 PR · PR2 |
| happywan 文生、首帧、单尾帧、首尾帧 | [HappyWan L1837–1871](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 视频创建，`model: "happywan"`，恰一条非空 text，建议 ≤25,000 字符。`duration` 整数 2–45s，`resolution` 为小写 `480p`、`720p`（默认）、`1080p`。独立 `first_frame`、独立 `last_frame`、`firstlast` 各帧 ≤1，`ratio` 默认 `adaptive`，首尾帧也可选固定比例。 | HappyWan 四种输入方式与比例选择器 | 本 PR · PR3 |
| happywan 多模态与纯音频参考 | [HappyWan 输入规格 L1879–1887](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 与帧模式互斥。`reference_image` ≤50，240–8000 px、≤30 MiB。`reference_video` ≤10，240–4096 px、24–60 fps、≤200 MiB。`reference_audio` ≤10、≤15 MiB，可独立参考。音视频单段 2–45s，每类合计 ≤45s。图和视频长短边比 ≤8:1，总素材 ≤70。 | 多模态参考、音频独立入口、分组容量 | 本 PR · PR3 |
| happywan 控制项 | [扩展参数 L1861–1870](https://metaso.cn/minimax-h3/api-docs/llms.txt) | `model_parameters.generate_audio` 布尔默认 true、`model_parameters.seed` 整数 0–2147483647、`model_parameters.output_format` 仅 `mp4`。顶层 `aigc_watermark` 与 `generate_tail_frame` 默认 false。无优先、增强或再生成。 | 嵌套参数映射，保留 0 与 false | 本 PR · PR3 |
| Seedance 共用模式 | [Seedance L2118–2154](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 视频创建，至少一条非空 text。素材格式和单段规格同 H3，图片单边下限改为 300 px，各组数量与总时长见各变体。可文生、首帧、首尾帧或多模态参考，首尾帧不能混参考图。必填 `ratio`，文生传固定比例，图生和参考可选 `adaptive`。`generate_tail_frame` 默认 false，`aigc_watermark` 省略或 false。无优先、增强或再生成。 | 共用模式及角色约束，按变体发精确 `model` | 本 PR · PR3 |
| seedance-2.0-mini | [四款对照 L2155–2162](https://metaso.cn/minimax-h3/api-docs/llms.txt) | `480p`、`720p`，整数 4–15s，图 ≤9、视频 ≤3 合计 ≤15s、音频 ≤3 合计 ≤15s。 | Seedance 2.0 Mini 变体 | 本 PR · PR3 |
| seedance-2.0-fast | [四款对照 L2155–2162](https://metaso.cn/minimax-h3/api-docs/llms.txt) | `480p`、`720p`，整数 4–15s，图 ≤9、视频 ≤3 合计 ≤15s、音频 ≤3 合计 ≤15s。 | Seedance 2.0 Fast 变体 | 本 PR · PR3 |
| seedance-2.0 | [四款对照 L2155–2162](https://metaso.cn/minimax-h3/api-docs/llms.txt) | `480p`、`720p`、`1080p`、`4k`，整数 4–15s，图 ≤9、视频 ≤3 合计 ≤15s、音频 ≤3 合计 ≤15s。4k 为小写，保留 HEVC 原片。 | 标准变体、预览解码检查及打开原片 | 本 PR · PR3 |
| seedance-2.5 | [矩阵 L169、参数 L2139–2162](https://metaso.cn/minimax-h3/api-docs/llms.txt) | `480p`、`720p`、`1080p`，整数 4–30s，图 ≤30、视频 ≤10 合计 ≤30s、音频 ≤10 合计 ≤30s，总数 ≤50，允许纯音频参考。 | 2.5 独立档案与声音参考通道 | 本 PR · PR3 |
| MiniMax-H3-Image 文生图、单图和多图编辑 | [图片创建 L2780–2813](https://metaso.cn/minimax-h3/api-docs/llms.txt) | `POST /api/minimax/v2/image_generation`，`model: "MiniMax-H3-Image"`、`prompt` 1–2000 字符。编辑用单层 `images: [{ image_url }]` ≤3 张，按顺序引用 `<Picture 1>` 至 `<Picture 3>`，不套视频对象。 | `text_to_image`、`image_edit` 和引用编号 | 本 PR · PR2 |
| H3-Image 尺寸与编码 | [Body L2792–2801、预设 L3217–3239](https://metaso.cn/minimax-h3/api-docs/llms.txt) | `size` 用正整数 `WxH`，默认 `2560x1440`，655,360–20,000,000 px、宽高比 1:3–3:1，含边界。开放 10 种比例的 1K/2K/4K 预设和自定义。`output_format` 为 `jpeg`（默认）、`jpg`、`png`、`webp`，jpg 返回 jpeg。`output_compression` 整数 0–100，默认 95，PNG 忽略。`enhance_prompt` 默认 true。 | 尺寸输入、预设、压缩联动与提示词增强 | 本 PR · PR2 |
| 图片查询与复用 | [生图查询 L3084–3110](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 创建返回 `task_id`、`output_format`。`GET /api/minimax/v2/query/image_generation/{taskId}` 查 `queued/running/succeeded/failed`。读 `task.content.url`、`filename`、`task.content.file_id`、`task.enhanced_prompt`、`task.seed`，失败读 `task.error_message`。 | 保存原图和来源，按账户拼 `mm_file://` 送视频 | 本 PR · PR2 |
| 视频类查询、列表与取消 | [任务集合 L1423–1497](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 创建取顶层 `task_id`，每 5–10s 用 `GET /api/minimax/v2/query/video_generation/{taskId}` 读 `task.id/status/task_type/modality/usage/error`。去掉末段查近 7 天 `items/total`，`page_num/page_size` 默认 1/20、上限 100，`filter.status/task_ids/model/task_type`。仅未结束任务用 `DELETE /api/minimax/v2/video_generation/{taskId}`，核对 `action/status` 的 cancelled 或 deleted。 | Run 轮询、任务中心筛选、取消与恢复 | 本 PR · PR2 |
| `callback_url` | [回调 L330–344、829、1071、1870、2146](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 所有创建请求均省略该字段，界面与 Agent 均无此参数。 | 不露出（管道：桌面端无公网回调收件箱，由轮询覆盖终态） | 本 PR · PR2 |
| 下载与尾帧 | [下载 L1722–1742](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 成功读 `task.content.url`，签名 GET 不带凭据，MP4 支持 Range。启用尾帧时将路径末段 `/content` 换为 `/last-frame`，保留 `expires` 与 `signature`，取 JPEG。签名失效重查。 | 项目素材、尾帧接下镜、断点取回 | 本 PR · PR2 |
| 余额、流水与探测 | [账户 L3245–3286](https://metaso.cn/minimax-h3/api-docs/llms.txt) | `GET /api/minimax/v2/credits/balance` 串行读 `balance` 和 `lecture_balance`，429 退避。`GET /api/minimax/v2/credits/transactions` 用 `page_num` 与 `page_size` 1–100，核 `items[].taskId/type/amount/balanceAfter`。 | 设置、探测与账单对账共用读取 | 本 PR · PR2 |
| H3 本地价表数据 | [公开价目快照](https://metaso.cn/api/h3/prices) | 2026-12-15 六行费率、输入图、Context IR、H3-Image 交 D-1213。运行时不逐次询价，优先队列缺价时先提示「估不出」再允许提交。 | 发送键、确认卡共用本地点数与日期 | 本 PR · PR2 |
| HappyWan 与 Seedance 用量预估 | [计价规则 L3366–3500](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 由 Mac 协调人一次性采样后交同一带日期价表。缺价时显示「估不出」，仍可提交并查实耗。 | 复用 D-1213 提示和日期 | 本 PR · PR3 |
| 任务后实耗 | [用量与流水 L3278–3286、3366–3500](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 视频类任务结束后读 `GET /api/minimax/v2/query/video_generation/{taskId}/usage` 的 `total_credits`，按任务号核对 `GET /api/minimax/v2/credits/transactions`。图片按流水核账。 | 任务中心与账单回执 | 本 PR · PR2 |
| 失败退还与授权 | [终态 L1495–1497](https://metaso.cn/minimax-h3/api-docs/llms.txt) | 视频类 `failed` 按规则退还预扣点数，到账以流水为准。预估未知在提交前明示，单镜无额外弹窗。 | 原授权门和 D-1213 失败规则文案 | 本 PR · PR2 |

**证据边界**　秘塔表列出 H3 各类上限，未明确写出音频单独输入的拒绝条件。本卡按接入要求和 `minimaxH3Apimart.ts` 的音频依赖执行，秘塔真实拒绝响应未验证。不能挪用另一渠道的总数 12 限制。Ark 章节另列 Seedance 扩展字段，原生协议的对应映射文档未写明，保留源章节差异，禁止向原生端点猜发字段。

### 2026-12-15 价格快照与核账

[GET https://metaso.cn/api/h3/prices](https://metaso.cn/api/h3/prices) 的 2026-12-15 快照为 `errCode: 0`、`data.billingVersion: 2`、各项 `priceVersion: 1`、`missingPrices: []`。仅作 D-1213 本地价表的数据来源，应用运行时不请求该地址。**界面和预估只用点 / credits，并标价表日期，禁止换算或展示 CNY。** 下表仅存档原始 `video768pCost` 与 `displayReference` 数字，不参与计算或展示。

| 字段 | CNY / 套餐 | credits / 套餐 | 官方展示参考 |
|---|---:|---:|---|
| `video768pCost` · MiniMax-H3 | 10.80 | 1574 | `currency: CNY`，`outputYuanPerSecond` 0.0700，超过 15s 时 `longOutputYuanPerSecond` 0.1400 |
| `displayReference.retailMaxPackage` · LV4 | 4399.00 | 1281994 | `inputImageYuanPerImage` 0.0200，`contextIrYuanPerRequest` 0.0500 |
| `displayReference.enterpriseMaxPackage` · LV8 | 500000.00 | 510000000 | `inputImageYuanPerImage` 0.0200，`contextIrYuanPerRequest` 0.0500 |

`contextIr` 对应 `MiniMax-H3`，`creditPerRequest` 为 **8.74 credits/次**。`imageGeneration` 的价目键为 `video-local-image`，`creditPerImage` 为 **4.37 credits/张**，创建仍发 `MiniMax-H3-Image`。H3 价目 `priceTier: null`。

| videoGeneration · taskType | resolution | outputCreditPerSecond | longOutputCreditPerSecond | longOutputThresholdSeconds | inputVideoCreditPerSecond |
|---|---|---:|---:|---:|---:|
| GENERATION | 480p | 6.82 | 13.64 | 15 | 6.82 |
| GENERATION | 512p | 10.20 | 20.40 | 15 | 10.20 |
| GENERATION | 768P | 10.20 | 20.40 | 15 | 10.20 |
| GENERATION | 1080p | 15.91 | 31.82 | 15 | 15.91 |
| GENERATION | 2K | 17.00 | 34.00 | 15 | 17.00 |
| REGENERATION | 2K | 6.80 | null | null | 6.80 |

- 六行均为 `model: "MiniMax-H3"`、`inputMode: "DEFAULT"`、`baseCredit: 0.00`、`freeInputImageCount: 5`、`inputImageCreditPerImage: 4.37`。输入视频和输出按 credits/s 计，超出前 5 张的输入图按张计。2K 再生成的 6.80 是费率，实际计入哪些输入秒数以原单明细为准。
- H3 普通生成以基础项、输入视频、超额输入图和输出的短档单价计算小计。时长 ≥16s 时整条小计乘 2，Context IR 在倍增后单独加一次。长档输出单价只用于核对，不能重复翻倍。2K 虽有长档费率，接口仍限 4–15s。
- **双倍提示**。H3 视频一旦选中 ≥16s，行内预估和提示气泡（tooltip）两处都必须写「超过 15 秒整条按双倍计」 / “For videos over 15 seconds, double the rate applies to the entire video.” 即使优先队列暂缺单价，也保留提示。切回 ≤15s 时两处同时移除。

**发送键对照**　768P 标准通道，无参考视频，表内数值为点 / credits，价表日期均为 2026-12-15。

| 时长 | 5 张图，增强关 | 6 张图，增强关 | 5 张图，增强开 | 6 张图，增强开 |
|---|---:|---:|---:|---:|
| 15s | 153.00 | 157.37 | 161.74 | 166.11 |
| 16s | 326.40 | 335.14 | 335.14 | 343.88 |

6 张图、增强开时，15s 为 `15 × 10.20 + 4.37 + 8.74 = 166.11`，16s 为 `2 × (16 × 10.20 + 4.37) + 8.74 = 343.88`。无图、无增强时分别为 153.00 和 326.40 credits。

- **缺价**。HappyWan、Seedance、H3 `fast_mode=true` 优先队列由 Mac 协调人另做一次采样，带采样日期交同表。入表前不借用标准档或其他渠道单价。发送键先显示「估不出」，用户仍可提交，完成后照常记录实耗。
- **采样核对**。HappyWan 有无参考视频同价。Seedance 有参考视频时计入 `max(参考视频总秒数, ceil(输出秒数 × 2/3)) + 输出秒数`，图与音频不另加项。这些规则不能代替缺失的费率。
- **本地输入**。按最终模式投影型号、任务类型、清晰度、输出秒数、输入视频秒数、输入图数、优先队列和增强开关。H3 视频始终写入 `context_ir_enabled`，未开启即 `false`，开启即 `true`。独立增强按次、生图按张。缺少计价必需信息时显示「估不出」。
- 单任务用量读 `usage.input_seconds/output_seconds/input_image_count`、`credits.input/output/total`、`context_ir.count/credits`。按 `total_credits` 记一次，核对视频本体与增强之和。运行中空对象、缺明细、金额不一致均待核实。图像任务用账户流水核对，按任务号无损关联。

### 报价与授权如何衔接

`electron/ai/onboarding/vendorAccountBalance.ts` 目前并查账户和密钥，解析 `remain_balance` 与 `remain_credits`。秘塔声明单一账户余额源，探测成功路径为 `balance`，数值 0 也有效。`lecture_balance` 单列。保存探测、设置刷新与生成前检查对同账户合并在途请求、串行执行，账号身份未明时按同源排队，不复用别的连接的结果。429 有界退避，展示上次读取时间。

**D-1213 是唯一定价方**。由 D-1213 将 `electron/shared/contracts/vendorPricePreview.ts` 中的 `VendorPricePreview` 从 `usd` 扩展为带单位的金额（money-with-unit），统一处理日期、单位和未知值。秘塔只提供带日期的价表数据，不在 `vendorPriceRequest.ts` 中增加 `credits-only` 分支，不改 `vendorPricePreview.ts` 或报价契约。各渠道独立显示，不跨单位求和。

- `src/workbench/generationCanvas/spend/useSendCost.ts` 只显示 D-1213 的本地结果。已知时显示点 / credits 和价表日期。未知时发送键显示「估不出 / Estimate unavailable」，提交前可见且读屏可读「完成后可查明细 / Check usage after completion.」。警告后允许继续，不把预估当作授权上限。
- `src/workbench/generationCanvas/spend/spendConfirm.ts` 的 `spendConfirmationRequirement` 保持手动单镜以点击批准，批量或 Agent 走原确认卡。MCP 用 `spendConfirmationMessage` 逐镜列明，部分未知只列已知小计和未知镜数，全部未知不报 0。没有明确批准不提交。
- `electron/spendQuote.ts` 保持未知为 null。参数、模型或素材变化只触发本地重算，无远程询价、定时刷新或报价缓存。`electron/spendConfirmGrant.ts` 在原令牌路径一次批准一批，`electron/tasks/taskSpend.ts` 逐次核销。画布单镜 Run 已持手势收据，不重复铸令牌。拒绝、失效、改参和超范围提交不得复用旧授权。
- `electron/vendor/vendorHttp.ts` 现有幂等头依赖 `retryOnNotWritten` 与 `idempotencyKey` 同时提供，通用提交目前未完整传递。按操作声明把同一次创建的 UUID 在首次发送前绑定到请求指纹与恢复记录。仅证实请求未写出时沿现有传输规则自动重试一次。结果不明先查，重试保持原体原键。409 停止并回看原单，显式新建才换 UUID 和授权。

## ★4 全状态

| 状态 | 中文 / English 反馈和操作 |
|---|---|
| 空 | 连接秘塔以选择模型 / Connect Metaso to choose a model。打开模型设置。 |
| 加载 | 正在查询 / Checking，准备中 / Preparing，排队中 / Queued，生成中 / Running。按 `processing`、`queued`、`running` 显示，不编造百分比。 |
| 成功 | 已保存 / Saved。仅 `succeeded` 且本地产物可读才显示，文本可复制，图片可作首帧，视频可播放。 |
| 失败 | 视频类任务明确 `failed` 时沿用 D-1213 已拍板的中英失败退还规则文案，说明预扣点数按规则退还，引导查看流水。到账状态只凭实际流水更新。 |
| 部分成功 | 成片已保存，尾帧待取回 / Video saved. Retrieve the last frame. 只重取缺件。账务缺失单列「用量待核实 / Usage pending」。 |
| 取消中、已取消 | 正在取消 / Cancelling。远端确认后才写「已取消 / Cancelled」，图片只能「停止等待 / Stop waiting」。取消无自动退还承诺。 |
| 结果不明 | 正在核实上次提交 / Checking the previous submission。先查原单，再发沿用既有风险提示与授权。 |
| 过期 | 链接已过期，重新获取 / Link expired. Refresh link. 超出查询窗口转到本地文件或账户记录，不重建订单。 |
| 能力不可用 | 当前账户无法使用此模型 / Model unavailable for this account。可直接打开设置核查权限或手选其他可用渠道。 |
| 最大量与长文 | 70 份媒体分组计数、滚动查看，长提示词、英文模型名和错误详情可展开复制。最小窗口中发送、停止与返回入口始终可达。 |

文案进中英词典，以 `scripts/check-i18n-no-cost-claims.mjs` 扫描。只有确证退回且净额为零才使用既有 `taskCenter.row.settledRefunded` 精确值。网络失败、取消、尚未查询或本地下载失败均不得冒充远端失败。

## 5 中途表

每格依次为用户所见 · 账务含义 · 回执位置。「待核」指可能已受理，禁止按零结算。「按单」指读原单用量与流水。「按规退」仅适用远端明确失败的视频类任务。

| 状态 | 停 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 草稿与本地预估 | 保留输入 · 未建单 · 草稿 | 保存参数 · 未建单 · 草稿 | 仍可本地计算 · 未建单 · 发送键 | 按本地表重算 · 未建单 · 草稿 | 只用最新参数 · 未建单 · 发送键 |
| 余额探测 | 停止等待 · 未建单 · 设置 | 暂停读取 · 未建单 · 设置 | 显示上次读取时间 · 未建单 · 设置 | 可查余额 · 未建单 · 设置 | 合并读取 · 未建单 · 设置 |
| 等批准 | 撤回 · 未授权 · 确认卡 | 未批准 · 未发 · Run | 暂停 · 未发 · 确认卡 | 本地重算并核验授权 · 未发 · Run | 一次决策 · 仅原批 · 收据 |
| 已发送未取号 | 停止后续 · 待核 · 提交记录 | 保留意图 · 待核 · Run | 查原单 · 待核 · Run | 按原身份恢复 · 待核 · Run | 显示在途 · 待核 · 原记录 |
| 排队或生成 | 视频申请取消，图片停等 · 按单 · 任务中心 | 后台跟进 · 按单 · 任务中心 | 暂停轮询 · 待核 · 任务中心 | 按号续查 · 按单 · 原任务 | 定位原单 · 按单 · 任务中心 |
| 取消中 | 等确认 · 待核 · 原任务 | 保留取消意图 · 待核 · Run | 恢复后查询 · 待核 · 原任务 | 查实际终态 · 按单 · 任务中心 | 合并操作 · 待核 · 原任务 |
| 成功、下载或部分成功 | 停止下载 · 按单 · 项目 | 保留进度 · 按单 · 任务中心 | 重连续取 · 按单 · 原任务 | 复查缺件 · 按单 · 项目 | 只取缺件 · 按单 · 项目 |
| 失败、取消或过期 | 保留原因 · 失败按规退，其余待核 · 流水 | 留档 · 按单 · 历史 | 待查 · 待核 · 历史 | 同步流水 · 按单 · 历史 | 不自动重建 · 按单 · 原任务 |

## 6 外部数据与失败

- [鉴权与错误信封](https://metaso.cn/minimax-h3/api-docs/llms.txt) L64–81、3661–3690。解析 `error.type/code/message/http_code` 和 `request_id`，日志仅留脱敏追踪信息。401 分清鉴权失败和签名过期，402 查看余额或图像权限，403 检查 IP 白名单与账户范围，404 核对协议、归属及 7 天窗口。未知错误不指责凭据。
- [素材与图片限制](https://metaso.cn/minimax-h3/api-docs/llms.txt) L225–252、2788–2813。用户输入和本地文件经元数据与最终体积校验。400 指向参数，422 区分审核与大小，允许就地修正。图片默认同 UID 并发 4，与网页共享。429 按 2s、4s、8s 退避，之后给手动刷新，离开可停等。
- [任务与下载](https://metaso.cn/minimax-h3/api-docs/llms.txt) L1423–1497、1722–1742、3084–3110。500/503、超时、响应缺任务号或未知状态均保留原意图。禁止自动换协议或新键。轮询与恢复结果乱序时终态不得倒退。任务已结束不再发取消请求，收到 deleted 也不能推断退款。文件名按本地素材规则净化，签名地址不进入长期日志。
- [账户响应](https://metaso.cn/minimax-h3/api-docs/llms.txt) L3245–3509。余额 `balance` 为裸对象，负数或非有限值无效。任务结束后读取 `usage` 的 `total_credits` 与 `transactions` 的 `items`，流水负数可表示扣减。无论预估是否已知，均按原任务号记账，缺少回执标待核实。
- [价目来源](https://metaso.cn/api/h3/prices) 仅供离线采样核对。应用只读 D-1213 带日期本地价表，缺行、版本不匹配、单位或用量不明时显示「估不出」，提示后可提交。断网、重启、改参均不发估算或价目 HTTP 请求。

## ★7 性能

基线取自 `tests/perf/scenarios/` 中同名 JSON，单位 ms，列为中位数 / p95。均为已有场景的历史数值，秘塔实测仍缺。实现线用 `pnpm run perf:scenarios -- --id <场景名>` 在同机复跑前后版本，保留机器、提交、样本数与结果。

| 操作与最坏规模 | 场景与现有基线 | 预算与补测 |
|---|---|---|
| 打开模型设置、切换账户 | `model-settings-usage-open` 64.9 / 65.1 | 本地反馈 ≤100，p95 ≤150。补串行刷新及 429 等待期间继续操作。 |
| 200 节点选视频、展开参数、增删参考 | `canvas-select-composer-video-200` 46.7 / 49.8，`composer-open-params-refs-30` 45.6 / 46.8 | 反馈 ≤100，p95 ≤150。在原量具加 50 图、10 视频、10 音频，近 64 MiB 请求不阻塞输入。 |
| 改时长、变体与参考，本地重算 | zh `send-cost-param-update` 128.7 / 132.4，en `send-cost-param-update-en` 无登记基线 | 两种语言各连续改参 20 次，估算与价目 HTTP 请求均为 0。反馈 ≤100，p95 ≤150，发送键点数、日期和双倍提示随最终输入更新。 |

所有交互期间超过 50 ms 的长任务为 0，禁止渲染线程反复编码整份媒体。只投影计价字段，任务状态轮询按任务号合并。缺最坏规模证据或超预算均不通过。

## 8 真实条件

以下为实现阶段记录位，本次仅核对文档、源码和快照。离线演练与真实条件分栏留证。

- [ ] Windows 与 macOS 实机 · unverified
- [ ] 中文、英文、浅色、深色 · unverified
- [ ] 最小窗口与键盘全程 · unverified
- [ ] 200 节点、70 份素材与近上限请求 · unverified
- [ ] 干净安装与旧版本升级、回退 · unverified
- [ ] 真账户单片、下载播放和用量核对 · unverified，交 Mac 协调人

## 拍板图清单

复用 [ModelSurfaces 清单](../design/boards/2026-11-07-model-surfaces/ModelSurfaces.board.json) 的 M1 设置与旧用户、M2 视频和图片参数。设置名称与图标由 Mac 协调人拍板。**发送按钮、确认卡、价表日期与失败任务退还规则文案统一遵循 D-1213 已拍板稿**，不另画秘塔花费稿。旧选择器、生成按钮、确认卡和任务中心保留原位。

| 表面 | 必核元素及状态 |
|---|---|
| 设置 | 名称、图标、控制台、保存探测、余额时间、限流、无权限、旧默认项 |
| 生成框 | 混合输入、单尾帧、纯音频、清晰度与时长联动、尺寸与压缩、增强文本、两种升清来源 |
| 发送与确认（D-1213） | 点 / credits 与价表日期、缺价「估不出」仍可发、批量部分未知、≥16s 行内与提示气泡同显「超过 15 秒整条按双倍计」 |
| 任务中心 | 取消中、待核实、D-1213 失败退还规则、流水到账、缺件重取、已保存 |

设置与生成框新增状态按 `docs/engineering/design-pipeline.md` 在 Claude Design 核准。实现时执行 `pnpm run check:board-parity`，交付中英双轨、明暗与窄窗同提交并排截图索引。逐图核对实际组件和操作结果。

## ★9 验收与回滚

**目标合同**

- **什么都不做 = RED**。A 的回环收件必须与下列 H3 文生视频请求完全相同，成片保存后断开回环，重开项目仍能播放。发送键逐格命中 768P 15s/16s × 5/6 张图 × 增强关/开的八个本地值和价表日期 2026-12-15。≥16s 行内与 tooltip 均显示「超过 15 秒整条按双倍计」及对应英文，15s 两处都不显示。缺任一证据即失败。
- **全部拦下 = RED**。用未收录单价的 HappyWan、Seedance、H3 优先队列分别验证「估不出」先于发送出现，点击后各收到一次创建，单镜额外确认弹窗为 0。B 的独立 Context IR、两种 2K 来源和 C 的 HappyWan 2s、45s 每例都必须收到下列精确请求。只允许画布操作、缺少任一合法模式或缺价即拒发均失败。
- **跨场景断言**。zh/en 各连续改参 20 次，估算与价目 HTTP 请求数分别为 0。模拟服务端建单后响应超时，以同 UUID、同请求体重放，原任务号不变，创建订单数为 1。409 保留原键、自动换键次数为 0。`upgrade-path` 的 APIMart 报文与旧默认项差异为 0。Mac 单独核验 `480p 4s` 实机样本 27.28 credits。非法输入与未授权操作创建数为 0。

### 第一阶段 · 免费演练

**实现和测试接触 API 密钥数为 0**。不读取环境里的密钥、用户凭据库或真实账户，不写入、解密、打印或传输密钥。使用隔离的空目录、内存身份状态和无凭据的本地回环服务，禁用外网。先跑契约、Schema、报文矩阵和单测，再做回环全流程。下列均为实施计划，未声称已运行。

1. 实现线跑 `pnpm run check:model-schema`、`pnpm run check:model-facts`、`pnpm run check:i18n`，按 `scripts/model-capability-matrix.mjs` 校验实现 PR 正文。每个矩阵项记录合法下界、上界、越界一档及预期响应。
2. 用 `pnpm exec vitest run electron/catalog/seedBuiltins.test.ts electron/tasks/requestTransforms.test.ts electron/capabilityCore/apimartGenerationProvider.test.ts electron/capabilityCore/generationProviderBootstrap.test.ts` 对照种子、发布和转换。将秘塔正反例纳入同套测试，断言方法、路径、查询、去敏请求头、最终 JSON、任务号、状态、落地文件与回执。
3. 用 `pnpm exec vitest run electron/ai/onboarding/vendorAccountBalance.test.ts electron/ai/onboarding/vendorPriceRequest.test.ts electron/ai/onboarding/vendorPricePreview.test.ts electron/tasks/taskSpend.test.ts src/workbench/generationCanvas/spend/spendConfirmPolicy.test.ts tests/experience-laws` 覆盖余额、预估、批准及参数可达性。回环走查按 ★1、★4、5 和 ★7 记录结果。

#### 回环收件基准

以下均为 `POST /api/minimax/v2/` 下的相对路径。每例独立执行，按路径和完整 JSON 深比较，数组有序，缺字段、多字段、布尔值变字符串均失败。固定测试账户预置同账户素材，`src-1` 为符合条件的有声 768P 任务，原提示词为「茶园」，无参考素材。文件例使用该片的同账户文件引用。创建前绑定 UUID，核对每例的 `Idempotency-Key`，任何创建体都不得带 `callback_url`。

| 样本 | 路径 | 预期 JSON |
|---|---|---|
| A · H3 文生视频 | `video_generation` | `{"model":"MiniMax-H3","content":[{"type":"text","text":"清晨茶园，镜头缓慢向前"}],"ratio":"16:9","duration":4,"resolution":"480p","fast_mode":false,"context_ir_enabled":false,"generate_audio":true,"generate_tail_frame":false,"aigc_watermark":false}` |
| B · 独立增强 | `h3_context_ir` | `{"model":"MiniMax-H3","content":[{"type":"text","text":"茶园"}],"duration":4,"ratio":"16:9"}` |
| B · 2K 源任务 | `video_regeneration` | `{"model":"MiniMax-H3","resolution":"2K","source_task_id":"src-1","aigc_watermark":false}` |
| B · 2K 源文件 | `video_regeneration` | `{"model":"MiniMax-H3","resolution":"2K","content":[{"type":"text","text":"茶园"},{"type":"video_url","video_url":{"url":"mm_file://base-1"},"role":"base_video"}],"aigc_watermark":false}` |
| C · 单尾帧 | `video_generation` | `{"model":"happywan","content":[{"type":"text","text":"茶园"},{"type":"image_url","image_url":{"url":"mm_file://tail-1"},"role":"last_frame"}],"duration":2,"resolution":"720p","ratio":"16:9","model_parameters":{"generate_audio":true,"seed":0,"output_format":"mp4"},"aigc_watermark":false,"generate_tail_frame":false}` |
| C · 纯音频参考 | `video_generation` | `{"model":"happywan","content":[{"type":"text","text":"茶园"},{"type":"audio_url","audio_url":{"url":"mm_file://sound-1"},"role":"reference_audio"}],"duration":45,"resolution":"720p","ratio":"adaptive","model_parameters":{"generate_audio":true,"seed":2147483647,"output_format":"mp4"},"aigc_watermark":false,"generate_tail_frame":false}` |

另以 A 仅打开随片增强，断言唯一请求体差异为 `context_ir_enabled: true`。B 独立增强只回填可编辑文本，视频创建数为 0。两种再生成各返回可播放的 2K 成片。C 另测 Seedance 2.5 的 30s 成功与 31s 拦截。

#### 冻结检查表

| 冻结检查项与反例 | 判据与应交证据 |
|---|---|
| 目录与旁路 | 空安装、重复播种、旧目录、同名自建、已删模型、改域名、认证接管、伪造映射。检查实际可选项和最后收件端。比较升级前、两次启动后和回退后的默认项，差异为 0。APIMart 与其他现有渠道报文逐字节相同，越权无外发，交 `upgrade-path`。 |
| ⑩ 说的 = 摆的 | 画布、分镜、Agent、MCP 复用同一组指令。核对模型、变体、比例、声音、角色顺序和动作类型。增强只产文本，生图结果能用作首帧。交预期与实际字段差异表。 |
| ⑪ 能选到 | 遍历矩阵全部模式、分辨率、整数范围、预设和开关。H3 15/16s、9/10 张混用、纯音频、字符串 false、无声源片、再生成双来源或空来源、IR 多带字段均双向核验。HappyWan 2/45s、尾帧固定比例、70/71 份、种子 0 和上限，Seedance 四档 4k 差异、2.5 纯音频，图片 3/4 张、像素和压缩边界均查最终报文。 |
| ⑫ 点了 = 以为的 | 保存只探测，手动一镜一次点击，批量只问一次，拒绝或过期不发。五种打断逐格重放，核对超时同参同 UUID、409 不换键、乱序终态、尾帧缺件、签名过期和重启不重复建单。交中英录像或截图及收件记录。 |
| 本地预估与结算 | 核对快照六行、输入图、增强和生图单价。捕获 20 次改参至界面稳定的完整网络记录，估算和价目请求为 0。分别检查已知价与缺价订单完成后的 `usage`、`transactions`，按任务号只记一次。 |
| 账户与失败 | 不同账户、零余额、429、批量部分未知、退款未到账和已到账分开核对。交余额并发峰值、逐单流水与 `ui-capability-unavailable` 操作证据。 |

### 第二阶段 · Mac 协调人单片实机抽样

免费演练通过后，由 **Mac 协调人** 在专用工作树、获授权的独立实机环境执行，和开发及自动化测试分离。核验产物含 `metaso`、`MiniMax-H3` 与 `/api/minimax/v2/video_generation` 标记。只跑任务 A，480p、4s、16:9、无素材，`fast_mode=false`、`context_ir_enabled=false`、`generate_audio=true`。**硬上限为 1 个创建请求、1 条成片、27.28 credits**（快照 4 × 6.82）。执行前复核本地价表日期、计算结果和可强制执行的限额，无法确保上限时停止本次抽样，单列未验证原因。此限制只约束开发抽样。

真机记录发起手势、脱敏任务号、轮询终态、本地 MP4 播放与重开、`usage` 明细及 `transactions` 流水，核对实耗是否为 27.28 credits。异常先对账，不自动再试或扩批。由协调人将运行号和报告写入实现 PR 的 `spend-paid-sample`。一条成片只证明该组合，其他型号仍分别标注证据等级。

### 独立验收与回滚

独立验收线按冻结表复核，提交「反例 → 结果 → 证据」、截图索引、性能结果、逃逸项及补齐提交。**独立验收报告链接待产生**，由非实现线在实现 PR 的「独立验收」节填写报告链接与线号。本文不代替收据。

发现错扣、重复创建、原渠道漂移或数据损坏时立即停止新增提交，先保留原任务号并核对在途订单，保存已完成产物。对接入实现提交执行 `git revert <实现提交 SHA>`，保留项目、历史任务、已存媒体与用户设置。按 ★1c 回放旧目录、默认选择和 APIMart 原流程，逐笔跟进未结订单至有回执。
