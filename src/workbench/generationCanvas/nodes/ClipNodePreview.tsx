import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlayerPause, IconPlayerPlay, IconVolume, IconVolumeOff, IconX } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../../design/actions'
import { cn } from '../../../utils/cn'
import { useWorkbenchStore } from '../../workbenchStore'
import { selectCompositionResolution, viewedAspect } from '../../timeline/composition'
import { computeTimelineDuration, pictureShownAt, shownFrameAt } from '../../timeline/timelineMath'
import type { TimelineState } from '../../timeline/timelineTypes'
import { timelineTimecodePrecise } from '../../timeline/timelineTimecode'
import { resumePreviewAudioOutput } from '../../preview/previewAudioOutput'
import { PreviewScreeningStage } from '../../preview/PreviewScreeningStage'

type ClipNodePreviewProps = {
  timeline: TimelineState
  playheadFrame: number
  playing: boolean
  seekEpoch?: number
  onPlayingChange: (playing: boolean) => void
  onPlayheadChange: (frame: number) => void
  onClose: () => void
  className?: string
}

export default function ClipNodePreview({
  timeline: source,
  playheadFrame,
  playing,
  seekEpoch = 0,
  onPlayingChange,
  onPlayheadChange,
  onClose,
  className,
}: ClipNodePreviewProps): JSX.Element {
  const { t } = useTranslation()
  const [muted, setMuted] = React.useState(true)
  const mainPlaying = useWorkbenchStore((state) => state.timelinePlaying)
  const fps = Math.max(1, source.fps || 30)
  const aspectRatio = viewedAspect(source)
  const resolution = selectCompositionResolution({ timeline: source })
  const durationFrame = computeTimelineDuration(source)
  const activeClip = pictureShownAt(source, shownFrameAt(source, playheadFrame))
  const stopPlayback = React.useCallback(() => onPlayingChange(false), [onPlayingChange])
  const resumePlayback = React.useCallback(() => onPlayingChange(true), [onPlayingChange])

  // 同屏互斥：剪辑节点起播时先停主时间轴；主时间轴从停变播时停剪辑节点，不让两处同时播放出声。
  const prevMainPlayingRef = React.useRef(mainPlaying)
  React.useEffect(() => {
    const startedMain = mainPlaying && !prevMainPlayingRef.current
    prevMainPlayingRef.current = mainPlaying
    if (startedMain && playing) onPlayingChange(false)
  }, [mainPlaying, onPlayingChange, playing])
  React.useEffect(() => {
    if (playing && useWorkbenchStore.getState().timelinePlaying) {
      useWorkbenchStore.getState().setTimelinePlaying(false)
    }
  }, [playing])

  const togglePlaying = (): void => {
    if (durationFrame <= 0) return
    if (!playing) {
      void resumePreviewAudioOutput()
      if (useWorkbenchStore.getState().timelinePlaying) useWorkbenchStore.getState().setTimelinePlaying(false)
    }
    if (!playing && playheadFrame >= durationFrame) onPlayheadChange(0)
    onPlayingChange(!playing)
  }

  const toggleMuted = (): void => {
    if (muted) void resumePreviewAudioOutput()
    setMuted((value) => !value)
  }

  return (
    <section
      className={cn('relative w-[min(430px,calc(100vw-24px))] overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper text-nomi-ink shadow-nomi-lg', className)}
      data-testid="clip-node-preview"
      data-active-clip-id={activeClip?.id ?? ''}
      data-muted={muted ? 'true' : 'false'}
      aria-label={t('generationCommon.clipNode.programMonitor')}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <PreviewScreeningStage
        compact
        timeline={source}
        playheadFrame={playheadFrame}
        playing={playing}
        aspectRatio={aspectRatio}
        resolution={resolution}
        fps={fps}
        seekEpoch={seekEpoch}
        volume={1}
        muted={muted}
        livePlayheadSource="prop"
        emptyBackground="transparent"
        onPlaybackStop={stopPlayback}
        onPlaybackResume={resumePlayback}
        onStageClick={togglePlaying}
        roomOverlay={(
          <WorkbenchIconButton
            label={t('generationCommon.clipNode.closePreview')}
            icon={<IconX size={16} />}
            className="absolute right-2 top-2 z-[5] bg-nomi-paper/85 text-nomi-ink hover:bg-nomi-paper hover:text-nomi-ink"
            onClick={onClose}
          />
        )}
      />
      <div className="flex h-11 items-center gap-2 border-t border-nomi-line px-2.5">
        <WorkbenchIconButton
          label={playing ? t('generationCommon.clipNode.pausePreview') : t('generationCommon.clipNode.playPreview')}
          icon={playing ? <IconPlayerPause size={16} /> : <IconPlayerPlay size={16} />}
          className="shrink-0 bg-nomi-bg text-nomi-ink hover:bg-nomi-accent-soft hover:text-nomi-accent"
          onClick={togglePlaying}
        />
        <WorkbenchIconButton
          label={muted ? t('timelinePreview.unmute') : t('timelinePreview.mute')}
          icon={muted ? <IconVolumeOff size={16} /> : <IconVolume size={16} />}
          className="shrink-0 bg-nomi-bg text-nomi-ink hover:bg-nomi-accent-soft hover:text-nomi-accent"
          onClick={toggleMuted}
        />
        <span className="tabular-nums shrink-0 whitespace-nowrap text-center font-mono text-micro text-nomi-ink-60">
          {timelineTimecodePrecise(playheadFrame, fps)} / {timelineTimecodePrecise(durationFrame, fps)}
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(1, durationFrame)}
          step={1}
          value={Math.min(playheadFrame, Math.max(1, durationFrame))}
          className="h-5 min-w-0 flex-1 cursor-pointer accent-nomi-accent"
          aria-label={t('generationCommon.clipNode.scrub')}
          onChange={(event) => {
            onPlayingChange(false)
            onPlayheadChange(Number(event.currentTarget.value))
          }}
        />
      </div>
    </section>
  )
}
