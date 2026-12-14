import { retiredModelFor } from '../../../../electron/shared/modelRetirement'
import type { ModelOption } from '../../../config/models'
import type { NomiSelectOption } from '../../../design'

export type UnavailableModelChip = { label: string; retired: boolean; icon?: NomiSelectOption['icon'] }

type ModelSelection = {
  selectedOption: ModelOption | null | undefined
  vendorKey: string | null | undefined
  modelKey: string | null | undefined
  modelAuto?: boolean
  explicitLabel?: string | undefined
  candidateCount: number
}

/** 画布与分镜共用。只有固定选择需要在模型离开候选清单后保留身份。 */
export function resolveUnavailableModelChip({
  selectedOption, vendorKey, modelKey, modelAuto, explicitLabel, candidateCount,
}: ModelSelection): UnavailableModelChip | undefined {
  if (selectedOption || !modelKey || modelAuto === true) return undefined
  const retired = retiredModelFor(vendorKey, modelKey)
  if (retired) return { label: retired.label || explicitLabel || modelKey, retired: true }
  if (candidateCount === 0) return { label: explicitLabel || modelKey, retired: false }
  return undefined
}
