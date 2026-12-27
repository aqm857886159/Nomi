import type { DesktopExistingConnectionSummary } from '../../desktop/onboardingBridgeTypes'
import { ANTIGRAVITY_VENDOR_KEY } from '../../../electron/shared/antigravity'
import { isComfyuiVendorKey } from '../../workbench/generationCanvas/model/comfyuiVendor'
import type { ChipModel } from './ModelChipGroups'
import { CODEX_LOCAL_VENDOR_KEY } from './codexLocalProvider'
import type { OnboardingVendorMeta } from './useOnboardingDrawerCatalog'

export type OtherVendorGroup = {
  vendorKey: string
  name: string
  models: ChipModel[]
}

export function groupOtherVendorModels(
  models: readonly ChipModel[],
  vendorMeta: ReadonlyMap<string, OnboardingVendorMeta>,
  includeEmptyVendorKeys: readonly string[] = [],
): OtherVendorGroup[] {
  const groups: OtherVendorGroup[] = []
  const indexByVendor = new Map<string, number>()
  for (const model of models) {
    let index = indexByVendor.get(model.vendorKey)
    if (index === undefined) {
      index = groups.length
      indexByVendor.set(model.vendorKey, index)
      groups.push({
        vendorKey: model.vendorKey,
        name: vendorMeta.get(model.vendorKey)?.name || model.vendorKey,
        models: [],
      })
    }
    groups[index].models.push(model)
  }
  for (const vendorKey of includeEmptyVendorKeys) {
    if (indexByVendor.has(vendorKey)) continue
    indexByVendor.set(vendorKey, groups.length)
    groups.push({
      vendorKey,
      name: vendorMeta.get(vendorKey)?.name || vendorKey,
      models: [],
    })
  }
  return groups
}

export function buildExistingConnectionSummary(
  vendorKey: string | undefined,
  vendorName: string,
  models: readonly ChipModel[],
  vendorMeta: ReadonlyMap<string, OnboardingVendorMeta>,
): DesktopExistingConnectionSummary | undefined {
  if (!vendorKey) return undefined
  return {
    vendorKey,
    vendorName,
    baseUrl: vendorMeta.get(vendorKey)?.baseUrl ?? '',
    existingModels: models
      // 「这条连接上已经能用的模型」= 可用性主人说能用的那些（启用 + 有请求格式 + 有 key），不再看任务状态。
      .filter((model) => model.vendorKey === vendorKey && model.availability?.usable === true)
      .map((model) => ({ modelKey: model.modelKey, labelZh: model.labelZh, kind: model.kind })),
  }
}

export function canAddModelsToConnection(
  vendorKey: string,
  vendorMeta: ReadonlyMap<string, OnboardingVendorMeta>,
): boolean {
  const meta = vendorMeta.get(vendorKey)
  return Boolean(
    (meta?.hasApiKey || meta?.authType === 'none') &&
    !isComfyuiVendorKey(vendorKey) &&
    vendorKey !== CODEX_LOCAL_VENDOR_KEY &&
    vendorKey !== ANTIGRAVITY_VENDOR_KEY,
  )
}
