import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { isNodeGenerationOwnedByProduction } from '../../production/productionShotOwnership'
import { directorPreviewSpendBlock } from '../nodes/director/model/directorPreviewState'
import { hasAnyArchetypeReference, sendArchetypeMode } from '../nodes/controls/archetypeMeta'
import { nodeUnmetReferenceDependency, type UnmetReferenceDependency } from '../nodes/controls/referenceDependency'
import { resolveTaskArchetype } from './catalogTaskResolve'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { canAttemptModelForGenerationNode } from '../adapters/modelOptionsAdapter'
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
