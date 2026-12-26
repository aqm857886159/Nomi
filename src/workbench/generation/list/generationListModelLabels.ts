// 卡 / 大详情上「选了哪个模型」的显示名：和生成框同一个判据，不各读各的。
import React from 'react'
import i18n from '../../../i18n'
import { useModelOptionsState } from '../../../config/useModelOptions'
import { findModelOptionByIdentifier, requiredModeForGenerationNode, useGenerationModelOptionsState } from '../../generationCanvas/adapters/modelOptionsAdapter'
import { nodeSelectedModelAddress } from '../../generationCanvas/nodes/controls/parameterControlModel'
import { modelOptionDisplayLabel } from '../../common/useDedupedModelSelect'
import { resolveArchetypeForOption } from '../../generationCanvas/nodes/nodeModelArchetype'
import { currentArchetypeVariant } from '../../generationCanvas/nodes/controls/archetypeMeta'
import { variantRecordedInMeta } from '../../../../electron/shared/modelArchetypes'
import type { ModelOption } from '../../../config/models'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'

function storedModelName(node: GenerationCanvasNode | undefined): string {
  const meta = node?.meta || {}
  return (typeof meta.modelLabel === 'string' && meta.modelLabel.trim()) || nodeSelectedModelAddress(meta).modelKey || ''
}

/** 选好的模型连档位一起的名字（「Seedance 2.0 Mini」），就是模型框里那一行：不同档价钱不同，只写模型名等于没说清要发哪一档。 */
export function chosenModelLabel(options: readonly ModelOption[], option: ModelOption, meta: Record<string, unknown> | undefined, name = modelOptionDisplayLabel): string {
  const archetype = resolveArchetypeForOption(option, variantRecordedInMeta(meta, option.modelKey))
  return name(options, option, archetype ? currentArchetypeVariant(archetype, meta)?.id : undefined)
}

/**
 * 节点上选好的模型 → 显示名（列表、指向元素、Agent 付费卡都读它；价读价目主人，见 `useNodesPricePreview`）。
 * 和生成框同一个判据（modelOptionsAdapter.findModelOptionByIdentifier + 节点的模型地址）；目录里那一行此刻不可用
 * （停用 / 删除 / 断开）时照旧显示节点存着的名字——和生成框里那枚置灰的已选胶囊说的是同一件事。
 */
export function useModelLabels(): (node: GenerationCanvasNode | undefined) => string {
  const image = useModelOptionsState('image').options
  const video = useModelOptionsState('video').options
  const audio = useModelOptionsState('audio').options
  return React.useMemo(() => {
    // 几百张卡问的多半是同几个模型：同一份目录里同一档的名字只归组一次。
    const named = new Map<string, string>()
    const name: typeof modelOptionDisplayLabel = (options, option, variantId) => {
      const key = [i18n.language, option?.vendor, option?.value, variantId].join('\n')
      const label = named.get(key) ?? modelOptionDisplayLabel(options, option, variantId)
      named.set(key, label)
      return label
    }
    return (node) => {
      const address = nodeSelectedModelAddress(node?.meta || {})
      for (const options of address.modelKey ? [image, video, audio] : []) {
        const option = findModelOptionByIdentifier(options, address.modelKey, address.vendorKey)
        if (option) return chosenModelLabel(options, option, node?.meta, name)
      }
      return storedModelName(node)
    }
  }, [image, video, audio])
}

/** 大详情头上的模型名：读的就是生成框读的那份选项（同一个 hook、同一个 requiredMode）。 */
export function useNodeModelLabel(node: GenerationCanvasNode | undefined): string {
  const requiredMode = useGenerationCanvasStore((state) => (node ? requiredModeForGenerationNode(node, { nodes: state.nodes, edges: state.edges }) : undefined))
  const options = useGenerationModelOptionsState(node?.kind ?? 'image', requiredMode).options
  if (!node) return ''
  const address = nodeSelectedModelAddress(node.meta || {})
  const option = findModelOptionByIdentifier(options, address.modelKey, address.vendorKey)
  return option ? chosenModelLabel(options, option, node.meta) : storedModelName(node)
}
