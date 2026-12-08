import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconEye, IconTrash } from '@tabler/icons-react'
import { DecisionBar, DesignButton, DesignSwitch, ICON_TIERS, StatusBadge } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { markAgentConsentScopeAsked } from '../onboarding/onboardingState'
import type { TelemetrySettingsView, TelemetrySummary } from '../../../electron/shared/contracts/telemetry'
import { SettingsRow } from './SettingsPrimitives'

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
    <section
      className="divide-y divide-nomi-line"
      data-settings-section="telemetry"
      data-telemetry-state={settings?.status || 'loading'}
    >
      <SettingsRow
        wideHint
        data-telemetry-slot="basic"
        title={(
          <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span>{t('settings.general.telemetry.basicLabel')}</span>
            <span className="text-caption font-normal text-nomi-ink-60">{t(`settings.general.telemetry.${statusKey}`)}</span>
          </span>
        )}
        subtitle={t('settings.general.telemetry.basicHint')}
        trailing={(
          <DesignSwitch
            aria-label={t('settings.general.telemetry.toggle')}
            checked={settings?.enabled === true}
            disabled={busy || !settings}
            onChange={(event) => { void toggle(event.currentTarget.checked) }}
          />
        )}
      />

      <SettingsRow
        wideHint
        disabled
        data-telemetry-slot="conversation"
        title={t('settings.general.telemetry.conversationLabel')}
        subtitle={t('settings.general.telemetry.conversationHint')}
        trailing={(
          <StatusBadge tone="neutral">{t('settings.general.telemetry.slotReserved')}</StatusBadge>
        )}
      />

      {/* O-loop Slice 4 预留槽位：四行固定告知清单将挂入此处 */}
      <div data-telemetry-disclosures-slot="reserved" className="hidden" />

      {settings?.enabled && settings.scopeVersion < 2 ? (
        <SettingsRow
          data-telemetry-scope-notice
          wideHint
          title={t('settings.general.telemetry.scopeNotice')}
          trailing={(
            <DesignButton type="button" size="xs" variant="default" disabled={busy} onClick={() => { void confirmScope() }}>
              {t('settings.general.telemetry.scopeConfirm')}
            </DesignButton>
          )}
        />
      ) : null}

      <div className="space-y-2 px-3 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <details className="min-w-0 flex-1 text-caption text-nomi-ink-60" data-telemetry-detail>
            <summary className="cursor-pointer text-body-sm font-medium text-nomi-ink">{t('settings.general.telemetry.listSummary')}</summary>
            <p className="mt-1.5 leading-4 text-nomi-ink-60">{t('settings.general.telemetry.detail')}</p>
          </details>
          <div className="flex flex-wrap items-center gap-2">
            <DesignButton
              type="button"
              size="xs"
              variant="default"
              disabled={busy || !settings}
              leftSection={<IconEye size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
              onClick={() => { setViewingSummary(true); void refresh() }}
            >
              {t('settings.general.telemetry.viewSummary')}
            </DesignButton>
            {confirmingDelete ? (
              <div className="flex flex-wrap items-center gap-2 rounded-nomi-sm border border-nomi-line px-2 py-1" data-telemetry-delete-confirm>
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
              <DesignButton
                type="button"
                size="xs"
                variant="subtle"
                disabled={busy || !summary || (summary.pendingCount + summary.sentCount === 0)}
                leftSection={<IconTrash size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
                onClick={() => setConfirmingDelete(true)}
              >
                {t('settings.general.telemetry.deleteAll')}
              </DesignButton>
            )}
          </div>
        </div>
        {summary ? (
          <div className="text-micro text-nomi-ink-40" data-telemetry-summary>
            {t('settings.general.telemetry.summary', { pending: summary.pendingCount, sent: summary.sentCount })}
            {viewingSummary ? (
              <div className="mt-2 grid gap-1 text-micro text-nomi-ink-60" data-telemetry-summary-list>
                {[...summary.pending.map((item) => ({ ...item, state: 'pending' })), ...summary.sent.map((item) => ({ ...item, state: 'sent' }))].slice(-20).map((item, index) => (
                  <div key={`${item.timestamp}-${item.eventName}-${index}`} className="flex items-center justify-between gap-2">
                    <span>{item.eventName}</span><span>{item.state === 'pending' ? t('settings.general.telemetry.pending') : t('settings.general.telemetry.sent')}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}
