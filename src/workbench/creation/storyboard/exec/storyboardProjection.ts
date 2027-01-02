import type { StoryboardDesign } from '../../../workbenchTypes'
import type { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { findShotFrameNode, findShotNode, findShotKeyframeNode } from './storyboardNodeBinding'
import { buildAgentModelEntries } from '../../../generationCanvas/agent/availableModels'
import { buildModelEntryIndex, buildPlannedNodeMeta, plannedModelSurface } from '../../../../../electron/shared/canvas/plannedNodeMeta'
import { switchNodeModelRecord } from '../../../generationCanvas/nodes/nodeModelRecord'
import { archetypeChoiceInMeta } from '../../../../../electron/shared/modelArchetypes'
import { archetypeForMeta } from '../../../../../electron/shared/canvas/edgeAdmission'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { historicalGenerationModel, storedGenerationModel } from '../../../generationCanvas/model/historicalGenerationModel'
import { overriddenShotFields, nodeShotField } from '../../../generationCanvas/model/storyboardOverrides'
import { effectiveShotValue, effectiveStoryboardModel, resolveFrameModel, resolveKeyframeModel, shotModelChoice, type EffectiveStoryboardModel } from '../shotRow/shotRowModel'
import type { StoryboardDefaultChoice } from '../../../generationCanvas/agent/availableModels'
import type { AgentModelEntry } from '../../../generationCanvas/agent/availableModels'
import { storedModelName } from '../../../generationCanvas/nodes/storedModelName'
import { type PlanModelChoice, shotFrameClientId, renderShotNodePrompt, renderShotKeyframePrompt, effectiveShotDurationSec, stableShotId, type PlanAnchor, type PlanShot, type StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { frameImagePlanFromSource, hasOpeningGeneratedFrame, openingGeneratedFramePlan, shotFrameById } from '../../../../../electron/shared/storyboard/shotFrames'
import { resolveShotModeFromInputs } from '../../../../../electron/shared/storyboard/shotFrameResolver'
import i18n from '../../../../i18n'
import { assertKeyframeReferenceBindings, shotReferenceMetaPatch } from '../shotRow/shotReferenceSlots'
import { buildAnchorSheetPrompt, compileShotOutbound, type CompileShotOutboundOptions, type CompileShotOutboundPart } from '../../../generationCanvas/agent/storyboardPromptCompiler'
import { ANCHOR_META_KEYS } from '../../../../../electron/shared/canvas/anchorBible'
import { storyboardComposerMeta } from '../shotRow/storyboardComposerModel'
import { resolveParameterBounds, type ReferenceCounts } from '../../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { landedSeconds, resolveFrameParams, resolveKeyframeParams, resolveShotParams, shotModeControls } from '../../../generationCanvas/agent/storyboardShotScope'
import { aspectRatioControlsOf, placeAspectRatio, shapeControlKey } from '../../../../../electron/shared/aspectRatioValue'
import type { ArchetypeMode } from '../../../../../electron/shared/modelArchetypes/types'
import { hasUsableResult } from '../../../generationCanvas/runner/generationScopeFacts'
import { upgradePromptReferenceUrls, upgradeShotReferenceUrls } from './storyboardAutoReference'
import { placeShotInputs } from '../../../../../electron/shared/storyboard/shotInputPlacement'
import type { ComposerGraph } from '../../../generationCanvas/nodes/composerGraphSnapshot'
import { holdRelayFirstFrame, resolveGenerationReferences } from '../../../generationCanvas/runner/generationReferenceResolver'
import { sendArchetypeMode, sentReferenceCounts } from '../../../generationCanvas/nodes/controls/archetypeMeta'
import { normalizeReferenceListMeta } from '../../../generationCanvas/nodes/controls/referenceList'
import { ASPECT_EXPLICIT_META_KEY } from '../../../../../electron/shared/canvas/aspectExplicit'

const PRIMITIVE = new Set(['string', 'number', 'boolean'])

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
  else if (anchor.params) writeRowParameters(meta, anchor.params)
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

/** 同一个模型上行编辑覆盖所写参数；没有写的继续用卡上已有值。 */
function writeRowParameters(meta: Record<string, unknown>, params: Record<string, unknown>): void {
  const controls = nodeModeControls(meta)
  const ratioControls = controls ? aspectRatioControlsOf(controls) : []
  const placed = controls ? placeAspectRatio(params, ratioControls).parameters : params
  const ratioKey = shapeControlKey(ratioControls)
  for (const [key, value] of Object.entries(placed)) {
    if (!PRIMITIVE.has(typeof value)) continue
    meta[key] = value
    if (key === ratioKey) meta[ASPECT_EXPLICIT_META_KEY] = true
  }
}

function framePlanForPart(shot: PlanShot, part: CompileShotOutboundPart) {
  if (part === 'keyframe') return openingGeneratedFramePlan(shot)
  if (typeof part !== 'object') return null
  const hit = shotFrameById(shot, part.frameId)
  return hit?.source.kind === 'generate' ? frameImagePlanFromSource(hit.source) : null
}

/** Existing generated frames retain their real address; an unused automatic frame can use the current recommendation. */
export function projectFrameForGeneration(
  plan: StoryboardPlan, shot: PlanShot, node: GenerationCanvasNode,
  part: Exclude<CompileShotOutboundPart, 'shot'>, entries: ReadonlyMap<string, AgentModelEntry>, defaults: PlanModelChoice,
  onCanvas: readonly GenerationCanvasNode[],
): Partial<GenerationCanvasNode> {
  const frame = framePlanForPart(shot, part)
  if (!frame) return {}
  const resolved = part === 'keyframe'
    ? resolveKeyframeModel(shot, defaults, node)
    : resolveFrameModel(shot, part.frameId, defaults, node)
  if (resolved.requiresModelSelection || !resolved.modelKey) throw new Error(i18n.t('generationCommon.composer.modelUnavailable'))
  assertKeyframeReferenceBindings(resolved.mode, frame.referenceBindings)
  return projectShotNode(plan, shot, node, part, entries, onCanvas, resolved.mode, { frameChoice: resolved, requireModelIdentity: true })
}

function shouldReplaceModel(meta: Record<string, unknown>, choice: PlanModelChoice): boolean {
  const { modelKey, modelVendor, modeId, variantId } = choice
  if (meta.modelKey !== modelKey || (modelVendor && meta.modelVendor !== modelVendor)) return true
  const current = archetypeChoiceInMeta(meta)
  return Boolean((modeId && current.modeId !== modeId) || (variantId && current.variantId !== variantId))
}

/** 画布明确覆盖的参数才属于画布；保留未投影、未收窄的行意图。 */
export function rawShotParameters(plan: StoryboardPlan, shot: PlanShot, node?: GenerationCanvasNode | null): Record<string, unknown> {
  const raw = { ...resolveShotParams(plan, shot) }
  if (shot.shotKind !== 'image' && shot.durationSec > 0) raw.duration = shot.durationSec
  if (node) {
    for (const field of overriddenShotFields(node)) {
      if (field.startsWith('params.')) raw[field.slice(7)] = nodeShotField(node, field)
    }
  }
  return raw
}

function numericParameterIssue(mode: ArchetypeMode, raw: Record<string, unknown>, counts?: ReferenceCounts): string | undefined {
  const { changes, unavailable } = resolveParameterBounds(mode.params, raw, counts, 'numeric')
  const change = changes[0]
  if (unavailable || (change && change.to === undefined)) return i18n.t('generationCommon.parameters.chooseBeforeSend')
  if (change) return i18n.t('generationCommon.parameters.adjustBeforeSend', { from: String(change.from), to: String(change.to) })
}

/** 旧行没有方式时，先认当前节点的模型，否则认随后落卡的默认模型；未知中转从真实目录认档案。 */
export function resolveShotParameterMode(
  shot: PlanShot, node?: GenerationCanvasNode | null, fallback: PlanModelChoice = {}, entries?: ReadonlyMap<string, AgentModelEntry>,
): ArchetypeMode | null {
  const choice = shotModelChoice(shot, node, fallback)
  if (choice.requiresModelSelection || !choice.modelKey) return null
  const onNode = node?.meta?.modelKey === choice.modelKey && (!choice.modelVendor || node.meta?.modelVendor === choice.modelVendor)
  const modelVendor = choice.modelVendor ?? (onNode ? node?.meta?.modelVendor as string | undefined : undefined)
  const archetype = (entries && plannedModelSurface({ ...choice, modelKey: choice.modelKey, modelVendor }, entries)?.archetype)
    ?? archetypeForMeta({ ...(onNode ? node?.meta : {}), modelKey: choice.modelKey, modelVendor,
      archetype: { ...(onNode ? node?.meta?.archetype as object : {}), variantId: choice.variantId } })
  return resolveShotModeFromInputs(archetype, { ...shot, ...choice, modelVendor }).mode
}

/** 行上原数的检查，按实际落槽参考数量限制预算；已落的默认模型也有档案可查。 */
export function shotParameterIssue(
  plan: StoryboardPlan, shot: PlanShot, mode: ArchetypeMode | null, node?: GenerationCanvasNode | null,
): string | undefined {
  const actualMode = mode ?? resolveShotParameterMode(shot, node)
  if (!actualMode) return
  return numericParameterIssue(actualMode, rawShotParameters(plan, shot, node), placeShotInputs(shot, actualMode).counts)
}

/** 付费草稿保留原数，依实际目标的模型档案和将发送的参考槽计数复核。落位、报价仍可展示投影建议值。 */
export function draftParameterIssue(
  node: GenerationCanvasNode, graph: ComposerGraph, raw: Record<string, unknown>,
): string | undefined {
  const meta = node.meta ?? {}
  const archetype = archetypeForMeta(meta)
  if (!archetype) return
  const references = resolveGenerationReferences(node, graph)
  holdRelayFirstFrame(references)
  const mode = sendArchetypeMode(archetype, node, references)
  const listMeta = normalizeReferenceListMeta(meta, mode) ?? meta
  const counts = sentReferenceCounts(listMeta, mode, references)
  return numericParameterIssue(mode, { ...meta, ...raw }, counts)
}

/** 这一部分要发的那段词：画布上改过的镜头词优先；整镜、首帧各有渲染，别的画面用它自己的词。 */
function projectedPrompt(
  plan: StoryboardPlan, shot: PlanShot, node: GenerationCanvasNode, part: CompileShotOutboundPart, compiled: string, onCanvas: readonly GenerationCanvasNode[],
): string {
  if (part === 'keyframe') return renderShotKeyframePrompt(plan, shot)
  if (part !== 'shot') return compiled
  return overriddenShotFields(node).includes('prompt')
    ? upgradePromptReferenceUrls(String(effectiveShotValue(shot, node, 'prompt') ?? ''), onCanvas)
    : compiled || renderShotNodePrompt(plan, shot)
}

function writeShotLength(meta: Record<string, unknown>, shot: PlanShot): void {
  if (shot.shotKind === 'image') meta.imageDurationSec = effectiveShotDurationSec(shot)
  else if (Number.isFinite(shot.durationSec) && shot.durationSec > 0) meta.duration = landedSeconds(nodeModeControls(meta), shot.durationSec)
}

function authoredPartParams(plan: StoryboardPlan, shot: PlanShot, part: CompileShotOutboundPart): Record<string, unknown> {
  if (part === 'shot') return resolveShotParams(plan, shot)
  return part === 'keyframe' ? resolveKeyframeParams(plan, shot) : resolveFrameParams(plan, shot, part.frameId)
}

/**
 * Shared projection for plan writes and generation; canvas overrides are never reset.
 * 方案写进节点只有这一个口：老方案里存着的小图地址在这里按 onCanvas 认回原图，调用方不用各自记得换。
 */
export function projectShotNode(
  plan: StoryboardPlan, savedShot: PlanShot, node: GenerationCanvasNode,
  part: CompileShotOutboundPart, entryByKey: ReadonlyMap<string, AgentModelEntry>,
  onCanvas: readonly GenerationCanvasNode[], mode?: ArchetypeMode | null,
  outboundOptions?: Omit<CompileShotOutboundOptions, 'mode'> & { frameChoice?: EffectiveStoryboardModel; shotDefault?: StoryboardDefaultChoice; requireModelIdentity?: boolean },
): Partial<GenerationCanvasNode> {
  const shot = upgradeShotReferenceUrls(savedShot, onCanvas)
  const isFramePart = part !== 'shot'
  const framePlan = framePlanForPart(shot, part)
  if (isFramePart && !framePlan) return {}
  const fields = part === 'shot' ? overriddenShotFields(node) : []
  const compiled = compileShotOutbound(shot, part, part === 'shot' ? { ...outboundOptions, mode } : undefined)
  const prompt = projectedPrompt(plan, shot, node, part, compiled.prompt, onCanvas)
  let meta: Record<string, unknown> = { ...(node.meta || {}) }
  const choice = part === 'shot'
    ? shotModelChoice(shot, node, outboundOptions?.shotDefault ?? storedGenerationModel(meta))
    : outboundOptions?.frameChoice ?? effectiveStoryboardModel(framePlan ?? {}, node, storedGenerationModel(meta))
  if (outboundOptions?.requireModelIdentity && choice.requiresModelSelection) throw new Error(i18n.t('generationCommon.composer.modelUnavailable'))
  const { modelKey: rowModelKey, modelVendor: rowModelVendor, modeId: chosenModeId, variantId: rowVariantId } = choice
  const rowModeId = part === 'shot' ? (chosenModeId ?? mode?.id) : (mode?.id ?? chosenModeId)
  const rowParams = { ...(choice.starterResolution ? { resolution: choice.starterResolution } : {}), ...authoredPartParams(plan, shot, part) }
  const model = { modelKey: rowModelKey, modelVendor: rowModelVendor, modeId: rowModeId, variantId: rowVariantId }
  if (!choice.requiresModelSelection && rowModelKey && shouldReplaceModel(meta, model)) {
    const modelAuto = choice.modelAuto === true || (meta.modelAuto === true && !historicalGenerationModel(node) && !(part === 'shot' ? shot.modelKey : framePlan?.modelKey))
    const planned = buildPlannedNodeMeta({ ...model, params: rowParams, modelAuto }, entryByKey)
    if (planned) meta = writePlannedModel(meta, node, planned)
  } else {
    writeRowParameters(meta, rowParams)
  }
  if (part === 'shot') writeShotLength(meta, shot)
  if (mode !== undefined && !(isFramePart && !mode && (!choice.modelKey || choice.requiresModelSelection))) {
    Object.assign(meta, shotReferenceMetaPatch(mode, compiled.referenceBindings, isFramePart))
    if (compiled.frameOrder) meta.storyboardFrameOrder = compiled.frameOrder
    else delete meta.storyboardFrameOrder
  }
  for (const field of fields) {
    if (field === 'prompt' || field === 'modelKey' || field === 'modelVendor' || field === 'modeId' || field === 'variantId') continue
    meta[field.startsWith('params.') ? field.slice(7) : field] = nodeShotField(node, field)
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
  outboundOptions?: Omit<CompileShotOutboundOptions, 'mode'>,
): Partial<GenerationCanvasNode> {
  if (part === 'keyframe' || typeof part === 'object') {
    const resolved = typeof part === 'object'
      ? resolveFrameModel(shot, part.frameId, storedGenerationModel(node.meta), node)
      : resolveKeyframeModel(shot, storedGenerationModel(node.meta), node)
    // 参考图就绪可能切换模式。这里没有实时目录，别用模型号覆盖同款节点上已经报过价的显示名。
    const entries = buildModelEntryIndex(buildAgentModelEntries(resolved.modelKey ? [{
      value: resolved.modelKey, label: storedModelName([node], resolved.modelVendor, resolved.modelKey) ?? resolved.modelKey,
      vendor: resolved.modelVendor, kind: 'image',
    }] : []))
    return projectShotNode(plan, shot, node, part, entries, onCanvas, resolved.mode, { frameChoice: resolved })
  }
  // 用的就是节点上这个模型时，认节点上记着的档案（有的模型只有目录行上才记着是哪个档案，光凭名字认不出）。
  const choice = shotModelChoice(shot, node, storedGenerationModel(node.meta))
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
  return projectShotNode(plan, shot, node, 'shot', entries, onCanvas, mode, outboundOptions)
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
        projectShotOntoNodeByPlanMode(plan, shot, node, store.nodes, 'shot', edgeFrameIds.size > 0 ? { edgeFrameIds } : undefined),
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
export function projectStoryboardDesign(design: Pick<StoryboardDesign, 'id' | 'plan'>, canvas: ReturnType<typeof useGenerationCanvasStore.getState>): void {
  for (const shot of design.plan.shots) {
    const node = findShotNode(canvas.nodes, design.id, shot)
    if (node && !node.regeneratedFrom && !node.derivedFrom) canvas.updateNode(node.id, projectShotOntoNodeByPlanMode(design.plan, shot, node, canvas.nodes), { origin: 'storyboard-projection', history: false })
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
