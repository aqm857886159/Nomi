import type { SnapshotPricePreview } from './vendorPricePreview'

export type ModelAccountBalance = {
  keySuffix: string
  accountCredits: number | null
  /** Account amount as reported, with no assumed credit conversion. */
  reportedBalance: number | null
  keyCredits: number | null
  unlimited: boolean
  accountStaleSince: number | null
  quotaStaleSince: number | null
  observedAt: number
}

export type ModelUsageRow = {
  modelKey: string
  runs: number
  /** 已知扣费之和；该模型所有笔都还没回数时为 null。 */
  credits: number | null
  /** 还没回数的笔数（缺省为 0）。 */
  unknownRuns?: number
  /** 失败但供应商真扣了费的笔数（缺省为 0）。 */
  failedChargedRuns?: number
}
/** 'today' starts at local midnight; 7 and 30 are rolling day windows. */
export type ModelUsagePeriod = 'today' | 7 | 30
export type ModelUsagePeriods = Record<ModelUsagePeriod, ModelUsageRow[]>
/** One model's public rate at the reference spec, from the same price owner as the send button: a priced quote, or unknown with its reason. */
export type ModelUnitPrice = {
  modelKey: string; label: string; kind: 'image' | 'video'
  /** null = this connection has no public price list (the row shows no rate and no reason). */
  preview: SnapshotPricePreview | null
}
