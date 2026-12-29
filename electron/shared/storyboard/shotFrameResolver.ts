import { resolveModelArchetype } from '../modelArchetypes'
import type { ArchetypeMode, ModelArchetype } from '../modelArchetypes/types'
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

function isOrderedKeyframeSlot(slot: ArchetypeMode['slots'][number]): boolean {
  if (slot.kind !== 'image_ref') return false
  if (slot.inputKey && ORDERED_KEYFRAME_INPUT_KEYS.has(slot.inputKey)) return true
  return slot.inputKey === 'image_urls' && slot.label === '关键帧'
}

/** 按模型档案的槽位声明推导时间关键帧能力（无档案时默认首尾两帧语义、无硬上限）。 */
export function resolveTemporalFrameCapability(
  archetype: ModelArchetype | null | undefined,
  activeMode?: ArchetypeMode | null,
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

  const modes = archetype.modes
  const allowsTextOnly = modes.some((mode) => mode.slots.length === 0)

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

  // 4. 无时间关键帧能力（仅文生或仅普通参考图）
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
    isDowngraded: maxFrames !== null && totalCount > maxFrames,
    canChangePair: capability.semantics === 'endpoints' && totalCount > 2,
    supportsTransitions,
    includedIds,
    transitionPairs,
  }
}

/** 一步解析镜头在当前模型下的画面展示与参与集合（出站、落画布、报价与 UI 共用）。 */
export function resolveShotFramesForModel(
  shot: Pick<ShotFrameFields, 'shotKind' | 'frames' | 'endpointChoice'> & {
    modelKey?: string
    modelVendor?: string
    modeId?: string
    variantId?: string
  },
  options?: { archetype?: ModelArchetype | null; mode?: ArchetypeMode | null },
): ResolvedShotFrameDisplay {
  const archetype = options?.archetype !== undefined
    ? options.archetype
    : shot.modelKey
      ? resolveModelArchetype(
        { modelKey: shot.modelKey, vendorKey: shot.modelVendor },
        { variant: { variantId: shot.variantId, modelId: shot.modelKey } },
      )
      : null
  const capability = resolveTemporalFrameCapability(archetype, options?.mode)
  return resolveShotFrameDisplay(shot, capability)
}

/** 仅由旧 1-首帧生成路径处理的传统镜头（保持 0 帧与 1 帧生成老项目出站/落画布逐字一致）。 */
export function isLegacySingleKeyframeShot(shot: Pick<ShotFrameFields, 'shotKind' | 'frames'>): boolean {
  if (shot.shotKind === 'image') return false
  const frames = shot.frames ?? []
  return frames.length === 1 && frames[0]!.source.kind === 'generate' && frames[0]!.role !== 'last'
}
