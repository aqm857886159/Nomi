import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { isNodeGenerationOwnedByProduction, type ProductionRunsById } from '../../production/productionShotOwnership'
import { directorPreviewSpendBlock, directorPreviewSpendBlockMessageKey } from '../nodes/director/model/directorPreviewState'
import { hasAnyArchetypeReference, sendArchetypeMode } from '../nodes/controls/archetypeMeta'
import { nodeUnmetReferenceDependency, type UnmetReferenceDependency } from '../nodes/controls/referenceDependency'
import { resolveTaskArchetype } from './catalogTaskResolve'
import { resolveGenerationReferences } from './generationReferenceResolver'
import {
  canAttemptModelForGenerationNode,
  loadGenerationModelOptions,
  originalModelReleaseBlock,
  peekGenerationNodeModelOptions,
  requiredModeForGenerationNode,
} from '../adapters/modelOptionsAdapter'
import { modeTakesAllInputs } from '../../../../electron/shared/modelArchetypes/modeForInputs'
import { sampleByTaskId, type SampleFinalRequest } from '../model/sampleFacts'
import { regionEditExecutionNode, type RegionEditRequest } from '../regionEdit/regionEdit'
import i18n from '../../../i18n'

/** 这张卡现在能不能发一次：按钮置灰、提交咽喉、卡上那句「还缺什么」都只问这里。发送本身在 `generationRunController`。 */
export type GenerationRunContext = {
  nodes?: GenerationCanvasNode[]
  edges?: GenerationCanvasEdge[]
}

export type GenerationPrecheckReleaseEntry = Readonly<{ runId: string; jobId: string }>

export type GenerationNodePrecheckResult =
  | {
      ok: true
      canvasNode: GenerationCanvasNode
      initialNode: GenerationCanvasNode
      inputGraph: { nodes: GenerationCanvasNode[]; edges: GenerationCanvasEdge[] }
      sample: ReturnType<typeof sampleByTaskId>
    }
  | { ok: false; message: string }

function projectRunsAfterRelease(
  runs: ProductionRunsById,
  releasing: readonly GenerationPrecheckReleaseEntry[] | undefined,
): ProductionRunsById {
  if (!releasing?.length) return runs
  let projected: Record<string, ProductionRunsById[string]> | null = null
  for (const entry of releasing) {
    const run = (projected ?? runs)[entry.runId]
    if (!run || !run.jobs.some((job) => job.jobId === entry.jobId)) continue
    if (!projected) projected = { ...runs }
    projected[entry.runId] = {
      ...run,
      jobs: run.jobs.map((job) => (job.jobId === entry.jobId ? { ...job, status: 'needs_attention' as const } : job)),
    }
  }
  return projected ?? runs
}

export function unrunnableNodeErrorMessage(
  node: GenerationCanvasNode,
  context: GenerationRunContext,
  options: { requireUsableModel?: boolean } = {},
): string {
  const previewBlock = node.id ? directorPreviewSpendBlock(node.id, context.nodes ?? useGenerationCanvasStore.getState().nodes) : null
  if (previewBlock) return i18n.t(directorPreviewSpendBlockMessageKey(previewBlock))
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  if (executionKind === 'image' || executionKind === 'audio' || executionKind === 'video' || executionKind === 'model3d') {
    if (options.requireUsableModel) {
      const releaseBlock = originalModelReleaseBlock(node, context)
      if (releaseBlock === 'retired') {
        return i18n.t('generationCommon.observability.error.modelRetired.reason')
      }
      if (releaseBlock === 'catalog-unloaded') {
        return i18n.t('generationCommon.observability.releaseConfirm.catalogUnloaded')
      }
      if (releaseBlock === 'unavailable') {
        return i18n.t('generationCommon.composer.modelUnavailable')
      }
    }
    if (!canAttemptModelForGenerationNode(node, context)) {
      return i18n.t('generationCommon.composer.modelUnavailable')
    }
  }
  if (node.kind === 'video') return i18n.t('generationCommon.runner.videoNodeNeedsUpstream')
  if (executionKind === 'model3d') return i18n.t('generationCommon.composer.model3dReferenceRequired')
  return i18n.t('generationCommon.runner.unsupportedNodeKind', { kind: node.kind })
}

/** 渲染层尚未载入目录缓存（例如直接从任务中心点击「再发一次」）时先水合一次，避免误跳过模型可用性预检。 */
export async function ensureGenerationNodeCatalogHydrated(
  node: GenerationCanvasNode | undefined,
  context: GenerationRunContext,
  sampleFinal?: SampleFinalRequest,
): Promise<void> {
  if (!node || sampleFinal) return
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  if (executionKind !== 'image' && executionKind !== 'audio' && executionKind !== 'video' && executionKind !== 'model3d') return
  if (peekGenerationNodeModelOptions(node, context) !== null) return
  await loadGenerationModelOptions(node.kind, requiredModeForGenerationNode(node, context)).catch(() => undefined)
}

/**
 * 单节点发送与「活卡重发放弃旧单前」共用的唯一生成准备检查：
 * 与 `runGenerationNode` 入口共享同一套样片、预演、归属、模型与参考判据，绝不在准备检查未过时先释放旧单占用。
 */
export function generationNodePrecheck(
  state: { nodes: GenerationCanvasNode[]; edges: GenerationCanvasEdge[] } | null | undefined,
  nodeId: string,
  options: {
    draftNode?: GenerationCanvasNode
    sampleFinal?: SampleFinalRequest
    regionEdit?: RegionEditRequest
    ledger?: 'run'
    claimAdmittedByHost?: true
    releasing?: readonly GenerationPrecheckReleaseEntry[]
  } = {},
): GenerationNodePrecheckResult {
  const canvasNode = state?.nodes.find((node) => node.id === nodeId) ?? options.draftNode
  if (!state || !canvasNode) return { ok: false, message: 'node not found' }
  const edit = options.regionEdit
  const initialNode = edit ? regionEditExecutionNode(canvasNode, edit) : canvasNode
  const inputGraph = edit ? { nodes: [initialNode], edges: [] } : { nodes: state.nodes, edges: state.edges }
  const sample = options.sampleFinal ? sampleByTaskId(initialNode, options.sampleFinal.draftTaskId) : null
  if (options.sampleFinal && !sample) return { ok: false, message: i18n.t('generationCommon.sample.missing') }
  const previewBlock = options.ledger === 'run' ? null : directorPreviewSpendBlock(nodeId, state.nodes)
  if (previewBlock) return { ok: false, message: i18n.t(directorPreviewSpendBlockMessageKey(previewBlock)) }
  if (!sample) {
    const requireUsableModel = Boolean(options.releasing?.length)
    const executionKind = getGenerationNodeExecutionKind(initialNode.kind)
    const originalModelBlocked = requireUsableModel
      && (executionKind === 'image' || executionKind === 'audio' || executionKind === 'video' || executionKind === 'model3d')
      && originalModelReleaseBlock(initialNode, inputGraph) !== null
    const ownedByProduction = !options.claimAdmittedByHost
      && Boolean(initialNode.id)
      && isNodeGenerationOwnedByProduction(
        initialNode,
        projectRunsAfterRelease(useProductionCanvasLandingStore.getState().runs, options.releasing),
      )
    if (ownedByProduction || originalModelBlocked || !generationNodeInputsReady(initialNode, inputGraph)) {
      return { ok: false, message: unrunnableNodeErrorMessage(initialNode, inputGraph, { requireUsableModel }) }
    }
  }
  return { ok: true, canvasNode, initialNode, inputGraph, sample }
}

export function canRunGenerationNode(
  node: GenerationCanvasNode | Pick<GenerationCanvasNode, 'kind'> | null | undefined,
  context: GenerationRunContext = {},
): boolean {
  if (!node) return false
  // 这一镜归制作流程生成（报价卡等确认 / 排队 / 生成中）：画布再发一次就是重复生成、重复扣费。
  if ('id' in node && node.id && isNodeGenerationOwnedByProduction(node, useProductionCanvasLandingStore.getState().runs)) return false
  return generationNodeInputsReady(node, context)
}

/**
 * 这个节点**自己的输入**够不够发一次（不问这一镜归谁生成）：3D-BOX 预演就绪、档案模式要的参考都在、跨槽依赖成立。
 * `canRunGenerationNode` = 归画布 + 这一条；交接过来的镜（`claimAdmittedByHost`）与付费卡出卡前的本地预检只问这一条——
 * 判据只有这一份，生成钮置灰、提交咽喉、卡上「去改镜 N」说的是同一件事。
 */
export function generationNodeInputsReady(
  node: GenerationCanvasNode | Pick<GenerationCanvasNode, 'kind'> | null | undefined,
  context: GenerationRunContext = {},
): boolean {
  if (!node) return false
  // 这一镜的 3D-BOX 参考预演还没好（渲染中 / 失败）或已过期（挂上之后又被改过）：花钱就是按错的参考出片。判据只住 directorPreviewState。
  if ('id' in node && node.id && directorPreviewSpendBlock(node.id, context.nodes ?? useGenerationCanvasStore.getState().nodes)) return false
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  if (executionKind === 'text') return true
  if (executionKind !== 'image' && executionKind !== 'audio' && executionKind !== 'video' && executionKind !== 'model3d') return false
  if (!('id' in node) || !node.id) return executionKind === 'image' || executionKind === 'audio'
  if (!canAttemptModelForGenerationNode(node, context)) return false

  const meta = node.meta || {}
  const archetype = resolveTaskArchetype(meta)
  // 没有档案时由运行时按实际工作流校验，不能给纯文生工作流猜出一个必填首帧。
  if (!archetype) return true
  const references = resolveGenerationReferences(node, context)
  // 同一份现算结果允许继续添加，但必填槽未齐时不能提交（含多图下限和跨媒体必填）。
  if (references.archetypeMode?.status === 'needsInput') return false
  const mode = sendArchetypeMode(archetype, node, references)
  if (!mode.slots.length) return true
  if (executionKind === 'image' && mode.transportTaskKind !== 'image_edit') return true
  if (executionKind === 'audio' && !mode.slots.some(slot => slot.kind === 'audio_ref')) return true
  // 念白「可带」参考音频，不是「必须带」：一件没放、也没有必填格，只写台词就能发。连了还没出好的上游（taken > 0）照旧往下查。
  if (executionKind === 'audio' && !references.archetypeMode?.taken && modeTakesAllInputs(mode, [])) return true
  // 连线和上传都算，已占位的待生成边仍需备齐。跨槽依赖与生成按钮的提示共用判据。
  return hasAnyArchetypeReference(meta, mode, references) && !nodeUnmetReferenceDependency(meta, mode, references)
}

/**
 * 该节点当前有没有「有值却缺伴随」的参考槽（档案 slot.requiresAnyOf）。
 * `canRunGenerationNode` 用它决定能不能点，composer 用它决定置灰时说哪句人话 —— **同一个判定**。
 */
export function unmetReferenceDependencyForNode(
  node: GenerationCanvasNode,
  context: GenerationRunContext = {},
): UnmetReferenceDependency | null {
  const meta = node.meta || {}
  const archetype = resolveTaskArchetype(meta)
  const references = resolveGenerationReferences(node, context)
  return nodeUnmetReferenceDependency(meta, archetype ? sendArchetypeMode(archetype, node, references) : null, references)
}
