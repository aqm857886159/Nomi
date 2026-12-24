import { retiredModelFor } from '../../../../electron/shared/modelRetirement'
import type { ModelOption } from '../../../config/models'
import type { NomiSelectOption } from '../../../design'
import { useSyncExternalStore } from 'react'
import i18n from '../../../i18n'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { getCatalogStoreState, peekCatalogRowLabel, subscribeCatalogStore } from '../../../config/modelCatalogCache'

export type UnavailableModelChip = { label: string; retired: boolean; icon?: NomiSelectOption['icon'] }

export type ModelSelection = {
  selectedOption: ModelOption | null | undefined
  vendorKey: string | null | undefined
  modelKey: string | null | undefined
  modelAuto?: boolean
  /** 目录行上的显示名（`peekCatalogRowLabel`，唯一来源）。调用方不传自己的名字。 */
  catalogLabel?: string | undefined
  /** 节点上存下的显示名（`storedModelName`）；目录里查不到这一行时用。 */
  storedName?: string | undefined
  candidateCount: number
}

/** 画布与分镜共用。只有固定选择需要在模型离开候选清单后保留身份。 */
export function resolveUnavailableModelChip({
  selectedOption, vendorKey, modelKey, modelAuto, catalogLabel, storedName, candidateCount,
}: ModelSelection): UnavailableModelChip | undefined {
  if (selectedOption || !modelKey || modelAuto === true) return undefined
  const retired = retiredModelFor(vendorKey, modelKey)
  if (retired) return { label: retired.label || catalogLabel || storedName || i18n.t('generationCommon.parameters.originalModel'), retired: true }
  // 目录认得（没接供应商 / 没启用的内置行）：任何时候都显示目录里的名字；认不得就用节点上存下的名字，不写原始 id。
  if (catalogLabel) return { label: catalogLabel, retired: false }
  // 记着供应商、目录里却没有这一行（删掉了）：仍显示它，不能看起来像没选过。
  if (vendorKey || candidateCount === 0) return { label: storedName || i18n.t('generationCommon.parameters.originalModel'), retired: false }
  return undefined
}

/** 节点上存下的这个模型的显示名。和 id 一样的不算名字（落节点时清单里查不到就只能写 id）。 */
export function storedModelName(
  nodes: ReadonlyArray<{ meta?: Record<string, unknown> }>,
  vendorKey: string | null | undefined,
  modelKey: string,
): string | undefined {
  for (const node of nodes) {
    const meta = node.meta
    if (!meta || meta.modelKey !== modelKey || (vendorKey && (meta.modelVendor || meta.vendor) !== vendorKey)) continue
    const label = typeof meta.modelLabel === 'string' ? meta.modelLabel.trim() : ''
    if (label && label !== modelKey && label !== meta.modelAlias) return label
  }
  return undefined
}

/** 一个没有选项行的模型给创作者看什么名字：目录行 → 节点上存下的 →「原来的模型」。任何界面都不退回原始 id。 */
export function savedModelName(vendorKey: string | null | undefined, modelKey: string): string {
  return peekCatalogRowLabel(vendorKey, modelKey)
    || storedModelName(useGenerationCanvasStore.getState().nodes, vendorKey, modelKey)
    || i18n.t('generationCommon.parameters.originalModel')
}

/**
 * 已存模型胶囊的全部输入只有身份：显示名由目录行给出（被动订阅，不另起目录读取）。
 * 下架表里的原名是静态事实，随时可出；其余要等目录载入，不闪 id。
 */
export function useSavedModelChip(input: Omit<ModelSelection, 'catalogLabel' | 'storedName'>): UnavailableModelChip | undefined {
  const catalog = useSyncExternalStore(subscribeCatalogStore, getCatalogStoreState, getCatalogStoreState)
  const modelKey = input.modelKey?.trim() || ''
  const storedName = useGenerationCanvasStore((state) => (modelKey ? storedModelName(state.nodes, input.vendorKey, modelKey) : undefined))
  if (!modelKey) return undefined
  const chip = resolveUnavailableModelChip({ ...input, storedName, catalogLabel: peekCatalogRowLabel(input.vendorKey, modelKey) })
  return chip && !chip.retired && catalog.status !== 'ready' ? undefined : chip
}
