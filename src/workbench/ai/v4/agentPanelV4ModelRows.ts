import { orderByVendorPreference } from '../../../../electron/shared/contracts/vendorPreference'
import { declaredImageInputSupport } from '../../../../electron/shared/modelAvailability'
// composer 模型弹层的**数据投影**（纯 derive，可单测）。
//
// 2026-12-13 用户拍板 Option M1：弹层收成单层 328px 分签面板（对话 / 图片默认 / 视频默认），
// 品牌图标、推理深度内联胶囊与能力行描述全部同源派生，零嵌套下拉：
//   · 品牌标统一来自 `src/config/modelFamilyIcons.ts`（`chatModelBrandIcon` / `catalogModelBrandIcon`）；
//   · 图片 / 视频默认选项与设置 › AI 策略共用 `buildDefaultModelOptions` + `resolveCatalogAutoGenerationModel`；
//   · 同名对话模型按 `orderedVendorKeys` 供应商去重，保留目录原序。
import type { AgentPanelV4Data } from './useAgentPanelV4Data'
import type { V4ModelRow } from './AgentPanelV4Composer'
import { buildDefaultModelOptions } from '../../settings/defaultGenerationModelOptions'
import { getStarterVideoResolution } from '../../generationCanvas/model/generationModelDefaults'
import { resolveCatalogAutoGenerationModel } from '../../../config/autoGenerationModel'
import { chatModelBrandIcon } from '../../../config/modelFamilyIcons'
import type { NomiIdentityIconSource, NomiSelectOption } from '../../../design'
import { translateModelDisplayText } from '../../../i18n/modelDisplayText'
import { modelMenuLabeler } from '../../common/modelChannelLabel'
import { encodeModelIdentity } from '../assistantModelIdentity'
import type { ModelCatalogModelDto } from '../../api/modelCatalogApi'
import type { LaneThinkingLevel } from '../../../../electron/shared/agentLane/laneContracts'
import { THINKING_LEVEL_KEYS } from './agentPanelV4ModelLabel'

export type AgentModelChoice = Readonly<{
  value: string
  label: string
  icon?: NomiIdentityIconSource
  description?: string
  trailing?: string
}>

/** 触发器与菜单共用的对话模型品牌标（未选模型时返回 undefined）。 */
export function selectedChatModelIcon(
  model: ModelCatalogModelDto | undefined,
  modelLabel?: string,
): NomiIdentityIconSource | undefined {
  if (!model) return undefined
  return chatModelBrandIcon({
    label: modelLabel || translateModelDisplayText(model.labelZh || model.modelKey),
    vendorKey: model.vendorKey,
    modelKey: model.modelKey,
    modelAlias: model.modelAlias,
    meta: model.meta,
    modelNameSource: model.modelNameSource,
  })
}

/**
 * 同名模型跨供应商折成一行，留下**偏好序里最靠前**的那一家。
 *
 * 偏好序是 PR #535 的 `orderedVendorKeys`（用户在设置里排的）。没排到的家按目录原序接在后面——
 * 不重新发明一套评分，用户排的顺序就是答案。
 */
export function dedupeByModelKey(
  models: readonly ModelCatalogModelDto[],
  orderedVendorKeys: readonly string[],
): readonly ModelCatalogModelDto[] {
  const best = new Map<string, ModelCatalogModelDto>()
  for (const model of orderByVendorPreference(models, orderedVendorKeys, (row) => row.vendorKey)) {
    if (!best.has(model.modelKey)) best.set(model.modelKey, model)
  }
  // 输出保持目录原序（按被选中的那一行的位置），避免弹层每次重排。
  return Object.freeze(models.filter((model) => best.get(model.modelKey) === model))
}

/**
 * 对话那一行的下拉选项。值就是 `vendorKey/modelKey` 的编码（`encodeModelIdentity`），
 * 因为对话模型的偏好（`assistantModelPref`）本来就按这个身份存。
 */
export function chatModelChoices(
  models: readonly ModelCatalogModelDto[],
  vendorNames: Readonly<Record<string, string>>,
  orderedVendorKeys: readonly string[],
  encode: (model: ModelCatalogModelDto) => string,
  creditsLabel: (cost: number) => string,
  visionLabel?: string,
): readonly AgentModelChoice[] {
  const deduped = dedupeByModelKey(models, orderedVendorKeys)
  const menuLabel = modelMenuLabeler(models, true)
  return Object.freeze(deduped.map((model) => {
    const label = menuLabel(model, vendorNames[model.vendorKey])
    const vendorName = vendorNames[model.vendorKey] ? translateModelDisplayText(vendorNames[model.vendorKey]!) : undefined
    const hints = [
      ...(vendorName ? [vendorName] : []),
      ...(visionLabel && declaredImageInputSupport(model) === 'supported' ? [visionLabel] : []),
    ]
    const description = hints.length > 0 ? hints.join(' · ') : undefined
    return {
      value: encode(model),
      label,
      icon: chatModelBrandIcon({
        label,
        vendorKey: model.vendorKey,
        modelKey: model.modelKey,
        modelAlias: model.modelAlias,
        meta: model.meta,
        modelNameSource: model.modelNameSource,
      }),
      ...(description ? { description } : {}),
      // 价格只在目录真的写了才给。`pricing.cost` 是**积分**，不是编出来的 ≈¥/张。
      ...(model.pricing?.enabled && model.pricing.cost > 0 ? { trailing: creditsLabel(model.pricing.cost) } : {}),
    }
  }))
}

/**
 * 「推理」那一行（2026-12-05 拍板方案 A，2026-12-13 升级为 M1 对话分签内联分段胶囊）。
 *
 * 档位表由模型决定（lane 投影 `thinking.supportedLevels`，照 pi 的取档规则在 `laneThinkingStart.mts` 收成一处）：
 * 有几档出几档；只有一档（不支持）就**没有这一行**，不画一个点不动的灰控件。
 */
export function reasoningRow(
  thinking: AgentPanelV4Data['thinking'] | undefined,
  onChange: ((level: LaneThinkingLevel) => void) | undefined,
  t: (key: string, options?: Record<string, unknown>) => string,
): V4ModelRow | undefined {
  if (!thinking || thinking.supportedLevels.length < 2) return undefined
  const label = (level: LaneThinkingLevel): string => t(THINKING_LEVEL_KEYS[level])
  return {
    kind: 'reasoning',
    slot: t('agentPanelV4.modelReasoning'),
    group: 'agent',
    board: 'agent.model-menu.reasoning-row',
    name: label(thinking.level),
    heading: t('agentPanelV4.thinkingHint'),
    options: thinking.supportedLevels.map(level => ({ value: level, label: label(level) })),
    selectedValue: thinking.level,
    onChange: (value: string) => {
      const level = thinking.supportedLevels.find(candidate => candidate === value)
      if (level) onChange?.(level)
    },
  }
}

/** Shared catalog-to-row projection used by the resident shell and visual fixtures. */
export function buildV4ModelRows(
  data: Pick<AgentPanelV4Data, 'models' | 'vendors' | 'orderedVendorKeys' | 'selectedModel' | 'modelLabel' | 'selectModel' | 'generationModels' | 'generationDefaults' | 'setGenerationDefault' | 'thinking'>,
  t: (key: string, options?: Record<string, unknown>) => string,
  onThinkingChange?: (level: LaneThinkingLevel) => void,
  /** 他正因为看不了图要换：看得了图的排前面，其余不动。 */
  seeingFirst = false,
): readonly V4ModelRow[] {
  const vendorNameOf = (key: string): string => data.vendors[key] ?? key
  const creditsLabel = (cost: number): string => t('agentPanelV4.modelCredits', { cost })
  const generationOptions = buildDefaultModelOptions(data.generationModels, vendorNameOf, t('agentPanelV4.modelAuto'))
  const rows: V4ModelRow[] = []
  const sight = (model: ModelCatalogModelDto): number =>
    declaredImageInputSupport(model) === 'supported' ? 0 : model.cannotSeePictures ? 2 : 1
  const chatChoices = chatModelChoices(
    seeingFirst ? [...data.models].sort((a, b) => sight(a) - sight(b)) : data.models,
    data.vendors,
    data.orderedVendorKeys,
    encodeModelIdentity,
    creditsLabel,
    t('agentPanelV4.modelCapabilityVision'),
  )
  const selectedChat = data.selectedModel ? encodeModelIdentity(data.selectedModel) : ''
  rows.push({
    kind: 'chat',
    slot: t('agentPanelV4.modelChat'),
    group: 'agent',
    name: data.modelLabel,
    cost: chatChoices.find(choice => choice.value === selectedChat)?.trailing,
    ...(chatChoices.length
      ? {
          options: chatChoices.map(choice => ({
            value: choice.value,
            label: choice.label,
            ...(choice.icon ? { icon: choice.icon } : {}),
            ...(choice.description ? { description: choice.description } : {}),
            ...(choice.trailing ? { trailing: choice.trailing } : {}),
          })),
          selectedValue: selectedChat,
          onChange: (value: string) => {
            const model = data.models.find(candidate => encodeModelIdentity(candidate) === value)
            if (model) data.selectModel(model)
          },
        }
      : { empty: t('agentPanelV4.modelNone') }),
  })
  const reasoning = reasoningRow(data.thinking, onThinkingChange, t)
  if (reasoning) rows.push(reasoning)
  for (const [slot, mediaKind, taskKind] of [
    [t('agentPanelV4.imageDefault'), 'image', 'text_to_image'],
    [t('agentPanelV4.videoDefault'), 'video', 'text_to_video'],
  ] as const) {
    const autoResolved = resolveCatalogAutoGenerationModel({
      models: data.generationModels,
      vendorNameOf,
      mediaKind,
      orderedVendorKeys: data.orderedVendorKeys,
      starter: getStarterVideoResolution(),
    })
    const rawOptions = generationOptions.optionsByKind[taskKind]
    const options: NomiSelectOption[] = rawOptions.map((option) => {
      if (option.value === '') {
        return {
          ...option,
          description: autoResolved
            ? t('agentPanelV4.modelAutoCurrent', { model: autoResolved.displayName })
            : t('agentPanelV4.modelAutoHint'),
        }
      }
      const identity = generationOptions.decode(option.value)
      const matched = identity
        ? data.generationModels.find(model => model.vendorKey === identity.vendorKey && model.modelKey === identity.modelKey)
        : undefined
      const trailing = matched?.pricing?.enabled && matched.pricing.cost > 0
        ? creditsLabel(matched.pricing.cost)
        : undefined
      return trailing ? { ...option, trailing } : option
    })
    const current = data.generationDefaults[mediaKind]
    const selectedValue = current ? generationOptions.encode(current) : ''
    const selectedModel = data.generationModels.find(model => model.vendorKey === current?.vendorKey && model.modelKey === current?.modelKey)
    const cost = selectedModel?.pricing?.enabled && selectedModel.pricing.cost > 0
      ? creditsLabel(selectedModel.pricing.cost) : undefined
    const label = options.find(option => option.value === selectedValue)?.label
    rows.push({
      kind: mediaKind,
      slot,
      group: 'generation',
      cost,
      // 目录里已经没有这个模型时明确标不可用；默认仍是现役自动选择。
      name: label ?? (current ? t('agentPanelV4.modelGone') : t('agentPanelV4.modelAuto')),
      // options[0] 恒为自动选，因此 >1 才有可选模型。
      ...(options.length > 1
        ? {
            options,
            selectedValue: selectedValue ?? '',
            onChange: (value: string) => data.setGenerationDefault(mediaKind, generationOptions.decode(value)),
          }
        : { empty: t('agentPanelV4.modelNone') }),
    })
  }
  return Object.freeze(rows)
}
