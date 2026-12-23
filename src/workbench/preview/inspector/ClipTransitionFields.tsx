import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconTransitionLeft, IconTransitionRight } from '@tabler/icons-react'
import { WorkbenchButton } from '../../../design'
import { useWorkbenchStore } from '../../workbenchStore'
import { resolveTimelineTransitionFeedback } from '../../timeline/timelineVisualFeedback'
import { timelineTimecodePrecise } from '../../timeline/timelineTimecode'
import { openTimelineTransitionPicker } from '../../timeline/openTransitionPicker'
import type { TimelineClip, TimelineState } from '../../timeline/timelineTypes'

/**
 * 属性面板的「转场 · 入 / 出」两行（合同 §2.3 + §2.4）。
 *
 * 上一版这两颗按钮写的是 `onClick={() => undefined}`——画得像能点，点下去什么都不发生，
 * 正是设计系统 C1「可点即有效，否则禁用并说明为什么」要治的那一类。
 *
 * 现在它们是真入口，语义与接缝上的「+」把手完全一致（同一个 setTimelineTransition，
 * 同一个 picker）：
 *  · 这一头没有相邻片段、两段没挨着、太短 → 按钮 disabled，title 写清为什么；
 *  · 这条接缝还没有转场 → 点一下加叠化，跟接缝正中点「+」是同一件事；
 *  · 已经有转场 → 按钮上显示它现在是什么、多长，点开时间轴上那一个选择器改类型 / 时长 / 删除。
 * 属性面板不自带第二份 picker：接缝是转场的宿主，选择器只有那一份（P1）。
 */
function neighbours(timeline: TimelineState, clip: TimelineClip): { previous: TimelineClip | null; next: TimelineClip | null } {
  const track = timeline.tracks.find((candidate) => candidate.clips.some((item) => item.id === clip.id))
  const ordered = [...(track?.clips ?? [])].sort((a, b) => a.startFrame - b.startFrame)
  const index = ordered.findIndex((item) => item.id === clip.id)
  return {
    previous: index > 0 ? ordered[index - 1] : null,
    next: index >= 0 && index < ordered.length - 1 ? ordered[index + 1] : null,
  }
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
  const setTimelineTransition = useWorkbenchStore((state) => state.setTimelineTransition)
  const fromClipId = edge === 'in' ? neighbour?.id ?? '' : clip.id
  const toClipId = edge === 'in' ? clip.id : neighbour?.id ?? ''
  const existing = (timeline.transitions ?? []).find((item) => item.fromClipId === fromClipId && item.toClipId === toClipId)
  const label = edge === 'in' ? t('timelinePreview.previewInspector.transitionIn') : t('timelinePreview.previewInspector.transitionOut')
  const { transition, durationFrames, reason } = resolveTimelineTransitionFeedback(timeline.tracks, [existing ?? { fromClipId, toClipId, type: 'dissolve' }])[0]
  // 已经有的转场再怎么不成立也得点得开：改它、删它都在选择器里。
  const blocked = existing ? null : reason
  const text = existing
    ? `${t(`timelineEditor.transition.types.${existing.type}`)}${durationFrames ? ` ${timelineTimecodePrecise(durationFrames, timeline.fps)}` : ''}`
    : t('timelinePreview.previewInspector.addTransition')
  const title = blocked
    ? t(`timelineEditor.transition.reasons.${blocked}`)
    : existing
      ? t('timelinePreview.previewInspector.changeTransition')
      : t('timelineEditor.transition.addDefault')
  return (
    <label className="flex items-center justify-between gap-2 text-caption text-[var(--workbench-muted)]">
      <span>{label}</span>
      <WorkbenchButton
        className="h-7 min-w-0 px-2 text-micro"
        title={title}
        aria-label={`${label} · ${title}`}
        disabled={blocked !== null}
        data-inspector-transition={edge}
        data-inspector-transition-state={blocked ? 'unavailable' : existing ? 'connected' : 'empty'}
        onClick={() => {
          if (existing) openTimelineTransitionPicker(fromClipId, toClipId)
          else setTimelineTransition({ ...transition, durationFrames: durationFrames ?? undefined })
        }}
      >
        {edge === 'in' ? <IconTransitionLeft size={14} /> : <IconTransitionRight size={14} />}
        <span className="truncate">{text}</span>
      </WorkbenchButton>
    </label>
  )
}

export function ClipTransitionFields({ clip, timeline }: { clip: TimelineClip; timeline: TimelineState }): JSX.Element {
  const { previous, next } = neighbours(timeline, clip)
  return <>
    <TransitionRow edge="in" clip={clip} neighbour={previous} timeline={timeline} />
    <TransitionRow edge="out" clip={clip} neighbour={next} timeline={timeline} />
  </>
}
