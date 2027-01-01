import type { PriceAsOf, VendorPricePreview, VendorPriceQuote, VendorPriceQuoteAmount, VendorPriceRough } from "./vendorPricePreview";

/**
 * 一组报价按单位分别加——全仓**唯一**一处把好几份价加起来的地方（整组确认、批量条、Agent 卡、封印信封都用它）。
 *
 * 为什么按单位分桶、永远不出一个总数：美元和某一家的点数不是同一种钱，换算后再加会把「约数 × 参考汇率」当真钱记账；
 * 点数也只在同一家里才能加（A 家 1 点 ≠ B 家 1 点）。所以返回值里**没有标量总数**这个字段：
 * 想「把两种单位加成一个数」在类型上写不出来（`vendorPriceTotals.test.ts` 用 `@ts-expect-error` 守）。
 *
 * 仅展示的粗估（`rough`）、估不出的（`unknown`）和这条连接根本没价目的（`null`）都只计个数，不算成 0、也不丢。
 */
export type PricedItem = {
  vendorKey: string;
  price: VendorPricePreview | null;
  /** 这份请求是卡上哪一行的。一行可能要发两份（先出首帧再出视频）；带上它，估不出的按行数，和卡上「生成 N 项」数同一样东西。 */
  rowId?: string;
};

/** 一个单位桶：美元全仓一个桶；点数按供应商各一个桶。 */
export type PriceBucketKey = "usd" | `credits:${string}`;

/**
 * 一个桶的小计。金额部分与单份报价同形（`VendorPriceQuoteAmount`），所以发送键那一套格式化原样能印它。
 * 换算值（美元桶的点数 / 点数桶的美元）只在桶里**每一项**都带同一家、同一日期的换算时才给——
 * 那是同一个桶换个读法，不是跨单位相加。
 */
export type PriceSubtotal = VendorPriceQuoteAmount & {
  bucket: PriceBucketKey;
  /** 点数桶的那一家（美元桶不属于任何一家）。 */
  vendorKey?: string;
  vendorName?: string;
  /** 美元桶换成积分时，那是哪一家的积分（来源只有一家、叫得出名字才给；只用来印）。 */
  creditsFrom?: { vendorKey: string; vendorName: string };
};

export type PriceTotals = {
  /** 美元在前，点数按供应商显示名排序。永远没有跨单位的总数。 */
  subtotals: readonly PriceSubtotal[];
  /** 估不出、没计入任何桶的个数（带了 `rowId` 的按行数，一行只算一次）。 */
  unknownCount: number;
  /** 估不出的那几行里，有的另一步已经算进小计了：界面要说「有一步价未知」，不能说整行都没价。 */
  partlyUnknown?: true;
  /** 有一项是下限口径（实际只多不少）。 */
  includesLowerBound: boolean;
  /** 一共几项（含估不出的）。 */
  itemCount: number;
};

type Conversion = { vendorKey: string; asOf: PriceAsOf } | "mixed" | null;

type Bucket = {
  key: PriceBucketKey;
  unit: "usd" | "credits";
  vendorKey?: string;
  vendorName?: string;
  creditsFrom?: PriceSubtotal["creditsFrom"];
  native: number;
  converted: number;
  conversion: Conversion;
};

function mergeConversion(current: Conversion, next: { vendorKey: string; asOf: PriceAsOf } | null, first: boolean): Conversion {
  if (first) return next;
  if (current === "mixed" || current === null || next === null) return "mixed";
  return current.vendorKey === next.vendorKey && current.asOf === next.asOf ? current : "mixed";
}

function subtotalOf(bucket: Bucket): PriceSubtotal {
  const conversion = bucket.conversion !== null && bucket.conversion !== "mixed" ? bucket.conversion : null;
  const tag = {
    bucket: bucket.key,
    ...(bucket.vendorKey ? { vendorKey: bucket.vendorKey } : {}),
    ...(bucket.vendorName ? { vendorName: bucket.vendorName } : {}),
  };
  if (bucket.unit === "usd") {
    return conversion
      ? {
        ...tag, unit: "usd", usd: bucket.native, credits: bucket.converted, creditsConversionAsOf: conversion.asOf,
        ...(bucket.creditsFrom ? { creditsFrom: bucket.creditsFrom } : {}),
      }
      : { ...tag, unit: "usd", usd: bucket.native };
  }
  return conversion
    ? { ...tag, unit: "credits", credits: bucket.native, usd: bucket.converted, usdConversionAsOf: conversion.asOf }
    : { ...tag, unit: "credits", credits: bucket.native };
}

function bucketLabel(bucket: Bucket): string {
  return bucket.vendorName ?? bucket.vendorKey ?? "";
}

/**
 * 一份报价落进哪个桶、按原生单位是多少（不换算）。粗估 / 估不出 / 没价目 → null。
 */
export function priceBucketAmount(item: PricedItem): { bucket: PriceBucketKey; amount: number } | null {
  const price = item.price;
  if (!price || price.kind === "unknown" || price.kind === "rough") return null;
  return price.unit === "usd"
    ? { bucket: "usd", amount: price.usd }
    : { bucket: `credits:${item.vendorKey}`, amount: price.credits };
}

export function sumPricesByUnit(items: readonly PricedItem[]): PriceTotals {
  const buckets = new Map<PriceBucketKey, Bucket>();
  let unknownCount = 0;
  const unknownRows = new Set<string>();
  const pricedRows = new Set<string>();
  let includesLowerBound = false;
  for (const item of items) {
    const price = item.price;
    // 本机跑（本地 ComfyUI）：已知不要钱——不进任何单位的桶（不让 0 美元搅乱换算），也不算「估不出」。
    if (price?.kind === "local") continue;
    if (!price || price.kind === "unknown" || price.kind === "rough") {
      if (item.rowId) unknownRows.add(item.rowId);
      else unknownCount += 1;
      continue;
    }
    if (item.rowId) pricedRows.add(item.rowId);
    if (price.kind === "lower-bound") includesLowerBound = true;
    const key = priceBucketAmount(item)!.bucket;
    const existing = buckets.get(key);
    const bucket: Bucket = existing ?? {
      key,
      unit: price.unit,
      ...(price.unit === "credits" ? { vendorKey: item.vendorKey, ...(price.vendorName ? { vendorName: price.vendorName } : {}) } : {}),
      native: 0,
      converted: 0,
      conversion: null,
    };
    // 同一家的几项里有一项叫得出名字就用它（以前扣过的那几笔没记名字）。
    if (price.unit === "credits" && price.vendorName) bucket.vendorName ??= price.vendorName;
    if (price.unit === "usd") {
      bucket.native += price.usd;
      const conversion = price.credits !== undefined ? { vendorKey: item.vendorKey, asOf: price.creditsConversionAsOf } : null;
      bucket.conversion = mergeConversion(bucket.conversion, conversion, !existing);
      bucket.converted += price.credits ?? 0;
      if (conversion && price.vendorName) bucket.creditsFrom ??= { vendorKey: item.vendorKey, vendorName: price.vendorName };
    } else {
      bucket.native += price.credits;
      const conversion = price.usd !== undefined ? { vendorKey: item.vendorKey, asOf: price.usdConversionAsOf } : null;
      bucket.conversion = mergeConversion(bucket.conversion, conversion, !existing);
      bucket.converted += price.usd ?? 0;
    }
    buckets.set(key, bucket);
  }
  const ordered = [...buckets.values()].sort((a, b) => {
    if (a.unit !== b.unit) return a.unit === "usd" ? -1 : 1;
    return bucketLabel(a).localeCompare(bucketLabel(b));
  });
  const partlyUnknown = [...unknownRows].some((rowId) => pricedRows.has(rowId));
  return {
    subtotals: ordered.map(subtotalOf), unknownCount: unknownCount + unknownRows.size, ...(partlyUnknown ? { partlyUnknown } : {}),
    includesLowerBound, itemCount: items.length,
  };
}

export function hasConvertedCredits(
  quote: VendorPriceQuoteAmount,
): quote is Extract<VendorPriceQuoteAmount, { unit: 'usd'; credits: number; creditsConversionAsOf: string }> {
  return quote.unit === 'usd'
    && typeof quote.credits === 'number'
    && Number.isFinite(quote.credits)
    && quote.credits > 0
    && typeof quote.creditsConversionAsOf === 'string'
    && quote.creditsConversionAsOf.length > 0
}

export function hasConvertedUsd(
  quote: VendorPriceQuoteAmount,
): quote is Extract<VendorPriceQuoteAmount, { unit: 'credits'; usd: number; usdConversionAsOf: string }> {
  return quote.unit === 'credits'
    && typeof quote.usd === 'number'
    && Number.isFinite(quote.usd)
    && quote.usd > 0
    && typeof quote.usdConversionAsOf === 'string'
    && quote.usdConversionAsOf.length > 0
}

const isPositiveAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/**
 * 一份约价能不能印成数（发送键、Agent 卡逐镜、批量条同一个判据）：有价、且金额与可选换算值都是正数。
 * 估不出 / 没价目 / 非正数 → null（不印 0）。
 */
export function printableQuote(price: VendorPricePreview | null | undefined): VendorPriceQuote | null {
  // 本机跑的键上不印价。
  if (!price || price.kind === 'unknown' || price.kind === 'local' || price.kind === 'rough') return null
  return validAmounts(price) ? price : null
}

function validAmounts(price: VendorPriceQuoteAmount): boolean {
  return price.unit === 'usd'
    ? isPositiveAmount(price.usd) && (price.credits === undefined || hasConvertedCredits(price))
    : isPositiveAmount(price.credits) && (price.usd === undefined || hasConvertedUsd(price))
}

export function printableRough(price: VendorPricePreview | null | undefined): VendorPriceRough | null {
  return price?.kind === 'rough' && validAmounts(price) ? price : null
}

/** 能写成「约 N」的一份价：正式报价，或只给人看的粗估。估不出 / 本机跑 / 坏价 → null。凡是印价、比「印着的数变没变」都用它。 */
export function printableCost(price: VendorPricePreview | null | undefined): VendorPriceQuote | VendorPriceRough | null {
  return printableQuote(price) ?? printableRough(price)
}

// takeCost 标出的实扣已经过 spentOf 校验，实扣 0 也要保留。只有询价才要求金额为正。
type DisplayPriceItem = PricedItem & { readonly charged?: boolean }

function previewTotals(items: readonly DisplayPriceItem[], purpose: 'display' | 'quoted'): PriceTotals {
  return sumPricesByUnit(items.map((item): PricedItem => {
    if (item.price?.kind === 'local' || (purpose === 'display' && item.charged)) return item
    const price = purpose === 'display' ? printableCost(item.price) : printableQuote(item.price)
    return { ...item, price: price?.kind === 'rough' ? { ...price, kind: 'estimate' } : price }
  }))
}

/** 只给人看的合计：有效粗估也按约价展示，原始报价不变。 */
export function priceTotalsForDisplay(items: readonly DisplayPriceItem[]): PriceTotals {
  return previewTotals(items, 'display')
}

/** 只计正式报价。粗估不能作为判断资金是否充足的依据。 */
export function quotedPriceTotals(items: readonly PricedItem[]): PriceTotals {
  return previewTotals(items, 'quoted')
}
