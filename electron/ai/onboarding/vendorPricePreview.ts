import { readCatalog } from "../../catalog/catalogStore";
import { userVendorBaseUrl } from "../../catalog/userVendorBase";
import { builtinVendorSeed } from "../../catalog/builtinVendorSeeds";
import { isJsonRecord } from "../../jsonUtils";
import { builtinVendorKeyOfKey } from "../../shared/builtinVendorIdentity";
import type { PriceUnknownReason, VendorPricePreview, VendorPriceQuery } from "../../shared/contracts/vendorPricePreview";
import { codeDeclaredFallbackOrigins } from "../../vendor/vendorBaseFallback";
import snapshot from "./apimartPriceSnapshot.json";

/**
 * 价目的唯一主人（D-1213-price-dated-snapshot）：价目按日期存成入仓的一份快照（`apimartPriceSnapshot.json`，
 * `scripts/refresh-apimart-price-snapshot.mjs` 约每周或随版本刷新），本机按这份表算约价——不联网问价、不带密钥、不看会员折后价。
 * 每个价都连着快照日期出来（`asOf`），估不出的必带原因（`PriceUnknownReason`）：渲染层拿不到「没日期的价」「没原因的未知」。
 */

/**
 * 图层分离按哪一档预扣：只登记官方页写明了的模型（按发给供应商的线上模型名）。
 * Seedream 5.5（docs.apimart.ai/en/api-reference/images/seedream-5-5/generation，2026-11-26 取）原文：
 * 「`1K` / `1.5K` reserve at the lower tier; `2K` / `auto` at the higher tier」；价目 `layer_decomposition_paid_prices`
 * 只有 `1K`（低档）/ `2K`（高档）两个键。默认 `auto` 因此按高档算（D-1126-se-auto-tier）。
 * Seedream 5.0 Pro 页没写 `auto` 按哪档（它的图层分离也不让选清晰度）→ 不登记，不印数。
 */
const LAYER_SPLIT_RESERVE_TIER: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "seedream-5-5": { "1k": "1K", "1.5k": "1K", "2k": "2K", auto: "2K" },
};

/** 官方总表里这个图片模型的单价单位明写「每张」（`usd_per_image`）才算——单靠单模型接口看不出单位。 */
function listedPerImage(imageList: unknown, modelId: string): boolean {
  if (!isJsonRecord(imageList) || imageList.success !== true || !isJsonRecord(imageList.data) || !isJsonRecord(imageList.data.models)) return false;
  const images = imageList.data.models.image;
  const row: unknown = Array.isArray(images) ? images.find((r: unknown) => isJsonRecord(r) && r.id === modelId) : null;
  return isJsonRecord(row) && row.specification === "image" && isJsonRecord(row.fixed_prices) && row.fixed_prices.unit === "usd_per_image";
}

/**
 * 图层分离的预扣口径：层数上限 × 档位单价 + 一张输入图的费（首张免费的模型不收）。官方按实际层数与像素档结算、失败全退，
 * 所以这是「最多大约多少」：口径 `upper-bound`，发送键印「≤」、悬停说按层数上限估，不写成实际扣费。数一个读不到就 null（不报 0、不猜）。
 * 这个方式一次只拆 1 张（只收第 1 张），请求里恰好 1 张输入图才算；草稿里还没放图时，渲染层按「放进那一张之后」要发的请求问价
 * （useNodePricePreview.priceRequest；板 2026-11-26-layer-split · layers.no-image-hint「价照印」）。
 */
function layerSplitPriceFor(query: VendorPriceQuery, d: Record<string, unknown>, imageList: unknown, source: string, asOf: string): VendorPricePreview | null {
  const maxImages = query.layerSplit?.maxImages ?? 0;
  const tier = LAYER_SPLIT_RESERVE_TIER[query.modelId]?.[(query.size ?? "auto").toLowerCase()];
  if (!tier || !Number.isSafeInteger(maxImages) || maxImages < 1 || query.count !== 1
      || query.referenceCount !== 1 || query.hasVideoInput === true) return null;
  const published = Number(d.layer_decomposition_max_images);
  if (!Number.isSafeInteger(published) || maxImages > published) return null;
  const rates = d.layer_decomposition_paid_prices;
  const rate = isJsonRecord(rates) ? rates[tier] : undefined;
  const inputRate = d.input_image_paid_price;
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0
      || typeof inputRate !== "number" || !Number.isFinite(inputRate) || inputRate < 0) return null;
  if (!listedPerImage(imageList, query.modelId)) return null;
  const chargedInputs = d.input_image_first_free === true ? 0 : 1;
  const usd = maxImages * rate + chargedInputs * inputRate;
  return Number.isFinite(usd * 10) && usd > 0 ? { kind: "upper-bound", source, usd, credits: usd * 10, asOf } : null;
}


/**
 * 一次请求在这份价目上的价：有价（四种口径）或估不出（必带原因）。永不返回 null、永不把估不出写成 0。
 * 口径：
 * - `estimate`：公开价 × 数量 × 时长；
 * - `output-estimate`：只有显式尺寸 + 质量时的官方 token 估算；
 * - `upper-bound`：图层分离按层数上限预扣；
 * - `lower-bound`：按秒计费的视频带参考图——价目只公开出片单价，出片部分恒计费、参考图只加不减，所以出片价是下限；
 *   带视频输入时价目换了「-input」档（可能更低）、图片带参考时输入图另收，都不给下限，走 `input-media`。
 */
export function publicPriceFor(query: VendorPriceQuery, detail: unknown, imageList: unknown, source: string, asOf: string = snapshot.asOf): VendorPricePreview {
  const none = (reason: PriceUnknownReason): VendorPricePreview => ({ kind: "unknown", reason, asOf });
  if (!query || !["image", "video"].includes(query.kind) || typeof query.modelId !== "string") return none("not-listed");
  if (!isJsonRecord(detail) || detail.success !== true || !isJsonRecord(detail.data)) return none("not-listed");
  const d = detail.data;
  if (d.model_name !== query.modelId || !isJsonRecord(d.membership) || d.membership.category !== query.kind) return none("not-listed");
  if (query.layerSplit) {
    if (query.kind !== "image" || d.billing_tiers || d.precharge_billing_type || d.token_price) return none("not-listed");
    return layerSplitPriceFor(query, d, imageList, source, asOf) ?? none("not-listed");
  }
  if (d.billing_tiers) return none("tiered");
  if (!Number.isSafeInteger(query.count) || query.count <= 0) return none("auto-param");
  const video = query.kind === "video";
  const withMedia = query.referenceCount > 0 || query.hasVideoInput === true;
  if (!video && d.precharge_billing_type === "size_quality_token_formula" && d.billing_type === "tiered_token"
      && isJsonRecord(d.pricing) && d.pricing.unit === "usd_per_million_tokens" && isJsonRecord(d.size_quality_paid_prices)) {
    // An explicit fixed output size/quality has an official token estimate. Input and actual billed tokens are unknown.
    if (!query.size || !query.quality || !query.resolution || query.size === "auto" || query.quality === "auto") return none("auto-param");
    if (withMedia) return none("input-media");
    const resolution = query.resolution.toLowerCase();
    const tier = d.size_quality_paid_prices[query.size + (resolution === "1k" ? "" : "@" + resolution)];
    const estimate = isJsonRecord(tier) ? tier[query.quality] : null;
    if (typeof estimate !== "number" || estimate <= 0 || !Number.isFinite(estimate * query.count * 10)) return none("not-listed");
    const usd = estimate * query.count;
    return { kind: "output-estimate", source, usd, credits: usd * 10, asOf };
  }
  if (d.precharge_billing_type || d.token_price || d.billing_type === "tiered_token") return none("token");
  if (video && d.billing_type !== "per_second") return none("not-listed");
  // The single-model endpoint omits the unit for fixed image prices; require an explicit per-image unit from the official listing.
  if (!video && !listedPerImage(imageList, query.modelId)) return none("not-listed");
  const seconds = video ? query.durationSec : 1;
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return none("auto-param");
  let rate: unknown = d.paid_price;
  if (d.resolution_enabled === true || d.resolution_paid_prices !== undefined) {
    if (!isJsonRecord(d.resolution_paid_prices)) return none("not-listed");
    if (typeof query.resolution !== "string" || !query.resolution.trim()) return none("auto-param");
    const rates = d.resolution_paid_prices;
    const audioRate = Object.keys(rates).some((k) => k.endsWith("-audio"));
    if (audioRate && typeof query.hasAudio !== "boolean") return none("auto-param");
    const key = query.resolution.toLowerCase() + (audioRate && query.hasAudio ? "-audio" : "");
    rate = Object.entries(rates).find(([k]) => k.toLowerCase() === key)?.[1];
  }
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) return none("not-listed");
  const usd = seconds * query.count * rate;
  // APIMart publishes credits = amount_usd × 10.
  if (!Number.isFinite(usd * 10)) return none("not-listed");
  if (!withMedia) return { kind: "estimate", source, usd, credits: usd * 10, asOf };
  return video && query.hasVideoInput !== true
    ? { kind: "lower-bound", source, usd, credits: usd * 10, asOf }
    : none("input-media");
}

const snapshotModels: Readonly<Record<string, unknown>> = snapshot.models;

/**
 * 这次询价在价目快照上的价；这条连接不走官方公开价目（中转站 / 改过的地址 / 不是 APIMart）→ null（键上什么都不印，不是估不出）。
 * 同步、纯本地：没有联网、没有缓存、没有加载态。
 */
export function readVendorPricePreview(query: VendorPriceQuery): VendorPricePreview | null {
  if (!query || typeof query.vendorKey !== "string" || typeof query.modelId !== "string") return null;
  const builtinKey = builtinVendorKeyOfKey(query.vendorKey);
  const seed = builtinVendorSeed(builtinKey);
  const vendor = readCatalog().vendors.find((v) => v.key === query.vendorKey);
  if (!seed?.publicPricing || !vendor) return null;
  const base = userVendorBaseUrl(vendor);
  if (!URL.canParse(base)) return null;
  const url = new URL(base);
  if (url.username || url.password || !["/", "/v1", "/v1/"].includes(url.pathname)
      || ![new URL(seed.baseUrl).origin, ...codeDeclaredFallbackOrigins(builtinKey)].includes(url.origin)) return null;
  const source = snapshot.modelUrl.replace("<id>", encodeURIComponent(query.modelId));
  return publicPriceFor(query, snapshotModels[query.modelId] ?? null, snapshot.imageList, source);
}
