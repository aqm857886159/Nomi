import { type JSX } from 'react'
import { NomiImage } from '../../design/media'
import { useFilmstrip } from '../../media/useFilmstrip'
import { cn } from '../../utils/cn'

/**
 * 一个镜头的小图，铺满外面那一格：有封面用封面，视频没存过封面就拿胶片条的第一格（和时间轴、素材库同一份缓存，不重复抽）。
 * `contain` 留黑边、`cover` 铺满，和片子里这一镜的摆法一致。
 */
export function ShotCover({ type, url, thumbnailUrl, fit }: { type: string; url?: string; thumbnailUrl?: string; fit: 'cover' | 'contain' }): JSX.Element {
  const filmstrip = useFilmstrip(type === 'video' && !thumbnailUrl ? url : '')
  const shape = cn('absolute inset-0 size-full', fit === 'cover' ? 'object-cover' : 'object-contain')
  const still = thumbnailUrl || (type === 'image' ? url : '')
  if (still) return <NomiImage className={shape} src={still} alt="" draggable={false} />
  if (filmstrip?.status === 'ready') return <img className={shape} style={{ objectViewBox: `inset(0 ${100 - 100 / filmstrip.tiles}% 0 0)` }} src={filmstrip.url} alt="" draggable={false} />
  return <div className="absolute inset-0 bg-nomi-ink-05" aria-hidden="true" />
}
