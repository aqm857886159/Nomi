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

export type ModelUsageRow = { modelKey: string; runs: number; credits: number | null }
/** 'today' starts at local midnight; 7 and 30 are rolling day windows. */
export type ModelUsagePeriod = 'today' | 7 | 30
export type ModelUsagePeriods = Record<ModelUsagePeriod, ModelUsageRow[]>
/** One model's public rate at the reference spec, from the same price owner as the send button: a priced quote, or unknown with its reason. */
export type ModelUnitPrice = {
  modelKey: string; label: string; kind: 'image' | 'video'
  /** null = this connection has no public price list (the row shows no rate and no reason). */
  preview: SnapshotPricePreview | null
}
