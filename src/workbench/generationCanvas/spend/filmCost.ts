// 照一条片子拍一条新的，一共要花多少：读原片 + 出参考图 + 拍几镜 + 重拍。
// 还没拍的看现在要发的那份报价；拍过的只认它自己那一笔（`spentOf`），卡上后来换了什么都不跟着变。
import { spentOf } from '../../../../electron/shared/contracts/vendorCharge'
import { isProductionRunRecord } from '../../../../electron/shared/productionShotPhase'
import type { PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind, isGenerationNodeKind } from '../model/generationNodeKinds'
import { resultIdentity } from '../model/nodeResultLifecycle'

/** 要软件画的参考图（他自己给的图没有提示词，不花钱）。 */
export function isPaintedReference(node: GenerationCanvasNode | undefined): node is GenerationCanvasNode {
  return Boolean(node?.prompt?.trim()) && isGenerationNodeKind(node!.kind) && getGenerationNodeExecutionKind(node!.kind) === 'image'
}

/** 这一条花了多少，记在出它的那一家头上；太老的结果没写是哪一家，才认卡上这一家。`charged` = 供应商回的真扣费。 */
export function takeCost(take: GenerationNodeResult, cardVendor: string): PricedItem & { charged: boolean } {
  const vendorKey = take.provenance?.provider ?? cardVendor
  const spent = spentOf(vendorKey, take)
  return { vendorKey, price: spent?.price ?? null, charged: spent?.actual ?? false }
}

/** 花钱出的一条。他自己传进来的没有任务号，也没有出处；制作流程以前落下的那几条也没写这两样，认它的编号。 */
const bought = (take: GenerationNodeResult): boolean =>
  Boolean(take.taskId || take.provenance) || isProductionRunRecord(take) || take.settledUsd !== undefined || take.settledCredits !== undefined

/**
 * 整条片子的几个节点，每一个现在这一版花了多少，和它从前拍的那几版。
 * 一次出几张、复制出来的卡，都是同一个任务号、同一笔钱：整条片子里只算一次。
 */
export function filmCosts(film: readonly Readonly<{ node: GenerationCanvasNode; card: PricedItem }>[]): { now: PricedItem[]; earlier: PricedItem[] }[] {
  // 结果上记着扣了多少，没记那一家叫什么；名字从卡上现在这份报价认（两家积分混着印时要写名）。
  const names = new Map(film.flatMap(({ card }): [string, string][] => card.price?.vendorName ? [[card.vendorKey, card.price.vendorName]] : []))
  const named = (item: PricedItem & { charged: boolean }): PricedItem & { charged: boolean } => {
    const vendorName = names.get(item.vendorKey)
    return item.price && vendorName ? { ...item, price: { ...item.price, vendorName } } : item
  }
  const counted = new Set<string>()
  const spends = (takes: readonly GenerationNodeResult[], cardVendor: string) => takes.flatMap((take): PricedItem[] => {
    const spend = take.taskId || resultIdentity(take)
    if (!bought(take) || counted.has(spend)) return []
    counted.add(spend)
    return [named(takeCost(take, cardVendor))]
  })
  const now = film.map(({ node, card }) => node.result ? spends([node.result], card.vendorKey) : [card])
  return film.map(({ node, card }, index) => ({ now: now[index]!, earlier: spends(node.history ?? [], card.vendorKey) }))
}
