import type { TFunction } from 'i18next'
import type { PriceQuoteKind, PriceUnknownReason, RoughPriceBasis, VendorPricePreview, VendorPriceQuote, VendorPriceQuoteAmount, VendorPriceRough, VendorPriceUnknown } from '../../../../electron/shared/contracts/vendorPricePreview'
import { sumPricesByUnit, type PriceBucketKey, type PricedItem, type PriceSubtotal, type PriceTotals } from '../../../../electron/shared/contracts/vendorPriceTotals'
import { enModelDisplayText } from '../../../i18n/locales/modelDisplayText'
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
 * 数从哪来：主进程价目主人算好的 `VendorPriceQuote`（按 `unit` 闭合分流，可选换算值必带换算日期）。
 * 小额不印成 0：一分以下按两位有效数字印。
 */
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

export function resolveSendCostUnit(quote: VendorPriceQuoteAmount, preferred: SendCostUnit): SendCostUnit {
  if (quote.unit === 'credits') return 'credits'
  if (hasConvertedCredits(quote)) return preferred
  return preferred === 'cny' ? 'cny' : 'usd'
}

function quoteUsdAmount(quote: VendorPriceQuoteAmount): number {
  if (quote.unit === 'usd') return Number.isFinite(quote.usd) && quote.usd > 0 ? quote.usd : 0
  return hasConvertedUsd(quote) ? quote.usd : 0
}

function formatVendorLabelForLocale(label: string, isZh: boolean): string {
  if (!isZh) return label
  const leading = /^[A-Za-z0-9]/.test(label) ? ' ' : ''
  const trailing = /[A-Za-z0-9]$/.test(label) ? ' ' : ''
  return `${leading}${label}${trailing}`
}

/** @internal 只给测试用 */
export function formatSendCostVendorName(vendorName: string, locale: string): string {
  return formatVendorLabelForLocale(vendorName.trim(), locale.toLowerCase().startsWith('zh'))
}

export function resolveSendCostVendorLabel(t: TFunction, vendorName?: string, locale?: string): string {
  const fallback = t('generationCommon.composer.sendCost.vendorFallback')
  const trimmed = typeof vendorName === 'string' ? vendorName.trim() : ''
  // 未传 locale 时用兜底文案判断模板语言，供应商名本身可能中英混排。
  const isZh = typeof locale === 'string' ? locale.toLowerCase().startsWith('zh') : /[\u4e00-\u9fff]/.test(fallback)
  return formatVendorLabelForLocale(trimmed || fallback, isZh)
}

export function formatCreditValue(value: number, locale: string): string {
  return value.toLocaleString(locale, value !== 0 && Math.abs(value) < 0.01
    ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 2 })
}

export function publicEstimateUsd(quote: VendorPriceQuoteAmount, locale: string): string {
  const usd = quoteUsdAmount(quote)
  const precision = usd > 0 && usd < 0.001
    ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 3 }
  return formatMoney(locale, 'USD', usd, precision)
}

export function publicEstimateCny(quote: VendorPriceQuoteAmount, locale: string): string {
  const amount = quoteUsdAmount(quote) * BUILTIN_USD_TO_CNY_RATE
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

function rawAmountForUnit(quote: VendorPriceQuoteAmount, locale: string, unit: SendCostUnit): string {
  if (quote.unit === 'credits') return formatCreditValue(quote.credits, locale)
  const effectiveUnit = resolveSendCostUnit(quote, unit)
  if (effectiveUnit === 'cny') return publicEstimateCny(quote, locale)
  if (effectiveUnit === 'usd') return publicEstimateUsd(quote, locale)
  return formatCreditValue(quote.credits ?? 0, locale)
}

/** 印价只用到的那一点翻译能力（`useTranslation` 的 `t` 与纯投影层的 `Translate` 都满足）。 */
export type PriceTranslate = (key: string, options?: Record<string, unknown>) => string

const isPositiveAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/**
 * 一份约价能不能印成数（发送键、Agent 卡逐镜、批量条同一个判据）：有价、且金额与可选换算值都是正数。
 * 估不出 / 没价目 / 非正数 → null（不印 0）。
 */
export function printableQuote(price: VendorPricePreview | null | undefined): VendorPriceQuote | null {
  // 本机跑（本地 ComfyUI）已知不要钱：键上不印（不印「0」），和以前一样。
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

/** 价那一格的单位：三种货币单位，或 `none`（估不出：只有字，没有数）。 */
export type SendCostAmountUnit = SendCostUnit | 'none'
/** 键上那一格：字（单位写在字里：「约 1.95 积分」）+ 现在用的哪个单位。 */
export type SendCostPrinted = Readonly<{ text: string; unit: SendCostUnit }>

/**
 * 一份约价按用户选的单位印成的那一格——发送键、出高清确认框主钮、Agent 卡逐镜价**同一个出口**，
 * 所以同一份请求在这几处印出来的字逐字相同（不是各自再拼一遍）。
 */
export function sendCostPrinted(quote: VendorPriceQuote, locale: string, preferred: SendCostUnit, t: PriceTranslate): SendCostPrinted {
  const unit = resolveSendCostUnit(quote, preferred)
  return { text: sendCostPillText(quote, locale, unit, t), unit }
}

/** 发送键、付费条逐镜、「帮写」那一格写什么：正式报价和粗估各按自己的印法，调用的人不用分。 */
export function sendCostText(price: VendorPriceQuote | VendorPriceRough, locale: string, preferred: SendCostUnit, t: PriceTranslate): SendCostPrinted {
  return price.kind === 'rough' ? sendCostRoughPrinted(price, locale, preferred, t) : sendCostPrinted(price, locale, preferred, t)
}

/** 分镜行、参考卡按钮上的约价与悬停说明。 */
export type SendCostLabel = Readonly<{ text: string; description: string }>

/** 一个单位桶的小计当成一份约价来印（同一个格式化函数）。 */
function subtotalAmount(subtotal: PriceSubtotal): VendorPriceQuoteAmount {
  const { bucket: _bucket, vendorKey: _vendorKey, creditsFrom: _creditsFrom, ...amount } = subtotal
  return amount as VendorPriceQuoteAmount
}

type SubtotalPrint = { unit: SendCostUnit; prefix: string }

/**
 * 一句合计里每个小计用什么单位印、前面要不要写是哪家（`priceTotalsText` 与 `priceLinesText` 共用）。
 * 各家的「积分」不是同一种钱：一句里出现两家以上的积分就逐段写名；只有一家照常不写。
 * 美元换成积分的那一段叫不出是哪家时退回写美元，不编名字。
 */
function subtotalPrints(subtotals: readonly PriceSubtotal[], preferred: SendCostUnit, locale: string): ReadonlyMap<PriceBucketKey, SubtotalPrint> {
  const read = subtotals.map((subtotal) => ({
    bucket: subtotal.bucket,
    unit: resolveSendCostUnit(subtotalAmount(subtotal), preferred),
    vendor: subtotal.unit === 'usd'
      ? subtotal.creditsFrom
      : { vendorKey: subtotal.vendorKey ?? '', vendorName: subtotal.vendorName ?? subtotal.vendorKey ?? '' },
  }))
  const credits = read.filter((each) => each.unit === 'credits')
  // 叫不出名字的换算段撞上别家积分 → 写美元；剩下仍有两家以上才写名。
  const unnamedAsDollars = credits.length > 1
  const named = new Set(credits.flatMap((each) => each.vendor ? [each.vendor.vendorKey] : [])).size > 1
  return new Map(read.map(({ bucket, unit, vendor }): [PriceBucketKey, SubtotalPrint] => {
    if (unit !== 'credits') return [bucket, { unit, prefix: '' }]
    if (!vendor) return [bucket, { unit: unnamedAsDollars ? 'usd' : unit, prefix: '' }]
    if (!named) return [bucket, { unit, prefix: '' }]
    const name = locale.toLowerCase().startsWith('en') ? enModelDisplayText[vendor.vendorName] ?? vendor.vendorName : vendor.vendorName
    return [bucket, { unit, prefix: `${name} ` }]
  }))
}

/** 合计里各单位小计之间的连接符（字和界面同一个）。 */
const PRICE_TOTALS_JOINER = ' + '

/**
 * 合计印出来的样子：`parts` 是各单位小计各自的那一格（和发送键 `sendCostPrinted` 同一套字）；
 * `amount` 是同一份 `parts` 用「 + 」连成的整句，界面、读屏、对账都用它；`bare` 是同一句去掉「约 / 至少」（窄格子先让掉那个词、准数不写约）。
 */
export type PriceTotalsPrinted = Readonly<{ parts: readonly SendCostPrinted[]; amount: string | null; bare: string | null; unknownCount: number }>

/**
 * 一组约价的合计印成什么（批量条；整组确认在 B 接同一个）。规则（A2 任务书第 4 条，协调批过的最小改动）：
 * - 单一单位：和发送键印法一样；
 * - 多种单位：各单位小计用「 + 」连起来，美元在前、点数按供应商显示名排（顺序由 `sumPricesByUnit` 定）；
 * - 「约 / 至少」只在最前面写一次（「约 A 家 8 积分 + B 家 3 积分」，写名规则见 `subtotalPrints`）。有估不出或下限写「至少」；估不出的个数另起一行（`unknownCount`，由界面印「K 个估不出，未计入」）。
 * 一个能印的小计都没有 → `parts: []`、`amount: null`（界面说「待确认」，不印 0）。
 */
export function priceTotalsText(
  totals: PriceTotals,
  locale: string,
  preferred: SendCostUnit,
  t: PriceTranslate,
): PriceTotalsPrinted {
  const kind = totals.unknownCount > 0 || totals.includesLowerBound ? 'lower-bound' : 'estimate'
  const prints = subtotalPrints(totals.subtotals, preferred, locale)
  const plain = totals.subtotals.map((subtotal): SendCostPrinted => {
    const { unit, prefix } = prints.get(subtotal.bucket)!
    return { text: `${prefix}${amountText(subtotalAmount(subtotal), locale, unit, t)}`, unit }
  })
  const parts = plain.map((part, index) => (index === 0 ? { ...part, text: t(AMOUNT_KEYS[kind], { amount: part.text }) } : part))
  const joined = (each: readonly SendCostPrinted[]): string | null => (each.length > 0 ? each.map((part) => part.text).join(PRICE_TOTALS_JOINER) : null)
  return {
    parts,
    amount: joined(parts),
    bare: joined(plain),
    unknownCount: totals.unknownCount,
  }
}

/** 一组价写成一句：「约 9.08 积分」「至少 9 积分」；一个都估不出写「价未知」；不要钱（都在本机跑）→ null。 */
export function priceOrUnknown(price: PriceTotalsPrinted, t: PriceTranslate): string | null {
  return price.amount ?? (price.unknownCount > 0 ? sendCostUnknownPill(t) : null)
}

/** 花钱的那颗按钮：做什么 · 这一下约多少（「生成 10 条 · 约 9.08 积分」）；不要钱的只写做什么。 */
export function actionWithPrice(action: string, price: string | null): string {
  return price ? `${action} · ${price}` : action
}

/** 四种口径各写成什么字（`Record<PriceQuoteKind, …>`：加一种口径漏写过不了类型检查）。 */
const AMOUNT_KEYS = {
  estimate: 'generationCommon.composer.sendCost.amount.about',
  'output-estimate': 'generationCommon.composer.sendCost.amount.about',
  'upper-bound': 'generationCommon.composer.sendCost.amount.atMost',
  'lower-bound': 'generationCommon.composer.sendCost.amount.atLeast',
} as const satisfies Record<PriceQuoteKind, string>

/** 数带单位、不带「约」：换算积分和供应商自己的积分都写「1.95 积分」，人民币 / 美元经 `formatMoney`。 */
function amountText(quote: VendorPriceQuoteAmount, locale: string, unit: SendCostUnit, t: PriceTranslate): string {
  const effectiveUnit = resolveSendCostUnit(quote, unit)
  const value = rawAmountForUnit(quote, locale, effectiveUnit)
  return effectiveUnit === 'credits' ? t('generationCommon.composer.sendCost.amount.credits', { value }) : value
}

export { amountText as sendCostAmountText }

/**
 * 开拍前几张确认卡上的数：每镜、定妆照、合计、上限都是目录里填的价，单位是积分。
 * 授权单上那个 `CNY` 是核对额度用的标签，不是这个数的单位，不拿来印。
 */
export function approvalPointsText(points: number, locale: string, t: PriceTranslate): string {
  return amountText({ unit: 'credits', credits: points }, locale, 'credits', t)
}

/** 只缩短浮框上的约数。上限、下限沿用完整印法，描述、回执与确认按钮也不改。 */
export function composerEstimateText(price: VendorPriceQuote | VendorPriceRough, locale: string, unit: SendCostUnit, t: PriceTranslate): string | undefined {
  if (price.kind !== 'rough' && AMOUNT_KEYS[price.kind] !== AMOUNT_KEYS.estimate) return undefined
  return t('generationCommon.composerB3.estimate', { amount: amountText(price, locale, unit, t) })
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

/** 批量条和权限菜单等报价回来再显示，询价中不印「价未知」。 */
export function previewTotalsWhenReady(items: readonly PricedItem[] | undefined): PriceTotals | null {
  return items ? priceTotalsForDisplay(items) : null
}

/** 只计正式报价。粗估不能作为判断资金是否充足的依据。 */
export function quotedPriceTotals(items: readonly PricedItem[]): PriceTotals {
  return previewTotals(items, 'quoted')
}

/** 每种单位平常印到小数点后几位（更小的按两位有效数字）；和上面三个印法同一把尺子。 */
const PRINTED_DIGITS: Record<SendCostUnit, number> = { credits: 2, cny: 2, usd: 3 }

function roundedAsPrinted(value: number, unit: SendCostUnit): number {
  const digits = PRINTED_DIGITS[unit]
  return value < 10 ** -digits ? Number(value.toPrecision(2)) : Number(value.toFixed(digits))
}

export type PriceLinesPrinted = Readonly<{
  /** 每一段各印成什么（带单位、不带「约」：这一行自己写着「约」）。没有能印的数的那一段是空。 */
  lines: readonly (readonly SendCostPrinted[])[]
  total: readonly SendCostPrinted[]
  /** 有估不出的没算进来，实际只多不少。 */
  atLeast: boolean
}>

/**
 * 一条片子的预算行（拆片 + 参考图 + 几镜 + 重拍）：几段各印一个数，再印一个总数。
 * 每段先按印出来的那一位取整再加，所以他拿眼睛把几段加起来，正好是那个总数；整行同一种单位。
 */
export function priceLinesText(groups: readonly (readonly PricedItem[])[], locale: string, preferred: SendCostUnit, t: PriceTranslate): PriceLinesPrinted {
  const all = priceTotalsForDisplay(groups.flat())
  const prints = subtotalPrints(all.subtotals, preferred, locale)
  const totals = new Map<PriceBucketKey, { value: number } & SubtotalPrint>()
  const print = (value: number, { unit, prefix }: SubtotalPrint): SendCostPrinted => {
    if (unit === 'cny') return { text: publicEstimateCny({ unit: 'usd', usd: value / BUILTIN_USD_TO_CNY_RATE }, locale), unit }
    if (unit === 'usd') return { text: publicEstimateUsd({ unit: 'usd', usd: value }, locale), unit }
    const credits = formatCreditValue(value, locale)
    return { text: `${prefix}${t('generationCommon.composer.sendCost.amount.credits', { value: credits })}`, unit }
  }
  const lines = groups.map((group) => priceTotalsForDisplay(group).subtotals.map((subtotal) => {
    const how = prints.get(subtotal.bucket)!
    const { unit } = how
    const raw = subtotal.unit === 'credits' || unit === 'credits' ? subtotal.credits ?? 0 : unit === 'cny' ? subtotal.usd * BUILTIN_USD_TO_CNY_RATE : subtotal.usd
    const value = roundedAsPrinted(raw, unit)
    totals.set(subtotal.bucket, { value: (totals.get(subtotal.bucket)?.value ?? 0) + value, ...how })
    return print(value, how)
  }))
  return { lines, total: [...totals.values()].map((each) => print(each.value, each)), atLeast: all.unknownCount > 0 || all.includesLowerBound }
}

/** 把多单位小计拼成一句展示文字（「3.32 积分」「A 家 3.32 积分 + B 家 2 积分」）。 */
export function sendCostTotalsText(parts: readonly SendCostPrinted[]): string {
  return parts.map((part) => part.text).join(PRICE_TOTALS_JOINER)
}

/**
 * 一句话里的一个价（「0.73 积分」「¥0.49」）：单位直接写在字里，不带「约」（由那句话自己写）。
 * 有估不出的（或一个数都没有）→ null，那句话就不提钱。
 */
export function priceInWords(items: readonly PricedItem[], locale: string, preferred: SendCostUnit, t: PriceTranslate): string | null {
  const { total, atLeast } = priceLinesText([items], locale, preferred, t)
  return !atLeast && total.length === 1 ? total[0]!.text : null
}

/**
 * 键上印的约数：「约 1.95 积分」「最多 8.46 积分」「至少 9 积分」「约 $0.20」。
 * 单位写成字，不画硬币（用户 12-27 11:29 拍板：「一开始就按积分吧」；硬币加数字新手看不懂是什么钱）。
 * 每一种单位都是估价，所以一律带「约 / 最多 / 至少」（用户 12-20 拍板：纯数字看着像实扣）。
 * 纯美元报价（无换算积分）只在 `cny` / `usd` 间切换，不出现 `0 积分`。
 */
export function sendCostPillText(quote: VendorPriceQuote, locale: string, unit: SendCostUnit, t: PriceTranslate): string {
  return t(AMOUNT_KEYS[quote.kind], { amount: amountText(quote, locale, unit, t) })
}

/** 单位切换菜单（`credits` 供应商返回 `[]`；纯 `usd` 无换算积分返回 `[cny, usd]`；`usd`+`credits` 返回 3 项）。 */
export function sendCostUnitOptions(quote: VendorPriceQuoteAmount, t: TFunction, locale: string): SendCostUnitOption[] {
  if (quote.unit === 'credits') return []
  const cnyOption: SendCostUnitOption = {
    unit: 'cny',
    label: t('generationCommon.composer.sendCost.unitCny'),
    formatted: publicEstimateCny(quote, locale),
  }
  const usdOption: SendCostUnitOption = {
    unit: 'usd',
    label: t('generationCommon.composer.sendCost.unitUsd'),
    formatted: publicEstimateUsd(quote, locale),
  }
  if (!hasConvertedCredits(quote)) return [cnyOption, usdOption]
  return [
    { unit: 'credits', label: t('generationCommon.composer.sendCost.unitCredits'), formatted: formatCreditValue(quote.credits, locale) },
    cnyOption,
    usdOption,
  ]
}

export function sendCostUnitMenuHeading(t: TFunction): string {
  return t('generationCommon.composer.sendCost.unitMenuHeading')
}

export function sendCostUnitMenuAria(t: TFunction): string {
  return t('generationCommon.composer.sendCost.unitMenuAria')
}

export function sendCostUnitSwitchAria(printed: SendCostPrinted, t: TFunction): string {
  return t('generationCommon.composer.sendCost.unitSwitchAria', { amount: printed.text })
}

/** 价目日期印成「12 月 14 日 / Dec 14」（只到月日：价目快照最多放 30 天）。 */
export function formatPriceAsOf(asOf: string, locale: string): string {
  const date = new Date(`${asOf}T00:00:00Z`)
  return Number.isNaN(date.getTime()) ? asOf : date.toLocaleDateString(locale, { month: 'long', day: 'numeric', timeZone: 'UTC' })
}

const ROUGH_HOVER_KEYS = {
  'official-token': 'generationCommon.composer.sendCost.roughToken',
  'official-tier': 'generationCommon.composer.sendCost.roughTier',
  'token-settled-reserve': 'generationCommon.composer.sendCost.roughReserve',
  'auto-param-default': {
    image: 'generationCommon.composer.sendCost.roughDefaultImage',
    video: 'generationCommon.composer.sendCost.roughDefaultVideo',
    text: 'generationCommon.composer.sendCost.roughToken',
  },
  'input-media-assumed': 'generationCommon.composer.sendCost.roughInput',
  'flag-assumed': 'generationCommon.composer.sendCost.roughFlag',
} as const satisfies Record<RoughPriceBasis, string | Record<VendorPriceRough['mediaKind'], string>>

export function sendCostRoughPrinted(rough: VendorPriceRough, locale: string, preferred: SendCostUnit, t: PriceTranslate): SendCostPrinted {
  const unit = resolveSendCostUnit(rough, preferred)
  return { text: t(AMOUNT_KEYS.estimate, { amount: amountText(rough, locale, unit, t) }), unit }
}

export function sendCostRoughDescription(
  rough: VendorPriceRough, t: TFunction, locale: string, unit: SendCostUnit, vendorName?: string,
): string {
  const vendor = resolveSendCostVendorLabel(t, vendorName ?? rough.vendorName, locale)
  const amount = sendCostRoughPrinted(rough, locale, unit, t).text
  const key = ROUGH_HOVER_KEYS[rough.basis]
  const basis = t(typeof key === 'string' ? key : key[rough.mediaKind])
  const parts: string[] = [basis, t('generationCommon.composer.sendCost.roughCharge', { vendor, amount })]
  if (resolveSendCostUnit(rough, unit) === 'cny') {
    parts.push(t('generationCommon.composer.sendCost.roughCny', { date: BUILTIN_USD_TO_CNY_DATE, pair: builtinExchangeRatePair(locale) }))
  }
  const note = rough.mediaKind === 'video' && durationNote(rough, t)
  if (note) parts.push(note)
  parts.push(t('generationCommon.composer.sendCost.asOf', { date: formatPriceAsOf(rough.asOf, locale) }))
  return parts.join(' ')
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

/** 「价未知」那几个字：一个都估不出时，键上、按钮上、合计那一格都只写这一处词条（不印数）。 */
export function sendCostUnknownPill(t: PriceTranslate): string {
  return t('generationCommon.composer.sendCost.unknownPill')
}

/** 估不出时的悬停 / 读屏那一句：按原因说，带供应商名与价目日期。 */
export function sendCostUnknownDescription(
  unknown: VendorPriceUnknown,
  t: TFunction,
  locale: string,
  vendorName?: string,
): string {
  const vendor = resolveSendCostVendorLabel(t, vendorName ?? unknown.vendorName, locale)
  return `${t(UNKNOWN_HOVER_KEYS[unknown.reason], { vendor })} ${t('generationCommon.composer.sendCost.asOf', { date: formatPriceAsOf(unknown.asOf, locale) })}`
}

/** 有价的四种口径 × 三种单位 → 悬停那一句的词典键（`Record<PriceQuoteKind, …>`：加一种口径漏写过不了类型检查）。 */
const QUOTE_HOVER_KEYS = {
  estimate: { credits: 'generationCommon.composer.sendCost.estimate', cny: 'generationCommon.composer.sendCost.estimateCny', usd: 'generationCommon.composer.sendCost.estimateUsd' },
  'output-estimate': { credits: 'generationCommon.composer.sendCost.outputEstimate', cny: 'generationCommon.composer.sendCost.outputEstimateCny', usd: 'generationCommon.composer.sendCost.outputEstimateUsd' },
  'upper-bound': { credits: 'generationCommon.composer.sendCost.upperBound', cny: 'generationCommon.composer.sendCost.upperBoundCny', usd: 'generationCommon.composer.sendCost.upperBoundUsd' },
  'lower-bound': { credits: 'generationCommon.composer.sendCost.lowerBound', cny: 'generationCommon.composer.sendCost.lowerBoundCny', usd: 'generationCommon.composer.sendCost.lowerBoundUsd' },
} as const satisfies Record<PriceQuoteKind, Record<SendCostUnit, string>>

const USD_ONLY_HOVER_KEYS = {
  estimate: { cny: 'generationCommon.composer.sendCost.usdOnlyEstimateCny', usd: 'generationCommon.composer.sendCost.usdOnlyEstimate' },
  'output-estimate': { cny: 'generationCommon.composer.sendCost.usdOnlyOutputEstimateCny', usd: 'generationCommon.composer.sendCost.usdOnlyOutputEstimate' },
  'upper-bound': { cny: 'generationCommon.composer.sendCost.usdOnlyUpperBoundCny', usd: 'generationCommon.composer.sendCost.usdOnlyUpperBound' },
  'lower-bound': { cny: 'generationCommon.composer.sendCost.usdOnlyLowerBoundCny', usd: 'generationCommon.composer.sendCost.usdOnlyLowerBound' },
} as const satisfies Record<PriceQuoteKind, Record<'cny' | 'usd', string>>

const CREDITS_HOVER_KEYS = {
  estimate: 'generationCommon.composer.sendCost.creditsEstimate',
  'output-estimate': 'generationCommon.composer.sendCost.creditsOutputEstimate',
  'upper-bound': 'generationCommon.composer.sendCost.creditsUpperBound',
  'lower-bound': 'generationCommon.composer.sendCost.creditsLowerBound',
} as const satisfies Record<PriceQuoteKind, string>

/** 「≤」那一句里的依据两词（估的上限、实际按什么结算）；其余口径没有，返回空参数。 */
function upperBoundBasisParams(quote: VendorPriceQuote, t: TFunction): { bound?: string; settle?: string } {
  if (quote.kind !== 'upper-bound') return {}
  const basis = quote.bound.by === 'layers'
    ? { bound: t('generationCommon.composer.sendCost.upperBoundBasis.layers.bound'), settle: t('generationCommon.composer.sendCost.upperBoundBasis.layers.settle') }
    : {
        bound: t('generationCommon.composer.sendCost.upperBoundBasis.autoDuration.bound', { seconds: quote.bound.seconds }),
        settle: t('generationCommon.composer.sendCost.upperBoundBasis.autoDuration.settle'),
      }
  return basis
}

function durationNote(quote: VendorPriceQuote | VendorPriceRough, t: TFunction): string | null {
  return quote.durationMultiplier
    ? quote.durationMultiplier.multiplier === 2
      ? t('generationCommon.composer.sendCost.durationDouble', { after: quote.durationMultiplier.afterSeconds })
      : t('generationCommon.composer.sendCost.durationMultiplier', {
          after: quote.durationMultiplier.afterSeconds,
          multiplier: quote.durationMultiplier.multiplier,
        })
    : null
}

/** 悬停 / 读屏那一句（有价的几种口径）：snapshot 来源的价句尾带价目日期，用户在目录里填的价写「按你填的价」；若带 `durationMultiplier` 则附加翻倍说明。 */
export function sendCostDescription(
  quote: VendorPriceQuote,
  t: TFunction,
  locale: string,
  unit: SendCostUnit = 'credits',
  vendorName?: string,
): string {
  if (quote.origin === 'catalog') {
    const value = quote.unit === 'credits'
      ? formatCreditValue(quote.credits, locale)
      : hasConvertedCredits(quote)
        ? formatCreditValue(quote.credits, locale)
        : publicEstimateUsd(quote, locale)
    const sentence = t('generationCommon.composer.sendCost.catalogEstimate', { value })
    return quote.partialSelection ? `${sentence} ${t('generationCommon.composer.sendCost.catalogPartialSelection')}` : sentence
  }
  const vendor = resolveSendCostVendorLabel(t, vendorName ?? quote.vendorName, locale)
  const multiplierNote = durationNote(quote, t)
  const asOf = t('generationCommon.composer.sendCost.asOf', { date: formatPriceAsOf(quote.asOf, locale) })
  const basis = upperBoundBasisParams(quote, t)
  if (quote.unit === 'credits') {
    const amount = t('generationCommon.composer.sendCost.amount.credits', { value: formatCreditValue(quote.credits, locale) })
    const parts: string[] = [t(CREDITS_HOVER_KEYS[quote.kind], { amount, vendor, ...basis })]
    if (hasConvertedUsd(quote)) {
      parts.push(t('generationCommon.composer.sendCost.creditsUsdConversion', {
        usd: publicEstimateUsd(quote, locale),
        date: formatPriceAsOf(quote.usdConversionAsOf, locale),
      }))
    }
    if (multiplierNote) parts.push(multiplierNote)
    parts.push(asOf)
    return parts.join(' ')
  }
  const usd = publicEstimateUsd(quote, locale)
  const cny = publicEstimateCny(quote, locale)
  const effectiveUnit = resolveSendCostUnit(quote, unit)
  if (!hasConvertedCredits(quote)) {
    const usdOnlyUnit: 'cny' | 'usd' = effectiveUnit === 'cny' ? 'cny' : 'usd'
    const key = USD_ONLY_HOVER_KEYS[quote.kind][usdOnlyUnit]
    const sentence = usdOnlyUnit === 'cny'
      ? t(key, { cny, usd, vendor, date: BUILTIN_USD_TO_CNY_DATE, pair: builtinExchangeRatePair(locale), ...basis })
      : t(key, { usd, vendor, ...basis })
    return multiplierNote ? `${sentence} ${multiplierNote} ${asOf}` : `${sentence} ${asOf}`
  }
  const value = formatCreditValue(quote.credits, locale)
  const key = QUOTE_HOVER_KEYS[quote.kind][effectiveUnit]
  const sentence = effectiveUnit === 'cny'
    ? t(key, { cny, value, vendor, date: BUILTIN_USD_TO_CNY_DATE, pair: builtinExchangeRatePair(locale), ...basis })
    : t(key, { usd, value, vendor, ...basis })
  return multiplierNote ? `${sentence} ${multiplierNote} ${asOf}` : `${sentence} ${asOf}`
}
