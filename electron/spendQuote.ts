import { randomUUID } from 'node:crypto'
import { readCatalog } from './catalog/catalogStore'
import { quoteFinalRequest } from './ai/onboarding/vendorPricePreview'
import { priceModelOf } from './ai/onboarding/vendorPriceRequest'
import { sumPricesByUnit } from './shared/contracts/vendorPriceTotals'
import type { PreparedSpendQuote, SpendQuoteInput, SpendQuoteLine } from './shared/contracts/spendQuote'

const quotes = new Map<string, { quote: PreparedSpendQuote; expiresAt: number }>()
const TTL = 30 * 60_000

/**
 * 令牌金额的报价：问价目主人 `quoteFinalRequest`（发送键、Agent 卡、批量条同一个函数），按这一次真要发的请求算。
 * 请求里的模型号换成执行时解出来的目录行（别名已解开）——报价和真发认同一行。
 */
export function quoteSpendLine(input: SpendQuoteInput): SpendQuoteLine {
  const request = { ...input.request, extras: { ...(input.request.extras ?? {}), modelKey: input.modelKey } }
  const payload = { vendorKey: input.vendorKey, request }
  const catalog = readCatalog()
  // 令牌按目录行认人（铸与扣两边比的是这一个模型号）：传进来的是别名也落到同一行，和执行时挑的那行一致。
  const modelKey = priceModelOf(payload, catalog)?.modelKey ?? input.modelKey
  return { vendorKey: input.vendorKey, modelKey, price: quoteFinalRequest(payload, catalog) }
}

export function prepareSpendQuote(inputs: SpendQuoteInput[]): PreparedSpendQuote {
  for (const [key, entry] of quotes) if (entry.expiresAt <= Date.now()) quotes.delete(key)
  const lines = inputs.map(quoteSpendLine)
  const quote = { quoteId: randomUUID(), lines, totals: sumPricesByUnit(lines) }
  quotes.set(quote.quoteId, { quote, expiresAt: Date.now() + TTL })
  return quote
}

/** A confirmed quote is consumable once, so it cannot mint multiple batch budgets. */
export function takeSpendQuote(quoteId: string): PreparedSpendQuote {
  const entry = quotes.get(quoteId)
  quotes.delete(quoteId)
  if (!entry || entry.expiresAt <= Date.now()) throw new Error('Spend quote expired; confirm a new quote')
  return entry.quote
}
