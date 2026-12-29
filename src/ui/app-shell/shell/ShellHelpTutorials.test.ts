import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SURFACE_PORT_BINDING_VERSION, type CanvasReadSurfaceBridge } from '../../../../electron/shared/surfacePortBinding'
import i18n from '../../../i18n'
import { useGenerationViewStore } from '../../../workbench/generation/list/generationViewStore'
import { clearHistory } from '../../../workbench/generationCanvas/events/canvasPatchHistory'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import {
  createProjectCanvasReadSurfaceCoordinator,
  registerProjectCanvasReadSurfaceCoordinator,
  type ProjectCanvasReadSurfaceCoordinator,
} from '../../../workbench/project/projectCanvasReadSurface'
import { createTimelineHistory } from '../../../workbench/history/historyMiddleware'
import { commitTimelineEdit, shownTimeline } from '../../../workbench/timeline/timelineCommit'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { executeHelpTutorial } from './ShellHelpTutorials'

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

  beforeEach(() => {
    clearHistory()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    useGenerationViewStore.setState({ view: 'canvas', reveal: null, inspectorKey: null })
    useWorkbenchStore.setState({
      workspaceMode: 'generation',
      activeCategoryId: 'shots',
      timeline: structuredClone(initialTimeline),
      timelineHistory: createTimelineHistory(),
      selectedTimelineClipIds: [],
    })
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
    clearHistory()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    useGenerationViewStore.setState({ view: 'canvas', reveal: null, inspectorKey: null })
    useWorkbenchStore.setState({
      workspaceMode: 'generation',
      activeCategoryId: 'shots',
      timeline: structuredClone(initialTimeline),
      timelineHistory: createTimelineHistory(),
      selectedTimelineClipIds: [],
    })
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
})
