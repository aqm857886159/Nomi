import fs from 'node:fs'
import path from 'node:path'
import { notifications } from '@mantine/notifications'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { buildWorld, seedOldUserData } from '../../tests/world'
import { createProject, readProject, readProjectAsync, saveProject } from './repository'
import { openWorkspaceFolder } from '../workspace/workspaceIpc'
import type { GenerationCanvasSnapshot } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { createWorkbenchProjectPersistenceService } from '../../src/workbench/project/projectPersistenceService'
import { persistActiveWorkbenchProjectNow } from '../../src/workbench/project/workbenchProjectSession'
import type { TimelineState } from '../../src/workbench/timeline/timelineTypes'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'

/**
 * 0.25.1 旧项目 open → save → reopen 往返集成测试。
 *
 * 数据来源说明（不修改仓库既有 fixture，不伪造二进制抓包）：
 * - 仓库 `tests/fixtures/old-user-data/projects/` 中目前没有单个由 0.25.1 二进制一次性同时抓出
 *   「非空 groups + 非空 timeline 片段」的项目目录。
 * - 本测试在临时目录里**组合两份真实的 v0.25.1 fixture 载荷**：
 *   1) 画布 `nodes`（11 个，含 2 个带 `shotIndex` 的分镜节点与资产/文本/画板节点）与 `groups`（1 个）
 *      以及对应 `assets/` 来自 `v0.25.1-canvas-log-damage-edits`；
 *   2) 时间轴 `timeline`（3 条轨道共 8 个片段、3 条字幕、1 条转场）来自 `v0.25.1-timeline`。
 * - 若后续仍希望覆盖「单个 0.25.1 真实二进制抓出同时含节点/组框/时间轴」的目录，需单独用 0.25.1 真窗口抓取一份。
 */

const dirs = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: (name: string) => path.join(dirs.root, name),
    getAppPath: () => process.cwd(),
    getName: () => 'Nomi',
    getVersion: () => '0.25.1',
    on: () => undefined,
  },
}))

type SavedProject = {
  id: string
  payload: Record<string, unknown> & {
    timeline: TimelineState
    generationCanvas: GenerationCanvasSnapshot
  }
}

let folder = ''
const projectFile = () => path.join(folder, '.nomi', 'project.json')
const onDisk = () => fs.readFileSync(projectFile(), 'utf8')
const parsed = () => JSON.parse(onDisk()) as SavedProject
const originals = () => fs.readdirSync(path.join(folder, '.nomi')).filter((name) => name.includes('original')).sort()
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

async function saveViaScale(scale: number): Promise<void> {
  const before = useWorkbenchStore.getState().persistRevision
  useWorkbenchStore.getState().setTimelineZoom(scale, 'user')
  expect(useWorkbenchStore.getState().persistRevision, '触发保存的缩放变更未推进 persistRevision').toBeGreaterThan(before)
  await persistActiveWorkbenchProjectNow()
}

beforeEach(() => {
  const storage = new Map<string, string>()
  const save = async (id: string, record: unknown) => ({ ok: true, value: await saveProject(id, structuredClone(record)) })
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

describe('v0.25.1 旧项目组合载荷往返（nodes + groups + timeline）', () => {
  it('open → save → reopen 两次后，节点、组框与时间轴片段全部原样保留', async () => {
    const edits = seedOldUserData('projects/v0.25.1-canvas-log-damage-edits')
    const timelineRoot = makeTempDir('nomi-v0251-timeline-')
    fs.mkdirSync(path.join(timelineRoot, 'old-user', 'userData'), { recursive: true })
    const timelineSeed = seedOldUserData('projects/v0.25.1-timeline', { rootDir: timelineRoot })
    const world = buildWorld({ projects: [], builtinSeeds: false })
    dirs.root = world.rootDir
    restores.push(
      world.activate(),
      world.cleanup,
      edits.cleanup,
      timelineSeed.cleanup,
      () => fs.rmSync(timelineRoot, { recursive: true, force: true }),
      () => notifications.clean(),
    )

    folder = path.join(edits.projectsDir, 'canvas-log-damage-edits')
    const timelineFixture = JSON.parse(
      fs.readFileSync(path.join(timelineRoot, 'old-user', 'project', '.nomi', 'project.json'), 'utf8'),
    ) as SavedProject
    const expectedTimeline = timelineFixture.payload.timeline

    // 在临时目录中把真实 v0.25.1 时间轴载荷合入真实 v0.25.1 画布（含节点与组框）项目中。
    await openFolder()
    const baseRecord = parsed()
    const expectedGroups = structuredClone(baseRecord.payload.generationCanvas.groups)
    const expectedCategories = structuredClone(baseRecord.payload.categories)
    expect(baseRecord.payload.generationCanvas.nodes).toHaveLength(11)
    expect(expectedGroups).toHaveLength(1)
    expect(expectedTimeline.tracks.flatMap((track) => track.clips)).toHaveLength(8)
    expect(expectedTimeline.textClips).toHaveLength(3)

    await saveProject(baseRecord.id, {
      ...baseRecord,
      payload: {
        ...baseRecord.payload,
        timeline: structuredClone(expectedTimeline),
      },
    })

    const bytesBeforeOpen = onDisk()

    // 1. 首次打开：不写盘、无未来版本误报，画布修复后的节点/组框与时间轴全部到位。
    //    说明：内存态打开时把 image/video 轨道 type 归一为 'visual'，磁盘保存时核对是否保留原始轨道与全部片段字段。
    const firstOpen = await openProject()
    expect(firstOpen.errors).toEqual([])
    expect(onDisk()).toBe(bytesBeforeOpen)
    expect(useWorkbenchStore.getState().unreadTimelineContent).toBeNull()
    expect(useGenerationCanvasStore.getState().unreadCanvasContent).toBeNull()

    const openedNodes = structuredClone(useGenerationCanvasStore.getState().nodes)
    const openedGroups = structuredClone(useGenerationCanvasStore.getState().groups)
    const openedTimeline = structuredClone(useWorkbenchStore.getState().timeline)

    expect(openedNodes).toHaveLength(11)
    expect(openedNodes.map((node) => ({ id: node.id, kind: node.kind, categoryId: node.categoryId, shotIndex: node.shotIndex }))).toEqual(
      baseRecord.payload.generationCanvas.nodes.map((node) => ({
        id: node.id,
        kind: node.kind,
        categoryId: node.categoryId,
        shotIndex: node.shotIndex,
      })),
    )
    expect(openedGroups).toEqual(expectedGroups)
    expect(openedTimeline.tracks.map((track) => ({ id: track.id, label: track.label, clips: track.clips }))).toEqual(
      expectedTimeline.tracks.map((track) => ({ id: track.id, label: track.label, clips: track.clips })),
    )
    expect(openedTimeline.textClips).toEqual(expectedTimeline.textClips)
    expect(openedTimeline.transitions).toEqual(expectedTimeline.transitions)

    // 2. 首次保存（仅改缩放触发整包落盘）→ 重开核对。
    await saveViaScale(2)
    expect(originals()).toEqual([])
    const savedOnce = parsed().payload
    expect(savedOnce.generationCanvas.nodes).toEqual(openedNodes)
    expect(savedOnce.generationCanvas.groups).toEqual(expectedGroups)
    expect(savedOnce.timeline.tracks).toEqual(expectedTimeline.tracks)
    expect(savedOnce.timeline.textClips).toEqual(expectedTimeline.textClips)
    expect(savedOnce.timeline.transitions).toEqual(expectedTimeline.transitions)
    expect(savedOnce.categories).toEqual(expectedCategories)

    const secondOpen = await openProject()
    expect(secondOpen.errors).toEqual([])
    expect(useWorkbenchStore.getState().unreadTimelineContent).toBeNull()
    expect(useGenerationCanvasStore.getState().unreadCanvasContent).toBeNull()
    expect(useGenerationCanvasStore.getState().nodes).toEqual(openedNodes)
    expect(useGenerationCanvasStore.getState().groups).toEqual(expectedGroups)
    expect(useWorkbenchStore.getState().timeline).toEqual({ ...openedTimeline, scale: 2 })

    // 3. 再次保存（将缩放还原为原始值 1）→ 第三次打开核对完整往返。
    await saveViaScale(expectedTimeline.scale)
    expect(originals()).toEqual([])
    const savedTwice = parsed().payload
    expect(savedTwice.generationCanvas.nodes).toEqual(openedNodes)
    expect(savedTwice.generationCanvas.groups).toEqual(expectedGroups)
    expect(savedTwice.timeline).toEqual(expectedTimeline)
    expect(savedTwice.categories).toEqual(expectedCategories)

    const thirdOpen = await openProject()
    expect(thirdOpen.errors).toEqual([])
    expect(useGenerationCanvasStore.getState().nodes).toEqual(openedNodes)
    expect(useGenerationCanvasStore.getState().groups).toEqual(expectedGroups)
    expect(useWorkbenchStore.getState().timeline).toEqual(openedTimeline)
  })
})
