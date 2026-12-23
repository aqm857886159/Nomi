import type { TimelineClip, TimelineClipType, TimelineState } from '../timelineTypes'

export const TIMELINE_MIN_SCALE = 0.35
export const TIMELINE_MAX_SCALE = 16

export function clampInteger(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): number {
  const next = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(next)) return min
  return Math.min(max, Math.max(min, Math.floor(next)))
}

export function clampTimelineScale(value: unknown): number {
  const next = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(next)) return 1
  return Math.min(TIMELINE_MAX_SCALE, Math.max(TIMELINE_MIN_SCALE, next))
}

export function frameToPixel(frame: number, scale: number): number {
  return clampInteger(frame, 0) * clampTimelineScale(scale)
}

export function pixelToFrame(pixel: number, scale: number): number {
  return clampInteger(pixel / clampTimelineScale(scale), 0)
}

/**
 * clip 在时间轴上的可见帧数（渲染宽度/切点范围的唯一依据）。
 * 视频/音频裁剪只改 offset 与 endFrame、frameCount 恒为源总长——
 * 布局读 frameCount 会让裁剪在 UI 上"纹丝不动"、且视觉跨度≠真实跨度（曾致按视觉位置的分割静默 no-op）。
 */
export function clipVisibleFrames(clip: Pick<TimelineClip, 'startFrame' | 'endFrame'>): number {
  return Math.max(0, clampInteger(clip.endFrame, 0) - clampInteger(clip.startFrame, 0))
}

export function clientXToFrame(clientX: number, trackLeft: number, scale: number): number {
  return pixelToFrame(clientX - trackLeft, scale)
}

/** 保持长度，把片段起点放到这一帧。 */
export function withClipStartFrame<T extends { startFrame: number; endFrame: number }>(clip: T, startFrame: number): T {
  const start = clampInteger(startFrame, 0)
  return { ...clip, startFrame: start, endFrame: start + Math.max(1, clip.endFrame - clip.startFrame) }
}

export type Span = { startFrame: number; endFrame: number }
export const byStart = (left: Readonly<Span>, right: Readonly<Span>) => left.startFrame - right.startFrame
/** 整段挪到这一帧，长短不变；到 0 为止。没挪就还是原来那个对象。 */
export const moveTo = <T extends Span>(clip: T, startFrame: number): T =>
  startFrame === clip.startFrame ? clip : withClipStartFrame(clip, startFrame)
export const lastEndOf = (clips: readonly { endFrame: number }[]) => clips.reduce((end, clip) => Math.max(end, clip.endFrame), 0)

/** 「加到末尾」是第几帧：画面接在最后一个画面后面，图片和视频算同一层；声音接在最后一段声音后面。 */
export const appendFrame = ({ tracks }: Pick<TimelineState, 'tracks'>, type: TimelineClipType): number =>
  lastEndOf(tracks.flatMap((track) => (track.type === 'audio') === (type === 'audio') ? track.clips : []))

/** 互相叠着的几段合成一整段（老项目里有）；挨着不算叠着。插入和换次序都按整段算，不会插进一叠中间。 */
export function blocksOf(clips: readonly Readonly<Span>[]): Span[] {
  const blocks: Span[] = []
  for (const { startFrame, endFrame } of [...clips].sort(byStart)) {
    const last = blocks[blocks.length - 1]
    if (last && startFrame < last.endFrame) last.endFrame = Math.max(last.endFrame, endFrame)
    else blocks.push({ startFrame, endFrame })
  }
  return blocks
}

/**
 * 把一段插进来时插在哪一帧：落在某个片段上 = 离落点近的那条边（插在它前面或后面）；落在空白 = 落点所在帧。
 * 插入指示画在这一帧，内核也按它插：预览和落点是同一个函数，不会各算一份。
 */
export function insertionFrame(clips: readonly Readonly<Span>[], dropFrame: number): number {
  const frame = Math.max(0, Math.round(dropFrame))
  const over = blocksOf(clips).find((block) => frame > block.startFrame && frame < block.endFrame)
  if (!over) return frame
  return frame - over.startFrame <= over.endFrame - frame ? over.startFrame : over.endFrame
}

/** 离想放的地方最近、又放得下这么长的开头。一样近就取靠前的。 */
export function nearestLegalStart(others: readonly Readonly<Span>[], length: number, desiredStart: number): number {
  const desired = clampInteger(desiredStart, 0)
  const duration = clampInteger(length, 1)
  const blocks = blocksOf(others)
  return [0, ...blocks.map((block) => block.endFrame)].reduce((best, low, index) => {
    const high = (blocks[index]?.startFrame ?? Infinity) - duration
    const start = Math.min(high, Math.max(low, desired))
    return high >= low && Math.abs(start - desired) < Math.abs(best - desired) ? start : best
  }, Infinity)
}

function formatRulerLabel(frame: number, fps: number): string {
  const totalSeconds = Math.floor(frame / fps)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function resolveTimelineRulerStep(fps: number, scale: number): number {
  const pixelsPerSecond = frameToPixel(fps, scale)
  if (pixelsPerSecond < 36) return fps * 10
  if (pixelsPerSecond < 72) return fps * 5
  if (pixelsPerSecond < 132) return fps * 2
  return fps
}

export function resolveTimelineRulerEndFrame(params: {
  durationFrame: number
  playheadFrame: number
  fps: number
}): number {
  const fps = Math.max(1, params.fps)
  return Math.max(fps * 10, params.durationFrame, params.playheadFrame)
}

export function buildTimelineRulerTicks(endFrame: number, fps: number, scale: number): Array<{ frame: number; label: string }> {
  const maxFrame = Math.max(0, endFrame)
  const step = resolveTimelineRulerStep(fps, scale)
  const ticks: Array<{ frame: number; label: string }> = []
  for (let frame = 0; frame <= maxFrame && ticks.length < 360; frame += step) {
    ticks.push({ frame, label: formatRulerLabel(frame, fps) })
  }
  return ticks
}

export const spansFrame = (clip: Span, frame: number): boolean => clip.startFrame < frame && frame < clip.endFrame

/** 播放头压着的那一段：选中的优先，其次画面，最后声音。正好在片头片尾上不算。 */
export function clipUnderFrame(tracks: ReadonlyArray<{ type: string; clips: ReadonlyArray<Span & { id: string }> }>, frame: number, preferredId?: string): string | null {
  const under = tracks.flatMap((track) => track.clips.filter((clip) => spansFrame(clip, frame)).map((clip) => ({ id: clip.id, rank: clip.id === preferredId ? 0 : track.type === 'visual' ? 1 : 2 })))
  return under.sort((left, right) => left.rank - right.rank)[0]?.id ?? null
}

/** 主片段：最后点中的那个镜头 / 声音（字幕不算）。 */
export function primaryClipIdOf(selectedIds: readonly string[], tracks: ReadonlyArray<{ clips: ReadonlyArray<{ id: string }> }>): string {
  return [...selectedIds].reverse().find((id) => tracks.some((track) => track.clips.some((clip) => clip.id === id))) ?? ''
}
