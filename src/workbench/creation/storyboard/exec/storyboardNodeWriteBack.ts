// 行编辑写回节点（跑之前的唯一收口）：镜头、首帧、参考卡三种节点都从这里写，正在生成的不动。
import type { ArchetypeMode } from '../../../../../electron/shared/modelArchetypes/types'
import { shotDefaultModel } from '../../../generationCanvas/agent/storyboardModelDefaults'
import { shotFrameClientId, stableShotId, type PlanCreateNodesArgs, type PlanModelChoice, type PlanAnchor, type PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import type { CompileShotOutboundPart } from '../../../generationCanvas/agent/storyboardPromptCompiler'
import { withCanvasGestureContext, type CanvasGestureContext } from '../../../generationCanvas/events/canvasGestureContext'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { isLiveGenerationStatus } from '../../../generationCanvas/store/runRecordHelpers'
import { isUnsettledQueueEntry, useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { readQueuedSendState } from '../../../generationCanvas/runner/queueJump'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { draftParameterIssue, projectAnchorNode, projectFrameForGeneration, projectShotNode, rawShotParameters } from './storyboardProjection'
import type { RowActionContext } from './storyboardRowActions'
import { resolveFrameParams, resolveKeyframeParams } from '../../../generationCanvas/agent/storyboardShotScope'
import { canvasState, liveModelEntryIndex, storyboardModelDefaults, storyboardFrameDefault, switchedOffKeyframeEdges, type PreparedShotRow } from './storyboardRowDrafts'

import { applyCanvasToolCall } from '../../../generationCanvas/agent/applyCanvasToolCall'
import { hasUsableResult } from '../../../generationCanvas/runner/generationScopeFacts'
import type { IgnoredAnchor } from '../../../generationCanvas/agent/storyboardAnchorPolicy'
import { openingGeneratedFrame } from '../../../../../electron/shared/storyboard/shotFrames'
import { requireLandedFrameId } from './storyboardNodeBinding'

function isCanvasNodeActivelyGenerating(node: GenerationCanvasNode): boolean {
  // 排队时他改过内容（同意已收回）的不算忙：分镜行的「生成」要照常发得出去。
  const queuedState = readQueuedSendState(node.id)
  return isLiveGenerationStatus(node.status)
    || useGenerationQueueStore.getState().entries.some((entry) => entry.nodeId === node.id && isUnsettledQueueEntry(entry) && !(queuedState === 'send' && entry.state === 'queued'))
}

type ParameterIntent = (current: GenerationCanvasNode) => Record<string, unknown>

type NodeProjection = (current: GenerationCanvasNode, entries: Awaited<ReturnType<typeof liveModelEntryIndex>>) => Partial<GenerationCanvasNode>

/** 把分镜表上的编辑写回一张已有的节点（镜头、首帧、参考卡同一口）；正在生成的不动。 */
export async function writeBackToNode(
  ctx: RowActionContext, nodeId: string, project: NodeProjection,
  edgesToDrop: () => readonly string[] = () => [], paidIntent?: ParameterIntent,
): Promise<void> {
  const entries = await liveModelEntryIndex()
  if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard update')
  await ctx.assertCurrent?.()
  const current = useGenerationCanvasStore.getState().nodes.find(candidate => candidate.id === nodeId)
  if (!current || isCanvasNodeActivelyGenerating(current)) return
  const patch = project(current, entries)
  const removed = edgesToDrop()
  if (paidIntent) {
    const node = { ...current, ...patch }
    const graph = canvasState()
    const issue = draftParameterIssue(node, {
      nodes: graph.nodes.map(candidate => candidate.id === nodeId ? node : candidate),
      edges: graph.edges.filter(edge => !removed.includes(edge.id)),
    }, paidIntent(current))
    if (issue) throw new Error(issue)
  }
  const write = () => {
    const store = useGenerationCanvasStore.getState()
    store.updateNode(nodeId, patch, { origin: 'storyboard-projection' })
    removed.forEach((edgeId) => store.disconnectEdge(edgeId))
  }
  if (ctx.gesture) withCanvasGestureContext(ctx.gesture, write)
  else write()
}

export async function syncShotNodeWithRow(
  ctx: RowActionContext,
  shot: PlanShot,
  node: GenerationCanvasNode,
  part: CompileShotOutboundPart,
  mode?: ArchetypeMode | null,
  edgeFrameIds?: ReadonlySet<string>,
  paid = false,
  shotDefault?: PlanModelChoice,
): Promise<void> {
  if (part === 'shot' && !shotDefault) {
    const defaults = await storyboardModelDefaults()
    shotDefault = shotDefaultModel(shot, defaults.landing)
  }
  return writeBackToNode(
    ctx,
    node.id,
    (current, entries) => projectShotNode(ctx.plan, shot, current, part, entries, canvasState().nodes, mode, { edgeFrameIds, shotDefault, requireModelIdentity: paid }),
    () => (part === 'shot' ? switchedOffKeyframeEdges(ctx, shot, canvasState(), mode) : []),
    paid ? (current) => part === 'shot' ? rawShotParameters(ctx.plan, shot, current)
      : typeof part === 'object' ? resolveFrameParams(ctx.plan, shot, part.frameId) : resolveKeyframeParams(ctx.plan, shot) : undefined,
  )
}

/** 参考卡的编辑（描述 / 静动特征 / **模型与参数**）写回它那张节点：单张生成、重生成、整批生成同一口。 */
export function syncAnchorNodeWithCard(ctx: RowActionContext, anchor: PlanAnchor, node: GenerationCanvasNode): Promise<void> {
  return writeBackToNode(ctx, node.id, (current, entries) => projectAnchorNode(anchor, current, entries), undefined, () => anchor.params ?? {})
}

type CreateNodesResult = { createdNodeIds?: string[]; clientIdToNodeId?: Record<string, string> }

export async function applyStoryboardCreate(args: PlanCreateNodesArgs, gesture?: CanvasGestureContext, assertCurrent?: () => Promise<void>): Promise<Record<string, string>> {
  await assertCurrent?.()
  if (gesture?.canWrite && !gesture.canWrite()) throw new Error('Canvas changed before storyboard landing')
  const result = (await applyCanvasToolCall('create_canvas_nodes', args, gesture, gesture?.canWrite, undefined, undefined, assertCurrent)) as CreateNodesResult
  return result?.clientIdToNodeId ?? {}
}

export async function syncFrameNodeWithPlan(
  ctx: RowActionContext,
  shot: PlanShot,
  frameId: string,
  node: GenerationCanvasNode,
  paid = false,
  imageDefault?: PlanModelChoice,
): Promise<void> {
  const image = imageDefault ?? storyboardFrameDefault(shot, frameId, (await storyboardModelDefaults()).landing)
  return writeBackToNode(ctx, node.id, (current, entries) =>
    projectFrameForGeneration(ctx.plan, shot, current, { kind: 'frame', frameId }, entries, image, canvasState().nodes),
    undefined, paid ? () => resolveFrameParams(ctx.plan, shot, frameId) : undefined)
}

export async function finishMaterializedShotRow(
  ctx: RowActionContext,
  prepared: PreparedShotRow,
  preserveExisting: boolean,
  paid = false,
): Promise<{ shotNodeId: string; keyframeNodeId: string | null; frameNodeIds: Record<string, string>; ignoredAnchors: IgnoredAnchor[] }> {
  const { shot } = prepared
  const clientIdToNodeId = await applyStoryboardCreate(prepared.args, ctx.gesture, ctx.assertCurrent)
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
    await syncShotNodeWithRow(ctx, shot, created, 'shot', prepared.mode, edgeFrameIds.size > 0 ? edgeFrameIds : undefined, paid, prepared.shotDefault)
  }
  for (const frameId of prepared.includedFrameIds) {
    const existingFrame = prepared.existing.frameNodes[frameId]
    if (existingFrame && !preserveExisting && !hasUsableResult(existingFrame)) {
      await syncFrameNodeWithPlan(ctx, shot, frameId, existingFrame, paid, prepared.frameDefaults[frameId])
    }
  }
  return { shotNodeId, keyframeNodeId, frameNodeIds, ignoredAnchors: prepared.ignoredAnchors }
}
