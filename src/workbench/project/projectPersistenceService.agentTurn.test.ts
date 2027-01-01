import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkbenchProjectRecordV1 } from './projectRecordSchema'

const deps = vi.hoisted(() => ({ read: vi.fn(), rename: vi.fn(), save: vi.fn(), restore: vi.fn(), readTail: vi.fn(), replay: vi.fn(), releaseWrites: vi.fn(), upgrade: vi.fn() }))
vi.mock('../library/localProjectStore', () => ({ openLocalProject: deps.read, saveLocalProject: deps.save, renameLocalProject: deps.rename }))
vi.mock('./projectMediaMigration', () => ({ upgradeWorkbenchProjectMediaUrls: deps.upgrade, backfillCanvasMediaDimensions: async (value: unknown) => value, normalizeLegacyImageAssetKinds: (value: unknown) => value }))
vi.mock('./projectCategoryMigration', () => ({ migrateProjectRecord: (record: unknown) => ({ record, diagnostic: { alreadyMigrated: true } }) }))
vi.mock('./projectV51ToV60Migration', () => ({ migrateProjectV51ToV60: (record: unknown) => ({ record }) }))
vi.mock('./workbenchProjectSession', () => ({ takeUnsavedDraft: () => null,
  clearActiveWorkbenchProjectSaveTarget: vi.fn(), restoreWorkbenchProjectPayload: deps.restore,
  releaseRecoveredProjectWrites: deps.releaseWrites,
  readCanvasRecoveryTail: deps.readTail, replayCanvasRecoveryTail: deps.replay, subscribeWorkbenchProjectPersistence: vi.fn(),
}))
import { createWorkbenchProjectPersistenceService } from './projectPersistenceService'
import { createDefaultWorkbenchProjectPayload } from './projectRecordSchema'
import { useShotVerifyStore } from '../generationCanvas/agent/shotVerifyStore'

beforeEach(() => {
  vi.clearAllMocks()
  deps.readTail.mockResolvedValue([])
  deps.upgrade.mockImplementation(async (value: unknown) => value)
})
afterEach(() => {
  useShotVerifyStore.getState().clear()
})

describe('project hydration invalidates Agent ownership before asynchronous work', () => {
  it('does not publish an outgoing save after another project becomes active', async () => {
    const record = { id: 'A', name: 'A', version: 1 as const, createdAt: 1, updatedAt: 1, revision: 1, savedAt: 1, payload: createDefaultWorkbenchProjectPayload() }
    let active = 'A'
    let release!: (value: unknown) => void
    deps.rename.mockReturnValueOnce(new Promise(resolve => { release = resolve }))
    const setActiveProject = vi.fn()
    const service = createWorkbenchProjectPersistenceService({ setActiveProject, isActiveProject: id => active === id })
    const saving = service.renameInSession(record, 'Renamed')
    active = 'B'
    const receipt = { kind: 'rename', id: 'A', name: 'Renamed', revision: 2, parentRevision: 1 }
    release(receipt)
    await expect(saving).resolves.toEqual(receipt)
    expect(deps.save).not.toHaveBeenCalled()
    expect(setActiveProject).not.toHaveBeenCalled()
  })

  it('clears review ownership before reading, and any review begun during hydration before projecting', async () => {
    useShotVerifyStore.getState().activateProject('A')
    const oldVerify = useShotVerifyStore.getState().beginVerify('A')
    let release!: (value: WorkbenchProjectRecordV1) => void
    let releaseTail!: () => void
    const tail: never[] = []
    deps.read.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
    deps.readTail.mockImplementationOnce(() => new Promise((resolve) => { releaseTail = () => resolve(tail) }))
    const setActiveProject = vi.fn()
    const service = createWorkbenchProjectPersistenceService({ setActiveProject, isActiveProject: () => true })
    const guard = { signal: new AbortController().signal, assertCurrent: vi.fn(), readProject: vi.fn() }
    const loading = service.hydrateProject('B', guard)
    expect(useShotVerifyStore.getState().isVerifyCurrent(oldVerify, 'A')).toBe(false)
    const duringVerify = useShotVerifyStore.getState().beginVerify('A')
    deps.restore.mockImplementationOnce(() => {
      expect(useShotVerifyStore.getState().isVerifyCurrent(duringVerify, 'A')).toBe(false)
    })
    release({ id: 'B', name: 'B', version: 1, createdAt: 1, updatedAt: 1, revision: 1, savedAt: 1, payload: createDefaultWorkbenchProjectPayload() })
    await vi.waitFor(() => expect(deps.readTail).toHaveBeenCalledOnce())
    // 尾巴还没读到：画布不能先换上存盘的那份，不然这段空子里落进来的写入会被尾巴盖掉。
    expect(deps.restore).not.toHaveBeenCalled()
    const tailVerify = useShotVerifyStore.getState().beginVerify('A')
    releaseTail()
    await loading
    expect(deps.restore).toHaveBeenCalledOnce()
    expect(useShotVerifyStore.getState().isVerifyCurrent(tailVerify, 'A')).toBe(false)
    expect(deps.replay).toHaveBeenCalledWith('B', expect.anything(), tail)
    expect(deps.releaseWrites).toHaveBeenCalledWith(expect.objectContaining({ id: 'B' }), tail)
    // The outer Surface coordinator owns the one active publish immediately
    // before commit; persistence restore must not publish a second time.
    expect(setActiveProject).not.toHaveBeenCalled()
  })

  it.each(['project', 'tail'] as const)('checks the hydration epoch after the async %s read and before restoring any global project state', async superseded => {
    const project = {
      id: 'B', name: 'B', version: 1, createdAt: 1, updatedAt: 1, revision: 1, savedAt: 1,
      payload: createDefaultWorkbenchProjectPayload(),
    }
    let current = true
    deps.read.mockImplementationOnce(async () => {
      if (superseded === 'project') current = false
      return project
    })
    if (superseded === 'tail') deps.readTail.mockImplementationOnce(async () => {
      current = false
      return []
    })
    const guard = {
      signal: new AbortController().signal,
      readProject: vi.fn(),
      assertCurrent: vi.fn(() => {
        if (!current) throw new Error('project_hydration_superseded')
      }),
    }
    const setActiveProject = vi.fn()
    const service = createWorkbenchProjectPersistenceService({ setActiveProject, isActiveProject: () => true })

    await expect(service.hydrateProject('B', guard)).rejects.toThrow('project_hydration_superseded')
    expect(deps.restore).not.toHaveBeenCalled()
    expect(deps.replay).not.toHaveBeenCalled()
    expect(deps.releaseWrites).not.toHaveBeenCalled()
    expect(setActiveProject).not.toHaveBeenCalled()
  })
})
