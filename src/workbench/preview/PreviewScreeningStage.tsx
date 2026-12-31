// 大预览、生成页底部小窗、画布剪辑节点共用的唯一放映组件。
// 取景、字幕、多层叠放与转场、音量/静音、末帧停留与空隙提示全部收口在这一处；
// 小窗和剪辑节点只传容器样式、音量/静音和是否启用文字编辑控件，不再各自画 <img>/<video>。
import { filmFrame } from '../../../electron/shared/filmFrameColors'
import React, { type JSX } from 'react'
import { cn } from '../../utils/cn'
import type { CompositionResolution } from '../timeline/composition'
import { frameSize } from '../timeline/kernel/timelineReading'
import { drawnTextClips } from '../timeline/textOverlayCanvas'
import { isTimelineBlank, resolveActiveTextClipsAtFrame, shownFrameAt } from '../timeline/timelineMath'
import { usePlayableTimeline } from '../timeline/timelinePlaybackUrl'
import type { TimelineClip, TimelineState, TimelineTextClip } from '../timeline/timelineTypes'
import type { PreviewAspectRatio } from '../workbenchTypes'
import { PlayheadNotice } from './PlayheadNotice'
import { previewRatioOf } from './previewAspectRatios'
import { PreviewAudioHost } from './PreviewMediaHost'
import type { PreviewVideoMediaClockBridge } from './previewMediaSync'
import { fitPreviewStageSize } from './previewStageLayout'
import PreviewTextLayer, { PreviewReadOnlyTextLayer } from './PreviewTextLayer'
import { PreviewVideoStage } from './PreviewVideoStage'
import { usePreviewBgmPlayback } from './usePreviewBgmPlayback'
import { usePreviewStagePlan } from './usePreviewVideoPlayheadSync'

export type StageSize = { width: number; height: number }

const EMPTY_TEXT_CLIPS: readonly TimelineTextClip[] = []

type AudioSlot = { key: string; clip: TimelineClip }

function PreviewAudioTrack({ clip, playing, playheadFrame, fps, seekEpoch, volume, muted, onDurationChange }: {
  clip: TimelineClip
  playing: boolean
  playheadFrame: number
  fps: number
  seekEpoch: number
  volume: number
  muted: boolean
  onDurationChange: React.ReactEventHandler<HTMLAudioElement>
}): JSX.Element | null {
  const { audioRef, audioUrl } = usePreviewBgmPlayback(clip, { playing, playheadFrame, fps, seekEpoch })
  if (!audioUrl) return null
  return (
    <PreviewAudioHost
      ref={audioRef}
      stageRole="visible"
      clip={clip}
      playing={playing}
      playheadFrame={playheadFrame}
      volume={volume}
      muted={muted}
      src={audioUrl}
      onDurationChange={onDurationChange}
      preload="auto"
      className="hidden"
      aria-hidden="true"
    />
  )
}

/** 测量放映容器并按画幅算整数舞台像素。只在尺寸真变了时写状态，拖画布不触发重渲。 */
function useFittedStageSize(
  containerRef: React.RefObject<HTMLElement | null>,
  aspectRatio: PreviewAspectRatio,
): { room: StageSize; stageSize: StageSize | null } {
  const [room, setRoom] = React.useState<StageSize>({ width: 0, height: 0 })

  React.useLayoutEffect(() => {
    const target = containerRef.current
    if (!target) return
    const measure = () => setRoom((prev) => {
      const width = target.clientWidth
      const height = target.clientHeight
      return prev.width === width && prev.height === height ? prev : { width, height }
    })
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(target)
    return () => observer.disconnect()
  }, [containerRef])

  const ratio = previewRatioOf(aspectRatio)
  const stageSize = React.useMemo<StageSize | null>(() => {
    const size = fitPreviewStageSize({
      containerWidth: room.width,
      containerHeight: room.height,
      ratioWidth: ratio.width,
      ratioHeight: ratio.height,
    })
    return size.width > 0 ? size : null
  }, [ratio.height, ratio.width, room.height, room.width])

  return { room, stageSize }
}

export type PreviewTextEditorProps = {
  selectedIds: readonly string[]
  editingId: string
  editingDraft: string
  onDraft: (text: string) => void
  onCommit: (id: string) => void
  onCancel: () => void
  onSelect: (id: string) => void
  onBeginEdit: (id: string, text: string) => void
  onTransform: (id: string, patch: { position?: { x: number; y: number }; scale?: number }) => void
}

export type PreviewScreeningStageProps = {
  timeline: TimelineState
  playheadFrame: number
  playing: boolean
  aspectRatio: PreviewAspectRatio
  resolution: CompositionResolution
  fps?: number
  seekEpoch?: number
  volume: number
  muted: boolean
  compact?: boolean
  livePlayheadSource?: 'store' | 'prop'
  mediaClockRef?: React.MutableRefObject<PreviewVideoMediaClockBridge>
  onPlaybackStop: () => void
  onPlaybackResume: () => void
  renderPlaybackFailure?: (raw: string) => React.ReactNode
  roomRef?: React.RefObject<HTMLDivElement | null>
  roomClassName?: string
  roomStyle?: React.CSSProperties
  stageClassName?: string
  stageAttributes?: Record<string, string | boolean | undefined>
  emptyBackground?: string
  emptyCover?: React.ReactNode
  roomOverlay?: React.ReactNode
  audioSlots?: readonly AudioSlot[]
  onAudioDurationChange?: (key: string, media: HTMLAudioElement) => void
  textEditor?: PreviewTextEditorProps
  onStageClick?: React.MouseEventHandler<HTMLDivElement>
  onStagePointerDown?: (
    event: React.PointerEvent<HTMLDivElement>,
    context: { visibleMediaClip: TimelineClip | undefined; stageSize: StageSize | null },
  ) => void
  onLayoutChange?: (info: { room: StageSize; stageSize: StageSize | null; visibleMediaClip: TimelineClip | undefined; hasMedia: boolean }) => void
}

export function PreviewScreeningStage({
  timeline,
  playheadFrame,
  playing,
  aspectRatio,
  resolution,
  fps: explicitFps,
  seekEpoch = 0,
  volume,
  muted,
  compact = false,
  livePlayheadSource = 'store',
  mediaClockRef,
  onPlaybackStop,
  onPlaybackResume,
  renderPlaybackFailure,
  roomRef: externalRoomRef,
  roomClassName,
  roomStyle,
  stageClassName,
  stageAttributes,
  emptyBackground = 'var(--nomi-paper)',
  emptyCover,
  roomOverlay,
  audioSlots,
  onAudioDurationChange,
  textEditor,
  onStageClick,
  onStagePointerDown,
  onLayoutChange,
}: PreviewScreeningStageProps): JSX.Element {
  const internalRoomRef = React.useRef<HTMLDivElement | null>(null)
  const roomRef = externalRoomRef ?? internalRoomRef
  const fps = Math.max(1, explicitFps ?? (timeline.fps || 30))
  const ratio = previewRatioOf(aspectRatio)
  const isEmpty = isTimelineBlank(timeline)
  const { room, stageSize } = useFittedStageSize(roomRef, aspectRatio)
  const playable = usePlayableTimeline(timeline)
  const shownFrame = shownFrameAt(timeline, playheadFrame)
  const { plan, hasMedia, visibleMediaClip } = usePreviewStagePlan(playable, shownFrame, playing)
  const filmSize = React.useMemo(() => frameSize(resolution, aspectRatio), [aspectRatio, resolution])
  const { tracks, textClips } = timeline
  const drawnText = React.useMemo(
    () => textClips.length > 0 ? drawnTextClips({ tracks, textClips }, filmSize.width, filmSize.height) : EMPTY_TEXT_CLIPS,
    [tracks, textClips, filmSize.width, filmSize.height],
  )
  const activeTextClips = drawnText.length > 0
    ? resolveActiveTextClipsAtFrame({ textClips: drawnText }, shownFrame)
    : EMPTY_TEXT_CLIPS

  React.useLayoutEffect(() => {
    onLayoutChange?.({ room, stageSize, visibleMediaClip, hasMedia })
  }, [hasMedia, onLayoutChange, room, stageSize, visibleMediaClip])

  const stageStyle: React.CSSProperties = {
    backgroundColor: isEmpty ? emptyBackground : filmFrame.background,
    aspectRatio: ratio.css,
    ...(stageSize ? { width: `${stageSize.width}px`, height: `${stageSize.height}px` } : null),
  }

  return (
    <div
      ref={roomRef}
      className={cn(
        compact
          ? 'relative flex aspect-video w-full items-center justify-center overflow-hidden'
          : 'grid min-h-0 w-full flex-1 place-items-center [&:fullscreen]:bg-black',
        roomClassName,
      )}
      style={{
        ...(compact ? { backgroundColor: isEmpty ? emptyBackground : filmFrame.background } : null),
        ...roomStyle,
      }}
    >
      <div
        className={cn(
          'relative overflow-hidden',
          compact
            ? (!stageSize && (ratio.width / ratio.height > 16 / 9 ? 'w-full' : 'h-full'))
            : 'workbench-preview-player__stage max-w-full max-h-full grid place-items-center rounded-field cursor-default touch-none',
          !compact && hasMedia && 'cursor-grab active:cursor-grabbing',
          stageClassName,
        )}
        {...stageAttributes}
        data-aspect-ratio={ratio.value}
        data-has-media={hasMedia ? 'true' : 'false'}
        style={stageStyle}
        onClick={onStageClick}
        onPointerDown={onStagePointerDown ? (event) => onStagePointerDown(event, { visibleMediaClip, stageSize }) : undefined}
      >
        {!compact ? (
          <div className="workbench-preview-player__canvas absolute inset-0 grid place-items-center pointer-events-none" aria-hidden={hasMedia ? 'true' : 'false'}>
            {!hasMedia ? <PlayheadNotice clip={visibleMediaClip} empty={isEmpty} /> : null}
          </div>
        ) : null}
        {!hasMedia ? emptyCover : null}
        <PreviewVideoStage
          aspectRatio={aspectRatio}
          plan={plan}
          fps={fps}
          seekEpoch={seekEpoch}
          mediaClockRef={mediaClockRef}
          stageSize={stageSize}
          compact={compact}
          volume={volume}
          muted={muted}
          livePlayheadSource={livePlayheadSource}
          onPlaybackStop={onPlaybackStop}
          onPlaybackResume={onPlaybackResume}
          renderPlaybackFailure={renderPlaybackFailure}
        />
        {audioSlots?.map(({ key, clip }) => (
          <PreviewAudioTrack
            key={key}
            onDurationChange={(event) => onAudioDurationChange?.(key, event.currentTarget)}
            clip={clip}
            playing={playing}
            playheadFrame={playheadFrame}
            fps={fps}
            seekEpoch={seekEpoch}
            volume={volume}
            muted={muted}
          />
        ))}
        {textEditor ? (
          stageSize && activeTextClips.length > 0 ? (
            <PreviewTextLayer
              clips={[...activeTextClips]}
              frame={filmSize}
              stage={stageSize}
              selectedIds={textEditor.selectedIds}
              editingId={textEditor.editingId}
              editingDraft={textEditor.editingDraft}
              playing={playing}
              onDraft={textEditor.onDraft}
              onCommit={textEditor.onCommit}
              onCancel={textEditor.onCancel}
              onSelect={textEditor.onSelect}
              onBeginEdit={textEditor.onBeginEdit}
              onTransform={textEditor.onTransform}
            />
          ) : null
        ) : activeTextClips.length > 0 ? (
          <PreviewReadOnlyTextLayer clips={activeTextClips} frame={filmSize} />
        ) : null}
      </div>
      {compact && !hasMedia ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <PlayheadNotice clip={visibleMediaClip} empty={isEmpty} compact />
        </div>
      ) : null}
      {roomOverlay}
    </div>
  )
}
