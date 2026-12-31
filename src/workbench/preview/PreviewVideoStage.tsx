import { filmFrame } from '../../../electron/shared/filmFrameColors'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { isFileClip } from '../timeline/clipSource'
import { useClipSourceNode } from '../timeline/useTimelineClipName'
import { useVideoPlaybackHeal } from '../../media/useVideoPlaybackHeal'
import { recordVideoPlaybackState, type VideoPlaybackTelemetryInput } from '../../media/videoPlaybackTelemetry'
import { cn } from '../../utils/cn'
import { buildClipPlaybackSyncKey } from '../player/timelinePlayback'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { resolveClipFraming } from '../timeline/clipFraming'
import type { PreviewAspectRatio } from '../workbenchTypes'
import { PreviewVideoHost } from './PreviewMediaHost'
import { framingToMediaStyle, hasNonIdentityFramingTransform, mediaFitClass, useFramingSourceRatio } from './previewMediaFraming'
import { createPreviewVideoMediaClockBridge, isPlayInterruption, type PreviewVideoMediaClockBridge } from './previewMediaSync'
import type { PreviewStageRow, PreviewVideoSlot, PreviewVideoStagePlan } from './previewVideoStagePlan'
import { BackdropLayer, PreviewStageLayer, StageImage } from './TimelineTransitionLayer'
import { usePreviewVideoPlayheadSync } from './usePreviewVideoPlayheadSync'

type StageProps = {
  aspectRatio: PreviewAspectRatio
  compact?: boolean
  fps: number
  seekEpoch: number
  mediaClockRef?: React.MutableRefObject<PreviewVideoMediaClockBridge>
  stageSize: { width: number; height: number } | null
  volume: number
  muted: boolean
  livePlayheadSource?: 'store' | 'prop'
  onPlaybackStop: () => void
  /** 停下来修的那段修好了、人也没动过：接着播。 */
  onPlaybackResume: () => void
  renderPlaybackFailure?: (raw: string) => React.ReactNode
}

function PreviewStageSlot({
  slot, row, stagePlaying, aspectRatio, fps, seekEpoch, mediaClockRef, stageSize, volume, muted, livePlayheadSource, onPlaybackStop, onPlaybackResume,
  compact, renderPlaybackFailure = raw => raw,
}: StageProps & { slot: PreviewVideoSlot; row: PreviewStageRow; stagePlaying: boolean }): JSX.Element {
  const wrapperRef = React.useRef<HTMLDivElement>(null)
  const videoRef = React.useRef<HTMLVideoElement>(null)
  const stillRef = React.useRef<HTMLCanvasElement>(null)
  const { clip, url, playing, playheadFrame, stageRole, opacity } = slot
  const visible = stageRole === 'visible'
  const outgoing = clip.id === row.transition?.fromClip.id
  const holdOutgoingFrame = outgoing && stagePlaying
  const framing = resolveClipFraming(clip, aspectRatio)
  const mediaClass = cn(
    'absolute inset-0 w-full h-full bg-transparent select-none',
    hasNonIdentityFramingTransform(framing) && 'will-change-transform',
    mediaFitClass(framing),
  )
  const source = useFramingSourceRatio(url, clip.sourceAspectRatio)
  const mediaStyle = framingToMediaStyle(framing, stageSize, source.ratio)
  const { t } = useTranslation()
  const node = useClipSourceNode(clip)
  const heal = useVideoPlaybackHeal({ rawUrl: url })
  const fileFailure = heal.failureText && !heal.failureSettled && isFileClip(clip, node)
    ? t('timelineEditor.cannotPlayFile', { name: clip.label || node?.title || t('assetLibrary.video') })
    : ''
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
    if (!outgoing && wrapperRef.current) wrapperRef.current.style.opacity = String(opacity)
  }, [outgoing, opacity])

  // 待命时的加载失败只在该段成为当前画面时报告，避免等待不会到达的元数据。
  // 已经停在这一段上、人又点了播放，才算「再播一次」；播放头自己走到这一段不算。
  const last = React.useRef({ visible, playing })
  /** 停下来修的时候播放头在第几次寻道上；修好时还是这一次，说明人没动过。 */
  const resumeAt = React.useRef<number | null>(null)
  const { failureText, playAgain } = heal
  const mending = Boolean(heal.healingText)
  const retry = compact && visible && failureText ? playAgain : undefined
  React.useEffect(() => {
    const pressedPlay = playing && last.current.visible && !last.current.playing
    last.current = { visible, playing }
    if (!playing || !(mending || failureText)) return
    // 还在修就停在原处等，不然配乐会自己往前走。
    if (mending || (pressedPlay && playAgain())) resumeAt.current = seekEpoch
    onPlaybackStop()
  })
  React.useEffect(() => {
    if (mending) return
    if (visible && !failureText && resumeAt.current === seekEpoch) onPlaybackResume()
    resumeAt.current = null
  }, [mending, visible, failureText, seekEpoch, onPlaybackResume])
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
      if (isPlayInterruption(error)) return
      setPlaybackError(error instanceof Error && error.message ? error.message : 'video play failed')
      onPlaybackStop()
    })
  }, [playing, onPlaybackStop])

  usePreviewVideoPlayheadSync(videoRef, {
    videoClip: clip, videoUrl: heal.playbackUrl, playheadFrame, fps, playing, seekEpoch,
    mediaClockRef: clock, syncPlayback, preserveCurrentFrameOnPause: holdOutgoingFrame,
  })

  // 出片暂停后仍是独立视频合成面。只取一次已解码画面，随后只混合静帧。
  // 从别处跳入转场时，等出片完成定位再取帧。
  React.useLayoutEffect(() => {
    const video = videoRef.current
    const still = stillRef.current
    if (!video || !still) return
    const capture = () => {
      if (video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) return
      still.width = video.videoWidth
      still.height = video.videoHeight
      still.getContext('2d')?.drawImage(video, 0, 0)
      detach()
    }
    const detach = () => {
      video.removeEventListener('loadeddata', capture)
      video.removeEventListener('seeked', capture)
    }
    video.addEventListener('loadeddata', capture)
    video.addEventListener('seeked', capture)
    capture()
    return detach
  }, [holdOutgoingFrame, clipKey, seekEpoch])

  // 回调只提供源帧和预计显示时间，仍由同一个播放时钟推进播放头。退出转场不重订阅。
  React.useLayoutEffect(() => {
    const video = videoRef.current
    if (!playing || !clock || !video?.requestVideoFrameCallback) return
    const bridge = clock.current
    let active = true
    const onFrame: VideoFrameRequestCallback = (_, metadata) => {
      if (!active) return
      if (!video.seeking && !bridge.pendingMetadataSeek) bridge.presentedFrame = metadata
      id = video.requestVideoFrameCallback(onFrame)
    }
    let id = video.requestVideoFrameCallback(onFrame)
    return () => {
      active = false
      video.cancelVideoFrameCallback(id)
      bridge.presentedFrame = null
    }
  }, [clock, clipKey, playing, seekEpoch])

  const record = (phase: VideoPlaybackTelemetryInput['phase'], video: HTMLVideoElement) => {
    recordVideoPlaybackState(withProjectAction(project => project.binding.projectId) ?? '', {
      phase, rawUrl: url, readyState: video.readyState, networkState: video.networkState,
      mediaErrorCode: video.error?.code,
    })
  }

  return (
    <>
      <div ref={wrapperRef} {...slotFrame(slot, row, retry)}>
        {heal.playbackUrl && (
          <PreviewVideoHost
            ref={videoRef}
            clip={clip}
            stageRole={stageRole}
            playing={playing}
            playheadFrame={playheadFrame}
            volume={volume}
            muted={muted}
            livePlayheadSource={livePlayheadSource}
            className={cn(mediaClass, visible && 'workbench-preview-player__video', holdOutgoingFrame && 'hidden')}
            src={heal.playbackUrl}
            playsInline
            preload="auto"
            style={mediaStyle}
            onError={(event) => {
              record('error', event.currentTarget)
              heal.onError(event)
              if (!visible) return
              if (playing) resumeAt.current = seekEpoch
              onPlaybackStop()
            }}
            onLoadedMetadata={(event) => {
              source.measure(event.currentTarget.videoWidth, event.currentTarget.videoHeight)
              record('metadata', event.currentTarget)
              heal.onLoadedMetadata(event)
            }}
            onCanPlay={(event) => record('canplay', event.currentTarget)}
          />
        )}
        {holdOutgoingFrame && <canvas ref={stillRef} className={mediaClass} style={mediaStyle} aria-hidden="true" />}
      </div>
      {visible && (heal.healingText || heal.failureText || playbackError) ? (
        <div className={cn(
          'workbench-preview-player__media-error absolute left-3 right-3 bottom-3 z-[4] pointer-events-auto',
          'py-2 px-2 bg-[color-mix(in_srgb,var(--nomi-paper)_90%,transparent)]',
          'text-[var(--workbench-danger)] text-caption leading-snug',
          compact && 'inset-0',
        )} role="alert" onClick={retry}>
          {heal.healingText || fileFailure || (heal.failureSettled ? heal.failureText : renderPlaybackFailure(heal.failureText || playbackError))}
        </div>
      ) : null}
    </>
  )
}

function slotFrame(slot: PreviewVideoSlot, { transition, over }: PreviewStageRow, onClick?: () => void) {
  const outgoing = slot.clip.id === transition?.fromClip.id
  const visible = slot.stageRole === 'visible'
  const black = !over && (outgoing || (visible && transition?.backdrop === 'black'))
  return {
    onClick,
    className: cn('absolute inset-0', outgoing && 'z-[2]', over && visible && transition && 'z-[3] mix-blend-plus-lighter', onClick && 'pointer-events-auto'),
    style: { opacity: slot.opacity, backgroundColor: black ? filmFrame.background : undefined },
  }
}

export function PreviewVideoStage({ plan, ...props }: StageProps & { plan: PreviewVideoStagePlan }): JSX.Element {
  const { rows, playing, backdrops } = plan
  return (
    <>
      {backdrops.map(layer => (
        <BackdropLayer key={layer.clip.id} layer={layer} playing={playing} aspectRatio={props.aspectRatio} stageSize={props.stageSize} />
      ))}
      {rows.map(row => (
        <PreviewStageLayer key={row.trackId} resolved={row.transition} playing={playing} row={row.over ? 'over' : 'main'}>
          {row.slots.map(slot => slot.clip.type === 'image' ? (
            <div key={slot.segKey} {...slotFrame(slot, row)} aria-hidden={slot.stageRole === 'standby'}>
              <StageImage clip={slot.clip} aspectRatio={props.aspectRatio} stageSize={props.stageSize} />
            </div>
          ) : (
            <PreviewStageSlot key={slot.segKey} slot={slot} row={row} stagePlaying={playing} {...props} />
          ))}
        </PreviewStageLayer>
      ))}
    </>
  )
}
