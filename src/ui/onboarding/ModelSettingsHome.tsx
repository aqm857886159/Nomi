import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesktopHttpCertificationRun } from '../../desktop/onboardingBridgeTypes'
import { getDesktopBridge } from '../../desktop/bridge'
import { builtinVendorKeyOfKey } from '../../../electron/shared/builtinVendorIdentity'
import { confirmDialog, DesignButton, DesignSearchInput, NomiLoadingMark, StatusBadge, VendorLogoImage, WORKBENCH_BUTTON_PRIMARY_CLASS } from '../../design'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'
import type { ModelCatalogReadOnlyDto } from '../../workbench/api/modelCatalogApi'
import { SettingsGroup, SettingsLogoFrame, SettingsPageHeader, SettingsRow } from '../../workbench/settings/SettingsPrimitives'
import { AiAssistedOnboardingSection } from './AiAssistedOnboardingSection'
import { openApimartConnect } from './apimartConnectRoute'
import { ModelAccountCard } from './ModelAccountCard'
import { CatalogStatusNotices } from './ModelCatalogNotices'
import type { ChipModel } from './ModelChipGroups'
import { ModelStatusMark } from './ModelStatusMark'
import { connectionHomeStatus } from './modelSettingsHomeState'
import { QuotedUiNames } from './QuotedUiNames'

export type ModelSettingsHomeConnection = {
  vendorKey: string
  name: string
  kind: 'api' | 'local' | 'account'
  models: ChipModel[]
  auxiliaryCounts?: { tools: number; routes: number }
  logo?: string
  glyph?: string
  /** 这家要 key 而没有（本地 / 会员 / 不需要 key 的家不给）——连接级「待接入」只认这一条事实。 */
  keyMissing?: boolean
  onOpen: () => void
}

function ConnectionMark({ connection }: { connection: ModelSettingsHomeConnection }): JSX.Element {
  return (
    <SettingsLogoFrame>
      <span
        data-connection-mark={connection.logo ? 'logo' : 'monogram'}
        className="grid size-full place-items-center"
      >
        {connection.logo ? (
          <VendorLogoImage src={connection.logo} className="size-full" />
        ) : (
          <span className="text-caption font-semibold leading-none text-nomi-ink-60">
            {(connection.glyph || translateModelDisplayText(connection.name)).trim().slice(0, 2).toUpperCase()}
          </span>
        )}
      </span>
    </SettingsLogoFrame>
  )
}

const BANNER_SEEN = 'nomi:model-settings:legacy-notice:v1'

type Props = {
  accounts: ModelSettingsHomeConnection[]
  previous: ModelSettingsHomeConnection[]
  connections: ModelSettingsHomeConnection[]
  loaded: boolean
  bridgeMissing: boolean
  loadError: string | null
  readOnly: ModelCatalogReadOnlyDto | null
  taskCount: number
  adapterRuns: readonly DesktopHttpCertificationRun[]
  taskContent?: React.ReactNode
  onReplaceKey?: (vendor: string) => void
  onAddress: (vendor: string) => void
  onUsage: (vendor: string) => void
  onWays: () => void
  onChanged: () => void
  onReload: () => void
}

export function ModelSettingsHome({
  accounts,
  previous,
  connections,
  loaded,
  bridgeMissing,
  loadError,
  readOnly,
  taskCount,
  adapterRuns,
  taskContent,
  onReplaceKey,
  onAddress,
  onUsage,
  onWays,
  onChanged,
  onReload,
}: Props): JSX.Element {
  const { t } = useTranslation()
  const [search, setSearch] = React.useState('')
  const [seen, setSeen] = React.useState(() => {
    try { return localStorage.getItem(BANNER_SEEN) === '1' } catch { return false }
  })
  const [error, setError] = React.useState('')
  const dismiss = () => {
    setSeen(true)
    try { localStorage.setItem(BANNER_SEEN, '1') } catch { /* Session dismissal still applies. */ }
  }
  const disconnect = async (c: ModelSettingsHomeConnection) => {
    const ok = await confirmDialog({
      title: t('onboardingProviders.vendorCard.disconnectTitle'),
      message: t('onboardingProviders.vendorCard.disconnectMessage', { name: c.name }),
      confirmLabel: t('onboardingProviders.vendorCard.disconnect'),
      danger: true,
    })
    if (!ok) return
    try {
      getDesktopBridge()!.modelCatalog.clearVendorApiKey(c.vendorKey)
      setError('')
      onChanged()
    } catch (e) { setError(t('onboardingProviders.vendorCard.disconnectFailed', { message: String(e) })) }
  }

  // 常驻紧凑搜索框：只要已接入 ≥1 个平台即显示（不再等老连接 > 4）。
  const showSearch = connections.length >= 1 || accounts.length >= 1 || previous.length >= 1
  const query = showSearch ? search.trim().toLocaleLowerCase() : ''
  const matchesConnection = (c: ModelSettingsHomeConnection) => {
    if (!query) return true
    return [c.name, translateModelDisplayText(c.name), c.vendorKey, ...c.models.flatMap(m => [m.modelKey, m.labelZh])]
      .some(value => value.toLocaleLowerCase().includes(query))
  }
  const filteredAccounts = accounts.filter(matchesConnection)
  const filteredPrevious = previous.filter(matchesConnection)
  const matchingModels = React.useMemo(() => {
    if (!query) return []
    const all = [...accounts, ...previous]
    return all.flatMap((c) =>
      c.models
        .filter((m) => [m.modelKey, m.labelZh, c.name, translateModelDisplayText(c.name)].some((v) => v.toLocaleLowerCase().includes(query)))
        .map((m) => ({ connection: c, model: m })),
    ).slice(0, 12)
  }, [accounts, previous, query])

  const models = accounts.flatMap(c => c.models).filter(m => m.availability?.usable)
  const counts = Object.fromEntries(['image', 'video', 'audio', 'text'].map(kind => [kind, models.filter(m => m.kind === kind).length]))
  const subtitle = [
    previous.length ? t('settings.modelsHome.legacyCount', { count: previous.length }) : '',
    accounts.length ? t('settings.modelsHome.accountConnected') : t('settings.modelsHome.disconnected'),
    accounts.length ? t('settings.modelsHome.counts', counts) : '',
  ].filter(Boolean).join(' · ')

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-model-settings-page="home" data-board="settings.models.account-replace-key-and-search">
      <SettingsPageHeader
        title={t('onboardingProviders.drawer.home.title')}
        subtitle={loaded && !loadError ? subtitle : undefined}
        boardAnchor="settings.header"
      />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <CatalogStatusNotices readOnly={readOnly} loadError={loadError} onRetry={onReload} />
        {bridgeMissing ? (
          <div role="alert" className="flex items-center gap-2 text-caption text-nomi-ink-60">
            {t('onboardingProviders.drawer.bridgeMissingTitle')}
            <DesignButton onClick={onReload}>{t('common.reload')}</DesignButton>
          </div>
        ) : !loaded ? (
          <NomiLoadingMark size={16} />
        ) : (
          <>
            {filteredAccounts.map(c => (
              <ModelAccountCard
                key={c.vendorKey}
                vendor={c.vendorKey}
                name={c.name}
                logo={c.logo}
                onReplaceKey={() => (onReplaceKey ?? onAddress)(c.vendorKey)}
                onAddress={() => onAddress(c.vendorKey)}
                onManage={c.onOpen}
                onDisconnect={() => { void disconnect(c) }}
                readOnly={Boolean(readOnly)}
                onUsage={() => onUsage(c.vendorKey)}
              />
            ))}
            {!accounts.length && !loadError && !readOnly && (
              <button
                type="button"
                data-model-home-available="apimart"
                onClick={openApimartConnect}
                className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-nomi border border-nomi-line bg-nomi-paper p-3.5 text-left transition-colors duration-nomi-fast ease-nomi-fast hover:bg-nomi-ink-05"
              >
                <span className="min-w-0 flex-1">
                  <strong className="block text-body-sm font-semibold text-nomi-ink">{t('settings.modelsHome.platform')}</strong>
                  <span className="mt-0.5 block text-caption text-nomi-ink-60">{t('settings.modelsHome.intro')}</span>
                </span>
                <span className={WORKBENCH_BUTTON_PRIMARY_CLASS + ' shrink-0 rounded-pill px-3 py-1 text-caption font-semibold'}>
                  {t('settings.modelsHome.connect')}
                </span>
              </button>
            )}
            {error && <p role="alert" className="text-caption text-workbench-danger">{error}</p>}

            {showSearch ? (
              <div data-board="settings.search">
                <DesignSearchInput
                  className="w-full"
                  value={search}
                  onChange={setSearch}
                  placeholder={t('settings.modelsHome.searchPlaceholder')}
                  ariaLabel={t('onboardingProviders.drawer.home.search')}
                />
              </div>
            ) : null}

            {query && matchingModels.length > 0 ? (
              <SettingsGroup title={t('onboardingProviders.drawer.home.search')}>
                {matchingModels.map(({ connection, model }) => (
                  <SettingsRow
                    key={`${connection.vendorKey}/${model.modelKey}`}
                    title={translateModelDisplayText(model.labelZh || model.modelKey)}
                    subtitle={`${translateModelDisplayText(connection.name)} · ${model.modelKey}`}
                    chevron
                    onClick={connection.onOpen}
                  />
                ))}
              </SettingsGroup>
            ) : null}

            {query && filteredAccounts.length === 0 && filteredPrevious.length === 0 && matchingModels.length === 0 ? (
              <p className="px-1 text-caption text-nomi-ink-60">{t('onboardingProviders.drawer.home.noResults')}</p>
            ) : null}

            {taskCount > 0 && <section data-model-home-task-strip>{taskContent}</section>}

            <SettingsGroup title={t('settings.modelsHome.others')}>
              <AiAssistedOnboardingSection connections={connections} runs={adapterRuns} />
              <SettingsRow
                data-model-home-action="other-ways"
                title={t('settings.modelsHome.waysTitle')}
                subtitle={t('settings.modelsHome.waysHint')}
                chevron
                onClick={onWays}
                ariaLabel={t('settings.modelsHome.waysTitle')}
              />
            </SettingsGroup>

            {previous.length > 0 && (
              <div className="space-y-2.5" data-model-home-connected>
                {!seen && (
                  <div data-legacy-notice className="rounded-nomi-sm bg-nomi-info-soft p-3 text-caption text-nomi-info-ink">
                    <p>{t('settings.modelsHome.banner')}</p>
                    <button type="button" className="mt-1 cursor-pointer border-0 bg-transparent p-0 font-semibold text-nomi-info-ink hover:underline" onClick={dismiss}>
                      {t('settings.modelsHome.dismiss')}
                    </button>
                  </div>
                )}
                <SettingsGroup
                  title={t('settings.modelsHome.legacy')}
                  headerRight={t('settings.modelsHome.connections', { count: previous.length })}
                >
                  {filteredPrevious.map(c => (
                    <SettingsRow
                      key={c.vendorKey}
                      title={translateModelDisplayText(c.name)}
                      leadingLogo={<ConnectionMark connection={c} />}
                      trailing={(
                        <span className="inline-flex items-center gap-2">
                          <StatusBadge tone={builtinVendorKeyOfKey(c.vendorKey) === 'kie' ? 'success' : 'warning'} className="normal-case">
                            <QuotedUiNames text={t(builtinVendorKeyOfKey(c.vendorKey) === 'kie' ? 'settings.modelsHome.kie' : 'settings.modelsHome.maintenance')} />
                          </StatusBadge>
                          <ModelStatusMark status={connectionHomeStatus(c)} variant="row" />
                        </span>
                      )}
                      chevron
                      onClick={c.onOpen}
                      dataAttrs={{ 'data-model-home-connection': c.vendorKey }}
                    />
                  ))}
                  {!filteredPrevious.length && <p className="p-3 text-caption text-nomi-ink-60">{t('onboardingProviders.drawer.home.noResults')}</p>}
                </SettingsGroup>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
