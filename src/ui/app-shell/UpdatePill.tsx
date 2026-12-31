// 顶栏上的「新版本」胶囊：发现更新的唯一常驻入口（画布里不出任何提示）。
// 外壳顶栏右簇里摆一份：`<UpdatePill host="appbar" />`。
// 收不收成带点的图标由顶栏的让位规则定（topbarYield：窄于 900 一律收，900 起走到第 ④ 步才收），点开是同一个弹窗。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle, IconDownload, IconRefresh } from '@tabler/icons-react'
import { WorkbenchButton } from '../../design'
import { cn } from '../../utils/cn'
import { shortVersion, type UpdaterErrorStage } from '../../../electron/shared/updateReminder'
import { useUpdateLocale } from './useUpdateLocale'
import { useUpdater } from './useUpdater'

export type UpdatePillPhase = 'available' | 'downloading' | 'downloaded' | 'error'

/**
 * 宿主只有外壳那一条 40px 合一顶栏（项目库与项目内共用，旧的项目库窗口栏 / NomiAppBar 已随外壳重设计删除）。
 * 胶囊照抄顶栏右簇那一族的骨架，不长成陌生控件。
 */
export type UpdatePillHost = 'appbar'

const HOST_CLASS: Record<UpdatePillHost, string> = {
  appbar: cn(
    'inline-flex items-center gap-1.5 h-8 px-2.5',
    'border border-transparent rounded-nomi-sm',
    'bg-transparent text-body-sm font-medium',
    'transition-[background,color] duration-nomi-fast ease-nomi-fast',
    'hover:bg-nomi-ink-05 active:bg-nomi-ink-05',
  ),
}

export function UpdatePillView({ phase, version, headline, percent = 0, failedStage = 'download', host, compact = false, onClick }: {
  phase: UpdatePillPhase
  version: string
  headline?: string | null
  percent?: number
  failedStage?: Exclude<UpdaterErrorStage, 'check'>
  host: UpdatePillHost
  /** 收成图标态（只留点，悬停 / 读屏出全句）；由宿主传，这里不再自己按视口宽收。 */
  compact?: boolean
  onClick?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const label = phase === 'downloading'
    ? t('updateReminder.badge.downloading', { percent })
    : phase === 'downloaded'
      ? t('updateReminder.badge.ready')
      : phase === 'error'
        ? t(failedStage === 'install' ? 'updateReminder.badge.installFailed' : 'updateReminder.badge.failed')
        : t('updateReminder.badge.available', { version: shortVersion(version) })
  const Icon = phase === 'error' ? IconAlertTriangle : phase === 'downloaded' ? IconRefresh : IconDownload
  const description = phase === 'available' && headline ? t('updateReminder.badge.preview', { label, headline }) : label
  return (
    <WorkbenchButton
      size="sm"
      iconTier="tool"
      data-board="release.pill"
      data-update-badge={phase}
      aria-label={description}
      title={description}
      className={cn(HOST_CLASS[host], compact && 'w-8 justify-center px-0', phase === 'error' ? 'text-nomi-danger' : 'text-nomi-accent', 'relative hover:text-nomi-ink')}
      onClick={onClick}
    >
      {compact || phase !== 'available' ? <Icon aria-hidden="true" /> : null}
      {(compact || phase === 'available') && (
        <span className={cn('size-1.5 shrink-0 rounded-full', compact && 'absolute right-0.5 top-0.5',
          phase === 'error' ? 'bg-nomi-danger' : 'bg-nomi-accent')} aria-hidden="true" />
      )}
      <span className={cn('tabular-nums', compact && 'hidden')} data-update-label>{label}</span>
    </WorkbenchButton>
  )
}

/** 有可展示的更新状态时才渲染；预览版 / 开发版 / 没桥的网页预览不出。 */
export function UpdatePill({ host, compact = false }: { host: UpdatePillHost; compact?: boolean }): JSX.Element | null {
  const updater = useUpdater()
  const locale = useUpdateLocale()
  const { phase } = updater
  if (!updater.supported || !updater.canCheckUpdates || !updater.latestVersion) return null
  // 手动检查失败（stage=check）不占顶栏：错误只在设置→关于里说。
  const failed = phase === 'error' && (updater.errorStage === 'download' || updater.errorStage === 'install')
  if (phase !== 'available' && phase !== 'downloading' && phase !== 'downloaded' && !failed) return null
  const latest = updater.notes.find((entry) => entry.version === updater.latestVersion)
  return (
    <UpdatePillView
      phase={phase as UpdatePillPhase}
      version={updater.latestVersion}
      headline={latest?.showcase?.hero[locale].headline ?? latest?.[locale].title}
      percent={updater.percent}
      failedStage={updater.errorStage === 'install' ? 'install' : 'download'}
      host={host}
      compact={compact}
      onClick={updater.openDialog}
    />
  )
}
