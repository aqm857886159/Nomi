import type { StoryboardDesign } from '../../../workbenchTypes'
import type { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { findShotFrameNode, findShotNode, findShotKeyframeNode } from './storyboardNodeBinding'
import { buildAgentModelEntries } from '../../../generationCanvas/agent/availableModels'
import { buildModelEntryIndex, buildPlannedNodeMeta } from '../../../../../electron/shared/canvas/plannedNodeMeta'
import { switchNodeModelRecord } from '../../../generationCanvas/nodes/nodeModelRecord'
import { archetypeChoiceInMeta } from '../../../../../electron/shared/modelArchetypes'
import { archetypeForMeta } from '../../../../../electron/shared/canvas/edgeAdmission'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { isStoryboardOriginal, overriddenShotFields, nodeShotField } from '../../../generationCanvas/model/storyboardOverrides'
import { effectiveShotValue, keyframeNodeModel, modelChoiceOnNode, resolveFrameModel, resolveKeyframeModel, shotModelChoice } from '../shotRow/shotRowModel'
import type { AgentModelEntry } from '../../../generationCanvas/agent/availableModels'
import { storedModelName } from '../../../generationCanvas/nodes/storedModelName'
import { landedModelOf, type PlanModelChoice, shotFrameClientId, renderShotNodePrompt, renderShotKeyframePrompt, effectiveShotDurationSec, stableShotId, type PlanAnchor, type PlanShot, type StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { frameImagePlanFromSource, hasOpeningGeneratedFrame, openingGeneratedFramePlan, shotFrameById } from '../../../../../electron/shared/storyboard/shotFrames'
import { resolveShotModeFromInputs } from '../../../../../electron/shared/storyboard/shotFrameResolver'
import i18n from '../../../../i18n'
import { assertKeyframeReferenceBindings, shotReferenceMetaPatch } from '../shotRow/shotReferenceSlots'
import { buildAnchorSheetPrompt, compileShotOutbound, upgradeCanvasReferenceImages, upgradePromptReferenceUrls, upgradeShotReferenceUrls, type CompileShotOutboundOptions, type CompileShotOutboundPart, type ShotOutbound } from '../../../generationCanvas/agent/storyboardPromptCompiler'
import { ANCHOR_META_KEYS } from '../../../../../electron/shared/canvas/anchorBible'
import { storyboardComposerMeta } from '../shotRow/storyboardComposerModel'
import { landedSeconds, resolveFrameParams, resolveKeyframeParams, resolveShotParams, shotModeControls } from '../../../generationCanvas/agent/storyboardShotScope'
import { aspectRatioControlsOf, placeAspectRatio, shapeControlKey } from '../../../../../electron/shared/aspectRatioValue'
import type { ArchetypeMode } from '../../../../../electron/shared/modelArchetypes/types'
import { hasUsableResult } from '../../../generationCanvas/runner/generationScopeFacts'
import { respectCanvasDismissals } from './storyboardAutoReference'
import { ASPECT_EXPLICIT_META_KEY } from '../../../../../electron/shared/canvas/aspectExplicit'
import { FIRST_FRAME_EMPTY_KEY, hasLegacyReferenceKeys, listPlacementInputs, referenceListPatch, REFERENCE_LIST_KEY } from '../../../../../electron/shared/canvas/canvasReferenceList'

const PRIMITIVE = new Set(['string', 'number', 'boolean'])

type ProjectionOptions = Omit<CompileShotOutboundOptions, 'mode'> & {
  frameDefault?: PlanModelChoice
  preserveCanvasImages?: boolean
  previousShot?: PlanShot
}

/** 方案上选的模型整份换进节点，返回整份新记录。清单里此刻查不到它时 planned 不带名字：节点上原来给同一个模型存下的显示名留着。 */
function writePlannedModel(meta: Record<string, unknown>, node: GenerationCanvasNode, planned: Record<string, unknown>): Record<string, unknown> {
  const keptName = planned.modelLabel ? undefined : storedModelName([node], planned.modelVendor as string | undefined, String(planned.modelKey))
  return switchNodeModelRecord(meta, keptName ? { ...planned, modelLabel: keptName } : planned, node.kind)
}

/**
 * 参考卡的编辑 → 它那张节点（描述 / 静动特征 / 模型与参数）。报价、单张生成、重生成、整批生成都用这一份：
 * 卡上写的就是发出去的（审计 A2：以前只同步提示词与特征，换了模型再点重试，节点仍用旧模型）。
 * 模型与参数由底栏显示用的同一个构造器（`storyboardComposerMeta`）给；没选模型（默认模型）就不动节点的模型。
 */
export function projectAnchorNode(anchor: PlanAnchor, node: GenerationCanvasNode, entryByKey: ReadonlyMap<string, AgentModelEntry>): Partial<GenerationCanvasNode> {
  let meta: Record<string, unknown> = { ...(node.meta || {}) }
  const planned = storyboardComposerMeta(anchor, entryByKey)
  if (planned.modelKey) meta = writePlannedModel(meta, node, planned)
  const staticFeatures = (anchor.staticFeatures || '').trim()
  const dynamicFeatures = (anchor.dynamicFeatures || '').trim()
  if (staticFeatures) meta[ANCHOR_META_KEYS.staticFeatures] = staticFeatures
  if (dynamicFeatures) meta[ANCHOR_META_KEYS.dynamicFeatures] = dynamicFeatures
  const prompt = buildAnchorSheetPrompt(anchor)
  const title = anchor.name.trim()
  return { meta, ...((node.prompt || '') !== prompt ? { prompt } : {}), ...(title && node.title !== title ? { title } : {}) }
}

/** 节点此刻记着的模型、方式、档位的参数控件（认不出档案 → null）。 */
function nodeModeControls(meta: Record<string, unknown>) {
  return shotModeControls({ modelKey: typeof meta.modelKey === 'string' ? meta.modelKey : undefined,
    modelVendor: typeof meta.modelVendor === 'string' ? meta.modelVendor : undefined,
    modeId: archetypeChoiceInMeta(meta).modeId, meta })
}

function framePlanForPart(shot: PlanShot, part: CompileShotOutboundPart) {
  if (part === 'keyframe') return openingGeneratedFramePlan(shot)
  if (typeof part !== 'object') return null
  const hit = shotFrameById(shot, part.frameId)
  return hit?.source.kind === 'generate' ? frameImagePlanFromSource(hit.source) : null
}

/** 旧卡的身份只用于定位。报价和实发与首次落卡一样，按画面选择或当前图片默认值决定发给谁。 */
export function projectFrameForGeneration(
  plan: StoryboardPlan, shot: PlanShot, node: GenerationCanvasNode,
  part: Exclude<CompileShotOutboundPart, 'shot'>, entries: ReadonlyMap<string, AgentModelEntry>, defaults: PlanModelChoice,
  onCanvas: readonly GenerationCanvasNode[],
): Partial<GenerationCanvasNode> {
  const frame = framePlanForPart(shot, part)
  if (!frame) return {}
  const frameDefault = frame.modelKey ? undefined : landedModelOf(frame, defaults)
  if (frameDefault && !frameDefault.modelKey && node.meta?.modelKey) {
    throw new Error(i18n.t('generationCommon.composer.modelUnavailable'))
  }
  const { mode } = part === 'keyframe'
    ? resolveKeyframeModel(shot, defaults)
    : resolveFrameModel(shot, part.frameId, defaults)
  assertKeyframeReferenceBindings(mode, frame.referenceBindings)
  return projectShotNode(plan, shot, node, part, entries, onCanvas, mode, { frameDefault })
}

function shouldReplaceModel(meta: Record<string, unknown>, choice: PlanModelChoice): boolean {
  const { modelKey, modelVendor, modeId, variantId } = choice
  if (meta.modelKey !== modelKey || (modelVendor && meta.modelVendor !== modelVendor)) return true
  const current = archetypeChoiceInMeta(meta)
  return Boolean((modeId && current.modeId !== modeId) || (variantId && current.variantId !== variantId))
}

/** 投影参考格和画面顺序，已有卡的手动图片输入沿用画布自己的参考列表。 */
function projectShotReferenceMetadata(
  meta: Record<string, unknown>, plan: StoryboardPlan, node: GenerationCanvasNode,
  isFramePart: boolean, compiled: ShotOutbound, onCanvas: readonly GenerationCanvasNode[],
  mode: ArchetypeMode | null, outboundOptions?: ProjectionOptions,
): void {
  const referencePatch = shotReferenceMetaPatch(mode, compiled.referenceBindings, isFramePart, node.meta)
  Object.assign(meta, referencePatch)
  if (compiled.frameOrder) meta.storyboardFrameOrder = compiled.frameOrder
  else delete meta.storyboardFrameOrder
  // An already-landed shot owns its actual image list, including deliberate empty, reordered and restored uploads.
  // Explicit plan reference writes and first materialization still use the compiled bindings.
  const previousShot = outboundOptions?.previousShot
  const prior = previousShot && compileShotOutbound(upgradeShotReferenceUrls(respectCanvasDismissals(plan, previousShot, node, onCanvas), onCanvas), 'shot', { ...outboundOptions, mode })
  const priorPatch = prior && shotReferenceMetaPatch(mode, prior.referenceBindings, false, node.meta)
  const unchangedPlanImages = priorPatch && JSON.stringify([
    priorPatch[REFERENCE_LIST_KEY], priorPatch[FIRST_FRAME_EMPTY_KEY], prior?.frameOrder,
  ]) === JSON.stringify([
    referencePatch[REFERENCE_LIST_KEY], referencePatch[FIRST_FRAME_EMPTY_KEY], compiled.frameOrder,
  ])
  if (mode && !isFramePart && (outboundOptions?.preserveCanvasImages || unchangedPlanImages) && isStoryboardOriginal(node)
    && (Array.isArray(node.meta?.[REFERENCE_LIST_KEY]) || hasLegacyReferenceKeys(node.meta))) {
    const { list, firstFrameEmpty, parked } = listPlacementInputs(node.meta, mode)
    Object.assign(meta, referenceListPatch(upgradeCanvasReferenceImages(list, parked, onCanvas), { firstFrameEmpty, preserveParkedFrom: node.meta, mode }))
    if (node.meta && 'storyboardFrameOrder' in node.meta) meta.storyboardFrameOrder = node.meta.storyboardFrameOrder
  }
}

/**
 * Shared projection for plan writes and generation; canvas overrides are never reset.
 * 方案写进节点只有这一个口：老方案里存着的小图地址在这里按 onCanvas 认回原图，调用方不用各自记得换。
 */
export function projectShotNode(
  plan: StoryboardPlan, savedShot: PlanShot, node: GenerationCanvasNode,
  part: CompileShotOutboundPart, entryByKey: ReadonlyMap<string, AgentModelEntry>,
  onCanvas: readonly GenerationCanvasNode[], mode?: ArchetypeMode | null,
  outboundOptions?: ProjectionOptions,
): Partial<GenerationCanvasNode> {
  const isFramePart = part !== 'shot'
  const shot = upgradeShotReferenceUrls(isFramePart ? savedShot : respectCanvasDismissals(plan, savedShot, node, onCanvas), onCanvas)
  const framePlan = framePlanForPart(shot, part)
  if (isFramePart && !framePlan) return {}
  const isImageShot = shot.shotKind === 'image'
  const fields = part === 'shot' ? overriddenShotFields(node) : []
  const compiled = compileShotOutbound(shot, part, part === 'shot' ? { ...outboundOptions, mode } : undefined)
  const prompt = fields.includes('prompt')
    ? upgradePromptReferenceUrls(String(effectiveShotValue(shot, node, 'prompt') ?? ''), onCanvas)
    : part === 'shot'
      ? (compiled.prompt || renderShotNodePrompt(plan, shot))
      : part === 'keyframe'
        ? renderShotKeyframePrompt(plan, shot)
        : compiled.prompt
  let meta: Record<string, unknown> = { ...(node.meta || {}) }
  const { modelKey: rowModelKey, modelVendor: rowModelVendor, modeId: chosenModeId, variantId: rowVariantId } =
    part === 'shot' ? shotModelChoice(shot, node) : outboundOptions?.frameDefault ?? modelChoiceOnNode(framePlan ?? {}, node)
  const rowModeId = part === 'shot' ? (chosenModeId ?? mode?.id) : (mode?.id ?? chosenModeId)
  const rowParams = part === 'shot'
    ? resolveShotParams(plan, shot)
    : typeof part === 'object'
      ? resolveFrameParams(plan, shot, part.frameId)
      : resolveKeyframeParams(plan, shot)
  const model = { modelKey: rowModelKey, modelVendor: rowModelVendor, modeId: rowModeId, variantId: rowVariantId }
  if (rowModelKey && (outboundOptions?.frameDefault || shouldReplaceModel(meta, model))) {
    const planned = buildPlannedNodeMeta({ ...model, params: rowParams }, entryByKey)
    if (planned) meta = writePlannedModel(meta, node, planned)
  } else {
    const controls = nodeModeControls(meta)
    const ratioControls = controls ? aspectRatioControlsOf(controls) : []
    const placed = controls ? placeAspectRatio(rowParams, ratioControls).parameters : rowParams
    const ratioKey = shapeControlKey(ratioControls)
    for (const [key, value] of Object.entries(placed)) {
      if (!PRIMITIVE.has(typeof value)) continue
      meta[key] = value
      if (key === ratioKey) meta[ASPECT_EXPLICIT_META_KEY] = true
    }
  }
  if (part === 'shot' && !isImageShot && Number.isFinite(shot.durationSec) && shot.durationSec > 0) {
    meta.duration = landedSeconds(nodeModeControls(meta), shot.durationSec)
  }
  if (part === 'shot' && isImageShot) {
    meta.imageDurationSec = effectiveShotDurationSec(shot)
  }
  if (mode !== undefined) projectShotReferenceMetadata(meta, plan, node, isFramePart, compiled, onCanvas, mode, outboundOptions)
  for (const field of fields) {
    if (field === 'prompt') continue
    const value = nodeShotField(node, field)
    if (field === 'modeId' || field === 'variantId') meta.archetype = { ...(meta.archetype as object), [field]: value }
    else meta[field.startsWith('params.') ? field.slice(7) : field] = value
  }
  const patch: { prompt?: string; meta: Record<string, unknown> } = { meta }
  if ((node.prompt || '') !== prompt) patch.prompt = prompt
  return patch
}

/**
 * 一镜按它**当前选的模型 / 模式**投影进一个已存在的节点（prompt + 参考图的落节点写入点）。
 */
export function projectShotOntoNodeByPlanMode(
  plan: StoryboardPlan,
  shot: PlanShot,
  node: GenerationCanvasNode,
  onCanvas: readonly GenerationCanvasNode[],
  part: CompileShotOutboundPart = 'shot',
  outboundOptions?: ProjectionOptions,
): Partial<GenerationCanvasNode> {
  if (part === 'keyframe' || typeof part === 'object') {
    const resolved = typeof part === 'object'
      ? resolveFrameModel(shot, part.frameId, keyframeNodeModel(node))
      : resolveKeyframeModel(shot, keyframeNodeModel(node))
    // 参考图就绪可能切换模式。这里没有实时目录，别用模型号覆盖同款节点上已经报过价的显示名。
    const entries = buildModelEntryIndex(buildAgentModelEntries(resolved.modelKey ? [{
      value: resolved.modelKey, label: storedModelName([node], resolved.modelVendor, resolved.modelKey) ?? resolved.modelKey,
      vendor: resolved.modelVendor, kind: 'image',
    }] : []))
    return projectShotNode(plan, shot, node, part, entries, onCanvas, resolved.mode)
  }
  // 用的就是节点上这个模型时，认节点上记着的档案（有的模型只有目录行上才记着是哪个档案，光凭名字认不出）。
  const choice = shotModelChoice(shot, node)
  const { modelKey, modelVendor, variantId } = choice
  const onNode = modelKey === node.meta?.modelKey && modelVendor === node.meta?.modelVendor
  const archetype = archetypeForMeta({
    ...(onNode ? node.meta : { modelKey, modelVendor }),
    archetype: { ...(onNode ? node.meta?.archetype as object : {}), ...(variantId ? { variantId } : {}) },
  })
  // 参考图就绪可能切换模式。这里没有实时目录：别用模型号覆盖同款节点上已经报过价的显示名，也别把节点上认好的档案丢了。
  const entries = buildModelEntryIndex(buildAgentModelEntries(modelKey ? [{
    value: modelKey, label: storedModelName([node], modelVendor, modelKey) ?? modelKey,
    vendor: modelVendor, kind: shot.shotKind ?? 'video', ...(archetype ? { meta: { archetypeId: archetype.id } } : {}),
  }] : []))
  const { mode } = resolveShotModeFromInputs(archetype, { ...shot, ...choice })
  return projectShotNode(plan, shot, node, 'shot', entries, onCanvas, mode, { preserveCanvasImages: true, ...outboundOptions })
}

/** 整方案落画布之后：把每一镜按当前模型 / 模式投影进它落出来的节点（nodeIdOf：clientId → 真实节点 id）。 */
export function projectPlanShotsOntoCreatedNodes(plan: StoryboardPlan, nodeIdOf: (clientId: string) => string, store: ReturnType<typeof useGenerationCanvasStore.getState>): void {
  for (const shot of plan.shots) {
    const generatedFrames = (shot.frames ?? []).filter((frame) => frame.source.kind === 'generate')
    const edgeFrameIds = new Set<string>()
    for (const frame of generatedFrames) {
      const frameNode = store.nodes.find((candidate) => candidate.id === nodeIdOf(shotFrameClientId(shot, frame.id)))
      if (frameNode) {
        edgeFrameIds.add(frame.id)
        if (!hasUsableResult(frameNode)) {
          store.updateNode(frameNode.id, projectShotOntoNodeByPlanMode(plan, shot, frameNode, store.nodes, { kind: 'frame', frameId: frame.id }), { origin: 'storyboard-projection', history: false })
        }
      }
    }
    const node = store.nodes.find((candidate) => candidate.id === nodeIdOf(stableShotId(shot)))
    if (node) {
      store.updateNode(
        node.id,
        projectShotOntoNodeByPlanMode(plan, shot, node, store.nodes, 'shot', { edgeFrameIds, preserveCanvasImages: false }),
        { origin: 'storyboard-projection', history: false },
      )
    }
    if (generatedFrames.length === 0) {
      const keyframe = store.nodes.find(candidate => candidate.id === nodeIdOf(`${stableShotId(shot)}-keyframe`))
      if (keyframe && !hasUsableResult(keyframe)) store.updateNode(keyframe.id, projectShotOntoNodeByPlanMode(plan, shot, keyframe, store.nodes, 'keyframe'), { origin: 'storyboard-projection', history: false })
    }
  }
}

/** Called only for explicit plan edits, never project hydration. Dependency supplied by the composition root. */
export function projectStoryboardDesign(design: Pick<StoryboardDesign, 'id' | 'plan'>, canvas: ReturnType<typeof useGenerationCanvasStore.getState>, before?: StoryboardPlan): void {
  const previous = new Map(before?.shots.map(shot => [stableShotId(shot), shot]))
  for (const shot of design.plan.shots) {
    const node = findShotNode(canvas.nodes, design.id, shot)
    const prior = previous.get(stableShotId(shot))
    if (node && !node.regeneratedFrom && !node.derivedFrom) canvas.updateNode(node.id, projectShotOntoNodeByPlanMode(design.plan, shot, node, canvas.nodes, 'shot', { preserveCanvasImages: false, previousShot: prior }), { origin: 'storyboard-projection', history: false })
    const generatedFrames = (shot.frames ?? []).filter((frame) => frame.source.kind === 'generate')
    if (generatedFrames.length > 0) {
      for (const frame of generatedFrames) {
        const frameNode = findShotFrameNode(canvas.nodes, design.id, shot, frame.id)
        if (frameNode && !hasUsableResult(frameNode)) {
          canvas.updateNode(frameNode.id, projectShotOntoNodeByPlanMode(design.plan, shot, frameNode, canvas.nodes, { kind: 'frame', frameId: frame.id }), { origin: 'storyboard-projection', history: false })
        }
      }
    } else {
      const keyframe = hasOpeningGeneratedFrame(shot) ? findShotKeyframeNode(canvas.nodes, design.id, shot) : null
      if (keyframe && !hasUsableResult(keyframe)) canvas.updateNode(keyframe.id, projectShotOntoNodeByPlanMode(design.plan, shot, keyframe, canvas.nodes, 'keyframe'), { origin: 'storyboard-projection', history: false })
    }
  }
}
