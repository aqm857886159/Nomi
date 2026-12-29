import React, { type JSX } from 'react'
import { drawTextBox } from '../../timeline/textOverlayCanvas'
import { resolveActiveTextClipsAtFrame } from '../../timeline/timelineMath'
import type { TimelineState, TimelineTextClip } from '../../timeline/timelineTypes'

export type FilmSize = { width: number; height: number }
export type FilmBox = { left: number; top: number; width: number; height: number }

/** 片子上的一行字，和成片用同一支笔画；按屏幕的真实像素画，高分屏上不糊。 */
export function FilmLine({ clip, size, onDrawn }: { clip: TimelineTextClip; size: FilmSize; onDrawn?: (box: FilmBox | null) => void }): JSX.Element {
  const ref = React.useRef<HTMLCanvasElement>(null)
  const ratio = window.devicePixelRatio || 1
  const [width, height] = [Math.round(size.width * ratio), Math.round(size.height * ratio)]
  React.useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, width, height)
    const box = drawTextBox(ctx, clip, width, height)
    onDrawn?.(box && { left: box.left / ratio, top: box.top / ratio, width: box.width / ratio, height: box.height / ratio })
  }, [clip, width, height, ratio, onDrawn])
  return <canvas ref={ref} width={width} height={height} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />
}

/** 片子这一刻的字，盖在 `PreviewVideoStage` 上面：画面自己占着前两层，和剪辑页的字同一层才看得见。 */
export function FilmWords({ timeline, frame, size }: { timeline: TimelineState; frame: number; size: FilmSize }): JSX.Element {
  return (
    <div className="pointer-events-none absolute inset-0 z-[3]" data-film-words>
      {resolveActiveTextClipsAtFrame(timeline, frame).map((clip) => <FilmLine key={clip.id} clip={clip} size={size} />)}
    </div>
  )
}
