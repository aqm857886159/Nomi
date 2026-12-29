import type { TFunction } from 'i18next'

import { resolveAutoGenerationModel, type ResolvedAutoGenerationModel } from '../../../config/autoGenerationModel'
import type { ModelOption } from '../../../config/models'
import type { GenerationDefaultMediaKind } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getStarterVideoResolution, type GenerationModelDefaultMap } from '../model/generationModelDefaults'
import { isModelRecentlyAiling } from '../runner/modelHealthMemory'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { applyPickedNodeModel } from './buildNodeModelChangePatch'
import { deriveGenerationDefaultMediaKind } from './defaultNodeModelSelection'
import type { useNodeWriteAccess } from './nodeWriteAccess'

type NodeWriteAccess = ReturnType<typeof useNodeWriteAccess>

export type LeadingAutoModelOption = {
  label: string
  description: string
  dividerAfter: true
  boardAnchor: 'node.picker-auto-option'
  neverTruncate: true
}

export function computeNodeAutoModel(
  mediaKind: GenerationDefaultMediaKind | null,
  modelOptions: readonly ModelOption[],
  orderedVendorKeys: readonly string[],
  parameters: Record<string, unknown>,
): ResolvedAutoGenerationModel | null {
  if (!mediaKind) return null
  return resolveAutoGenerationModel({
    mediaKind,
    options: modelOptions,
    orderedVendorKeys,
    isAiling: isModelRecentlyAiling,
    starter: getStarterVideoResolution(),
    parameters,
  })
}

export function buildLeadingAutoModelOption(
  mediaKind: GenerationDefaultMediaKind | null,
  autoModelResolved: ResolvedAutoGenerationModel | null,
  savedDefaults: GenerationModelDefaultMap,
  t: TFunction,
): LeadingAutoModelOption | undefined {
  if (!mediaKind || !autoModelResolved) return undefined
  return {
    label: t('generationCommon.parameters.autoWithModel', { model: autoModelResolved.displayName }),
    description: savedDefaults[mediaKind]
      ? t('generationCommon.parameters.autoStrongest')
      : t('generationCommon.parameters.autoFollowsDefaultStrongest'),
    dividerAfter: true,
    boardAnchor: 'node.picker-auto-option',
    neverTruncate: true,
  }
}

/**
 * 画布节点生成框左下「自动 · 实际模型名」胶囊状态与切换写入（AutoModel node.model-chip-auto / node.picker-auto-option）。
 * 底层直接调唯一真源 `resolveAutoGenerationModel`，与 `useNodeModelAutoSelect` 完全同源。
 */
export function resolveNodeAutoModelPicker({
  node,
  meta,
  modelOptions,
  isImageLike,
  isVideoLike,
  autoModelResolved,
  orderedVendorKeys,
  latestNode,
  updateNode,
}: {
  node: GenerationCanvasNode
  meta: Record<string, unknown>
  modelOptions: readonly ModelOption[]
  isImageLike: boolean
  isVideoLike: boolean
  autoModelResolved: ResolvedAutoGenerationModel | null
  orderedVendorKeys: readonly string[]
  latestNode: NodeWriteAccess['latestNode']
  updateNode: NodeWriteAccess['updateNode']
}): {
  isAutoModel: boolean
  handleModelChange: (value: string, vendor?: string) => void
} {
  const mediaKind = deriveGenerationDefaultMediaKind({ isImageLike, isVideoLike })

  const handleModelChange = (value: string, vendor?: string): void => {
    const { nodes, edges } = useGenerationCanvasStore.getState()
    const currentNode = latestNode(node.id) || node
    if (!value) {
      const target = autoModelResolved ?? computeNodeAutoModel(mediaKind, modelOptions, orderedVendorKeys, currentNode.meta ?? {})
      if (target) {
        applyPickedNodeModel(
          {
            node: currentNode,
            nodes,
            edges,
            modelOptions,
            value: target.option.value,
            vendor: target.vendorKey,
            modelAuto: true,
            starter: target.starter,
          },
          updateNode,
        )
        return
      }
    }
    applyPickedNodeModel({ node: currentNode, nodes, edges, modelOptions, value, vendor, modelAuto: false }, updateNode)
  }

  const isAutoModel = Boolean(mediaKind && meta.modelAuto === true && autoModelResolved)

  return { isAutoModel, handleModelChange }
}
