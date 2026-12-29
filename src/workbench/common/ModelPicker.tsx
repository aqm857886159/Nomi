import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { NomiSelect, type NomiSelectOption } from '../../design'
import type { NomiSelectProps } from '../../design/NomiSelect'
import type { UnavailableModelChip } from '../generationCanvas/nodes/retiredModelChip'
import { modelDisplayLabel, type DedupedModelSelectView } from './useDedupedModelSelect'

/** 下架/暂停模型那一行的下拉值：不能是空串（空串 = 「跟随默认 / 自动」首项），也不会和任何目录行的值撞上。 */
export const SAVED_MODEL_VALUE = '__nomi-saved-model__'

export type ModelPickerLeadingOption = {
  label: string
  description?: string
  icon?: NomiSelectOption['icon']
  dividerAfter?: boolean
  boardAnchor?: string
  /** 为真时该选项在模型胶囊上绝不截断；窄底栏放不下时让参数胶囊自动换到下一行（AutoModel boundarySheet）。 */
  neverTruncate?: boolean
}

export type ModelPickerProps = {
  /** `useDedupedModelSelect` 产出的视图模型：行选项、行尾供应商小标签、底部整理入口都由它来。 */
  modelSelect: DedupedModelSelectView
  /** 选中最前面「跟随默认 / 自动」首项（`value === ''`）时的回调。 */
  onLeadingSelect?: () => void
  /** 下拉最前面的一项（值为空串）：分镜传「默认模型 / 当前默认名」，画布传「自动 · 实际模型名」。 */
  leadingOption?: ModelPickerLeadingOption | null
  /** 节点当前处于「自动 · 实际模型名」态：触发器选中首项，底层参数仍读实际模型。 */
  forceLeadingSelected?: boolean
  /** 已存但当前不在可用目录里的模型（来自 `useSavedModelChip`）：已下架 / 已暂停提示与角标唯一出处。 */
  unavailableModel?: UnavailableModelChip | undefined
  ariaLabel?: string
  heading?: string
  placeholder?: string
  title?: string
  size?: NomiSelectProps['size']
  triggerMaxWidth?: number
  triggerWrap?: boolean
  /** 正常态的模型胶囊拍板锚点；下架 / 暂停态自动切到对应拍板锚点。 */
  boardAnchor?: string
  className?: string
}

/** 计算模型触发器当前选中的下拉值（不可用已存模型 > 强制首项 > 去重后的当前行）。 */
export function resolveModelPickerValue(input: {
  modelValue: string
  unavailableModel?: UnavailableModelChip | undefined
  leadingOption?: ModelPickerLeadingOption | null
  forceLeadingSelected?: boolean
}): string {
  if (input.unavailableModel) return SAVED_MODEL_VALUE
  if (input.forceLeadingSelected && input.leadingOption) return ''
  return input.modelValue
}

/**
 * 全仓唯一的模型选择框：封装 `NomiSelect`、「跟随默认 / 自动」首项、供应商小标签（含 `+N` 展开）、
 * 底部「隐藏/管理模型」入口、以及已下架 / 已暂停的触发器角标与置灰行。
 * 画布节点底栏、画布列表详情、局部改图、分镜镜头/参考卡底栏与分镜单帧底栏全部复用这一块。
 */
export default function ModelPicker({
  modelSelect,
  onLeadingSelect,
  leadingOption,
  forceLeadingSelected = false,
  unavailableModel,
  ariaLabel,
  heading,
  placeholder,
  title,
  size,
  triggerMaxWidth,
  triggerWrap,
  boardAnchor,
  className,
}: ModelPickerProps): JSX.Element {
  const { t } = useTranslation()
  const modelSelectValue = resolveModelPickerValue({
    modelValue: modelSelect.modelValue,
    unavailableModel,
    leadingOption,
    forceLeadingSelected,
  })
  const retiredLabel = t('generationCommon.parameters.retired')
  // 选着的模型被名单停住：名字留着、后面跟「暂时停用」，整句在点开的菜单里。换一个就好；已经发出去的不受影响。
  const pausedSentence = unavailableModel?.paused ? t('common.modelPaused') : undefined
  const mergedModelOptions = React.useMemo(() => {
    const base = leadingOption ? [{ value: '', ...leadingOption }, ...modelSelect.modelOptions] : modelSelect.modelOptions
    if (!unavailableModel) return base
    const unavailableLabel = modelDisplayLabel({ label: unavailableModel.label })
    const savedRow: NomiSelectOption = {
      value: SAVED_MODEL_VALUE,
      label: unavailableLabel,
      icon: unavailableModel.icon,
      disabled: true,
      dividerAfter: true,
      ...(unavailableModel.retired ? { trailing: retiredLabel, trailingTone: 'danger' as const, boardAnchor: 'retired.node-model-row' } : {}),
      ...(pausedSentence ? { description: pausedSentence, boardAnchor: 'paused.model-row' } : {}),
    }
    return [savedRow, ...base]
  }, [leadingOption, modelSelect.modelOptions, unavailableModel, retiredLabel, pausedSentence])

  return (
    <NomiSelect
      ariaLabel={ariaLabel ?? t('generationCommon.parameters.model')}
      heading={heading}
      placeholder={placeholder ?? t('generationCommon.parameters.selectModel')}
      title={title}
      size={size}
      triggerMaxWidth={triggerMaxWidth}
      triggerWrap={triggerWrap}
      boardAnchor={
        unavailableModel?.retired
          ? 'retired.node-model-chip'
          : pausedSentence
            ? 'paused.model-chip'
            : boardAnchor
      }
      className={className}
      triggerBadge={
        unavailableModel?.retired
          ? { text: retiredLabel, tone: 'danger' }
          : pausedSentence
            ? { text: t('common.pausedWord'), tone: 'muted' }
            : undefined
      }
      value={modelSelectValue}
      options={mergedModelOptions}
      onChange={(id) => (id || !leadingOption ? modelSelect.onModelPick(id) : onLeadingSelect?.())}
      onChipChange={modelSelect.onModelProviderPick}
      footerAction={modelSelect.visibilityFooter}
    />
  )
}
