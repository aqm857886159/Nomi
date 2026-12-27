import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle, IconCircleCheck } from '@tabler/icons-react'
import { DesignButton, DesignSwitch, ICON_TIERS, NomiLoadingMark, NomiLogoMark, NomiWordmark, StatusBadge } from '../../design'
import { openWhatsNew } from '../../ui/app-shell/updateStore'
import { useUpdater } from '../../ui/app-shell/useUpdater'
import { FeedbackShareContent } from '../../ui/community/FeedbackShareContent'
import { OnboardingChecklistSection } from '../onboarding/OnboardingChecklist'
import { useOnboardingProgress } from '../onboarding/onboardingProgress'
import { SettingsGroup, SettingsPageHeader, SettingsRow } from './SettingsPrimitives'

// 设置「关于」分区（Option S-A v2 · SettingsRedesign.board.json）：
// 品牌与版本检查更新卡（真 NomiLogoMark / public/nomi-logo.svg）+ 帮助与引导（含从通用顶部迁入的「上手 4 步指引」/ 手册 / 反馈与分享）。
// 开屏 SplashIntro 与「重看开屏动画」保持删除（Q18）。

function platformLabel(info: { platform: string; arch: string } | null): string {
  if (!info) return ''
  const os = info.platform === 'win32' ? 'Windows' : info.platform === 'darwin' ? 'macOS' : info.platform
  return `${os} · ${info.arch}`
}

type AboutSectionProps = {
  /** 关掉设置弹窗——手册是「离开设置去看别的东西」，不关会被盖住。 */
  onClose: () => void
}

export function AboutSection({ onClose }: AboutSectionProps): JSX.Element {
  const { t } = useTranslation()
  const updater = useUpdater()
  const progress = useOnboardingProgress()
  const [view, setView] = React.useState<'about' | 'feedback' | 'onboarding'>('about')
  const [feedbackPage, setFeedbackPage] = React.useState<'home' | 'feedback' | 'share'>('home')

  if (view === 'feedback') {
    const feedbackTitle = feedbackPage === 'feedback'
      ? t('feedbackReport.title')
      : feedbackPage === 'share'
        ? t('community.shareTitle')
        : t('about.feedbackShare')
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        <SettingsPageHeader
          title={feedbackTitle}
          onBack={() => {
            if (feedbackPage === 'home') setView('about')
            else setFeedbackPage('home')
          }}
          backLabel={t('common.back')}
        />
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <FeedbackShareContent
            onBackToAbout={() => setView('about')}
            page={feedbackPage}
            onPageChange={setFeedbackPage}
            hideHeader
          />
        </div>
      </div>
    )
  }

  if (view === 'onboarding') {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        <SettingsPageHeader
          title={t('settings.about.onboardingRowTitle')}
          subtitle={t('settings.about.onboardingRowHint')}
          onBack={() => setView('about')}
          backLabel={t('common.back')}
        />
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <OnboardingChecklistSection forceVisible />
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <SettingsPageHeader title={t('settings.tab.about')} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <SettingsGroup>
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex min-w-0 items-center gap-3">
              <NomiLogoMark size={40} />
              <div className="min-w-0">
                <NomiWordmark fontSize={17} className="text-nomi-ink" />
                <p className="m-0 mt-0.5 text-caption text-nomi-ink-60">
                  {t('about.currentVersion', { version: updater.appInfo?.version ?? '…' })}
                  {updater.appInfo ? ` · ${platformLabel(updater.appInfo)}` : ''}
                </p>
              </div>
            </div>
            <div className="shrink-0">
              {!updater.supported ? (
                <span className="text-caption text-nomi-ink-60">{t('about.desktopUpdateUnsupported')}</span>
              ) : (
                <UpdateBody updater={updater} onClose={onClose} />
              )}
            </div>
          </div>
          {updater.supported && updater.appInfo?.canCheckUpdates ? (
            <SettingsRow
              wideHint
              title={t('about.earlyAccess')}
              subtitle={t('about.earlyAccessDescription')}
              data-about-early-access=""
              trailing={(
                <DesignSwitch
                  aria-label={t('about.earlyAccess')}
                  checked={updater.earlyAccess}
                  onChange={(event) => updater.setEarlyAccess(event.currentTarget.checked)}
                />
              )}
            />
          ) : null}
          {updater.rollbackVersion ? (
            <SettingsRow
              title={t('about.rollback', { version: updater.rollbackVersion })}
              subtitle={t('about.rollbackDescription')}
              data-about-rollback=""
              chevron
              onClick={updater.openRollback}
            />
          ) : null}
          {updater.appInfo && (() => {
            const { version } = updater.appInfo
            return (
              <SettingsRow
                title={t('updateReminder.showcase.title')}
                chevron
                onClick={() => {
                  onClose()
                  openWhatsNew(version)
                }}
              />
            )
          })()}
        </SettingsGroup>

        <SettingsGroup title={t('settings.about.groupHelp')}>
          <SettingsRow
            title={t('settings.about.onboardingRowTitle')}
            subtitle={t('settings.about.onboardingRowHint')}
            trailing={(
              <StatusBadge tone={progress.doneCount >= progress.total ? 'success' : 'info'}>
                {progress.doneCount} / {progress.total}
              </StatusBadge>
            )}
            chevron
            onClick={() => setView('onboarding')}
            dataAttrs={{ 'data-about-onboarding-entry': 'true' }}
          />
          <SettingsRow
            title={t('about.handbook')}
            subtitle={t('about.handbookDescription')}
            chevron
            onClick={() => {
              window.dispatchEvent(new CustomEvent('nomi-open-handbook'))
              onClose()
            }}
          />
          <SettingsRow
            title={t('about.feedbackShare')}
            subtitle={t('about.feedbackShareDescription')}
            chevron
            onClick={() => {
              setFeedbackPage('home')
              setView('feedback')
            }}
          />
        </SettingsGroup>
      </div>
    </div>
  )
}

function UpdateBody({ updater, onClose }: { updater: ReturnType<typeof useUpdater>; onClose: () => void }): JSX.Element {
  const { t } = useTranslation()
  const { phase } = updater

  if (!updater.canCheckUpdates) {
    return <p className="text-caption text-nomi-ink-60">{t('about.previewUpdatesDisabled')}</p>
  }

  if (phase === 'checking') {
    return (
      <div className="flex min-h-8 items-center gap-2 text-body-sm text-nomi-ink-80">
        <NomiLoadingMark size={16} label={t('about.checking')} />
        {t('about.checkingEllipsis')}
      </div>
    )
  }

  if (phase === 'up-to-date') {
    return (
      <div className="flex min-h-8 items-center gap-1.5 text-body-sm text-nomi-ink">
        <IconCircleCheck size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="text-nomi-success-ink" aria-hidden="true" />
        {t('about.upToDate')}
      </div>
    )
  }

  // 检查本身失败（断网 / 开发版）：就地说明 + 重试。下载 / 安装的失败走下面的「查看」，细节在更新弹窗里。
  if (phase === 'error' && updater.errorStage === 'check') {
    return (
      <div className="flex flex-col items-end gap-2">
        <div className="flex items-start gap-1.5 text-caption text-nomi-danger-ink">
          <IconAlertTriangle size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{updater.errorReason === 'offline' ? t('updateReminder.dialog.failedOffline') : t('about.updateError')}</span>
        </div>
        <DesignButton type="button" size="xs" variant="default" onClick={updater.retry}>{t('common.retry')}</DesignButton>
      </div>
    )
  }

  // 有更新的所有状态共用同一个弹窗（弹窗是下载 / 重启 / 去官网 / 重试的唯一入口），这里只报一句状态 + 「查看」。
  if (phase === 'available' || phase === 'downloading' || phase === 'downloaded' || phase === 'error') {
    const status = phase === 'downloading'
      ? t('updateReminder.badge.downloading', { percent: updater.percent })
      : phase === 'downloaded'
        ? t('updateReminder.badge.ready')
        : phase === 'error'
          ? t(updater.errorStage === 'install' ? 'updateReminder.badge.installFailed' : 'updateReminder.badge.failed')
          : t('updateReminder.badge.available', { version: updater.latestVersion ?? '' })
    return (
      <div className="flex min-h-8 items-center gap-3">
        <span className="text-caption text-nomi-ink">{status}</span>
        <DesignButton
          type="button"
          size="xs"
          variant="filled"
          onClick={() => {
            onClose()
            updater.openDialog()
          }}
        >
          {t('updateReminder.about.view')}
        </DesignButton>
      </div>
    )
  }

  // idle
  return (
    <DesignButton type="button" size="xs" variant="filled" onClick={updater.check}>{t('about.checkUpdate')}</DesignButton>
  )
}
