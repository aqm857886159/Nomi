// 平铺模型行的文字真源；目录 DTO 和 ModelOption 都带原始身份，翻译只用于显示。
import { translateModelDisplayText } from '../../i18n/modelDisplayText'

type ModelLabelSource = {
  label?: string
  labelZh?: string
  modelKey?: string
  value?: string
  vendor?: string
  vendorKey?: string
  vendorName?: string
}

export function modelDisplayName(model: ModelLabelSource): string {
  return translateModelDisplayText(model.label?.trim() || model.labelZh?.trim() || model.modelKey || model.value || '')
}

const vendorKeyOf = (model: ModelLabelSource) => model.vendorKey ?? model.vendor

// 执行确认行必须交代实际渠道，独立显示时直接用这个函数。
export function modelChannelLabel(model: ModelLabelSource, vendorName?: string): string {
  const vendor = translateModelDisplayText(vendorName?.trim() || model.vendorName?.trim() || vendorKeyOf(model) || '')
  return [modelDisplayName(model), vendor].filter(Boolean).join(' · ')
}

/** 平铺列表只在跨渠道重名时加渠道。一次建表，语言切换时随整份菜单重算。 */
export function modelMenuLabeler(peers: readonly ModelLabelSource[], groupedByModelKey = false) {
  const vendors = new Map<string, Set<string | undefined>>()
  const keys = (model: ModelLabelSource) => {
    const names = [modelDisplayName(model)]
    if (groupedByModelKey && model.modelKey) names.push('\u0000' + model.modelKey)
    return names
  }
  for (const peer of peers) {
    for (const key of keys(peer)) {
      const seen = vendors.get(key) ?? new Set<string | undefined>()
      seen.add(vendorKeyOf(peer))
      vendors.set(key, seen)
    }
  }
  return (model: ModelLabelSource, vendorName?: string): string => {
    const ambiguous = keys(model).some(key => {
      const seen = vendors.get(key)
      return seen && (seen.size > 1 || !seen.has(vendorKeyOf(model)))
    })
    return ambiguous ? modelChannelLabel(model, vendorName) : modelDisplayName(model)
  }
}
