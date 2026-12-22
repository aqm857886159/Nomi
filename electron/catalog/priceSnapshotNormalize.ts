import { isJsonRecord } from "../jsonUtils";
import type { RoughEstimateSpec, SnapshotCategory, SnapshotModelRow, SnapshotUnitRow } from "./priceSnapshotShape";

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
 */
const VERIFIED_PER_SECOND: Readonly<Record<string, { imageRefKeepsTier: boolean; tokenSettledTiers: readonly string[]; unquotableFlags?: readonly string[] }>> = {
  "seedance-2.5": { imageRefKeepsTier: true, tokenSettledTiers: ["4k"] },
  "seedance-2-6": { imageRefKeepsTier: true, tokenSettledTiers: [], unquotableFlags: ["web_search"] },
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

/** 展示用输出档。绝不从 token_price、token_pricing 或输入档推算输出价。 */
function roughRow(d: Record<string, unknown>, category: SnapshotCategory, billing: "tiered" | "token"): SnapshotModelRow {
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
  // 未列常用档时选最低非 4K 价，同价按档名稳定排序。
  const defaultTier = ROUGH_DEFAULT_TIERS.find(key => rates.has(key))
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

// 2026-12-20 核对 /api/pricing/model。部分模型只列升级档，普通档用 paid_price。
// 只展开档案明确支持的基础规格，未列的 8K 等不能套基础价。
const BASE_RESOLUTIONS: Readonly<Record<string, readonly string[]>> = {
  "gemini-3-pro-image-preview": ["1k", "2k"],
  "MiniMax-Hailuo-2.3": ["768p"],
  "MiniMax-Hailuo-2.3-Fast": ["768p"],
};

// 2026-12-20 核对各模型 generation.md。省略字段时的固定规格和开启后尚未核价的开关。
const REQUEST_RULES: Readonly<Record<string, Pick<SnapshotUnitRow, "defaultResolution" | "defaultDurationSec" | "unquotableFlags" | "tierAxes" | "inputImagePricing">>> = {
  // 2026-12-22 核 apimart.ai/zh/model/flux-3.1-image「如何计费」：「单价取决于模式和像素档位。参考图、蒙版、定位框和联网参考均不额外收费」；
  // 「总像素不超过 150 万、300 万、600 万、1000 万和 1400 万时，依次计入 1MP、2MP、4MP、8MP 和 12MP 档，更大的尺寸计入 16MP 档。等于分界值时按低档计算」。
  "flux-3.1-image": {
    tierAxes: { prefix: { key: "mode", default: "quality" }, pixelBands: {
      bands: [[1_500_000, "1mp"], [3_000_000, "2mp"], [6_000_000, "4mp"], [10_000_000, "8mp"], [14_000_000, "12mp"]].map(([maxPixels, tier]) => ({ maxPixels: maxPixels as number, tier: tier as string })),
      above: "16mp",
    } },
    inputImagePricing: { freeCount: 0, ratePerExtra: 0 },
  },
  // 2026-12-22 核 apimart.ai/zh/model/flux-3.1-video「如何计费」：「按所选模式和分辨率的每秒单价乘以输出秒数。文生和首帧同价，使用任意参考图片、视频或音频时按 REF 档计费」。
  "flux-3.1-video": { tierAxes: { prefix: { key: "mode", default: "quality" }, referenceSegment: "ref" }, inputImagePricing: { freeCount: 0, ratePerExtra: 0 } },
  "kling-v4-flash": { defaultResolution: "720p" },
  "muse-video-ext": { defaultResolution: "720p", defaultDurationSec: 10 },
  "nano-banana-3-ext": { unquotableFlags: ["google_search", "image_search"] },
  "happywan": { unquotableFlags: ["return_last_frame"] },
  "happywan-prime": { unquotableFlags: ["return_last_frame"] },
};

function rateTable(modelId: string, d: Record<string, unknown>): { table: Record<string, number>; hasInputTier: boolean } | null {
  if (d.resolution_enabled === true || d.resolution_paid_prices !== undefined) {
    if (!isJsonRecord(d.resolution_paid_prices)) return null;
    const table: Record<string, number> = {};
    let hasInputTier = false;
    for (const [key, value] of Object.entries(d.resolution_paid_prices)) {
      const tier = key.toLowerCase();
      if (tier.endsWith("-input")) { hasInputTier = true; continue; }
      if (!positive(value)) return null;
      table[tier] = value;
    }
    if (d.default_spec === "default" && d.default_spec_source === "unit_price" && positive(d.paid_price)) {
      for (const tier of BASE_RESOLUTIONS[modelId] ?? []) table[tier] ??= d.paid_price;
    }
    return Object.keys(table).length > 0 ? { table, hasInputTier } : null;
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

/** `detail` 是单模型响应，`imageList` 是总表响应。不认的形状返回 null（不出行）。 */
export function normalizeApimartModel(modelId: string, detail: unknown, imageList: unknown): SnapshotModelRow | null {
  if (!isJsonRecord(detail) || detail.success !== true || !isJsonRecord(detail.data)) return null;
  const d = detail.data;
  if (d.model_name !== modelId || !isJsonRecord(d.membership)) return null;
  const category = d.membership.category;
  if (category === "audio" && d.billing_type === "per_minute" && isJsonRecord(d.billing_tier_paid_prices)) {
    const usdPerMinute: Record<string, number> = {};
    for (const [tier, value] of Object.entries(d.billing_tier_paid_prices)) {
      if (!positive(value)) return null;
      usdPerMinute[tier] = value;
    }
    return Object.keys(usdPerMinute).length ? { billing: "per-minute", category: "audio", usdPerMinute } : null;
  }
  if (category !== "image" && category !== "video") return null;
  if (category === "video" && d.billing_type === "resolution_duration" && isJsonRecord(d.resolution_duration_paid_prices)) {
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
  const verified = VERIFIED_PER_SECOND[modelId];
  if (d.billing_tiers && !verified) return roughRow(d, category, "tiered");
  if (category === "image" && d.precharge_billing_type === "size_quality_token_formula" && d.billing_type === "tiered_token"
      && isJsonRecord(d.pricing) && d.pricing.unit === "usd_per_million_tokens" && isJsonRecord(d.size_quality_paid_prices)) {
    const rateBySizeQuality: Record<string, Record<string, number>> = {};
    for (const [key, byQuality] of Object.entries(d.size_quality_paid_prices)) {
      if (!isJsonRecord(byQuality)) continue;
      const row = Object.fromEntries(Object.entries(byQuality).filter(([, value]) => positive(value))) as Record<string, number>;
      if (Object.keys(row).length) rateBySizeQuality[key] = row;
    }
    if (!Object.keys(rateBySizeQuality).length) return roughRow(d, category, "token");
    return {
      billing: "size-quality", category, rateBySizeQuality,
      ...(rateBySizeQuality["1:1"]?.medium ? { defaultSizeKey: "1:1", defaultQuality: "medium" } : {}),
    };
  }
  if (d.precharge_billing_type || d.token_price || d.billing_type === "tiered_token") return roughRow(d, category, "token");
  if (category === "video" && d.billing_type !== "per_second") return null;
  if (category === "image" && !listedPerImage(imageList, modelId)) return null;
  const rates = rateTable(modelId, d);
  if (!rates) return null;
  const editVerified = category === "image" ? VERIFIED_PER_IMAGE_EDIT[modelId] : undefined;
  const inputRate = d.input_image_paid_price === undefined ? editVerified?.inputImageRate : d.input_image_paid_price;
  const inputImageRate = typeof inputRate === "number" && Number.isFinite(inputRate) && inputRate >= 0 ? inputRate : undefined;
  const layerSplit = category === "image" ? layerSplitOf(d) : undefined;
  // 官方文档明确的免费参考图。若刷新时价目新增输入费或输入费率异常，不再按免费报。
  const freeImages = ["viduq4-preview", "flux-3-image", "flux-3-image-klein"].includes(modelId)
    && (inputRate === undefined || inputRate === 0);
  return {
    billing: "per-unit", category: category as SnapshotCategory, unitRates: rates.table,
    hasInputTier: rates.hasInputTier,
    imageRefKeepsTier: verified?.imageRefKeepsTier ?? false,
    tokenSettledTiers: verified?.tokenSettledTiers.filter((tier) => tier in rates.table) ?? [],
    ...REQUEST_RULES[modelId],
    ...(freeImages ? { inputImagePricing: { freeCount: 0, ratePerExtra: 0 } } : {}),
    ...(inputImageRate !== undefined ? { inputImageRate } : {}),
    ...(editVerified?.editWithoutSizeUsesMinTier ? { editWithoutSizeUsesMinTier: true } : {}),
    ...(layerSplit ? { layerSplit } : {}),
    ...(verified?.unquotableFlags?.length ? { unquotableFlags: verified.unquotableFlags } : {}),
  };
}
