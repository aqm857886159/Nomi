import { notify, revealNotificationTarget } from '../../ui/notificationPolicy'
import { isProjectOpen } from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import type { DesktopMp4ExportResult } from '../../desktop/bridge'
import { runExportJobTaskAction } from '../taskCenter/exportJobTaskAction'
import { exportCheckReceipt } from '../export/exportCopy'
import type { ToastValidity } from '../../ui/toast'

/**
 * 「已导出」说的是剪辑页上刚做完的那件事：他离开剪辑页（换页、整页盖上来、回项目库）就收走，文件在任务里还打得开。
 * 导出途中他已经去了别处，那一条正是要在别处告诉他的，不收。
 */
function whileOnScreen(page: Element | null): ToastValidity | undefined {
  if (!page?.checkVisibility()) return undefined
  return {
    isValid: () => page.checkVisibility(),
    subscribe: (recheck) => {
      const observer = new IntersectionObserver(recheck)
      observer.observe(page)
      return () => observer.disconnect()
    },
  }
}

function completedExport(projectId: string, relativePath: string) {
  return { identity: `export:${projectId}:${relativePath}`, reason: 'export-complete' }
}

/** The verified player takes over this output only. Its task keeps the receipt and folder action. */
export function dismissPreviewExportSuccess(projectId: string, relativePath: string): void {
  notify({ ...completedExport(projectId, relativePath), level: 'status', message: '' })
}

export function reportPreviewExportSuccess(input: Pick<DesktopMp4ExportResult, 'relativePath' | 'selfCheck'> & {
  projectId: string
  actionLabel: string
  /** 剪辑页那一块；它此刻已经不在了就是 null。 */
  page: Element | null
}): void {
  const { projectId, relativePath, selfCheck, actionLabel, page } = input
  if (!relativePath) return
  const { summary, warningCount } = exportCheckReceipt(selfCheck)
  notify({
    ...completedExport(projectId, relativePath),
    level: 'background',
    type: warningCount ? 'warning' : 'success',
    message: summary,
    actionLabel,
    validWhile: whileOnScreen(page),
    onAction: () => { void runExportJobTaskAction({ kind: 'reveal_export_output', projectId, relativePath }).catch(() => undefined) },
  })
}

/** An export keeps its starting project identity even if its preview unmounts. */
export function reportPreviewExportFailure(input: {
  projectId: string
  message: string
  actionLabel: string
  hostConnected: boolean
  present: (error: { projectId: string; message: string }) => void
}): void {
  const { projectId, message } = input
  const feedback = { identity: `export:${projectId}`, reason: 'export-failed', message, type: 'error' as const }
  if (input.hostConnected && isProjectOpen(projectId) && useWorkbenchStore.getState().workspaceMode === 'preview') {
    notify({ ...feedback, level: 'inline', present: (text) => input.present({ projectId, message: text }) })
  } else {
    notify({ ...feedback, level: 'background', actionLabel: input.actionLabel, onAction: () => {
      void revealNotificationTarget({ projectId, workspaceMode: 'preview', taskCenter: true })
    } })
  }
}
