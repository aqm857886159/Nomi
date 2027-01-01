// 「这一条花了多少」全仓只在这里算：表底、重拍卡、任务中心、设置里的用量页读的都是 `spentOf`。
// 真扣的 → 他点头那一刻键上印的价 → 都没有就是 null（界面说「至少」），不拿现在的价去猜。
import { builtinVendorKeyOfKey } from "../builtinVendorIdentity";
import { ledgerShotPriceOf, type ShotPrice } from "./shotPricingRule";
import type { PriceAsOf, VendorPriceLocal, VendorPricePreview, VendorPriceQuote, VendorPriceQuoteAmount } from "./vendorPricePreview";

type CreditRate = Readonly<{ rate: number; asOf: PriceAsOf }>;

/** 一美元折几积分，一家一个数。价目快照里的那一份由 `scripts/refresh-price-snapshot.mjs` 从这里写进去。 */
export const CREDITS_PER_USD = {
  apimart: { rate: 10, asOf: "2026-11-23" },
} as const satisfies Record<string, CreditRate>;

export const creditsPerUsdOf = (vendorKey: string | null | undefined): CreditRate | undefined =>
  (CREDITS_PER_USD as Readonly<Record<string, CreditRate>>)[builtinVendorKeyOfKey(vendorKey)];

/**
 * 他点头那一刻键上印的价。只给人看，不管授权：能不能发、上限多少，认授权信封和 `requestedSpend`，不读这一份。
 * `amount: 0` 是在他自己机器上跑的，不要钱。
 */
export type ShownPrice = { amount: number; currency: "usd" | "credits"; atLeast?: true };

/** 价目主人给的那份报价里，印出来的是哪个数。估不出的那次键上没有数，也就没有。 */
export function shownPriceOf(price: VendorPricePreview | null): ShownPrice | undefined {
  if (!price || price.kind === "unknown") return undefined;
  const amount = price.unit === "usd" ? price.usd : price.credits;
  return { amount, currency: price.unit, ...(price.kind === "lower-bound" ? { atLeast: true as const } : {}) };
}

/** 收命令的那一头认形状：不是这个样子就当没印过价，绝不挡住发送。 */
export function readShownPrice(raw: unknown): ShownPrice | undefined {
  const { amount, currency, atLeast } = (raw ?? {}) as Partial<Record<keyof ShownPrice, unknown>>;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || (currency !== "usd" && currency !== "credits")) return undefined;
  return { amount, currency, ...(atLeast === true ? { atLeast } : {}) };
}

/** 一份报价在点头那一刻的两面：账本认的那个数（授权按它对），连着键上印的那个（`shown`）。 */
export type AgreedPrice = ShotPrice & { shown?: ShownPrice };

export function agreedPriceOf(price: VendorPricePreview | null): AgreedPrice {
  const shown = shownPriceOf(price);
  return { ...ledgerShotPriceOf(price), ...(shown ? { shown } : {}) };
}

/** 来历里记着的那笔钱：真扣的（`actual`），或他点头那一刻键上印的价（`estimate`）。 */
export type RecordedCost = { amount: number; currency: string; unit: "actual" | "estimate" };

/**
 * 一条片子身上和钱有关的几格：供应商回的真扣费，和来历里那一格。`priceAtLeast` = 点头时键上说的是「至少」；
 * 它不放进来历：0.26.0 及以前导入模板时，来历多一个键就整份不认。
 */
export type ChargedTake = { settledCredits?: number; settledUsd?: number; priceAtLeast?: true; provenance?: { cost?: RecordedCost } };

/** `actual` = 供应商回的真扣费；不是的那一支是点头时的价（在自己机器上跑的不要钱）。 */
export type Spent = { actual: true; price: VendorPriceQuote } | { actual: false; price: VendorPriceQuote | VendorPriceLocal };

const money = (value: number | undefined): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

/** 供应商只回一种单位时，按那一家的换算补上另一种；没有换算的家，回什么就是什么。 */
function bothUnits(vendorKey: string | null | undefined, credits: number | undefined, usd: number | undefined): VendorPriceQuoteAmount | null {
  const conversion = creditsPerUsdOf(vendorKey);
  if (conversion && (usd !== undefined || credits !== undefined)) {
    return { unit: "usd", usd: usd ?? credits! / conversion.rate, credits: credits ?? usd! * conversion.rate, creditsConversionAsOf: conversion.asOf };
  }
  if (credits !== undefined) return { unit: "credits", credits };
  return usd !== undefined ? { unit: "usd", usd } : null;
}

export function spentOf(vendorKey: string | null | undefined, { settledCredits, settledUsd, priceAtLeast, provenance }: ChargedTake): Spent | null {
  const cost = provenance?.cost;
  const recorded = money(cost?.amount);
  const inCost = (currency: string, unit: "actual" | "estimate") => (cost?.unit === unit && cost.currency === currency ? recorded : undefined);
  const charged = bothUnits(vendorKey, money(settledCredits) ?? inCost("credits", "actual"), money(settledUsd) ?? inCost("usd", "actual"));
  const quote = { origin: "catalog", source: "spent" } as const;
  if (charged) return { actual: true, price: { ...quote, kind: "estimate", ...charged } };
  if (cost?.unit !== "estimate") return null;
  if (recorded === 0) return { actual: false, price: { kind: "local", origin: "local", source: "spent", unit: "usd", usd: 0 } };
  const shown = bothUnits(vendorKey, inCost("credits", "estimate"), inCost("usd", "estimate"));
  return shown && { actual: false, price: { ...quote, kind: priceAtLeast ? "lower-bound" : "estimate", ...shown } };
}
