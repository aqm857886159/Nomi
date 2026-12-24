import { retiredModelFor } from '../../../../electron/shared/modelRetirement'
import type { ModelOption } from '../../../config/models'
import type { NomiSelectOption } from '../../../design'
import { useSyncExternalStore } from 'react'
import { getCatalogStoreState, peekCatalogRowLabel, subscribeCatalogStore } from '../../../config/modelCatalogCache'

export type UnavailableModelChip = { label: string; retired: boolean; icon?: NomiSelectOption['icon'] }

export type ModelSelection = {
  selectedOption: ModelOption | null | undefined
  vendorKey: string | null | undefined
  modelKey: string | null | undefined
  modelAuto?: boolean
  /** 目录行上的显示名（`peekCatalogRowLabel`，唯一来源）。调用方不传自己的名字。 */
  catalogLabel?: string | undefined
  candidateCount: number
}

/** 画布与分镜共用。只有固定选择需要在模型离开候选清单后保留身份。 */
export function resolveUnavailableModelChip({
  selectedOption, vendorKey, modelKey, modelAuto, catalogLabel, candidateCount,
}: ModelSelection): UnavailableModelChip | undefined {
  if (selectedOption || !modelKey || modelAuto === true) return undefined
  const retired = retiredModelFor(vendorKey, modelKey)
  if (retired) return { label: retired.label || catalogLabel || modelKey, retired: true }
  // 目录认得（没接供应商 / 没启用的内置行）：任何时候都显示目录里的名字；认不得且清单是空的才退回 id。
  if (catalogLabel) return { label: catalogLabel, retired: false }
  // 记着供应商、目录里却没有这一行（删掉了）：仍显示它，不能看起来像没选过。
  if (vendorKey || candidateCount === 0) return { label: modelKey, retired: false }
  return undefined
}

/**
 * 已存模型胶囊的全部输入只有身份：显示名由目录行给出（被动订阅，不另起目录读取）。
 * 下架表里的原名是静态事实，随时可出；其余要等目录载入，不闪 id。
 */
export function useSavedModelChip(input: Omit<ModelSelection, 'catalogLabel'>): UnavailableModelChip | undefined {
  const catalog = useSyncExternalStore(subscribeCatalogStore, getCatalogStoreState, getCatalogStoreState)
  const modelKey = input.modelKey?.trim() || ''
  if (!modelKey) return undefined
  const chip = resolveUnavailableModelChip({ ...input, catalogLabel: peekCatalogRowLabel(input.vendorKey, modelKey) })
  return chip && !chip.retired && catalog.status !== 'ready' ? undefined : chip
}
