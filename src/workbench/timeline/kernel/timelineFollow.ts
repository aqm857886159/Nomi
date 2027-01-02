import { resolveTimelineTransitionFeedback } from '../timelineVisualFeedback'
import { findClip, isFree, mapMainRow, placeInRow, type KeptTimeline, type KeptShots } from './timelineClips'
import { backdropRow, pictureRows, soundRows, underRows, type TimelineClip, type TimelineState, type TimelineTextClip } from '../timelineTypes'
import { byStart, lastEndOf, moveTo, normalizeKernelTimeline, type Span } from './timelineGeometry'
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
  /** 留空当删、换素材：别的都不动，只有听出来的字幕跟着它的话走。 */
  wordsOnly?: boolean
  /** 原位找回缺件。剪点和入点都没变，口播只随所属片段换来源。 */
  relinkedClipId?: string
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
/** 镜头 = 主行的每一段，加上老项目垫在底下、露出一半以上的图片。主行上面下面另外放的（apart）都不是镜头，跟着同一刻的那一镜走。 */
type Shots = { all: TimelineClip[]; main: Lane; stills: Lane; apart: Lane; sounds: Lane; /** 主行有哪几段；垫在底下的有哪几段；第一行声音以外的有哪几段。 */ inMain: ReadonlySet<string>; inBackdrop: ReadonlySet<string>; inSpareSound: ReadonlySet<string> }
const idsOf = (clips: readonly { id: string }[] = []) => new Set(clips.map((clip) => clip.id))
const clipsIn = (tracks: readonly { clips: readonly TimelineClip[] }[]) => tracks.flatMap((track) => track.clips).sort(byStart)
export function shotsOf(timeline: TimelineState): Shots {
  const [mainRow, ...overlays] = pictureRows(timeline), backdrop = backdropRow(timeline)?.clips ?? []
  const main = laneOf(clipsIn(mainRow ? [mainRow] : []))
  const stills = backdrop.filter((clip) => uncovered(clip, under(main, clip)).reduce((sum, span) => sum + lengthOf(span), 0) * 2 >= lengthOf(clip)).sort(byStart)
  return {
    all: [...main.clips, ...stills], main, stills: laneOf(stills), apart: laneOf(clipsIn([...overlays, ...underRows(timeline)])), sounds: laneOf(clipsIn(soundRows(timeline))),
    inMain: idsOf(main.clips), inBackdrop: idsOf(backdrop), inSpareSound: idsOf(clipsIn(soundRows(timeline).slice(1))),
  }
}
/** 听出来的字幕归说这句话的那一段（配音也算）。一句话被切在两段里，占得多的排前面。 */
const speakersOf = ({ main, apart, sounds }: Shots, item: Item): TimelineClip[] => 'type' in item || !item.spoken ? []
  : [main, apart, sounds].flatMap((lane) => under(lane, item)).filter((clip) => clip.sourceNodeId === item.sourceNodeId).sort((left, right) => overlapOf(right, item) - overlapOf(left, item))

/** 归哪一镜。听出来的字幕见上一条；别的字幕看开头落在哪，那一刻上下有好几段时，认它自己记着的那份素材（见 signed），没记就是主行那一镜。别的行上的归它压着一半以上的那一镜；把「它压着一半以上的那一镜」和「它盖住一半或以上的镜头」放在一起，里面只要有两镜前后不重叠，就算铺底，不跟着任何一镜走。主行自己就是镜头，从不归谁；垫在底下的图片只归主行。第一行以外的声音，整段在上面下面另外放的那一段里，就归那一段：提上去的镜头带着自己的配音。 */
export function shotUnder(shots: Shots, item: Item): TimelineClip | undefined {
  const { main, stills, apart, inMain, inBackdrop, inSpareSound } = shots, [speaker] = speakersOf(shots, item)
  if (speaker) return speaker
  if (!('type' in item)) {
    const start = { startFrame: item.startFrame, endFrame: item.startFrame + 1 }, here = [main, stills, apart].flatMap((lane) => under(lane, start))
    return (item.clipId ? here.find((clip) => clip.id === item.clipId) : undefined)
      ?? here.find((clip) => clip.sourceNodeId === item.sourceNodeId) ?? here[0]
  }
  if (inMain.has(item.id)) return undefined
  const lifted = inSpareSound.has(item.id) ? under(apart, item).find((clip) => overlapOf(clip, item) === lengthOf(item)) : undefined
  if (lifted) return lifted
  const holds = (shot: TimelineClip) => overlapOf(shot, item) * 2 > lengthOf(item)
    && ![shot, ...[...under(main, item), ...under(stills, item)].filter((other) => overlapOf(other, item) * 2 >= lengthOf(other))].some((one, _, all) => all.some((other) => overlapOf(one, other) === 0))
  return under(main, item).find(holds) ?? (inBackdrop.has(item.id) ? undefined : under(stills, item).find(holds))
}
/** 这一条跟的是 shot，光看位置却会认成别的镜头（那一刻上下叠着好几段）：记下它跟的那份素材；同源切开的两段叠着时再记具体哪一段。平时不记；只动归属，字和长短不碰。 */
export function signed<T extends TimelineTextClip>(shots: Shots, caption: T, shot: TimelineClip): T {
  if (caption.spoken || shotUnder(shots, caption)?.id === shot.id) return caption
  const { id, sourceNodeId: _before, clipId: _beforeClip, ...rest } = caption
  const bySource = { id, sourceNodeId: shot.sourceNodeId, ...rest } as T // 和读进来时一个次序：没改过的片子存出来一字不差
  if (shotUnder(shots, bySource)?.id === shot.id) return bySource
  return { id, sourceNodeId: shot.sourceNodeId, clipId: shot.id, ...rest } as T
}
/** 现在有几条字幕归这几段：拖着走、拖着复制时，跟它们一起去的就是这些。 */
export function captionsRidingWith(timeline: TimelineState, clipIds: readonly string[]): number {
  const shots = shotsOf(timeline)
  return timeline.textClips.filter((caption) => clipIds.includes(shotUnder(shots, caption)?.id ?? '')).length
}

/** 连着这一段、接着放同一份素材的那几帧也算上：切一刀不算断。 */
function playedThrough(clips: readonly TimelineClip[], clip: TimelineClip): Span {
  const joined = (left: TimelineClip, right: TimelineClip) => left.sourceNodeId === right.sourceNodeId && left.endFrame === right.startFrame && left.offsetStartFrame + lengthOf(left) === right.offsetStartFrame
  let { startFrame, endFrame } = clip
  for (const other of clips) {
    if (joined(other, clip)) startFrame = Math.min(startFrame, other.startFrame)
    if (joined(clip, other)) endFrame = Math.max(endFrame, other.endFrame)
  }
  return { startFrame, endFrame }
}
/** 听出来的字幕跟着话走：话在素材的第几帧，它就在第几帧；话被裁掉的那截跟着裁，剩不下四分之一秒就没了。原来就被拖出这一段的那头不收。 */
function followWords<T extends Item>(caption: T, owner: TimelineClip, shot: TimelineClip, was: Span, now: Span, fps: number): T | null {
  const shift = shot.startFrame - shot.offsetStartFrame - owner.startFrame + owner.offsetStartFrame
  const startFrame = Math.max(caption.startFrame + shift, caption.startFrame >= was.startFrame ? now.startFrame : 0)
  const endFrame = Math.min(caption.endFrame + shift, caption.endFrame <= was.endFrame ? now.endFrame : Infinity)
  if (endFrame - startFrame < Math.min(lengthOf(caption), Math.round(fps / 4))) return null
  return startFrame === caption.startFrame && endFrame === caption.endFrame ? caption : { ...caption, startFrame, endFrame }
}

function followSpoken<T extends Item>(
  caption: T, owner: TimelineClip, shot: TimelineClip, speakers: readonly TimelineClip[], playing: readonly TimelineClip[], fps: number,
): T | null {
  // 换了说话者的素材：原来那些话已经没人说了。
  if (shot.sourceNodeId !== owner.sourceNodeId || shot.url !== owner.url) return null
  return followWords(caption, owner, shot, playedThrough(speakers, owner), playedThrough(playing, shot), fps)
}

/** 换新文件会拿掉这一段的原声，也可能截短相邻片段上跨过切口的一句话。 */
export function spokenCaptionsAffectedByReplacement(timeline: TimelineState, clip: TimelineClip): TimelineTextClip[] {
  if (clip.type === 'image' || !timeline.textClips.length) return []
  const shots = shotsOf(timeline)
  const playing = timeline.tracks.flatMap(track => track.clips).filter(part => part.sourceNodeId === clip.sourceNodeId)
  const remaining = playing.filter(part => part.id !== clip.id)
  return timeline.textClips.filter(caption => {
    if (caption.sourceNodeId !== clip.sourceNodeId) return false
    const speakers = speakersOf(shots, caption), [owner] = speakers
    if (!owner) return false
    if (owner.id === clip.id) return true
    const after = followSpoken(caption, owner, owner, speakers, remaining, timeline.fps)
    if (after === caption) return false
    const before = followSpoken(caption, owner, owner, speakers, playing, timeline.fps)
    return before?.startFrame !== after?.startFrame || before?.endFrame !== after?.endFrame
  })
}

/** 跟着走的一段：原来的样子、现在的样子、原来归哪一镜、现在归哪一镜；keeps 是自己没被动过、还该归着的那一镜。 */
type Rider<T extends Item> = { was: T; now: T; owner?: TimelineClip; shot?: TimelineClip; keeps?: TimelineClip }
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
function fitCaption<T extends TimelineTextClip>(caption: T, shot: TimelineClip, was: TimelineTextClip, owner: TimelineClip | undefined, halfSecond: number): T {
  if (caption.startFrame < shot.startFrame) return moveTo(caption, shot.startFrame)
  if (caption.startFrame >= shot.endFrame) return { ...caption, startFrame: Math.max(shot.startFrame, shot.endFrame - lengthOf(caption)), endFrame: shot.endFrame }
  if (caption.endFrame <= shot.endFrame || !owner || was.endFrame > owner.endFrame) return caption
  const least = Math.min(halfSecond, lengthOf(caption))
  return { ...caption, startFrame: Math.min(caption.startFrame, Math.max(shot.startFrame, shot.endFrame - least)), endFrame: shot.endFrame }
}
/** 同一镜自己的几条字幕撞上（已按该有的先后排好）：先后不变，前一条的尾巴让到后一条开头；让到不足半秒，开头往前补，最多补到这一镜开头；还放不下就在这一镜里平分。别的镜头的字幕不进来：各镜各的，叠着就两条都在。 */
function spaceCaptions(riders: Rider<TimelineTextClip>[], shot: Span, halfSecond: number): void {
  const late = (left: Rider<Item>, right: Rider<Item>) => left.now.endFrame > right.now.startFrame && overlapOf(left.was, right.was) === 0
  const place = (rider: Rider<TimelineTextClip>, startFrame: number, endFrame: number) => { rider.now = { ...rider.now, startFrame, endFrame } }
  for (let index = riders.length - 2; index >= 0; index -= 1) {
    const rider = riders[index], ahead = riders.slice(index + 1).filter((other) => late(rider, other))
    if (ahead.length === 0) continue
    const endFrame = Math.min(...ahead.map((other) => other.now.startFrame)), least = Math.min(halfSecond, lengthOf(rider.now))
    const startFrame = Math.min(rider.now.startFrame, Math.max(shot.startFrame, endFrame - least))
    if (endFrame - startFrame >= least) { place(rider, startFrame, endFrame); continue }
    const edge = (at: number) => shot.startFrame + Math.floor((lengthOf(shot) * at) / riders.length)
    riders.forEach((each, at) => place(each, edge(at), Math.max(edge(at) + 1, edge(at + 1))))
    return
  }
}
const recordYielded = (notes: Notes, item: Item, own: Item) => {
  if (lengthOf(item) < lengthOf(own)) notes.yielded.set(item.id, 'shortened')
  else if ((item.startFrame !== own.startFrame || item.endFrame !== own.endFrame) && !notes.yielded.has(item.id)) notes.yielded.set(item.id, 'moved')
}
/** 别的轨跟着镜头走，唯一的入口。没有要挪的轨原样返回，引用不变。镜头离开主行，它的配音也去别的声音行：留在第一行就得推开别人的配音，全都对不上。放回主行，配音也回第一行。 */
export function followShots(before: TimelineState, { after, time: mapTime = (frame) => frame, rearranged, wordsOnly, relinkedClipId }: KeptShots, notes: Notes): KeptTimeline {
  const shots = shotsOf(before)
  const stills = idsOf(shots.stills.clips), [mainRow, ...overlays] = pictureRows(after)
  const settled = idsOf(mainRow?.clips), apart = idsOf([...overlays, ...underRows(after)].flatMap((track) => track.clips))
  const was = new Map(itemsOf(before).map((item) => [item.id, item]))
  const now = new Map(after.tracks.flatMap((track) => track.clips).map((clip) => [clip.id, clip]))
  const place = new Map<string, Item>()
  const ride = <T extends Item>(items: readonly T[]): Rider<T>[] => items.flatMap((item) => {
    if (settled.has(item.id)) return [{ was: item, now: item }]
    const old = was.get(item.id) as T | undefined, speakers = old ? speakersOf(shots, old) : []
    const owner = speakers.find((clip) => now.has(clip.id)) ?? (old && shotUnder(shots, old)), shot = owner && now.get(owner.id)
    if (!old || old.startFrame !== item.startFrame) return [{ was: old ?? item, now: item, owner, shot }]
    if (wordsOnly && speakers.length === 0) return [{ was: old, now: item, keeps: shot }]
    // 镜头删了，它的字幕、配音和老项目垫底的图一起删；上面下面另外放的是单独一段，留着，它自己被删也不带走手写的字幕。
    if (owner && !shot && !apart.has(item.id) && (shots.all.includes(owner) || speakers.length > 0)) return []
    if (owner && shot && speakers.length > 0) {
      if (relinkedClipId) {
        const caption = owner.id === relinkedClipId ? { ...item, sourceNodeId: shot.sourceNodeId } : item
        return [{ was: old, now: caption, owner, shot }]
      }
      const next = followSpoken(item, owner, shot, speakers, [...now.values()], after.fps)
      return next ? [{ was: old, now: next, owner, shot }] : []
    }
    const backdrop = 'type' in item && !stills.has(item.id)
    const start = owner && shot ? (lengthOf(shot) === lengthOf(owner) ? old.startFrame + shot.startFrame - owner.startFrame : mapTime(old.startFrame))
      : backdrop && (rearranged || old.startFrame === 0) ? old.startFrame : mapTime(old.startFrame)
    return [{ was: old, now: moveTo(item, start), owner, shot, keeps: shot }]
  }).map((rider) => { place.set(rider.now.id, rider.now); return rider })
  const same = <T extends Item>(items: readonly T[], riders: Rider<T>[]) => riders.length === items.length && riders.every((rider, index) => rider.now === items[index] && rider.was === rider.now)
  const elsewhere: { clip: KeptTimeline['tracks'][number]['clips'][number]; layer: number }[] = []
  const settle = (track: KeptTimeline['tracks'][number]) => {
    const riders = ride(track.clips).filter(({ now: clip, owner, shot }) => {
      const layer = clip.type !== 'audio' || !owner || !shot ? null : settled.has(shot.id) && shots.apart.clips.includes(owner) ? 0 : shots.all.includes(owner) && apart.has(shot.id) ? Math.max(1, soundRows(after).indexOf(track)) : null
      if (layer !== null) { elsewhere.push({ clip, layer }); now.set(clip.id, clip) }
      return layer === null
    })
    if (same(track.clips, riders)) return track
    makeWay(riders); track.clips.forEach((clip) => now.delete(clip.id)); riders.forEach((rider) => now.set(rider.now.id, rider.now))
    return { ...track, clips: riders.map((rider) => rider.now) }
  }
  // 先画面后声音：自己算一镜的图片落定了，归它的配音和字幕才知道跟到哪。
  const inPlace = after.tracks.map((track) => track.type === 'visual' ? settle(track) : track).map((track) => track.type === 'audio' ? settle(track) : track)
  const { tracks } = elsewhere.reduce<KeptTimeline>((timeline, { clip, layer }) => {
    const rows = soundRows(timeline), free = rows.findIndex((row, at) => at >= layer && isFree(row, clip))
    return placeInRow(timeline, [clip], { layer: free < 0 ? rows.length : free })
  }, { ...after, tracks: inPlace })
  // 换了行的声音段已经落回 tracks：按最终轨道重建 now，保证听出来的字幕和转场按真实位置跟过去、不误判已删。
  now.clear()
  for (const track of tracks) for (const clip of track.clips) now.set(clip.id, clip)
  const halfSecond = Math.round(after.fps / 2)
  const edge = ({ now: { startFrame }, shot }: Rider<TimelineTextClip>) => shot ? Math.max(shot.startFrame, Math.min(shot.endFrame, startFrame)) : startFrame
  const landed = apart.size > 0 && after.textClips.length > 0 ? shotsOf({ ...after, tracks }) : null
  const captions = ride(after.textClips)
    .sort((left, right) => edge(left) - edge(right) || byStart(left.now, right.now) || byStart(left.was, right.was))
    .map((rider) => rider.shot && !rider.now.spoken ? { ...rider, now: fitCaption(rider.now, rider.shot, rider.was, rider.owner, halfSecond) } : rider)
    .map((rider) => landed && rider.keeps ? { ...rider, now: signed(landed, rider.now, rider.keeps) } : rider)
  let textClips = after.textClips
  if (!same(textClips, captions)) {
    for (const shot of new Set(captions.flatMap((rider) => rider.shot ?? []))) spaceCaptions(captions.filter((rider) => rider.shot === shot), shot, halfSecond)
    textClips = captions.map((rider) => rider.now)
  }
  for (const item of itemsOf({ ...after, tracks, textClips })) recordYielded(notes, item, place.get(item.id) ?? item)
  const gone = (clipId: string) => was.has(clipId) && !now.has(clipId)
  const transitions = after.transitions?.some((item) => gone(item.fromClipId) || gone(item.toClipId)) ? after.transitions.filter((item) => !gone(item.fromClipId) && !gone(item.toClipId)) : after.transitions
  return { ...after, tracks, textClips, ...(transitions ? { transitions } : {}) }
}

/** 转场跟着接缝走：原来首尾相接、挪动后不再相接的转场一起删掉；本来就不成立的不碰。 */
export function dropBrokenSeams(before: TimelineState, after: KeptTimeline, copies?: ReadonlyMap<string, string>): KeptTimeline {
  if (!before.transitions?.length || !after.transitions) return after
  const was = resolveTimelineTransitionFeedback(before.tracks, before.transitions)
  // 插入的片段先追加在数组尾部。接缝看落盘的先后，不能拿追加的先后判断相邻。
  const { tracks } = normalizeKernelTimeline(after)
  const now = resolveTimelineTransitionFeedback(tracks, before.transitions)
  const broken = new Set(before.transitions.filter((_transition, index) => was[index].connected && !now[index].connected))
  if (!broken.size) return after
  // 创建副本把 A→B 变成 A、A′→B。只有副本仍接着同一个 B，原转场才跟到副本尾部。
  const transitions = after.transitions.flatMap((item) => {
    if (!broken.has(item)) return [item]
    const fromClipId = copies?.get(item.fromClipId)
    if (!fromClipId) return []
    const moved = { ...item, fromClipId }
    return resolveTimelineTransitionFeedback(tracks, [moved])[0]?.connected ? [moved] : []
  })
  return { ...after, transitions }
}

/** 收掉这几段时间：主行后面的前移，别的行照这张对照跟。 */
export function closeShots(timeline: KeptTimeline, freed: readonly Span[]): Required<Pick<KeptShots, 'after' | 'time'>> {
  const time = closeTime(freed)
  return { after: mapMainRow(timeline, (clip) => moveTo(clip, time(clip.startFrame))), time }
}

/** 拿走这几镜，真正空出来的时间：还有别的镜头占着的不算。背景图、声音、字幕不算占着。 */
export function freedBy(shots: readonly TimelineClip[], gone: (shot: TimelineClip) => boolean): Span[] {
  const left = shots.filter((shot) => !gone(shot))
  return shots.filter(gone).reduce<Span[]>((free, shot) => [...free, ...uncovered(shot, [...left, ...free])], [])
}

/** 成组拖动最多能挪多少：选中的不压到没选中的，也不越过 0。跟着选中镜头一起走的不算挡路。 */
export function clampShift(timeline: TimelineState, ids: ReadonlySet<string>, deltaFrame: number): number {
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

/** 这一帧落在哪一段空当里（后面还有镜头才算）。没有 = null。 */
export function gapAt(timeline: TimelineState, frame: number): Span | null {
  const shots = shotsOf(timeline).all
  return uncovered({ startFrame: 0, endFrame: lastEndOf(shots) }, shots).find((gap) => gap.startFrame <= frame && frame < gap.endFrame) ?? null
}

/** Q/W 只裁段内。拖柄给相对按下时的位移，越界仍交给 trim 按素材、字幕和邻居限幅。 */
export function cutSideOperation(timeline: TimelineState, clipId: string, at: number | { deltaFrame: number; keepGap?: boolean }, side: 'left' | 'right') {
  const clip = findClip(timeline, clipId)?.clip
  const drag = typeof at !== 'number'
  if (!clip || (!drag && (at <= clip.startFrame || at >= clip.endFrame))) return null
  const deltaFrame = drag ? at.deltaFrame : at - (side === 'left' ? clip.startFrame : clip.endFrame)
  const shorter = side === 'left' ? deltaFrame > 0 : deltaFrame < 0
  const shots = shotsOf(timeline)
  const fillGap = drag && !at.keepGap && !shorter && shots.inMain.has(clipId)
  const ripple = fillGap || (shorter && !(drag && at.keepGap) && shots.all.includes(clip))
  return { kind: 'trim' as const, clipId, edge: side, deltaFrame, ripple, fillGap }
}
