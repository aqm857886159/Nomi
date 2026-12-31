// 照一条片子拍一条新的，一共要花多少：读原片 + 出参考图 + 拍几镜 + 重拍。
// 每一笔都只有两个来源：供应商回的真扣费，或价目主人对同一份请求的报价；两样都没有就算估不出，不猜。
import type { VendorPricePreview, VendorPriceQuote } from '../../../../electron/shared/contracts/vendorPricePreview'
import type { PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { GenerationCanvasNode, GenerationNodeResult, GenerationProvenance } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind, isGenerationNodeKind } from '../model/generationNodeKinds'
import { resultIdentity } from '../model/nodeResultLifecycle'

/** 这一条真扣了多少，写成一份能和约价一起加的数；`price` 只借它的换算（几积分折一美元）。没有扣费记录 → null。 */
function settledPrice(result: Pick<GenerationNodeResult, 'settledCredits' | 'settledUsd'>, price: VendorPricePreview | null): VendorPriceQuote | null {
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

/** 一笔生成可能出好几张。按结果号认回当时的运行，只用那一笔的报价和换算；旧版也可能只在来历里记过金额。 */
export function takeCost(node: Pick<GenerationCanvasNode, 'runs'>, result: GenerationNodeResult) {
  const id = resultIdentity(result)
  const run = node.runs?.find((entry) => entry.resultId === id || entry.resultIds?.includes(id))
    // 旧版只记首张的结果号，其余几张仍然能靠同一次任务认回。
    ?? (result.taskId ? node.runs?.find((entry) => !entry.resultIds && entry.taskId === result.taskId
      && (!entry.attempt || !result.provenance?.provider || entry.attempt.vendorKey === result.provenance.provider)) : undefined)
  const approved = run?.approvedPrice
  const vendorKey = approved?.vendorKey ?? run?.attempt?.vendorKey ?? result.provenance?.provider ?? ''
  const cost = result.provenance?.cost
  const actual = cost?.unit === 'actual' ? cost : undefined
  const settled = settledPrice({
    settledUsd: result.settledUsd ?? run?.settledUsd ?? (actual?.currency === 'usd' ? actual.amount : undefined),
    settledCredits: result.settledCredits ?? run?.settledCredits ?? (actual?.currency === 'credits' ? actual.amount : undefined),
  }, approved?.price ?? null)
  const price = settled ?? approved?.price ?? (cost?.unit === 'estimate' ? recordedEstimate(cost) : null)
  return {
    item: { vendorKey, price },
    settled: Boolean(settled),
    generated: Boolean(run || result.provenance || result.taskId || settled),
    charge: run ?? result.taskId ?? id,
  }
}

function recordedEstimate(cost: NonNullable<GenerationProvenance['cost']>): VendorPriceQuote | null {
  const estimate = { kind: 'estimate', origin: 'catalog', source: 'provenance' } as const
  if (cost.currency === 'usd') return { ...estimate, unit: 'usd', usd: cost.amount }
  return cost.currency === 'credits' ? { ...estimate, unit: 'credits', credits: cost.amount } : null
}

/** 只有还没拍的镜头用当前报价。旧条里的自带素材不计，同一笔的多份产物只算一次。 */
export function nodeCost(node: GenerationCanvasNode, planned?: PricedItem): { now: PricedItem; earlier: PricedItem[] } {
  const current = node.result && takeCost(node, node.result)
  const counted = new Set(current ? [current.charge] : [])
  const earlier: PricedItem[] = []
  for (const entry of node.history ?? []) {
    const take = takeCost(node, entry)
    if (!take.generated || counted.has(take.charge)) continue
    counted.add(take.charge)
    earlier.push(take.item)
  }
  return { now: current?.item ?? planned ?? { vendorKey: '', price: null }, earlier }
}
