import { resolveStoryboardImageDefault } from '../../../generationCanvas/agent/availableModels'
import { canvasOpenRuns } from '../../../api/taskApi'
import { isProjectExecutionContextCurrent, withProjectAction, type ProjectExecutionContext } from '../../../project/projectCanvasReadSurface'
import { reportCanvasFeedback } from '../../../generationCanvas/components/canvasFeedback'
import { groupGenerateRows } from '../../../generationCanvas/components/groupGenerate'
import type { StoryboardActionGuard } from './storyboardActionGuard'
import { requireLandedFrameId } from './storyboardNodeBinding'
import { autoReferenceFromCanvas, autoReferencedMode } from './storyboardAutoReference'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { withCanvasGestureContext, type CanvasGestureContext } from '../../../generationCanvas/events/canvasGestureContext'
import { pushUndoSnapshot, getUndoJournalGeneration } from '../../../generationCanvas/events/canvasPatchHistory'
import { projectAnchorNode, projectFrameForGeneration, projectShotNode } from './storyboardProjection'
import type { GenerationRunOutcome } from '../../../generationCanvas/runner/generationRunOutcome'
import type { IgnoredAnchor } from '../../../generationCanvas/agent/storyboardAnchorPolicy'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import type { ArchetypeMode } from '../../../../../electron/shared/modelArchetypes/types'
import type { PlanAnchor, PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { hasOpeningGeneratedFrame, openingGeneratedFrame, openingGeneratedFramePlan } from '../../../../../electron/shared/storyboard/shotFrames'
import { anchorCarriesOwnMaterial, isVisualAnchor, type CompileShotOutboundPart } from '../../../generationCanvas/agent/storyboardPromptCompiler'
import { shotFrameClientId, stableShotId, type PlanCreateNodesArgs } from '../../../generationCanvas/agent/storyboardPlan'
import { buildStoryboardBatchPlanRows, collectPendingFrameRuns, materializeOpeningFrameOnly, rowsNeedingOpeningFrame } from './storyboardFrameActions'
export { generateShotFrame } from './storyboardFrameActions'
import { applyCanvasToolCall } from '../../../generationCanvas/agent/applyCanvasToolCall'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { collectUngeneratedReferenceAncestors, hasSelectableCanvasScope, hasUsableResult, noRunSinceAsk, planCanvasGenerationScope, runAtAsk, type RunAtAsk } from '../../../generationCanvas/runner/generationScopeFacts'
import { confirmAndRunNode, regenerateNodeInPlace, type GenerationApprovalGuards, type GenerationConfirmationGuards, type DeferredNodeMaterialization } from '../../../generationCanvas/runner/generationRunController'
import { batchPlacement } from '../../../generationCanvas/components/batchPlacement'
import { confirmAndRunPlan, countUnretrieved, reportOpenRunSkips } from '../../../generationCanvas/components/batchPlanPreview'
import i18n from '../../../../i18n'
import { toggleNodeBatchFrozen } from '../../../generationCanvas/fixation/freezeAnchor'
import {
  anchorCardArgs,
  anchorCardDraft,
  anchorNodeFor,
  anchorRowId,
  canvasState,
  currentShotRows,
  existingRowBindings,
  isStoryboardRowPlaced,
  lazyModelEntryIndex,
  liveModelEntryIndex,
  shotRowArgs,
  shotRowDrafts,
  shotRowId,
  shownNow,
  storyboardBatchDrafts,
  storyboardBatchPrice,
  switchedOffKeyframeEdges,
  type PreparedShotRow,
  type RowDraft,
} from './storyboardRowDrafts'
import { cardsBeforeShots, cardsLinkedAbove, linkedCardDrafts, linkedRowId, storyboardBatchSelection, type StoryboardBatchSelection } from './storyboardBatchSelection'
import type { StoryboardRowRuntime } from './storyboardRowStatus'
import { missingRequiredSlots } from '../shotRow/shotRowModel'
import { type CardPrices, confirmStoryboardPlanBatch, planRowTicked, settlePlanRows } from '../../../generationCanvas/spend/spendConfirm'
import type { PriceCandidate } from '../../../generationCanvas/spend/useNodePricePreview'

/**
 * 分镜表的**执行动作层**（v5 B）：行内/批量生成 = 按需 materialize（没建过的节点此刻建）+
 * 既有 canvas runner 通路（confirmAndRunNode / regenerateNodeInPlace /
 * confirmAndRunPlan）。**只有这一条执行通路**：spendConfirm、批量卡开的出价、失败即停、队列刹车、
 * undo journal 全部沿用，不另起循环（check:batch-machines 钉死 runGenerationNode 不外扩）。
 *
 * 运行前通过 projectShotNode 投影方案；节点明确覆写的字段保留画布值。
 * 方案是内容正本，行内采纳/丢弃控制字段归属，生成不静默夺回覆写字段。
 */

/**
 * 付费来源二选一、没有缺省：带着这一次的手势（来源从 gesture.source 推），或没有手势时显式写 initiator。
 * 两样都没有 = 编译不过——缺省成「用户」就是 fail-open（R17）。
 */
export type RowActionContext = GenerationApprovalGuards & {
  documentId: string
  designId: string
  plan: StoryboardPlan
  actionGuard?: StoryboardActionGuard
  /** A host-addressed card must still be the same version after the asynchronous consent call. */
  targetCurrent?: (shotId: string) => boolean
  /** 整批卡弹出前、他点头后各问一次：卡上报的还是此刻的内容。 */
  assertQuoted?: () => Promise<void>
} & (
  | { gesture: CanvasGestureContext; initiator?: never }
  | { gesture?: undefined; initiator: GenerationConfirmationGuards['initiator'] }
)

function storyboardBatchGuards(ctx: RowActionContext) {
  return { ...confirmationGuards(ctx), placement: batchPlacement({ kind: 'storyboard', documentId: ctx.documentId, designId: ctx.designId }) }
}

function confirmationGuards(ctx: RowActionContext): GenerationConfirmationGuards {
  // 来源跟着这一次的手势走：Agent 替他点的（presentStoryboard 的 gesture.source='agent'）必须弹付费确认，
  // 用户自己在分镜表上点的单个生成与画布 ↑ 同一条判据（spendConfirmationRequirement）。
  // 'runtime'（系统自己续跑）同样不是人按的这一下，按 Agent 口径问。
  const initiator = ctx.gesture ? (ctx.gesture.source === 'user' ? 'user' as const : 'agent' as const) : ctx.initiator
  return ctx.assertCurrent ? { assertCurrent: ctx.assertCurrent, assertAuthorCurrent: ctx.assertAuthorCurrent, initiator } : { initiator }
}

type CreateNodesResult = { createdNodeIds?: string[]; clientIdToNodeId?: Record<string, string> }

async function applyCreate(args: PlanCreateNodesArgs, gesture?: CanvasGestureContext, assertCurrent?: () => Promise<void>): Promise<Record<string, string>> {
  await assertCurrent?.()
  if (gesture?.canWrite && !gesture.canWrite()) throw new Error('Canvas changed before storyboard landing')
  const result = (await applyCanvasToolCall('create_canvas_nodes', args, gesture, gesture?.canWrite, undefined, undefined, assertCurrent)) as CreateNodesResult
  return result?.clientIdToNodeId ?? {}
}

async function prepareShotRow(ctx: RowActionContext, shot: PlanShot, mode: ArchetypeMode | null): Promise<PreparedShotRow> {
  await ctx.assertCurrent?.()
  const prepared = await shotRowArgs(ctx, shot, mode)
  if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard materialization')
  return prepared
}

async function finishMaterializedShotRow(
  ctx: RowActionContext,
  prepared: PreparedShotRow,
  preserveExisting: boolean,
): Promise<{ shotNodeId: string; keyframeNodeId: string | null; frameNodeIds: Record<string, string>; ignoredAnchors: IgnoredAnchor[] }> {
  const { shot } = prepared
  const clientIdToNodeId = await applyCreate(prepared.args, ctx.gesture, ctx.assertCurrent)
  const shotNodeId = prepared.existing.shotNode?.id ?? clientIdToNodeId[stableShotId(shot)]
  if (!shotNodeId) throw new Error('materialize failed: shot node missing')
  const frameNodeIds: Record<string, string> = {}
  for (const frameId of prepared.includedFrameIds) {
    const id = prepared.existing.frameNodes[frameId]?.id ?? clientIdToNodeId[shotFrameClientId(shot, frameId)]
    frameNodeIds[frameId] = requireLandedFrameId(canvasState().nodes, ctx.designId, shot, frameId, id)
  }
  const openingId = openingGeneratedFrame(shot)?.id
  const keyframeNodeId = (openingId ? frameNodeIds[openingId] : undefined)
    ?? prepared.existing.keyframeNode?.id
    ?? null
  const edgeFrameIds = new Set(Object.keys(frameNodeIds))
  const created = canvasState().nodes.find((node) => node.id === shotNodeId)
  if (created && (!preserveExisting || !prepared.existing.shotNode)) {
    await syncShotNodeWithRow(ctx, shot, created, 'shot', prepared.mode, edgeFrameIds.size > 0 ? edgeFrameIds : undefined)
  }
  for (const frameId of prepared.includedFrameIds) {
    const existingFrame = prepared.existing.frameNodes[frameId]
    if (existingFrame && !preserveExisting && !hasUsableResult(existingFrame)) {
      await writeBackToNode(ctx, existingFrame.id, (current, entries) =>
        projectFrameForGeneration(ctx.plan, shot, current, { kind: 'frame', frameId }, entries, prepared.imageDefaults))
    }
  }
  return { shotNodeId, keyframeNodeId, frameNodeIds, ignoredAnchors: prepared.ignoredAnchors }
}

// ── 行编辑写回节点（跑之前的唯一收口）──

function isCanvasNodeActivelyGenerating(node: GenerationCanvasNode): boolean {
  return node.status === 'queued' || node.status === 'running'
    || useGenerationQueueStore.getState().entries.some(entry => entry.nodeId === node.id && (entry.state === 'queued' || entry.state === 'running'))
}

type NodeProjection = (current: GenerationCanvasNode, entries: Awaited<ReturnType<typeof liveModelEntryIndex>>) => Partial<GenerationCanvasNode>

/** 把分镜表上的编辑写回一张已有的节点（镜头、首帧、参考卡同一口）；正在生成的不动。 */
async function writeBackToNode(ctx: RowActionContext, nodeId: string, project: NodeProjection, edgesToDrop: () => readonly string[] = () => []): Promise<void> {
  const entries = await liveModelEntryIndex()
  if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard update')
  await ctx.assertCurrent?.()
  const current = useGenerationCanvasStore.getState().nodes.find(candidate => candidate.id === nodeId)
  if (!current || isCanvasNodeActivelyGenerating(current)) return
  const patch = project(current, entries)
  const write = () => {
    const store = useGenerationCanvasStore.getState()
    store.updateNode(nodeId, patch, { origin: 'storyboard-projection' })
    edgesToDrop().forEach((edgeId) => store.disconnectEdge(edgeId))
  }
  if (ctx.gesture) withCanvasGestureContext(ctx.gesture, write)
  else write()
}

function syncShotNodeWithRow(
  ctx: RowActionContext,
  shot: PlanShot,
  node: GenerationCanvasNode,
  part: CompileShotOutboundPart,
  mode?: ArchetypeMode | null,
  edgeFrameIds?: ReadonlySet<string>,
): Promise<void> {
  return writeBackToNode(
    ctx,
    node.id,
    (current, entries) => projectShotNode(ctx.plan, shot, current, part, entries, mode, edgeFrameIds ? { edgeFrameIds } : undefined),
    () => (part === 'shot' ? switchedOffKeyframeEdges(ctx, shot, canvasState(), mode) : []),
  )
}

/** 参考卡的编辑（描述 / 静动特征 / **模型与参数**）写回它那张节点：单张生成、重生成、整批生成同一口。 */
function syncAnchorNodeWithCard(ctx: RowActionContext, anchor: PlanAnchor, node: GenerationCanvasNode): Promise<void> {
  return writeBackToNode(ctx, node.id, (current, entries) => projectAnchorNode(anchor, current, entries))
}

/**
 * 按需 materialize 一行：缺什么建什么（该行引用且没建过的锚卡 / 首帧图 / 本体节点），
 * 建过的写回行编辑后复用。返回本体与首帧图的真实节点 id。
 */
export async function materializeShotRow(
  ctx: RowActionContext,
  shot: PlanShot,
  mode: ArchetypeMode | null,
  preserveExisting = false,
): Promise<{ shotNodeId: string; keyframeNodeId: string | null; frameNodeIds: Record<string, string>; ignoredAnchors: IgnoredAnchor[] }> {
  // 单行先构造草稿，确认通过后才 materialize，再沿用既有单发通路。
  const prepared = await prepareShotRow(ctx, shot, mode)
  return finishMaterializedShotRow(ctx, prepared, preserveExisting)
}

/**
 * 行内「生成」：单行 materialize → 既有单发通路。图片+视频镜（首帧还没出）走依赖波次
 * （首帧先、视频后，一次确认；未定妆锚会被 W2 冻结门人话拦下——与画布批量同语义）。
 */
export async function generateShotRow(
  ctx: RowActionContext,
  shot: PlanShot,
  mode: ArchetypeMode | null,
): Promise<void> {
  if (ctx.actionGuard && hasOpeningGeneratedFrame(shot)) {
    await ctx.assertCurrent?.()
    ctx.plan = await ctx.actionGuard.refreshReferences()
    const current = ctx.plan.shots.find(candidate => stableShotId(candidate) === stableShotId(shot))
    if (!current) throw new Error('storyboard_content_conflict')
    if (current !== shot) mode = autoReferencedMode(current) ?? mode
    shot = current
  }
  if (missingRequiredSlots(mode, shot, ctx.plan.anchors).length > 0) return
  // 画布上还连着没出图的卡：单独发这一镜发不出去，和它们一起报、它们先出。
  if (cardsLinkedAbove(ctx, { shot, mode }).length > 0) {
    await runStoryboardBatch(ctx, (await currentShotRows(ctx, [shot])).map(row => ({ ...row, mode })))
    return
  }
  const prepared = await prepareShotRow(ctx, shot, mode)
  if (prepared.existing.shotNode && prepared.includedFrameIds.length === 0) {
    await ctx.assertCurrent?.()
    await syncShotNodeWithRow(ctx, shot, prepared.existing.shotNode, 'shot', mode)
    await confirmAndRunNode(prepared.existing.shotNode.id, confirmationGuards(ctx))
    return
  }
  const drafts = await shotRowDrafts(ctx, prepared.shot, prepared, lazyModelEntryIndex())
  await ctx.assertCurrent?.()
  if (drafts.length === 1) {
    const [{ node, graph, price }] = drafts
    const deferredMaterialization: DeferredNodeMaterialization = {
      draftNode: node, graph, price, materialize: async () => (await finishMaterializedShotRow(ctx, prepared, false)).shotNodeId,
    }
    await confirmAndRunNode(node.id, { ...confirmationGuards(ctx), deferredMaterialization })
    return
  }
  const draftNodes = drafts.map((draft) => draft.node)
  const draftPlan = planCanvasGenerationScope('shot-row', draftNodes.map((node) => node.id), { nodes: draftNodes, edges: [] })
  await confirmAndRunPlan(draftPlan, {
    ...storyboardBatchGuards(ctx),
    deferredMaterialization: {
      draftNodes,
      price: drafts.map((draft) => draft.price),
      graph: drafts[drafts.length - 1].graph,
      materialize: async (landed) => {
        const materialized = await finishMaterializedShotRow(ctx, prepared, false)
        if (landed) {
          for (const frameId of prepared.includedFrameIds) {
            const draftId = prepared.existing.frameNodes[frameId]?.id ?? shotFrameClientId(prepared.shot, frameId)
            landed(draftId, materialized.frameNodeIds[frameId])
          }
          landed(drafts[drafts.length - 1].node.id, materialized.shotNodeId)
        }
        const state = canvasState()
        const pendingFrameIds = prepared.includedFrameIds
          .map((frameId) => materialized.frameNodeIds[frameId])
          .filter((id): id is string => {
            if (!id) return false
            const found = state.nodes.find((candidate) => candidate.id === id)
            return Boolean(found && !hasUsableResult(found))
          })
        return planCanvasGenerationScope(
          'shot-row',
          [...pendingFrameIds, materialized.shotNodeId],
          state,
        )
      },
    },
  })
}

/** 悬停浮条 ↻：写回行编辑 + 原地重生成（同节点、不换 id、时间轴回填闸沿用）。 */
export async function regenerateShotRow(
  ctx: RowActionContext,
  shot: PlanShot,
  node: GenerationCanvasNode,
  mode: ArchetypeMode | null,
  confirmOpts?: { title?: string; confirmLabel?: string },
): Promise<void> {
  await syncShotNodeWithRow(ctx, shot, node, 'shot', mode)
  await ctx.assertCurrent?.()
  await regenerateNodeInPlace(node.id, { ...confirmOpts, ...confirmationGuards(ctx) })
}

/**
 * 「用新图重跑」（参考已变链，B3）：参考直接连在本体上 → 原地重生成即用新图；
 * 锚边连在首帧图上（图片+视频镜）→ 首帧、本体按波次连跑（首帧先出新图、视频再用它），
 * 一次花钱确认。提交时 runner 重新打 refSnapshot 戳 → 亮标自然消。
 */
export async function rerunShotRowWithFreshRefs(
  ctx: RowActionContext,
  shot: PlanShot,
  exec: { node: GenerationCanvasNode | null; keyframeNode: GenerationCanvasNode | null },
  mode: ArchetypeMode | null,
): Promise<void> {
  if (!exec.node) return
  if (!exec.keyframeNode) {
    // 确认卡回声按钮文案「用新图重跑」——警示行刚说完「此镜用的还是旧图」，通用「重新生成」
    // 卡会让人迟疑这一下到底用没用新图（图+视频分支走批量波次卡，卡上列出首帧+视频，语义自明）。
    const rerunLabel = i18n.t('storyboardEditor.row.rerunFreshRefs')
    await regenerateShotRow(ctx, shot, exec.node, mode, { title: rerunLabel, confirmLabel: rerunLabel })
    return
  }
  const imageDefaults = openingGeneratedFramePlan(shot)?.modelKey ? {} : await resolveStoryboardImageDefault()
  await writeBackToNode(ctx, exec.keyframeNode.id, (current, entries) =>
    projectFrameForGeneration(ctx.plan, shot, current, 'keyframe', entries, imageDefaults))
  await syncShotNodeWithRow(ctx, shot, exec.node, 'shot', mode)
  const { nodes, edges } = canvasState()
  await ctx.assertCurrent?.()
  await confirmAndRunPlan(planCanvasGenerationScope('shot-row', [exec.keyframeNode.id, exec.node.id], { nodes, edges }), storyboardBatchGuards(ctx))
}

/**
 * 定妆开关（B2 镜行 / B3 参考卡共用）：与画布定妆是同一个东西（meta.frozen 同键同形，
 * anchorBible 单源）。定妆 = 满意了别动它：不进批量、不被表内重跑。只有已生成的可定妆。
 */
export function toggleNodeFrozen(nodeId: string): void {
  toggleNodeBatchFrozen(nodeId)
}

// ── 参考卡（锚）的就地生成（B3 图卡用；B1 先落通路）──

/** 锚卡「生成」：没建过则 materialize，再走单发通路（参考卡不吃参考，无波次）。 */
export async function generateAnchorCard(ctx: RowActionContext, anchor: PlanAnchor): Promise<GenerationRunOutcome> {
  const { nodes } = canvasState()
  const node = anchorNodeFor(ctx, nodes, anchor)
  if (!node) {
    const args = await anchorCardArgs(ctx, anchor)
    const draft = args && await anchorCardDraft(ctx, anchor, args, lazyModelEntryIndex())
    if (!args || !draft) return 'nothing-to-run' // 文本锚不生成图（按钮态就不该出现）
    return confirmAndRunNode(draft.node.id, {
      ...confirmationGuards(ctx),
      deferredMaterialization: {
        draftNode: draft.node,
        price: draft.price,
        graph: draft.graph,
        materialize: async () => {
          const clientIdToNodeId = await applyCreate(args, ctx.gesture, ctx.assertCurrent)
          const nodeId = clientIdToNodeId[anchor.id]
          if (!nodeId) throw new Error('materialize failed: anchor node missing')
          return nodeId
        },
      },
    })
  }
  await ctx.assertCurrent?.()
  await syncAnchorNodeWithCard(ctx, anchor, node)
  await ctx.assertCurrent?.()
  return confirmAndRunNode(node.id, confirmationGuards(ctx))
}

/** 锚卡「重生成」：写回描述编辑 + 原地重出（引用它的镜之后经「参考已变」提示重跑，绝不自动跑）。 */
export async function regenerateAnchorCard(ctx: RowActionContext, anchor: PlanAnchor, node: GenerationCanvasNode): Promise<GenerationRunOutcome> {
  await ctx.assertCurrent?.()
  await syncAnchorNodeWithCard(ctx, anchor, node)
  await ctx.assertCurrent?.()
  // 结局要往回送：Agent 的 `generate` 对文稿方案就是经这条链问的用户（见 `generationRunOutcome.ts`）。
  return regenerateNodeInPlace(node.id, confirmationGuards(ctx))
}

// ── 批量（footer 主按钮）──

/** 他在整批卡上点过头的：勾了哪些、每一行当时报的是哪几份草稿。后面两波交出草稿才不再弹卡。 */
type ConfirmedStoryboardBatch = StoryboardBatchSelection & { skipped: number; confirmations: number; drafts: ReadonlyMap<string, readonly RowDraft[]> }

async function confirmStoryboardBatch(
  ctx: RowActionContext,
  rows: readonly StoryboardRowRuntime[],
  project: ProjectExecutionContext | null,
  held: { card?: CardPrices },
  options?: { firstFramesOnly?: boolean },
): Promise<ConfirmedStoryboardBatch | null> {
  const projectId = project?.binding.projectId
  const admissions = projectId ? await canvasOpenRuns({ projectId }) : []
  const occupied = new Set(admissions.map(entry => entry.nodeId))
  let confirmations = 0
  let skipped = 0
  if (projectId && occupied.size) {
    const before = cardsBeforeShots(ctx, rows, options?.firstFramesOnly)
    const targets = new Set([...rows.flatMap(row => [row.exec.node?.id, row.exec.keyframeNode?.id]), ...before.anchors.map(anchor => anchorNodeFor(ctx, canvasState().nodes, anchor)?.id), ...before.linked.map(node => node.id)])
    confirmations = countUnretrieved(admissions, targets)
    skipped = [...occupied].filter(id => targets.has(id)).length
  }
  rows = rows.filter(row => [row.exec.node, row.exec.keyframeNode].every(node => !node || hasSelectableCanvasScope('shot-row', [node.id], [node], { occupied })))
  const nothing = { rows: [], anchors: [], linked: [], skipped, confirmations, drafts: new Map() }
  if (!rows.length) return nothing
  const selection = storyboardBatchSelection(ctx, rows, { occupied }, options?.firstFramesOnly)
  const drafts = new Map([...linkedCardDrafts(selection.linked), ...await storyboardBatchDrafts(ctx, selection, options)])
  const planRows = await buildStoryboardBatchPlanRows(ctx, selection, drafts, project, options?.firstFramesOnly)
  const checked = new Set(planRows.filter((row) => row.checked).map((row) => row.id))
  const sendable = planRows.some(planRowTicked)
  await ctx.assertQuoted?.()
  const ok = await confirmStoryboardPlanBatch({
    onPriceConfirmed: card => { held.card = card },
    project,
    labelsFor: (count) => ({
      title: i18n.t(sendable ? 'storyboardEditor.batch.title' : 'storyboardEditor.batch.noneSendable', { count }),
      confirmLabel: i18n.t('storyboardEditor.batch.confirm', { count }),
    }),
    cancelLabel: i18n.t('storyboardEditor.batch.cancel'),
    planRows,
    onPlanToggle: (row, isChecked) => {
      if (!row.id) return
      if (isChecked) checked.add(row.id)
      else checked.delete(row.id)
    },
    price: storyboardBatchPrice(new Map([...drafts].filter(([rowId]) => planRows.some((row) => row.id === rowId && !row.disabled)))),
  })
  // 一行都发不出去的卡只能收起来，不算他拒绝。
  if (!ok) return sendable ? null : nothing
  await ctx.assertQuoted?.()
  const picked = new Set(settlePlanRows(planRows.map((row) => ({ ...row, checked: checked.has(row.id) }))).filter(planRowTicked).map((row) => row.id))
  return {
    skipped, confirmations,
    drafts: new Map([...drafts].map(([id, row]) => [
      id, row.map(draft => ({ ...draft, price: held.card?.shown.get(draft.price) ?? draft.price })),
    ])),
    rows: selection.rows.filter((row) => picked.has(shotRowId(row.shot))),
    anchors: selection.anchors.filter((anchor) => picked.has(anchorRowId(anchor))),
    linked: selection.linked.filter((node) => picked.has(linkedRowId(node.id))),
  }
}

async function materializeAnchorCard(ctx: RowActionContext, anchor: PlanAnchor): Promise<string | null> {
  const existing = anchorNodeFor(ctx, canvasState().nodes, anchor)
  if (existing) {
    // 画布上有它、只是还没出图：卡上的编辑先写回去，和单张「生成」一样（卡上报的就是按这份算的）。
    await syncAnchorNodeWithCard(ctx, anchor, existing)
    return existing.id
  }
  const args = await anchorCardArgs(ctx, anchor)
  if (!args) return null
  const clientIdToNodeId = await applyCreate(args, ctx.gesture, ctx.assertCurrent)
  return clientIdToNodeId[anchor.id] ?? null
}

type StoryboardShotRuns = readonly RunAtAsk[]

/** Confirmation owns existing runs only; another action taking either node owns the whole shot. */
function storyboardNodeRunUnclaimed(node: GenerationCanvasNode | null | undefined, before: StoryboardShotRuns[number] | undefined): boolean {
  if (before === undefined) return false
  // 卡开着时开始生成 / 变可找回 / 被定了妆的，确认后不发——由共用主人按此刻的事实再判一次（shot-row 意图：灰行 = 不归这次确认）。
  if (node && !hasSelectableCanvasScope('shot-row', [node.id], [node])) return false
  return noRunSinceAsk(node, before)
}

function storyboardBatchShotUnclaimed(ctx: RowActionContext, shot: PlanShot, approved: StoryboardShotRuns | undefined): boolean {
  if (!approved) return false
  const bound = existingRowBindings(ctx, shot)
  return storyboardNodeRunUnclaimed(bound.shotNode, approved[0])
    && (!hasOpeningGeneratedFrame(shot) || storyboardNodeRunUnclaimed(bound.keyframeNode, approved[1]))
}

function beginStoryboardGroup(ctx: RowActionContext): RowActionContext {
  const generation = getUndoJournalGeneration()
  pushUndoSnapshot()
  const canWrite = ctx.gesture?.canWrite
  const source = ctx.gesture ? ctx.gesture.source : ctx.initiator === 'agent' ? 'agent' as const : 'user' as const
  const { documentId, designId, plan, assertCurrent, assertAuthorCurrent, actionGuard } = ctx
  const gesture = { source, txnId: `storyboard-batch-shot-ownership-v2-${crypto.randomUUID()}`, suppressUndoBarriers: true, canWrite: () => getUndoJournalGeneration() === generation && (canWrite?.() ?? true) }
  return assertCurrent
    ? { documentId, designId, plan, assertCurrent, assertAuthorCurrent, actionGuard, gesture }
    : { documentId, designId, plan, gesture }
}

/**
 * 「生成未生成的 N 镜」：把就绪行（含失败重试）一次 materialize，再交给既有批量通路
 * confirmAndRunPlan（一次花钱确认 + 依赖波次「首帧先、镜头后」+ 失败汇总/重试）。
 * 等待/缺料/待锁定/已锁/生成中的行由 deriveStoryboardBatch 提前排除，footer 写明原因。
 */
export async function runStoryboardBatch(
  ctx: RowActionContext,
  rows: readonly StoryboardRowRuntime[],
  landing?: { groupTitle?: string; placementOnly?: boolean; firstFramesOnly?: boolean },
  /** 卡上点了确认、出价开好的那一刻（见 `confirmAndRunPlan` 的同名项）。Agent 的 `generate` 据此当场交回，不等整批跑完。 */
  onConsented?: (runIds: string[]) => void,
): Promise<GenerationRunOutcome> {
  const placementOnly = landing?.placementOnly
  const firstFramesOnly = landing?.firstFramesOnly === true
  const targetRows = firstFramesOnly ? rowsNeedingOpeningFrame(ctx, rows) : rows
  if (targetRows.length === 0 && !placementOnly) return 'nothing-to-run'
  if (placementOnly && targetRows.every(row => isStoryboardRowPlaced(row, existingRowBindings(ctx, row.shot)))
    && ctx.plan.anchors.every(anchor => !isVisualAnchor(anchor) || anchorCarriesOwnMaterial(anchor) || anchorNodeFor(ctx, canvasState().nodes, anchor))) return 'nothing-to-run'
  const project = withProjectAction<ProjectExecutionContext | null>(issued => issued, () => null)
  const projectId = project?.binding.projectId
  const existingNodeIds = new Set(canvasState().nodes.map(node => node.id))
  if (landing?.groupTitle) ctx = beginStoryboardGroup(ctx)
  if (placementOnly) {
    for (const anchor of ctx.plan.anchors) {
      if (anchorCarriesOwnMaterial(anchor)) continue
      const args = await anchorCardArgs(ctx, anchor)
      if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard anchor placement')
      if (args) await applyCreate(args, ctx.gesture, ctx.assertCurrent)
    }
  }
  const confirmedAnchorRuns = new Map(ctx.plan.anchors.map(anchor => {
    const node = anchorNodeFor(ctx, canvasState().nodes, anchor)
    return [anchor.id, runAtAsk(node)] as const
  }))
  const confirmedShotRuns = new Map(targetRows.map(row => {
    const bound = existingRowBindings(ctx, row.shot)
    return [stableShotId(row.shot), [bound.shotNode, bound.keyframeNode].map(runAtAsk)] as const
  }))
  const held: { card?: CardPrices } = {}
  try {
    const confirmed: ConfirmedStoryboardBatch | null = placementOnly
      ? { rows: targetRows, anchors: [], linked: [], skipped: 0, confirmations: 0, drafts: new Map() }
      : await confirmStoryboardBatch(ctx, targetRows, project, held, firstFramesOnly ? { firstFramesOnly: true } : undefined)
    if (!confirmed) return project && !isProjectExecutionContextCurrent(project) ? 'unavailable' : 'declined'
    if (!placementOnly && confirmed.rows.length + confirmed.anchors.length + confirmed.linked.length === 0) {
      if (confirmed.skipped && projectId) reportOpenRunSkips(projectId, confirmed.skipped, confirmed.confirmations)
      return 'nothing-to-run'
    }

    /** 他点过头的参考没出成，或者点头以后又缺了一张：镜头一张不发，说一声。 */
    const stoppedByReference = (): GenerationRunOutcome => {
      reportCanvasFeedback(i18n.t('storyboardEditor.batch.stoppedByAnchor'), 'warning', { projectId: projectId ?? '', identity: `storyboard-batch:reference-missing:${ctx.designId}`, reason: 'reference-missing' })
      return confirmed.anchors.length ? 'started' : 'nothing-to-run'
    }

    // Reference cards are a separate wave. A failed card stops here; shot nodes are not even materialized,
    // so a missing reference can never be silently dispatched as a shot without it.
    const cards: LandedAnchor[] = []
    if (!placementOnly && confirmed.anchors.length > 0) {
      for (const anchor of confirmed.anchors) {
        const nodeId = await materializeAnchorCard(ctx, anchor)
        if (nodeId) cards.push({ nodeId, draft: confirmed.drafts.get(anchorRowId(anchor))?.[0] })
      }
      // 参考卡自己上面还缺的那几张跟它同一波、排在前面；别的连着的卡留给镜头那一批。
      const aboveAnchors = new Set(cards.flatMap(card => collectUngeneratedReferenceAncestors(card.nodeId, canvasState())))
      cards.unshift(...linkedStillFree(confirmed).filter(card => aboveAnchors.has(card.nodeId)))
      const anchorRunIds = cards.map((card) => card.nodeId)
      if (anchorRunIds.length > 0) {
        const anchorOutcome = await confirmAndRunPlan(
          planCanvasGenerationScope('anchor-wave', anchorRunIds, canvasState()),
          { ...storyboardBatchGuards(ctx), shown: new Map(cards.flatMap(({ nodeId, draft }) => draft ? [[nodeId, draft.price] as const] : [])), filterBeforeEnqueue: ids => {
            const available = new Set(confirmed.anchors.filter(anchor => storyboardNodeRunUnclaimed(anchorNodeFor(ctx, canvasState().nodes, anchor), confirmedAnchorRuns.get(anchor.id)))
              .map(anchor => anchorNodeFor(ctx, canvasState().nodes, anchor)?.id))
            for (const card of linkedStillFree(confirmed)) available.add(card.nodeId)
            return ids.filter(id => available.has(id))
          } },
        )
        if (anchorOutcome === 'unavailable' || anchorOutcome === 'declined') return anchorOutcome
        const afterAnchors = useGenerationCanvasStore.getState().nodes
        if (anchorRunIds.some((id) => !hasUsableResult(afterAnchors.find((node) => node.id === id)))) return stoppedByReference()
      }
    }
    if (confirmed.skipped && projectId) reportOpenRunSkips(projectId, confirmed.skipped, confirmed.confirmations)
    // 卡上勾得到的镜头都带着它要的参考卡；到这里还缺图的只剩「点了确认以后图又没了」：停下、说一声，不让镜头缺着参考发出去。
    const missing = placementOnly ? null : cardsBeforeShots(ctx, confirmed.rows, firstFramesOnly)
    if (missing && (missing.anchors.length > 0 || missing.linked.some(node => !confirmed.linked.some(card => card.id === node.id)))) return stoppedByReference()
    return await runConfirmedShots(ctx, confirmed, cards, confirmedShotRuns, existingNodeIds, landing, onConsented)
  } finally {
    held.card?.release()
  }
}

type LandedAnchor = { nodeId: string; draft: RowDraft | undefined }

/** 他点过头的连着的卡里，还没图、也没被别处拿去出的那几张。 */
function linkedStillFree(confirmed: ConfirmedStoryboardBatch): LandedAnchor[] {
  const now = new Map(canvasState().nodes.map(node => [node.id, node]))
  return confirmed.linked.filter(card => !hasUsableResult(now.get(card.id)) && storyboardNodeRunUnclaimed(now.get(card.id), runAtAsk(card)))
    .map(card => ({ nodeId: card.id, draft: confirmed.drafts.get(linkedRowId(card.id))?.[0] }))
}

/** 等参考卡全部落定才刷新镜头。沿用确认时的节点快照，别把别处新开的任务算进来。 */
async function runConfirmedShots(
  ctx: RowActionContext,
  confirmed: ConfirmedStoryboardBatch,
  cards: readonly LandedAnchor[],
  confirmedShotRuns: ReadonlyMap<string, StoryboardShotRuns>,
  existingNodeIds: ReadonlySet<string>,
  landing?: Parameters<typeof runStoryboardBatch>[2],
  onConsented?: (runIds: string[]) => void,
): Promise<GenerationRunOutcome> {
  const firstFramesOnly = landing?.firstFramesOnly === true
  ctx.plan = ctx.actionGuard
    ? await ctx.actionGuard.refreshReferences()
    : autoReferenceFromCanvas(
      ctx.plan,
      ctx.designId,
      canvasState().nodes,
      useGenerationQueueStore.getState().entries,
      ctx.plan.shots.some(shot => { const plan = openingGeneratedFramePlan(shot); return Boolean(plan && !plan.modelKey) }) ? await resolveStoryboardImageDefault() : undefined,
    )
  const currentRows = await currentShotRows(ctx, confirmed.rows.map(row => row.shot))
  const stillOwned = (row: StoryboardRowRuntime) =>
    ctx.targetCurrent?.(stableShotId(row.shot)) !== false &&
    storyboardBatchShotUnclaimed(ctx, row.shot, confirmedShotRuns.get(stableShotId(row.shot)))
  const stillOwnedRows = () => currentRows.filter(stillOwned)
  // 连着的卡和镜头同一批：先后由共用主人排，哪张没出成，等着它的镜头也不发。
  const linked = linkedStillFree(confirmed)
  const runIds: string[] = linked.map(card => card.nodeId)
  const shown = new Map<string, PriceCandidate>(linked.flatMap(({ nodeId, draft }) => draft ? [[nodeId, draft.price] as const] : []))
  const landedCards = cards.flatMap(({ nodeId, draft }) => {
    const node = canvasState().nodes.find((candidate) => candidate.id === nodeId)
    return draft && node ? [[draft, node] as const] : []
  })
  for (const row of currentRows) {
    if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard batch')
    if (firstFramesOnly) {
      const frameNodeId = await materializeOpeningFrameOnly(ctx, row)
      if (!frameNodeId) continue
      const frameNode = canvasState().nodes.find((candidate) => candidate.id === frameNodeId) ?? null
      if (frameNode && !hasUsableResult(frameNode)) {
        runIds.push(frameNode.id)
        const [frameDraft] = confirmed.drafts.get(shotRowId(row.shot)) ?? []
        if (frameDraft) shown.set(frameNode.id, shownNow(frameDraft, landedCards))
      }
      continue
    }
    if (existingRowBindings(ctx, row.shot).shotNode && !stillOwned(row)) continue
    const { shotNodeId, frameNodeIds } = await materializeShotRow(ctx, row.shot, row.mode, landing?.placementOnly)
    const rowDrafts = confirmed.drafts.get(shotRowId(row.shot)) ?? []
    const shotDraft = rowDrafts.at(-1)
    const landedFrames = collectPendingFrameRuns({
      frameNodeIds,
      nodes: canvasState().nodes,
      frameDrafts: rowDrafts.slice(0, -1),
      landedCards,
      runIds,
      shown,
      shownNow,
    })
    runIds.push(shotNodeId)
    if (shotDraft) shown.set(shotNodeId, shownNow(shotDraft, [...landedCards, ...landedFrames]))
  }
  if (landing?.groupTitle && ctx.gesture) {
    withCanvasGestureContext(ctx.gesture, () => {
      const store = useGenerationCanvasStore.getState()
      if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard grouping')
      const createdIds = store.nodes.filter(node => !existingNodeIds.has(node.id) && node.meta?.storyboardDesignId === ctx.designId).map(node => node.id)
      if (createdIds.length) store.createGroup('shots', landing.groupTitle!, { nodeIds: createdIds })
    })
  }
  if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard confirmation')
  // 只摆位不生成：一张卡都没弹过。
  if (landing?.placementOnly) return 'nothing-to-run'
  await ctx.assertCurrent?.()
  const { nodes, edges } = canvasState()
  const filterBeforeEnqueue = (ids: string[]) => {
    const unclaimedIds = new Set(stillOwnedRows().flatMap((row) => {
      const bound = existingRowBindings(ctx, row.shot)
      return [bound.shotNode?.id, bound.keyframeNode?.id, ...Object.values(bound.frameNodes).map((n) => n.id)]
    }))
    for (const card of linkedStillFree(confirmed)) unclaimedIds.add(card.nodeId)
    return ids.filter(id => unclaimedIds.has(id))
  }

  // 结局要往回送：Agent 的 `generate` 对文稿方案就是经这条链问的用户（见 `generationRunOutcome.ts`）。
  // 第一张卡上人已经勾过这几行（已出图的也可能被他勾上重跑）：按人勾的算（shot-row 意图：有结果的也进），不再按「默认进不进批」筛一遍。
  const plan = planCanvasGenerationScope('shot-row', runIds, { nodes, edges })
  // 每一镜现在要发的还是整批卡上报过的那一份，就不再弹；换了模型、清晰度、参考，照现在的价再弹一张能勾选的。
  return confirmAndRunPlan(plan, { ...storyboardBatchGuards(ctx), filterBeforeEnqueue, shown, itemized: { rows: groupGenerateRows(plan) }, ...(onConsented ? { onConsented } : {}) })
}
