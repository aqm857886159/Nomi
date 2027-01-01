// 「卡上怎么摆」的落槽规则本体——**卡和发送共用这一个函数**（2026-12 之前发送另排一次顺序：卡上标「首帧」的图，
// 换到只有一格参考图的模型后，发出去的第一张成了尾帧）。输入是「连着什么」+ 节点自己的上传，输出是每一格按序放着哪几张；
// 发送只照着读，不再排、不再编第二套号。这里不认画布：画布怎么变成连接项在 referenceSlots。
import type { GenerationCanvasEdgeMode } from '../model/generationCanvasTypes'
import type { ArchetypeReferenceSlot, ArchetypeReferenceSlotKind } from '../../../../electron/shared/modelArchetypes'
import { isOrderedKeyframeSlot, isReferenceImageSlot, SLOT_ACCEPTS, takesFramesOnly, type ReferenceAssetKind } from '../../../../electron/shared/modelArchetypes/anchorPolicy'
import { staysOffTail } from '../../../../electron/shared/visualAnchorKind'
import { imageListCapacity } from '../../../../electron/shared/modelArchetypes/modeForInputs'
import { EDGE_MODE_SLOTS } from '../../../../electron/shared/canvas/edgeAdmission'
import { isImageUploadSlot, listPlacementInputs, placeUploadedImages } from '../nodes/controls/referenceList'
import type { ReferenceLayout } from './nodeReferenceLayout'

type ReferenceFillOrigin =
  | { type: 'edge'; sourceNodeId: string; semantic?: GenerationCanvasEdgeMode; asReference?: true }
  | { type: 'upload' }

/** resolved=已可用；pending-generation=连了边但源还没出图；pending-extraction=视频源待抽帧成首帧。 */
export type ReferenceFillStatus = 'resolved' | 'pending-generation' | 'pending-extraction'

type ReferenceFill = {
  position: number
  url: string | null
  status: ReferenceFillStatus
  origin: ReferenceFillOrigin
}

export type ResolvedReferenceSlot = {
  slotKind: ArchetypeReferenceSlotKind
  label: string
  min: number
  max?: number
  /** 角色图按序对应 prompt character1..N（缩略图标 ①②③）。 */
  numbered: boolean
  accept: readonly ReferenceAssetKind[]
  /** 已占用的填充，按 position 升序；空位不入列（length ≤ max）。 */
  fills: ReferenceFill[]
}

/** 一条连进来的东西：画布上是一条边（源出没出好看 url），没画布时是调用方直接递的一项。 */
export type ReferenceConnection = {
  edgeMode?: GenerationCanvasEdgeMode
  asset: ReferenceAssetKind
  /** 源此刻的产物地址；还没出图为空串。 */
  url: string
  sourceNodeId: string
  /** 连进来之前上传列表有几张；只在画面按先后来排时用。 */
  uploadsBefore?: number
  /** 有源节点时给出实际让位规则。没有源节点时，按连接本身的用途保守判断。 */
  card?: true
  /** 源是故事板哪一套、哪一镜、哪一帧的画面（排画面顺序用）。只带身份，不带整份节点数据（点头比对会读这一项）。 */
  frame?: { designId: unknown; shotId: unknown; frameId: string | null }
}

export type ReferencePlacementOptions = {
  /** 渠道只收得下更少时按槽收窄上限（参考行用：中转只有单图位）。不传按档案声明。 */
  capOf?: (slot: ArchetypeReferenceSlot) => number | undefined
  /** 按这个摆法排（判断「再连一条进来放不放得下」时用连上之后现算的摆法）；不传 = referenceLayoutOf 现算。 */
  layout?: ReferenceLayout
  /** 提示词引用过的素材地址。仅当前这次摆放使用。 */
  mentions?: readonly string[]
}

export type ReferenceArrangement = {
  slots: ResolvedReferenceSlot[]
  unused: string[]
  parked: string[]
  /** 因为不能自动当尾帧而没发的参考类图（源节点 id），卡上点名说怎么才收得下。 */
  heldCards: string[]
}

/** 按用途给出的参考 → 槽偏好：住在共享层（主进程归一候选也用它）。 */
function preferredSlotKinds(mode: GenerationCanvasEdgeMode | undefined, asset: ReferenceAssetKind): ArchetypeReferenceSlotKind[] {
  return EDGE_MODE_SLOTS[mode ?? 'reference'].filter((kind) => SLOT_ACCEPTS[kind].includes(asset))
}

/**
 * 多参考**数组**槽（C3）→ 路由键。值有两个来源：① 有序画布边（edge.order 保 character1..N，
 * audit 2026-06-16 §1d 收口）② 手动上传存 meta（无源节点的真上传）；两者在本文件 arrangeReferences 合并去重、按序。
 * - metaKey：渲染层把**手动上传**的数组存这（camelCase，全局持久，跨模式保留）。
 * - paramKey：runtime taskTemplateParams 映射出的**通用 snake 参数键**（与供应商无关）。
 *   供应商真正的 input 键（如 kie 的 `reference_video_urls ` 含尾随空格 §2 坑1）只在该供应商的
 *   mapping body 里写一次（electron/catalog/kieSeedance），不在这里 —— 档案供应商无关（M1 单源）。
 */
export type ArraySlotRoute = { metaKey: string; paramKey: string; accept: 'image' | 'video' | 'audio' }
export const ARRAY_SLOT_ROUTE: Partial<Record<ArchetypeReferenceSlotKind, ArraySlotRoute>> = {
  image_ref: { metaKey: 'referenceImageUrls', paramKey: 'reference_image_urls', accept: 'image' },
  video_ref: { metaKey: 'referenceVideoUrls', paramKey: 'reference_video_urls', accept: 'video' },
  audio_ref: { metaKey: 'referenceAudioUrls', paramKey: 'reference_audio_urls', accept: 'audio' },
}

export const SINGLE_SLOT_META_KEY: Partial<Record<ArchetypeReferenceSlotKind, string>> = {
  first_frame: 'firstFrameUrl',
  last_frame: 'lastFrameUrl',
  source_video: 'sourceVideoUrl',
}

// 参考放进哪个键、什么形状、带什么 role：只有 electron/shared/generationLowering/lowerGenerationIntent.ts 回答
// （画布路、主进程 headless 路、Run 路同一个函数）。这里只负责把画布上的东西说成「每个槽收哪些地址」。

/** 一个声明槽在 meta 里的存储形态（单一真相源：槽→存储键 的知识只在这里）。无存储映射 → null。 */
export type ReferenceSlotStorage = { metaKey: string; isArray: boolean }
export function referenceSlotStorage(slot: { kind: ArchetypeReferenceSlotKind }): ReferenceSlotStorage | null {
  const arr = ARRAY_SLOT_ROUTE[slot.kind]
  if (arr) return { metaKey: arr.metaKey, isArray: true }
  const single = SINGLE_SLOT_META_KEY[slot.kind]
  if (single) return { metaKey: single, isArray: false }
  return null
}

/** 一条边该落到目标的哪个声明槽、优先哪个位置。落不下 → null。 */
function assignEdgeToSlot(
  mode: GenerationCanvasEdgeMode | undefined,
  assetKind: ReferenceAssetKind,
  slots: readonly ArchetypeReferenceSlot[],
): { slotIndex: number; preferredPosition?: number } | null {
  const accepts = (slot: ArchetypeReferenceSlot) => SLOT_ACCEPTS[slot.kind].includes(assetKind)
  const findKind = (kind: ArchetypeReferenceSlotKind) => slots.findIndex((s) => s.kind === kind && accepts(s))

  if (mode === 'first_frame') {
    const ff = findKind('first_frame'); if (ff >= 0) return { slotIndex: ff, preferredPosition: 0 }
    const ir = findKind('image_ref'); if (ir >= 0) return { slotIndex: ir, preferredPosition: 0 } // Kling/Sora 首帧 = image_ref[0]
    return null
  } else if (mode === 'last_frame') {
    const lf = findKind('last_frame'); if (lf >= 0) return { slotIndex: lf, preferredPosition: 0 }
    const ir = findKind('image_ref'); if (ir >= 0) return { slotIndex: ir, preferredPosition: 1 } // 尾帧 = image_ref[1]
    return null
  }
  // 通用 reference / style_ref / character_ref / composition_ref / 未知：按源资产挑第一个能吃的槽
  return genericSlotCandidates(assetKind, slots)[0] ?? null
}

/**
 * 一条边可以落的槽，按偏好排好序（第一格放不下就落下一格）。首 / 尾帧语义的边只认那一格（它们说的就是那一格）；
 * 参考类的边（reference / character_ref / style_ref / composition_ref / 未写语义）按 preferredSlotKinds 的顺序、
 * 再接上其余能吃这种资产的槽——所以首尾帧方式下，第一条参考连线落首帧、第二条落尾帧，和上传图按列表依次落首、尾帧
 * 同一个规矩（用户 10-22 拍板 ⑪）。
 */
export function edgeSlotCandidates(
  mode: GenerationCanvasEdgeMode | undefined,
  assetKind: ReferenceAssetKind,
  slots: readonly ArchetypeReferenceSlot[],
): Array<{ slotIndex: number; preferredPosition?: number }> {
  if (mode === 'first_frame' || mode === 'last_frame') {
    const single = assignEdgeToSlot(mode, assetKind, slots)
    return single ? [single] : []
  }
  return genericSlotCandidates(assetKind, slots)
}

/** 参考类连线（没说是首 / 尾帧）能落的槽：先按 preferredSlotKinds 的偏好，再接上其余能吃这种资产的槽。 */
function genericSlotCandidates(
  assetKind: ReferenceAssetKind,
  slots: readonly ArchetypeReferenceSlot[],
): Array<{ slotIndex: number; preferredPosition?: number }> {
  const accepts = (slot: ArchetypeReferenceSlot) => SLOT_ACCEPTS[slot.kind].includes(assetKind)
  const ordered: number[] = []
  for (const kind of preferredSlotKinds('reference', assetKind)) {
    slots.forEach((slot, index) => { if (slot.kind === kind && accepts(slot) && !ordered.includes(index)) ordered.push(index) })
  }
  slots.forEach((slot, index) => { if (accepts(slot) && !ordered.includes(index)) ordered.push(index) })
  return ordered.map((slotIndex) => ({ slotIndex }))
}

/**
 * 明说是首帧 / 尾帧的线先落它说的那一格，普通参考不许先占。只管有这一格的方式（首帧另算上「只有一个图位」的方式）；
 * 按位置读图的那一格（framesByPosition）算有首尾帧：首帧放第 1 张、尾帧放第 2 张。
 * 别的多参考方式里没有首尾帧这回事，原序不动——一挪，图 1、图 2 的编号全变，提示词里写的「图 1」就指到另一张。
 */
function framesFirst(connections: readonly ReferenceConnection[], slots: readonly ArchetypeReferenceSlot[]): ReferenceConnection[] {
  const imageSlots = slots.filter((slot) => SLOT_ACCEPTS[slot.kind].includes('image'))
  const oneImage = imageSlots.length === 1 && imageSlots[0]!.max === 1
  const byPosition = slots.some((slot) => slot.framesByPosition)
  const claims = ({ edgeMode }: ReferenceConnection) =>
    (edgeMode === 'first_frame' && (byPosition || oneImage || slots.some((slot) => slot.kind === 'first_frame')))
    || (edgeMode === 'last_frame' && (byPosition || slots.some((slot) => slot.kind === 'last_frame')))
  return [...connections.filter(claims), ...connections.filter((connection) => !claims(connection))]
}

/** 这条线是不是参考类图（不自动当尾帧）。 */
const isCardConnection = (connection: ReferenceConnection): boolean =>
  connection.edgeMode !== 'first_frame' && connection.edgeMode !== 'last_frame'
  && (connection.card || staysOffTail(undefined, connection.edgeMode))

/** 把连接项和节点自己的上传落进这个摆法的每一格。卡上画的、发出去的、@ 编号读的都是这一份结果。 */
export function arrangeReferences(
  meta: Record<string, unknown>,
  mode: ReferenceLayout,
  connections: readonly ReferenceConnection[],
  options: Pick<ReferencePlacementOptions, 'capOf' | 'mentions'> = {},
): ReferenceArrangement {
  // 先按原来的图号排。只有普通上传真的放不下，才让角色和 @ 图后排一次；
  // 视频、音频和图片共用的总上限、渠道上限都由同一套落位规则判断。
  const framesOnly = takesFramesOnly(mode.slots)
  const result = placeReferences(meta, mode, connections, options, framesOnly)
  if (framesOnly || !result.unused.length || (!options.mentions?.length && !connections.some(isCardConnection))) return result
  const displaced = result.unused.some((url) => !result.parked.includes(url) && !options.mentions?.includes(url))
  return displaced ? placeReferences(meta, mode, connections, options, true) : result
}

function placeReferences(
  meta: Record<string, unknown>,
  mode: ReferenceLayout,
  connections: readonly ReferenceConnection[],
  options: Pick<ReferencePlacementOptions, 'capOf' | 'mentions'>,
  deferReferences: boolean,
): ReferenceArrangement {
  const slots = mode.slots
  const framesOnly = takesFramesOnly(slots)
  const interleaveUploads = framesOnly && !slots.some(isOrderedKeyframeSlot)

  // 按实际输入增长，不为未公开的上限分配 Infinity/NaN 长度数组，也不编造数量限制。
  const positionsBySlot: (ReferenceFill | null)[][] = slots.map(() => [])
  const seenUrlBySlot: Set<string>[] = slots.map(() => new Set<string>())
  const countBySlot = slots.map(() => 0)
  const occupiedUrls = new Set<string>()
  let totalLeft = mode.maxTotalReferences ?? Infinity
  let imagesLeft = mode.attachmentLimits?.maxImages === undefined ? undefined : imageListCapacity(mode)

  /** 放进去了返回 true；同一张已在这一格（去重）也算放好；槽满返回 false（交给下一个候选槽）。 */
  const placeAt = (slotIndex: number, fill: Omit<ReferenceFill, 'position'>, preferred?: number): boolean => {
    const row = positionsBySlot[slotIndex]
    const max = slots[slotIndex].max
    if (preferred != null && slots[slotIndex]!.framesByPosition) {
      if (max !== undefined && preferred >= max) return false
      // 显式帧按位置去重。同一张图可以各占首尾一格，重复指定首帧不会改占尾帧。
      const existing = row[preferred]
      if (existing) return Boolean(fill.url && existing.url === fill.url)
    } else if (fill.url && seenUrlBySlot[slotIndex].has(fill.url)) {
      return true
    }
    const imageSlot = isImageUploadSlot(slots[slotIndex]!.kind)
    if (totalLeft <= 0 || (imageSlot && imagesLeft === 0)) return false
    let pos = preferred != null && (max === undefined || preferred < max) && row[preferred] == null ? preferred : -1
    if (pos < 0) pos = row.findIndex((cell) => cell === null)
    if (pos < 0 && (max === undefined || row.length < max)) pos = row.length
    if (pos < 0) return false // 槽已满
    while (row.length <= pos) row.push(null)
    if (fill.url) {
      seenUrlBySlot[slotIndex].add(fill.url)
      occupiedUrls.add(fill.url)
    }
    countBySlot[slotIndex]! += 1
    totalLeft -= 1
    if (imageSlot && imagesLeft !== undefined) imagesLeft -= 1
    row[pos] = { ...fill, position: pos }
    return true
  }

  // 1) 连线：一对一落槽，按传进来的先后（画布上 = edge.order 升序 → 数组参考 character1..N 顺序稳定，audit §1d）。
  const canPlaceReference = (index: number, added = 0): boolean => {
    const slot = slots[index]!
    if (!framesOnly) return isReferenceImageSlot(slot)
    return slot.kind === 'first_frame' || (slot.kind === 'image_ref' && !positionsBySlot[index]![0] && !added)
  }
  const placeConnection = (connection: ReferenceConnection): boolean => {
    const { asset } = connection
    const card = isCardConnection(connection)
    // 候选槽依次试：第一格满了落下一格（首尾帧方式下第二条参考连线落尾帧；参考类的图不落）。
    for (const assignment of edgeSlotCandidates(connection.edgeMode, asset, slots)) {
      const slot = slots[assignment.slotIndex]
      if (card && !canPlaceReference(assignment.slotIndex)) continue
      // 待抽帧接力判据按**媒体类型**（asset），不按源节点种类：导入的视频素材 kind='asset'（图/视频同种类），
      // 按种类判会漏判 → 视频 URL 落首帧图槽渲染成 <img src=video.mp4>。
      const isRelay = slot.kind === 'first_frame' && asset === 'video'
      const status: ReferenceFillStatus = isRelay ? 'pending-extraction' : connection.url ? 'resolved' : 'pending-generation'
      const placed = placeAt(assignment.slotIndex, {
        // 待抽帧时不把视频 URL 当填充值（封死「视频/封面冒充首帧」）；待生成时 url 暂空。
        url: isRelay ? null : connection.url || null,
        status,
        origin: {
          type: 'edge', sourceNodeId: connection.sourceNodeId,
          ...(connection.edgeMode ? { semantic: connection.edgeMode } : {}),
          ...(connection.edgeMode === 'last_frame' && isReferenceImageSlot(slot) ? { asReference: true } : {}),
        },
      }, assignment.preferredPosition)
      if (placed) return true
    }
    return false
  }
  // 首尾帧按加入顺序穿插上传图。明确指定的帧先占位；旧边没记录上传先后时沿用边在前。
  // 有序多帧和多图参考数组保留原来的排序。
  const inputs = listPlacementInputs(meta, mode)
  const unused: string[] = []
  const parked: string[] = []
  const cards: ReferenceConnection[] = []
  const heldCards: string[] = []
  const mentioned = options.mentions?.length ? new Set(options.mentions) : null
  const deferred: string[] = []
  const putUploads = (urls: readonly string[]) => {
    if (!urls.length) return
    const part = placeUploadedImages(mode, urls, {
      countBySlot, urls: occupiedUrls,
    }, {
      totalBudget: totalLeft,
      firstFrameEmpty: inputs.firstFrameEmpty,
      parked: inputs.parked,
      ...(mentioned ? { canPlace: (url: string, i: number, added: number) => !mentioned.has(url) || canPlaceReference(i, added) } : {}),
      ...(options.capOf ? { capOf: (slotIndex: number) => options.capOf!(slots[slotIndex]!) } : {}),
    })
    unused.push(...part.unused)
    parked.push(...part.parked)
    part.bySlot.forEach((urls, slotIndex) => {
      for (const url of urls) placeAt(slotIndex, { url, status: 'resolved', origin: { type: 'upload' } })
    })
  }
  let consumed = 0
  const putUploadsThrough = (end: number) => {
    if (end <= consumed) return
    const batch = inputs.list.slice(consumed, end)
    consumed = end
    // 库里 @ 的图与人物连线一样，普通上传优先。
    if (!deferReferences || !mentioned) return putUploads(batch)
    const ready: string[] = []
    for (const url of batch) (mentioned.has(url) && !inputs.parked.has(url) ? deferred : ready).push(url)
    putUploads(ready)
  }
  for (const item of framesFirst(connections, slots)) {
    if (deferReferences && isCardConnection(item)) {
      cards.push(item)
      continue
    }
    if (interleaveUploads && item.uploadsBefore) putUploadsThrough(item.uploadsBefore)
    if (!placeConnection(item) && isCardConnection(item)) heldCards.push(item.sourceNodeId)
  }

  // 2a) 视频 / 音频 / 源视频的上传：各住各的键，填剩余空位。
  slots.forEach((slot, slotIndex) => {
    if (isImageUploadSlot(slot.kind)) return
    const storage = referenceSlotStorage(slot)
    if (!storage) return
    const raw = meta[storage.metaKey]
    const uploads = storage.isArray
      ? (Array.isArray(raw) ? raw : [])
      : [raw]
    for (const value of uploads) {
      const url = typeof value === 'string' ? value.trim() : ''
      if (!url) continue
      placeAt(slotIndex, { url, status: 'resolved', origin: { type: 'upload' } })
    }
  })

  putUploadsThrough(inputs.list.length)
  putUploads(deferred)
  for (const card of cards) {
    if (!placeConnection(card)) heldCards.push(card.sourceNodeId)
  }

  storyboardSequence(meta, positionsBySlot, connections, inputs.list, mode, options)
  const fills = positionsBySlot.map(row => row.filter((cell): cell is ReferenceFill => cell !== null))
  return {
    unused,
    parked,
    heldCards,
    slots: slots.map((slot, slotIndex) => ({
      slotKind: slot.kind,
      label: slot.label,
      min: slot.min,
      // 新连线和 @ 都问实际剩余格。不能用空着的首尾帧挤掉已经在用的上传图。
      max: imagesLeft !== undefined && isImageUploadSlot(slot.kind)
        ? Math.min(slot.max ?? Infinity, fills[slotIndex]!.length + imagesLeft)
        : slot.max,
      numbered: Boolean(slot.characterIndexed),
      accept: SLOT_ACCEPTS[slot.kind],
      fills: fills[slotIndex]!,
    })),
  }
}

function storyboardSequence(
  meta: Record<string, unknown>,
  fills: (ReferenceFill | null)[][],
  connections: readonly ReferenceConnection[],
  uploads: readonly string[],
  mode: ReferenceLayout,
  options: ReferencePlacementOptions,
): void {
  const order = meta.storyboardFrameOrder
  if (!Array.isArray(order) || !order.length || !meta.shotId) return
  const keyframes = mode.slots.findIndex(isOrderedKeyframeSlot)
  const index = keyframes >= 0 ? keyframes : mode.slots.findIndex((slot) => slot.kind === 'image_ref')
  const slot = mode.slots[index]
  if (!slot || order.length > Math.min(slot.max ?? Infinity, options.capOf?.(slot) ?? Infinity)) return
  const otherCount = fills.reduce((n, row, i) => i === index ? n : n + row.filter(Boolean).length, 0)
  if (mode.maxTotalReferences !== undefined && order.length + otherCount > mode.maxTotalReferences) return
  // 只重排已经准入的图。上传序号认当前规范列表，生成图认本方案、本镜、同帧的连线。
  const byKey = new Map<string | number, ReferenceFill>()
  for (const fill of fills[index]) {
    if (!fill) continue
    const upload = fill.url ? uploads.indexOf(fill.url) : -1
    if (upload >= 0) byKey.set(upload, fill)
    if (fill.origin.type !== 'edge') continue
    const origin = fill.origin
    const frame = connections.find((connection) => connection.sourceNodeId === origin.sourceNodeId)?.frame
    if (!frame || frame.designId !== meta.storyboardDesignId || frame.shotId !== meta.shotId) continue
    if (frame.frameId) byKey.set(frame.frameId, fill)
  }
  // 画面按镜内顺序排在前，同一格里的参考图照原来的先后接在后面。少一张画面就不重排。
  const pictures = order.map((key) => byKey.get(key))
  if (!pictures.every((fill): fill is ReferenceFill => Boolean(fill))) return
  // 首尾同一张的循环片：同一张图在画面里出现两次就发两次，不去重。
  const sequence = [...pictures, ...fills[index].filter((fill): fill is ReferenceFill => fill !== null && !pictures.includes(fill))]
  fills[index] = sequence.map((fill, position) => ({ ...fill, position }))
}
