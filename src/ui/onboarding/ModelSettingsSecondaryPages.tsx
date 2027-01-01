import React, { type JSX } from 'react'
import { IconCheck, IconInfoCircle, IconPlus } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignButton, DesignSearchInput, ICON_TIERS, VendorLogoImage } from '../../design'
import { SettingsGroup, SettingsLogoFrame, SettingsPageHeader, SettingsRow } from '../../workbench/settings/SettingsPrimitives'
import type { VendorMaintenance } from '../../config/knownVendors'
import { VendorMaintenanceBadge } from './VendorMaintenanceBadge'

export type MoreBuiltinPlatformEntry = {
  vendorKey: string
  name: string
  tagline: string
  logo?: string
  glyph: string
  connected: boolean
  maintenance?: VendorMaintenance
  onOpen: () => void
}

export function ConnectionWorkspacePage({
  vendorKey,
  title,
  details,
  canAddModels,
  onAddModels,
  onBack,
  handoff,
}: {
  vendorKey: string
  title: string
  details: React.ReactNode
  canAddModels: boolean
  onAddModels: () => void
  onBack: () => void
  handoff?: {
    total: number
    ready: number
    pending: number
    onContinue?: () => void
  }
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-model-settings-page="connection" data-model-settings-vendor={vendorKey}>
      <SettingsPageHeader
        title={title}
        subtitle={t('onboardingProviders.workspace.connectionSubtitle')}
        backLabel={t('common.back')}
        onBack={onBack}
        actions={canAddModels ? (
          <DesignButton
            variant={handoff ? 'light' : 'filled'}
            onClick={onAddModels}
            aria-label={t('onboardingProviders.workspace.addOtherModels')}
            title={t('onboardingProviders.workspace.addOtherModels')}
            size="md"
            leftSection={<IconPlus size={16} stroke={1.8} aria-hidden="true" />}
          >
            <span className="hidden sm:inline">{t('onboardingProviders.workspace.addOtherModels')}</span>
          </DesignButton>
        ) : null}
      />
      <div className="mx-auto min-h-0 w-full max-w-[920px] flex-1 overflow-y-auto p-4">
        {handoff ? (
          <section
            className="mb-4 flex flex-col gap-3 rounded-nomi-lg border border-nomi-line-soft bg-nomi-ink-05/40 px-3 py-3 sm:flex-row sm:items-center"
            data-model-registration-handoff
            role="status"
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-workbench-success-soft text-workbench-success-ink">
              <IconCheck size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-body-sm font-semibold text-nomi-ink">
                {t('onboardingProviders.workspace.handoff.saved', { count: handoff.total })}
              </h3>
              <p className="mt-0.5 text-caption text-nomi-ink-60">
                {t('onboardingProviders.workspace.handoff.summary', {
                  ready: handoff.ready,
                  pending: handoff.pending,
                })}
              </p>
            </div>
            {handoff.pending > 0 && handoff.onContinue ? (
              <DesignButton variant="filled" onClick={handoff.onContinue} className="shrink-0">
                {t('onboardingProviders.workspace.handoff.continue', { count: handoff.pending })}
              </DesignButton>
            ) : null}
          </section>
        ) : null}
        {details ?? (
          <div className="border-l-2 border-nomi-warning bg-nomi-ink-05 px-3 py-2 text-caption text-nomi-ink-60">
            {t('onboardingProviders.workspace.connectionMissing')}
          </div>
        )}
      </div>
    </div>
  )
}

export function MoreBuiltinPlatformsPage({
  platforms,
  onBack,
}: {
  platforms: readonly MoreBuiltinPlatformEntry[]
  onBack: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const [search, setSearch] = React.useState('')
  const query = search.trim().toLocaleLowerCase()
  const filtered = platforms.filter((item) => {
    if (!query) return true
    return [item.name, item.tagline, item.vendorKey].some((v) => v.toLocaleLowerCase().includes(query))
  })

  // 维护状态只认供应商清单那一处声明（`item.maintenance`），这里只按它分两组。
  const maintained = filtered.filter((item) => item.maintenance !== 'unmaintained')
  const unmaintained = filtered.filter((item) => item.maintenance === 'unmaintained')
  const platformRow = (item: MoreBuiltinPlatformEntry): JSX.Element => (
    <SettingsRow
      key={item.vendorKey}
      title={item.name}
      subtitle={[item.connected && t('settings.modelsHome.connected'), item.tagline].filter(Boolean).join(' · ')}
      leadingLogo={(
        <SettingsLogoFrame>
          {item.logo ? (
            <VendorLogoImage src={item.logo} className="size-full" />
          ) : (
            <span className="text-caption font-semibold leading-none text-nomi-ink-60">{item.glyph}</span>
          )}
        </SettingsLogoFrame>
      )}
      // 「近期未维护」写在分组小标题上，行里不再一条一条挂。
      trailing={item.maintenance && item.maintenance !== 'unmaintained' && <VendorMaintenanceBadge status={item.maintenance} />}
      chevron
      onClick={item.onOpen}
      dataAttrs={{ 'data-builtin-platform': item.vendorKey }}
    />
  )

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-model-settings-page="moreBuiltin" data-board="settings.models.more-builtin">
      <SettingsPageHeader
        title={t('settings.modelsHome.moreBuiltinTitle')}
        subtitle={t('settings.modelsHome.moreBuiltinSubtitle')}
        backLabel={t('common.back')}
        onBack={onBack}
      />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <DesignSearchInput
          className="w-full"
          value={search}
          onChange={setSearch}
          placeholder={t('settings.modelsHome.moreBuiltinSearch')}
          ariaLabel={t('settings.modelsHome.moreBuiltinSearch')}
        />
        <div className="flex items-start gap-2 rounded-nomi-sm bg-nomi-info-soft px-3 py-2.5 text-caption text-nomi-info-ink">
          <IconInfoCircle size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{t('settings.modelsHome.moreBuiltinNotice')}</span>
        </div>
        {maintained.length > 0 ? <SettingsGroup>{maintained.map(platformRow)}</SettingsGroup> : null}
        {unmaintained.length > 0 ? (
          <SettingsGroup title={t('settings.modelsHome.maintenance')} sectionId="unmaintained">{unmaintained.map(platformRow)}</SettingsGroup>
        ) : null}
        {filtered.length === 0 ? (
          <p className="p-3.5 text-caption text-nomi-ink-60">{t('onboardingProviders.drawer.home.noResults')}</p>
        ) : null}
      </div>
    </div>
  )
}

export function TikhubDataSourcePage({
  onBack,
  children,
}: {
  onBack: () => void
  children: React.ReactNode
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-model-settings-page="tikhub">
      <SettingsPageHeader
        title={t('settings.ai.tikhub.title')}
        subtitle={t('onboardingProviders.drawer.home.dataSources')}
        backLabel={t('common.back')}
        onBack={onBack}
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {children}
      </div>
    </div>
  )
}
