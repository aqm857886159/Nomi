import { useCallback, useEffect, useRef } from 'react'
import { ignoreExpectedError } from '../../../electron/shared/expectedError'
import { useTranslation } from 'react-i18next'
import { confirmDialog } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { shareInFlight } from './projectCreationFlight'
import { logRendererError } from '../../desktop/rendererLog'
import { flushLaneDeletes, pendingLaneDeletes } from '../ai/lane/pendingLaneDeletes'
import { flushPermissionWrites, permissionPending } from '../ai/lane/pendingLanePermissions'
import { laneClient } from '../ai/lane/laneClient'
import { LaneDeleteUnfinished, leaveWhenSaved, type ProjectExitPass } from './projectExit'
import { ProjectHydrationSupersededError, type ProjectCanvasReadSurfaceCoordinator } from './projectCanvasReadSurface'

/** Repeated library exits share the entire pending save/release operation. */
export function useProjectLeaveAction(leave: () => Promise<void>): () => Promise<void> {
  const pending = useRef<Promise<void> | null>(null)
  return useCallback(() => shareInFlight(pending, leave), [leave])
}

/** A second delete may arrive while persistence or a lock release is in flight.
 *
 * 只要人被留下，自动存盘就还连着：会失败的几步全过了才解订阅；解订阅自己失败，用 `reattach` 接回去。 */
export async function saveBeforeProjectExit(unbind?: (() => Promise<void>) | null, reattach?: () => void) {
  // 删对话没删成不许挡住存盘：先发出去，存完再报。
  const laneDeletes = flushLaneDeletes().then(() => null, (error: unknown) => new LaneDeleteUnfinished(error))
  const [{ persistActiveWorkbenchProjectNow }, { settleTimelineVersions }] = await Promise.all([import('./workbenchProjectSession'), import('../timeline/versions/timelineVersionKeeper')])
  await settleTimelineVersions()
  await persistActiveWorkbenchProjectNow('close')
  const unfinished = await laneDeletes
  if (unfinished) throw unfinished
  await flushLaneDeletes().catch((error: unknown) => { throw new LaneDeleteUnfinished(error) })
  if (permissionPending()) await flushPermissionWrites()
  await unbind?.().catch((error: unknown) => { reattach?.(); throw error })
}

/** 关软件和硬重载会丢掉内存：当前项目之外、认过的欠账也要再问一次。 */
async function saveBeforeAppExit() {
  await saveBeforeProjectExit()
  const { flushPendingWorkbenchProjectSaves } = await import('./workbenchProjectSession')
  await flushPendingWorkbenchProjectSaves()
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
  _asked: ProjectExitPass,
  unbind?: (() => Promise<void>) | null,
) {
  if (unbind || pendingLaneDeletes().size) {
    // 换项目的那次保存已经问过了（条子就是凭据）；走到这里还失败的只有同项目重读，内容由保存队列留着并在红字里报。
    if (unbind) {
      const reported = (error: unknown) => ignoreExpectedError('outgoing-project-save-already-reported', error)
      // 这条路不留人：哪一步没成，交出去之前订阅都得解开，不然它手里的旧底子会盖掉外面写的（解过的不会再解一次）。
      await saveBeforeProjectExit(unbind).catch(async (error) => { reported(error); await unbind().catch(reported) })
    } else await flushLaneDeletes()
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

export async function releaseProjectSession(surface: Pick<ProjectCanvasReadSurfaceCoordinator, 'releaseCurrent'>, _asked: ProjectExitPass) {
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
  const openId = useRef(projectId)
  openId.current = projectId
  // 红字里点「再存一次」/「仍然离开」后重新发起关窗：问过的不再问，认了丢的直接放行。
  const resumedClose = useRef<'retry' | 'leave' | null>(null)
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
      const resumed = resumedClose.current
      resumedClose.current = null
      if (resumed === 'leave') { pendingClose.current = null; windowBridge.confirmClose?.(requestId); return }
      const reclose = (as: 'retry' | 'leave') => { resumedClose.current = as; window.close() }
      void (payload.confirmed || resumed ? Promise.resolve(true) : confirmDialog({ title: t('studio.closeTitle'), message: t('studio.closeMessage'), confirmLabel: t('common.close'), cancelLabel: t('common.cancel'), tone: 'info' }))
        .then(async (confirmed) => {
          if (!confirmed) { getDesktopBridge()?.window?.cancelClose?.(requestId); return }
          // BrowserWindow.close() and app.quit() both wait for this decision.
          const closed = await leaveWhenSaved({
            trigger: 'window-close', projectId: openId.current ?? '', losesDraft: true,
            save: saveBeforeAppExit, proceed: () => getDesktopBridge()?.window?.confirmClose?.(requestId),
            again: () => reclose('retry'), leaveAnyway: () => reclose('leave'),
          })
          if (!closed) getDesktopBridge()?.window?.cancelClose?.(requestId)
        })
        .catch((error: unknown) => {
          logRendererError('project-save-failed', error, { trigger: 'window-close' })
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
      const hardReload = () => { app.hardReloadWindow?.() }
      const attempt = (): Promise<unknown> => leaveWhenSaved({
        trigger: 'hard-reload', projectId: openId.current ?? '', losesDraft: true,
        save: saveBeforeAppExit, proceed: hardReload, again: attempt, leaveAnyway: hardReload,
      }).then((left) => { if (!left) reloading.current = false })
      void attempt()
    }
    window.addEventListener('keydown', reload, { capture: true })
    return () => window.removeEventListener('keydown', reload, { capture: true })
  }, [])
}
