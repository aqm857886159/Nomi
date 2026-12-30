import { resolveModelArchetype } from '../modelArchetypes'
import { SLOT_ACCEPTS } from '../modelArchetypes/anchorPolicy'
import { modeForInputs, type ModeInput } from '../modelArchetypes/modeForInputs'
import type { ArchetypeMode, ArchetypeReferenceSlotKind, ModelArchetype } from '../modelArchetypes/types'
import type { ShotFrame, ShotFrameFields } from './shotFrames'

/**
 * 分镜多画面的只读解析层（单一规则主人，按模型档案实时推导，不硬编码供应商或模型名）。
 *
 * 从 `ModelArchetype` 的模式槽声明推导出：
 * - 时间关键帧语义（仅首帧 / 首尾两帧 / 有序多帧 / 带段间过渡的有序多帧 / 不支持时间帧）
 * - 合法上限与下限（未知上限时为 `null`）
 * - 当前这一镜每张画面的展示序号、参与状态、首/尾/这次不发角标、相邻过渡对
 */

export type TemporalFrameSemantics = 'first' | 'endpoints' | 'ordered' | 'ordered-transitions' | 'none'

export type TemporalFrameCapability = {
  semantics: TemporalFrameSemantics
  minFrames: number
  /** `null` 表示未声明固定上限（如未知模型或无上限多帧模型），显示已写数量即可。 */
  maxFrames: number | null
  supportsTransitions: boolean
  /** 对应的多帧或首尾模式 ID（用于写入 `endpointChoice.modeId`）。 */
  frameModeId: string
  /** 是否存在独立的 `first_frame` / `last_frame` 具名槽（用于区分首尾两槽 vs 2-图有序数组槽）。 */
  hasNamedEndpointSlots: boolean
}

export type ShotFrameBadge = 'first' | 'last' | 'excluded' | null

export type ResolvedShotFrameItem = {
  frame: ShotFrame
  /** 1-based 镜内序号（永不因过滤而重编）。 */
  position: number
  /** 当前模型这一次是否会带上这张画面。 */
  included: boolean
  badge: ShotFrameBadge
}

export type ResolvedTransitionPair = {
  fromFrameId: string
  toFrameId: string
  fromPos: number
  toPos: number
}

export type ResolvedShotFrameDisplay = {
  capability: TemporalFrameCapability
  items: readonly ResolvedShotFrameItem[]
  totalCount: number
  includedCount: number
  /** 已达到明确上限，禁用「+ 画面」。 */
  isAtCapacity: boolean
  /** 已写数量超过当前模型上限（如 5 → 2）。 */
  isDowngraded: boolean
  /** 当前模型允许自由改选哪两张作为首尾（两帧端点模式且已写超过 2 张）。 */
  canChangePair: boolean
  /** 是否在「视频」态显示段间过渡选择器（如 3+ 张的段间过渡多帧模型）。 */
  supportsTransitions: boolean
  includedIds: ReadonlySet<string>
  transitionPairs: readonly ResolvedTransitionPair[]
}

const ORDERED_KEYFRAME_INPUT_KEYS = new Set(['mf_images', 'keyframe_images'])

export function isOrderedKeyframeSlot(slot: ArchetypeMode['slots'][number]): boolean {
  if (slot.kind !== 'image_ref') return false
  if (slot.inputKey && ORDERED_KEYFRAME_INPUT_KEYS.has(slot.inputKey)) return true
  return slot.inputKey === 'image_urls' && slot.label === '关键帧'
}

/** 只放一张图时这个模型走哪种方式；没有哪种单凭图就能跑（如续写还得有视频）→ null。 */
function modeForOnePicture(archetype: ModelArchetype): ArchetypeMode | null {
  const picked = modeForInputs(archetype, [{ slots: ['image_ref'], asset: 'image' }], null)
  return picked.status === 'ok' ? picked.mode : null
}

/** 按模型档案的槽位声明推导时间关键帧能力（无档案时默认首尾两帧语义、无硬上限）。 */
export function resolveTemporalFrameCapability(
  archetype: ModelArchetype | null | undefined,
  activeMode?: ArchetypeMode | null,
  options?: { restrictToActiveMode?: boolean },
): TemporalFrameCapability {
  if (!archetype) {
    const hasNamed = Boolean(
      activeMode?.slots.some((slot) => slot.kind === 'first_frame' || slot.kind === 'last_frame'),
    )
    return {
      semantics: 'endpoints',
      minFrames: 0,
      maxFrames: null,
      supportsTransitions: false,
      frameModeId: activeMode?.id ?? '',
      hasNamedEndpointSlots: hasNamed || !activeMode,
    }
  }

  const restricted = Boolean(options?.restrictToActiveMode && activeMode)
  const modes = restricted && activeMode ? [activeMode] : archetype.modes
  const allowsTextOnly = !restricted && archetype.modes.some((mode) => mode.slots.length === 0)

  // 1. 有序多帧（如 2–20 带段间过渡的 mf_images，或 1–10 有序关键帧）
  for (const mode of modes) {
    const orderedSlot = mode.slots.find(isOrderedKeyframeSlot)
    if (orderedSlot) {
      const supportsTransitions = orderedSlot.inputKey === 'mf_images'
      return {
        semantics: supportsTransitions ? 'ordered-transitions' : 'ordered',
        minFrames: allowsTextOnly ? 0 : orderedSlot.min,
        maxFrames: typeof orderedSlot.max === 'number' && Number.isFinite(orderedSlot.max) ? orderedSlot.max : null,
        supportsTransitions,
        frameModeId: mode.id,
        hasNamedEndpointSlots: false,
      }
    }
  }

  // 2. 首尾两帧（同时声明 first_frame 与 last_frame，或声明 1–2 张有序端点槽）
  const endpointMode = modes.find((mode) =>
    mode.slots.some((slot) => slot.kind === 'first_frame')
    && mode.slots.some((slot) => slot.kind === 'last_frame'),
  )
  if (endpointMode) {
    return {
      semantics: 'endpoints',
      minFrames: allowsTextOnly ? 0 : 1,
      maxFrames: 2,
      supportsTransitions: false,
      frameModeId: endpointMode.id,
      hasNamedEndpointSlots: true,
    }
  }

  const twoImageOrderedMode = modes.find((mode) =>
    (mode.intent === 'firstlast' || mode.intent === 'single')
    && mode.slots.length === 1
    && mode.slots[0]?.kind === 'image_ref'
    && mode.slots[0]?.max === 2,
  )
  if (twoImageOrderedMode) {
    return {
      semantics: 'endpoints',
      minFrames: allowsTextOnly ? 0 : twoImageOrderedMode.slots[0]!.min,
      maxFrames: 2,
      supportsTransitions: false,
      frameModeId: twoImageOrderedMode.id,
      hasNamedEndpointSlots: false,
    }
  }

  // 3. 仅首帧（只声明 first_frame，或单图输入且非多参考图）
  const firstOnlyMode = modes.find((mode) => mode.slots.some((slot) => slot.kind === 'first_frame'))
  if (firstOnlyMode) {
    return {
      semantics: 'first',
      minFrames: allowsTextOnly ? 0 : 1,
      maxFrames: 1,
      supportsTransitions: false,
      frameModeId: firstOnlyMode.id,
      hasNamedEndpointSlots: true,
    }
  }

  const singleImageMode = modes.find((mode) =>
    mode.intent === 'single'
    && mode.slots.length === 1
    && mode.slots[0]?.kind === 'image_ref'
    && mode.slots[0]?.max === 1,
  )
  if (singleImageMode) {
    return {
      semantics: 'first',
      minFrames: allowsTextOnly ? 0 : singleImageMode.slots[0]!.min,
      maxFrames: 1,
      supportsTransitions: false,
      frameModeId: singleImageMode.id,
      hasNamedEndpointSlots: false,
    }
  }

  // 3.5 只有参考图格能收图：画面按那个方式的参考图上限收。限定了方式就问它；没限定，由「放一张图走哪种方式」的唯一主人挑。
  const referenceMode = restricted ? activeMode : modeForOnePicture(archetype)
  const imageRefSlot = referenceMode?.slots.find((slot) => slot.kind === 'image_ref')
  if (referenceMode && imageRefSlot) {
    return {
      semantics: 'ordered',
      minFrames: allowsTextOnly ? 0 : imageRefSlot.min,
      maxFrames: typeof imageRefSlot.max === 'number' && Number.isFinite(imageRefSlot.max) ? imageRefSlot.max : null,
      supportsTransitions: false,
      frameModeId: referenceMode.id,
      hasNamedEndpointSlots: false,
    }
  }

  // 4. 无时间关键帧能力（仅文生或仅非图参考）
  return {
    semantics: 'none',
    minFrames: 0,
    maxFrames: 0,
    supportsTransitions: false,
    frameModeId: activeMode?.id ?? modes[0]?.id ?? '',
    hasNamedEndpointSlots: false,
  }
}

/** 计算当前镜头在当前模型下的每一张画面状态（参与/排除、首尾角标、过渡对、是否封顶）。 */
export function resolveShotFrameDisplay(
  shot: Pick<ShotFrameFields, 'shotKind' | 'frames' | 'endpointChoice'> & { modelKey?: string; modelVendor?: string; modeId?: string },
  capability: TemporalFrameCapability,
): ResolvedShotFrameDisplay {
  const frames = shot.shotKind === 'image' ? [] : (shot.frames ?? [])
  const totalCount = frames.length
  const maxFrames = capability.maxFrames

  let includedList: string[] = []
  if (totalCount === 0 || maxFrames === 0) {
    includedList = []
  } else if (maxFrames === null || totalCount <= maxFrames) {
    includedList = frames.map((frame) => frame.id)
  } else if (capability.semantics === 'endpoints' && maxFrames === 2) {
    const choice = shot.endpointChoice
    const choiceMatchesModel = choice && (!shot.modelKey || !choice.modelKey || choice.modelKey === shot.modelKey)
    const idxA = choiceMatchesModel ? frames.findIndex((frame) => frame.id === choice.frameIds[0]) : -1
    const idxB = choiceMatchesModel ? frames.findIndex((frame) => frame.id === choice.frameIds[1]) : -1
    if (idxA >= 0 && idxB >= 0 && idxA !== idxB) {
      includedList = idxA < idxB ? [frames[idxA]!.id, frames[idxB]!.id] : [frames[idxB]!.id, frames[idxA]!.id]
    } else {
      // 5 → 2 默认取第一张与最后一张，按原顺序决定首尾
      includedList = [frames[0]!.id, frames[totalCount - 1]!.id]
    }
  } else {
    includedList = frames.slice(0, maxFrames).map((frame) => frame.id)
  }

  const includedIds = new Set(includedList)
  const firstIncludedId = includedList[0]
  const lastIncludedId = includedList.length >= 2 ? includedList[includedList.length - 1] : undefined
  const showEndpointBadges = capability.semantics === 'endpoints'
    || capability.semantics === 'first'
    || totalCount <= 2

  const items: ResolvedShotFrameItem[] = frames.map((frame, index) => {
    const included = includedIds.has(frame.id)
    let badge: ShotFrameBadge = null
    if (!included) {
      badge = 'excluded'
    } else if (showEndpointBadges) {
      if (includedList.length === 1) {
        badge = frame.role === 'last' ? 'last' : 'first'
      } else if (frame.id === firstIncludedId) {
        badge = 'first'
      } else if (frame.id === lastIncludedId) {
        badge = 'last'
      }
    }
    return { frame, position: index + 1, included, badge }
  })

  const supportsTransitions = capability.supportsTransitions && totalCount >= 3
  const transitionPairs: ResolvedTransitionPair[] = supportsTransitions
    ? frames.slice(0, -1).map((frame, index) => ({
      fromFrameId: frame.id,
      toFrameId: frames[index + 1]!.id,
      fromPos: index + 1,
      toPos: index + 2,
    }))
    : []

  return {
    capability,
    items,
    totalCount,
    includedCount: includedList.length,
    isAtCapacity: maxFrames !== null && totalCount >= maxFrames,
    isDowngraded: maxFrames !== null && maxFrames > 0 && totalCount > maxFrames,
    canChangePair: capability.semantics === 'endpoints' && totalCount > 2,
    supportsTransitions,
    includedIds,
    transitionPairs,
  }
}

export type ShotModeResolutionInput = Pick<ShotFrameFields, 'shotKind' | 'frames' | 'endpointChoice'> & {
  modelKey?: string
  modelVendor?: string
  modeId?: string
  variantId?: string
  referenceBindings?: Readonly<Record<string, readonly { url?: string }[] | undefined>>
}

/**
 * 把一镜「这次会发出去的输入」（行上参考绑定 + 这次包含的时间关键帧，含待出图但这次会先出的帧）
 * 折成唯一主人 `modeForInputs` 的入参。
 */
export function shotInputsForMode(
  archetype: ModelArchetype,
  shot: ShotModeResolutionInput,
  frameDisplay?: ResolvedShotFrameDisplay,
): ModeInput[] {
  const inputs: ModeInput[] = []
  for (const [slotKey, list] of Object.entries(shot.referenceBindings ?? {})) {
    if (!Array.isArray(list)) continue
    const kind = slotKey as ArchetypeReferenceSlotKind
    const asset = SLOT_ACCEPTS[kind]?.[0]
    if (!asset) continue
    for (const binding of list) {
      if (binding && typeof binding.url === 'string' && binding.url.trim()) {
        inputs.push({ slots: [kind], asset })
      }
    }
  }
  if (shot.shotKind !== 'image' && shot.frames && shot.frames.length > 0) {
    const display = frameDisplay ?? resolveShotFrameDisplay(shot, resolveTemporalFrameCapability(archetype))
    const { hasNamedEndpointSlots, semantics } = display.capability
    for (const item of display.items) {
      if (!item.included) continue
      if (hasNamedEndpointSlots) {
        inputs.push({
          slots: item.badge === 'last' ? ['last_frame', 'image_ref'] : ['first_frame', 'image_ref'],
          asset: 'image',
        })
      } else if (semantics === 'endpoints' || semantics === 'first') {
        inputs.push({ slots: ['image_ref', 'first_frame', 'last_frame'], asset: 'image' })
      } else {
        inputs.push({ slots: ['image_ref'], asset: 'image' })
      }
    }
  }
  return inputs
}

/**
 * 分镜行「当前生效模式 + 画面参与集合」的唯一主人：
 * - 用户明确选过模式（`shot.modeId` 在档案中存在）：听用户的；画面按该模式槽位能力判定，收不下的标「这次不发」。
 * - 用户未选过模式：按「这次会发的画面 + 行上参考」走 `modeForInputs` 现算（未出图但本次会先出的帧也计入）。
 * 行显示模式、报价问价单、落画布与出站编译全部消费同一结果，不再各算各的。
 */
export function resolveShotModeFromInputs(
  archetype: ModelArchetype | null | undefined,
  shot: ShotModeResolutionInput,
): { mode: ArchetypeMode | null; frameDisplay: ResolvedShotFrameDisplay } {
  if (!archetype) {
    return {
      mode: null,
      frameDisplay: resolveShotFrameDisplay(shot, resolveTemporalFrameCapability(null)),
    }
  }
  const hasFrames = shot.shotKind !== 'image' && Boolean(shot.frames && shot.frames.length > 0)
  const explicitMode = shot.modeId
    ? archetype.modes.find((candidate) => candidate.id === shot.modeId) ?? null
    : null
  if (explicitMode) {
    const capability = hasFrames
      ? resolveTemporalFrameCapability(archetype, explicitMode, { restrictToActiveMode: true })
      : resolveTemporalFrameCapability(archetype, explicitMode)
    return {
      mode: explicitMode,
      frameDisplay: resolveShotFrameDisplay(shot, capability),
    }
  }

  const modelCapability = resolveTemporalFrameCapability(archetype)
  const modelDisplay = resolveShotFrameDisplay(shot, modelCapability)
  const inputs = shotInputsForMode(archetype, shot, modelDisplay)
  const mode = modeForInputs(archetype, inputs, null).mode
  const effectiveCapability = hasFrames
    ? resolveTemporalFrameCapability(archetype, mode, { restrictToActiveMode: true })
    : modelCapability
  return {
    mode,
    frameDisplay: resolveShotFrameDisplay(shot, effectiveCapability),
  }
}

/** 一步解析镜头在当前模型下的画面展示与参与集合（出站、落画布、报价与 UI 共用）。 */
export function resolveShotFramesForModel(
  shot: ShotModeResolutionInput,
  options?: { archetype?: ModelArchetype | null; mode?: ArchetypeMode | null; restrictToActiveMode?: boolean },
): ResolvedShotFrameDisplay {
  const archetype = options?.archetype !== undefined
    ? options.archetype
    : shot.modelKey
      ? resolveModelArchetype(
        { modelKey: shot.modelKey, vendorKey: shot.modelVendor },
        { variant: { variantId: shot.variantId, modelId: shot.modelKey } },
      )
      : null
  const activeMode = options?.mode
    ?? (shot.modeId && archetype ? archetype.modes.find((candidate) => candidate.id === shot.modeId) ?? null : null)
  const hasFrames = shot.shotKind !== 'image' && Boolean(shot.frames && shot.frames.length > 0)
  const restrictToActiveMode = Boolean(
    activeMode && hasFrames && (options?.restrictToActiveMode || (shot.modeId && activeMode.id === shot.modeId)),
  )
  const capability = resolveTemporalFrameCapability(archetype, activeMode, { restrictToActiveMode })
  return resolveShotFrameDisplay(shot, capability)
}

/** 仅由旧 1-首帧生成路径处理的传统镜头（保持 0 帧与 1 帧生成老项目出站/落画布逐字一致）。 */
export function isLegacySingleKeyframeShot(shot: Pick<ShotFrameFields, 'shotKind' | 'frames'>): boolean {
  if (shot.shotKind === 'image') return false
  const frames = shot.frames ?? []
  return frames.length === 1 && frames[0]!.source.kind === 'generate' && frames[0]!.role !== 'last'
}
