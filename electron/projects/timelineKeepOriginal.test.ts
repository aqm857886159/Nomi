import fs from 'node:fs'
import path from 'node:path'
import { notifications, notificationsStore } from '@mantine/notifications'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { buildWorld, seedOldUserData } from '../../tests/world'
import { listOldUserData } from '../../tests/world/oldUserData.mjs'
import type { ProjectSaveCommand } from '../shared/contracts/projectSave'
import { migrateLegacyShotKeyframeInput } from '../shared/storyboard/shotFrames'
import { createProject, readProject, readProjectAsync, saveProject } from './repository'
import { absolutePathFromLocalAssetUrl } from '../assets/localAssetFile'
import { getWorkspaceRepositoryDeps } from '../runtimePaths'
import { openWorkspaceFolder } from '../workspace/workspaceIpc'
import { withWorkspaceManifestStagedTransaction } from '../workspace/workspaceManifestTransaction'
import { saveWorkspaceProject } from '../workspace/workspaceRepository'
import type { GenerationCanvasSnapshot } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { editingPanelLayoutSchema, restoredEditingLayout } from '../../src/workbench/preview/panelLayout'
import { createWorkbenchProjectPersistenceService } from '../../src/workbench/project/projectPersistenceService'
import { persistActiveWorkbenchProjectNow } from '../../src/workbench/project/workbenchProjectSession'
import type { TimelineClip } from '../../src/workbench/timeline/timelineTypes'
import { newerTimeline } from '../../src/workbench/timeline/kernel/timelineNewerFile.testkit'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
const dirs = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: (name: string) => path.join(dirs.root, name), getAppPath: () => process.cwd(), getName: () => 'Nomi', getVersion: () => '0.25.1', on: () => undefined } }))

/** 真磁盘、真主进程存盘函数、真打开和自动保存那条路；只替掉窗口桥。 */
type Timeline = Omit<ReturnType<typeof newerTimeline>, 'scale'> & { scale: unknown }
type Saved = { id: string; revision?: number; payload: Record<string, unknown> & { timeline: Timeline; generationCanvas: GenerationCanvasSnapshot } }
let folder = ''
const projectFile = () => path.join(folder, '.nomi', 'project.json')
const onDisk = () => fs.readFileSync(projectFile(), 'utf8')
const parsed = () => JSON.parse(onDisk()) as Saved
const originals = () => fs.readdirSync(path.join(folder, '.nomi')).filter((name) => name.includes('original')).sort()
const original = (name: string) => fs.readFileSync(path.join(folder, '.nomi', name), 'utf8')
const store = () => useWorkbenchStore.getState()
const releases: Array<() => Promise<void>> = []
const restores: Array<() => void> = []

/** 老版本真存出来的项目拷一份。 */
function placeProject(name: string): void {
  dirs.root = makeTempDir('nomi-keep-original-')
  fs.mkdirSync(path.join(dirs.root, 'old-user', 'userData'), { recursive: true }) // 单份项目不带设置目录
  restores.push(seedOldUserData(`projects/${name}`, { rootDir: dirs.root }).activate())
  folder = path.join(dirs.root, 'old-user', 'project')
}
const openFolder = () => openWorkspaceFolder({ rootPath: folder, initialize: false }, { createProject, selectedRootPaths: new Set([folder]), confirmInitialize: () => true, homedir: dirs.root })
/** 新一点的 Nomi 在这个项目里存了一次：主进程的存盘函数不看时间轴里是什么，原样落盘。 */
async function newerNomiSaves(change: (timeline: Timeline) => Timeline): Promise<string> {
  await openFolder()
  const record = parsed()
  await saveProject(record.id, { kind: 'content', baseRevision: record.revision ?? 0, payload: { ...record.payload, timeline: change(record.payload.timeline) } })
  return onDisk()
}

async function open(): Promise<{ errors: unknown[] }> {
  const errors: unknown[] = []
  for (const release of releases.splice(0)) await release()
  await openFolder()
  const service = createWorkbenchProjectPersistenceService({ setActiveProject: () => {}, isActiveProject: () => true })
  const project = await service.hydrateProject(parsed().id, { signal: new AbortController().signal, assertCurrent: () => {}, readProject: async (id) => ({ record: await readProjectAsync(id) }) })
  releases.push(service.bindProjectPersistence({ project: project!, isHydrating: () => false, canPersist: () => true, onSaved: () => {}, onSaveError: (error) => errors.push(error) }))
  return { errors }
}
/** 改完一刀，照自动保存那条路立刻存一次。 */
async function editAndSave(edit: () => void): Promise<void> {
  const before = store().persistRevision
  edit()
  expect(store().persistRevision, '这一刀没改成').toBeGreaterThan(before)
  await persistActiveWorkbenchProjectNow()
}
const nudge = (id: string, frames = 30) => () => store().nudgeTimelineClip(id, frames)

beforeEach(() => {
  const storage = new Map<string, string>()
  const save = async (id: string, command: ProjectSaveCommand) => ({ ok: true, value: await saveProject(id, structuredClone(command)) })
  vi.stubGlobal('window', { nomiDesktop: { projects: { read: readProject, readAsync: readProjectAsync, listAsync: async () => [], save } },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    setTimeout, clearTimeout, dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const release of releases.splice(0)) await release()
  vi.unstubAllGlobals()
  for (const restore of restores.splice(0)) restore()
})

describe('新一点的 Nomi 存过的项目，用这一版改一刀', () => {
  it('0.25.1 坏画布与新版时间轴共存，找回图片、提示丢字，重开再存仍保留未知内容', async () => {
    // 用全新的设置目录打开旧资料库里的项目夹。
    const old = seedOldUserData('projects/v0.25.1-canvas-log-damage')
    const world = buildWorld({ projects: [], builtinSeeds: false })
    dirs.root = world.rootDir
    restores.push(world.activate(), world.cleanup, old.cleanup, () => notifications.clean())
    folder = path.join(old.projectsDir, 'canvas-log-damage')
    const before = await newerNomiSaves(newerTimeline)
    const { id, payload } = parsed()
    const imageUrl = (nodes: GenerationCanvasSnapshot['nodes']) => nodes.find(node => node.title === 'red-sun.png')?.result?.url
    expect(imageUrl(payload.generationCanvas.nodes)).toBe('<path>')
    const notice = `project-lost-text:${id}`

    for (const [scale, next] of [[1, 2], [2, 3]] as const) {
      const bytes = onDisk()
      await open()
      const { nodes } = useGenerationCanvasStore.getState()
      const repaired = imageUrl(nodes)
      expect(absolutePathFromLocalAssetUrl(repaired, id)).toMatch(/red-sun\.png$/)
      expect(nodes.find(node => node.title === '片尾字幕')?.prompt).toContain('«redacted»')
      expect(notificationsStore.getState().notifications.filter(item => item.id === notice)).toHaveLength(1)
      expect(store().unreadTimelineContent?.file).toEqual({ ...newerTimeline(), scale })
      expect(onDisk()).toBe(bytes)

      await editAndSave(() => store().setTimelineZoom(next, 'user'))
      const saved = parsed().payload
      expect(imageUrl(saved.generationCanvas.nodes)).toBe(repaired)
      expect(JSON.stringify(saved.timeline)).toBe(JSON.stringify({ ...newerTimeline(), scale: next }))
      expect(originals().map(original)).toEqual([before])
      notifications.hide(notice)
    }
  })

  it('挪片段保留新版的缩放设置，手动缩放才写入选定的数值', async () => {
    placeProject('v0.24.1-storyboard')
    const scale = { mode: 'fit', padding: 12 }
    await newerNomiSaves(() => ({ ...newerTimeline(), scale }))
    await open()
    store().setTimelineZoom(4, 'viewport')
    await editAndSave(nudge('shot-4'))
    const moved = parsed().payload.timeline
    expect(moved.tracks[0].clips.find(clip => clip.id === 'shot-4')?.startFrame).toBe(240)
    expect(moved.scale).toEqual(scale)

    await editAndSave(() => store().setTimelineZoom(2, 'user'))
    expect(parsed().payload.timeline.scale).toBe(2)
  })

  it.each([32, '32'])('视口缩放到 4 后挪片段，超档位的缩放 %j 原样写回', async (scale) => {
    placeProject('v0.24.1-storyboard')
    await newerNomiSaves(() => ({ ...newerTimeline(), scale }))
    await open()
    store().setTimelineZoom(4, 'viewport')
    expect(store().timeline.scale).toBe(4)
    await editAndSave(nudge('shot-4'))
    const moved = parsed().payload.timeline
    expect(moved.tracks[0].clips.find(clip => clip.id === 'shot-4')?.startFrame).toBe(240)
    expect(moved.scale).toBe(scale)
  })

  it('检查已有留底时遇到 EACCES，存盘失败，留底和项目文件都不动', async () => {
    placeProject('v0.24.1-storyboard')
    const backup = await newerNomiSaves(newerTimeline)
    const { id, payload, revision } = parsed()
    const deps = getWorkspaceRepositoryDeps()
    const keepOriginal = [{ reason: 'timeline', content: 'unknown-track' }]
    const save = (scale: number, baseRevision: number) => saveWorkspaceProject(id, {
      kind: 'content', baseRevision,
      payload: { ...payload, timeline: { ...payload.timeline, scale } },
      keepOriginal,
    }, deps)
    const first = await save(2, revision ?? 0)
    const [name] = originals()
    const target = path.join(folder, '.nomi', name)
    const before = onDisk()
    expect(original(name)).toBe(backup)
    expect(before).not.toBe(backup)

    const denied = Object.assign(new Error('permission denied'), { code: 'EACCES' })
    const stat = fs.promises.stat
    vi.spyOn(fs.promises, 'stat').mockImplementation((file, options) =>
      file === target ? Promise.reject(denied) : stat(file, options))
    await expect(save(3, first.revision)).rejects.toBe(denied)
    expect(original(name)).toBe(backup)
    expect(onDisk()).toBe(before)
  })

  it('留底文件为零字节时，先原子替换为存盘前的完整原文，再覆盖项目文件', async () => {
    placeProject('v0.24.1-storyboard')
    await newerNomiSaves(newerTimeline)
    await open()
    await editAndSave(nudge('shot-4'))
    const [name] = originals()
    const before = onDisk()
    fs.truncateSync(path.join(folder, '.nomi', name))

    await open()
    const renames = vi.spyOn(fs, 'rename')
    const checkedRenames = vi.spyOn(fs.promises, 'rename')
    await editAndSave(nudge('shot-4'))
    expect(original(name)).not.toBe('')
    expect(original(name)).toBe(before)
    // 留底由 atomically 发布，复核后的正本用 Promise 发布。按两条通路的真实调用顺序核对。
    const targets = [renames.mock, checkedRenames.mock]
      .flatMap(mock => mock.calls.map(([, to], i) => ({ order: mock.invocationCallOrder[i], to })))
      .sort((a, b) => a.order - b.order)
      .map(({ to }) => path.basename(String(to)))
    expect(targets.filter(target => target === name || target === 'project.json')).toEqual([name, 'project.json'])
    expect(onDisk()).not.toBe(before)
  })

  it('第一次覆盖之前另留一份原文件，和存盘前逐字节相同；再存、重开再存都不多出来，新版又改过才再留一份', async () => {
    placeProject('v0.24.1-storyboard')
    const before = await newerNomiSaves(newerTimeline)
    await open()
    expect(originals()).toEqual([])
    await editAndSave(nudge('shot-4'))
    const [first] = originals()
    expect(originals()).toEqual([expect.stringMatching(/^project\.original-timeline-[0-9a-f]{12}\.json$/)])
    expect(original(first)).toBe(before)
    expect(onDisk()).not.toMatch(/keepOriginal|unseen/)
    expect(parsed().payload.timeline.tracks[2]).toEqual(newerTimeline().tracks[2])
    expect(parsed().payload.timeline).toMatchObject({ version: 2, resolution: '2160p' })

    // 删掉带着新字段的那一段：认不出的内容少了，但盘上原来那份已经留过，不再多一份。
    await editAndSave(nudge('shot-4'))
    await editAndSave(() => store().removeTimelineClips(['shot-2'], false))
    expect(originals()).toEqual([first])
    expect(original(first)).toBe(before)

    // 回到新版里又改了那条轨，再用这一版打开：内容不同了，另留一份，旧的那份不动。
    const changed = await newerNomiSaves((timeline) => ({ ...timeline, tracks: timeline.tracks.map((track) => track.id === 'trk_9f2c' ? { ...track, muted: false } : track) }) as Timeline)
    await open()
    await editAndSave(nudge('shot-4'))
    expect(originals()).toHaveLength(2)
    expect(originals().map(original).sort()).toEqual([before, changed].sort())
    await open()
    await editAndSave(nudge('shot-4'))
    expect(originals()).toHaveLength(2)
  })

  it('只挪了挪画布就关掉：只多写视角，时间轴一字不差，也不留原文件；再打开剪一刀，照样先留', async () => {
    placeProject('v0.24.1-storyboard')
    const before = JSON.parse(await newerNomiSaves(newerTimeline)) as Saved
    await saveProject(before.id, { kind: 'viewports', payload: { categoryViewports: { shots: { zoom: 0.5, offset: { x: 12, y: 8 } } } } })
    expect(parsed().payload.categoryViewports).toMatchObject({ shots: { zoom: 0.5, offset: { x: 12, y: 8 } } })
    expect(JSON.stringify(parsed().payload.timeline)).toBe(JSON.stringify(before.payload.timeline))
    expect(originals()).toEqual([])
    const viewed = onDisk()
    await open()
    await editAndSave(nudge('shot-4'))
    expect(originals().map(original)).toEqual([viewed])
  })

  it('原文件留不成，这次就不存：项目文件一个字节不动，照报没能保存；能写了，下一次存照样先留', async () => {
    placeProject('v0.24.1-storyboard')
    const before = await newerNomiSaves(newerTimeline)
    const { errors } = await open()
    const rename = fs.rename.bind(fs)
    const full = vi.spyOn(fs, 'rename').mockImplementation(((from: fs.PathLike, to: fs.PathLike, done: fs.NoParamCallback) => (
      String(to).includes('project.original-') ? process.nextTick(() => done(Object.assign(new Error('no space left'), { code: 'ENOSPC' }))) : rename(from, to, done)
    )) as typeof fs.rename)
    await expect(editAndSave(nudge('shot-4'))).rejects.toThrow('no space left')
    expect(errors).toHaveLength(1)
    expect(onDisk()).toBe(before)
    expect(originals()).toEqual([])
    full.mockRestore()
    await editAndSave(nudge('shot-4'))
    expect(originals().map(original)).toEqual([before])
    expect(onDisk()).not.toBe(before)
  })

  it('丢失登记的工作区拒绝留底请求，不改正本也不另造根文件', async () => {
    const world = buildWorld({ projects: [{ name: 'legacy' }], builtinSeeds: false })
    const [{ id, lastKnownRootPath: root }] = world.projects as Array<{ id: string; lastKnownRootPath: string }>
    vi.stubEnv('NOMI_PROJECTS_DIR', world.projectsDir)
    vi.stubEnv('NOMI_SETTINGS_DIR', makeTempDir('nomi-other-settings-'))
    restores.push(world.cleanup, () => vi.unstubAllEnvs())
    const file = path.join(root, '.nomi', 'project.json')
    const before = fs.readFileSync(file, 'utf8')
    const record = JSON.parse(before) as Saved
    expect(record.id).toBe(id)
    await expect(saveProject(id, {
      kind: 'content', baseRevision: record.revision ?? 0, payload: { a: 1 }, keepOriginal: [{ reason: 'timeline', content: 'x' }],
    })).rejects.toThrow('project_binding_stale')
    expect(fs.readFileSync(file, 'utf8')).toBe(before)
    expect(fs.existsSync(path.join(root, 'project.json'))).toBe(false)
  })

  it('未登记的根文件不能静默忽略留底要求，普通保存仍可写且不夹带命令字段', async () => {
    const world = buildWorld({ projects: [], builtinSeeds: false })
    vi.stubEnv('NOMI_PROJECTS_DIR', world.projectsDir)
    vi.stubEnv('NOMI_SETTINGS_DIR', makeTempDir('nomi-other-settings-'))
    restores.push(world.cleanup, () => vi.unstubAllEnvs())
    const id = 'legacy-timeline'
    const root = path.join(world.projectsDir, 'legacy')
    fs.mkdirSync(root, { recursive: true })
    const file = path.join(root, 'project.json')
    const legacy = { id, name: 'legacy', version: 1, revision: 3, payload: { a: 0 } }
    await withWorkspaceManifestStagedTransaction(root, (tx) => {
      tx.replaceJson(path.join(tx.canonicalRootPath, 'project.json'), legacy)
    })
    expect(fs.existsSync(path.join(root, '.nomi', 'project.json'))).toBe(false)
    const before = fs.readFileSync(file, 'utf8')
    expect(JSON.parse(before)).toEqual(legacy)
    const command = { kind: 'content' as const, baseRevision: readProject(id)!.revision ?? 0, payload: { a: 1 } }
    await expect(saveProject(id, { ...command, keepOriginal: [{ reason: 'timeline', content: 'x' }] }))
      .rejects.toThrow('project_binding_stale')
    expect(fs.readFileSync(file, 'utf8')).toBe(before)
    await expect(saveProject(id, command)).resolves.toMatchObject({ id, name: 'legacy', revision: 4 })
    const written = fs.readdirSync(world.projectsDir).map((name) => path.join(world.projectsDir, name, 'project.json')).filter((file) => fs.existsSync(file)).map((file) => fs.readFileSync(file, 'utf8'))
    expect(written.map((text) => JSON.parse(text).payload)).toEqual([{ a: 1 }])
    expect(written[0]).not.toContain('keepOriginal')
    expect(written[0]).not.toContain('baseRevision')
    expect(JSON.parse(written[0])).not.toHaveProperty('kind')
  })

  it('同时有新版时间轴和新版画布：第一次覆盖前各留一份原文件，互不覆盖；改认识的节点并连存两次，未知节点、连线、分组引用与时间轴都完整', async () => {
    placeProject('v0.24.1-storyboard')
    await openFolder()
    const base = parsed()
    const unknownNode = {
      id: 'future-node-1',
      kind: 'future-custom-kind',
      title: 'Future Card',
      position: { x: 400, y: 120 },
      meta: { customFlag: true },
      extraFutureProp: { nested: 'keep-me' },
    }
    const knownNode = base.payload.generationCanvas.nodes[0] ?? {
      id: 'known-node-1',
      kind: 'image' as const,
      title: 'Known Card',
      position: { x: 20, y: 20 },
      categoryId: 'shots',
      shotIndex: 1,
    }
    const unknownEdge = { id: 'edge-known-future', source: knownNode.id, target: unknownNode.id, mode: 'reference', extraEdgeProp: 7 }
    const mixedGroup = {
      id: 'group-mixed',
      name: 'Mixed',
      categoryId: 'shots',
      nodeIds: [knownNode.id, unknownNode.id],
      frameBounds: { x: 0, y: 0, w: 600, h: 400 },
      inputLinks: [{ sourceNodeId: unknownNode.id, mode: 'reference' }],
      createdAt: 1,
      updatedAt: 1,
    }
    await saveProject(base.id, {
      kind: 'content', baseRevision: base.revision ?? 0,
      payload: {
        ...base.payload,
        timeline: newerTimeline(),
        generationCanvas: {
          ...base.payload.generationCanvas,
          nodes: [...(base.payload.generationCanvas.nodes.length ? base.payload.generationCanvas.nodes : [knownNode]), unknownNode],
          edges: [...base.payload.generationCanvas.edges, unknownEdge],
          groups: [...(base.payload.generationCanvas.groups ?? []), mixedGroup],
        },
      },
    })
    const before = onDisk()

    await open()
    expect(store().unreadTimelineContent?.unrecognized).toBeTruthy()
    expect(useGenerationCanvasStore.getState().unreadCanvasContent?.unrecognized).toBeTruthy()

    const editCanvasAndSave = async (edit: () => void): Promise<void> => {
      const prevRev = useGenerationCanvasStore.getState().persistRevision
      edit()
      expect(useGenerationCanvasStore.getState().persistRevision, '这一刀没改到画布').toBeGreaterThan(prevRev)
      await persistActiveWorkbenchProjectNow()
    }
    await editCanvasAndSave(() => useGenerationCanvasStore.getState().updateNode(knownNode.id, { title: 'Edited Known Title' }))
    await editCanvasAndSave(() => useGenerationCanvasStore.getState().updateNode(knownNode.id, { title: 'Edited Known Title 2' }))

    const files = originals()
    expect(files).toHaveLength(2)
    expect(files).toEqual(expect.arrayContaining([
      expect.stringMatching(/^project\.original-canvas-[0-9a-f]{12}\.json$/),
      expect.stringMatching(/^project\.original-timeline-[0-9a-f]{12}\.json$/),
    ]))
    for (const file of files) expect(original(file)).toBe(before)

    const saved = parsed().payload
    expect(saved.generationCanvas.nodes.find((node) => node.id === knownNode.id)?.title).toBe('Edited Known Title 2')
    expect(saved.generationCanvas.nodes.find((node) => node.id === unknownNode.id)).toEqual(unknownNode)
    expect(saved.generationCanvas.edges.find((edge) => edge.id === unknownEdge.id)).toEqual(unknownEdge)
    expect(saved.generationCanvas.groups.find((group) => group.id === mixedGroup.id)).toEqual(mixedGroup)
    expect(JSON.stringify(saved.timeline)).toBe(JSON.stringify(newerTimeline()))
    expect(onDisk()).not.toMatch(/keepOriginal|unseen/)
  })
})

const releasesOnDisk = listOldUserData().map((entry) => path.basename(entry.id)).filter((name) => /^v0\.2[45]\.\d-(storyboard|timeline)$/.test(name)).sort()
const span = ({ startFrame, endFrame }: { startFrame: number; endFrame: number }) => ({ startFrame, endFrame })

describe('老版本真存出来的项目照旧', () => {
  it('三份都在', () => expect(releasesOnDisk).toEqual(['v0.24.1-storyboard', 'v0.25.0-timeline', 'v0.25.1-timeline']))

  it.each(releasesOnDisk)('%s：读、改一刀、存成功，没改到的逐字节相同；存十次也不留原文件、不说有新版内容', async (name) => {
    placeProject(name)
    const before = parsed().payload
    await open()
    expect(store().unreadTimelineContent).toBeNull()
    const spans = () => new Map([...store().timeline.tracks.flatMap((track): Array<Pick<TimelineClip, 'id' | 'startFrame' | 'endFrame'>> => track.clips), ...store().timeline.textClips].map((clip) => [clip.id, span(clip)]))
    const opened = spans()
    const lastShot = store().timeline.tracks.find((track) => track.id === 'videoTrack')!.clips.at(-1)
    await editAndSave(lastShot ? nudge(lastShot.id) : () => store().addTimelineTextClip('caption', 0))

    // 期望的样子：原来那份，只把挪动的几段换成新时间；老版本没有的字段照这一版补在后面。
    const now = spans()
    const expected = structuredClone(before.timeline) as unknown as Record<string, unknown> & { tracks: Array<{ clips: TimelineClip[] }>; textClips: TimelineClip[] }
    for (const clip of [...expected.tracks.flatMap((track) => track.clips), ...expected.textClips]) Object.assign(clip, now.get(clip.id))
    const saved = parsed().payload as unknown as { timeline: typeof expected }
    if (!lastShot) expected.textClips = saved.timeline.textClips
    else expect([...now].filter(([id, at]) => at.startFrame !== opened.get(id)!.startFrame).map(([id]) => id)).toContain(lastShot.id)
    for (const [key, value] of Object.entries(expected)) expect(JSON.stringify(saved.timeline[key]), key).toBe(JSON.stringify(value))
    // 没拖过的面板打开时换成新的默认大小，拖过的照旧；属性栏那一格去掉了。旧首帧 keyframe 迁成 frames / inactiveFirstFrameDraft。
    if (before.editingPanelLayout) before.editingPanelLayout = restoredEditingLayout(editingPanelLayoutSchema.parse(before.editingPanelLayout))
    if (before.storyboardDesignsByDocumentId) {
      before.storyboardDesignsByDocumentId = Object.fromEntries(
        Object.entries(before.storyboardDesignsByDocumentId as Record<string, Array<{ plan: { shots: unknown[] } }>>).map(
          ([docId, designs]) => [docId, designs.map((design) => ({
            ...design,
            plan: { ...design.plan, shots: design.plan.shots.map(migrateLegacyShotKeyframeInput) },
          }))],
        ),
      )
    }
    for (const key of ['workbenchDocuments', 'activeDocumentId', 'categories', 'editingPanelLayout', 'storyboardDesignsByDocumentId'].filter((key) => key in before)) {
      expect(JSON.stringify((saved as unknown as Record<string, unknown>)[key]), key).toBe(JSON.stringify(before[key]))
    }

    for (let turn = 0; turn < 9; turn += 1) await editAndSave(() => store().addTimelineTextClip('caption', 9000 + turn))
    expect(originals()).toEqual([])
  })
})
