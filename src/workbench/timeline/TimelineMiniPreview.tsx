import { filmFrame } from '../../../electron/shared/filmFrameColors'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronDown, IconChevronUp } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { NomiImage } from '../../design/media'
import { useWorkbenchStore } from '../workbenchStore'
import { isTimelineBlank, resolveActiveClipsAtFrame } from './timelineMath'
import { timelineTimecodePrecise } from './timelineTimecode'
import type { TimelineState } from './timelineTypes'
import { useVideoPlaybackHeal } from '../../media/useVideoPlaybackHeal'
import { VideoPlaybackStatusOverlay } from '../../media/VideoPlaybackStatusOverlay'
import { usePreviewVideoPlayheadSync } from '../preview/usePreviewVideoPlayheadSync'
import { findTimelineTransitionForClipType, resolveTimelineTransitionsAtFrame } from './timelineTransition'
import { TimelineTransitionLayer } from '../preview/TimelineTransitionLayer'
import { recordVideoPlaybackState } from '../../media/videoPlaybackTelemetry'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { PlayheadNotice } from '../preview/PlayheadNotice'
import { useClipState } from './useClipState'
import { useDockCollapsed } from '../generation/useDockCollapsed'
import {
  PEER_DOCK_BOTTOM_VAR,
  SHELL_SAFE_AREA_BOTTOM_VAR,
  observePeerDockBottomOffset,
} from '../generation/workspaceBottomDocks'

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
  const ref = React.useRef<HTMLButtonElement | null>(null)
  React.useLayoutEffect(() => (ref.current ? observePeerDockBottomOffset(ref.current) : undefined), [])
  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        'workbench-timeline-minipreview__pill',
        'absolute right-3 z-[8] inline-flex items-center gap-1.5',
        'rounded-full border border-[var(--workbench-border)] bg-nomi-paper px-2.5 py-1.5',
        'text-micro font-medium text-nomi-ink-60 shadow-workbench-pop cursor-pointer',
        'hover:bg-nomi-ink-05 hover:text-nomi-ink',
      )}
      style={{ bottom: `max(calc(var(${SHELL_SAFE_AREA_BOTTOM_VAR}, 0px) + 12px), var(${PEER_DOCK_BOTTOM_VAR}, 0px))` }}
      data-canvas-bottom-dock="true"
      data-bottom-dock-avoids="true"
      aria-label={t('timelineEditor.miniPreview.expand')}
      onClick={onExpand}
    >
      <IconChevronUp size={13} stroke={1.8} aria-hidden="true" />
      {t('timelineEditor.miniPreview.title')}
    </button>
  )
}

function TimelineMiniPreviewLive({ onCollapse }: { onCollapse: () => void }): JSX.Element {
  const { t } = useTranslation()
  const playheadFrame = useWorkbenchStore((state) => state.timelinePlayheadFrame)
  const seekEpoch = useWorkbenchStore((state) => state.timelinePlayheadSeekEpoch)
  const playing = useWorkbenchStore((state) => state.timelinePlaying)
  const timeline = useWorkbenchStore((state) => state.timeline)
  const { fps } = timeline
  const isEmpty = isTimelineBlank(timeline)
  const activeClips = React.useMemo(() => resolveActiveClipsAtFrame(timeline, playheadFrame), [timeline, playheadFrame])
  const activeTransitions = React.useMemo(
    () => resolveTimelineTransitionsAtFrame(timeline, playheadFrame),
    [playheadFrame, timeline],
  )
  const imageTransition = findTimelineTransitionForClipType(activeTransitions, 'image')
  const videoTransition = findTimelineTransitionForClipType(activeTransitions, 'video')
  const videoClip = activeClips.find((clip) => clip.type === 'video') ?? null
  const imageClip = activeClips.find((clip) => clip.type === 'image') ?? null

  const videoRef = React.useRef<HTMLVideoElement | null>(null)
  const videoUrl = useClipState(videoClip).url
  const imageUrl = useClipState(imageClip).url
  const heal = useVideoPlaybackHeal({ rawUrl: videoUrl })
  const syncPlayback = React.useCallback((media: HTMLMediaElement) => {
    if (!playing) {
      if (!media.paused) media.pause()
      return
    }
    // 小窗只跟随时间轴，起播失败也不改变全局播放态。
    void media.play().catch(() => undefined)
  }, [playing])
  usePreviewVideoPlayheadSync(videoRef, {
    videoClip: videoTransition ? null : videoClip,
    videoUrl: videoTransition ? '' : heal.playbackUrl,
    playheadFrame,
    fps,
    playing,
    seekEpoch,
    syncPlayback,
  })

  const timecode = timelineTimecodePrecise(playheadFrame, fps)
  const dockRef = React.useRef<HTMLDivElement | null>(null)
  React.useLayoutEffect(() => (dockRef.current ? observePeerDockBottomOffset(dockRef.current) : undefined), [])

  return (
    <div
      ref={dockRef}
      className={cn(
        'workbench-timeline-minipreview',
        'absolute right-3 z-[8] w-[248px] overflow-hidden',
        'rounded-nomi border border-[var(--workbench-border)]',
        'bg-nomi-paper shadow-workbench-pop',
      )}
      style={{ bottom: `max(calc(var(${SHELL_SAFE_AREA_BOTTOM_VAR}, 0px) + 12px), var(${PEER_DOCK_BOTTOM_VAR}, 0px))` }}
      // 常驻底部：画布上的选择浮条得让开这一块（量法见
      // generationCanvas/reactFlow/useCanvasBottomDockRects.ts）。
      data-canvas-bottom-dock="true"
      data-bottom-dock-avoids="true"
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
      <div className="relative aspect-video w-full overflow-hidden" style={{ backgroundColor: isEmpty ? 'var(--nomi-paper)' : filmFrame.background }} onClick={heal.playAgain}>
        {imageUrl && !imageTransition ? (
          <NomiImage className="absolute inset-0 z-[1] h-full w-full object-contain" src={imageUrl} alt="" />
        ) : null}
        {imageTransition ? (
          <TimelineTransitionLayer
            resolved={imageTransition}
            playheadFrame={playheadFrame}
            fps={fps}
            playing={playing}
            seekEpoch={seekEpoch}
            zIndex={1}
          />
        ) : null}
        {videoUrl && !videoTransition ? (
          <video
            ref={videoRef}
            className="absolute inset-0 z-[2] h-full w-full object-contain"
            src={heal.playbackUrl}
            crossOrigin="use-credentials"
            muted
            playsInline
            preload="metadata"
            onError={(event) => {
              recordVideoPlaybackState(withProjectAction((project) => project.binding.projectId) ?? '', { phase: 'error', rawUrl: videoUrl, readyState: event.currentTarget.readyState, networkState: event.currentTarget.networkState, mediaErrorCode: event.currentTarget.error?.code })
              heal.onError(event)
            }}
            onLoadedMetadata={(event) => {
              recordVideoPlaybackState(withProjectAction((project) => project.binding.projectId) ?? '', { phase: 'metadata', rawUrl: videoUrl, readyState: event.currentTarget.readyState, networkState: event.currentTarget.networkState })
              heal.onLoadedMetadata(event)
            }}
            onCanPlay={(event) => recordVideoPlaybackState(withProjectAction((project) => project.binding.projectId) ?? '', { phase: 'canplay', rawUrl: videoUrl, readyState: event.currentTarget.readyState, networkState: event.currentTarget.networkState })}
          />
        ) : null}
        {videoTransition ? null : <VideoPlaybackStatusOverlay healingText={heal.healingText} failureText={heal.failureText} className="bg-nomi-paper" />}
        {videoTransition ? (
          <TimelineTransitionLayer
            resolved={videoTransition}
            playheadFrame={playheadFrame}
            fps={fps}
            playing={playing}
            seekEpoch={seekEpoch}
            zIndex={2}
          />
        ) : null}
        {!videoUrl && !imageUrl && !videoTransition && !imageTransition ? (
          <div className="absolute inset-0 grid place-items-center">
            <PlayheadNotice clip={videoClip ?? imageClip} empty={isEmpty} compact />
          </div>
        ) : null}
      </div>
    </div>
  )
}
