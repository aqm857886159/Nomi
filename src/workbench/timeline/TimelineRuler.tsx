import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { AssetKind } from '../assets/assetTypes'
import { timelineRulerStep } from './kernel/timelineGeometry'
import { TimelineAddMenu } from './TimelineAddMenu'
import { TIMELINE_RULER_HEIGHT } from './timelinePanelBounds'
import { timelineTimecodePrecise } from './timelineTimecode'
import { useVisibleSlice } from './timelineViewport'

/** 贴着右端这么近就不写时间，免得写出去半截。 */
const LABEL_ROOM = 50
const MINOR_TICK_HEIGHT = 4

/** 时间标尺：上下滚时钉在顶上，只画看得见的那一截。在上面按下就能拖播放头。 */
export const TimelineRuler = React.memo(function TimelineRuler({ contentRef, width, fps, scale, onBeginScrub, onAdd }: {
  contentRef: React.RefObject<HTMLDivElement | null>
  width: number
  fps: number
  scale: number
  onBeginScrub: (event: React.PointerEvent<HTMLElement>) => void
  onAdd: (kinds: readonly AssetKind[]) => void
}): JSX.Element {
  const { t } = useTranslation()
  const { from, to } = useVisibleSlice(0, width)
  const { major, minor } = timelineRulerStep(fps, scale)
  // 从零点数第几格 → 像素；不取整，25 帧的片子也对得上。
  const indexes = (step: number) => {
    const first = Math.ceil(from / (step * scale))
    return Array.from({ length: Math.max(0, Math.floor(to / (step * scale)) - first + 1) }, (_, offset) => first + offset)
  }
  return (
    <div
      className="workbench-timeline__ruler sticky top-0 z-20 flex border-b border-nomi-line-soft bg-workbench-surface-solid"
      style={{ height: TIMELINE_RULER_HEIGHT }}
      data-timeline-ruler
    >
      <div className="workbench-timeline__ruler-spacer sticky left-0 z-10 flex w-[var(--workbench-timeline-label-width)] flex-none items-center bg-workbench-surface-solid pl-1.5">
        <TimelineAddMenu onAdd={onAdd} />
      </div>
      <div
        ref={contentRef}
        className="workbench-timeline__ruler-content relative h-full w-[var(--workbench-timeline-content-width)] flex-none cursor-pointer touch-none text-nomi-ink-20"
        aria-label={t('timelineEditor.ruler')}
        onPointerDown={onBeginScrub}
      >
        <svg className="absolute bottom-0" style={{ left: from }} width={to - from} height={MINOR_TICK_HEIGHT} aria-hidden="true">
          <path d={indexes(minor).map((index) => `M${Math.round(index * minor * scale - from) + 0.5} 0v${MINOR_TICK_HEIGHT}`).join('')} stroke="currentColor" />
        </svg>
        {indexes(major).map((index) => {
          const x = index * major * scale
          return (
            <span
              key={index}
              className="workbench-timeline__ruler-tick absolute bottom-0 left-0 h-2.5 w-px bg-current"
              data-origin={index === 0 ? 'true' : 'false'}
              style={{ transform: `translateX(${x}px)` }}
            >
              {x < width - LABEL_ROOM ? (
                <span className="workbench-timeline__ruler-label absolute bottom-[-1px] left-[5px] whitespace-nowrap text-micro leading-5 tabular-nums text-nomi-ink-60">{timelineTimecodePrecise(index * major, fps)}</span>
              ) : null}
            </span>
          )
        })}
      </div>
    </div>
  )
})
