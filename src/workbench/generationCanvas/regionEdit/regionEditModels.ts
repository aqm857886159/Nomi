// 「改一块」这一次用哪个模型、哪几个参数。菜单第二行和写字框都问这里，不各挑一遍。
import type { ModelOption } from '../../../config/models'
import type { ArchetypeRegionEdit } from '../../../../electron/shared/modelArchetypes/types'
import { everyBuiltInArchetype } from '../../../../electron/shared/modelArchetypes'
import { findModelOptionByIdentifier } from '../adapters/modelOptionsAdapter'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { buildNodeModelChangePatch } from '../nodes/buildNodeModelChangePatch'
import {
  isParameterControl, nodeSelectedModelAddress, parameterControlChangePatch, parameterControlRole, type DynamicModelControl,
} from '../nodes/controls/parameterControlModel'
import type { VendorMappingsReader } from '../nodes/controls/useChannelCreateBody'
import { resolveArchetypeForOption, resolveRenderedControls } from '../nodes/nodeModelArchetype'
import { regionEditModeOf, regionEditSizeBlock, regionEditSpecOf, type PixelSize } from './regionEdit'

export type RegionEditModel = Readonly<{ option: ModelOption; spec: ArchetypeRegionEdit }>
export type RegionEditPick = RegionEditModel & Readonly<{ meta: Record<string, unknown> }>
export type RegionEditChoice =
  /** `models` = 写字框里能换的那几个；`wholeOnly` = 卡上选着的那个只能整张改，所以这次换一个用。 */
  | Readonly<{ kind: 'pick'; pick: RegionEditPick; models: readonly RegionEditModel[]; wholeOnly: ModelOption | null }>
  /** 连着的模型里一个能改一块的都没有。 */
  | Readonly<{ kind: 'none' }>
  /** 有能改的，但都收不下这张图。 */
  | Readonly<{ kind: 'size'; block: 'too-large' | 'too-small' }>

const optionOf = (options: readonly ModelOption[], meta: Record<string, unknown> | null | undefined): ModelOption | null => {
  const { modelKey, vendorKey } = nodeSelectedModelAddress(meta ?? undefined)
  return findModelOptionByIdentifier(options, modelKey, vendorKey)
}

/** 写字框里露出的参数：只有清晰度和画质。比例跟着原图；成图和原图一样大的模型连清晰度也不用选。 */
export function regionEditControls({ option, spec, meta }: RegionEditPick): DynamicModelControl[] {
  const mode = regionEditModeOf(resolveArchetypeForOption(option, { variantId: undefined, modelId: option.modelKey }), option.vendor ?? null)
  return resolveRenderedControls(option, meta, true, false, { plannedModeId: mode?.id }).filter((control) =>
    parameterControlRole(control) === 'resolution' ? !spec.keepsSourceSize : control.key === 'quality')
}

const tierOf = (value: unknown): number => Number(/^([1-8])k$/i.exec(String(value))?.[1] ?? 0)

/** 清晰度按原图大小取：改完和旧版差不多大，对比着看才对得上；没有正好的取大一档。 */
function withSourceTier(pick: RegionEditPick, size: PixelSize | null): RegionEditPick {
  const control = regionEditControls(pick).find((item) => parameterControlRole(item) === 'resolution')
  if (!size || !control || !isParameterControl(control)) return pick
  const pixels = size.width * size.height
  const wanted = pixels <= 1_600_000 ? 1 : pixels <= 5_000_000 ? 2 : 4
  const tiers = control.options.filter((item) => tierOf(item.value)).sort((a, b) => tierOf(a.value) - tierOf(b.value))
  const tier = tiers.find((item) => tierOf(item.value) >= wanted) ?? tiers.at(-1)
  return tier ? { ...pick, meta: { ...pick.meta, ...parameterControlChangePatch(control, String(tier.value)) } } : pick
}

/** 换成这一个模型时的整套参数（卡上选着它就沿用卡上的画质）。 */
export function pickRegionEditModel(node: GenerationCanvasNode, model: RegionEditModel, options: readonly ModelOption[], size: PixelSize | null): RegionEditPick {
  const own = optionOf(options, node.meta)
  const same = own !== null && own.modelKey === model.option.modelKey && own.vendor === model.option.vendor
  const meta = same ? node.meta ?? {} : buildNodeModelChangePatch({
    node: { ...node, kind: 'image' }, nodes: [], edges: [], modelOptions: [...options], value: model.option.value, vendor: model.option.vendor,
  }).meta
  return withSourceTier({ ...model, meta }, size)
}

export function chooseRegionEdit(input: Readonly<{
  node: GenerationCanvasNode
  /** 他在写字框里动过模型或参数：用那一份。 */
  meta: Record<string, unknown> | null
  options: readonly ModelOption[]
  readMappings: VendorMappingsReader
  size: PixelSize | null
}>): RegionEditChoice {
  const { node, options, readMappings, size } = input
  const able = options.flatMap((option): RegionEditModel[] => {
    const spec = regionEditSpecOf(option, readMappings)
    return spec ? [{ option, spec }] : []
  })
  if (able.length === 0) return { kind: 'none' }
  const blocks = able.map(({ spec }) => (size ? regionEditSizeBlock(spec, size) : null))
  const models = able.filter((_, index) => blocks[index] === null)
  if (models.length === 0) return { kind: 'size', block: blocks[0]! }

  const find = (meta: Record<string, unknown> | null | undefined): RegionEditModel | undefined => {
    const option = optionOf(options, meta)
    return option ? models.find((model) => model.option.modelKey === option.modelKey && model.option.vendor === option.vendor) : undefined
  }
  const drafted = find(input.meta)
  const own = optionOf(options, node.meta)
  const wholeOnly = own && !able.some((model) => model.option.modelKey === own.modelKey && model.option.vendor === own.vendor) ? own : null
  if (drafted) return { kind: 'pick', pick: { ...drafted, meta: input.meta! }, models, wholeOnly }
  // 卡上那个能改就用它；不能就先挑收标注线的（圈外动得最少），再按目录顺序。
  const model = find(node.meta) ?? models.find(({ spec }) => spec.key === 'markup_url') ?? models[0]
  return { kind: 'pick', pick: pickRegionEditModel(node, model, options, size), models, wholeOnly }
}

/** 一个都没连时点名去加的那一个：目录里收标注线的那一族。 */
export function regionEditModelToAdd(): string {
  const preferred = everyBuiltInArchetype().find((archetype) => archetype.regionEdit?.key === 'markup_url')
  return preferred?.label ?? ''
}
