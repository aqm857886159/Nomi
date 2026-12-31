import { refusalText, type RefusalCode, type RefusalFacts } from '../../../../electron/shared/timeline/timelineOperations'
import { clipPlayback } from '../clipPlayback'
import { resolveClipAudio } from '../clipAudio'
import { BACKDROP_TRACK_ID, pictureRows, soundRows, underRows, UNDER_TRACK_ID, type TimelineClip, type TimelineRowTarget, type TimelineState, type TimelineTextClip, type TimelineTrack, type TimelineTransition } from '../timelineTypes'
import type { ShotsChanged } from './timelineFollow'
import { lastEndOf, nearestLegalStart, type Span } from './timelineGeometry'
import { freeId, isFrame, isInteger, type TimelineDiagnostic } from './timelineInspect'

// 操作规则共用的几步：找到那一段，找不到就拒绝并说清有哪些；换掉一段；改它露出来的范围。

/** 换素材：换上备好的一段（从它的 offsetStartFrame 放起），或同一条素材改从第几帧放起。 */
export type ClipReplacement = { clipId: string } & (
  | { clip: TimelineClip; relink?: boolean }
  /** 画布上重新生成的结果：一定换上，放多长见 RULES.replace。 */
  | { clip: TimelineClip; regenerated: true }
  | { sourceStartFrame: number }
)

/** 规则手里的每样东西都带着「文件里的原样」这一格；照字段另拼会编译不过，新来的只从 bringIn 进来。 */
export type Kept<T> = T & { unseen: Record<string, unknown> | undefined }
type TrackOf<C> = Omit<TimelineTrack, 'clips'> & { clips: C[] }
export type KeptTimeline = Omit<TimelineState, 'tracks' | 'textClips' | 'transitions' | 'unseen'> & {
  tracks: TrackOf<Kept<TimelineClip>>[]; textClips: Kept<TimelineTextClip>[]; transitions?: Kept<TimelineTransition>[]; unseen: TimelineState['unseen']
}
export type KeptShots = Omit<ShotsChanged, 'after'> & { after: KeptTimeline }
export const bringIn = <T extends TimelineClip | TimelineTextClip | TimelineTransition>(item: T) => item as Kept<T>
/** 创作者换了这一项：文件里那个这一版认不出的旧值也一起换掉，以后再换回来不会变回它。值没变不算换。 */
export const choose = <T extends { unseen: Record<string, unknown> | undefined }, K extends keyof T>(item: T, field: K, value: T[K]): T =>
  item[field] === value ? item : { ...item, [field]: value, ...(item.unseen ? { unseen: { ...item.unseen, [field]: value } } : {}) }

export class TimelineRefusal extends Error {
  readonly diagnostic: TimelineDiagnostic
  constructor(code: string, path: string, message: string) {
    super(message)
    this.diagnostic = { code, severity: 'error', path, message }
  }
}
/** 只说事实和数字；下一步在操作表里，那里没有的码这里写不出来。 */
export function refuse<C extends RefusalCode>(code: C, path: string, fact: string, ...facts: RefusalFacts<C>): never { throw new TimelineRefusal(code, path, refusalText(code, fact, ...facts)) }

export type LocatedClip<C = TimelineClip> = { track: TrackOf<C>; index: number; clip: C }
type Tracks<C> = { tracks: readonly TrackOf<C>[] }

export function findClip<C extends TimelineClip>(timeline: Tracks<C>, clipId: string): LocatedClip<C> | null {
  for (const track of timeline.tracks) {
    const index = track.clips.findIndex((clip) => clip.id === clipId)
    if (index >= 0) return { track, index, clip: track.clips[index] }
  }
  return null
}
export const requireClip = <C extends TimelineClip>(timeline: Tracks<C>, clipId: string, path = 'operation.clipId'): LocatedClip<C> =>
  findClip(timeline, clipId) ?? refuse('clip_not_found', path, `Clip not found: ${clipId}. ${listed(timeline.tracks.flatMap((track) => track.clips))}`)
export const listed = (clips: readonly { id: string }[]): string => clips.length === 0 ? 'There is none on the timeline'
  : `The timeline has ${clips.slice(0, 20).map((clip) => clip.id).join(', ')}${clips.length > 20 ? ` and ${clips.length - 20} more` : ''}`
export const requireTrack = <C>(timeline: Tracks<C>, trackId: string, path: string): TrackOf<C> =>
  timeline.tracks.find((track) => track.id === trackId) ?? refuse('track_not_found', path, `Track not found: ${trackId}`)
export function requireFrame(value: number, path: string): void {
  if (!isFrame(value)) refuse('operation_frame_invalid', path, `${value} is not a frame number`)
}
export function requireDelta(value: number): void {
  if (!isInteger(value)) refuse('operation_delta_invalid', 'operation.deltaFrame', `deltaFrame ${value} is not a whole number`)
}

export const withTrackClips = (timeline: KeptTimeline, trackId: string, clips: Kept<TimelineClip>[]): KeptTimeline =>
  ({ ...timeline, tracks: timeline.tracks.map((track) => track.id === trackId ? { ...track, clips } : track) })

/** 只改主行：一镜接一镜的那一行往前收、往后让，别的行由 followShots 跟。 */
export function mapMainRow(timeline: KeptTimeline, change: (clip: Kept<TimelineClip>) => Kept<TimelineClip>): KeptTimeline {
  const main = pictureRows(timeline)[0]
  return main ? withTrackClips(timeline, main.id, main.clips.map(change)) : timeline
}

/** 紧跟着这一行新开一行，放上这几段。 */
function openRow(timeline: KeptTimeline, { type, label, id }: TrackOf<Kept<TimelineClip>>, clips: Kept<TimelineClip>[], name: string): KeptTimeline {
  const at = timeline.tracks.findIndex((track) => track.id === id) + 1
  const opened = { id: freeId(new Set([...timeline.tracks.map((track) => track.id), ...(timeline.unseen ?? [])]), name), type, label, clips }
  return { ...timeline, tracks: [...timeline.tracks.slice(0, at), opened, ...timeline.tracks.slice(at)] }
}
export const isFree = (track: { clips: readonly Span[] }, { startFrame, endFrame }: Span) => nearestLegalStart(track.clips, endFrame - startFrame, startFrame) === startFrame

/** 一串连着的几段放进同一行，开头在哪帧就在哪帧。这一行放不下整串：画面离开主行往外找，声音先往下、再从头找，都占着就在最外面新开一行。 */
export function placeInRow(timeline: KeptTimeline, clips: Kept<TimelineClip>[], { layer, insert }: TimelineRowTarget, path = 'operation.clips', wantedId?: string): KeptTimeline {
  const [first] = clips, sound = first.type === 'audio', under = !sound && layer < 0, away = Math.abs(layer)
  const [main, ...over] = pictureRows(timeline), rows = sound ? soundRows(timeline) : main ? [main, ...(under ? underRows(timeline) : over)] : []
  if (rows.length === 0) refuse('track_not_found', path, `No track takes ${first.type} clips`)
  const open = (after: number) => {
    const inner = rows[Math.min(after, rows.length) - 1]
    // 垫在下面的几行都排在盖在上面的后头：文件里就是这个先后，读回来一样。
    return openRow(timeline, under && inner === main ? over.at(-1) ?? main : inner, clips, wantedId ?? (sound ? 'audioTrack' : under ? UNDER_TRACK_ID : 'videoTrack'))
  }
  // 主行和第一行声音的位置不变：新开的只能在它们外面。
  if (insert) return open(Math.max(1, away))
  const run = { startFrame: first.startFrame, endFrame: lastEndOf(clips) }
  const free = away < rows.length ? [...rows.slice(away), ...(sound ? rows.slice(0, away) : [])].find((row) => isFree(row, run)) : undefined
  return free ? withTrackClips(timeline, free.id, [...free.clips, ...clips]) : open(rows.length)
}
/** 这一行现在是第几层。不在了、或是老项目垫底的那一行，就没有。 */
export function layerOf(timeline: TimelineState, trackId: string | undefined): number | undefined {
  const at = (rows: readonly { id: string }[]) => rows.findIndex((row) => row.id === trackId)
  const under = at(underRows(timeline)), out = Math.max(at(pictureRows(timeline)), at(soundRows(timeline)))
  return under >= 0 ? -1 - under : out >= 0 ? out : undefined
}
/** 从现在这一行往上、往下挪一行，该去哪；已经在最外面、那一行又只有它，就没有地方可去。 */
export function rowBeside(timeline: TimelineState, clipId: string, way: 'up' | 'down'): TimelineRowTarget | undefined {
  const found = findClip(timeline, clipId)
  if (!found) return undefined
  const sound = found.clip.type === 'audio', from = layerOf(timeline, found.track.id)
  // 老项目里垫底的那一行没有层数，只能挪上主行。
  if (from === undefined) return way === 'up' ? { layer: 0 } : undefined
  const layer = from + ((way === 'up') === sound ? -1 : 1)
  if (sound && layer < 0) return undefined
  const outward = Math.abs(layer) > Math.abs(from)
  const there = (sound ? soundRows(timeline) : [...pictureRows(timeline), ...underRows(timeline)]).some((row) => layerOf(timeline, row.id) === layer)
  return outward && !there && found.track.clips.length === 1 ? undefined : { layer }
}
export const withClip = (timeline: KeptTimeline, { track, index }: LocatedClip<Kept<TimelineClip>>, clip: Kept<TimelineClip>): KeptTimeline =>
  withTrackClips(timeline, track.id, track.clips.map((item, at) => at === index ? clip : item))
export const withTextClip = (timeline: KeptTimeline, id: string, patch: Partial<TimelineTextClip>): KeptTimeline =>
  ({ ...timeline, textClips: timeline.textClips.map((clip) => clip.id === id ? { ...clip, ...patch } : clip) })

export const shiftClip = <T extends { startFrame: number; endFrame: number }>(clip: T, delta: number): T =>
  delta === 0 ? clip : { ...clip, startFrame: clip.startFrame + delta, endFrame: clip.endFrame + delta }
export const allClipIds = (timeline: TimelineState) => new Set([...timeline.tracks.flatMap((track) => track.clips), ...timeline.textClips].map((clip) => clip.id))
/** 取新编号时要避开的：时间轴上有的，加上文件里有、这一版看不到的。 */
export const takenIds = (timeline: TimelineState) => new Set([...allClipIds(timeline), ...(timeline.unseen ?? [])])

/** 没有要去掉的就还是原来那一份。 */
export const without = <T>(items: T[], drop: (item: T, index: number) => boolean): T[] => items.some(drop) ? items.filter((item, index) => !drop(item, index)) : items

/** 改一段露出来的范围。素材总长不变，藏起来的头尾跟着记账；淡入淡出收进新长度里。 */
export function withVisibleRange<C extends TimelineClip>(clip: C, startFrame: number, endFrame: number): C {
  const range = { startFrame, endFrame, ...(clip.audio ? { audio: resolveClipAudio(clip.audio, endFrame - startFrame) } : {}) }
  if (clip.type === 'image') return { ...clip, ...range, frameCount: endFrame - startFrame }
  // 裁掉停格不裁素材。在停格中切开时，右半段仍须有最后一格可放。
  const { playbackRate, holdFrames, sourceFrames } = clipPlayback(clip)
  const cutHead = Math.min(sourceFrames - 1, Math.round((startFrame - clip.startFrame) * playbackRate))
  // 用同一个切点取整，避免慢放时切口两侧各四舍五入、共同漏掉一格。
  const cutTail = holdFrames ? Math.max(0, clip.endFrame - endFrame - holdFrames)
    : -Math.round((endFrame - clip.endFrame) * playbackRate)
  return {
    ...clip, ...range,
    offsetStartFrame: Math.max(0, clip.offsetStartFrame + cutHead),
    offsetEndFrame: Math.max(0, clip.offsetEndFrame + Math.min(sourceFrames - cutHead - 1, cutTail)),
  }
}

/** 这一下拖空、删空的行收掉。主行和第一行声音一直在；本来就空着的不管。 */
export function dropEmptiedRows(before: TimelineState, after: TimelineState): TimelineState {
  const held = new Set(before.tracks.flatMap((track) => track.clips.length > 0 ? [track.id] : []))
  const always = new Set([BACKDROP_TRACK_ID, pictureRows(before)[0]?.id, soundRows(before)[0]?.id])
  const tracks = without(after.tracks, (track) => track.clips.length === 0 && held.has(track.id) && !always.has(track.id))
  return tracks === after.tracks ? after : { ...after, tracks }
}

export function rippleLane<T extends { startFrame: number; endFrame: number }>(clips: T[], fromFrame: number, deltaFrame: number, path: string): T[] {
  const staying = clips.filter((clip) => clip.startFrame < fromFrame)
  const shifted = clips.filter((clip) => clip.startFrame >= fromFrame).map((clip) => shiftClip(clip, deltaFrame))
  if (shifted.some((clip) => clip.startFrame < 0)) refuse('ripple_before_zero', path, `${deltaFrame} frames would move a clip before frame 0`)
  if (deltaFrame < 0 && shifted.some((clip) => clip.startFrame < lastEndOf(staying))) refuse('ripple_overlap', path, `${deltaFrame} frames would push a clip onto an earlier one`)
  return [...staying, ...shifted]
}
