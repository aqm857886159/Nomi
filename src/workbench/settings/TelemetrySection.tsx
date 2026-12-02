import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconEye, IconTrash } from '@tabler/icons-react'
import { DecisionBar, DesignButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { markAgentConsentScopeAsked } from '../onboarding/onboardingState'
import type { TelemetrySettingsView, TelemetrySummary } from '../../../electron/shared/contracts/telemetry'

export function TelemetrySection(): JSX.Element {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.settings?.telemetry
  const [settings, setSettings] = React.useState<TelemetrySettingsView | null>(null)
  const [summary, setSummary] = React.useState<TelemetrySummary | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [confirmingDelete, setConfirmingDelete] = React.useState(false)
  const [viewingSummary, setViewingSummary] = React.useState(false)

  const refresh = React.useCallback(async (): Promise<void> => {
    if (!api) return
    try {
      const [next, local] = await Promise.all([api.get(), api.summary()])
      setSettings(next)
      setSummary(local)
    } catch { /* old preload or unavailable settings: remain quiet */ }
  }, [api])

  React.useEffect(() => { void refresh() }, [refresh])

  const toggle = async (enabled: boolean): Promise<void> => {
    if (!api) return
    setBusy(true)
    try {
      const next = await api.set({ enabled })
      setSettings(next)
      const local = await api.summary()
      setSummary(local)
    } finally { setBusy(false) }
  }

  // 告知范围升级后的再确认：和 Agent 面板里的再确认卡是同一个写入（enabled:true → 主进程把范围版本升到当前版）。
  const confirmScope = async (): Promise<void> => {
    markAgentConsentScopeAsked()
    await toggle(true)
  }

  const removeAll = async (): Promise<void> => {
    if (!api) return
    setBusy(true)
    try {
      await api.deleteAll()
      await refresh()
    } finally { setBusy(false) }
  }

  if (!api) return <></>
  const statusKey = settings?.status === 'configured' ? 'statusConfigured' : settings?.status === 'unconfigured' ? 'statusUnconfigured' : 'statusDisabled'
  return (
    <section className="px-3.5 py-2" data-settings-section="telemetry" data-telemetry-state={settings?.status || 'loading'}>
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="text-body-sm font-medium text-nomi-ink">{t('settings.general.telemetry.title')}</span>
            <span className="text-caption text-nomi-ink-40">{t(`settings.general.telemetry.${statusKey}`)}</span>
          </div>
          <p className="mt-0.5 text-caption leading-snug text-nomi-ink-60">{t('settings.general.telemetry.description')}</p>
        </div>
        <label className="flex shrink-0 items-center gap-2 cursor-pointer">
          <span className="sr-only">{t('settings.general.telemetry.toggle')}</span>
          <input
            type="checkbox"
            aria-label={t('settings.general.telemetry.toggle')}
            checked={settings?.enabled === true}
            disabled={busy || !settings}
            onChange={(event) => { void toggle(event.target.checked) }}
            className="size-4 accent-nomi-accent"
          />
        </label>
      </div>
      {settings?.enabled && settings.scopeVersion < 2 ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-nomi-sm border border-nomi-line px-2.5 py-1.5" data-telemetry-scope-notice>
          <p className="m-0 min-w-0 flex-1 text-caption leading-snug text-nomi-ink-60">{t('settings.general.telemetry.scopeNotice')}</p>
          <DesignButton type="button" size="xs" variant="default" disabled={busy} onClick={() => { void confirmScope() }}>
            {t('settings.general.telemetry.scopeConfirm')}
          </DesignButton>
        </div>
      ) : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <details className="min-w-0 flex-1 text-caption text-nomi-ink-40" data-telemetry-detail>
          <summary className="cursor-pointer text-nomi-ink-60">{t('settings.general.telemetry.detailSummary')}</summary>
          <p className="mt-1 leading-snug">{t('settings.general.telemetry.detail')}</p>
        </details>
        <div className="flex flex-wrap items-center gap-1.5">
          <DesignButton type="button" size="xs" variant="default" disabled={busy || !settings} leftSection={<IconEye size={13} aria-hidden="true" />} onClick={() => { setViewingSummary(true); void refresh() }}>
            {t('settings.general.telemetry.viewSummary')}
          </DesignButton>
          {confirmingDelete ? (
            <div className="flex items-center gap-2 rounded-nomi-sm border border-nomi-line px-2 py-0.5" data-telemetry-delete-confirm>
              <span className="text-caption text-nomi-ink-60">{t('settings.general.telemetry.deleteConfirm')}</span>
              <DecisionBar
                inline
                cancelLabel={t('common.cancel')}
                onCancel={() => setConfirmingDelete(false)}
                primaryLabel={t('settings.general.telemetry.deleteAll')}
                onPrimary={() => { setConfirmingDelete(false); void removeAll() }}
                tone="danger"
              />
            </div>
          ) : (
            <DesignButton type="button" size="xs" variant="subtle" disabled={busy || !summary || (summary.pendingCount + summary.sentCount === 0)} leftSection={<IconTrash size={13} aria-hidden="true" />} onClick={() => setConfirmingDelete(true)}>
              {t('settings.general.telemetry.deleteAll')}
            </DesignButton>
          )}
        </div>
      </div>
      {summary ? <div className="mt-1.5 text-micro text-nomi-ink-40" data-telemetry-summary>
        {t('settings.general.telemetry.summary', { pending: summary.pendingCount, sent: summary.sentCount })}
        {viewingSummary ? <div className="mt-1.5 grid gap-1 text-micro text-nomi-ink-60" data-telemetry-summary-list>
          {[...summary.pending.map((item) => ({ ...item, state: 'pending' })), ...summary.sent.map((item) => ({ ...item, state: 'sent' }))].slice(-20).map((item, index) => (
            <div key={`${item.timestamp}-${item.eventName}-${index}`} className="flex items-center justify-between gap-2">
              <span>{item.eventName}</span><span>{item.state === 'pending' ? t('settings.general.telemetry.pending') : t('settings.general.telemetry.sent')}</span>
            </div>
          ))}
        </div> : null}
      </div> : null}
    </section>
  )
}
