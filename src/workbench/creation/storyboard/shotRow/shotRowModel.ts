import type React from 'react'
import { isMacPlatform } from '../../../../design/platformShortcut'
import { isShortcutTextTarget } from '../../../shortcutSurface'
import { modeForInputs, type ModeInput } from '../../../../../electron/shared/modelArchetypes/modeForInputs'
import { SLOT_ACCEPTS } from '../../../../../electron/shared/modelArchetypes/anchorPolicy'
import type { ArchetypeReferenceSlotKind } from '../../../../../electron/shared/modelArchetypes/types'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { nodeShotField, overriddenShotFields } from '../../../generationCanvas/model/storyboardOverrides'
import type { ModelOption } from '../../../../config/models'
import { findModelOptionByIdentifier } from '../../../../config/modelOptionResolvers'
import { peekVendorPreferenceOrder } from '../../../common/useVendorPreference'
import { resolveModelArchetype } from '../../../../../electron/shared/modelArchetypes'
import type { ArchetypeMode, ArchetypeReferenceSlot, ModelArchetype } from '../../../../../electron/shared/modelArchetypes/types'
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
 * 一行选的模型、供应商、方式、档位，连上它在画布上那张节点：行上没点档位、模型又没换时，画布那张已经选好的那一档就是它的
 * （行上空着 ≠ 要换回默认档）。显示、行状态、写回节点都问这里，免得行上写一档、发的是另一档。
 */
export function modelChoiceOnNode(choice: PlanModelChoice, node: GenerationCanvasNode | null | undefined): PlanModelChoice {
  const { modelKey, modelVendor, modeId, variantId } = choice
  const sameModel = Boolean(modelKey) && node?.meta?.modelKey === modelKey && (!modelVendor || node?.meta?.modelVendor === modelVendor)
  const landed = sameModel && node ? nodeShotField(node, 'variantId') : undefined
  return { modelKey, modelVendor, modeId, variantId: variantId ?? (typeof landed === 'string' && landed ? landed : undefined) }
}

/**
 * 这一镜真会用的模型选择：没在画布上改过的字段认方案，改过的认画布；
 * 行上没选模型、已经落过画布的，就是那张节点上的模型（落画布时用的默认模型）。
 */
export function shotModelChoice(shot: PlanShot, node: GenerationCanvasNode | null | undefined): PlanModelChoice {
  const at = (field: keyof PlanModelChoice) => effectiveShotValue(shot, node, field) as string | undefined
  const chosen = { modelKey: at('modelKey'), modelVendor: at('modelVendor') }
  const { modelKey, modelVendor } = chosen.modelKey ? chosen : (node?.meta ?? {}) as PlanModelChoice
  return modelChoiceOnNode({ modelKey, modelVendor, modeId: at('modeId'), variantId: at('variantId') }, node)
}

/** 上面那个选择在清单里的那一项；还没落过画布、也没选模型的，是默认模型。 */
export function shotModelOption(
  options: readonly ModelOption[], shot: PlanShot, node: GenerationCanvasNode | null | undefined, defaultModel: ModelOption | null | undefined,
): ModelOption | null {
  const { modelKey, modelVendor } = shotModelChoice(shot, node)
  return modelKey ? findModelOptionByIdentifier(options, modelKey, modelVendor, peekVendorPreferenceOrder()) : defaultModel ?? null
}

const ENTER_BELONGS_TO_CONTROL =
  'input, textarea, select, button, a[href], [contenteditable="true"], [role="button"], [role="combobox"], [role="option"], [role="switch"]'

export function handleShotRowKey(
  event: React.KeyboardEvent<HTMLElement>,
  platform: string,
  actions: { onKeyboardMove?: (delta: -1 | 1) => void; onKeyboardFocus?: (delta: -1 | 1) => void },
) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || isShortcutTextTarget(event.target)) return
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    const action = event.altKey ? actions.onKeyboardMove : actions.onKeyboardFocus
    if (action) {
      event.preventDefault()
      action(event.key === 'ArrowUp' ? -1 : 1)
    }
    return
  }
  if (event.key !== 'Enter') return
  if (event.metaKey || event.ctrlKey) {
    if (!(isMacPlatform(platform) ? event.metaKey : event.ctrlKey) || event.repeat) return
    event.preventDefault()
    event.currentTarget.querySelector<HTMLButtonElement>(
      'button[data-storyboard-generate-state="idle"]:enabled:not([aria-disabled="true"]), button[data-shot-frame-generate]:enabled:not([aria-disabled="true"])',
    )?.click()
  } else if (!(event.target instanceof HTMLElement && event.target.closest(ENTER_BELONGS_TO_CONTROL))) {
    event.preventDefault()
    event.currentTarget.querySelector<HTMLElement>('[data-prompt-box="true"] [contenteditable="true"]')?.focus()
  }
}
