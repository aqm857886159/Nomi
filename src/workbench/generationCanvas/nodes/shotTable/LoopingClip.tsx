import { type JSX } from 'react'
import { IconPlayerPlayFilled } from '@tabler/icons-react'
import { buildVideoPlaybackUrl } from '../../../../media/videoPlaybackUrl'
import { cn } from '../../../../utils/cn'

/** 一段片子静音循环播；给了 range 只播那一段（原片里的这一镜）。只在这一行被指着时挂上，表里同时最多两段。 */
export function LoopingClip({ url, range }: { url: string; range?: { start: number; end: number } }): JSX.Element {
  const start = range?.start ?? 0
  const rewind = (video: HTMLVideoElement): void => { video.currentTime = start; void video.play().catch(() => undefined) }
  return <video src={buildVideoPlaybackUrl(url)} muted autoPlay playsInline className="absolute inset-0 size-full object-cover"
    onLoadedMetadata={event => rewind(event.currentTarget)} onEnded={event => rewind(event.currentTarget)}
    onTimeUpdate={event => { if (range && event.currentTarget.currentTime >= range.end) rewind(event.currentTarget) }} />
}

/** 播放角标不用滤镜投影（Windows 上首次绘制要现编译着色器），描一圈半透明的边托住对比度。 */
export function PlayMark({ large, onPicture }: { large: boolean; onPicture: boolean }): JSX.Element {
  return <IconPlayerPlayFilled aria-hidden="true" className={cn('pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2', large ? 'size-[26px]' : 'size-3.5',
    onPicture ? 'text-nomi-media-ink [paint-order:stroke] [stroke-linejoin:round] [stroke-width:3px] [stroke:var(--nomi-scrim)]' : 'text-nomi-ink-40')} />
}
