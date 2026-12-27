import { withDefaultLook } from '../textLayout'
import { refusalText } from '../../../../electron/shared/timeline/timelineOperations'
import { pictureRows, trackForClipType, type TimelineClip, type TimelineRowTarget, type TimelineState, type TimelineTextClip, type TimelineTransition } from '../timelineTypes'
import { bringIn, placeInRow, refuse, requireClip, requireFrame, takenIds, type Kept, type KeptShots, type KeptTimeline } from './timelineClips'
import { closeTime, openTime, shotsOf, uncovered, type TimeMap } from './timelineFollow'
import { appendFrame, blocksOf, insertionFrame, moveTo, nearestLegalStart, withClipStartFrame, type Span } from './timelineGeometry'
import { freeId, type Notes } from './timelineInspect'

// 画面的先后只在这一个文件里定：插在谁前面、换次序时别人让到哪。拖动、点按钮、Agent 都走这里。

export type UntimedCaption = Omit<TimelineTextClip, 'startFrame' | 'endFrame'>
/** 连着放的一串，来源已经备好。落在第几帧由内核按当时的时间轴算：同一批里前面的操作会改位置。 */
export type PlaceInOrder = {
  sequence: readonly { clip: TimelineClip; caption?: UntimedCaption; /** 到这一串里下一段的转场。 */ transition?: Omit<TimelineTransition, 'fromClipId' | 'toClipId'> }[]
  beforeClipId?: string
  startFrame?: number
  /** 指着哪一行放（拖进来的都写）。画面声音都有时，说的是第一段那一类，另一类自己找空位。 */
} & Partial<TimelineRowTarget>

/** 点名的那一段画面从第几帧开始。声音没有先后，不能当参照。 */
export function frameBefore(timeline: TimelineState, pictures: readonly Span[], clipId: string): number {
  const { clip } = requireClip(timeline, clipId, 'operation.beforeClipId')
  if (clip.type === 'audio') refuse('before_needs_picture', 'operation.beforeClipId', `${clipId} is sound, and only pictures have an order`)
  return insertionFrame(pictures, clip.startFrame)
}

/**
 * 一串连着放。没说哪一行，或说的是主行：画面插进次序里，后面的整体后移；指着主行的空当，就原样放在那一帧。
 * 说的是别的行：不推别人，那儿放不下就另找一行。
 * 声音没说哪一行时也不推别人，压到了留给整批做完那次检查去拒绝。
 */
export function placeInOrder(timeline: KeptTimeline, { sequence, beforeClipId, startFrame, layer, insert }: PlaceInOrder, notes: Notes): KeptShots {
  if (startFrame !== undefined) requireFrame(startFrame, 'operation.startFrame')
  const isSound = ({ clip }: { clip: TimelineClip }) => clip.type === 'audio'
  const target = (sound: boolean): TimelineRowTarget | undefined =>
    layer === undefined ? undefined : sequence.length > 0 && isSound(sequence[0]) === sound ? { layer, insert } : { layer: 0 }
  const pictureTarget = target(false), over = pictureTarget && (pictureTarget.insert || pictureTarget.layer !== 0) ? pictureTarget : undefined
  const pictures = shotsOf(timeline).all
  const lengthOf = (sound: boolean) => sequence.reduce((sum, { clip }) => (clip.type === 'audio') === sound ? sum + clip.endFrame - clip.startFrame : sum, 0)
  const seam = () => {
    if (beforeClipId !== undefined) return frameBefore(timeline, pictures, beforeClipId)
    if (startFrame === undefined) return appendFrame(timeline, 'video')
    if (over) return startFrame
    if (!pictureTarget) return insertionFrame(pictures, startFrame)
    const end = appendFrame(timeline, 'video'), main = pictureRows(timeline)[0]?.clips ?? []
    return startFrame < end && nearestLegalStart(main, lengthOf(false), startFrame) === startFrame ? startFrame : insertionFrame(pictures, Math.min(startFrame, end))
  }
  const at = seam()
  const later = over ? [] : pictures.filter((clip) => clip.startFrame >= at)
  const push = later.reduce((most, clip) => Math.max(most, at + lengthOf(false) - clip.startFrame), 0)
  const time = openTime(at, push)
  const sounds = trackForClipType(timeline, 'audio')?.clips ?? []
  const soundAt = startFrame ?? (beforeClipId === undefined ? 0 : at)
  const fits = lengthOf(true) > 0 && !target(true) ? nearestLegalStart(sounds, lengthOf(true), soundAt) : soundAt
  if (fits !== soundAt) {
    const holders = sounds.filter((clip) => clip.endFrame > soundAt && clip.startFrame < soundAt + lengthOf(true)).map((clip) => `${clip.id} (${clip.startFrame}-${clip.endFrame})`)
    notes.occupied = { code: 'place_occupied', severity: 'error', path: 'operation.startFrame', message: refusalText('place_occupied', `Sound from frame ${soundAt} would cover ${holders.join(', ')}`, fits) }
  }
  // 字幕认的素材会跟着它现在那一镜换，编号不会：两样有一样在，就是已经上过了。
  const captioned = new Set(timeline.textClips.flatMap((clip) => [clip.sourceNodeId, clip.id]))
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
    // 字幕说的是正片那一条线：另放一行的画面是盖在上面的插图，不带自己的字幕来。
    if (caption && !(over && lane === 'picture') && !captioned.has(caption.sourceNodeId) && !captioned.has(caption.id)) {
      const id = freeId(taken, caption.id)
      taken.add(id)
      captioned.add(caption.sourceNodeId)
      captions.push(bringIn(withDefaultLook({ ...caption, id, startFrame: landed.startFrame, endFrame: landed.endFrame })))
    }
    return landed
  })
  const homeless = placed.find((clip) => !trackForClipType(timeline, clip.type))
  if (homeless) refuse('track_not_found', 'operation.clips', `No track takes ${homeless.type} clips`)
  const asked = [over, target(true)], runs = [false, true].map((sound) => placed.filter((clip) => (clip.type === 'audio') === sound))
  const [mainRow] = pictureRows(timeline)
  // 没指着别的行的，跟今天一样进自己那一行。
  const inOrderTracks = timeline.tracks.map((track) => ({
    ...track,
    clips: [
      ...track === mainRow ? track.clips.map((clip) => moveTo(clip, time(clip.startFrame))) : track.clips,
      ...runs.flatMap((run, index) => asked[index] ? [] : run.filter((clip) => trackForClipType(timeline, clip.type) === track)),
    ],
  }))
  const { tracks } = runs.reduce((next, run, index) => asked[index] && run.length > 0 ? placeInRow(next, run, asked[index]) : next, { ...timeline, tracks: inOrderTracks })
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
export function reorder(clip: Span, blocks: readonly Span[], index: number, wanted: number, duration = clip.endFrame - clip.startFrame): { stays: boolean; at: number; time: TimeMap } {
  const stays = index === blocks.filter((block) => block.startFrame < clip.startFrame).length
  const close = closeTime(stays ? [] : uncovered(clip, blocks))
  const low = index > 0 ? close(blocks[index - 1].endFrame) : 0
  const next = index < blocks.length ? close(blocks[index].startFrame) : stays ? Number.MAX_SAFE_INTEGER : low
  const room = Math.max(0, clip.endFrame - close(clip.endFrame), low + duration - next)
  const at = Math.max(low, Math.min(next + room - duration, wanted))
  return { stays, at, time: (frame) => openTime(next, room)(close(frame)) }
}

/**
 * 把一段放到某一帧：看它的边到没到邻居的中点，到了就排到那一侧（正好压在中点上也算到了）。
 * 落点是空位时，次序没变、或跨过的邻居离落点本就比离旧位更宽就原样放下。片尾以后，镜头和声音不算空位、要接上；字幕不用接，说几帧就几帧。
 * 否则走 reorder 收旧洞、在落点开等长空位，保证各种顺序的带空隙轮换不漂移。
 */
export function insertInOrder<C extends Span & { id: string }>(clips: readonly C[], clip: C, startFrame: number, duration = clip.endFrame - clip.startFrame): { clips: C[]; time?: TimeMap } {
  const endFrame = startFrame + duration
  const others = clips.filter((item) => item.id !== clip.id)
  const place = (at: number): C => ({ ...clip, startFrame: at, endFrame: at + duration })
  const blocks = blocksOf(others)
  const onward = startFrame > clip.startFrame
  const index = blocks.map((block) => (block.startFrame + block.endFrame) / 2).filter((middle) => onward ? middle <= endFrame : middle < startFrame).length
  const free = (!('type' in clip) || startFrame < (blocks.at(-1)?.endFrame ?? 0)) && blocks.every((block) => startFrame >= block.endFrame || block.startFrame >= endFrame)
  if (free) {
    const from = blocks.filter((block) => block.startFrame < clip.startFrame).length
    const keepPlace = index === from || index === blocks.length
      || (index < from ? blocks[index].startFrame - endFrame >= clip.startFrame - blocks[from - 1].endFrame : startFrame - blocks[index - 1].endFrame >= blocks[from].startFrame - clip.endFrame)
    if (keepPlace) return { clips: [...others, place(startFrame)] }
  }
  const { at, time } = reorder(clip, blocks, index, startFrame, duration)
  return { clips: [...others.map((item) => moveTo(item, time(item.startFrame))), place(at)], time }
}
