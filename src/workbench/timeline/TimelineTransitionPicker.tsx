import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconCheck, IconTrash, IconX } from '@tabler/icons-react'
import { TRANSITION_TYPES } from '../../../electron/shared/timeline/transitionTypes'
import { AnchoredPopover } from '../../design'
import { useWorkbenchStore } from '../workbenchStore'
import { cn } from '../../utils/cn'
import { timelineTimecodePrecise } from './timelineTimecode'
import type { TimelineTransitionFeedback } from './timelineVisualFeedback'

/**
 * 转场选择器。**必须走 AnchoredPopover（Portal 到 body）**，不许改回原地 absolute：
 * 它挂在接缝那颗方块上，而方块住在轨道格 `.workbench-timeline-track__clips` 里——那一格是
 * `overflow-hidden`，原地定位会把选择器裁成「时长 − 12f +」一条边，转场类型和「删除转场」
 * 全部露不出来也点不到（2026-09-06 真机撞上；49 个采样点只命中 7 个）。
 * 走查判据在 tests/ux/_assert.mjs 的 expectOverlayReachable，别只断言 toBeVisible。
 */
export function TimelineTransitionPicker({
  feedback,
  empty,
  fps,
  anchorRef,
  onClose,
}: {
  feedback: TimelineTransitionFeedback
  empty: boolean
  fps: number
  /** 点击的接缝按钮或属性栏按钮。 */
  anchorRef: React.RefObject<HTMLElement | null>
  onClose: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const setTimelineTransition = useWorkbenchStore((state) => state.setTimelineTransition)
  const removeTimelineTransition = useWorkbenchStore((state) => state.removeTimelineTransition)
  const { from, to } = feedback
  const selected = empty ? null : feedback.transition.type
  const maxFrames = Math.max(1, Math.floor(Math.min((from?.endFrame ?? 1) - (from?.startFrame ?? 0), (to?.endFrame ?? 1) - (to?.startFrame ?? 0)) - 1))
  const currentDuration = feedback.transition.type === 'cut' ? 0 : Math.min(maxFrames, Math.max(1, feedback.durationFrames ?? 15))

  // 接缝、播放条和时间轴工具条一起避让。属性栏仍贴自己的按钮，不读后台保活的另一条时间轴。
  const anchorRect = () => {
    const anchor = anchorRef.current!
    const button = anchor.getBoundingClientRect()
    if (!anchor.hasAttribute('data-timeline-seam')) return button
    const transport = anchor.closest('.workbench-preview')?.querySelector('[data-preview-controls]')
    const panel = anchor.closest('[data-shortcut-surface="timeline"]')
    let top = button.top
    for (const bar of [transport, panel?.querySelector('[data-timeline-toolbar-row]'), panel?.querySelector('[data-timeline-toolbar-tail]')]) {
      const rect = bar?.getBoundingClientRect()
      if (rect?.height) top = Math.min(top, rect.top)
    }
    return top === button.top ? button : new DOMRect(button.left, top, button.width, button.bottom - top)
  }

  return (
    <AnchoredPopover anchorRef={anchorRef} anchorRect={anchorRect} align="center" gap={6} onClose={onClose}>
    <div
      className={cn('w-64 p-3', 'rounded-[var(--nomi-radius-lg)] border border-[var(--workbench-border)] bg-[var(--nomi-paper)] shadow-nomi-lg')}
      role="dialog"
      aria-label={t('timelineEditor.transition.pickerTitle')}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="mb-2 flex items-center justify-between">
        <strong className="text-micro font-semibold">{t('timelineEditor.transition.pickerTitle')}</strong>
        <button type="button" className="text-[var(--workbench-muted)]" aria-label={t('timelineEditor.transition.close')} onClick={onClose}><IconX size={14} /></button>
      </div>
      <div className="grid gap-1">
        {!feedback.connected && feedback.reason ? (
          <p className="m-0 text-micro">{t(`timelineEditor.transition.reasons.${feedback.reason}`)}</p>
        ) : TRANSITION_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            aria-pressed={type === selected}
            className={cn('flex items-center justify-between rounded-[var(--nomi-radius-sm)] px-2 py-1.5 text-left text-micro hover:bg-[var(--workbench-hover)]', type === selected && 'bg-[var(--workbench-accent-soft)] text-[var(--workbench-accent)]')}
            onClick={() => setTimelineTransition({ ...feedback.transition, type, ...(type === 'cut' ? {} : { durationFrames: currentDuration || undefined }) })}
          >
            {t(`timelineEditor.transition.types.${type}`)}
            {type === selected ? <IconCheck size={13} /> : null}
          </button>
        ))}
      </div>
      {feedback.connected && selected && selected !== 'cut' ? (
        /* 这一行是 <div> 不是 <label>：里面有两颗按钮、没有输入框，<label> 会把自己的
           文本挂到第一个可标注后代上——实测「−」这颗按钮的无障碍名变成了「时长 +」
           （标签文本减去它自己的字），读屏念出来就是错的。步进钮各自写明自己干什么。 */
        <div className="mt-3 flex items-center justify-between gap-2 text-micro">
          <span>{t('timelineEditor.transition.durationLabel')}</span>
          <span className="inline-flex items-center gap-1">
            <button type="button" aria-label={t('timelineEditor.transition.durationShorter')} title={t('timelineEditor.transition.durationShorter')} className="h-6 w-6 rounded-[var(--nomi-radius-sm)] border border-[var(--workbench-border)]" onClick={() => setTimelineTransition({ ...feedback.transition, durationFrames: Math.max(1, currentDuration - 1) })}>−</button>
            <output aria-label={t('timelineEditor.transition.durationLabel')} className="min-w-10 text-center font-mono tabular-nums">{timelineTimecodePrecise(currentDuration, fps)}</output>
            <button type="button" aria-label={t('timelineEditor.transition.durationLonger')} title={t('timelineEditor.transition.durationLonger')} className="h-6 w-6 rounded-[var(--nomi-radius-sm)] border border-[var(--workbench-border)]" onClick={() => setTimelineTransition({ ...feedback.transition, durationFrames: Math.min(maxFrames, currentDuration + 1) })}>+</button>
          </span>
        </div>
      ) : null}
      {!empty ? (
        <button type="button" className="mt-3 inline-flex items-center gap-1 text-micro text-[var(--workbench-danger)]" onClick={() => { removeTimelineTransition(feedback.transition.fromClipId, feedback.transition.toClipId); onClose() }}>
          <IconTrash size={13} />{t('timelineEditor.transition.remove')}
        </button>
      ) : null}
      <span className="sr-only">{t('timelineEditor.transition.fpsHint', { fps })}</span>
    </div>
    </AnchoredPopover>
  )
}
