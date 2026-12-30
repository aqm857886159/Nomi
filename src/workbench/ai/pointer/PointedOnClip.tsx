import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { TimelineClip } from '../../timeline/timelineTypes'
import { useWorkbenchStore } from '../../workbenchStore'
import { PointedNumber } from './PointedNumber'
import { pointAt, usePointing, useThingsOnClip } from './pointedThings'
import { sameThing, type Thing } from './thingLink'
import { useLitFromHost } from './useLitFromHost'

/**
 * 时间轴一段上「指到的东西」：亮一圈、左上角的号，和「指一下」按下时接手的那只鼠标。
 * 接手时盖住整段（连两头的把手），点了就是指它：不选中、不拖、不挪播放头。
 */
export function PointedOnClip({ clip, top }: { clip: TimelineClip; top: number }): JSX.Element | null {
  const { t } = useTranslation()
  const ref = React.useRef<HTMLDivElement>(null)
  const entry = useThingsOnClip(clip.id)[0]
  const pointing = usePointing((state) => state.pointing)
  const fps = useWorkbenchStore((state) => state.timeline.fps) || 30
  const picture = clip.type === 'video' || clip.type === 'image'
  const isHere = (thing: Thing | null): boolean => sameThing(thing, { kind: 'clip', clipId: clip.id })
    || (picture && thing?.kind === 'time' && clip.startFrame <= thing.seconds * fps && thing.seconds * fps < clip.endFrame)
  const glow = usePointing((state) => (isHere(state.flash) ? 'flash' : isHere(state.lit) ? 'hot' : null))
  useLitFromHost(ref, entry?.thing ?? null)
  if (!entry && !pointing && !glow) return null
  const here: Thing = { kind: 'clip', clipId: clip.id }
  return (
    <>
      <div ref={ref} data-pointed-clip={entry?.n ?? ''} data-glow={glow ?? undefined} aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[4] rounded-nomi-sm transition-shadow duration-nomi-fast"
        style={{ boxShadow: glow === 'flash' ? '0 0 0 2px var(--nomi-ink), 0 0 0 6px color-mix(in oklab, var(--nomi-ink) 18%, transparent)' : glow ? '0 0 0 2px var(--nomi-ink)' : entry ? '0 0 0 1px var(--nomi-ink)' : undefined }}>
        {entry?.n ? <PointedNumber n={entry.n} className="absolute left-1 [box-shadow:0_0_0_1.5px_var(--nomi-paper)]" style={{ top: top + 4 }} /> : null}
      </div>
      {pointing ? (
        <button type="button" tabIndex={-1} data-point-at-clip={clip.id} aria-label={t('agentPanelV4.pointing.clip')}
          className="absolute inset-0 z-[5] cursor-crosshair rounded-nomi-sm hover:[box-shadow:inset_0_0_0_2px_var(--nomi-ink)]"
          onPointerDown={(event) => { event.preventDefault(); event.stopPropagation() }}
          onClick={(event) => { event.stopPropagation(); pointAt(here) }} />
      ) : null}
    </>
  )
}
