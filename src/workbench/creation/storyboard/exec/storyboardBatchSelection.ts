import type { PlanAnchor } from '../../../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import {
  collectUngeneratedReferenceAncestors, hasSelectableCanvasScope, hasUsableResult, noRunSinceAsk, runAtAsk, scopeFactsOf, storyboardAnchorScopeItem,
  type RunAtAsk, type ScopeBusyReading,
} from '../../../generationCanvas/runner/generationScopeFacts'
import { priceCandidateOf } from '../../../generationCanvas/spend/useNodePricePreview'
import { nodeNamesInOrder } from '../../../generation/list/nodeFallbackName'
import { classifyGenerationScope } from '../../../../../electron/shared/agentCapabilities/generationShotScope'
import {
  afterReferenceWave, anchorNodeFor, anchorRowId, canvasState, existingRowBindings, includedGeneratedFrameIds, includedOpeningFrame,
  shotRowId, switchedOffKeyframeEdges, withLinkedDrawn, type RowDraft, type StoryboardRowDraftContext,
} from './storyboardRowDrafts'
import type { StoryboardRowRuntime } from './storyboardRowStatus'

/**
 * 整批卡上列哪几行：镜头，和镜头之前要先出的。要先出的有两种：方案里这几镜真会带上的参考卡，和画布上真连进来、此刻还没图的卡。
 * 没有它们镜头发不出去，所以报价之前就一起列出来、先出，镜头按「它们出好了」算——画布单张和整组早就这样（#277）。
 * 分镜这头以前只认提到名字的那种：连线接进来的那张没人先出，卡上写「价未知」，点了确认又一镜都发不出去。
 */
export type StoryboardBatchSelection = Readonly<{
  rows: readonly StoryboardRowRuntime[]
  anchors: readonly PlanAnchor[]
  /** 不归这份方案的画布卡：没有参考卡那份描述可写回，按画布上那张现在的样子出。 */
  linked: readonly GenerationCanvasNode[]
}>
type ShotRow = Pick<StoryboardRowRuntime, 'shot' | 'mode'>

export const linkedRowId = (nodeId: string): string => `card:${nodeId}`

const cardsOfShot = (ctx: StoryboardRowDraftContext, { shot }: ShotRow): string[] => {
  const { shotNode, frameNodes } = existingRowBindings(ctx, shot)
  return [shotNode, ...Object.values(frameNodes)].flatMap((node) => (node ? [node.id] : []))
}

/** 这一镜的卡（和它自己待出的画面）往上连着、还没图的卡。本镜自己的画面不算：它们跟着镜头报。 */
export function cardsLinkedAbove(ctx: StoryboardRowDraftContext, row: ShotRow, firstFramesOnly = false): string[] {
  const graph = canvasState()
  const { shotNode, frameNodes } = existingRowBindings(ctx, row.shot)
  const frameIds = firstFramesOnly ? [includedOpeningFrame(row)?.id ?? ''] : includedGeneratedFrameIds(row.shot, row.mode)
  const waiting = [...(firstFramesOnly ? [] : [shotNode]), ...frameIds.map((id) => frameNodes[id]).filter((node) => !hasUsableResult(node))]
  const switchedOff = new Set(switchedOffKeyframeEdges(ctx, row.shot, graph, row.mode))
  const linked = { ...graph, edges: graph.edges.filter((edge) => !switchedOff.has(edge.id)) }
  const own = new Set(cardsOfShot(ctx, row))
  return waiting.flatMap((node) => (node ? collectUngeneratedReferenceAncestors(node.id, linked) : [])).filter((id) => !own.has(id))
}

/** 这几镜之前要先有的，不管此刻能不能出。参考卡自己上面还缺的也算。 */
export async function cardsBeforeShots(ctx: StoryboardRowDraftContext, rows: readonly ShotRow[], firstFramesOnly = false, wave = afterReferenceWave(ctx)): Promise<Pick<StoryboardBatchSelection, 'anchors' | 'linked'>> {
  const { cardsFor } = await wave
  const graph = canvasState()
  const nodeOf = new Map(ctx.plan.anchors.map((anchor) => [anchor.id, anchorNodeFor(ctx, graph.nodes, anchor)?.id]))
  const mentioned = new Set(cardsFor(rows.map((row) => row.shot)).map((anchor) => anchor.id))
  const above = new Set([
    ...rows.flatMap((row) => cardsLinkedAbove(ctx, row, firstFramesOnly)),
    ...[...mentioned].flatMap((id) => collectUngeneratedReferenceAncestors(nodeOf.get(id) ?? '', graph)),
  ])
  const listed = new Set([...nodeOf.values(), ...rows.flatMap((row) => cardsOfShot(ctx, row))])
  return {
    anchors: ctx.plan.anchors.filter(({ id }) => mentioned.has(id) || above.has(nodeOf.get(id) ?? '')),
    linked: graph.nodes.filter((node) => above.has(node.id) && !listed.has(node.id)),
  }
}

/** 其中此刻真能先出的才上卡（在出的、被别处占着的、待取回的都不进——待取回的已经付过钱）。 */
export async function storyboardBatchSelection(ctx: StoryboardRowDraftContext, rows: readonly StoryboardRowRuntime[], reading: ScopeBusyReading, firstFramesOnly = false): Promise<StoryboardBatchSelection> {
  const { anchors, linked } = await cardsBeforeShots(ctx, rows, firstFramesOnly)
  const { nodes } = canvasState()
  const ready = new Set(classifyGenerationScope('anchor-wave', [
    ...anchors.map((anchor) => storyboardAnchorScopeItem(anchorRowId(anchor), anchorNodeFor(ctx, nodes, anchor), reading)),
    ...scopeFactsOf({ nodes: linked, edges: [] }, reading).items,
  ]).flatMap((row) => (row.state === 'checked' ? [row.id] : [])))
  return { rows, anchors: anchors.filter((anchor) => ready.has(anchorRowId(anchor))), linked: linked.filter((node) => ready.has(node.id)) }
}

/** 连着的卡各自要发的那一份，按行号取；它自己上面还没图的，也按「出好了」算。 */
export function linkedCardDrafts(linked: readonly GenerationCanvasNode[]): Map<string, readonly RowDraft[]> {
  return new Map(linked.map((node) => {
    const rowId = linkedRowId(node.id)
    const graph = withLinkedDrawn(canvasState(), node.id)
    return [rowId, [{ node, graph, price: priceCandidateOf(node, graph, { rowId }) }]]
  }))
}

/** 卡上每一行叫什么、要先有哪几行（那一行没勾、或根本不在卡上 → 这一行灰着，写明缺哪张）。镜头的名字由卡自己写。 */
export async function storyboardBatchNeeds(ctx: StoryboardRowDraftContext, selection: StoryboardBatchSelection, firstFramesOnly = false) {
  type Card = Readonly<{ rowId: string; name: string }>
  const wave = afterReferenceWave(ctx)
  await wave
  const graph = canvasState()
  const names = nodeNamesInOrder(graph.nodes)
  const cards = new Map<string, Card>(graph.nodes.map((node, index) => [node.id, { rowId: linkedRowId(node.id), name: names[index] ?? node.id }]))
  const anchorCard = (anchor: PlanAnchor): Card => ({ rowId: anchorRowId(anchor), name: anchor.name.trim() || anchor.id })
  for (const row of selection.rows) for (const id of cardsOfShot(ctx, row)) cards.set(id, { rowId: shotRowId(row.shot), name: cards.get(id)?.name ?? id })
  const nodeOf = (anchor: PlanAnchor) => anchorNodeFor(ctx, graph.nodes, anchor)?.id ?? ''
  for (const anchor of ctx.plan.anchors) if (cards.has(nodeOf(anchor))) cards.set(nodeOf(anchor), anchorCard(anchor))
  const cardsOf = (ids: readonly string[]): Card[] => ids.flatMap((id) => cards.get(id) ?? [])
  const above = (id: string): Card[] => cardsOf(collectUngeneratedReferenceAncestors(id, graph))
  return {
    first: [
      ...selection.anchors.map((anchor) => ({ ...anchorCard(anchor), needs: above(nodeOf(anchor)) })),
      ...selection.linked.map((node) => ({ ...cards.get(node.id)!, needs: above(node.id) })),
    ],
    needsOf: async (row: ShotRow): Promise<Card[]> => [
      ...(await cardsBeforeShots(ctx, [row], firstFramesOnly, wave)).anchors.map(anchorCard),
      ...cardsOf(cardsLinkedAbove(ctx, row, firstFramesOnly)),
    ],
  }
}

/** Confirmation owns existing runs only; another action taking either node owns the whole shot. */
export function storyboardNodeRunUnclaimed(node: GenerationCanvasNode | null | undefined, before: RunAtAsk | undefined): boolean {
  if (before === undefined) return false
  // 卡开着时开始生成 / 变可找回 / 被定了妆的，确认后不发——由共用主人按此刻的事实再判一次（shot-row 意图：灰行 = 不归这次确认）。
  if (node && !hasSelectableCanvasScope('shot-row', [node.id], [node])) return false
  return noRunSinceAsk(node, before)
}

export type LandedAnchor = { nodeId: string; draft: RowDraft | undefined }

/** 他点过头的连着的卡里，还没图、也没被别处拿去出的那几张。 */
export function linkedStillFree({ linked, drafts }: Pick<StoryboardBatchSelection, 'linked'> & { drafts: ReadonlyMap<string, readonly RowDraft[]> }): LandedAnchor[] {
  const now = new Map(canvasState().nodes.map(node => [node.id, node]))
  return linked.filter(card => !hasUsableResult(now.get(card.id)) && storyboardNodeRunUnclaimed(now.get(card.id), runAtAsk(card)))
    .map(card => ({ nodeId: card.id, draft: drafts.get(linkedRowId(card.id))?.[0] }))
}
