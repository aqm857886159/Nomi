import type { ModelOption } from '../../../config/models'
import { findModelOptionByIdentifier } from '../../../config/modelOptionResolvers'
import { dedupeModelOptions, providerConnectionSuffixes } from '../../../config/modelIdentity'
import { preloadModelOptions } from '../../../config/useModelOptions'
import { archetypeChoiceInMeta } from '../../../../electron/shared/modelArchetypes'
import { parameterReferenceModelIdentity } from '../../../../electron/shared/contracts/parameterReferenceContract'
import i18n from '../../../i18n'
import { modelOptionDisplayLabel, modelProviderLabel } from '../../common/useDedupedModelSelect'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeCatalogKind, getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { composerHeadlineSummary } from '../nodes/composerHeadlineSummary'
import type { ComposerGraph } from '../nodes/composerGraphSnapshot'
import { currentArchetypeVariant } from '../nodes/controls/archetypeMeta'
import { resolveArchetypeForOption, resolveRenderedControls } from '../nodes/nodeModelArchetype'
import { savedModelName } from '../nodes/retiredModelChip'

/** 这一份拿什么做：模型一格，画幅 / 清晰度 / 时长一格（声音、文字、3D 没有后一格）。 */
export type MadeWith = Readonly<{ model: string; params: string }>

const pickedNames = new WeakMap<readonly ModelOption[], Map<string, string>>()

/**
 * 节点选好的模型叫什么：模型菜单里那一行的名字，连它停着的那一档（「Seedance 2.0 Mini」，标准那一档只写模型名）。
 * 目录里一行可以有几档，各档的价和画质都不一样，只写那一行的名字就说错了要发的是哪个。
 * 同一份选项、同一档只算一次（列表里几百个节点都问它）。
 */
export function pickedModelName(options: readonly ModelOption[], option: ModelOption, meta: Record<string, unknown>): string {
  const archetype = resolveArchetypeForOption(option, { variantId: archetypeChoiceInMeta(meta).variantId, modelId: option.modelKey })
  const variantId = archetype ? currentArchetypeVariant(archetype, meta)?.id : undefined
  const names = pickedNames.get(options) ?? new Map<string, string>()
  pickedNames.set(options, names)
  const key = [i18n.language, option.vendor, option.value, variantId].join('\n')
  const known = names.get(key)
  if (known !== undefined) return known
  const name = modelOptionDisplayLabel(options, option, variantId)
  names.set(key, name)
  return name
}

/**
 * 付费确认卡上写「拿什么做」的唯一造法。名字和参数都问创作者在节点上看到的那一份：模型问模型菜单里那一行（连档位，
 * 「Seedance 2.0 Mini」），参数和参数钮上那一句同一个造法（「9:16 · 480p · 5s」，没点过的写真会用的那一档）。
 * 同一个模型接了两家以上，名字后面写明这次走哪一家。目录里没有的写存下的名字或「原来的模型」，不写内部型号。
 * `graph` 是这个节点读参考的那张图（还没落到画布上的草稿传草稿图）：方式跟着参考走，有的方式没有画幅这一项。
 */
export async function nodeMadeWith(node: GenerationCanvasNode, graph: ComposerGraph): Promise<MadeWith | null> {
  const meta = node.meta ?? {}
  const { vendorKey, modelKey } = parameterReferenceModelIdentity(meta)
  if (!modelKey) return null
  const kind = getGenerationNodeExecutionKind(node.kind)
  const options = await preloadModelOptions(getGenerationNodeCatalogKind(node.kind), 'any-published').catch(() => [])
  const option = findModelOptionByIdentifier(options, modelKey, vendorKey)
  if (!option) return { model: savedModelName(vendorKey, modelKey), params: '' }
  const name = pickedModelName(options, option, meta)
  const providers = dedupeModelOptions(options).find((model) => model.providers.some((provider) => provider.option === option))?.providers ?? []
  const provider = providers.length > 1 ? providers.find((candidate) => candidate.option === option) : undefined
  const isImageLike = kind === 'image'
  const isVideoLike = kind === 'video'
  return {
    model: provider
      ? i18n.t('generationCommon.spend.madeWithProvider', { model: name, provider: modelProviderLabel(provider, provider.vendor ? providerConnectionSuffixes(providers).get(provider.vendor) : undefined) })
      : name,
    params: composerHeadlineSummary({
      isImageLike,
      isVideoLike,
      controls: resolveRenderedControls(option, meta, isImageLike, isVideoLike, { node, graph }),
      meta,
      formatSeconds: (value) => i18n.t('generationCommon.composerBarV1.seconds', { value }),
      autoLabel: i18n.t('generationCommon.parameters.auto'),
      autoDurationLabel: i18n.t('generationCommon.composerBarV1.autoSeconds'),
    }) ?? '',
  }
}

/** 勾选清单里一行写的那一句。 */
export const madeWithLine = (made: MadeWith | null): string => made ? [made.model, made.params].filter(Boolean).join(' · ') : ''

/** 没有清单的卡：这一批按「拿什么做」归成几行，一样的只写一行、后面写几个。 */
export function madeWithDetails(all: readonly (MadeWith | null)[]): { label: string; value: string }[] {
  const groups = new Map<string, { made: MadeWith; count: number }>()
  for (const made of all) {
    if (!made) continue
    const key = madeWithLine(made)
    const group = groups.get(key)
    if (group) group.count += 1
    else groups.set(key, { made, count: 1 })
  }
  return [...groups.values()].map(({ made, count }) => ({ label: made.model, value: [made.params, count > 1 ? `× ${count}` : ''].filter(Boolean).join(' ') }))
}
