// 「模型框里显示哪些、排在哪」设置区（Option S-A v2 · SettingsRedesign.board.json）。
//
// 2026-11-29 重设计：
// - 补回 `text`（对话）分类：KINDS = ['text', 'image', 'video', 'audio'] 共 4 类。
// - 用统一的 SettingsRow 入口（「模型框显示与排序」· 对话 X · 图片 Y · 视频 Z · 音频 W · 整理 ›）替换原生 <details>，
//   点击进入独立二级整理页 ModelBoxOrderSubpage（含 4 分类切换、真实模型家族单色 SVG、排序与隐藏眼睛）。
import React, { type JSX } from 'react'
import { IconChevronDown, IconChevronUp, IconEye, IconEyeOff } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'

import { ICON_TIERS, IconActionButton, NomiIdentityIcon, NomiSegmented } from '../../design'
import { useModelOptionsState } from '../../config/useModelOptions'
import { dedupeModelOptions, type DedupedModel } from '../../config/modelIdentity'
import { modelBrandIcon } from '../../config/modelFamilyIcons'
import { modelDisplayLabel, modelProviderLabel } from '../common/useDedupedModelSelect'
import { useVendorPreferenceOrder } from '../common/useVendorPreference'
import { saveModelBoxOrder, setModelHidden, useModelBoxPreference } from '../common/useModelBoxPreference'
import { buildModelBoxRows, mergeModelOrderForKind, moveModelRow, type ModelBoxRow } from './modelBoxOrder'
import { SettingsGroup, SettingsPageHeader, SettingsRow } from './SettingsPrimitives'

const KINDS: readonly { value: 'text' | 'image' | 'video' | 'audio'; labelKey: string }[] = [
  { value: 'text', labelKey: 'settings.ai.modelBox.kind.text' },
  { value: 'image', labelKey: 'settings.ai.modelBox.kind.image' },
  { value: 'video', labelKey: 'settings.ai.modelBox.kind.video' },
  { value: 'audio', labelKey: 'settings.ai.modelBox.kind.audio' },
]

function useModelBoxGroups() {
  const textState = useModelOptionsState('text', 'any-published')
  const imageState = useModelOptionsState('image', 'any-published')
  const videoState = useModelOptionsState('video', 'any-published')
  const audioState = useModelOptionsState('audio', 'any-published')
  const groups = React.useMemo(() => ({
    text: dedupeModelOptions(textState.options),
    image: dedupeModelOptions(imageState.options),
    video: dedupeModelOptions(videoState.options),
    audio: dedupeModelOptions(audioState.options),
  }), [textState.options, imageState.options, videoState.options, audioState.options])
  const states = [textState, imageState, videoState, audioState]
  const loading = states.some((state) => state.loading || state.status === 'loading')
  const errorState = states.find((state) => (
    state.status === 'api_unreachable'
    || (Boolean(state.error || state.healthError) && state.status !== 'stale_kept')
  ))
  const errorMessage = errorState
    ? (errorState.statusMessage || errorState.error?.message || errorState.healthError?.message || null)
    : null
  return { groups, loading, errorMessage }
}

function RowChips({ chips, muted = false }: { chips: ModelBoxRow['chips']; muted?: boolean }): JSX.Element | null {
  if (chips.length === 0) return null
  return (
    <span className="flex shrink-0 flex-wrap items-center gap-1">
      {chips.map((chip) => (
        <span
          key={chip.vendorKey}
          data-model-box-chip={chip.vendorKey}
          data-model-box-chip-active={chip.active && !muted ? 'true' : undefined}
          className={chip.active && !muted
            ? 'max-w-20 truncate rounded-pill border border-transparent bg-nomi-accent-soft px-2 py-0.5 text-micro leading-none text-nomi-ink'
            : 'max-w-20 truncate rounded-pill border border-nomi-line px-2 py-0.5 text-micro leading-none text-nomi-ink-60'}
        >
          {chip.label}
        </span>
      ))}
    </span>
  )
}

export function ModelBoxOrderSection({
  onOpenSubpage,
}: {
  onOpenSubpage?: () => void
}): JSX.Element | null {
  const { t } = useTranslation()
  const { groups, loading, errorMessage } = useModelBoxGroups()
  const hasAny = KINDS.some((k) => groups[k.value].length > 0)

  if (!hasAny && loading) {
    return (
      <div data-settings-section="model-box-order" data-model-box-order="loading">
        <SettingsGroup>
          <SettingsRow
            wideHint
            title={t('settings.ai.modelBox.title')}
            subtitle={t('runtime.modelCatalog.loading')}
          />
        </SettingsGroup>
      </div>
    )
  }

  if (!hasAny && errorMessage) {
    return (
      <div data-settings-section="model-box-order" data-model-box-order="error">
        <SettingsGroup>
          <SettingsRow
            wideHint
            title={t('settings.ai.modelBox.title')}
            subtitle={<span role="alert" className="text-workbench-danger-ink">{errorMessage}</span>}
          />
        </SettingsGroup>
      </div>
    )
  }

  if (!hasAny) return null

  const summary = KINDS.map((k) => `${t(k.labelKey)} ${groups[k.value].length}`).join(' · ')

  return (
    <div data-settings-section="model-box-order" data-model-box-order>
      <SettingsGroup>
        <SettingsRow
          wideHint
          title={t('settings.ai.modelBox.title')}
          subtitle={summary}
          trailing={<span className="text-caption font-medium text-nomi-accent">{t('settings.modelsHome.organize')}</span>}
          chevron
          onClick={onOpenSubpage}
          dataAttrs={{ 'data-model-box-open': 'true' }}
        />
      </SettingsGroup>
    </div>
  )
}

export function ModelBoxOrderSubpage({ onBack }: { onBack: () => void }): JSX.Element {
  const { t, i18n } = useTranslation()
  const { groups, loading, errorMessage } = useModelBoxGroups()
  const firstPopulated = KINDS.find((k) => groups[k.value].length > 0)?.value ?? 'text'
  const [kind, setKind] = React.useState<(typeof KINDS)[number]['value']>(firstPopulated)
  const orderedVendorKeys = useVendorPreferenceOrder()
  const preference = useModelBoxPreference()
  const [saveError, setSaveError] = React.useState(false)
  const backButtonRef = React.useRef<HTMLButtonElement>(null)

  React.useEffect(() => {
    const frame = window.requestAnimationFrame(() => backButtonRef.current?.focus({ preventScroll: true }))
    return () => window.cancelAnimationFrame(frame)
  }, [])

  const deduped = groups[kind]
  const modelById = React.useMemo(() => {
    const map = new Map<string, DedupedModel>()
    for (const m of deduped) map.set(m.canonicalId, m)
    return map
  }, [deduped])

  const rows = React.useMemo(
    () => buildModelBoxRows(deduped, preference, orderedVendorKeys, modelProviderLabel, modelDisplayLabel),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- i18n.language：切语言要重算行名
    [deduped, preference, orderedVendorKeys, i18n.language],
  )

  const move = React.useCallback(async (index: number, delta: -1 | 1) => {
    const visibleIds = rows.visible.map((row) => row.canonicalId)
    const kindIds = new Set([...visibleIds, ...rows.hidden.map((row) => row.canonicalId)])
    try {
      await saveModelBoxOrder(mergeModelOrderForKind(preference.modelOrder, moveModelRow(visibleIds, index, delta), kindIds))
      setSaveError(false)
    } catch {
      setSaveError(true)
    }
  }, [preference.modelOrder, rows])

  const toggleHidden = React.useCallback(async (canonicalId: string, hidden: boolean) => {
    try {
      await setModelHidden(canonicalId, hidden)
      setSaveError(false)
    } catch {
      setSaveError(true)
    }
  }, [])

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden"
      data-settings-section="model-box-subpage"
      data-board="settings.ai.model-box-subpage"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        onBack()
      }}
    >
      <SettingsPageHeader
        title={t('settings.ai.modelBox.title')}
        subtitle={t('settings.ai.modelBox.subpageSubtitle')}
        onBack={onBack}
        backLabel={t('settings.ai.modelBox.back')}
        backButtonRef={backButtonRef}
      />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <div className="flex flex-wrap items-center gap-3">
          <NomiSegmented
            ariaLabel={t('settings.ai.modelBox.kindSwitch')}
            fit="content"
            density="compact"
            value={kind}
            options={KINDS.map((k) => ({ value: k.value, label: `${t(k.labelKey)} (${groups[k.value].length})` }))}
            onChange={(value) => setKind(value as typeof kind)}
          />
          <span className="min-w-0 flex-1 text-right text-micro text-nomi-ink-60">{t('settings.ai.modelBox.hint')}</span>
        </div>

        {errorMessage ? (
          <div role="alert" data-model-box-catalog-error className="text-micro leading-4 text-workbench-danger-ink">
            {errorMessage}
          </div>
        ) : null}

        {saveError ? (
          <div role="alert" data-model-box-error className="text-micro leading-4 text-workbench-danger-ink">
            {t('settings.ai.modelBox.saveFailed')}
          </div>
        ) : null}

        <SettingsGroup title={t('settings.ai.modelBox.visibleGroup', { count: rows.visible.length })}>
          {rows.visible.map((row, index) => {
            const model = modelById.get(row.canonicalId)
            return (
              <div
                key={row.canonicalId}
                data-model-box-row={row.canonicalId}
                className="flex min-h-11 min-w-0 items-center gap-3 px-3 py-2"
              >
                {model ? (
                  <NomiIdentityIcon icon={modelBrandIcon(model)} size="md" />
                ) : null}
                <span className="min-w-0 flex-1 text-body-sm text-nomi-ink [overflow-wrap:anywhere]">{row.label}</span>
                <RowChips chips={row.chips} />
                <span className="flex shrink-0 gap-1">
                  <IconActionButton
                    size={28}
                    aria-label={t('settings.ai.modelBox.moveUp')}
                    title={t('settings.ai.modelBox.moveUp')}
                    disabled={index === 0}
                    onClick={() => { void move(index, -1) }}
                    className="!size-7 text-nomi-ink-60 hover:text-nomi-accent disabled:bg-transparent"
                    icon={<IconChevronUp size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
                  />
                  <IconActionButton
                    size={28}
                    aria-label={t('settings.ai.modelBox.moveDown')}
                    title={t('settings.ai.modelBox.moveDown')}
                    disabled={index === rows.visible.length - 1}
                    onClick={() => { void move(index, 1) }}
                    className="!size-7 text-nomi-ink-60 hover:text-nomi-accent disabled:bg-transparent"
                    icon={<IconChevronDown size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
                  />
                  <IconActionButton
                    size={28}
                    aria-label={t('settings.ai.modelBox.hide')}
                    title={t('settings.ai.modelBox.hide')}
                    onClick={() => { void toggleHidden(row.canonicalId, true) }}
                    className="!size-7 text-nomi-ink-60 hover:text-nomi-accent"
                    icon={<IconEye size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
                  />
                </span>
              </div>
            )
          })}
          {rows.visible.length === 0 ? (
            <p className="m-0 p-3 text-caption text-nomi-ink-60">
              {loading ? t('runtime.modelCatalog.loading') : t('onboardingProviders.drawer.home.noResults')}
            </p>
          ) : null}
        </SettingsGroup>

        {rows.hidden.length > 0 ? (
          <div data-model-box-hidden-group>
            <SettingsGroup title={t('settings.ai.modelBox.hiddenGroup', { count: rows.hidden.length })}>
              {rows.hidden.map((row) => {
                const model = modelById.get(row.canonicalId)
                return (
                  <div
                    key={row.canonicalId}
                    data-model-box-hidden-row={row.canonicalId}
                    className="flex min-h-11 min-w-0 items-center gap-3 px-3 py-2 opacity-65"
                  >
                    {model ? (
                      <NomiIdentityIcon icon={modelBrandIcon(model)} size="md" />
                    ) : null}
                    <span className="min-w-0 flex-1 text-body-sm text-nomi-ink-60 [overflow-wrap:anywhere]">{row.label}</span>
                    <RowChips chips={row.chips} muted />
                    <span className="flex shrink-0 gap-1">
                      <IconActionButton
                        size={28}
                        aria-label={t('settings.ai.modelBox.show')}
                        title={t('settings.ai.modelBox.show')}
                        onClick={() => { void toggleHidden(row.canonicalId, false) }}
                        className="!size-7 text-nomi-ink-60 hover:text-nomi-accent"
                        icon={<IconEyeOff size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
                      />
                    </span>
                  </div>
                )
              })}
            </SettingsGroup>
          </div>
        ) : null}
      </div>
    </div>
  )
}
