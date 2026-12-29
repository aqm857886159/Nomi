// 「新建节点默认用哪个模型」设置区（Option S-A v2 + 2026-11-27 AutoModel 板 SG-1 / SG-3）。
//
// 硬约束：
// - auto.name-is-what-runs：「自动 · X」的 X 由 `resolveCatalogAutoGenerationModel`（与画布节点同源的
//   `resolveAutoGenerationModel`）算出，禁止 UI 另写一套名字推导。
// - auto.no-name-for-unusable：首选推荐模型本机不可用时印本机实际会用的模型（edge.vendor-fallback）；
//   一个可用模型都没有时印「自动 · 暂无可用模型」并给「去接入供应商」（edge.none-available）。
// - edge.single-capability-pick：手选仅支持单一子能力的模型（如 Z-Image Turbo 只能文字出图）时，
//   胶囊印手选名，行副标诚实写出另一子能力用自动（实际模型名）。
// - 只有「图片 / 视频」两行（2026-11-27 SG-1：图片一行同时管文字出图与改图）。S-A v2 曾加过「按场景细分」，
//   但没有任何读者按任务挑模型，选了也不生效；2026-12-05 用户拍板「删掉，回到两行」。
import { IconPlugConnected, IconReplace } from '@tabler/icons-react'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'

import {
  GENERATION_DEFAULT_MEDIA_KINDS,
  type GenerationDefaultMediaKind,
  type GenerationDefaultTaskKind,
} from '../../../electron/shared/contracts/generationModelDefaultsContract'
import {
  inspectSingleCapabilityPick,
  resolveCatalogAutoGenerationModel,
  type AutoModelAilingProbe,
} from '../../config/autoGenerationModel'
import { retiredModelFor } from '../../../electron/shared/modelRetirement'
import { DesignButton, ICON_TIERS, NomiSelect, type NomiSelectOption } from '../../design'
import { openModelSettingsHome } from '../../ui/onboarding/apimartConnectRoute'
import { QuotedUiNames } from '../../ui/onboarding/QuotedUiNames'
import { cn } from '../../utils/cn'
import type { ModelCatalogModelDto } from '../api/modelCatalogApi'
import { getStarterVideoResolution, subscribeGenerationModelDefaults, type GenerationModelDefaultMap } from '../generationCanvas/model/generationModelDefaults'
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

  const { optionsByMediaKind, decode, encode } = React.useMemo(
    () => buildDefaultModelOptions(models, vendorNameOf, t('settings.ai.defaultModels.auto')),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- i18n.language 驱动模型名与能力描述双语重算
    [models, vendorNameOf, t, i18n.language],
  )

  // 新装的人视频「自动」走便宜档：这一行印的名字和随后真跑的是同一个。
  const starter = React.useSyncExternalStore(subscribeGenerationModelDefaults, getStarterVideoResolution, getStarterVideoResolution)

  const autoByKind = React.useMemo(
    () => ({
      image: resolveCatalogAutoGenerationModel({
        models,
        vendorNameOf,
        mediaKind: 'image',
        orderedVendorKeys,
        isAiling,
        starter,
      }),
      video: resolveCatalogAutoGenerationModel({
        models,
        vendorNameOf,
        mediaKind: 'video',
        orderedVendorKeys,
        isAiling,
        starter,
      }),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- i18n.language 驱动自动模型显示名重算
    [models, vendorNameOf, orderedVendorKeys, isAiling, starter, i18n.language],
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
          // 记着的默认模型下架了（下架表 retiredModelFor）：触发器写「已下线 · 用自动（X）」；后继此刻在目录里时，
          // 下拉正下方多一颗「换成 〈后继〉」，点一下才把偏好改成后继（不自动改偏好）；没后继维持「用自动」。
          const retired = missing && current ? retiredModelFor(current.vendorKey, current.modelKey) : undefined
          const successorValue = retired?.successor ? encode(retired.successor) : null
          const successorOption = successorValue ? manualOptions.find((option) => option.value === successorValue) : undefined
          const selectOptions: NomiSelectOption[] = missing
            ? [
                {
                  value: 'unavailable',
                  label: retired
                    ? autoResolved
                      ? t('settings.ai.defaultModels.retired', { model: autoResolved.displayName })
                      : t('settings.ai.defaultModels.retiredNoAuto')
                    : autoResolved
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
                starter,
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
                  className="flex min-w-0 max-w-full flex-col items-end gap-2"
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
                    boardAnchor={retired ? 'retired.settings-trigger-label' : undefined}
                    className={cn(
                      'max-w-full [&_.mantine-Input-input]:!h-auto [&_.mantine-Input-input]:min-h-8 [&_.mantine-Input-input]:!whitespace-normal [&_.mantine-Input-input]:!py-1',
                      isDimmedEmpty && '[&>span]:text-nomi-ink-60',
                    )}
                  />
                  {/* 「换成 〈后继〉」贴在触发器正下方（同一列右对齐）：放在左侧副标下会和右列触发器叠角（retired-24 实量 6px）。 */}
                  {successorOption && successorValue ? (
                    <DesignButton
                      size="xs"
                      variant="filled"
                      data-board="retired.settings-switch"
                      leftSection={<IconReplace size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
                      onClick={() => handlePick(mediaKind, successorValue)}
                    >
                      {t('settings.ai.defaultModels.switchTo', { model: successorOption.label })}
                    </DesignButton>
                  ) : null}
                </div>
              )}
            />
          )
        })}
      </SettingsGroup>

      {noneAvailable ? (
        <div className="mt-2 flex items-center gap-2" data-board="edge.none-available">
          <DesignButton
            type="button"
            size="xs"
            variant="subtle"
            leftSection={<IconPlugConnected size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
            onClick={() => openModelSettingsHome()}
            className="text-nomi-accent hover:text-nomi-ink"
          >
            {t('settings.ai.defaultModels.connectProvider')}
          </DesignButton>
        </div>
      ) : null}
      <p data-board="policy.auto-caption" className="mt-2 px-0.5 text-caption text-nomi-ink-60">
        <QuotedUiNames text={t('settings.ai.defaultModels.hint')} />
      </p>
    </div>
  )
}
