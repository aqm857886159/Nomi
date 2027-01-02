import React, { type JSX } from 'react'
import { IconChevronDown, IconTrash } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import type { Mapping } from '../../../electron/catalog/types'
import type { ModelChatUsage, ModelUnitPrice, ModelUsagePeriod } from '../../../electron/shared/contracts/modelSettingsAccount'
import { VENDOR_LOGOS } from '../../assets/vendor-logos'
import { getAssistantBrandIcon } from '../../config/assistantIcons'
import { DesignButton, DesignSwitch, ICON_TIERS, NomiSegmented, NomiSelect, StatusBadge, VendorLogoImage } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'
import { isComfyuiVendorKey } from '../../workbench/generationCanvas/model/comfyuiVendor'
import { formatCreditValue, printableRough, publicEstimateUsd, sendCostRoughDescription, sendCostRoughPrinted, UNKNOWN_SHORT_KEYS } from '../../workbench/generationCanvas/spend/sendCostFormat'
import { AssistantBrandLogo, SettingsGroup, SettingsLogoFrame, SettingsPageHeader, SettingsRow } from '../../workbench/settings/SettingsPrimitives'
import type { ChipModel } from './ModelChipGroups'
import { ModelCapabilitySummary } from './ModelCapabilitySummary'
import { ModelAdapterStatusSection } from './ModelAdapterStatusSection'
import { LOCAL_TEXT_VENDOR_KEY } from './LocalModelCard'
import { CatalogPackageActions } from './ModelCatalogNotices'
import type { ModelSettingsHomeConnection } from './ModelSettingsHome'
import { formatMissing } from './modelAdapterDetailState'
import { MODEL_CHIP_KINDS } from './modelChipGrouping'
import { projectModelCapability } from './modelCapabilityProjection'
import { usageTotal, useModelChatUsage, useModelUsage } from './useModelUsage'

const USAGE_PERIODS: readonly ModelUsagePeriod[] = [7, 'today', 30]

export {
  ConnectionWorkspacePage,
  MoreBuiltinPlatformsPage,
  TikhubDataSourcePage,
  
} from './ModelSettingsSecondaryPages'

export class ModelSettingsDetailBoundary extends React.Component<
  { children: React.ReactNode; fallback: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  render(): React.ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

export function ModelWorkspaceRecovery({
  vendorName,
  modelKey,
  onBack,
}: {
  vendorName: string
  modelKey: string
  onBack: () => void
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-model-settings-page="model"
      data-model-settings-model={modelKey}
      data-model-settings-recovery
    >
      <SettingsPageHeader
        title={modelKey}
        subtitle={vendorName}
        backLabel={t('common.back')}
        onBack={onBack}
        backAutoFocus
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div role="status" className="border-l-2 border-nomi-warning bg-nomi-ink-05 px-3 py-2 text-caption leading-relaxed text-nomi-ink-60">
          {t('onboardingProviders.workspace.modelMissing')}
        </div>
      </div>
    </div>
  )
}

export type ModelWorkspaceConnection = {
  status: React.ReactNode
  fields?: React.ReactNode
  title?: string
  enabledLocked: boolean
  enabledHint: string
  onSetEnabled: (enabled: boolean) => void
  inputSummary?: string
  requestSummary: string
}

export function ModelWorkspacePage({
  model,
  vendorName,
  modelKey,
  canUseScript,
  canAutoAdapt,
  hasActiveRun,
  hasTask,
  adaptStarting,
  enabledLocked,
  mappings,
  onOpenScript,
  onStartAdapt,
  onOpenTask,
  onOpenCapability,
  onSetEnabled,
  onRetype,
  onDelete,
  onBack,
  connection,
}: {
  model?: ChipModel
  vendorName: string
  modelKey: string
  canUseScript: boolean
  canAutoAdapt: boolean
  hasActiveRun: boolean
  hasTask: boolean
  adaptStarting: boolean
  enabledLocked?: boolean
  mappings: readonly Mapping[]
  onOpenScript: () => void
  onStartAdapt: () => void
  onOpenTask: () => void
  onOpenCapability: () => void
  onSetEnabled: (enabled: boolean) => void
  onRetype: (kind: string) => void
  onDelete: () => void
  onBack: () => void
  connection?: ModelWorkspaceConnection
}): JSX.Element {
  const { t } = useTranslation()
  const [moreOpen, setMoreOpen] = React.useState(false)
  if (!model) {
    return <ModelWorkspaceRecovery vendorName={vendorName} modelKey={modelKey} onBack={onBack} />
  }
  const capability = projectModelCapability({ model, mappings })
  const capabilityKnown = model.kind === 'text' || capability.inputContract === 'known'
  // 缺不缺请求格式只读可用性主人（formatMissing），不在这里拿映射再算一遍。
  const missingFormat = formatMissing(model.availability)
  const switchLocked = connection?.enabledLocked ?? Boolean(enabledLocked || missingFormat)
  return (
    <div className="flex h-full min-h-0 flex-col" data-model-settings-page="model" data-model-settings-model={modelKey}>
      <SettingsPageHeader
        title={connection?.title || model.labelZh || modelKey}
        subtitle={t('onboardingProviders.workspace.modelIdentity', { vendor: vendorName, model: modelKey })}
        backLabel={t('common.back')}
        onBack={onBack}
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto w-full max-w-[720px]">
          <div className="flex flex-col gap-5">
            {connection?.status ?? <ModelAdapterStatusSection
              model={model}
              canAutoAdapt={canAutoAdapt}
              canUseScript={canUseScript}
              hasActiveRun={hasActiveRun}
              hasTask={hasTask}
              capabilityKnown={capabilityKnown}
              starting={adaptStarting}
              onStartAdapt={onStartAdapt}
              onOpenTask={onOpenTask}
              onOpenScript={onOpenScript}
              onEditCapability={onOpenCapability}
            />}
            <section>
              <h3 className="mb-2 px-1 text-caption font-semibold text-nomi-ink-60">{t('onboardingProviders.workspace.basicSettings')}</h3>
              <div className="overflow-hidden rounded-nomi-lg border border-nomi-line-soft bg-nomi-ink-05/40">
                <div className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-nomi-line-soft px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-body-sm font-medium text-nomi-ink">{t('onboardingProviders.workspace.enabled')}</div>
                    <div className="mt-0.5 text-caption text-nomi-ink-40">
                      {connection?.enabledHint ?? t(missingFormat
                        ? 'onboardingProviders.workspace.adapter.notReadyEnabledHint'
                        : enabledLocked
                        ? hasActiveRun
                          ? 'onboardingProviders.workspace.adapter.enabledLockedHint'
                          : 'onboardingProviders.customCall.directDraft.enableHint'
                        : 'onboardingProviders.workspace.enabledHint')}
                    </div>
                  </div>
                  <DesignSwitch disabled={switchLocked} checked={model.enabled} onChange={(event) => (connection?.onSetEnabled ?? onSetEnabled)(event.currentTarget.checked)} />
                </div>
                {connection?.fields}
                <div className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-body-sm font-medium text-nomi-ink">{t('onboardingProviders.workspace.modelKind')}</div>
                    <div className="mt-0.5 text-caption text-nomi-ink-40">{t('onboardingProviders.workspace.modelKindHint')}</div>
                  </div>
                  {model.canRetype ? (
                    <NomiSelect
                      value={model.kind}
                      options={MODEL_CHIP_KINDS.map((kind) => ({
                        value: kind,
                        label: t(`onboardingProviders.modelControls.kind.${kind}` as 'onboardingProviders.modelControls.kind.text'),
                      }))}
                      onChange={onRetype}
                      ariaLabel={t('onboardingProviders.modelControls.retypeAria', { name: model.labelZh })}
                      size="sm"
                    />
                  ) : (
                    <span className="text-caption text-nomi-ink-60">
                      {t(`onboardingProviders.modelControls.kind.${model.kind}` as 'onboardingProviders.modelControls.kind.text')}
                    </span>
                  )}
                </div>
              </div>
            </section>

            <ModelCapabilitySummary
              model={model}
              mappings={mappings}
              canUseScript={canUseScript}
              onEdit={onOpenCapability}
              onEditRequest={canUseScript ? onOpenScript : undefined}
              inputSummaryOverride={connection?.inputSummary}
              requestSummaryOverride={connection?.requestSummary}
            />

            {/* Mantine 用 [tabindex] 识别原生 summary。折叠后，删除按钮不能留作弹窗最后一个可聚焦控件。 */}
            {!connection ? <details onToggle={event => setMoreOpen(event.currentTarget.open)} className="group border-t border-nomi-line-soft pt-1">
              <summary tabIndex={0} className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-3 text-caption font-semibold text-nomi-ink-60 hover:text-nomi-ink [&::-webkit-details-marker]:hidden">
                {t('onboardingProviders.workspace.moreActions')}
                <IconChevronDown size={16} stroke={1.6} className="transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              {moreOpen ? <div className="flex flex-col border-t border-nomi-line-soft pt-2">
                <DesignButton
                  type="button"
                  size="xs"
                  variant="subtle"
                  onClick={onDelete}
                  className="self-start text-workbench-danger-ink"
                  leftSection={<IconTrash size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
                >
                  {t('onboardingProviders.drawer.deleteModel')}
                </DesignButton>
              </div> : null}
            </details> : null}
          </div>
        </div>
      </div>
    </div>
  )
}

export function OtherConnectionWays({
  local,
  builtinCount,
  onMoreBuiltin,
  onTikhub,
  onBack,
  onCustomApi,
  onDirectScript,
  onImported,
  network,
  footer,
  section,
}: {
  local: ModelSettingsHomeConnection[]
  builtinCount: number
  onMoreBuiltin: () => void
  onTikhub: () => void
  onBack: () => void
  onCustomApi: () => void
  onDirectScript: () => void
  onImported: () => void
  network: React.ReactNode
  footer: React.ReactNode
  section?: 'data' | 'network'
}): JSX.Element {
  const { t } = useTranslation()
  const networkRef = React.useRef<HTMLDivElement>(null)
  const [tikhubConfigured, setTikhubConfigured] = React.useState(false)
  React.useEffect(() => { if (section === 'network') networkRef.current?.scrollIntoView({ block: 'start' }) }, [section])
  React.useEffect(() => {
    let active = true
    void getDesktopBridge()?.connector?.tikhub?.keyStatus?.()
      .then((res) => { if (active) setTikhubConfigured(res?.status === 'ok') })
      .catch(() => undefined)
    return () => { active = false }
  }, [])

  const localLeadingLogo = (vendorKey: string): React.ReactNode => {
    if (vendorKey === LOCAL_TEXT_VENDOR_KEY) {
      return <AssistantBrandLogo icon={getAssistantBrandIcon('ollama')} size={18} />
    }
    if (vendorKey === 'codex-local') {
      return <AssistantBrandLogo icon={getAssistantBrandIcon('codex')} size={18} />
    }
    if (vendorKey === 'antigravity') {
      return <AssistantBrandLogo icon={getAssistantBrandIcon('antigravity')} size={18} />
    }
    if (vendorKey === 'dreamina') {
      return (
        <SettingsLogoFrame>
          <VendorLogoImage src={VENDOR_LOGOS.dreamina} className="size-full" />
        </SettingsLogoFrame>
      )
    }
    if (isComfyuiVendorKey(vendorKey)) {
      return (
        <SettingsLogoFrame>
          <VendorLogoImage src={VENDOR_LOGOS.comfyui} className="size-full" />
        </SettingsLogoFrame>
      )
    }
    return undefined
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-model-settings-page="otherWays" data-board="settings.models.other-ways">
      <SettingsPageHeader
        title={t('settings.modelsHome.waysTitle')}
        subtitle={t('settings.modelsHome.otherWaysSubtitle')}
        backLabel={t('common.back')}
        onBack={onBack}
      />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <SettingsGroup title={t('settings.modelsHome.moreBuiltinTitle')}>
          <SettingsRow
            title={t('settings.modelsHome.moreBuiltinRowTitle')}
            subtitle={t('settings.modelsHome.moreBuiltinRowHint', { count: builtinCount })}
            trailing={<StatusBadge tone="neutral">{t('settings.modelsHome.moreBuiltinBadge', { count: builtinCount })}</StatusBadge>}
            chevron
            onClick={onMoreBuiltin}
            dataAttrs={{ 'data-model-home-action': 'more-builtin' }}
          />
        </SettingsGroup>

        <SettingsGroup title={t('settings.modelsHome.localAndCustom')}>
          {local.map((c) => (
            <SettingsRow
              key={c.vendorKey}
              title={translateModelDisplayText(c.name)}
              leadingLogo={localLeadingLogo(c.vendorKey)}
              chevron
              onClick={c.onOpen}
              dataAttrs={{ 'data-local-connection': c.vendorKey }}
            />
          ))}
          {footer ? <div className="px-3.5 py-2">{footer}</div> : null}
          <SettingsRow
            title={t('onboardingProviders.drawer.home.customApi')}
            chevron
            onClick={onCustomApi}
            dataAttrs={{ 'data-model-home-action': 'custom-api' }}
          />
          <SettingsRow
            title={t('onboardingProviders.drawer.home.directScript')}
            chevron
            onClick={onDirectScript}
            dataAttrs={{ 'data-model-home-direct-script': 'true' }}
          />
        </SettingsGroup>

        <div data-model-home-data-sources>
          <SettingsGroup title={t('onboardingProviders.drawer.home.dataSources')} sectionId="data-sources">
            <SettingsRow
              title={t('settings.ai.tikhub.title')}
              subtitle={t('settings.modelsHome.tikhubRowHint')}
              trailing={(
                <StatusBadge tone={tikhubConfigured ? 'success' : 'neutral'}>
                  {t(tikhubConfigured ? 'settings.modelsHome.tikhubConfigured' : 'settings.modelsHome.tikhubUnconfigured')}
                </StatusBadge>
              )}
              chevron
              onClick={onTikhub}
              dataAttrs={{ 'data-model-home-action': 'tikhub' }}
            />
          </SettingsGroup>
        </div>

        <div ref={networkRef} data-model-home-advanced>
          <SettingsGroup title={t('settings.modelsHome.networkAndBackup')}>
            <div className="px-3.5 py-2">{network}</div>
            <div className="px-3.5 py-2">
              <CatalogPackageActions onImported={onImported} />
            </div>
          </SettingsGroup>
        </div>
      </div>
    </div>
  )
}

export function ModelUsagePage({ vendor, name, onBack }: { vendor: string; name: string; onBack: () => void }): JSX.Element {
  const { t, i18n } = useTranslation()
  const [period, setPeriod] = React.useState<ModelUsagePeriod>(7)
  const { periods, refresh } = useModelUsage(vendor)
  const { chatPeriods, chatLoading } = useModelChatUsage(vendor, periods)
  const [prices, setPrices] = React.useState<ModelUnitPrice[] | null>()
  const [attempt, retryPrices] = React.useReducer(n => n + 1, 0)
  React.useEffect(() => {
    let active = true
    void Promise.resolve(getDesktopBridge()?.onboarding?.modelUnitPrices?.(vendor)).then(
      value => { if (active) setPrices(value ?? null) }, () => { if (active) setPrices(null) })
    return () => { active = false }
  }, [vendor, attempt])
  const rows = periods?.[period]
  const total = rows && usageTotal(rows)
  const chat = chatPeriods?.[period]
  const amount = (v: number | null) => v === null ? t('settings.modelsHome.pending') : t('settings.modelsHome.credits', { amount: formatCreditValue(v, i18n.language) })
  const chatAmount = (entry: ModelChatUsage) => {
    const creditsKey = entry.incomplete ? 'settings.modelsHome.chatAtLeastCredits' : 'settings.modelsHome.chatAboutCredits'
    const amountKey = entry.incomplete ? 'settings.modelsHome.chatAtLeastAmount' : 'settings.modelsHome.chatAboutAmount'
    const known = entry.unit === 'credits'
      ? entry.estimatedCredits !== null
        ? t(creditsKey, { amount: formatCreditValue(entry.estimatedCredits, i18n.language) })
        : null
      : entry.estimatedUsd !== null
        ? t(amountKey, { amount: publicEstimateUsd({ unit: 'usd', usd: entry.estimatedUsd }, i18n.language) })
        : null
    if (known === null) {
      return entry.unknownMessages && entry.unknownMessages > 0
        ? t('settings.modelsHome.chatPriceUnknown')
        : t('settings.modelsHome.unavailable')
    }
    return entry.unknownMessages && entry.unknownMessages > 0
      ? t('settings.modelsHome.chatWithUnknown', { amount: known, count: entry.unknownMessages })
      : known
  }
  const rowNote = (entry: { credits: number | null; unknownRuns?: number; failedChargedRuns?: number }) => {
    const notes: string[] = []
    if (entry.failedChargedRuns && entry.failedChargedRuns > 0) notes.push(t('settings.modelsHome.failedCharged', { count: entry.failedChargedRuns }))
    if (entry.credits !== null && entry.unknownRuns && entry.unknownRuns > 0) notes.push(t('settings.modelsHome.unknownRuns', { count: entry.unknownRuns }))
    return notes.join(' · ')
  }
  const periodLabel = (p: ModelUsagePeriod) => p === 'today' ? t('settings.modelsHome.today') : t('settings.modelsHome.days', { count: p })
  const spec = (p: ModelUnitPrice) => t(p.kind === 'video' ? 'settings.modelsHome.specVideo'
    : p.preview?.kind === 'output-estimate' ? 'settings.modelsHome.specImageQuality' : 'settings.modelsHome.specImage')
  // 和发送键同一个价目主人：有价印单价；估不出印同一份原因（短标签）。
  const rate = ({ preview, kind }: ModelUnitPrice) => {
    const unitKey = kind === 'video' ? 'settings.modelsHome.videoUnit' : 'settings.modelsHome.imageUnit'
    if (preview?.kind === 'rough') {
      const rough = printableRough(preview)
      if (!rough) return t('settings.modelsHome.unavailable')
      const { text, unit } = sendCostRoughPrinted(rough, i18n.language, 'credits', t)
      const description = sendCostRoughDescription(rough, t, i18n.language, unit, name)
      const label = unit !== 'credits' || rough.credits === undefined || rough.perCall ? text
        : t(unitKey, { amount: formatCreditValue(rough.credits, i18n.language) })
      return <span title={description} aria-label={description}>{label}</span>
    }
    if (preview && preview.kind !== 'unknown' && typeof preview.credits === 'number' && Number.isFinite(preview.credits)) {
      return t(unitKey, { amount: formatCreditValue(preview.credits, i18n.language) })
    }
    return <><span className="text-micro text-nomi-ink-60">{t(preview?.kind === 'unknown' ? UNKNOWN_SHORT_KEYS[preview.reason] : 'settings.modelsHome.unavailable')}</span> —</>
  }
  const row = 'grid grid-cols-[minmax(0,1fr)_auto_minmax(4rem,auto)] items-center gap-2 border-b border-nomi-line-soft px-2 py-1.5 text-caption'
  const totalNote = total ? rowNote(total) : ''
  return <div className="flex h-full min-h-0 flex-col overflow-hidden" data-model-settings-page="usage">
    <SettingsPageHeader title={t('settings.modelsHome.usageTitle')} subtitle={name} backLabel={t('common.back')} onBack={onBack} />
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h3 className="text-caption font-semibold">{t('settings.modelsHome.spent')}</h3>
        <NomiSegmented ariaLabel={t('settings.modelsHome.spent')} density="compact" fit="content" value={String(period)}
          options={USAGE_PERIODS.map(p => ({ value: String(p), label: periodLabel(p) }))}
          onChange={value => setPeriod(USAGE_PERIODS.find(p => String(p) === value) ?? 7)} />
        <span data-usage-scope className="text-micro text-nomi-ink-60">{t('settings.modelsHome.localScope')}</span></div>
      <div className="overflow-hidden rounded-nomi-lg border border-nomi-line-soft bg-nomi-ink-05/40">
        {rows ? rows.map(r => {
          const note = rowNote(r)
          return <div key={r.modelKey} data-usage-model={r.modelKey} className={row}>
            <div className="min-w-0">
              <span title={r.modelKey} className="block truncate">{prices?.find(p => p.modelKey === r.modelKey)?.label || r.modelKey}</span>
              {note && <span className="block truncate text-micro font-normal text-nomi-ink-60">{note}</span>}
            </div>
            <span className="tabular-nums">{amount(r.credits)}</span><span className="whitespace-nowrap text-right tabular-nums">{t('settings.modelsHome.runs', { count: r.runs })}</span></div>
        })
          : <p className="p-2 text-caption">{periods === undefined ? t('onboardingProviders.drawer.loading') : <>
            <span>{t('settings.modelsHome.unavailable')}</span> · <DesignButton type="button" size="xs" variant="subtle" className="text-nomi-accent" onClick={refresh}>{t('settings.modelsHome.retry')}</DesignButton>
          </>}</p>}
        {rows?.length === 0 && !chat && !chatLoading && <p className="p-2 text-caption">{t('settings.modelsHome.empty')}</p>}
        {total && <div className={row + ' bg-nomi-ink-05 font-semibold'}>
          <div className="min-w-0">
            <span className="block">{t('settings.modelsHome.total')}</span>
            {totalNote && <span className="block truncate text-micro font-normal text-nomi-ink-60">{totalNote}</span>}
          </div>
          <span className="tabular-nums">{amount(total.credits)}</span><span className="whitespace-nowrap text-right tabular-nums">{t('settings.modelsHome.runs', { count: total.runs })}</span></div>}
        {rows && (chatLoading || chat) && <div data-usage-chat className={row}>
          <span className="min-w-0 truncate">{t('settings.modelsHome.chatRow')}</span>
          <span className={chatLoading ? 'tabular-nums text-nomi-ink-60' : 'tabular-nums'}>
            {chatLoading ? t('settings.modelsHome.chatCalculating') : chatAmount(chat!)}
          </span>
          <span className="whitespace-nowrap text-right tabular-nums">
            {chatLoading || (chat!.incomplete && chat!.messages === 0 && chat!.estimatedUsd === null && !chat!.unknownMessages)
              ? ''
              : t('settings.modelsHome.chatMessages', { count: chat!.messages })}
          </span>
        </div>}
      </div>
      <p className="text-micro text-nomi-ink-60">{t('settings.modelsHome.receipt')}</p>
      <h3 className="text-caption font-semibold">{t('settings.modelsHome.rates')}</h3>
      <div className="overflow-hidden divide-y divide-nomi-line-soft rounded-nomi-lg border border-nomi-line-soft bg-nomi-ink-05/40">
        {prices?.map(p => <div key={p.modelKey} data-unit-price={p.modelKey} className="flex items-baseline gap-2 px-2 py-1.5 text-caption">
          <span className="min-w-0 truncate">{translateModelDisplayText(p.label)}</span>
          <span className="min-w-0 flex-1 truncate text-micro text-nomi-ink-40">{spec(p)}</span>
          <span className="shrink-0">{rate(p)}</span></div>)}
        {prices === undefined ? <p className="p-2 text-caption">{t('onboardingProviders.drawer.loading')}</p> : !prices?.length && <p className="p-2 text-caption">
          <span>{t('settings.modelsHome.noRates')}</span> · <DesignButton type="button" size="xs" variant="subtle" className="text-nomi-accent" onClick={retryPrices}>{t('settings.modelsHome.retry')}</DesignButton>
        </p>}
      </div>{prices?.length ? <p className="text-micro text-nomi-ink-60">{t('settings.modelsHome.rateHint')}</p> : null}
    </div>
  </div>
}

