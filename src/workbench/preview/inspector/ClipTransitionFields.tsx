import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconTransitionLeft, IconTransitionRight } from '@tabler/icons-react'
import { WorkbenchButton } from '../../../design'
import { resolveTimelineTransitionFeedback } from '../../timeline/timelineVisualFeedback'
import { timelineTimecodePrecise } from '../../timeline/timelineTimecode'
import { useTransitionPicker } from '../../timeline/openTransitionPicker'
import { InspectorRow } from './InspectorRow'
import type { TimelineClip, TimelineState } from '../../timeline/timelineTypes'

/**
 * 属性面板的「转场 · 入 / 出」两行（合同 §2.3 + §2.4）。
 *
 * 点入场或出场时把这一行的按钮交给接缝共用的选择器。片段很窄或滚出视口时，
 * 轨道上可能没有可点的方块。没有相邻片段、隔着空档或太短时禁用，已有的转场仍可删除。
 */
function neighbours(timeline: TimelineState, clip: TimelineClip): { previous: TimelineClip | null; next: TimelineClip | null } {
  const clips = timeline.tracks.find((track) => track.clips.some((item) => item.id === clip.id))?.clips ?? []
  const index = clips.findIndex((item) => item.id === clip.id)
  return { previous: clips[index - 1] ?? null, next: clips[index + 1] ?? null }
}

function TransitionRow({
  edge,
  clip,
  neighbour,
  timeline,
}: {
  edge: 'in' | 'out'
  clip: TimelineClip
  neighbour: TimelineClip | null
  timeline: TimelineState
}): JSX.Element {
  const { t } = useTranslation()
  const fromClipId = edge === 'in' ? neighbour?.id ?? '' : clip.id
  const toClipId = edge === 'in' ? clip.id : neighbour?.id ?? ''
  const existing = (timeline.transitions ?? []).find((item) => item.fromClipId === fromClipId && item.toClipId === toClipId)
  const label = edge === 'in' ? t('timelinePreview.previewInspector.transitionIn') : t('timelinePreview.previewInspector.transitionOut')
  const [feedback] = resolveTimelineTransitionFeedback(timeline.tracks, [existing ?? { fromClipId, toClipId, type: 'dissolve' }])
  const { durationFrames, reason } = feedback
  const { trigger, picker } = useTransitionPicker(feedback, timeline.fps, !existing)
  // 已经有的转场再怎么不成立也得点得开：改它、删它都在选择器里。
  const blocked = existing ? null : reason
  const text = existing
    ? `${t(`timelineEditor.transition.types.${existing.type}`)}${durationFrames ? ` ${timelineTimecodePrecise(durationFrames, timeline.fps)}` : ''}`
    : t('timelinePreview.previewInspector.addTransition')
  const title = blocked
    ? t(`timelineEditor.transition.reasons.${blocked}`)
    : existing
      ? t('timelinePreview.previewInspector.changeTransition')
      : text
  return (
    <InspectorRow label={label}>
      <WorkbenchButton
        className="h-7 min-w-0 rounded-nomi bg-nomi-ink-05 px-2.5 text-body-sm"
        title={title}
        aria-label={`${label} · ${title}`}
        disabled={blocked !== null}
        data-inspector-transition={edge}
        data-inspector-transition-state={blocked ? 'unavailable' : existing ? 'connected' : 'empty'}
        {...trigger}
      >
        {edge === 'in' ? <IconTransitionLeft size={14} /> : <IconTransitionRight size={14} />}
        <span className="truncate">{text}</span>
      </WorkbenchButton>
      {picker}
    </InspectorRow>
  )
}

export function ClipTransitionFields({ clip, timeline }: { clip: TimelineClip; timeline: TimelineState }): JSX.Element {
  const { previous, next } = neighbours(timeline, clip)
  return <>
    <TransitionRow key={`in:${previous?.id}:${clip.id}`} edge="in" clip={clip} neighbour={previous} timeline={timeline} />
    <TransitionRow key={`out:${clip.id}:${next?.id}`} edge="out" clip={clip} neighbour={next} timeline={timeline} />
  </>
}
