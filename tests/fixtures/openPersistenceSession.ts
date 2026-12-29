import fs from 'node:fs'
import { onTestFinished, vi } from 'vitest'
import type { ProjectSaveCommand } from '../../electron/shared/contracts/projectSave'
import { appendEvents, readRecoveryTail, resetEventLogStateForTests, setEventLogProjectDirResolverForTests } from '../../electron/events/eventLogRepository'
import { listWorkspaceProjects, readWorkspaceProject, saveWorkspaceProject } from '../../electron/workspace/workspaceRepository'
import { setCanvasEventProjectIdProvider } from '../../src/workbench/generationCanvas/events/canvasEventEmitter'
import { createWorkbenchProjectPersistenceService } from '../../src/workbench/project/projectPersistenceService'
import type { WorkbenchProjectRecordV1 } from '../../src/workbench/project/projectRecordSchema'
import { openFixtureWorld } from './readonlyOpenProjects'

export async function openPersistenceFixture(letter: 'A' | 'B' | 'C', beforeBind?: () => void, prepare?: (record: WorkbenchProjectRecordV1, rootPath: string) => void) {
  const { world, projects } = openFixtureWorld()
  onTestFinished(() => {
    setCanvasEventProjectIdProvider(() => null)
    resetEventLogStateForTests()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    world.cleanup()
  })
  const project = projects.find(entry => entry.name.startsWith('项目' + letter))!
  const deps = { settingsRoot: world.settingsDir, defaultProjectsRoot: world.projectsDir }
  const bytes = () => fs.readFileSync(project.file, 'utf8')
  vi.stubEnv('NOMI_SETTINGS_DIR', world.settingsDir)
  vi.stubEnv('NOMI_PROJECTS_DIR', world.projectsDir)
  if (prepare) {
    const record = project.read()
    prepare(record, project.rootPath)
    await saveWorkspaceProject(project.id, { kind: 'content', baseRevision: record.revision ?? 0, payload: record.payload }, deps)
  }
  const originalBytes = bytes()
  const readDisk = project.read
  const original = readDisk()
  const { id } = original
  const read = vi.fn((projectId: string) => readWorkspaceProject(projectId, deps))
  const readAsync = vi.fn(async (projectId: string) => readWorkspaceProject(projectId, deps))
  const save = vi.fn(async (projectId: string, input: ProjectSaveCommand) => ({
    ok: true, value: await saveWorkspaceProject(projectId, input, deps),
  }))
  const events = {
    recoveryTail: vi.fn(async (owner: string, afterSeq: number) => readRecoveryTail(owner, afterSeq)),
    append: vi.fn(async (owner: string, batch: Parameters<typeof appendEvents>[1]) => ({
      lastSeq: appendEvents(owner, batch).at(-1)?.seq ?? 0,
    })),
  }
  setEventLogProjectDirResolverForTests(owner => projects.find(entry => entry.id === owner)?.rootPath ?? null)
  setCanvasEventProjectIdProvider(() => id)
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    localStorage: { getItem: () => null, setItem: vi.fn() },
    nomiDesktop: { events, projects: {
      read, readAsync,
      save, listAsync: () => listWorkspaceProjects(deps),
    } },
  }))
  const service = createWorkbenchProjectPersistenceService({ setActiveProject: vi.fn(), isActiveProject: () => true })
  const guard = {
    signal: new AbortController().signal, assertCurrent: () => {},
    readProject: async (projectId: string) => ({ record: readWorkspaceProject(projectId, deps) }),
  }
  const hydrated = await service.hydrateProject(id, guard)
  if (!hydrated) throw new Error('fixture failed to open')
  const bind = (next?: WorkbenchProjectRecordV1) => service.bindProjectPersistence({
    project: next ?? hydrated, isHydrating: () => false, canPersist: () => true, onSaved: vi.fn(), onSaveError: vi.fn(),
  })
  beforeBind?.()
  return { dispose: bind(), service, hydrated, guard, projects, rootPath: project.rootPath, read, original, originalBytes, readDisk, readAsync, bytes, save, bind, events,
    reopen: () => service.hydrateProject(id, guard) }
}
