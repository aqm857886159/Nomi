import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesktopHttpCertificationRun, IntegrationHandoff } from '../../desktop/onboardingBridgeTypes'
import { userFailureText } from '../../workbench/observability/userText'
import { getDesktopBridge } from '../../desktop/bridge'
import { confirmDialog, DesignButton, DesignEmptyState, DesignSearchInput, NomiLoadingMark, VendorLogoImage } from '../../design'
import { VENDOR_LOGOS } from '../../assets/vendor-logos'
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
import type { ConnectionGroups, VendorMaintenance } from './onboardingDrawerConnections'
import { VendorMaintenanceBadge } from './VendorMaintenanceBadge'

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
  savedOnly?: boolean
  signedInAccount?: boolean
  maintenance?: VendorMaintenance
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

const MODEL_PREVIEW_LIMIT = 12

type Props = {
  assistedSession?: IntegrationHandoff | null
  groups: ConnectionGroups
  onOpenModel: (model: ChipModel) => void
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
  assistedSession = null,
  groups,
  onOpenModel,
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
  const [expanded, setExpanded] = React.useState(false)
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
    } catch (error) { setError(userFailureText('onboardingProviders.failure.disconnect', error)) }
  }

  const accounts = groups.apimart.filter(c => !c.savedOnly)
  const sections = [
    { id: 'apimart', title: t('settings.modelsHome.platform'), rows: groups.apimart.filter(c => c.savedOnly) },
    { id: 'local', title: t('settings.modelsHome.local'), rows: groups.local },
    { id: 'custom', title: t('settings.modelsHome.custom'), rows: groups.custom },
    { id: 'legacyBuiltin', title: t('settings.modelsHome.legacy'), rows: groups.legacyBuiltin },
  ]
  const all = Object.values(groups).flat()
  const showSearch = all.length > 0
  const query = showSearch ? search.trim().toLocaleLowerCase() : ''
  const matches = (value: string) => value.toLocaleLowerCase().includes(query)
  const matchedConnections = new Set<ModelSettingsHomeConnection>()
  const matchingModels = query ? all.flatMap(connection => {
    const vendorMatch = [connection.name, translateModelDisplayText(connection.name), connection.vendorKey].some(matches)
    const rows = connection.models.filter(m => vendorMatch ||
      [m.modelKey, m.labelZh, translateModelDisplayText(m.labelZh)].some(matches))
    if (vendorMatch || rows.length) matchedConnections.add(connection)
    return rows.map(model => ({ connection, model }))
  }) : []
  const matchesConnection = (c: ModelSettingsHomeConnection) => !query || matchedConnections.has(c)
  const filteredAccounts = accounts.filter(matchesConnection)
  const visibleSections = sections.map(section => ({
    ...section, rows: section.rows.filter(matchesConnection),
  })).filter(section => section.rows.length > 0)
  const visibleModels = expanded ? matchingModels : matchingModels.slice(0, MODEL_PREVIEW_LIMIT)
  const remaining = matchingModels.length - visibleModels.length

  const models = accounts.filter(c => connectionHomeStatus(c).state === 'ready')
    .flatMap(c => c.models).filter(m => m.availability?.usable)
  const counts = Object.fromEntries(['image', 'video', 'audio', 'text'].map(kind => [kind, models.filter(m => m.kind === kind).length]))
  const subtitle = [
    groups.legacyBuiltin.length ? t('settings.modelsHome.legacyCount', { count: groups.legacyBuiltin.length }) : '',
    !accounts.length ? t('settings.modelsHome.disconnected') : models.length ? t('settings.modelsHome.accountConnected') : '',
    models.length ? t('settings.modelsHome.counts', counts) : '',
  ].filter(Boolean).join(' · ')

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-model-settings-page="home" data-board="settings.models.account-replace-key-and-search">
      <SettingsPageHeader
        title={t('onboardingProviders.drawer.home.title')}
        subtitle={loaded && !loadError ? subtitle : undefined}
        boardAnchor="settings.header"
      />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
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
                status={connectionHomeStatus(c)}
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
              <SettingsGroup>
                <SettingsRow
                  wideHint
                  dataAttrs={{ 'data-model-home-available': 'apimart' }}
                  title={t('settings.modelsHome.platform')}
                  subtitle={t('settings.modelsHome.intro')}
                  leadingLogo={(
                    <SettingsLogoFrame className="size-8">
                      <VendorLogoImage src={VENDOR_LOGOS.apimart} className="size-full" />
                    </SettingsLogoFrame>
                  )}
                  trailing={(
                    <span className="inline-flex h-7 items-center rounded-nomi-sm bg-nomi-ink px-3 text-caption font-medium text-nomi-paper">
                      {t('settings.modelsHome.connect')}
                    </span>
                  )}
                  onClick={openApimartConnect}
                />
              </SettingsGroup>
            )}
            {error && <p role="alert" className="text-caption text-workbench-danger-ink">{error}</p>}

            {showSearch ? (
              <div data-board="settings.search">
                <DesignSearchInput
                  className="w-full"
                  value={search}
                  onChange={value => {
                    setSearch(value)
                    setExpanded(false)
                  }}
                  placeholder={t('settings.modelsHome.searchPlaceholder')}
                  ariaLabel={t('onboardingProviders.drawer.home.search')}
                />
              </div>
            ) : null}

            {query && matchingModels.length > 0 ? (
              <SettingsGroup title={t('onboardingProviders.drawer.home.search')}>
                {visibleModels.map(({ connection, model }) => (
                  <SettingsRow
                    key={`${model.vendorKey}/${model.modelKey}`}
                    title={translateModelDisplayText(model.labelZh || model.modelKey)}
                    subtitle={`${translateModelDisplayText(connection.name)} · ${model.modelKey}`}
                    chevron
                    onClick={() => onOpenModel(model)}
                  />
                ))}
                {remaining > 0 && (
                  <DesignButton variant="subtle" className="w-full" onClick={() => setExpanded(true)}>
                    {t('settings.modelsHome.showMoreModels', { count: remaining })}
                  </DesignButton>
                )}
              </SettingsGroup>
            ) : null}

            {query && matchedConnections.size === 0 ? (
              <DesignEmptyState title={t('onboardingProviders.drawer.home.noResults')} className="py-4" />
            ) : null}

            {taskCount > 0 && <section data-model-home-task-strip>{taskContent}</section>}

            <SettingsGroup title={t('settings.modelsHome.others')}>
              <AiAssistedOnboardingSection session={assistedSession} connections={connections} runs={adapterRuns} />
              <SettingsRow
                data-model-home-action="other-ways"
                title={t('settings.modelsHome.waysTitle')}
                subtitle={t('settings.modelsHome.waysHint')}
                chevron
                onClick={onWays}
                ariaLabel={t('settings.modelsHome.waysTitle')}
              />
            </SettingsGroup>

            {visibleSections.length > 0 && (
              <div className="space-y-3" data-model-home-connected>
                {visibleSections.map(({ id, title, rows }) => (
                  <React.Fragment key={id}>
                    {id === 'legacyBuiltin' && !seen && (
                      <div data-legacy-notice className="rounded-nomi-sm bg-nomi-info-soft p-3 text-caption text-nomi-info-ink">
                        <p className="m-0">{t('settings.modelsHome.banner')}</p>
                        <DesignButton type="button" size="xs" variant="subtle" className="mt-1 text-nomi-info-ink" onClick={dismiss}>
                          {t('settings.modelsHome.dismiss')}
                        </DesignButton>
                      </div>
                    )}
                    <SettingsGroup
                      title={title}
                      sectionId={id}
                      boardAnchor={id === 'legacyBuiltin' ? 'settings.legacy-group' : undefined}
                      headerRight={t('settings.modelsHome.connections', { count: rows.length })}
                    >
                      {rows.map(c => (
                        <SettingsRow
                          key={c.vendorKey}
                          title={translateModelDisplayText(c.name)}
                          leadingLogo={<ConnectionMark connection={c} />}
                          trailing={(
                            <>
                              {c.maintenance && <VendorMaintenanceBadge status={c.maintenance} />}
                              <ModelStatusMark status={connectionHomeStatus(c)} variant="row" />
                            </>
                          )}
                          chevron
                          onClick={c.onOpen}
                          dataAttrs={{ 'data-model-home-connection': c.vendorKey }}
                        />
                      ))}
                    </SettingsGroup>
                  </React.Fragment>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
