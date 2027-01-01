import type { CatalogConnectionStatus } from '../../../electron/shared/contracts/modelAccessCapabilities'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesktopHttpCertificationRun, IntegrationHandoff } from '../../desktop/onboardingBridgeTypes'
import { getDesktopBridge } from '../../desktop/bridge'
import { confirmDialog, DesignButton, DesignEmptyState, DesignSearchInput, NomiLoadingMark, VendorLogoImage } from '../../design'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'
import type { ModelCatalogReadOnlyDto } from '../../workbench/api/modelCatalogApi'
import { SettingsGroup, SettingsLogoFrame, SettingsPageHeader, SettingsRow } from '../../workbench/settings/SettingsPrimitives'
import { AiAssistedOnboardingSection } from './AiAssistedOnboardingSection'
import { ModelAccountCard } from './ModelAccountCard'
import { CatalogStatusNotices } from './ModelCatalogNotices'
import type { ChipModel } from './ModelChipGroups'
import { ModelStatusMark } from './ModelStatusMark'
import { connectionHomeStatus } from './modelSettingsHomeState'
import type { VendorMaintenance } from '../../config/knownVendors'
import { builtinVendorKeyOfKey } from '../../../electron/shared/builtinVendorIdentity'
import { isPromptRefineOnly } from '../../workbench/ai/assistantModelIdentity'
import type { ConnectionGroups, FeaturedPlatform } from './onboardingDrawerConnections'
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
  connectionStatus?: CatalogConnectionStatus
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

type FeaturedBlock =
  | { kind: 'account'; platform: FeaturedPlatform; connection: ModelSettingsHomeConnection }
  | { kind: 'connect'; platforms: FeaturedPlatform[] }

const BANNER_SEEN = 'nomi:model-settings:legacy-notice:v1'

const MODEL_PREVIEW_LIMIT = 12

type Props = {
  assistedSession?: IntegrationHandoff | null
  groups: ConnectionGroups
  featured: readonly FeaturedPlatform[]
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
  featured,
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
    } catch (e) { setError(t('onboardingProviders.vendorCard.disconnectFailed', { message: String(e) })) }
  }

  const accounts = groups.featured.filter(c => !c.savedOnly)
  const platformOf = (c: ModelSettingsHomeConnection) => builtinVendorKeyOfKey(c.vendorKey)
  const sections = [
    ...featured.map(platform => ({
      id: platform.vendorKey, title: platform.name,
      rows: groups.featured.filter(c => c.savedOnly && platformOf(c) === platform.vendorKey),
    })),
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
  const visibleSections = sections.map(section => ({
    ...section, rows: section.rows.filter(matchesConnection),
  })).filter(section => section.rows.length > 0)
  // 「能不能写字」只认能对话的文字模型：提示词增强专用那类（promptRefineOnly，秘塔有一条）不算。
  const writes = (m: ChipModel) => m.kind === 'text' && !isPromptRefineOnly(m.meta)
  const hasUsableText = all.flatMap(c => c.models).some(m => writes(m) && m.availability?.usable)
  // 首屏按清单顺序逐家摆：接上的画账户卡，没接的画连接行；挨着的连接行并进同一组。
  const featuredBlocks: FeaturedBlock[] = []
  for (const platform of featured) {
    const connected = accounts.filter(c => platformOf(c) === platform.vendorKey)
    for (const connection of connected.filter(matchesConnection)) featuredBlocks.push({ kind: 'account', platform, connection })
    if (connected.length || loadError || readOnly) continue
    const last = featuredBlocks.at(-1)
    if (last?.kind === 'connect') last.platforms.push(platform)
    else featuredBlocks.push({ kind: 'connect', platforms: [platform] })
  }
  const visibleModels = expanded ? matchingModels : matchingModels.slice(0, MODEL_PREVIEW_LIMIT)
  const remaining = matchingModels.length - visibleModels.length

  const models = accounts.filter(c => connectionHomeStatus(c).state === 'ready')
    .flatMap(c => c.models).filter(m => m.availability?.usable)
  const counts = Object.fromEntries(['image', 'video', 'audio', 'text'].map(kind => [kind, models.filter(m => m.kind === kind && !isPromptRefineOnly(m.meta)).length]))
  const subtitle = [
    groups.legacyBuiltin.length ? t('settings.modelsHome.legacyCount', { count: groups.legacyBuiltin.length }) : '',
    // 一家都没接时不写这一句：首屏各行自己写着还没连，标题下不替他认定要接哪一家。
    !models.length ? '' : accounts.length > 1
        // 两家名字连起来会把后面的模型数挤出窄窗口；名字就在下面的卡上。
        ? t('settings.modelsHome.accountsConnected', { total: accounts.length })
        : t('settings.modelsHome.accountConnected', { name: translateModelDisplayText(accounts[0]!.name) }),
    models.length ? t('settings.modelsHome.counts', counts) : '',
  ].filter(Boolean).join(' · ')

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-model-settings-page="home" data-board="settings.models.account-replace-key-and-search">
      <SettingsPageHeader
        title={t('onboardingProviders.drawer.home.title')}
        subtitle={loaded && !loadError && subtitle ? subtitle : undefined}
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
            {featuredBlocks.map(block => block.kind === 'account' ? (
              <ModelAccountCard
                key={block.connection.vendorKey}
                vendor={block.connection.vendorKey}
                platform={block.platform.account}
                needsTextModel={!hasUsableText && !block.connection.models.some(writes)}
                status={connectionHomeStatus(block.connection)}
                name={block.connection.name}
                logo={block.connection.logo}
                onReplaceKey={() => (onReplaceKey ?? onAddress)(block.connection.vendorKey)}
                onAddress={() => onAddress(block.connection.vendorKey)}
                onManage={block.connection.onOpen}
                onDisconnect={() => { void disconnect(block.connection) }}
                readOnly={Boolean(readOnly)}
                onUsage={() => onUsage(block.connection.vendorKey)}
              />
            ) : (
              <SettingsGroup key={block.platforms[0]!.vendorKey}>
                {block.platforms.map(platform => (
                  <SettingsRow
                    key={platform.vendorKey}
                    wideHint
                    dataAttrs={{ 'data-model-home-available': platform.vendorKey }}
                    title={platform.name}
                    subtitle={platform.hint}
                    leadingLogo={(
                      <SettingsLogoFrame className="size-8">
                        {platform.logo ? <VendorLogoImage src={platform.logo} className="size-full" /> : null}
                      </SettingsLogoFrame>
                    )}
                    trailing={(
                      <span className="inline-flex h-7 items-center rounded-nomi-sm bg-nomi-ink px-3 text-caption font-medium text-nomi-paper">
                        {t('settings.modelsHome.connect')}
                      </span>
                    )}
                    onClick={platform.onConnect}
                  />
                ))}
              </SettingsGroup>
            ))}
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
