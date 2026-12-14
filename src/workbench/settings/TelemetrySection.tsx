import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconEye, IconTrash } from '@tabler/icons-react'
import { assertNever } from '../../../electron/shared/contracts/remoteState'
import { DecisionBar, DesignButton, DesignSwitch, ICON_TIERS } from '../../design'
import { logRendererWarn } from '../../desktop/rendererLog'
import { SettingsRow } from './SettingsPrimitives'
import {
  applyTelemetryChoice,
  deleteAllTelemetryData,
  useTelemetryStore,
} from './telemetryStore'

export function TelemetrySection(): JSX.Element {
  const { t } = useTranslation()
  const { viewState, summary, hasApi, reload } = useTelemetryStore({ includeSummary: true })
  const [busy, setBusy] = React.useState(false)
  const [confirmingDelete, setConfirmingDelete] = React.useState(false)
  const [viewingSummary, setViewingSummary] = React.useState(false)

  if (!hasApi) return <></>

  const resolved = (() => {
    switch (viewState.status) {
      case 'loading':
        return {
          telemetryState: 'loading' as const,
          statusKey: 'statusLoading' as const,
          settings: null,
          unavailable: false,
        }
      case 'unavailable':
        return {
          telemetryState: 'unavailable' as const,
          statusKey: 'statusUnavailable' as const,
          settings: null,
          unavailable: true,
        }
      case 'ready': {
        const statusKey = viewState.settings.status === 'configured'
          ? 'statusConfigured'
          : viewState.settings.status === 'unconfigured'
            ? 'statusUnconfigured'
            : 'statusDisabled'
        return {
          telemetryState: viewState.settings.status,
          statusKey,
          settings: viewState.settings,
          unavailable: false,
        }
      }
      default:
        return assertNever(viewState)
    }
  })()

  const settings = resolved.settings

  const applyChoice = async (payload: { enabled: boolean; contentEnabled?: boolean }): Promise<void> => {
    setBusy(true)
    try {
      await applyTelemetryChoice(payload, { includeSummary: true })
    } catch (error: unknown) {
      // telemetryStore transitions to `unavailable` with an explicit retry surface.
      logRendererWarn('telemetry-settings-refresh-failed', undefined, error)
    } finally { setBusy(false) }
  }

  const toggleBasic = async (enabled: boolean): Promise<void> => {
    await applyChoice(enabled ? { enabled: true } : { enabled: false })
  }

  const toggleConversation = async (contentEnabled: boolean): Promise<void> => {
    if (!settings?.enabled) return
    await applyChoice({ enabled: true, contentEnabled })
  }

  // 告知范围升级后的再确认：和 Agent 面板里的再确认卡是同一个写入（enabled:true → 主进程把范围版本升到当前版）。
  const confirmScope = async (): Promise<void> => {
    await applyChoice({ enabled: true, contentEnabled: settings?.contentEnabled === true })
  }

  const removeAll = async (): Promise<void> => {
    setBusy(true)
    try {
      await deleteAllTelemetryData()
    } catch (error: unknown) {
      // telemetryStore transitions to `unavailable` with an explicit retry surface.
      logRendererWarn('telemetry-settings-refresh-failed', undefined, error)
    } finally { setBusy(false) }
  }

  const basicEnabled = settings?.enabled === true
  const conversationChecked = Boolean(basicEnabled && settings?.contentEnabled)
  return (
    <section
      className="divide-y divide-nomi-line-soft"
      data-settings-section="telemetry"
      data-telemetry-state={resolved.telemetryState}
    >
      <div className="px-3 py-2 text-caption text-nomi-ink-60" data-telemetry-intro>
        {t('settings.general.telemetry.description')}
      </div>

      {resolved.unavailable ? (
        <SettingsRow
          data-telemetry-error="true"
          wideHint
          title={(
            <span className="text-nomi-danger-ink">
              {t('settings.general.telemetry.statusUnavailable')}
            </span>
          )}
          trailing={(
            <DesignButton
              type="button"
              size="xs"
              variant="default"
              data-telemetry-retry="true"
              disabled={busy}
              onClick={() => { void reload() }}
            >
              {t('settings.general.telemetry.retry')}
            </DesignButton>
          )}
        />
      ) : null}

      <SettingsRow
        wideHint
        data-telemetry-slot="basic"
        title={(
          <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span>{t('settings.general.telemetry.basicLabel')}</span>
            <span
              className={`text-caption font-normal ${resolved.unavailable ? 'text-nomi-danger-ink' : 'text-nomi-ink-60'}`}
            >
              {t(`settings.general.telemetry.${resolved.statusKey}`)}
            </span>
          </span>
        )}
        subtitle={t('settings.general.telemetry.basicHint')}
        trailing={(
          <DesignSwitch
            aria-label={t('settings.general.telemetry.basicLabel')}
            checked={basicEnabled}
            disabled={busy || !settings}
            onChange={(event) => { void toggleBasic(event.currentTarget.checked) }}
          />
        )}
      />

      <SettingsRow
        wideHint
        disabled={!basicEnabled}
        data-telemetry-slot="conversation"
        title={t('settings.general.telemetry.conversationLabel')}
        subtitle={t('settings.general.telemetry.conversationHint')}
        trailing={(
          <DesignSwitch
            aria-label={t('settings.general.telemetry.conversationLabel')}
            checked={conversationChecked}
            disabled={busy || !settings || !basicEnabled}
            onChange={(event) => { void toggleConversation(event.currentTarget.checked) }}
          />
        )}
      />

      <div
        data-telemetry-disclosures-slot="ready"
        className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 px-3 py-3 text-caption leading-relaxed"
      >
        <span className="whitespace-nowrap font-medium text-nomi-ink-60">{t('settings.general.telemetry.neverCollectsLabel')}</span>
        <span className="text-nomi-ink-80">{t('settings.general.telemetry.neverCollectsValue')}</span>

        <span className="whitespace-nowrap font-medium text-nomi-ink-60">{t('settings.general.telemetry.benefitsLabel')}</span>
        <div className="flex flex-col gap-0.5 text-nomi-ink-80">
          <span>{t('settings.general.telemetry.benefitsLine1')}</span>
          <span>{t('settings.general.telemetry.benefitsLine2')}</span>
          <span>{t('settings.general.telemetry.benefitsLine3')}</span>
        </div>

        <span className="whitespace-nowrap font-medium text-nomi-ink-60">{t('settings.general.telemetry.neverDoesLabel')}</span>
        <span className="text-nomi-ink-80">{t('settings.general.telemetry.neverDoesValue')}</span>

        <span className="whitespace-nowrap font-medium text-nomi-ink-60">{t('settings.general.telemetry.afterOffLabel')}</span>
        <span className="text-nomi-ink-80">{t('settings.general.telemetry.afterOffValue')}</span>
      </div>

      {basicEnabled && settings && settings.scopeVersion < 3 && !settings.decidedAt ? (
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
              onClick={() => { setViewingSummary(true); void reload() }}
            >
              {t('settings.general.telemetry.viewSummary')}
            </DesignButton>
            {confirmingDelete ? (
              <div className="flex flex-wrap items-center gap-2 rounded-nomi-sm border border-nomi-line-soft px-2 py-1" data-telemetry-delete-confirm>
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
