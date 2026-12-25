import type { TimelineClip, TimelineState, TimelineTextClip, TimelineTrack } from '../timelineTypes'
import { byStart, lastEndOf, moveTo, type Span } from './timelineGeometry'
import type { Notes } from './timelineInspect'

// 挪、裁、删、插镜头以后别的轨怎么跟，只在这一个文件里。归属每次现算，不存盘。
// 每个操作先把被动的那几条轨排好，再交出一张「旧时间 → 新时间」的对照；别的轨上每一段拿自己的归属查一次，挪一次。

export type Item = TimelineClip | TimelineTextClip
export const itemsOf = <C, T>({ tracks, textClips }: { tracks: readonly { clips: readonly C[] }[]; textClips: readonly T[] }): (C | T)[] =>
  [...tracks.flatMap((track) => track.clips), ...textClips]

/** 旧的一帧，改完在哪一帧。只由下面「收掉」和「插进」两种拼出来。 */
export type TimeMap = (frame: number) => number
/** 收掉这几段时间（互不重叠）：正好落在里面的收到接缝上。 */
export const closeTime = (spans: readonly Span[]): TimeMap => (frame) =>
  frame - spans.reduce((gone, span) => gone + Math.max(0, Math.min(frame, span.endFrame) - span.startFrame), 0)
/** 从这一帧（含）起整体挪这么多。 */
export const openTime = (fromFrame: number, length: number): TimeMap => (frame) => frame >= fromFrame ? frame + length : frame

/** 镜头变了：after 里被操作的那几条轨已经排好，别的轨照它跟。 */
export type ShotsChanged = {
  after: TimelineState
  /** 镜头之间的时间整体挪了多少。只动了某几镜、前后都没跟着平移时不给。 */
  time?: TimeMap
  /** 原地改长短：和邻居断开了，转场也留着，拉回来还在。 */
  resized?: boolean
  /** 只换先后、不改总长：铺底和背景图不动，接不上的转场删掉。 */
  rearranged?: boolean
}

const lengthOf = (span: Span) => span.endFrame - span.startFrame
const overlapOf = (left: Span, right: Span) => Math.max(0, Math.min(left.endFrame, right.endFrame) - Math.max(left.startFrame, right.startFrame))
/** 一排镜头，先后排好。reach[i] = 到第 i 段为止最远的末尾：片段互相叠着时末尾不是从小到大，它一定是。 */
type Lane = { clips: readonly TimelineClip[]; reach: readonly number[] }
function laneOf(clips: readonly TimelineClip[]): Lane {
  let far = 0
  return { clips, reach: clips.map((clip) => (far = Math.max(far, clip.endFrame))) }
}
/** 和这一段有重叠的片段。二分找起点，拖动时每一下都要算。 */
function under({ clips, reach }: Lane, span: Span): TimelineClip[] {
  let low = 0, high = clips.length
  while (low < high) { const middle = (low + high) >> 1; if (reach[middle] <= span.startFrame) low = middle + 1; else high = middle }
  const found: TimelineClip[] = []
  for (; low < clips.length && clips[low].startFrame < span.endFrame; low += 1) if (clips[low].endFrame > span.startFrame) found.push(clips[low])
  return found
}
/** 这一段里没被 covers 盖住的部分。 */
export function uncovered(span: Span, covers: readonly Span[]): Span[] {
  const free: Span[] = []
  let cursor = span.startFrame
  for (const cover of covers.filter((item) => overlapOf(item, span) > 0).sort(byStart)) {
    if (cover.startFrame > cursor) free.push({ startFrame: cursor, endFrame: cover.startFrame })
    cursor = Math.max(cursor, cover.endFrame)
  }
  return cursor < span.endFrame ? [...free, { startFrame: cursor, endFrame: span.endFrame }] : free
}
/** 镜头 = 视频，加上没被视频盖住一半以上的图片。 */
type Shots = { all: TimelineClip[]; videos: Lane; stills: Lane }
export function shotsOf(timeline: TimelineState): Shots {
  const clips = timeline.tracks.flatMap((track) => track.clips).sort(byStart)
  const videos = laneOf(clips.filter((clip) => clip.type === 'video'))
  const stills = clips.filter((clip) => clip.type === 'image' && uncovered(clip, under(videos, clip)).reduce((sum, span) => sum + lengthOf(span), 0) * 2 >= lengthOf(clip))
  return { all: [...videos.clips, ...stills], videos, stills: laneOf(stills) }
}
/** 归哪一镜。字幕看开头落在哪。图片和声音归它压着一半以上的那一镜；把「它压着一半以上的那一镜」和「它盖住一半或以上的镜头」放在一起，里面只要有两镜前后不重叠，就算铺底，不跟着任何一镜走。图片和视频重叠时归视频。视频自己就是镜头，从不归谁。 */
export function shotUnder({ videos, stills }: Shots, item: Item): TimelineClip | undefined {
  if (!('type' in item)) { const start = { startFrame: item.startFrame, endFrame: item.startFrame + 1 }; return under(videos, start)[0] ?? under(stills, start)[0] }
  if (item.type === 'video') return undefined
  const holds = (shot: TimelineClip) => overlapOf(shot, item) * 2 > lengthOf(item)
    && ![shot, ...[...under(videos, item), ...under(stills, item)].filter((other) => overlapOf(other, item) * 2 >= lengthOf(other))].some((one, _, all) => all.some((other) => overlapOf(one, other) === 0))
  return under(videos, item).find(holds) ?? (item.type === 'audio' ? under(stills, item).find(holds) : undefined)
}
/** 跟着走的一段：原来的样子、现在的样子、原来归哪一镜、现在归哪一镜。 */
type Rider<T extends Item> = { was: T; now: T; owner?: TimelineClip; shot?: TimelineClip }
/** 这次新撞上的。老项目里本来就叠着的不管。 */
const collide = (left: Rider<Item>, right: Rider<Item>) => overlapOf(left.now, right.now) > 0 && overlapOf(left.was, right.was) === 0
/** 图片、声音撞上：先开头的先占，后一段让到它后面；同一处开头，归某一镜的先占，铺底往后让。都不裁短。 */
function makeWay(riders: Rider<TimelineClip>[]): void {
  riders.sort((left, right) => byStart(left.now, right.now) || Number(Boolean(right.shot)) - Number(Boolean(left.shot)) || byStart(left.was, right.was))
  let reach = 0
  riders.forEach((rider, index) => {
    if (rider.now.startFrame < reach) for (let at = 0; at < index; at += 1) if (collide(riders[at], rider)) rider.now = moveTo(rider.now, riders[at].now.endFrame)
    reach = Math.max(reach, rider.now.endFrame)
  })
}
/** 收进这一镜：裁掉的头里开头的挪到新开头；裁掉的尾里开头的挪到在新末尾结束；本来整条都在这一镜里、尾巴被裁到字幕中间的收到新末尾（不足半秒就往前补，最多补到这一镜开头）；本来就跨镜的不动。 */
function fitCaption(caption: TimelineTextClip, shot: TimelineClip, was: TimelineTextClip, owner: TimelineClip | undefined, halfSecond: number): TimelineTextClip {
  if (caption.startFrame < shot.startFrame) return moveTo(caption, shot.startFrame)
  if (caption.startFrame >= shot.endFrame) return { ...caption, startFrame: Math.max(shot.startFrame, shot.endFrame - lengthOf(caption)), endFrame: shot.endFrame }
  if (caption.endFrame <= shot.endFrame || !owner || was.endFrame > owner.endFrame) return caption
  const least = Math.min(halfSecond, lengthOf(caption))
  return { ...caption, startFrame: Math.min(caption.startFrame, Math.max(shot.startFrame, shot.endFrame - least)), endFrame: shot.endFrame }
}
/** 字幕撞上（riders 已按该有的先后排好）：先后不变，前一条的尾巴让到后一条开头；让到不足半秒，开头往前补，最多补到这一镜开头；还放不下就在这一镜里平分。 */
function spaceCaptions(riders: Rider<TimelineTextClip>[], homeOf: (rider: Rider<TimelineTextClip>) => Span, halfSecond: number): void {
  const late = (left: Rider<Item>, right: Rider<Item>) => left.now.endFrame > right.now.startFrame && overlapOf(left.was, right.was) === 0
  const place = (rider: Rider<TimelineTextClip>, startFrame: number, endFrame: number) => { rider.now = { ...rider.now, startFrame, endFrame } }
  for (let index = riders.length - 2; index >= 0; index -= 1) {
    const rider = riders[index]
    if (!late(rider, riders[index + 1])) continue
    const endFrame = riders[index + 1].now.startFrame, least = Math.min(halfSecond, lengthOf(rider.now)), home = homeOf(rider)
    const startFrame = Math.min(rider.now.startFrame, Math.max(home.startFrame, endFrame - least))
    if (endFrame - startFrame >= least) { place(rider, startFrame, endFrame); continue }
    const isHere = (other: Rider<TimelineTextClip>) => { const span = homeOf(other); return span.startFrame === home.startFrame && span.endFrame === home.endFrame }
    let last = index + 1
    while (last < riders.length && isHere(riders[last])) last += 1
    while (index > 0 && isHere(riders[index - 1])) index -= 1
    const room = Math.min(home.endFrame, riders[last]?.now.startFrame ?? home.endFrame) - home.startFrame
    const edge = (at: number) => home.startFrame + Math.floor((room * (at - index)) / (last - index))
    for (let at = index; at < last; at += 1) place(riders[at], edge(at), edge(at + 1))
  }
  riders.forEach((rider, index) => {
    const ahead = riders[index - 1], start = ahead && late(ahead, rider) ? ahead.now.endFrame : rider.now.startFrame
    if (start !== rider.now.startFrame || lengthOf(rider.now) < 1) place(rider, start, Math.max(start + 1, rider.now.endFrame))
  })
}
const recordYielded = (notes: Notes, item: Item, own: Item) => {
  if (lengthOf(item) < lengthOf(own)) notes.yielded.set(item.id, 'shortened')
  else if ((item.startFrame !== own.startFrame || item.endFrame !== own.endFrame) && !notes.yielded.has(item.id)) notes.yielded.set(item.id, 'moved')
}
/** 通用按镜重算快路径：仅当 `!time` 且部分镜头只改起止帧时只重算落在改动区间里的字幕（复用 `fitCaption`）；任一少见情况返回 `null` 交回 `followShots`。 */
function followChangedShots(before: TimelineState, after: TimelineState, notes: Notes): TimelineState | null {
  if (before.textClips !== after.textClips || before.tracks.length !== after.tracks.length) return null
  const changedShots: { old: TimelineClip; now: TimelineClip }[] = []
  for (let ti = 0; ti < after.tracks.length; ti += 1) {
    const [oldTrack, newTrack] = [before.tracks[ti]!, after.tracks[ti]!]
    if (oldTrack.id !== newTrack.id || oldTrack.type !== newTrack.type) return null
    if (newTrack === oldTrack) continue
    if (oldTrack.clips.length !== newTrack.clips.length) return null
    for (let ci = 0; ci < newTrack.clips.length; ci += 1) {
      const [oldClip, newClip] = [oldTrack.clips[ci]!, newTrack.clips[ci]!]
      if (newClip === oldClip) continue
      if (oldClip.id !== newClip.id || oldClip.type !== newClip.type) return null
      if (oldClip.startFrame === newClip.startFrame && oldClip.endFrame === newClip.endFrame) continue
      if (oldClip.type === 'audio') return null
      changedShots.push({ old: oldClip, now: newClip })
    }
  }
  if (changedShots.length === 0) return after
  let hasOverlappingImage = false
  for (const track of before.tracks) for (const clip of track.clips) {
    if (clip.type === 'video') continue
    const len = lengthOf(clip)
    for (const shot of changedShots) {
      if (clip.type === 'image' && overlapOf(shot.old, clip) > 0) hasOverlappingImage = true
      if (clip.id !== shot.old.id && overlapOf(shot.old, clip) * 2 > len) return null
    }
  }
  const captions = after.textClips
  if (captions.length === 0) return after
  const halfSecond = Math.round(after.fps / 2)
  const patched: { index: number; was: TimelineTextClip; own: TimelineTextClip; now: TimelineTextClip }[] = []
  for (let index = 0; index < captions.length; index += 1) {
    const caption = captions[index]!, start = caption.startFrame
    let owner: (typeof changedShots)[number] | undefined
    for (const shot of changedShots) if (start >= shot.old.startFrame && start < shot.old.endFrame) { if (owner) return null; owner = shot }
    if (!owner) continue
    if (owner.old.type !== 'video' || hasOverlappingImage) return null
    for (const track of before.tracks) for (const other of track.clips) {
      if (other.type === 'video' && other.id !== owner.old.id && start >= other.startFrame && start < other.endFrame) return null
    }
    const moved = lengthOf(owner.now) === lengthOf(owner.old) && owner.now.startFrame !== owner.old.startFrame
      ? moveTo(caption, caption.startFrame + owner.now.startFrame - owner.old.startFrame) : caption
    const fitted = fitCaption(moved, owner.now, caption, owner.old, halfSecond)
    if (fitted.startFrame !== caption.startFrame || fitted.endFrame !== caption.endFrame) patched.push({ index, was: caption, own: moved, now: fitted })
  }
  if (patched.length === 0) return after
  const nextByIndex = new Map(patched.map((entry) => [entry.index, entry.now]))
  for (const { index, was: oldCap, now: newCap } of patched) for (let otherIndex = 0; otherIndex < captions.length; otherIndex += 1) {
    if (otherIndex === index) continue
    const otherOld = captions[otherIndex]!, otherNew = nextByIndex.get(otherIndex) ?? otherOld
    if ((overlapOf(newCap, otherNew) > 0 && overlapOf(oldCap, otherOld) === 0) || (otherIndex < index && otherNew.startFrame > newCap.startFrame) || (otherIndex > index && otherNew.startFrame < newCap.startFrame)) return null
  }
  const textClips = captions.slice()
  for (const { index, own, now: newCap } of patched) { textClips[index] = newCap; recordYielded(notes, newCap, own) }
  return { ...after, textClips }
}
/** 别的轨跟着镜头走，唯一的入口。没有要挪的轨原样返回，引用不变。 */
export function followShots(before: TimelineState, { after, time, rearranged }: ShotsChanged, notes: Notes): TimelineState {
  if (!time) { const fast = followChangedShots(before, after, notes); if (fast !== null) return fast }
  const mapTime = time ?? ((frame: number) => frame)
  const shots = shotsOf(before), stills = new Set(shots.stills.clips.map((clip) => clip.id))
  const was = new Map(itemsOf(before).map((item) => [item.id, item]))
  const now = new Map(after.tracks.flatMap((track) => track.clips).map((clip) => [clip.id, clip]))
  const place = new Map<string, Item>()
  const ride = <T extends Item>(items: readonly T[]): Rider<T>[] => items.flatMap((item) => {
    const kind = 'type' in item ? item.type : 'caption'
    if (kind === 'video') return [{ was: item, now: item }]
    const old = was.get(item.id) as T | undefined, owner = old && shotUnder(shots, old), shot = owner && now.get(owner.id)
    if (!old || old.startFrame !== item.startFrame) return [{ was: old ?? item, now: item, owner, shot }]
    if (owner && !shot) return []
    const backdrop = kind !== 'caption' && !stills.has(item.id)
    const start = owner && shot ? (lengthOf(shot) === lengthOf(owner) ? old.startFrame + shot.startFrame - owner.startFrame : mapTime(old.startFrame))
      : backdrop && (rearranged || old.startFrame === 0) ? old.startFrame : mapTime(old.startFrame)
    return [{ was: old, now: moveTo(item, start), owner, shot }]
  }).map((rider) => { place.set(rider.now.id, rider.now); return rider })
  const same = <T extends Item>(items: readonly T[], riders: Rider<T>[]) => riders.length === items.length && riders.every((rider, index) => rider.now === items[index])
  const settle = (track: TimelineTrack): TimelineTrack => {
    const riders = ride(track.clips)
    if (same(track.clips, riders)) return track
    makeWay(riders); track.clips.forEach((clip) => now.delete(clip.id)); riders.forEach((rider) => now.set(rider.now.id, rider.now))
    return { ...track, clips: riders.map((rider) => rider.now) }
  }
  // 先画面后声音：自己算一镜的图片落定了，归它的配音和字幕才知道跟到哪。
  const tracks = after.tracks.map((track) => track.type === 'visual' ? settle(track) : track).map((track) => track.type === 'audio' ? settle(track) : track)
  const halfSecond = Math.round(after.fps / 2)
  const edge = ({ now: { startFrame }, shot }: Rider<TimelineTextClip>) => shot ? Math.max(shot.startFrame, Math.min(shot.endFrame, startFrame)) : startFrame
  const captions = ride(after.textClips)
    .sort((left, right) => edge(left) - edge(right) || byStart(left.now, right.now) || byStart(left.was, right.was))
    .map((rider) => rider.shot ? { ...rider, now: fitCaption(rider.now, rider.shot, rider.was, rider.owner, halfSecond) } : rider)
  const fresh = captions.filter((rider) => !was.has(rider.now.id))
  fresh.forEach((rider) => { rider.was = { ...rider.was, endFrame: rider.was.startFrame } })
  let textClips = after.textClips
  if (fresh.length > 0 || !same(textClips, captions)) {
    const landed = shotsOf({ ...after, tracks })
    const gapOf = ({ startFrame, endFrame }: Span) => ({ startFrame: lastEndOf(landed.all.filter((shot) => shot.endFrame <= startFrame)), endFrame })
    spaceCaptions(captions, ({ now: caption, shot }) => shot ?? shotUnder(landed, caption) ?? gapOf(caption), halfSecond)
    textClips = captions.map((rider) => rider.now)
  }
  for (const item of itemsOf({ ...after, tracks, textClips })) recordYielded(notes, item, place.get(item.id) ?? item)
  const gone = (clipId: string) => was.has(clipId) && !now.has(clipId)
  const transitions = after.transitions?.some((item) => gone(item.fromClipId) || gone(item.toClipId)) ? after.transitions.filter((item) => !gone(item.fromClipId) && !gone(item.toClipId)) : after.transitions
  return { ...after, tracks, textClips, ...(transitions ? { transitions } : {}) }
}
