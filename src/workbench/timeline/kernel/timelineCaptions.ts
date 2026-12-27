import { resolveCaptionLook, textLayoutPatchSchema, type TextLayoutPatch } from '../../../../electron/shared/agentCapabilities/timelineVisuals'
import { viewedAspect } from '../composition'
import { resolveOverlayTransform } from '../textLayout'
import type { TimelineTextClip } from '../timelineTypes'
import { refuse, withTextClip, type Kept, type KeptTimeline } from './timelineClips'
import { lastEndOf, nearestLegalStart, type Span } from './timelineGeometry'
import { isFrame, isInteger } from './timelineInspect'
import { insertInOrder } from './timelineOrder'
import { isPortrait } from './timelineReading'

// 字幕和标题怎么摆、占哪几帧。只由 timelineOperationRules.ts 的规则来调。

/** 只留写了值的那几格。 */
export const written = <T extends object>(patch: T): Partial<T> => Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as Partial<T>

export function applyTextLayout(timeline: KeptTimeline, patchFor: (clip: TimelineTextClip) => TextLayoutPatch | undefined): KeptTimeline {
  const portrait = isPortrait(viewedAspect(timeline))
  const textClips = timeline.textClips.map(clip => {
    const patch = patchFor(clip)
    if (!patch) return clip
    const { position, scale, fontFamily, look } = patch
    const parsed = textLayoutPatchSchema.safeParse({ position, scale, fontFamily, look })
    if (!parsed.success) return refuse('text_layout_invalid', 'operation', parsed.error.issues[0].message)
    const next = { ...clip, ...written({ scale, fontFamily }) }
    if (look) next.look = resolveCaptionLook(clip.look, look)
    return position ? { ...next, position: { ...resolveOverlayTransform(next, portrait).position, ...written(position) } } : next
  })
  return { ...timeline, textClips }
}

/** 字幕改时间：长短不变或新旧不挨着 = 整条挪走（按次序插入，与镜头和配音走同一条路）；其余 = 改长短，碰到相邻字幕停住。 */
export function retimeText(timeline: KeptTimeline, clip: Kept<TimelineTextClip>, startFrame: number, endFrame: number): KeptTimeline {
  const duration = endFrame - startFrame
  if (duration === clip.endFrame - clip.startFrame || endFrame <= clip.startFrame || startFrame >= clip.endFrame) return { ...timeline, textClips: insertInOrder(timeline.textClips, clip, startFrame, duration).clips }
  const others = timeline.textClips.filter((item) => item.id !== clip.id)
  const previousEnd = lastEndOf(others.filter((item) => item.startFrame < clip.startFrame))
  const nextStart = others.reduce((start, item) => item.startFrame >= clip.startFrame ? Math.min(start, item.startFrame) : start, Number.MAX_SAFE_INTEGER)
  return withTextClip(timeline, clip.id, { startFrame: Math.max(startFrame, Math.min(clip.startFrame, previousEnd)), endFrame: Math.min(endFrame, Math.max(clip.endFrame, nextStart)) })
}

export function requireTextRange(startFrame: number, endFrame: number): void {
  if (!isFrame(startFrame) || !isInteger(endFrame) || endFrame <= startFrame) refuse('text_time_invalid', 'operation', `Text cannot run from ${startFrame} to ${endFrame}`)
}

/** 字幕想放的地方被占着，就滑到最近的空位。 */
export function freeTextSpan(others: readonly TimelineTextClip[], startFrame: number, endFrame: number): Span {
  const start = nearestLegalStart(others, endFrame - startFrame, startFrame)
  return { startFrame: start, endFrame: start + endFrame - startFrame }
}
