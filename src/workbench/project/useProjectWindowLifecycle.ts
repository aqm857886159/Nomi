import { useCallback, useEffect, useRef } from 'react'
import { ignoreExpectedError } from '../../../electron/shared/expectedError'
import { useTranslation } from 'react-i18next'
import { confirmDialog } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { toast } from '../../ui/toast'
import { shareInFlight } from './projectCreationFlight'
import { projectOperationFailureText } from './projectOperationFailureText'
import { logRendererError } from '../../desktop/rendererLog'
import { flushLaneDeletes, pendingLaneDeletes } from '../ai/lane/pendingLaneDeletes'
import { flushPermissionWrites, permissionPending } from '../ai/lane/pendingLanePermissions'
import { laneClient } from '../ai/lane/laneClient'
import { ProjectHydrationSupersededError, type ProjectCanvasReadSurfaceCoordinator } from './projectCanvasReadSurface'

/** Repeated library exits share the entire pending save/release operation. */
export function useProjectLeaveAction(leave: () => Promise<void>): () => Promise<void> {
  const pending = useRef<Promise<void> | null>(null)
  return useCallback(() => shareInFlight(pending, leave), [leave])
}

/** A second delete may arrive while persistence or a lock release is in flight. */
export async function saveBeforeProjectExit(unbind?: (() => Promise<void>) | null) {
  await flushLaneDeletes()
  const [{ persistActiveWorkbenchProjectNow }, { settleTimelineVersions }] = await Promise.all([import('./workbenchProjectSession'), import('../timeline/versions/timelineVersionKeeper')])
  await settleTimelineVersions()
  await persistActiveWorkbenchProjectNow('close')
  await unbind?.()
  await flushLaneDeletes()
  if (permissionPending()) await flushPermissionWrites()
}

/** Suspension revokes the outgoing lane's authority. Dispatch synchronously
 * when nothing is owed, and never let a slower switch supersede a newer one.
 *
 * `unbind` = the open project's save subscription. Suspending also tells main this project is no
 * longer in the window, and from then on an outside write goes straight to its file; our last save
 * therefore has to be on disk first, or it would overwrite that write. */
export async function suspendProjectSession(
  surface: Pick<ProjectCanvasReadSurfaceCoordinator, 'beginHydration'>,
  isCurrent: () => boolean,
  unbind?: (() => Promise<void>) | null,
) {
  if (unbind || pendingLaneDeletes().size) {
    // A failed save is reported by the subscription itself and must not block opening another project.
    if (unbind) await saveBeforeProjectExit(unbind).catch((error) => ignoreExpectedError('outgoing-project-save-already-reported', error))
    else await flushLaneDeletes()
    if (!isCurrent()) throw new ProjectHydrationSupersededError()
  }
  if (permissionPending()) {
    await flushPermissionWrites()
    if (!isCurrent()) throw new ProjectHydrationSupersededError()
  }
  const epoch = surface.beginHydration()
  await epoch.waitUntilSuspended()
  epoch.assertCurrent()
  if (laneClient.context()) await laneClient.close()
  return epoch
}

export async function releaseProjectSession(surface: Pick<ProjectCanvasReadSurfaceCoordinator, 'releaseCurrent'>) {
  await flushLaneDeletes()
  if (permissionPending()) await flushPermissionWrites()
  await surface.releaseCurrent()
  if (laneClient.context()) await laneClient.close()
}

/** 关机 / 注销时主进程只给几百毫秒：不弹框，把已欠的保存写完就回执。 */
export function bindShutdownProjectFlush(): (() => void) | undefined {
  return getDesktopBridge()?.window?.onProjectFlushRequest?.(async () => {
    await Promise.all([flushLaneDeletes(), flushPermissionWrites(), import('./workbenchProjectSession').then(m => m.flushPendingWorkbenchProjectSaves())])
  })
}

/** Close/reload acknowledges the active project's save before releasing its renderer. */
export function useProjectWindowLifecycle(projectId?: string): void {
  const { t } = useTranslation()
  const pendingClose = useRef<string | null>(null)
  const reloading = useRef(false)
  useEffect(() => {
    // Unload cannot await IPC. Production close and quit both use the acknowledged path below.
    const flush = () => { void flushLaneDeletes().catch(error => logRendererError('lane-delete-failed', error)) }
    window.addEventListener('beforeunload', flush)
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [projectId])
  useEffect(() => {
    const windowBridge = getDesktopBridge()?.window
    if (!windowBridge?.onCloseRequest) return
    return windowBridge.onCloseRequest((payload) => {
      const requestId = typeof payload?.requestId === 'string' ? payload.requestId.trim() : ''
      if (!requestId) return
      if (pendingClose.current) { windowBridge.cancelClose?.(requestId); return }
      pendingClose.current = requestId
      void (payload.confirmed ? Promise.resolve(true) : confirmDialog({ title: t('studio.closeTitle'), message: t('studio.closeMessage'), confirmLabel: t('common.close'), cancelLabel: t('common.cancel'), tone: 'info' }))
        .then(async (confirmed) => {
          if (!confirmed) { getDesktopBridge()?.window?.cancelClose?.(requestId); return }
          // BrowserWindow.close() and app.quit() both wait for this decision.
          await saveBeforeProjectExit()
          getDesktopBridge()?.window?.confirmClose?.(requestId)
        })
        .catch((error: unknown) => {
          logRendererError('project-save-failed', error, { trigger: 'window-close' })
          toast(projectOperationFailureText('save', error, t), 'error')
          getDesktopBridge()?.window?.cancelClose?.(requestId)
        })
        .finally(() => { if (pendingClose.current === requestId) pendingClose.current = null })
    })
  }, [t])
  useEffect(() => bindShutdownProjectFlush(), [])
  useEffect(() => {
    const reload = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      if (key !== 'f5' && !((event.ctrlKey || event.metaKey) && key === 'r')) return
      const app = getDesktopBridge()?.app
      if (!app?.hardReloadWindow) return
      event.preventDefault(); event.stopPropagation()
      if (reloading.current) return
      reloading.current = true
      void saveBeforeProjectExit()
        .then(() => { app.hardReloadWindow?.() })
        .catch((error: unknown) => {
          logRendererError('project-save-failed', error, { trigger: 'hard-reload' })
          toast(projectOperationFailureText('save', error, t), 'error')
          reloading.current = false
        })
    }
    window.addEventListener('keydown', reload, { capture: true })
    return () => window.removeEventListener('keydown', reload, { capture: true })
  }, [t])
}
