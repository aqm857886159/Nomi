import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { DesignButton } from '../../design'
import { useAgentTraceDirectory } from '../../desktop/useAgentTraceDirectory'
import { SettingsRow } from './SettingsPrimitives'

export function AgentTraceSection(): JSX.Element | null {
  const { t } = useTranslation()
  const trace = useAgentTraceDirectory()
  if (!trace.available) return null
  return (
    <section data-settings-section="agent-trace">
      <SettingsRow
        wideHint
        title={t('settings.general.trace.title')}
        subtitle={t('settings.general.trace.description')}
        trailing={(
          <DesignButton variant="default" size="xs" disabled={trace.busy} data-agent-trace-open="project" onClick={() => { void trace.open() }}>
            {t(trace.busy ? 'settings.general.trace.opening' : 'settings.general.trace.open')}
          </DesignButton>
        )}
      />
      {trace.message ? <p role="alert" className="m-0 px-3 pb-3 text-caption text-nomi-ink-60">{trace.message}</p> : null}
    </section>
  )
}
