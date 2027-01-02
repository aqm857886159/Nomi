import type { ToastType, ToastValidity } from '../../../ui/toast'
import i18n from '../../../i18n'
import { notify, revealNotificationTarget } from '../../../ui/notificationPolicy'
import { showUndoToast } from '../../../utils/showUndoToast'
import { getUndoHeadToken } from '../events/canvasPatchHistory'
import { disconnectByHand } from '../store/canvasAutoReference'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

/** The frozen React Flow host cannot gain a new inline slot in this task.
 * Its command adapters retain one actionable notice, bound to the actual project
 * and target; editable node/panel hosts must use notify(level: 'inline') instead. */
export function reportCanvasFeedback(
  message: string,
  type: ToastType,
  context: { identity: string; reason: string; nodeIds?: string[]; /** 动作起点签发的项目（空串 = 当时没有打开项目）。 */ projectId: string; taskCenter?: boolean; workspaceMode?: 'preview' | 'generation'; validWhile?: ToastValidity | undefined },
): void {
  const { projectId, validWhile } = context
  if (validWhile && !validWhile.isValid()) return
  notify({
    identity: `${projectId}:${context.identity}`,
    reason: context.reason,
    message,
    type,
    level: 'background',
    validWhile,
    actionLabel: i18n.t(context.taskCenter ? 'taskCenter.title' : context.workspaceMode === 'preview' ? 'workspace.preview' : 'workspace.generation'),
    onAction: () => {
      if (validWhile && !validWhile.isValid()) return
      void revealNotificationTarget({ projectId, workspaceMode: context.workspaceMode ?? 'generation', nodeIds: context.nodeIds, taskCenter: context.taskCenter })
    },
  })
}

/**
 * 画布可撤销操作的唯一提示入口：绑定刚写入的撤销头令牌，头一变自动撤回提示、绝不误撤别人的操作。
 * 覆盖批量删除（键盘 Delete / 右键删除 / 组删除）与手动断开连线。
 */
export function showCanvasUndoToast(
  message: string,
  onUndo: () => void = () => useGenerationCanvasStore.getState().undo(),
): void {
  const head = getUndoHeadToken()
  showUndoToast({
    message,
    onUndo,
    isUndoable: () => getUndoHeadToken() === head,
    watchUndoable: (recheck) => useGenerationCanvasStore.subscribe(recheck),
  })
}

/** 批量删除（>1 张卡，不论键盘、节点右键还是删组）统一弹可撤销提示。 */
export function notifyCanvasNodesDeleted(removedCount: number, onUndo?: () => void): void {
  if (removedCount <= 1) return
  showCanvasUndoToast(i18n.t('generationCommon.canvas.deletedNodesUndo', { count: removedCount }), onUndo)
}

/** 手动断开连线（点线上 × 或选中按 Delete）唯一入口：断开并弹可撤销提示。 */
export function disconnectEdgesWithUndoToast(edgeIds: readonly string[]): void {
  if (!edgeIds.length) return
  disconnectByHand(edgeIds)
  showCanvasUndoToast(i18n.t('generationCommon.canvas.edge.disconnectedUndo'))
}
