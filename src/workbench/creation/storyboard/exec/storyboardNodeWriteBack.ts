// 行编辑写回节点（跑之前的唯一收口）：镜头、首帧、参考卡三种节点都从这里写，正在生成的不动。
import type { ArchetypeMode } from '../../../../../electron/shared/modelArchetypes/types'
import type { PlanAnchor, PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import type { CompileShotOutboundPart } from '../../../generationCanvas/agent/storyboardPromptCompiler'
import { withCanvasGestureContext } from '../../../generationCanvas/events/canvasGestureContext'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { isUnsettledQueueEntry, useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { readQueuedSendState } from '../../../generationCanvas/runner/queueJump'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { upgradeShotReferenceUrls } from './storyboardAutoReference'
import { projectAnchorNode, projectShotNode } from './storyboardProjection'
import type { RowActionContext } from './storyboardRowActions'
import { canvasState, liveModelEntryIndex, switchedOffKeyframeEdges } from './storyboardRowDrafts'

function isCanvasNodeActivelyGenerating(node: GenerationCanvasNode): boolean {
  // 排队时他改过内容（同意已收回）的不算忙：分镜行的「生成」要照常发得出去。
  const queuedState = readQueuedSendState(node.id)
  return node.status === 'queued' || node.status === 'running'
    || useGenerationQueueStore.getState().entries.some((entry) => entry.nodeId === node.id && isUnsettledQueueEntry(entry) && !(queuedState === 'send' && entry.state === 'queued'))
}

type NodeProjection = (current: GenerationCanvasNode, entries: Awaited<ReturnType<typeof liveModelEntryIndex>>) => Partial<GenerationCanvasNode>

/** 把分镜表上的编辑写回一张已有的节点（镜头、首帧、参考卡同一口）；正在生成的不动。 */
export async function writeBackToNode(ctx: RowActionContext, nodeId: string, project: NodeProjection, edgesToDrop: () => readonly string[] = () => []): Promise<void> {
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

export function syncShotNodeWithRow(
  ctx: RowActionContext,
  shot: PlanShot,
  node: GenerationCanvasNode,
  part: CompileShotOutboundPart,
  mode?: ArchetypeMode | null,
  edgeFrameIds?: ReadonlySet<string>,
): Promise<void> {
  const resolvedShot = upgradeShotReferenceUrls(shot, canvasState().nodes)
  return writeBackToNode(
    ctx,
    node.id,
    (current, entries) => projectShotNode(ctx.plan, resolvedShot, current, part, entries, mode, edgeFrameIds ? { edgeFrameIds } : undefined),
    () => (part === 'shot' ? switchedOffKeyframeEdges(ctx, resolvedShot, canvasState(), mode) : []),
  )
}

/** 参考卡的编辑（描述 / 静动特征 / **模型与参数**）写回它那张节点：单张生成、重生成、整批生成同一口。 */
export function syncAnchorNodeWithCard(ctx: RowActionContext, anchor: PlanAnchor, node: GenerationCanvasNode): Promise<void> {
  return writeBackToNode(ctx, node.id, (current, entries) => projectAnchorNode(anchor, current, entries))
}
