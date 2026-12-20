import type { CatalogState } from "../../catalog/types";
import { userVendorBaseUrl } from "../../catalog/userVendorBase";
import { builtinVendorSeed } from "../../catalog/builtinVendorSeeds";
import { parsePriceSnapshot, type SnapshotUnitRow, type VendorPriceSnapshot } from "../../catalog/priceSnapshotShape";
import priceSnapshotJson from "../../catalog/priceSnapshot.json";
import { builtinVendorKeyOfKey } from "../../shared/builtinVendorIdentity";
import { modelKindForTaskKind } from "../../shared/capabilityModeManifest";
import type {
  DurationMultiplierNotice,
  PriceQuoteKindFields,
  PriceUnknownReason,
  SnapshotPricePreview,
  VendorPricePreview,
  VendorPriceQuery,
  VendorPriceRequest,
} from "../../shared/contracts/vendorPricePreview";
import { codeDeclaredFallbackOrigins } from "../../vendor/vendorBaseFallback";
import { createCatalogModelPricingResolver } from "../../productionRun/catalogPricingResolver";
import { deriveShotPrice, type ShotPrice } from "../../productionRun/shotPricing";
import { isComfyuiVendor, type Model } from "../../catalog/types";
import { priceModelOf, priceQueryFromFinalRequest, renderSelectionForSnapshot, selectionRenders, selectPriceRequest } from "./vendorPriceRequest";

/**
 * 价格的唯一主人（按最终请求体报价）：
 *
 * 一个节点在任何界面报出的价都从 `quoteFinalRequest` 出：它拿发送那一刻的最终请求体，
 * ① 用户在目录里给这个模型填了 `model.pricing` → 按它算（内部算式是 `deriveShotPrice`；用户填的优先，是明确的优先规则，不是兜底）；
 * ② 没填 → 查入仓的价目快照（`electron/catalog/priceSnapshot.json`，按 vendorKey 分键、带日期、带原生单位）。
 * 不联网问价、不带密钥、不看会员折后价。每个价连着日期出来（`asOf`），估不出的必带原因（`PriceUnknownReason`）：
 * 渲染层拿不到「没日期的价」「没原因的未知」，也不会把「估不出」当成 0。
 */
const snapshotFile = parsePriceSnapshot(priceSnapshotJson);

/**
 * 图层分离按哪一档预扣：只登记官方页写明了的模型（按发给供应商的线上模型名）。
 * 1K / 1.5K 按低档预扣，2K / auto 按高档预扣。
 */
const LAYER_SPLIT_RESERVE_TIER: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "seedream-5-5": { "1k": "1K", "1.5k": "1K", "2k": "2K", auto: "2K" },
};

function buildSnapshotQuote(
  kind: PriceQuoteKindFields,
  amount: number,
  vendor: VendorPriceSnapshot,
  source: string,
  durationMultiplier?: DurationMultiplierNotice,
  vendorName?: string,
): SnapshotPricePreview | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const base = {
    ...kind,
    origin: "snapshot" as const,
    ...(durationMultiplier ? { durationMultiplier } : {}),
    ...(vendorName ? { vendorName } : {}),
    source,
    asOf: vendor.asOf,
  };
  if (vendor.unit === "usd") {
    if (vendor.creditsPerUsd) {
      const credits = amount * vendor.creditsPerUsd.rate;
      if (!Number.isFinite(credits) || credits <= 0) return null;
      return {
        ...base,
        unit: "usd",
        usd: amount,
        credits,
        creditsConversionAsOf: vendor.creditsPerUsd.asOf,
      };
    }
    return { ...base, unit: "usd", usd: amount };
  }
  if (vendor.usdPerCredit) {
    const usd = amount * vendor.usdPerCredit.rate;
    if (!Number.isFinite(usd) || usd <= 0) return null;
    return {
      ...base,
      unit: "credits",
      credits: amount,
      usd,
      usdConversionAsOf: vendor.usdPerCredit.asOf,
    };
  }
  return { ...base, unit: "credits", credits: amount };
}

/**
 * 图层分离的预扣口径：层数上限 × 档位单价 + 一张输入图的费（首张免费的模型不收）。官方按实际层数与像素档结算、失败全退，
 * 所以这是「最多大约多少」：口径 `upper-bound`，发送键印「≤」。这个方式一次只拆 1 张（只收第 1 张），请求里恰好 1 张输入图才算。
 */
function layerSplitPrice(
  query: VendorPriceQuery,
  row: SnapshotUnitRow,
  vendor: VendorPriceSnapshot,
  source: string,
  vendorName?: string,
): SnapshotPricePreview | null {
  const split = row.layerSplit;
  const maxImages = query.layerSplit?.maxImages ?? 0;
  const tier = LAYER_SPLIT_RESERVE_TIER[query.modelId]?.[(query.size ?? "auto").toLowerCase()];
  if (!split || !tier || row.inputImageRate === undefined || !Number.isSafeInteger(maxImages) || maxImages < 1 || maxImages > split.maxImages
      || query.count !== 1 || query.referenceCount !== 1 || query.hasVideoInput === true) return null;
  const rate = split.rateByTier[tier];
  if (rate === undefined) return null;
  return buildSnapshotQuote({ kind: "upper-bound", bound: { by: "layers" } }, maxImages * rate + (split.inputFirstFree ? 0 : 1) * row.inputImageRate, vendor, source, undefined, vendorName);
}

/**
 * 一次询价在一份价目快照上的价：有价（四种口径）或估不出（必带原因）。永不返回 null、永不把估不出写成 0。纯函数。
 * 口径：
 * - `estimate`：公开价 × 数量 × 时长（含声明的时长倍率、超出免费张数的输入图费用与布尔标志加价）；
 * - `output-estimate`：只有显式尺寸 + 质量时的官方 token 估算；
 * - `upper-bound`：图层分离按层数上限预扣；时长「自动」档按最长秒数估（`durationAuto`）；
 * - `lower-bound`：带**图片**参考且无完整 `inputImagePricing` 时只算出片部分——出片按秒 / 按张恒计费、图片参考只加不减，所以出片价是下限。
 */
function snapshotAsOf(vendor: VendorPriceSnapshot, modelId?: string): string {
  const row = typeof modelId === "string" ? vendor.models[modelId] : undefined;
  return row?.billing === "per-unit" ? row.quoteSource?.asOf ?? vendor.asOf : vendor.asOf;
}

export function priceFromSnapshot(query: VendorPriceQuery, vendor: VendorPriceSnapshot, vendorName?: string): SnapshotPricePreview {
  const row = typeof query?.modelId === "string" ? vendor.models[query.modelId] : undefined;
  const quoteSource = row?.billing === "per-unit" ? row.quoteSource : undefined;
  const asOf = snapshotAsOf(vendor, query?.modelId);
  const none = (reason: PriceUnknownReason): SnapshotPricePreview => ({
    kind: "unknown",
    reason,
    asOf,
    ...(vendorName ? { vendorName } : {}),
  });
  if (!row || (query.kind !== "image" && query.kind !== "video") || row.category !== query.kind) return none("not-listed");
  const source = quoteSource?.url ?? vendor.source.model.replace("<id>", encodeURIComponent(query.modelId));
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
    const estimate = row.rateBySizeQuality[query.size + (resolution === "1k" ? "" : "@" + resolution)]?.[query.quality];
    return (estimate === undefined ? null : buildSnapshotQuote({ kind: "output-estimate" }, estimate * query.count, vendor, source, undefined, vendorName)) ?? none("not-listed");
  }
  if (query.layerSplit) return layerSplitPrice(query, row, vendor, source, vendorName) ?? none("not-listed");
  if (row.unquotableFlags?.some((flag) => query.flags?.[flag] === true)) return none("not-listed");
  if (!Number.isSafeInteger(query.count) || query.count <= 0) return none("auto-param");
  const video = query.kind === "video";
  const seconds = video ? query.durationSec : 1;
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return none("auto-param");
  let tier = "*";
  if (!("*" in row.unitRates)) {
    if (typeof query.resolution !== "string" || !query.resolution.trim()) return none("auto-param");
    const audioRate = Object.keys(row.unitRates).some((k) => k.endsWith("-audio"));
    if (audioRate && typeof query.hasAudio !== "boolean") return none("auto-param");
    tier = query.resolution.toLowerCase() + (audioRate && query.hasAudio ? "-audio" : "");
  }
  const rate = row.unitRates[tier];
  if (rate === undefined) return none("not-listed");
  if (row.tokenSettledTiers.includes(tier)) return none("token");
  if (video && row.maxDurationByTier) {
    const maxDuration = row.maxDurationByTier[tier]
      ?? (query.resolution ? row.maxDurationByTier[query.resolution.toLowerCase()] : undefined)
      ?? row.maxDurationByTier["*"];
    if (maxDuration !== undefined && seconds > maxDuration) return none("not-listed");
  }
  if (hasVideoInput) return none("input-media");
  // 时长「自动」：按最长秒数给上限（≤），出完按模型选的时长结算。
  const autoDuration = video && query.durationAuto === true;
  let quoteKind: PriceQuoteKindFields = autoDuration ? { kind: "upper-bound", bound: { by: "auto-duration", seconds } } : { kind: "estimate" };
  let extraImageCost = 0;
  if (row.inputImagePricing) {
    if (hasImageRefs && video && row.hasInputTier && !row.imageRefKeepsTier) return none("input-media");
    extraImageCost = Math.max(0, query.referenceCount - row.inputImagePricing.freeCount) * row.inputImagePricing.ratePerExtra;
  } else if (hasImageRefs) {
    const floorHolds = video ? !row.hasInputTier || row.imageRefKeepsTier : row.inputImageRate !== undefined;
    if (!floorHolds) return none("input-media");
    // 参考图另计只加不减（下限）撞上自动时长（上限）：哪头都定不住，诚实说时长选了自动、估不出。
    if (autoDuration) return none("auto-param");
    quoteKind = { kind: "lower-bound" };
  }
  let durationMultiplierNotice: DurationMultiplierNotice | undefined;
  let durationFactor = 1;
  if (video && row.durationMultiplier && seconds > row.durationMultiplier.afterSeconds) {
    durationFactor = row.durationMultiplier.multiplier;
    durationMultiplierNotice = {
      afterSeconds: row.durationMultiplier.afterSeconds,
      multiplier: row.durationMultiplier.multiplier,
    };
  }
  let flagSurcharge = 0;
  if (row.flagSurcharges && query.flags) {
    for (const [flag, enabled] of Object.entries(query.flags)) {
      if (enabled === true && flag in row.flagSurcharges) {
        flagSurcharge += row.flagSurcharges[flag];
      }
    }
  }
  const effectiveRate = !video && hasImageRefs && row.editWithoutSizeUsesMinTier && !query.size?.trim()
    ? Math.min(...Object.values(row.unitRates)) : rate;
  const amount = (seconds * effectiveRate * durationFactor + extraImageCost + flagSurcharge) * query.count;
  return buildSnapshotQuote(quoteKind, amount, { ...vendor, asOf }, source, durationMultiplierNotice, vendorName) ?? none("not-listed");
}

function vendorDisplayName(vendorKey: string, catalog: CatalogState): string | undefined {
  return catalog.vendors.find((v) => v.key === vendorKey)?.name?.trim() || undefined;
}

/** 这条连接能不能用官方价目：优先核对内置种子的主域 + 自愈梯子备用域；无内置种子时核对快照声明的 `officialOrigins`。 */
function officialSnapshot(vendorKey: string, catalog: CatalogState, file = snapshotFile): VendorPriceSnapshot | null {
  const builtinKey = builtinVendorKeyOfKey(vendorKey);
  const vendor = catalog.vendors.find((v) => v.key === vendorKey);
  const snapshot = file.vendors[builtinKey];
  if (!vendor || !snapshot) return null;
  const base = userVendorBaseUrl(vendor);
  if (!URL.canParse(base)) return null;
  const url = new URL(base);
  if (url.username || url.password || !["/", "/v1", "/v1/"].includes(url.pathname)) return null;
  const seed = builtinVendorSeed(builtinKey);
  const allowedOrigins = seed
    ? [...(URL.canParse(seed.baseUrl) ? [new URL(seed.baseUrl).origin] : []), ...codeDeclaredFallbackOrigins(builtinKey)]
    : (snapshot.officialOrigins ?? []);
  return allowedOrigins.includes(url.origin) ? snapshot : null;
}

/** 预览和逐镜授权共用计费行与参数。执行行自填价优先，样片未填价时按档案声明的父行计价。 */
function resolveEffectiveCatalogPricing(payload: VendorPriceRequest, catalog: CatalogState) {
  const model = priceModelOf(payload, catalog);
  const selection = selectPriceRequest(payload, catalog, model);
  const pricingModel = model?.pricing?.enabled ? model : selection?.model;
  const price: ShotPrice = pricingModel?.pricing?.enabled ? deriveShotPrice({
    candidate: { providerId: payload.vendorKey, modelId: pricingModel.modelKey, parameters: (selection?.request ?? payload.request).extras },
    resolvePricing: createCatalogModelPricingResolver([pricingModel]),
  }) : { known: false };
  return { model, selection, pricingModel, price };
}

/** 授权只记目录自填价，公开快照估价不进这个账本。 */
export function resolveCatalogShotPrice(payload: VendorPriceRequest, catalog: CatalogState): ShotPrice {
  return resolveEffectiveCatalogPricing(payload, catalog).price;
}

function quoteUserCatalogPrice(
  vendorKey: string,
  model: Model,
  amount: number,
  partial: boolean,
  snapshot: VendorPriceSnapshot | null,
  vendorName: string | undefined,
): VendorPricePreview {
  const common = {
    kind: "estimate" as const,
    origin: "catalog" as const,
    // 草稿还凑不成 / 渲染不出一次请求（参数没选全）：价照报，悬停说「按已选参数估」，不假装是这次的完整价。
    ...(partial ? { partialSelection: true as const } : {}),
    ...(vendorName ? { vendorName } : {}),
    source: `catalog:${vendorKey}/${model.modelKey}`,
  };
  return snapshot?.creditsPerUsd
    ? { ...common, unit: "usd", usd: amount / snapshot.creditsPerUsd.rate, credits: amount, creditsConversionAsOf: snapshot.creditsPerUsd.asOf }
    : { ...common, unit: "credits", credits: amount };
}

/**
 * 价目主人（发送键、设置页、Agent 卡、批量条、令牌金额都从这里出；封印 A2.2 接入）。三步、同一个来源：
 * ① 查身份（`priceModelOf`：vendor + 模型号 → 目录这一行）；
 * ② 定参数：选中了映射就用补完默认值的那一份（`selectPriceRequest`，默认值只补这一次，渲染报文吃的是同一个对象）；
 *    选不中（自定义调用、没映射、文本 / 读图类别）就用请求里的 `extras` 原样——用户填了价就按 ①+② 报，不受映射和快照形状检查影响；
 * ③ 渲染报文：只有官方价目那一支要（`renderSelectionForSnapshot`，把 ② 的同一份参数渲染成报文，按入仓带日期快照报）。
 * 本机跑的供应商（本地 ComfyUI）不花供应商的钱：已知 0（`origin: "local"`），全仓只在这里判。
 * null = 这条连接不走官方公开价目（中转站 / 无快照家）、用户也没给这个模型填价（键上什么都不印，不是估不出）；
 * 官方快照连接上价目覆盖不了的请求是 unknown / not-listed，不是 null。
 */
export function quoteFinalRequest(payload: VendorPriceRequest, catalog: CatalogState, file = snapshotFile): VendorPricePreview | null {
  const vendorName = typeof payload?.vendorKey === "string" ? vendorDisplayName(payload.vendorKey, catalog) : undefined;
  if (typeof payload?.vendorKey === "string" && isComfyuiVendor({ key: payload.vendorKey })) {
    return { kind: "local", origin: "local", unit: "usd", usd: 0, source: `local:${payload.vendorKey}`, ...(vendorName ? { vendorName } : {}) };
  }
  const snapshot = typeof payload?.vendorKey === "string" ? officialSnapshot(payload.vendorKey, catalog, file) : null;
  const unknown = (reason: PriceUnknownReason, modelId?: string): VendorPricePreview => ({
    kind: "unknown",
    reason,
    asOf: snapshotAsOf(snapshot!, modelId),
    ...(vendorName ? { vendorName } : {}),
  });
  const { model, selection, pricingModel, price } = resolveEffectiveCatalogPricing(payload, catalog);
  if (pricingModel && price.known && price.amount > 0 && Number.isFinite(price.amount)) {
    return quoteUserCatalogPrice(payload.vendorKey, pricingModel, price.amount, selection ? !selectionRenders(selection) : false, snapshot, vendorName);
  }
  // 官方价目只覆盖图片 / 视频：别的类别（音频、转写……）用户没填价就是「不走公开价目」，键上什么都不印。
  // 按这次请求的类别判（选不中目录行也一样），不按选中结果判——音频草稿没填全也不会变成「估不出」。
  const requestKind = typeof payload?.request?.kind === "string" ? modelKindForTaskKind(payload.request.kind) : undefined;
  if (!snapshot || (requestKind !== "image" && requestKind !== "video")) return null;
  const final = selection ? renderSelectionForSnapshot(selection, snapshot) : null;
  if (!final) return unknown("not-listed", model?.modelKey);
  if ("reason" in final) return unknown(final.reason, model?.modelKey);
  const finalModelId = typeof final.body.model === "string" ? final.body.model : model?.modelKey;
  const outcome = priceQueryFromFinalRequest(final, snapshot);
  if (!("reason" in outcome)) return priceFromSnapshot(outcome.query, snapshot, vendorName);
  // 这个型号在价目里按 token / 分档计价：不管请求体里还有什么认不出的键，真原因都是它（不说成「价目里没有」）。
  const row = finalModelId ? snapshot.models[finalModelId] : undefined;
  const rowReason = row && row.category === final.kind && (row.billing === "token" || row.billing === "tiered") ? row.billing : null;
  return unknown(rowReason ?? outcome.reason, finalModelId);
}

/** 设置页「用量与单价」按参考规格问的价（同一个价目主人；没有请求体，直接给询价）。null = 这条连接不走公开价目。 */
export function quoteReferenceSpec(query: VendorPriceQuery, catalog: CatalogState, file = snapshotFile): SnapshotPricePreview | null {
  if (!query || typeof query.vendorKey !== "string" || typeof query.modelId !== "string") return null;
  const snapshot = officialSnapshot(query.vendorKey, catalog, file);
  const vendorName = vendorDisplayName(query.vendorKey, catalog);
  return snapshot ? priceFromSnapshot(query, snapshot, vendorName) : null;
}
