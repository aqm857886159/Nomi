// 「新建节点默认用哪个模型」设置区（Option S-A v2 + 2026-11-27 AutoModel 板 SG-1 / SG-3）。
//
// 硬约束：
// - auto.name-is-what-runs：「自动 · X」的 X 由 `resolveCatalogAutoGenerationModel`（与画布节点同源的
//   `resolveAutoGenerationModel`）算出，禁止 UI 另写一套名字推导。
// - auto.no-name-for-unusable：首选推荐模型本机不可用时印本机实际会用的模型（edge.vendor-fallback）；
//   一个可用模型都没有时印「自动 · 暂无可用模型」并给「去接入供应商」（edge.none-available）。
// - edge.single-capability-pick：手选仅支持单一子能力的模型（如 Z-Image Turbo 只能文字出图）时，
//   胶囊印手选名，行副标诚实写出另一子能力用自动（实际模型名）。
// - Option S-A v2：保留简洁的「图片 / 视频」主行，新增可折叠「按场景细分」开关，展开文生图 / 改图 / 文生视频 / 图生视频细分选择。
import { IconPlugConnected } from '@tabler/icons-react'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'

import {
  GENERATION_DEFAULT_MEDIA_KINDS,
  GENERATION_DEFAULT_TASK_KINDS,
  type GenerationDefaultMediaKind,
  type GenerationDefaultTaskKind,
} from '../../../electron/shared/contracts/generationModelDefaultsContract'
import {
  inspectSingleCapabilityPick,
  resolveCatalogAutoGenerationModel,
  type AutoModelAilingProbe,
} from '../../config/autoGenerationModel'
import { DesignSwitch, ICON_TIERS, NomiSelect, type NomiSelectOption } from '../../design'
import { openModelSettingsHome } from '../../ui/onboarding/apimartConnectRoute'
import { QuotedUiNames } from '../../ui/onboarding/QuotedUiNames'
import { cn } from '../../utils/cn'
import type { ModelCatalogModelDto } from '../api/modelCatalogApi'
import type { GenerationModelDefaultMap } from '../generationCanvas/model/generationModelDefaults'
import { isModelRecentlyAiling } from '../generationCanvas/runner/modelHealthMemory'
import { buildDefaultModelOptions } from './defaultGenerationModelOptions'
import { SettingsGroup, SettingsRow } from './SettingsPrimitives'

type Props = {
  models: readonly ModelCatalogModelDto[]
  vendorNameOf: (vendorKey: string) => string
  orderedVendorKeys?: readonly string[]
  isAiling?: AutoModelAilingProbe
  defaults: GenerationModelDefaultMap
  onChange: (next: GenerationModelDefaultMap) => void
}

const ROW_BOARD_ANCHOR: Record<GenerationDefaultMediaKind, string> = {
  image: 'policy.default-image-row',
  video: 'policy.default-video-row',
}

const ROW_TITLE_KEY: Record<GenerationDefaultMediaKind, string> = {
  image: 'settings.ai.defaultModels.image',
  video: 'settings.ai.defaultModels.video',
}

const ROW_SUBTITLE_KEY: Record<GenerationDefaultMediaKind, string> = {
  image: 'settings.ai.defaultModels.imageSubtitle',
  video: 'settings.ai.defaultModels.videoSubtitle',
}

const TASK_TITLE_KEY: Record<GenerationDefaultTaskKind, string> = {
  text_to_image: 'settings.ai.defaultModels.textToImage',
  image_edit: 'settings.ai.defaultModels.imageEdit',
  text_to_video: 'settings.ai.defaultModels.textToVideo',
  image_to_video: 'settings.ai.defaultModels.imageToVideo',
}

const SINGLE_CAPABILITY_KEYS: Record<GenerationDefaultTaskKind, { withAuto: string; noAuto: string }> = {
  text_to_image: {
    withAuto: 'settings.ai.defaultModels.singleCapability.text_to_image',
    noAuto: 'settings.ai.defaultModels.singleCapability.text_to_image_no_auto',
  },
  image_edit: {
    withAuto: 'settings.ai.defaultModels.singleCapability.image_edit',
    noAuto: 'settings.ai.defaultModels.singleCapability.image_edit_no_auto',
  },
  text_to_video: {
    withAuto: 'settings.ai.defaultModels.singleCapability.text_to_video',
    noAuto: 'settings.ai.defaultModels.singleCapability.text_to_video_no_auto',
  },
  image_to_video: {
    withAuto: 'settings.ai.defaultModels.singleCapability.image_to_video',
    noAuto: 'settings.ai.defaultModels.singleCapability.image_to_video_no_auto',
  },
}

export function DefaultGenerationModelsSection({
  models,
  vendorNameOf,
  orderedVendorKeys = [],
  isAiling = isModelRecentlyAiling,
  defaults,
  onChange,
}: Props): JSX.Element {
  const { t, i18n } = useTranslation()
  const hasGranularDefaults = GENERATION_DEFAULT_TASK_KINDS.some((taskKind) => Boolean(defaults[taskKind]))
  const [bySceneOpen, setBySceneOpen] = React.useState(hasGranularDefaults)

  const { optionsByMediaKind, optionsByKind, decode, encode } = React.useMemo(
    () => buildDefaultModelOptions(models, vendorNameOf, t('settings.ai.defaultModels.auto')),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- i18n.language 驱动模型名与能力描述双语重算
    [models, vendorNameOf, t, i18n.language],
  )

  const autoByKind = React.useMemo(
    () => ({
      image: resolveCatalogAutoGenerationModel({
        models,
        vendorNameOf,
        mediaKind: 'image',
        orderedVendorKeys,
        isAiling,
      }),
      video: resolveCatalogAutoGenerationModel({
        models,
        vendorNameOf,
        mediaKind: 'video',
        orderedVendorKeys,
        isAiling,
      }),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- i18n.language 驱动自动模型显示名重算
    [models, vendorNameOf, orderedVendorKeys, isAiling, i18n.language],
  )

  const noneAvailable = autoByKind.image === null && autoByKind.video === null

  const handlePick = (mediaKind: GenerationDefaultMediaKind, value: string): void => {
    if (value === 'unavailable') return
    const next = { ...defaults }
    const identity = value ? decode(value) : null
    if (identity) next[mediaKind] = identity
    else delete next[mediaKind]
    onChange(next)
  }

  const handlePickTask = (taskKind: GenerationDefaultTaskKind, value: string): void => {
    const next = { ...defaults }
    const identity = value ? decode(value) : null
    if (identity) next[taskKind] = identity
    else delete next[taskKind]
    onChange(next)
  }

  const handleToggleByScene = (enabled: boolean): void => {
    setBySceneOpen(enabled)
    if (!enabled && hasGranularDefaults) {
      const next = { ...defaults }
      for (const taskKind of GENERATION_DEFAULT_TASK_KINDS) delete next[taskKind]
      onChange(next)
    }
  }

  return (
    <div data-settings-section="default-generation-models">
      <SettingsGroup
        title={t('settings.ai.defaultModels.title')}
        titleId="settings-default-models-title"
      >
        {GENERATION_DEFAULT_MEDIA_KINDS.map((mediaKind) => {
          const current = defaults[mediaKind]
          const encoded = current ? encode(current) : null
          const manualOptions = optionsByMediaKind[mediaKind]
          const missing = Boolean(current) && (!encoded || !manualOptions.some((option) => option.value === encoded))
          const autoResolved = autoByKind[mediaKind]
          const autoLabel = autoResolved
            ? t('settings.ai.defaultModels.autoWithModel', { model: autoResolved.displayName })
            : t('settings.ai.defaultModels.autoNone')

          const autoOption: NomiSelectOption = {
            value: '',
            label: autoLabel,
            ...(autoResolved ? { description: t('settings.ai.defaultModels.autoStrongest') } : {}),
            dividerAfter: manualOptions.length > 0,
            boardAnchor: 'policy.picker-auto-option',
          }
          const selectOptions: NomiSelectOption[] = missing
            ? [
                {
                  value: 'unavailable',
                  label: autoResolved
                    ? t('settings.ai.defaultModels.unavailable', { model: autoResolved.displayName })
                    : t('settings.ai.defaultModels.unavailableNoAuto'),
                },
                autoOption,
                ...manualOptions,
              ]
            : [autoOption, ...manualOptions]

          const singleCap = !missing && current
            ? inspectSingleCapabilityPick({
                models,
                vendorNameOf,
                mediaKind,
                picked: current,
                orderedVendorKeys,
                isAiling,
              })
            : null

          const rowTitle = t(ROW_TITLE_KEY[mediaKind])
          const isDimmedEmpty = !current && !autoResolved

          return (
            <SettingsRow
              key={mediaKind}
              boardAnchor={ROW_BOARD_ANCHOR[mediaKind]}
              dataAttrs={{ 'data-default-model-kind': mediaKind }}
              title={rowTitle}
              subtitle={singleCap ? (
                <span data-board="edge.single-capability-pick" className="whitespace-normal break-words">
                  {singleCap.fallbackModelName
                    ? t(SINGLE_CAPABILITY_KEYS[singleCap.supportedTask].withAuto, {
                        model: singleCap.fallbackModelName,
                      })
                    : t(SINGLE_CAPABILITY_KEYS[singleCap.supportedTask].noAuto)}
                </span>
              ) : (
                <span className="whitespace-normal break-words">{t(ROW_SUBTITLE_KEY[mediaKind])}</span>
              )}
              trailing={(
                <div
                  className="shrink-0"
                  data-board={!current && autoResolved?.isVendorFallback ? 'edge.vendor-fallback' : undefined}
                >
                  <NomiSelect
                    ariaLabel={t('settings.ai.defaultModels.pickerLabel', { task: rowTitle })}
                    placeholder={autoLabel}
                    value={missing ? 'unavailable' : encoded ?? ''}
                    options={selectOptions}
                    onChange={(next) => handlePick(mediaKind, next)}
                    searchable={manualOptions.length > 0}
                    searchPlaceholder={t('settings.ai.defaultModels.searchModels')}
                    dropdownAlign="end"
                    className={cn('shrink-0', isDimmedEmpty && '[&>span]:text-nomi-ink-60')}
                  />
                </div>
              )}
            />
          )
        })}

        <SettingsRow
          title={t('settings.ai.defaultModels.bySceneTitle')}
          subtitle={t('settings.ai.defaultModels.bySceneHint')}
          dataAttrs={{ 'data-default-models-by-scene-toggle': bySceneOpen ? 'open' : 'closed' }}
          trailing={(
            <DesignSwitch
              checked={bySceneOpen}
              onChange={(event) => handleToggleByScene(event.currentTarget.checked)}
              aria-label={t('settings.ai.defaultModels.bySceneTitle')}
            />
          )}
        />

        {bySceneOpen ? (
          <div className="grid gap-2.5 bg-nomi-ink-05/40 px-3.5 py-3 sm:grid-cols-2" data-default-models-by-scene-grid>
            {GENERATION_DEFAULT_TASK_KINDS.map((taskKind) => {
              const current = defaults[taskKind]
              const encoded = current ? encode(current) : null
              const options = optionsByKind[taskKind]
              const taskLabel = t(TASK_TITLE_KEY[taskKind])
              return (
                <div key={taskKind} data-default-task-kind={taskKind} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-caption text-nomi-ink-80">{taskLabel}</span>
                  <NomiSelect
                    ariaLabel={t('settings.ai.defaultModels.pickerLabel', { task: taskLabel })}
                    value={encoded ?? ''}
                    options={options}
                    onChange={(next) => handlePickTask(taskKind, next)}
                    size="sm"
                    dropdownAlign="end"
                    className="max-w-[168px] shrink-0"
                  />
                </div>
              )
            })}
          </div>
        ) : null}
      </SettingsGroup>

      {noneAvailable ? (
        <div className="mt-2 flex items-center gap-2" data-board="edge.none-available">
          <button
            type="button"
            onClick={() => openModelSettingsHome()}
            className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-body-sm font-medium text-nomi-accent hover:underline"
          >
            <IconPlugConnected size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
            <span>{t('settings.ai.defaultModels.connectProvider')}</span>
          </button>
        </div>
      ) : null}
      <p data-board="policy.auto-caption" className="mt-2 px-0.5 text-caption text-nomi-ink-60">
        <QuotedUiNames text={t('settings.ai.defaultModels.hint')} />
      </p>
    </div>
  )
}
