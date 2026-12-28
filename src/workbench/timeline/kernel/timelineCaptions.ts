import { resolveCaptionLook, textLayoutPatchSchema, type TextLayoutPatch } from '../../../../electron/shared/agentCapabilities/timelineVisuals'
import { viewedAspect } from '../composition'
import { resolveOverlayTransform } from '../textLayout'
import type { TimelineState, TimelineTextClip } from '../timelineTypes'
import { layerOf, refuse, withTextClip, type Kept, type KeptTimeline } from './timelineClips'
import { shotsOf, shotUnder } from './timelineFollow'
import { byStart, lastEndOf, nearestLegalStart, withClipStartFrame } from './timelineGeometry'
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

/** 它那一镜在第几层（主行和没有镜头的是 0，上面 1、2，下面 -1、-2）。同一层的字幕互相让，不同层的各走各的。 */
function captionLayer(timeline: Pick<TimelineState, 'tracks'>): (caption: TimelineTextClip) => number {
  const state = timeline as TimelineState, shots = shotsOf(state)
  const layers = new Map(state.tracks.flatMap((track) => track.type === 'audio' ? [] : track.clips.map((clip) => [clip.id, layerOf(state, track.id) ?? 0] as const)))
  return (caption) => layers.get(shotUnder(shots, caption)?.id ?? '') ?? 0
}
/** 别的字幕，按和这一条在不在同一层分开。 */
function captionsAround(timeline: KeptTimeline, caption: TimelineTextClip): { beside: Kept<TimelineTextClip>[]; apart: Kept<TimelineTextClip>[] } {
  const layer = captionLayer(timeline), own = layer(caption), others = timeline.textClips.filter((item) => item.id !== caption.id)
  return { beside: others.filter((item) => layer(item) === own), apart: others.filter((item) => layer(item) !== own) }
}

type CaptionRows = { count: number; rowOf: (id: string) => number }
const rowsKnown = new WeakMap<readonly TimelineTextClip[], { tracks: TimelineState['tracks']; rows: CaptionRows }>()
/** 字幕行要画几层，哪条在第几层（0 在最下面）。同一刻叠着才多一层：主行那一镜的先占下层，离主行越远越往上。时间轴、大画面、成片和去剪映都照它。 */
export function captionRows({ tracks, textClips }: Pick<TimelineState, 'tracks' | 'textClips'>): CaptionRows {
  const known = rowsKnown.get(textClips)
  if (known?.tracks === tracks) return known.rows
  const sorted = [...textClips].sort(byStart), lanes: TimelineTextClip[][] = [], placed = new Map<string, number>()
  if (sorted.every((clip, index) => index === 0 || sorted[index - 1].endFrame <= clip.startFrame)) lanes.push(sorted)
  else {
    const layer = captionLayer({ tracks })
    for (const { clip } of sorted.map((clip) => ({ clip, out: Math.abs(layer(clip)) })).sort((left, right) => left.out - right.out)) {
      const free = lanes.findIndex((lane) => lane.every((other) => other.endFrame <= clip.startFrame || clip.endFrame <= other.startFrame))
      const at = free < 0 ? lanes.push([]) - 1 : free
      lanes[at].push(clip)
      placed.set(clip.id, at)
    }
  }
  const rows: CaptionRows = { count: textClips.length > 0 ? lanes.length : 0, rowOf: (id) => placed.get(id) ?? 0 }
  rowsKnown.set(textClips, { tracks, rows })
  return rows
}

/** 字幕改时间：长短不变或新旧不挨着 = 整条挪走（按次序插入，与镜头和配音走同一条路）；其余 = 改长短，碰到同一层相邻的字幕停住。 */
export function retimeText(timeline: KeptTimeline, clip: Kept<TimelineTextClip>, startFrame: number, endFrame: number): KeptTimeline {
  const duration = endFrame - startFrame, { beside, apart } = captionsAround(timeline, clip)
  if (duration === clip.endFrame - clip.startFrame || endFrame <= clip.startFrame || startFrame >= clip.endFrame) return { ...timeline, textClips: [...apart, ...insertInOrder(beside, clip, startFrame, duration).clips] }
  const previousEnd = lastEndOf(beside.filter((item) => item.startFrame < clip.startFrame))
  const nextStart = beside.reduce((start, item) => item.startFrame >= clip.startFrame ? Math.min(start, item.startFrame) : start, Number.MAX_SAFE_INTEGER)
  return withTextClip(timeline, clip.id, { startFrame: Math.max(startFrame, Math.min(clip.startFrame, previousEnd)), endFrame: Math.min(endFrame, Math.max(clip.endFrame, nextStart)) })
}

export function requireTextRange(startFrame: number, endFrame: number): void {
  if (!isFrame(startFrame) || !isInteger(endFrame) || endFrame <= startFrame) refuse('text_time_invalid', 'operation', `Text cannot run from ${startFrame} to ${endFrame}`)
}

/** 放到想放的地方；同一层那儿已经有一条，就滑到最近的空位。 */
export function atFreeSpan(timeline: KeptTimeline, caption: Kept<TimelineTextClip>): Kept<TimelineTextClip> {
  const startIn = (others: readonly TimelineTextClip[]) => nearestLegalStart(others, caption.endFrame - caption.startFrame, caption.startFrame)
  if (startIn(timeline.textClips) === caption.startFrame) return caption
  return withClipStartFrame(caption, startIn(captionsAround(timeline, caption).beside))
}
