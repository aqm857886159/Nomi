import { builtInArchetypesWithMode, resolveModelArchetype } from '../modelArchetypes'
import { SLOT_ACCEPTS } from '../modelArchetypes/anchorPolicy'
import { modeForInputs, statedMode, type ModeInput } from '../modelArchetypes/modeForInputs'
import type { ArchetypeMode, ArchetypeReferenceSlotKind, ModelArchetype } from '../modelArchetypes/types'
import { migrateSavedShotKeyframeInput, type ShotFrame, type ShotFrameFields } from './shotFrames'

/**
 * 分镜多画面的只读解析层（单一规则主人，按模型档案实时推导，不硬编码供应商或模型名）。
 *
 * 从 `ModelArchetype` 的模式槽声明推导出：
 * - 时间关键帧语义（仅首帧 / 仅尾帧 / 首尾两帧 / 有序多帧 / 带段间过渡的有序多帧 / 不支持时间帧）
 * - 合法上限（未知上限时为 `null`）
 * - 当前这一镜每张画面的展示序号、参与状态、首/尾/这次不发角标、相邻过渡对
 */

export type TemporalFrameSemantics = 'first' | 'last' | 'endpoints' | 'ordered' | 'ordered-transitions' | 'none'

export type TemporalFrameCapability = {
  semantics: TemporalFrameSemantics
  /** `null` 表示未声明固定上限（如未知模型或无上限多帧模型），显示已写数量即可。 */
  maxFrames: number | null
  supportsTransitions: boolean
  /** 对应的多帧或首尾模式 ID（用于写入 `endpointChoice.modeId`）。 */
  frameModeId: string
  /** 是否存在独立的 `first_frame` / `last_frame` 具名槽（用于区分首尾两槽 vs 2-图有序数组槽）。 */
  hasNamedEndpointSlots: boolean
  /** 只有一张尾帧、没有首帧时发不发得出去：能单独发 / 得先绑了首帧 / 没有尾帧格，发不了。 */
  lastFrameAlone: 'yes' | 'needs-first' | 'no'
  /** 同一张图放在两处能不能各发一次：只有有序关键帧另记先后，别的方式一张图在请求里只有一份。 */
  repeats: boolean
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

const hasSlot = (mode: ArchetypeMode, kind: ArchetypeReferenceSlotKind) => mode.slots.some((slot) => slot.kind === kind)
const onlyImageRefSlot = (mode: ArchetypeMode) => (mode.slots.length === 1 && mode.slots[0]!.kind === 'image_ref' ? mode.slots[0]! : undefined)

/** 一个方式怎么收画面：有序多帧 > 首尾两帧 > 两张有序端点图 > 仅首帧 > 单图。都不是的：有参考图格按参考图收，只有尾帧格的收一张结尾画面。 */
const PICTURE_ROUTES = {
  keyframes: (mode: ArchetypeMode) => mode.slots.some(isOrderedKeyframeSlot),
  endpoints: (mode: ArchetypeMode) => hasSlot(mode, 'first_frame') && hasSlot(mode, 'last_frame'),
  twoImages: (mode: ArchetypeMode) => (mode.intent === 'firstlast' || mode.intent === 'single') && onlyImageRefSlot(mode)?.max === 2,
  first: (mode: ArchetypeMode) => hasSlot(mode, 'first_frame'),
  oneImage: (mode: ArchetypeMode) => mode.intent === 'single' && onlyImageRefSlot(mode)?.max === 1,
} as const

/** **一个方式**收得下几张画面、各落哪种格。只看这个方式自己，不看同一个模型的别的方式。 */
function pictureCapabilityOf(mode: ArchetypeMode): TemporalFrameCapability {
  const keyframes = mode.slots.find(isOrderedKeyframeSlot)
  const imageRef = keyframes ?? mode.slots.find((slot) => slot.kind === 'image_ref')
  const route = (Object.keys(PICTURE_ROUTES) as Array<keyof typeof PICTURE_ROUTES>).find((key) => PICTURE_ROUTES[key](mode))
    ?? (imageRef ? 'reference' : hasSlot(mode, 'last_frame') ? 'last' : 'none')
  const semantics: TemporalFrameSemantics = route === 'keyframes' ? (keyframes!.inputKey === 'mf_images' ? 'ordered-transitions' : 'ordered')
    : route === 'endpoints' || route === 'twoImages' ? 'endpoints'
      : route === 'first' || route === 'oneImage' ? 'first'
        : route === 'reference' ? 'ordered' : route
  const slotMax = semantics === 'endpoints' ? 2 : semantics === 'first' || semantics === 'last' ? 1 : semantics === 'none' ? 0 : imageRef!.max ?? Infinity
  const maxFrames = Math.min(slotMax, mode.attachmentLimits?.maxImages ?? Infinity, mode.maxTotalReferences ?? Infinity)
  const first = mode.slots.find((slot) => slot.kind === 'first_frame')
  return {
    semantics,
    maxFrames: Number.isFinite(maxFrames) ? maxFrames : null,
    supportsTransitions: semantics === 'ordered-transitions',
    frameModeId: mode.id,
    hasNamedEndpointSlots: route === 'endpoints' || route === 'first' || route === 'last',
    lastFrameAlone: !hasSlot(mode, 'last_frame') ? 'no' : first && first.min > 0 ? 'needs-first' : 'yes',
    repeats: route === 'keyframes',
  }
}

/** 没选方式时，这个模型拿哪种方式收画面；单凭图跑不起来的（如续写还得有视频）→ null。 */
function pictureModeOf(archetype: ModelArchetype): ArchetypeMode | null {
  for (const takes of Object.values(PICTURE_ROUTES)) {
    const hit = archetype.modes.find(takes)
    if (hit) return hit
  }
  const picked = modeForInputs(archetype, [{ slots: ['image_ref'], asset: 'image' }], null)
  return picked.status === 'ok' ? picked.mode : null
}

/** 认不出的模型：没有合同可判，照首尾两帧收，不设上限。 */
const UNKNOWN_MODEL_CAPABILITY: TemporalFrameCapability = {
  semantics: 'endpoints', maxFrames: null, supportsTransitions: false, frameModeId: '', hasNamedEndpointSlots: true, lastFrameAlone: 'yes', repeats: true,
}

/** 按模型档案的槽位声明推导收画面的能力：给了方式就只看那个方式，没给就看这个模型会拿来收画面的那个方式。 */
export function resolveTemporalFrameCapability(
  archetype: ModelArchetype | null | undefined,
  mode?: ArchetypeMode | null,
): TemporalFrameCapability {
  if (mode) return pictureCapabilityOf(mode)
  if (!archetype) return UNKNOWN_MODEL_CAPABILITY
  return pictureCapabilityOf(pictureModeOf(archetype) ?? archetype.modes[0]!)
}

const hasUrl = (binding: { url?: string } | null | undefined): boolean => typeof binding?.url === 'string' && Boolean(binding.url.trim())
/** 这一镜放着画面（图片镜暂存的不算）。 */
export const hasPictures = (shot: ShotModeResolutionInput): boolean => shot.shotKind !== 'image' && Boolean(shot.frames?.length)
const takesPictures = (archetype: ModelArchetype): boolean => resolveTemporalFrameCapability(archetype).maxFrames !== 0

/**
 * 放上画面时，行上记着的这个方式让不让位：它一张画面都收不了、这个模型又有收得了的方式，就让，按自动算。
 * 例外是这一镜已经放着它要的素材（续写、编辑的那条源视频）：让了就会换成另一种片子，所以留着，画面写「这次不发」。
 */
function modeYieldsToPicture(archetype: ModelArchetype, shot: ShotModeResolutionInput): boolean {
  const stated = archetype.modes.find((mode) => mode.id === shot.modeId)
  return Boolean(stated) && pictureCapabilityOf(stated!).maxFrames === 0 && takesPictures(archetype)
    && !stated!.slots.some(({ kind }) => { const bound = shot.referenceBindings?.[kind]; return Array.isArray(bound) && bound.some(hasUrl) })
}

/**
 * 助手写一行时，行里记哪个方式。`named` = 这次点名的；`saved` = 行上原来存着的（人选的，或早先点过名的）；
 * `hadPictures` = 这次之前就放着画面。收不了这一镜画面的不记（`refused`），没有可记的就是自动，照输入现算。
 * 点的就是行上原来那个 = 没改；原来那个只在「这次才放上第一张画面」时重新判：早先就放着画面还留着它，是人自己定的。
 */
export function statedShotMode(
  archetype: ModelArchetype,
  { named, saved, hadPictures }: { named?: string; saved?: string; hadPictures?: boolean },
  shot: ShotModeResolutionInput,
): { kept?: ArchetypeMode; refused?: { mode: ArchetypeMode; as: string } } {
  const fits = (mode: ArchetypeMode) => !hasPictures(shot) || !modeYieldsToPicture(archetype, { ...shot, modeId: mode.id })
  const before = archetype.modes.find((mode) => mode.id === saved)
  const asked = named ? statedMode(archetype, named) : undefined
  const changed = asked && asked !== before ? asked : undefined
  const kept = changed && fits(changed) ? changed : before && (hadPictures || fits(before)) ? before : undefined
  if (changed && changed !== kept) return { kept, refused: { mode: changed, as: named! } }
  return { kept, ...(before && !kept ? { refused: { mode: before, as: before.id } } : {}) }
}

/**
 * 一行刚从没有画面变成有画面：存着的方式要让位就放开，回到自动；不用让就原样交回同一个对象。
 * `archetypes` = 这一行会发给的模型；没给就按行上记的型号认，认不出问遍内置的。认不准是哪个时，有这个方式、又收画面的那几个全都让才放开。
 */
export function releaseModeForPicture<T extends ShotModeResolutionInput>(shot: T, archetypes?: readonly ModelArchetype[]): T {
  if (!shot.modeId || !hasPictures(shot)) return shot
  const own = shot.modelKey ? resolveModelArchetype({ modelKey: shot.modelKey, vendorKey: shot.modelVendor }, { variant: { variantId: shot.variantId, modelId: shot.modelKey } }) : null
  const takers = (archetypes ?? (own ? [own] : builtInArchetypesWithMode('video', shot.modeId)))
    .filter((archetype) => takesPictures(archetype) && archetype.modes.some((mode) => mode.id === shot.modeId))
  if (!takers.length || !takers.every((archetype) => modeYieldsToPicture(archetype, shot))) return shot
  const { modeId: _released, ...rest } = shot
  return rest as T
}

/**
 * 读存盘的一镜：旧首帧图（`keyframe`）折成画面，同一步清掉收不了画面的方式。旧版里那张图照样发，方式多半是替他写的；
 * 不清，升级后就成了「选着文生」，图不出、也不发。只认旧形状：新版存的没有 `keyframe`，他自己点的方式不碰。
 */
export function migrateSavedShotInput(raw: unknown): unknown {
  const next = migrateSavedShotKeyframeInput(raw)
  if (next === raw || (raw as { frames?: unknown }).frames !== undefined) return next
  return releaseModeForPicture(next as ShotModeResolutionInput)
}

/** 这一镜只有一张画面，而且标着尾帧。 */
function isLoneLastFrame(frames: readonly ShotFrame[]): boolean {
  return frames.length === 1 && frames[0]!.role === 'last'
}

/** 计算当前镜头在当前模型下的每一张画面状态（参与/排除、首尾角标、过渡对、是否封顶）。 */
export function resolveShotFrameDisplay(
  shot: ShotModeResolutionInput,
  capability: TemporalFrameCapability,
): ResolvedShotFrameDisplay {
  const frames = shot.shotKind === 'image' ? [] : (shot.frames ?? [])
  const totalCount = frames.length
  const maxFrames = capability.maxFrames

  const loneLast = isLoneLastFrame(frames)
  let includedList: string[] = []
  if (loneLast) {
    // 尾帧只落尾帧格：没有这个格、或它必须配首帧而首帧还没放，就写明「这次不发」，不拿它冒充首帧。
    const goes = capability.lastFrameAlone === 'yes'
      || (capability.lastFrameAlone === 'needs-first' && Boolean(shot.referenceBindings?.first_frame?.some(hasUrl)))
    includedList = goes ? [frames[0]!.id] : []
  } else if (totalCount === 0 || maxFrames === 0) {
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
  } else if (capability.semantics === 'last') {
    // 这个方式只收结尾画面：放了几张都取最后那张。
    includedList = [frames[totalCount - 1]!.id]
  } else {
    includedList = frames.slice(0, maxFrames).map((frame) => frame.id)
  }

  // 同一张图放了两处（比如首尾同一张）：请求里只会有一份，后面那处写明「这次不发」，不写发两张。
  const urlOf = new Map(frames.map((frame) => [frame.id, frame.source.kind === 'generate' ? frame.id : frame.source.binding.url.trim()]))
  const distinct = includedList.filter((id, index) => includedList.findIndex((other) => urlOf.get(other) === urlOf.get(id)) === index)
  if (!capability.repeats || distinct.length < 2) includedList = distinct

  const includedIds = new Set(includedList)
  const firstIncludedId = includedList[0]
  const lastIncludedId = includedList.length >= 2 ? includedList[includedList.length - 1] : undefined
  const showEndpointBadges = capability.semantics === 'endpoints'
    || capability.semantics === 'first'
    || capability.semantics === 'last'
    || totalCount <= 2

  const items: ResolvedShotFrameItem[] = frames.map((frame, index) => {
    const included = includedIds.has(frame.id)
    let badge: ShotFrameBadge = null
    if (!included) {
      badge = 'excluded'
    } else if (showEndpointBadges) {
      if (includedList.length === 1) {
        badge = loneLast || capability.semantics === 'last' ? 'last' : 'first'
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
    for (const binding of list) if (hasUrl(binding)) inputs.push({ slots: [kind], asset })
  }
  if (shot.shotKind === 'image' || !shot.frames?.length) return inputs
  // 只有尾帧：它愿意去的只有尾帧格，由方式的唯一主人找得到哪种方式收它。
  if (isLoneLastFrame(shot.frames)) return [...inputs, { slots: ['last_frame'], asset: 'image' }]
  const display = frameDisplay ?? resolveShotFrameDisplay(shot, resolveTemporalFrameCapability(archetype))
  const { hasNamedEndpointSlots, semantics } = display.capability
  for (const item of display.items) {
    if (!item.included) continue
    if (hasNamedEndpointSlots) {
      inputs.push({ slots: item.badge === 'last' ? ['last_frame', 'image_ref'] : ['first_frame', 'image_ref'], asset: 'image' })
    } else if (semantics === 'endpoints' || semantics === 'first') {
      inputs.push({ slots: ['image_ref', 'first_frame', 'last_frame'], asset: 'image' })
    } else {
      inputs.push({ slots: ['image_ref'], asset: 'image' })
    }
  }
  return inputs
}

/**
 * 分镜行「当前生效模式 + 画面参与集合」的唯一主人：
 * - 用户明确选过模式（`shot.modeId` 在档案中存在）：听用户的；画面按该模式槽位能力判定，收不下的标「这次不发」。
 * - 用户未选过模式：按「这次会发的画面 + 行上参考」走 `modeForInputs` 现算（未出图但本次会先出的帧也计入）。
 * 选出方式以后，画面能放几张、发哪几张**只问那一个方式**：行显示、报价、落画布与出站编译消费同一结果，不再各算各的。
 */
export function resolveShotModeFromInputs(
  archetype: ModelArchetype | null | undefined,
  shot: ShotModeResolutionInput,
): { mode: ArchetypeMode | null; frameDisplay: ResolvedShotFrameDisplay } {
  if (!archetype) return { mode: null, frameDisplay: resolveShotFrameDisplay(shot, UNKNOWN_MODEL_CAPABILITY) }
  const hasFrames = hasPictures(shot)
  const onModel = resolveTemporalFrameCapability(archetype)
  const explicit = shot.modeId ? archetype.modes.find((candidate) => candidate.id === shot.modeId) : undefined
  if (explicit) {
    // 一张都没放、放上第一张它就让位（落笔那一处照同一个判断放开）：加号问的是这个模型。
    const capability = !hasFrames && modeYieldsToPicture(archetype, shot) ? onModel : pictureCapabilityOf(explicit)
    return { mode: explicit, frameDisplay: resolveShotFrameDisplay(shot, capability) }
  }
  const modelDisplay = resolveShotFrameDisplay(shot, onModel)
  const { mode } = modeForInputs(archetype, shotInputsForMode(archetype, shot, modelDisplay), null)
  if (!hasFrames) return { mode, frameDisplay: modelDisplay }
  const frameDisplay = resolveShotFrameDisplay(shot, pictureCapabilityOf(mode))
  // 没选方式时再加一张会重挑方式：这一次的方式不收画面（比如只有一张尾帧），不等于这个模型加不了。
  return { mode, frameDisplay: frameDisplay.capability.maxFrames === 0 ? { ...frameDisplay, isAtCapacity: modelDisplay.isAtCapacity } : frameDisplay }
}

/**
 * 一步解析镜头的画面展示与参与集合（出站、落画布、报价与 UI 共用）。调用方已经有这一行选出来的方式就给它，
 * 答案只由那个方式定；没有（老入口只有方案）就按镜头自己记的模型现算同一个方式。
 */
export function resolveShotFramesForModel(
  shot: ShotModeResolutionInput,
  options?: { mode?: ArchetypeMode | null },
): ResolvedShotFrameDisplay {
  if (options?.mode) return resolveShotFrameDisplay(shot, pictureCapabilityOf(options.mode))
  const archetype = shot.modelKey
    ? resolveModelArchetype(
      { modelKey: shot.modelKey, vendorKey: shot.modelVendor },
      { variant: { variantId: shot.variantId, modelId: shot.modelKey } },
    )
    : null
  return resolveShotModeFromInputs(archetype, shot).frameDisplay
}

/** 仅由旧 1-首帧生成路径处理的传统镜头（保持 0 帧与 1 帧生成老项目出站/落画布逐字一致）。 */
export function isLegacySingleKeyframeShot(shot: Pick<ShotFrameFields, 'shotKind' | 'frames'>): boolean {
  if (shot.shotKind === 'image') return false
  const frames = shot.frames ?? []
  return frames.length === 1 && frames[0]!.source.kind === 'generate' && frames[0]!.role !== 'last'
}

/** A numeric frame-order entry indexes the saved list, including repeated positions. */
export function hasIndexedStoryboardFrames(meta: Record<string, unknown> | undefined): boolean {
  return Array.isArray(meta?.storyboardFrameOrder) && meta.storyboardFrameOrder.some(key => typeof key === 'number' && Number.isInteger(key) && key >= 0)
}
