import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle, IconFolderShare, IconPencil, IconTrash } from '@tabler/icons-react'
import i18n, { getAppLocale } from '../../i18n'
import { ICON_TIERS, WorkbenchButton, WorkbenchIconButton } from '../../design'
import { cn } from '../../utils/cn'
import type { LocalProjectSummary } from './localProjectStore'
import { ProjectCardCover } from './ProjectCardCover'
import { SYNC_TONE_CLASS } from './projectSyncFace'
import { PROJECT_WALL_ITEM_CLASS, useProjectCoverRatio } from './projectWall'

// 低频动作：指到这张卡、或键盘走到它，才显出来。
const ACTION_CLASS = 'opacity-0 transition-[background,color,opacity] group-hover:opacity-100 group-focus-within:opacity-100'

function formatUpdatedAt(value: number): string {
  if (!Number.isFinite(value)) return ''
  const minutes = Math.floor(Math.max(0, Date.now() - value) / 60_000)
  if (minutes < 1) return i18n.t('library.relativeJustNow')
  if (minutes < 60) return i18n.t('library.relativeMinutesAgo', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return i18n.t('library.relativeHoursAgo', { count: hours })
  const days = Math.floor(hours / 24)
  if (days < 30) return i18n.t('library.relativeDaysAgo', { count: days })
  return new Date(value).toLocaleDateString(getAppLocale())
}

export function ProjectCard({ project, problem, syncBadge, onOpen, onRename, onRevealFolder, onDelete }: {
  project: LocalProjectSummary
  /** 这张卡上刚做的事没做成，写原因。 */
  problem?: string | undefined
  syncBadge?: React.ReactNode
  onOpen: () => void
  /** 缺省 = 宿主没有这条路，那颗钮不出。 */
  onRename?: ((name: string) => void) | undefined
  onRevealFolder?: (() => void) | undefined
  onDelete: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const { ratio, onMeasured } = useProjectCoverRatio(project)
  const [draftName, setDraftName] = React.useState<string | null>(null)
  const renameButton = React.useRef<HTMLButtonElement>(null)
  // 文件夹不在，或这一项的数据读不出来（主进程列表已标好原因）。
  const unavailable = Boolean(project.missing || project.unreadableReason)
  const unavailableHint = project.unreadableReason === 'outside-workspace'
    ? t('library.dataOutsideFolderHint')
    : project.unreadableReason ? t('library.dataUnreadableHint') : project.missing ? t('library.folderMissingHint') : undefined
  const commitRename = (): void => {
    const next = draftName?.trim()
    if (next && next !== project.name) onRename?.(next)
    setDraftName(null)
  }
  const act = (run: () => void) => (event: React.MouseEvent): void => {
    event.stopPropagation()
    run()
  }

  return (
    <div
      data-project-card="true"
      // 卡片按「最近用过」排，同一秒建的两张谁先谁后说不准：走查按这个编号点，不按第几张。
      data-project-id={project.id}
      title={unavailableHint}
      style={{ '--r': ratio } as React.CSSProperties}
      className={cn(
        PROJECT_WALL_ITEM_CLASS,
        'group relative rounded-panel text-left',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-nomi-ink',
        unavailable ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
      )}
      role={unavailable ? undefined : 'button'}
      tabIndex={unavailable ? undefined : 0}
      onClick={unavailable ? undefined : onOpen}
      onKeyDown={unavailable ? undefined : (event) => { if (event.target === event.currentTarget && event.key === 'Enter') onOpen() }}
    >
      {problem ? <p role="alert" className="m-0 px-3 py-2 text-caption text-nomi-danger">{problem}</p> : null}
      <div
        data-project-cover
        className={cn(
          'relative aspect-[var(--r)] overflow-hidden rounded-panel bg-nomi-ink-05 ring-1 ring-inset ring-nomi-line-soft',
          'transition-[box-shadow,transform] duration-nomi-micro',
          !unavailable && 'group-hover:-translate-y-0.5 group-hover:shadow-nomi-md',
        )}
      >
        <ProjectCardCover project={project} onMeasured={onMeasured} />
        <div className="absolute inset-0 z-[2] flex items-center justify-center bg-nomi-scrim opacity-0 transition-opacity duration-nomi-micro group-hover:opacity-100">
          {unavailable ? (
            // 贴下沿、不居中：居中会压在占位图标上，把字盖住。
            <span className="absolute inset-x-3 bottom-3 text-center text-caption font-medium text-nomi-paper/80" title={unavailableHint}>
              {project.missing
                ? t('library.folderUnavailable')
                : project.unreadableReason === 'outside-workspace' ? t('library.dataOutsideFolder') : t('library.dataUnreadable')}
            </span>
          ) : (
            <WorkbenchButton size="sm" className="border-0" onClick={act(onOpen)}>{t('library.continueCreating')}</WorkbenchButton>
          )}
        </div>
      </div>
      {draftName === null ? (
        <div className="mt-2 line-clamp-2 text-balance text-body-sm font-semibold text-nomi-ink [overflow-wrap:anywhere]" title={project.name}>{project.name}</div>
      ) : (
        <input
          type="text"
          className="mt-1.5 w-full rounded-nomi-sm border border-nomi-ink-40 bg-nomi-paper px-1.5 py-0.5 text-body-sm font-medium text-nomi-ink outline-none"
          value={draftName}
          autoFocus
          aria-label={t('library.renameProject', { name: project.name })}
          onChange={(event) => setDraftName(event.target.value)}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Enter') commitRename()
            else if (event.key === 'Escape') setDraftName(null)
            else return
            event.preventDefault()
            requestAnimationFrame(() => renameButton.current?.focus())
          }}
          onBlur={commitRename}
        />
      )}
      {/* 高度只算时间这一行。窄卡放不下动作时，动作换到下一行、落在两排之间的空当里：不占高，也不盖住谁。 */}
      <div className="flex h-7 flex-wrap content-start gap-x-2">
        <div className="flex h-7 min-w-0 max-w-full items-center gap-2 text-micro text-nomi-ink-40">
          <span className="truncate">{formatUpdatedAt(project.updatedAt)}</span>
          {/* 找不到文件夹的卡一直写着这句，不放同步角标：它对不存在的文件夹只会说「文件异常」，弹层里的「打开文件夹 / 重新检查」也无从做起。
              读不出来的卡也不放：原因已写在灰卡上。 */}
          {project.missing ? (
            <span data-project-folder-missing title={t('library.folderMissingHint')} className={cn('inline-flex shrink-0 items-center gap-1 whitespace-nowrap', SYNC_TONE_CLASS.danger)}>
              <IconAlertTriangle {...ICON_TIERS.corner} aria-hidden="true" />
              {t('library.folderMissingBadge')}
            </span>
          ) : syncBadge}
        </div>
        <div className="ml-auto flex h-7 items-center gap-0.5">
          {onRename && !unavailable ? (
            <WorkbenchIconButton
              ref={renameButton}
              size="sm"
              data-project-rename={project.id}
              label={t('library.renameProject', { name: project.name })}
              icon={<IconPencil aria-hidden="true" />}
              className={ACTION_CLASS}
              onClick={act(() => setDraftName(project.name))}
            />
          ) : null}
          {onRevealFolder && project.rootPath && !unavailable ? (
            <WorkbenchIconButton
              size="sm"
              label={t('library.openProjectFolder', { name: project.name })}
              title={t('library.revealProjectFolderTitle')}
              icon={<IconFolderShare aria-hidden="true" />}
              className={ACTION_CLASS}
              onClick={act(onRevealFolder)}
            />
          ) : null}
          <WorkbenchIconButton
            size="sm"
            label={t('library.deleteNamedProject', { name: project.name })}
            title={t('library.deleteProject')}
            icon={<IconTrash aria-hidden="true" />}
            className={cn(ACTION_CLASS, 'hover:bg-workbench-danger-soft hover:text-workbench-danger focus-visible:bg-workbench-danger-soft focus-visible:text-workbench-danger')}
            onClick={act(onDelete)}
          />
        </div>
      </div>
    </div>
  )
}
