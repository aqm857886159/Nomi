import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { notifications } from '@mantine/notifications'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { buildWorld, seedOldUserData } from '../../tests/world'
import type { ProjectSaveCommand } from '../shared/contracts/projectSave'
import { createProject, readProject, readProjectAsync, saveProject } from './repository'
import { keepTimelineVersion, listTimelineVersions, readTimelineVersion } from './timelineVersions'
import { openWorkspaceFolder } from '../workspace/workspaceIpc'
import type { GenerationCanvasNode, GenerationCanvasSnapshot, GenerationNodeRunRecord } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { regionEditView } from '../../src/workbench/generationCanvas/regionEdit/regionEditView'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { createWorkbenchProjectPersistenceService } from '../../src/workbench/project/projectPersistenceService'
import { persistActiveWorkbenchProjectNow } from '../../src/workbench/project/workbenchProjectSession'
import { saveTimeline } from '../../src/workbench/timeline/kernel/timelineSavedForm'
import type { TimelineState } from '../../src/workbench/timeline/timelineTypes'
import { goBackToCut } from '../../src/workbench/timeline/versions/goBackToCut'
import { settleTimelineVersions } from '../../src/workbench/timeline/versions/timelineVersionKeeper'
import { recentVersions } from '../../src/workbench/timeline/versions/timelineVersionLines'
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
  revision?: number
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
  const save = async (id: string, command: ProjectSaveCommand) => ({ ok: true, value: await saveProject(id, structuredClone(command)) })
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

it('旧项目重号连线只在内存拆开，保留后来已占的编号，编辑保存后两条线仍可分别删除', async () => {
  const edits = seedOldUserData('projects/v0.25.1-canvas-log-damage-edits')
  const world = buildWorld({ projects: [], builtinSeeds: false })
  dirs.root = world.rootDir
  restores.push(world.activate(), world.cleanup, edits.cleanup, () => notifications.clean())
  folder = path.join(edits.projectsDir, 'canvas-log-damage-edits')
  await openFolder()
  const record = parsed()
  const canvas = record.payload.generationCanvas
  const [source, other] = canvas.nodes.filter(node => node.kind === 'asset').map(node => node.id)
  const target = canvas.nodes.find(node => node.kind === 'image')!.id
  const id = `edge-${source}-${target}`
  const duplicate = { id, source, target, mode: 'reference' as const, order: 1, futureField: 'keep' }
  const reserved = { id: `${id}::1`, source: other, target, mode: 'reference' as const, order: 2 }
  canvas.edges = [
    { id, source, target, mode: 'character_ref', order: 0 },
    duplicate,
    reserved,
  ]
  await saveProject(record.id, { kind: 'content', baseRevision: record.revision ?? 0, payload: record.payload })
  expect(parsed().payload.generationCanvas.edges).toEqual(canvas.edges)
  const hash = () => createHash('sha256').update(fs.readFileSync(projectFile())).digest('hex')
  const before = hash()
  const first = await openProject()
  const store = () => useGenerationCanvasStore.getState()
  const opened = store().edges
  const unrecognized = store().unreadCanvasContent?.unrecognized
  expect(unrecognized).toContain('futureField')
  await persistActiveWorkbenchProjectNow()
  expect(hash()).toBe(before)
  expect(opened).toEqual([canvas.edges[0], { ...canvas.edges[1], id: expect.any(String) }, reserved])
  expect(new Set(opened.map(edge => edge.id)).size).toBe(3)

  await saveViaScale(2)
  expect(first.errors).toEqual([])
  expect(parsed().payload.generationCanvas.edges).toEqual(opened)
  const second = await openProject()
  expect(store().edges).toEqual(opened)
  expect(store().unreadCanvasContent?.unrecognized).toBe(unrecognized)
  store().disconnectEdge(opened[0].id)
  await persistActiveWorkbenchProjectNow()
  expect(second.errors).toEqual([])
  expect(parsed().payload.generationCanvas.edges).toEqual([opened[1], reserved])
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
      kind: 'content', baseRevision: baseRecord.revision ?? 0,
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
    // 内存里黑边按画幅分开记，换回文件的写法再比。不给它原文件，内存里丢了哪个字段，这里就少哪个。
    expect(saveTimeline(openedTimeline, null).tracks.map((track) => ({ id: track.id, label: track.label, clips: track.clips }))).toEqual(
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

describe('v0.25.1 自建页与组框真夹具往返（v0.25.1-multipage）', () => {
  it('open → save → reopen 后：第二集组框可见且含两卡、分镜镜号与时间轴不变、第二集续号且新增分镜无重号', async () => {
    const multipageRoot = makeTempDir('nomi-v0251-multipage-')
    fs.mkdirSync(path.join(multipageRoot, 'old-user', 'userData'), { recursive: true })
    const multipageSeed = seedOldUserData('projects/v0.25.1-multipage', { rootDir: multipageRoot })
    const world = buildWorld({ projects: [], builtinSeeds: false })
    dirs.root = world.rootDir
    restores.push(
      world.activate(),
      world.cleanup,
      multipageSeed.cleanup,
      () => fs.rmSync(multipageRoot, { recursive: true, force: true }),
      () => notifications.clean(),
    )

    const manifest = JSON.parse(
      fs.readFileSync(path.join(multipageRoot, 'old-user', 'manifest.json'), 'utf8'),
    ) as {
      customCategoryId: string
      customCategoryName: string
      shotNodeIds: string[]
      ep2NodeIds: string[]
      ep2GroupId: string
      timelineClipIds: string[]
      spans: string[]
    }

    folder = path.join(multipageRoot, 'old-user', 'project')
    const baseRecord = parsed()
    const expectedGroups = structuredClone(baseRecord.payload.generationCanvas.groups)
    const expectedCategories = structuredClone(baseRecord.payload.categories)
    const expectedTimeline = structuredClone(baseRecord.payload.timeline)

    // 确认这份夹具确实来自 v0.25.1 的真实存档形状：分镜 3 张带 1..3，第二集 2 张无镜号，组框指向自定义页 cat-6。
    expect(expectedGroups).toHaveLength(1)
    expect(expectedGroups[0]).toMatchObject({
      id: manifest.ep2GroupId,
      categoryId: manifest.customCategoryId,
      nodeIds: manifest.ep2NodeIds,
    })
    expect(
      baseRecord.payload.generationCanvas.nodes
        .filter((node) => manifest.shotNodeIds.includes(node.id))
        .map((node) => node.shotIndex),
    ).toEqual([1, 2, 3])
    expect(
      baseRecord.payload.generationCanvas.nodes
        .filter((node) => manifest.ep2NodeIds.includes(node.id))
        .map((node) => node.shotIndex),
    ).toEqual([undefined, undefined])
    expect(expectedTimeline.tracks.flatMap((track) => track.clips)).toHaveLength(2)

    const bytesBeforeOpen = onDisk()

    // 1. 首次打开：不写盘、无未读/隐藏内容。
    const firstOpen = await openProject()
    expect(firstOpen.errors).toEqual([])
    expect(onDisk()).toBe(bytesBeforeOpen)
    expect(useWorkbenchStore.getState().unreadTimelineContent).toBeNull()
    expect(useGenerationCanvasStore.getState().unreadCanvasContent).toBeNull()

    const openedNodes = structuredClone(useGenerationCanvasStore.getState().nodes)
    const openedGroups = structuredClone(useGenerationCanvasStore.getState().groups)
    const openedTimeline = structuredClone(useWorkbenchStore.getState().timeline)

    // 判据 1：「第二集」组框看得见，两张卡片都在里面（categoryIdSchema 若退回旧 enum 会把此组丢进隐藏，本条必红）。
    expect(openedGroups).toHaveLength(1)
    expect(openedGroups[0]).toEqual(expectedGroups[0])
    expect(
      openedNodes
        .filter((node) => manifest.ep2NodeIds.includes(node.id))
        .map((node) => node.groupId),
    ).toEqual([manifest.ep2GroupId, manifest.ep2GroupId])

    // 判据 2：「分镜」3 张镜号一个不变，时间轴 2 段一个不变。
    expect(
      openedNodes
        .filter((node) => manifest.shotNodeIds.includes(node.id))
        .map((node) => node.shotIndex),
    ).toEqual([1, 2, 3])
    expect(openedTimeline.tracks.map((track) => ({ id: track.id, label: track.label, clips: track.clips }))).toEqual(
      expectedTimeline.tracks.map((track) => ({ id: track.id, label: track.label, clips: track.clips })),
    )
    expect(openedTimeline.tracks.flatMap((track) => track.clips.map((clip) => clip.id))).toEqual(manifest.timelineClipIds)

    // 判据 3a：「第二集」2 张卡按预期接着往下排获得新镜号 4、5。
    expect(
      openedNodes
        .filter((node) => manifest.ep2NodeIds.includes(node.id))
        .map((node) => node.shotIndex),
    ).toEqual([4, 5])

    // 2. 保存（仅改缩放触发落盘）→ 重新打开，核对 1、2、3a 全部稳固。
    await saveViaScale(2)
    expect(originals()).toEqual([])
    const savedOnce = parsed().payload
    expect(savedOnce.categories).toEqual(expectedCategories)
    expect(savedOnce.generationCanvas.groups).toEqual(expectedGroups)
    expect(savedOnce.generationCanvas.nodes).toEqual(openedNodes)
    expect(savedOnce.timeline.tracks).toEqual(expectedTimeline.tracks)

    const secondOpen = await openProject()
    expect(secondOpen.errors).toEqual([])
    expect(useWorkbenchStore.getState().unreadTimelineContent).toBeNull()
    expect(useGenerationCanvasStore.getState().unreadCanvasContent).toBeNull()
    expect(useGenerationCanvasStore.getState().groups).toEqual(expectedGroups)
    expect(useGenerationCanvasStore.getState().nodes).toEqual(openedNodes)
    expect(useWorkbenchStore.getState().timeline).toEqual({ ...openedTimeline, scale: 2 })

    // 判据 3b：之后在「分镜」新加 1 张视频卡，镜号为 6，和所有既有卡片不重复。
    const addedShot = useGenerationCanvasStore.getState().addNode({
      kind: 'video',
      categoryId: 'shots',
      title: '分镜视频 4',
      position: { x: 100, y: 940 },
      exactPosition: true,
    })
    expect(addedShot.shotIndex).toBe(6)
    const allShotIndexes = useGenerationCanvasStore.getState().nodes.map((node) => node.shotIndex)
    expect(allShotIndexes).toEqual([1, 2, 3, 4, 5, 6])
    expect(new Set(allShotIndexes).size).toBe(6)

    // 再次保存并重开，确认新增分镜与第二集组框、原有时间轴都持久完整。
    await persistActiveWorkbenchProjectNow()
    const thirdOpen = await openProject()
    expect(thirdOpen.errors).toEqual([])
    expect(useGenerationCanvasStore.getState().groups).toEqual(expectedGroups)
    expect(useGenerationCanvasStore.getState().nodes.map((node) => node.shotIndex)).toEqual([1, 2, 3, 4, 5, 6])
    expect(useWorkbenchStore.getState().timeline.tracks.map((track) => ({ id: track.id, label: track.label, clips: track.clips }))).toEqual(
      expectedTimeline.tracks.map((track) => ({ id: track.id, label: track.label, clips: track.clips })),
    )
  })
})

/** 图片卡上三次「改一块」：成了、断网没成、关窗时还在改；成的那次是主图。键和 `runOwnOutcomes` 写的一样，新的在前。 */
function areaEditsOn(image: GenerationCanvasNode): Partial<GenerationCanvasNode> {
  const original = image.result!
  const [first] = image.runs!
  const at = first.completedAt! + 60_000
  const edited = { ...original, id: `${image.id}-area-2`, taskId: 'area-2', createdAt: at + 9_000 }
  const run = (taskId: string, startedAt: number, editedFrom: string, rest: Partial<GenerationNodeRunRecord>): GenerationNodeRunRecord => ({
    id: `run-${image.id}-${startedAt}`, status: 'running', startedAt, updatedAt: startedAt + 9_000, projectId: first.projectId, taskId, taskKind: 'image',
    attempt: { vendorKey: 'apimart', modelKey: 'gpt-image-2.6-flare', editedFrom }, ...rest,
  })
  const progress = { runId: `run-${image.id}-${at + 40_000}`, taskId: 'area-4', phase: 'waiting', editedFrom: edited.id, updatedAt: at + 49_000 }
  return {
    status: 'running', progress, result: edited, history: [original, edited],
    runs: [
      run('area-4', at + 40_000, edited.id, { progress }),
      run('area-3', at + 20_000, edited.id, { status: 'error', completedAt: at + 29_000, error: '断网了' }),
      run('area-2', at, original.id, { status: 'success', completedAt: at + 9_000, durationSeconds: 9, resultId: edited.id }),
      first,
    ],
  }
}

describe('改过一块的项目退回 v0.25.1 用一阵再升上来（v0.25.1-area-edit-resaved）', () => {
  it('0.25.1 打开、存过一遍，卡上一个字段不差；升回来还认得改的是哪一版、能对比能退回', async () => {
    const resaved = JSON.parse(fs.readFileSync('tests/fixtures/old-user-data/projects/v0.25.1-area-edit-resaved/project/.nomi/project.json', 'utf8')) as SavedProject
    const seed = seedOldUserData('projects/v0.24.1-readonly-open')
    const root = makeTempDir('nomi-v0251-area-')
    fs.mkdirSync(path.join(root, 'old-user', 'userData'), { recursive: true })
    const again = seedOldUserData('projects/v0.25.1-area-edit-resaved', { rootDir: root })
    const world = buildWorld({ projects: [], builtinSeeds: false })
    dirs.root = world.rootDir
    restores.push(world.activate(), world.cleanup, seed.cleanup, again.cleanup, () => fs.rmSync(root, { recursive: true, force: true }), () => notifications.clean())
    folder = fs.readdirSync(seed.projectsDir).map((name) => path.join(seed.projectsDir, name))
      .find((entry) => (JSON.parse(fs.readFileSync(path.join(entry, '.nomi', 'project.json'), 'utf8')) as SavedProject).id === resaved.id)!
    const imageCard = () => useGenerationCanvasStore.getState().nodes.find((node) => node.kind === 'image')!
    const expectEdited = () => {
      const image = imageCard()
      const [edited, original] = ['area-2', 's-walk-image-1'].map((taskId) => `${image.id}-${taskId}`)
      expect(image.history?.map((version) => version.id)).toEqual([original, edited])
      expect(image.runs?.map((run) => run.attempt?.editedFrom)).toEqual([edited, edited, original, undefined])
      expect(regionEditView(image, Infinity, { rect: null })).toMatchObject({ kind: 'edited', before: { identity: original } })
    }

    // 1. 新版：改过一块，正在改时存下、关掉，再打开。
    await openProject()
    useGenerationCanvasStore.getState().updateNode(imageCard().id, areaEditsOn(imageCard()))
    await saveViaScale(2)
    expect((await openProject()).errors).toEqual([])
    expectEdited()
    const reopened = JSON.parse(JSON.stringify(useGenerationCanvasStore.getState().nodes))

    // 2. 上面存下的那份，0.25.1 打开、改缩放、存过（夹具）：三张卡一个字段不差。
    expect(resaved.payload.generationCanvas.nodes).toEqual(reopened)

    // 3. 再升上来（换一份资料开：同一个项目不许同时有两个文件夹）。
    for (const release of releases.splice(0)) await release()
    const later = buildWorld({ projects: [], builtinSeeds: false })
    dirs.root = later.rootDir
    restores.unshift(later.activate(), later.cleanup)
    folder = path.join(root, 'old-user', 'project')
    expect((await openProject()).errors).toEqual([])
    expect(useGenerationCanvasStore.getState().unreadCanvasContent).toBeNull()
    expectEdited()
  })
})

describe('旧项目的「历史版本」', () => {
  it.each(['v0.25.0-timeline', 'v0.25.1-timeline'])('%s：删掉带着唯一一处叠化的那一镜，存盘、重开，恰好一行是「现在」；回到旧版再换回来，行数不变', async (name) => {
    const root = makeTempDir('nomi-old-versions-')
    fs.mkdirSync(path.join(root, 'old-user', 'userData'), { recursive: true })
    const seed = seedOldUserData(`projects/${name}`, { rootDir: root })
    const world = buildWorld({ projects: [], builtinSeeds: false })
    dirs.root = world.rootDir
    restores.push(world.activate(), world.cleanup, seed.cleanup, () => fs.rmSync(root, { recursive: true, force: true }), () => notifications.clean())
    folder = path.join(root, 'old-user', 'project')
    const ipc = async <T>(run: () => Promise<T>) => ({ ok: true as const, value: structuredClone(await run()) })
    Object.assign(window.nomiDesktop!.projects, { timelineVersions: {
      keep: (_id: string, version: unknown) => ipc(() => keepTimelineVersion(folder, structuredClone(version))),
      list: () => ipc(() => listTimelineVersions(folder)),
      read: (_id: string, id: string) => ipc(() => readTimelineVersion(folder, id)),
    } })
    const kept = path.join(folder, '.nomi', 'timeline-versions')
    /** 他打开列表看到的：几行，哪几行写着「现在」。 */
    const seen = async () => {
      const { recent } = (await recentVersions(parsed().id))!.versions
      return { rows: recent.length, now: recent.flatMap((line, index) => line.endsWith(' · 现在') ? [index] : []) }
    }

    await openProject()
    expect(useWorkbenchStore.getState().timeline.transitions).toHaveLength(1)
    useWorkbenchStore.getState().removeTimelineClips(['clip-asset:shot-1-video-0'], true)
    await settleTimelineVersions()
    await persistActiveWorkbenchProjectNow()
    expect(await seen()).toEqual({ rows: 2, now: [0] })

    // 0.25.2 走完同样这几步，留在盘上的号是照内存算的，和文件里这份对不上。
    const newest = fs.readdirSync(kept).sort().at(-1)!
    const file = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(kept, newest))).toString()) as object
    fs.rmSync(path.join(kept, newest))
    fs.writeFileSync(path.join(kept, newest.replace(/-[0-9a-f]{16}/, '-a5d0c6ee7ce0b93f')), zlib.gzipSync(JSON.stringify({ ...file, content: 'a5d0c6ee7ce0b93f' })))
    const written = fs.readdirSync(kept)

    await openProject()
    expect(await seen()).toEqual({ rows: 2, now: [0] })
    const [after, before] = (await listTimelineVersions(folder)).rows.map(({ id }) => id)
    expect(await goBackToCut(before)).toBe(after)
    expect(useWorkbenchStore.getState().timeline.transitions).toHaveLength(1)
    await settleTimelineVersions()
    expect(await seen()).toEqual({ rows: 2, now: [1] })
    expect(await goBackToCut(after)).toBe(before)
    await settleTimelineVersions()
    await persistActiveWorkbenchProjectNow()
    await openProject()
    expect(await seen()).toEqual({ rows: 2, now: [0] })
    expect(fs.readdirSync(kept)).toEqual(written)
  })
})
