import React, { type JSX } from 'react'
import { IconVolumeOff } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { NomiImage } from '../../design/media'
import { ICON_TIERS } from '../../design/iconTiers'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../design/tooltip'
import { useFilmstrip } from '../../media/useFilmstrip'
import { AudioPeakWaveform } from '../generationCanvas/nodes/render/AudioPeakWaveform'
import type { TimelineClipName } from '../generation/list/storyboardLabels'
import { clipVisibleFrames } from './kernel/timelineGeometry'
import { TimelineGenerationFeedback } from './TimelineGenerationFeedback'
import { CLIP_HANDLES_MIN_WIDTH, timelineClipFace } from './timelineClipFace'
import { resolveTimelineClipPreviewMedia } from './timelineClipPreview'
import type { TimelineClip } from './timelineTypes'
import type { ClipSound } from './useClipSound'
import { useHiddenLeft, useVisibleSlice } from './timelineViewport'

type LayerProps = {
  clip: TimelineClip
  /** 这一段在轨道里的左边和宽（像素）。 */
  left: number
  width: number
  height: number
}

/** 提示要装在片段那个 div 上的东西（指针事件、ref、读屏说明），由 `ClipHint` 递进来。 */
export type ClipHintTarget = React.ComponentPropsWithRef<'div'>

/** 片段和字幕停上去的那句提示。按下就收，指针离开再回来才会再弹：拖、裁、右键菜单开着的时候都不冒出来挡视线。 */
export function ClipHint({ hint, children }: { hint: string; children: JSX.Element }): JSX.Element {
  const [open, setOpen] = React.useState(false)
  const pressed = React.useRef(false)
  return (
    <Tooltip open={open} onOpenChange={(next) => setOpen(next && !pressed.current)}>
      <TooltipTrigger asChild onPointerDownCapture={() => { pressed.current = true; setOpen(false) }} onPointerLeave={() => { pressed.current = false }}>{children}</TooltipTrigger>
      <TooltipContent side="bottom" align="start">{hint}</TooltipContent>
    </Tooltip>
  )
}

type ClipHandleProps = {
  edge: 'left' | 'right'
  label: string
  /** 名字条多高：没选中时把手从它下面画起，不压名字。 */
  height: number
  selected: boolean
  /** 段够宽，画得下两边的把手。 */
  shown: boolean
  splitMode: boolean
  width: number
  /** 从把手往里还能抓多宽。 */
  grab: number
  onTrim: (event: React.PointerEvent<HTMLButtonElement>, edge: 'left' | 'right') => void
}

/** 把手看得见的那条宽 8，能抓的地方每侧 16；窄段各让出三分之一，中间留给点选和拖动。 */
export const TimelineClipHandle = React.memo(function TimelineClipHandle({ edge, label, height, selected, shown, splitMode, width, grab, onTrim }: ClipHandleProps): JSX.Element {
  const left = edge === 'left'
  return (
    <button
      type="button"
      tabIndex={selected ? 0 : -1}
      aria-hidden={selected ? undefined : true}
      className={cn(
        'workbench-timeline-clip__handle',
        'absolute inset-y-0 z-[2] m-0 border-0 bg-transparent p-0 appearance-none cursor-ew-resize',
        'after:absolute after:inset-y-0 after:w-[var(--timeline-grab)]',
        left ? 'workbench-timeline-clip__handle--left left-0 after:left-full' : 'workbench-timeline-clip__handle--right right-0 after:right-full',
        // 选中时两边都亮；没选中时指针靠近哪一侧亮哪一侧。命中不依赖「先选中」。
        shown && selected ? 'opacity-100' : 'opacity-0',
        shown && !splitMode && (left
          ? 'focus-visible:opacity-100 group-hover/tlclip:group-data-[near=left]/tlclip:opacity-100'
          : 'focus-visible:opacity-100 group-hover/tlclip:group-data-[near=right]/tlclip:opacity-100'),
        // 剪刀模式：点击 = 在光标处分割，边缘的手柄不抢这一下。
        splitMode && 'pointer-events-none',
      )}
      style={{ width, '--timeline-grab': `${grab}px` } as React.CSSProperties}
      aria-label={label}
      onPointerDown={(event) => onTrim(event, edge)}
    >
      {/* 整条都抓得住；没选中时从名字条下面画起，不压名字。 */}
      <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-nomi-ink" style={{ top: selected ? 0 : height }} aria-hidden="true" />
      <span className={cn('pointer-events-none absolute bottom-0 w-px bg-nomi-paper', left ? '-right-px' : '-left-px')} style={{ top: height }} aria-hidden="true" />
      <span className="pointer-events-none absolute left-[3px] top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-nomi-ink-30" aria-hidden="true" />
    </button>
  )
})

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
          <AudioPeakWaveform variant="strip" peaks={sound.peaks} from={at(slice.from)} to={at(slice.to)} width={slice.to - slice.from} height={height} />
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
  const face = timelineClipFace({ name, duration, width: width - hidden, padding, reserved: muted ? ICON_TIERS.corner.size + 6 : 0 })
  const centered = face.mode === 'number'
  return (
    <div
      className={cn(
        'absolute inset-x-0 top-0 flex items-center whitespace-nowrap text-micro font-semibold leading-4',
        selected ? 'bg-nomi-ink text-nomi-paper' : cn('text-nomi-ink', clip.type === 'audio' ? 'bg-workbench-audio-head' : 'bg-workbench-video-head'),
        centered && 'justify-center',
      )}
      style={{ height, paddingInline: centered ? 0 : padding }}
      data-clip-layer="head"
      data-clip-name-mode={face.mode}
    >
      {/* 名字和时长一起贴在看得见的左边：片段右头滚出屏幕，照样看得到多长。 */}
      <span className="sticky flex flex-none items-center gap-1.5" style={{ left: `calc(var(--workbench-timeline-label-width) + ${centered ? 0 : padding}px)` }}>
        {face.text ? <span className="truncate" style={{ maxWidth: centered ? undefined : face.textRoom }}>{face.text}</span> : null}
        {muted && face.mode !== 'none' && !centered ? <IconVolumeOff {...ICON_TIERS.corner} className="flex-none" aria-hidden="true" /> : null}
        <TimelineGenerationFeedback nodeId={clip.sourceNodeId} />
        {face.showDuration ? <span className={cn('flex-none font-medium tabular-nums', selected ? 'text-nomi-paper' : 'text-nomi-ink-80')}>{duration}</span> : null}
      </span>
    </div>
  )
}
