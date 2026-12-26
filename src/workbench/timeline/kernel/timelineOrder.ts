import { DEFAULT_CAPTION_LOOK } from '../textLayout'
import { refusalText } from '../../../../electron/shared/timeline/timelineOperations'
import { trackForClipType, type TimelineClip, type TimelineState, type TimelineTextClip, type TimelineTransition } from '../timelineTypes'
import { bringIn, refuse, requireClip, takenIds, type Kept, type KeptShots, type KeptTimeline } from './timelineClips'
import { closeTime, openTime, shotsOf, uncovered, type TimeMap } from './timelineFollow'
import { appendFrame, blocksOf, insertionFrame, lastEndOf, moveTo, nearestLegalStart, withClipStartFrame, type Span } from './timelineGeometry'
import { freeId, type Notes } from './timelineInspect'

// 画面的先后只在这一个文件里定：插在谁前面、换次序时别人让到哪。拖动、点按钮、Agent 都走这里。

export type UntimedCaption = Omit<TimelineTextClip, 'startFrame' | 'endFrame'>
/** 连着放的一串，来源已经备好。落在第几帧由内核按当时的时间轴算：同一批里前面的操作会改位置。 */
export type PlaceInOrder = {
  sequence: readonly { clip: TimelineClip; caption?: UntimedCaption; /** 到这一串里下一段的转场。 */ transition?: Omit<TimelineTransition, 'fromClipId' | 'toClipId'> }[]
  beforeClipId?: string
  startFrame?: number
}

/** 点名的那一段画面从第几帧开始。声音没有先后，不能当参照。 */
export function frameBefore(timeline: TimelineState, pictures: readonly Span[], clipId: string): number {
  const { clip } = requireClip(timeline, clipId, 'operation.beforeClipId')
  if (clip.type === 'audio') refuse('before_needs_picture', 'operation.beforeClipId', `${clipId} is sound, and only pictures have an order`)
  return insertionFrame(pictures, clip.startFrame)
}

/** 一串连着放。画面插进次序里，后面的整体后移；声音不推别人，压到了留给整批做完那次检查去拒绝。 */
export function placeInOrder(timeline: KeptTimeline, { sequence, beforeClipId, startFrame }: PlaceInOrder, notes: Notes): KeptShots {
  const pictures = shotsOf(timeline).all
  const at = beforeClipId !== undefined ? frameBefore(timeline, pictures, beforeClipId)
    : startFrame !== undefined ? insertionFrame(pictures, startFrame) : appendFrame(timeline, 'video')
  const lengthOf = (sound: boolean) => sequence.reduce((sum, { clip }) => (clip.type === 'audio') === sound ? sum + clip.endFrame - clip.startFrame : sum, 0)
  const later = pictures.filter((clip) => clip.startFrame >= at)
  const push = later.reduce((most, clip) => Math.max(most, at + lengthOf(false) - clip.startFrame), 0)
  const time = openTime(at, push)
  const sounds = trackForClipType(timeline, 'audio')?.clips ?? []
  const soundAt = startFrame ?? (beforeClipId === undefined ? 0 : at)
  const fits = lengthOf(true) > 0 ? nearestLegalStart(sounds, lengthOf(true), soundAt) : soundAt
  if (fits !== soundAt) {
    const holders = sounds.filter((clip) => clip.endFrame > soundAt && clip.startFrame < soundAt + lengthOf(true)).map((clip) => `${clip.id} (${clip.startFrame}-${clip.endFrame})`)
    notes.occupied = { code: 'place_occupied', severity: 'error', path: 'operation.startFrame', message: refusalText('place_occupied', `Sound from frame ${soundAt} would cover ${holders.join(', ')}, and there is one sound track`, fits) }
  }
  const captioned = new Set(timeline.textClips.map((clip) => clip.sourceNodeId))
  // 一串里都是新来的，编号要和看不到的那些也不撞；撤销删节点按原编号放回，走的是 place 的另一种写法。
  const taken = takenIds(timeline)
  const used = sequence.map(({ clip }) => clip.id).find((id, index, ids) => taken.has(id) || ids.indexOf(id) !== index)
  if (used) refuse('clip_id_duplicate', 'operation.clips', `${used} is already used`)
  const cursor = { picture: at, sound: soundAt }
  const captions: Kept<TimelineTextClip>[] = []
  const placed = sequence.map(({ clip, caption }) => {
    const lane = clip.type === 'audio' ? 'sound' : 'picture'
    const landed = withClipStartFrame(bringIn(clip), cursor[lane])
    cursor[lane] = landed.endFrame
    if (caption && !captioned.has(caption.sourceNodeId)) {
      const id = freeId(taken, caption.id)
      taken.add(id)
      captioned.add(caption.sourceNodeId)
      captions.push(bringIn({ ...(caption.style === 'caption' ? { look: DEFAULT_CAPTION_LOOK } : {}), ...caption, id, startFrame: landed.startFrame, endFrame: landed.endFrame }))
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
  const transitions = inOrder.slice(0, -1).flatMap(({ id, transition }, index) => transition ? [bringIn({ fromClipId: id, toClipId: inOrder[index + 1].id, ...transition })] : [])
  return {
    after: { ...timeline, tracks, textClips: [...timeline.textClips, ...captions], ...(transitions.length > 0 ? { transitions: [...(timeline.transitions ?? []), ...transitions] } : {}) },
    ...(push > 0 ? { time } : {}),
  }
}

/**
 * 把一段排到第 index 位，停在前后两段之间离 wanted 最近的地方。手拖和「排在哪一段前面」共用。
 *  - 次序没变：别的不动。次序变了：收掉它空出来的时间，再在它停下的地方插进同样长的时间；换到最后就紧接着前一段。
 *  - 所以片尾不动，总空位不变。只有挪的本来就是最后一段时例外：片尾由它自己定，它前面的空位会变。
 *  - 老项目里叠着的几段当一整段算：让到放得下它为止，不会插进一叠中间。
 * time 是同一次收和插的新旧对照：这条轨照它排，别的轨也照它跟。
 */
export function reorder(clip: TimelineClip, blocks: readonly Span[], index: number, wanted: number): { stays: boolean; at: number; time: TimeMap } {
  const duration = clip.endFrame - clip.startFrame
  const stays = index === blocks.filter((block) => block.startFrame < clip.startFrame).length
  const close = closeTime(stays ? [] : uncovered(clip, blocks))
  const low = index > 0 ? close(blocks[index - 1].endFrame) : 0
  const next = index < blocks.length ? close(blocks[index].startFrame) : stays ? Number.MAX_SAFE_INTEGER : low
  const room = Math.max(0, clip.endFrame - close(clip.endFrame), low + duration - next)
  const at = Math.max(low, Math.min(next + room - duration, wanted))
  return { stays, at, time: (frame) => openTime(at, room)(close(frame)) }
}

/**
 * 把一段放到某一帧：落点是空位就原样放下，别的不动。压到别的片段，或到了片尾（正好等于片尾也算），看它的边到没到邻居的中点，
 * 到了就排到那一侧，正好压在中点上也算到了。往后挪看末尾，往前挪看开头。
 */
export function insertInOrder<C extends TimelineClip>(clips: readonly C[], clip: C, startFrame: number): { clips: C[]; time?: TimeMap } {
  const endFrame = startFrame + clip.endFrame - clip.startFrame
  const others = clips.filter((item) => item.id !== clip.id)
  if (startFrame < lastEndOf(others) && others.every((item) => startFrame >= item.endFrame || item.startFrame >= endFrame)) return { clips: [...others, withClipStartFrame(clip, startFrame)] }
  const blocks = blocksOf(others)
  const onward = startFrame > clip.startFrame
  const index = blocks.map((block) => (block.startFrame + block.endFrame) / 2).filter((middle) => onward ? middle <= endFrame : middle < startFrame).length
  const { at, time } = reorder(clip, blocks, index, startFrame)
  return { clips: [...others.map((item) => moveTo(item, time(item.startFrame))), withClipStartFrame(clip, at)], time }
}
