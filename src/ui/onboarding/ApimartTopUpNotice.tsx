import React from 'react'
import { IconExternalLink } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignButton, ICON_TIERS } from '../../design'
import { buildApimartUrl, openExternalUrlWithDebounce } from './apimartConnectRoute'

export function ApimartBalanceNotice({ kind, recheck }: { kind: 'topup' | 'keyQuota'; recheck: () => void }) {
  const { t } = useTranslation()
  const lastOpened = React.useRef(0)
  const topup = kind === 'topup'
  return <div role="status" data-apimart-topup={topup || undefined} data-apimart-key-quota={!topup || undefined} className="space-y-2 rounded-field border border-nomi-warning-edge bg-nomi-warning-soft p-3 text-body-sm text-nomi-ink">
    <p className="m-0 text-nomi-warning-ink">{t(topup ? 'modelSetup.apimartVerification.topupBody' : 'modelSetup.apimartVerification.keyQuotaBody')}</p>
    <div className="flex flex-wrap items-center gap-2">
      <DesignButton
        size="xs"
        variant="filled"
        onClick={() => openExternalUrlWithDebounce(buildApimartUrl(topup ? '/billing' : '/keys'), lastOpened)}
        rightSection={<IconExternalLink size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden />}
      >
        {t(topup ? 'modelSetup.apimartVerification.topup' : 'modelSetup.apimartVerification.manageKey')}
      </DesignButton>
      <DesignButton size="xs" variant="default" onClick={recheck}>{t('modelSetup.apimartVerification.recheck')}</DesignButton>
    </div>
    {topup && <p className="text-caption text-nomi-ink-60">{t('modelSetup.apimartVerification.delayed')}</p>}
  </div>
}
