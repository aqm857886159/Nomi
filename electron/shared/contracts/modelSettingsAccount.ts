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
export type ModelChatUsage = {
  /** 这一时段内归属该供应商的对话句数（不含本机助手，不把自动整理额外算成句）。 */
  messages: number
  /** 有价部分的美元估价之和；没有任何有价项时为 null。 */
  estimatedUsd: number | null
  /** 按价目快照汇率折算后的积分数；该供应商无汇率或无有价项时为 null。 */
  estimatedCredits: number | null
  /** 展示单位：有汇率时用 credits，无汇率时用 usd。 */
  unit: 'credits' | 'usd'
  /** 含没价模型的句数（缺省为 0）。 */
  unknownMessages?: number
  /** 存在无法读取或读期间发生变动的对话文件，当前数只是下界（缺省为 false）。 */
  incomplete?: boolean
}
/** 单个项目按时间窗口汇总的聊天美元估价（跨 CJS/ESM 桥传递，单位尚未换算积分）。 */
export type ProjectChatUsageBucket = {
  messages: number
  estimatedUsd: number | null
  unknownMessages: number
  incomplete?: boolean
}
/** 'today' starts at local midnight; 7 and 30 are rolling day windows. */
export type ModelUsagePeriod = 'today' | 7 | 30
export type ProjectChatUsagePeriods = Record<ModelUsagePeriod, ProjectChatUsageBucket>
export type ModelChatUsagePeriods = Partial<Record<ModelUsagePeriod, ModelChatUsage>>
export type ModelUsagePeriods = Record<ModelUsagePeriod, ModelUsageRow[]> & {
  /** 兼容测试或同步源直接附带的聊天估价；生产桌面端经 `modelChatUsage` 异步补入。 */
  chat?: ModelChatUsagePeriods
}
/** One model's public rate at the reference spec, from the same price owner as the send button: a priced quote, or unknown with its reason. */
export type ModelUnitPrice = {
  modelKey: string; label: string; kind: 'image' | 'video'
  /** null = this connection has no public price list (the row shows no rate and no reason). */
  preview: SnapshotPricePreview | null
}
