import type { TFunction } from 'i18next'
import type { PriceQuoteKind, PriceUnknownReason, VendorPriceQuote, VendorPriceUnknown } from '../../../../electron/shared/contracts/vendorPricePreview'
import { formatMoney } from '../../ai/v4/formatMoney'
import type { SendCostUnit } from './sendCostUnitStore'

/**
 * 美元兑人民币参考汇率——全仓产品代码里**唯一**的一份（`sendCostFormat.test.ts` 扫 src/ 与 electron/ 守，别处出现即红）。
 *
 * 为什么写死而不是从供应商拿：美元计价快照里的公开价目没有币种或汇率字段，
 * 供应商不给人民币价也不给汇率，所以人民币只能是按参考汇率折的约数，界面一律标「约」并写出处与日期。
 *
 * 出处：中国人民银行授权中国外汇交易中心公布的银行间外汇市场人民币汇率中间价（USD/CNY）
 * https://www.chinamoney.com.cn/chinese/bkccpr/ ，取 2026-11-23 当日 6.7120。
 * 更新：改这里的两个值（数与日期同改），词典里的出处名不用动。
 */
export const BUILTIN_USD_TO_CNY_RATE = 6.712
export const BUILTIN_USD_TO_CNY_DATE = '2026-11-23'

export type SendCostUnitOption = {
  unit: SendCostUnit
  label: string
  formatted: string
}

/**
 * 发送键上的约价印成什么字——**唯一**的一处（键上的积分数 / 人民币 / 美元、单位切换项、悬停那一句都从这里出）。
 * 货币符号统一经 `formatMoney` 出，不手拼任何符号（`sendCostFormat.test.ts` 与 `ui-money` 守）。
 *
 * 数从哪来：主进程价目主人算好的 `VendorPriceQuote`（含 `unit`，可选 `usd` / `credits`）。
 * 小额不印成 0：一分以下按两位有效数字印。
 */
export function quoteHasUsd(quote: VendorPriceQuote): boolean {
  return typeof quote.usd === 'number' && Number.isFinite(quote.usd) && quote.usd > 0
}

function creditsOfQuote(quote: VendorPriceQuote): number {
  return typeof quote.credits === 'number' && Number.isFinite(quote.credits) ? quote.credits : 0
}

export function formatCreditValue(value: number, locale: string): string {
  return value.toLocaleString(locale, value !== 0 && Math.abs(value) < 0.01
    ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 2 })
}

export function publicEstimateUsd(quote: VendorPriceQuote, locale: string): string {
  const usd = quoteHasUsd(quote) ? quote.usd! : 0
  const precision = usd > 0 && usd < 0.001
    ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 3 }
  return formatMoney(locale, 'USD', usd, precision)
}

export function publicEstimateCny(quote: VendorPriceQuote, locale: string): string {
  const amount = (quoteHasUsd(quote) ? quote.usd! : 0) * BUILTIN_USD_TO_CNY_RATE
  const precision = amount > 0 && amount < 0.01
    ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 2 }
  return formatMoney(locale, 'CNY', amount, precision)
}

/** 参考汇率换算对（例如 `$1 ≈ ¥6.712`，按出处原样印到第 4 位小数），经唯一货币格式化函数出。 */
export function builtinExchangeRatePair(locale: string): string {
  const oneUsd = formatMoney(locale, 'USD', 1, { maximumFractionDigits: 0 })
  const cny = formatMoney(locale, 'CNY', BUILTIN_USD_TO_CNY_RATE, { maximumFractionDigits: 4 })
  return `${oneUsd} ≈ ${cny}`
}

function rawAmountForUnit(quote: VendorPriceQuote, locale: string, unit: SendCostUnit): string {
  if (!quoteHasUsd(quote)) return formatCreditValue(creditsOfQuote(quote), locale)
  if (unit === 'cny') return publicEstimateCny(quote, locale)
  if (unit === 'usd') return publicEstimateUsd(quote, locale)
  return formatCreditValue(creditsOfQuote(quote), locale)
}

/**
 * 键上印的约数：
 * - 无 `usd`（纯点数供应商）：始终按点数显示并带单位（`creditsPill`），保留 `≤` / `≥` / `≈` 前缀；
 * - 有 `usd` 时与现网一致：积分印紧凑纯数字（仅 `output-estimate` 带 `≈`），人民币 / 美元用 `≈`，`upper-bound` 印 `≤`，`lower-bound` 印 `≥`。
 */
export function sendCostPillText(
  quote: VendorPriceQuote,
  locale: string,
  unit: SendCostUnit = 'credits',
  t?: TFunction,
): string {
  if (!quoteHasUsd(quote)) {
    const raw = formatCreditValue(creditsOfQuote(quote), locale)
    const withUnit = t ? t('generationCommon.composer.sendCost.creditsPill', { value: raw }) : `${raw} credits`
    if (quote.kind === 'upper-bound') return `≤${withUnit}`
    if (quote.kind === 'lower-bound') return `≥${withUnit}`
    if (quote.kind === 'output-estimate') return `≈${withUnit}`
    return withUnit
  }
  const value = rawAmountForUnit(quote, locale, unit)
  if (quote.kind === 'upper-bound') return `≤${value}`
  if (quote.kind === 'lower-bound') return `≥${value}`
  if (unit === 'credits') {
    return quote.kind === 'output-estimate' ? `≈${value}` : value
  }
  return `≈${value}`
}

/** 单位切换菜单的三项（纯点数供应商无美元可换，返回 `[]`）。 */
export function sendCostUnitOptions(quote: VendorPriceQuote, t: TFunction, locale: string): SendCostUnitOption[] {
  if (!quoteHasUsd(quote)) return []
  return [
    { unit: 'credits', label: t('generationCommon.composer.sendCost.unitCredits'), formatted: rawAmountForUnit(quote, locale, 'credits') },
    { unit: 'cny', label: t('generationCommon.composer.sendCost.unitCny'), formatted: rawAmountForUnit(quote, locale, 'cny') },
    { unit: 'usd', label: t('generationCommon.composer.sendCost.unitUsd'), formatted: rawAmountForUnit(quote, locale, 'usd') },
  ]
}

export function sendCostUnitMenuHeading(t: TFunction): string {
  return t('generationCommon.composer.sendCost.unitMenuHeading')
}

export function sendCostUnitMenuAria(t: TFunction): string {
  return t('generationCommon.composer.sendCost.unitMenuAria')
}

export function sendCostUnitSwitchAria(quote: VendorPriceQuote, t: TFunction, locale: string, unit: SendCostUnit): string {
  const pill = sendCostPillText(quote, locale, unit, t)
  return t('generationCommon.composer.sendCost.unitSwitchAria', {
    amount: unit === 'credits' ? `${pill} ${t('generationCommon.composer.sendCost.unitCredits')}` : pill,
  })
}

/** 价目日期印成「12 月 14 日 / Dec 14」（只到月日：价目快照最多放 30 天）。 */
export function formatPriceAsOf(asOf: string, locale: string): string {
  const date = new Date(`${asOf}T00:00:00Z`)
  return Number.isNaN(date.getTime()) ? asOf : date.toLocaleDateString(locale, { month: 'long', day: 'numeric', timeZone: 'UTC' })
}

/** 估不出的五种原因 → 悬停那一句的词典键。`Record<PriceUnknownReason, …>`：契约里删一种原因，这里多出的键过不了类型检查；加一种，漏写过不了。 */
export const UNKNOWN_HOVER_KEYS = {
  'input-media': 'generationCommon.composer.sendCost.unknown.inputMedia',
  token: 'generationCommon.composer.sendCost.unknown.token',
  tiered: 'generationCommon.composer.sendCost.unknown.tiered',
  'auto-param': 'generationCommon.composer.sendCost.unknown.autoParam',
  'not-listed': 'generationCommon.composer.sendCost.unknown.notListed',
} as const satisfies Record<PriceUnknownReason, string>

/** 同五种原因的短标签（设置页「常用模型单价」那一行用，和悬停同源）。 */
export const UNKNOWN_SHORT_KEYS = {
  'input-media': 'generationCommon.composer.sendCost.unknownShort.inputMedia',
  token: 'generationCommon.composer.sendCost.unknownShort.token',
  tiered: 'generationCommon.composer.sendCost.unknownShort.tiered',
  'auto-param': 'generationCommon.composer.sendCost.unknownShort.autoParam',
  'not-listed': 'generationCommon.composer.sendCost.unknownShort.notListed',
} as const satisfies Record<PriceUnknownReason, string>

/** 键上「价未知」那几个字（不印数、不带硬币）。 */
export function sendCostUnknownPill(t: TFunction): string {
  return t('generationCommon.composer.sendCost.unknownPill')
}

/** 估不出时的悬停 / 读屏那一句：按原因说，带价目日期。 */
export function sendCostUnknownDescription(unknown: VendorPriceUnknown, t: TFunction, locale: string): string {
  return `${t(UNKNOWN_HOVER_KEYS[unknown.reason])} ${t('generationCommon.composer.sendCost.asOf', { date: formatPriceAsOf(unknown.asOf, locale) })}`
}

/** 有价的四种口径 × 三种单位 → 悬停那一句的词典键（`Record<PriceQuoteKind, …>`：加一种口径漏写过不了类型检查）。 */
const QUOTE_HOVER_KEYS = {
  estimate: { credits: 'generationCommon.composer.sendCost.estimate', cny: 'generationCommon.composer.sendCost.estimateCny', usd: 'generationCommon.composer.sendCost.estimateUsd' },
  'output-estimate': { credits: 'generationCommon.composer.sendCost.outputEstimate', cny: 'generationCommon.composer.sendCost.outputEstimateCny', usd: 'generationCommon.composer.sendCost.outputEstimateUsd' },
  'upper-bound': { credits: 'generationCommon.composer.sendCost.upperBound', cny: 'generationCommon.composer.sendCost.upperBoundCny', usd: 'generationCommon.composer.sendCost.upperBoundUsd' },
  'lower-bound': { credits: 'generationCommon.composer.sendCost.lowerBound', cny: 'generationCommon.composer.sendCost.lowerBoundCny', usd: 'generationCommon.composer.sendCost.lowerBoundUsd' },
} as const satisfies Record<PriceQuoteKind, Record<SendCostUnit, string>>

const CREDITS_HOVER_KEYS = {
  estimate: 'generationCommon.composer.sendCost.creditsEstimate',
  'output-estimate': 'generationCommon.composer.sendCost.creditsOutputEstimate',
  'upper-bound': 'generationCommon.composer.sendCost.creditsUpperBound',
  'lower-bound': 'generationCommon.composer.sendCost.creditsLowerBound',
} as const satisfies Record<PriceQuoteKind, string>

/** 悬停 / 读屏那一句（有价的几种口径）：snapshot 来源的价句尾带价目日期，用户在目录里填的价写「按你填的价」；若带 `durationMultiplier` 则附加翻倍说明。 */
export function sendCostDescription(
  quote: VendorPriceQuote,
  t: TFunction,
  locale: string,
  unit: SendCostUnit = 'credits',
): string {
  const value = formatCreditValue(creditsOfQuote(quote), locale)
  if (quote.origin === 'catalog') return t('generationCommon.composer.sendCost.catalogEstimate', { value })
  const multiplierNote = quote.durationMultiplier
    ? quote.durationMultiplier.multiplier === 2
      ? t('generationCommon.composer.sendCost.durationDouble', { after: quote.durationMultiplier.afterSeconds })
      : t('generationCommon.composer.sendCost.durationMultiplier', {
          after: quote.durationMultiplier.afterSeconds,
          multiplier: quote.durationMultiplier.multiplier,
        })
    : null
  const asOf = t('generationCommon.composer.sendCost.asOf', { date: formatPriceAsOf(quote.asOf as string, locale) })
  if (!quoteHasUsd(quote)) {
    const sentence = t(CREDITS_HOVER_KEYS[quote.kind], { value })
    return multiplierNote ? `${sentence} ${multiplierNote} ${asOf}` : `${sentence} ${asOf}`
  }
  const usd = publicEstimateUsd(quote, locale)
  const key = QUOTE_HOVER_KEYS[quote.kind][unit]
  const sentence = unit === 'cny'
    ? t(key, { cny: publicEstimateCny(quote, locale), value, date: BUILTIN_USD_TO_CNY_DATE, pair: builtinExchangeRatePair(locale) })
    : unit === 'usd' ? t(key, { usd, value }) : t(key, { value, usd })
  return multiplierNote ? `${sentence} ${multiplierNote} ${asOf}` : `${sentence} ${asOf}`
}
