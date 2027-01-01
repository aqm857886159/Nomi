import { modeForInputs, type ModeInput } from '../../../../../electron/shared/modelArchetypes/modeForInputs'
import { SLOT_ACCEPTS } from '../../../../../electron/shared/modelArchetypes/anchorPolicy'
import type { ArchetypeReferenceSlotKind } from '../../../../../electron/shared/modelArchetypes/types'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { historicalGenerationModel, storedGenerationModel } from '../../../generationCanvas/model/historicalGenerationModel'
import { nodeShotField, overriddenShotFields } from '../../../generationCanvas/model/storyboardOverrides'
import type { ModelOption } from '../../../../config/models'
import { findModelOptionByIdentifier } from '../../../../config/modelOptionResolvers'
import { peekCatalogModelOptions } from '../../../../config/modelCatalogCache'
import { peekVendorPreferenceOrder } from '../../../common/useVendorPreference'
import { resolveModelArchetype } from '../../../../../electron/shared/modelArchetypes'
import type { ArchetypeMode, ArchetypeReferenceSlot, ModelArchetype } from '../../../../../electron/shared/modelArchetypes/types'
import type { StoryboardDefaultChoice } from '../../../generationCanvas/agent/availableModels'
import type { PlanAnchor, PlanModelChoice, PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import {
  collectShotFrameBindings,
  frameImagePlanFromSource,
  openingFramePlanOrDraft,
  shotFrameById,
  type FrameImagePlan,
} from '../../../../../electron/shared/storyboard/shotFrames'
import { visualAnchorKindOfPlan } from '../../../../../electron/shared/visualAnchorKind'
import {
  resolveShotModeFromInputs,
  type ResolvedShotFrameDisplay,
} from '../../../../../electron/shared/storyboard/shotFrameResolver'
import { placedInSlot, placeShotInputs } from '../../../../../electron/shared/storyboard/shotInputPlacement'
import { bindingsOf } from './shotReferenceSlots'

/**
 * 分镜行的**纯 derive 层**（v5 表形态）：画面格红态与参考区三形态都从「该行模型的档案 mode」
 * 推出来，与渲染解耦、可单测。storyboardPlanEdits 管 plan 的编辑，这里管「plan × 模型档案」的
 * 只读投影——档案是另一个真相源（P4 通用第一：按 slot 声明渲染，不为具体模型写 if）。
 */

/**
 * 解析该镜当前生效的档案 mode 与画面参与集合（单一主人：`resolveShotModeFromInputs` → `modeForInputs`）：
 * - 用户明确选过 `modeId`：听用户的，画面按该模式能力标「这次不发」；
 * - 未选过 `modeId`：按这一镜这次会发的画面（含待出图）与行上参考现算，行显示、报价、真发共用同一结果。
 */
export function resolveShotArchetypeMode(
  modelOption: ModelOption | null | undefined,
  shot: Readonly<Pick<PlanModelChoice, 'modeId' | 'variantId'>>
    & Partial<Pick<PlanShot, 'shotKind' | 'frames' | 'endpointChoice' | 'modelKey' | 'modelVendor' | 'referenceBindings'>>,
): { archetype: ModelArchetype; mode: ArchetypeMode; frameDisplay: ResolvedShotFrameDisplay } | null {
  if (!modelOption) return null
  const archetype = resolveModelArchetype({
    modelKey: modelOption.modelKey || modelOption.value,
    modelAlias: modelOption.modelAlias,
    vendorKey: modelOption.vendor,
    meta: modelOption.meta,
  }, { variant: { variantId: shot.variantId, modelId: modelOption.modelKey || modelOption.value } })
  if (!archetype) return null
  const { mode, frameDisplay } = resolveShotModeFromInputs(archetype, {
    ...shot,
    modelKey: shot.modelKey ?? modelOption.modelKey ?? modelOption.value,
    modelVendor: shot.modelVendor ?? modelOption.vendor,
  })
  if (!mode) return null
  return { archetype, mode, frameDisplay }
}

export function keyframePromptId(shotKey: string): string {
  return `keyframe:${shotKey}`
}

export function framePromptId(shotKey: string, frameId: string): string {
  return `frame:${shotKey}:${frameId}`
}

export function transitionPromptId(shotKey: string, fromFrameId: string, toFrameId: string): string {
  return `transition:${shotKey}:${fromFrameId}:${toFrameId}`
}

type KeyframeModelTarget = Pick<FrameImagePlan, 'modelKey' | 'modelVendor' | 'modeId' | 'variantId'>
export type EffectiveStoryboardModel = StoryboardDefaultChoice & { requiresModelSelection?: true }

export function resolveFrameImagePlanModel(plan: FrameImagePlan | undefined, defaults: KeyframeModelTarget = {}, node?: GenerationCanvasNode | null, option?: ModelOption | null) {
  const target = effectiveStoryboardModel(plan ?? {}, node, defaults)
  const { modeId, variantId } = target
  const archetype = target.requiresModelSelection ? null : resolveModelArchetype({ modelKey: target.modelKey ?? '', vendorKey: target.modelVendor, modelAlias: option?.modelAlias, meta: option?.meta }, { variant: { variantId, modelId: target.modelKey } })
  const inputs: ModeInput[] = Object.keys(plan?.referenceBindings ?? {}).flatMap(key => {
    const kind = key as ArchetypeReferenceSlotKind
    const asset = SLOT_ACCEPTS[kind]?.[0]
    return asset ? bindingsOf(plan?.referenceBindings, key).map(() => ({ slots: [kind], asset })) : []
  })
  const mode = archetype ? modeForInputs(archetype, inputs, modeId ? { modeId, chosenBy: 'unknown' } : null).mode : null
  return { ...target, modeId: mode?.id ?? modeId, archetype, mode }
}

/** Resolve the image prerequisite independently of the video's model. */
export function resolveKeyframeModel(shot: PlanShot, defaults: KeyframeModelTarget = {}, node?: GenerationCanvasNode | null) {
  return resolveFrameImagePlanModel(openingFramePlanOrDraft(shot) ?? undefined, defaults, node)
}

/** Resolve the image model for any generated frame by ID. */
export function resolveFrameModel(shot: PlanShot, frameId: string, defaults: KeyframeModelTarget = {}, node?: GenerationCanvasNode | null) {
  const frame = shotFrameById(shot, frameId)
  const plan = frame?.source.kind === 'generate' ? frameImagePlanFromSource(frame.source) : undefined
  return resolveFrameImagePlanModel(plan, defaults, node)
}

/** 这一行参考列里摆着的绑定，是不是来自这张锚（binding.anchorId）。「引用」只有这一种读法：看得见的绑定。 */
export function shotBindsAnchor(shot: PlanShot, anchorId: string): boolean {
  const shotBindings = Object.values(shot.referenceBindings ?? {}).flatMap((bindings) => (Array.isArray(bindings) ? bindings : []))
  return [...shotBindings, ...collectShotFrameBindings(shot)].some((binding) => binding?.anchorId === anchorId && Boolean(binding.url))
}

/**
 * 该镜引用的视觉锚 = 行上参考列里真摆着的、来自某张锚的绑定。
 * 以前读的是 shot.anchorIds——那个关系发出去时会被展开成看不见的追加与参考边（「巨龙」变人物的成因）；
 * 现在 anchorIds 不产生任何作用，等待 / 锁定 / 参考已变这些行状态只认看得见的绑定。
 */
export function referencedVisualAnchors(shot: PlanShot, anchors: readonly PlanAnchor[]): PlanAnchor[] {
  return anchors.filter((anchor) => visualAnchorKindOfPlan(anchor) !== null && shotBindsAnchor(shot, anchor.id))
}

/**
 * **缺必填参考**的槽——行状态（画面格「缺X参考」、批量排除、场组头计数）与参考列红态的**唯一判定**。
 * 判据只有一条：**按声明算** —— `min` 是唯一的必填信号；这次真会进这一格的（画面 + 参考，`placeShotInputs`，
 * 和发出去的是同一次计算）不够数才缺。待生成的画面也算：它会先出好再送进来。
 * 无模型/无档案（默认模型）→ 无契约可判，恒 []。
 */
export function missingRequiredSlots(
  mode: ArchetypeMode | null | undefined,
  shot: PlanShot,
  _anchors?: readonly PlanAnchor[],
): ArchetypeReferenceSlot[] {
  if (!mode) return []
  const placement = placeShotInputs(shot, mode)
  return mode.slots.filter((slot) => placedInSlot(placement, slot.kind) < slot.min)
}

// 参考列的视图模型**不在这一层**：v6 改成「一个槽一个格」之后它由 `shotReferenceCells.ts` 拥有
// （v5 的 `referenceZoneView` / `ReferenceZoneView` 已随本次改版删除——它把数组槽的每一张素材
// 都摊成一个 tile，正是行高被撑爆的成因，见合同 §4.1 规则①）。

/** Single owner: unmarked fields belong to the plan; marked fields belong to the original canvas node. */
export function effectiveShotValue(shot: PlanShot, node: GenerationCanvasNode | null | undefined, field: string): unknown {
  if (node && overriddenShotFields(node).includes(field)) return nodeShotField(node, field)
  if (field.startsWith('params.')) return shot.params?.[field.slice(7)]
  return shot[field as keyof PlanShot]
}

/**
 * 老镜头只记了型号、没记哪一家：落哪家和模型框、真发是同一把尺（只有一家接着就是那家；几家都接着按用户排的顺序）。
 * 一家都没接、或目录还没读到 → undefined，不猜。
 */
function vendorForChoice({ modelKey, modelVendor }: EffectiveStoryboardModel): string | undefined {
  if (!modelKey || modelVendor) return modelVendor
  const options = (['image', 'video'] as const).flatMap(kind => peekCatalogModelOptions(kind, 'any-published') ?? [])
  return findModelOptionByIdentifier(options, modelKey, undefined, peekVendorPreferenceOrder())?.vendor
}

/**
 * 这一行此刻按哪个型号、哪一家算：行状态、模型框、报价、点头、落节点都读这一份。
 * 只差「哪一家」时当场算出来亮着（只读，不写盘；他点了生成，那一家才随节点写下），按钮因此不会按不动。
 */
export function effectiveStoryboardModel(
  row: PlanModelChoice, node?: GenerationCanvasNode | null, defaults: StoryboardDefaultChoice = {},
): EffectiveStoryboardModel {
  const recorded = recordedStoryboardModel(row, node, defaults)
  const modelVendor = vendorForChoice(recorded)
  if (!modelVendor || modelVendor === recorded.modelVendor) return recorded
  const { requiresModelSelection: _vendorWasMissing, ...choice } = recorded
  return { ...choice, modelVendor }
}

/** The latest explicit model address and the latest produced address are both atomic.
 * Older unmarked picker values remain evidence; only a new blank card or a marked unused automatic card follows a new suggestion. */
function recordedStoryboardModel(
  row: PlanModelChoice, node: GenerationCanvasNode | null | undefined, defaults: StoryboardDefaultChoice,
): EffectiveStoryboardModel {
  const fields = overriddenShotFields(node)
  const saved = storedGenerationModel(node?.meta)
  const historic = historicalGenerationModel(node)
  const nodeModelOverride = fields.includes('modelKey') || fields.includes('modelVendor')
  const manualNode = node?.meta?.modelAuto === false && node.meta?.modelFromDefault !== true
  const chosen = nodeModelOverride ? saved : row.modelKey || row.modelVendor ? row : manualNode ? saved : null
  if (chosen) return explicitModel(chosen, { fields, saved, historic })
  if (historic) {
    const { modelKey, modelVendor, modeId, variantId } = historic
    const onSaved = saved.modelKey === modelKey && saved.modelVendor === modelVendor
    return {
      modelKey, modelVendor, modeId: fields.includes('modeId') && onSaved ? saved.modeId : row.modeId ?? modeId,
      variantId: fields.includes('variantId') && onSaved ? saved.variantId : variantId,
      ...(!modelKey || !modelVendor || historic.source === 'unknown' ? { requiresModelSelection: true } : {}),
    }
  }
  return unproducedModel(row, node, saved, defaults)
}

/** 他亲自选过的那一个：缺的那一家、方式、档位只从同一个型号的出片记录和卡上补。 */
function explicitModel(
  chosen: PlanModelChoice,
  known: { fields: readonly string[]; saved: PlanModelChoice; historic: ReturnType<typeof historicalGenerationModel> },
): EffectiveStoryboardModel {
  if (!chosen.modelKey) return { ...chosen, requiresModelSelection: true }
  const same = (other: PlanModelChoice | null | undefined): PlanModelChoice =>
    other && other.modelKey === chosen.modelKey && (!chosen.modelVendor || other.modelVendor === chosen.modelVendor) ? other : {}
  const historic = same(known.historic)
  const landed = same(known.saved)
  const modelVendor = chosen.modelVendor ?? historic.modelVendor ?? landed.modelVendor
  const onCard = (field: 'modeId' | 'variantId') => Boolean(landed.modelKey) && known.fields.includes(field)
  return {
    modelKey: chosen.modelKey, modelVendor,
    modeId: onCard('modeId') ? landed.modeId : chosen.modeId ?? historic.modeId,
    variantId: onCard('variantId') ? landed.variantId : chosen.variantId ?? historic.variantId ?? landed.variantId,
    ...(!modelVendor || (known.historic?.source === 'unknown' && !chosen.modelVendor) ? { requiresModelSelection: true } : {}),
  }
}

/** 没选过、也没出过片的卡：先认最近一次发出去的，再认卡上存着的，都没有才跟默认。 */
function unproducedModel(
  row: PlanModelChoice, node: GenerationCanvasNode | null | undefined, saved: PlanModelChoice, defaults: StoryboardDefaultChoice,
): EffectiveStoryboardModel {
  const runs = [...(node?.runs ?? [])].sort((a, b) => b.startedAt - a.startedAt)
  const lastRun = runs[0]
  const lastAddressedRun = runs.find(run => run.attempt !== undefined)
  if (lastAddressedRun) {
    const attempt = lastAddressedRun.attempt
    const modelKey = typeof attempt?.modelKey === 'string' ? attempt.modelKey.trim() : undefined
    const modelVendor = typeof attempt?.vendorKey === 'string' ? attempt.vendorKey.trim() : undefined
    if (!modelKey || !modelVendor) return { modelKey, modelVendor, requiresModelSelection: true }
    const onSaved = modelKey === saved.modelKey && modelVendor === saved.modelVendor
    return { modelKey, modelVendor, modeId: row.modeId ?? (onSaved ? saved.modeId : undefined), variantId: onSaved ? saved.variantId : undefined }
  }
  // With no outcome, no chosen or saved address and no run attempt, a closed error record may have failed before model selection.
  // This is a new request at the current quoted recommendation; running/recoverable records still belong to the existing task.
  const hasSavedAddress = Boolean(saved.modelKey || saved.modelVendor)
  if (!hasSavedAddress) {
    const idle = (!node?.status || node.status === 'idle') && !lastRun
    const terminalError = node?.status === 'error' && runs.every(run => run.status === 'error' || run.status === 'cancelled')
    return idle || terminalError
      ? { ...defaults, modeId: row.modeId ?? defaults.modeId }
      : { requiresModelSelection: true }
  }
  const followsDefault = !lastRun && (!node?.status || node.status === 'idle') && Boolean(node?.meta?.modelAuto === true || node?.meta?.modelFromDefault === true)
  if (followsDefault && saved.modelKey && saved.modelVendor) return { ...defaults, modeId: row.modeId ?? defaults.modeId }
  return { ...saved, modeId: row.modeId ?? saved.modeId, ...(!saved.modelKey || !saved.modelVendor ? { requiresModelSelection: true } : {}) }
}

/** One effective identity feeds row status, the selector, the quoted request and the eventual node. */
export function shotModelChoice(shot: PlanShot, node: GenerationCanvasNode | null | undefined, defaults: StoryboardDefaultChoice = {}): EffectiveStoryboardModel {
  return effectiveStoryboardModel(shot, node, defaults)
}

export function shotModelOption(
  options: readonly ModelOption[], shot: PlanShot, node: GenerationCanvasNode | null | undefined, defaultModel: ModelOption | null | undefined,
): ModelOption | null {
  const choice = shotModelChoice(shot, node, defaultModel ? { modelKey: defaultModel.modelKey ?? defaultModel.value, modelVendor: defaultModel.vendor } : {})
  return effectiveStoryboardModelOption(options, choice, peekVendorPreferenceOrder())
}

export function effectiveStoryboardModelOption(
  options: readonly ModelOption[], choice: EffectiveStoryboardModel, orderedVendorKeys: readonly string[],
): ModelOption | null {
  if (choice.requiresModelSelection) return null
  return findModelOptionByIdentifier(options, choice.modelKey, choice.modelVendor, orderedVendorKeys)
}
