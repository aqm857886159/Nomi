import { publicEstimateCny, publicEstimateUsd } from '../../generationCanvas/spend/sendCostFormat'
import type { SendCostUnit } from '../../generationCanvas/spend/sendCostUnitStore'

/** 对话的已知费用是美元估值，没有供应商积分换算依据。未选现金币种时默认人民币。 */
export function formatV4Cost(usd: number, locale: string, unit: SendCostUnit): string {
  const format = unit === 'usd' ? publicEstimateUsd : publicEstimateCny
  return format({ unit: 'usd', usd }, locale)
}

/** One compact scale for both context-window and cumulative-token figures. */
export function formatV4Tokens(value: number): string {
  const divisor = value >= 1_000_000 ? 1_000_000 : value >= 1_000 ? 1_000 : 1
  const suffix = divisor === 1_000_000 ? 'M' : divisor === 1_000 ? 'K' : ''
  return `${Number((value / divisor).toFixed(1))}${suffix}`
}
