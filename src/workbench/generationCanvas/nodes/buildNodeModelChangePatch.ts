import type { NodeWriteAccess } from './nodeWriteAccess'
import { carryVoiceSettings } from '../../../../electron/shared/audioCapabilities/seedAudio15WireFacts'
import { detectModelRetired } from '../../../../electron/shared/generationFailureDetect'
import { retiredModelFor } from '../../../../electron/shared/modelRetirement'
import type { ModelOption } from '../../../config/models'
import { findModelOptionByIdentifier } from '../adapters/modelOptionsAdapter'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isImageLikeGenerationNodeKind, isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { normalizeReferenceListMeta } from './controls/referenceList'
import { replaceCustomCapabilityContractMeta, variantRecordedInMeta, type ModelArchetype } from '../../../../electron/shared/modelArchetypes'
import {
  declaredNodeModelControls,
  defaultPatchForControls,
  resetNodeParameters,
  nodeSelectedModelAddress,
} from './controls/parameterControlModel'
import { resolveHumanModeChoice, carryHumanModePreference, effectiveArchetypeMode, ensureArchetypeNodeMeta, withStarterTier } from './controls/archetypeMeta'
import type { ResolvedAutoGenerationModel } from '../../../config/autoGenerationModel'
import { resolveArchetypeForOption, resolveRenderedControls, resolveRenderedMode } from './nodeModelArchetype'
import { applyVideoAspectSeed, seedVideoAspectForModeSwitch, videoAspectSeedPatch } from './videoAspectSeed'
import { projectParameterReferenceSlots } from '../model/parameterReferenceSlots'
import { dismissedFailure } from '../store/nodeRunOutcome'

export type BuildNodeModelChangePatchInput = {
  node: GenerationCanvasNode
  nodes: readonly GenerationCanvasNode[]
  edges: readonly GenerationCanvasEdge[]
  modelOptions: readonly ModelOption[]
  value: string
  vendor?: string
  modelAuto?: boolean
  /** 新装的人选「自动」：连变体和清晰度一起落（见 `ResolvedAutoGenerationModel.starter`）。 */
  starter?: ResolvedAutoGenerationModel['starter']
}

/** Apply a picker choice to this node only (SG-2: never mutates new-card defaults). */
export function applyPickedNodeModel(input: BuildNodeModelChangePatchInput, updateNode: NodeWriteAccess['updateNode']): void {
  const { node } = input
  const patch = buildNodeModelChangePatch(input)
  updateNode(node.id, patch)
}

/** 停掉的配音换成它的后继：嗓子和语速按下架表带过去，台词一个字不动。别的换法原样。 */
function carryRetiredVoice(
  from: ReturnType<typeof nodeSelectedModelAddress>,
  to: ModelOption | null,
  meta: Record<string, unknown>,
): Record<string, unknown> {
  const retired = retiredModelFor(from.vendorKey, from.modelKey)
  if (!retired?.voiceSuccessors || retired.successor?.vendorKey !== to?.vendor || retired.successor?.modelKey !== to?.modelKey) return meta
  return carryVoiceSettings(retired.voiceSuccessors, meta)
}

/** 因为模型下线才没成的，换掉型号就收走那张失败卡；别的失败照留（换型号没有回答它）。 */
function clearRetiredFailure(node: GenerationCanvasNode): ReturnType<typeof dismissedFailure> | undefined {
  return node.status === 'error' && detectModelRetired(node.error ?? '') ? dismissedFailure(node) : undefined
}

/** Single source of truth for both the per-node picker and bulk model changes. */
export function buildNodeModelChangePatch(input: BuildNodeModelChangePatchInput): Pick<GenerationCanvasNode, 'status' | 'error'> & { meta: Record<string, unknown> } {
  return resolveNodeModelChange(input).patch
}

/** 回执独立于写入补丁，只保留实际生效的调整，不能把解释塞进项目。 */
export function resolveNodeModelChange({
  node,
  nodes,
  edges,
  modelOptions,
  value,
  vendor,
  modelAuto = false,
  starter,
}: BuildNodeModelChangePatchInput) {
  // 旧数据（按槽存的首 / 尾帧键）先按**换模型前**看得见的顺序落成规范的一份参考列表：之后列表就不再动了。
  const previousArchetype = archetypeForNode(node)
  const currentMeta = (previousArchetype
    ? normalizeReferenceListMeta(node.meta || {}, effectiveArchetypeMode(previousArchetype, node, { nodes, edges }).mode)
    : null) ?? node.meta ?? {}
  const currentAddress = nodeSelectedModelAddress(currentMeta)
  const currentOption = findModelOptionByIdentifier(
    modelOptions,
    currentAddress.modelKey,
    currentAddress.vendorKey,
  )
  const nextOption = findModelOptionByIdentifier(modelOptions, value, vendor)
  const isImageLike = isImageLikeGenerationNodeKind(node.kind)
  const isVideoLike = isVideoLikeGenerationNodeKind(node.kind)
  const nextArchetype = resolveArchetypeForOption(nextOption, { variantId: undefined, modelId: nextOption?.modelKey })
  const currentArchetype = currentOption ? resolveArchetypeForOption(currentOption, variantRecordedInMeta(currentMeta, currentAddress.modelKey)) : previousArchetype
  const declared = [
    ...declaredNodeModelControls(currentOption?.meta, currentArchetype, isImageLike, isVideoLike),
    ...declaredNodeModelControls(nextOption?.meta, nextArchetype, isImageLike, isVideoLike),
  ]
  // 先让所有旧参数让位；否则新方式的联动约束仍会按旧模型的档位算。
  const cleared = resetNodeParameters(currentMeta, declared, []).params

  const baseMeta = replaceCustomCapabilityContractMeta(
    cleared,
    nextOption?.meta,
  )
  let nextMeta: Record<string, unknown> = {
    ...baseMeta,
    modelKey: nextOption?.modelKey || nextOption?.value || value || null,
    modelAlias: nextOption?.modelAlias || nextOption?.value || value || null,
    modelVendor: nextOption?.vendor || null,
    vendor: nextOption?.vendor || null,
    modelLabel: nextOption?.label || value || null,
    modelAuto,
    modelFromDefault: false,
    ...(isVideoLike
      ? { videoModel: nextOption?.value || value || null, videoModelVendor: nextOption?.vendor || null }
      : { imageModel: nextOption?.value || value || null, imageModelVendor: nextOption?.vendor || null }),
  }

  nextMeta = projectParameterReferenceSlots(nextMeta, nextOption?.meta)
  if (!nextArchetype) {
    delete nextMeta.archetype
  } else {
    nextMeta = withStarterTier(carryHumanModePreference(nextMeta, previousArchetype, nextArchetype), nextArchetype, starter)
    nextMeta = ensureArchetypeNodeMeta(nextMeta, nextArchetype, 'selection') ?? nextMeta
  }

  const nextNode = { ...node, meta: nextMeta }
  const nextGraph = { nodes: nodes.map((item) => (item.id === node.id ? nextNode : item)), edges }
  const context = { node: nextNode, graph: nextGraph }
  const controls = resolveRenderedControls(nextOption ?? null, nextMeta, isImageLike, isVideoLike, context)
  const resolved = resetNodeParameters(currentMeta, declared, controls)
  nextMeta = { ...nextMeta, ...defaultPatchForControls(controls), ...(nextArchetype && starter ? { resolution: nextMeta.resolution } : {}) }

  // 换模型 = 重铺全部默认值（比例也在内，不让「明确选过」），默认值只问唯一出处（带入沿用后的方式，让编辑方式保留 auto）。
  if (isVideoLike) {
    const nextMode = resolveRenderedMode(nextOption ?? null, nextMeta, true, context)
    const aspectPatch = videoAspectSeedPatch({
      nodeId: node.id,
      nodes: nextGraph.nodes,
      edges,
      controls,
      meta: currentMeta,
      mode: nextMode,
      respectExplicit: false,
    })
    nextMeta = applyVideoAspectSeed(nextMeta, aspectPatch)
  }

  const meta = carryRetiredVoice(currentAddress, nextOption, nextMeta)
  const changes = resolved.changes.filter(change => Object.is(meta[change.key], change.to))
  return { patch: { meta, ...(nextOption ? clearRetiredFailure(node) : {}) }, changes }
}

/** 人手切方式（视频底栏方式菜单 / 声音方式栏）：写偏好，并让视频未手选比例问唯一出处 videoAspectSeed。 */
export function buildModeSwitchMeta(
  node: GenerationCanvasNode,
  archetype: ModelArchetype,
  modeId: string,
  graph: { nodes: readonly GenerationCanvasNode[]; edges: readonly GenerationCanvasEdge[] },
  option: ModelOption | null,
): Record<string, unknown> {
  const previous = effectiveArchetypeMode(archetype, node, graph).mode
  const { meta: nextMeta, modeChanged } = resolveHumanModeChoice(node.meta || {}, archetype, modeId, previous.id)
  if (!isVideoLikeGenerationNodeKind(node.kind) || !modeChanged) return nextMeta
  return seedVideoAspectForModeSwitch({
    node,
    nextMeta,
    nodes: graph.nodes,
    edges: graph.edges,
    option,
    isImageLike: isImageLikeGenerationNodeKind(node.kind),
  })
}
