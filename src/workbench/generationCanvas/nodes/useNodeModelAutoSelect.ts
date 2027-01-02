// NodeParameterControls 的「模型自动选择」副作用集合。
// 2026-11-27 AutoModel 板（SG-1 / SG-2 / auto.name-is-what-runs）：
// - 新卡不再读「跟上次一样」记忆；设置未配固定模型时，走唯一真源 `resolveAutoGenerationModel` 并标记 `modelAuto: true`；
// - 处于 `modelAuto: true`（或继承自单能力默认模型 `modelFromDefault: true` 而当前模式不再支持该模型）的空闲节点，
//   当模式切换（如 Kie 文生图 ↔ 改图行切换）、供应商变化或连败状态变化时，同步到 `resolveAutoGenerationModel` 算出的模型，
//   确保左下胶囊「自动 · X」印出的名字与发送执行读取的 `node.meta` 完全同源。
import React from 'react'
import { useTranslation } from 'react-i18next'
import { resolveAutoGenerationModel, resolveSavedGenerationModel } from '../../../config/autoGenerationModel'
import { peekGenerationRecommendations, subscribeCatalogStore } from '../../../config/modelCatalogCache'
import type { ModelOption } from '../../../config/models'
import {
  archetypeChoiceInMeta,
  replaceCustomCapabilityContractMeta,
  resolveModelArchetype,
  variantRecordedInMeta,
} from '../../../../electron/shared/modelArchetypes'
import { needsLongClip } from '../../../../electron/shared/generationAutoPolicy'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { projectParameterReferenceSlots } from '../model/parameterReferenceSlots'
import { bindModelOptionToNodeMeta } from './nodeModelRecord'
import { nodeSelectedModelAddress, readMeta } from './controls/parameterControlModel'
import {
  carryHumanModePreference,
  ensureArchetypeNodeMeta,
  normalizeArchetypeVariantMeta,
  withStarterTier,
} from './controls/archetypeMeta'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { isSingleGenerationPreparing } from '../runner/nodeSubmitInFlight'
import type { CanvasMutationOptions } from '../store/canvasGuards'
import { whenCanvasWriteBoundarySettled } from '../events/canvasWriteBoundary'
import { useToastStore } from '../../../ui/toast'
import { classifyGenerationError } from '../../observability/classifyError'
import { resolveArchetypeForOption } from './nodeModelArchetype'
import {
  generationModelDefaultsLoaded,
  loadGenerationModelDefaults,
  subscribeGenerationModelDefaults,
} from '../model/generationModelDefaults'
import {
  canAssignAutomaticNodeModel,
  recommendationTaskForNode,
} from './defaultNodeModelSelection'
import { readCandidateNodeIdentity } from '../agent/candidateNodeMeta'
import { initialNodeModelMeta } from './initialNodeModelMeta'
import {
  candidateNoticeStillHolds,
  failedAttemptOf,
  failureDescribesCurrentSelection,
  failureNoticeStillHolds,
  nodeNoticeValidity,
  nodeRecoveryToastId,
  providerFailedValues,
  vendorLabelFor,
} from './nodeRecoveryNotice'

function canSyncAutomaticNodeModel(node: GenerationCanvasNode): boolean {
  return canAssignAutomaticNodeModel(node)
    && !isSingleGenerationPreparing(useGenerationCanvasStore.getState().projectId, node.id)
}

type UseNodeModelAutoSelectArgs = {
  node: GenerationCanvasNode
  modelOptions: readonly ModelOption[]
  selectedModelValue: string
  selectedModelOption: ModelOption | null
  archetype: ReturnType<typeof resolveArchetypeForOption>
  isGenerationNode: boolean
  isImageLike: boolean
  isVideoLike: boolean
  updateNode: (nodeId: string, patch: Partial<GenerationCanvasNode>, options?: CanvasMutationOptions) => void
}

export function useNodeModelAutoSelect({
  node,
  modelOptions,
  selectedModelValue,
  selectedModelOption,
  archetype,
  isGenerationNode,
  isImageLike,
  isVideoLike,
  updateNode,
}: UseNodeModelAutoSelectArgs): void {
  const { t } = useTranslation()
  const recommendations = React.useSyncExternalStore(subscribeCatalogStore, peekGenerationRecommendations, peekGenerationRecommendations)
  const deferredWrites = React.useRef(new Set<string>())
  const latestNodeRef = React.useRef(node)
  latestNodeRef.current = node
  const getLatestNode = React.useCallback((): GenerationCanvasNode => (
    useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === node.id) || latestNodeRef.current
  ), [node.id])
  const getLatestMeta = React.useCallback((): Record<string, unknown> => getLatestNode().meta || {}, [getLatestNode])
  const writeDerivedMeta = React.useCallback((nodeId: string, patch: Partial<GenerationCanvasNode>): void => {
    const options = { history: false } as const
    const expectedMeta = getLatestMeta()
    try {
      updateNode(nodeId, patch, options)
    } catch (error) {
      const name = typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : ''
      const message = typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : ''
      if (name !== 'AbortError' || message !== 'Canvas proposal receipt commit is in progress') throw error
      const key = `${nodeId}:${JSON.stringify(patch)}`
      if (deferredWrites.current.has(key)) return
      deferredWrites.current.add(key)
      void whenCanvasWriteBoundarySettled().then(() => {
        deferredWrites.current.delete(key)
        const current = useGenerationCanvasStore.getState().nodes.find(candidate => candidate.id === nodeId)
        if (!current || current.meta !== expectedMeta || !canSyncAutomaticNodeModel(current)) return
        try { updateNode(nodeId, patch, options) } catch { /* the node may have been removed during the commit */ }
      })
    }
  }, [getLatestMeta, updateNode])

  const defaultsReady = React.useSyncExternalStore(
    subscribeGenerationModelDefaults,
    generationModelDefaultsLoaded,
    generationModelDefaultsLoaded,
  )
  React.useEffect(() => {
    void loadGenerationModelDefaults()
  }, [])

  // 新装的人那张自动卡：时长跨过 15 秒要换模型（短的用便宜那个，长的它出不了），所以这一格变了也要重算。
  const longClip = isVideoLike && needsLongClip(node.meta ?? {})
  const taskAtRender = isGenerationNode ? recommendationTaskForNode(node, useGenerationCanvasStore.getState()) : null

  // ① 新卡初始化（及单能力默认模型切模式自动回退 + 自动态模型实时同源同步）
  React.useEffect(() => {
    if (!isGenerationNode) return
    const latestNode = getLatestNode()
    if (!canSyncAutomaticNodeModel(latestNode)) return
    const latestMeta = latestNode.meta || {}
    const isAutoMeta = latestMeta.modelAuto === true
    const isFromDefault = latestMeta.modelFromDefault === true

    const currentAddress = nodeSelectedModelAddress(latestMeta)
    const candidateIdentity = readCandidateNodeIdentity(latestMeta)
    if (currentAddress.modelKey) {
      if (candidateIdentity?.modelKey) return
      // Explicitly automatic cards can follow a new host recommendation. An inherited saved default may follow its task's fallback.
      if (!isAutoMeta && !(isFromDefault && !selectedModelOption)) return
      const taskKind = recommendationTaskForNode(latestNode, useGenerationCanvasStore.getState())
      if (!taskKind) return
      const preferred = isFromDefault ? resolveSavedGenerationModel({ taskKind, options: modelOptions, recommendations }) : undefined
      const autoResolved = preferred ? null : resolveAutoGenerationModel({ taskKind, options: modelOptions, parameters: latestMeta, recommendations })
      const nextOption = preferred ?? autoResolved?.option
      if (!nextOption?.value) return
      const nextVendor = nextOption.vendor || null
      const nextKey = nextOption.modelKey || nextOption.value
      const nextAutoFlag = !preferred
      const currentVendor = readMeta(latestMeta, 'modelVendor') || readMeta(latestMeta, 'vendor') || null
      const nextVariant = autoResolved?.starter?.variantId
      const variantFits = !nextVariant || archetypeChoiceInMeta(latestMeta).variantId === nextVariant
      if (currentAddress.modelKey === nextKey && currentVendor === nextVendor && Boolean(latestMeta.modelAuto) === nextAutoFlag && variantFits) {
        return
      }
      const nextArchetype = resolveArchetypeForOption(nextOption, { variantId: undefined, modelId: nextOption.modelKey })
      const modelMeta = replaceCustomCapabilityContractMeta(latestMeta, nextOption.meta)
      let syncedMeta = projectParameterReferenceSlots({
        ...modelMeta,
        modelKey: nextKey,
        modelAlias: nextOption.modelAlias || nextOption.value,
        modelVendor: nextVendor,
        vendor: nextVendor,
        modelLabel: nextOption.label,
        modelAuto: nextAutoFlag,
        modelFromDefault: isFromDefault,
        ...(isVideoLike
          ? { videoModel: nextOption.value, videoModelVendor: nextVendor }
          : { imageModel: nextOption.value, imageModelVendor: nextVendor }),
      }, nextOption.meta)
      if (nextArchetype) {
        syncedMeta = withStarterTier(
          ensureArchetypeNodeMeta(syncedMeta, nextArchetype, 'selection') ?? syncedMeta,
          nextArchetype,
          autoResolved?.starter,
        )
      }
      writeDerivedMeta(node.id, { meta: syncedMeta })
      return
    }

    if (candidateIdentity?.modelKey) {
      useToastStore.getState().push({
        id: nodeRecoveryToastId(node.id),
        occurrence: `candidate-unavailable:${candidateIdentity.modelVendor}:${candidateIdentity.modelKey}`,
        reason: 'candidate-model-unavailable',
        type: 'warning',
        ttl: false,
        message: t('generationCommon.node.candidateModelUnavailable', {
          model: candidateIdentity.modelKey,
          vendor: candidateIdentity.modelVendor || '—',
        }),
        validWhile: nodeNoticeValidity({ nodeId: node.id, holds: candidateNoticeStillHolds }),
      })
      return
    }
    if (!defaultsReady || latestMeta.modelAuto === false || currentAddress.vendorKey) return
    const defaultMeta = initialNodeModelMeta(latestNode, useGenerationCanvasStore.getState(), modelOptions, {
      isImageLike, isVideoLike, recommendations,
    })
    if (defaultMeta) writeDerivedMeta(node.id, { meta: defaultMeta })
  }, [defaultsReady, getLatestNode, isGenerationNode, isImageLike, isVideoLike, longClip, modelOptions, node.id, recommendations, selectedModelOption, selectedModelValue, t, taskAtRender, writeDerivedMeta])

  // ② 老项目的卡补目录事实。新落的卡落下时已经问过同一个函数（nodeModelRecord），这里什么都不写。
  React.useEffect(() => {
    if (!isGenerationNode || !selectedModelOption) return
    const latest = getLatestNode()
    if (!canSyncAutomaticNodeModel(latest)) return
    const meta = latest.meta || {}
    const address = nodeSelectedModelAddress(meta)
    if (address.modelKey && address.modelKey !== selectedModelOption.modelKey && address.modelKey !== selectedModelOption.value) return
    const nextMeta = bindModelOptionToNodeMeta(meta, selectedModelOption, isVideoLike)
    if (nextMeta) writeDerivedMeta(node.id, { meta: nextMeta })
  }, [getLatestNode, isGenerationNode, isVideoLike, node.id, selectedModelOption, writeDerivedMeta])

  React.useEffect(() => {
    if (!isGenerationNode || !selectedModelValue) return
    if (selectedModelOption) return
    const latest = getLatestNode()
    if (!canSyncAutomaticNodeModel(latest)) return
    const latestMeta = latest.meta || {}
    if (nodeSelectedModelAddress(latestMeta).modelKey !== selectedModelValue) return
    const sourceArchetype = resolveModelArchetype({
      modelKey: selectedModelValue,
      modelAlias: readMeta(latestMeta, 'modelAlias'),
      vendorKey: readMeta(latestMeta, 'modelVendor') || readMeta(latestMeta, 'vendor'),
      meta: latestMeta,
    }, { variant: variantRecordedInMeta(latestMeta, latestMeta.modelKey) })
    if (!sourceArchetype?.variants?.length) return
    const patch = normalizeArchetypeVariantMeta(latestMeta, sourceArchetype)
    if (!patch) return
    writeDerivedMeta(node.id, {
      meta: {
        ...latestMeta,
        ...patch,
        modelAlias: patch.modelKey,
        ...(isVideoLike ? { videoModel: patch.modelKey } : { imageModel: patch.modelKey }),
      },
    })
  }, [getLatestNode, isGenerationNode, isVideoLike, node.id, selectedModelOption, selectedModelValue, writeDerivedMeta])

  React.useEffect(() => {
    if (!isGenerationNode || !selectedModelValue) return
    const latestNode = getLatestNode()
    const failed = failedAttemptOf(latestNode)
    const report = failed && failureDescribesCurrentSelection(latestNode, failed) ? classifyGenerationError(failed.error) : null
    const failure = report?.vendorSide ? report : null
    // 模型用不了而停下不弹提示：节点自己说（模型格置灰、失败卡写原因）。这里只管供应商那一侧跑失败时的切家提示。
    if (!failure || !failed) return
    const latestMeta = getLatestMeta()
    const sourceVendor = failed.vendorKey
    const sourceVendorLabel = vendorLabelFor(modelOptions, sourceVendor)
    const sourceArchetype = resolveModelArchetype({
      modelKey: selectedModelValue,
      modelAlias: readMeta(latestMeta, 'modelAlias'),
      vendorKey: sourceVendor,
      meta: latestMeta,
    }, { variant: variantRecordedInMeta(latestMeta, latestMeta.modelKey) })
    if (!sourceArchetype) return
    const alternatives = modelOptions.filter((option) => option.vendor !== sourceVendor)
    const target =
      alternatives.find((option) => resolveArchetypeForOption(option, { variantId: undefined, modelId: option.modelKey })?.id === sourceArchetype.id) ||
      alternatives.find((option) => resolveArchetypeForOption(option, { variantId: undefined, modelId: option.modelKey })?.family === sourceArchetype.family)
    const optionVendor = typeof target?.vendor === 'string' ? target.vendor.trim() : ''
    if (!target?.value || !optionVendor) return
    const targetArchetype = resolveArchetypeForOption(target, { variantId: undefined, modelId: target.modelKey })
    useToastStore.getState().push({
      id: nodeRecoveryToastId(node.id),
      occurrence: failed.occurrence,
      reason: failure.kind,
      type: 'warning',
      ttl: false,
      message: t('generationCommon.node.providerFailed', providerFailedValues(sourceVendorLabel, failure)),
      actionLabel: t('generationCommon.node.switchProvider', { model: target.label, vendor: target.vendorName }),
      validWhile: nodeNoticeValidity({ nodeId: node.id, holds: (current) => failureNoticeStillHolds(current, failed) }),
      onAction: () => {
        const current = getLatestMeta()
        if (readMeta(current, 'modelVendor') !== readMeta(latestMeta, 'modelVendor')
          || readMeta(current, 'modelKey') !== readMeta(latestMeta, 'modelKey')) return
        const carried = targetArchetype ? carryHumanModePreference(current, sourceArchetype, targetArchetype) : current
        const nextMeta = {
          ...replaceCustomCapabilityContractMeta(carried, target.meta),
          modelKey: target.modelKey || target.value,
          modelAlias: target.modelAlias || target.value,
          modelVendor: optionVendor,
          vendor: optionVendor,
          modelLabel: target.label,
          modelAuto: false,
          modelFromDefault: false,
          ...(isVideoLike
            ? { videoModel: target.value, videoModelVendor: optionVendor }
            : { imageModel: target.value, imageModelVendor: optionVendor }),
        }
        updateNode(node.id, { meta: targetArchetype ? ensureArchetypeNodeMeta(nextMeta, targetArchetype, 'selection') ?? nextMeta : nextMeta })
      },
    })
  }, [
    getLatestMeta,
    getLatestNode,
    isGenerationNode,
    isVideoLike,
    modelOptions,
    node.id,
    node.status,
    node.error,
    node.runs,
    selectedModelOption,
    selectedModelValue,
    t,
    updateNode,
  ])

  React.useEffect(() => {
    if (!isGenerationNode || !archetype) return
    const latestNode = getLatestNode()
    if (!canSyncAutomaticNodeModel(latestNode)) return
    const latestModelKey = typeof latestNode.meta?.modelKey === 'string' ? latestNode.meta.modelKey : ''
    if (selectedModelOption && latestModelKey
      && (![selectedModelOption.modelKey, selectedModelOption.value, selectedModelOption.modelAlias].includes(latestModelKey)
        || (nodeSelectedModelAddress(latestNode.meta).vendorKey && nodeSelectedModelAddress(latestNode.meta).vendorKey !== selectedModelOption.vendor))) return
    const initialized = ensureArchetypeNodeMeta(latestNode.meta || {}, archetype)
    if (initialized) writeDerivedMeta(node.id, { meta: initialized })
  }, [archetype, getLatestNode, isGenerationNode, node.id, selectedModelOption, writeDerivedMeta])
}
