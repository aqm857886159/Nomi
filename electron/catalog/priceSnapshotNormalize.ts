import { isJsonRecord } from "../jsonUtils";
import type { SnapshotCategory, SnapshotModelRow, SnapshotUnitRow } from "./priceSnapshotShape";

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

function rateTable(d: Record<string, unknown>): { table: Record<string, number>; hasInputTier: boolean } | null {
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
  if (category !== "image" && category !== "video") return null;
  const verified = VERIFIED_PER_SECOND[modelId];
  if (d.billing_tiers && !verified) return { billing: "tiered", category };
  if (category === "image" && d.precharge_billing_type === "size_quality_token_formula" && d.billing_type === "tiered_token"
      && isJsonRecord(d.pricing) && d.pricing.unit === "usd_per_million_tokens" && isJsonRecord(d.size_quality_paid_prices)) {
    const rateBySizeQuality: Record<string, Record<string, number>> = {};
    for (const [key, byQuality] of Object.entries(d.size_quality_paid_prices)) {
      if (!isJsonRecord(byQuality)) continue;
      const row = Object.fromEntries(Object.entries(byQuality).filter(([, value]) => positive(value))) as Record<string, number>;
      if (Object.keys(row).length) rateBySizeQuality[key] = row;
    }
    return Object.keys(rateBySizeQuality).length ? { billing: "size-quality", category, rateBySizeQuality } : { billing: "token", category };
  }
  if (d.precharge_billing_type || d.token_price || d.billing_type === "tiered_token") return { billing: "token", category };
  if (category === "video" && d.billing_type !== "per_second") return null;
  if (category === "image" && !listedPerImage(imageList, modelId)) return null;
  const rates = rateTable(d);
  if (!rates) return null;
  const editVerified = category === "image" ? VERIFIED_PER_IMAGE_EDIT[modelId] : undefined;
  const inputRate = d.input_image_paid_price === undefined ? editVerified?.inputImageRate : d.input_image_paid_price;
  const inputImageRate = typeof inputRate === "number" && Number.isFinite(inputRate) && inputRate >= 0 ? inputRate : undefined;
  const layerSplit = category === "image" ? layerSplitOf(d) : undefined;
  return {
    billing: "per-unit", category: category as SnapshotCategory, unitRates: rates.table,
    hasInputTier: rates.hasInputTier,
    imageRefKeepsTier: verified?.imageRefKeepsTier ?? false,
    tokenSettledTiers: verified?.tokenSettledTiers.filter((tier) => tier in rates.table) ?? [],
    ...(inputImageRate !== undefined ? { inputImageRate } : {}),
    ...(editVerified?.editWithoutSizeUsesMinTier ? { editWithoutSizeUsesMinTier: true } : {}),
    ...(layerSplit ? { layerSplit } : {}),
    ...(verified?.unquotableFlags?.length ? { unquotableFlags: verified.unquotableFlags } : {}),
  };
}
