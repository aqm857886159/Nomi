// 卡上记着的、模型目录里的事实（型号、供应商、自接模型的能力说明、参考图槽声明）只在这里拼。
// 落卡和画布补写（useNodeModelAutoSelect）问同一个函数：各拼一份时，卡一露面就多出几项，被当成「看过价以后改了」。
// 这里不替他选任何东西：档位、清晰度这些没人选过的值空着。
import type { ModelOption } from '../../../config/models'
import { peekCatalogModelOptions, preloadModelOptions } from '../../../config/modelCatalogCache'
import { findModelOptionByIdentifier } from '../../../config/modelOptionResolvers'
import {
  parseCustomCapabilityContract,
  replaceCustomCapabilityContractMeta,
  variantRecordedInMeta,
} from '../../../../electron/shared/modelArchetypes'
import { projectParameterReferenceSlots } from '../model/parameterReferenceSlots'
import { dropdownFallbackChange, isParameterControl, nodeSelectedModelAddress, readMeta } from './controls/parameterControlModel'
import { isImageLikeGenerationNodeKind, isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { ensureArchetypeNodeMeta } from './controls/archetypeMeta'
import { resolveArchetypeForOption, resolveRenderedControls } from './nodeModelArchetype'

/** 按目录里选中的这一行写回记录；目录事实没变（同一家、能力说明和槽声明都一样）→ null，什么都不写。 */
export function bindModelOptionToNodeMeta(
  meta: Record<string, unknown>,
  option: ModelOption,
  isVideoLike: boolean,
): Record<string, unknown> | null {
  const read = (key: string) => readMeta(meta, key)
  const optionVendor = typeof option.vendor === 'string' ? option.vendor.trim() : ''
  const currentVendor = read('modelVendor') || read('vendor') || read(isVideoLike ? 'videoModelVendor' : 'imageModelVendor')
  if (!optionVendor || (currentVendor && currentVendor !== optionVendor)) return null
  const contractChanged = JSON.stringify(parseCustomCapabilityContract(meta))
    !== JSON.stringify(parseCustomCapabilityContract(option.meta))
  const next = projectParameterReferenceSlots({
    ...replaceCustomCapabilityContractMeta(meta, option.meta),
    modelKey: option.modelKey || option.value,
    modelAlias: option.modelAlias || option.value,
    modelVendor: optionVendor,
    vendor: optionVendor,
    modelLabel: option.label,
    ...(isVideoLike
      ? { videoModel: option.value, videoModelVendor: optionVendor }
      : { imageModel: option.value, imageModelVendor: optionVendor }),
  }, option.meta)
  const declarationsChanged = JSON.stringify(meta.parameterReferenceSlots) !== JSON.stringify(next.parameterReferenceSlots)
  return currentVendor === optionVendor && !contractChanged && !declarationsChanged ? null : next
}

/** 落卡前把目录读进来：下面那个函数是同步的。读不到不拦落卡，缺的目录事实由卡露面时的补写补。 */
export async function preloadNodeModelRecords(): Promise<void> {
  await Promise.allSettled((['image', 'video'] as const).map((kind) => preloadModelOptions(kind, 'any-published')))
}

/** 刚放上画布 / 换了模型的那一份 meta，一次写全。目录里认不出这个模型 → 原样。 */
export function completeNodeModelRecord(meta: Record<string, unknown>, kind: GenerationCanvasNode['kind']): Record<string, unknown> {
  const { modelKey, vendorKey } = nodeSelectedModelAddress(meta)
  const isVideoLike = isVideoLikeGenerationNodeKind(kind)
  if (!modelKey || !(isVideoLike || isImageLikeGenerationNodeKind(kind))) return meta
  const options = peekCatalogModelOptions(isVideoLike ? 'video' : 'image', 'any-published') ?? []
  const option = findModelOptionByIdentifier(options, modelKey, vendorKey)
  if (!option) return meta
  const bound = bindModelOptionToNodeMeta(meta, option, isVideoLike) ?? meta
  const archetype = resolveArchetypeForOption(option, variantRecordedInMeta(bound, bound.modelKey))
  return (archetype ? ensureArchetypeNodeMeta(bound, archetype) : null) ?? bound
}

/**
 * 摘要里印的清晰度 = 真发出去的那个。老卡可能存着这一档出不了的值（1080p 配默认的快速档），
 * 发送时按控件规则换掉；这里问同一条规则，只读，不改存的值。没存过的不替他填。
 */
export function sentResolutionOfNode(node: GenerationCanvasNode | undefined): string | null {
  const meta = node?.meta
  const stored = typeof meta?.resolution === 'string' ? meta.resolution : null
  if (!node || !meta || !stored) return stored
  const isVideoLike = isVideoLikeGenerationNodeKind(node.kind)
  const { modelKey, vendorKey } = nodeSelectedModelAddress(meta)
  const options = peekCatalogModelOptions(isVideoLike ? 'video' : 'image', 'any-published') ?? []
  const option = findModelOptionByIdentifier(options, modelKey, vendorKey) ?? null
  const control = resolveRenderedControls(option, meta, isImageLikeGenerationNodeKind(node.kind), isVideoLike)
    .filter(isParameterControl)
    .find((item) => item.key === 'resolution')
  const fallback = control && dropdownFallbackChange(control, meta)
  return fallback ? String(fallback.to) : stored
}
