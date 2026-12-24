import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { filmFrame } from '../../../electron/shared/filmFrameColors'
import { cn } from '../../utils/cn'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useClipState } from '../timeline/useClipState'

/**
 * 播放头处没有画面可放时，画面中间说清为什么。那里有镜头，就说这一镜怎么了，和时间轴上那一段是同一句；
 * 真没有镜头才说是空隙。大预览和生成页的小窗共用这一份。
 */
export const PlayheadNotice = React.memo(function PlayheadNotice({ clip, empty = false, compact = false }: {
  clip: TimelineClip | null | undefined
  /** 整条时间轴还是空的。 */
  empty?: boolean
  /** 小窗：字小一号，空隙只留一句。 */
  compact?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const { kind, title, detail } = useClipState(clip)
  const head = title || (compact ? '' : t('timelinePreview.canvas'))
  const body = clip ? detail : empty ? t('timelinePreview.emptyHint') : t('timelinePreview.gapHint')
  return (
    <div
      data-board={compact ? undefined : 'u3.preview.empty-stage'}
      data-playhead-notice={clip ? kind : empty ? 'empty' : 'gap'}
      style={{ color: empty ? undefined : filmFrame.gapHint }}
      className={cn('workbench-preview-player__placeholder flex flex-col items-center text-center', compact ? 'gap-0.5 px-3' : 'max-w-[320px] gap-1.5 px-4')}
    >
      {head ? <span className={cn('workbench-preview-player__placeholder-title', compact ? 'text-micro font-semibold' : 'font-nomi-display text-title tracking-tight', empty && 'text-[var(--workbench-muted)]')}>{head}</span> : null}
      {body ? <span className={cn('workbench-preview-player__placeholder-sub leading-snug', compact ? 'text-micro font-medium' : 'text-caption', empty && 'text-[var(--workbench-muted-soft)]')}>{body}</span> : null}
    </div>
  )
})
