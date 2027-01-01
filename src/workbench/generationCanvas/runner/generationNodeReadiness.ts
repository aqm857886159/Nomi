import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { isNodeGenerationOwnedByProduction, type ProductionRunsById } from '../../production/productionShotOwnership'
import { directorPreviewSpendBlock, directorPreviewSpendBlockMessageKey } from '../nodes/director/model/directorPreviewState'
import { hasAnyArchetypeReference, sendArchetypeMode, sourceTaskInputsReady } from '../nodes/controls/archetypeMeta'
import { filledReferenceKinds, nodeUnmetReferenceDependency, type UnmetReferenceDependency } from '../nodes/controls/referenceDependency'
import { resolveTaskArchetype } from './catalogTaskResolve'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { isLastFrameUnsupported, unsupportedLastFrameRefusal } from './frameRoleRefusal'
import {
  canAttemptModelForGenerationNode,
  loadGenerationModelOptions,
  originalModelReleaseBlock,
  peekGenerationNodeModelOptions,
  requiredModeForGenerationNode,
} from '../adapters/modelOptionsAdapter'
import { modeTakesAllInputs } from '../../../../electron/shared/modelArchetypes/modeForInputs'
import { sampleFinalRetryOf, type SampleFacts, type SampleFinalRequest } from '../model/sampleFacts'
import { regionEditExecutionNode, type RegionEditRequest } from '../regionEdit/regionEdit'
import i18n from '../../../i18n'

/** 这张卡现在能不能发一次：按钮置灰、提交咽喉、卡上那句「还缺什么」都只问这里。发送本身在 `generationRunController`。 */
export type GenerationRunContext = {
  nodes?: GenerationCanvasNode[]
  edges?: GenerationCanvasEdge[]
}

type GenerationNodeInputStatus = 'ready' | 'blocked' | 'unsupported-last-frame'

export type GenerationRunInputOptions = {
  /** 'run' = 单镜 Run 路：这一次运行的批准、派发、记账都在主进程的单镜 Run 里（generationNodeLedger 定）。缺省 = 文本路。 */
  ledger?: 'run'
  /**
   * 「这一镜归不归画布」主进程已经认过了（D2 第③步：Agent 付费卡把这几镜交给画布，同意绑在那一次交接上）。
   * 渲染层那份制作 Run 投影比账本晚一拍（交接刚记下、同意刚绑上），拿它再判一次会把刚交过来的镜拦回去；
   * 派发时主进程按绑着的那个画布 Run 再认一次（`decideShotClaim` 带 canvasRunId），这里只跳过渲染层自己的那一份预判，
   * 输入齐不齐（`generationNodeInputsReady`）照判。缺省 = 照常预判（节点 ↑、框选生成）。
   */
  claimAdmittedByHost?: true
  /**
   * 出高清：从节点版本栈里这条样片出成片，只带样片号和目标清晰度。身份照样片那一行（不看节点现在选着谁），
   * 不要上游输入、不带提示词和参考；运行记录记下样片号（attempt.draftTaskId）。缺省 = 普通发送。
   */
  sampleFinal?: { request: SampleFinalRequest; source: SampleFacts }
  /**
   * 改一块：照点下去那一刻冻住的那一版改（`regionEditExecutionNode`），不要上游输入、不带节点自己的提示词；
   * 运行记录记下改的是哪一版（attempt.editedFrom），途中换了主图就只进版本历史。缺省 = 普通发送。
   */
  regionEdit?: RegionEditRequest
}

export type GenerationPrecheckReleaseEntry = Readonly<{ runId: string; jobId: string }>

export type GenerationNodePrecheckResult =
  | {
      ok: true
      canvasNode: GenerationCanvasNode
      initialNode: GenerationCanvasNode
      inputGraph: { nodes: GenerationCanvasNode[]; edges: GenerationCanvasEdge[] }
      sample: SampleFacts | undefined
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
  if (executionKind === 'image' && resolveGenerationReferences(node, context).archetypeMode?.blockReason === 'layerSplitUnavailable') {
    return i18n.t('generationCommon.composer.layerSplitUnavailable')
  }
  if (executionKind === 'video' && generationNodeInputStatus(node, context) === 'unsupported-last-frame') {
    return unsupportedLastFrameRefusal().hint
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
  options: GenerationRunInputOptions & {
    draftNode?: GenerationCanvasNode
    releasing?: readonly GenerationPrecheckReleaseEntry[]
  } = {},
): GenerationNodePrecheckResult {
  const canvasNode = state?.nodes.find((node) => node.id === nodeId) ?? options.draftNode
  if (!state || !canvasNode) return { ok: false, message: 'node not found' }
  const edit = options.regionEdit
  const initialNode = edit ? regionEditExecutionNode(canvasNode, edit) : canvasNode
  const inputGraph = edit ? { nodes: [initialNode], edges: [] } : { nodes: state.nodes, edges: state.edges }
  const final = options.sampleFinal?.request
  const sample = options.sampleFinal?.source
  if (options.sampleFinal && (!sample || !final || edit || sample.draftTaskId !== final.draftTaskId
    || !sampleFinalRetryOf(initialNode, final.draftTaskId, Date.now(), final.resolution, sample))) {
    return { ok: false, message: i18n.t('generationCommon.sample.sourceMismatch') }
  }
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
  return generationNodeRunStatus(node, context) === 'ready'
}

export function generationNodeRunStatus(
  node: GenerationCanvasNode | Pick<GenerationCanvasNode, 'kind'> | null | undefined,
  context: GenerationRunContext = {},
): GenerationNodeInputStatus {
  if (!node) return 'blocked'
  // 这一镜归制作流程生成（报价卡等确认 / 排队 / 生成中）：画布再发一次就是重复生成、重复扣费。
  if ('id' in node && node.id && isNodeGenerationOwnedByProduction(node, useProductionCanvasLandingStore.getState().runs)) return 'blocked'
  return generationNodeInputStatus(node, context)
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
  return generationNodeInputStatus(node, context) === 'ready'
}

function generationNodeInputStatus(
  node: GenerationCanvasNode | Pick<GenerationCanvasNode, 'kind'> | null | undefined,
  context: GenerationRunContext,
): GenerationNodeInputStatus {
  if (!node) return 'blocked'
  // 这一镜的 3D-BOX 参考预演还没好（渲染中 / 失败）或已过期（挂上之后又被改过）：花钱就是按错的参考出片。判据只住 directorPreviewState。
  if ('id' in node && node.id && directorPreviewSpendBlock(node.id, context.nodes ?? useGenerationCanvasStore.getState().nodes)) return 'blocked'
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  if (executionKind === 'text') return 'ready'
  if (executionKind !== 'image' && executionKind !== 'audio' && executionKind !== 'video' && executionKind !== 'model3d') return 'blocked'
  if (!('id' in node) || !node.id) return executionKind === 'image' || executionKind === 'audio' ? 'ready' : 'blocked'
  if (!canAttemptModelForGenerationNode(node, context)) return 'blocked'

  const meta = node.meta || {}
  const archetype = resolveTaskArchetype(meta)
  // 没有档案时由运行时按实际工作流校验，不能给纯文生工作流猜出一个必填首帧。
  if (!archetype) return 'ready'
  const references = resolveGenerationReferences(node, context)
  const mode = sendArchetypeMode(archetype, node, references)
  if (isLastFrameUnsupported(archetype, mode, meta, references)) return 'unsupported-last-frame'
  // 编辑/续写先选任务再给来源。只读本方式公开的输入框，避免旧请求里的任务号顶替当前视频。
  const sourceKey = mode.slots.find(slot => slot.sourceTaskIdParam)?.sourceTaskIdParam
  if (sourceKey) return sourceTaskInputsReady(mode, meta[sourceKey], filledReferenceKinds(meta, mode, references)) ? 'ready' : 'blocked'
  // 只有上面的显式源任务号能替代必填素材。其他方式缺件时仍允许继续添加，但不能提交。
  if (references.archetypeMode?.status === 'needsInput') return 'blocked'
  if (!mode.slots.length) return 'ready'
  if (executionKind === 'image' && mode.transportTaskKind !== 'image_edit') return 'ready'
  if (executionKind === 'audio' && !mode.slots.some(slot => slot.kind === 'audio_ref')) return 'ready'
  // 念白「可带」参考音频，不是「必须带」：一件没放、也没有必填格，只写台词就能发。连了还没出好的上游（taken > 0）照旧往下查。
  if (executionKind === 'audio' && !references.archetypeMode?.taken && modeTakesAllInputs(mode, [])) return 'ready'
  // 连线和上传都算，已占位的待生成边仍需备齐。跨槽依赖与生成按钮的提示共用判据。
  return hasAnyArchetypeReference(meta, mode, references) && !nodeUnmetReferenceDependency(meta, mode, references)
    ? 'ready' : 'blocked'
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
