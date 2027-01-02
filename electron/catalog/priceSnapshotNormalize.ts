import { isJsonRecord } from "../jsonUtils";
import type { InputVideoBillingRule, RoughEstimateSpec, SnapshotCategory, SnapshotModelRow, SnapshotUnitRow } from "./priceSnapshotShape";

/**
 * APIMart 公开价目（`apimartVendor.ts` 声明的 listPath / modelPath 两个免费 GET）→ 我们自己的归一行。
 * 刷新脚本逐模型调这一个函数；原始响应不入仓。读不出可靠单价的模型不出行（报价函数答「价目里没有」，不猜）。
 */

/**
 * 计费页明确写了的例外，按线上模型名登记（每条写出处与取页日期；核过才登记，没核的模型保持原判）：
 * - `seedance-2.5`：价目带 `token*` 档，但官方 Billing（docs.apimart.ai/en/api-reference/videos/seedance-2-5/generation.md，2026-12-15 取）
 *   写「Billed by seconds × resolution tier」，只有「4K is reserved at the selected resolution tier and settled using actual token usage」按 token 结算；
 *   带参考**视频**才换 input-reference 档，参考图一句未提（所以参考图只给下限，不给约数）。
 * - `seedance-2-6`：价目带 `token*` 档，官方 Billing（docs.apimart.ai/en/api-reference/videos/seedance-2-6/generation.md，2026-12-20 取）
 *   写「Submission reserves an amount using the per-second rate for the resolution; requests with reference videos use the input tier」，
 *   成功后三档都按 `completion_tokens` 多退少补。约数取提交时的预扣额（每秒价 × 秒数）：三档每秒价正好等于 token 单价 × 16:9 标准画幅
 *   每秒 token 数（720p 1280×720×24/1024 = 21600 × $11.7/M = 0.25272，1080p、4K 同理），所以不记 token 结算档；
 *   参考图同 2.5 只给下限；`web_search` 计费文档没写，打开即不报价（关着 = 官方默认，照常报价）。
 * - `seedance-2.0-mini`：官方页（apimart.ai/model/doubao-seedance-2-0-mini，2026-12-27 取）价目只有「480P / 720P」和
 *   「480P / 720P & uploaded videos」四行，写「Without a reference video, the estimate is based on output duration」——
 *   带参考**视频**才换那一档，参考图一句未提，同 2.5 只给下限。
 */
const VERIFIED_PER_SECOND: Readonly<Record<string, {
  imageRefKeepsTier: boolean;
  inputVideoRate?: number;
  inputVideoBilling?: InputVideoBillingRule;
  tokenSettledTiers: readonly string[];
  unquotableFlags?: readonly string[];
}>> = {
  // https://apimart.ai/model/magi-2-5 (2026-12-31): a separate rate per rounded source second.
  "magi-2": { imageRefKeepsTier: true, tokenSettledTiers: [], inputVideoRate: 0 },
  "magi-2.5": { imageRefKeepsTier: true, tokenSettledTiers: [], inputVideoRate: 0.05 },
  // 2027-01-02 核 /en/api-reference/videos/seedance-2-5/generation.md Billing：
  // 参考视频按 R(合计≤30) + D 走 -input 档；4K 按实际 token 结算（tokenSettledTiers 强制粗估）。
  "seedance-2.5": {
    imageRefKeepsTier: true,
    tokenSettledTiers: ["4k"],
    inputVideoBilling: {
      formula: "sum",
      rounding: "none",
      maxInputSeconds: 30,
      source: { url: "https://docs.apimart.ai/en/api-reference/videos/seedance-2-5/generation.md", checkedAt: "2027-01-02" },
    },
  },
  // 2027-01-02 核 seedance-2-0/generation.md 无计费节，seedance-2-6/generation.md 未写输入秒数公式：均不登记 inputVideoBilling，带参考视频一律只报「约」。
  "seedance-2.0-mini": { imageRefKeepsTier: true, tokenSettledTiers: [] },
  "seedance-2-6": { imageRefKeepsTier: true, tokenSettledTiers: [], unquotableFlags: ["web_search"] },
  // 2027-01-02 核 /en/api-reference/videos/kling-v4/generation.md Billing：
  // T2V/I2V/纯图音参考按标准档 × 输出秒数；续写按标准档 × 新增秒数；编辑与带参考视频按 D + max(D, ceil(sum R, ≤30)) 走 -input 档，编辑省略 duration 跟随输入片。
  "kling-v4": {
    imageRefKeepsTier: true,
    tokenSettledTiers: [],
    inputVideoBilling: {
      formula: "at-least-output",
      rounding: "ceil",
      maxInputSeconds: 30,
      editFollowsInput: true,
      extendUsesStandardRate: true,
      source: { url: "https://docs.apimart.ai/en/api-reference/videos/kling-v4/generation.md", checkedAt: "2027-01-02" },
    },
  },
  // 2027-01-02 核 /en/api-reference/videos/kling-v4-flash/generation.md Billing：
  // 纯图参考与续写走标准档；编辑与参考视频按 D + max(D, ceil(sum R, ≤20)) 走 -input 档，编辑省略 duration 跟随输入片。
  "kling-v4-flash": {
    imageRefKeepsTier: true,
    tokenSettledTiers: [],
    inputVideoBilling: {
      formula: "at-least-output",
      rounding: "ceil",
      maxInputSeconds: 20,
      editFollowsInput: true,
      extendUsesStandardRate: true,
      source: { url: "https://docs.apimart.ai/en/api-reference/videos/kling-v4-flash/generation.md", checkedAt: "2027-01-02" },
    },
  },
  // 2027-01-02 核 /en/api-reference/videos/apimart-zoe/generation.md L210-216/254/420+：
  // 无参考视频按 D，带参考视频按 D + max(floor(sum R), ceil(D×2/3))；auto/reference 单段 1.8–15.2s、edit 单段 3.8–30.2s、最多 10 段；自动时长与编辑按 30s 预扣。
  "apimart-zoe": {
    imageRefKeepsTier: true,
    tokenSettledTiers: [],
    inputVideoBilling: {
      formula: "at-least-two-thirds-output",
      rounding: "floor",
      maxPerClipSeconds: 15.2,
      maxClips: 10,
      editMaxPerClipSeconds: 30.2,
      editReserveDurationSec: 30,
      source: { url: "https://docs.apimart.ai/en/api-reference/videos/apimart-zoe/generation.md", checkedAt: "2027-01-02" },
    },
  },
};

// 2026-12-19 核对 https://docs.apimart.ai/en/api-reference/images/gpt-image-2/generation.md
// 改图省略 size 时输出跟随输入图。单模型价目若列出输入图单价，只覆盖输入费率。
const VERIFIED_PER_IMAGE_EDIT: Readonly<Record<string, { inputImageRate: number; editWithoutSizeUsesMinTier?: boolean }>> = {
  "gpt-image-2": { inputImageRate: 0, editWithoutSizeUsesMinTier: true },
};

/** 官方总表里这个图片模型的单价单位明写「每张」（`usd_per_image`）才算——单靠单模型接口看不出单位。 */
function listedPerImage(imageList: unknown, modelId: string): boolean {
  if (!isJsonRecord(imageList) || imageList.success !== true || !isJsonRecord(imageList.data) || !isJsonRecord(imageList.data.models)) return false;
  const images = imageList.data.models.image;
  const row: unknown = Array.isArray(images) ? images.find((r: unknown) => isJsonRecord(r) && r.id === modelId) : null;
  return isJsonRecord(row) && row.specification === "image" && isJsonRecord(row.fixed_prices) && row.fixed_prices.unit === "usd_per_image";
}

const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

const ROUGH_DEFAULT_TIERS = ["1:1", "1k", "720p", "540p", "480p", "std", "pro", "video", "*"];

// 2026-12-25 核官方文档默认值（当接口未用 default_spec 指明时）：
// - happywan-prime：https://docs.apimart.ai/en/api-reference/videos/happywan/generation.md 明写 resolution default="1080P"。
// - pixverse-v6 / pixverse-v6-max：2026-12-27 实测 /api/pricing/model paid_price 为 0.024 / 0.032（对应 540p）。
const VERIFIED_ROUGH_DEFAULT_TIERS: Readonly<Record<string, string>> = {
  "happywan-prime": "1080p",
  "pixverse-v6": "540p",
  "pixverse-v6-max": "540p",
};

/** 展示用输出档。绝不从 token_price、token_pricing 或输入档推算输出价。 */
function roughRow(modelId: string, d: Record<string, unknown>, category: SnapshotCategory, billing: "tiered" | "token"): SnapshotModelRow {
  const row = { billing, category };
  const rates = new Map<string, number>();
  const add = (key: string, value: unknown) => {
    const tier = key.trim().toLowerCase();
    if (tier && !/^token(?:-|$)/.test(tier) && !tier.endsWith("-input") && positive(value)) rates.set(tier, value);
  };
  const collect = (table: unknown) => {
    if (isJsonRecord(table)) for (const [key, value] of Object.entries(table)) add(key, value);
  };
  collect(d.resolution_paid_prices);
  if (billing === "tiered") {
    const tiers = d.billing_tier_paid_prices;
    collect(tiers);
    if (isJsonRecord(d.billing_matrix_paid_prices)) {
      for (const [key, prices] of Object.entries(d.billing_matrix_paid_prices)) {
        if (isJsonRecord(prices)) {
          add(key, prices.video);
          add(key + "-audio", prices.audio);
        } else add(key, prices);
      }
    }
    // 模式表只单列升级档时，基础秒价对应无声标准档。分辨率表的音频附加档不属于这种模式。
    if (category === "video" && !rates.has("std") && isJsonRecord(tiers)
      && Object.entries(tiers).some(([key, value]) => /^(pro|sound|pro-sound)$/i.test(key.trim()) && positive(value))) {
      add("std", d.paid_price);
    }
    if (!rates.size) add("*", d.paid_price);
  } else {
    const precharge = isJsonRecord(d.precharge_prices) ? d.precharge_prices : undefined;
    if (!rates.size) collect(precharge?.resolution_prices);
    // 只单列 4K 的图片仍有独立的普通预扣，沿用价目的 default 档名，不假定普通档的分辨率。
    if (category === "image" && rates.size === 1 && rates.has("4k") && d.default_spec === "default") add("default", d.paid_price);
    if (!rates.size) add("*", d.paid_price);
    if (!rates.size) add("*", precharge?.model_price);
    if (!rates.size) add("*", d.model_price);
  }
  // 未列常用档时选最低非 4K 价，同价按档名稳定排序；文档明写默认值且在表内的优先。
  const verifiedDefault = VERIFIED_ROUGH_DEFAULT_TIERS[modelId];
  const defaultTier = (verifiedDefault && rates.has(verifiedDefault) ? verifiedDefault : undefined)
    ?? ROUGH_DEFAULT_TIERS.find(key => rates.has(key))
    ?? [...rates].filter(([tier]) => tier !== "4k")
      .sort(([a, left], [b, right]) => left - right || a.localeCompare(b))[0]?.[0];
  if (!defaultTier) return row;
  const roughEstimate: RoughEstimateSpec = {
    basis: billing === "tiered" ? "official-tier" : "official-token",
    unitRates: Object.fromEntries(rates),
    defaultTier,
    ...(billing === "token" && category === "video" && d.billing_type !== "per_second" && d.precharge_billing_type === "fixed"
      ? { perCall: true } : {}),
  };
  return { ...row, roughEstimate };
}

// 2026-12-20 / 2026-12-27 核对 /api/pricing/model。部分模型只列升级档，普通档用 paid_price。
// 只展开档案明确支持且已核实 paid_price 对应基础档的规格，未列的 8K 等不能套基础价。
const BASE_RESOLUTIONS: Readonly<Record<string, readonly string[]>> = {
  "gemini-3-pro-image-preview": ["1k", "2k"],
  "MiniMax-Hailuo-2.3": ["768p"],
  "MiniMax-Hailuo-2.3-Fast": ["768p"],
  "wan2.6": ["720p"],
  "wan2.7": ["720p"],
  "wan2.7-r2v": ["720p"],
  "wan2.7-videoedit": ["720p"],
};

// 2026-12-20 / 2026-12-27 核对各模型 generation.md 与 /api/pricing/model。
// 注意：仅登记「线上省略该字段时供应商实际采用的默认档」，不把 Nomi 界面默认当成线上默认。
const REQUEST_RULES: Readonly<Record<string, Pick<SnapshotUnitRow, "defaultResolution" | "defaultDurationSec" | "unquotableFlags">>> = {
  "MiniMax-H3": { defaultResolution: "2k" },
  "MiniMax-H3-Max": { defaultResolution: "768p" },
  "MiniMax-Hailuo-2.3": { defaultResolution: "768p", defaultDurationSec: 6 },
  "MiniMax-Hailuo-2.3-Fast": { defaultResolution: "768p", defaultDurationSec: 6 },
  "flux-3-video": { defaultResolution: "hd" },
  "gemini-3-pro-image-preview": { defaultResolution: "1k" },
  "gemini-3.1-flash-image-preview": { defaultResolution: "1k" },
  "gemini-omni-1.2-flash-ext": { defaultResolution: "720p", defaultDurationSec: 10 },
  "grok-imagine-1.5-video-apimart": { defaultDurationSec: 6 },
  "grok-imagine-video-1.5": { defaultDurationSec: 8 },
  "happyhorse-1.1": { defaultResolution: "1080p" },
  "happywan": { defaultResolution: "1080p", unquotableFlags: ["return_last_frame"] },
  "kling-v4-flash": { defaultResolution: "720p" },
  "kling-v4.5-preview": { defaultResolution: "1080p" },
  "muse-image-ext": { defaultResolution: "1k" },
  "muse-video-ext": { defaultResolution: "720p", defaultDurationSec: 10 },
  "nano-banana-3-ext": { unquotableFlags: ["google_search", "image_search"] },
  "seedance-2.0": { defaultResolution: "720p" },
  "seedance-2.0-fast": { defaultResolution: "720p" },
  "seedance-2.0-mini": { defaultResolution: "720p" },
  "seedance-2.5": { defaultResolution: "720p" },
  "seedream-5-0-pro": { defaultResolution: "1k" },
  "seedream-5-5": { defaultResolution: "2k" },
  "veo3.1-fast": { defaultDurationSec: 8 },
  "veo3.1-lite": { defaultDurationSec: 8 },
  "veo3.1-quality": { defaultDurationSec: 8 },
  "viduq3": { defaultResolution: "720p" },
  "viduq3-pro": { defaultResolution: "720p" },
  "viduq3-turbo": { defaultResolution: "720p" },
  "viduq4-preview": { defaultResolution: "720p" },
  "wan3.0-video": { defaultResolution: "1080p" },
  "wan3.0-video-prime": { defaultResolution: "1080p" },
};

function rateTable(modelId: string, d: Record<string, unknown>): { table: Record<string, number>; hasInputTier: boolean; inputTable?: Record<string, number> } | null {
  if (d.resolution_enabled === true || d.resolution_paid_prices !== undefined) {
    if (!isJsonRecord(d.resolution_paid_prices)) return null;
    const table: Record<string, number> = {};
    const inputTable: Record<string, number> = {};
    let hasInputTier = false;
    for (const [key, value] of Object.entries(d.resolution_paid_prices)) {
      const tier = key.toLowerCase();
      if (tier.endsWith("-input")) {
        hasInputTier = true;
        const base = tier.slice(0, -"-input".length);
        if (!base || !positive(value)) return null;
        inputTable[base] = value;
        continue;
      }
      if (!positive(value)) return null;
      table[tier] = value;
    }
    if (d.default_spec === "default" && d.default_spec_source === "unit_price" && positive(d.paid_price)) {
      for (const tier of BASE_RESOLUTIONS[modelId] ?? []) table[tier] ??= d.paid_price;
    }
    return Object.keys(table).length > 0
      ? { table, hasInputTier, ...(Object.keys(inputTable).length > 0 ? { inputTable } : {}) }
      : null;
  }
  return positive(d.paid_price) ? { table: { "*": d.paid_price }, hasInputTier: false } : null;
}

function layerSplitOf(d: Record<string, unknown>): SnapshotUnitRow["layerSplit"] {
  const max = Number(d.layer_decomposition_max_images);
  const prices = d.layer_decomposition_paid_prices;
  if (!Number.isSafeInteger(max) || max < 1 || !isJsonRecord(prices)) return undefined;
  const rateByTier: Record<string, number> = {};
  for (const [tier, value] of Object.entries(prices)) { if (!positive(value)) return undefined; rateByTier[tier] = value; }
  return Object.keys(rateByTier).length ? { maxImages: max, rateByTier, inputFirstFree: d.input_image_first_free === true } : undefined;
}

const FREE_INPUT_IMAGE_MODELS = new Set(["magi-2", "magi-2.5", "viduq4-preview", "flux-3-image", "flux-3-image-klein", "kling-v4", "kling-v4.5-preview"]);
const FIRST_FREE_IMAGE_MODELS = new Set(["seedream-5-5", "seedream-5-0-pro"]);

function resolveInputImagePricing(
  modelId: string,
  category: SnapshotCategory,
  d: Record<string, unknown>,
  inputRate: unknown,
  inputImageRate: number | undefined,
): SnapshotUnitRow["inputImagePricing"] {
  // 官方文档明确的免费参考图。若刷新时价目新增输入费或输入费率异常，不再按免费报。
  if (FREE_INPUT_IMAGE_MODELS.has(modelId) && (inputRate === undefined || inputRate === 0)) {
    return { freeCount: 0, ratePerExtra: 0 };
  }
  if (inputImageRate === undefined || inputImageRate <= 0) return undefined;
  if (typeof d.input_image_free_count === "number" && Number.isSafeInteger(d.input_image_free_count) && d.input_image_free_count >= 0) {
    return { freeCount: d.input_image_free_count, ratePerExtra: inputImageRate };
  }
  if (typeof d.input_image_first_free === "boolean" && (category === "video" || FIRST_FREE_IMAGE_MODELS.has(modelId))) {
    return { freeCount: d.input_image_first_free ? 1 : 0, ratePerExtra: inputImageRate };
  }
  return undefined;
}

function normalizePerUnitRow(
  modelId: string,
  d: Record<string, unknown>,
  category: SnapshotCategory,
  imageList: unknown,
  verified: (typeof VERIFIED_PER_SECOND)[string] | undefined,
): SnapshotModelRow | null {
  if (category === "video" && d.billing_type !== "per_second") return null;
  if (category === "image" && !listedPerImage(imageList, modelId)) return null;
  const rates = rateTable(modelId, d);
  if (!rates) return null;
  const editVerified = category === "image" ? VERIFIED_PER_IMAGE_EDIT[modelId] : undefined;
  const inputRate = d.input_image_paid_price === undefined ? editVerified?.inputImageRate : d.input_image_paid_price;
  const inputImageRate = typeof inputRate === "number" && Number.isFinite(inputRate) && inputRate >= 0 ? inputRate : undefined;
  const layerSplit = category === "image" ? layerSplitOf(d) : undefined;
  const inputImagePricing = resolveInputImagePricing(modelId, category, d, inputRate, inputImageRate);
  const apiDefaultSpec = typeof d.default_spec === "string" ? d.default_spec.trim().toLowerCase() : "";
  const rules = REQUEST_RULES[modelId];
  const rawDefaultRes = rules?.defaultResolution ?? (apiDefaultSpec || undefined);
  // 只在目标档确实存在于 unitRates 时才写入 defaultResolution，避免刷新时产出不合 schema 的行。
  const defaultResolution = rawDefaultRes && Object.prototype.hasOwnProperty.call(rates.table, rawDefaultRes)
    ? rawDefaultRes : undefined;
  const unquotableFlags = verified?.unquotableFlags?.length ? verified.unquotableFlags : rules?.unquotableFlags;
  return {
    billing: "per-unit", category, unitRates: rates.table,
    hasInputTier: rates.hasInputTier,
    ...(rates.inputTable ? { inputVideoUnitRates: rates.inputTable } : {}),
    ...(rates.inputTable && verified?.inputVideoBilling ? { inputVideoBilling: verified.inputVideoBilling } : {}),
    imageRefKeepsTier: verified?.imageRefKeepsTier ?? false,
    tokenSettledTiers: verified?.tokenSettledTiers.filter((tier) => tier in rates.table) ?? [],
    ...(defaultResolution ? { defaultResolution } : {}),
    ...(rules?.defaultDurationSec ? { defaultDurationSec: rules.defaultDurationSec } : {}),
    ...(verified?.inputVideoRate !== undefined ? { inputVideoRate: verified.inputVideoRate } : {}),
    ...(inputImagePricing ? { inputImagePricing } : {}),
    ...(inputImageRate !== undefined ? { inputImageRate } : {}),
    ...(editVerified?.editWithoutSizeUsesMinTier ? { editWithoutSizeUsesMinTier: true } : {}),
    ...(layerSplit ? { layerSplit } : {}),
    ...(unquotableFlags?.length ? { unquotableFlags } : {}),
  };
}

function normalizeAudioMinuteRow(d: Record<string, unknown>): SnapshotModelRow | null {
  if (!isJsonRecord(d.billing_tier_paid_prices)) return null;
  const usdPerMinute: Record<string, number> = {};
  for (const [tier, value] of Object.entries(d.billing_tier_paid_prices)) {
    if (!positive(value)) return null;
    usdPerMinute[tier] = value;
  }
  return Object.keys(usdPerMinute).length ? { billing: "per-minute", category: "audio", usdPerMinute } : null;
}

function normalizeResolutionDurationRow(d: Record<string, unknown>, category: SnapshotCategory): SnapshotModelRow | null {
  if (!isJsonRecord(d.resolution_duration_paid_prices)) return null;
  const rates = new Map<string, number>();
  for (const [key, value] of Object.entries(d.resolution_duration_paid_prices)) {
    const tier = key.trim().toLowerCase();
    if (/^\d+(?:p|k)-\d+s$/.test(tier) && positive(value)) rates.set(tier, value);
  }
  const spec = typeof d.default_spec === "string" ? d.default_spec.trim().toLowerCase() : "";
  const defaultTier = rates.has(spec) ? spec : [...rates].filter(([tier]) => !tier.startsWith("4k-"))
    .sort(([, left], [, right]) => left - right)[0]?.[0];
  if (!defaultTier) return null;
  return { billing: "tiered", category, roughEstimate: {
    basis: "official-tier", unitRates: Object.fromEntries(rates), defaultTier, perCall: true,
  } };
}

function normalizeSizeQualityRow(modelId: string, d: Record<string, unknown>, category: SnapshotCategory): SnapshotModelRow {
  const rateBySizeQuality: Record<string, Record<string, number>> = {};
  if (isJsonRecord(d.size_quality_paid_prices)) {
    for (const [key, byQuality] of Object.entries(d.size_quality_paid_prices)) {
      if (!isJsonRecord(byQuality)) continue;
      const row = Object.fromEntries(Object.entries(byQuality).filter(([, value]) => positive(value))) as Record<string, number>;
      if (Object.keys(row).length) rateBySizeQuality[key] = row;
    }
  }
  if (!Object.keys(rateBySizeQuality).length) return roughRow(modelId, d, category, "token");
  return {
    billing: "size-quality", category: "image", rateBySizeQuality,
    ...(rateBySizeQuality["1:1"]?.medium ? { defaultSizeKey: "1:1", defaultQuality: "medium" } : {}),
  };
}

/** `detail` 是单模型响应，`imageList` 是总表响应。不认的形状返回 null（不出行）。 */
export function normalizeApimartModel(modelId: string, detail: unknown, imageList: unknown): SnapshotModelRow | null {
  if (!isJsonRecord(detail) || detail.success !== true || !isJsonRecord(detail.data)) return null;
  const d = detail.data;
  if (d.model_name !== modelId || !isJsonRecord(d.membership)) return null;
  const category = d.membership.category;
  if (category === "audio" && d.billing_type === "per_minute") return normalizeAudioMinuteRow(d);
  if (category !== "image" && category !== "video") return null;
  if (category === "video" && d.billing_type === "resolution_duration") return normalizeResolutionDurationRow(d, category);
  const verified = VERIFIED_PER_SECOND[modelId];
  if (d.billing_tiers && !verified) return roughRow(modelId, d, category, "tiered");
  if (category === "image" && d.precharge_billing_type === "size_quality_token_formula" && d.billing_type === "tiered_token"
      && isJsonRecord(d.pricing) && d.pricing.unit === "usd_per_million_tokens" && isJsonRecord(d.size_quality_paid_prices)) {
    return normalizeSizeQualityRow(modelId, d, category);
  }
  if (d.precharge_billing_type || d.token_price || d.billing_type === "tiered_token") return roughRow(modelId, d, category, "token");
  return normalizePerUnitRow(modelId, d, category, imageList, verified);
}
