import React, { type JSX } from 'react'
import { IconAlertTriangle, IconScissors, IconVolumeOff } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { WorkbenchButton } from '../../design/actions'
import { NomiImage } from '../../design/media'
import { ICON_TIERS } from '../../design/iconTiers'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../design/tooltip'
import { useFilmstrip } from '../../media/useFilmstrip'
import { AudioPeakWaveform } from '../generationCanvas/nodes/render/AudioPeakWaveform'
import type { TimelineClipName } from '../generation/list/storyboardLabels'
import { clipHoldFrames, clipVisibleFrames } from './kernel/timelineGeometry'
import { CLIP_HANDLES_MIN_WIDTH, textWidth, timelineClipFace } from './timelineClipFace'
import { filmstripCell, resolveTimelineClipPreviewMedia } from './timelineClipPreview'
import type { TimelineClip } from './timelineTypes'
import type { ClipSound } from './useClipSound'
import type { ClipState } from './useClipState'
import { useHiddenLeft, useHiddenRight, useMediaViewport, useVisibleSlice } from './timelineViewport'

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

/** 占满剪点是默认行为。只有点动作才收掉停格，说明本身仍可以拖片段。
 * 片上放得下什么摆什么：都放得下就都在；窄了先收按钮、留「停格几秒」；再窄什么都不画。收起的按钮停到片段上才出来。
 * `head`：只有一行的片段（叠层）名字和这句话同一行，要让开名字。 */
export function TimelineHoldNotice({ left, width, top, height, head, message, action, onShorten }: {
  left: number; width: number; top: number; height: number; head?: TimelineClipName
  message: string; action: string; onShorten: () => void
}): JSX.Element {
  const hiddenLeft = useHiddenLeft(left, width)
  const hiddenRight = useHiddenRight(left, width)
  const span = width - hiddenLeft - hiddenRight
  // 小图加镜号（或标题开头）连两边的空。
  const lead = head ? THUMB_WIDTH + 18 + Math.min(textWidth(head.shot || head.title), 60) : 0
  const room = span - Math.max(32, lead + 6)
  const both = textWidth(message) + textWidth(action) + 38 <= room
  const words = both || textWidth(message) + 16 <= room
  // 居中会压到名字时，改在名字右边居中；压不到就还在正中间。
  const clear = words && (span - textWidth(message) - (both ? textWidth(action) + 38 : 16)) / 2 < lead ? lead : 0
  return (
    <div className="pointer-events-none absolute flex items-center justify-center" style={{ top, height, left: hiddenLeft + clear, right: hiddenRight }}>
      <div className={cn('flex items-center gap-2 whitespace-nowrap rounded-nomi-sm text-micro font-medium tabular-nums text-nomi-media-ink', words && 'bg-nomi-overlay-chip-strong p-0.5 pl-2', words && !both && 'py-1 pr-2 group-hover/tlclip:p-0.5')}>
        {words ? <span className={cn(!both && 'group-hover/tlclip:hidden')}>{message}</span> : null}
        <WorkbenchButton
          size="xs" iconTier="corner" data-shorten-hold aria-label={action} aria-description={message}
          className={cn('h-5 px-1.5 font-semibold', both ? 'pointer-events-auto'
            : 'pointer-events-none absolute opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover/tlclip:pointer-events-auto group-hover/tlclip:static group-hover/tlclip:opacity-100')}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => { event.stopPropagation(); onShorten() }}
        >
          {textWidth(action) + 16 <= room ? action : <IconScissors aria-hidden="true" />}
        </WorkbenchButton>
      </div>
    </div>
  )
}

export function TimelineClipWave({ clip, left, width, height, sound }: LayerProps & { sound: ClipSound }): JSX.Element {
  const slice = useVisibleSlice(left, width)
  const muted = clip.audio?.muted === true
  const holdFrames = clipHoldFrames(clip)
  const frames = clipVisibleFrames(clip)
  const to = holdFrames ? Math.min(slice.to, width * (frames - holdFrames) / frames) : slice.to
  const at = (px: number) => (clip.offsetStartFrame + (px / width) * frames) / Math.max(1, clip.frameCount)
  return (
    <div
      className={cn('absolute inset-x-0 bottom-0', muted ? 'text-nomi-ink-30' : clip.type === 'audio' ? 'text-workbench-audio-wave' : 'text-workbench-video-wave')}
      style={{ height }}
      data-clip-layer="wave"
      data-wave={sound.wave}
      data-muted={muted}
    >
      {sound.wave === 'drawn' && to > slice.from ? (
        <div className="absolute inset-y-0" style={{ left: slice.from }}>
          <AudioPeakWaveform variant="strip" peaks={sound.peaks} from={at(slice.from)} to={at(to)} width={to - slice.from} height={height} />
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
    const tile = height * filmstrip.tileAspect
    // 只放得下一小条时露出画面中间，不露左边缘。
    const shift = width < tile / 2 ? (width - tile) / 2 : 0
    const framesPerPixel = clipVisibleFrames(clip) / width
    const lastMoving = clipVisibleFrames(clip) - clipHoldFrames(clip) - 1
    picture = Array.from({ length: Math.max(0, Math.ceil(slice.to / tile) - Math.floor(slice.from / tile)) }, (_, offset) => {
      const index = Math.floor(slice.from / tile) + offset
      const sourceFrame = clip.offsetStartFrame + Math.min(lastMoving, (index + 0.5) * tile * framesPerPixel)
      return <span key={index} className="absolute inset-y-0 bg-no-repeat" style={{ left: shift + index * tile, width: tile + 0.5, ...filmstripCell(filmstrip, clip, sourceFrame) }} />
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

/** 和前一段叠着的那几帧：左下是前一段还没退完的最后一格，蒙一层白，夜戏里也看得出；右上是这一段。没有前一段就是从黑场进来。 */
export function TimelineClipDissolve({ from, left, width, top, height }: { left: number; from: TimelineClip | undefined; width: number; top: number; height: number }): JSX.Element {
  const url = from?.type === 'video' ? from.url : ''
  useMediaViewport(url, React.useCallback(() => ({ left, width }), [left, width]))
  const filmstrip = useFilmstrip(url)
  const still = from ? resolveTimelineClipPreviewMedia(from) : null
  const last = from && filmstrip?.status === 'ready'
    ? { width: height * filmstrip.tileAspect, ...filmstripCell(filmstrip, from, from.offsetStartFrame + clipVisibleFrames(from) - clipHoldFrames(from) - 1) }
    : still?.kind === 'image' ? { width, backgroundImage: `url(${JSON.stringify(still.src)})`, backgroundSize: 'auto 100%' } : undefined
  return (
    <div className="pointer-events-none absolute left-0 overflow-hidden" style={{ top, width, height }} data-timeline-dissolve aria-hidden="true">
      <div className={cn('absolute inset-0 [clip-path:polygon(0_0,0_100%,100%_100%)]', from ? 'bg-nomi-ink-20' : 'bg-nomi-overlay-chip-strong')}>
        {last ? <span className="absolute inset-y-0 left-0 bg-no-repeat" style={last} /> : null}
        {from ? <span className="absolute inset-0 bg-nomi-media-ink/35" /> : null}
      </div>
      <svg className="absolute inset-0 fill-none stroke-nomi-media-ink" width={width} height={height}>
        <path d={`M0 0L${width} ${height}`} strokeWidth="1.75" />
        <path d={`M.5 0V${height}M${width - 0.5} 0V${height}`} strokeOpacity="0.9" />
      </svg>
    </div>
  )
}

const THUMB_WIDTH = 24

export function TimelineClipHead({ clip, name, duration, left, width, height, selected, state, thumb = false }: LayerProps & {
  name: TimelineClipName
  duration: string
  selected: boolean
  state: ClipState
  /** 只有一条、画不下画面的行：名字前面放一格小图。 */
  thumb?: boolean
}): JSX.Element {
  const hiddenLeft = useHiddenLeft(left, width)
  const hiddenRight = useHiddenRight(left, width)
  const muted = clip.audio?.muted === true
  // 选中时两边让出把手；太窄没有把手就不用让。
  const padding = selected && width >= CLIP_HANDLES_MIN_WIDTH ? 11 : 6
  const iconRoom = ICON_TIERS.corner.size + 6
  // 没生成出来、文件不在了：同一个样子，名字条变红。还没有画面只改字。
  const alarm = state.wrong
  const still = thumb && width - hiddenLeft - hiddenRight >= THUMB_WIDTH + 2 * padding ? resolveTimelineClipPreviewMedia(clip) : null
  const face = timelineClipFace({ name, duration, width: width - hiddenLeft - hiddenRight, padding, reserved: (still ? THUMB_WIDTH + 6 : 0) + (muted ? iconRoom : 0) + (alarm ? iconRoom : 0), notice: alarm || state.kind === 'absent' ? state.title : '' })
  const centered = face.mode === 'number'
  return (
    <div
      className={cn(
        'absolute inset-x-0 top-0 flex items-center whitespace-nowrap text-micro font-semibold leading-4',
        alarm ? 'bg-nomi-danger-soft text-nomi-danger-ink' : selected ? 'bg-nomi-ink text-nomi-paper' : cn('text-nomi-ink', clip.type === 'audio' ? 'bg-workbench-audio-head' : 'bg-workbench-video-head'),
        centered && 'justify-center',
      )}
      style={{ height, paddingInline: centered ? 0 : padding }}
      data-clip-layer="head"
      data-clip-name-mode={face.mode}
    >
      {/* 名字贴着看得见的左边，时长贴着看得见的右边：片段哪一头滚出屏幕，两样都还在。 */}
      <span className="sticky flex flex-none items-center gap-1.5" style={{ left: `calc(var(--workbench-timeline-label-width) + ${centered ? 0 : padding}px)` }}>
        {still ? <span className="h-[18px] flex-none overflow-hidden rounded-nomi-sm bg-nomi-ink-10" style={{ width: THUMB_WIDTH }}>{still.kind === 'image' ? <NomiImage className="block h-full w-full object-cover" src={still.src} alt="" /> : null}</span> : null}
        {alarm && face.mode !== 'none' && !centered ? <IconAlertTriangle {...ICON_TIERS.corner} className="flex-none" aria-hidden="true" /> : null}
        {face.text ? <span className="truncate" style={{ maxWidth: centered ? undefined : face.textRoom }}>{face.text}</span> : null}
        {muted && face.mode !== 'none' && !centered ? <IconVolumeOff {...ICON_TIERS.corner} className="flex-none" aria-hidden="true" /> : null}
      </span>
      {face.showDuration ? <><span className="flex-1" /><span className={cn('sticky flex-none font-medium tabular-nums', !alarm && !selected && 'text-nomi-ink-80')} style={{ right: padding }}>{duration}</span></> : null}
    </div>
  )
}

/** 拖着的时候「落到哪」那句话，全时间轴一个样子：从素材面板拖进来和在时间轴里挪动 / 复制都用它。 */
export function TimelineDragHint({ offset = 0, children }: { offset?: number; children: React.ReactNode }): JSX.Element {
  return (
    <span className="pointer-events-none absolute left-1.5 top-1/2 z-30 -translate-y-1/2 whitespace-nowrap rounded-nomi-sm bg-nomi-ink px-2 py-[3px] text-caption leading-[18px] tabular-nums text-nomi-paper" style={{ marginLeft: offset }} data-timeline-track-feedback>
      {children}
    </span>
  )
}
