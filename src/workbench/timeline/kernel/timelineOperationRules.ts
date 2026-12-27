import type { ModelTimelineOperation } from '../../../../electron/shared/timeline/timelineOperations'
import { framingPatchSchema, hasTextLayout } from '../../../../electron/shared/agentCapabilities/timelineVisuals'
import { MAX_CLIP_GAIN_DB, MIN_CLIP_GAIN_DB, resolveClipAudio } from '../clipAudio'
import { resolveClipFraming, withFramingAt } from '../clipFraming'
import { viewedAspect, withAspectChosen, withoutAspect } from '../composition'
import { isFramableClip } from '../framingTarget'
import { withDefaultLook } from '../textLayout'
import type { PreviewAspectRatio } from '../../workbenchTypes'
import type { TextFontId } from '../textFonts'
import { BACKDROP_TRACK_ID, pictureRows, soundRows, trackAccepts, trackForClipType, type TimelineClip, type TimelineRowTarget, type TimelineState, type TimelineTextClip, type TimelineTransition } from '../timelineTypes'
import { resolveTimelineTransitionFeedback, type TimelineTransitionFeedbackReason } from '../timelineVisualFeedback'
import { applyTextLayout, atFreeSpan, requireTextRange, retimeText, written } from './timelineCaptions'
import { allClipIds, bringIn, choose, findClip, layerOf, listed, mapMainRow, placeInRow, refuse, requireClip, requireDelta, requireFrame, requireTrack, shiftClip, takenIds, withClip, withTextClip, withTrackClips, withVisibleRange, without, type Kept, type KeptShots, type KeptTimeline } from './timelineClips'
import { closeTime, dropBrokenSeams, followShots, itemsOf, openTime, shotsOf, shotUnder, uncovered } from './timelineFollow'
import { blocksOf, lastEndOf, moveTo, nearestLegalStart, sourceLeft, withClipStartFrame, type Span } from './timelineGeometry'
import { freeId, isFrame, isInteger, type Notes } from './timelineInspect'
import { frameBefore, insertTogether, placeInOrder, reorder, type PlaceInOrder } from './timelineOrder'
import { copyOf, paste, type TimelineClipboard } from './timelinePaste'

// 每个操作怎么改时间轴，只在这一个文件里。界面、Agent、画布剪辑节点、采纳和对账都递操作进来，不自己算。

/** 不写放哪一行 = 主行 / 第一行声音里最近的空位。trackId 只给撤销用：放回原来那一行，那一行已经收掉了就照 layer 重新开。 */
export type TimelinePlacement = { clip: TimelineClip; startFrame: number; trackId?: string; layer?: number }

/** 只有我们自己代码能用的操作和参数。给模型的那张表里没有它们，模型填了会在解析时被拒。 */
export type SpokenLine = Span & Pick<TimelineTextClip, 'text' | 'sourceNodeId'>
export type CaptionEdit = { preset: string } | { color: string } | { scale: number } | { y: number } | { fontFamily: TextFontId }

type HostOperations = {
  /** 从声音里听出来的字幕，一次上齐。放哪几帧由 spokenCaptions.ts 算好，互相不叠。 */
  'spoken-captions': { lines: readonly SpokenLine[] }
  /** 换成片画幅。谁换的（创作者、分镜）决定换得动换不动，见 composition.ts。 */
  aspect: { aspectRatio: PreviewAspectRatio; authority: 'storyboard' | 'explicit' }
  /** 不要这种画幅了。 */
  'aspect-away': { aspectRatio: PreviewAspectRatio }
  'caption-look': { clipId: string; applyToAll: boolean; edit: CaptionEdit }
  remove: { clipId?: string; clipIds?: readonly string[]; ripple?: boolean; /** 连本来就有的空隙一起收掉（画布剪辑节点）。 */ closeAllGaps?: boolean }
  /** 复制选中的几段，接在它们后面。 */
  duplicate: { clipId: string; clipIds?: string[] }
  paste: { clipboard: TimelineClipboard; atFrame: number }
  /** 只收这一帧所在的那一段空当。 */
  'close-gap': { atFrame: number }
  /** 多选一起拖：几段的相对位置不变，碰到没选中的片段就停。 */
  shift: { clipIds: readonly string[]; deltaFrame: number }
  'mute-track': { trackId: string; muted: boolean }
  /** 放上时间轴。一串连着插进次序里；或各放各的，位置被占时滑到最近的空位（默认）或拒绝。 */
  place: PlaceInOrder | { clips: readonly TimelinePlacement[]; transitions?: readonly TimelineTransition[]; whenOccupied?: 'refuse' }
  /** 换素材：换上备好的一段（从它的 offsetStartFrame 放起），或同一条素材改从第几帧放起。 */
  replace: { clipId: string } & ({ clip: TimelineClip; /** 画布上重新生成的结果：一定换上，放多长见 RULES.replace。 */ regenerated?: true } | { sourceStartFrame: number })
}
type TimelineOperationKind = ModelTimelineOperation['kind'] | keyof HostOperations
/** 模型那张表里也有的操作，我们自己另外多填的。 */
type HostFields = { move: Pick<TimelineRowTarget, 'insert'> & { /** 选中的几段一起挪，clipId 是手里那一段。 */ withClipIds?: readonly string[] } }
type OperationOf<K extends TimelineOperationKind> = K extends keyof HostOperations ? { kind: K } & HostOperations[K]
  : Extract<ModelTimelineOperation, { kind: K }> & (K extends keyof HostFields ? HostFields[K] : unknown)
export type TimelineOperation = { [K in TimelineOperationKind]: OperationOf<K> }[TimelineOperationKind]

/** 镜头挪了位置或长短的操作交回 ShotsChanged，别的轨统一在 applyOperationRule 里跟；其余操作直接交回时间轴。 */
type Rule<K extends TimelineOperationKind> = (timeline: KeptTimeline, operation: OperationOf<K>, notes: Notes) => KeptTimeline | KeptShots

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

/** 收掉这几段时间：主行后面的前移，别的行照这张对照跟。 */
function closeShots(timeline: KeptTimeline, freed: readonly Span[]): Required<Pick<KeptShots, 'after' | 'time'>> {
  const time = closeTime(freed)
  return { after: mapMainRow(timeline, (clip) => moveTo(clip, time(clip.startFrame))), time }
}

/** 拿走这几镜，真正空出来的时间：还有别的镜头占着的不算。背景图、声音、字幕不算占着。 */
function freedBy(shots: readonly TimelineClip[], gone: (shot: TimelineClip) => boolean): Span[] {
  const left = shots.filter((shot) => !gone(shot))
  return shots.filter(gone).reduce<Span[]>((free, shot) => [...free, ...uncovered(shot, [...left, ...free])], [])
}

/** 把一段（或排好先后的几段）换到别的行，开头落在 startFrame。从主行拿走镜头，空出来的时间跟着收掉（和删掉一样）；放进主行就按次序插进去，后面的让开。 */
function changeRow(timeline: KeptTimeline, clips: readonly Kept<TimelineClip>[], startFrame: number, target: TimelineRowTarget, notes: Notes): KeptShots {
  const lifted = closeShots({ ...timeline, tracks: timeline.tracks.map((track) => ({ ...track, clips: without(track.clips, (item) => clips.includes(item)) })) }, freedBy(shotsOf(timeline).all, (shot) => clips.some(({ id }) => id === shot.id)))
  if (clips[0].type === 'audio' || target.insert || target.layer !== 0) return { after: placeInRow(lifted.after, clips.map((clip) => withClipStartFrame(clip, clip.startFrame + startFrame - clips[0].startFrame)), target, 'operation'), time: lifted.time }
  const placed = placeInOrder(lifted.after, { sequence: clips.map((clip) => ({ clip })), startFrame: lifted.time(startFrame), layer: 0 }, notes)
  return { after: placed.after, time: (frame) => (placed.time ?? ((at: number) => at))(lifted.time(frame)) }
}

/** 这一帧落在哪一段空当里（后面还有镜头才算）。没有 = null。 */
export function gapAt(timeline: TimelineState, frame: number): Span | null {
  const shots = shotsOf(timeline).all
  return uncovered({ startFrame: 0, endFrame: lastEndOf(shots) }, shots).find((gap) => gap.startFrame <= frame && frame < gap.endFrame) ?? null
}

/** 把这一段在这一帧的左边或右边裁掉。单独成镜的后面跟着合拢；声音和铺底图只裁自己。帧不在段内 = null。 */
export function cutSideOperation(timeline: TimelineState, clipId: string, frame: number, side: 'left' | 'right') {
  const clip = findClip(timeline, clipId)?.clip
  if (!clip || frame <= clip.startFrame || frame >= clip.endFrame) return null
  const deltaFrame = frame - (side === 'left' ? clip.startFrame : clip.endFrame)
  return { kind: 'trim' as const, clipId, edge: side, deltaFrame, ripple: shotsOf(timeline).all.includes(clip) }
}

function rippleLane<T extends { startFrame: number; endFrame: number }>(clips: T[], fromFrame: number, deltaFrame: number, path: string): T[] {
  const staying = clips.filter((clip) => clip.startFrame < fromFrame)
  const shifted = clips.filter((clip) => clip.startFrame >= fromFrame).map((clip) => shiftClip(clip, deltaFrame))
  if (shifted.some((clip) => clip.startFrame < 0)) refuse('ripple_before_zero', path, `${deltaFrame} frames would move a clip before frame 0`)
  if (deltaFrame < 0 && shifted.some((clip) => clip.startFrame < lastEndOf(staying))) refuse('ripple_overlap', path, `${deltaFrame} frames would push a clip onto an earlier one`)
  return [...staying, ...shifted]
}

/** 这种素材该去哪条轨。 */
const trackFor = (timeline: TimelineState, { type }: TimelineClip, path: string): string =>
  trackForClipType(timeline, type)?.id ?? refuse('track_not_found', path, `No track takes ${type} clips`)

/** 转场放不上：说清是哪两段、各在哪、最多能放几帧。 */
function refuseTransition(timeline: TimelineState, reason: TimelineTransitionFeedbackReason, fromClipId: string, toClipId: string): never {
  const [from, to] = [fromClipId, toClipId].map((clipId) => requireClip(timeline, clipId, 'operation').clip)
  const fact = `No transition fits between ${[from, to].map((clip) => `${clip.id} (${clip.type}, ${clip.startFrame}-${clip.endFrame})`).join(' and ')}: ${reason.replace(/_/g, ' ')}`
  if (reason === 'not_contiguous') return refuse('transition_not_contiguous', 'operation', fact, to.startFrame - from.endFrame)
  if (reason === 'invalid_duration') return refuse('transition_invalid_duration', 'operation', fact, Math.min(from.endFrame - from.startFrame, to.endFrame - to.startFrame) - 1)
  return refuse(`transition_${reason}`, 'operation', fact)
}

/** 片段或字幕。 */
const requireItem = (timeline: KeptTimeline, clipId: string, path: string): Kept<TimelineClip> | Kept<TimelineTextClip> =>
  itemsOf(timeline).find((item) => item.id === clipId) ?? refuse('clip_not_found', path, `Clip not found: ${clipId}. ${listed(itemsOf(timeline))}`)

/** 选中的几段一起挪时，真要动的是哪几段：跟着选中的镜头走的不算，它们自己会跟。不在同一行、或是单独选着的字幕 = null，只能左右平移。 */
function leadsOf(timeline: KeptTimeline, held: Kept<TimelineClip> | Kept<TimelineTextClip>, clipIds: readonly string[]): { held: Kept<TimelineClip>; clips: Kept<TimelineClip>[] } | null {
  const ids = new Set(clipIds), shots = shotsOf(timeline), ownerOf = (item: Kept<TimelineClip> | Kept<TimelineTextClip>) => shotUnder(shots, item)?.id ?? ''
  const leads = new Set(itemsOf(timeline).filter((item) => ids.has(item.id) && !ids.has(ownerOf(item))).map((item) => item.id)), holder = leads.has(held.id) ? held.id : ownerOf(held)
  const clips = timeline.tracks.flatMap((track) => leads.has(holder) && track.clips.some((clip) => clip.id === holder) ? track.clips.filter((clip) => leads.has(clip.id)) : [])
  return clips.length > 0 && clips.length === leads.size ? { held: clips.find((clip) => clip.id === holder)!, clips } : null
}

/** 裁剪的两种说法收成一种。「裁到多长」是裁尾，差多少按做到它那一刻的长度算。 */
export const trimAsked = (clip: TimelineClip, operation: OperationOf<'trim'>): { edge: 'left' | 'right'; deltaFrame: number } =>
  'edge' in operation ? operation : { edge: 'right', deltaFrame: operation.durationFrames - clip.endFrame + clip.startFrame }

const RULES: { [K in TimelineOperationKind]: Rule<K> } = {
  aspect: (timeline, { aspectRatio, authority }) => withAspectChosen(timeline, aspectRatio, authority),
  'aspect-away': (timeline, { aspectRatio }) => withoutAspect(timeline, aspectRatio),
  /** beforeClipId 写 "end" = 排到最后。声音和字幕没有先后，只认第几帧。 */
  move(timeline, { clipId, startFrame, beforeClipId, layer, insert, withClipIds }, notes) {
    const clip = requireItem(timeline, clipId, 'operation.clipId'), shots = shotsOf(timeline).all
    if (beforeClipId !== undefined) {
      const others = shots.filter((shot) => shot !== clip)
      if (!('type' in clip) || clip.type === 'audio') {
        const there = beforeClipId === 'end' ? lastEndOf(others) : requireItem(timeline, beforeClipId, 'operation.beforeClipId').startFrame
        return refuse('position_needs_picture', 'operation.clipId', `${clipId} is ${'type' in clip ? 'sound' : `a ${clip.style}`}, and only pictures have an order`, there)
      }
      const before = beforeClipId === 'end' ? lastEndOf(others) : frameBefore(timeline, others, beforeClipId), blocks = blocksOf(others)
      if (layerOf(timeline, requireClip(timeline, clipId).track.id) !== 0) return changeRow(timeline, [clip], before, { layer: 0 }, notes)
      const { stays, at, time } = reorder([clip], blocks, blocks.filter((block) => block.startFrame < before).length, before)
      if (stays) return timeline
      return { after: mapMainRow(timeline, (other) => other === clip ? withClipStartFrame(clip, at) : moveTo(other, time(other.startFrame))), rearranged: true, time }
    }
    if (startFrame === undefined) return refuse('move_position_required', 'operation', `Nothing says where ${clipId} should go`)
    requireFrame(startFrame, 'operation.startFrame')
    const together = withClipIds && withClipIds.length > 1 ? leadsOf(timeline, clip, withClipIds) : undefined
    const shift = () => RULES.shift(timeline, { kind: 'shift', clipIds: withClipIds ?? [clipId], deltaFrame: startFrame - clip.startFrame }, notes)
    if (together === null) return shift()
    if (!together && !('type' in clip)) return startFrame === clip.startFrame ? timeline : retimeText(timeline, clip, startFrame, startFrame + clip.endFrame - clip.startFrame)
    const held = together?.held ?? requireClip(timeline, clipId).clip, clips = together?.clips ?? [held], { track } = requireClip(timeline, held.id), from = layerOf(timeline, track.id)
    // 手里拎的是跟着选中镜头走的那一段：行由镜头定，只左右挪。
    const row = held === clip ? layer : undefined, wanted = startFrame - clip.startFrame + clips[0].startFrame
    // 这一行只有它（们），在紧里面或紧外面新开一行等于没换。
    const beside = from !== undefined && row !== undefined && (row === from || row === from + (from < 0 ? -1 : 1))
    const same = row === undefined || (insert ? track.clips.length === clips.length && (Boolean(from) || held.type === 'audio') && beside : row === from)
    if (!same) return changeRow(timeline, clips, Math.max(0, wanted), { layer: row, insert }, notes)
    if (startFrame === clip.startFrame) return timeline
    // 主行以外的各放各的，不推别人；这一行放不下就往外找。
    if (held.type !== 'audio' && from) return changeRow(timeline, clips, Math.max(0, wanted), { layer: from }, notes)
    const moved = insertTogether(track.clips, clips, held, held.startFrame + startFrame - clip.startFrame)
    return moved ? { after: withTrackClips(timeline, track.id, moved.clips), rearranged: true, time: shots.includes(held) ? moved.time : undefined } : shift()
  },

  /** 编号是一个选区：镜头、图片、声音、字幕都行。名下字幕跟着镜头删，点了名的字幕照删；这一批里前面已经带走的算做到了。 */
  remove(timeline, { clipId, clipIds, ripple, closeAllGaps }, { had }) {
    const ids = new Set([clipId, ...(clipIds ?? [])].map((id) => String(id ?? '').trim()).filter(Boolean))
    if (ids.size === 0) refuse('remove_ids_required', 'operation.clipIds', 'No clip was named')
    const missing = [...ids].filter((id) => !had.has(id))
    if (missing.length > 0) refuse('clip_not_found', 'operation.clipIds', `Clip not found: ${missing.join(', ')}. ${listed(itemsOf(timeline))}`)
    const after = {
      ...timeline, tracks: timeline.tracks.map((track) => ({ ...track, clips: without(track.clips, (clip) => ids.has(clip.id)) })),
      textClips: without(timeline.textClips, (clip) => ids.has(clip.id)),
      transitions: timeline.transitions && without(timeline.transitions, (item) => ids.has(item.fromClipId) || ids.has(item.toClipId)),
    }
    if (!ripple && !closeAllGaps) return { after, wordsOnly: true }
    const shots = shotsOf(timeline).all, left = shots.filter((shot) => !ids.has(shot.id))
    return closeShots(after, closeAllGaps ? uncovered({ startFrame: 0, endFrame: lastEndOf(left) }, left) : freedBy(shots, (shot) => ids.has(shot.id)))
  },

  'close-gap'(timeline, { atFrame }) {
    const gap = gapAt(timeline, atFrame)
    return gap ? closeShots(timeline, [gap]) : timeline
  },
  split(timeline, { clipId, atFrame, rightClipId }) {
    requireFrame(atFrame, 'operation.atFrame')
    const at = requireClip(timeline, clipId), { track, clip } = at
    if (atFrame <= clip.startFrame || atFrame >= clip.endFrame) refuse('split_out_of_range', 'operation.atFrame', `${clipId} runs ${clip.startFrame}-${clip.endFrame} and ${atFrame} is not inside it`, clip.startFrame + 1, clip.endFrame - 1)
    const taken = takenIds(timeline), requested = rightClipId?.trim()
    if (requested && taken.has(requested)) refuse('split_id_conflict', 'operation.rightClipId', `${requested} is already on the timeline`)
    const rightId = requested || freeId(taken, `${clip.id}-split`)
    // 淡入归前半、淡出归后半，切口处两边都不带。
    const left = withVisibleRange(clip.audio ? { ...clip, audio: { ...clip.audio, fadeOutFrames: 0 } } : clip, clip.startFrame, atFrame)
    const right = withVisibleRange(clip.audio ? { ...clip, audio: { ...clip.audio, fadeInFrames: 0 } } : clip, atFrame, clip.endFrame)
    return { ...withTrackClips(timeline, track.id, [...track.clips.filter((item) => item !== clip), left, { ...right, id: rightId }]),
      transitions: timeline.transitions?.map((item) => item.fromClipId === clipId ? { ...item, fromClipId: rightId } : item) }
  },
  /** 裁一头。ripple = 后面的镜头跟着合拢或让开，这一段的开头不动；不写就只动这一段，停在邻居跟前。 */
  trim(timeline, operation) {
    const { clipId, ripple } = operation, at = requireClip(timeline, clipId), { clip, track, index } = at
    const { edge, deltaFrame } = trimAsked(clip, operation)
    requireDelta(deltaFrame)
    const shots = shotsOf(timeline)
    if (ripple && !shots.all.includes(clip)) refuse('trim_ripple_needs_shot', 'operation.ripple', `${clipId} is not a shot of its own, so no later shot follows its length`)
    const image = clip.type === 'image'
    const captions = timeline.textClips.filter((item) => item.startFrame >= clip.startFrame && item.startFrame <= clip.endFrame && !item.spoken && shotUnder(shots, item) === clip).length
    // 变长多少（负数是变短），停在先碰到的那条边界上。现在的边永远算合法：老项目里已经重叠的片段也能照常裁。
    const wanted = edge === 'left' ? -deltaFrame : deltaFrame, least = Math.min(0, Math.max(1, captions) - clip.endFrame + clip.startFrame)
    const toNeighbour = ripple ? Infinity : edge === 'left' ? clip.startFrame - lastEndOf(track.clips.slice(0, index)) : (track.clips[index + 1]?.startFrame ?? Infinity) - clip.endFrame
    const grow = Math.max(least, Math.min(wanted, Math.max(0, Math.min(sourceLeft(clip, edge), toNeighbour))))
    if (grow === 0) return timeline
    const tail = edge === 'right' || Boolean(ripple && image)
    const trimmed = tail ? withVisibleRange(clip, clip.startFrame, clip.endFrame + grow) : withVisibleRange(clip, clip.startFrame - grow, clip.endFrame)
    if (!ripple) return { after: withClip(timeline, at, trimmed), resized: true }
    const from = tail ? clip.endFrame : clip.startFrame
    const time = grow > 0 ? openTime(from, grow) : closeTime(uncovered(tail ? { startFrame: from + grow, endFrame: from } : { startFrame: from, endFrame: from - grow }, shots.all.filter((shot) => shot !== clip)))
    const rippled = mapMainRow(timeline, (item) => item === clip ? item : moveTo(item, time(item.startFrame)))
    return { after: withClip(rippled, requireClip(rippled, clipId), moveTo(trimmed, grow > 0 ? clip.startFrame : time(trimmed.startFrame))), resized: true, time }
  },
  'source-window'(timeline, { clipId, sourceStartFrame, sourceEndFrame }) {
    const at = requireClip(timeline, clipId), { clip, track, index } = at
    if (clip.type === 'image') refuse('source_window_unsupported', 'operation.clipId', `${clipId} is a still picture and has no source window`)
    if (!isFrame(sourceStartFrame) || !isInteger(sourceEndFrame) || sourceEndFrame <= sourceStartFrame) refuse('source_window_invalid', 'operation', `sourceEndFrame ${sourceEndFrame} is not after sourceStartFrame ${sourceStartFrame}`)
    if (sourceEndFrame > clip.frameCount) refuse('source_window_out_of_range', 'operation.sourceEndFrame', `The source of ${clipId} has ${clip.frameCount} frames`, clip.frameCount)
    const duration = sourceEndFrame - sourceStartFrame, endFrame = clip.startFrame + duration, next = track.clips[index + 1]
    if (next && endFrame > next.startFrame && endFrame > clip.endFrame) refuse('source_window_overlap', 'operation.sourceEndFrame', `${duration} frames from ${clip.startFrame} would cover ${next.id}`, Math.max(clip.endFrame, next.startFrame) - clip.startFrame)
    const after = withClip(timeline, at, { ...clip, endFrame, offsetStartFrame: sourceStartFrame, offsetEndFrame: clip.frameCount - sourceEndFrame, ...(clip.audio ? { audio: resolveClipAudio(clip.audio, duration) } : {}) })
    return { after, resized: true }
  },
  /** 从某一帧起，镜头整体挪；背景图、声音、字幕跟着。画面切在起点上做不成。 */
  ripple(timeline, { fromFrame, deltaFrame }) {
    requireFrame(fromFrame, 'operation.fromFrame'); requireDelta(deltaFrame)
    if (deltaFrame === 0) return timeline
    const shots = new Set(shotsOf(timeline).all)
    const tracks = timeline.tracks.map((track, index) => {
      if (track.type === 'audio' || layerOf(timeline, track.id)) return track
      const cut = track.clips.find((clip) => clip.startFrame < fromFrame && clip.endFrame > fromFrame)
      if (cut) refuse('ripple_inside_clip', `tracks[${index}]`, `Frame ${fromFrame} is inside ${cut.id} (${cut.startFrame}-${cut.endFrame})`)
      const [ours, riding] = [true, false].map((mine) => track.clips.filter((clip) => shots.has(clip) === mine))
      return { ...track, clips: [...rippleLane(ours, fromFrame, deltaFrame, `tracks[${index}]`), ...riding] }
    })
    return { after: { ...timeline, tracks }, time: openTime(fromFrame, deltaFrame) }
  },
  transition(timeline, operation) {
    const { fromClipId, toClipId } = operation, samePair = (item: { fromClipId: string; toClipId: string }) => item.fromClipId === fromClipId && item.toClipId === toClipId
    const others = (timeline.transitions ?? []).filter((item) => !samePair(item))
    if (operation.action === 'remove') return { ...timeline, transitions: others }
    const { type, durationFrames } = operation
    if (!type) refuse('transition_type_required', 'operation.type', 'A transition needs a type')
    if (durationFrames !== undefined && (!isInteger(durationFrames) || durationFrames < 1)) refuse('transition_duration_invalid', 'operation.durationFrames', `durationFrames ${durationFrames} is not a length`)
    const current = timeline.transitions?.find(samePair) ?? bringIn<TimelineTransition>({ fromClipId, toClipId, type })
    const { durationFrames: _was, ...rest } = choose(current, 'type', type)
    const transitions = [...others, { ...rest, ...(durationFrames === undefined ? {} : { durationFrames }) }]
    const issue = resolveTimelineTransitionFeedback(timeline.tracks, transitions).find((entry) => samePair(entry.transition) && entry.reason)
    if (issue?.reason) refuseTransition(timeline, issue.reason, fromClipId, toClipId)
    return { ...timeline, transitions }
  },
  'spoken-captions'(timeline, { lines }) {
    const taken = takenIds(timeline)
    const added = lines.map((line) => {
      const id = freeId(taken, 'spoken-caption')
      taken.add(id)
      return bringIn(withDefaultLook({ ...line, id, style: 'caption', spoken: true }))
    })
    return { ...timeline, textClips: [...timeline.textClips, ...added] }
  },
  'caption-look'(timeline, { clipId, applyToAll, edit }) {
    return applyTextLayout(timeline, clip => {
      if (clip.style !== 'caption' || (!applyToAll && clip.id !== clipId)) return
      if ('preset' in edit || 'color' in edit) return { look: edit }
      if ('fontFamily' in edit) return { fontFamily: edit.fontFamily }
      return 'y' in edit ? { position: { y: edit.y } } : { scale: edit.scale }
    })
  },
  text(timeline, operation) {
    const layout = (next: KeptTimeline, id: string) => operation.action !== 'remove' && hasTextLayout(operation) ? applyTextLayout(next, clip => clip.id === id ? operation : undefined) : next
    if (operation.action === 'add') {
      const { id, text, style, startFrame, endFrame, sourceNodeId } = operation
      if (takenIds(timeline).has(id)) refuse('text_id_conflict', 'operation.id', `${id} is already used`)
      requireTextRange(startFrame, endFrame)
      const added = atFreeSpan(timeline, bringIn(withDefaultLook({ id, text, style, ...(sourceNodeId ? { sourceNodeId } : {}), startFrame, endFrame })))
      return layout({ ...timeline, textClips: [...timeline.textClips, added] }, id)
    }
    const id = operation.clipId
    const clip = timeline.textClips.find((item) => item.id === id) ?? refuse('text_clip_not_found', 'operation.clipId', `Text not found: ${id}. ${listed(timeline.textClips)}`)
    if (operation.action === 'remove') return { ...timeline, textClips: timeline.textClips.filter((item) => item !== clip) }
    const { text = clip.text, style = clip.style, startFrame = clip.startFrame, endFrame = clip.endFrame } = operation
    requireTextRange(startFrame, endFrame)
    const next = layout(text === clip.text && style === clip.style ? timeline : withTextClip(timeline, id, { ...choose(clip, 'style', style), text }), id)
    return startFrame === clip.startFrame && endFrame === clip.endFrame ? next : retimeText(next, next.textClips.find((item) => item.id === id) ?? clip, startFrame, endFrame)
  },
  /** 改的是正在看的那种画幅，别的画幅里这一镜不动。 */
  'clip-framing'(timeline, { clipId, framing }) {
    const at = requireClip(timeline, clipId), aspect = viewedAspect(timeline)
    if (!isFramableClip(at.clip)) refuse('clip_framing_unsupported', 'operation.clipId', `${clipId} is sound and has no picture to frame`)
    const patch = framingPatchSchema.safeParse(framing)
    if (!patch.success) return refuse('clip_framing_invalid', 'operation.framing', patch.error.issues[0].message)
    // 第一次拖动或缩放从眼前的构图开始；没有实际位移时不锁定自动取景。
    const current = resolveClipFraming(at.clip, aspect)
    const next = {
      fit: patch.data.fit ?? current.fit,
      scale: patch.data.scale ?? current.scale,
      offsetX: patch.data.offsetX ?? current.offsetX,
      offsetY: patch.data.offsetY ?? current.offsetY,
    }
    if (!patch.data.fit && next.scale === current.scale && next.offsetX === current.offsetX && next.offsetY === current.offsetY) return timeline
    return withClip(timeline, at, withFramingAt(at.clip, aspect, next))
  },
  'clip-audio'(timeline, { clipId, audio }) {
    const at = requireClip(timeline, clipId), { clip } = at
    if (clip.type === 'image') refuse('clip_audio_unsupported', 'operation.audio', `${clipId} is a still picture and has no sound`)
    const { gainDb, fadeInFrames, fadeOutFrames } = audio
    const durationFrames = clip.endFrame - clip.startFrame
    if (gainDb !== undefined && (!Number.isFinite(gainDb) || gainDb < MIN_CLIP_GAIN_DB || gainDb > MAX_CLIP_GAIN_DB)) refuse('clip_audio_gain_invalid', 'operation.audio.gainDb', `gainDb ${gainDb} is out of range`, MIN_CLIP_GAIN_DB, MAX_CLIP_GAIN_DB)
    for (const [field, frames] of Object.entries({ fadeInFrames, fadeOutFrames })) {
      if (frames !== undefined && (!isFrame(frames) || frames > durationFrames)) refuse('clip_audio_fade_invalid', `operation.audio.${field}`, `${field} ${frames} does not fit ${clipId}, which is ${durationFrames} frames long`, durationFrames)
    }
    const merged = { ...clip.audio, ...written(audio) }
    if ((merged.fadeInFrames ?? 0) + (merged.fadeOutFrames ?? 0) > durationFrames) refuse('clip_audio_fade_overlap', 'operation.audio', `Both fades add up to ${(merged.fadeInFrames ?? 0) + (merged.fadeOutFrames ?? 0)} frames and ${clipId} is ${durationFrames} long`, durationFrames)
    return withClip(timeline, at, { ...clip, audio: resolveClipAudio(merged, durationFrames) })
  },

  duplicate(timeline, { clipId, clipIds }, notes) {
    const ids = clipIds ?? [clipId]
    ids.forEach((id) => { if (!timeline.textClips.some((clip) => clip.id === id)) requireClip(timeline, id) })
    const clipboard = copyOf(timeline, ids)!
    return paste(timeline, clipboard, clipboard.span.endFrame, notes, clipboard.span.endFrame)
  },

  paste(timeline, { clipboard, atFrame }, notes) {
    return paste(timeline, clipboard, atFrame, notes)
  },

  /** 编号是一个选区：镜头挪了，名下字幕跟着且只走一次；其余字幕同量。只选字幕左停 0；混选最左句到 0 则整组停。 */
  shift(timeline, { clipIds, deltaFrame }, notes) {
    requireDelta(deltaFrame)
    const ids = new Set(clipIds)
    const picked = timeline.textClips.filter((clip) => ids.has(clip.id))
    const media = new Set([...ids].filter((id) => !picked.some((clip) => clip.id === id)))
    media.forEach((id) => requireClip(timeline, id))
    const shots = shotsOf(timeline)
    const loose = picked.filter((clip) => !media.has(shotUnder(shots, clip)?.id ?? ''))
    const wanted = loose.reduce((delta, clip) => Math.max(delta, -clip.startFrame), deltaFrame)
    const delta = media.size > 0 ? clampShift(timeline, ids, wanted) : wanted
    if (delta === 0) return timeline
    // 点名又没跟着主走的字幕先拿出来，镜头和名下的排好以后再放回去。
    const rest = { ...timeline, textClips: without(timeline.textClips, (clip) => loose.includes(clip)) }
    const tracks = rest.tracks.map((track) => track.clips.some((clip) => media.has(clip.id)) ? { ...track, clips: track.clips.map((clip) => media.has(clip.id) ? shiftClip(clip, delta) : clip) } : track)
    const moved = media.size > 0 ? dropBrokenSeams(rest, followShots(rest, { after: { ...rest, tracks }, rearranged: true }, notes)) : rest
    return loose.reduce((next, clip) => ({ ...next, textClips: [...next.textClips, atFreeSpan(next, shiftClip(clip, delta))] }), moved)
  },
  'mute-track'(timeline, { trackId, muted }) {
    const track = requireTrack(timeline, trackId, 'operation.trackId')
    return withTrackClips(timeline, trackId, track.clips.map((clip) => clip.type === 'image' ? clip : { ...clip, audio: { ...clip.audio, muted } }))
  },
  place(timeline, operation, notes) {
    if ('sequence' in operation) return placeInOrder(timeline, operation, notes)
    const { clips, transitions = [], whenOccupied } = operation
    let next = timeline
    for (const { clip, startFrame, trackId, layer } of clips) {
      requireFrame(startFrame, 'operation.clips')
      if (allClipIds(next).has(clip.id)) refuse('clip_id_duplicate', 'operation.clips', `Duplicate clip id: ${clip.id}`)
      const duration = clip.endFrame - clip.startFrame
      if (duration < 1) refuse('end_frame_invalid', 'operation.clips', `Clip ${clip.id} has no visible frames`)
      const home = trackId === undefined ? undefined : next.tracks.find((item) => item.id === trackId)
      if (layer !== undefined && !home) {
        next = placeInRow(next, [withClipStartFrame(bringIn(clip), startFrame)], { layer, insert: trackId !== undefined }, 'operation.clips', trackId)
        continue
      }
      const track = home ?? requireTrack(next, trackId ?? trackFor(next, clip, 'operation.clips'), 'operation.clips')
      if (!trackAccepts(track, clip.type)) refuse('track_type_mismatch', 'operation.clips', `Track ${track.id} does not take ${clip.type} clips`)
      if (clip.type === 'audio' && whenOccupied === 'refuse') {
        next = placeInRow(next, [withClipStartFrame(bringIn(clip), startFrame)], { layer: layerOf(next, track.id) ?? 0 })
        continue
      }
      const start = nearestLegalStart(track.clips, duration, startFrame)
      if (whenOccupied === 'refuse' && start !== startFrame) refuse('place_occupied', 'operation.clips', `Track ${track.id} is occupied at frame ${startFrame}`, start)
      next = withTrackClips(next, track.id, [...track.clips, withClipStartFrame(bringIn(clip), start)])
    }
    const kept = [...(next.transitions ?? [])]
    for (const item of transitions) if (!kept.some((other) => other.fromClipId === item.fromClipId && other.toClipId === item.toClipId) && findClip(next, item.fromClipId) && findClip(next, item.toClipId)) kept.push(bringIn(item))
    return kept.length === (next.transitions?.length ?? 0) ? next : { ...next, transitions: kept }
  },

  /**
   * 只动这一段（起点和长短不变），多留素材、不够拒绝，取景与音量保留。
   * 重新生成的结果一定换上：不够长从前放或缩短，即使原来放到素材末尾也不拉长剪好的镜头。
   */
  replace(timeline, operation) {
    const { clipId } = operation, at = requireClip(timeline, clipId), { clip: current } = at
    const next = 'clip' in operation ? operation.clip : { ...current, offsetStartFrame: operation.sourceStartFrame }
    requireFrame(next.offsetStartFrame, 'operation.sourceStartFrame')
    const image = next.type === 'image'
    if (image && !('clip' in operation)) refuse('replace_same_picture', 'operation.sourceId', `${clipId} is a still picture, so it has no other part to show`)
    if ((next.type === 'audio') !== (current.type === 'audio')) refuse('replace_kind_mismatch', 'operation.sourceId', `${clipId} is ${current.type === 'audio' ? 'sound' : 'picture'} and the new source is ${next.type}`, clipId)
    const length = current.endFrame - current.startFrame, regenerated = 'clip' in operation && operation.regenerated === true
    const from = image ? 0 : regenerated ? Math.min(next.offsetStartFrame, Math.max(0, next.frameCount - length)) : next.offsetStartFrame
    const left = image ? length : next.frameCount - from
    if (left < length && !regenerated) refuse('replace_too_short', 'operation.sourceId', `The source has ${Math.max(0, left)} frames from its frame ${from} on, and ${clipId} is ${length} long: ${length - Math.max(0, left)} short`, clipId, { length, total: next.frameCount, from })
    const shown = Math.min(left, length)
    const { audio: _audio, framings: _framings, ...source } = next
    const swapped: Kept<TimelineClip> = {
      ...source, unseen: current.unseen, id: clipId, startFrame: current.startFrame, endFrame: current.startFrame + shown, frameCount: image ? shown : next.frameCount,
      offsetStartFrame: from, offsetEndFrame: image ? 0 : left - shown, ...(current.framings ? { framings: current.framings } : {}), ...(current.audio && !image ? { audio: resolveClipAudio(current.audio, shown) } : {}),
    }
    return { after: withClip(timeline, at, swapped), wordsOnly: true, resized: true }
  },
}

export function applyOperationRule(timeline: TimelineState, operation: TimelineOperation, notes: Notes): TimelineState {
  const rule = RULES[operation.kind] as Rule<typeof operation.kind>
  const changed = rule(timeline as KeptTimeline, operation as never, notes)
  if (!('after' in changed)) return dropEmptiedRows(timeline, changed)
  const next = followShots(timeline, changed, notes)
  return dropEmptiedRows(timeline, changed.resized ? next : dropBrokenSeams(timeline, next))
}

/** 这一下拖空、删空的行收掉。主行和第一行声音一直在；本来就空着的不管。 */
function dropEmptiedRows(before: TimelineState, after: TimelineState): TimelineState {
  const held = new Set(before.tracks.flatMap((track) => track.clips.length > 0 ? [track.id] : []))
  const always = new Set([BACKDROP_TRACK_ID, pictureRows(before)[0]?.id, soundRows(before)[0]?.id])
  const tracks = without(after.tracks, (track) => track.clips.length === 0 && held.has(track.id) && !always.has(track.id))
  return tracks === after.tracks ? after : { ...after, tracks }
}
