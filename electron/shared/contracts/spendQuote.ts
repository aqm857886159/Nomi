import type { TaskRequest } from '../../taskTypes'
import type { VendorPricePreview, VendorPriceRequest } from './vendorPricePreview'
import type { PriceTotals } from './vendorPriceTotals'

/** 继续拆：镜数只含还要读的画面，价格也含还要做的转写。引用绑定整批未答请求及各自的报价。 */
export type DeconstructionQuote = Readonly<{
  quoteId: string
  shotCount: number
  totals: PriceTotals
  /** 上次已发出却没收到回话。继续会重新发，价格已经把它们算进去了。 */
  uncertainShots?: number
  uncertainTranscription?: boolean
}>

/** 首拆按钮：还没切镜，只报得出读一镜、听一遍各多少钱（`transcribe: null` = 这次不转写）。引用和继续拆的是同一种。 */
export type DeconstructionEstimate = Readonly<{ quoteId: string; vision: SpendQuoteLine; transcribe: SpendQuoteLine | null }>

/**
 * 一次会真正发出去的付费调用：报价按它的请求算（价目主人 `quoteFinalRequest`，和发送键同一个函数）。
 * `modelKey` 是执行时解出来的目录行（别名已解开），报价与发之前那次核对都认它。
 */
export type SpendQuoteInput = {
  vendorKey: string
  modelKey: string
  request: TaskRequest
}

/** 带单位的报价（美元 / 某家点数）；`null` = 这条连接没价目、用户也没填价——是「估不出」，不是免费。 */
export type SpendQuoteLine = { vendorKey: string; modelKey: string; price: VendorPricePreview | null }

/** 画布确认卡的只读问价。草稿落地前没有节点号，一行可含多笔。 */
export type CanvasQuoteRow = { nodeId?: string; request: VendorPriceRequest | null; checkQuoteId?: string }
/** 只把主进程发的单笔引用带回提交口。引用不算同意，不能创建任务。 */
export type CanvasQuoteLine = SpendQuoteLine & { quoteId?: string }
