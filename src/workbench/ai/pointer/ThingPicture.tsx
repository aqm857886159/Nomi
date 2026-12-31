import React, { type JSX } from 'react'
import { useFilmstrip } from '../../../media/useFilmstrip'
import { cn } from '../../../utils/cn'
import type { RegionRect } from '../../../../electron/shared/imageRegion'
import { filmstripCell, resolveTimelineClipPreviewMedia } from '../../timeline/timelineClipPreview'
import { usePlayableClip } from '../../timeline/timelinePlaybackUrl'
import type { TimelineClip } from '../../timeline/timelineTypes'
import { croppedPicture } from './croppedPicture'

/** 多高；给了 `widest` 就是大图：横图宽到那儿就矮下来，免得盖住半边面板。 */
export type PictureSize = Readonly<{ height: number; widest?: number }>
/** 小图最窄、最宽是它高的几倍：再瘦高的图也认得出，再宽的也不把一句话撑开。大图不夹、一点不裁：框是按整张图画上去的，裁了就歪。 */
const limitsFor = ({ widest }: PictureSize, height: number): Readonly<{ min: number; max: number }> =>
  widest === undefined ? { min: height * 0.7, max: height * 1.8 } : { min: 0, max: Infinity }
const heightFor = ({ height, widest = Infinity }: PictureSize, aspect: number): number => Math.min(height, widest / aspect)

const WHOLE: RegionRect = { x: 0, y: 0, width: 1, height: 1 }

/** 一张图里的那一块（不给 `box` 就是整张）。图没读出来之前先占住位置，不跳。 */
export function StillPicture({ src, box = WHOLE, size, className }: { src: string; box?: RegionRect; size: PictureSize; className?: string }): JSX.Element {
  const [aspect, setAspect] = React.useState(1)
  const image = React.useRef<HTMLImageElement>(null)
  const measure = React.useCallback((): void => {
    const { naturalWidth = 0, naturalHeight = 0 } = image.current ?? {}
    if (naturalHeight) setAspect(naturalWidth / naturalHeight)
  }, [])
  // 指的东西就在屏上，它那张图早读好了：头一次画出来就按它的比例、带着画面，不先灰一块、也不先窄后宽。
  React.useLayoutEffect(measure, [measure, src])
  const height = heightFor(size, (box.width / box.height) * aspect)
  const fit = croppedPicture(box, aspect, height, limitsFor(size, height))
  return (
    <span aria-hidden="true" className={cn('relative block shrink-0 overflow-hidden rounded-sm bg-nomi-ink-05', className)} style={{ width: fit.width, height }}>
      <img ref={image} src={src} alt="" draggable={false} decoding="sync" className="absolute max-w-none" style={fit.image} onLoad={measure} />
    </span>
  )
}

/** 时间轴上一段的开头那一格：视频取胶片格，图片取图。只画它自己用的那一版。 */
export function ClipPicture({ clip, size, className }: { clip: TimelineClip; size: PictureSize; className?: string }): JSX.Element | null {
  const played = usePlayableClip(clip)
  const strip = useFilmstrip(played.type === 'video' ? played.url : '')
  const still = resolveTimelineClipPreviewMedia(played)
  if (strip?.status === 'ready') {
    const height = heightFor(size, strip.tileAspect)
    const { min, max } = limitsFor(size, height)
    const width = Math.min(max, Math.max(min, height * strip.tileAspect))
    const cell = Math.max(height, width / strip.tileAspect)
    return (
      <span aria-hidden="true" className={cn('grid shrink-0 place-content-center overflow-hidden rounded-sm', className)} style={{ width, height }}>
        <span style={{ height: cell, width: cell * strip.tileAspect, ...filmstripCell(strip, played, played.offsetStartFrame) }} />
      </span>
    )
  }
  return still.kind === 'image' ? <StillPicture src={still.src} size={size} className={className} /> : null
}
