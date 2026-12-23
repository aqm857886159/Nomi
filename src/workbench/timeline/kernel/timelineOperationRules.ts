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

/** 只有我们自己代码能用的操作和参数。给模型的那张表里没有它们，模型填了会在解析时被拒。 */
type HostOperations = {
  remove: { clipId?: string; clipIds?: readonly string[]; ripple?: boolean; /** 连本来就有的空隙一起收掉（画布剪辑节点）。 */ closeAllGaps?: boolean }
  duplicate: { clipId: string }
  /** 多选一起拖：几段的相对位置不变，碰到没选中的片段就停。 */
  shift: { clipIds: readonly string[]; deltaFrame: number }
  'mute-track': { trackId: string; muted: boolean }
  /** 放上时间轴。位置被占时：滑到最近的空位（默认）、拒绝，或插进来（落在片段里就插在近的那条边），把后面的往后推到刚好放得下。 */
  place: { clips: readonly TimelinePlacement[]; textClips?: readonly TimelineTextClip[]; transitions?: readonly TimelineTransition[]; whenOccupied?: 'slide' | 'refuse' | 'push' }
  'set-source': { clipId: string; clip: TimelineClip }
}
type TimelineOperationKind = ModelTimelineOperation['kind'] | keyof HostOperations
type OperationOf<K extends TimelineOperationKind> = K extends keyof HostOperations
  ? { kind: K } & HostOperations[K]
  : Extract<ModelTimelineOperation, { kind: K }>
export type TimelineOperation = { [K in TimelineOperationKind]: OperationOf<K> }[TimelineOperationKind]

/**
 * 规则手里的每样东西都带着「文件里的原样」这一格。在原来的对象上改，它自然跟着；照字段另拼一个，编译不过。
 * 真是新来的东西，只从 bringIn 进来。
 */
type Kept<T> = T & { unseen: Record<string, unknown> | undefined }
type KeptTimeline = Omit<TimelineState, 'tracks' | 'textClips' | 'transitions' | 'unseen'> & {
  tracks: Array<Omit<TimelineTrack, 'clips'> & { clips: Kept<TimelineClip>[] }>
  textClips: Kept<TimelineTextClip>[]
  transitions?: Kept<TimelineTransition>[]
  unseen: TimelineState['unseen']
}
const bringIn = <T extends TimelineClip | TimelineTextClip | TimelineTransition>(item: T) => item as Kept<T>
/** 创作者换了这一项：文件里那个这一版认不出的旧值也一起换掉，以后再换回来不会变回它。值没变不算换。 */
const choose = <T extends { unseen: Record<string, unknown> | undefined }, K extends keyof T>(item: T, field: K, value: T[K]): T =>
  item[field] === value ? item : { ...item, [field]: value, ...(item.unseen ? { unseen: { ...item.unseen, [field]: value } } : {}) }

/** 镜头挪了位置或长短的操作交回 ShotsChanged，别的轨统一在 applyOperationRule 里跟；其余操作直接交回时间轴。换结果（set-source）也直接交回：它是画布带过来的，撤销不了，只许动那一镜自己。 */
type Rule<K extends TimelineOperationKind> = (timeline: KeptTimeline, operation: OperationOf<K>, notes: Notes) => KeptTimeline | (ShotsChanged & { after: KeptTimeline })

export class TimelineRefusal extends Error {
  readonly diagnostic: TimelineDiagnostic
  constructor(code: string, path: string, message: string) {
    super(message)
    this.diagnostic = { code, severity: 'error', path, message }
  }
}
function refuse(code: string, path: string, message: string): never { throw new TimelineRefusal(code, path, message) }

type LocatedClip = { track: KeptTimeline['tracks'][number]; index: number; clip: Kept<TimelineClip> }

function findClip(timeline: KeptTimeline, clipId: string): LocatedClip | null {
  for (const track of timeline.tracks) {
    const index = track.clips.findIndex((clip) => clip.id === clipId)
    if (index >= 0) return { track, index, clip: track.clips[index] }
  }
  return null
}
const requireClip = (timeline: KeptTimeline, clipId: string): LocatedClip =>
  findClip(timeline, clipId) ?? refuse('clip_not_found', 'operation.clipId', `Clip not found: ${clipId}`)
const requireTrack = (timeline: KeptTimeline, trackId: string, path: string): LocatedClip['track'] =>
  timeline.tracks.find((track) => track.id === trackId) ?? refuse('track_not_found', path, `Track not found: ${trackId}`)
function requireFrame(value: number, path: string): void {
  if (!isFrame(value)) refuse('operation_frame_invalid', path, 'Frame must be a non-negative safe integer')
}
function requireDelta(value: number): void {
  if (!isInteger(value)) refuse('operation_delta_invalid', 'operation.deltaFrame', 'deltaFrame must be an integer')
}

const withTrackClips = (timeline: KeptTimeline, trackId: string, clips: Kept<TimelineClip>[]): KeptTimeline =>
  ({ ...timeline, tracks: timeline.tracks.map((track) => track.id === trackId ? { ...track, clips } : track) })
const withClip = (timeline: KeptTimeline, { track, index }: LocatedClip, clip: Kept<TimelineClip>): KeptTimeline =>
  withTrackClips(timeline, track.id, track.clips.map((item, at) => at === index ? clip : item))
const withTextClip = (timeline: KeptTimeline, id: string, patch: Partial<TimelineTextClip>): KeptTimeline =>
  ({ ...timeline, textClips: timeline.textClips.map((clip) => clip.id === id ? { ...clip, ...patch } : clip) })

const shiftClip = <T extends { startFrame: number; endFrame: number }>(clip: T, delta: number): T =>
  delta === 0 ? clip : { ...clip, startFrame: clip.startFrame + delta, endFrame: clip.endFrame + delta }
const allClipIds = (timeline: TimelineState) => new Set([...timeline.tracks.flatMap((track) => track.clips), ...timeline.textClips].map((clip) => clip.id))
/** 取新编号时要避开的：时间轴上有的，加上文件里有、这一版看不到的。 */
const takenIds = (timeline: TimelineState) => new Set([...allClipIds(timeline), ...(timeline.unseen ?? [])])
function freeId(taken: ReadonlySet<string>, base: string): string {
  if (!taken.has(base)) return base
  let copy = 2
  while (taken.has(`${base}-${copy}`)) copy += 1
  return `${base}-${copy}`
}

/** 没有要去掉的就还是原来那一份。 */
const without = <T>(items: T[], drop: (item: T, index: number) => boolean): T[] => items.some(drop) ? items.filter((item, index) => !drop(item, index)) : items

/** 改一段露出来的范围。素材总长不变，藏起来的头尾跟着记账；淡入淡出收进新长度里。 */
function withVisibleRange(clip: Kept<TimelineClip>, startFrame: number, endFrame: number): Kept<TimelineClip> {
  const range = { startFrame, endFrame, ...(clip.audio ? { audio: resolveClipAudio(clip.audio, endFrame - startFrame) } : {}) }
  return clip.type === 'image' ? { ...clip, ...range, frameCount: endFrame - startFrame } : {
    ...clip,
    ...range,
    offsetStartFrame: Math.max(0, clip.offsetStartFrame + startFrame - clip.startFrame),
    offsetEndFrame: Math.max(0, clip.offsetEndFrame + clip.endFrame - endFrame),
  }
}

/** 转场跟着接缝走：原来首尾相接、挪动后不再相接的转场一起删掉；本来就不成立的不碰。 */
function dropBrokenSeams(before: TimelineState, after: TimelineState): TimelineState {
  if (!before.transitions?.length) return after
  const was = resolveTimelineTransitionFeedback(before.tracks, before.transitions)
  const now = resolveTimelineTransitionFeedback(after.tracks, before.transitions)
  return { ...after, transitions: without(before.transitions, (_transition, index) => was[index].connected && !now[index].connected) }
}

/**
 * 按序插入：把一段放到某一帧的唯一规则。
 *  - 落点是空位：原样放下，别的不动。
 *  - 压到别的片段，或到了片尾（正好等于片尾也算）：看它的边到没到邻居的中点，到了就排到那一侧，正好压在中点上也算到了。往后挪看末尾；往前挪、从别的轨过来看开头。
 *    次序没变：别的不动。次序变了：收掉它空出来的时间，再在它停下的地方插进同样长的时间。
 *    它停在前后两段之间离落点最近的地方；换到最后就紧接着前一段。从别的轨过来的没有空出位置，只插不收。
 *    所以片尾不动，总空位不变。只有挪的本来就是最后一段时例外：片尾由它自己定，它前面的空位会变。
 *  - 老项目里叠着的几段当一整段算：让到放得下它为止，不会插进一叠中间。
 * time 是同一次收和插的新旧对照：这条轨照它排，别的轨也照它跟。
 */
function insertInOrder(clips: readonly Kept<TimelineClip>[], clip: Kept<TimelineClip>, startFrame: number): { clips: Kept<TimelineClip>[]; time?: TimeMap } {
  const duration = clip.endFrame - clip.startFrame
  const others = clips.filter((item) => item.id !== clip.id)
  const fromThisTrack = others.length < clips.length
  const free = others.every((item) => startFrame >= item.endFrame || item.startFrame >= startFrame + duration)
  if (free && (startFrame < lastEndOf(others) || !fromThisTrack)) return { clips: [...others, withClipStartFrame(clip, startFrame)] }
  const blocks = blocksOf(others)
  const onward = fromThisTrack && startFrame > clip.startFrame
  const index = blocks.map((block) => (block.startFrame + block.endFrame) / 2).filter((middle) => onward ? middle <= startFrame + duration : middle < startFrame).length
  const stays = fromThisTrack && index === blocks.filter((block) => block.startFrame < clip.startFrame).length
  const close = closeTime(fromThisTrack && !stays ? uncovered(clip, blocks) : [])
  const low = index > 0 ? close(blocks[index - 1].endFrame) : 0
  const next = index < blocks.length ? close(blocks[index].startFrame) : stays ? Number.MAX_SAFE_INTEGER : low
  const room = Math.max(fromThisTrack ? clip.endFrame - close(clip.endFrame) : duration, low + duration - next)
  const at = Math.max(low, Math.min(next + room - duration, startFrame))
  const time = (frame: number) => openTime(at, room)(close(frame))
  return { clips: [...others.map((item) => moveTo(item, time(item.startFrame))), withClipStartFrame(clip, at)], ...(room > 0 ? { time } : {}) }
}

/** 换结果后这一段占多长：起点不动，最多拉到下一段为止；本来就压着下一段的，最多还是现在这么长。要改这条规则只改这里。 */
function fitReplacement(current: Kept<TimelineClip>, replacement: TimelineClip, nextStart: number): Kept<TimelineClip> {
  const placed = withClipStartFrame({ ...current, ...replacement, id: current.id }, current.startFrame)
  return placed.endFrame <= nextStart ? placed : withVisibleRange(placed, placed.startFrame, Math.max(placed.startFrame + 1, nextStart))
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

function applyTextLayout(timeline: KeptTimeline, id: string, { position, scale, fontFamily }: TextLayoutPatch): KeptTimeline {
  const parsed = textLayoutPatchSchema.safeParse({ position, scale, fontFamily })
  if (!parsed.success || !hasTextLayout(parsed.data)) return refuse('text_layout_invalid', 'operation', 'Provide a valid position, scale or font id')
  return withTextClip(timeline, id, Object.fromEntries(Object.entries(parsed.data).filter(([, value]) => value !== undefined)))
}

/**
 * 字幕改时间。长短不变，或者新旧位置不挨着 = 整条挪走：被占就滑到最近的空位。
 * 其余 = 改长短（「对齐到所在镜头」两头一起改）：哪一头碰到相邻字幕，哪一头停住。
 */
function retimeText(timeline: KeptTimeline, clip: TimelineTextClip, startFrame: number, endFrame: number, notes: Notes): KeptTimeline {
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

function placeTextClip(timeline: KeptTimeline, clip: TimelineTextClip): KeptTimeline {
  if (allClipIds(timeline).has(clip.id)) refuse('text_id_conflict', 'operation.id', `Text clip id already exists: ${clip.id}`)
  const start = nearestLegalStart(timeline.textClips, clip.endFrame - clip.startFrame, clip.startFrame)
  return { ...timeline, textClips: [...timeline.textClips, withClipStartFrame(bringIn(clip), start)] }
}

const RULES: { [K in TimelineOperationKind]: Rule<K> } = {
  move(timeline, { clipId, startFrame, targetTrackId }, notes) {
    requireFrame(startFrame, 'operation.startFrame')
    const { track: source, clip } = requireClip(timeline, clipId)
    const target = targetTrackId === undefined ? source : requireTrack(timeline, targetTrackId, 'operation.targetTrackId')
    if (!trackAccepts(target, clip.type)) refuse('track_type_mismatch', 'operation.targetTrackId', `Track ${target.id} does not take ${clip.type} clips`)
    if (target === source && startFrame === clip.startFrame) return timeline
    const { clips: placed, time } = insertInOrder(target.clips, clip, startFrame)
    const shifted = target.clips.flatMap((before) => {
      const after = placed.find((item) => item.id === before.id)
      return !after || before.id === clipId || after.startFrame === before.startFrame ? []
        : [{ clipId: before.id, label: before.label, trackId: target.id, fromFrame: before.startFrame, toFrame: after.startFrame }]
    })
    const landed = placed[placed.length - 1].startFrame
    notes.shiftedClips.push(...shifted)
    if (landed !== startFrame || shifted.length > 0) {
      const moved = shifted.slice(0, 8).map((item) => `${item.clipId} ${item.fromFrame}->${item.toFrame}`).join(', ')
      warn(notes, 'move_inserted', `Inserted in order at frame ${landed}${moved ? `; also shifted ${moved}${shifted.length > 8 ? ` and ${shifted.length - 8} more` : ''}` : ''}`)
    }
    const removed = target === source ? timeline : withTrackClips(timeline, source.id, source.clips.filter((item) => item.id !== clipId))
    return { after: withTrackClips(removed, target.id, placed), rearranged: true, time: shotsOf(timeline).all.includes(clip) ? time : undefined }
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
    const close = (clip: Kept<TimelineClip>) => clip.type === 'video' ? moveTo(clip, time(clip.startFrame)) : clip
    return { after: { ...after, tracks: after.tracks.map((track) => ({ ...track, clips: track.clips.map(close) })) }, time }
  },

  split(timeline, { clipId, atFrame, rightClipId }) {
    requireFrame(atFrame, 'operation.atFrame')
    const at = requireClip(timeline, clipId)
    const { track, clip } = at
    if (atFrame <= clip.startFrame || atFrame >= clip.endFrame) refuse('split_out_of_range', 'operation.atFrame', 'Split frame must be inside the visible clip range')
    const taken = takenIds(timeline)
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
      ? [clip.startFrame, Math.min(clip.startFrame, Math.max(lastEndOf(track.clips.slice(0, index)), image ? 0 : sourceStart)), clip.endFrame - least]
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

  /** 从某一帧起整体挪。画面切在起点上做不成；声音横跨起点的留下，归某一镜的跟那一镜走。没指轨时只挪镜头，背景图、声音、字幕跟着。指声音轨时镜头没动，只挪那条轨。 */
  ripple(timeline, { fromFrame, deltaFrame, trackId }, notes) {
    requireFrame(fromFrame, 'operation.fromFrame')
    requireDelta(deltaFrame)
    if (deltaFrame === 0) { warn(notes, 'ripple_noop', 'deltaFrame is zero'); return timeline }
    const only = trackId === undefined ? null : requireTrack(timeline, trackId, 'operation.trackId')
    const shots = new Set(shotsOf(timeline).all)
    const tracks = timeline.tracks.map((track, index) => {
      if (only ? track !== only : track.type === 'audio') return track
      if (track.type === 'visual' && track.clips.some((clip) => clip.startFrame < fromFrame && clip.endFrame > fromFrame)) refuse('ripple_inside_clip', `tracks[${index}]`, 'Ripple boundary cannot fall inside a clip')
      const [ours, riding] = [true, false].map((mine) => track.clips.filter((clip) => (only !== null || shots.has(clip)) === mine))
      return { ...track, clips: [...rippleLane(ours, fromFrame, deltaFrame, `tracks[${index}]`), ...riding] }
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
    // 有就在原来那条上改，没有才是新的一条。
    const current = timeline.transitions?.find(samePair) ?? bringIn<TimelineTransition>({ fromClipId, toClipId, type })
    const { durationFrames: _was, ...rest } = choose(current, 'type', type)
    const transitions = [...others, { ...rest, ...(durationFrames === undefined ? {} : { durationFrames }) }]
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
      case 'style': return withTextClip(timeline, id, choose(clip, 'style', operation.style))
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
    const id = freeId(takenIds(timeline), `${clipId}-copy`)
    const text = timeline.textClips.find((item) => item.id === clipId)
    if (text) {
      // 只往后找：连同它自己，前面的都算占着。
      const start = nearestLegalStart([...timeline.textClips, { startFrame: 0, endFrame: text.endFrame }], text.endFrame - text.startFrame, text.endFrame)
      return { ...timeline, textClips: [...timeline.textClips, withClipStartFrame({ ...text, id }, start)] }
    }
    const { track, clip } = requireClip(timeline, clipId)
    const copy = { ...clip, id }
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

  place(timeline, { clips, textClips = [], transitions = [], whenOccupied = 'slide' }) {
    let next = timeline
    let time: TimeMap | undefined
    for (const { clip, startFrame: wanted, trackId } of clips) {
      requireFrame(wanted, 'operation.clips')
      const target = trackId ?? trackForClipType(next, clip.type)?.id ?? refuse('track_not_found', 'operation.clips', `No track takes ${clip.type} clips`)
      const track = requireTrack(next, target, 'operation.clips')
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
      next = withTrackClips(next, track.id, [...others, withClipStartFrame(bringIn(clip), start)])
      if (push > 0 && shotsOf(next).all.some((shot) => shot.id === clip.id)) {
        const [earlier, open] = [time, openTime(startFrame, push)]
        time = (frame) => open(earlier ? earlier(frame) : frame)
      }
    }
    next = textClips.reduce(placeTextClip, next)
    const kept = [...(next.transitions ?? [])]
    for (const item of transitions) {
      const known = kept.some((other) => other.fromClipId === item.fromClipId && other.toClipId === item.toClipId)
      if (!known && findClip(next, item.fromClipId) && findClip(next, item.toClipId)) kept.push(bringIn(item))
    }
    const after = kept.length === (next.transitions?.length ?? 0) ? next : { ...next, transitions: kept }
    return time ? { after, time } : after
  },

  'set-source'(timeline, { clipId, clip }) {
    const at = requireClip(timeline, clipId)
    return withClip(timeline, at, fitReplacement(at.clip, clip, Math.max(at.clip.endFrame, at.track.clips[at.index + 1]?.startFrame ?? Number.MAX_SAFE_INTEGER)))
  },
}

export function applyOperationRule(timeline: TimelineState, operation: TimelineOperation, notes: Notes): TimelineState {
  const rule = RULES[operation.kind] as Rule<typeof operation.kind>
  const changed = rule(timeline as KeptTimeline, operation as never, notes)
  if (!('after' in changed)) return changed
  const next = followShots(timeline, changed, notes)
  return changed.rearranged ? dropBrokenSeams(timeline, next) : next
}
