import type { ModelTimelineOperation } from '../../../../electron/shared/timeline/timelineOperations'
import { framingPatchSchema, hasTextLayout, textLayoutPatchSchema, type TextLayoutPatch } from '../../../../electron/shared/agentCapabilities/timelineVisuals'
import { MAX_CLIP_GAIN_DB, MIN_CLIP_GAIN_DB, resolveClipAudio } from '../clipAudio'
import { resolveClipFraming } from '../clipFraming'
import { isFramableClip } from '../framingTarget'
import { trackAccepts, trackForClipType, type TimelineClip, type TimelineState, type TimelineTextClip, type TimelineTrack, type TimelineTransition } from '../timelineTypes'
import { resolveTimelineTransitionFeedback } from '../timelineVisualFeedback'
import { closeTime, followShots, openTime, shotsOf, shotUnder, uncovered, type ShotsChanged, type TimeMap } from './timelineFollow'
import { blocksOf, insertionFrame, lastEndOf, moveTo, nearestLegalStart, withClipStartFrame, type Span } from './timelineGeometry'
import { isFrame, isInteger, warn, type Notes, type TimelineDiagnostic } from './timelineInspect'

// 每个操作怎么改时间轴，只在这一个文件里。界面、Agent、画布剪辑节点、采纳和对账都递操作进来，不自己算。

export type TimelinePlacement = { clip: TimelineClip; startFrame: number; trackId?: string }
export type UntimedCaption = Omit<TimelineTextClip, 'startFrame' | 'endFrame'>
/** 连着放的一串，来源已经备好。落在第几帧由内核按当时的时间轴算：同一批里前面的操作会改位置。 */
export type PlaceInOrder = {
  sequence: readonly { clip: TimelineClip; caption?: UntimedCaption; /** 到这一串里下一段的转场。 */ transition?: Omit<TimelineTransition, 'fromClipId' | 'toClipId'> }[]
  beforeClipId?: string
  startFrame?: number
}

/** 只有我们自己代码能用的操作和参数。给模型的那张表里没有它们，模型填了会在解析时被拒。 */
type HostOperations = {
  remove: { clipId?: string; clipIds?: readonly string[]; ripple?: boolean; /** 连本来就有的空隙一起收掉（画布剪辑节点）。 */ closeAllGaps?: boolean }
  duplicate: { clipId: string }
  /** 多选一起拖：几段的相对位置不变，碰到没选中的片段就停。 */
  shift: { clipIds: readonly string[]; deltaFrame: number }
  'mute-track': { trackId: string; muted: boolean }
  /** 放上时间轴。位置被占时：滑到最近的空位（默认）、拒绝，或插进来（落在片段里就插在近的那条边），把后面的往后推到刚好放得下。 */
  place: PlaceInOrder | { clips: readonly TimelinePlacement[]; textClips?: readonly TimelineTextClip[]; transitions?: readonly TimelineTransition[]; whenOccupied?: 'slide' | 'refuse' | 'push' }
  /** 换素材：换上备好的一段（从它的 offsetStartFrame 放起），或同一条素材改从第几帧放起。 */
  replace: { clipId: string } & ({ clip: TimelineClip; /** 新素材不够长：拒绝（默认），或缩短这一段（重新生成的结果一定要换上）。 */ whenShort?: 'shorten' } | { sourceStartFrame: number })
}
type TimelineOperationKind = ModelTimelineOperation['kind'] | keyof HostOperations
type OperationOf<K extends TimelineOperationKind> = K extends keyof HostOperations
  ? { kind: K } & HostOperations[K]
  : Extract<ModelTimelineOperation, { kind: K }>
export type TimelineOperation = { [K in TimelineOperationKind]: OperationOf<K> }[TimelineOperationKind]

/** 镜头挪了位置或长短的操作交回 ShotsChanged，别的轨统一在 applyOperationRule 里跟；其余操作直接交回时间轴。 */
type Rule<K extends TimelineOperationKind> = (timeline: TimelineState, operation: OperationOf<K>, notes: Notes) => TimelineState | ShotsChanged

export class TimelineRefusal extends Error {
  readonly diagnostic: TimelineDiagnostic
  constructor(code: string, path: string, message: string) {
    super(message)
    this.diagnostic = { code, severity: 'error', path, message }
  }
}
function refuse(code: string, path: string, message: string): never { throw new TimelineRefusal(code, path, message) }

type LocatedClip = { track: TimelineTrack; index: number; clip: TimelineClip }

function findClip(timeline: TimelineState, clipId: string): LocatedClip | null {
  for (const track of timeline.tracks) {
    const index = track.clips.findIndex((clip) => clip.id === clipId)
    if (index >= 0) return { track, index, clip: track.clips[index] }
  }
  return null
}
const requireClip = (timeline: TimelineState, clipId: string, path = 'operation.clipId'): LocatedClip =>
  findClip(timeline, clipId) ?? refuse('clip_not_found', path, `Clip not found: ${clipId}. ${clipList(timeline)}`)
function clipList({ tracks }: TimelineState): string {
  const ids = tracks.flatMap((track) => track.clips).map((clip) => clip.id)
  return ids.length === 0 ? 'The timeline is empty' : `The timeline has ${ids.slice(0, 20).join(', ')}${ids.length > 20 ? ` and ${ids.length - 20} more` : ''}`
}
const requireTrack = (timeline: TimelineState, trackId: string, path: string): TimelineTrack =>
  timeline.tracks.find((track) => track.id === trackId) ?? refuse('track_not_found', path, `Track not found: ${trackId}`)
function requireFrame(value: number, path: string): void {
  if (!isFrame(value)) refuse('operation_frame_invalid', path, 'Frame must be a non-negative safe integer')
}
function requireDelta(value: number): void {
  if (!isInteger(value)) refuse('operation_delta_invalid', 'operation.deltaFrame', 'deltaFrame must be an integer')
}

const withTrackClips = (timeline: TimelineState, trackId: string, clips: TimelineClip[]): TimelineState =>
  ({ ...timeline, tracks: timeline.tracks.map((track) => track.id === trackId ? { ...track, clips } : track) })
const withClip = (timeline: TimelineState, { track, index }: LocatedClip, clip: TimelineClip): TimelineState =>
  withTrackClips(timeline, track.id, track.clips.map((item, at) => at === index ? clip : item))
const withTextClip = (timeline: TimelineState, id: string, patch: Partial<TimelineTextClip>): TimelineState =>
  ({ ...timeline, textClips: timeline.textClips.map((clip) => clip.id === id ? { ...clip, ...patch } : clip) })

const shiftClip = <T extends { startFrame: number; endFrame: number }>(clip: T, delta: number): T =>
  delta === 0 ? clip : { ...clip, startFrame: clip.startFrame + delta, endFrame: clip.endFrame + delta }
const allClipIds = (timeline: TimelineState) => new Set([...timeline.tracks.flatMap((track) => track.clips), ...timeline.textClips].map((clip) => clip.id))
function freeId(taken: ReadonlySet<string>, base: string): string {
  if (!taken.has(base)) return base
  let copy = 2
  while (taken.has(`${base}-${copy}`)) copy += 1
  return `${base}-${copy}`
}

/** 没有要去掉的就还是原来那一份。 */
const without = <T>(items: T[], drop: (item: T, index: number) => boolean): T[] => items.some(drop) ? items.filter((item, index) => !drop(item, index)) : items

/** 改一段露出来的范围。素材总长不变，藏起来的头尾跟着记账；淡入淡出收进新长度里。 */
function withVisibleRange(clip: TimelineClip, startFrame: number, endFrame: number): TimelineClip {
  const range = { startFrame, endFrame, ...(clip.audio ? { audio: resolveClipAudio(clip.audio, endFrame - startFrame) } : {}) }
  return clip.type === 'image' ? { ...clip, ...range, frameCount: endFrame - startFrame } : {
    ...clip,
    ...range,
    offsetStartFrame: Math.max(0, clip.offsetStartFrame + startFrame - clip.startFrame),
    offsetEndFrame: Math.max(0, clip.offsetEndFrame + clip.endFrame - endFrame),
  }
}

/** 转场跟着接缝走：原来首尾相接、挪动后不再相接的转场一起删掉；本来就不成立的不碰。 */
function dropBrokenSeams(before: TimelineState, after: TimelineState, notes: Notes): TimelineState {
  if (!before.transitions?.length || !after.transitions) return after
  const was = resolveTimelineTransitionFeedback(before.tracks, before.transitions)
  const now = resolveTimelineTransitionFeedback(after.tracks, before.transitions)
  const broken = new Set(before.transitions.filter((_transition, index) => was[index].connected && !now[index].connected))
  const transitions = without(after.transitions, (item) => broken.has(item))
  const dropped = after.transitions.filter((item) => broken.has(item))
  if (dropped.length > 0) warn(notes, 'transitions_removed', `Removed with their cut: ${dropped.map((item) => `${item.fromClipId}>${item.toClipId} ${item.type}`).join(', ')}`)
  return { ...after, transitions }
}

/** 抽出一段，插到某一帧前面：补上它原来空出的位置，再把落点起的推开它自己那么长。手拖和「排在哪一段前面」共用。 */
function reorder(clip: TimelineClip, covers: readonly Span[], before: number): { at: number; time: TimeMap } {
  const close = closeTime(uncovered(clip, covers))
  const at = close(before)
  return { at, time: (frame) => openTime(at, clip.endFrame - clip.startFrame)(close(frame)) }
}

/** 点名的那一段画面从第几帧开始。声音没有先后，不能当参照。 */
function frameBefore(timeline: TimelineState, pictures: readonly Span[], clipId: string): number {
  const { clip } = requireClip(timeline, clipId, 'operation.beforeClipId')
  if (clip.type === 'audio') refuse('position_needs_picture', 'operation.beforeClipId', `${clipId} is sound, and only pictures have an order. Next: write startFrame ${clip.startFrame} instead of beforeClipId`)
  return insertionFrame(pictures, clip.startFrame)
}

/** 一串连着放。画面插进次序里，后面的整体后移；声音不推别人，压到了留给整批做完那次检查去拒绝。 */
function placeInOrder(timeline: TimelineState, { sequence, beforeClipId, startFrame }: PlaceInOrder, notes: Notes): ShotsChanged {
  const pictures = shotsOf(timeline).all
  const visual = timeline.tracks.filter((track) => track.type === 'visual').flatMap((track) => track.clips)
  const at = beforeClipId !== undefined ? frameBefore(timeline, pictures, beforeClipId)
    : startFrame !== undefined ? insertionFrame(pictures, startFrame) : lastEndOf(visual)
  const lengthOf = (sound: boolean) => sequence.reduce((sum, { clip }) => (clip.type === 'audio') === sound ? sum + clip.endFrame - clip.startFrame : sum, 0)
  const later = pictures.filter((clip) => clip.startFrame >= at)
  const push = later.reduce((most, clip) => Math.max(most, at + lengthOf(false) - clip.startFrame), 0)
  const time = openTime(at, push)
  const sounds = trackForClipType(timeline, 'audio')?.clips ?? []
  const soundAt = startFrame ?? (beforeClipId === undefined ? 0 : at)
  const fits = lengthOf(true) > 0 ? nearestLegalStart(sounds, lengthOf(true), soundAt) : soundAt
  if (fits !== soundAt) {
    const holders = sounds.filter((clip) => clip.endFrame > soundAt && clip.startFrame < soundAt + lengthOf(true)).map((clip) => `${clip.id} (${clip.startFrame}-${clip.endFrame})`)
    notes.occupied = { code: 'place_occupied', severity: 'error', path: 'operation.startFrame', message: `Sound from frame ${soundAt} would cover ${holders.join(', ')}, and there is one sound track. Next: write startFrame ${fits}, or trim or remove that sound in the same batch` }
  }
  const captioned = new Set(timeline.textClips.map((clip) => clip.sourceNodeId))
  const taken = allClipIds(timeline)
  const cursor = { picture: at, sound: soundAt }
  const captions: TimelineTextClip[] = []
  const placed = sequence.map(({ clip, caption }) => {
    const lane = clip.type === 'audio' ? 'sound' : 'picture'
    const landed = withClipStartFrame(clip, cursor[lane])
    cursor[lane] = landed.endFrame
    if (caption && !captioned.has(caption.sourceNodeId)) {
      const id = freeId(taken, caption.id)
      taken.add(id)
      captioned.add(caption.sourceNodeId)
      captions.push({ ...caption, id, startFrame: landed.startFrame, endFrame: landed.endFrame })
    }
    return landed
  })
  const homeless = placed.find((clip) => !trackForClipType(timeline, clip.type))
  if (homeless) refuse('track_not_found', 'operation.clips', `No track takes ${homeless.type} clips`)
  const tracks = timeline.tracks.map((track) => ({
    ...track,
    clips: [
      ...track.clips.map((clip) => clip.type === 'video' ? moveTo(clip, time(clip.startFrame)) : clip),
      ...placed.filter((clip) => trackForClipType(timeline, clip.type) === track),
    ],
  }))
  const inOrder = sequence.flatMap(({ clip, transition }) => clip.type === 'audio' ? [] : [{ id: clip.id, transition }])
  const transitions = inOrder.slice(0, -1).flatMap(({ id, transition }, index) => transition ? [{ fromClipId: id, toClipId: inOrder[index + 1].id, ...transition }] : [])
  return {
    after: { ...timeline, tracks, textClips: [...timeline.textClips, ...captions], ...(transitions.length > 0 ? { transitions: [...(timeline.transitions ?? []), ...transitions] } : {}) },
    ...(push > 0 ? { time } : {}),
  }
}

/**
 * 按序插入：把一段放到某一帧的唯一规则。
 *  - 落点是空位，或它本来就是最后一段往后拖：原样放下，别的不动。
 *  - 压到别的片段，或到了片尾（正好等于片尾也算）：按中心越过了几个邻居的中点决定排在第几位。
 *    次序没变：停在前后两段之间离落点最近的空位，别的不动。
 *    次序变了：补上它原来空出的位置，后面的整体后推。只补、只推它自己那段长度，别处已有的空位一帧不动。
 * time 是同一次补和推的新旧对照：这条轨照它排，别的轨也照它跟。
 */
function insertInOrder(clips: readonly TimelineClip[], clip: TimelineClip, startFrame: number): { clips: TimelineClip[]; time?: TimeMap } {
  const duration = clip.endFrame - clip.startFrame
  const others = clips.filter((item) => item.id !== clip.id)
  const free = others.every((item) => startFrame >= item.endFrame || item.startFrame >= startFrame + duration)
  const wasLast = others.every((item) => item.startFrame < clip.startFrame)
  if (free && (startFrame < lastEndOf(others) || wasLast)) return { clips: [...others, withClipStartFrame(clip, startFrame)] }
  const blocks = blocksOf(others)
  const center = startFrame + duration / 2
  const index = blocks.filter((block) => (block.startFrame + block.endFrame) / 2 < center).length
  const low = blocks[index - 1]?.endFrame ?? 0
  const high = (blocks[index]?.startFrame ?? Number.MAX_SAFE_INTEGER) - duration
  const sameOrder = index === blocks.filter((block) => block.startFrame < clip.startFrame).length
  if (sameOrder && low <= high) return { clips: [...others, withClipStartFrame(clip, Math.max(low, Math.min(high, startFrame)))] }
  const { at, time } = reorder(clip, blocks, blocks[index]?.startFrame ?? low)
  return { clips: [...others.map((item) => moveTo(item, time(item.startFrame))), withClipStartFrame(clip, at)], time }
}

/** 成组拖动最多能挪多少：选中的不压到没选中的，也不越过 0。跟着选中镜头一起走的不算挡路。 */
function clampShift(timeline: TimelineState, ids: ReadonlySet<string>, deltaFrame: number): number {
  let low = -Number.MAX_SAFE_INTEGER
  let high = Number.MAX_SAFE_INTEGER
  const shots = shotsOf(timeline)
  for (const track of timeline.tracks) {
    const others = track.clips.filter((clip) => !ids.has(clip.id) && !ids.has(shotUnder(shots, clip)?.id ?? ''))
    for (const clip of track.clips.filter((item) => ids.has(item.id))) {
      low = Math.max(low, lastEndOf(others.filter((other) => other.endFrame <= clip.startFrame)) - clip.startFrame)
      high = others.reduce((limit, other) => other.startFrame >= clip.endFrame ? Math.min(limit, other.startFrame - clip.endFrame) : limit, high)
    }
  }
  return low > high ? 0 : Math.max(low, Math.min(high, deltaFrame))
}

function rippleLane<T extends { startFrame: number; endFrame: number }>(clips: T[], fromFrame: number, deltaFrame: number, path: string): T[] {
  const staying = clips.filter((clip) => clip.startFrame < fromFrame)
  const shifted = clips.filter((clip) => clip.startFrame >= fromFrame).map((clip) => shiftClip(clip, deltaFrame))
  if (shifted.some((clip) => clip.startFrame < 0)) refuse('ripple_before_zero', path, 'Ripple would move a clip before frame zero')
  if (deltaFrame < 0 && shifted.some((clip) => clip.startFrame < lastEndOf(staying))) refuse('ripple_overlap', path, 'Ripple would make clips overlap')
  return [...staying, ...shifted]
}

function applyTextLayout(timeline: TimelineState, id: string, { position, scale, fontFamily }: TextLayoutPatch): TimelineState {
  const parsed = textLayoutPatchSchema.safeParse({ position, scale, fontFamily })
  if (!parsed.success || !hasTextLayout(parsed.data)) return refuse('text_layout_invalid', 'operation', 'Provide a valid position, scale or font id')
  return withTextClip(timeline, id, Object.fromEntries(Object.entries(parsed.data).filter(([, value]) => value !== undefined)))
}

/**
 * 字幕改时间。长短不变，或者新旧位置不挨着 = 整条挪走：被占就滑到最近的空位。
 * 其余 = 改长短（「对齐到所在镜头」两头一起改）：哪一头碰到相邻字幕，哪一头停住。
 */
function retimeText(timeline: TimelineState, clip: TimelineTextClip, startFrame: number, endFrame: number, notes: Notes): TimelineState {
  const others = timeline.textClips.filter((item) => item.id !== clip.id)
  const sameLength = endFrame - startFrame === clip.endFrame - clip.startFrame
  if (sameLength || endFrame <= clip.startFrame || startFrame >= clip.endFrame) {
    const start = nearestLegalStart(others, endFrame - startFrame, startFrame)
    return withTextClip(timeline, clip.id, { startFrame: start, endFrame: start + endFrame - startFrame })
  }
  const previousEnd = lastEndOf(others.filter((item) => item.startFrame < clip.startFrame))
  const nextStart = others.reduce((start, item) => item.startFrame >= clip.startFrame ? Math.min(start, item.startFrame) : start, Number.MAX_SAFE_INTEGER)
  const start = Math.max(startFrame, Math.min(clip.startFrame, previousEnd))
  const end = Math.min(endFrame, Math.max(clip.endFrame, nextStart))
  if (start !== startFrame || end !== endFrame) warn(notes, 'text_time_clamped', `Stopped at the neighbouring text clip: ${start}-${end}`)
  return withTextClip(timeline, clip.id, { startFrame: start, endFrame: end })
}

function requireTextRange(startFrame: number, endFrame: number): void {
  if (!isFrame(startFrame) || !isInteger(endFrame) || endFrame <= startFrame) refuse('text_time_invalid', 'operation', 'Text range must be a non-empty frame range')
}

function placeTextClip(timeline: TimelineState, clip: TimelineTextClip): TimelineState {
  if (allClipIds(timeline).has(clip.id)) refuse('text_id_conflict', 'operation.id', `Text clip id already exists: ${clip.id}`)
  const start = nearestLegalStart(timeline.textClips, clip.endFrame - clip.startFrame, clip.startFrame)
  return { ...timeline, textClips: [...timeline.textClips, withClipStartFrame(clip, start)] }
}

const RULES: { [K in TimelineOperationKind]: Rule<K> } = {
  move(timeline, { clipId, startFrame, beforeClipId }) {
    const { track, clip } = requireClip(timeline, clipId)
    const shots = shotsOf(timeline).all
    if (beforeClipId !== undefined) {
      const others = shots.filter((shot) => shot !== clip)
      const before = frameBefore(timeline, others, beforeClipId)
      if (clip.type === 'audio') refuse('position_needs_picture', 'operation.clipId', `${clipId} is sound, and only pictures have an order. Next: write startFrame ${before} instead of beforeClipId`)
      const { at, time } = reorder(clip, others, before)
      if (beforeClipId === clipId || at === clip.startFrame) return timeline
      const tracks = timeline.tracks.map((item) => ({ ...item, clips: item.clips.map((other) => other === clip ? withClipStartFrame(clip, at) : other.type === 'video' ? moveTo(other, time(other.startFrame)) : other) }))
      return { after: { ...timeline, tracks }, rearranged: true, time }
    }
    if (startFrame === undefined) return refuse('move_position_required', 'operation', 'Write beforeClipId or startFrame')
    requireFrame(startFrame, 'operation.startFrame')
    if (startFrame === clip.startFrame) return timeline
    const { clips, time } = insertInOrder(track.clips, clip, startFrame)
    return { after: withTrackClips(timeline, track.id, clips), rearranged: true, time: shots.includes(clip) ? time : undefined }
  },

  remove(timeline, { clipId, clipIds, ripple, closeAllGaps }) {
    const ids = new Set([clipId, ...(clipIds ?? [])].map((id) => String(id ?? '').trim()).filter(Boolean))
    if (ids.size === 0) refuse('remove_ids_required', 'operation.clipIds', 'At least one clip id is required')
    const missing = [...ids].filter((id) => !findClip(timeline, id))
    if (missing.length > 0) refuse('clip_not_found', 'operation.clipIds', `Clip not found: ${missing.join(', ')}`)
    const after = {
      ...timeline,
      tracks: timeline.tracks.map((track) => ({ ...track, clips: without(track.clips, (clip) => ids.has(clip.id)) })),
      transitions: timeline.transitions && without(timeline.transitions, (item) => ids.has(item.fromClipId) || ids.has(item.toClipId)),
    }
    if (!ripple && !closeAllGaps) return after
    // 只收真正空出来的时间：还有别的镜头占着的不收。背景图、声音、字幕不算占着。
    const shots = shotsOf(timeline).all
    const left: Span[] = shots.filter((shot) => !ids.has(shot.id))
    const freed = closeAllGaps ? uncovered({ startFrame: 0, endFrame: lastEndOf(left) }, left)
      : shots.filter((shot) => ids.has(shot.id)).reduce<Span[]>((free, shot) => [...free, ...uncovered(shot, [...left, ...free])], [])
    const time = closeTime(freed)
    const close = (clip: TimelineClip) => clip.type === 'video' ? moveTo(clip, time(clip.startFrame)) : clip
    return { after: { ...after, tracks: after.tracks.map((track) => ({ ...track, clips: track.clips.map(close) })) }, time }
  },

  split(timeline, { clipId, atFrame, rightClipId }) {
    requireFrame(atFrame, 'operation.atFrame')
    const at = requireClip(timeline, clipId)
    const { track, clip } = at
    if (atFrame <= clip.startFrame || atFrame >= clip.endFrame) refuse('split_out_of_range', 'operation.atFrame', 'Split frame must be inside the visible clip range')
    const taken = allClipIds(timeline)
    const requested = rightClipId?.trim()
    if (requested && taken.has(requested)) refuse('split_id_conflict', 'operation.rightClipId', 'Requested split clip id already exists')
    const rightId = requested || freeId(taken, `${clip.id}-split`)
    // 淡入归前半、淡出归后半，切口处两边都不带。
    const left = withVisibleRange(clip.audio ? { ...clip, audio: { ...clip.audio, fadeOutFrames: 0 } } : clip, clip.startFrame, atFrame)
    const right = withVisibleRange(clip.audio ? { ...clip, audio: { ...clip.audio, fadeInFrames: 0 } } : clip, atFrame, clip.endFrame)
    return {
      ...withTrackClips(timeline, track.id, [...track.clips.filter((item) => item !== clip), left, { ...right, id: rightId }]),
      transitions: timeline.transitions?.map((item) => item.fromClipId === clipId ? { ...item, fromClipId: rightId } : item),
    }
  },

  trim(timeline, { clipId, edge, deltaFrame }, notes) {
    requireDelta(deltaFrame)
    const at = requireClip(timeline, clipId)
    const { clip, track, index } = at
    const image = clip.type === 'image'
    const sourceStart = clip.startFrame - clip.offsetStartFrame
    // 最短 1 帧；名下有几条字幕，就至少几帧。
    const shots = shotsOf(timeline)
    const least = Math.min(clip.endFrame - clip.startFrame, Math.max(1, timeline.textClips.filter((item) => shotUnder(shots, item) === clip).length))
    // 现在的边永远算合法：老项目里已经重叠的片段也能照常裁。
    const [current, low, high] = edge === 'left'
      ? [clip.startFrame, Math.min(clip.startFrame, Math.max(track.clips[index - 1]?.endFrame ?? 0, image ? 0 : sourceStart)), clip.endFrame - least]
      : [clip.endFrame, clip.startFrame + least, Math.max(clip.endFrame, Math.min(track.clips[index + 1]?.startFrame ?? Number.MAX_SAFE_INTEGER, image ? Number.MAX_SAFE_INTEGER : sourceStart + clip.frameCount))]
    const applied = Math.max(low, Math.min(high, current + deltaFrame))
    if (applied !== current + deltaFrame) warn(notes, 'trim_clamped', 'Trim was clamped by the track boundary, source window or its captions')
    if (applied === current) return timeline
    return { after: withClip(timeline, at, edge === 'left' ? withVisibleRange(clip, applied, clip.endFrame) : withVisibleRange(clip, clip.startFrame, applied)), resized: true }
  },

  'source-window'(timeline, { clipId, sourceStartFrame, sourceEndFrame }) {
    const at = requireClip(timeline, clipId)
    const { clip, track, index } = at
    if (clip.type === 'image') refuse('source_window_unsupported', 'operation.clipId', 'Image clips do not have a source window')
    if (!isFrame(sourceStartFrame) || !isInteger(sourceEndFrame) || sourceEndFrame <= sourceStartFrame) refuse('source_window_invalid', 'operation', 'Source window must be a non-empty integer range')
    if (sourceEndFrame > clip.frameCount) refuse('source_window_out_of_range', 'operation.sourceEndFrame', 'Source window cannot exceed frameCount')
    const duration = sourceEndFrame - sourceStartFrame
    const endFrame = clip.startFrame + duration
    const next = track.clips[index + 1]
    if (next && endFrame > next.startFrame && endFrame > clip.endFrame) refuse('source_window_overlap', 'operation.sourceEndFrame', 'Source window duration would overlap the next clip')
    const after = withClip(timeline, at, {
      ...clip,
      endFrame,
      offsetStartFrame: sourceStartFrame,
      offsetEndFrame: clip.frameCount - sourceEndFrame,
      ...(clip.audio ? { audio: resolveClipAudio(clip.audio, duration) } : {}),
    })
    return { after, resized: true }
  },

  /** 从某一帧起整体挪。画面切在起点上做不成；声音横跨起点的留下，归某一镜的跟那一镜走。指声音轨时镜头没动，只挪那条轨。 */
  ripple(timeline, { fromFrame, deltaFrame, trackId }, notes) {
    requireFrame(fromFrame, 'operation.fromFrame')
    requireDelta(deltaFrame)
    if (deltaFrame === 0) { warn(notes, 'ripple_noop', 'deltaFrame is zero'); return timeline }
    const only = trackId === undefined ? null : requireTrack(timeline, trackId, 'operation.trackId')
    const tracks = timeline.tracks.map((track, index) => {
      if (only ? track !== only : track.type === 'audio') return track
      if (track.type === 'visual' && track.clips.some((clip) => clip.startFrame < fromFrame && clip.endFrame > fromFrame)) refuse('ripple_inside_clip', `tracks[${index}]`, 'Ripple boundary cannot fall inside a clip')
      return { ...track, clips: rippleLane(track.clips, fromFrame, deltaFrame, `tracks[${index}]`) }
    })
    const after = { ...timeline, tracks }
    return only?.type === 'audio' ? after : { after, time: openTime(fromFrame, deltaFrame) }
  },

  transition(timeline, operation) {
    const { fromClipId, toClipId } = operation
    const samePair = (item: { fromClipId: string; toClipId: string }) => item.fromClipId === fromClipId && item.toClipId === toClipId
    const others = (timeline.transitions ?? []).filter((item) => !samePair(item))
    if (operation.action === 'remove') return { ...timeline, transitions: others }
    const { type, durationFrames } = operation
    if (!type) refuse('transition_type_required', 'operation.type', 'Transition type is required when setting a transition')
    if (durationFrames !== undefined && (!isInteger(durationFrames) || durationFrames < 1)) refuse('transition_duration_invalid', 'operation.durationFrames', 'Transition duration must be a positive integer')
    const transitions = [...others, { fromClipId, toClipId, type, ...(durationFrames === undefined ? {} : { durationFrames }) }]
    const issue = resolveTimelineTransitionFeedback(timeline.tracks, transitions).find((entry) => samePair(entry.transition) && entry.reason)
    if (issue) refuse(`transition_${issue.reason}`, 'operation', `Transition cannot be applied: ${issue.reason}`)
    return { ...timeline, transitions }
  },

  text(timeline, operation, notes) {
    if (operation.action === 'add') {
      const { id, text, style, startFrame, endFrame, sourceNodeId } = operation
      if (allClipIds(timeline).has(id)) refuse('text_id_conflict', 'operation.id', `Text clip id already exists: ${id}`)
      requireTextRange(startFrame, endFrame)
      const next = placeTextClip(timeline, { id, text, style, startFrame, endFrame, ...(sourceNodeId ? { sourceNodeId } : {}) })
      return hasTextLayout(operation) ? applyTextLayout(next, id, operation) : next
    }
    const id = operation.clipId
    const clip = timeline.textClips.find((item) => item.id === id) ?? refuse('text_clip_not_found', 'operation.clipId', `Text clip not found: ${id}`)
    switch (operation.action) {
      case 'remove': return { ...timeline, textClips: timeline.textClips.filter((item) => item !== clip) }
      case 'edit': return withTextClip(timeline, id, { text: operation.text })
      case 'layout': return applyTextLayout(timeline, id, operation)
      case 'style': return withTextClip(timeline, id, { style: operation.style })
      case 'time':
        requireTextRange(operation.startFrame, operation.endFrame)
        return retimeText(timeline, clip, operation.startFrame, operation.endFrame, notes)
    }
  },

  'clip-framing'(timeline, { clipId, framing }) {
    const at = requireClip(timeline, clipId)
    if (!isFramableClip(at.clip)) refuse('clip_framing_unsupported', 'operation.clipId', 'Only image and video clips support framing')
    const patch = framingPatchSchema.safeParse(framing)
    if (!patch.success) return refuse('clip_framing_invalid', 'operation.framing', patch.error.issues[0].message)
    return withClip(timeline, at, { ...at.clip, framing: resolveClipFraming({ framing: { ...at.clip.framing, ...patch.data } }) })
  },

  'clip-audio'(timeline, { clipId, audio }) {
    const at = requireClip(timeline, clipId)
    const { clip } = at
    if (clip.type === 'image') refuse('clip_audio_unsupported', 'operation.audio', 'Image clips cannot carry audio settings')
    const { gainDb, fadeInFrames, fadeOutFrames } = audio
    const durationFrames = clip.endFrame - clip.startFrame
    if (gainDb !== undefined && (!Number.isFinite(gainDb) || gainDb < MIN_CLIP_GAIN_DB || gainDb > MAX_CLIP_GAIN_DB)) {
      refuse('clip_audio_gain_invalid', 'operation.audio.gainDb', `gainDb must be between ${MIN_CLIP_GAIN_DB} and ${MAX_CLIP_GAIN_DB}`)
    }
    for (const [field, frames] of Object.entries({ fadeInFrames, fadeOutFrames })) {
      if (frames !== undefined && (!isFrame(frames) || frames > durationFrames)) refuse('clip_audio_fade_invalid', `operation.audio.${field}`, `${field} must fit the visible clip duration`)
    }
    const merged = { ...clip.audio, ...Object.fromEntries(Object.entries(audio).filter(([, value]) => value !== undefined)) }
    if ((merged.fadeInFrames ?? 0) + (merged.fadeOutFrames ?? 0) > durationFrames) refuse('clip_audio_fade_overlap', 'operation.audio', 'Audio fades cannot exceed the visible clip duration')
    return withClip(timeline, at, { ...clip, audio: resolveClipAudio(merged, durationFrames) })
  },

  duplicate(timeline, { clipId }) {
    const { track, clip } = requireClip(timeline, clipId)
    const copy = { ...clip, id: freeId(allClipIds(timeline), `${clip.id}-copy`) }
    const start = nearestLegalStart(track.clips, clip.endFrame - clip.startFrame, clip.endFrame)
    return withTrackClips(timeline, track.id, [...track.clips, withClipStartFrame(copy, start)])
  },

  shift(timeline, { clipIds, deltaFrame }) {
    requireDelta(deltaFrame)
    const ids = new Set(clipIds)
    ids.forEach((id) => requireClip(timeline, id))
    const delta = clampShift(timeline, ids, deltaFrame)
    if (delta === 0) return timeline
    const tracks = timeline.tracks.map((track) => track.clips.some((clip) => ids.has(clip.id))
      ? { ...track, clips: track.clips.map((clip) => ids.has(clip.id) ? shiftClip(clip, delta) : clip) }
      : track)
    return { after: { ...timeline, tracks }, rearranged: true }
  },

  'mute-track'(timeline, { trackId, muted }) {
    const track = requireTrack(timeline, trackId, 'operation.trackId')
    return withTrackClips(timeline, trackId, track.clips.map((clip) => clip.type === 'image' ? clip : { ...clip, audio: { ...clip.audio, muted } }))
  },

  place(timeline, operation, notes) {
    if ('sequence' in operation) return placeInOrder(timeline, operation, notes)
    const { clips, textClips = [], transitions = [], whenOccupied = 'slide' } = operation
    let next = timeline
    let time: TimeMap | undefined
    for (const { clip, startFrame: wanted, trackId } of clips) {
      requireFrame(wanted, 'operation.clips')
      const track = trackId === undefined
        ? trackForClipType(next, clip.type) ?? refuse('track_not_found', 'operation.clips', `No track takes ${clip.type} clips`)
        : requireTrack(next, trackId, 'operation.clips')
      if (!trackAccepts(track, clip.type)) refuse('track_type_mismatch', 'operation.clips', `Track ${track.id} does not take ${clip.type} clips`)
      if (allClipIds(next).has(clip.id)) refuse('clip_id_duplicate', 'operation.clips', `Duplicate clip id: ${clip.id}`)
      const duration = clip.endFrame - clip.startFrame
      if (duration < 1) refuse('end_frame_invalid', 'operation.clips', `Clip ${clip.id} has no visible frames`)
      const startFrame = whenOccupied === 'push' ? insertionFrame(track.clips, wanted) : wanted
      const later = track.clips.filter((item) => item.startFrame >= startFrame)
      const push = whenOccupied === 'push' ? later.reduce((most, item) => Math.max(most, startFrame + duration - item.startFrame), 0) : 0
      const others = track.clips.map((item) => shiftClip(item, later.includes(item) ? push : 0))
      const start = nearestLegalStart(others, duration, startFrame)
      if (whenOccupied !== 'slide' && start !== startFrame) refuse('place_occupied', 'operation.clips', `Track ${track.id} is occupied at frame ${startFrame}`)
      next = withTrackClips(next, track.id, [...others, withClipStartFrame(clip, start)])
      if (push > 0 && shotsOf(next).all.some((shot) => shot.id === clip.id)) {
        const [earlier, open] = [time, openTime(startFrame, push)]
        time = (frame) => open(earlier ? earlier(frame) : frame)
      }
    }
    next = textClips.reduce(placeTextClip, next)
    const kept = [...(next.transitions ?? [])]
    for (const item of transitions) {
      const known = kept.some((other) => other.fromClipId === item.fromClipId && other.toClipId === item.toClipId)
      if (!known && findClip(next, item.fromClipId) && findClip(next, item.toClipId)) kept.push(item)
    }
    const after = kept.length === (next.transitions?.length ?? 0) ? next : { ...next, transitions: kept }
    return time ? { after, time } : after
  },

  /** 位置和长度都不动，也不变长：多出来的留在素材里。调好的取景、音量和淡入淡出留在这一段上。 */
  replace(timeline, operation, notes) {
    const { clipId } = operation
    const at = requireClip(timeline, clipId)
    const { clip: current, track } = at
    const next = 'clip' in operation ? operation.clip : { ...current, offsetStartFrame: operation.sourceStartFrame }
    requireFrame(next.offsetStartFrame, 'operation.sourceStartFrame')
    const image = next.type === 'image'
    if (image && !('clip' in operation)) refuse('replace_same_picture', 'operation.sourceId', `${clipId} is a still picture, so it has no other part to show. Next: write the sourceId of another picture or video`)
    if ((next.type === 'audio') !== (current.type === 'audio')) refuse('replace_kind_mismatch', 'operation.sourceId', `${clipId} is ${current.type === 'audio' ? 'sound' : 'picture'} and the new source is ${next.type}. Next: use place to add it, and remove ${clipId} if it should go`)
    const length = current.endFrame - current.startFrame
    const shorten = 'clip' in operation && operation.whenShort === 'shorten'
    const from = image ? 0 : shorten ? Math.min(next.offsetStartFrame, next.frameCount - 1) : next.offsetStartFrame
    const left = image ? length : next.frameCount - from
    if (left < length && !shorten) {
      refuse('replace_too_short', 'operation.sourceId', `The source has ${Math.max(0, left)} frames from its frame ${from} on, and ${clipId} is ${length} long: ${length - Math.max(0, left)} short. Next: ${next.frameCount >= length
        ? `write sourceStartFrame ${next.frameCount - length} or lower` : `pick a longer source, or first trim ${clipId} on the right by deltaFrame ${next.frameCount - length} in the same batch`}`)
    }
    const shown = Math.min(left, length)
    if (left > shown && 'clip' in operation) warn(notes, 'replace_rest_left_out', `${left - shown} more frames of the new source were left out: ${clipId} keeps its length`)
    const { audio: _audio, framing: _framing, ...source } = next
    const swapped: TimelineClip = {
      ...source, id: clipId, startFrame: current.startFrame, endFrame: current.startFrame + shown,
      frameCount: image ? shown : next.frameCount, offsetStartFrame: from, offsetEndFrame: image ? 0 : left - shown,
      ...(current.framing ? { framing: current.framing } : {}),
      ...(current.audio && !image ? { audio: resolveClipAudio(current.audio, shown) } : {}),
    }
    if (trackAccepts(track, swapped.type)) return { after: withClip(timeline, at, swapped), resized: true }
    // 图片和视频互换要换到另一条画面轨，接不上的转场跟着去掉。
    const target = trackForClipType(timeline, swapped.type) ?? refuse('track_not_found', 'operation.sourceId', `No track takes ${swapped.type} clips`)
    const lifted = withTrackClips(timeline, track.id, without(track.clips, (clip) => clip === current))
    return { after: withTrackClips(lifted, target.id, [...target.clips, swapped]) }
  },
}

export function applyOperationRule(timeline: TimelineState, operation: TimelineOperation, notes: Notes): TimelineState {
  const rule = RULES[operation.kind] as Rule<typeof operation.kind>
  const changed = rule(timeline, operation as never, notes)
  if (!('after' in changed)) return changed
  const next = followShots(timeline, changed, notes)
  return changed.resized ? next : dropBrokenSeams(timeline, next, notes)
}
