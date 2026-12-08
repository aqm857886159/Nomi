import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconFileZip } from '@tabler/icons-react'
import { DesignButton, ICON_TIERS } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type { DiagnosticsExportResult } from '../../../electron/shared/contracts/diagnostics'
import { SettingsRow } from './SettingsPrimitives'

export function DiagnosticsBundleSection(): JSX.Element {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.settings?.diagnostics
  const [busy, setBusy] = React.useState(false)
  const [result, setResult] = React.useState<DiagnosticsExportResult | null>(null)

  if (!api) return <></>

  const exportBundle = async (): Promise<void> => {
    setBusy(true)
    setResult(null)
    try {
      setResult(await api.exportBundle())
    } catch {
      setResult({ ok: false, reason: 'failed' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      data-settings-section="diagnostics"
      data-diagnostics-state={busy ? 'exporting' : result?.ok ? 'saved' : result ? result.reason : 'idle'}
    >
      <SettingsRow
        wideHint
        title={t('settings.general.diagnostics.title')}
        subtitle={t('settings.general.diagnostics.description')}
        trailing={(
          <DesignButton
            type="button"
            variant="default"
            size="xs"
            disabled={busy}
            loading={busy}
            leftSection={<IconFileZip size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
            onClick={() => { void exportBundle() }}
          >
            {busy ? t('settings.general.diagnostics.exporting') : t('settings.general.diagnostics.export')}
          </DesignButton>
        )}
      />
      <div className="space-y-2 px-3 pb-3">
        <details className="text-caption text-nomi-ink-60">
          <summary className="cursor-pointer text-body-sm font-medium text-nomi-ink">{t('settings.general.diagnostics.detailSummary')}</summary>
          <p className="mt-1.5 leading-4 text-nomi-ink-60">{t('settings.general.diagnostics.contentNotice')}</p>
        </details>
        {result ? (
          <div className="text-micro text-nomi-ink-40" data-diagnostics-result>
            {result.ok
              ? t('settings.general.diagnostics.saved', {
                  count: result.entryCount,
                  size: (result.totalBytes / (1024 * 1024)).toFixed(1),
                })
              : t(result.reason === 'canceled' ? 'settings.general.diagnostics.canceled' : 'settings.general.diagnostics.failed')}
          </div>
        ) : null}
      </div>
    </section>
  )
}
