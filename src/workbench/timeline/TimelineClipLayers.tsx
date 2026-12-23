import React, { type JSX } from 'react'
import { IconVolumeOff } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { NomiImage } from '../../design/media'
import { ICON_TIERS } from '../../design/iconTiers'
import { useFilmstrip } from '../../media/useFilmstrip'
import { AudioPeakWaveform, useAudioPeaks } from '../generationCanvas/nodes/render/AudioPeakWaveform'
import type { TimelineClipName } from '../generation/list/storyboardLabels'
import { clipVisibleFrames } from './kernel/timelineGeometry'
import { TimelineGenerationFeedback } from './TimelineGenerationFeedback'
import { CLIP_HANDLES_MIN_WIDTH, timelineClipFace } from './timelineClipFace'
import { resolveTimelineClipPreviewMedia } from './timelineClipPreview'
import type { TimelineClip } from './timelineTypes'
import { useHiddenLeft, useVisibleSlice } from './timelineViewport'

type LayerProps = {
  clip: TimelineClip
  /** 这一段在轨道里的左边和宽（像素）。 */
  left: number
  width: number
  height: number
}

/** 波形每秒取多少个点：再密肉眼也分不出。 */
const PEAKS_PER_SECOND = 24
/** 更长的素材整个解开要占几百兆内存，不解，画平线。 */
const LONGEST_DECODED_SECONDS = 20 * 60

/** 这一段有没有声音可画。视频要真解出声音才算有；还没解完、没有声轨都不留空条。 */
export function useClipSound(clip: TimelineClip, fps: number): { barCount: number; decoded: boolean; audible: boolean } {
  const seconds = clip.frameCount / fps
  const barCount = Math.max(8, Math.round(seconds * PEAKS_PER_SECOND))
  const tooLong = seconds > LONGEST_DECODED_SECONDS
  const decoded = Boolean(useAudioPeaks(clip.type === 'image' || tooLong ? '' : clip.url || '', barCount)?.decoded)
  return { barCount, decoded, audible: clip.type === 'audio' || decoded || (clip.type === 'video' && tooLong) }
}

export function TimelineClipWave({ clip, left, width, height, barCount, decoded }: LayerProps & { barCount: number; decoded: boolean }): JSX.Element {
  const slice = useVisibleSlice(left, width)
  const muted = clip.audio?.muted === true
  const at = (px: number) => (clip.offsetStartFrame + (px / width) * clipVisibleFrames(clip)) / Math.max(1, clip.frameCount)
  return (
    <div
      className={cn('absolute inset-x-0 bottom-0', muted ? 'text-nomi-ink-30' : clip.type === 'audio' ? 'text-workbench-audio-wave' : 'text-workbench-video-wave')}
      style={{ height }}
      data-clip-layer="wave"
      data-wave-decoded={decoded}
      data-muted={muted}
    >
      {slice.to > slice.from ? (
        <div className="absolute inset-y-0" style={{ left: slice.from }}>
          <AudioPeakWaveform variant="strip" audioUrl={decoded ? clip.url || '' : ''} barCount={barCount} from={at(slice.from)} to={at(slice.to)} width={slice.to - slice.from} height={height} />
        </div>
      ) : null}
    </div>
  )
}

/** 画面层：视频按原比例一格一格铺，每格是它所在那一刻的真画面，裁剪就是换一截；图片原比例重复。 */
export function TimelineClipPicture({ clip, left, width, height, top }: LayerProps & { top: number }): JSX.Element {
  const slice = useVisibleSlice(left, width)
  const filmstrip = useFilmstrip(clip.type === 'video' ? clip.url : '')
  const still = resolveTimelineClipPreviewMedia(clip)
  const [stillLoaded, setStillLoaded] = React.useState('')
  let picture: React.ReactNode = null
  if (filmstrip?.status === 'ready') {
    const { url, tiles, tileAspect } = filmstrip
    const tile = height * tileAspect
    // 只放得下一小条时露出画面中间，不露左边缘。
    const shift = width < tile / 2 ? (width - tile) / 2 : 0
    const framesPerPixel = clipVisibleFrames(clip) / width
    picture = Array.from({ length: Math.max(0, Math.ceil(slice.to / tile) - Math.floor(slice.from / tile)) }, (_, offset) => {
      const index = Math.floor(slice.from / tile) + offset
      const sourceFrame = clip.offsetStartFrame + Math.min(width, (index + 0.5) * tile) * framesPerPixel
      const shown = Math.min(tiles - 1, Math.floor((sourceFrame / Math.max(1, clip.frameCount)) * tiles))
      return (
        <span
          key={index}
          className="absolute inset-y-0 bg-no-repeat"
          style={{ left: shift + index * tile, width: tile + 0.5, backgroundImage: `url(${JSON.stringify(url)})`, backgroundSize: `${tiles * 100}% 100%`, backgroundPosition: `${(shown / (tiles - 1)) * 100}% 0` }}
        />
      )
    })
  } else if (still.kind === 'image') {
    picture = (
      <div className="absolute inset-0 bg-repeat-x" style={stillLoaded === still.src ? { backgroundImage: `url(${JSON.stringify(still.src)})`, backgroundSize: 'auto 100%' } : undefined}>
        <NomiImage className="block h-full w-auto max-w-none" src={still.src} alt="" onLoad={() => setStillLoaded(still.src)} />
      </div>
    )
  }
  return <div className="absolute inset-x-0 overflow-hidden bg-nomi-ink-10" style={{ top, height }} data-clip-layer="picture" aria-hidden="true">{picture}</div>
}

export function TimelineClipHead({ clip, name, duration, left, width, height, selected }: LayerProps & { name: TimelineClipName; duration: string; selected: boolean }): JSX.Element {
  const hidden = useHiddenLeft(left, width)
  const muted = clip.audio?.muted === true
  // 选中时两边让出把手；太窄没有把手就不用让。
  const padding = selected && width >= CLIP_HANDLES_MIN_WIDTH ? 11 : 6
  const face = timelineClipFace({ name, duration, width: width - hidden, padding, reserved: muted ? ICON_TIERS.corner.size + 4 : 0 })
  const centered = face.mode === 'number'
  return (
    <div
      className={cn(
        'absolute inset-x-0 top-0 flex items-center gap-1 whitespace-nowrap text-micro font-semibold leading-4',
        selected ? 'bg-nomi-ink text-nomi-paper' : cn('text-nomi-ink', clip.type === 'audio' ? 'bg-workbench-audio-head' : 'bg-workbench-video-head'),
        centered && 'justify-center',
      )}
      style={{ height, paddingInline: centered ? 0 : padding }}
      data-clip-layer="head"
      data-clip-name-mode={face.mode}
    >
      {face.text ? (
        <span
          className="sticky flex-none truncate"
          style={{ left: `calc(var(--workbench-timeline-label-width) + ${centered ? 0 : padding}px)`, maxWidth: centered ? undefined : face.textRoom }}
        >
          {face.text}
        </span>
      ) : null}
      {muted && face.mode !== 'none' && !centered ? <IconVolumeOff {...ICON_TIERS.corner} className="flex-none" aria-hidden="true" /> : null}
      <TimelineGenerationFeedback nodeId={clip.sourceNodeId} />
      {face.showDuration ? (
        <span className={cn('ml-auto flex-none pl-1 font-medium tabular-nums', selected ? 'text-nomi-paper' : 'text-nomi-ink-80')}>{duration}</span>
      ) : null}
    </div>
  )
}
