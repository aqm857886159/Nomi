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
  const archetype = resolveArchetypeForOption(option, { variantId: archetypeChoiceInMeta(meta).variantId, modelId: option.modelKey })
  const name = modelOptionDisplayLabel(options, option, archetype ? currentArchetypeVariant(archetype, meta)?.id : undefined)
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
