// 卡 / 大详情上「选了哪个模型」的显示名：和生成框同一个判据，不各读各的。
import React from 'react'
import { useModelOptionsState } from '../../../config/useModelOptions'
import { findModelOptionByIdentifier, requiredModeForGenerationNode, useGenerationModelOptionsState } from '../../generationCanvas/adapters/modelOptionsAdapter'
import { nodeSelectedModelAddress } from '../../generationCanvas/nodes/controls/parameterControlModel'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { pickedModelName } from '../../generationCanvas/spend/nodeMadeWith'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { storedModelLabel } from '../../generationCanvas/nodes/storedModelName'

function fallbackModelLabel(node: GenerationCanvasNode | undefined): string {
  return storedModelLabel(node?.meta) || nodeSelectedModelAddress(node?.meta).modelKey || ''
}

/**
 * 节点上选好的模型叫什么（连它停着的那一档，见 `pickedModelName`）。和生成框同一个判据（`findModelOptionByIdentifier` + 节点的模型地址）：
 * 目录里认得这个模型才算「已选」；认不得（没接供应商 / 已下架）= null。Agent 付费卡直接用它，
 * 列表和指向元素用 `useModelLabels`，不各查各的（价不在这里：逐镜价读价目主人，见 `useSpendCardPrices`）。
 */
export function useCatalogModelName(): (node: GenerationCanvasNode | undefined) => string | null {
  const image = useModelOptionsState('image').options
  const video = useModelOptionsState('video').options
  const audio = useModelOptionsState('audio').options
  const text = useModelOptionsState('text').options
  const model3d = useModelOptionsState('model3d').options
  return React.useCallback((node) => {
    const meta = node?.meta || {}
    const address = nodeSelectedModelAddress(meta)
    if (!address.modelKey) return null
    for (const options of [image, video, audio, text, model3d]) {
      const option = findModelOptionByIdentifier(options, address.modelKey, address.vendorKey)
      if (option) return pickedModelName(options, option, meta)
    }
    return null
  }, [image, video, audio, text, model3d])
}

/**
 * 节点上选好的模型 → 显示名。目录里那一行此刻不可用（停用 / 删除 / 断开）时照旧显示节点存着的名字——
 * 和生成框里那枚置灰的已选胶囊说的是同一件事。
 */
export function useModelLabels(): (node: GenerationCanvasNode | undefined) => string {
  const nameOf = useCatalogModelName()
  return React.useCallback((node) => nameOf(node) || fallbackModelLabel(node), [nameOf])
}

/** 大详情头上的模型名：读的就是生成框读的那份选项（同一个 hook、同一个 requiredMode）。 */
export function useNodeModelLabel(node: GenerationCanvasNode | undefined): string {
  const requiredMode = useGenerationCanvasStore((state) => (node ? requiredModeForGenerationNode(node, { nodes: state.nodes, edges: state.edges }) : undefined))
  const options = useGenerationModelOptionsState(node?.kind ?? 'image', requiredMode).options
  if (!node) return ''
  const meta = node.meta || {}
  const address = nodeSelectedModelAddress(meta)
  const option = findModelOptionByIdentifier(options, address.modelKey, address.vendorKey)
  return (option && pickedModelName(options, option, meta)) || fallbackModelLabel(node)
}
