import type { TaskRequest } from '../../taskTypes'

export type PriceAmountUnit = "usd" | "credits";
export type DurationMultiplierNotice = { afterSeconds: number; multiplier: number };

export type VendorPriceRequest = { vendorKey: string; request: TaskRequest };
/** Preview of a public rate, never a consumable approval or a record of actual billing. */
export type VendorPriceQuery = {
  vendorKey: string; modelId: string; kind: "image" | "video"; resolution?: string; size?: string; quality?: string;
  durationSec?: number; count: number; referenceCount: number; hasAudio?: boolean; hasVideoInput?: boolean;
  flags?: Readonly<Record<string, boolean>>;
  /**
   * 图层分离（一张输入图 → 底图 + 透明图层）：`maxImages` 是请求里的层数上限（含底图），`size` 是清晰度档。
   * 供应商按「上限 × 档位单价 + 输入图费」预扣、按实际层数结算，所以这里给的是预扣口径的约数，不是实际扣费。
   */
  layerSplit?: { maxImages: number };
};
/** 价目日期（快照日期，`YYYY-MM-DD`）；价永远连着它出来，渲染层拿不到没日期的价。 */
export type PriceAsOf = string;
/**
 * 估不出的原因（封闭五选一，悬停文案按它穷举取 key，漏一种过不了类型检查）：
 * - `input-media`：带输入媒体（参考图 / 视频），价目只公开了出片部分、算不出这次；
 * - `token`：按 token 计费，出完才知道用量；
 * - `tiered`：按阶梯计费，档位出完才定；
 * - `auto-param`：尺寸 / 质量 / 清晰度 / 时长选了「自动」或还没选，选定后才能估；
 * - `not-listed`：价目里没有这个模型或这组选项的价。
 */
export const PRICE_UNKNOWN_REASONS = ["input-media", "token", "tiered", "auto-param", "not-listed"] as const;
export type PriceUnknownReason = typeof PRICE_UNKNOWN_REASONS[number];
/**
 * 有价的四种口径：
 * - `estimate`：按公开价的这次约数；
 * - `output-estimate`：只算了输出、实际按 token 结算 → 键上印「≈」；
 * - `upper-bound`：按请求里的上限预扣、出完按实际产出结算（今天只有图层分离）→ 键上印「≤」；
 * - `lower-bound`：只算了出片部分、输入媒体另计（只加不减）→ 键上印「≥」。
 */
export const PRICE_QUOTE_KINDS = ["estimate", "output-estimate", "upper-bound", "lower-bound"] as const;
export type PriceQuoteKind = typeof PRICE_QUOTE_KINDS[number];
export type VendorPriceQuoteAmount =
  | { unit: "usd"; usd: number; credits?: undefined; creditsConversionAsOf?: undefined; usdConversionAsOf?: undefined }
  | { unit: "usd"; usd: number; credits: number; creditsConversionAsOf: PriceAsOf; usdConversionAsOf?: undefined }
  | { unit: "credits"; credits: number; usd?: undefined; usdConversionAsOf?: undefined; creditsConversionAsOf?: undefined }
  | { unit: "credits"; credits: number; usd: number; usdConversionAsOf: PriceAsOf; creditsConversionAsOf?: undefined };

/**
 * 价从哪来：`snapshot` = 入仓价目快照（必带日期）；`catalog` = 用户自己在目录里给这个模型填的价（`model.pricing`，用户填的优先，
 * 没有「价目日期」可言——悬停说「按你填的价」）。两支都由主进程那一个报价函数出，渲染层只读。
 */
export type VendorPriceQuote = {
  kind: PriceQuoteKind;
  durationMultiplier?: DurationMultiplierNotice;
  vendorName?: string;
  source: string;
} & VendorPriceQuoteAmount & ({ origin: "snapshot"; asOf: PriceAsOf } | { origin: "catalog"; asOf?: undefined });

export type VendorPriceUnknown = { kind: "unknown"; reason: PriceUnknownReason; asOf: PriceAsOf; vendorName?: string };
/** 价目主人唯一的出口：有价（四种口径都带日期）或估不出（必带原因）。 */
export type VendorPricePreview = VendorPriceQuote | VendorPriceUnknown;
