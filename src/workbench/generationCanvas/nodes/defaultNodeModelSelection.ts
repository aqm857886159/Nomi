// 选择任务读画布实际执行方式；模型身份与显式默认由主进程回答。
import { GENERATION_RECOMMENDATION_TASK_KINDS, type GenerationRecommendationTaskKind } from '../../../../electron/shared/contracts/generationRecommendationContract'
import type { GenerationDefaultMediaKind } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import { requiredModeForGenerationNode } from '../adapters/modelOptionsAdapter'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { historicalGenerationModel } from '../model/historicalGenerationModel'
import { isGenerationNodeBusy } from '../components/canvasProductionScope'
import { isNodeSubmitInFlight } from '../runner/nodeSubmitInFlight'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import type { ComposerGraph } from './composerGraphSnapshot'

export function recommendationTaskForNode(node: GenerationCanvasNode, graph: ComposerGraph): GenerationRecommendationTaskKind | null {
  const task = requiredModeForGenerationNode(node, graph)
  return GENERATION_RECOMMENDATION_TASK_KINDS.find(kind => kind === task) ?? null
}

/** An unidentified historical result still protects the original card. */
export function canAssignAutomaticNodeModel(node: GenerationCanvasNode): boolean {
  return historicalGenerationModel(node) === null
    && !isNodeSubmitInFlight(node.id)
    && node.status !== 'recoverable' && node.status !== 'error'
    && !node.progress?.taskId
    && !node.runs?.length
    && !isGenerationNodeBusy(node, useProductionCanvasLandingStore.getState().runs)
}

export function deriveGenerationDefaultMediaKind({ isImageLike, isVideoLike }: { isImageLike: boolean; isVideoLike: boolean }): GenerationDefaultMediaKind | null {
  if (isVideoLike) return 'video'
  if (isImageLike) return 'image'
  return null
}
