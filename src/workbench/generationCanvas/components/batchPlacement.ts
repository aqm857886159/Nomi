import i18n from '../../../i18n'
import { notify, revealNotificationTarget } from '../../../ui/notificationPolicy'
import type { ToastType } from '../../../ui/toast'
import { isProjectOpen, withProjectAction } from '../../project/projectCanvasReadSurface'
import { useGenerationViewStore } from '../../generation/list/generationViewStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

export type BatchPlacement = Readonly<{ isVisible: () => boolean; viewResults: () => void }>

type Origin =
  | { kind: 'list'; key: string }
  | { kind: 'frame'; groupId: string }
  | { kind: 'storyboard'; designId: string; documentId: string }
  | { kind: 'selection'; nodeIds: readonly string[] }
  | { kind: 'tasks' }

function visible(selector: string): boolean {
  const element = document.querySelector<HTMLElement>(selector)
  if (!element || !element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
  const rect = element.getBoundingClientRect()
  // Kept-alive panes, virtual overscan and translated group frames can all be mounted but out of view.
  const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
  return element.contains(hit)
}

function originVisible(origin: Origin): boolean {
  if (typeof document === 'undefined' || document.hidden) return false
  switch (origin.kind) {
    case 'list': return visible(`[data-section-header="${CSS.escape(origin.key)}"] [data-batch-counts]`)
    case 'frame': return visible(`[data-group-id="${CSS.escape(origin.groupId)}"] [data-batch-counts]`)
    case 'storyboard': return visible(`[data-storyboard-design="${CSS.escape(origin.designId)}"] [data-storyboard-plan-footer]`)
    case 'selection': return origin.nodeIds.some(id => visible(`[data-node-id="${CSS.escape(id)}"]`))
    case 'tasks': return visible('[data-nomi-right-panel="tasks"]')
  }
}

/** Capture identity at the gesture, query the live surface only when the run settles. */
export function batchPlacement(origin: Origin): BatchPlacement {
  const projectId = withProjectAction(project => project.binding.projectId) ?? ''
  return {
    isVisible: () => isProjectOpen(projectId) && originVisible(origin),
    viewResults: async () => {
      const opened = await revealNotificationTarget({ projectId, taskCenter: origin.kind === 'tasks' })
      if (!opened || !isProjectOpen(projectId)) return
      const workbench = useWorkbenchStore.getState()
      switch (origin.kind) {
        case 'storyboard':
          workbench.setActiveStoryboardId(origin.designId, origin.documentId)
          workbench.setWorkspaceMode('storyboard')
          return
        case 'list':
          useGenerationViewStore.setState({ view: 'list', inspectorKey: null, reveal: { view: 'list', key: origin.key } })
          return
        case 'frame': {
          const canvas = useGenerationCanvasStore.getState()
          const group = canvas.groups.find(item => item.id === origin.groupId)
          if (!group) return
          canvas.clearSelection()
          if (group.collapsed) canvas.setGroupCollapsed(group.id, false)
          workbench.setActiveCategoryId(group.categoryId || 'shots')
          useGenerationViewStore.setState({ view: 'canvas', inspectorKey: null, reveal: { view: 'canvas', key: group.id } })
          return
        }
        case 'selection':
          useGenerationViewStore.getState().setView('canvas')
          await revealNotificationTarget({ projectId, nodeIds: [...origin.nodeIds] })
          return
        case 'tasks': return
      }
    },
  }
}

export function notifyBatchResult(placement: BatchPlacement, feedback: {
  identity: string; reason: string; type: ToastType; message: string
}): void {
  if (placement.isVisible()) return
  notify({
    ...feedback,
    level: 'background',
    actionLabel: i18n.t('generationCommon.batchPlan.viewResults'),
    onAction: placement.viewResults,
  })
}
