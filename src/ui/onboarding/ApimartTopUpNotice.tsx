import React from 'react'
import { IconExternalLink } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignButton, ICON_TIERS } from '../../design'
import { APIMART_REGISTER_URL } from './apimartConnectRoute'

export function ApimartTopUpNotice({ recheck }: { recheck: () => void }) {
  const { t } = useTranslation()
  const openBilling = () => {
    const url = new URL(APIMART_REGISTER_URL)
    url.pathname = '/billing'
    window.open(url.href, '_blank', 'noopener')
  }
  return <div role="status" data-apimart-topup className="space-y-2 rounded-field border border-nomi-warning-edge bg-nomi-warning-soft p-3 text-body-sm text-nomi-ink">
    <p className="m-0 text-nomi-warning-ink">{t('modelSetup.apimartVerification.topupBody')}</p>
    <div className="flex flex-wrap items-center gap-2">
      <DesignButton
        size="xs"
        variant="filled"
        onClick={openBilling}
        rightSection={<IconExternalLink size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden />}
      >
        {t('modelSetup.apimartVerification.topup')}
      </DesignButton>
      <DesignButton size="xs" variant="default" onClick={recheck}>{t('modelSetup.apimartVerification.recheck')}</DesignButton>
    </div>
    <p className="text-caption text-nomi-ink-60">{t('modelSetup.apimartVerification.delayed')}</p>
  </div>
}
