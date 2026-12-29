import { filmFrame } from '../../../electron/shared/filmFrameColors'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronDown, IconChevronUp } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { useWorkbenchStore } from '../workbenchStore'
import { isTimelineBlank, shownFrameAt } from './timelineMath'
import { timelineTimecodePrecise } from './timelineTimecode'
import type { TimelineState } from './timelineTypes'
import { previewRatioOf } from '../preview/previewAspectRatios'
import { selectViewedAspect } from './composition'
import { PreviewVideoStage } from '../preview/PreviewVideoStage'
import { usePreviewStagePlan } from '../preview/usePreviewVideoPlayheadSync'
import { usePlayableTimeline } from './timelinePlaybackUrl'
import { PlayheadNotice } from '../preview/PlayheadNotice'
import { useDockCollapsed } from '../generation/useDockCollapsed'

function selectHasAnyClip(state: { timeline: TimelineState }): boolean {
  return state.timeline.tracks.some((track) => track.clips.length > 0)
}

// 只有展开的画面窗跟帧。收起或离开生成页时，播放头订阅和媒体元素一起卸载。
export default function TimelineMiniPreview({ active = true }: { active?: boolean }): JSX.Element | null {
  const hasAnyClip = useWorkbenchStore(selectHasAnyClip)
  const [collapsed, setCollapsedPersist] = useDockCollapsed('timelineMiniPreview')

  if (!active || !hasAnyClip) return null
  if (collapsed) return <TimelineMiniPreviewPill onExpand={() => setCollapsedPersist(false)} />
  return <TimelineMiniPreviewLive onCollapse={() => setCollapsedPersist(true)} />
}

function TimelineMiniPreviewPill({ onExpand }: { onExpand: () => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      className={cn(
        'workbench-timeline-minipreview__pill',
        'pointer-events-auto inline-flex items-center gap-1.5',
        'rounded-full border border-[var(--workbench-border)] bg-nomi-paper px-2.5 py-1.5',
        'text-micro font-medium text-nomi-ink-60 shadow-workbench-pop cursor-pointer',
        'hover:bg-nomi-ink-05 hover:text-nomi-ink',
      )}
      data-canvas-bottom-dock="true"
      aria-label={t('timelineEditor.miniPreview.expand')}
      onClick={onExpand}
    >
      <IconChevronUp size={13} stroke={1.8} aria-hidden="true" />
      {t('timelineEditor.miniPreview.title')}
    </button>
  )
}

// 小窗只跟随主播放器，局部加载或播放失败不能改全局播放状态。
const keepPlaying = () => undefined

function TimelineMiniPreviewLive({ onCollapse }: { onCollapse: () => void }): JSX.Element {
  const { t } = useTranslation()
  const playheadFrame = useWorkbenchStore((state) => state.timelinePlayheadFrame)
  const trimFrame = useWorkbenchStore((state) => state.timelinePlaying ? null : state.timelineTrimFrame)
  const seekEpoch = useWorkbenchStore((state) => state.timelinePlayheadSeekEpoch)
  const playing = useWorkbenchStore((state) => state.timelinePlaying)
  const timeline = useWorkbenchStore((state) => state.timeline)
  const { fps } = timeline
  const aspectRatio = selectViewedAspect({ timeline })
  const ratio = previewRatioOf(aspectRatio)
  const isEmpty = isTimelineBlank(timeline)
  const { plan, hasMedia, visibleMediaClip } = usePreviewStagePlan(usePlayableTimeline(timeline), shownFrameAt(timeline, trimFrame ?? playheadFrame), playing)
  const timecode = timelineTimecodePrecise(playheadFrame, fps)

  return (
    <div
      className={cn(
        'workbench-timeline-minipreview',
        'pointer-events-auto w-[248px] overflow-hidden',
        'rounded-nomi border border-[var(--workbench-border)]',
        'bg-nomi-paper shadow-workbench-pop',
      )}
      // 常驻底部：选择浮条避让（见 useCanvasBottomDockRects.ts）。
      data-canvas-bottom-dock="true"
      aria-label={t('timelineEditor.miniPreview.title')}
    >
      <div className={cn('flex items-center justify-between gap-2 px-2.5 py-1.5')}>
        <span className="text-micro font-medium text-nomi-ink-60">{t('timelineEditor.miniPreview.title')}</span>
        <span className="ml-auto font-mono text-micro tabular-nums text-nomi-ink-40">{timecode}</span>
        <button
          type="button"
          className={cn(
            'inline-grid place-items-center w-5 h-5 rounded-nomi-sm border-0 bg-transparent',
            'text-nomi-ink-40 cursor-pointer hover:bg-nomi-ink-05 hover:text-nomi-ink',
          )}
          aria-label={t('timelineEditor.miniPreview.collapse')}
          onClick={onCollapse}
        >
          <IconChevronDown size={13} stroke={1.8} aria-hidden="true" />
        </button>
      </div>
      <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden" style={{ backgroundColor: isEmpty ? 'var(--nomi-paper)' : filmFrame.background }}>
        <div className={cn('relative overflow-hidden', ratio.width / ratio.height > 16 / 9 ? 'w-full' : 'h-full')} style={{ aspectRatio: ratio.css }}>
          <PreviewVideoStage
            aspectRatio={aspectRatio}
            plan={plan}
            fps={fps}
            seekEpoch={seekEpoch}
            stageSize={null}
            compact
            muted
            volume={0}
            onPlaybackStop={keepPlaying}
            onPlaybackResume={keepPlaying}
          />
        </div>
        {!hasMedia ? (
          <div className="absolute inset-0 grid place-items-center">
            <PlayheadNotice clip={visibleMediaClip} empty={isEmpty} compact />
          </div>
        ) : null}
      </div>
    </div>
  )
}
