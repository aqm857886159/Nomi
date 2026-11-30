import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { DesignButton } from '../../design'
import { useAgentTraceDirectory } from '../../desktop/useAgentTraceDirectory'

export function AgentTraceSection(): JSX.Element | null {
  const { t } = useTranslation()
  const trace = useAgentTraceDirectory()
  if (!trace.available) return null
  return (
    <section className="px-3.5 py-2.5" data-settings-section="agent-trace">
      <div className="flex min-h-9 items-center gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-body-sm font-medium text-nomi-ink">{t('settings.general.trace.title')}</div>
          <div className="mt-0.5 text-caption text-nomi-ink-60">{t('settings.general.trace.description')}</div>
        </div>
        <DesignButton variant="default" size="xs" disabled={trace.busy} data-agent-trace-open="project" onClick={() => { void trace.open() }}>
          {t(trace.busy ? 'settings.general.trace.opening' : 'settings.general.trace.open')}
        </DesignButton>
      </div>
      {trace.message ? <p role="alert" className="mt-2 text-caption text-nomi-ink-60">{trace.message}</p> : null}
    </section>
  )
}
