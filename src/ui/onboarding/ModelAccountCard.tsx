import React, { type JSX } from 'react'
import { IconChevronRight, IconDots, IconExternalLink, IconRefresh } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignButton, ICON_TIERS, IconActionButton, VendorLogoImage, WorkbenchMenu } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type { ModelAccountBalance } from '../../../electron/shared/contracts/modelSettingsAccount'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'
import { formatCreditValue } from '../../workbench/generationCanvas/spend/sendCostFormat'
import { SettingsLogoFrame } from '../../workbench/settings/SettingsPrimitives'
import { useModelUsage, usageTotal } from './useModelUsage'
import { ModelStatusMark } from './ModelStatusMark'
import type { ConnectionStatusPresentation } from '../../../electron/shared/modelStatusPresentation'
import { formatApimartBalance } from './apimartBalance'
import { openExternalUrlWithDebounce } from './apimartConnectRoute'
import type { KnownVendor } from '../../config/knownVendors'

export function ModelAccountCard({ vendor, platform, needsTextModel = false, status, name, logo, onReplaceKey, onAddress, onManage, onDisconnect, onUsage, readOnly }: {
  vendor: string
  /** 供应商清单里这家的首屏声明（充值页、有没有 Key 额度）。 */
  platform: NonNullable<KnownVendor['home']>
  /** 这家不能写字、别处也还没有能写字的模型：在卡上说清，别让人接完才发现助手用不了。 */
  needsTextModel?: boolean
  status: ConnectionStatusPresentation
  name: string
  logo?: string
  onReplaceKey: () => void
  onAddress: () => void
  onManage: () => void
  onDisconnect: () => void
  onUsage: () => void
  readOnly: boolean
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const [balance, setBalance] = React.useState<ModelAccountBalance | null>()
  const [loading, setLoading] = React.useState(true)
  const [revision, refresh] = React.useReducer(n => n + 1, 0)
  const lastOpened = React.useRef(0)
  const { periods, refresh: refreshUsage } = useModelUsage(vendor)
  React.useEffect(() => {
    let active = true
    const read = (force: boolean) => {
      setLoading(true)
      void Promise.resolve(getDesktopBridge()?.onboarding?.modelAccount?.(vendor, force)).then(
        result => { if (active) setBalance(result ?? null) },
        () => { if (active) setBalance(null) },
      ).finally(() => { if (active) setLoading(false) })
    }
    read(revision > 0)
    const focus = () => read(false)
    window.addEventListener('focus', focus)
    return () => { active = false; window.removeEventListener('focus', focus) }
  }, [vendor, revision])
  const total = periods && usageTotal(periods[7])
  const credits = (amount: number) => t('settings.modelsHome.credits', { amount: formatCreditValue(amount, i18n.language) })
  const unknown = loading ? '…' : t('settings.modelsHome.unavailable')
  const stale = (at: number) => (
    <small className="block text-caption text-nomi-ink-60">
      {t('settings.modelsHome.stale', {
        time: new Date(at).toLocaleString(i18n.language, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      })}
    </small>
  )
  const reload = () => { refresh(); refreshUsage() }
  const retryButton = (
    <DesignButton type="button" size="xs" variant="default" onClick={reload}>
      {t('settings.modelsHome.retry')}
    </DesignButton>
  )
  const balanceText = formatApimartBalance(t, i18n.language, balance && {
    remainCredits: balance.accountCredits, reportedBalance: balance.reportedBalance, unlimited: false,
  })
  const quotaText = balance?.unlimited
    ? t('settings.modelsHome.unlimited')
    : balance?.keyCredits != null
      ? credits(balance.keyCredits)
      : unknown
  const weekCreditsText = total
    ? total.credits === null
      ? t('settings.modelsHome.pending')
      : total.unknownRuns > 0
        ? `${credits(total.credits)} · ${t('settings.modelsHome.unknownRuns', { count: total.unknownRuns })}`
        : credits(total.credits)
    : periods === undefined
      ? '…'
      : t('settings.modelsHome.unavailable')

  return (
    <section data-model-account={vendor} className="overflow-hidden rounded-nomi border border-nomi-line-soft bg-nomi-ink-05/40">
      <header className="flex items-center gap-3 border-b border-nomi-line-soft px-3 py-3">
        <SettingsLogoFrame className="size-8">
          {logo ? <VendorLogoImage src={logo} className="size-full" /> : null}
        </SettingsLogoFrame>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-body font-semibold text-nomi-ink">{translateModelDisplayText(name)}</strong>
            {status.state === 'ready' ? (
              <span className="inline-flex h-5 items-center rounded-pill bg-nomi-success-soft px-2 text-micro font-medium text-nomi-success-ink">
                {t('settings.modelsHome.connected')}
              </span>
            ) : <ModelStatusMark status={status} variant="pill" />}
          </div>
          {/* The card only renders for a key the OS secure storage decrypted (onboardingDrawerConnections), so the storage line is always true here. */}
          <div data-model-key-storage className="mt-0.5 font-mono text-caption text-nomi-ink-60">
            {balance?.keySuffix && <>••••{balance.keySuffix} · </>}{t('settings.modelsHome.keychain')}
          </div>
        </div>
        <IconActionButton
          size={28}
          className="!size-7 shrink-0 text-nomi-ink-60 hover:text-nomi-ink"
          icon={<IconRefresh size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />}
          aria-label={t('settings.modelsHome.refresh')}
          title={t('settings.modelsHome.refresh')}
          loading={loading}
          disabled={loading}
          onClick={reload}
        />
        <WorkbenchMenu
          align="end"
          escapeLayer="menu"
          trigger={(
            <IconActionButton
              size={28}
              className="!size-7 shrink-0 text-nomi-ink-60 hover:text-nomi-ink"
              icon={<IconDots size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />}
              aria-label={t('settings.modelsHome.more')}
              title={t('settings.modelsHome.more')}
            />
          )}
          items={[
            { id: 'replace-key', label: t('settings.modelsHome.replaceKey'), onSelect: onReplaceKey, disabled: readOnly },
            { id: 'address', label: t('settings.modelsHome.address'), onSelect: onAddress },
            { id: 'models', label: t('settings.modelsHome.manage'), onSelect: onManage },
            { id: 'disconnect', label: t('settings.modelsHome.disconnect', { name: translateModelDisplayText(name) }), onSelect: onDisconnect, danger: true, disabled: readOnly },
          ]}
        />
      </header>
      {needsTextModel && (
        <p data-model-account-no-text className="m-0 border-b border-nomi-line-soft bg-nomi-info-soft px-3 py-2 text-caption text-nomi-info-ink">
          {t('settings.modelsHome.noTextModel')}
        </p>
      )}

      <div
        data-model-account-balance-row
        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-3"
      >
        <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
          <div className="text-body-sm font-medium text-nomi-ink">{t('settings.modelsHome.balance')}</div>
          {balance?.accountStaleSince ? stale(balance.accountStaleSince) : null}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <strong className="text-body font-semibold tabular-nums text-nomi-ink">{balanceText ?? unknown}</strong>
          {!loading && (balanceText === null || balance?.accountStaleSince != null) && retryButton}
          <a
            href={platform.topUpUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={event => {
              event.preventDefault()
              openExternalUrlWithDebounce(event.currentTarget.href, lastOpened)
            }}
            className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-nomi-sm border border-nomi-line bg-nomi-paper px-2.5 text-caption font-medium text-nomi-ink transition-colors duration-nomi-fast ease-nomi-fast hover:bg-nomi-ink-05"
          >
            <span>{t('settings.modelsHome.topup')}</span>
            <IconExternalLink size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
          </a>
        </div>
      </div>

      <div
        data-model-account-summary-grid
        className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3 border-t border-nomi-line-soft px-3 py-3 text-caption text-nomi-ink-60"
      >
        {platform.keyQuota && (
          <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
            <p className="m-0">
              {t('settings.modelsHome.quota')} · <strong className="font-semibold tabular-nums text-nomi-ink">{quotaText}</strong>
            </p>
            {balance?.quotaStaleSince ? stale(balance.quotaStaleSince) : null}
            {balance?.quotaStaleSince ? (
              retryButton
            ) : balance?.unlimited ? (
              <p className="m-0">{t('settings.modelsHome.bound')}</p>
            ) : !loading && balance?.keyCredits == null ? (
              retryButton
            ) : null}
          </div>
        )}
        <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
          <p className="m-0">
            {t('settings.modelsHome.week')} · <strong className="font-semibold tabular-nums text-nomi-ink">{weekCreditsText}</strong>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {total ? <span>{t('settings.modelsHome.runs', { count: total.runs })}</span> : null}
            <DesignButton
              type="button"
              size="xs"
              variant="default"
              rightSection={<IconChevronRight size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
              onClick={onUsage}
            >
              {t('settings.modelsHome.usageTitle')}
            </DesignButton>
          </div>
        </div>
      </div>
    </section>
  )
}
