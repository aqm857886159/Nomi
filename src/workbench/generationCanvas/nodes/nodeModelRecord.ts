// 卡上记着的、模型目录里的事实（型号、供应商、自接模型的能力说明、参考图槽声明）只在这里拼。
// 落卡和画布补写（useNodeModelAutoSelect）问同一个函数：各拼一份时，卡一露面就多出几项，被当成「看过价以后改了」。
// 这里不替他选任何东西：档位、清晰度这些没人选过的值空着。
import type { ModelOption } from '../../../config/models'
import { peekCatalogModelOptions, peekCatalogVendors, preloadModelOptions } from '../../../config/modelCatalogCache'
import { findModelOptionByIdentifier } from '../../../config/modelOptionResolvers'
import { resolveUniqueComfyWorkflowSuccessor } from '../../../../electron/shared/vendorLineage'
import {
  parseCustomCapabilityContract,
  replaceCustomCapabilityContractMeta,
  variantRecordedInMeta,
} from '../../../../electron/shared/modelArchetypes'
import { replacePlannedModel } from '../../../../electron/shared/canvas/plannedNodeMeta'
import { projectParameterReferenceSlots } from '../model/parameterReferenceSlots'
import {
  buildModelControls,
  controlStoredKeys,
  type DynamicModelControl,
  dropdownFallbackChange,
  isAspectRatioControl,
  isParameterControl,
  nodeSelectedModelAddress,
  readMeta,
} from './controls/parameterControlModel'
import { isImageLikeGenerationNodeKind, isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { ASPECT_EXPLICIT_META_KEY } from '../../../../electron/shared/canvas/aspectExplicit'
import { ASPECT_RATIO_ALIAS_KEY } from '../../../../electron/shared/canvas/videoAspectSeed'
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
  const sameOrComfySuccessor = !currentVendor || currentVendor === optionVendor || Boolean(
    optionVendor && resolveUniqueComfyWorkflowSuccessor({
      vendors: peekCatalogVendors(),
      sourceVendorKey: currentVendor,
      modelIdentifiers: [read('modelKey'), read('modelAlias'), option.modelKey || option.value, option.modelAlias || ''].filter(Boolean),
      activeCandidates: [{
        vendorKey: optionVendor,
        modelIdentifiers: [option.value, option.modelKey || option.value, option.modelAlias || ''].filter(Boolean),
      }],
    }),
  )
  if (!optionVendor || !sameOrComfySuccessor) return null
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
 * 换模型以后卡上该记的整份，调用方整份换掉（只添不删，旧模型的能力说明、参考图槽和槽里的图就留在卡上）。
 * 换了型号时旧模型名下的东西先拿掉：型号、能力说明、参考图槽声明和槽里的图、它的参数；
 * 提示词、连线和他点过的画幅照旧。只换方式 / 档位的不拿。
 */
export function switchNodeModelRecord(
  meta: Record<string, unknown>,
  planned: Record<string, unknown>,
  kind: GenerationCanvasNode['kind'],
): Record<string, unknown> {
  const from = nodeSelectedModelAddress(meta)
  const to = nodeSelectedModelAddress(planned)
  let next = { ...meta }
  const changed = from.modelKey !== to.modelKey || Boolean(to.vendorKey && from.vendorKey !== to.vendorKey)
  if (changed) {
    for (const key of staleParameterKeys(meta, planned, kind)) if (!(key in planned)) delete next[key]
    // 旧方式留下的空参考列表什么也没说；装着图的是他放的，留着。
    for (const [key, value] of Object.entries(next)) if (Array.isArray(value) && !value.length) delete next[key]
    replacePlannedModel(next, {})
    next = projectParameterReferenceSlots(replaceCustomCapabilityContractMeta(next, undefined), undefined)
  }
  replacePlannedModel(next, planned)
  const record = completeNodeModelRecord(next, kind)
  // 写回方案时手上没有模型清单，名字会落成型号；换了型号就用目录里的名字，和直接落一张一样。
  const label = changed ? catalogOptionOf(record, kind)?.label : undefined
  return label ? { ...record, modelLabel: label } : record
}

function catalogOptionOf(meta: Record<string, unknown>, kind: GenerationCanvasNode['kind']): ModelOption | undefined {
  const { modelKey, vendorKey } = nodeSelectedModelAddress(meta)
  const options = peekCatalogModelOptions(isVideoLikeGenerationNodeKind(kind) ? 'video' : 'image', 'any-published') ?? []
  return (modelKey && findModelOptionByIdentifier(options, modelKey, vendorKey)) || undefined
}

/**
 * 换型号时卡上不该接着用的参数键：旧模型名下的，和新模型会读的（旧模型下架、清单里查不到时，
 * 只靠前者会把旧种子一类的值发给新模型）。各方式的都算，藏起来的也在。
 * 他点过的画幅不算；新记录自己带着点过的画幅时，旧的画幅键一并让位。
 */
function staleParameterKeys(meta: Record<string, unknown>, planned: Record<string, unknown>, kind: GenerationCanvasNode['kind']): string[] {
  const controls = [...declaredControls(meta, kind), ...declaredControls(planned, kind)]
  const keepAspect = meta[ASPECT_EXPLICIT_META_KEY] === true && planned[ASPECT_EXPLICIT_META_KEY] !== true
  return keepAspect
    ? controls.filter((control) => !isAspectRatioControl(control)).flatMap(controlStoredKeys)
    : [...controls.flatMap(controlStoredKeys), ASPECT_RATIO_ALIAS_KEY]
}

function declaredControls(meta: Record<string, unknown>, kind: GenerationCanvasNode['kind']): DynamicModelControl[] {
  const isVideoLike = isVideoLikeGenerationNodeKind(kind)
  const option = catalogOptionOf(meta, kind)
  if (!option) return []
  const archetype = resolveArchetypeForOption(option, variantRecordedInMeta(meta, nodeSelectedModelAddress(meta).modelKey))
  return [
    ...buildModelControls(option.meta, !isVideoLike, isVideoLike),
    ...(archetype?.modes.flatMap((mode) => mode.params.map((control) => ({ ...control, binding: 'parameter' as const }))) ?? []),
  ]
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
