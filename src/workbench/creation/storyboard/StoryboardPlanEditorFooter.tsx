import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle, IconPlayerPlay, IconPlus } from '@tabler/icons-react'
import { ICON_TIERS, WorkbenchButton } from '../../../design'
import { BatchCounts } from '../../generationCanvas/components/BatchCounts'

export function StoryboardPlanEditorFooter({
  progress,
  done,
  failed,
  issueLabel,
  onBack,
  onAddShot,
  onGenerate,
  busy,
  runnableCount,
  generateLabel,
}: {
  progress: string
  done: number
  failed: number
  issueLabel?: string
  onBack: () => void
  onAddShot?: () => void
  onGenerate: () => void
  busy: boolean
  runnableCount: number
  generateLabel?: string
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <footer className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-t border-nomi-line bg-nomi-paper" data-storyboard-plan-footer="true">
      <div className="flex min-w-0 grow basis-32 items-center gap-2">
        <WorkbenchButton variant="default" className="shrink-0" size="sm" onClick={onBack}>{t('storyboardEditor.backToCreation')}</WorkbenchButton>
        {issueLabel ? (
          <span className="text-caption text-workbench-danger inline-flex items-center gap-[5px] min-w-0">
            <IconAlertTriangle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="shrink-0" aria-hidden />
            <span className="truncate">{issueLabel}</span>
          </span>
        ) : progress ? (
          <span className="text-caption text-nomi-ink-60 min-w-0 truncate" data-storyboard-progress="true">{progress}</span>
        ) : null}
      </div>
      <div className="flex grow flex-wrap items-center justify-end gap-2.5">
        {onAddShot ? (
          <WorkbenchButton size="sm" onClick={onAddShot} data-storyboard-add-shot="true">
            <IconPlus />
            {t('storyboardEditor.addShot')}
          </WorkbenchButton>
        ) : null}
        <BatchCounts done={done} failed={failed} />
        <WorkbenchButton variant="primary" onClick={onGenerate} disabled={busy || runnableCount === 0} data-storyboard-batch="true">
          <IconPlayerPlay aria-hidden />
          {generateLabel ?? t('storyboardEditor.footer.generateRemaining', { count: runnableCount })}
        </WorkbenchButton>
      </div>
    </footer>
  )
}
