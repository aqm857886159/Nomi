import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { NomiLoadingMark } from '../../design'
import type { GenerationFeedback } from '../observability/generationFeedback'
import { textWidth } from './timelineClipFace'
import { useHiddenLeft, useHiddenRight } from './timelineViewport'

/** 小条里转圈和字各占多宽，两边各让 6。 */
const MARK_WIDTH = 12
const CHIP_PADDING = 12

/**
 * 这一镜正在生成：画面中间一小条写到哪了，压着画面底边一条进度。片段的长短位置一点不动。
 * 服务商没报百分比就不编一个数，只转圈加那句现成的话。窄了先去掉「生成中」只留数字，再窄只剩转圈。
 */
export function TimelineGenerationFeedback({ feedback, left, width, top, height }: {
  feedback: GenerationFeedback
  /** 这一段在轨道里的左边和宽；画面那一层从哪起、多高。 */
  left: number
  width: number
  top: number
  height: number
}): JSX.Element {
  const { t } = useTranslation()
  const hiddenLeft = useHiddenLeft(left, width)
  const hiddenRight = useHiddenRight(left, width)
  const { percent } = feedback
  const text = percent === undefined ? feedback.message : t('timelineEditor.clip.generating', { percent: Math.round(percent) })
  const room = width - hiddenLeft - hiddenRight - 4
  const written = (percent === undefined ? [text] : [text, `${Math.round(percent)}%`])
    .find((label) => textWidth(label) + CHIP_PADDING + (percent === undefined ? MARK_WIDTH + 4 : 0) <= room)
  return (
    <div className="pointer-events-none absolute" style={{ top, height, left: hiddenLeft, right: hiddenRight }}>
      <span
        data-timeline-generation-feedback
        data-generation-message
        className={written || room >= MARK_WIDTH + 4
          ? 'absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 whitespace-nowrap rounded-nomi-sm bg-nomi-overlay-chip-strong px-1.5 py-px text-micro font-semibold leading-4 tabular-nums text-[var(--nomi-media-ink)]'
          : 'sr-only'}
        style={written ? undefined : { paddingInline: 2 }}
      >
        {percent === undefined || !written ? <NomiLoadingMark size={MARK_WIDTH} /> : null}
        {written ? <span aria-hidden={written === text ? undefined : true}>{written}</span> : null}
        {written === text ? null : <span className="sr-only">{text}</span>}
      </span>
      {percent === undefined ? null : (
        <span className="absolute inset-x-0 bottom-0 h-[3px] bg-nomi-overlay-chip-strong" data-timeline-generation-progress>
          <span className="block h-full bg-nomi-accent transition-[width] duration-nomi-fast" style={{ width: `${percent}%` }} />
        </span>
      )}
    </div>
  )
}
