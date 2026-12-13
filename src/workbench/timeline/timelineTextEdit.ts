import i18n from '../../i18n'
import type { TimelineState, TimelineTextClip, TimelineTextStyle } from '../../../electron/shared/timeline/timelineTypes'
import { DEFAULT_TEXT_CLIP_SECONDS } from '../../../electron/shared/timeline/textLayout'
import { nearestLegalStart } from '../../../electron/shared/timeline/timelinePlacement'

function clampInteger(value: number, min: number): number {
  const next = Math.floor(Number(value))
  return Number.isFinite(next) ? Math.max(min, next) : min
}

// 文字 clip id 必须全局唯一且与「已落盘的旧 clip」不冲突。早先用每次加载归零的自增序列，
// 反序列化出的旧 clip 仍带上一会话 text-1/2…，新建时序列从 0 重数 → text-1 撞旧 clip：
// updateTextClipText 的 map 同时命中两条、React key 重复 → 改一条把另一条也改了。
// 改用 crypto.randomUUID（仓库既有 id 范式），无论持久化都不撞，根除整类。
function createTextClipId(): string {
  return `text-${crypto.randomUUID()}`
}

function sortTextClips(clips: TimelineTextClip[]): TimelineTextClip[] {
  return [...clips].sort((left, right) => left.startFrame - right.startFrame || left.id.localeCompare(right.id))
}

/** 在 playhead 处新增一条字幕/标题卡（默认 3s）。返回新 timeline + 新 clip id。 */
export function addTextClip(
  timeline: TimelineState,
  style: TimelineTextStyle,
  startFrame: number,
): { timeline: TimelineState; id: string } {
  const id = createTextClipId()
  const start = clampInteger(startFrame, 0)
  const duration = Math.max(1, Math.round(DEFAULT_TEXT_CLIP_SECONDS * timeline.fps))
  const placedStart = nearestLegalStart(timeline.textClips, duration, start)
  const clip: TimelineTextClip = {
    id,
    text: defaultTextForStyle(style),
    style,
    startFrame: placedStart,
    endFrame: placedStart + duration,
  }
  return {
    timeline: { ...timeline, textClips: sortTextClips([...timeline.textClips, clip]) },
    id,
  }
}

/** 移动文字 clip 起点（保持时长），夹到 ≥0。 */
export function moveTextClip(timeline: TimelineState, id: string, startFrame: number): TimelineState {
  let changed = false
  const textClips = timeline.textClips.map((clip) => {
    if (clip.id !== id) return clip
    const duration = clip.endFrame - clip.startFrame
    const others = timeline.textClips.filter((current) => current.id !== id)
    const nextStart = nearestLegalStart(others, duration, clampInteger(startFrame, 0))
    if (nextStart === clip.startFrame) return clip
    changed = true
    return { ...clip, startFrame: nextStart, endFrame: nextStart + duration }
  })
  return changed ? { ...timeline, textClips: sortTextClips(textClips) } : timeline
}

/** 调整文字 clip 某一边（裁时长），保证至少 1 帧。 */
export function resizeTextClip(
  timeline: TimelineState,
  id: string,
  edge: 'left' | 'right',
  frame: number,
): TimelineState {
  let changed = false
  const textClips = timeline.textClips.map((clip) => {
    if (clip.id !== id) return clip
    if (edge === 'left') {
      const nextStart = Math.min(clampInteger(frame, 0), clip.endFrame - 1)
      if (nextStart === clip.startFrame) return clip
      changed = true
      return { ...clip, startFrame: nextStart }
    }
    const nextEnd = Math.max(clampInteger(frame, 0), clip.startFrame + 1)
    if (nextEnd === clip.endFrame) return clip
    changed = true
    return { ...clip, endFrame: nextEnd }
  })
  return changed ? { ...timeline, textClips: sortTextClips(textClips) } : timeline
}

function defaultTextForStyle(style: TimelineTextStyle): string {
  return i18n.t(style === 'title' ? 'timelineEditor.defaultTitleText' : 'timelineEditor.defaultSubtitleText')
}
