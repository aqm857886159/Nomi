import { WORKSPACE_MANIFEST_BUSY_ERROR_NAME } from '../../../electron/shared/contracts/workspaceBusy'
import { IpcResultError } from '../../../electron/shared/contracts/ipcResult'
import { projectSaveFailure } from '../../../electron/shared/contracts/projectSaveFailure'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteLaneWithUndo, flushLaneDeletes } from '../ai/lane/pendingLaneDeletes'
import { writePermission } from '../ai/lane/pendingLanePermissions'
import { EMPTY_LANE_PROJECTION } from '../ai/lane/laneClient'
const deps = vi.hoisted(() => ({
  closeRequest: null as null | ((payload: { requestId: string; confirmed?: boolean }) => void),
  confirm: vi.fn(), save: vi.fn(), closed: vi.fn(), cancelled: vi.fn(), reload: vi.fn(), toast: vi.fn(), logReport: vi.fn(),
  t: (key: string) => key,
  cleanups: [] as Array<() => void>,
}))
vi.mock('react', () => ({ useCallback: (callback: unknown) => callback, useRef: (current: unknown) => ({ current }), useEffect: (effect: () => void | (() => void)) => { const cleanup = effect(); if (cleanup) deps.cleanups.push(cleanup) } }))
vi.mock('react-i18next', async (original) => ({
  ...await original<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: deps.t }),
}))
vi.mock('../../design', () => ({ confirmDialog: deps.confirm }))
vi.mock('../../ui/toast', () => ({ toast: deps.toast }))
vi.mock('./workbenchProjectSession', () => ({
  persistActiveWorkbenchProjectNow: deps.save, flushPendingWorkbenchProjectSaves: vi.fn(async () => {}),
  subscribeRecoveredProjects: () => () => {},
  subscribeUnsavedProjects: () => () => {}, unsavedProjects: () => [], acknowledgeUnsavedProjects: vi.fn(), retryUnsavedProject: vi.fn(),
}))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({
  window: { onCloseRequest: (callback: typeof deps.closeRequest) => { deps.closeRequest = callback; return () => { deps.closeRequest = null } }, confirmClose: deps.closed, cancelClose: deps.cancelled },
  app: { hardReloadWindow: deps.reload },
  log: { report: deps.logReport },
}) }))
import { releaseProjectSession, saveBeforeProjectExit, suspendProjectSession, useProjectLeaveAction, useProjectWindowLifecycle } from './useProjectWindowLifecycle'
import { blockedExit } from './projectExit'
import { passForDeletedProject, passToOpen } from './projectExit'
import { projectOperationFailureText } from './projectOperationFailureText'
const shownReason = () => projectOperationFailureText('save', blockedExit()!.error, deps.t as never)
beforeEach(() => { vi.clearAllMocks(); deps.confirm.mockResolvedValue(true); vi.spyOn(console, 'error').mockImplementation(() => {}); vi.stubGlobal('window', new EventTarget()) })
afterEach(() => { for (const cleanup of deps.cleanups.splice(0)) cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const reloadKey = () => window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'F5' }))

const pass = passForDeletedProject()
const fakeEpoch = () => ({
  signal: new AbortController().signal, assertCurrent: vi.fn(), waitUntilSuspended: vi.fn(), readProject: vi.fn(),
  commitCanvasRead: vi.fn(), release: vi.fn(), releaseUnlessCommitted: vi.fn(),
})

describe('switching straight from one open project to another', () => {
  it.each(['switch', 'library', 'close'])('waits for withdrawal before %s takes away project authority', async boundary => {
    const order: string[] = []
    let finish!: () => void
    const receipt = new Promise<void>(resolve => { finish = resolve })
    const withdrawing = writePermission('request', async () => { await receipt; order.push('withdrawn') })
    const leaving = boundary === 'switch'
      ? suspendProjectSession({ beginHydration: () => { order.push('left'); return fakeEpoch() } }, () => true, pass)
      : boundary === 'library'
        ? releaseProjectSession({ releaseCurrent: async () => { order.push('left') } }, pass)
        : saveBeforeProjectExit().then(() => order.push('left'))
    await Promise.resolve()
    finish()
    await Promise.all([leaving, withdrawing])
    expect(order).toEqual(['withdrawn', 'left'])
  })

  it('reports a rejected withdrawal to the caller without trapping a switch or replaying a pending grant', async () => {
    const withdraw = writePermission('request', async () => { throw new Error('read only') })
    const apply = vi.fn(async () => {})
    const grant = writePermission('direct', apply)
    const beginHydration = vi.fn(fakeEpoch)
    const leaving = suspendProjectSession({ beginHydration }, () => true, pass)
    await expect(withdraw).rejects.toThrow('read only')
    await Promise.all([leaving, grant])
    expect(apply).not.toHaveBeenCalled()
    expect(beginHydration).toHaveBeenCalledOnce()
  })

  it('finishes saving the outgoing project before main hears it has left the window', async () => {
    const order: string[] = []
    deps.save.mockImplementationOnce(async () => { order.push('saved') })
    const unbind = vi.fn(async () => { order.push('unbound') })
    const beginHydration = vi.fn(() => { order.push('left'); return fakeEpoch() })
    await suspendProjectSession({ beginHydration }, () => true, pass, unbind)
    expect(order).toEqual(['saved', 'unbound', 'left'])
  })

  const open = (nextProjectId: string, unbind: () => Promise<void>) => passToOpen({
    leaving: { id: 'a' }, nextProjectId, unbind, save: saveBeforeProjectExit, again: vi.fn(), leaveAnyway: vi.fn(),
  })

  it('reattaches the subscription when releasing it is what failed', async () => {
    const reattach = vi.fn()
    await expect(saveBeforeProjectExit(async () => { throw new Error('read only') }, reattach)).rejects.toThrow('read only')
    expect(reattach).toHaveBeenCalledOnce()
  })

  it('has released the subscription by the time main hears it left, even when a lane delete failed', async () => {
    deleteLaneWithUndo({
      client: {
        context: () => ({ subscriptionId: 'w' }), lanes: () => [{ laneName: 'x', sessionId: 's' }, { laneName: 'y', sessionId: 't' }],
        projection: () => ({ ...EMPTY_LANE_PROJECTION, lane: 'y' }), selectLane: vi.fn(), createLane: vi.fn(), deleteLane: async () => { throw new Error('lane busy') },
      } as never,
      name: 'x', newLaneName: () => 'n', checked: command => command, onError: () => {},
    })
    const order: string[] = []
    const unbind = vi.fn(async () => { order.push('unbound') })
    await suspendProjectSession({ beginHydration: () => { order.push('left'); return fakeEpoch() } }, () => true, pass, unbind)
    expect(order).toEqual(['unbound', 'left'])
  })

  it('stays on the open project while its save fails, so the only copy is not left behind unseen', async () => {
    deps.save.mockRejectedValueOnce(new Error('read only'))
    const unbind = vi.fn(async () => {})
    await expect(open('b', unbind)).resolves.toBeNull()
    expect(unbind).not.toHaveBeenCalled()
    expect(blockedExit()?.trigger).toBe('switch')
  })

  it('re-reading the same project from disk does not wait on its own rejected save', async () => {
    const unbind = vi.fn(async () => {})
    await expect(open('a', unbind)).resolves.not.toBeNull()
    expect(deps.save).not.toHaveBeenCalled()
  })

  it('still re-reads from disk when that save fails (the subscription keeps and reports the draft)', async () => {
    const beginHydration = vi.fn(fakeEpoch)
    await suspendProjectSession({ beginHydration }, () => true, pass, async () => { throw new Error('disk full') })
    expect(beginHydration).toHaveBeenCalledOnce()
  })

  it('does not take the window back from a newer opening that began while it was saving', async () => {
    const beginHydration = vi.fn(fakeEpoch)
    await expect(suspendProjectSession({ beginHydration }, () => false, pass, async () => {})).rejects.toThrow()
    expect(beginHydration).not.toHaveBeenCalled()
  })

  it('takes the window at once when nothing is open', () => {
    const beginHydration = vi.fn(fakeEpoch)
    void suspendProjectSession({ beginHydration }, () => true, pass, null)
    expect(beginHydration).toHaveBeenCalledOnce()
  })
})

describe('pending conversation deletes at project and window boundaries', () => {
  function stageDelete() {
    const deleteLane = vi.fn(async (_name: string) => ({ ok: true as const }))
    deleteLaneWithUndo({
      name: 'old', newLaneName: () => 'new', onError: vi.fn(),
      checked: command => command,
      client: {
        context: () => ({ subscriptionId: 'a', binding: { projectId: 'a', immutableProjectUuid: 'a', projectGeneration: 1 } }),
        lanes: () => ['main', 'old'].map(laneName => ({ laneName, sessionId: laneName, createdAt: 0, updatedAt: 0 })),
        projection: () => EMPTY_LANE_PROJECTION, selectLane: vi.fn(), createLane: vi.fn(), deleteLane,
      },
    })
    expect(deleteLane).not.toHaveBeenCalled()
    return deleteLane
  }
  afterEach(async () => { await flushLaneDeletes() })

  it('flushes before direct project hydration can revoke the old lane', async () => {
    const remove = stageDelete()
    const beginHydration = vi.fn(fakeEpoch)
    const leaving = suspendProjectSession({ beginHydration }, () => true, pass)
    expect(remove).toHaveBeenCalledExactlyOnceWith('old')
    expect(beginHydration).not.toHaveBeenCalled()
    await leaving
    expect(beginHydration).toHaveBeenCalledOnce()
  })

  it('keeps project authority until the outgoing workspace deletion settles', async () => {
    const remove = stageDelete()
    let finish!: () => void
    remove.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ok: true }) }))
    const releaseCurrent = vi.fn(async () => {})
    const leaving = releaseProjectSession({ releaseCurrent }, pass)
    expect(remove).toHaveBeenCalledExactlyOnceWith('old')
    expect(releaseCurrent).not.toHaveBeenCalled()
    finish()
    await leaving
    expect(releaseCurrent).toHaveBeenCalledOnce()
  })

  it('flushes when the outgoing project effect unmounts on a workspace switch', () => {
    useProjectWindowLifecycle('a')
    const remove = stageDelete()
    for (const cleanup of deps.cleanups.splice(0)) cleanup()
    useProjectWindowLifecycle('b')
    expect(remove).toHaveBeenCalledExactlyOnceWith('old')
  })

  it.each(['beforeunload', 'pagehide'])('dispatches synchronously on window %s, even when both fire', first => {
    useProjectWindowLifecycle('a')
    const remove = stageDelete()
    window.dispatchEvent(new Event(first))
    expect(remove).toHaveBeenCalledExactlyOnceWith('old')
    window.dispatchEvent(new Event(first === 'beforeunload' ? 'pagehide' : 'beforeunload'))
    expect(remove).toHaveBeenCalledOnce()
  })

  it.each(['window-close', 'app-quit'])('holds the shared %s confirmation until deletion is acknowledged', async requestId => {
    useProjectWindowLifecycle('a')
    const remove = stageDelete()
    let finish!: () => void
    remove.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ok: true }) }))
    deps.closeRequest?.({ requestId })
    await vi.waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith('old'))
    expect(deps.closed).not.toHaveBeenCalled()
    finish()
    await vi.waitFor(() => expect(deps.closed).toHaveBeenCalledWith(requestId))
    window.dispatchEvent(new Event('beforeunload'))
    expect(remove).toHaveBeenCalledOnce()
  })

  it('leaves Undo available when the user cancels quitting', async () => {
    useProjectWindowLifecycle('a')
    const remove = stageDelete()
    deps.confirm.mockResolvedValueOnce(false)
    deps.closeRequest?.({ requestId: 'cancel' })
    await vi.waitFor(() => expect(deps.cancelled).toHaveBeenCalledWith('cancel'))
    expect(remove).not.toHaveBeenCalled()
  })
})

describe('project window save receipts', () => {
  it('shares a pending library exit across repeated calls and allows retry after a failed save', async () => {
    let reject!: (error: Error) => void
    const released = vi.fn()
    const save = vi.fn().mockImplementationOnce(() => new Promise<void>((_yes, no) => { reject = no })).mockResolvedValueOnce(undefined)
    const leave = useProjectLeaveAction(async () => { await save(); released() })
    const first = leave(), second = leave()
    expect(second).toBe(first)
    await Promise.resolve()
    expect(save).toHaveBeenCalledOnce()
    expect(released).not.toHaveBeenCalled()
    const failure = new Error('save failed')
    reject(failure)
    await expect(first).rejects.toBe(failure)
    await expect(second).rejects.toBe(failure)
    expect(released).not.toHaveBeenCalled()
    await leave()
    expect(save).toHaveBeenCalledTimes(2)
    expect(released).toHaveBeenCalledOnce()
  })
  it('acknowledges close only after the project save completes', async () => {
    let finish!: () => void
    deps.save.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    useProjectWindowLifecycle()
    deps.closeRequest?.({ requestId: 'close-1' })
    await vi.waitFor(() => expect(deps.save).toHaveBeenCalledOnce())
    expect(deps.save).toHaveBeenCalledWith('close')
    expect(deps.closed).not.toHaveBeenCalled()
    finish()
    await vi.waitFor(() => expect(deps.closed).toHaveBeenCalledWith('close-1'))
  })
  it('does not ask again when the user already chose to restart, and still waits for the save', async () => {
    let finish!: () => void
    deps.save.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    useProjectWindowLifecycle()
    deps.closeRequest?.({ requestId: 'restart', confirmed: true })
    await vi.waitFor(() => expect(deps.save).toHaveBeenCalledOnce())
    expect(deps.confirm).not.toHaveBeenCalled()
    expect(deps.closed).not.toHaveBeenCalled()
    finish()
    await vi.waitFor(() => expect(deps.closed).toHaveBeenCalledWith('restart'))
  })
  it('keeps the window and current project open when saving fails', async () => {
    deps.save.mockRejectedValueOnce(new Error('disk denied'))
    useProjectWindowLifecycle()
    deps.closeRequest?.({ requestId: 'close-failed' })
    await vi.waitFor(() => expect(deps.cancelled).toHaveBeenCalledWith('close-failed'))
    expect(deps.closed).not.toHaveBeenCalled()
    expect(shownReason()).toBe('studio.projectSaveFailed')
    // 用户看到的是本地化文案；真因必须进主进程日志（诊断包里要看得到为什么）。
    expect(deps.logReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      level: 'error', event: 'project-save-failed', fields: { trigger: 'window-close' },
      error: expect.objectContaining({ name: 'Error', message: 'disk denied' }),
    }))
  })
  it('says the project is in use elsewhere when the manifest lock is held, not "check disk permissions"', async () => {
    // 保存身份以普通数据跨桥，渲染层统一拆封；不再从 invoke 文本猜。
    deps.save.mockRejectedValueOnce(new IpcResultError('project-save-failed', projectSaveFailure({ name: WORKSPACE_MANIFEST_BUSY_ERROR_NAME }, 'save-project')))
    useProjectWindowLifecycle()
    deps.closeRequest?.({ requestId: 'close-busy' })
    await vi.waitFor(() => expect(deps.cancelled).toHaveBeenCalledWith('close-busy'))
    expect(shownReason()).toBe('studio.projectInUseElsewhere')
  })
  it.each([
    ['EBUSY', 'studio.projectSaveInUse'], ['EPERM', 'studio.projectSaveWriteDenied'], ['ENOSPC', 'studio.projectSaveDiskFull'],
  ])('keeps the window open and presents the actual %s save reason', async (code, key) => {
    deps.save.mockRejectedValueOnce(new IpcResultError('project-save-failed', projectSaveFailure({ code }, 'save-project')))
    useProjectWindowLifecycle()
    deps.closeRequest?.({ requestId: 'close-reason' })
    await vi.waitFor(() => expect(deps.cancelled).toHaveBeenCalledWith('close-reason'))
    expect(shownReason()).toBe(key)
    expect(deps.closed).not.toHaveBeenCalled()
  })
  it('lets the user leave anyway when the project can never be saved', async () => {
    deps.save.mockRejectedValue(new Error('disk denied'))
    const reclose = vi.fn(() => deps.closeRequest?.({ requestId: 'second' }))
    Object.assign(window, { close: reclose })
    useProjectWindowLifecycle()
    deps.closeRequest?.({ requestId: 'first' })
    await vi.waitFor(() => expect(deps.cancelled).toHaveBeenCalledWith('first'))
    blockedExit()!.leaveAnyway()
    await vi.waitFor(() => expect(deps.closed).toHaveBeenCalledExactlyOnceWith('second'))
    expect(deps.save).toHaveBeenCalledOnce()
    expect(deps.confirm).toHaveBeenCalledOnce()
  })
  it('keeps a failed reload in place and permits a later successful retry', async () => {
    deps.save.mockRejectedValueOnce(new Error('disk denied')).mockResolvedValueOnce(null)
    useProjectWindowLifecycle()
    reloadKey()
    await vi.waitFor(() => expect(blockedExit()?.trigger).toBe('hard-reload'))
    expect(deps.logReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ event: 'project-save-failed', fields: { trigger: 'hard-reload' } }))
    expect(deps.reload).not.toHaveBeenCalled()
    reloadKey()
    await vi.waitFor(() => expect(deps.reload).toHaveBeenCalledOnce())
  })
})
