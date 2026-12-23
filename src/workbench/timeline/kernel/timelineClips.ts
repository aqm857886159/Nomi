import { refusalText, type RefusalCode, type RefusalFacts } from '../../../../electron/shared/timeline/timelineOperations'
import { resolveClipAudio } from '../clipAudio'
import type { TimelineClip, TimelineState, TimelineTextClip, TimelineTrack } from '../timelineTypes'
import { isFrame, isInteger, type TimelineDiagnostic } from './timelineInspect'

// 操作规则共用的几步：找到那一段，找不到就拒绝并说清有哪些；换掉一段；改它露出来的范围。

export class TimelineRefusal extends Error {
  readonly diagnostic: TimelineDiagnostic
  constructor(code: string, path: string, message: string) {
    super(message)
    this.diagnostic = { code, severity: 'error', path, message }
  }
}
/** 只说事实和数字；下一步在操作表里，那里没有的码这里写不出来。 */
export function refuse<C extends RefusalCode>(code: C, path: string, fact: string, ...facts: RefusalFacts<C>): never { throw new TimelineRefusal(code, path, refusalText(code, fact, ...facts)) }

export type LocatedClip = { track: TimelineTrack; index: number; clip: TimelineClip }

export function findClip(timeline: TimelineState, clipId: string): LocatedClip | null {
  for (const track of timeline.tracks) {
    const index = track.clips.findIndex((clip) => clip.id === clipId)
    if (index >= 0) return { track, index, clip: track.clips[index] }
  }
  return null
}
export const requireClip = (timeline: TimelineState, clipId: string, path = 'operation.clipId'): LocatedClip =>
  findClip(timeline, clipId) ?? refuse('clip_not_found', path, `Clip not found: ${clipId}. ${listed(timeline.tracks.flatMap((track) => track.clips))}`)
export const listed = (clips: readonly { id: string }[]): string => clips.length === 0 ? 'There is none on the timeline'
  : `The timeline has ${clips.slice(0, 20).map((clip) => clip.id).join(', ')}${clips.length > 20 ? ` and ${clips.length - 20} more` : ''}`
export const requireTrack = (timeline: TimelineState, trackId: string, path: string): TimelineTrack =>
  timeline.tracks.find((track) => track.id === trackId) ?? refuse('track_not_found', path, `Track not found: ${trackId}`)
export function requireFrame(value: number, path: string): void {
  if (!isFrame(value)) refuse('operation_frame_invalid', path, `${value} is not a frame number`)
}
export function requireDelta(value: number): void {
  if (!isInteger(value)) refuse('operation_delta_invalid', 'operation.deltaFrame', `deltaFrame ${value} is not a whole number`)
}

export const withTrackClips = (timeline: TimelineState, trackId: string, clips: TimelineClip[]): TimelineState =>
  ({ ...timeline, tracks: timeline.tracks.map((track) => track.id === trackId ? { ...track, clips } : track) })
export const withClip = (timeline: TimelineState, { track, index }: LocatedClip, clip: TimelineClip): TimelineState =>
  withTrackClips(timeline, track.id, track.clips.map((item, at) => at === index ? clip : item))
export const withTextClip = (timeline: TimelineState, id: string, patch: Partial<TimelineTextClip>): TimelineState =>
  ({ ...timeline, textClips: timeline.textClips.map((clip) => clip.id === id ? { ...clip, ...patch } : clip) })

export const shiftClip = <T extends { startFrame: number; endFrame: number }>(clip: T, delta: number): T =>
  delta === 0 ? clip : { ...clip, startFrame: clip.startFrame + delta, endFrame: clip.endFrame + delta }
export const allClipIds = (timeline: TimelineState) => new Set([...timeline.tracks.flatMap((track) => track.clips), ...timeline.textClips].map((clip) => clip.id))
export function freeId(taken: ReadonlySet<string>, base: string): string {
  if (!taken.has(base)) return base
  let copy = 2
  while (taken.has(`${base}-${copy}`)) copy += 1
  return `${base}-${copy}`
}

/** 没有要去掉的就还是原来那一份。 */
export const without = <T>(items: T[], drop: (item: T, index: number) => boolean): T[] => items.some(drop) ? items.filter((item, index) => !drop(item, index)) : items

/** 改一段露出来的范围。素材总长不变，藏起来的头尾跟着记账；淡入淡出收进新长度里。 */
export function withVisibleRange(clip: TimelineClip, startFrame: number, endFrame: number): TimelineClip {
  const range = { startFrame, endFrame, ...(clip.audio ? { audio: resolveClipAudio(clip.audio, endFrame - startFrame) } : {}) }
  return clip.type === 'image' ? { ...clip, ...range, frameCount: endFrame - startFrame } : {
    ...clip,
    ...range,
    offsetStartFrame: Math.max(0, clip.offsetStartFrame + startFrame - clip.startFrame),
    offsetEndFrame: Math.max(0, clip.offsetEndFrame + clip.endFrame - endFrame),
  }
}
