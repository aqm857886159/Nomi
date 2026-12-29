import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowLeft, IconPlus } from '@tabler/icons-react'
import { WorkbenchButton, WorkbenchIconButton } from '../../../design'
import { StoryboardShotCount } from './StoryboardWritingPreview'
import type { StoryboardBeingWritten } from './storyboardWriting'

export function StoryboardPlanEditorHeader({
  title, count, writing, onRename, onBack, onAddShot, children,
}: {
  title: string
  count: number
  writing: StoryboardBeingWritten | null
  onRename: (title: string) => void
  onBack: () => void
  onAddShot: () => void
  children: React.ReactNode
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <header className="flex flex-wrap items-center justify-between gap-2 min-h-12 px-4 py-1.5 border-b border-nomi-line" data-storyboard-plan-header="true">
      <div className="flex items-center gap-2 min-w-0 grow basis-40">
        <WorkbenchIconButton
          size="sm"
          className="shrink-0"
          icon={<IconArrowLeft aria-hidden />}
          label={t('storyboardEditor.backToCreation')}
          onClick={onBack}
        />
        <input
          value={title}
          onChange={event => onRename(event.target.value)}
          aria-label={t('storyboardEditor.titleAria')}
          placeholder={t('storyboardEditor.titlePlaceholder')}
          className="min-w-0 max-w-[260px] text-ellipsis focus:text-clip text-title font-medium text-nomi-ink bg-transparent outline-none focus:bg-nomi-ink-05 rounded-nomi-sm px-1"
        />
        <StoryboardShotCount writing={writing} count={count} />
      </div>
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
        <WorkbenchButton size="sm" onClick={onAddShot} data-storyboard-add-shot="true">
          <IconPlus />
          {t('storyboardEditor.addShot')}
        </WorkbenchButton>
        {children}
      </div>
    </header>
  )
}
