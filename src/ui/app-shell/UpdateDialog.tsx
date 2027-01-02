// Installation and retry stay with the updater. Only the content and its preview are shared.
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle, IconExternalLink, IconShieldCheck } from '@tabler/icons-react'
import { DecisionBar, DesignModal, DesignProgress, ICON_TIERS, WorkbenchButton } from '../../design'
import { ErrorDetailsDisclosure } from '../../workbench/observability/ErrorDetailsDisclosure'
import { FeedbackButton } from '../community/FeedbackButton'
import { showcaseForRelease, updaterFailureSurface, type UpdaterErrorStage, type UpdaterErrorReason } from '../../../electron/shared/updateReminder'
import { showcaseCover, type ShowcaseContent } from '../../../electron/shared/releaseShowcase'
import { FullNotesLink, ReleaseShowcaseView } from './ReleaseShowcaseView'
import { ReleaseHero } from './ReleaseShowcaseMedia'
import { getDesktopBridge } from '../../desktop/bridge'
import { useUpdateStore } from './updateStore'
import { useRunningTaskCount } from './useRunningTaskCount'
import { deriveDialogView } from './updateDialogView'
import { formatInstallerSize } from './formatInstallerSize'
import { useReleaseAsset, useUpdateLocale } from './useUpdateLocale'
import { useUpdater } from './useUpdater'

export type UpdateDialogView = 'available' | 'downloading' | 'ready' | 'failed' | 'mac-steps'

function TrustMetaStrip(): JSX.Element {
  const { t } = useTranslation()
  return (
    <p className="m-0 flex items-center gap-1.5 text-caption text-nomi-ink-60">
      <IconShieldCheck {...ICON_TIERS.corner} className="shrink-0" aria-hidden="true" />
      {t('updateReminder.dialog.localData')}
    </p>
  )
}

/** 装更新时 Nomi 从屏上消失大约几秒。云端 Windows 三种装法量到 16～20 秒，装机场景 A17 / A19 每次都印出来，变了改这里。 */
const INSTALL_AWAY_SECONDS = 20

/** 失败话术：先说原因，再说下一步（不承诺「会接着下」）。 */
function failureKey(stage: UpdaterErrorStage | null | undefined, reason: UpdaterErrorReason | null | undefined): string {
  if (updaterFailureSurface(stage) === 'install') return 'updateReminder.dialog.failedInstall'
  if (reason === 'offline') return 'updateReminder.dialog.failedOffline'
  if (reason === 'interrupted') return 'updateReminder.dialog.failedInterrupted'
  return 'updateReminder.dialog.failedOther'
}

export type UpdateDialogCardProps = {
  view: UpdateDialogView
  showcase: ShowcaseContent
  /** Design Lab can preview a release before its tagged assets exist. */
  localMedia?: boolean
  /** 当前运行版本：传入且与目标版本不同时，在版头胶囊展示 `v{from} → v{to}`。 */
  currentVersion?: string | null
  releaseUrl: string | null
  /** 来自更新信息里安装包的文件大小；拿不到就不写这一行。 */
  sizeLabel?: string | null
  /** false = 未签名 Mac：主动作是「去下载新版」。 */
  canAutoInstall: boolean
  percent?: number
  runningTasks?: number
  /** 主进程拒绝了立即重启安装（有任务在跑，数量未知）：显示「有任务在跑」说明，不给重启按钮。 */
  installBlocked?: boolean
  errorMessage?: string
  errorStage?: UpdaterErrorStage | null
  errorReason?: UpdaterErrorReason | null
  onClose?: () => void
  onDownload?: () => void
  onOpenDownload?: () => void
  onInstall?: () => void
  onRetry?: () => void
  opened?: boolean
}

/** 弹窗身体（`role=dialog` 的那块 section）。纯展示：设计实验室用夹具直接渲染它，生产由 UpdateDialog 接状态。 */
export function UpdateDialogCard({
  view,
  showcase,
  localMedia,
  currentVersion,
  releaseUrl,
  sizeLabel,
  canAutoInstall,
  percent = 0,
  runningTasks = 0,
  installBlocked = false,
  errorMessage,
  errorStage,
  errorReason,
  onClose,
  onDownload,
  onOpenDownload,
  onInstall,
  onRetry,
  opened = true,
}: UpdateDialogCardProps): JSX.Element {
  const { t } = useTranslation()
  const noop = (): void => undefined
  const blocked = runningTasks > 0 || installBlocked
  const locale = useUpdateLocale()
  const shown = showcase.version
  const resolve = useReleaseAsset(shown, localMedia)
  const isInstallFailure = updaterFailureSurface(errorStage) === 'install'
  const title = view === 'ready'
    ? t('updateReminder.dialog.readyTitle', { version: shown })
    : view === 'downloading'
      ? t('updateReminder.dialog.downloadingTitle', { version: shown })
      : view === 'failed'
        ? t(isInstallFailure ? 'updateReminder.dialog.installFailedTitle' : 'updateReminder.dialog.failedTitle')
        : view === 'mac-steps'
          ? t('updateReminder.dialog.macTitle', { version: shown })
          : t('updateReminder.dialog.availableTitle', { version: shown })
  const failure = t(failureKey(errorStage, errorReason), { seconds: INSTALL_AWAY_SECONDS })
  const link = releaseUrl ? <FullNotesLink href={releaseUrl} /> : undefined
  if (view === 'available' || view === 'downloading') {
    const download = t(canAutoInstall ? 'updateReminder.dialog.download' : 'updateReminder.dialog.goDownload')
    return (
      <ReleaseShowcaseView
        opened={opened}
        title={title}
        showcase={showcase}
        localMedia={localMedia}
        currentVersion={currentVersion}
        onClose={onClose ?? noop}
        actions={view === 'available' ? (
          <div className="space-y-2.5">
            <TrustMetaStrip />
            <DecisionBar
              leading={link}
              size="md"
              primaryClassName="h-9 px-5 font-semibold"
              cancelLabel={t('updateReminder.dialog.later')}
              onCancel={onClose}
              primaryLabel={sizeLabel ? t('updateReminder.dialog.withSize', { action: download, size: sizeLabel }) : download}
              onPrimary={(canAutoInstall ? onDownload : onOpenDownload) ?? noop}
            />
          </div>
        ) : (
          <div className="space-y-2" data-update-progress={percent}>
            <DesignProgress value={percent} size="sm" />
            <p role="status" className="m-0 text-caption tabular-nums text-nomi-ink-60">
              {t('updateReminder.dialog.progress', { percent })}
            </p>
            <TrustMetaStrip />
            <DecisionBar leading={link} size="md" primaryLabel={t('updateReminder.dialog.continue')} onPrimary={onClose ?? noop} />
          </div>
        )}
      />
    )
  }

  const hasTeaser = view === 'ready' && !!showcase.hero.media && !!showcaseCover(showcase.hero.media)
  const subtitle = view === 'failed' || hasTeaser ? null : showcase.hero[locale].headline
  const guarded = blocked && (view === 'ready' || (view === 'failed' && isInstallFailure))
  const macSteps = [
    t('updateReminder.dialog.macSteps.open'),
    t('updateReminder.dialog.macSteps.replace'),
    t('updateReminder.dialog.macSteps.relaunch'),
  ]

  return (
    <DesignModal
      opened={opened}
      onClose={onClose ?? noop}
      centered
      size={540}
      innerScroll
      withinPortal={false}
      closeOnClickOutside={false}
      closeButtonProps={{ 'aria-label': t('common.close') }}
      title={title}
      classNames={{ header: 'border-b border-nomi-line-soft', title: 'block m-0 text-title font-semibold text-nomi-ink' }}
      header={(name) => (
        <span className="min-w-0 flex-1">
          {name}
          {subtitle && <span className="mt-1 block text-body-sm font-normal leading-snug text-nomi-ink-60">{subtitle}</span>}
        </span>
      )}
      actions={
        <footer data-board="release.footer">
          {guarded ? (
            <DecisionBar leading={link} primaryLabel={t('runtime.design.gotIt')} onPrimary={onClose ?? noop} />
          ) : view === 'ready' ? (
            <DecisionBar leading={link} size="md" primaryClassName="h-9 px-5 font-semibold"
              cancelLabel={t('common.later')} onCancel={onClose}
              primaryLabel={t('updateReminder.dialog.restart', { version: shown })} onPrimary={onInstall ?? noop} />
          ) : view === 'failed' ? (
            <DecisionBar cancelLabel={t('common.later')} onCancel={onClose} primaryLabel={t('common.retry')} onPrimary={onRetry ?? noop} />
          ) : (
            <DecisionBar
              leading={(
                <WorkbenchButton
                  variant="text"
                  size="sm"
                  iconTier="corner"
                  onClick={onOpenDownload}
                >
                  {t('updateReminder.dialog.reopenDownload')}
                  <IconExternalLink aria-hidden="true" />
                </WorkbenchButton>
              )}
              primaryLabel={t('runtime.design.gotIt')}
              onPrimary={onClose ?? noop}
            />
          )}
        </footer>
      }
    >
      <div className="space-y-3 pt-4">
        {hasTeaser && (
          <ReleaseHero compact hero={showcase.hero} resolve={resolve}
            versionLabel={t('updateReminder.showcase.version', { version: shown })} />
        )}
        {guarded ? (
          <div
            className="flex items-start gap-2.5 rounded-nomi-sm border border-nomi-warning-edge bg-nomi-warning-soft px-3 py-2.5 text-body-sm text-nomi-warning-ink"
            data-update-running={runningTasks || 'unknown'}
          >
            <IconAlertTriangle
              size={ICON_TIERS.tool.size}
              stroke={ICON_TIERS.tool.stroke}
              className="mt-0.5 shrink-0 text-workbench-warning"
              aria-hidden="true"
            />
            <p className="m-0 min-w-0 leading-relaxed">
              {runningTasks > 0 ? t('updateReminder.dialog.running', { count: runningTasks }) : t('updateReminder.dialog.runningUnknown')}
            </p>
          </div>
        ) : null}

        {view === 'ready' && !blocked ? (
          <>
            <p className="m-0 text-body-sm text-nomi-ink-80">{t('updateReminder.dialog.restartOrLater', { seconds: INSTALL_AWAY_SECONDS })}</p>
            <TrustMetaStrip />
          </>
        ) : null}

        {view === 'failed' && !guarded ? (
          <div className="rounded-nomi-sm border border-nomi-danger-edge bg-nomi-danger-soft p-3 text-body-sm text-nomi-danger-ink">
            <p className="m-0 flex items-start gap-2">
              <IconAlertTriangle
                size={ICON_TIERS.tool.size}
                stroke={ICON_TIERS.tool.stroke}
                className="mt-0.5 shrink-0 text-workbench-danger"
                aria-hidden="true"
              />
              <span className="min-w-0" data-update-failure={errorReason ?? 'other'}>{failure}</span>
            </p>
            {/* 原文是英文技术串，不当正文：折叠在「技术详情」里，和节点错误卡同一个做法。 */}
            {errorMessage ? (
              <div className="mt-2 pl-6">
                <ErrorDetailsDisclosure raw={errorMessage}>
                  <FeedbackButton request={{ summary: failure }} />
                </ErrorDetailsDisclosure>
              </div>
            ) : null}
          </div>
        ) : null}

        {view === 'mac-steps' ? (
          <ol className="m-0 flex list-none flex-col gap-2.5 p-0" data-update-mac-steps="true">
            {macSteps.map((step, index) => (
              <li key={step} className="flex items-center gap-3 text-body-sm text-nomi-ink">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-nomi-ink-05 text-caption font-semibold text-nomi-ink-80 tabular-nums" aria-hidden="true">{index + 1}</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </DesignModal>
  )
}

/** 详情可用时保持宿主挂载，只有用户请求才打开。 */
export function UpdateDialog(): JSX.Element | null {
  const updater = useUpdater()
  const macStepsShown = useUpdateStore((state) => state.macStepsShown)
  const runningTasks = useRunningTaskCount()
  // 把「画布这边还有几个排队 / 生成中的任务」报给主进程；能不能立刻重启安装由主进程判（这里只负责提示）。
  const reportBusy = getDesktopBridge()?.update?.reportBusy
  React.useEffect(() => { void reportBusy?.(runningTasks)?.catch(() => undefined) }, [reportBusy, runningTasks])
  const view = deriveDialogView({ phase: updater.phase, errorStage: updater.errorStage, canAutoInstall: updater.canAutoInstall, macStepsShown })
  const version = updater.latestVersion
  const showcase = React.useMemo(() => version
    ? showcaseForRelease(version, updater.notes) : null, [updater.notes, version])
  if (!view || !showcase) return null

  return (
    <UpdateDialogCard
      opened={updater.dialogOpen}
      view={view}
      key={showcase.version}
      showcase={showcase}
      currentVersion={updater.appInfo?.version ?? null}
      releaseUrl={updater.releaseUrl}
      sizeLabel={formatInstallerSize(updater.sizeBytes)}
      canAutoInstall={updater.canAutoInstall}
      percent={updater.percent}
      runningTasks={runningTasks}
      installBlocked={updater.installBlocked}
      errorMessage={updater.errorMessage}
      errorStage={updater.errorStage}
      errorReason={updater.errorReason}
      onClose={updater.closeDialog}
      onDownload={updater.download}
      onOpenDownload={updater.openDownload}
      onInstall={updater.install}
      onRetry={updater.retry}
    />
  )
}
