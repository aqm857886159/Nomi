import fs from 'node:fs'
import path from 'node:path'
import { notifications } from '@mantine/notifications'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { buildWorld } from '../../tests/world'
import { copyOldUserData, listOldProjectFiles } from '../../tests/world/oldUserData.mjs'
import type { ProjectSaveCommand } from '../shared/contracts/projectSave'
import { createProject, readProject, readProjectAsync, saveProject } from './repository'
import { openWorkspaceFolder } from '../workspace/workspaceIpc'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { createWorkbenchProjectPersistenceService } from '../../src/workbench/project/projectPersistenceService'
import { persistActiveWorkbenchProjectNow } from '../../src/workbench/project/workbenchProjectSession'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'

/**
 * 全量旧版真实项目样本「打开 → 存 → 再打开」往返测试。
 *
 * 直接遍历 `listOldProjectFiles()`，不手写清单：每补进一个正式版的真实项目样本，
 * 本测试在每次合并前自动把它完整跑一遍：
 *   1. 打开不改盘、零错误、无未识别内容；
 *   2. 走真实持久化保存（改时间轴缩放触发整包落盘）；
 *   3. 重新打开核对节点、组框、分页与时间轴全部原样保留。
 */

const dirs = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: (name: string) => path.join(dirs.root, name),
    getAppPath: () => process.cwd(),
    getName: () => 'Nomi',
    getVersion: () => '0.26.0',
    on: () => undefined,
  },
}))

type SavedProject = {
  id: string
  revision?: number
  payload: Record<string, unknown>
}

const ALL_OLD_PROJECTS = listOldProjectFiles()

let folder = ''
const projectFile = () => path.join(folder, '.nomi', 'project.json')
const onDisk = () => fs.readFileSync(projectFile(), 'utf8')
const parsed = () => JSON.parse(onDisk()) as SavedProject
const releases: Array<() => Promise<void>> = []
const restores: Array<() => void> = []

const openFolder = () =>
  openWorkspaceFolder(
    { rootPath: folder, initialize: false },
    { createProject, selectedRootPaths: new Set([folder]), confirmInitialize: () => true, homedir: dirs.root },
  )

async function openProject(): Promise<{ errors: unknown[] }> {
  const errors: unknown[] = []
  for (const release of releases.splice(0)) await release()
  await openFolder()
  const service = createWorkbenchProjectPersistenceService({
    setActiveProject: () => {},
    isActiveProject: () => true,
  })
  const project = await service.hydrateProject(parsed().id, {
    signal: new AbortController().signal,
    assertCurrent: () => {},
    readProject: async (id) => ({ record: await readProjectAsync(id) }),
  })
  expect(project, `hydrateProject failed for ${folder}`).toBeTruthy()
  releases.push(
    service.bindProjectPersistence({
      project: project!,
      isHydrating: () => false,
      canPersist: () => true,
      onSaved: () => {},
      onSaveError: (error) => errors.push(error),
    }),
  )
  return { errors }
}

beforeEach(() => {
  const storage = new Map<string, string>()
  const save = async (id: string, command: ProjectSaveCommand) => ({
    ok: true,
    value: await saveProject(id, structuredClone(command)),
  })
  vi.stubGlobal('window', {
    nomiDesktop: {
      projects: { read: readProject, readAsync: readProjectAsync, listAsync: async () => [], save },
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    setTimeout,
    clearTimeout,
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
})

afterEach(async () => {
  vi.restoreAllMocks()
  for (const release of releases.splice(0)) await release()
  vi.unstubAllGlobals()
  for (const restore of restores.splice(0)) restore()
})

describe('全量历史版本真实项目样本往返（listOldProjectFiles）', () => {
  it('样本集包含 v0.25.2 与 v0.26.0 的真实项目', () => {
    const names = ALL_OLD_PROJECTS.map((item) => item.name)
    expect(names.some((name) => name.startsWith('v0.25.2-'))).toBe(true)
    expect(names.some((name) => name.startsWith('v0.26.0-'))).toBe(true)
  })

  it.each(ALL_OLD_PROJECTS)('$name：打开不写盘 → 保存 → 再打开内容不丢', async ({ file }) => {
    const tempRoot = makeTempDir('nomi-all-old-projects-')
    const copyDir = path.join(tempRoot, 'project')
    copyOldUserData(path.dirname(path.dirname(file)), copyDir)
    const world = buildWorld({ projects: [], builtinSeeds: false })
    dirs.root = world.rootDir
    restores.push(
      world.activate(),
      world.cleanup,
      () => fs.rmSync(tempRoot, { recursive: true, force: true }),
      () => notifications.clean(),
    )

    folder = copyDir
    const bytesBeforeOpen = onDisk()

    // 1. 首次打开：不写盘、无报错、无未读内容。
    const firstOpen = await openProject()
    expect(firstOpen.errors).toEqual([])
    expect(onDisk()).toBe(bytesBeforeOpen)
    expect(useWorkbenchStore.getState().unreadTimelineContent).toBeNull()
    expect(useGenerationCanvasStore.getState().unreadCanvasContent).toBeNull()

    const openedNodes = structuredClone(useGenerationCanvasStore.getState().nodes)
    const openedGroups = structuredClone(useGenerationCanvasStore.getState().groups)
    const openedTimeline = structuredClone(useWorkbenchStore.getState().timeline)

    // 2. 触发一次真实保存（改缩放推进 persistRevision 并落盘）。
    const nextScale = openedTimeline.scale === 2 ? 1.5 : 2
    const beforePersist = useWorkbenchStore.getState().persistRevision
    useWorkbenchStore.getState().setTimelineZoom(nextScale, 'user')
    expect(useWorkbenchStore.getState().persistRevision).toBeGreaterThan(beforePersist)
    await persistActiveWorkbenchProjectNow()
    expect(firstOpen.errors).toEqual([])

    // 3. 重新打开：核对节点、组框与时间轴（含新缩放）完整往返。
    const secondOpen = await openProject()
    expect(secondOpen.errors).toEqual([])
    expect(useWorkbenchStore.getState().unreadTimelineContent).toBeNull()
    expect(useGenerationCanvasStore.getState().unreadCanvasContent).toBeNull()
    expect(useGenerationCanvasStore.getState().nodes).toEqual(openedNodes)
    expect(useGenerationCanvasStore.getState().groups).toEqual(openedGroups)
    expect(useWorkbenchStore.getState().timeline).toEqual({ ...openedTimeline, scale: nextScale })
  })
})
