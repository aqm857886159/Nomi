import type { ModelOption } from './models'
import { pickImplicitVendorMatch } from '../../electron/shared/contracts/vendorPreference'
import { isComfyuiVendorKey } from '../../electron/shared/contracts/parameterReferenceContract'
import { resolveUniqueComfyWorkflowSuccessor, type VendorLineageEntry } from '../../electron/shared/vendorLineage'
import { peekCatalogVendors } from './modelCatalogCache'

function normalizeModelId(value: string): string {
  if (!value) return ''
  return value.startsWith('models/') ? value.slice(7) : value
}



function trimModelIdentifier(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

function trimVendorIdentifier(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

const frozenOptionIndex = new WeakMap<readonly ModelOption[], Map<string, ModelOption[]>>()

function optionMatchesIdentifier(option: ModelOption, identifier: string, normalizedIdentifier: string): boolean {
  for (const raw of [option.value, option.modelKey, option.modelAlias]) {
    const trimmed = trimModelIdentifier(raw)
    if (identifier === trimmed || normalizedIdentifier === normalizeModelId(trimmed)) return true
  }
  return false
}

function findOptionMatchesByIdentifier(
  options: readonly ModelOption[],
  identifier: string,
  normalizedIdentifier: string,
): ModelOption[] {
  if (!normalizedIdentifier || !Object.isFrozen(options)) {
    return options.filter((option) => optionMatchesIdentifier(option, identifier, normalizedIdentifier))
  }
  let index = frozenOptionIndex.get(options)
  if (!index) {
    index = new Map<string, ModelOption[]>()
    for (const option of options) {
      const seen = new Set<string>()
      for (const raw of [option.value, option.modelKey, option.modelAlias]) {
        const key = normalizeModelId(trimModelIdentifier(raw))
        if (!key || seen.has(key)) continue
        seen.add(key)
        let bucket = index.get(key)
        if (!bucket) index.set(key, (bucket = []))
        bucket.push(option)
      }
    }
    frozenOptionIndex.set(options, index)
  }
  return index.get(normalizedIdentifier) ?? []
}

// modelKey 不是全目录唯一的：两个中转站可以各自提供同名模型（如都叫 gpt-image-2）。
// 身份匹配到多条时必须用 vendor 二次寻址，否则永远命中数组首条（=最新接入那家），
// 用户锁定的那家会被静默改写（2026-07-31 群反馈根因）。
export function findModelOptionByIdentifier(
  options: readonly ModelOption[],
  value: string | null | undefined,
  vendor?: string | null | undefined,
  orderedVendorKeys: readonly string[] = [],
  vendors?: readonly (VendorLineageEntry & { enabled?: boolean })[],
): ModelOption | null {
  const identifier = trimModelIdentifier(value)
  const normalizedIdentifier = normalizeModelId(identifier)
  if (!identifier) return null
  const matches = findOptionMatchesByIdentifier(options, identifier, normalizedIdentifier)
  if (matches.length === 0) return null
  const requestedVendor = trimVendorIdentifier(vendor)
  // 记了供应商只认那一家：发送侧对钉住的供应商只会停下、不换家，显示也不能换家；
  // 仅重存过的本地 ComfyUI 工作流在同一家仍连着、来历清楚且只有一个最终接替时跟着走。
  if (requestedVendor) {
    const exact = matches.find((option) => trimVendorIdentifier(option.vendor) === requestedVendor)
    if (exact) return exact
    if (isComfyuiVendorKey(requestedVendor)) {
      const successor = resolveUniqueComfyWorkflowSuccessor({
        vendors: vendors ?? peekCatalogVendors(),
        sourceVendorKey: requestedVendor,
        modelIdentifiers: [identifier, normalizedIdentifier],
        activeCandidates: matches.map((option) => ({
          vendorKey: trimVendorIdentifier(option.vendor),
          modelIdentifiers: [option.value, option.modelKey, option.modelAlias ?? ''].map(trimModelIdentifier).filter(Boolean),
          option,
        })),
      })
      return successor?.option ?? null
    }
    return null
  }
  // 没记供应商（旧数据）：不再是「数组首条 = 最新接入那家」，
  // 而是与执行侧同一把尺（pickImplicitVendorMatch：用户顺序 > 官方 > 内置中转 > 自接 > 目录序）。
  return pickImplicitVendorMatch(matches, (option) => option.vendor, orderedVendorKeys) ?? null
}
