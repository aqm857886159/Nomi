import type { TimelineState } from '../timelineTypes'
import { findClip, refuse, shiftClip } from './timelineClips'
import { shotsOf, shotUnder, uncovered } from './timelineFollow'
import { lastEndOf, type Span } from './timelineGeometry'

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

export function rippleLane<T extends { startFrame: number; endFrame: number }>(clips: T[], fromFrame: number, deltaFrame: number, path: string): T[] {
  const staying = clips.filter((clip) => clip.startFrame < fromFrame)
  const shifted = clips.filter((clip) => clip.startFrame >= fromFrame).map((clip) => shiftClip(clip, deltaFrame))
  if (shifted.some((clip) => clip.startFrame < 0)) refuse('ripple_before_zero', path, `${deltaFrame} frames would move a clip before frame 0`)
  if (deltaFrame < 0 && shifted.some((clip) => clip.startFrame < lastEndOf(staying))) refuse('ripple_overlap', path, `${deltaFrame} frames would push a clip onto an earlier one`)
  return [...staying, ...shifted]
}
