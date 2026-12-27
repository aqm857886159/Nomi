import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton, WorkbenchIconButton, WorkbenchMenu, WORKBENCH_MENU_TRIGGER_OPEN_CLASS } from '../../../design'
import { cn } from '../../../utils/cn'
import { IconChevronDown, IconFolderOpen, IconPlus } from '../../../vendor/tablerIcons'

/** 第一屏右上角：不从那条片子开始的人走这里。新建一个空项目；小箭头里是打开已有文件夹。 */
export function StartElsewhere({ onNewProject, onOpenFolder }: { onNewProject: () => void; onOpenFolder?: () => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="inline-flex h-7 shrink-0 items-stretch overflow-hidden rounded-pill bg-nomi-paper ring-1 ring-nomi-line">
      <WorkbenchButton
        size="sm" iconTier="corner" onClick={onNewProject}
        className={cn('h-full gap-1.5 rounded-none border-0 bg-transparent pl-3 text-body-sm font-medium', onOpenFolder ? 'pr-2.5' : 'pr-3.5')}
        data-library-new-project
      >
        <IconPlus aria-hidden="true" />
        {t('appShell.library.newProject')}
      </WorkbenchButton>
      {onOpenFolder ? (
        <WorkbenchMenu
          align="end"
          ariaLabel={t('firstFilm.screen.moreWays')}
          trigger={(
            <WorkbenchIconButton
              size="sm" iconTier="corner" icon={<IconChevronDown aria-hidden="true" />} label={t('firstFilm.screen.moreWays')}
              className={cn('h-full rounded-none border-l border-solid border-nomi-line text-nomi-ink', WORKBENCH_MENU_TRIGGER_OPEN_CLASS)}
              data-library-more-ways
            />
          )}
          items={[{ id: 'open-folder', label: t('library.openFolder'), icon: IconFolderOpen, onSelect: onOpenFolder, dataAttributes: { 'data-library-open-folder': '' } }]}
        />
      ) : null}
    </div>
  )
}
