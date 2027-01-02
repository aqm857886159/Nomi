import i18n from '../../../../i18n'
import type { AgentPricedOverview, AgentPricedStoryboard } from '../../../../../electron/shared/agentCapabilities/canvasReadCompact'
import { modelHandleOf } from '../../../../../electron/shared/agentCapabilities/modelHandle'
import type { VendorPriceRequest } from '../../../../../electron/shared/contracts/vendorPricePreview'
import type { SavedStoryboardRows } from '../../../../../electron/shared/storyboard/storyboardSubjectAdapter'
import { isUntouchedStarterPlan, stableShotId } from '../../../generationCanvas/agent/storyboardPlan'
import { effectiveShotAspect } from '../../../../../electron/shared/storyboard/storyboardShotScope'
import { isVisualAnchor } from '../../../generationCanvas/agent/storyboardPromptCompiler'
import { priceOrUnknown, priceTotalsForDisplay, priceTotalsText, sendCostUnknownPill } from '../../../generationCanvas/spend/sendCostFormat'
import { getSendCostUnit } from '../../../generationCanvas/spend/sendCostUnitStore'
import { priceCandidateOf, readPricePreviewOnce } from '../../../generationCanvas/spend/useNodePricePreview'
import { printedSendCost } from '../../../generationCanvas/spend/useSendCost'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../../workbenchStore'
import { deriveStoryboardBatch } from './storyboardRowStatus'
import { linkedCardDrafts, storyboardBatchSelection } from './storyboardBatchSelection'
import { cardPriceKey, readStoryboardRowPrices, shotPriceKey, storyboardRowCost, storyboardRowRequests } from './storyboardRowPrices'
import { fieldsOf } from '../../../../../electron/shared/agentCapabilities/seenWrite'
import { currentShotRows, storyboardBatchDrafts, storyboardBatchPrice, withLinkedDrawn } from './storyboardRowDrafts'
import { findUniqueShotNode, shotOfNode } from './storyboardNodeBinding'

/**
 * 助手写完一步读到的回执：这几行每一行「生成」钮上印的那个约价，一个字不差（同一份请求、同一个印法、同一个单位）。
 * 估不出的照钮上写「价未知」；不走公开价的那家钮上不印，回执里也就没有这一格。方案已经存好了，读价的任何一步坏了都只是少这一格。
 */
export async function withStoryboardRowCosts<T extends object>(data: Record<string, unknown>, reply: T): Promise<T> {
  const { savedRows } = reply as { savedRows?: SavedStoryboardRows }
  if (!savedRows?.length) return reply
  const { documentId, designId } = data as { documentId: string; designId: string }
  const plan = useWorkbenchStore.getState().storyboardDesignsByDocumentId[documentId]?.find((design) => design.id === designId)?.plan
  if (!plan) return reply
  const ctx = { documentId, designId, plan }
  const written = new Set(savedRows.map((row) => row.shotId))
  const shots = await currentShotRows(ctx, plan.shots.filter((shot) => written.has(stableShotId(shot)))).catch((): Awaited<ReturnType<typeof currentShotRows>> => [])
  const cards = plan.anchors.filter((anchor) => isVisualAnchor(anchor) && written.has(anchor.id))
  const t = i18n.t.bind(i18n)
  const { prices } = await readStoryboardRowPrices(await storyboardRowRequests(ctx, { shots, cards }))
  const keys = new Map([...shots.map(({ shot }) => [stableShotId(shot), shotPriceKey(shot)] as const), ...cards.map((card) => [card.id, cardPriceKey(card)] as const)])
  return { ...reply, savedRows: savedRows.map((row) => {
    const cost = storyboardRowCost(prices.get(keys.get(row.shotId) ?? '') ?? [], t, i18n.language, getSendCostUnit())?.text
    return cost ? { ...row, cost } : row
  }) }
}

/**
 * 这份分镜里还差的一次拍完约多少：要先出的参考卡 + 还没拍的镜头，和整批确认卡同一份选法、同一份草稿。
 * 「直接生成」档下没有那张确认卡，这个数印在下一步那颗钮上。镜头还没放上画布也问得出。
 */
export async function readStoryboardRestCost(designId: string): Promise<string> {
  const t = i18n.t.bind(i18n)
  const design = Object.values(useWorkbenchStore.getState().storyboardDesignsByDocumentId).flat().find((item) => item.id === designId)
  if (!design) return sendCostUnknownPill(t)
  const ctx = { documentId: design.documentId, designId, plan: design.plan }
  const { runnable } = deriveStoryboardBatch(await currentShotRows(ctx, design.plan.shots))
  const selection = await storyboardBatchSelection(ctx, runnable, { occupied: new Set() })
  const drafts = new Map([...linkedCardDrafts(selection.linked), ...await storyboardBatchDrafts(ctx, selection)])
  const items = await Promise.all(storyboardBatchPrice(drafts).map(async ({ request }) => (
    { vendorKey: request?.vendorKey ?? '', price: request ? await readPricePreviewOnce(request) : null }
  )))
  return priceOrUnknown(priceTotalsText(priceTotalsForDisplay(items), i18n.language, getSendCostUnit(), t), t) ?? ''
}

/**
 * `look_at_canvas` 读当前项目分镜与画布节点的实时约价：和分镜行「生成」钮、画布发送键走同一个请求造法、
 * 同一个价目主人、同一个印法与单位。问「这三镜要花多少钱」时助手直接读它，不靠猜测、不靠旧回执。
 */
export async function readAgentPricedOverview(input: { documentId?: string } = {}): Promise<AgentPricedOverview> {
  const t = i18n.t.bind(i18n)
  const language = i18n.language
  const unit = getSendCostUnit()

  const wb = useWorkbenchStore.getState()
  const rawDesigns = input.documentId && wb.storyboardDesignsByDocumentId[input.documentId]
    ? wb.storyboardDesignsByDocumentId[input.documentId]
    : wb.activeDocumentId && wb.storyboardDesignsByDocumentId[wb.activeDocumentId]
      ? wb.storyboardDesignsByDocumentId[wb.activeDocumentId]
      : Object.values(wb.storyboardDesignsByDocumentId).flat()
  const designs = rawDesigns.filter((design) => !isUntouchedStarterPlan(design.plan))

  const storyboards: AgentPricedStoryboard[] = await Promise.all(designs.map(async (design) => {
    const ctx = { documentId: design.documentId, designId: design.id, plan: design.plan }
    const shots = await currentShotRows(ctx, design.plan.shots)
      .catch(() => design.plan.shots.map((shot) => ({ shot, mode: null })))
    const cards = design.plan.anchors.filter((anchor) => isVisualAnchor(anchor))
    const requests = await storyboardRowRequests(ctx, { shots, cards })
    const { prices } = await readStoryboardRowPrices(requests)

    const allShotItems = design.plan.shots.flatMap((shot) => prices.get(shotPriceKey(shot)) ?? [])
    const totals = allShotItems.length > 0 ? priceTotalsText(priceTotalsForDisplay(allShotItems), language, unit, t) : null
    const totalCost = totals ? (priceOrUnknown(totals, t) ?? undefined) : undefined

    return {
      designId: design.id,
      documentId: design.documentId,
      title: design.title || design.plan.title,
      ...(design.plan.aspectRatio ? { aspectRatio: design.plan.aspectRatio } : {}),
      anchors: design.plan.anchors.map((anchor) => {
        const cost = isVisualAnchor(anchor)
          ? storyboardRowCost(prices.get(cardPriceKey(anchor)) ?? [], t, language, unit)?.text
          : undefined
        return { id: anchor.id, kind: anchor.kind, name: anchor.name, ...(cost ? { cost } : {}) }
      }),
      shots: design.plan.shots.map((shot) => {
        const cost = storyboardRowCost(prices.get(shotPriceKey(shot)) ?? [], t, language, unit)?.text
        const model = shot.modelKey && shot.modelVendor
          ? modelHandleOf({ vendor: shot.modelVendor, modelId: shot.modelKey })
          : shot.modelKey
        const aspect = effectiveShotAspect(design.plan, shot)
        return {
          index: shot.index,
          shotId: stableShotId(shot),
          ...(shot.title ? { title: shot.title } : {}),
          prompt: shot.prompt,
          ...(shot.durationSec > 0 ? { durationSec: shot.durationSec } : {}),
          ...(aspect ? { aspect } : {}),
          ...(model ? { model } : {}),
          ...(cost ? { cost } : {}),
          stored: { 'params.aspect_ratio': fieldsOf(shot)['params.aspect_ratio'], modelKey: shot.modelKey, modelVendor: shot.modelVendor },
        }
      }),
      ...(totalCost ? { totalCost } : {}),
      ...(totals && totals.unknownCount > 0 ? { unknownCount: totals.unknownCount, ...(totals.amount === null ? { allUnknown: true } : {}) } : {}),
    }
  }))

  const { nodes, edges } = useGenerationCanvasStore.getState()
  const graph = { nodes, edges }
  const nodeRequests = new Map<string, VendorPriceRequest>()
  const uniqueRequests = new Map<string, VendorPriceRequest>()
  for (const node of nodes) {
    // 连着的卡还没图：按「它们出好了」报，和随后问价卡上的是同一个数。
    const request = priceCandidateOf(node, withLinkedDrawn(graph, node.id)).request
    if (!request) continue
    nodeRequests.set(node.id, request)
    uniqueRequests.set(JSON.stringify(request), request)
  }
  const canvasCosts: Record<string, string> = {}
  if (uniqueRequests.size > 0) {
    const quotes = new Map(await Promise.all(
      [...uniqueRequests].map(async ([key, request]) => [key, await readPricePreviewOnce(request)] as const),
    ))
    for (const [nodeId, request] of nodeRequests) {
      const quote = quotes.get(JSON.stringify(request)) ?? null
      const text = printedSendCost({ vendorKey: request.vendorKey, quote, pending: false }, { idle: true }, t, language, unit)?.text
      if (text) canvasCosts[nodeId] = text
    }
  }

  const allDesigns = Object.values(wb.storyboardDesignsByDocumentId).flat()
  const canvasShots = Object.fromEntries(nodes.flatMap((node) => {
    const bound = shotOfNode(node, allDesigns)
    if (!bound || findUniqueShotNode(nodes, bound.design.id, bound.shot)?.id !== node.id) return []
    const { design, shot } = bound
    return [[node.id, { documentId: design.documentId, designId: design.id, shotId: stableShotId(shot), rowPrompt: shot.prompt }] as const]
  }))

  return {
    storyboards,
    canvasShots,
    ...(Object.keys(canvasCosts).length > 0 ? { canvasCosts } : {}),
  }
}
