// 顶栏右上的「导出 MP4」：点开是那张小卡；在导的时候这颗就是进度和「取消」。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { IconDownload } from '@tabler/icons-react'
import { ICON_TIERS, NomiLoadingMark, WorkbenchButton } from '../../../design'
import { cn } from '../../../utils/cn'
import {
  canExportPreviewTimeline,
  isPreviewExportBusy,
  PREVIEW_EXPORT_CARD_EVENT,
  previewExportStageKey,
  requestPreviewExportCancel,
  usePreviewExportState,
} from '../../../workbench/preview/previewExportRequest'
import { selectCompositionResolution, selectViewedAspect } from '../../../workbench/timeline/composition'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { BarTooltip } from './BarTooltip'
import { ShellExportCard } from './ShellExportCard'

/** `compact` = 顶栏挤的时候只留图标（32 圆），悬停出字。 */
export function ShellExportButton({ compact }: { compact: boolean }): JSX.Element {
  const { t } = useTranslation()
  const { status, progress, cancelling: asked, part } = usePreviewExportState()
  const busy = isPreviewExportBusy(status)
  const cancelling = busy && Boolean(asked)
  const empty = !canExportPreviewTimeline(useWorkbenchStore(useShallow((state) => ({ tracks: state.timeline.tracks, textClips: state.timeline.textClips }))))
  const aspect = useWorkbenchStore(selectViewedAspect)
  const resolution = useWorkbenchStore(selectCompositionResolution)
  const disabled = empty || cancelling
  const stageKey = previewExportStageKey(status)
  const percent = Math.round(progress * 100)
  const buttonRef = React.useRef<HTMLButtonElement>(null)
  const [cardAsked, setCardAsked] = React.useState(false)
  // 在导、没东西可导：卡都不在。
  const cardOpen = cardAsked && !busy && !empty
  if (cardAsked && !cardOpen) setCardAsked(false)
  React.useEffect(() => {
    const open = (): void => setCardAsked(true)
    window.addEventListener(PREVIEW_EXPORT_CARD_EVENT, open)
    return () => window.removeEventListener(PREVIEW_EXPORT_CARD_EVENT, open)
  }, [])

  const label = cancelling ? t('timelinePreview.exportCancelling')
    : busy && stageKey ? t('timelinePreview.exportBusyReason', { stage: t(stageKey), percent })
      : t('timelinePreview.exportMp4')
  const text = cancelling ? t('timelinePreview.exportCancelling')
    : busy && part ? t('timelinePreview.exportingPart', { ...part, percent })
      : busy ? t('timelinePreview.exporting', { percent })
        : t('timelinePreview.exportMp4WithResolution', { resolution })
  const tooltip = busy ? label
    : empty ? t('timelinePreview.exportEmptyReason')
      : `${label} · ${aspect} · ${resolution}`
  return (
    <>
      <BarTooltip label={tooltip}>
        <span className={cn('app-no-drag inline-flex', disabled && 'cursor-not-allowed')} tabIndex={disabled ? 0 : undefined}>
          <WorkbenchButton
            ref={buttonRef}
            className={cn(
              'app-no-drag mx-1 inline-flex h-8 items-center gap-1.5 rounded-pill border-0 text-caption font-medium',
              cardOpen ? 'bg-nomi-ink-10 text-nomi-ink' : 'bg-nomi-ink text-nomi-paper hover:bg-nomi-ink-80',
              'disabled:pointer-events-none disabled:opacity-60',
              compact ? 'w-8 justify-center px-0' : 'px-3',
            )}
            iconTier="tool"
            aria-label={label}
            aria-busy={cancelling || undefined}
            data-export-busy={busy ? 'true' : 'false'}
            data-export-cancelling={cancelling ? 'true' : undefined}
            data-shell-export
            data-shell-export-compact={compact ? 'true' : undefined}
            disabled={disabled}
            aria-haspopup={busy ? undefined : 'dialog'}
            aria-expanded={busy ? undefined : cardOpen}
            onClick={busy ? requestPreviewExportCancel : () => setCardAsked((open) => !open)}
          >
            {busy ? <NomiLoadingMark size={ICON_TIERS.tool.size} className="shrink-0" /> : <IconDownload />}
            <span className={cn('whitespace-nowrap', compact && 'hidden')}>{text}</span>
          </WorkbenchButton>
        </span>
      </BarTooltip>
      {cardOpen ? <ShellExportCard anchorRef={buttonRef} onClose={() => setCardAsked(false)} /> : null}
    </>
  )
}
