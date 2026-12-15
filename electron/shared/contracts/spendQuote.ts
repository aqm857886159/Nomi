import type { TaskRequest } from '../../taskTypes'
import type { VendorPricePreview } from './vendorPricePreview'
import type { PriceTotals } from './vendorPriceTotals'

/**
 * 一次会真正发出去的付费调用：报价按它的请求算（价目主人 `quoteFinalRequest`，和发送键同一个函数）。
 * `modelKey` 是执行时解出来的目录行（别名已解开），报价与令牌核对都认它。
 */
export type SpendQuoteInput = {
  vendorKey: string
  modelKey: string
  request: TaskRequest
}

/** 带单位的报价（美元 / 某家点数）；`null` = 这条连接没价目、用户也没填价——是「估不出」，不是免费。 */
export type SpendQuoteLine = { vendorKey: string; modelKey: string; price: VendorPricePreview | null }
/** 一批的合计只按单位分桶（`sumPricesByUnit`），没有跨单位的总数。 */
export type SpendQuote = { lines: SpendQuoteLine[]; totals: PriceTotals }
export type PreparedSpendQuote = SpendQuote & { quoteId: string }
