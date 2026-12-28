import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { projectSaveRequestSchema, type ProjectSaveCommand } from '../../../electron/shared/contracts/projectSave'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createWorkbenchProjectPersistenceService } from './projectPersistenceService'
import { createProjectRecord } from './projectNormalize'

// 真实打开取得编辑基线，再走保存队列和渲染端仓库。只替换桌面桥另一端的磁盘。
const PROJECT_ID = 'project-autosave'
const root = '/fixture/project-autosave'
const disk = new Map<string, Record<string, unknown>>()
const sentToMain: ProjectSaveCommand[] = []
const read = (id: string) => disk.get(id) ?? null
async function save(id: string, input: unknown) {
  const [, command] = projectSaveRequestSchema.parse([id, input])
  sentToMain.push(command)
  const existing = disk.get(id)!
  if (command.kind !== 'content' || command.baseRevision !== existing.revision) throw new Error('project_binding_stale')
  const next = { ...existing, payload: command.payload, revision: command.baseRevision + 1 }
  disk.set(id, next)
  return { ok: true, value: next }
}

function seedDisk(name: string) {
  const base = createProjectRecord({ id: PROJECT_ID, name, createdAt: 1, updatedAt: 1 })
  disk.set(PROJECT_ID, {
    ...base, id: PROJECT_ID, name, nativeDirectoryInstance: 'a'.repeat(64), thumbStyle: 'warm', seedKey: 'seed-a', revision: 1, lastKnownRootPath: root,
    immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1,
  })
}

async function openAndAutosaveAfter(otherPathRenamesTo: string | null) {
  const service = createWorkbenchProjectPersistenceService({ setActiveProject: vi.fn(), isActiveProject: () => true })
  const project = await service.hydrateProject(PROJECT_ID, {
    signal: new AbortController().signal, assertCurrent: () => {},
    readProject: async id => ({ record: read(id) }),
  })
  if (!project) throw new Error('fixture failed to open')
  const onSaved = vi.fn(), onSaveError = vi.fn()
  const unbind = service.bindProjectPersistence({
    project, isHydrating: () => false, canPersist: () => true, onSaved, onSaveError,
  })
  try {
    // 单独考察字段归属：保持基线不变。另一路真实写入升版的拒绝由真盘测试覆盖。
    if (otherPathRenamesTo) disk.set(PROJECT_ID, { ...disk.get(PROJECT_ID)!, name: otherPathRenamesTo })
    useGenerationCanvasStore.getState().commitPersistedChange()
    await vi.advanceTimersByTimeAsync(800)
    expect(onSaveError).not.toHaveBeenCalled()
    expect(onSaved).toHaveBeenCalledOnce()
  } finally {
    await unbind()
  }
  return { onSaved }
}

describe('autosave never owns the project name', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    disk.clear()
    sentToMain.length = 0
    vi.stubGlobal('window', Object.assign(new EventTarget(), {
      localStorage: { setItem: vi.fn(), getItem: vi.fn() },
      nomiDesktop: { projects: { read, readAsync: async (id: string) => read(id), save, listAsync: async () => [...disk.values()] } },
    }))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps a rename made by another path after the project was opened', async () => {
    seedDisk('Old name')
    const { onSaved } = await openAndAutosaveAfter('Renamed elsewhere')
    expect(sentToMain).toHaveLength(1)
    expect(disk.get(PROJECT_ID)?.name).toBe('Renamed elsewhere')
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ name: 'Renamed elsewhere' }))
  })

  it('still saves content and keeps the summary fields it does not own', async () => {
    seedDisk('Same name')
    await openAndAutosaveAfter(null)
    const saved = disk.get(PROJECT_ID)!
    expect(saved.name).toBe('Same name')
    expect(saved.revision).toBe(2)
    expect(saved).toMatchObject({ thumbStyle: 'warm', seedKey: 'seed-a' })
  })

  it('an autosave record sent to main carries no name at all', async () => {
    seedDisk('Old name')
    await openAndAutosaveAfter(null)
    expect(sentToMain).toHaveLength(1)
    expect(sentToMain[0]).toMatchObject({
      kind: 'content', baseRevision: 1, expectedRootPath: root, expectedRootInstance: 'a'.repeat(64),
      expectedBinding: { projectId: PROJECT_ID, immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 },
    })
    expect(sentToMain[0]).not.toHaveProperty('id')
    expect(sentToMain[0]).not.toHaveProperty('name')
  })
})
