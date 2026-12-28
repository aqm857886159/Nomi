import React from 'react'
import { IconExternalLink } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DecisionBar, WorkbenchButton } from '../../design'
import { buildApimartUrl, openExternalUrlWithDebounce } from './apimartConnectRoute'

export function ApimartBalanceNotice({ kind, recheck }: { kind: 'topup' | 'keyQuota'; recheck: () => void }) {
  const { t } = useTranslation()
  const lastOpened = React.useRef(0)
  const topup = kind === 'topup'
  return <div role="status" data-apimart-topup={topup || undefined} data-apimart-key-quota={!topup || undefined} className="space-y-2 rounded-field border border-nomi-warning-edge bg-nomi-warning-soft p-3 text-body-sm text-nomi-ink">
    <p className="m-0 text-nomi-warning-ink">{t(topup ? 'modelSetup.apimartVerification.topupBody' : 'modelSetup.apimartVerification.keyQuotaBody')}</p>
    <DecisionBar
      middle={<WorkbenchButton size="sm" onClick={recheck}>{t('modelSetup.apimartVerification.recheck')}</WorkbenchButton>}
      primaryLabel={<>{t(topup ? 'modelSetup.apimartVerification.topup' : 'modelSetup.apimartVerification.manageKey')}<IconExternalLink aria-hidden /></>}
      onPrimary={() => openExternalUrlWithDebounce(buildApimartUrl(topup ? '/billing' : '/keys'), lastOpened)}
    />
    {topup && <p className="text-caption text-nomi-ink-60">{t('modelSetup.apimartVerification.delayed')}</p>}
  </div>
}
