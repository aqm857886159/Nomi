import { stableShotId, type PlanAnchor, type PlanShot, type StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { reportCanvasFeedback } from '../../../generationCanvas/components/canvasFeedback'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import {
  collectUngeneratedReferenceAncestors, hasSelectableCanvasScope, hasUsableResult, noRunSinceAsk, runAtAsk, scopeFactsOf, storyboardAnchorScopeItem,
  type RunAtAsk, type ScopeBusyReading,
} from '../../../generationCanvas/runner/generationScopeFacts'
import { priceCandidateOf } from '../../../generationCanvas/spend/useNodePricePreview'
import { nodeNamesInOrder } from '../../../generation/list/nodeFallbackName'
import { classifyGenerationScope } from '../../../../../electron/shared/agentCapabilities/generationShotScope'
import { stableProjectAgentJson } from '../../../../../electron/shared/legacyAgentJson'
import i18n from '../../../../i18n'
import { findShotFrameNode } from './storyboardNodeBinding'
import {
  afterReferenceWave, anchorNodeFor, anchorRowId, canvasState, existingRowBindings, includedGeneratedFrameIds, includedOpeningFrame,
  sameApprovedDrafts, shotFrameArgs, shotFrameDraft, shotRowId, switchedOffKeyframeEdges, withLinkedDrawn,
  type RowDraft, type StoryboardRowDraftContext,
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

function comparableJson(value: unknown): string {
  return stableProjectAgentJson(JSON.parse(JSON.stringify(value ?? null)))
}

function canvasNodeEditSnapshot(node: GenerationCanvasNode | null | undefined) {
  if (!node) return null
  return { id: node.id, kind: node.kind, prompt: node.prompt ?? '', references: node.references ?? null, meta: node.meta ?? {} }
}

/** 这一镜在画布上所有会被用户直接改动的绑定节点与入边指纹（用于区分用户改卡与外部默认/价目变动）。 */
export function shotCanvasFingerprint(ctx: StoryboardRowDraftContext, shot: PlanShot): string {
  const bound = existingRowBindings(ctx, shot)
  const { edges } = canvasState()
  const ids = new Set([bound.shotNode?.id, ...Object.values(bound.frameNodes).map(node => node.id)].filter((id): id is string => Boolean(id)))
  const incoming = edges
    .filter(edge => ids.has(edge.target))
    .map(({ id, source, target, mode, targetParamKey, order }) => ({ id, source, target, mode, targetParamKey, order }))
    .sort((a, b) => a.id.localeCompare(b.id))
  return comparableJson({
    shotNode: canvasNodeEditSnapshot(bound.shotNode),
    frameNodes: Object.fromEntries(Object.entries(bound.frameNodes).sort(([a], [b]) => a.localeCompare(b)).map(([frameId, node]) => [frameId, canvasNodeEditSnapshot(node)])),
    incoming,
  })
}

export function snapshotBatchCanvas(ctx: StoryboardRowDraftContext, rows: readonly Pick<StoryboardRowRuntime, 'shot'>[]): Map<string, string> {
  return new Map(rows.map(row => [stableShotId(row.shot), shotCanvasFingerprint(ctx, row.shot)] as const))
}

/** 点头后、发出前，用户是否亲自改过这一镜（方案行或画布绑定卡/入边）；仅外部默认模型/报价变化返回 false。 */
export function shotEditedByUser(
  ctx: StoryboardRowDraftContext,
  approvedCanvas: ReadonlyMap<string, string>,
  expectedPlan: StoryboardPlan,
  canvasBeforeRefresh: ReadonlyMap<string, string>,
  shot: PlanShot,
): boolean {
  const shotId = stableShotId(shot)
  const expectedShot = expectedPlan.shots.find(candidate => stableShotId(candidate) === shotId)
  const planTouched = !expectedShot
    || comparableJson({ aspectRatio: expectedPlan.aspectRatio, shot: expectedShot }) !== comparableJson({ aspectRatio: ctx.plan.aspectRatio, shot })
  const canvasTouched = approvedCanvas.has(shotId) && canvasBeforeRefresh.get(shotId) !== approvedCanvas.get(shotId)
  return planTouched || canvasTouched
}

/** 「先出首帧」批量中，被用户动过的一镜首帧草稿是否仍与点头那份完全一致。 */
export async function firstFrameMatchesApproved(
  ctx: StoryboardRowDraftContext,
  row: StoryboardRowRuntime,
  approvedDrafts: readonly RowDraft[],
  landedCards: ReadonlyArray<readonly [draft: RowDraft, node: GenerationCanvasNode]>,
  readEntries: Parameters<typeof shotFrameDraft>[4],
): Promise<boolean> {
  const opening = includedOpeningFrame(row)
  const existingOpening = opening ? findShotFrameNode(canvasState().nodes, ctx.designId, row.shot, opening.id) : null
  const frameDraft = opening && !hasUsableResult(existingOpening)
    ? await shotFrameArgs(ctx, row.shot, opening.id).then(args => shotFrameDraft(ctx, row.shot, opening.id, args, readEntries)).catch(() => null)
    : null
  return Boolean(frameDraft && sameApprovedDrafts(approvedDrafts, [frameDraft], landedCards))
}

/** 从画布节点 id 找回仍在当前方案里的被改过镜头（已删的镜不归「改过」，不误报）。 */
export function editedShotsForNodes(
  designId: string,
  plan: StoryboardPlan | undefined,
  keptRows: readonly Pick<StoryboardRowRuntime, 'shot'>[],
  nodeIds: readonly string[],
): PlanShot[] {
  if (!plan || !nodeIds.length) return []
  const byId = new Map(canvasState().nodes.map(node => [node.id, node]))
  const hitShotIds = new Set(nodeIds.flatMap(id => {
    const meta = byId.get(id)?.meta
    return meta?.storyboardDesignId === designId && typeof meta.shotId === 'string' ? [meta.shotId] : []
  }))
  return keptRows.flatMap(row => {
    const shotId = stableShotId(row.shot)
    if (!hitShotIds.has(shotId)) return []
    const current = plan.shots.find(candidate => stableShotId(candidate) === shotId)
    return current ? [current] : []
  })
}

/** 点头后被他改过而离开本批的镜头：回传给助手 leftOut，并在助手发起时给一句双语提示。 */
export function reportEditedLeftBatch(
  designId: string,
  editedLeftBatch: readonly PlanShot[],
  initiator: 'user' | 'agent',
  onLeftOut?: (shotIds: readonly string[]) => void,
): void {
  if (!editedLeftBatch.length) return
  onLeftOut?.(editedLeftBatch.map(stableShotId))
  if (initiator !== 'agent') return
  const sep = i18n.language?.startsWith('zh') ? '、' : ', '
  const shots = editedLeftBatch.map(shot => String(shot.index)).join(sep)
  reportCanvasFeedback(
    i18n.t('storyboardEditor.batch.editedLeftBatch', { shots, count: editedLeftBatch.length }),
    'info',
    { projectId: useGenerationCanvasStore.getState().projectId ?? '', identity: `storyboard-batch:edited-left:${designId}:${editedLeftBatch.map(stableShotId).join(',')}`, reason: 'shot-edited-left-batch' },
  )
}
