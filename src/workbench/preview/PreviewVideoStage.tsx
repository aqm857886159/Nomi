import React, { type JSX } from 'react'
import { useVideoPlaybackHeal } from '../../media/useVideoPlaybackHeal'
import { recordVideoPlaybackState } from '../../media/videoPlaybackTelemetry'
import { cn } from '../../utils/cn'
import { SurfaceFailure } from '../observability/ErrorDetailsDisclosure'
import { buildClipPlaybackSyncKey } from '../player/timelinePlayback'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { resolveClipFraming } from '../timeline/clipFraming'
import { PreviewVideoHost } from './PreviewMediaHost'
import { framingToMediaStyle, hasNonIdentityFramingTransform, mediaFitClass } from './previewMediaFraming'
import { createPreviewVideoMediaClockBridge, type PreviewVideoMediaClockBridge } from './previewMediaSync'
import type { PreviewVideoSlot, PreviewVideoStagePlan } from './previewVideoStagePlan'
import { PreviewStageLayer } from './TimelineTransitionLayer'
import { usePreviewVideoPlayheadSync } from './usePreviewVideoPlayheadSync'

type StageProps = {
  fps: number
  seekEpoch: number
  mediaClockRef?: React.MutableRefObject<PreviewVideoMediaClockBridge>
  stageSize: { width: number; height: number } | null
  volume: number
  muted: boolean
  onPlaybackStop: () => void
}

function PreviewStageSlot({
  slot, transitioning, holdOutgoingFrame, fps, seekEpoch, mediaClockRef, stageSize, volume, muted, onPlaybackStop,
}: StageProps & { slot: PreviewVideoSlot; transitioning: boolean; holdOutgoingFrame: boolean }): JSX.Element {
  const wrapperRef = React.useRef<HTMLDivElement>(null)
  const videoRef = React.useRef<HTMLVideoElement>(null)
  const { clip, url, playing, playheadFrame, stageRole, opacity } = slot
  const visible = stageRole === 'visible'
  const framing = resolveClipFraming(clip)
  const heal = useVideoPlaybackHeal({ rawUrl: url })
  const [playbackError, setPlaybackError] = React.useState('')
  const clock = slot.bindMediaClock ? mediaClockRef : undefined
  const clipKey = buildClipPlaybackSyncKey(clip, heal.playbackUrl)

  // 仅交出时钟或卸载时清空定位记录。转场进出不改变入片的时钟。
  React.useLayoutEffect(() => {
    if (!clock) return
    const bridge = clock.current
    return () => { Object.assign(bridge, createPreviewVideoMediaClockBridge()) }
  }, [clock])
  React.useLayoutEffect(() => {
    if (!clock) return
    clock.current.clip = clip
    clock.current.clipKey = clipKey
  }, [clock, clip, clipKey])

  React.useLayoutEffect(() => {
    if (!transitioning && wrapperRef.current) wrapperRef.current.style.opacity = String(opacity)
  }, [transitioning, opacity])

  // 待命时的加载失败只在该段成为当前画面时报告，避免等待不会到达的元数据。
  React.useEffect(() => {
    if (playing && heal.failureText) onPlaybackStop()
  }, [playing, heal.failureText, onPlaybackStop])
  React.useEffect(() => { setPlaybackError('') }, [heal.playbackUrl])
  const playRequest = React.useRef<Promise<void> | null>(null)
  React.useLayoutEffect(() => () => { playRequest.current = null }, [playing, heal.playbackUrl])
  const syncPlayback = React.useCallback((video: HTMLMediaElement) => {
    if (!playing) {
      if (!video.paused) video.pause()
      return
    }
    setPlaybackError('')
    const request = video.play()
    playRequest.current = request
    void request.catch((error: unknown) => {
      if (playRequest.current !== request) return
      if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') return
      setPlaybackError(error instanceof Error && error.message ? error.message : 'video play failed')
      onPlaybackStop()
    })
  }, [playing, onPlaybackStop])

  usePreviewVideoPlayheadSync(videoRef, {
    videoClip: clip, videoUrl: heal.playbackUrl, playheadFrame, fps, playing, seekEpoch,
    mediaClockRef: clock, syncPlayback, preserveCurrentFrameOnPause: holdOutgoingFrame,
  })

  const record = (phase: 'error' | 'metadata' | 'canplay', video: HTMLVideoElement) => {
    recordVideoPlaybackState(withProjectAction(project => project.binding.projectId) ?? '', {
      phase, rawUrl: url, readyState: video.readyState, networkState: video.networkState,
      mediaErrorCode: video.error?.code,
    })
  }

  return (
    <>
      <div ref={wrapperRef} className={cn('absolute inset-0', transitioning && 'bg-[var(--nomi-paper)]')} style={{ opacity }}>
        {heal.playbackUrl && (
          <PreviewVideoHost
            ref={videoRef}
            clip={clip}
            stageRole={stageRole}
            playing={playing}
            playheadFrame={playheadFrame}
            volume={volume}
            muted={muted}
            className={cn(
              visible && 'workbench-preview-player__video',
              'absolute inset-0 w-full h-full bg-transparent select-none',
              hasNonIdentityFramingTransform(framing) && 'will-change-transform',
              mediaFitClass(framing),
            )}
            src={heal.playbackUrl}
            playsInline
            preload="auto"
            style={framingToMediaStyle(framing, stageSize)}
            onError={(event) => {
              record('error', event.currentTarget)
              heal.onError(event)
              if (visible) onPlaybackStop()
            }}
            onLoadedMetadata={(event) => {
              record('metadata', event.currentTarget)
              heal.onLoadedMetadata(event)
            }}
            onCanPlay={(event) => record('canplay', event.currentTarget)}
          />
        )}
      </div>
      {visible && (heal.healingText || heal.failureText || playbackError) ? (
        <div className={cn(
          'workbench-preview-player__media-error absolute left-3 right-3 bottom-3 z-[4] pointer-events-auto',
          'py-2 px-2 bg-[color-mix(in_srgb,var(--nomi-paper)_90%,transparent)]',
          'text-[var(--workbench-danger)] text-caption leading-snug',
        )} role="alert">
          {heal.healingText || <SurfaceFailure surface="playback" raw={heal.failureText || playbackError} />}
        </div>
      ) : null}
    </>
  )
}

export function PreviewVideoStage({ plan, ...props }: StageProps & { plan: PreviewVideoStagePlan }): JSX.Element {
  const { transition, slots, activeVideoSlot } = plan
  const playing = activeVideoSlot?.playing ?? false
  return (
    <PreviewStageLayer resolved={transition} playing={playing} zIndex={2}>
      {slots.map(slot => (
        <PreviewStageSlot
          key={slot.segKey}
          slot={slot}
          transitioning={!!transition}
          holdOutgoingFrame={playing && slot.clip.id === transition?.fromClip.id}
          {...props}
        />
      ))}
    </PreviewStageLayer>
  )
}
