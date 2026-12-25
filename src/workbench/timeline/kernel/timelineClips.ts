import { refusalText, type RefusalCode, type RefusalFacts } from '../../../../electron/shared/timeline/timelineOperations'
import { resolveClipAudio } from '../clipAudio'
import { trackAccepts, type TimelineClip, type TimelineState, type TimelineTextClip, type TimelineTrack, type TimelineTransition } from '../timelineTypes'
import type { ShotsChanged } from './timelineFollow'
import { nearestLegalStart, withClipStartFrame } from './timelineGeometry'
import { freeId, isFrame, isInteger, type TimelineDiagnostic } from './timelineInspect'

// 操作规则共用的几步：找到那一段，找不到就拒绝并说清有哪些；换掉一段；改它露出来的范围。

/**
 * 规则手里的每样东西都带着「文件里的原样」这一格。在原来的对象上改，它自然跟着；照字段另拼一个，编译不过。
 * 真是新来的东西，只从 bringIn 进来。
 */
export type Kept<T> = T & { unseen: Record<string, unknown> | undefined }
type TrackOf<C> = Omit<TimelineTrack, 'clips'> & { clips: C[] }
export type KeptTimeline = Omit<TimelineState, 'tracks' | 'textClips' | 'transitions' | 'unseen'> & {
  tracks: TrackOf<Kept<TimelineClip>>[]
  textClips: Kept<TimelineTextClip>[]
  transitions?: Kept<TimelineTransition>[]
  unseen: TimelineState['unseen']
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

/**
 * 音频放在目标起点不改：先试原轨/指定轨，再试其余空闲音轨，都占着就新开一条音轨。
 * place 与 paste 共用这一份规则，避免粘贴把配音滑离镜头或盖住 BGM。
 */
export function placeAudioClip(
  timeline: KeptTimeline,
  clip: Kept<TimelineClip>,
  startFrame: number,
  preferredTrackId?: string,
  path = 'operation.clips',
): KeptTimeline {
  const duration = clip.endFrame - clip.startFrame
  const added = withClipStartFrame(clip, startFrame)
  const audioTracks = timeline.tracks.filter((track) => track.type === 'audio' && trackAccepts(track, 'audio'))
  const preferred = preferredTrackId ? audioTracks.find((track) => track.id === preferredTrackId) : undefined
  const fallback = preferred ?? audioTracks[0]
  if (!fallback) refuse('track_not_found', path, 'No track takes audio clips')
  const candidates = [fallback, ...audioTracks.filter((track) => track.id !== fallback.id)]
  const free = candidates.find((track) => nearestLegalStart(track.clips, duration, startFrame) === startFrame)
  if (free) return withTrackClips(timeline, free.id, [...free.clips, added])
  const id = freeId(new Set([...timeline.tracks.map((item) => item.id), ...(timeline.unseen ?? [])]), 'audioTrack')
  return { ...timeline, tracks: [...timeline.tracks, { id, type: 'audio', label: fallback.label, clips: [added] }] }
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
  return clip.type === 'image' ? { ...clip, ...range, frameCount: endFrame - startFrame } : {
    ...clip,
    ...range,
    offsetStartFrame: Math.max(0, clip.offsetStartFrame + startFrame - clip.startFrame),
    offsetEndFrame: Math.max(0, clip.offsetEndFrame + clip.endFrame - endFrame),
  }
}
