import { editShot } from '../../../generationCanvas/agent/storyboardPlanEdits'
import { shotOfNode } from './storyboardNodeBinding'
import { upgradePromptReferenceUrls } from './storyboardAutoReference'
import { projectShotNode } from './storyboardProjection'
import { buildAgentModelEntries } from '../../../generationCanvas/agent/availableModels'
import { buildModelEntryIndex } from '../../../../../electron/shared/canvas/plannedNodeMeta'
import { useWorkbenchStore } from '../../../workbenchStore'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { overriddenShotFields } from '../../../generationCanvas/model/storyboardOverrides'
import { effectiveShotValue, shotModelChoice } from '../shotRow/shotRowModel'
import { renderShotNodePrompt, stableShotId } from '../../../generationCanvas/agent/storyboardPlan'
import { pushUndoSnapshot } from '../../../generationCanvas/events/canvasPatchHistory'

/** Resolve exactly one field on the bound original. Discard is one canvas undo step. */
export function resolveStoryboardOverride(nodeId: string, field: string, action: 'adopt' | 'discard'): void {
  const canvas = useGenerationCanvasStore.getState()
  const node = canvas.nodes.find(candidate => candidate.id === nodeId)
  if (!node || !overriddenShotFields(node).includes(field)) return
  const store = useWorkbenchStore.getState()
  const bound = shotOfNode(node, Object.values(store.storyboardDesignsByDocumentId).flat())
  if (!bound) return
  const { design, shot } = bound
  const address = field === 'modelKey' || field === 'modelVendor'
  const modelFields = ['modelKey', 'modelVendor', 'modeId', 'variantId']
  const meta: Record<string, unknown> = {
    ...node.meta,
    overriddenFields: overriddenShotFields(node).filter(candidate => address ? !modelFields.includes(candidate) : candidate !== field),
    ...(address && action === 'discard' ? { modelAuto: true, modelFromDefault: false } : {}),
  }
  if (action === 'adopt') {
    const value = effectiveShotValue(shot, node, field)
    const landed = store.editStoryboardPlan({ documentId: design.documentId, designId: design.id }, latest => editShot(latest, stableShotId(shot), current => {
      if (field.startsWith('params.')) return { params: { ...current.params, [field.slice(7)]: value } }
      if (field === 'prompt') return { prompt: value as string, promptSegments: undefined }
      if (address) {
        const { modelKey, modelVendor, modeId, variantId } = shotModelChoice(shot, node)
        return { modelKey, modelVendor, modeId, variantId }
      }
      return { [field]: value }
    }))
    if (!landed) return
    canvas.updateNode(nodeId, { meta }, { origin: 'storyboard-projection' })
    return
  }
  pushUndoSnapshot(canvas)
  if (field === 'modelKey' || field === 'modelVendor' || field === 'modeId' || field === 'variantId') {
    const entries = buildModelEntryIndex(buildAgentModelEntries(shot.modelKey ? [{ value: shot.modelKey, label: shot.modelKey, vendor: shot.modelVendor, kind: shot.shotKind ?? 'video' }] : []))
    // 放弃画布上选的档位：节点上那一档先拿掉，方案里没写就回默认档（留着的话会被当成「行上没写、画布已选好」又带回来）。
    const archetype = field === 'variantId' ? { archetype: { ...(meta.archetype as object), variantId: undefined } } : {}
    const cleared = { ...node, meta: { ...meta, ...archetype } }
    const patch = projectShotNode(design.plan, shot, cleared, 'shot', entries, canvas.nodes)
    canvas.updateNode(nodeId, patch, { origin: 'storyboard-projection', history: false })
    return
  }
  const value = effectiveShotValue(shot, null, field)
  if (field === 'prompt') {
    canvas.updateNode(nodeId, { prompt: upgradePromptReferenceUrls(renderShotNodePrompt(design.plan, shot), canvas.nodes), meta }, { origin: 'storyboard-projection', history: false })
  } else {
    canvas.updateNode(nodeId, { meta: { ...meta, [field.startsWith('params.') ? field.slice(7) : field]: value } }, { origin: 'storyboard-projection', history: false })
  }
}
