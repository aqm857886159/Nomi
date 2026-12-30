import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SURFACE_PORT_BINDING_VERSION, type CanvasReadSurfaceBridge } from '../../../../electron/shared/surfacePortBinding'
import i18n from '../../../i18n'
import { useGenerationViewStore } from '../../../workbench/generation/list/generationViewStore'
import { createEmptyStoryboardPlan } from '../../../workbench/generationCanvas/agent/storyboardPlan'
import { clearHistory } from '../../../workbench/generationCanvas/events/canvasPatchHistory'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import {
  createProjectCanvasReadSurfaceCoordinator,
  registerProjectCanvasReadSurfaceCoordinator,
  type ProjectCanvasReadSurfaceCoordinator,
} from '../../../workbench/project/projectCanvasReadSurface'
import {
  shareProjectCreation,
  type InFlightSlot,
  type ProjectCreationOutcome,
} from '../../../workbench/project/projectCreationFlight'
import { createTimelineHistory } from '../../../workbench/history/historyMiddleware'
import { commitTimelineEdit, shownTimeline } from '../../../workbench/timeline/timelineCommit'
import { useWorkbenchStore, type WorkspaceMode } from '../../../workbench/workbenchStore'
import { executeHelpTutorial, HELP_TUTORIALS } from './ShellHelpTutorials'

const { write, readImageAspectRatio, readVideoMetadata } = vi.hoisted(() => ({
  write: vi.fn(),
  readImageAspectRatio: vi.fn(async () => 16 / 9),
  readVideoMetadata: vi.fn(async () => ({ durationSeconds: 3, aspectRatio: 16 / 9 })),
}))
vi.mock('../../../workbench/api/assetUploadApi', async (original) => ({
  ...(await original<typeof import('../../../workbench/api/assetUploadApi')>()),
  importWorkbenchLocalAssetFile: write,
}))
vi.mock('../../../media/videoDurationProbe', async (original) => ({
  ...(await original<typeof import('../../../media/videoDurationProbe')>()),
  readImageAspectRatio,
  readVideoMetadata,
}))

const UUID_BY_PROJECT: Record<string, string> = {
  'proj-a': '11111111-1111-4111-8111-111111111111',
  'proj-b': '22222222-2222-4222-8222-222222222222',
  'proj-new': '33333333-3333-4333-8333-333333333333',
}

function createTestSurfaceBridge(): CanvasReadSurfaceBridge {
  let revision = 0
  const noop = () => () => undefined
  return {
    suspend: async ({ surfaceInstanceId }) => ({
      suspension: {
        version: SURFACE_PORT_BINDING_VERSION,
        suspensionId: `sus-${++revision}`,
        surfaceInstanceId,
        portRevision: revision,
        nonce: `nonce-${revision}`,
      },
    }),
    readProjectForOpening: async () => ({ record: null }),
    commitCanvasRead: async ({ projectId, suspension }) => ({
      binding: {
        version: SURFACE_PORT_BINDING_VERSION,
        bindingId: `bind-${projectId}-${++revision}`,
        binding: {
          projectId,
          immutableProjectUuid: UUID_BY_PROJECT[projectId] ?? '44444444-4444-4444-8444-444444444444',
          projectGeneration: revision,
        },
        webContentsId: 1,
        processId: 1,
        frameRoutingId: 1,
        origin: 'file://',
        surfaceInstanceId: suspension.surfaceInstanceId,
        portRevision: revision,
        nonce: `nonce-${revision}`,
      },
    }),
    release: async () => ({ released: true }),
    onCanvasRead: noop,
    onDocumentRead: noop,
    onDocumentWrite: noop,
    onCanvasWriteCapture: noop,
    onCanvasWriteExecute: noop,
    onTimelineRead: noop,
    onTimelineWrite: noop,
    onAssetRead: noop,
    onExportRead: noop,
    onExportWrite: noop,
  }
}

const initialTimeline = structuredClone(useWorkbenchStore.getState().timeline)

describe('ShellHelpTutorials runtime invariants（#2639 review regressions）', () => {
  let coordinator: ProjectCanvasReadSurfaceCoordinator
  let unregisterCoordinator: (() => void) | null = null

  const openProject = async (projectId: string) => {
    const epoch = coordinator.beginHydration()
    await epoch.commitCanvasRead(projectId)
  }

  const resetProject = () => {
    clearHistory()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    useGenerationViewStore.setState({ view: 'canvas', reveal: null, inspectorKey: null })
    useWorkbenchStore.setState({
      ...useWorkbenchStore.getInitialState(),
      workspaceMode: 'generation',
      activeCategoryId: 'shots',
      timeline: structuredClone(initialTimeline),
      timelineHistory: createTimelineHistory(),
      selectedTimelineClipIds: [],
    })
  }

  beforeEach(() => {
    resetProject()
    coordinator = createProjectCanvasReadSurfaceCoordinator({
      getSurfaceBridge: () => createTestSurfaceBridge(),
      createSurfaceInstanceId: () => 'help-tutorial-test-surface',
    })
    unregisterCoordinator = registerProjectCanvasReadSurfaceCoordinator(coordinator)
    readImageAspectRatio.mockReset().mockResolvedValue(16 / 9)
    readVideoMetadata.mockReset().mockResolvedValue({ durationSeconds: 3, aspectRatio: 16 / 9 })
    write.mockReset().mockImplementation(async (file: File, _name: string, options?: { projectBinding?: { projectId: string } }) => {
      const id = `asset-${write.mock.calls.length}`
      const projectId = options?.projectBinding?.projectId ?? 'unknown'
      return { id, name: file.name, data: { url: `nomi-local://asset/${projectId}/${id}`, relativePath: file.name } }
    })
  })

  afterEach(async () => {
    await coordinator.releaseCurrent()
    unregisterCoordinator?.()
    unregisterCoordinator = null
    resetProject()
  })

  const writeDraft = () => {
    const state = useWorkbenchStore.getState()
    state.setWorkbenchDocument({
      ...state.workbenchDocuments[0],
      contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '我的开场' }] }] },
    })
    state.addWorkbenchDocument() // 当前空稿，作品在另一篇。
  }

  it.each([...HELP_TUTORIALS])('已有作品，$id 只给新示例项目写素材', async ({ id, target }) => {
    await openProject('proj-a')
    const state = useWorkbenchStore.getState()
    if (target.kind === 'editing') {
      useGenerationCanvasStore.getState().addNode({ kind: 'image', title: '我的画面', prompt: '雨夜' })
    } else if (id === 'change-area') {
      const edit = commitTimelineEdit(state, [{
        kind: 'text', action: 'add', id: 'caption', text: '我的字幕', style: 'caption', startFrame: 0, endFrame: 60,
      }])
      if (!edit) throw new Error('字幕未写入')
      useWorkbenchStore.setState(edit)
    } else if (id === 'same-person') {
      const source = createEmptyStoryboardPlan()
      source.shots[0].prompt = '我的镜头'
      expect(state.addStoryboardDesign({ initiator: 'user', source })).not.toBeNull()
    } else {
      writeDraft()
    }

    const openFirstFilm = vi.fn()
    const createProject = vi.fn(async () => 'proj-new')
    await executeHelpTutorial(id, {
      inProject: true,
      openFirstFilm,
      createProject,
      createAndOpenProject: async ({ project, workspaceMode }) => {
        expect(write).not.toHaveBeenCalled()
        const projectId = await project()
        resetProject()
        useWorkbenchStore.getState().setWorkspaceMode(workspaceMode)
        await openProject(projectId)
        return { projectId, opened: true }
      },
      setWorkspaceMode: (mode) => useWorkbenchStore.getState().setWorkspaceMode(mode),
      setActiveCategoryId: (categoryId) => useWorkbenchStore.getState().setActiveCategoryId(categoryId),
      t: i18n.t,
    })

    if (target.kind === 'first-film') {
      expect(openFirstFilm).toHaveBeenCalledWith('example')
      expect(write).not.toHaveBeenCalled()
      return
    }
    expect(createProject).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalled()
    for (const call of write.mock.calls) expect(call[2]?.projectBinding?.projectId).toBe('proj-new')
    if (target.kind === 'editing') {
      expect(shownTimeline(useWorkbenchStore.getState()).tracks.some((track) => track.clips.length)).toBe(true)
    } else {
      expect(useGenerationCanvasStore.getState().nodes.length).toBeGreaterThan(0)
    }
  })

  it('空稿打开示例后开始写另一篇，导入返回时不再追加画布节点', async () => {
    await openProject('proj-a')
    const state = useWorkbenchStore.getState()
    state.setWorkbenchDocument({ ...state.workbenchDocuments[0], contentJson: { type: 'doc', content: [{ type: 'paragraph' }] } })
    write.mockImplementationOnce(async () => {
      writeDraft()
      return { id: 'asset-1', name: 'person.jpg', data: { url: 'nomi-local://asset/proj-a/asset-1', relativePath: 'person.jpg' } }
    })
    await executeHelpTutorial('change-area', {
      inProject: true,
      openFirstFilm: vi.fn(),
      createAndOpenProject: vi.fn(),
      createProject: vi.fn(),
      setWorkspaceMode: (mode) => useWorkbenchStore.getState().setWorkspaceMode(mode),
      setActiveCategoryId: (categoryId) => useWorkbenchStore.getState().setActiveCategoryId(categoryId),
      t: i18n.t,
    })
    expect(write).toHaveBeenCalledTimes(1)
    expect(useWorkbenchStore.getState().workbenchDocuments).toHaveLength(2)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)
  })

  it('项目 A 触发教程期间切到项目 B，绝不把教程素材写进项目 B（含原地与新建分支）', async () => {
    await openProject('proj-a')
    const firstWriteGate = { release: () => undefined as void }
    const firstWriteStarted = new Promise<void>((resolve) => {
      write.mockImplementationOnce(async (file: File, _name: string, options?: { projectBinding?: { projectId: string } }) => {
        resolve()
        await new Promise<void>((done) => { firstWriteGate.release = done })
        const projectId = options?.projectBinding?.projectId ?? 'unknown'
        return { id: 'asset-1', name: file.name, data: { url: `nomi-local://asset/${projectId}/asset-1`, relativePath: file.name } }
      })
    })

    const runInProject = executeHelpTutorial('cut-film', {
      inProject: true,
      openFirstFilm: vi.fn(),
      createAndOpenProject: vi.fn(),
      createProject: vi.fn(),
      setWorkspaceMode: (mode) => useWorkbenchStore.getState().setWorkspaceMode(mode),
      setActiveCategoryId: (categoryId) => useWorkbenchStore.getState().setActiveCategoryId(categoryId),
      t: i18n.t,
    })

    await firstWriteStarted
    // 第一次写盘尚未结束，用户切到项目 B：旧项目 A 的上下文立刻失效。
    await openProject('proj-b')
    firstWriteGate.release()
    await runInProject

    // 写入目标全部带 proj-a，绝无任何写进 proj-b，且后续样本不再继续导入、时间轴保持空白。
    expect(write).toHaveBeenCalledTimes(1)
    expect(write.mock.calls[0]?.[2]?.projectBinding?.projectId).toBe('proj-a')
    const timelineAfterSwitch = shownTimeline(useWorkbenchStore.getState())
    expect(timelineAfterSwitch.tracks.every((track) => track.clips.length === 0)).toBe(true)

    // 新建示例项目分支：createAndOpenProject 返回 proj-new 时，若窗口已切到 proj-b，也绝不写入 proj-b。
    write.mockClear()
    await executeHelpTutorial('cut-film', {
      inProject: false,
      openFirstFilm: vi.fn(),
      createAndOpenProject: async () => ({ projectId: 'proj-new', opened: true }),
      createProject: async () => 'proj-new',
      setWorkspaceMode: (mode) => useWorkbenchStore.getState().setWorkspaceMode(mode),
      setActiveCategoryId: (categoryId) => useWorkbenchStore.getState().setActiveCategoryId(categoryId),
      t: i18n.t,
    })
    expect(write).not.toHaveBeenCalled()
    expect(shownTimeline(useWorkbenchStore.getState()).tracks.every((track) => track.clips.length === 0)).toBe(true)
  })

  it('剪辑教程异步媒体探测期间用户插入字幕，保留用户字幕且绝不落入任何样片片段', async () => {
    await openProject('proj-a')
    readVideoMetadata.mockImplementationOnce(async () => {
      // 模拟最后一段视频异步探测时长期间，用户在时间轴插入了一条字幕，时间轴不再为空。
      useWorkbenchStore.setState((state) => {
        const edit = commitTimelineEdit(state, [{
          kind: 'text',
          action: 'add',
          id: 'user-subtitle-1',
          text: 'User subtitle',
          style: 'caption',
          startFrame: 0,
          endFrame: 60,
        }])
        return edit ?? state
      })
      return { durationSeconds: 3, aspectRatio: 16 / 9 }
    })

    await executeHelpTutorial('cut-film', {
      inProject: true,
      openFirstFilm: vi.fn(),
      createAndOpenProject: vi.fn(),
      createProject: vi.fn(),
      setWorkspaceMode: (mode) => useWorkbenchStore.getState().setWorkspaceMode(mode),
      setActiveCategoryId: (categoryId) => useWorkbenchStore.getState().setActiveCategoryId(categoryId),
      t: i18n.t,
    })

    // 异步媒体探测返回后 ready() 复查 timelineStillEmpty() 为 false，绝不提交任何样片且保留用户字幕。
    expect(readVideoMetadata).toHaveBeenCalledTimes(1)
    const timeline = shownTimeline(useWorkbenchStore.getState())
    expect(timeline.textClips).toHaveLength(1)
    expect(timeline.textClips[0]).toMatchObject({ id: 'user-subtitle-1', text: 'User subtitle' })
    expect(timeline.tracks.every((track) => track.clips.length === 0)).toBe(true)
  })

  it('在生成页「列表」视图（含详情打开）点画布教程时，切回「画布」视图并收起详情', async () => {
    await openProject('proj-a')
    useWorkbenchStore.setState({ workspaceMode: 'generation', activeCategoryId: 'shots' })
    useGenerationViewStore.setState({ view: 'list', inspectorKey: 'stale-card', reveal: null })

    await executeHelpTutorial('change-area', {
      inProject: true,
      openFirstFilm: vi.fn(),
      createAndOpenProject: vi.fn(),
      createProject: vi.fn(),
      setWorkspaceMode: (mode) => useWorkbenchStore.getState().setWorkspaceMode(mode),
      setActiveCategoryId: (categoryId) => useWorkbenchStore.getState().setActiveCategoryId(categoryId),
      t: i18n.t,
    })

    expect(useGenerationViewStore.getState().view).toBe('canvas')
    expect(useGenerationViewStore.getState().inspectorKey).toBeNull()
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
    expect(useGenerationCanvasStore.getState().nodes[0]?.result?.type).toBe('image')
  })

  it('普通新建仍在落盘时从项目库点教程：复用真实单飞槽位，只建一个普通项目且绝不写入样片', async () => {
    const slot: InFlightSlot<ProjectCreationOutcome> = { current: null }
    const createdProjects: string[] = []
    let releaseNormalCreate!: (projectId: string) => void
    const normalCreateGate = new Promise<string>((resolve) => {
      releaseNormalCreate = resolve
    })

    const createAndOpenProject = (spec: { workspaceMode: WorkspaceMode; project: () => Promise<string> }) =>
      shareProjectCreation(slot, async () => {
        const projectId = await spec.project()
        createdProjects.push(projectId)
        useWorkbenchStore.getState().setWorkspaceMode(spec.workspaceMode)
        await openProject(projectId)
        return { projectId, opened: true }
      })

    // 第一笔：普通「新建项目」先占住真实 shareInFlight 单飞槽位，落盘尚未返回。
    const normalFlight = createAndOpenProject({
      workspaceMode: 'creation',
      project: () => normalCreateGate,
    })

    // 第二笔：在第一笔挂起期间，从项目库问号点「剪一条片子」。
    const createTutorialProject = vi.fn(async () => 'proj-tutorial')
    const tutorialFlight = executeHelpTutorial('cut-film', {
      inProject: false,
      openFirstFilm: vi.fn(),
      createAndOpenProject,
      createProject: createTutorialProject,
      setWorkspaceMode: (mode) => useWorkbenchStore.getState().setWorkspaceMode(mode),
      setActiveCategoryId: (categoryId) => useWorkbenchStore.getState().setActiveCategoryId(categoryId),
      t: i18n.t,
    })

    releaseNormalCreate('proj-normal')
    const [normalOutcome] = await Promise.all([normalFlight, tutorialFlight])

    expect(normalOutcome).toEqual({ projectId: 'proj-normal', opened: true })
    expect(createdProjects).toEqual(['proj-normal'])
    expect(createTutorialProject).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    expect(useWorkbenchStore.getState().workspaceMode).toBe('creation')
    expect(shownTimeline(useWorkbenchStore.getState()).tracks.every((track) => track.clips.length === 0)).toBe(true)
  })

  it('两条不同教程并发点击：单飞去重只建一个项目，且只让最先启动的那条写入教程内容', async () => {
    const slot: InFlightSlot<ProjectCreationOutcome> = { current: null }
    const createdProjects: string[] = []
    let releaseFirstTutorial!: (projectId: string) => void
    const firstTutorialGate = new Promise<string>((resolve) => {
      releaseFirstTutorial = resolve
    })

    const createAndOpenProject = (spec: { workspaceMode: WorkspaceMode; project: () => Promise<string> }) =>
      shareProjectCreation(slot, async () => {
        const projectId = await spec.project()
        createdProjects.push(projectId)
        useWorkbenchStore.getState().setWorkspaceMode(spec.workspaceMode)
        await openProject(projectId)
        return { projectId, opened: true }
      })

    const firstCreateProject = vi.fn(() => firstTutorialGate)
    const secondCreateProject = vi.fn(async () => 'proj-change-area')

    const firstTutorial = executeHelpTutorial('cut-film', {
      inProject: false,
      openFirstFilm: vi.fn(),
      createAndOpenProject,
      createProject: firstCreateProject,
      setWorkspaceMode: (mode) => useWorkbenchStore.getState().setWorkspaceMode(mode),
      setActiveCategoryId: (categoryId) => useWorkbenchStore.getState().setActiveCategoryId(categoryId),
      t: i18n.t,
    })
    const secondTutorial = executeHelpTutorial('change-area', {
      inProject: false,
      openFirstFilm: vi.fn(),
      createAndOpenProject,
      createProject: secondCreateProject,
      setWorkspaceMode: (mode) => useWorkbenchStore.getState().setWorkspaceMode(mode),
      setActiveCategoryId: (categoryId) => useWorkbenchStore.getState().setActiveCategoryId(categoryId),
      t: i18n.t,
    })

    releaseFirstTutorial('proj-cut')
    await Promise.all([firstTutorial, secondTutorial])

    expect(createdProjects).toEqual(['proj-cut'])
    expect(firstCreateProject).toHaveBeenCalledTimes(1)
    expect(secondCreateProject).not.toHaveBeenCalled()
    expect(useWorkbenchStore.getState().workspaceMode).toBe('preview')
    expect(shownTimeline(useWorkbenchStore.getState()).tracks.some((track) => track.clips.length > 0)).toBe(true)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)
  })
})
