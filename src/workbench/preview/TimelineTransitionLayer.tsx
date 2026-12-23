import { filmFrame } from '../../../electron/shared/filmFrameColors'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { NomiImage } from '../../design/media'
import type { TimelineClip } from '../timeline/timelineTypes'
import { resolveOpacities, type ResolvedTimelineTransition } from '../timeline/timelineTransition'
import { resolveClipFraming } from '../timeline/clipFraming'
import { resolveTimelineClipPlaybackUrl } from '../timeline/timelinePlaybackUrl'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { useVideoPlaybackHeal } from '../../media/useVideoPlaybackHeal'
import { cn } from '../../utils/cn'
import { useWorkbenchStore } from '../workbenchStore'
import { framingToMediaStyle, mediaFitClass } from './previewMediaFraming'
import { PreviewVideoHost } from './PreviewMediaHost'
import { isPlayInterruption } from './previewMediaSync'
import { videoStageOverlay } from './previewVideoStagePlan'
import { usePreviewVideoPlayheadSync } from './usePreviewVideoPlayheadSync'

type StageSize = { width: number; height: number } | null

type TransitionFrameProps = {
  clip: TimelineClip
  opacity: number
  sampleFrame: number
  playheadFrame: number
  fps: number
  playing: boolean
  seekEpoch: number
  volume: number
  muted: boolean
  stageSize: StageSize
  onPlaybackError?: (message: string) => void
  onPlaybackStop?: () => void
}

function TransitionFrame({
  clip,
  opacity,
  sampleFrame,
  playheadFrame,
  fps,
  playing,
  seekEpoch,
  volume,
  muted,
  stageSize,
  onPlaybackError,
  onPlaybackStop,
}: TransitionFrameProps): JSX.Element {
  const { t } = useTranslation()
  // 转场层同 TimelinePreview：只按 sourceNodeId 解析回放 URL，不读 position → 位置稳定投影（suspect #1）。
  const generationNodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const videoRef = React.useRef<HTMLVideoElement | null>(null)
  const rawVideoUrl = clip.type === 'video' ? resolveTimelineClipPlaybackUrl(clip, generationNodes) : ''
  const heal = useVideoPlaybackHeal({ rawUrl: rawVideoUrl })
  const framing = resolveClipFraming(clip)
  const mediaStyle = framingToMediaStyle(framing, stageSize)
  const frame = playing ? playheadFrame : sampleFrame

  const syncPlayback = React.useCallback((video: HTMLMediaElement) => {
    if (!playing) {
      if (!video.paused) video.pause()
      return
    }
    void video.play().catch((error: unknown) => {
      if (isPlayInterruption(error)) return
      const message = error instanceof Error && error.message ? error.message : 'video play failed'
      onPlaybackError?.(t('timelinePreview.videoPlayFailed', { message }))
      onPlaybackStop?.()
    })
  }, [onPlaybackError, onPlaybackStop, playing, t])

  usePreviewVideoPlayheadSync(videoRef, {
    videoClip: clip.type === 'video' ? clip : null,
    videoUrl: heal.playbackUrl,
    playheadFrame: frame,
    fps,
    playing,
    seekEpoch,
    syncPlayback,
  })

  React.useEffect(() => {
    if (heal.healingText) onPlaybackError?.(heal.healingText)
    else if (heal.failureText) onPlaybackError?.(t('timelinePreview.videoLoadFailed', { message: heal.failureText }))
  }, [heal.failureText, heal.healingText, onPlaybackError, t])

  return (
    <div className="absolute inset-0" style={{ opacity, backgroundColor: filmFrame.background }} aria-hidden="true">
      {clip.type === 'image' ? (
        <NomiImage
          eager
          className={cn('absolute inset-0 h-full w-full select-none', mediaFitClass(framing))}
          src={clip.url || clip.thumbnailUrl || ''}
          alt=""
          style={mediaStyle}
        />
      ) : heal.playbackUrl ? (
        <PreviewVideoHost
          ref={videoRef}
          stageRole="visible"
          clip={clip}
          playing={playing}
          playheadFrame={frame}
          volume={volume}
          muted={muted}
          className={cn('absolute inset-0 h-full w-full select-none', mediaFitClass(framing))}
          src={heal.playbackUrl}
          playsInline
          preload="auto"
          style={mediaStyle}
          onError={(event) => {
            heal.onError(event)
            onPlaybackStop?.()
          }}
          onLoadedMetadata={heal.onLoadedMetadata}
        />
      ) : null}
    </div>
  )
}

// DOM 始终按出片、入片排序。主视频保持入片合成状态稳定，只改变上方停帧和黑幕。
export function PreviewStageLayer({ resolved, playing, zIndex, outgoingOnTop = false, children }: {
  resolved: ResolvedTimelineTransition | null
  playing: boolean
  zIndex: number
  outgoingOnTop?: boolean
  children: React.ReactNode
}): JSX.Element {
  const layerRef = React.useRef<HTMLDivElement>(null)
  const blackRef = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const layer = layerRef.current
    if (!resolved || !layer) return
    const outgoing = layer.children[0] as HTMLElement
    const incoming = layer.children[1] as HTMLElement
    const { startFrame, endFrame, transition } = resolved
    const progressAt = (frame: number) => frame >= startFrame && frame < endFrame
      ? (frame - startFrame) / (endFrame - startFrame)
      : undefined
    const apply = (progress: number) => {
      const blend = resolveOpacities(transition.type, progress)
      layer.dataset.transitionProgress = progress.toFixed(3)
      if (outgoingOnTop) {
        const overlay = videoStageOverlay(blend)
        outgoing.style.opacity = String(overlay.outgoing)
        if (blackRef.current) blackRef.current.style.opacity = String(overlay.black)
      } else {
        outgoing.style.opacity = String(blend.outgoingOpacity)
        incoming.style.opacity = String(blend.incomingOpacity)
      }
    }
    // 首次绘制前只写一次。播放时取最新帧，暂停时覆盖上次订阅留在 DOM 上的进度。
    const liveProgress = playing ? progressAt(useWorkbenchStore.getState().timelinePlayheadFrame) : undefined
    apply(liveProgress ?? resolved.progress)
    if (!playing) return
    return useWorkbenchStore.subscribe((state, prev) => {
      if (state.timelinePlayheadFrame === prev.timelinePlayheadFrame) return
      const progress = progressAt(state.timelinePlayheadFrame)
      if (progress !== undefined) apply(progress)
    })
  }, [playing, resolved, outgoingOnTop])

  return (
    <div
      ref={layerRef}
      className={cn(
        'absolute inset-0 overflow-hidden pointer-events-none',
        resolved && 'workbench-preview-transition',
      )}
      data-transition-type={resolved?.transition.type}
      data-transition-progress={resolved?.progress.toFixed(3)}
      style={{ zIndex, backgroundColor: resolved ? filmFrame.background : undefined }}
    >
      {children}
      {outgoingOnTop && resolved?.backdrop === 'black' && (
        <div ref={blackRef} className="absolute inset-0 z-[1]" style={{ backgroundColor: filmFrame.background }} aria-hidden="true" />
      )}
    </div>
  )
}

export type TimelineTransitionLayerProps = {
  resolved: ResolvedTimelineTransition
  playheadFrame: number
  fps: number
  playing?: boolean
  seekEpoch?: number
  volume?: number
  muted?: boolean
  stageSize?: StageSize
  zIndex?: number
  onPlaybackError?: (message: string) => void
  onPlaybackStop?: () => void
}

export function TimelineTransitionLayer({
  resolved,
  playheadFrame,
  fps,
  playing = false,
  seekEpoch = 0,
  volume = 0,
  muted = true,
  stageSize = null,
  zIndex = 1,
  onPlaybackError,
  onPlaybackStop,
}: TimelineTransitionLayerProps): JSX.Element {
  return (
    <PreviewStageLayer resolved={resolved} playing={playing} zIndex={zIndex}>
      <TransitionFrame
        clip={resolved.fromClip}
        opacity={resolved.outgoingOpacity}
        sampleFrame={Math.max(resolved.fromClip.startFrame, resolved.fromClip.endFrame - 1)}
        playheadFrame={playheadFrame}
        fps={fps}
        playing={false}
        seekEpoch={seekEpoch}
        volume={volume}
        muted={muted}
        stageSize={stageSize}
        onPlaybackError={onPlaybackError}
        onPlaybackStop={onPlaybackStop}
      />
      <TransitionFrame
        clip={resolved.toClip}
        opacity={resolved.incomingOpacity}
        sampleFrame={playheadFrame}
        playheadFrame={playheadFrame}
        fps={fps}
        playing={playing}
        seekEpoch={seekEpoch}
        volume={volume}
        muted={muted}
        stageSize={stageSize}
        onPlaybackError={onPlaybackError}
        onPlaybackStop={onPlaybackStop}
      />
    </PreviewStageLayer>
  )
}
