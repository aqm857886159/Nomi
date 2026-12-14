/**
 * 供应商接入卡（apimart / kie 等已知供应商复用，P4 通用第一）。
 *
 * 方案 A：折成一行摘要（FoldableModelCard），点开 body 才露出 key 区 + 模型 chip + 推广。
 * - 待接入：默认展开，body 显 key 输入 + 解锁。
 * - 已连通：默认折叠；展开后 key 区显「已保存 · 更换/断开」，模型 chip 点亮。
 * 填 key → upsertVendorApiKey（后端零改动，模型已 seed）。模型清单从 catalog 派生。
 * 接入地址可就地编辑 → upsertVendor 只改 baseUrlHint（seed 存在即跳过，用户改动不被启动刷回）。
 * 样张：docs/design/mockups/onboarding-panel-A.html
 */
import React, { type JSX } from 'react'
import { MODEL_ACCESS_ENTRY } from '../../../electron/shared/contracts/modelAccessCapabilities'
import { useTranslation } from 'react-i18next'
import { IconExternalLink } from '@tabler/icons-react'
import { KnownVendorCredentialForm } from './KnownVendorCredentialForm'
import { getDesktopBridge } from '../../desktop/bridge'
import { confirmDialog, DecisionBar, VendorLogoImage } from '../../design'
import type { KnownVendor } from '../../config/knownVendors'
import { FoldableModelCard } from './FoldableModelCard'
import { ModelChipGroups, type ChipModel } from './ModelChipGroups'
import { VendorBaseUrlField } from './VendorBaseUrlField'
import { connectionHomeStatus } from './modelSettingsHomeState'
import type { ModelSettingsConnectionFocus } from './modelSettingsNavigation'

type VendorOnboardCardProps = {
  directory: KnownVendor
  /** catalog 里的供应商显示名（vendor.name）。 */
  vendorName: string
  /** catalog 里的 baseUrlHint（信息展示用）。 */
  baseUrl: string
  /** 该供应商是否已绑定 key（catalog vendor.hasApiKey）。 */
  hasApiKey: boolean
  /** 该供应商的预置模型（从 catalog 派生）。 */
  models: ChipModel[]
  /** 模型启停（选中=进节点模型列表；取消=隐藏）。传入则 chip 可点选。 */
  onToggleModel?: (model: ChipModel, enabled: boolean) => void
  /** key 绑定/清除后刷新外层。 */
  onChanged: () => void
  onOpenDetails?: () => void
  detailMode?: boolean
  onOpenModel?: (model: ChipModel) => void
  onDeleteModel?: (model: ChipModel) => void
  focus?: ModelSettingsConnectionFocus
}

export function VendorOnboardCard({
  directory,
  vendorName,
  baseUrl,
  hasApiKey,
  models,
  onToggleModel,
  onChanged,
  onOpenDetails,
  detailMode = false,
  onOpenModel,
  onDeleteModel,
  focus,
}: VendorOnboardCardProps): JSX.Element {
  const { t } = useTranslation()
  // 已连通默认折叠 key 输入（显「已保存」）；点「更换」展开输入。
  const [editing, setEditing] = React.useState(!hasApiKey)
  const credentialFormRef = React.useRef<HTMLFormElement>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const credentialInputRef = React.useRef<HTMLInputElement>(null)
  const handledFocusRequestRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    setEditing(!hasApiKey)
  }, [hasApiKey])

  // 只管 apiKey 那一路；baseUrl 的聚焦请求由 VendorBaseUrlField 自己认（它持有那个 input）。
  React.useEffect(() => {
    if (!focus || focus.target !== 'apiKey' || handledFocusRequestRef.current === focus.requestId) return
    handledFocusRequestRef.current = focus.requestId
    setEditing(true)
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        credentialInputRef.current?.focus({ preventScroll: false })
        credentialInputRef.current?.scrollIntoView({ block: 'center' })
      })
    })
  }, [focus])

  const enabledN = models.filter((model) => model.enabled).length

  const isMulti = (directory.credentialFields?.length ?? 0) > 1
  const handleUnlock = React.useCallback(async (apiKey: string) => {
    const bridge = getDesktopBridge()
    if (!bridge) return
    setBusy(true)
    setError('')
    try {
      await bridge.modelCatalog.upsertVendorApiKey(directory.vendorKey, { apiKey, enabled: false })
      setEditing(false)
      onChanged()
    } catch (e) {
      setError(
        t('onboardingProviders.vendorCard.unlockFailed', { message: e instanceof Error ? e.message : String(e) }),
      )
    } finally {
      setBusy(false)
    }
  }, [directory.vendorKey, onChanged, t])

  const handleDisconnect = React.useCallback(async () => {
    const bridge = getDesktopBridge()
    if (!bridge) return
    const ok = await confirmDialog({
      title: t('onboardingProviders.vendorCard.disconnectTitle'),
      message: t('onboardingProviders.vendorCard.disconnectMessage', { name: vendorName }),
      confirmLabel: t('onboardingProviders.vendorCard.disconnect'),
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    setError('')
    try {
      bridge.modelCatalog.clearVendorApiKey(directory.vendorKey)
      onChanged()
    } catch (e) {
      setError(
        t('onboardingProviders.vendorCard.disconnectFailed', { message: e instanceof Error ? e.message : String(e) }),
      )
    } finally {
      setBusy(false)
    }
  }, [directory.vendorKey, vendorName, onChanged, t])

  const openPromo = React.useCallback(() => {
    if (directory.promo) window.open(directory.promo.url, '_blank', 'noopener')
  }, [directory.promo])

  // 胶囊和设置列表那一行同取一个投影：只说本机事实（有 key、有请求格式、没手动关）。
  const status = connectionHomeStatus({ keyMissing: !hasApiKey, models })

  return (
    <FoldableModelCard
      dataAccessEntry={isMulti ? MODEL_ACCESS_ENTRY.knownMultiCredential : MODEL_ACCESS_ENTRY.knownSingleKey}
      glyph={
        directory.logo ? <VendorLogoImage src={directory.logo} className="w-full h-full" /> : directory.glyph
      }
      glyphTone={directory.logo ? 'logo' : 'ink'}
      name={vendorName}
      subtitle={hasApiKey ? t('onboardingProviders.drawer.modelsEnabled', { enabled: enabledN, total: models.length }) : directory.tagline}
      modelStatus={status}
      badge={
        !hasApiKey && directory.recommended ? (
          <span className="text-micro font-semibold text-nomi-accent bg-nomi-accent-soft rounded-full px-2 py-[2px] whitespace-nowrap">
            {t('onboardingProviders.vendorCard.recommended')}
          </span>
        ) : undefined
      }
      defaultExpanded={false}
      onOpenDetails={onOpenDetails}
      detailMode={detailMode}
    >
      {/* key 区 */}
      {editing ? (
        <div className="flex flex-col gap-2">
          <div className={isMulti ? 'flex flex-col gap-2.5' : 'flex flex-wrap items-center gap-2'}>
            <div className="min-w-[10rem] flex-[1_1_auto]">
              <KnownVendorCredentialForm
                layout="card"
                directory={directory}
                vendorName={vendorName}
                busy={busy}
                formRef={credentialFormRef}
                firstInputRef={credentialInputRef}
                onSave={handleUnlock}
                onEdit={() => setError('')}
              />
            </div>
            <DecisionBar
              inline={!isMulti}
              cancelLabel={hasApiKey ? t('common.cancel') : undefined}
              onCancel={() => setEditing(false)}
              cancelDisabled={busy}
              primaryLabel={t('onboardingProviders.vendorCard.unlock')}
              onPrimary={() => credentialFormRef.current?.requestSubmit()}
              primaryDisabled={busy}
            />
          </div>
          <div className="text-caption text-nomi-ink-40">
            {directory.credentialHint ?? t('onboardingProviders.vendorCard.credentialHint')}
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-nomi-ink-60">{t('onboardingProviders.vendorCard.credentialSaved')}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setEditing(true)}
              data-model-connection-edit="apiKey"
              disabled={busy}
              className="text-caption text-nomi-ink-60 border border-nomi-line rounded-full px-2.5 py-[3px] hover:border-nomi-ink-20"
            >
              {t('onboardingProviders.vendorCard.replace')}
            </button>
            <button
              type="button"
              onClick={handleDisconnect}
              disabled={busy}
              className="text-caption text-nomi-ink-40 px-1 hover:text-workbench-danger"
            >
              {t('onboardingProviders.vendorCard.disconnect')}
            </button>
          </div>
        </div>
      )}

      {error ? <div className="text-caption text-workbench-danger">{error}</div> : null}

      {/* 地址行与自定义中转家卡共用同一份实现（P1：此前两边各写了一份一模一样的）。 */}
      <VendorBaseUrlField
        vendorKey={directory.vendorKey}
        vendorName={vendorName}
        baseUrl={baseUrl}
        disabled={busy}
        onSaved={onChanged}
        hideWhenEmpty
        focus={focus}
      />

      <ModelChipGroups
        models={models}
        connected={hasApiKey}
        onToggle={hasApiKey ? onToggleModel : undefined}
        onOpenModel={onOpenModel}
        onDelete={onDeleteModel}
      />

      {/* 推广位：移到 body 末尾，折叠态不显（减噪）；软话术、不营销 */}
      {directory.promo ? (
        <div className="flex items-center gap-2 border-t border-nomi-line-soft pt-3">
          <span className="flex-1 min-w-0 text-caption text-nomi-ink-40 leading-snug">{directory.promo.text}</span>
          <button
            type="button"
            onClick={openPromo}
            className="shrink-0 inline-flex items-center gap-1 text-caption text-nomi-ink-60 hover:text-nomi-accent"
          >
            {directory.promo.ctaLabel}
            <IconExternalLink size={13} stroke={1.6} />
          </button>
        </div>
      ) : null}
    </FoldableModelCard>
  )
}
