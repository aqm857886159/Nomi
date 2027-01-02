import { clipSource } from '../clipSource'
import { shotsOf, shotUnder, type Item } from '../kernel/timelineFollow'
import type { Span } from '../kernel/timelineGeometry'
import { timelineSeconds } from '../timelineTimecode'
import type { TimelineClip, TimelineState, TimelineTextClip } from '../timelineTypes'
import type { PreviewAspectRatio } from '../../workbenchTypes'
import { isDefaultFraming, resolveClipFraming } from '../clipFraming'
import { isFramableClip } from '../framingTarget'
import { DEFAULT_TEXT_POSITION, resolveOverlayTransform } from '../textLayout'
import { DEFAULT_TEXT_FONT_ID, normalizeTextFontId } from '../textFonts'
import { isDefaultClipAudio, resolveClipAudio } from '../clipAudio'

export type ShotName = (sourceNodeId: string) => string | undefined

/** 投影在分页前完成。缺帧率时不调用有默认帧率的显示函数。 */
export function readingTime(fps: number) {
  const seconds = (frame: number) => Number.isFinite(fps) && fps > 0 && Number.isFinite(frame / fps)
    ? timelineSeconds(frame, fps) : undefined
  const range = ({ startFrame, endFrame }: Span) => {
    const start = seconds(startFrame)
    const end = seconds(endFrame)
    return start && end ? `${start}–${end} s` : undefined
  }
  const duration = (frames: number) => {
    const value = seconds(frames)
    return value ? { durationSeconds: Number(value) } : {}
  }
  const length = (frames: number) => {
    const value = seconds(frames)
    return value ? `${value} s` : 'unknown duration'
  }
  return { seconds, range, duration, length }
}

export function timelineReading(timeline: TimelineState, name: ShotName) {
  const clock = readingTime(timeline.fps)
  const shots = timeline.textClips.length ? shotsOf(timeline) : undefined
  return (item: Item) => {
    // 跟随编辑只看字幕首帧，给人报镜号还要确认整句都在这一镜里。
    const picture = 'type' in item ? item : shots && shotUnder(shots, item)
    const source = picture && clipSource(picture)
    const shot = picture && source?.kind === 'canvas-node' && picture.type !== 'audio' && picture.startFrame <= item.startFrame && picture.endFrame >= item.endFrame
      && ('type' in item || !item.clipId || item.clipId === picture.id)
      && (!item.sourceNodeId || item.sourceNodeId === source.nodeId)
      ? name(source.nodeId) : undefined
    const time = clock.range(item)
    return { ...(time ? { time } : {}), ...(shot ? { shot } : {}) }
  }
}

export function compactClip(clip: TimelineClip, aspect: PreviewAspectRatio, layer: number | undefined, label: string): Record<string, unknown> {
  const durationFrames = clip.endFrame - clip.startFrame
  const framing = isFramableClip(clip) ? resolveClipFraming(clip, aspect) : undefined
  const audio = clip.audio ? resolveClipAudio(clip.audio, durationFrames) : undefined
  return {
    id: clip.id,
    type: clip.type,
    sourceNodeId: clip.sourceNodeId,
    label,
    startFrame: clip.startFrame,
    endFrame: clip.endFrame,
    durationFrames,
    ...(clip.type === 'image'
      ? { sourceWindow: null }
      : { sourceWindow: { startFrame: clip.offsetStartFrame, endFrame: clip.frameCount - clip.offsetEndFrame } }),
    ...(clip.text ? { text: clip.text } : {}),
    ...(layer ? { layer } : {}),
    ...(framing && !isDefaultFraming(framing) ? { framing } : {}),
    ...(audio && !isDefaultClipAudio(audio) ? { audio } : {}),
    sourceAvailable: Boolean(clip.url),
  }
}

export function compactTextClip(clip: TimelineTextClip, portrait: boolean): Record<string, unknown> {
  const { position, scale } = resolveOverlayTransform(clip, portrait)
  const defaultPosition = DEFAULT_TEXT_POSITION[clip.style]
  const fontFamily = normalizeTextFontId(clip.fontFamily) ?? DEFAULT_TEXT_FONT_ID
  return {
    id: clip.id,
    sourceNodeId: clip.sourceNodeId,
    text: clip.text,
    style: clip.style,
    ...(clip.look ? { look: clip.look } : {}),
    ...(position.x !== defaultPosition.x || position.y !== defaultPosition.y ? { position: { ...position } } : {}),
    ...(scale !== 1 ? { scale } : {}),
    ...(fontFamily !== DEFAULT_TEXT_FONT_ID ? { fontFamily } : {}),
    startFrame: clip.startFrame,
    endFrame: clip.endFrame,
  }
}
