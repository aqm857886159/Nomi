import { IconAlertTriangle } from '@tabler/icons-react'
import React, { type JSX } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { DecisionBar, DesignSwitch, DesignTextInput, ICON_TIERS, WorkbenchButton } from '../../design'
import { getDesktopBridge, type AssetTransportChannelView } from '../../desktop/bridge'
import { logRendererWarn } from '../../desktop/rendererLog'
import type { AutomationPolicySettings } from '../../../electron/shared/contracts/automationPolicyContract'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'
import { dedupeModelOptions } from '../../config/modelIdentity'
import { toCatalogModelOptions } from '../../config/modelOptionMappers'
import { buildProviderHealthView, type SettingsProviderInput } from './settingsAutomationView'
import { useCatalogStoreState } from '../../config/useModelOptions'
import type { ModelCatalogModelDto } from '../api/modelCatalogApi'
import { assertNever } from '../../../electron/shared/contracts/remoteState'
import { DefaultGenerationModelsSection } from './DefaultGenerationModelsSection'
import { VendorPreferenceOrderSection } from './VendorPreferenceOrderSection'
import { ModelBoxOrderSection, ModelBoxOrderSubpage } from './ModelBoxOrderSection'
import { SettingsGroup, SettingsPageHeader, SettingsRow } from './SettingsPrimitives'
import { useVendorPreferenceOrder } from '../common/useVendorPreference'
import {
  getGenerationModelDefaults,
  loadGenerationModelDefaults,
  saveGenerationModelDefaults,
  subscribeGenerationModelDefaults,
  type GenerationModelDefaultMap,
} from '../generationCanvas/model/generationModelDefaults'

type AiModelsView = 'main' | 'model-box'

type Props = {
  view: AiModelsView
  onViewChange: (view: AiModelsView) => void
  settings: AutomationPolicySettings
  onChange: (patch: Partial<AutomationPolicySettings>) => void
}

/** 链接有效期的人话。不足 1 小时按分钟报——「0 小时」会让人以为是 bug。 */
function leaseLabel(ttlSeconds: number | null, t: TFunction): string {
  if (ttlSeconds === null) return t('settings.ai.upload.channel.leaseUnknown')
  if (ttlSeconds < 3600) return t('settings.ai.upload.channel.leaseMinutes', { count: Math.max(1, Math.round(ttlSeconds / 60)) })
  return t('settings.ai.upload.channel.leaseHours', { count: Math.round(ttlSeconds / 3600) })
}

/** 托管方显示名：认得的供应商用它的正式名；匿名公共托管报真实主机名（用户要知道是谁收了文件）。 */
function channelHostLabel(
  channel: AssetTransportChannelView,
  vendorNameOf: (vendorKey: string) => string,
  t: TFunction,
): string {
  if (channel.vendorKey === 'nomi-relay') {
    // 自建与默认服务共用通道键。只展示通道声明的主机，不回显完整上传地址。
    return [t('settings.ai.upload.channel.uploadService'), channel.host].filter(Boolean).join(' · ')
  }
  if (channel.vendorKey) return vendorNameOf(channel.vendorKey)
  if (!channel.host) return t('settings.ai.upload.channel.none')
  return t('settings.ai.upload.channel.publicHost', { host: channel.host })
}

export function AiModelsSection({
  view,
  onViewChange,
  settings,
  onChange,
}: Props): JSX.Element {
  const { t } = useTranslation()
  const catalogState = useCatalogStoreState()
  const { providers, models } = React.useMemo<{
    providers: SettingsProviderInput[]
    models: ModelCatalogModelDto[]
  }>(() => {
    switch (catalogState.status) {
      case 'ready':
        return {
          providers: catalogState.data.vendors as unknown as SettingsProviderInput[],
          models: catalogState.data.models.filter((row) => row.enabled),
        }
      case 'failed':
      case 'loading':
        return catalogState.stale
          ? {
              providers: catalogState.stale.vendors as unknown as SettingsProviderInput[],
              models: catalogState.stale.models.filter((row) => row.enabled),
            }
          : { providers: [], models: [] }
      case 'uninitialized':
        return { providers: [], models: [] }
      default:
        return assertNever(catalogState)
    }
  }, [catalogState])
  // 「现在走哪条通道」问 main 的真解析器，渲染层不重算优先级（重算 = 第二个真相源，会和真实行为漂移）。
  const [channels, setChannels] = React.useState<AssetTransportChannelView[]>([])
  const [relayEndpoint, setRelayEndpoint] = React.useState('')
  const [relayToken, setRelayToken] = React.useState('')
  const [relayHasToken, setRelayHasToken] = React.useState(false)
  const [relayEnabled, setRelayEnabled] = React.useState(false)
  const [relaySaving, setRelaySaving] = React.useState(false)
  const [relayMessage, setRelayMessage] = React.useState('')

  React.useEffect(() => {
    const bridge = getDesktopBridge()
    try {
      const described = bridge?.assetTransport?.describeChannels()
      if (Array.isArray(described)) setChannels(described)
    } catch (error: unknown) {
      // 保留上一次读取到的通道信息，并记录告警而不静默吞错。
      logRendererWarn('ai-models-settings-init-failed', undefined, error)
    }
    const relayApi = bridge?.settings?.assetRelay
    if (relayApi) {
      void relayApi.get()
        .then((value) => {
          if (!value) return
          setRelayEndpoint(value.endpoint || '')
          setRelayEnabled(Boolean(value.enabled))
          setRelayHasToken(Boolean(value.hasToken))
        })
        .catch((error: unknown) => {
          logRendererWarn('ai-models-settings-init-failed', undefined, error)
        })
    }
  }, [])

  const orderedVendorKeys = useVendorPreferenceOrder()
  const generationDefaults = React.useSyncExternalStore(
    subscribeGenerationModelDefaults,
    getGenerationModelDefaults,
    getGenerationModelDefaults,
  )
  React.useEffect(() => {
    void loadGenerationModelDefaults()
  }, [])
  const handleDefaultsChange = React.useCallback((next: GenerationModelDefaultMap) => {
    void saveGenerationModelDefaults(next)
  }, [])

  const saveRelay = React.useCallback(async (): Promise<void> => {
    const api = getDesktopBridge()?.settings?.assetRelay
    if (!api) return
    setRelaySaving(true)
    setRelayMessage('')
    try {
      const value = await api.set({
        enabled: Boolean(relayEndpoint.trim()),
        endpoint: relayEndpoint.trim(),
        ...(relayToken.trim() ? { token: relayToken.trim() } : {}),
      })
      setRelayEndpoint(value.endpoint || '')
      setRelayEnabled(Boolean(value.enabled))
      setRelayHasToken(Boolean(value.hasToken))
      setRelayToken('')
      setRelayMessage(t('settings.ai.upload.customRelay.saved'))
    } catch {
      setRelayMessage(t('settings.ai.upload.customRelay.failed'))
    } finally {
      setRelaySaving(false)
    }
  }, [relayEndpoint, relayToken, t])

  const clearRelay = React.useCallback(async (): Promise<void> => {
    const api = getDesktopBridge()?.settings?.assetRelay
    if (!api) return
    setRelaySaving(true)
    setRelayMessage('')
    try {
      await api.set({ enabled: false, endpoint: '', clearToken: true })
      setRelayEndpoint('')
      setRelayToken('')
      setRelayEnabled(false)
      setRelayHasToken(false)
      setRelayMessage(t('settings.ai.upload.customRelay.cleared'))
    } catch {
      setRelayMessage(t('settings.ai.upload.customRelay.failed'))
    } finally {
      setRelaySaving(false)
    }
  }, [t])

  // Only combine media whose destination, visibility and lease all agree.
  const channelGroups = new Map<string, AssetTransportChannelView[]>()
  for (const channel of channels) {
    const key = JSON.stringify([channel.vendorKey, channel.host, channel.visibility, channel.ttlSeconds])
    const group = channelGroups.get(key)
    if (group) group.push(channel)
    else channelGroups.set(key, [channel])
  }

  const health = buildProviderHealthView(providers)
  const overlappingVendors = React.useMemo(() => {
    const groups = dedupeModelOptions(toCatalogModelOptions(models.filter(m => m.availability.usable)))
    return new Set(groups.filter(g => new Set(g.providers.map(p => p.vendor)).size > 1).flatMap(g => g.providers.map(p => p.vendor)))
  }, [models])
  const vendorNameOf = React.useCallback(
    (vendorKey: string) => health.find((provider) => provider.key === vendorKey)?.name || vendorKey,
    [health],
  )
  // 「已配置」= 现在真的能调（`needs-key` / `disabled` 都不算）。
  const configuredVendorEntries = React.useMemo(
    () => health
      .filter((provider) => provider.state !== 'needs-key' && provider.state !== 'disabled' && overlappingVendors.has(provider.key))
      .map((provider) => ({ vendorKey: provider.key, name: translateModelDisplayText(provider.name) })),
    [health, overlappingVendors],
  )

  if (view === 'model-box') {
    return <ModelBoxOrderSubpage onBack={() => onViewChange('main')} />
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-settings-section="ai-models" data-board="settings.ai.default-models-and-policy">
      <SettingsPageHeader
        title={t('settings.ai.title')}
        subtitle={t('settings.modelsHome.policyHint')}
      />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <DefaultGenerationModelsSection
          models={models}
          vendorNameOf={vendorNameOf}
          orderedVendorKeys={orderedVendorKeys}
          defaults={generationDefaults}
          onChange={handleDefaultsChange}
        />

        {/* 「默认走哪个模型」的紧邻兄弟：「默认走哪家供应商」。两块都是「已接好的东西怎么用」，
            住一起才不会出现第二个「默认用什么」的家（设计系统 §1.5.2 / §1.7.2）。 */}
        <VendorPreferenceOrderSection entries={configuredVendorEntries} />

        {/* 「默认走哪家」定的是每一行里高亮哪个标签；这一块定的是**有哪几行、什么顺序**。
            两块必须紧挨着：用户心里它们是同一件事（「模型框里我看到什么」），分屏放就会去两个
            地方找同一件事（§1.5.2 一功能一个家）。 */}
        <ModelBoxOrderSection onOpenSubpage={() => onViewChange('model-box')} />

        <div data-settings-upload-guidance>
          <SettingsGroup
            title={t('settings.ai.upload.title')}
            titleId="settings-upload-title"
          >
            <div className="px-3 py-3" data-settings-upload-channels>
              <strong className="text-body-sm font-medium text-nomi-ink">{t('settings.ai.upload.channel.title')}</strong>
              {Array.from(channelGroups, ([key, group]) => {
                const [channel] = group
                const isPublic = channel.visibility === 'public-anonymous' || channel.visibility === 'public-provider'
                return <div key={key} className="mt-1 flex flex-wrap items-center gap-x-2 text-caption text-nomi-ink-60">
                  <span className={channelGroups.size === 1 ? 'sr-only' : undefined}>
                    {group.map((item, index) => <span key={item.kind} data-upload-channel={item.kind}>
                      {index > 0 && t('settings.ai.upload.channel.separator')}{t(`settings.ai.upload.channel.kind.${item.kind}`)}
                    </span>)}
                  </span>
                  <span className="min-w-0 rounded-pill bg-nomi-ink-05 px-2 py-0.5 text-micro font-medium text-nomi-ink-80 [overflow-wrap:anywhere]">{channelHostLabel(channel, vendorNameOf, t)}</span>
                  {(channel.host || channel.vendorKey) && <span className="inline-flex items-center gap-1 text-micro">
                    {isPublic && <IconAlertTriangle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="text-nomi-warning-ink" aria-hidden="true" />}
                    {t(isPublic ? 'settings.ai.upload.channel.publicLease' : 'settings.ai.upload.channel.privateLease', {
                      lease: leaseLabel(channel.ttlSeconds, t),
                    })}
                  </span>}
                </div>
              })}
              {!channels.length && <p className="mt-1 text-caption text-nomi-ink-60">{t('settings.modelsHome.unavailable')}</p>}
            </div>

            <SettingsRow
              wideHint
              title={t('settings.ai.upload.minimize')}
              trailing={(
                <DesignSwitch
                  checked={settings.minimizeUploads}
                  onChange={(event) => onChange({ minimizeUploads: event.currentTarget.checked })}
                  aria-label={t('settings.ai.upload.minimize')}
                />
              )}
            />

            <SettingsRow
              wideHint
              title={t('settings.ai.upload.anonymousPrompt')}
              trailing={(
                <DesignSwitch
                  checked={settings.anonymousAssetHosting !== 'allow'}
                  onChange={(event) => onChange({ anonymousAssetHosting: event.currentTarget.checked ? 'ask' : 'allow' })}
                  aria-label={t('settings.ai.upload.anonymousPrompt')}
                />
              )}
            />
          </SettingsGroup>

          <SettingsGroup title={t('settings.ai.upload.customRelay.title')} className="mt-4">
            <details className="px-3 py-3" data-settings-custom-relay>
              <summary className="cursor-pointer text-body-sm font-medium text-nomi-ink">
                {t('settings.ai.upload.customRelay.summary')}
              </summary>
              <div className="mt-3 grid gap-3">
                <div className="text-caption leading-4 text-nomi-ink-60">
                  {t('settings.ai.upload.customRelay.hint')}
                </div>
                <label className="grid gap-1">
                  <span className="text-caption text-nomi-ink-60">{t('settings.ai.upload.customRelay.endpoint')}</span>
                  <DesignTextInput
                    size="xs"
                    data-settings-field="asset-relay-endpoint"
                    type="url"
                    value={relayEndpoint}
                    onChange={(event) => setRelayEndpoint(event.currentTarget.value)}
                    placeholder={t('settings.ai.upload.customRelay.endpointPlaceholder')}
                    aria-label={t('settings.ai.upload.customRelay.endpoint')}
                  />
                </label>
                <label className="grid gap-1">
                  <span className="text-caption text-nomi-ink-60">{t('settings.ai.upload.customRelay.token')}</span>
                  <DesignTextInput
                    size="xs"
                    data-settings-field="asset-relay-token"
                    type="password"
                    value={relayToken}
                    onChange={(event) => setRelayToken(event.currentTarget.value)}
                    placeholder={relayHasToken ? t('settings.ai.upload.customRelay.tokenSaved') : t('settings.ai.upload.customRelay.tokenPlaceholder')}
                    aria-label={t('settings.ai.upload.customRelay.token')}
                  />
                </label>
                <DecisionBar
                  leading={relayMessage ? <span className="text-caption text-nomi-ink-60" role="status">{relayMessage}</span> : null}
                  middle={
                    <WorkbenchButton size="sm" disabled={relaySaving || (!relayEnabled && !relayHasToken)} onClick={() => { void clearRelay() }}>
                      {t('settings.ai.upload.customRelay.clear')}
                    </WorkbenchButton>
                  }
                  primaryLabel={t('settings.ai.upload.customRelay.save')}
                  primaryDisabled={relaySaving || !relayEndpoint.trim()}
                  onPrimary={() => { void saveRelay() }}
                />
              </div>
            </details>
          </SettingsGroup>
        </div>
      </div>
    </div>
  )
}
