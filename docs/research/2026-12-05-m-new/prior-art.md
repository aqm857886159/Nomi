# 【伙伴 · M-new · G0】APIMart MAGI-2 与 MiniMax-M4 外部调研与对账

> 调研日期：2026-12-05 · 范围：只读调研与真源对账（不修改仓库代码）。所有接口字段、取值域、价格与外部仓库元数据均于 2026-12-05 通过公开文档/API 实抓核验（HTTP 200）；需鉴权的 `apimart-llm` / `higgsfield` 雷达车道与付费真调留待持有凭据的实施阶段验证。

---

## 一、仓库现状：APIMart 视频模型与 LLM 在 Nomi 中的接线方式

### 1.1 供应商与目录播种基座
- **供应商种子**：`electron/catalog/apimartVendor.ts` 定义 `APIMART_VENDOR_SEED`（`key: "apimart"`，`baseUrl: "https://api.apimart.ai"` 裸根地址，`authType: "bearer"`，`credentialMode: "direct-key"`），并声明：
  - 免费 key 探针 `credentialProbe`：`GET /v1/balance`（`cost: "free"`，判据 `remain_balance`）；
  - 周度存活探针 `livenessProbe`：`POST /api/v1/chat/completions`（仅 `scripts/model-liveness.ts` 使用）；
  - 公开价目 `publicPricing`（`/api/pricing/models/all`、`/api/pricing/model`、`/v1/pricing/model`）与账户余额端点；
  - 异步视频统一轮询配方 `APIMART_VIDEO_QUERY_OP`（`GET /v1/tasks/{{providerMeta.task_id}}?language={{uiLanguage}}`）与状态归一映射 `APIMART_STATUS_MAPPING`（`queued: ["submitted","pending","queued"]`、`running: ["processing","running"]`、`succeeded: ["completed","succeeded","success"]`、`failed: ["failed","cancelled","error"]`）。
- **聚合与幂等对账**：`electron/catalog/builtinVendorSeeds.ts` 汇总所有内置供应商种子；`electron/catalog/seedBuiltins.ts` 的 `applyBuiltinSeeds()` 幂等将 `APIMART_CURATED_MODELS` 与 `APIMART_CURATED_MAPPINGS` 写入用户目录（用户保留 `enabled` / `labelZh` / `createdAt`，代码拥有参数与映射并在启动时自愈）；`electron/catalog/seedModelIdentity.ts` 通过 `FLAGSHIP_MODEL_KEYS` 与 `CANONICAL_MODEL_IDS` 管理产品分档与跨供应商身份归并。

### 1.2 APIMart 视频模型接线链路（`archetype-panel-request` 与 `reference-to-request` 交接处）
1. **能力档案（唯一登记点）**：在 `electron/shared/videoCapabilities/*.ts` 定义 `ModelArchetype`（`modes`、`slots`、`maxTotalReferences`、`combineSlotsInto`、`fixedParams`、`params`、`sources`），仅在 `electron/shared/videoCapabilities/registry.ts` 的 `SOURCE_BACKED_PROFILES` 注册一行；`electron/shared/modelArchetypes/builtInCatalog.ts` 自动聚合 `sourceBackedVideoProfiles()` 进入 `MODEL_ARCHETYPES`，全局唯一读取入口为 `electron/shared/modelArchetypes/entry.ts` 的 `resolveModelArchetype`。
2. **能力表双向合同**：`docs/models/capabilities/*.md` 与 `electron/shared/modelArchetypes/capabilityTables.contract.test.ts` 对每项参数/槽位核对「露出 / 替创作者定 / 不露出 / 待定 / 待用户判」。
3. **供应商传输配方**：`electron/catalog/apimartVideos.ts` 通过 `videoModel(...)` 声明 `text_to_video`（`t2vBody`）与 `image_to_video`（`i2vBody`）两条映射（多模式如 `first` / `firstlast` / `omni` 共用 `image_to_video` 映射，互斥由档案模式投影保证，非当前模式键由模板引擎丢弃）；`paramMap` 负责 `omitAuto`（不选比例时不发）等翻译；模型线上名映射与数量守卫可通过 `requestTransform` 注册在 `electron/catalog/apimartModelIds.ts`。
4. **统一执行器**：`electron/capabilityCore/apimartGenerationProvider.ts`（已泛化为供应商无关的目录驱动执行器）与 `apimartGenerationProjection.ts` 完成 `assertDirectKeyContract`、模式参数/参考槽位投影（`placeRunReferences`、`normalizeParameters`、`standardizeExplicitRunReferences`）、`applyHeadlessParamDefaults`、`imageEditGuardError`、`buildProfileHttpRequest` 与 `checkpointPaidResponse`。
5. **界面默认序与品牌图标**：`src/config/modelBoxDefaults.ts`（`DEFAULT_ORDER` / `DEFAULT_COLLAPSED`）与 `src/config/modelFamilyIcons.ts`（按档案 `family` 映射 `@lobehub/icons-static-svg`）。

### 1.3 APIMart LLM 文本模型接线链路
1. **无 Mapping 直连 Chat**：`electron/catalog/apimartTexts.ts` 中的 `APIMART_TEXT_MODELS`（如 `minimax-m3`、`deepseek-v4-pro`）不建 `ModelArchetype`、不挂异步 `Mapping`（除走 `/v1/videos/generations` 的 `MiniMax-H3-Context-IR` 外），仅在目录生成 `kind: "text"` 行与 `tokenPricing`（按 `APIMART_TEXT_PRICING_RULE`：`rates × price_factor`、分档取最高档、缓存读取高）。每行必须带 `ApimartTextEvidence`（`protocolDoc`、`pricingApi`、`liveCall`、可选 `imageInput`）。
2. **模型元声明**：`electron/catalog/modelDeclaration.ts` 的 `readModelDeclaration()` 读取 `model.meta` 中的 `MODEL_DECLARATION_KEYS`（`textProtocol`、`reasoning`、`thinkingLevelMap`、`compat`、`inputModalities`、`requestBodyOverrides`），由 `seedBuiltins.ts` 经 `withModelDeclarationDefaults()` 写入。
3. **上下文窗口真源**：`electron/shared/modelContextWindow.ts` 读 `model.meta.contextWindow`，缺失时回查 `electron/shared/modelContextWindowCatalog.ts` 的 `MODEL_CONTEXT_WINDOW_FACTS`（只认一手厂商文档，不抄中转页；已收录 `"MiniMax-M3": 1_000_000`）。
4. **选型、多模态与 `pi-ai` 运行时**：
   - `electron/ai/textBrainResolver.ts`：`fitsAssistantTextRole` 要求 `kind === "text"`、非 `promptRefineOnly`、支持工具调用；`selectTextModelCandidates` 按偏好、`autoTextPriority`、`imageInputRank` 排序；
   - `electron/ai/agentUserContent.ts`：`modelImageInputSupport` 严格按声明判读图（内置种子未声明 `supportsImageInput: true` 一律视为 `unsupported`）；
   - `electron/ai/vendorModelConnection.ts`：`nomiModelConfigFor` 将 APIMart 默认 `providerKind: "openai-compatible"` 解析为 `baseURL: "https://api.apimart.ai/v1"`，透传 `reasoning` / `thinkingLevelMap` / `compat` / `requestBodyOverrides` / `maxOutputTokens`；
   - `electron/ai/modelCallBridge.ts` 经 CJS→ESM 桥调用 `electron/agentLane/laneModelProvider.mts`，装配 `@earendil-works/pi-ai` 的 `openAICompletionsApi`（默认对 `openai-compatible` 显式关闭 `supportsStrictMode` 防中转站报 400）+ `electron/ai/modelCallFetch.ts`（`observeModelFetch` 失败留证与密钥抹除）。

---

## 二、目标模型官方参数、协议与计费核验

### 2.1 APIMart `magi-2`（Sand.ai MAGI-2）

**核验来源（2026-12-05 实抓 HTTP 200）：**
- APIMart 文档页：[MAGI-2 Video Generation](https://docs.apimart.ai/en/api-reference/videos/magi-2/generation.md)（HTTP 200）
- APIMart 任务轮询文档：[Get Task Status](https://docs.apimart.ai/en/api-reference/tasks/status.md)（HTTP 200）
- APIMart 产品与公开价目页：[apimart.ai/zh/model/magi-2](https://apimart.ai/zh/model/magi-2)（HTTP 200）、[apimart.ai/zh/pricing](https://apimart.ai/zh/pricing)（HTTP 200）、[api.apimart.ai/api/pricing/model?model=magi-2](https://api.apimart.ai/api/pricing/model?model=magi-2)（HTTP 200；注：`sand-ai/magi-2` 返回 HTTP 404）
- 外部商业首发平台（Higgsfield × Sand.ai）：[MAGI-2 Intro](https://higgsfield.ai/magi-2-intro)（HTTP 200）、[Announcing MAGI-2](https://higgsfield.ai/announcing-magi-2)（HTTP 200）
- Sand.ai 官方开源参考仓库：[SandAI-org/MAGI-2-preview](https://github.com/SandAI-org/MAGI-2-preview)（HTTP 200；注：直连 `sand.ai` 在本机触发 TLS `SSL_ERROR_SYSCALL` 无法拉取，完整规格通过 Higgsfield 联名发布页与 APIMart 官方文档交叉确认）

#### 精确接口契约（APIMart）
| 维度 | 实测确认值 | 约束 / 边界说明 |
| - | - | - |
| **Model ID** | `magi-2` | 必填；唯一线上标识 |
| **提交端点** | `POST https://api.apimart.ai/v1/videos/generations` | 返回 `{ code: 200, data: [{ status: "submitted", task_id }] }` |
| **轮询端点** | `GET https://api.apimart.ai/v1/tasks/{task_id}?language=en\|zh` | 进行态 `pending` / `processing`；终态 `completed` / `failed` / `cancelled` |
| **产物与计费回执** | `data.result.videos[0].url[0]`、`expires_at`、`data.cost`、`data.credits_cost`、`data.progress` | 4–5 秒片典型耗时 3–5 分钟；失败 `data.error.code = "task_failed"`，全额退款 |
| **`prompt`** | `string`（所有三种模式均**必填**，上限 15,000 字符） | 需在提示词中说明各参考输入用途；口播台词建议加引号 |
| **`duration` / `seconds`** | 整数 `4..30`（默认 `5`） | `0`、小数或越界返回 HTTP 400；同时传 `duration` 与 `seconds` 且不等返回 HTTP 400 |
| **`resolution`** | 仅 `"1080p"`（默认 `"1080p"`，25 fps） | 传其他清晰度（如 `720p`、`480p`、`2K`）直接返回 HTTP 400 |
| **`aspect_ratio`** | 文生 / 参考模式：`16:9`（默认）、`9:16`、`1:1`、`4:3`、`3:4`、`21:9`<br>图生首尾帧模式：**仅前 5 档（不含 `21:9`）**，省略或 `"auto"` 跟随首帧比例 | **关键差异**：图生模式传 `21:9` 会被拒（400） |
| **`generate_audio` / `audio`** | `boolean`（默认 `true`） | `audio` 为别名；二者冲突返回 HTTP 400 |
| **`enhance_prompt`** | `boolean`（可选） | 显式传 `true` 或 `false` 时请求强制路由至官方 SandBase 渠道；省略用默认 |
| **`seed`** | `integer` `0..2147483647`（省略或 `-1` 为随机） | 固定种子提高相似性但不保证逐像素一致 |
| **`nsfw_check`** | `boolean`（默认 `false`） | `true` 时提交前走 `omni-moderation-latest` 审提示词与输入图 |
| **`omni_reference_task_type`** | `"auto"`（默认）\| `"reference"` | 仅传 `image_urls` 作参考（非首尾帧）时必须显式传 `"reference"`；`"edit"` / `"extend"` 返回 HTTP 400 |
| **输入槽（全公网 URL）** | - 图生首尾帧：`image_urls`（1–2 张）或 `first_frame_image` + `last_frame_image` 或 `image_with_roles`（`first_frame` / `last_frame`）<br>- 参考模式（传 `video_urls` / `audio_urls` / `role:"reference_image"` 自动进入，或纯图配 `omni_reference_task_type:"reference"`）：`image_urls` + `image_with_roles[role="reference_image"]` **合并上限 10 张**；`video_urls` 上限 **5 段**（每段 2–30s，总长建议 ≤30s）；`audio_urls` 上限 **5 段**（每段 2–30s，总长建议 ≤30s） | 不支持单数 `video_url`（400）；视频与音频参考是「语义引导」而非剪辑拼接/原声直贴 |
| **明确不支持（HTTP 400）** | `mode`、`negative_prompt`、`watermark: true`、`camera_control`、`multi_shot` / `multi_prompt`、`element_list`、`video_list`、`voice_list`、`audio_setting`、中间帧 `keyframe`、`omni_reference_task_type: "edit"\|"extend"` | 不可用于视频编辑、视频续写或中间关键帧插值 |
| **APIMart 计费** | `billing_type: "per_second"`；`model_price: $0.08/s`、`paid_price: $0.08/s`、`discount_percent: 0`<br>会员：黄金 `$0.08/s`（`factor: 1`）、白金 95 折 `$0.076/s`、钻石 9 折 `$0.072/s` | 三种模式同价；参考素材数量、画幅与是否生成音频均**不额外加价**（例：5s = `$0.40`，30s = `$2.40`） |

#### 外部官方平台参数对比（APIMart vs Higgsfield / Sand.ai vs MAGI-2 Preview）
| 维度 | APIMart (`magi-2`) | Higgsfield / Sand.ai 官方 MAGI-2 | GitHub `SandAI-org/MAGI-2-preview` |
| - | - | - | - |
| 模型体量与帧率 | 云端商业路由（固定 1080p） | 480B MoE / 28B active，1080p @ 25 fps | 114B MagiMoE / 6B active（100 preview + 5 refiner 步） |
| 时长 | `4..30` 秒整数（默认 5s） | 4–30 秒 | 仅支持固定 10 秒 |
| 画幅 | T2V/Ref 6 档；**I2V 仅 5 档（无 `21:9`）** | 宣传支持 6 档（21:9 / 16:9 / 4:3 / 1:1 / 3:4 / 9:16） | 本地推理配置 |
| 多模态参考 | 最多 10 图 + 5 视频 + 5 音频 = **20 项** | 最多 10 图（<30MB）+ 5 视频（≤200MB）+ 5 音频（≤15MB）= 20 项 | 仅 T2V + 单首帧 I2V |
| 扩展控制 | 暴露 `enhance_prompt`（强制走 SandBase）、`nsfw_check`、`seed`、三种图生字段写法 | 无 SandBase 路由切换概念；直接集成音视频同步与提示词扩展 | 本地可选 LLM PE（`t2v.md` / `i2v.md`） |
| 公开单价 | **$0.08 / 秒**（不打折，钻石 9 折） | **$0.08 / 秒**（API）/ 2.5 credits/s（Web） | Apache-2.0 开源（需 8×Hopper GPU + 307GB 权重） |

> **Nomi 档案建模关键发现**：
> 1. `magi-2` 与现有 `minimax-h3-apimart` / `seedance-2.5-apimart` 高度同构，均可复用 `APIMART_VIDEO_QUERY` 与 `APIMART_STATUS_MAPPING`，无需改执行器代码。
> 2. **必须分 Mode 声明画幅与槽位**：`t2v` 与 `ref` 暴露 6 档 `aspect_ratio`（含 `21:9`），而 `firstlast`（首帧必填、尾帧可选）必须剔除 `21:9` 并补 `"auto"`（或用 `OPTIONAL_ASPECT_PARAM_MAP` 的 `omitAuto`）；`ref` 模式若只传 `image_urls` 需通过 `fixedParams: { omni_reference_task_type: "reference" }` 注入，避免上游把 1–2 张参考图误判为首尾帧！
> 3. **禁止对 `magi-2` 开放 `resolution` 下拉或 `edit` / `extend` 模式**：只有 `1080p`（可做只读固定或默认 `fixedParams: { resolution: "1080p" }`），避免用户误传 480p/720p 触发 400。

---

### 2.2 APIMart `MiniMax-M4`（MiniMax Flagship MoE LLM）

**核验来源（2026-12-05 实抓 HTTP 200）：**
- APIMart 产品与价格页：[apimart.ai/zh/model/llm/minimax?id=MiniMax-M4](https://apimart.ai/zh/model/llm/minimax?id=MiniMax-M4)（HTTP 200）、[apimart.ai/zh/pricing](https://apimart.ai/zh/pricing)（HTTP 200）、[api.apimart.ai/api/pricing/model?model=MiniMax-M4](https://api.apimart.ai/api/pricing/model?model=MiniMax-M4)（HTTP 200；注：小写 `minimax-m4` 返回 HTTP 404）
- APIMart OpenAI 兼容文本协议页：[chat-completions.md](https://docs.apimart.ai/en/api-reference/texts/general/chat-completions.md)（HTTP 200）
- MiniMax 官方文档：[Model Invocation](https://platform.minimax.io/docs/guides/text-generation)（HTTP 200）、[OpenAI SDK](https://platform.minimax.io/docs/api-reference/text-openai-api)（HTTP 200）、[Tool Use & Interleaved Thinking](https://platform.minimax.io/docs/guides/text-m3-function-call)（HTTP 200）、[Pricing Overview](https://platform.minimax.io/docs/pricing/overview)（HTTP 200）

#### 精确规格、思考控制与计费对账
| 维度 | 实测确认值 | Nomi 接入关键注意项 |
| - | - | - |
| **精确 Model ID** | `MiniMax-M4`（**区分大小写**） | APIMart `/api/pricing/model?model=minimax-m4` 404，必须严格用 `MiniMax-M4`（不同于旧 `minimax-m3` 小写键） |
| **端点与协议** | APIMart：`POST https://api.apimart.ai/v1/chat/completions`（OpenAI 兼容）<br>MiniMax 官方：OpenAI 兼容 `https://api.minimax.io/v1`；Anthropic 兼容 `https://api.minimax.io/anthropic`；支持 OpenAI Responses | 走 Nomi 现有 `openai-compatible` 协议即可，无需新增 `Mapping` |
| **模型规模** | 2.74T 总参数 / 66B 激活参数（MoE） | 长程编码、Agentic 工具调用、复杂推理旗舰 |
| **上下文窗口与输出上限** | 上下文窗口：`1,000,000` tokens<br>最大输出：`262,144` tokens（256K，来自 APIMart `limits.max_output_tokens`） | 需在 `MODEL_CONTEXT_WINDOW_FACTS` 新增 `"MiniMax-M4": 1_000_000`（一手出处 `platform.minimax.io/docs/guides/text-generation`） |
| **工具调用与交错思考** | 支持 `tools` 函数调用与原生 **Interleaved Thinking** | 多轮 tool calling 回放**必须保留**完整 assistant 消息（含 `reasoning_content` + `tool_calls`） |
| **思考开关与档位** | **思考常开、不可关闭**：`thinking: {"type":"disabled"}` 或 `reasoning_effort: "none"` 会返回 **HTTP 400**（`model "MiniMax-M4" requires adaptive thinking ... (2013)`）<br>`reasoning_effort` 支持：**`low`、`medium`、`high`、`xhigh`、`max`**（省略默认 `max`） | Nomi `model.meta` 若声明 `reasoning: true`，**必须**配置 `thinkingLevelMap: { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" }`，绝不能发 `"none"` 或 `disabled` |
| **`reasoning_split`** | OpenAI 兼容路径默认且强制拆分：思考正文固定返回在 `reasoning_content`，`content` 仅含最终答案；**不支持传 `reasoning_split: false`** | `@earendil-works/pi-ai` 的 `openai-completions.js` 已原生读取 `delta.reasoning_content`（L415）与回放 `thinkingSignature`（L1005） |
| **采样与长度参数** | `temperature` 固定 `1`（传入无效）；`top_p` 固定 `0.95`（若传入须在 `(0, 1]`）；建议用 `max_completion_tokens`（思考 token 计入上限） | **勿**在 `requestBodyOverrides` 锁死其他 temperature；调用文本任务需给足 `maxOutputTokens` 避免思考耗尽正文导致 `finish_reason: "length"` |
| **多模态能力** | MiniMax 官方 OpenAI 兼容文档支持 `image_url`（JPEG/PNG/GIF/WEBP，`detail: low/default/high`，上限 200 图 / 10MB）与 `video_url`；**但 APIMart 产品页标签仅标 `["Text", "File"]`** | 按 Nomi `apimartTexts.ts` 纪律：未经 APIMart 实图调用或 `/v1/models` Vision 标签证实前，**暂不声明 `supportsImageInput: true`** |
| **Token 计费（$/1M tokens）** | MiniMax 官方：输入 `$0.80` / 缓存读 `$0.05` / 输出 `$3.10`<br>APIMart 有效价（`price_factor: 0.8`）：**输入 `$0.64` / 缓存读 `$0.04` / 输出 `$2.48`**（`supports_cache_read: true`，`supports_cache_write: false`） | 完全匹配 `APIMART_TEXT_PRICING_RULE` 规则，`tokenPricing` 可直接记 `{ inputPerMTokUsd: 0.64, outputPerMTokUsd: 2.48, cacheReadPerMTokUsd: 0.04 }` |

---

## 三、模型雷达（`radar:models`）实跑结果与 APIMart 未接入视频模型全量盘点

### 3.1 运行方式与状态说明
- **执行环境**：仓库根目录 `node_modules` 缺失 `atomically` 模块导致直接运行报错；通过只读挂载同仓干净 worktree 的 `NODE_PATH` 成功执行 `NO_PROXY=localhost,127.0.0.1 pnpm --dir ... run radar:models`，`git status` 保持完全干净，结果落盘于仓库外 intake 缓存 `model-radar/latest.json` 与 `model-radar/liveness.json`（生成时间 `2026-12-05T15:27:40.671Z`）。
- **车道覆盖情况**：
  - `apimart` 文档车道：成功抓取 156 个模型（新增 32 · 下架 4 · 未接入 89，其中 **video 未接入 17 个**）。
  - `apimart-llm` / `higgsfield` 车道：因无环境变量明文 key 报错跳过（`credential-missing`，非「无新模型」）；`liveness.json` 24 个文本模型均为 `credential-missing`（未产生付费调用）。

### 3.2 APIMart 全部未接入视频模型逐条建议（共 17 个，按实抓文档与价目）

| # | Slug（`docs.apimart.ai/en/api-reference/videos/...`） | 实抓核心能力与参考价 | 建议与一句话理由 |
| - | - | - | - |
| 1 | `magi-2` | 1080p 25fps、4–30s、原生同步音频、首尾帧 + 最多 20 路全能参考，`$0.08/s` | **接** — 480B 开源旗舰级音画同步与 30s 长镜能力，且 `$0.08/s` 性价比显著高于同档模型，协议与现有 `APIMART_VIDEO_QUERY` 完全复用。 |
| 2 | `apimart-zoe` | 480p–4k、返回尾帧、MOV、draft-to-final 两步出片，`$0.1836/s` | **观望** — 参数集合与 `seedance-2.5` 高度重叠（实为 APIMart 包装路线）且单价高至 `$0.1836/s`，先核实真实路由身份再决定是否接入。 |
| 3 | `seedance-2-0/private-avatar` | 虚拟数字人资产库管理接口（单批最多 20 资产），用于 Seedance 2.0 资产组复用 | **不接** — 这是数字人资产上传/建库管理端点而非直接出片模型，不适配当前单次生成节点抽象。 |
| 4 | `seedance-2-5-flash` | Seedance 2.5 极速版：480p/720p、最长 30s、全能参考/编辑/续写，`$0.14192/s`（或 token 计费档） | **接** — 与已接的 `doubao-seedance-2.5` 同家族同线缆，补齐低成本/高速度草稿与批量分镜档位（需先确认是否作为变体并入）。 |
| 5 | `veo3/remix` | 基于已有 `veo3.1-fast` 任务的视频 Remix 端点 | **不接** — 依赖前置任务 ID 的二次编辑接口，用户已在画布已有 Veo 3.1 正式与官方两路，使用频次低且易造成入口碎片。 |
| 6 | `veo3/generation-official` | Veo 3.1 官方通道独立文档页（对应 `veo3.1-fast-official` 等，`720P/1080P/4K`、`$0.08–$0.30/s`） | **不接** — `apimartVideos.ts` 已接入 `veo3.1-fast-official` 与 `veo3.1-quality-official`，此处仅为雷达索引别名未对齐。 |
| 7 | `skyreels-v4` | `skyreels-v4-fast`（`$0.22/s`）/`std`（`$0.28/s`），480p–1080p、3–15s、首尾/关键帧 + Omni 参考 | **观望** — 功能较全但单价高达 `$0.22–$0.28/s`（是 MAGI-2 的 2.75–3.5 倍），且无差异化场景优势，暂不优先消耗目录配额。 |
| 8 | `wan2.7-videoedit` | Wan 2.7 视频编辑专用模型（风格迁移/元素替换/增删），参考价折扣约 79.71% | **观望** — 若做「已有视频二次编辑」独立能力可补，但当前已有 `seedance-2.5` edit 模式与 `wan3.0-video`，优先度低于旗舰生成。 |
| 9 | `wan2.6` | 万象 2.6（720p/1080p、5/10/15s、T2V/I2V） | **不接** — 仓库已接更新代 `wan2.7`、`wan3.0-video` 与 `wan3.0-video-prime`，老代模型不应再入目录。 |
| 10 | `wan2.6/i2v-flash-generation` | 万象 2.6 I2V Flash（2–15s、特效模板） | **不接** — 同属已过时的 Wan 2.6 代，已被 Wan 3.0 家族替代。 |
| 11 | `wan2.5` | 万象 2.5 Preview（480p–1080p、5/10s） | **不接** — 更早代 Preview 模型，无接入价值。 |
| 12 | `kling-v2-6` | 可灵 2.6（720P/1080P） | **不接** — 仓库已全量接入可灵 3.0 / 3.0 Turbo 与可灵 4.0 / 4.0 Flash，2.6 属退役老代。 |
| 13 | `kling-v2-6/kling-v2-6-motion-control-generation` | 可灵 2.6 动作迁移控制（支持最长 10s/30s 角色动作驱动） | **观望** — 动作控制属特定垂直玩法，若产品明确要补 Motion Control 能力再评估，优先查可灵 3/4 代是否有同能力替代。 |
| 14 | `kling-v3-omni` | 可灵 3.0 Omni（支持 4K 与提示词 `image_N` 语法，按档 `$0.08–$0.28/s`） | **观望** — 仓库已接 `kling-v4` 与 `kling-v4-flash`（含全能参考与编辑），v3-omni 仅在确实需要 4K 档位时再考虑补齐。 |
| 15 | `kling-video-o1` | 可灵 Video O1（720P/1080P、`$0.0896–$0.1344/s`） | **不接** — 属可灵早先试验/过渡代，已被 `kling-v4` / `kling-v4-flash` 完全覆盖。 |
| 16 | `gemini-omni-1.1-flash` | Gemini Omni 1.1 Flash（360p–4K、24fps、3–10s、音画一体） | **不接** — 仓库已接入旧 `Omni-Flash-Ext` 及最新代 `gemini-omni-1.2-flash` / `-ext`，1.1 官方直连线无需重复引入。 |
| 17 | `gemini-omni-flash-preview` | Gemini Omni Flash 早期预览版（固定 720p/24fps、3–10s、对话式多轮改片） | **不接** — 预览老版且锁死 720p，已被 1.2 正式版替代。 |

---

## 四、外部方案 / SDK / 规范横向对比与 P0 边界裁决

### 4.1 外部参考来源对比（5 项，全部 2026-12-05 实测 HTTP 200）

| 来源 / 项目 | 链接（HTTP 200） | 它解决什么问题 | 许可与维护状态 | 接入结论 |
| - | - | - | - | - |
| **1. `@earendil-works/pi-ai` (`earendil-works/pi`)** | [github.com/earendil-works/pi](https://github.com/earendil-works/pi) | 统一 LLM 流式调用、OpenAI Completions/Responses/Anthropic/Google 协议转换、SSE 解析、`thinkingLevelMap` 映射与 `reasoning_content` 提取/回放、工具入参校验与按状态码重试 | MIT；GitHub 125,714 stars；最新推送 `2026-12-05T12:36:34Z` | **直接接入（已接入 v1.7.0 / `pi-ai@0.85.1`）** — `MiniMax-M4` 直接复用其 `openAICompletionsApi`、`thinkingLevelMap`（`off: null`）与 `reasoning_content` 回放 |
| **2. APIMart 视频生成与任务轮询协议** | [MAGI-2 API Doc](https://docs.apimart.ai/en/api-reference/videos/magi-2/generation.md) · [Task Status Doc](https://docs.apimart.ai/en/api-reference/tasks/status.md) | 统一异步提交 `POST /v1/videos/generations`、多模态参考槽（`image_urls`/`image_with_roles`/`video_urls`/`audio_urls`）、`GET /v1/tasks/{task_id}` 状态轮询、公开价目 API `/api/pricing/model` | 官方平台文档 / 商业 API（非开源库） | **只学做法（按声明对齐）** — 无官方 TS SDK 覆盖视频档案约束；通过目录配方 + `ModelArchetype` 消费其 HTTP 协议 |
| **3. MiniMax 开放平台 OpenAI 兼容规范** | [OpenAI SDK Guide](https://platform.minimax.io/docs/api-reference/text-openai-api) · [Model Invocation](https://platform.minimax.io/docs/guides/text-generation) | 规范 `MiniMax-M4` 的思考不可关闭约束（`disabled`/`none` 返回 400）、`reasoning_effort` 5 档（`low`..`max`）、`reasoning_content` 强制拆分、多轮工具调用交错思考回放规则与多模态输入限制 | 官方平台文档 / 商业 API | **只学做法（驱动声明）** — 依据其规范填写 Nomi 的 `MODEL_CONTEXT_WINDOW_FACTS` 与 `model.meta` 推理声明 |
| **4. Sand.ai `MAGI-2-preview` / `MAGI-1` 开源仓库** | [SandAI-org/MAGI-2-preview](https://github.com/SandAI-org/MAGI-2-preview) · [SandAI-org/MAGI-1](https://github.com/SandAI-org/MAGI-1) | 提供 MagiMoE（114B/6B active）视频-音频联合去噪、1080p 精修（`magi2_preview` + `magi2_refiner`）及结构化提示词增强模板（`t2v.md` / `i2v.md`） | Apache-2.0；`MAGI-2-preview` 963 stars（`2026-08-06`）；`MAGI-1` 3,843 stars（`2026-06-17`） | **只学做法（禁止接入权重）** — 需 8×NVIDIA Hopper GPU 与 307GB 权重，完全超出桌面端能力；仅参考其提示词结构与 25fps/1080p 基线 |
| **5. Higgsfield AI MAGI-2 产品与 Arena 规格** | [higgsfield.ai/magi-2-intro](https://higgsfield.ai/magi-2-intro) · [announcing-magi-2](https://higgsfield.ai/announcing-magi-2) | 披露完整 480B/28B active MAGI-2 的 4–30s、25fps、20 路参考上限、`$0.08/s` 官方定价以及与 Seedance 2.5 / Kling 4.0 / MiniMax H3 的盲测对比（1146 分第二） | 官方平台文档 / 商业 API | **只学做法（交叉对账与定位）** — 证实 APIMart `magi-2` 与首发商业版能力/单价完全对齐，决定其应在默认推荐池中定位旗舰档 |

### 4.2 SDK / 协议四列表（`pi-ai` & APIMart 异步视频协议 vs Nomi 实现）

| 维度 | 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
| - | - | - | - | - |
| **`@earendil-works/pi-ai`（LLM 对话与调用）** | - 统一 `openAICompletionsApi` / `openAIResponsesApi` / `anthropicMessagesApi` / `googleGenerativeAIApi` 传输与 SSE 解析<br>- `thinkingLevelMap` 档位映射、`getSupportedThinkingLevels`、`clampThinkingLevel`<br>- `reasoning_content` 解析与工具回合回放（`requiresReasoningContentOnAssistantMessages`）<br>- `validateToolArguments` + `retryProviderRequest` | - 直接接入 `openAICompletionsApi` 等 4 条协议与 `createProvider`<br>- 直接用 `getSupportedThinkingLevels` / `clampThinkingLevel` 与 `thinkingLevelMap` 过滤 `off`/`minimal`<br>- 直接复用流式解析、`reasoning_content` 提取与 `validateToolArguments` | - `electron/ai/modelCallBridge.ts`（CJS→ESM 桥与有意图预热）<br>- `electron/ai/modelCallFetch.ts`（`observeModelFetch` 结构化 HTTP 失败留证与密钥抹除）<br>- `electron/agentLane/laneProviderGuard.mts`（中文报错归一、首字节/空闲看门狗）<br>- `electron/catalog/apimartTexts.ts` + `modelContextWindowCatalog.ts`（中转价目与一手窗口台账） | **未拆散** — 协议、SSE、消息转换、工具入参校验全部留给 `pi-ai`，Nomi 仅在外围加「按状态码分类的保密留证」与「按镜头花钱业务门控」 |
| **APIMart 异步视频协议 & OpenAPI 规范** | - `POST /v1/videos/generations` 扁平请求体<br>- `GET /v1/tasks/{task_id}` 统一任务状态与结果数组<br>- `/api/pricing/model` 公开实时单价查询 | - 直接遵循其扁平 JSON 体、`data[0].task_id` 提取、`GET /v1/tasks/{task_id}` 轮询与 `data.result.videos[0].url` 读取<br>- 直接消费 `/api/pricing/model` 计算价目预览 | - `electron/shared/videoCapabilities/*.ts`（模式、跨槽互斥、画幅收窄档案）<br>- `electron/catalog/apimartVideos.ts` + `apimartModelIds.ts`（字段翻译、`omitAuto`、线上模型名归一）<br>- `electron/capabilityCore/apimartGenerationProvider.ts`（花钱前参数/参考合规校验、授权哈希封存与收据记账） | **按职责分层** — APIMart 只给各模型孤立文档页（无统一 schema/SDK），Nomi 将「画布/Agent/制作流程共享的模型契约」收口到单一 `ModelArchetype`，将「供应商传输字段差异」收口到 `apimartVideos.ts` |

### 4.3 `docs/engineering/self-written.json` 领域理由核对

接入 `magi-2` 与 `MiniMax-M4` **不新增任何通用能力自写模块**，全部改动严格落在以下已登记的领域根目录与既定自写边界内：

1. `electron/shared/videoCapabilities/` & `electron/shared/modelArchetypes/`（领域目录）：声明 `magi-2` 的三种模式（`t2v` / `firstlast` / `ref`）、图生禁用 `21:9` 的画幅约束、10 图 + 5 视频 + 5 音频跨槽限额与 `omni_reference_task_type: "reference"` 固定参数；通用 UI 与 Agent 均无等价第三方库可表达「按模式收窄的跨供应商能力档案」。
2. `electron/shared/generationLowering/`（领域目录）：负责将创作者选定的模式槽位（首尾帧/参考图/视频/音频）单点降级为 `magi-2` 对应的 `image_urls` / `video_urls` / `audio_urls` 键。
3. `electron/catalog/`（领域目录）：`apimartVideos.ts` 新增 `magi-2` 映射、`apimartTexts.ts` 新增 `MiniMax-M4`（含 `effective_rates` 折后价与思考 `thinkingLevelMap` 声明）、`seedModelIdentity.ts` 更新旗舰名单；属 Nomi 独有的多供应商中转目录与价格换算。
4. `electron/shared/model*`（领域目录）：`modelContextWindowCatalog.ts` 记录 `MiniMax-M4` 一手官方 `1_000_000` 上下文窗口，专供面板进度环与上下文预算读取。
5. `src/config/modelBoxDefaults*` & `src/config/modelFamilyIcons*`（领域目录）：`magi-2` 的默认展示顺位与 `sandai` 家族品牌图标映射（若引入 `@lobehub/icons-static-svg` 图标或沿用首字母兜底）。
6. `entries.model-call-boundary` & `entries.lane-provider-watchdog`（已登记 `justified`）：`MiniMax-M4` 直接通过现有 `pi-ai` 边界发往 `/v1/chat/completions`，不重写任何 HTTP/SSE/重试基础设施。

---

## 五、M-new 设计与实施要点（供下一步设计卡直接使用）

1. **MAGI-2（`magi-2`）建模要点**：
   - 新建 `electron/shared/videoCapabilities/magi2Apimart.ts`（或供应商无关 `magi2.ts`），`resolution` 仅留 `"1080p"`（不暴露 480p/720p），`duration` 为 `4..30` 整数默认 `5`，`generate_audio` 默认 `true`，`seed` 与 `nsfw_check` 按标准控件暴露；`enhance_prompt` 默认**不发**（省略即走默认，避免无意强制路由改变）。
   - 模式拆分：`t2v`（6 画幅含 `21:9`）、`firstlast`（首帧 `min:1, max:1`，尾帧 `min:0, max:1`；**不含 `21:9`**，增加 `"auto"` 并经 `OPTIONAL_ASPECT_PARAM_MAP` 的 `omitAuto` 省略即跟随首帧）、`ref`（6 画幅含 `21:9`，`image_ref` max 10 + `video_ref` max 5 + `audio_ref` max 5，`maxTotalReferences: 20`，`fixedParams: { omni_reference_task_type: "reference" }`）。
   - `apimartVideos.ts`：沿用 `videoModel` 工厂接入 `magi-2`（`t2vBody` + `i2vBody`），共享 `APIMART_VIDEO_QUERY` 与 `APIMART_VIDEO_STATUS`，**无需新增 `requestTransform`**（互斥键由模式投影与模板丢弃保证）。
   - 同步补齐能力表 `docs/models/capabilities/magi-2-apimart.md` 过 `capabilityTables.contract.test.ts`。
2. **MiniMax-M4（`MiniMax-M4`）建模要点**：
   - `apimartTexts.ts` 新增 `modelKey: "MiniMax-M4"`（区分大小写！），`tokenPricing: { inputPerMTokUsd: 0.64, outputPerMTokUsd: 2.48, cacheReadPerMTokUsd: 0.04, source: pricingSource("MiniMax-M4") }`；**暂不写 `supportsImageInput: true`**（待持有 Key 实测 APIMart 通道带图调用后再决定）。
   - **思考声明必须防止 400**：若开启推理档位选择，必须在 `meta` 写入 `reasoning: true` 与 `thinkingLevelMap: { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" }`（且检查 `maxOutputTokens: 262_144` 与 `pi-ai` 在未选档时经 `sdkModelForCall` 不发送 `reasoning_effort: "none"`）；同时在多轮工具调用时验证 `pi-ai` 对 APIMart 网关是否需要 `compat: { requiresReasoningContentOnAssistantMessages: true }`（实测无思考块的工具轮次是否要求空串回放）。
   - `modelContextWindowCatalog.ts` 新增 `"MiniMax-M4": { contextWindow: 1_000_000, measures: "context-window", source: "https://platform.minimax.io/docs/guides/text-generation", checkedAt: "2026-12-05" }`；`seedModelIdentity.ts` 将 `"MiniMax-M4"` 与 `"magi-2"` 纳入 `FLAGSHIP_MODEL_KEYS`。
