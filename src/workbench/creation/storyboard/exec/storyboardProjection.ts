import type { StoryboardDesign } from '../../../workbenchTypes'
import type { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { findShotNode, findShotKeyframeNode } from './storyboardNodeBinding'
import { buildAgentModelEntries } from '../../../generationCanvas/agent/availableModels'
import { buildModelEntryIndex, buildPlannedNodeMeta, replacePlannedModel } from '../../../../../electron/shared/canvas/plannedNodeMeta'
import { archetypeChoiceInMeta, resolveModelArchetype } from '../../../../../electron/shared/modelArchetypes'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { overriddenShotFields, nodeShotField } from '../../../generationCanvas/model/storyboardOverrides'
import { effectiveShotValue, keyframeNodeModel, modelChoiceOnNode, resolveKeyframeModel, shotModelChoice } from '../shotRow/shotRowModel'
import type { AgentModelEntry } from '../../../generationCanvas/agent/availableModels'
import { storedModelName } from '../../../generationCanvas/nodes/storedModelName'
import { renderShotNodePrompt, renderShotKeyframePrompt, effectiveShotDurationSec, stableShotId, type PlanAnchor, type PlanShot, type StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { hasOpeningGeneratedFrame, openingGeneratedFramePlan } from '../../../../../electron/shared/storyboard/shotFrames'
import { shotReferenceMetaPatch } from '../shotRow/shotReferenceSlots'
import { buildAnchorSheetPrompt, compileShotOutbound } from '../../../generationCanvas/agent/storyboardPromptCompiler'
import { ANCHOR_META_KEYS } from '../../../../../electron/shared/canvas/anchorBible'
import { storyboardComposerMeta } from '../shotRow/storyboardComposerModel'
import { landedSeconds, resolveKeyframeParams, resolveShotParams, shotModeControls } from '../../../generationCanvas/agent/storyboardShotScope'
import { aspectRatioControlsOf, placeAspectRatio, shapeControlKey } from '../../../../../electron/shared/aspectRatioValue'
import type { ArchetypeMode } from '../../../../../electron/shared/modelArchetypes/types'
import { hasUsableResult } from '../../../generationCanvas/runner/generationScopeFacts'
import { ASPECT_EXPLICIT_META_KEY } from '../../../../../electron/shared/canvas/aspectExplicit'

const PRIMITIVE = new Set(['string', 'number', 'boolean'])

/** 方案上选的模型整份换进节点。清单里此刻查不到它时 planned 不带名字：节点上原来给同一个模型存下的显示名留着。 */
function writePlannedModel(meta: Record<string, unknown>, node: GenerationCanvasNode, planned: Record<string, unknown>): void {
  const keptName = planned.modelLabel ? undefined : storedModelName([node], planned.modelVendor as string | undefined, String(planned.modelKey))
  replacePlannedModel(meta, keptName ? { ...planned, modelLabel: keptName } : planned)
}

/**
 * 参考卡的编辑 → 它那张节点（描述 / 静动特征 / 模型与参数）。报价、单张生成、重生成、整批生成都用这一份：
 * 卡上写的就是发出去的（审计 A2：以前只同步提示词与特征，换了模型再点重试，节点仍用旧模型）。
 * 模型与参数由底栏显示用的同一个构造器（`storyboardComposerMeta`）给；没选模型（默认模型）就不动节点的模型。
 */
export function projectAnchorNode(anchor: PlanAnchor, node: GenerationCanvasNode, entryByKey: ReadonlyMap<string, AgentModelEntry>): Partial<GenerationCanvasNode> {
  const meta: Record<string, unknown> = { ...(node.meta || {}) }
  const planned = storyboardComposerMeta(anchor, entryByKey)
  if (planned.modelKey) writePlannedModel(meta, node, planned)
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

/** Shared projection for plan writes and generation; canvas overrides are never reset. */
export function projectShotNode(
  plan: StoryboardPlan, shot: PlanShot, node: GenerationCanvasNode,
  part: 'shot' | 'keyframe', entryByKey: ReadonlyMap<string, AgentModelEntry>, mode?: ArchetypeMode | null,
): Partial<GenerationCanvasNode> {
  const framePlan = part === 'keyframe' ? openingGeneratedFramePlan(shot) : null
  if (part === 'keyframe' && !framePlan) return {}
  const isImageShot = shot.shotKind === 'image'
  const fields = part === 'shot' ? overriddenShotFields(node) : []
  const prompt = fields.includes('prompt') ? String(effectiveShotValue(shot, node, 'prompt') ?? '')
    : part === 'shot' ? renderShotNodePrompt(plan, shot) : renderShotKeyframePrompt(plan, shot)
  const meta: Record<string, unknown> = { ...(node.meta || {}) }
  const { modelKey: rowModelKey, modelVendor: rowModelVendor, modeId: chosenModeId, variantId: rowVariantId } =
    part === 'shot' ? shotModelChoice(shot, node) : modelChoiceOnNode(framePlan ?? {}, node)
  const rowModeId = part === 'shot' ? chosenModeId : mode?.id ?? chosenModeId
  // 整片默认（画幅…）与行覆盖的合并只有一个口：storyboardShotScope 的 resolver。
  // 这里曾直接读 `shot.params`，于是「继承整片默认」的行写回节点时把画幅丢了——
  // 与落画布那一处是同一个 bug 的两个出口（2026-09-12 根因合同）。
  const rowParams = part === 'shot' ? resolveShotParams(plan, shot) : resolveKeyframeParams(plan, shot)
  const { modeId: metaModeId, variantId: metaVariantId } = archetypeChoiceInMeta(meta)
  const sameModel = meta.modelKey === rowModelKey && (!rowModelVendor || meta.modelVendor === rowModelVendor)
  if (rowModelKey && (!sameModel || (rowModeId && metaModeId !== rowModeId) || (rowVariantId && metaVariantId !== rowVariantId))) {
    // 行上选的 vendor 一起递进去：同名模型来自不同供应商是两个模型（身份唯一键）。
    const planned = buildPlannedNodeMeta(
      { modelKey: rowModelKey, ...(rowModelVendor ? { modelVendor: rowModelVendor } : {}), modeId: rowModeId, variantId: rowVariantId, params: rowParams },
      entryByKey,
    )
    if (planned) writePlannedModel(meta, node, planned)
  } else {
    // 模型没换：参数直接写回节点。比例意图同样先按节点这个模式的比例控件翻成真实键（与落画布同一个判据），
    // 不然 Z-Image 节点上会多一个它不认的 `aspect_ratio`，而真正发出去的 `size` 还是旧值。
    const controls = nodeModeControls(meta)
    const ratioControls = controls ? aspectRatioControlsOf(controls) : []
    const placed = controls ? placeAspectRatio(rowParams, ratioControls).parameters : rowParams
    // 写进来的哪个键是这个模式的比例控件按控件的选项判（与落画布那一处 buildPlannedNodeMeta 同一个判据），不按键名。
    const ratioKey = shapeControlKey(ratioControls)
    for (const [key, value] of Object.entries(placed)) {
      if (!PRIMITIVE.has(typeof value)) continue
      meta[key] = value
      // 分镜写的画幅 = 明确选过（与落画布那一处 buildPlannedNodeMeta 同一条）：连线时视频比例的产品默认不改它。
      if (key === ratioKey) meta[ASPECT_EXPLICIT_META_KEY] = true
    }
  }
  if (part === 'shot' && !isImageShot && Number.isFinite(shot.durationSec) && shot.durationSec > 0) {
    meta.duration = landedSeconds(nodeModeControls(meta), shot.durationSec)
  }
  if (part === 'shot' && isImageShot) {
    meta.imageDurationSec = effectiveShotDurationSec(shot)
  }
  // 按槽参考绑定 → 节点 meta（存储键与画布同一张表 referenceSlotStorage）。请求体仍由
  // buildArchetypeInputParams 按档案的 inputKey/asArray 构造 —— 分镜侧零供应商分支（P4）。
  // 空绑定也写空值：用户刚删掉的首帧不能还留在节点上被发出去。
  if (mode !== undefined) {
    Object.assign(meta, shotReferenceMetaPatch(mode, compileShotOutbound(shot, part).referenceBindings, part === 'keyframe'))
  }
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
 * 投影方案时（projectStoryboardDesign）与 production.materialize-storyboard 落地后共用这一处，
 * 不各自解析模式——两条路上同一镜的提示词和参考图因此逐字节相同（shotOutbound.parity.test.ts）。
 */
export function projectShotOntoNodeByPlanMode(plan: StoryboardPlan, shot: PlanShot, node: GenerationCanvasNode, part: 'shot' | 'keyframe' = 'shot'): Partial<GenerationCanvasNode> {
  if (part === 'keyframe') {
    const resolved = resolveKeyframeModel(shot, keyframeNodeModel(node))
    const entries = buildModelEntryIndex(buildAgentModelEntries(resolved.modelKey ? [{ value: resolved.modelKey, label: resolved.modelKey, vendor: resolved.modelVendor, kind: 'image' }] : []))
    return projectShotNode(plan, shot, node, part, entries, resolved.mode)
  }
  const entries = buildModelEntryIndex(buildAgentModelEntries(shot.modelKey ? [{ value: shot.modelKey, label: shot.modelKey, vendor: shot.modelVendor, kind: shot.shotKind ?? 'video' }] : []))
  const profile = resolveModelArchetype({ modelKey: shot.modelKey ?? '', vendorKey: shot.modelVendor }, { variant: { variantId: shot.variantId, modelId: shot.modelKey } })
  const mode = profile?.modes.find(candidate => candidate.id === (shot.modeId ?? profile.defaultModeId)) ?? null
  return projectShotNode(plan, shot, node, 'shot', entries, mode)
}

/** 整方案落画布之后：把每一镜按当前模型 / 模式投影进它落出来的节点（nodeIdOf：clientId → 真实节点 id）。 */
export function projectPlanShotsOntoCreatedNodes(plan: StoryboardPlan, nodeIdOf: (clientId: string) => string, store: ReturnType<typeof useGenerationCanvasStore.getState>): void {
  for (const shot of plan.shots) {
    const node = store.nodes.find((candidate) => candidate.id === nodeIdOf(stableShotId(shot)))
    if (node) store.updateNode(node.id, projectShotOntoNodeByPlanMode(plan, shot, node), { origin: 'storyboard-projection', history: false })
    const keyframe = store.nodes.find(candidate => candidate.id === nodeIdOf(`${stableShotId(shot)}-keyframe`))
    if (keyframe && !hasUsableResult(keyframe)) store.updateNode(keyframe.id, projectShotOntoNodeByPlanMode(plan, shot, keyframe, 'keyframe'), { origin: 'storyboard-projection', history: false })
  }
}

/** Called only for explicit plan edits, never project hydration. Dependency supplied by the composition root. */
export function projectStoryboardDesign(design: Pick<StoryboardDesign, 'id' | 'plan'>, canvas: ReturnType<typeof useGenerationCanvasStore.getState>): void {
  for (const shot of design.plan.shots) {
    const node = findShotNode(canvas.nodes, design.id, shot)
    if (node && !node.regeneratedFrom && !node.derivedFrom) canvas.updateNode(node.id, projectShotOntoNodeByPlanMode(design.plan, shot, node), { origin: 'storyboard-projection', history: false })
    const keyframe = hasOpeningGeneratedFrame(shot) ? findShotKeyframeNode(canvas.nodes, design.id, shot) : null
    if (keyframe && !hasUsableResult(keyframe)) canvas.updateNode(keyframe.id, projectShotOntoNodeByPlanMode(design.plan, shot, keyframe, 'keyframe'), { origin: 'storyboard-projection', history: false })
  }
}
