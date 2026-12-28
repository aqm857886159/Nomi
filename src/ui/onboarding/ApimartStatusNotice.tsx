import React from 'react'
import { IconAlertTriangle, IconExternalLink } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { openModelSettingsHome } from './apimartConnectRoute'
import { DecisionBar, ICON_TIERS, WorkbenchButton } from '../../design'

export function ApimartStatusNotice({ kind, onAction, id }: {
  kind: 'format' | 'keychain' | 'invalid' | 'offline'
  onAction: () => void
  id: string
}) {
  const { t } = useTranslation()
  const official = kind === 'format' || kind === 'invalid'
  return (
    <div role="alert" id={id} data-apimart-key-error={kind} className={`space-y-1.5 rounded-field px-3 py-2 text-body-sm ${kind === 'offline' ? 'border border-nomi-warning-edge bg-nomi-warning-soft text-nomi-warning-ink' : 'bg-workbench-danger-soft text-workbench-danger-ink'}`}>
      <div className="flex items-center gap-2 font-semibold">
        <IconAlertTriangle size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden />
        {t(`modelSetup.apimartVerification.${kind}Title`)}
      </div>
      <p className="m-0">{t(`modelSetup.apimartVerification.${kind}Body`)}</p>
      <DecisionBar
        middle={kind === 'offline' ? (
          <WorkbenchButton size="sm" variant="text" className="text-nomi-accent" onClick={() => openModelSettingsHome({ scrollToNetwork: true })}>
            {t('modelSetup.apimartVerification.network')}
          </WorkbenchButton>
        ) : null}
        primaryLabel={<>
          {official ? t('onboardingProviders.apimartConnect.openSite') : t(kind === 'offline' ? 'modelSetup.apimartVerification.recheck' : 'modelSetup.apimartVerification.retry')}
          {official ? <IconExternalLink aria-hidden /> : null}
        </>}
        onPrimary={onAction}
      />
    </div>
  )
}
