import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const deps = vi.hoisted(() => ({ changed: null as null | (() => void), version: 0 }))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => null }))
vi.mock('../generationCanvas/agent/shotVerifyStore', () => ({ useShotVerifyStore: { getState: () => ({ activateProject: vi.fn() }) } }))
vi.mock('../workbenchStore', () => ({ useWorkbenchStore: { getState: () => ({ persistRevision: 0, timeline: { version: 1, fps: 30, scale: 1, playheadFrame: 0, tracks: [], textClips: [] } }), subscribe: () => vi.fn() } }))
vi.mock('../generationCanvas/store/generationCanvasStore', () => ({ useGenerationCanvasStore: {
  getState: () => ({ persistRevision: deps.version, readDocumentSnapshot: () => ({ nodes: [], edges: [], groups: [], version: deps.version }) }),
  subscribe: (_selector: unknown, callback: () => void) => { deps.changed = callback; return vi.fn() },
} }))
import { clearActiveWorkbenchProjectSaveTarget, persistActiveWorkbenchProjectNow, subscribeWorkbenchProjectPersistence, type WorkbenchProjectSaveFn } from './workbenchProjectSession'
import type { WorkbenchProjectRecordV1 } from './projectRecordSchema'
beforeEach(() => { vi.useFakeTimers(); deps.version = 0; vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() }) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
describe('project persistence disposal', () => {
  it('reuses the latest durable receipt after React rebinds the project', async () => {
    const original = { id: 'p', revision: 14 } as WorkbenchProjectRecordV1
    const saved = { ...original, revision: 15 }
    const save = vi.fn().mockResolvedValue(saved)
    const options = {
      projectId: original.id, baseline: { savedRecord: original, workbenchRevision: 0, canvasRevision: 0 },
      isHydrating: () => false, canPersist: () => true, saveProject: save, onSaved: vi.fn(),
    }
    const first = subscribeWorkbenchProjectPersistence(options)
    deps.version++
    deps.changed?.()
    expect(await persistActiveWorkbenchProjectNow()).toBe(saved)
    await first()
    const rebound = subscribeWorkbenchProjectPersistence(options)
    try {
      expect(await persistActiveWorkbenchProjectNow()).toBe(saved)
      expect(save).toHaveBeenCalledOnce()
    } finally { await rebound() }
  })

  it('coalesces a newer explicit save into the same queue before acknowledging it', async () => {
    const versions: number[] = [], finish: Array<() => void> = []
    const save = vi.fn((_id: string, payload: unknown) => {
      versions.push((payload as { generationCanvas: { version: number } }).generationCanvas.version)
      return new Promise<WorkbenchProjectRecordV1>(resolve => { finish.push(() => resolve({ id: 'p' } as WorkbenchProjectRecordV1)) })
    })
    const dispose = subscribeWorkbenchProjectPersistence({ projectId: 'p', isHydrating: () => false, canPersist: () => true, saveProject: save, onSaved: vi.fn() })
    deps.version = 1; deps.changed?.(); await vi.advanceTimersByTimeAsync(700)
    deps.version = 2; deps.changed?.(); await vi.advanceTimersByTimeAsync(700)
    deps.version = 3; deps.changed?.()
    const explicit = persistActiveWorkbenchProjectNow()
    expect(versions).toEqual([1])
    finish[0](); await vi.advanceTimersByTimeAsync(0)
    expect(versions).toEqual([1, 3])
    finish[1](); await explicit
    await dispose()
    expect(versions.at(-1)).toBe(3)
  })

  it.each(['running', 'queued', 'debounced'] as const)('keeps the %s snapshot under its original project when hydration replaces the global store', async (phase) => {
    let active = true, hydrating = false
    const finish: Array<(record: WorkbenchProjectRecordV1) => void> = []
    const save = vi.fn<WorkbenchProjectSaveFn>(() => new Promise<WorkbenchProjectRecordV1>(resolve => { finish.push(resolve) }))
    const onSaved = vi.fn()
    const dispose = subscribeWorkbenchProjectPersistence({ projectId: 'old', isHydrating: () => hydrating, canPersist: () => active, saveProject: save, onSaved })
    deps.version = 1; deps.changed?.()
    if (phase !== 'debounced') await vi.advanceTimersByTimeAsync(700)
    if (phase === 'queued') { deps.version = 2; deps.changed?.(); await vi.advanceTimersByTimeAsync(700) }
    hydrating = true; active = false; deps.version = 99; deps.changed?.()
    const disposed = dispose()
    if (finish[0]) finish[0]({ id: 'old' } as WorkbenchProjectRecordV1)
    await vi.advanceTimersByTimeAsync(0)
    if (finish[1]) finish[1]({ id: 'old' } as WorkbenchProjectRecordV1)
    await disposed
    const versions = save.mock.calls.map(call => (call[1] as unknown as { generationCanvas: { version: number } }).generationCanvas.version)
    expect(versions).not.toContain(99)
    expect(versions.at(-1)).toBe(phase === 'queued' ? 2 : 1)
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('returns the final save receipt and captures queued changes before runtime release', async () => {
    const firstSaved = { id: 'p', revision: 8 } as WorkbenchProjectRecordV1
    const finalSaved = { ...firstSaved, revision: 9 }
    let finishFirst!: (record: WorkbenchProjectRecordV1) => void
    let finishLast!: (record: WorkbenchProjectRecordV1) => void
    const save = vi.fn<WorkbenchProjectSaveFn>()
      .mockReturnValueOnce(new Promise<WorkbenchProjectRecordV1>(resolve => { finishFirst = resolve }))
      .mockReturnValueOnce(new Promise<WorkbenchProjectRecordV1>(resolve => { finishLast = resolve }))
    const onSaved = vi.fn()
    const dispose = subscribeWorkbenchProjectPersistence({ projectId: 'p', isHydrating: () => false, canPersist: () => true, saveProject: save, onSaved })
    deps.version = 1; deps.changed?.(); await vi.advanceTimersByTimeAsync(700)
    deps.version = 2; deps.changed?.()
    const done = vi.fn()
    const disposed = dispose().then(done)
    try {
      expect(save).toHaveBeenCalledTimes(1)
      expect(done).not.toHaveBeenCalled()
      finishFirst(firstSaved)
      await vi.advanceTimersByTimeAsync(0)
      expect(save).toHaveBeenCalledTimes(2)
      expect(save.mock.calls[1]).toEqual([
        'p', expect.objectContaining({ generationCanvas: expect.objectContaining({ version: 2 }) }),
        { previousRecord: firstSaved },
      ])
      expect(done).not.toHaveBeenCalled()
    } finally {
      // Even a failed assertion must let this subscription finish its own queue.
      finishFirst(firstSaved)
      finishLast(finalSaved)
      await disposed
    }
    expect(save).toHaveBeenCalledTimes(2)
    expect(done).toHaveBeenCalledOnce()
    expect(onSaved).toHaveBeenCalledOnce()
    expect(onSaved).toHaveBeenCalledWith(finalSaved)
  })
  it('rejects an explicit exit when its final snapshot cannot be saved', async () => {
    const failure = new Error('save failed')
    const onSaveError = vi.fn()
    const save = vi.fn().mockRejectedValue(failure)
    const dispose = subscribeWorkbenchProjectPersistence({ projectId: 'p', isHydrating: () => false, canPersist: () => true, saveProject: save, onSaved: vi.fn(), onSaveError })
    deps.changed?.()
    await expect(dispose()).rejects.toBe(failure)
    expect(onSaveError).toHaveBeenCalledWith(failure)
    save.mockResolvedValue({ id: 'p' })
    await persistActiveWorkbenchProjectNow()
  })
  it('makes close or reload wait for the library exit save receipt after disposal starts', async () => {
    let finish!: (record: WorkbenchProjectRecordV1) => void
    const save = vi.fn(() => new Promise<WorkbenchProjectRecordV1>(resolve => { finish = resolve }))
    const dispose = subscribeWorkbenchProjectPersistence({ projectId: 'p', isHydrating: () => false, canPersist: () => true, saveProject: save, onSaved: vi.fn() })
    deps.version = 1; deps.changed?.()
    const leaving = dispose()
    const acknowledged = vi.fn()
    const closing = persistActiveWorkbenchProjectNow().then(acknowledged)
    await vi.advanceTimersByTimeAsync(0)
    expect(acknowledged).not.toHaveBeenCalled()
    finish({ id: 'p' } as WorkbenchProjectRecordV1)
    await Promise.all([leaving, closing])
    expect(acknowledged).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledOnce()
  })
  it('propagates a failed library save to an overlapping close without publishing a late scope receipt', async () => {
    let reject!: (error: Error) => void
    let active = true
    const onSaved = vi.fn(), onSaveError = vi.fn()
    const failure = new Error('disk denied')
    const save = vi.fn().mockImplementationOnce(() => new Promise((_resolve, no) => { reject = no })).mockResolvedValueOnce({ id: 'old' })
    const dispose = subscribeWorkbenchProjectPersistence({ projectId: 'old', isHydrating: () => false, canPersist: () => active, saveProject: save, onSaved, onSaveError })
    deps.changed?.()
    const leaving = dispose().catch(error => error)
    const closing = persistActiveWorkbenchProjectNow().catch(error => error)
    active = false
    reject(failure)
    expect(await leaving).toBe(failure)
    expect(await closing).toBe(failure)
    expect(onSaved).not.toHaveBeenCalled()
    expect(onSaveError).toHaveBeenCalledWith(failure)
    await persistActiveWorkbenchProjectNow()
  })
  it('retains the write receipt when hydration clears the active target before old subscription disposal', async () => {
    let finish!: (record: WorkbenchProjectRecordV1) => void
    let active = true
    const save = vi.fn(() => new Promise<WorkbenchProjectRecordV1>(resolve => { finish = resolve }))
    const dispose = subscribeWorkbenchProjectPersistence({ projectId: 'old', isHydrating: () => !active, canPersist: () => active, saveProject: save, onSaved: vi.fn() })
    deps.version = 1; deps.changed?.(); await vi.advanceTimersByTimeAsync(700)
    active = false; deps.version = 99; clearActiveWorkbenchProjectSaveTarget()
    const acknowledged = vi.fn()
    const closing = persistActiveWorkbenchProjectNow().then(acknowledged)
    await vi.advanceTimersByTimeAsync(0)
    expect(acknowledged).not.toHaveBeenCalled()
    finish({ id: 'old' } as WorkbenchProjectRecordV1)
    await closing; await dispose()
    expect(save).toHaveBeenCalledOnce()
  })

  it('dispatches unload save synchronously with previousRecord hint before debounce fires', async () => {
    const listeners: Record<string, () => void> = {}
    vi.stubGlobal('window', {
      addEventListener: (name: string, fn: () => void) => { listeners[name] = fn },
      removeEventListener: vi.fn(),
    })
    const original = { id: 'p', revision: 7 } as WorkbenchProjectRecordV1
    const save = vi.fn().mockResolvedValue({ ...original, revision: 8 })
    const dispose = subscribeWorkbenchProjectPersistence({
      projectId: 'p',
      baseline: { savedRecord: original, workbenchRevision: 0, canvasRevision: 0 },
      isHydrating: () => false,
      canPersist: () => true,
      saveProject: save,
      onSaved: vi.fn(),
    })
    deps.version = 5
    deps.changed?.()
    expect(save).not.toHaveBeenCalled()
    listeners.beforeunload?.()
    // Must invoke saveProject synchronously inside beforeunload without waiting for debounce or microtasks.
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0]?.[2]).toEqual({ previousRecord: original })
    await dispose()
  })

  it('queues pagehide/beforeunload saves behind an in-flight save with fresh receipt and surfaces disk errors', async () => {
    const listeners: Record<string, () => void> = {}
    vi.stubGlobal('window', {
      addEventListener: (name: string, fn: () => void) => { listeners[name] = fn },
      removeEventListener: vi.fn(),
    })
    const original = { id: 'p', revision: 7 } as WorkbenchProjectRecordV1
    const firstSaved = { ...original, revision: 8 }
    let resolveFirst!: (record: WorkbenchProjectRecordV1) => void
    let rejectSecond!: (error: Error) => void
    const onSaveError = vi.fn()
    const save = vi.fn()
      .mockImplementationOnce(() => new Promise<WorkbenchProjectRecordV1>((resolve) => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise<WorkbenchProjectRecordV1>((_resolve, reject) => { rejectSecond = reject }))
    const dispose = subscribeWorkbenchProjectPersistence({
      projectId: 'p',
      baseline: { savedRecord: original, workbenchRevision: 0, canvasRevision: 0 },
      isHydrating: () => false,
      canPersist: () => true,
      saveProject: save,
      onSaved: vi.fn(),
      onSaveError,
    })

    // Start in-flight debounced save #1 (revision 7 -> 8).
    deps.version = 1
    deps.changed?.()
    await vi.advanceTimersByTimeAsync(700)
    expect(save).toHaveBeenCalledTimes(1)

    // Edit #2 happens while save #1 is still in flight, then pagehide fires.
    deps.version = 2
    deps.changed?.()
    listeners.pagehide?.()

    // Must NOT fire an unqueued parallel saveProject call while save #1 is still running.
    expect(save).toHaveBeenCalledTimes(1)

    // Once save #1 lands revision 8, the queued unload save runs with fresh previousRecord=revision 8.
    resolveFirst(firstSaved)
    await vi.advanceTimersByTimeAsync(0)
    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[1]?.[2]).toEqual({ previousRecord: firstSaved })

    // A close-time disk error on the queued unload save must NOT be swallowed.
    const leaving = dispose().catch((error: unknown) => error)
    const diskError = Object.assign(new Error('ENOSPC: disk full'), { code: 'ENOSPC' })
    rejectSecond(diskError)
    await vi.advanceTimersByTimeAsync(0)
    expect(await leaving).toBe(diskError)
    expect(onSaveError).toHaveBeenCalledWith(diskError)
  })
})
