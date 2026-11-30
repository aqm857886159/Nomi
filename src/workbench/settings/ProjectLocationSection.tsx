import type { ToastType } from '../../ui/toast'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronDown, IconCircleCheck, IconFolderOpen, IconRefresh, IconSettings } from '@tabler/icons-react'
import { DesignButton, ICON_TIERS } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { cn } from '../../utils/cn'
import type {
  DesktopProjectLocation,
  DesktopProjectLocationError,
  DesktopProjectLocationResult,
} from '../../desktop/settingsBridge'
import { SettingsGroup } from './SettingsPrimitives'

const ERROR_KEY: Record<DesktopProjectLocationError, string> = {
  'not-directory': 'settings.file.projectLocationErrorNotDirectory',
  'not-writable': 'settings.file.projectLocationErrorNotWritable',
  'open-failed': 'settings.file.projectLocationErrorOpenFailed',
  'managed-by-environment': 'settings.file.projectLocationManaged',
  'inside-app': 'settings.file.projectLocationErrorInsideApp',
  missing: 'settings.file.projectLocationErrorMissing',
}

type CheckFeedback = {
  tone: ToastType
  messageKey: string
}

export function ProjectLocationSection(): JSX.Element {
  const { t } = useTranslation()
  const [location, setLocation] = React.useState<DesktopProjectLocation | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [checking, setChecking] = React.useState(false)
  const [showSyncSteps, setShowSyncSteps] = React.useState(false)
  const [checkFeedback, setCheckFeedback] = React.useState<CheckFeedback | null>(null)

  React.useEffect(() => {
    let active = true
    const api = getDesktopBridge()?.settings?.projectLocation
    if (!api) {
      setLoading(false)
      return () => { active = false }
    }
    void api.get()
      .then((result) => {
        if (!active) return
        if (result.ok) setLocation(result.location)
        else setCheckFeedback({ tone: 'error', messageKey: ERROR_KEY[result.error] })
      })
      .catch(() => {
        if (active) setCheckFeedback({ tone: 'error', messageKey: 'settings.file.projectLocationErrorUnknown' })
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [t])

  const run = async (action: () => Promise<DesktopProjectLocationResult>): Promise<void> => {
    setBusy(true)
    setCheckFeedback(null)
    try {
      const result = await action()
      if (result.ok) {
        if (!result.canceled) setLocation(result.location)
      } else {
        setCheckFeedback({ tone: 'error', messageKey: ERROR_KEY[result.error] })
      }
    } catch {
      setCheckFeedback({ tone: 'error', messageKey: 'settings.file.projectLocationErrorUnknown' })
    } finally {
      setBusy(false)
    }
  }

  const api = getDesktopBridge()?.settings?.projectLocation
  const managed = location?.source === 'environment'
  const unavailable = loading || busy || !api

  const checkDirectory = async (): Promise<void> => {
    if (!api) return
    setChecking(true)
    setCheckFeedback(null)
    try {
      const result = await api.check()
      if (result.ok) {
        setLocation(result.location)
        setCheckFeedback({ tone: 'success', messageKey: 'settings.file.projectLocationCheckSuccess' })
      } else {
        setCheckFeedback({ tone: 'error', messageKey: ERROR_KEY[result.error] })
      }
    } catch {
      setCheckFeedback({ tone: 'error', messageKey: 'settings.file.projectLocationErrorUnknown' })
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="space-y-5" data-settings-project-location aria-busy={loading || busy}>
      <SettingsGroup
        title={t('settings.file.projectLocation')}
        titleId="settings-project-location-title"
      >
        <div className="p-3.5">
          <div
            className="truncate rounded-nomi-sm border border-nomi-line-soft bg-nomi-ink-05 px-3 py-2 font-mono text-caption text-nomi-ink-80"
            data-project-location-path
            title={location?.path || undefined}
          >
            {location?.path || (loading ? t('settings.file.projectLocationLoading') : t('settings.file.projectLocationUnavailable'))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <DesignButton
              type="button"
              variant="filled"
              disabled={unavailable || managed}
              leftSection={<IconSettings size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
              onClick={() => { if (api) void run(api.pick) }}
            >
              {t('settings.file.projectLocationChange')}
            </DesignButton>
            <DesignButton
              type="button"
              variant="default"
              disabled={unavailable || !location}
              leftSection={<IconFolderOpen size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
              onClick={() => { if (api) void run(api.reveal) }}
            >
              {t('settings.file.projectLocationReveal')}
            </DesignButton>
            {location?.source === 'custom' ? (
              <DesignButton
                type="button"
                variant="subtle"
                disabled={unavailable}
                leftSection={<IconRefresh size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
                onClick={() => { if (api) void run(api.reset) }}
              >
                {t('settings.file.projectLocationReset')}
              </DesignButton>
            ) : null}
          </div>
          <div className="mt-2.5 text-caption leading-relaxed text-nomi-ink-60">
            {managed ? t('settings.file.projectLocationManaged') : t('settings.file.projectLocationHint')}
          </div>
        </div>

        <div className="p-3.5" data-settings-project-sync aria-labelledby="settings-project-sync-title">
          <div className="flex items-center justify-between gap-3">
            <div id="settings-project-sync-title" className="text-body-sm font-medium text-nomi-ink">
              {t('settings.file.projectLocationSyncTitle')}
            </div>
            <button
              type="button"
              className="inline-flex shrink-0 items-center gap-1 border-0 bg-transparent p-0 text-caption text-nomi-ink-60 cursor-pointer hover:text-nomi-ink disabled:cursor-not-allowed disabled:opacity-50"
              aria-expanded={showSyncSteps}
              aria-controls="settings-project-sync-steps"
              onClick={() => setShowSyncSteps((current) => !current)}
            >
              {showSyncSteps ? t('settings.file.projectLocationSyncStepsClose') : t('settings.file.projectLocationSyncSteps')}
              <IconChevronDown size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className={showSyncSteps ? 'rotate-180' : undefined} aria-hidden="true" />
            </button>
          </div>
          <div className="mt-1 text-caption leading-relaxed text-nomi-ink-60">{t('settings.file.projectLocationSyncShortHint')}</div>
          {showSyncSteps ? (
            <ol id="settings-project-sync-steps" className="mt-3 grid gap-2.5 text-body-sm leading-relaxed text-nomi-ink-60">
              <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-2">
                <span className="text-nomi-ink-40">1</span>
                <span>
                  {t('settings.file.projectLocationSyncStepInstallPrefix')}{' '}
                  <a href="https://www.verysync.com/" target="_blank" rel="noreferrer" className="text-nomi-accent underline underline-offset-2">{t('settings.file.projectLocationSyncToolVerySync')}</a>{' '}
                  {t('settings.file.projectLocationSyncOr')}{' '}
                  <a href="https://www.jianguoyun.com/s/downloads" target="_blank" rel="noreferrer" className="text-nomi-accent underline underline-offset-2">{t('settings.file.projectLocationSyncToolNutstore')}</a>
                  {t('settings.file.projectLocationSyncStepInstallSuffix')}
                </span>
              </li>
              <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-2">
                <span className="text-nomi-ink-40">2</span>
                <span>{t('settings.file.projectLocationSyncStepAdd')}</span>
              </li>
              <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-2">
                <span className="text-nomi-ink-40">3</span>
                <span>{t('settings.file.projectLocationSyncStepWait')}</span>
              </li>
            </ol>
          ) : null}
          <div className="mt-3 flex items-center justify-between gap-3 rounded-nomi-sm bg-workbench-success-soft px-3 py-2" aria-live="polite">
            <div className="flex min-w-0 items-center gap-1.5 text-caption text-workbench-success">
              <IconCircleCheck size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
              <span className="truncate">{t('settings.file.projectLocationConfigured')}</span>
            </div>
            <button
              type="button"
              className="shrink-0 border-0 bg-transparent p-0 text-caption font-medium text-workbench-success cursor-pointer hover:underline disabled:cursor-not-allowed disabled:opacity-50"
              disabled={unavailable || checking}
              onClick={() => { void checkDirectory() }}
            >
              {checking ? t('settings.file.projectLocationChecking') : t('settings.file.projectLocationCheck')}
            </button>
          </div>
          <div
            className={cn('mt-2 text-caption', checkFeedback?.tone === 'error' ? 'text-workbench-danger' : 'text-nomi-ink-60')}
            data-project-location-check-feedback
            data-feedback-state={checking ? 'checking' : checkFeedback?.tone || 'idle'}
            data-feedback-tone={checkFeedback?.tone || 'idle'}
            role="status"
            aria-live="polite"
            aria-atomic="true"
            aria-busy={checking}
          >
            {checking ? t('settings.file.projectLocationChecking') : checkFeedback ? t(checkFeedback.messageKey) : null}
          </div>
        </div>
      </SettingsGroup>
    </div>
  )
}
