import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import type { CatalogTaskRunOptions } from './catalogTaskResolve'
import { withConnectedTextPrompts } from './connectedTextPrompt'
import { resolveGenerationReferences } from './generationReferenceResolver'
import type { GenerationNodeExecutorContext } from './generationNodeExecutor'
import type { CanvasResendDecision } from '../../../../electron/shared/canvas/canvasResendDecide'
import i18n from '../../../i18n'
import { productionRunApi } from '../../production/productionRunApi'
import { releaseUnknownSubmission, synchronizeCanvasOpenRuns } from '../../production/releaseUnknownSubmission'
import { isProjectExecutionContextCurrent, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { reportCanvasFeedback } from '../components/canvasFeedback'
import { finalsMadeFrom } from '../model/sampleFacts'
import type { GenerationRunInputOptions } from './generationNodeReadiness'
import { confirmGenerationResend, spendCostKind } from '../spend/spendConfirm'
import { sampleFinalCredits } from '../spend/useSendCost'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationRunOutcome } from './generationRunOutcome'
import { shouldSuggestRetrieval } from './retrievalRecovery'

/**
 * 一个要花钱的节点这一次交给目录的是什么：接上连线文字的节点 + 读好的参考 + 后缀。
 * 真发（下面的执行器）和批量卡点头（`approveCanvasRequests`）都从这里拿，不各拼一份。
 */
export function catalogTaskOf(node: GenerationCanvasNode, context: GenerationNodeExecutorContext): { node: GenerationCanvasNode; options: CatalogTaskRunOptions } {
  const { projectTarget, canvasRun, idempotencyKey, promptSuffix, sampleFinal, regionEdit } = context
  // gate = 付费相关透传（单镜 Run 号 + 幂等键），随各付费 action 一路进 buildCatalogTaskRequest 与「交」。
  const gate = { projectTarget, ...(canvasRun ? { canvasRun } : {}), ...(idempotencyKey ? { idempotencyKey } : {}) }
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  // 出高清只带样片号和清晰度：不读参考、不接文字、不加后缀。
  if (executionKind === 'video' && sampleFinal) return { node, options: { ...gate, sampleFinal } }
  return {
    // 连线文字接进图、视频、3D 的提示词（isTextPromptEdge 的目标面）；声音没有这种边。
    node: executionKind === 'audio' ? node : withConnectedTextPrompts(node, context),
    options: {
      ...gate,
      references: resolveGenerationReferences(node, context),
      referenceContext: { nodes: context.nodes, edges: context.edges },
      ...(promptSuffix ? { promptSuffix } : {}),
      ...(regionEdit ? { regionEdit } : {}),
    },
  }
}

/** 渲染层承接主进程「重发 / 放行结果不明」决策：弹确认卡并逐笔放行被点名的在途单。 */
export async function resolveSingleNodeResendPrompt(input: {
  project: ProjectExecutionContext
  nodeId: string
  fallbackNode: GenerationCanvasNode | undefined
  decision: Extract<CanvasResendDecision, { action: 'ask' }>
  sampleFinal?: GenerationRunInputOptions['sampleFinal']
  precheckBeforeRelease?: (
    releasing: ReadonlyArray<{ readonly runId: string; readonly jobId: string }>,
  ) => Promise<string | null> | string | null
}): Promise<{ outcome: GenerationRunOutcome } | { decisionId: string }> {
  const { project, nodeId, fallbackNode, decision, sampleFinal, precheckBeforeRelease } = input
  const projectId = project.binding.projectId
  if (!isProjectExecutionContextCurrent(project)) return { outcome: 'unavailable' }
  synchronizeCanvasOpenRuns(projectId, decision.open)
  const current = useGenerationCanvasStore.getState().nodes.find(value => value.id === nodeId) ?? fallbackNode
  let secondSampleFinal: Parameters<typeof confirmGenerationResend>[0]['secondSampleFinal']
  if (sampleFinal && current && !decision.resultUnknown && !decision.open.length && finalsMadeFrom(current, sampleFinal.request.draftTaskId).length) {
    const { source, request } = sampleFinal
    const price = await sampleFinalCredits(source, request.resolution, i18n.language)
    if (!isProjectExecutionContextCurrent(project)) return { outcome: 'unavailable' }
    secondSampleFinal = { resolution: request.resolution, ...(price ? { credits: price } : {}) }
  }
  const confirmed = await confirmGenerationResend({
    resultUnknown: decision.resultUnknown,
    unretrieved: shouldSuggestRetrieval(current, decision),
    kind: current ? spendCostKind(current.kind) : 'image',
    secondSampleFinal,
  })
  if (!isProjectExecutionContextCurrent(project)) return { outcome: 'unavailable' }
  if (!confirmed) return { outcome: 'declined' }
  // 活卡写放弃前重读当前节点并跑同一套生成准备检查：模型断连/缺输入时保留可追踪状态与旧单预占，直接呈现原因。
  const precheckError = await precheckBeforeRelease?.(decision.release)
  if (!isProjectExecutionContextCurrent(project)) return { outcome: 'unavailable' }
  if (precheckError) {
    if (precheckError !== 'node not found') {
      const feedbackMessage = decision.release.length > 0
        ? i18n.t('generationCommon.observability.releaseConfirm.blockedKeepOpen', { reason: precheckError })
        : precheckError
      reportCanvasFeedback(feedbackMessage, 'error', { identity: `node:${nodeId}`, reason: 'generation-precheck-failed', projectId, nodeIds: [nodeId] })
    }
    return { outcome: 'unavailable' }
  }
  try {
    // 只放行主进程这一次列出的那几笔；卡开着时新冒出来的不在号里，主进程照旧拒。
    for (const entry of decision.release) await releaseUnknownSubmission(projectId, entry.runId, entry.jobId, productionRunApi, decision.decisionId)
    project.assertCurrent()
  } catch {
    reportCanvasFeedback(i18n.t('generationCommon.observability.releaseConfirm.failed'), 'error', { identity: `node:${nodeId}`, reason: 'release-failed', projectId, nodeIds: [nodeId] })
    return { outcome: 'unavailable' }
  }
  return { decisionId: decision.decisionId }
}
