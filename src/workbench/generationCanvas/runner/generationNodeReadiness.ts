import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { sampleFinalRetryOf, type SampleFacts, type SampleFinalRequest } from '../model/sampleFacts'
import { regionEditExecutionNode, type RegionEditRequest } from '../regionEdit/regionEdit'
import i18n from '../../../i18n'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { isNodeGenerationOwnedByProduction } from '../../production/productionShotOwnership'
import { directorPreviewSpendBlock, directorPreviewSpendBlockMessageKey } from '../nodes/director/model/directorPreviewState'
import { hasAnyArchetypeReference, sendArchetypeMode } from '../nodes/controls/archetypeMeta'
import { filledReferenceKinds, nodeUnmetReferenceDependency, type UnmetReferenceDependency } from '../nodes/controls/referenceDependency'
import { resolveTaskArchetype } from './catalogTaskResolve'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { canAttemptModelForGenerationNode } from '../adapters/modelOptionsAdapter'
import { taskSourceFor, validateModeConstraints } from '../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { modeTakesAllInputs } from '../../../../electron/shared/modelArchetypes/modeForInputs'

/** 这张卡现在能不能发一次：按钮置灰、提交咽喉、卡上那句「还缺什么」都只问这里。发送本身在 `generationRunController`。 */
export type GenerationRunContext = {
  nodes?: GenerationCanvasNode[]
  edges?: GenerationCanvasEdge[]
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
  // 编辑/续写先选任务再给来源。只读本方式公开的输入框，避免旧请求里的任务号顶替当前视频。
  const sourceKey = mode.slots.find(slot => slot.sourceTaskIdParam)?.sourceTaskIdParam
  const source = sourceKey && taskSourceFor(mode)
  if (sourceKey && source) {
    const id = meta[sourceKey]
    const values = id === '' || id == null ? {} : { [source.key]: id }
    const filled = filledReferenceKinds(meta, mode, references)
    const counts = Object.fromEntries(Array.from(filled, kind => [kind, 1]))
    return !validateModeConstraints(mode, values, counts)
  }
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

function unrunnableNodeErrorMessage(node: GenerationCanvasNode, context: GenerationRunContext): string {
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  if (
    (executionKind === 'image' || executionKind === 'audio' || executionKind === 'video' || executionKind === 'model3d')
    && !canAttemptModelForGenerationNode(node, context)
  ) {
    return i18n.t('generationCommon.composer.modelUnavailable')
  }
  if (node.kind === 'video') return i18n.t('generationCommon.runner.videoNodeNeedsUpstream')
  if (executionKind === 'model3d') return i18n.t('generationCommon.composer.model3dReferenceRequired')
  return i18n.t('generationCommon.runner.unsupportedNodeKind', { kind: node.kind })
}

/** 执行前核对本次输入，仍使用调度器在队列放行后读到的原项目图。 */
export function prepareGenerationNodeInputs(
  canvasNode: GenerationCanvasNode,
  initialState: Required<GenerationRunContext>,
  options: GenerationRunInputOptions,
) {
  const edit = options.regionEdit
  // 改一块要跑的不是卡上那一份输入：从这里起认换好输入的那个节点（模型、参考、能不能跑、记给哪一家都照它）。
  const initialNode = edit ? regionEditExecutionNode(canvasNode, edit) : canvasNode
  const inputGraph = edit ? { nodes: [initialNode], edges: [] } : { nodes: initialState.nodes, edges: initialState.edges }
  const final = options.sampleFinal?.request
  const sample = options.sampleFinal?.source
  if (options.sampleFinal && (!sample || !final || edit || sample.draftTaskId !== final.draftTaskId
    || !sampleFinalRetryOf(initialNode, final.draftTaskId, Date.now(), final.resolution, sample))) {
    throw new Error(i18n.t('generationCommon.sample.sourceMismatch'))
  }
  // 3D-BOX 预演闸（方案 §8）：要花钱的单镜 Run 路由主进程准入问它（appIntegrationCanvasShot）；不花钱的本地 / 文本路在这里问。
  const previewBlock = options.ledger === 'run' ? null : directorPreviewSpendBlock(canvasNode.id, initialState.nodes)
  if (previewBlock) {
    throw new Error(i18n.t(directorPreviewSpendBlockMessageKey(previewBlock)))
  }
  const runnable = options.claimAdmittedByHost ? generationNodeInputsReady : canRunGenerationNode
  // 出高清不要上游输入（样片号带着样片的一切），上游图删了也照样能出。
  if (!sample && !runnable(initialNode, inputGraph)) {
    throw new Error(unrunnableNodeErrorMessage(initialNode, inputGraph))
  }
  return { initialNode, sample, final, edit }
}
