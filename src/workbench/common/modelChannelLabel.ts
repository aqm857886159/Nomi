// 模型行和供应商的显示真源；目录 DTO 和 ModelOption 都带原始身份，翻译只用于显示。
import i18n from '../../i18n'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'
import { providerConnectionSuffixes, type DedupedModel, type ModelProviderRef } from '../../config/modelIdentity'

type ModelLabelSource = {
  label?: string
  labelZh?: string
  modelKey?: string
  value?: string
  vendor?: string
  vendorKey?: string
  vendorName?: string
}

type VendorPresentation = 'catalog' | 'compact'

const compactVendorNames: Record<string, string> = {
  volcengine: '火山方舟',
  'volcengine-speech': '火山语音',
  modelscope: '魔搭',
  apimart: 'APIMart',
  kie: 'Kie',
  newapi: 'new-api',
  runninghub: 'RunningHub',
  agnes: 'Agnes',
  replicate: 'Replicate',
  dreamina: '即梦',
  'comfyui-local': '本地 ComfyUI',
}

const vendorKeyOf = (model: ModelLabelSource) => model.vendorKey ?? model.vendor ?? ''
const modelKeyOf = (model: ModelLabelSource) => model.modelKey || model.value || ''

export function modelDisplayName(model: ModelLabelSource): string {
  return translateModelDisplayText(model.label?.trim() || model.labelZh?.trim() || modelKeyOf(model))
}

/** 目录全名与短 chip 共用渠道身份；短 chip 允许已有连接名替换品牌名（#831）。 */
export function modelVendorDisplayName(
  model: ModelLabelSource,
  presentation: VendorPresentation = 'catalog',
  vendorName?: string,
): string {
  const key = vendorKeyOf(model)
  const catalogName = vendorName?.trim() || model.vendorName?.trim() || key
  const compactName = Object.prototype.hasOwnProperty.call(compactVendorNames, key.toLowerCase()) ? compactVendorNames[key.toLowerCase()] : undefined
  const name = presentation === 'compact'
    ? compactName || catalogName || '默认'
    : catalogName
  return translateModelDisplayText(name)
}

export function modelProviderLabel(provider?: ModelProviderRef | null, connectionSuffix?: string): string {
  if (!provider) return modelVendorDisplayName({}, 'compact')
  const base = modelVendorDisplayName({ ...provider.option, vendor: provider.vendor }, 'compact')
  return (connectionSuffix && translateModelDisplayText(connectionSuffix)) || base
}

function joinModelChannel(model: string, vendor: string): string {
  return [model, vendor].filter(Boolean).join(' · ')
}

/** 执行确认独立一行必须交代实际渠道。 */
export function modelChannelLabel(model: ModelLabelSource, vendorName?: string): string {
  return joinModelChannel(modelDisplayName(model), modelVendorDisplayName(model, 'catalog', vendorName))
}

/** 无目录的专用确认卡只有原始双段身份，保留原样及原顺序，确保可追溯。 */
export function modelIdentityLine(vendor?: string, modelKey?: string): string {
  return joinModelChannel(vendor || '', modelKey || '') || i18n.t('runtime.capability.defaultModel')
}

/** 节点确认卡保留原有双段格式（含档位的菜单名、紧凑供应商名）。 */
export function modelWithProviderLabel(model: string, provider: string): string {
  return i18n.t('generationCommon.spend.madeWithProvider', { model, provider })
}

type LabelAddress = Readonly<{ label: string; vendor: string; model: string }>

/** 对最终显示文字建一次冲突表，只有同名且身份不同的行增补身份。 */
function disambiguator(peers: readonly LabelAddress[], compactProvider = false) {
  const groups = new Map<string, { identities: Set<string>; vendors: Set<string>; models: Set<string> }>()
  for (const peer of peers) {
    const group = groups.get(peer.label) ?? { identities: new Set(), vendors: new Set(), models: new Set() }
    group.identities.add(JSON.stringify([peer.vendor, peer.model]))
    group.vendors.add(peer.vendor)
    group.models.add(peer.model)
    groups.set(peer.label, group)
  }
  // 长连接 key 往往有同一段机器生成的前缀。chip 宽度有限，先放真正能区分的那一段。
  const sharedPrefixes = new Map<string, string>()
  if (compactProvider) {
    for (const [label, group] of groups) {
      if (group.vendors.size < 2) continue
      let prefix = group.vendors.values().next().value || ''
      for (const vendor of group.vendors) {
        let length = 0
        while (length < prefix.length && prefix[length] === vendor[length]) length++
        prefix = prefix.slice(0, length)
      }
      sharedPrefixes.set(label, prefix)
    }
  }
  return (peer: LabelAddress): string => {
    const group = groups.get(peer.label)
    if (!group || group.identities.size < 2) return peer.label
    if (compactProvider) {
      const prefix = sharedPrefixes.get(peer.label) || ''
      const short = peer.vendor.length > 10 ? peer.vendor.slice(prefix.length) || peer.vendor : peer.vendor
      return short === peer.vendor
        ? `${short} (${peer.label})`
        : `${short} · ${peer.label} (${peer.vendor})`
    }
    const suffix = group.vendors.size === group.identities.size
      ? peer.vendor
      : group.models.size === group.identities.size
        ? peer.model
        : [peer.vendor, peer.model].filter(Boolean).join(' / ')
    return suffix ? `${peer.label} (${suffix})` : peer.label
  }
}

/** 同一组供应商 chip、下拉和节点确认卡都能区分同名的独立连接。 */
export function modelProviderLabeler(providers: readonly ModelProviderRef[], useConnectionNames = false) {
  const connectionSuffixes = useConnectionNames ? providerConnectionSuffixes(providers) : undefined
  const addressOf = (provider: ModelProviderRef): LabelAddress => ({
    label: modelProviderLabel(provider, provider.vendor ? connectionSuffixes?.get(provider.vendor) : undefined),
    vendor: provider.vendor || provider.option.value,
    model: '',
  })
  const distinguish = disambiguator(providers.map(addressOf), true)
  return (provider: ModelProviderRef) => distinguish(addressOf(provider))
}

/** 平铺和独立模型行先用人可读渠道区分；仍重名时只补必要的稳定身份。 */
export function modelMenuLabeler(
  peers: readonly ModelLabelSource[],
  groupedByModelKey = false,
  vendorNameOf?: (vendorKey: string) => string | undefined,
  presentation: VendorPresentation = 'catalog',
) {
  const vendors = new Map<string, Set<string>>()
  const keys = (model: ModelLabelSource) => {
    const names = [modelDisplayName(model)]
    if (groupedByModelKey && model.modelKey) names.push('\u0000' + model.modelKey)
    return names
  }
  for (const peer of peers) {
    for (const key of keys(peer)) {
      const seen = vendors.get(key) ?? new Set<string>()
      seen.add(vendorKeyOf(peer))
      vendors.set(key, seen)
    }
  }
  const addressOf = (model: ModelLabelSource): LabelAddress => {
    const vendor = vendorKeyOf(model)
    const ambiguous = keys(model).some(key => {
      const seen = vendors.get(key)
      return seen && (seen.size > 1 || !seen.has(vendor))
    })
    const name = modelDisplayName(model)
    return {
      label: ambiguous && vendor ? joinModelChannel(name, modelVendorDisplayName(model, presentation, vendorNameOf?.(vendor))) : name,
      vendor,
      model: modelKeyOf(model),
    }
  }
  const distinguish = disambiguator(peers.map(addressOf))
  return (model: ModelLabelSource): string => distinguish(addressOf(model))
}

/** 模型组或档位行仅在有一个明确渠道时用渠道名消歧。 */
export function modelGroupLabelSource(
  model: DedupedModel,
  label = model.label,
  variantProvider?: ModelProviderRef,
  fallbackKey = model.canonicalId,
): ModelLabelSource {
  const provider = variantProvider ?? (model.providers.length === 1 ? model.providers[0] : undefined)
  return {
    ...provider?.option,
    vendor: provider?.vendor,
    label,
    modelKey: provider?.modelKey || fallbackKey,
  }
}

/** 不展开档位的模型组名，用于模型整理和已选模型。 */
export function modelGroupLabeler(models: readonly DedupedModel[]) {
  const label = modelMenuLabeler(models.map(model => modelGroupLabelSource(model)), false, undefined, 'compact')
  return (model: DedupedModel) => label(modelGroupLabelSource(model))
}
