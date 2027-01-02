import type { HttpOperation, Model, ProfileKind } from "./types";
import { APIMART_CREATE_TASK_ID_PATH, APIMART_STATUS_MAPPING } from "./apimartVendor";
import { declaredTextModelMeta, UPSTREAM_TEXT_MODEL_FACTS, type UpstreamTextModelKey } from "../shared/modelFacts.generated";

// apimart 文本模型（创作助手 / 拆镜头的「大脑」）的 curated 种子。
//
// 为什么需要它（Issue #9 根因）：创作助手是 agent，主控需要一个 kind="text" 的 LLM
// （electron/ai/agentChatV2.ts:chooseTextModel）。apimart 早期接入只播了图片/视频/音频生成
// 模型，没播文本模型，于是用户「接好 apimart、显示已连通」却在拆镜头时撞
// 「No local text model is configured」。修复 = 把 apimart 本就提供的 chat 大脑接出来。
//
// apimart 本身是 OpenAI 兼容 chat（R5 已核：https://docs.apimart.ai/en/api-reference/texts/general/chat-completions）：
//   POST /v1/chat/completions  { model, messages, ... }   ——同步、标准形状。
// 故文本模型**不需要 create/query mapping**：Agent 与文本任务都走 electron/ai/vendorModelConnection.ts 的
// nomiModelConfigFor（apimart 默认 providerKind=openai-compatible → baseURL=/v1 → pi-ai 的 openai-completions
// 自动补 /chat/completions）。catalog 只需一条 kind="text" 的 Model 记录，modelKey 即 chat model id。
// 每行的协议声明由生成事实统一投影，运行时只读目录。没有声明的行沿用连接协议。
//
// 默认大脑 = deepseek-v4-pro：2026-08-21 用已配置 key 调 APIMart 官方
// GET /v1/models?expand=category&category=chat 对账，并逐个以 chat + tool-call 探针确认。
// 用户可在「模型设置」自行加别的文本模型（gpt-5 / claude-opus-4-8 等），chooseTextModel
// 会把用户启用的一并纳入选择池。

/**
 * 一条文字声明凭什么写（2026-11-07 按官方文档对齐定，见设计卡 docs/plan/2026-11-07-catalog-audio-text.md「按官方文档对齐」）。
 *
 * 口径（通用协议模型）：**协议页给依据，模型列表 + 真调用给封印。** APIMart 的文字模型都走通用 OpenAI 协议，
 * 官方只给协议页和 `/v1/models` 列表接口，不逐个出模型页；所以「文档出处」认协议页，「能不能调」只认真调用——
 * 列表里有 ≠ 能调（`deepseek-v3.2` 列着却确定性 404），价目里有也 ≠ 能调。字段必填：新加一条声明就得写清这几样。
 */
type ApimartTextEvidence = {
  /** 我们发请求走的那一份通用协议页。 */
  protocolDoc: string;
  /** 模型 id 在官方文档里逐字出现的那一页（有才写；id 的写法以它为准）。 */
  modelDoc?: string;
  /** 公开价目接口（不用 Key）；`tokenPricing` 的数按它的有效值取，取法见 `apimartLatestContracts.test.ts` 的价目重算（列表价 × price_factor；分档取最高、峰谷取峰、缓存读取取高、缓存写入取 1 小时）。 */
  pricingApi: string;
  /** 是否已真跑：「未」，或有记录的那次真调用（日期 + 记录在哪）。 */
  liveCall: "未" | { checkedAt: string; record: string };
  /** 读图声明的出处：`meta.supportsImageInput: true` 必须带它（契约测试守）。`/v1/models` 的 Vision 标签或一次带图真调用才算。 */
  imageInput?: { checkedAt: string; record: string };
};

/** 一个 apimart 文本模型的 curated 定义（无 archetype / 无 mapping；modelKey = chat model id）。 */
type ApimartTextModel = {
  modelKey: string;
  labelZh: string;
  /** 合并进 Model.meta；`supportsImageInput` 供 chooseTextModel 的 imageInputRank 选型（显式声明优先于名字正则）。 */
  meta?: Record<string, unknown>;
  /** 按 token 计费的价目（USD / 每百万 token）。见 `Model.tokenPricing`。 */
  tokenPricing?: Model["tokenPricing"];
  /** 非 token 计费辅助文本模型的官方文档出处。 */
  docSource?: Model["docSource"];
  /** 显式不按 token 计费。 */
  free?: true;
  /** 这条声明凭什么写。只在代码里，不进目录记录（seedBuiltins 按字段挑着播）。 */
  evidence: ApimartTextEvidence;
};


const PRICING_CHECKED_AT = "2027-01-01";
const CHAT_PROTOCOL_DOC = "https://docs.apimart.ai/en/api-reference/texts/general/chat-completions";
/** 走 Responses 的那几行发请求依据的协议页（同一个中转的 `POST /v1/responses`，Bearer，支持 function calling）。 */
const RESPONSES_PROTOCOL_DOC = "https://docs.apimart.ai/en/api-reference/texts/openai/responses";
const GEMINI_NATIVE_PROTOCOL_DOC = "https://docs.apimart.ai/en/api-reference/texts/gemini/quickstart";
export const apimartTextPricingApi = (modelKey: string) =>
  `https://api.apimart.ai/api/pricing/model?model=${encodeURIComponent(modelKey)}`;
const pricingSource = (modelKey: string) => ({ url: apimartTextPricingApi(modelKey), checkedAt: PRICING_CHECKED_AT });
/** 只有协议页 + 价目、还没真跑过的那一类（这次新加的都是）。 */
const unrun = (modelKey: string, modelDoc?: string): ApimartTextEvidence => ({
  protocolDoc: CHAT_PROTOCOL_DOC,
  ...(modelDoc ? { modelDoc } : {}),
  pricingApi: apimartTextPricingApi(modelKey),
  liveCall: "未",
});
/** 2026-08-21 真 key 对账 + 逐个 chat、tool-call 探针（见文件头），之后一直是付费走查的缺省大脑一族。 */
const DEEPSEEK_PROBED_0821 = {
  checkedAt: "2026-08-21",
  record: "本文件头：/v1/models?expand=category&category=chat 对账 + 逐个 chat、tool-call 探针",
} as const;
/** 2026-11-08 一问一个（tests/ux/apimart-text-brains-real.paid.mjs，走 Agent 主进程大脑路，每个只问一次、不重试）。逐条结果在设计卡。 */
const ASKED_20261108 = {
  checkedAt: "2026-11-08",
  record: "docs/plan/2026-11-07-catalog-audio-text.md「一问一个结果（2026-11-08）」",
} as const;
/** 同一次里带一张暗号图再问一次，模型完整回出了暗号。 */
const SAW_IMAGE_20261108 = {
  checkedAt: "2026-11-08",
  record: "docs/plan/2026-11-07-catalog-audio-text.md「一问一个结果（2026-11-08）」：带暗号图问一次，完整回出暗号",
} as const;
/** 旧的 Chat 探针不证明 Responses 可用，实测记录按请求协议归档。 */
const unrunOnResponses = (modelKey: string, modelDoc?: string): ApimartTextEvidence => ({
  ...unrun(modelKey, modelDoc), protocolDoc: RESPONSES_PROTOCOL_DOC,
});
/** 从内置目录选档，逐模型核对低、高两档的请求和响应终态。 */
const probedOnResponses = (modelKey: string, modelDoc?: string): ApimartTextEvidence => ({
  ...unrunOnResponses(modelKey, modelDoc),
  liveCall: {
    checkedAt: "2026-12-19",
    record: "docs/evidence/2026-12-19-gpt6-luna-terra-reasoning-r13/eval-single.json",
  },
});
/** 2026-12-23 实测 APIMart 原生 /v1beta（google-generative-ai）通畅；neon / carbon 支持工具结果内联图，hydrogen 仍丢图。 */
const geminiNative = (modelKey: string, sawImage?: "sawImage"): ApimartTextEvidence => ({
  ...unrun(modelKey),
  protocolDoc: GEMINI_NATIVE_PROTOCOL_DOC,
  liveCall: { checkedAt: "2026-12-23", record: "Issue #1924 / APIMart live /v1beta wire probe (2026-12-23)" },
  ...(sawImage ? { imageInput: { checkedAt: "2026-12-23", record: "Issue #1924 / APIMart /v1beta tool-result PNG probe (2026-12-23)" } } : {}),
});
/** 协议页 + 价目 + 2026-11-08 真调用通过；`sawImage` = 同一次带图也读出来了。 */
const asked = (modelKey: string, modelDoc?: string, sawImage?: "sawImage"): ApimartTextEvidence => ({
  ...unrun(modelKey, modelDoc),
  liveCall: ASKED_20261108,
  ...(sawImage ? { imageInput: SAW_IMAGE_20261108 } : {}),
});

/**
 * apimart 的 curated 文本模型（单源）。
 *
 * - 全新安装的默认大脑见 `APIMART_FRESH_DEFAULT_TEXT_MODEL`。
 * - `deepseek-v4-pro`：老装机默认大脑（`autoTextPriority: 2`）。
 * - `deepseek-v4.1-flash`：低延迟回退（`autoTextPriority: 1`）。
 * - `gemini-4-neon`：2027-01-01 起不当默认（APIMart 转发它的工具往返报 Invalid thought signature），只能手选。
 *
 * `deepseek-v3.2` 2026-10-27 下架：APIMart 的 `/v1/models` 仍列着它，调用却确定性 404 `model_not_found`
 * （10-18 付费走查实录）。退役清单与存量迁移统一在 `electron/shared/modelRetirement.ts`（`disposition: "keep_unlisted"`）。
 * - `gemini-3.8-flash`：**自动读图的那个**（`autoImageReader`）。视频拆解读帧等没指定模型的读图走它。
 *   2026-12-05 起接替下架的 `gemini-3.5-flash`；下架表见 electron/shared/modelRetirement.ts。
 *
 * R5 实测对账（2026-08-12，真 key 打 https://api.apimart.ai）：
 *   ✅ `gemini-3.5-flash` 在 OpenAI 兼容 `/v1/chat/completions` 上活着，且认 OpenAI 式
 *      `content:[{type:"image_url",image_url:{url:"data:image/jpeg;base64,…"}}]` 多模态 part
 *      → 无需新通道，直接吃现成的文本任务执行器（electron/textTaskRunner.ts；图片经 modelImageInput 内联）。
 *   ❌ `gemini-3.0-flash` / `gemini-3-flash` 均 503 不可用——**别写这两个 id**（官方文档
 *      https://docs.apimart.ai/en/api-reference/texts/gemini/quickstart.md 列的是 3.5-flash / 3.1-pro-preview
 *      / 3-pro-preview / 2.5-pro；images 分区那些 "Gemini 3.1 Flash / Nano banana2" 是**生图**模型，别混）。
 *   ⚠️ 它是**思考型**模型：实测回「可用」两个字就烧掉 47 completion_tokens（先 thinking 再吐正文）。
 *      maxTokens 给小了 → 正文为空 + finishReason='length'，看着像"模型不行"其实是我们自己截断的
 *      （文本任务把 finishReason 带回调用方，能分清这两种空）。调用方按整段输出预算给足，别照文本模型的老经验给 200。
 *      单镜分镜提取实测：1178 token 进（图片占 1058）/ 1160 出 / 10.4s。
 *
 * 2026-11-07 新加的这一批（GPT-6 / Claude 5.5 / Gemini 4 / Qwen 3.8 / GLM 5.3 / Kimi K3 / Grok 4.7 / MiniMax M3 / Step 3.7）：
 * 依据是协议页 + 价目接口；2026-11-08 一问一个真调用：除 `claude-fable-5.1` 外都调通（它两次 402：没带输出上限时
 * APIMart 按最长输出预扣 $40，超过余额；等文本大脑总发输出上限后再问）；带暗号图问一次、完整回出暗号的 6 个
 * （Claude Opus / Sonnet / Haiku 5.5、Gemini 4 Argon、Gemini 3.8 Flash、DeepSeek V4.1 Flash）加回读图声明，
 * 其余不写读图。`qwen3.8-max` 照官方专页的写法
 * （texts/qwen3.8-max/guide），不用价目表里另挂的 `-0902`。合入前跑一遍免费的 `/v1/models` 对账
 * （tests/ux/apimart-text-list.real.mjs）和付费一问一个，调不通的在同一个 PR 里删（新加的，没有老用户）。
 */
const textModels: ApimartTextModel[] = [
  {
    modelKey: "gpt-6-astra", labelZh: "GPT-6 Astra",
    tokenPricing: { inputPerMTokUsd: 16.0, outputPerMTokUsd: 60.0, cacheReadPerMTokUsd: 1.6, cacheWritePerMTokUsd: 40.0, source: pricingSource("gpt-6-astra") },
    evidence: unrunOnResponses("gpt-6-astra"),
  },
  {
    modelKey: "gpt-6.1-sol", labelZh: "GPT-6.1 Sol",
    tokenPricing: { inputPerMTokUsd: 3.2, outputPerMTokUsd: 12.0, cacheReadPerMTokUsd: 0.16, cacheWritePerMTokUsd: 8.0, source: pricingSource("gpt-6.1-sol") },
    evidence: unrunOnResponses("gpt-6.1-sol"),
  },
  {
    modelKey: "gpt-6.1-terra", labelZh: "GPT-6.1 Terra",
    tokenPricing: { inputPerMTokUsd: 1.6, outputPerMTokUsd: 6.0, cacheReadPerMTokUsd: 0.08, cacheWritePerMTokUsd: 4.0, source: pricingSource("gpt-6.1-terra") },
    evidence: probedOnResponses("gpt-6.1-terra", new URL("context-cache", RESPONSES_PROTOCOL_DOC).href),
  },
  {
    modelKey: "gpt-6-luna", labelZh: "GPT-6 Luna",
    tokenPricing: { inputPerMTokUsd: 0.16, outputPerMTokUsd: 0.6, cacheReadPerMTokUsd: 0.016, cacheWritePerMTokUsd: 0.4, source: pricingSource("gpt-6-luna") },
    evidence: probedOnResponses("gpt-6-luna"),
  },
  {
    modelKey: "claude-opus-5-5", labelZh: "Claude Opus 5.5", meta: { supportsImageInput: true },
    tokenPricing: { inputPerMTokUsd: 3.8, outputPerMTokUsd: 19, cacheReadPerMTokUsd: 0.19, cacheWritePerMTokUsd: 7.6, source: pricingSource("claude-opus-5-5") },
    evidence: asked("claude-opus-5-5", undefined, "sawImage"),
  },
  {
    modelKey: "claude-sonnet-5-5", labelZh: "Claude Sonnet 5.5", meta: { supportsImageInput: true },
    tokenPricing: { inputPerMTokUsd: 1.9, outputPerMTokUsd: 9.5, cacheReadPerMTokUsd: 0.095, cacheWritePerMTokUsd: 3.8, source: pricingSource("claude-sonnet-5-5") },
    evidence: asked("claude-sonnet-5-5", undefined, "sawImage"),
  },
  {
    modelKey: "claude-haiku-5-5", labelZh: "Claude Haiku 5.5", meta: { supportsImageInput: true },
    tokenPricing: { inputPerMTokUsd: 0.475, outputPerMTokUsd: 2.375, cacheReadPerMTokUsd: 0.0475, cacheWritePerMTokUsd: 0.95, source: pricingSource("claude-haiku-5-5") },
    evidence: asked("claude-haiku-5-5", undefined, "sawImage"),
  },
  {
    modelKey: "claude-fable-5.1", labelZh: "Claude Fable 5.1",
    tokenPricing: { inputPerMTokUsd: 9.5, outputPerMTokUsd: 47.5, cacheReadPerMTokUsd: 0.2375, cacheWritePerMTokUsd: 19, source: pricingSource("claude-fable-5.1") },
    evidence: unrun("claude-fable-5.1"),
  },
  {
    modelKey: "gemini-4-neon", labelZh: "Gemini 4 Neon", meta: { supportsImageInput: true, supportsToolCalls: true },
    tokenPricing: { inputPerMTokUsd: 2.4, outputPerMTokUsd: 12, cacheReadPerMTokUsd: 0.12, source: pricingSource("gemini-4-neon") },
    evidence: geminiNative("gemini-4-neon", "sawImage"),
  },
  {
    modelKey: "gemini-4-carbon", labelZh: "Gemini 4 Carbon", meta: { supportsImageInput: true },
    tokenPricing: { inputPerMTokUsd: 3.2, outputPerMTokUsd: 16, cacheReadPerMTokUsd: 0.16, source: pricingSource("gemini-4-carbon") },
    evidence: geminiNative("gemini-4-carbon", "sawImage"),
  },
  {
    // 2026-12-23 实测：即使走原生 /v1beta，hydrogen 仍丢工具结果内联 PNG，不声明 supportsImageInput。
    modelKey: "gemini-4-hydrogen", labelZh: "Gemini 4 Hydrogen",
    tokenPricing: { inputPerMTokUsd: 1.2, outputPerMTokUsd: 6, cacheReadPerMTokUsd: 0.06, source: pricingSource("gemini-4-hydrogen") },
    evidence: geminiNative("gemini-4-hydrogen"),
  },
  {
    // autoImageReader：没指定模型时自动读图（视频拆解读帧）用它。2026-12-05 从 Gemini 3.5 Flash 接过来
    // （3.5 下架，用户拍板；3.8 同样能读图、收 PDF，价格一半）。
    // 注：2026-11-08 的 sawImage 实测跑在 /v1/chat/completions；原生 /v1beta 的读图/PDF 对齐尚未真跑验证（2026-12-23 上游升级窗口 429）。
    modelKey: "gemini-3.8-flash", labelZh: "Gemini 3.8 Flash", meta: { supportsImageInput: true, autoImageReader: true },
    tokenPricing: { inputPerMTokUsd: 0.6, outputPerMTokUsd: 3, cacheReadPerMTokUsd: 0.06, source: pricingSource("gemini-3.8-flash") },
    evidence: {
      ...asked("gemini-3.8-flash", undefined, "sawImage"),
      protocolDoc: GEMINI_NATIVE_PROTOCOL_DOC,
      liveCall: { checkedAt: ASKED_20261108.checkedAt, record: `${ASKED_20261108.record}（仅 /v1/chat/completions；原生 /v1beta 尚未实测）` },
      imageInput: { checkedAt: SAW_IMAGE_20261108.checkedAt, record: `${SAW_IMAGE_20261108.record}（仅 /v1/chat/completions；原生 /v1beta 读图/PDF 尚未实测）` },
    },
  },
  {
    modelKey: "deepseek-v4-pro", labelZh: "DeepSeek V4 Pro", meta: { autoTextPriority: 2, supportsImageInput: false, supportsToolCalls: true },
    tokenPricing: { inputPerMTokUsd: 1.0285712, outputPerMTokUsd: 3.0857144, cacheReadPerMTokUsd: 0.1028568, source: pricingSource("deepseek-v4-pro") },
    evidence: { protocolDoc: CHAT_PROTOCOL_DOC, modelDoc: CHAT_PROTOCOL_DOC, pricingApi: apimartTextPricingApi("deepseek-v4-pro"), liveCall: DEEPSEEK_PROBED_0821 },
  },
  {
    // autoTextPriority 1 = 同家的低延迟后备（V4 Pro 是 2）。2026-12-05 从 V4 Flash 接过来（V4 Flash 下架，用户拍板）。
    modelKey: "deepseek-v4.1-flash", labelZh: "DeepSeek V4.1 Flash", meta: { supportsImageInput: true, autoTextPriority: 1 },
    tokenPricing: { inputPerMTokUsd: 0.2285712, outputPerMTokUsd: 0.9142856, cacheReadPerMTokUsd: 0.004528, source: pricingSource("deepseek-v4.1-flash") },
    evidence: asked("deepseek-v4.1-flash", undefined, "sawImage"),
  },
  {
    modelKey: "qwen3.8-max", labelZh: "Qwen 3.8 Max",
    tokenPricing: { inputPerMTokUsd: 1.3714288, outputPerMTokUsd: 4.1142856, cacheReadPerMTokUsd: 0.1714288, cacheWritePerMTokUsd: 1.7142856, source: pricingSource("qwen3.8-max") },
    evidence: asked("qwen3.8-max", "https://docs.apimart.ai/en/api-reference/texts/qwen3.8-max/guide"),
  },
  {
    modelKey: "qwen3.8-flash", labelZh: "Qwen 3.8 Flash",
    tokenPricing: { inputPerMTokUsd: 0.0914288, outputPerMTokUsd: 0.3085712, cacheReadPerMTokUsd: 0.0114288, cacheWritePerMTokUsd: 0.1428568, source: pricingSource("qwen3.8-flash") },
    evidence: asked("qwen3.8-flash"),
  },
  {
    modelKey: "qwen3.8-27b", labelZh: "Qwen 3.8 27B",
    tokenPricing: { inputPerMTokUsd: 0.3428568, outputPerMTokUsd: 1.3714288, cacheReadPerMTokUsd: 0.0685712, cacheWritePerMTokUsd: 0.4285712, source: pricingSource("qwen3.8-27b") },
    evidence: asked("qwen3.8-27b"),
  },
  {
    modelKey: "qwen3.8-2.4t-a95b", labelZh: "Qwen 3.8 2.4T A95B",
    tokenPricing: { inputPerMTokUsd: 1.3714288, outputPerMTokUsd: 4.1142856, cacheReadPerMTokUsd: 0.1714288, cacheWritePerMTokUsd: 1.7142856, source: pricingSource("qwen3.8-2.4t-a95b") },
    evidence: asked("qwen3.8-2.4t-a95b"),
  },
  {
    modelKey: "glm-5.3", labelZh: "GLM 5.3",
    tokenPricing: { inputPerMTokUsd: 1.12, outputPerMTokUsd: 3.52, cacheReadPerMTokUsd: 0.208, source: pricingSource("glm-5.3") },
    evidence: asked("glm-5.3"),
  },
  {
    modelKey: "glm-5.3-flash", labelZh: "GLM 5.3 Flash",
    tokenPricing: { inputPerMTokUsd: 0.12, outputPerMTokUsd: 0.4, cacheReadPerMTokUsd: 0.024, source: pricingSource("glm-5.3-flash") },
    evidence: asked("glm-5.3-flash"),
  },
  {
    modelKey: "kimi-k3", labelZh: "Kimi K3",
    tokenPricing: { inputPerMTokUsd: 2.4, outputPerMTokUsd: 12, cacheReadPerMTokUsd: 0.24, source: pricingSource("kimi-k3") },
    evidence: asked("kimi-k3"),
  },
  {
    modelKey: "grok-4.7", labelZh: "Grok 4.7",
    tokenPricing: { inputPerMTokUsd: 3.8, outputPerMTokUsd: 11.4, cacheReadPerMTokUsd: 0.95, source: pricingSource("grok-4.7") },
    evidence: asked("grok-4.7"),
  },
  {
    modelKey: "minimax-m3", labelZh: "MiniMax M3",
    tokenPricing: { inputPerMTokUsd: 0.24, outputPerMTokUsd: 0.96, cacheReadPerMTokUsd: 0.048, source: pricingSource("minimax-m3") },
    evidence: asked("minimax-m3"),
  },
  {
    modelKey: "step-3.7-flash", labelZh: "Step 3.7 Flash",
    tokenPricing: { inputPerMTokUsd: 0.16, outputPerMTokUsd: 0.92, cacheReadPerMTokUsd: 0.032, source: pricingSource("step-3.7-flash") },
    evidence: asked("step-3.7-flash"),
  },
  // Context-IR 不是 chat 模型：它走 /v1/videos/generations 的异步任务，`textBrainResolver`
  // 的 `isPromptRefineOnlyModel` 明确把它挡在 Agent 主控之外（electron/ai/textBrainResolver.ts:26-31）。
  // 不按 token 计费也不是「免费」，所以两个字段都不声明——价目门岗按同一个生产判据豁免它。
  {
    modelKey: "MiniMax-H3-Context-IR", labelZh: "MiniMax H3 · Context-IR 提示词增强", meta: { promptRefineOnly: true },
    docSource: { url: "https://docs.apimart.ai/en/api-reference/videos/minimax-h3/context-ir", checkedAt: "2027-01-02" },
    evidence: {
      protocolDoc: "https://docs.apimart.ai/en/api-reference/videos/minimax-h3/context-ir",
      pricingApi: apimartTextPricingApi("MiniMax-H3-Context-IR"),
      liveCall: "未",
    },
  },
];

/**
 * 全新安装的默认助手：换人只改这一个值（备选 `"deepseek-v4.1-flash"`，它能看图），测试都读它，不另抄型号名。
 * 它在盘上带 `autoTextPriority: APIMART_FRESH_DEFAULT_PRIORITY`。这个值只有软件在全新安装时写得出，
 * 升级对账据此认出「默认是软件挑的」，把它挪到当前这个型号上（seedModelMeta.moveDefaultMarker）。
 * 没有这个值的老目录不动；用户手选的模型另存在界面侧，优先于它。
 */
export const APIMART_FRESH_DEFAULT_TEXT_MODEL: string = "deepseek-v4-pro";
export const APIMART_FRESH_DEFAULT_PRIORITY = 3;

function hasUpstreamFacts(key: string): key is UpstreamTextModelKey {
  return Object.prototype.hasOwnProperty.call(UPSTREAM_TEXT_MODEL_FACTS, key);
}

// 四行 Responses 的 textProtocol 和推理声明都由 modelFacts.generated.ts 按模型键统一投影。
// Luna / Terra 的 low、high 两档由 2026-12-19 的 R13 探针逐档验证，结果见 liveCall。
export const APIMART_TEXT_MODELS = textModels.map((row) => {
  if (!hasUpstreamFacts(row.modelKey)) return row;
  const declared = declaredTextModelMeta(row.modelKey);
  return Object.keys(declared).length ? { ...row, meta: { ...row.meta, ...declared } } : row;
});

const CONTEXT_IR_CREATE_OP: HttpOperation = {
  method: "POST",
  path: "/v1/videos/generations",
  headers: { Authorization: "Bearer {{user_api_key}}", "Content-Type": "application/json" },
  body: {
    model: "{{model.modelKey}}",
    prompt: "{{request.prompt}}",
    duration: "{{request.params.duration}}",
    aspect_ratio: "{{request.params.aspect_ratio}}",
    first_frame_image: "{{request.params.first_frame_image}}",
    last_frame_image: "{{request.params.last_frame_image}}",
    image_urls: "{{request.params.image_urls}}",
    video_urls: "{{request.params.video_urls}}",
    audio_urls: "{{request.params.audio_urls}}",
  },
  response_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
  provider_meta_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
  defaultParams: { duration: 5, aspect_ratio: "16:9" },
};

const CONTEXT_IR_QUERY_OP: HttpOperation = {
  method: "GET",
  path: "/v1/tasks/{{providerMeta.task_id}}",
  query: { language: "{{uiLanguage}}" },
  headers: { Authorization: "Bearer {{user_api_key}}" },
  response_mapping: {
    task_id: "data.id",
    status: "data.status",
    progress: "data.progress",
    credits_cost: "data.credits_cost",
    cost_usd: "data.cost",
    actual_time: "data.actual_time",
    estimated_time: "data.estimated_time",
    text: "data.result.prompt",
    error_message: "data.error.message",
  },
};

export type ApimartTextMapping = {
  id: string;
  taskKind: ProfileKind;
  modelKey: string;
  name: string;
  create: HttpOperation;
  query: HttpOperation;
  statusMapping: Record<string, string[]>;
};

export const APIMART_TEXT_MAPPINGS: ApimartTextMapping[] = [
  {
    id: "seed-apimart-minimax-h3-context-ir-prompt_refine",
    taskKind: "prompt_refine",
    modelKey: "MiniMax-H3-Context-IR",
    name: "MiniMax H3 · Context-IR 提示词增强",
    create: CONTEXT_IR_CREATE_OP,
    query: CONTEXT_IR_QUERY_OP,
    statusMapping: APIMART_STATUS_MAPPING,
  },
];
