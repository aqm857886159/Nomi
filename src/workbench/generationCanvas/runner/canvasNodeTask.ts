import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { buildDialoguePromptSuffix } from '../agent/storyboardDialogue'
import { effectiveArchetypeMode } from '../nodes/controls/archetypeMeta'
import { resolveTaskArchetype, type CatalogTaskRunOptions } from './catalogTaskResolve'
import { withConnectedTextPrompts } from './connectedTextPrompt'
import { resolveGenerationReferences } from './generationReferenceResolver'
import type { GenerationNodeExecutorContext } from './generationNodeExecutor'
import type { CanvasResendDecision } from '../../../../electron/shared/canvas/canvasResendDecide'
import i18n from '../../../i18n'
import { productionRunApi } from '../../production/productionRunApi'
import { releaseUnknownSubmission, synchronizeCanvasOpenRuns } from '../../production/releaseUnknownSubmission'
import { isProjectExecutionContextCurrent, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { reportCanvasFeedback } from '../components/canvasFeedback'
import { finalsMadeFrom, sampleByTaskId, type SampleFinalRequest } from '../model/sampleFacts'
import { confirmGenerationResend, spendCostKind } from '../spend/spendConfirm'
import { sampleFinalCredits } from '../spend/useSendCost'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationRunOutcome } from './generationRunOutcome'
import { shouldSuggestRetrieval } from './retrievalRecovery'

/**
 * 这一次追加在提示词后面的字：QA 定向重试的那一句，加上这一镜的台词（模型的当前方式吃台词才有）。
 * 出高清不带提示词，一个字都不加。
 */
export function sendPromptSuffix(node: GenerationCanvasNode, graph: Required<Pick<GenerationNodeExecutorContext, 'nodes' | 'edges'>>, correction?: string): string {
  const meta = (node.meta || {}) as Record<string, unknown>
  const archetype = resolveTaskArchetype(meta)
  const mode = archetype ? effectiveArchetypeMode(archetype, node, graph).mode : null
  return [correction, buildDialoguePromptSuffix(mode, meta, meta.dialogue)].filter(Boolean).join('\n\n')
}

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
  sampleFinal?: SampleFinalRequest
}): Promise<{ outcome: GenerationRunOutcome } | { decisionId: string }> {
  const { project, nodeId, fallbackNode, decision, sampleFinal } = input
  const projectId = project.binding.projectId
  if (!isProjectExecutionContextCurrent(project)) return { outcome: 'unavailable' }
  synchronizeCanvasOpenRuns(projectId, decision.open)
  const current = useGenerationCanvasStore.getState().nodes.find(value => value.id === nodeId) ?? fallbackNode
  let secondSampleFinal: Parameters<typeof confirmGenerationResend>[0]['secondSampleFinal']
  if (sampleFinal && current && !decision.resultUnknown && !decision.open.length && finalsMadeFrom(current, sampleFinal.draftTaskId).length) {
    const sample = sampleByTaskId(current, sampleFinal.draftTaskId)
    const price = sample && await sampleFinalCredits(sample, sampleFinal.resolution, i18n.language)
    if (!isProjectExecutionContextCurrent(project)) return { outcome: 'unavailable' }
    secondSampleFinal = { resolution: sampleFinal.resolution, ...(price ? { credits: price } : {}) }
  }
  const confirmed = await confirmGenerationResend({
    resultUnknown: decision.resultUnknown,
    unretrieved: shouldSuggestRetrieval(current, decision),
    kind: current ? spendCostKind(current.kind) : 'image',
    secondSampleFinal,
  })
  if (!isProjectExecutionContextCurrent(project)) return { outcome: 'unavailable' }
  if (!confirmed) return { outcome: 'declined' }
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
