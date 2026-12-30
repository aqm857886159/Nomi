import type { CSSProperties, JSX } from 'react'
import { LoopingClip, PlayMark } from './LoopingClip'
import { frameInRow } from './shotTableRowMetrics'

const FRAME = { small: { thumbWidth: 64, thumbHeight: 36 }, large: { thumbWidth: 216, thumbHeight: 122 }, narrow: { thumbWidth: 150, thumbHeight: 84 } } as const

/** 原片里的一段：平时一张截图，指着那一行时静音循环放。大的那档在窄表里让一点。 */
export function FilmFrame({ film, range, thumbnail, playing, large = false }: {
  film?: Readonly<{ url: string; aspect: number }>
  range?: { start: number; end: number }
  thumbnail?: string
  playing: boolean
  large?: boolean
}): JSX.Element {
  const size = frameInRow(large ? FRAME.large : FRAME.small, film?.aspect)
  const narrow = large ? frameInRow(FRAME.narrow, film?.aspect) : size
  return <span className="relative grid h-[var(--film-h)] w-[var(--film-w)] shrink-0 overflow-hidden rounded-nomi-sm bg-nomi-ink-10 [@container_(max-width:699px)]:h-[var(--film-hn)] [@container_(max-width:699px)]:w-[var(--film-wn)]"
    style={{ '--film-w': `${size.width}px`, '--film-h': `${size.height}px`, '--film-wn': `${narrow.width}px`, '--film-hn': `${narrow.height}px` } as CSSProperties}>
    {thumbnail && <img src={thumbnail} alt="" className="absolute inset-0 size-full object-cover" />}
    {playing && film && range ? <LoopingClip url={film.url} range={range} /> : <PlayMark large={large} onPicture={Boolean(thumbnail)} />}
  </span>
}
