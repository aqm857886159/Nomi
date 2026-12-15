import type { CatalogState } from "../../catalog/types";
import { userVendorBaseUrl } from "../../catalog/userVendorBase";
import { builtinVendorSeed } from "../../catalog/builtinVendorSeeds";
import { parsePriceSnapshot, type SnapshotUnitRow, type VendorPriceSnapshot } from "../../catalog/priceSnapshotShape";
import priceSnapshotJson from "../../catalog/priceSnapshot.json";
import { builtinVendorKeyOfKey } from "../../shared/builtinVendorIdentity";
import type { PriceUnknownReason, VendorPricePreview, VendorPriceQuery, VendorPriceRequest } from "../../shared/contracts/vendorPricePreview";
import { codeDeclaredFallbackOrigins } from "../../vendor/vendorBaseFallback";
import { createCatalogModelPricingResolver } from "../../productionRun/catalogPricingResolver";
import { deriveShotPrice } from "../../productionRun/shotPricing";
import { priceQueryFromFinalRequest, renderFinalPriceRequest } from "./vendorPriceRequest";

/**
 * 价格的唯一主人（D-1213-price-dated-snapshot + 2026-12-15 协调拍板「价格只有一个主人、按最终请求体报价」）。
 *
 * 一个节点在任何界面报出的价都从 `quoteFinalRequest` 出：它拿发送那一刻的最终请求体，
 * ① 用户在目录里给这个模型填了 `model.pricing` → 按它算（内部算式是 `deriveShotPrice`；用户填的优先，是明确的优先规则，不是兜底）；
 * ② 没填 → 查入仓的价目快照（`electron/catalog/priceSnapshot.json`，按 vendorKey 分键、带日期）。
 * 不联网问价、不带密钥、不看会员折后价。每个价连着日期出来（`asOf`），估不出的必带原因（`PriceUnknownReason`）：
 * 渲染层拿不到「没日期的价」「没原因的未知」，也不会把「估不出」当成 0。
 *
 * 单位：快照价是美元，积分 = 美元 × 10（APIMart 官方用量说明，`docs/plan/2026-11-17-cost-step1-estimate.md`）；
 * 目录 `pricing.cost` 的定义是「生成一次扣多少点」（`electron/catalog/types.ts`），APIMart 连接上就是 APIMart 积分，两支同一种额度。
 */
const snapshotFile = parsePriceSnapshot(priceSnapshotJson);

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

const quote = (kind: "estimate" | "output-estimate" | "upper-bound" | "lower-bound", usd: number, source: string, asOf: string): VendorPricePreview | null =>
  Number.isFinite(usd * 10) && usd > 0 ? { kind, origin: "snapshot", usd, credits: usd * 10, source, asOf } : null;

/**
 * 图层分离的预扣口径：层数上限 × 档位单价 + 一张输入图的费（首张免费的模型不收）。官方按实际层数与像素档结算、失败全退，
 * 所以这是「最多大约多少」：口径 `upper-bound`，发送键印「≤」。这个方式一次只拆 1 张（只收第 1 张），请求里恰好 1 张输入图才算；
 * 草稿里还没放图时，渲染层按「放进那一张之后」要发的请求问价（useNodePricePreview.priceRequest；板 2026-11-26-layer-split · layers.no-image-hint）。
 */
function layerSplitPrice(query: VendorPriceQuery, row: SnapshotUnitRow, source: string, asOf: string): VendorPricePreview | null {
  const split = row.layerSplit;
  const maxImages = query.layerSplit?.maxImages ?? 0;
  const tier = LAYER_SPLIT_RESERVE_TIER[query.modelId]?.[(query.size ?? "auto").toLowerCase()];
  if (!split || !tier || row.inputImageUsd === undefined || !Number.isSafeInteger(maxImages) || maxImages < 1 || maxImages > split.maxImages
      || query.count !== 1 || query.referenceCount !== 1 || query.hasVideoInput === true) return null;
  const rate = split.usdByTier[tier];
  if (rate === undefined) return null;
  return quote("upper-bound", maxImages * rate + (split.inputFirstFree ? 0 : 1) * row.inputImageUsd, source, asOf);
}

/**
 * 一次询价在一份价目快照上的价：有价（四种口径）或估不出（必带原因）。永不返回 null、永不把估不出写成 0。纯函数。
 * 口径：
 * - `estimate`：公开价 × 数量 × 时长；
 * - `output-estimate`：只有显式尺寸 + 质量时的官方 token 估算；
 * - `upper-bound`：图层分离按层数上限预扣；Seed Audio 生成档按产品页六分钟上限预扣；
 * - `lower-bound`：带**图片**参考时只算出片部分——出片按秒 / 按张恒计费、图片参考只加不减，所以出片价是下限。条件（缺一给 `input-media`）：
 *   视频：价目没有「带输入视频」档，或官方计费页明写参考图不改档（`imageRefKeepsTier`）；图片：价目写了每张输入图另收的价（`inputImageUsd`）。
 *   带输入**视频**一律 `input-media`（计费秒数含输入视频、换档，下限不再可靠）。
 */
function audioCapPrice(query: VendorPriceQuery, row: VendorPriceSnapshot["models"][string], source: string, asOf: string): VendorPricePreview {
  const none = (reason: PriceUnknownReason): VendorPricePreview => ({ kind: "unknown", reason, asOf });
  if (row.billing !== "per-minute") return none("not-listed");
  if (!Number.isSafeInteger(query.count) || query.count !== 1) return none("auto-param");
  const rate = query.audioTier ? row.usdPerMinute[query.audioTier] : undefined;
  if (rate === undefined) return none("not-listed");
  // durationSec 只由 seedAudioReserveSeconds 填入：产品页写明的生成上限，不是成片时长。没有上限的档不编一个时长。
  if (typeof query.durationSec !== "number" || !Number.isFinite(query.durationSec) || query.durationSec <= 0) return none("not-listed");
  return quote("upper-bound", (query.durationSec / 60) * rate, source, asOf) ?? none("not-listed");
}

export function priceFromSnapshot(query: VendorPriceQuery, vendor: VendorPriceSnapshot): VendorPricePreview {
  const asOf = vendor.asOf;
  const none = (reason: PriceUnknownReason): VendorPricePreview => ({ kind: "unknown", reason, asOf });
  const row = typeof query?.modelId === "string" ? vendor.models[query.modelId] : undefined;
  const source = typeof query?.modelId === "string" ? vendor.source.model.replace("<id>", encodeURIComponent(query.modelId)) : vendor.source.model;
  if (query.kind === "audio") return row ? audioCapPrice(query, row, source, asOf) : none("not-listed");
  if (!row || (query.kind !== "image" && query.kind !== "video") || row.category !== query.kind) return none("not-listed");
  if (row.billing === "tiered") return none("tiered");
  if (row.billing === "token") return none("token");
  const hasImageRefs = query.referenceCount > 0;
  const hasVideoInput = query.hasVideoInput === true;
  if (row.billing === "size-quality") {
    // An explicit fixed output size/quality has an official token estimate. Input and actual billed tokens are unknown.
    if (!Number.isSafeInteger(query.count) || query.count <= 0) return none("auto-param");
    if (!query.size || !query.quality || !query.resolution || query.size === "auto" || query.quality === "auto") return none("auto-param");
    if (hasImageRefs || hasVideoInput) return none("input-media");
    const resolution = query.resolution.toLowerCase();
    const estimate = row.usdBySizeQuality[query.size + (resolution === "1k" ? "" : "@" + resolution)]?.[query.quality];
    return (estimate === undefined ? null : quote("output-estimate", estimate * query.count, source, asOf)) ?? none("not-listed");
  }
  if (query.layerSplit) return layerSplitPrice(query, row, source, asOf) ?? none("not-listed");
  if (!Number.isSafeInteger(query.count) || query.count <= 0) return none("auto-param");
  const video = query.kind === "video";
  const seconds = video ? query.durationSec : 1;
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return none("auto-param");
  let tier = "*";
  if (!("*" in row.usdPerUnit)) {
    if (typeof query.resolution !== "string" || !query.resolution.trim()) return none("auto-param");
    const audioRate = Object.keys(row.usdPerUnit).some((k) => k.endsWith("-audio"));
    if (audioRate && typeof query.hasAudio !== "boolean") return none("auto-param");
    tier = query.resolution.toLowerCase() + (audioRate && query.hasAudio ? "-audio" : "");
  }
  const rate = row.usdPerUnit[tier];
  if (rate === undefined) return none("not-listed");
  if (row.tokenSettledTiers.includes(tier)) return none("token");
  const usd = seconds * query.count * rate;
  if (hasVideoInput) return none("input-media");
  if (!hasImageRefs) return quote("estimate", usd, source, asOf) ?? none("not-listed");
  const floorHolds = video ? !row.hasInputTier || row.imageRefKeepsTier : row.inputImageUsd !== undefined;
  return (floorHolds ? quote("lower-bound", usd, source, asOf) : null) ?? none("input-media");
}

/** 这条连接能不能用官方价目：官方服务的 origin（主域 + 自愈梯子里声明的官方备用域）才行；中转站 / 改过的地址一律不用。 */
function officialSnapshot(vendorKey: string, catalog: CatalogState, file = snapshotFile): VendorPriceSnapshot | null {
  const builtinKey = builtinVendorKeyOfKey(vendorKey);
  const seed = builtinVendorSeed(builtinKey);
  const vendor = catalog.vendors.find((v) => v.key === vendorKey);
  const snapshot = file.vendors[builtinKey];
  if (!seed?.publicPricing || !vendor || !snapshot) return null;
  const base = userVendorBaseUrl(vendor);
  if (!URL.canParse(base)) return null;
  const url = new URL(base);
  if (url.username || url.password || !["/", "/v1", "/v1/"].includes(url.pathname)
      || ![new URL(seed.baseUrl).origin, ...codeDeclaredFallbackOrigins(builtinKey)].includes(url.origin)) return null;
  return snapshot;
}

/**
 * 按最终请求体报价（发送键、设置页都从这里出；封印 / Agent 卡 / 批量条 A2 接入同一个函数）。
 * null = 这条连接不走官方公开价目（中转站 / 别家）、用户也没给这个模型填价（键上什么都不印，不是估不出）；
 * 官方 APIMart 连接上价目覆盖不了的请求是 unknown / not-listed，不是 null。
 */
export function quoteFinalRequest(payload: VendorPriceRequest, catalog: CatalogState, file = snapshotFile): VendorPricePreview | null {
  const final = renderFinalPriceRequest(payload, catalog);
  if (!final) {
    // 官方 APIMart 连接上、这次请求价目覆盖不了（自定义调用 / 走流程型映射 / 映射被关）：说「价目里没有」；
    // 中转站 / 别家连接不是这家价目的事，什么都不说。
    const official = builtinVendorKeyOfKey(payload?.vendorKey) === "apimart" ? officialSnapshot(payload.vendorKey, catalog, file) : null;
    return official ? { kind: "unknown", reason: "not-listed", asOf: official.asOf } : null;
  }
  if (!("reason" in final) && final.model.pricing?.enabled) {
    // 用户在目录里填了价：用户填的优先。参数 = 最终请求体里的标量（和封印按 specKey 命中同一套规则）。
    const price = deriveShotPrice({
      candidate: { providerId: final.vendorKey, modelId: final.model.modelKey, parameters: final.body },
      resolvePricing: createCatalogModelPricingResolver([final.model]),
    });
    if (price.known && price.amount > 0 && Number.isFinite(price.amount)) {
      return { kind: "estimate", origin: "catalog", usd: price.amount / 10, credits: price.amount, source: `catalog:${final.vendorKey}/${final.model.modelKey}` };
    }
  }
  const snapshot = officialSnapshot(payload.vendorKey, catalog, file);
  if (!snapshot) return null;
  if ("reason" in final) return { kind: "unknown", reason: final.reason, asOf: snapshot.asOf };
  const outcome = priceQueryFromFinalRequest(final);
  if (!("reason" in outcome)) return priceFromSnapshot(outcome.query, snapshot);
  // 这个型号在价目里按 token / 分档计价：不管请求体里还有什么认不出的键，真原因都是它（不说成「价目里没有」）。
  const row = snapshot.models[final.body.model as string];
  const rowReason = row && row.category === final.kind && (row.billing === "token" || row.billing === "tiered") ? row.billing : null;
  return { kind: "unknown", reason: rowReason ?? outcome.reason, asOf: snapshot.asOf };
}

/** 设置页「用量与单价」按参考规格问的价（同一个价目主人；没有请求体，直接给询价）。null = 这条连接不走公开价目。 */
export function quoteReferenceSpec(query: VendorPriceQuery, catalog: CatalogState, file = snapshotFile): VendorPricePreview | null {
  if (!query || typeof query.vendorKey !== "string" || typeof query.modelId !== "string") return null;
  const snapshot = officialSnapshot(query.vendorKey, catalog, file);
  return snapshot ? priceFromSnapshot(query, snapshot) : null;
}
