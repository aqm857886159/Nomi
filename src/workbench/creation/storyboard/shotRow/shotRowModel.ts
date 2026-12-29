import { modeForInputs, type ModeInput } from '../../../../../electron/shared/modelArchetypes/modeForInputs'
import { SLOT_ACCEPTS } from '../../../../../electron/shared/modelArchetypes/anchorPolicy'
import type { ArchetypeReferenceSlotKind } from '../../../../../electron/shared/modelArchetypes/types'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { nodeShotField, overriddenShotFields } from '../../../generationCanvas/model/storyboardOverrides'
import type { ModelOption } from '../../../../config/models'
import { resolveModelArchetype } from '../../../../../electron/shared/modelArchetypes'
import type { ArchetypeMode, ArchetypeReferenceSlot, ModelArchetype } from '../../../../../electron/shared/modelArchetypes/types'
import type { PlanAnchor, PlanModelChoice, PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import {
  collectShotFrameBindings,
  frameImagePlanFromSource,
  hasOpeningGeneratedFrame,
  openingFramePlanOrDraft,
  shotFrameById,
  type FrameImagePlan,
} from '../../../../../electron/shared/storyboard/shotFrames'
import { visualAnchorKindOfPlan } from '../../../../../electron/shared/visualAnchorKind'
import {
  resolveShotFramesForModel,
  resolveShotModeFromInputs,
  type ResolvedShotFrameDisplay,
} from '../../../../../electron/shared/storyboard/shotFrameResolver'
import { slotAsArray } from '../../../generationCanvas/nodes/controls/archetypeMeta'
import { firstFrameEdgeSlot } from '../../../generationCanvas/runner/referenceSlots'
import { bindingsOf, type ReferenceBindingMap } from './shotReferenceSlots'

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

function resolveFrameImagePlanModel(plan: FrameImagePlan | undefined, defaults: KeyframeModelTarget = {}) {
  const target = plan?.modelKey ? plan : defaults
  const modeId = plan?.modeId ?? target.modeId
  const variantId = plan?.modelKey ? plan.variantId : target.variantId
  const archetype = resolveModelArchetype({ modelKey: target.modelKey ?? '', vendorKey: target.modelVendor }, { variant: { variantId, modelId: target.modelKey } })
  const inputs: ModeInput[] = Object.keys(plan?.referenceBindings ?? {}).flatMap(key => {
    const kind = key as ArchetypeReferenceSlotKind
    const asset = SLOT_ACCEPTS[kind]?.[0]
    return asset ? bindingsOf(plan?.referenceBindings, key).map(() => ({ slots: [kind], asset })) : []
  })
  const mode = archetype ? modeForInputs(archetype, inputs, modeId ? { modeId, chosenBy: 'unknown' } : null).mode : null
  return { modelKey: target.modelKey, modelVendor: target.modelVendor, modeId: mode?.id ?? modeId, variantId, archetype, mode }
}

/** Resolve the image prerequisite independently of the video's model. */
export function resolveKeyframeModel(shot: PlanShot, defaults: KeyframeModelTarget = {}) {
  return resolveFrameImagePlanModel(openingFramePlanOrDraft(shot) ?? undefined, defaults)
}

/** Resolve the image model for any generated frame by ID. */
export function resolveFrameModel(shot: PlanShot, frameId: string, defaults: KeyframeModelTarget = {}) {
  const frame = shotFrameById(shot, frameId)
  const plan = frame?.source.kind === 'generate' ? frameImagePlanFromSource(frame.source) : undefined
  return resolveFrameImagePlanModel(plan, defaults)
}

export function keyframeNodeModel(node: GenerationCanvasNode | null | undefined): KeyframeModelTarget {
  const archetype = node?.meta?.archetype as { modeId?: string; variantId?: string } | undefined
  return {
    modelKey: typeof node?.meta?.modelKey === 'string' ? node.meta.modelKey : undefined,
    modelVendor: typeof node?.meta?.modelVendor === 'string' ? node.meta.modelVendor : undefined,
    modeId: archetype?.modeId,
    variantId: archetype?.variantId,
  }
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
 * 这一镜「计划中的首帧」在生成时落进本模式的哪个槽；没开首帧 / 图片镜 / 本模式收不下 → null。
 *
 * 开了首帧的视频镜落画布是「首帧图节点 —first_frame 边→ 视频节点」（storyboardPlan.buildShotRowNodes），
 * 所以这里问的就是「一条首帧边落哪个槽」——判据归 `firstFrameEdgeSlot`（画布参考槽显示与容量判断同一条），
 * 不在分镜侧再写一份。首帧槽优先，没有就是 image_ref[0]（APIMart Seedance 2.0、Kling、Wan 的图生视频）。
 */
export function plannedFirstFrameSlot(
  mode: ArchetypeMode | null | undefined,
  shot: PlanShot,
): ArchetypeReferenceSlot | null {
  if (!mode || !hasOpeningGeneratedFrame(shot)) return null
  return firstFrameEdgeSlot(mode.slots)
}

/** 除绑定之外，生成时还会往槽里放东西的两条来源。 */
type RequiredSlotCredits = {
  /** 计划首帧落的槽（`plannedFirstFrameSlot`）；无 → null。 */
  plannedFirstFrame: ArchetypeReferenceSlot | null
}

/**
 * **缺必填参考**的槽——行状态（画面格「缺X参考」、批量排除、场组头计数）与参考列红态的**唯一判定**。
 * 判据只有一条：**按声明算** —— `min` 是唯一的必填信号，已绑定或生成时会供给的来源不足才缺。
 * - 计划首帧记在它生成时真正落的那个槽上（`plannedFirstFrameSlot`）。单值槽（首帧）里它和已绑定的那张
 *   至多算一个来源；数组槽（image_ref）里两者都会发出去，相加；
 * - 无模型/无档案（默认模型）→ 无契约可判，恒 []。
 *
 * 修过两次：以前「非 image_ref 的必填槽无条件返回 true」（Seedance 首帧/首尾帧、Veo 首尾帧永远红）；
 * 之后又只把计划首帧记在 first_frame 槽上——只有 image_ref 的图生视频开了首帧也永远红、进不了批量，
 * 而那张首帧生成时照样发进了 image_ref（0.22.0 回归）。
 */
function missingRequiredSlotsOf(
  mode: ArchetypeMode | null | undefined,
  bindings: ReferenceBindingMap | undefined,
  credits: RequiredSlotCredits,
  frameSlotCounts?: Readonly<Record<string, number>>,
): ArchetypeReferenceSlot[] {
  if (!mode) return []
  return mode.slots.filter((slot) => {
    if (slot.min < 1) return false
    const bound = bindingsOf(bindings, slot.kind).length
    const fromFrames = frameSlotCounts?.[slot.kind] ?? 0
    const planned = fromFrames > 0 ? fromFrames : (credits.plannedFirstFrame?.kind === slot.kind ? 1 : 0)
    const own = slotAsArray(slot) ? bound + planned : Math.max(bound, planned)
    return own < slot.min
  })
}

function includedFrameSlotCredits(
  mode: ArchetypeMode | null | undefined,
  shot: PlanShot,
): Record<string, number> | undefined {
  if (!mode || shot.shotKind === 'image' || !(shot.frames && shot.frames.length > 0)) return undefined
  const display = resolveShotFramesForModel(shot, { mode })
  const included = display.items.filter((item) => item.included)
  if (included.length === 0) return undefined
  const counts: Record<string, number> = {}
  const hasFirst = mode.slots.some((slot) => slot.kind === 'first_frame')
  const hasLast = mode.slots.some((slot) => slot.kind === 'last_frame')
  const hasImageRef = mode.slots.some((slot) => slot.kind === 'image_ref')
  if (hasFirst || hasLast) {
    const firstCount = included.some((item) => item.badge === 'first' || (item.badge !== 'last' && included.length >= 1)) ? 1 : 0
    const lastCount = included.some((item) => item.badge === 'last') ? 1 : 0
    if (hasFirst && firstCount > 0) counts.first_frame = firstCount
    if (hasLast && lastCount > 0) counts.last_frame = lastCount
  } else if (hasImageRef) {
    counts.image_ref = included.length
  }
  return counts
}

/** 镜头行的那一份：绑定 = `shot.referenceBindings`，来源 = 计划首帧与已包含的多画面。锚不再单独记功——它要算，就得摆成绑定。 */
export function missingRequiredSlots(
  mode: ArchetypeMode | null | undefined,
  shot: PlanShot,
  _anchors?: readonly PlanAnchor[],
): ArchetypeReferenceSlot[] {
  return missingRequiredSlotsOf(mode, shot.referenceBindings, {
    plannedFirstFrame: plannedFirstFrameSlot(mode, shot),
  }, includedFrameSlotCredits(mode, shot))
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
 * 一行选的模型、供应商、方式、档位，连上它在画布上那张节点：行上没点档位、模型又没换时，画布那张已经选好的那一档就是它的
 * （行上空着 ≠ 要换回默认档）。显示、行状态、写回节点都问这里，免得行上写一档、发的是另一档。
 */
export function modelChoiceOnNode(choice: PlanModelChoice, node: GenerationCanvasNode | null | undefined): PlanModelChoice {
  const { modelKey, modelVendor, modeId, variantId } = choice
  const sameModel = Boolean(modelKey) && node?.meta?.modelKey === modelKey && (!modelVendor || node?.meta?.modelVendor === modelVendor)
  const landed = sameModel && node ? nodeShotField(node, 'variantId') : undefined
  return { modelKey, modelVendor, modeId, variantId: variantId ?? (typeof landed === 'string' && landed ? landed : undefined) }
}

/** 这一镜真会用的模型选择：没在画布上改过的字段认方案，改过的认画布。 */
export function shotModelChoice(shot: PlanShot, node: GenerationCanvasNode | null | undefined): PlanModelChoice {
  const at = (field: keyof PlanModelChoice) => effectiveShotValue(shot, node, field) as string | undefined
  return modelChoiceOnNode({ modelKey: at('modelKey'), modelVendor: at('modelVendor'), modeId: at('modeId'), variantId: at('variantId') }, node)
}
