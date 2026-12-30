// 照一条片子拍一条新的，一共要花多少：读原片 + 出参考图 + 拍几镜 + 重拍。
// 每一笔都只有两个来源：供应商回的真扣费，或价目主人对同一份请求的报价；两样都没有就算估不出，不猜。
import type { VendorPricePreview, VendorPriceQuote } from '../../../../electron/shared/contracts/vendorPricePreview'
import type { PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind, isGenerationNodeKind } from '../model/generationNodeKinds'
import { resultIdentity } from '../model/nodeResultLifecycle'

/** 这一条真扣了多少，写成一份能和约价一起加的数；`price` 只借它的换算（几积分折一美元）。没有扣费记录 → null。 */
export function settledPrice(result: Pick<GenerationNodeResult, 'settledCredits' | 'settledUsd'>, price: VendorPricePreview | null): VendorPriceQuote | null {
  const own = { kind: 'estimate', origin: 'catalog', source: 'settled' } as const
  const { settledUsd, settledCredits } = result
  if (price && price.kind !== 'unknown' && price.kind !== 'local') {
    const paid = settledUsd !== undefined && price.usd ? settledUsd / price.usd : settledCredits !== undefined && price.credits ? settledCredits / price.credits : undefined
    if (paid !== undefined) {
      const vendorName = price.vendorName ? { vendorName: price.vendorName } : {}
      if (price.unit === 'usd') {
        return price.credits !== undefined
          ? { ...own, ...vendorName, unit: 'usd', usd: price.usd * paid, credits: price.credits * paid, creditsConversionAsOf: price.creditsConversionAsOf }
          : { ...own, ...vendorName, unit: 'usd', usd: price.usd * paid }
      }
      return price.usd !== undefined
        ? { ...own, ...vendorName, unit: 'credits', credits: price.credits * paid, usd: price.usd * paid, usdConversionAsOf: price.usdConversionAsOf }
        : { ...own, ...vendorName, unit: 'credits', credits: price.credits * paid }
    }
  }
  if (settledUsd !== undefined) return { ...own, unit: 'usd', usd: settledUsd }
  return settledCredits !== undefined ? { ...own, unit: 'credits', credits: settledCredits } : null
}

/** 要软件画的参考图（他自己给的图没有提示词，不花钱）。 */
export function isPaintedReference(node: GenerationCanvasNode | undefined): node is GenerationCanvasNode {
  return Boolean(node?.prompt?.trim()) && isGenerationNodeKind(node!.kind) && getGenerationNodeExecutionKind(node!.kind) === 'image'
}

/** 一个节点现在这一版花了多少（拍过的看真扣费，没拍的看报价），和它从前拍废的那几版。 */
export function nodeCost(node: GenerationCanvasNode, item: PricedItem): { now: PricedItem; earlier: PricedItem[] } {
  const current = node.result
  const paidFor = (result: GenerationNodeResult): PricedItem => ({ ...item, price: settledPrice(result, item.price) })
  const now = current ? paidFor(current) : item
  // 自己传进来的旧版不是花钱出的，不算。
  const earlier = (node.history ?? []).filter((entry) => (!current || resultIdentity(entry) !== resultIdentity(current))
    && (entry.provenance || entry.settledUsd !== undefined || entry.settledCredits !== undefined))
  return { now: now.price ? now : item, earlier: earlier.map(paidFor) }
}
