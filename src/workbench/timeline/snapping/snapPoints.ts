import type { TimelineState } from '../timelineTypes'
import type { SnapPoint } from './snapTypes'
import i18n from '../../../i18n'

export type BuildSnapPointsOptions = {
  /** 拖动文字时，也吸附到其他字幕和标题的两头。 */
  includeText?: boolean
  /** 拖动中的 clip 自身（及成组成员）不作为吸附目标。 */
  excludeClipIds?: ReadonlySet<string>
  /** 播放头此刻在哪一帧，给了才当吸附目标（拖播放头自己时不给）。时间轴里存的那个是上次落盘的位置，不能用。 */
  playheadFrame?: number
}

/**
 * 收集"稀疏强目标"吸附点：起点(0) · playhead · 各 clip 头/尾。
 *
 * 真实用户评审反馈：整秒(每秒一个)吸附点太密 → 拖动像走搓衣板、咔哒连抖、想留缝放不准。
 * 故 **整秒默认不收集**（如需"对齐到秒"可作为 zoom-in 高级选项单独再加，不进默认集）。
 * 稀疏目标 + 交互层"按原始距离逐帧判定"天然实现"靠近即吸、拖远即脱离"，无需快捷键。
 */
export function buildSnapPoints(timeline: Pick<TimelineState, 'tracks'> & Partial<Pick<TimelineState, 'textClips'>>, options: BuildSnapPointsOptions = {}): SnapPoint[] {
  const exclude = options.excludeClipIds ?? new Set<string>()
  const points: SnapPoint[] = [{ frame: 0, type: 'origin' }]
  if (options.playheadFrame !== undefined) points.push({ frame: options.playheadFrame, type: 'playhead' })

  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      if (exclude.has(clip.id)) continue
      const from = { clipId: clip.id, clipName: clip.label || clip.text }
      points.push({ frame: clip.startFrame, type: 'clipStart', ...from }, { frame: clip.endFrame, type: 'clipEnd', ...from })
    }
  }

  if (options.includeText) {
    for (const clip of timeline.textClips ?? []) {
      if (exclude.has(clip.id)) continue
      const from = { clipId: clip.id, clipName: clip.text }
      points.push({ frame: clip.startFrame, type: 'clipStart', ...from }, { frame: clip.endFrame, type: 'clipEnd', ...from })
    }
  }
  return points
}

const LABEL_KEYS = {
  origin: 'timelineEditor.snap.start',
  playhead: 'timelineEditor.snap.playhead',
  clipStart: 'timelineEditor.snap.clipStart',
  clipEnd: 'timelineEditor.snap.clipEnd',
} as const

/** 吸附线旁边那几个字。 */
export const snapLabel = ({ type, clipName }: SnapPoint): string =>
  i18n.t(LABEL_KEYS[type], { clip: clipName || i18n.t('timelineEditor.snap.clip') })
