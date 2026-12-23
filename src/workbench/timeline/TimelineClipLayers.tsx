import React, { type JSX } from 'react'
import { IconVolumeOff } from '@tabler/icons-react'
import useSWRImmutable from 'swr/immutable'
import { cn } from '../../utils/cn'
import { NomiImage } from '../../design/media'
import { ICON_TIERS } from '../../design/iconTiers'
import { useFilmstrip } from '../../media/useFilmstrip'
import { readVideoHasSound } from '../../media/videoDurationProbe'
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
/** 更长的素材整个解开要占几百兆内存，不解，也就不画线。 */
const LONGEST_DECODED_SECONDS = 20 * 60

/**
 * 这一段的声音画成什么：
 * · `none` 不留声音那一层（图片、没有声轨的视频；视频还没读完也先不留）；
 * · `reading` 配乐还没读完，先留着底；
 * · `drawn` 画波形，真静音是一条平线；
 * · `unreadable` 有声音但波形没读出来（太长没解、解不了），留着底、不画线，停上去说一句。
 */
type ClipSound = { barCount: number; wave: 'none' | 'reading' | 'drawn' | 'unreadable' }

export function useClipSound(clip: TimelineClip, fps: number): ClipSound {
  const seconds = clip.frameCount / fps
  const barCount = Math.max(8, Math.round(seconds * PEAKS_PER_SECOND))
  const url = clip.type === 'image' ? '' : clip.url || ''
  const tooLong = seconds > LONGEST_DECODED_SECONDS
  const decoded = useAudioPeaks(tooLong ? '' : url, barCount)
  const peaks = tooLong ? null : decoded
  // 视频画不出波形，可能只是没有声轨：问过放得出声音才留那一层。
  const hasSound = useSWRImmutable(clip.type === 'video' && url && peaks === null ? (['video-has-sound', url] as const) : null, ([, source]) => readVideoHasSound(source)).data
  if (peaks) return { barCount, wave: 'drawn' }
  if (clip.type === 'audio') return { barCount, wave: peaks === null ? 'unreadable' : 'reading' }
  return { barCount, wave: hasSound ? 'unreadable' : 'none' }
}

export function TimelineClipWave({ clip, left, width, height, sound }: LayerProps & { sound: ClipSound }): JSX.Element {
  const slice = useVisibleSlice(left, width)
  const muted = clip.audio?.muted === true
  const at = (px: number) => (clip.offsetStartFrame + (px / width) * clipVisibleFrames(clip)) / Math.max(1, clip.frameCount)
  return (
    <div
      className={cn('absolute inset-x-0 bottom-0', muted ? 'text-nomi-ink-30' : clip.type === 'audio' ? 'text-workbench-audio-wave' : 'text-workbench-video-wave')}
      style={{ height }}
      data-clip-layer="wave"
      data-wave={sound.wave}
      data-muted={muted}
    >
      {sound.wave === 'drawn' && slice.to > slice.from ? (
        <div className="absolute inset-y-0" style={{ left: slice.from }}>
          <AudioPeakWaveform variant="strip" audioUrl={clip.url || ''} barCount={sound.barCount} from={at(slice.from)} to={at(slice.to)} width={slice.to - slice.from} height={height} />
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
