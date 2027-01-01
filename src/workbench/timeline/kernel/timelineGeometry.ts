import { backdropRow, pictureRows, soundRows, underRows, type TimelineClip, type TimelineClipType, type TimelineState } from '../timelineTypes'

const compareByStartAndId = (left: { startFrame: number; id: string }, right: { startFrame: number; id: string }): number =>
  left.startFrame - right.startFrame || left.id.localeCompare(right.id)
const compareTransitions = (left: { fromClipId: string; toClipId: string }, right: { fromClipId: string; toClipId: string }): number =>
  left.fromClipId.localeCompare(right.fromClipId) || left.toClipId.localeCompare(right.toClipId)

const inOrder = <T>(items: T[], compare: (left: T, right: T) => number): T[] =>
  items.every((item, index) => index === 0 || compare(items[index - 1], item) <= 0) ? items : [...items].sort(compare)

/** Canonical ordering used by previews, diffs, and persisted edit plans. 本来就排好的部分保持原引用：没动到的轨道不用重画。 */
export function normalizeKernelTimeline<T extends TimelineState>(timeline: T): T {
  return {
    ...timeline,
    tracks: timeline.tracks.map((track) => {
      const clips = inOrder(track.clips, compareByStartAndId)
      return clips === track.clips ? track : { ...track, clips }
    }),
    textClips: inOrder(timeline.textClips, compareByStartAndId),
    ...(timeline.transitions ? { transitions: inOrder(timeline.transitions, compareTransitions) } : {}),
  }
}

export const TIMELINE_MAX_SCALE = 16
/** 只防除以零。能缩到多小由片长和面板宽算（minTimelineScale），这里不是下限。 */
const TIMELINE_SCALE_EPSILON = 0.001
/** 看全片时片子占面板的份额，右边留一点空，看得出片子到头了。 */
const TIMELINE_FIT_SHARE = 0.92

export function clampInteger(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): number {
  const next = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(next)) return min
  return Math.min(max, Math.max(min, Math.floor(next)))
}

export function clampTimelineScale(value: unknown): number {
  const next = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(next)) return 1
  return Math.min(TIMELINE_MAX_SCALE, Math.max(TIMELINE_SCALE_EPSILON, next))
}

/** 「看全片」：这么长的片子，在这么宽的面板里一屏放得下的缩放。片长或面板宽还不知道时是 1。 */
export function fitTimelineScale(durationFrame: number, viewportWidth: number): number {
  return durationFrame > 0 && viewportWidth > 0 ? clampTimelineScale((viewportWidth * TIMELINE_FIT_SHARE) / durationFrame) : 1
}

/** 能缩到多小：整条片都看得见为止；片子不到一分钟时，仍能缩到看得见一分钟，好往后面摆东西。 */
export function minTimelineScale(durationFrame: number, viewportWidth: number, fps: number): number {
  return viewportWidth > 0 ? fitTimelineScale(Math.max(durationFrame, fps * 60), viewportWidth) : TIMELINE_SCALE_EPSILON
}

/** 这一头的素材还能往外拉多少帧。图片想多长就多长。 */
export const sourceLeft = (clip: TimelineClip, edge: 'left' | 'right'): number =>
  clip.type === 'image' ? Infinity : edge === 'left' ? clip.offsetStartFrame : clip.startFrame - clip.offsetStartFrame + clip.frameCount - clip.endFrame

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

/** 末尾有几帧停在最后一格：视频放到素材文件尽头就没有新画面了。成片一直这么做，预览、轨道、裁剪都照它。 */
export function clipHoldFrames(clip: Pick<TimelineClip, 'type' | 'startFrame' | 'endFrame' | 'frameCount' | 'offsetStartFrame'>): number {
  return clip.type === 'video' ? Math.max(0, clipVisibleFrames(clip) - Math.max(1, clip.frameCount - clip.offsetStartFrame)) : 0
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

/** 「加到末尾」是第几帧：画面接在主行最后一段后面，叠在上面的不算；声音接在最后一段声音后面。 */
export const appendFrame = (timeline: Pick<TimelineState, 'tracks'>, type: TimelineClipType): number =>
  lastEndOf((type === 'audio' ? soundRows(timeline) : [pictureRows(timeline)[0], backdropRow(timeline)]).flatMap((track) => track?.clips ?? []))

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

/** 标尺每一档：写时间的大格、不写字的小格，单位秒。 */
const RULER_STEPS = [[0.5, 0.1], [1, 0.5], [2, 1], [5, 1], [10, 2], [30, 10], [60, 10], [120, 30], [300, 60], [600, 120], [1800, 600]] as const
/** 大格至少这么宽，写得下 `10:05.50` 还留得出空。 */
const RULER_LABEL_WIDTH = 84

/** 这个缩放下标尺用哪一档：写得下时间的最细一档。单位帧，不取整（25 帧的半秒是 12.5 帧）。 */
export function timelineRulerStep(fps: number, scale: number): { major: number; minor: number } {
  const pixelsPerSecond = fps * clampTimelineScale(scale)
  const [major, minor] = RULER_STEPS.find(([seconds]) => seconds * pixelsPerSecond >= RULER_LABEL_WIDTH) ?? RULER_STEPS[RULER_STEPS.length - 1]
  return { major: major * fps, minor: minor * fps }
}

export function resolveTimelineRulerEndFrame(params: {
  durationFrame: number
  fps: number
}): number {
  const fps = Math.max(1, params.fps)
  return Math.max(fps * 10, params.durationFrame)
}

export const spansFrame = (clip: Span, frame: number): boolean => clip.startFrame < frame && frame < clip.endFrame

/** 播放头压着的那一段：选中的优先，其次画面，最后声音。正好在片头片尾上不算。 */
export function clipUnderFrame(timeline: Pick<TimelineState, 'tracks'>, frame: number, preferredId?: string): string | null {
  const rows = [...pictureRows(timeline), ...underRows(timeline), backdropRow(timeline), ...soundRows(timeline)]
  const under = rows.flatMap((track) => track?.clips.filter((clip) => spansFrame(clip, frame)) ?? [])
  return (under.find(({ id }) => id === preferredId) ?? under[0])?.id ?? null
}

/** 主片段：最后点中的那个镜头 / 声音（字幕不算）。 */
export function primaryClipIdOf(selectedIds: readonly string[], tracks: ReadonlyArray<{ clips: ReadonlyArray<{ id: string }> }>): string {
  return [...selectedIds].reverse().find((id) => tracks.some((track) => track.clips.some((clip) => clip.id === id))) ?? ''
}
