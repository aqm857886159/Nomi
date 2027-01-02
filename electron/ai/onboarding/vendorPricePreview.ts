import type { CatalogState } from "../../catalog/types";
import { userVendorBaseUrl } from "../../catalog/userVendorBase";
import { builtinVendorSeed } from "../../catalog/builtinVendorSeeds";
import { parsePriceSnapshot, snapshotModelId, type SnapshotUnitRow, type VendorPriceSnapshot } from "../../catalog/priceSnapshotShape";
import priceSnapshotJson from "../../catalog/priceSnapshot.json";
import { builtinVendorKeyOfKey } from "../../shared/builtinVendorIdentity";
import { channelVideoTier } from "./channelPriceFacts";
import { modelKindForTaskKind } from "../../shared/capabilityModeManifest";
import {
  taskRequestOutputCount,
  type DurationMultiplierNotice,
  type PriceQuoteKindFields,
  type PriceUnknownReason,
  type RoughPriceBasis,
  type VendorPriceQuote,
  type VendorPriceQuoteAmount,
  type VendorPriceRough,
  type SnapshotPricePreview,
  type VendorPricePreview,
  type VendorPriceQuery,
  type VendorPriceRequest,
} from "../../shared/contracts/vendorPricePreview";
import type { SpendQuoteInput, SpendQuoteLine } from "../../shared/contracts/spendQuote";
import { codeDeclaredFallbackOrigins } from "../../vendor/vendorBaseFallback";
import { createCatalogModelPricingResolver } from "../../productionRun/catalogPricingResolver";
import { deriveShotPrice, type ShotPrice } from "../../productionRun/shotPricing";
import { isComfyuiVendor, type Model } from "../../catalog/types";
import { tokenCostUsd } from "../modelCallBridge";
import { LOCAL_SPEECH_VENDOR_KEY } from "../../catalog/localSpeech";
import { priceModelOf, priceQueryFromFinalRequest, renderSelectionForSnapshot, catalogPriceSelection, seededCatalogModelOf, selectPriceRequest, validateDynamicRangeRequest } from "./vendorPriceRequest";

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

/**
 * 读一张图大约用多少 token：这一路实测过的单次用量（`gemini-3.8-flash` 的前任读一镜：1178 进、1160 出，见 `electron/catalog/apimartTexts.ts` 文件头）。
 * 读图按 token 结算，发之前不知道会写多长，所以只能乘官方单价给个约数；只给人看，不进授权、不进账本。
 */
const ONE_IMAGE_READING_TOKENS = { input: 1178, output: 1160 } as const;

/**
 * 按 token 结算的图片模型，快照里只有出图那部分；每张输入图（含蒙版）另收。数 = 官方每张预扣 token × 价目接口 image_input 折后价，2026-12-27 核：
 * GPT Image 2.5 / 2.6 每张 1536 × 6.4 美元 / 百万（/en/api-reference/images/gpt-image-2.6/generation.md「The reservation estimates 1536 image input tokens per reference image」）；
 * Nano Banana 3 每张 1120 × 1.2 美元 / 百万（/en/api-reference/images/gemini-nano-banana-3/generation.md，media_resolution 默认 high）。
 */
const GPT_IMAGE_INPUT_USD = (1536 * 6.4) / 1e6;
const INPUT_IMAGE_USD: Readonly<Record<string, number>> = {
  "gpt-image-2.5-flare": GPT_IMAGE_INPUT_USD, "gpt-image-2.5-sunburst": GPT_IMAGE_INPUT_USD,
  "gpt-image-2.6-flare": GPT_IMAGE_INPUT_USD, "gpt-image-2.6-sunburst": GPT_IMAGE_INPUT_USD,
  "gemini-nano-banana-3": (1120 * 1.2) / 1e6,
};

function snapshotAmount(amount: number, vendor: VendorPriceSnapshot): VendorPriceQuoteAmount | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (vendor.unit === "usd") {
    if (vendor.creditsPerUsd) {
      const credits = amount * vendor.creditsPerUsd.rate;
      if (!Number.isFinite(credits) || credits <= 0) return null;
      return { unit: "usd", usd: amount, credits, creditsConversionAsOf: vendor.creditsPerUsd.asOf };
    }
    return { unit: "usd", usd: amount };
  }
  if (vendor.usdPerCredit) {
    const usd = amount * vendor.usdPerCredit.rate;
    if (!Number.isFinite(usd) || usd <= 0) return null;
    return { unit: "credits", credits: amount, usd, usdConversionAsOf: vendor.usdPerCredit.asOf };
  }
  return { unit: "credits", credits: amount };
}

function buildSnapshotQuote(
  kind: PriceQuoteKindFields, amount: number, vendor: VendorPriceSnapshot, source: string,
  durationMultiplier?: DurationMultiplierNotice, vendorName?: string,
): VendorPriceQuote | null {
  const value = snapshotAmount(amount, vendor);
  return value && {
    ...value, ...kind, origin: "snapshot", source, asOf: vendor.asOf,
    ...(durationMultiplier ? { durationMultiplier } : {}),
    ...(vendorName ? { vendorName } : {}),
  };
}

const ROUGH_REASONS = {
  "official-token": "token",
  "official-tier": "tiered",
  "token-settled-reserve": "token",
  "auto-param-default": "auto-param",
  "input-media-assumed": "input-media",
  "flag-assumed": "not-listed",
} as const satisfies Record<RoughPriceBasis, PriceUnknownReason>;

function buildSnapshotRoughQuote(
  mediaKind: VendorPriceRough["mediaKind"], basis: RoughPriceBasis, amount: number, vendor: VendorPriceSnapshot, source: string,
  durationMultiplier?: DurationMultiplierNotice, vendorName?: string,
): VendorPriceRough | null {
  const value = snapshotAmount(amount, vendor);
  return value && {
    ...value, kind: "rough", mediaKind, origin: "snapshot", basis, sourceReason: ROUGH_REASONS[basis], source, asOf: vendor.asOf,
    ...(durationMultiplier ? { durationMultiplier } : {}),
    ...(vendorName ? { vendorName } : {}),
  };
}

/**
 * 改写一次写回来约多少 token，连模型想的那部分。改写自己不记用量，取的是同一台机器上助手真扣过费、一次只写一两条提示词的
 * 8 次回复（2026-12-25～26，Gemini 4 Neon 与 DeepSeek V4.1 Flash）：115、253、378、539、1381、2109、2462、2995。
 * 取最高那次凑整：宁可写贵一点，不让人扣完发现比说好的多。
 */
export const REWRITE_OUTPUT_TOKENS = 3_000;

/** 帮写、改写一次约多少。按目录里的 token 单价；这个模型没登记单价就是 null。 */
function roughRewritePrice(model: Model | null, prompt: string, snapshot: VendorPriceSnapshot | null, vendorName?: string): VendorPriceRough | null {
  const pricing = model?.tokenPricing;
  if (!pricing) return null;
  // 发出去多少字是现成的。一个汉字三个字节、最多算一个 token，英文每个 token 不止三个字母：按三个字节一个算只会多不会少。
  const usd = tokenCostUsd(pricing, { input: Math.ceil(Buffer.byteLength(prompt) / 3), output: REWRITE_OUTPUT_TOKENS });
  const amount = snapshot?.unit === "usd" ? snapshotAmount(usd, snapshot) : { unit: "usd" as const, usd };
  return amount && {
    ...amount, kind: "rough", mediaKind: "text", origin: "snapshot", basis: "official-token", sourceReason: ROUGH_REASONS["official-token"],
    source: pricing.source.url, asOf: pricing.source.checkedAt, ...(vendorName ? { vendorName } : {}),
  };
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
 * 一次询价在一份价目快照上的价：正式报价（四种口径）、仅供展示的粗估或估不出（必带原因）。永不返回 null、永不把估不出写成 0。纯函数。
 * 口径：
 * - `estimate`：公开价 × 数量 × 时长（含声明的时长倍率、超出免费张数的输入图费用与布尔标志加价）；
 * - `output-estimate`：只有显式尺寸 + 质量时的官方 token 估算；
 * - `upper-bound`：图层分离按层数上限预扣；时长「自动」档 / 估不出念多久的 Seed Audio 生成按最长秒数上限估（`auto-duration`）；
 * - `lower-bound`：带**图片**参考且无完整 `inputImagePricing` 时只算出片部分——出片按秒 / 按张恒计费、图片参考只加不减，所以出片价是下限。
 */
function snapshotAsOf(vendor: VendorPriceSnapshot, modelId?: string): string {
  const row = typeof modelId === "string" ? vendor.models[modelId] : undefined;
  return row?.billing === "per-unit" ? row.quoteSource?.asOf ?? vendor.asOf : vendor.asOf;
}

type SnapshotPriceContext = {
  query: VendorPriceQuery;
  modelId: string;
  vendor: VendorPriceSnapshot;
  asOf: string;
  source: string;
  vendorName?: string;
  video: boolean;
  duration: number | undefined;
  validDuration: boolean;
  seconds: number;
  resolution: string;
  autoResolution: boolean;
  hasImageRefs: boolean;
  hasVideoInput: boolean;
  hasVideoReference: boolean;
  inputImages: number;
  none: (reason: PriceUnknownReason) => SnapshotPricePreview;
  rough: (basis: RoughPriceBasis, amount: number, multiplier?: DurationMultiplierNotice) => SnapshotPricePreview;
};

function resolveTokenSizeKey(
  rateKeys: readonly string[],
  defaultTier: string,
  ctx: SnapshotPriceContext,
): { effectiveSize: string | undefined; sizeKey: string | undefined } {
  const hasRatioKeys = rateKeys.some((k) => k.includes("@"));
  const rawSize = typeof ctx.query.size === "string" ? ctx.query.size.trim().toLowerCase() : "";
  const effectiveSize = (!rawSize || rawSize === "auto") && hasRatioKeys
    ? defaultTier.split("@")[0]
    : (rawSize && rawSize !== "auto" ? rawSize : undefined);
  const sizeKey = effectiveSize && !ctx.autoResolution && ctx.resolution !== "1k"
    ? `${effectiveSize}@${ctx.resolution}`
    : effectiveSize;
  return { effectiveSize, sizeKey };
}

function resolveTokenAudioVideoTier(
  unitRates: Readonly<Record<string, number>>,
  rateKeys: readonly string[],
  tier: string,
  ctx: SnapshotPriceContext,
): { rate: number | undefined } | { reject: true } {
  const hasAudioTiers = rateKeys.some((k) => k === "sound" || k.endsWith("-audio") || k.endsWith("-sound"));
  const audio = ctx.query.hasAudio === true
    ? unitRates[tier + "-audio"] ?? unitRates[tier + "-sound"] ?? (tier === "std" ? unitRates.sound : undefined)
    : undefined;
  if (ctx.query.hasAudio === true && hasAudioTiers && audio === undefined) return { reject: true };

  const videoInputRate = ctx.hasVideoReference
    ? unitRates[`${tier}-video`] ?? (tier === "std" ? unitRates.video : undefined)
    : undefined;
  if (ctx.hasVideoReference && ctx.query.hasAudio === true && videoInputRate !== undefined && audio !== undefined) {
    return { reject: true };
  }
  return { rate: videoInputRate ?? audio };
}

function resolveTokenTieredRate(
  roughEstimate: NonNullable<Extract<VendorPriceSnapshot["models"][string], { billing: "token" | "tiered" }>["roughEstimate"]>,
  ctx: SnapshotPriceContext,
  callSeconds: number,
): number | null {
  const { unitRates, defaultTier, perCall } = roughEstimate;
  const rateKeys = Object.keys(unitRates);
  const { effectiveSize, sizeKey } = resolveTokenSizeKey(rateKeys, defaultTier, ctx);
  const tier = ctx.autoResolution ? defaultTier : ctx.resolution;
  const baseTier = ctx.autoResolution ? defaultTier.replace(/-\d+s$/, "") : ctx.resolution;
  const durationRate = perCall && ctx.video ? unitRates[`${baseTier}-${callSeconds}s`] : undefined;
  if (perCall && ctx.video && rateKeys.some((k) => /-\d+s$/.test(k)) && durationRate === undefined) return null;

  const dynamicRange = typeof ctx.query.dynamicRange === "string" ? ctx.query.dynamicRange.trim().toLowerCase() : "";
  const dynamicRangeTier = dynamicRange && dynamicRange !== "sdr" ? `${tier}-${dynamicRange}` : undefined;
  if (dynamicRangeTier !== undefined && !(dynamicRangeTier in unitRates)) return null;

  const mediaTier = resolveTokenAudioVideoTier(unitRates, rateKeys, tier, ctx);
  if ("reject" in mediaTier) return null;

  const explicitLookup =
    durationRate
    ?? (dynamicRangeTier ? unitRates[dynamicRangeTier] : undefined)
    ?? mediaTier.rate
    ?? (sizeKey ? unitRates[sizeKey] : undefined)
    ?? unitRates[tier]
    ?? (defaultTier === "default" && (tier === "1k" || tier === "2k") ? unitRates.default : undefined)
    ?? unitRates["*"];
  const rate = explicitLookup !== undefined
    ? explicitLookup
    : (ctx.autoResolution && !effectiveSize && !dynamicRangeTier ? unitRates[defaultTier] : undefined);
  return rate ?? null;
}

function priceTokenOrTiered(
  row: Extract<VendorPriceSnapshot["models"][string], { billing: "token" | "tiered" }>,
  ctx: SnapshotPriceContext,
): SnapshotPricePreview {
  if (!row.roughEstimate) return ctx.none(row.billing);
  if (ctx.video && ctx.duration !== undefined && !ctx.validDuration) return ctx.none("auto-param");
  const { basis, defaultTier, perCall } = row.roughEstimate;
  const defaultTierSec = Number(defaultTier.match(/-(\d+)s$/)?.[1]);
  const callSeconds = ctx.video
    ? (ctx.validDuration ? ctx.duration! : (Number.isFinite(defaultTierSec) && defaultTierSec > 0 ? defaultTierSec : ctx.seconds))
    : 1;
  const rate = resolveTokenTieredRate(row.roughEstimate, ctx, callSeconds);
  if (rate === null) return ctx.none("not-listed");
  const price = ctx.rough(basis, rate * (perCall ? 1 : callSeconds) * ctx.query.count + ctx.inputImages);
  return perCall && price.kind === "rough" ? { ...price, perCall } : price;
}

function priceSizeQuality(
  row: Extract<VendorPriceSnapshot["models"][string], { billing: "size-quality" }>,
  ctx: SnapshotPriceContext,
): SnapshotPricePreview {
  const rawSize = typeof ctx.query.size === "string" ? ctx.query.size.trim().toLowerCase() : "";
  const rawQuality = typeof ctx.query.quality === "string" ? ctx.query.quality.trim().toLowerCase() : "";
  const autoSize = !rawSize || rawSize === "auto";
  const autoQuality = !rawQuality || rawQuality === "auto";
  const defaultSize = row.defaultSizeKey ?? Object.keys(row.rateBySizeQuality)[0]!;
  const [ratio, defaultResolution = "1k"] = defaultSize.split("@");
  const selected = ctx.autoResolution ? defaultResolution : ctx.resolution;
  const sizeKey = (autoSize ? ratio : rawSize) + (selected === "1k" ? "" : "@" + selected);
  const rates = row.rateBySizeQuality[sizeKey];
  if (!rates) return ctx.none("not-listed");
  const quality = autoQuality
    ? (rates.auto !== undefined ? "auto" : row.defaultQuality ?? (rates.medium ? "medium" : Object.keys(rates)[0]!))
    : rawQuality;
  const estimate = rates[quality];
  if (estimate === undefined) return ctx.none("not-listed");
  const amount = estimate * ctx.query.count + ctx.inputImages;
  if (ctx.hasImageRefs || ctx.hasVideoInput) return ctx.rough("input-media-assumed", amount);
  // size-quality 是按 token 结算的输出表。auto 比例由上游决定，不能把参考比例当成实发尺寸。
  if (rawSize === "auto") return ctx.rough("official-token", amount);
  if (ctx.query.assumedOptions || autoSize || autoQuality || ctx.autoResolution) return ctx.rough("auto-param-default", amount);
  return buildSnapshotQuote({ kind: "output-estimate" }, amount, ctx.vendor, ctx.source, undefined, ctx.vendorName) ?? ctx.none("not-listed");
}

function resolveUnitTier(row: SnapshotUnitRow, ctx: SnapshotPriceContext): { tier: string; assumedParam: boolean } | null {
  let assumedParam = ctx.video && !ctx.validDuration;
  const sizeTier = !ctx.video && typeof ctx.query.size === "string" ? ctx.query.size.trim().toLowerCase() : "";
  const resolutionFromSize = ctx.autoResolution && sizeTier && sizeTier !== "auto" && sizeTier in row.unitRates ? sizeTier : "";
  const effectiveResolution = resolutionFromSize || ctx.resolution;
  const effectiveAutoResolution = !effectiveResolution || effectiveResolution === "auto";
  if ("*" in row.unitRates) return { tier: "*", assumedParam };
  const keys = Object.keys(row.unitRates);
  const audioRate = keys.some((k) => k.endsWith("-audio"));
  // 省略 / auto 清晰度仍记 assumedParam（rough），仅把粗估基准切到声明的 defaultResolution，不把未选参数冒充为正式报价。
  assumedParam ||= effectiveAutoResolution || (audioRate && typeof ctx.query.hasAudio !== "boolean");
  const channelTier = ctx.video ? channelVideoTier(
    builtinVendorKeyOfKey(ctx.query.vendorKey), ctx.modelId, ctx.query.flags?.draft === true,
    effectiveAutoResolution ? undefined : effectiveResolution, row.defaultResolution,
  ) : undefined;
  if (channelTier === null) return null;
  const base = channelTier?.base ?? (effectiveAutoResolution
    ? (row.defaultResolution ?? keys.find((k) => !/-(input|audio|refvideo)$/.test(k) && !k.startsWith("v2v-")))
    : effectiveResolution);
  if (!base) return null;
  // 带视频输入时优先取 v2v / refvideo 档位作参考，但保留 assumedMedia（rough）直到确认输入视频时长不另计费。
  const v2vTier = ctx.hasVideoReference && `v2v-${base}` in row.unitRates ? `v2v-${base}` : undefined;
  if (channelTier?.requireVideoRate && ctx.hasVideoReference && !v2vTier) return null;
  const refVideoTier = ctx.hasVideoReference && `${base}-refvideo` in row.unitRates ? `${base}-refvideo` : undefined;
  const tier = (v2vTier ?? refVideoTier ?? base) + (audioRate && ctx.query.hasAudio ? "-audio" : "");
  return { tier, assumedParam };
}

function computeUnitExtras(row: SnapshotUnitRow, ctx: SnapshotPriceContext, autoDuration: boolean):
  | { assumedMedia: boolean; extraImageCost: number; flagSurcharge: number; quoteKind: PriceQuoteKindFields }
  | { abort: PriceUnknownReason } {
  const missingInputVideoTier = ctx.video && ctx.hasVideoReference && row.hasInputTier && row.inputVideoUnitRates === undefined;
  let assumedMedia = missingInputVideoTier
    || (ctx.hasVideoInput && row.inputVideoRate === undefined && !(ctx.hasVideoReference && row.inputVideoUnitRates !== undefined));
  let quoteKind: PriceQuoteKindFields = autoDuration
    ? { kind: "upper-bound", bound: { by: "auto-duration", seconds: ctx.seconds } }
    : { kind: "estimate" };
  let extraImageCost = 0;
  if (row.inputImagePricing) {
    if (ctx.hasImageRefs && ctx.video && row.hasInputTier && !row.imageRefKeepsTier) assumedMedia = true;
    extraImageCost = Math.max(0, ctx.query.referenceCount - row.inputImagePricing.freeCount) * row.inputImagePricing.ratePerExtra;
  } else if (ctx.hasImageRefs) {
    const floorHolds = ctx.video ? !row.hasInputTier || row.imageRefKeepsTier : row.inputImageRate !== undefined;
    if (!floorHolds) assumedMedia = true;
    // 参考图另计只加不减（下限）撞上自动时长（上限）：哪头都定不住，诚实说时长选了自动、估不出。
    else if (autoDuration) return { abort: "auto-param" };
    quoteKind = { kind: "lower-bound" };
  }
  let flagSurcharge = 0;
  if (row.flagSurcharges && ctx.query.flags) {
    for (const [flag, enabled] of Object.entries(ctx.query.flags)) {
      if (enabled === true && flag in row.flagSurcharges) flagSurcharge += row.flagSurcharges[flag];
    }
  }
  return { assumedMedia, extraImageCost, flagSurcharge, quoteKind };
}

type ReferenceVideoPricing =
  | { readonly unitRate: number; readonly totalSeconds: number; readonly videoCost: number; readonly quoteKind: PriceQuoteKindFields; readonly assumedMedia?: true }
  | { readonly abort: PriceUnknownReason };

function applyReferenceVideoPricing(
  row: SnapshotUnitRow,
  ctx: SnapshotPriceContext,
  tier: string,
  effectiveRate: number,
  quoteKind: PriceQuoteKindFields,
): ReferenceVideoPricing {
  if (ctx.video && ctx.hasVideoReference && row.inputVideoUnitRates) {
    const inputRate = row.inputVideoUnitRates[tier];
    if (inputRate === undefined) return { abort: "not-listed" };
    const clips = ctx.query.referenceVideoDurations;
    if (clips?.length && clips.every(seconds => Number.isFinite(seconds) && seconds > 0)) {
      return { unitRate: inputRate, totalSeconds: ctx.seconds + clips.reduce((sum, seconds) => sum + seconds, 0), videoCost: 0, quoteKind };
    }
    const maxRef = ctx.query.maxReferenceVideoSeconds;
    if (typeof maxRef !== "number" || !Number.isFinite(maxRef) || maxRef <= 0) return { abort: "input-media" };
    const totalSeconds = ctx.seconds + maxRef;
    // 量不到参考片时长时按档案参考片最长秒数算出上限（「最多约 X」）；若与未计价参考图下限冲突则降级粗估（仍给约价）。
    if (quoteKind.kind === "lower-bound") {
      return { unitRate: inputRate, totalSeconds, videoCost: 0, quoteKind, assumedMedia: true };
    }
    return { unitRate: inputRate, totalSeconds, videoCost: 0, quoteKind: { kind: "upper-bound", bound: { by: "auto-duration", seconds: totalSeconds } } };
  }
  if (row.inputVideoRate && ctx.hasVideoReference) {
    const clips = ctx.query.referenceVideoDurations;
    if (!clips?.length || clips.some(seconds => !Number.isFinite(seconds) || seconds <= 0)) return { abort: "input-media" };
    return {
      unitRate: effectiveRate,
      totalSeconds: ctx.seconds,
      videoCost: row.inputVideoRate * clips.reduce((sum, seconds) => sum + Math.round(seconds), 0),
      quoteKind,
    };
  }
  return { unitRate: effectiveRate, totalSeconds: ctx.seconds, videoCost: 0, quoteKind };
}

function pricePerUnit(row: SnapshotUnitRow, ctx: SnapshotPriceContext): SnapshotPricePreview {
  if (ctx.query.layerSplit) {
    if (ctx.query.assumedOptions) return ctx.none("not-listed");
    return layerSplitPrice(ctx.query, row, ctx.vendor, ctx.source, ctx.vendorName) ?? ctx.none("not-listed");
  }
  if (ctx.video && ctx.duration !== undefined && ctx.duration !== -1 && !ctx.validDuration) return ctx.none("auto-param");
  const assumedFlag = ctx.query.assumedOptions || row.unquotableFlags?.some((flag) => ctx.query.flags?.[flag] === true);
  const resolved = resolveUnitTier(row, ctx);
  if (!resolved) return ctx.none("not-listed");
  const { tier, assumedParam } = resolved;
  const rate = row.unitRates[tier];
  if (rate === undefined) return ctx.none("not-listed");
  if (ctx.video && row.maxDurationByTier) {
    const maxDuration = row.maxDurationByTier[tier]
      ?? (ctx.query.resolution ? row.maxDurationByTier[ctx.query.resolution.toLowerCase()] : undefined)
      ?? row.maxDurationByTier["*"];
    if (maxDuration !== undefined && ctx.seconds > maxDuration) return ctx.none("not-listed");
  }
  // 时长「自动」：按最长秒数给上限（≤），出完按模型选的时长结算。
  const autoDuration = ctx.video && ctx.query.durationAuto === true;
  const extras = computeUnitExtras(row, ctx, autoDuration);
  if ("abort" in extras) return ctx.none(extras.abort);
  let durationMultiplierNotice: DurationMultiplierNotice | undefined;
  let durationFactor = 1;
  if (ctx.video && row.durationMultiplier && ctx.seconds > row.durationMultiplier.afterSeconds) {
    durationFactor = row.durationMultiplier.multiplier;
    durationMultiplierNotice = {
      afterSeconds: row.durationMultiplier.afterSeconds,
      multiplier: row.durationMultiplier.multiplier,
    };
  }
  const effectiveRate = !ctx.video && ctx.hasImageRefs && row.editWithoutSizeUsesMinTier && !ctx.query.size?.trim()
    ? Math.min(...Object.values(row.unitRates)) : rate;
  // 请求级加价（超出免费张数的输入图、提示词增强等）按次计费，不乘以输出份数 query.count。
  const refPricing = applyReferenceVideoPricing(row, ctx, tier, effectiveRate, extras.quoteKind);
  if ("abort" in refPricing) return ctx.none(refPricing.abort);
  const assumedMedia = extras.assumedMedia || refPricing.assumedMedia === true;
  const amount = (refPricing.totalSeconds * refPricing.unitRate * durationFactor + refPricing.videoCost) * ctx.query.count + extras.extraImageCost + extras.flagSurcharge;
  if (assumedFlag) return ctx.rough("flag-assumed", amount, durationMultiplierNotice);
  if (row.tokenSettledTiers.includes(tier)) return ctx.rough("token-settled-reserve", amount, durationMultiplierNotice);
  if (assumedParam) return ctx.rough("auto-param-default", amount, durationMultiplierNotice);
  if (assumedMedia) return autoDuration ? ctx.none("auto-param") : ctx.rough("input-media-assumed", amount, durationMultiplierNotice);
  return buildSnapshotQuote(refPricing.quoteKind, amount, { ...ctx.vendor, asOf: ctx.asOf }, ctx.source, durationMultiplierNotice, ctx.vendorName)
    ?? ctx.none("not-listed");
}

export function priceFromSnapshot(query: VendorPriceQuery, vendor: VendorPriceSnapshot, vendorName?: string): SnapshotPricePreview {
  const modelId = typeof query?.modelId === "string" ? snapshotModelId(vendor, query.modelId) : undefined;
  const row = modelId ? vendor.models[modelId] : undefined;
  const quoteSource = row?.billing === "per-unit" ? row.quoteSource : undefined;
  const asOf = snapshotAsOf(vendor, modelId);
  const none = (reason: PriceUnknownReason): SnapshotPricePreview => ({
    kind: "unknown",
    reason,
    asOf,
    ...(vendorName ? { vendorName } : {}),
  });
  if (!modelId || !row || row.category !== query.kind) return none("not-listed");
  const source = quoteSource?.url ?? vendor.source.model.replace("<id>", encodeURIComponent(modelId));
  if (!Number.isSafeInteger(query.count) || query.count <= 0) return none("auto-param");
  const video = query.kind === "video";
  const duration = query.durationSec;
  const validDuration = typeof duration === "number" && Number.isFinite(duration) && duration > 0;
  if (row.billing === "per-minute") {
    if (query.count !== 1) return none("auto-param");
    const rate = query.audioTier ? row.usdPerMinute[query.audioTier] : undefined;
    // 生成档的 durationSec 来自 seedAudioReserveSeconds，未公布上限的档不推算时长。
    if (vendor.unit !== "usd" || rate === undefined || !validDuration) return none("not-listed");
    const quoteOf = (kind: PriceQuoteKindFields, seconds: number) => buildSnapshotQuote(kind, (seconds / 60) * rate, vendor, source, undefined, vendorName);
    const most = quoteOf({ kind: "upper-bound", bound: { by: "auto-duration", seconds: duration } }, duration);
    const spoken = query.spokenSeconds ? quoteOf({ kind: "estimate" }, query.spokenSeconds) : null;
    return (spoken && most ? { ...spoken, ...(most.credits === undefined ? {} : { heldCredits: most.credits }) } : most) ?? none("not-listed");
  }
  const defaultSec = row.billing === "per-unit" && row.defaultDurationSec ? row.defaultDurationSec : 5;
  const seconds = video ? (validDuration ? duration : defaultSec) : 1;
  const selectedResolution = query.resolution ?? (video ? query.quality : undefined);
  const resolution = typeof selectedResolution === "string" ? selectedResolution.trim().toLowerCase() : "";
  const hasVideoReference = query.hasVideoReference ?? (query.hasVideoInput === true);
  const hasVideoInput = query.hasVideoInput === true || hasVideoReference;
  // 一次请求的输入图只收一遍，和出几张无关。
  const ctx: SnapshotPriceContext = {
    query, modelId, vendor, asOf, source, vendorName, video, duration, validDuration, seconds, resolution,
    autoResolution: !resolution || resolution === "auto",
    hasImageRefs: query.referenceCount > 0,
    hasVideoInput,
    hasVideoReference,
    inputImages: query.referenceCount * (INPUT_IMAGE_USD[modelId] ?? 0),
    none,
    rough: (basis, amount, multiplier) =>
      buildSnapshotRoughQuote(row.category, basis, amount, { ...vendor, asOf }, source, multiplier, vendorName) ?? none(ROUGH_REASONS[basis]),
  };
  if (row.billing === "token" || row.billing === "tiered") return priceTokenOrTiered(row, ctx);
  if (row.billing === "size-quality") return priceSizeQuality(row, ctx);
  return pricePerUnit(row, ctx);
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
  const pricingModel = model?.pricing?.enabled
    ? model
    : selection?.sampleBilling?.parentModel?.pricing?.enabled
      ? selection.sampleBilling.parentModel
      : undefined;
  const parameters = selection?.sampleBilling
    ? selection.sampleBilling.billingExtras
    : (selection?.request ?? payload.request).extras;
  const unitPrice: ShotPrice = pricingModel?.pricing?.enabled ? deriveShotPrice({
    candidate: { providerId: payload.vendorKey, modelId: pricingModel.modelKey, parameters },
    resolvePricing: createCatalogModelPricingResolver([pricingModel]),
  }) : { known: false };
  const basis = unitPrice.known
    ? (selection ? catalogPriceSelection(selection) : { count: taskRequestOutputCount(payload.request), partial: false })
    : { count: 1, partial: false };
  const price: ShotPrice = unitPrice.known && Number.isSafeInteger(basis.count) && basis.count > 0
    ? { known: true, amount: unitPrice.amount * basis.count } : { known: false };
  return { model, selection, pricingModel, price, partial: basis.partial };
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
 * 价目主人（发送键、设置页、Agent 卡、批量条、点头时和发之前报的价都从这里出）。三步、同一个来源：
 * ① 查身份（`priceModelOf`：vendor + 模型号 → 目录这一行）；
 * ② 定参数：选中了映射就用补完默认值的那一份（`selectPriceRequest`，默认值只补这一次，渲染报文吃的是同一个对象）；
 *    选不中（自定义调用、没映射、文本 / 读图类别）就用请求里的 `extras` 原样——用户填了价就按 ①+② 报，不受映射和快照形状检查影响；
 * ③ 渲染报文：只有官方价目那一支要（`renderSelectionForSnapshot`，把 ② 的同一份参数渲染成报文，按入仓带日期快照报）。
 * 本机跑的供应商（本地 ComfyUI、本机听写）不花供应商的钱：已知 0（`origin: "local"`），全仓只在这里判。
 * 帮写和改写（`prompt_refine`）按目录里的 token 单价粗估，只给人看：合计、确认和账本照旧当「没有价」。
 * null = 这条连接不走官方公开价目（中转站 / 无快照家）、用户也没给这个模型填价（键上什么都不印，不是估不出）；
 * 官方快照连接上价目覆盖不了的请求是 unknown / not-listed，不是 null。
 */
export function quoteFinalRequest(payload: VendorPriceRequest, catalog: CatalogState, file = snapshotFile): VendorPricePreview | null {
  const vendorName = typeof payload?.vendorKey === "string" ? vendorDisplayName(payload.vendorKey, catalog) : undefined;
  if (typeof payload?.vendorKey === "string" && (isComfyuiVendor({ key: payload.vendorKey }) || payload.vendorKey === LOCAL_SPEECH_VENDOR_KEY)) {
    return { kind: "local", origin: "local", unit: "usd", usd: 0, source: `local:${payload.vendorKey}`, ...(vendorName ? { vendorName } : {}) };
  }
  const snapshot = typeof payload?.vendorKey === "string" ? officialSnapshot(payload.vendorKey, catalog, file) : null;
  const unknown = (reason: PriceUnknownReason, modelId?: string): VendorPricePreview => ({
    kind: "unknown",
    reason,
    asOf: snapshotAsOf(snapshot!, modelId),
    ...(vendorName ? { vendorName } : {}),
  });
  const { model, selection, pricingModel, price, partial } = resolveEffectiveCatalogPricing(payload, catalog);
  if (pricingModel && price.known && price.amount > 0 && Number.isFinite(price.amount)) {
    return quoteUserCatalogPrice(payload.vendorKey, pricingModel, price.amount, partial, snapshot, vendorName);
  }
  if (payload?.request?.kind === "prompt_refine") return roughRewritePrice(model, payload.request.prompt, snapshot, vendorName);
  // 音频只对快照已收录的目录行查公开价。其余音频仍只用用户填价。
  const requestKind = typeof payload?.request?.kind === "string" ? modelKindForTaskKind(payload.request.kind) : undefined;
  // 读一张图（拆片逐镜读画面、反推提示词）：目录行带着官方 token 单价，乘一次读图的实测用量给约数。
  if (snapshot && payload.request.kind === "image_to_prompt" && model?.tokenPricing) {
    const { inputPerMTokUsd, outputPerMTokUsd, source } = model.tokenPricing;
    const usd = (ONE_IMAGE_READING_TOKENS.input * inputPerMTokUsd + ONE_IMAGE_READING_TOKENS.output * outputPerMTokUsd) / 1e6;
    const rough = snapshot.unit === "usd" ? buildSnapshotRoughQuote("image", "official-token", usd, { ...snapshot, asOf: source.checkedAt }, source.url, undefined, vendorName) : null;
    return rough ? { ...rough, perCall: true } : null;
  }
  if (!snapshot || (requestKind !== "image" && requestKind !== "video" && requestKind !== "audio")) return null;
  if (requestKind === "audio" && (!model || snapshot.models[snapshotModelId(snapshot, model.modelKey)]?.category !== "audio")) return null;
  if (snapshot.coverage === "listed-models" && (!model || !snapshot.models[snapshotModelId(snapshot, model.modelKey)])) return null;
  const final = selection ? renderSelectionForSnapshot(selection, snapshot) : null;
  // 仅有快照行、未种入目录的型号也可显示预扣参考。已种入目录但模型或映射禁用 / 脚本 / 形态受限或不符合约束，拒绝套用未编译原参。
  const seededModel = model ?? seededCatalogModelOf(payload, catalog);
  if (!final && (selection || seededModel)) return unknown("not-listed", seededModel?.modelKey);
  const rendered = final && !("reason" in final) ? final : null;
  const body: Record<string, unknown> = rendered?.body ?? payload.request.extras ?? {};
  const id = rendered?.modelId ?? model?.modelKey ?? body.modelKey;
  const reason = final && "reason" in final ? final.reason : "not-listed";
  if (typeof id !== "string" || !id) return unknown(reason);
  const dynamicRangeError = validateDynamicRangeRequest(id, payload.request.extras);
  if (dynamicRangeError) return unknown(dynamicRangeError, id);
  // 已选中目录映射但渲染 / 校验 / 缺参失败时，必须直接返回该原因，绝不能回落到「仅有快照行」粗估。
  if (final && "reason" in final) return unknown(final.reason, id);
  const row = snapshot.models[snapshotModelId(snapshot, id)];
  if (!rendered) {
    if (!row || row.category !== requestKind) return unknown(reason, id);
    if ((row.billing === "token" || row.billing === "tiered") && !row.roughEstimate) return unknown(row.billing, id);
  }
  // 只有快照的请求也读同一份字段。解析给出的未知原因（特别是样片转成片）不能被粗估覆盖。
  const outcome = priceQueryFromFinalRequest(rendered ?? { vendorKey: payload.vendorKey, modelId: id, kind: requestKind, body }, snapshot, payload.spokenSeconds);
  if ("reason" in outcome) return unknown(outcome.reason, id);
  return priceFromSnapshot(outcome.query, snapshot, vendorName);
}

/** 花钱的一次报一行：模型按执行时那样解出目录行（传进来的是别名也落到同一行），价和发送键同一个函数。 */
export function quoteSpendLine(input: SpendQuoteInput, catalog: CatalogState): SpendQuoteLine {
  const payload = { vendorKey: input.vendorKey, request: { ...input.request, extras: { ...input.request.extras, modelKey: input.modelKey } } };
  return { vendorKey: input.vendorKey, modelKey: priceModelOf(payload, catalog)?.modelKey ?? input.modelKey, price: quoteFinalRequest(payload, catalog) };
}

/** 设置页「用量与单价」按参考规格问的价（同一个价目主人；没有请求体，直接给询价）。null = 这条连接不走公开价目。 */
export function quoteReferenceSpec(query: VendorPriceQuery, catalog: CatalogState, file = snapshotFile): SnapshotPricePreview | null {
  if (!query || typeof query.vendorKey !== "string" || typeof query.modelId !== "string") return null;
  const snapshot = officialSnapshot(query.vendorKey, catalog, file);
  const vendorName = vendorDisplayName(query.vendorKey, catalog);
  if (!snapshot || (snapshot.coverage === "listed-models" && !snapshot.models[snapshotModelId(snapshot, query.modelId)])) return null;
  return priceFromSnapshot(query, snapshot, vendorName);
}
