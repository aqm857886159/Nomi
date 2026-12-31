import { selectPrimaryAspect, selectCompositionQuality, selectCompositionResolution } from '../timeline/composition'
import { computeTimelineDuration } from '../timeline/timelineMath'
import { pictureRows, type TimelineState } from '../timeline/timelineTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { useWorkbenchStore } from '../workbenchStore'
import { arrangeStoryboardToTimeline } from '../generationCanvas/agent/sendStoryboardToTimeline'
import { prepareTimelineExport } from '../export/exportApi'
import { TimelineMediaError } from '../export/timelineMedia'
import { mapShotVerifyReportToProductionVerdicts } from '../generationCanvas/agent/shotVerify'
import { verifyShotsAndReport, isShotVerifyEnabled } from '../generationCanvas/agent/shotVerifyStore'
import { prepareStoryboardPlanMaterialization } from '../generationCanvas/agent/storyboardPlan'
import { projectPlanShotsOntoCreatedNodes } from '../creation/storyboard/exec/storyboardProjection'
import { liveModelEntryIndex } from '../creation/storyboard/exec/storyboardRowDrafts'
import { parseStoryboardPlan } from '../generationCanvas/agent/storyboardPlanSchema'
import { resolveStoryboardImageDefault, resolveStoryboardVideoDefault } from '../generationCanvas/agent/availableModels'
import { applyCanvasToolCall, resolveCanvasToolNodeId } from '../generationCanvas/agent/applyCanvasToolCall'
import type { ProjectExecutionContext } from '../project/projectCanvasReadSurface'

function shotNodeIdsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && id.trim().length > 0) : []
}

/** W1.5 路径②审片：复用 verifyShotsAndReport 并将三态报告原样回传（passed / flagged / unverified）。 */
export async function verifyShotsForProduction(ids: unknown, loaded: ProjectExecutionContext | null): Promise<unknown> {
  const shotNodeIds = shotNodeIdsOf(ids)
  if (!isShotVerifyEnabled()) return { skipped: true, skipReason: '画面审片已在设置中关闭' }
  if (!loaded) return { skipped: true, skipReason: '当前项目里找不到本次生成的镜头节点' }
  const nodes = useGenerationCanvasStore.getState().nodes
  const knownNodeIds = new Set(nodes.map((node) => node.id))
  const reviewedShotIds = shotNodeIds.filter((id) => knownNodeIds.has(id))
  if (reviewedShotIds.length === 0) return { skipped: true, skipReason: '当前项目里找不到本次生成的镜头节点' }
  const report = await verifyShotsAndReport(reviewedShotIds, loaded)
  const titleByShotId = new Map(useGenerationCanvasStore.getState().nodes.map((node) => [node.id, node.title || '']))
  return { reviewedShotIds, verdicts: mapShotVerifyReportToProductionVerdicts(reviewedShotIds, report.shotOutcomes, titleByShotId) }
}

function createdNodeMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const ids: Record<string, string> = {}
  for (const [clientId, nodeId] of Object.entries(value)) {
    if (typeof nodeId === 'string' && nodeId.trim()) ids[clientId] = nodeId
  }
  return ids
}

// External MCP and the in-app StoryboardPlanEditor deliberately share
// this callable path: parse the approved IR, convert it to the canonical
// create_canvas_nodes payload, then let applyCanvasToolCall perform the
// real Zustand mutation/edge wiring/layout. The service performs all
// project/run/version/provenance checks before this operation is reached.
export async function materializeProductionStoryboard(data: Record<string, unknown>) {
  const plan = parseStoryboardPlan(data.plan)
  const materializationOperationId =
    typeof data.materializationOperationId === 'string' &&
    /^[A-Za-z0-9._:-]{1,240}$/.test(data.materializationOperationId)
      ? data.materializationOperationId
      : undefined
  const [imageDefault, videoDefault, modelEntries] = await Promise.all([
    resolveStoryboardImageDefault(),
    resolveStoryboardVideoDefault(),
    liveModelEntryIndex().catch(() => undefined),
  ])
  const prepared = prepareStoryboardPlanMaterialization(plan, {
    ...(imageDefault.modelKey ? { defaultImageModelKey: imageDefault.modelKey } : {}),
    ...(imageDefault.modelVendor ? { defaultImageModelVendor: imageDefault.modelVendor } : {}),
    ...(imageDefault.modeId ? { defaultImageModeId: imageDefault.modeId } : {}),
    ...(imageDefault.refModeId ? { defaultImageRefModeId: imageDefault.refModeId } : {}),
    ...(videoDefault.modelKey ? { defaultVideoModelKey: videoDefault.modelKey } : {}),
    ...(videoDefault.modelVendor ? { defaultVideoModelVendor: videoDefault.modelVendor } : {}),
    ...(videoDefault.modeId ? { defaultVideoModeId: videoDefault.modeId } : {}),
    ...(modelEntries ? { modelEntries } : {}),
    ...(materializationOperationId ? { materializationOperationId } : {}),
  }, useGenerationCanvasStore.getState().nodes, useGenerationQueueStore.getState().entries)
  // 幂等归写边界所有（applyCanvasToolCall 的 create_canvas_nodes 认物化章）：进程在画布已提交、
  // Production 合同还没挂上时挂掉，下一次重放会复用带章的旧节点而不是再建一份分镜。
  // 这里**不再手写第二份去重**（P1）——边也一并由写边界解析，不需要另调 connect_nodes。
  const { args } = prepared
  const applied = (await applyCanvasToolCall('create_canvas_nodes', args)) as {
    createdNodeIds?: unknown
    clientIdToNodeId?: unknown
    connectedCount?: unknown
  }
  const clientIdToNodeId = createdNodeMap(applied?.clientIdToNodeId)
  const canvasState = useGenerationCanvasStore.getState()
  const resolveForPlan = (id: string) => clientIdToNodeId[id] || resolveCanvasToolNodeId(id, canvasState.nodes)
  // 落地后按各镜当前模式投影「行上的提示词 + 参考图」进节点：与分镜表点生成同一个投影（对等测试 shotOutbound.parity）。
  projectPlanShotsOntoCreatedNodes(prepared.plan, resolveForPlan, canvasState)
  const liveNodes = useGenerationCanvasStore.getState().nodes
  const nodeById = new Map(liveNodes.map((node) => [node.id, node]))
  const bindings = args.nodes
    .map((created) => {
      const mapped = clientIdToNodeId[created.clientId]
      const nodeId =
        typeof mapped === 'string' && mapped.trim() ? mapped : resolveCanvasToolNodeId(created.clientId, liveNodes)
      const node = nodeById.get(nodeId)
      const meta = node?.meta as Record<string, unknown> | undefined
      return {
        nodeId,
        stageId: 'generate',
        provider:
          typeof meta?.modelVendor === 'string'
            ? meta.modelVendor
            : typeof meta?.vendor === 'string'
              ? meta.vendor
              : '',
        model: typeof meta?.modelKey === 'string' ? meta.modelKey : '',
        ...(created.metadata ? { metadata: created.metadata } : {}),
      }
    })
    .filter((binding) => binding.nodeId && binding.provider && binding.model)
  return {
    createdNodeIds: args.nodes
      .map((created) => clientIdToNodeId[created.clientId])
      .filter((value): value is string => typeof value === 'string' && Boolean(value.trim())),
    connectedCount: typeof applied?.connectedCount === 'number' ? applied.connectedCount : 0,
    bindings,
  }
}

/** 排片时存入 timeline-v*.json 的镜头回执。导出直接用当时的完整时间轴。 */
function arrangementReceipt(timeline: TimelineState) {
  // 主行才是一镜接一镜；盖在上面、垫在下面的不算镜头。
  const visual = pictureRows(timeline)[0]?.clips ?? []
  const shotByClip = new Map(visual.map((clip) => [clip.id, clip.sourceNodeId]))
  return {
    fps: timeline.fps,
    durationFrames: computeTimelineDuration(timeline),
    clips: visual.map(({ sourceNodeId: shotId, startFrame, endFrame }) => ({ shotId, startFrame, endFrame }))
      .sort((a, b) => a.startFrame - b.startFrame || a.shotId.localeCompare(b.shotId)),
    subtitles: (timeline.textClips ?? []).map(({ startFrame, endFrame, text, style }) => ({ startFrame, endFrame, text, style })),
    transitions: (timeline.transitions ?? []).flatMap(({ fromClipId, toClipId, type, durationFrames }) => {
      const fromShotId = shotByClip.get(fromClipId)
      const toShotId = shotByClip.get(toClipId)
      return fromShotId && toShotId ? [{ fromShotId, toShotId, type, ...(durationFrames ? { durationFrames } : {}) }] : []
    }),
  }
}

export async function arrangeProductionShots(ids: unknown) {
  const shotNodeIds = shotNodeIdsOf(ids)
  const result = await arrangeStoryboardToTimeline(shotNodeIds.length ? { nodeIds: shotNodeIds } : {})
  if (result.scopeError) throw new Error(result.scopeError)
  if (!result.ok) {
    if (result.total === 0) throw new Error('No shots are available to arrange on the timeline.')
    const detail = 'error' in result.outcome && result.outcome.error
      ? result.outcome.error
      : 'reason' in result.outcome && result.outcome.reason
        ? result.outcome.reason
        : result.outcome.status
    throw new Error(`Failed to arrange shots on the timeline: ${detail}`)
  }
  return {
    arranged: result.sent.length,
    total: result.total,
    placed: result.sent.map((item) => ({ nodeId: item.nodeId, role: item.role, startFrame: item.startFrame })),
    skipped: result.skipped,
    timelineContract: arrangementReceipt(useWorkbenchStore.getState().timeline),
  }
}

/** 素材没存下来时，把点名的那句话交给制作任务卡。 */
export async function exportProductionTimeline(projectId: string) {
  const state = useWorkbenchStore.getState()
  try {
    const { manifest } = await prepareTimelineExport({
      projectId,
      timeline: state.timeline,
      generationNodes: useGenerationCanvasStore.getState().nodes,
      aspectRatio: selectPrimaryAspect(state),
      resolution: selectCompositionResolution(state),
      quality: selectCompositionQuality(state),
    })
    return { manifest }
  } catch (error) {
    if (error instanceof TimelineMediaError) return { stopped: error.message }
    throw error
  }
}
