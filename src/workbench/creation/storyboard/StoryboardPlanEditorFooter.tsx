import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle, IconPlayerPlay } from '@tabler/icons-react'
import { ICON_TIERS, WorkbenchButton } from '../../../design'
import { BatchCounts } from '../../generationCanvas/components/BatchCounts'

export function StoryboardBatchButton({ label, disabled, onGenerate }: {
  label: string
  disabled: boolean
  onGenerate: () => void
}): JSX.Element {
  return (
    <WorkbenchButton variant="primary" onClick={onGenerate} disabled={disabled} data-storyboard-batch="true">
      <IconPlayerPlay aria-hidden />
      {label}
    </WorkbenchButton>
  )
}

export function StoryboardPlanEditorFooter({ progress, done, failed, issueLabel, summary }: {
  progress: string
  done: number
  failed: number
  issueLabel?: string
  summary?: { images: number; videos: number }
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <footer className="flex min-w-0 flex-wrap items-center justify-end gap-2 px-4 py-2.5 border-t border-nomi-line bg-nomi-paper" data-storyboard-plan-footer="true">
      {issueLabel ? (
        <span className="mr-auto text-caption text-workbench-danger inline-flex items-center gap-[5px] min-w-0">
          <IconAlertTriangle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="shrink-0" aria-hidden />
          <span className="break-words">{issueLabel}</span>
        </span>
      ) : progress ? (
        <span className="mr-auto text-caption text-nomi-ink-60" data-storyboard-progress="true">{progress}</span>
      ) : null}
      {(!summary || done > 0 || failed > 0) && <BatchCounts done={done} failed={failed} />}
      {summary && (
        <span className="text-body-sm font-medium tabular-nums text-nomi-ink" data-storyboard-work-summary="true" aria-live="polite">
          {t('storyboardEditor.batch.missingSummary', {
            count: summary.images,
            videos: t('storyboardEditor.batch.videoCount', { count: summary.videos }),
          })}
        </span>
      )}
    </footer>
  )
}
