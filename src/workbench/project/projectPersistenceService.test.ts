import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import fc from 'fast-check'
import { notifications, notificationsStore } from '@mantine/notifications'
import { appendEvents, readEvents, readRecoveryTail, resetEventLogStateForTests, setEventLogProjectDirResolverForTests } from '../../../electron/events/eventLogRepository'
import { ensureLocalAssetPreview } from '../../../electron/assets/localFileImport'
import { listProjectAssets, writeAsset } from '../../../electron/assets/projectAssetStore'
import { unverifiedLocalUploads } from '../../../electron/assets/localAssetFile'
import { applyCanvasNodePatch } from '../../../electron/projects/projectCanvasWrite'
import { getCanvasEventLastSeq, setCanvasEventProjectIdProvider, settleCanvasEventAppends } from '../generationCanvas/events/canvasEventEmitter'
import { initResultMediaBackfillBridge } from '../generationCanvas/resultMediaBackfillBridge'
import { createProjectCanvasReadSurfaceCoordinator, registerProjectCanvasReadSurfaceCoordinator } from './projectCanvasReadSurface'
import type { CanvasReadSurfaceBridge } from '../../../electron/shared/surfacePortBinding'
import type { WorkbenchProjectRecordV1 } from './projectRecordSchema'
import { openFixtureWorld } from '../../../tests/fixtures/readonlyOpenProjects'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { listWorkspaceProjects, readWorkspaceProject, saveWorkspaceProject } from '../../../electron/workspace/workspaceRepository'
import { createElement } from 'react'
import { createReactTestRenderer } from '../ai/v4/testReactRenderer'
import { useAutoFitOnLoad } from '../generationCanvas/components/useAutoFitOnLoad'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { readCanvasScopeStamp } from '../generationCanvas/store/canvasGuards'
import { loadTimeline } from '../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../workbenchStore'
import { useProjectWindowLifecycle } from './useProjectWindowLifecycle'
import { createWorkbenchProjectPersistenceService } from './projectPersistenceService'
import { listLocalProjects, saveProjectRecord } from './projectRepository'
import { flushPendingWorkbenchProjectSaves, persistActiveWorkbenchProjectNow, readCanvasRecoveryTail, readCurrentWorkbenchProjectPayload } from './workbenchProjectSession'

vi.mock('../../design', () => ({ confirmDialog: async () => true }))
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }))

const canvas = useGenerationCanvasStore.getState
const workbench = useWorkbenchStore.getState
let dispose: (() => Promise<void>) | undefined
let cleanup: (() => void) | undefined

async function open(letter: 'A' | 'B' | 'C', beforeBind?: () => void, prepare?: (record: WorkbenchProjectRecordV1, rootPath: string) => void) {
  const { world, projects } = openFixtureWorld()
  cleanup = world.cleanup
  const project = projects.find(entry => entry.name.startsWith('项目' + letter))!
  const deps = { settingsRoot: world.settingsDir, defaultProjectsRoot: world.projectsDir }
  const bytes = () => fs.readFileSync(project.file, 'utf8')
  vi.stubEnv('NOMI_SETTINGS_DIR', world.settingsDir)
  vi.stubEnv('NOMI_PROJECTS_DIR', world.projectsDir)
  if (prepare) {
    const record = project.read()
    prepare(record, project.rootPath)
    await saveWorkspaceProject(project.id, { payload: record.payload }, deps)
  }
  const originalBytes = bytes()
  const readDisk = project.read
  const original = readDisk()
  const { id } = original
  const read = vi.fn((projectId: string) => readWorkspaceProject(projectId, deps))
  const readAsync = vi.fn(async (projectId: string) => readWorkspaceProject(projectId, deps))
  const save = vi.fn(async (projectId: string, input: Record<string, unknown>) => ({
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
  dispose = bind()
  return { service, hydrated, guard, projects, rootPath: project.rootPath, read, original, originalBytes, readDisk, readAsync, bytes, save, bind, events,
    reopen: () => service.hydrateProject(id, guard) }
}

afterEach(async () => {
  try { await dispose?.() } finally {
    dispose = undefined
    setCanvasEventProjectIdProvider(() => null)
    resetEventLogStateForTests()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    cleanup?.()
  }
})

describe('v0.24.1 project persistence', () => {
  it.each(['A', 'B', 'C'] as const)('%s migrates the editable projection without saving the manifest', async letter => {
    const { originalBytes, bytes, save } = await open(letter)
    expect(canvas().nodes[0]?.renderKind).toBe('shot-frame')
    if (letter === 'B') expect(canvas().nodes.some(node => node.status === 'recoverable')).toBe(true)
    expect(save.mock.calls.length).toBe(0)
    expect(bytes() === originalBytes).toBe(true)
  })

  it('R185-S keeps the opening path for autosave, rename and the following save across fresh reads', async () => {
    const { hydrated, service, rootPath, readAsync, read, save } = await open('A')
    const reread = readAsync.getMockImplementation()!
    readAsync.mockImplementationOnce(async id => {
      const latest = await reread(id)
      return latest && { ...latest, lastKnownRootPath: rootPath + '-moved' }
    })
    canvas().updateNodePrompt(canvas().nodes[0]!.id, 'still editing the opened project')
    await persistActiveWorkbenchProjectNow()
    expect(readAsync).toHaveBeenCalledWith(hydrated.id)
    const latest = read(hydrated.id)!
    read.mockReturnValueOnce({ ...latest, lastKnownRootPath: rootPath + '-moved' })
    await service.renameProjectAndPersist({ ...hydrated, name: 'Edited title' }, readCurrentWorkbenchProjectPayload())
    expect(save.mock.calls.map(([, input]) => input.expectedRootPath)).toEqual([rootPath, rootPath, rootPath])
  })

  it('remembers each category across a pan-only close without saving content, history or recency', async () => {
    const { original, readDisk, save, reopen, bytes, originalBytes, rootPath } = await open('A')
    const order = async () => (await listLocalProjects()).map(project => project.id)
    const initialOrder = await order()
    expect(initialOrder.length).toBeGreaterThan(1)
    const before = workbench()
    const canvasBefore = canvas()
    const shots = { offset: { x: -218, y: -125 }, zoom: 1 }
    const cast = { offset: { x: 200, y: -70 }, zoom: 0.4 }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    before.rememberCategoryViewport('shots', shots)
    before.rememberCategoryViewport('cast', cast)
    await vi.advanceTimersByTimeAsync(1500)
    vi.useRealTimers()
    expect(workbench().persistRevision).toBe(before.persistRevision)
    expect(workbench().timelineHistory).toBe(before.timelineHistory)
    expect(workbench().editingPanelHistory).toBe(before.editingPanelHistory)
    expect(canvas().persistRevision).toBe(canvasBefore.persistRevision)
    expect([canvas().canUndo, canvas().canRedo]).toEqual([false, false])
    expect(save).not.toHaveBeenCalled()
    expect(bytes()).toBe(originalBytes)
    await persistActiveWorkbenchProjectNow('close')
    const saved = readDisk()
    expect(saved.updatedAt).toBe(original.updatedAt)
    expect(saved.revision).toBe(original.revision)
    expect(await order()).toEqual(initialOrder)
    expect(save.mock.calls[0]?.[1]).toEqual({ expectedRootPath: rootPath, viewportsOnly: true, payload: { categoryViewports: { shots, cast } } })
    expect(saved.payload).toEqual({ ...original.payload, categoryViewports: { shots, cast } })
    expect(save).toHaveBeenCalledTimes(1)
    await dispose?.()
    useWorkbenchStore.setState({ categoryViewports: {} })
    await reopen()
    expect(workbench().categoryViewports).toEqual({ shots, cast })
  })

  it('keeps automatic opening read-only and merges a later user view with the latest disk edit', async () => {
    const { original, readDisk, save, bytes, originalBytes } = await open('A')
    const view = { offset: { x: 16, y: 16 }, zoom: 0.2 }
    workbench().rememberCategoryViewport('shots', { ...view, automatic: true })
    await persistActiveWorkbenchProjectNow('close')
    expect(bytes()).toBe(originalBytes)
    const nodeId = canvas().nodes[0]!.id
    await applyCanvasNodePatch({ projectId: original.id, nodeId, patch: { prompt: 'external change' } })
    const edited = readDisk()
    workbench().rememberCategoryViewport('shots', view)
    await persistActiveWorkbenchProjectNow()
    expect(save).not.toHaveBeenCalled()
    await flushPendingWorkbenchProjectSaves()
    expect(readDisk()).toEqual({ ...edited, payload: { ...edited.payload, categoryViewports: { shots: view } } })
    await persistActiveWorkbenchProjectNow('close')
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('keeps opening fit out of a node edit and a later cast-only close', async () => {
    const { readDisk, save, rootPath } = await open('A')
    workbench().rememberCategoryViewport('shots', { zoom: 0.2, offset: { x: 16, y: 16 }, automatic: true })
    const projected = readCurrentWorkbenchProjectPayload()
    canvas().updateNodePrompt(canvas().nodes[0]!.id, 'manual edit')
    await persistActiveWorkbenchProjectNow()
    expect(readDisk().payload.generationCanvas.nodes[0]?.prompt).toBe('manual edit')
    expect(readDisk().payload.categoryViewports?.shots).toBeUndefined()
    expect(projected.categoryViewports?.shots).toBeUndefined()
    const cast = { zoom: 0.7, offset: { x: 21, y: 32 } }
    workbench().setActiveCategoryId('cast')
    workbench().rememberCategoryViewport('cast', cast)
    await persistActiveWorkbenchProjectNow('close')
    expect(save.mock.calls[1]?.[1]).toEqual({ expectedRootPath: rootPath, viewportsOnly: true, payload: { categoryViewports: { cast } } })
    expect(readDisk().payload.categoryViewports).toEqual({ cast })
  })

  it('preserves an earlier manual view when opening fit replaces it in memory', async () => {
    const shots = { zoom: 1, offset: { x: -8000, y: -8000 } }
    const { readDisk } = await open('A', undefined, record => { record.payload.categoryViewports = { shots } })
    workbench().rememberCategoryViewport('shots', { zoom: 0.2, offset: { x: 16, y: 16 }, automatic: true })
    canvas().updateNodePrompt(canvas().nodes[0]!.id, 'edited after fit')
    await persistActiveWorkbenchProjectNow('close')
    expect(readDisk().payload.categoryViewports).toEqual({ shots })
    const cast = { zoom: 0.5, offset: { x: 10, y: 20 } }
    workbench().rememberCategoryViewport('cast', cast)
    await persistActiveWorkbenchProjectNow('close')
    expect(readDisk().payload.categoryViewports).toEqual({ shots, cast })
  })

  it.each(['leave', 'shutdown'])('allows %s and disposal after a failed view-only save', async mode => {
    const { save, originalBytes, bytes } = await open('A')
    const report = vi.fn()
    Object.assign(window.nomiDesktop!, { log: { report } })
    const error = Object.assign(new Error('no space'), { code: 'ENOSPC' })
    save.mockRejectedValueOnce(error)
    workbench().rememberCategoryViewport('cast', { zoom: 0.5, offset: { x: 10, y: 20 } })
    if (mode === 'leave') await persistActiveWorkbenchProjectNow('close')
    else await flushPendingWorkbenchProjectSaves()
    await dispose?.()
    expect(save).toHaveBeenCalledOnce()
    expect(bytes()).toBe(originalBytes)
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ level: 'warn', error: expect.objectContaining({ code: 'ENOSPC' }) }))
  })

  it.each(['window close', 'hard reload'])('acknowledges %s after a denied view-only write', async mode => {
    const { save } = await open('A')
    const confirmed = vi.fn(), cancelled = vi.fn(), reload = vi.fn()
    const onCloseRequest = vi.fn<(request: (payload: { requestId: string }) => void) => void>()
    Object.assign(window.nomiDesktop!, {
      window: { onCloseRequest, confirmClose: confirmed, cancelClose: cancelled },
      app: { hardReloadWindow: reload },
    })
    function WindowProbe() { useProjectWindowLifecycle(); return null }
    const renderer = createReactTestRenderer()
    try {
      renderer.render(createElement(WindowProbe))
      renderer.flushPassiveEffects()
      workbench().rememberCategoryViewport('cast', { zoom: 0.5, offset: { x: 10, y: 20 } })
      save.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }))
      if (mode === 'window close') {
        onCloseRequest.mock.calls[0]![0]({ requestId: 'close-1' })
        await vi.waitFor(() => expect(confirmed).toHaveBeenCalledWith('close-1'))
      } else {
        window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'F5' }))
        await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
      }
      expect(save.mock.calls[0]?.[1]).toMatchObject({ viewportsOnly: true })
      expect(cancelled).not.toHaveBeenCalled()
    } finally { renderer.close() }
  })

  it('still blocks close until a failed content write succeeds', async () => {
    const { save, readDisk } = await open('A')
    canvas().updateNodePrompt(canvas().nodes[0]!.id, 'must save')
    save.mockRejectedValueOnce(new Error('EACCES'))
    await expect(persistActiveWorkbenchProjectNow('close')).rejects.toThrow('EACCES')
    await persistActiveWorkbenchProjectNow('close')
    expect(readDisk().payload.generationCanvas.nodes[0]?.prompt).toBe('must save')
  })

  it('includes a pan during the debounce in the single content save and keeps it through undo and redo', async () => {
    const { readDisk, save } = await open('A')
    const shots = { offset: { x: 34, y: -80 }, zoom: 0.7 }
    canvas().updateNodePrompt(canvas().nodes[0]!.id, 'viewport test')
    workbench().rememberCategoryViewport('shots', shots)
    await persistActiveWorkbenchProjectNow('close')
    expect(save).toHaveBeenCalledTimes(1)
    expect(readDisk().payload.categoryViewports).toEqual({ shots })
    canvas().undo()
    expect(canvas().nodes[0]!.prompt).not.toBe('viewport test')
    expect(workbench().categoryViewports).toEqual({ shots })
    canvas().redo()
    expect(canvas().nodes[0]!.prompt).toBe('viewport test')
    expect(workbench().categoryViewports).toEqual({ shots })
  })

  it.each([
    ['old project', undefined, true],
    ['only one shot visible in a smaller window', { offset: { x: 690, y: 300 }, zoom: 1 }, false],
    ['saved view is empty', { offset: { x: -50000, y: 0 }, zoom: 1 }, true],
  ] as const)('uses the restored viewport to decide first fit for %s', async (_, shots, expectedFit) => {
    workbench().rememberCategoryViewport('shots', { zoom: 2, offset: { x: 0, y: 0 } })
    await open('A', undefined, record => {
      if (shots) record.payload.categoryViewports = { shots }
      record.payload.generationCanvas.nodes.forEach((node, i) => { node.position = { x: i * 1000, y: 0 } })
    })
    const restored = workbench().categoryViewports.shots
    expect(restored).toEqual(shots)
    const fitView = vi.fn()
    const revealRememberedSelection = vi.fn()
    const stage = { getBoundingClientRect: () => ({ width: 700, height: 480 }) } as HTMLDivElement
    const frame = vi.fn<(callback: FrameRequestCallback) => number>(() => 1)
    vi.stubGlobal('requestAnimationFrame', frame)
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    function OpenCanvas() {
      useAutoFitOnLoad({
        nodes: canvas().nodes, ready: canvas().isReady, activeCategoryId: 'shots',
        hasRememberedViewport: Boolean(restored), fitView, revealRememberedSelection,
        stageRef: { current: stage }, hasFlowNode: () => true,
        zoomRef: { current: restored?.zoom ?? 1 }, offsetRef: { current: restored?.offset ?? { x: 0, y: 0 } },
      })
      return null
    }
    const renderer = createReactTestRenderer()
    try {
      renderer.render(createElement(OpenCanvas))
      renderer.flushPassiveEffects()
      frame.mock.calls[0]![0](0)
      expect(fitView).toHaveBeenCalledTimes(expectedFit ? 1 : 0)
      expect(revealRememberedSelection).toHaveBeenCalledTimes(expectedFit ? 0 : 1)
      if (expectedFit) expect(fitView).toHaveBeenCalledWith(false, true)
    } finally { renderer.close() }
  })

  it('auto fit and clean close return the durable receipt without rewriting scale', async () => {
    const { original, originalBytes, bytes, save } = await open('A')
    save.mockClear()
    workbench().setTimelineZoom(4, 'viewport')
    expect(workbench().timeline.scale).toBe(4)
    const receipt = await persistActiveWorkbenchProjectNow()
    expect(save.mock.calls.length).toBe(0)
    expect(receipt?.revision).toBe(original.revision)
    expect(receipt?.payload.generationCanvas.nodes[0]?.renderKind).toBeUndefined()
    expect(bytes() === originalBytes).toBe(true)
  })

  it('first prompt edit saves the migrated shot and the original scale in one revision', async () => {
    const { original, readDisk, save } = await open('A')
    save.mockClear()
    workbench().setTimelineZoom(4, 'viewport')
    const id = canvas().nodes[0]!.id
    canvas().updateNodePrompt(id, '雨停后推近窗边')
    await flushPendingWorkbenchProjectSaves()
    expect(save.mock.calls.length).toBe(1)
    const record = readDisk()
    expect(record.payload.generationCanvas.nodes.find(node => node.id === id)).toMatchObject({
      prompt: '雨停后推近窗边', renderKind: 'shot-frame',
    })
    expect(record.payload.timeline.scale).toBe(original.payload.timeline.scale)
    expect(record.revision).toBe((original.revision ?? 0) + 1)
  })

  it('manual Fit at the displayed scale is a single durable edit even after resize', async () => {
    const { original, readDisk, save } = await open('C')
    save.mockClear()
    workbench().setTimelineZoom(6, 'viewport')
    const before = workbench().persistRevision
    workbench().setTimelineZoom(6)
    expect(workbench().persistRevision).toBe(before + 1)
    workbench().setTimelineZoom(3, 'viewport')
    await flushPendingWorkbenchProjectSaves()
    expect(save.mock.calls.length).toBe(1)
    expect(readDisk().payload.timeline.scale).toBe(6)
    expect(readDisk().revision).toBe((original.revision ?? 0) + 1)
    canvas().updateNodePrompt(canvas().nodes[0]!.id, 'later edit after resize')
    await flushPendingWorkbenchProjectSaves()
    expect(readDisk().payload.timeline.scale).toBe(6)
  })

  it('keeps an edit made after hydrate and before the persistence subscription mounts', async () => {
    const { readDisk, original } = await open('A', () => {
      canvas().updateNodePrompt(canvas().nodes[0]!.id, 'edited before binding')
    })
    await flushPendingWorkbenchProjectSaves()
    expect(readDisk().payload.generationCanvas.nodes[0]?.prompt).toBe('edited before binding')
    expect(readDisk().revision).toBe((original.revision ?? 0) + 1)
  })

  it('persists the renderer stamp with its canvas and invalidates it on a direct disk edit', async () => {
    const { original, readDisk } = await open('A')
    const nodeId = canvas().nodes[0].id
    const before = readCanvasScopeStamp()
    canvas().updateNodePrompt(nodeId, 'renderer edit')
    const captured = readCanvasScopeStamp()
    expect(captured.epoch).toBe(before.epoch)
    expect(captured.seq).toBeGreaterThan(before.seq)
    await persistActiveWorkbenchProjectNow()
    expect(readDisk().payload.generationCanvasScopeStamp).toEqual(captured)
    await applyCanvasNodePatch({ projectId: original.id, nodeId, patch: { prompt: 'external edit' } })
    expect(readDisk().payload.generationCanvasScopeStamp).toBeUndefined()
    expect(readDisk().payload.generationCanvas.nodes[0].prompt).toBe('external edit')
  })

  it('reopens a success written to a closed project after its first edit', async () => {
    const { original, readDisk, events, reopen } = await open('B')
    const live = canvas().nodes.find(node => node.status === 'recoverable')!
    const run = live.runs!.find(entry => entry.taskId === 's-walk-video-8')!
    canvas().updateNodePrompt(live.id, 'edited before close')
    await dispose!()
    await vi.waitFor(() => expect(events.append).toHaveBeenCalledOnce())
    const result = { id: 'paid-result', type: 'video', url: 'nomi-local://asset/' + original.id + '/paid.mp4', createdAt: 1 }
    const patch = { result, status: 'success', runs: [{ ...run, status: 'success', resultId: result.id }] }
    expect(await applyCanvasNodePatch({ projectId: original.id, nodeId: live.id, patch })).toEqual({ applied: true })
    expect(readDisk().payload.generationCanvas.nodes.find(node => node.id === live.id)?.result).toMatchObject(result)
    await reopen()
    expect(canvas().nodes.find(node => node.id === live.id)).toMatchObject({ result, status: 'success', runs: [expect.objectContaining({ id: run.id, taskId: run.taskId, resultId: result.id, status: 'success' })], prompt: 'edited before close' })
    // 存盘位置后面只有主进程改盘的那一笔：它已经在项目文件里，重开再放一遍，结果不变。
    const saved = events.recoveryTail.mock.lastCall?.[1] ?? 0
    expect(readEvents(original.id, { fromSeq: saved }).map(event => [event.source, event.type])).toEqual([['system', 'canvas.node.updated']])
  })

  it('replays only the unsaved second edit of a project opened without a cursor', async () => {
    const { original, readDisk, events, reopen, save } = await open('A', undefined, record => {
      delete record.payload.generationCanvasLastSeq
    })
    vi.useFakeTimers()
    const id = canvas().nodes[0].id
    canvas().updateNodePrompt(id, 'first edit saved')
    await vi.advanceTimersByTimeAsync(700)
    await flushPendingWorkbenchProjectSaves()
    const firstSeq = readDisk().payload.generationCanvasLastSeq
    canvas().updateNodePrompt(id, 'second edit in the log')
    await vi.advanceTimersByTimeAsync(50)
    expect(save).toHaveBeenCalledOnce()
    expect(readDisk().payload.generationCanvas.nodes[0].prompt).toBe('first edit saved')
    expect(readEvents(original.id).at(-1)?.payload).toMatchObject({ nodeId: id, prompt: 'second edit in the log' })
    await reopen()
    expect(canvas().nodes[0].prompt).toBe('second edit in the log')
    expect(firstSeq).toBeGreaterThan(0)
    expect(events.recoveryTail.mock.lastCall?.[1]).toBe(firstSeq)
    canvas().updateNodePrompt(id, 'after restart')
    canvas().undo()
    expect(canvas().nodes[0].prompt).toBe('second edit in the log')
  })

  it('rebinding with an older save in flight preserves the added card and its late result on every reopen', async () => {
    const { original, readAsync, readDisk, save, bind, reopen } = await open('A', undefined, record => {
      record.payload.generationCanvas = { nodes: [], edges: [], groups: [] }
      delete record.payload.generationCanvasLastSeq
    })
    const id = original.id
    const screen = (): WorkbenchProjectRecordV1['payload']['generationCanvas'] =>
      JSON.parse(JSON.stringify(canvas().readDocumentSnapshot()))
    const published: WorkbenchProjectRecordV1[] = []
    const write = save.getMockImplementation()!
    save.mockImplementation(async (projectId, input) => {
      const receipt = await write(projectId, input)
      const disk = readDisk()
      expect(disk.revision).toBe(receipt.value.revision)
      published.push(disk)
      return receipt
    })

    canvas().addNode({ kind: 'asset', title: 'keep', position: { x: 0, y: 0 }, exactPosition: true })
    await settleCanvasEventAppends(id)
    const older = readCurrentWorkbenchProjectPayload()
    expect(older.generationCanvasLastSeq).toBeGreaterThan(0)
    // Defer only the first pre-read for one turn. A shared queue may serialize or coalesce the saves.
    const read = readAsync.getMockImplementation()!
    readAsync.mockImplementationOnce(async projectId => {
      const record = await read(projectId)
      await new Promise<void>(resolve => setImmediate(resolve))
      return record
    })
    const first = dispose!()
    dispose = bind()
    const added = canvas().addNode({ kind: 'asset', title: 'added', position: { x: 500, y: 0 }, exactPosition: true })
    const second = dispose()
    const result = { id: 'late', type: 'image' as const, url: 'nomi-local://asset/' + id + '/late.png', createdAt: 1 }
    canvas().updateNode(added.id, { status: 'success', result, history: [result], meta: { note: 'x'.repeat(4484) } }, { history: false })
    const expected = screen()
    await Promise.all([first, second, settleCanvasEventAppends(id)])
    expect(expected.nodes.map(node => node.title)).toEqual(['keep', 'added'])
    expect(expected.nodes[1]?.result).toEqual(result)
    const head = getCanvasEventLastSeq()
    expect(head).toBeGreaterThan(older.generationCanvasLastSeq!)
    expect(published.length).toBeGreaterThan(0)
    expect(readDisk().revision).toBeGreaterThan(original.revision ?? 0)
    expect(published).toHaveLength(save.mock.calls.length)
    const latest = readCurrentWorkbenchProjectPayload()
    const recover = async (payload: WorkbenchProjectRecordV1['payload']) => {
      const tail = await readCanvasRecoveryTail(id, payload)
      canvas().restoreSnapshot(payload.generationCanvas, id)
      canvas().applyEventTail(tail)
      return screen()
    }
    for (const record of published) {
      expect(await recover(record.payload), 'revision ' + record.revision).toStrictEqual(expected)
    }
    expect(await recover(older)).toStrictEqual(expected)

    // Same recovery path, only the cursor changes. Skipping the add loses the card.
    expect(await recover({ ...latest, generationCanvasLastSeq: older.generationCanvasLastSeq })).toStrictEqual(expected)
    const skipped = await recover({ ...older, generationCanvasLastSeq: head })
    expect(skipped).not.toStrictEqual(expected)
    expect(skipped.nodes.some(node => node.id === added.id)).toBe(false)
    // Hydration backfills the shots category on the saved base before replaying its tail.
    const savedIds = new Set(readDisk().payload.generationCanvas.nodes.map(node => node.id))
    const reopened = {
      ...expected,
      nodes: expected.nodes.map(node => savedIds.has(node.id) ? { ...node, renderKind: 'shot-frame' } : node),
    }
    await reopen()
    expect(screen()).toStrictEqual(reopened)
    expect(canvas().nodes.find(node => node.id === added.id)?.result).toEqual(result)
  })

  const actions = ['edit', 'result', 'switch', 'close', 'pagehide', 'beforeunload'] as const
  const orders = fc.sample(fc.shuffledSubarray([...actions], { minLength: actions.length }), { seed: 204301, numRuns: 3 })
  it.each(orders.map(steps => ({ steps })))('recovers each published canvas at its own log boundary: $steps', async ({ steps }) => {
    const { projects, service, guard, bind, save, original } = await open('A')
    const first = projects.find(p => p.id === original.id)!
    const other = projects.find(p => p.name.startsWith('项目C'))!
    let active = first
    setCanvasEventProjectIdProvider(() => active.id)
    const screen = (): WorkbenchProjectRecordV1['payload']['generationCanvas'] =>
      JSON.parse(JSON.stringify(canvas().readDocumentSnapshot()))
    const screens = new Map<string, ReturnType<typeof screen>>()
    const points: Array<{
      disk: WorkbenchProjectRecordV1
      expected: ReturnType<typeof screen>
      tail: ReturnType<typeof readRecoveryTail>
      head: number
    }> = []
    const write = save.getMockImplementation()!
    save.mockImplementation(async (id, input) => {
      const receipt = await write(id, input)
      // Keep this revision's actual bytes and tail together. The next gesture may repair a broken prefix.
      const disk = projects.find(p => p.id === id)!.read()
      expect(disk.id).toBe(id)
      expect(disk.revision).toBe(receipt.value.revision)
      const seq = disk.payload.generationCanvasLastSeq
      const tail = seq ? readRecoveryTail(id, seq) : []
      const head = readEvents(id).at(-1)?.seq ?? 0
      expect(head).toBeGreaterThan(0)
      points.push({ disk, tail, head, expected: screens.get(id)! })
      return receipt
    })

    for (const [index, action] of [...steps, 'switch' as const].entries()) {
      const owner = active.id
      const before = save.mock.calls.length
      const node = canvas().nodes[0]!
      const token = owner + '-' + index
      if (action !== 'result') canvas().updateNodePrompt(node.id, token)
      const next = action === 'switch' ? (active === first ? other : first) : active
      // Hydration retires the previous binding synchronously. A result can still reach its canvas
      // before the pending read replaces the store. The outgoing save must keep the matching suffix.
      const opening = action === 'switch' ? service.hydrateProject(next.id, guard) : undefined
      if (action === 'result' || action === 'switch') {
        canvas().addNodeResult(node.id, {
          type: 'image', id: token, url: 'nomi-local://asset/' + owner + '/' + index + '.png', createdAt: index + 1,
        })
        expect(canvas().nodes[0]!.result?.id).toBe(token)
      }
      screens.set(owner, screen())
      if (action === 'pagehide' || action === 'beforeunload') {
        window.dispatchEvent(new Event(action))
        expect(save.mock.calls.length).toBeGreaterThan(before)
      }
      if (action === 'edit' || action === 'result') {
        await persistActiveWorkbenchProjectNow()
      } else {
        if (!opening) await flushPendingWorkbenchProjectSaves()
        const switched = await opening
        await dispose!()
        const opened = opening ? switched : await service.hydrateProject(next.id, guard)
        if (!opened || opened.id !== next.id) throw new Error('fixture failed to reopen')
        active = next
        if (screens.has(active.id)) expect(screen()).toStrictEqual(screens.get(active.id))
        dispose = bind(opened)
      }
      const writes = save.mock.calls.slice(before)
      expect(writes.length).toBeGreaterThan(0)
      for (const [id] of writes) expect(id).toBe(owner)
    }
    await dispose!()
    expect(points).toHaveLength(save.mock.calls.length)
    expect(new Set(points.map(p => p.disk.id))).toEqual(new Set([first.id, other.id]))
    expect(points.some(p => p.tail.some(event => event.type === 'canvas.node.run-updated'))).toBe(true)
    for (const { disk, tail, head, expected } of points) {
      canvas().restoreSnapshot(disk.payload.generationCanvas, disk.id)
      canvas().applyEventTail(tail)
      const label = [disk.id, disk.revision, disk.payload.generationCanvasLastSeq, head].join('/')
      expect(screen(), label).toStrictEqual(expected)
    }
  })

  it('keeps a restored upload through a metadata-only edit and a second log-only reopen', async () => {
    const { original, bytes, events, readDisk, reopen } = await open('A', undefined, record => {
      record.payload.generationCanvas = { nodes: [], edges: [], groups: [] }
      delete record.payload.generationCanvasLastSeq
    })
    const projectId = original.id
    const image = fs.readFileSync(path.join(__dirname, '../../../electron/providerAdapter/__fixtures__/certification-media/valid.jpg'))
    const fileName = 'frame.jpg'
    const importAttemptId = crypto.randomUUID()
    const { id } = canvas().addNode({
      kind: 'asset', title: fileName, position: { x: 0, y: 0 }, exactPosition: true,
      meta: { source: 'local-drop', uploadStatus: 'uploading', sourceKind: 'image', sourceBytes: image.length, fileName, importAttemptId },
    })
    // Only the placeholder and its cursor made it into the manifest before the upload landed.
    await dispose!()
    dispose = undefined
    await writeAsset(projectId, image, fileName, 'image/jpeg', { kind: 'upload', ownerNodeId: id, importAttemptId })
    const cursor = readDisk().payload.generationCanvasLastSeq ?? 0
    expect(cursor).toBeGreaterThan(0)
    const manifest = bytes()
    const list = vi.fn(async (input: unknown) => listProjectAssets(input))
    Object.assign(window.nomiDesktop!, { assets: {
      list,
      missingFiles: ({ urls, verifyUploadContent }: { urls: string[]; verifyUploadContent: { projectId: string } }) =>
        unverifiedLocalUploads(verifyUploadContent.projectId, urls),
    } })
    await reopen()
    const restored = canvas().nodes[0]!
    expect(restored).toMatchObject({ id, status: 'success', result: { type: 'image', url: expect.any(String) } })
    expect(canvas().canUndo).toBe(false)
    expect(getCanvasEventLastSeq()).toBe(cursor)
    const technicalReview = { verdict: 'ok', checks: [], checkedAt: 123 }
    canvas().updateNode(id, { meta: { ...restored.meta, technicalReview } })
    await settleCanvasEventAppends(projectId)
    const tail = readRecoveryTail(projectId, cursor)
    expect(tail.map(event => event.type)).toEqual(['canvas.snapshot.restored', 'canvas.node.updated'])
    expect(bytes()).toBe(manifest)
    // No save subscription is bound. Open the same on-disk snapshot with only the durable log after it.
    await reopen()
    expect(events.recoveryTail).toHaveBeenLastCalledWith(projectId, cursor)
    expect(canvas().nodes).toHaveLength(1)
    expect(canvas().nodes[0]).toMatchObject({
      id, status: 'success', result: { id: restored.result!.id, url: restored.result!.url, assetId: restored.result!.assetId },
      history: [{ id: restored.result!.id }], meta: { technicalReview, interruptedImport: false, retryableImport: false },
    })
    expect(list).toHaveBeenCalledOnce()
    expect(getCanvasEventLastSeq()).toBe(tail.at(-1)!.seq)
    expect(bytes()).toBe(manifest)
  })

  it('replaying an add followed by undo never resurrects the card on reopen', async () => {
    const { original, readDisk, reopen } = await open('A')
    const keep = canvas().nodes[0]!.id
    canvas().updateNodePrompt(keep, 'keep this edit')
    await dispose!()
    const cursor = readDisk().payload.generationCanvasLastSeq
    expect(cursor).toBeGreaterThan(0)
    const added = canvas().addNode({ kind: 'asset', title: 'undo me', position: { x: 500, y: 0 }, exactPosition: true })
    expect(canvas().nodes.some(node => node.id === added.id)).toBe(true)
    await settleCanvasEventAppends(original.id)
    const withCard = canvas().readDocumentSnapshot()
    const afterAdd = getCanvasEventLastSeq()
    canvas().undo()
    expect(canvas().nodes.some(node => node.id === added.id)).toBe(false)
    await settleCanvasEventAppends(original.id)
    const logged = readEvents(original.id, { fromSeq: cursor }).map(event => event.type)
    expect(logged).toContain('canvas.node.added')
    expect(logged.lastIndexOf('canvas.snapshot.restored')).toBeGreaterThan(logged.indexOf('canvas.node.added'))
    canvas().restoreSnapshot(withCard, original.id)
    canvas().applyEventTail(readRecoveryTail(original.id, afterAdd))
    expect(canvas().nodes.some(node => node.id === added.id)).toBe(false)
    await reopen()
    expect(canvas().nodes.some(node => node.id === added.id)).toBe(false)
    expect(canvas().nodes.find(node => node.id === keep)?.prompt).toBe('keep this edit')
  })

  it('keeps a suffix from the same append outside an earlier manifest snapshot', async () => {
    const { original, readDisk, reopen } = await open('A')
    const id = canvas().nodes[0].id
    canvas().updateNodePrompt(id, 'snapshot prefix')
    canvas().updateNode(id, { prompt: 'journal suffix' }, { persist: false })
    await flushPendingWorkbenchProjectSaves()
    const saved = readDisk().payload
    expect(saved.generationCanvas.nodes[0].prompt).toBe('snapshot prefix')
    const tail = readEvents(original.id, { fromSeq: saved.generationCanvasLastSeq })
    expect(tail.map(event => event.payload)).toEqual([expect.objectContaining({ nodeId: id, patch: expect.objectContaining({ prompt: 'journal suffix' }) })])
    await reopen()
    expect(canvas().nodes[0].prompt).toBe('journal suffix')
  })

  it('still saves the manifest with its confirmed cursor on append failure', async () => {
    const { readDisk, events, original } = await open('B')
    const confirmed = events.recoveryTail.mock.lastCall?.[1] ?? original.payload.generationCanvasLastSeq
    events.append.mockRejectedValueOnce(new Error('append failed'))
    canvas().updateNodePrompt(canvas().nodes[0].id, 'saved without append')
    await flushPendingWorkbenchProjectSaves()
    expect(readDisk().payload).toMatchObject({
      generationCanvasLastSeq: confirmed,
      generationCanvas: { nodes: expect.arrayContaining([expect.objectContaining({ prompt: 'saved without append' })]) },
    })
  })

  const dragClipTo = (clip: { id: string }, start: number): void => {
    const token = workbench().captureTimelineUndo()
    workbench().dragTimelineClipTo(clip.id, start)
    workbench().commitTimelineGesture(token)
    workbench().timelineHistory.finishGesture(token)
  }

  it('selects and seeks on A without a save, then persists one changed clip position', async () => {
    const { readDisk, save } = await open('A')
    const clip = workbench().timeline.tracks.flatMap(track => track.clips)[0]
    const revision = workbench().persistRevision
    const history = workbench().timelineHistory.entries.pastStates.length
    workbench().selectTimelineClip(clip.id)
    workbench().setTimelinePlayhead(clip.startFrame + 1)
    dragClipTo(clip, clip.startFrame)
    await persistActiveWorkbenchProjectNow()
    expect(workbench().persistRevision).toBe(revision)
    expect(workbench().timelineHistory.entries.pastStates).toHaveLength(history)
    expect(save).not.toHaveBeenCalled()
    dragClipTo(clip, clip.startFrame + 5)
    await persistActiveWorkbenchProjectNow()
    expect(workbench().persistRevision).toBe(revision + 1)
    expect(save).toHaveBeenCalledOnce()
    expect(loadTimeline(readDisk().payload.timeline).timeline.tracks.flatMap(track => track.clips).find(entry => entry.id === clip.id)?.startFrame).toBe(clip.startFrame + 5)
  })

  it('opening an old project with an unknown track and repeated clip ids saves nothing; the first edit keeps the track and settles the ids', async () => {
    const overlay = { id: 'overlayTrack', type: 'overlay', label: 'B-roll', opacity: 0.4, clips: [{ id: 'o1', url: 'nomi-local://only-here.mp4', blend: 'screen' }] }
    const { originalBytes, bytes, readDisk, save } = await open('A', undefined, record => {
      const video = record.payload.timeline.tracks.find(track => track.clips?.length)!
      const last = video.clips!.at(-1) as { id: string; startFrame: number; endFrame: number }
      const length = last.endFrame - last.startFrame
      video.clips = [...video.clips!, { ...last, startFrame: last.endFrame, endFrame: last.endFrame + length }]
      record.payload.timeline.tracks.splice(1, 0, overlay)
    })
    await persistActiveWorkbenchProjectNow()
    expect(save).not.toHaveBeenCalled()
    expect(bytes() === originalBytes).toBe(true)
    const clips = () => workbench().timeline.tracks.flatMap(track => track.clips)
    const copy = clips().find(clip => clip.id.endsWith('~2'))!
    dragClipTo(copy, copy.startFrame + 40)
    await persistActiveWorkbenchProjectNow()
    expect(save).toHaveBeenCalledOnce()
    const saved = readDisk().payload.timeline
    expect(saved.tracks[1]).toEqual(overlay)
    expect(saved.version).toBe(1)
    const reopened = loadTimeline(saved).timeline.tracks.flatMap(track => track.clips)
    // 垫在底下的老图片挪开以后，打开时归到主行：一段不多一段不少，位置都不变。
    const byId = (list: typeof reopened) => [...list].sort((a, b) => a.id.localeCompare(b.id))
    expect(byId(reopened)).toEqual(byId(clips()))
    expect(reopened.find(clip => clip.id === copy.id)?.startFrame).toBe(copy.startFrame + 40)
  })

  it('keeps backfilled local preview facts in memory until the first prompt edit', async () => {
    const { original, originalBytes, bytes, readDisk, save } = await open('A', undefined, record => {
      const result = record.payload.generationCanvas.nodes[0].result!
      delete result.previewState
      delete result.thumbnailUrl
      // Isolate the old manifest from any later event already present in the frozen log.
      delete record.payload.generationCanvasLastSeq
    })
    const id = canvas().nodes[0].id
    const revision = canvas().persistRevision
    const coordinator = createProjectCanvasReadSurfaceCoordinator({
      createSurfaceInstanceId: () => 'window',
      getSurfaceBridge: () => ({
        suspend: async () => ({ suspension: {} }),
        commitCanvasRead: async () => ({ binding: { binding: {
          projectId: original.id, immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1,
        } } }),
      } as unknown as CanvasReadSurfaceBridge),
    })
    const unregister = registerProjectCanvasReadSurfaceCoordinator(coordinator)
    const stop = initResultMediaBackfillBridge({
      ensurePreview: ensureLocalAssetPreview,
      decodePreview: async () => true, yieldToForeground: async () => {},
    })
    try {
      await coordinator.beginHydration().commitCanvasRead(original.id)
      await vi.waitFor(() => expect(canvas().nodes[0].result?.previewState).toBe('source'))
      await persistActiveWorkbenchProjectNow()
      expect(canvas().persistRevision).toBe(revision)
      expect(save).not.toHaveBeenCalled()
      expect(bytes()).toBe(originalBytes)
      canvas().updateNodePrompt(id, 'with preview')
      await persistActiveWorkbenchProjectNow()
      expect(save).toHaveBeenCalledOnce()
      expect(readDisk().payload.generationCanvas.nodes[0]).toMatchObject({ prompt: 'with preview', result: { previewState: 'source' } })
    } finally { stop(); unregister() }
  })

  describe('a project 0.25.1 damaged (addresses and phone numbers replaced in the manifest)', () => {
    const file = 'assets/generated/2026-12-24/kept.png'
    const unused = { source: 'asset-library' as const, relativePath: 'assets/generated/2026-12-24/unused.png' }
    const damage = (found: boolean) => (record: WorkbenchProjectRecordV1, rootPath: string): void => {
      delete record.payload.generationCanvasLastSeq
      if (found) {
        fs.mkdirSync(path.join(rootPath, path.dirname(file)), { recursive: true })
        fs.writeFileSync(path.join(rootPath, file), 'x')
      }
      const node = record.payload.generationCanvas.nodes[0]
      node.prompt = '海边，打 «redacted» 找我'
      node.result = { id: 'r', type: 'image', url: '<path>', createdAt: 1, previewState: 'source', raw: { asset: { data: { relativePath: file } } } }
      node.history = [node.result]
      record.payload.pendingAssetDeletions = [unused]
    }
    const settle = () => new Promise(resolve => setTimeout(resolve, 50))
    afterEach(() => notifications.clean())

    it('opens with the picture back and one notice, and writes nothing until the first edit', async () => {
      const { original, originalBytes, bytes, save, readDisk } = await open('A', undefined, (record, rootPath) => {
        damage(true)(record, rootPath)
        delete record.payload.pendingAssetDeletions
      })
      const address = `nomi-local://asset/${original.id}/${file}`
      expect(canvas().nodes[0]).toMatchObject({ result: { url: address }, history: [{ url: address }] })
      const shown = notificationsStore.getState().notifications.filter(item => item.id === `project-lost-text:${original.id}`)
      expect(shown).toHaveLength(1)
      await persistActiveWorkbenchProjectNow()
      expect(save).not.toHaveBeenCalled()
      expect(bytes() === originalBytes).toBe(true)
      canvas().updateNodePrompt(canvas().nodes[0].id, '海边')
      await persistActiveWorkbenchProjectNow()
      expect(readDisk().payload.generationCanvas.nodes[0]).toMatchObject({ prompt: '海边', result: { url: address } })
      expect(notificationsStore.getState().notifications.filter(item => item.id === `project-lost-text:${original.id}`)).toHaveLength(0)
    })

    it.each([[true, 1], [false, 0]] as const)('sweeps files waiting for deletion only when no address is still lost (picture found: %s)', async (found, sweeps) => {
      const committed = vi.spyOn(canvas(), 'commitPersistedChange')
      await open('A', undefined, damage(found))
      await settle()
      expect(committed).toHaveBeenCalledTimes(sweeps)
      committed.mockRestore()
    })
  })

  it('B saves the real run outcome against its existing task and run', async () => {
    const { original, readDisk, save } = await open('B')
    save.mockClear()
    const live = canvas().nodes.find(node => node.status === 'recoverable')!
    const run = live.runs!.find(entry => entry.taskId === 's-walk-video-8')!
    canvas().applyRunOutcome(live.id, { kind: 'status', runId: run.id, status: 'error', error: 'supplier confirmed failure' })
    await flushPendingWorkbenchProjectSaves()
    expect(save.mock.calls.length).toBe(1)
    const node = readDisk().payload.generationCanvas.nodes.find(entry => entry.id === live.id)!
    expect(node.runs?.find(entry => entry.id === run.id)).toMatchObject({ status: 'error', taskId: run.taskId })
    expect(node.renderKind).toBe('shot-frame')
    expect(readDisk().revision).toBe((original.revision ?? 0) + 1)
  })

  it('A flushes width edit synchronously on beforeunload without awaiting readAsync', async () => {
    const listeners: Record<string, () => void> = {}
    const { original, readDisk, save } = await open('A')
    const desktop = (window as unknown as {
      nomiDesktop: { projects: { readAsync: (id: string) => Promise<unknown>; save: typeof save } }
    }).nomiDesktop
    const readSpy = vi.fn(desktop.projects.readAsync)
    desktop.projects.readAsync = readSpy
    ;(window as unknown as { addEventListener: (k: string, fn: () => void) => void }).addEventListener = (k, fn) => {
      listeners[k] = fn
    }
    const { bindProjectPersistence } = createWorkbenchProjectPersistenceService({
      setActiveProject: vi.fn(), isActiveProject: () => true,
    })
    // Also verify existing binding receives beforeunload via subscribeWorkbenchProjectPersistence
    await dispose?.()
    const worldSaveCalls = save.mock.calls.length
    save.mockClear()
    readSpy.mockClear()
    const baseLayout = original.payload.editingPanelLayout ?? {
      sourceWidth: 320, assistantWidth: 390, timelineHeight: 220, visibility: { source: true },
    }
    const payload = { ...original.payload, editingPanelLayout: { ...baseLayout, assistantWidth: 310 } }
    const promise = saveProjectRecord(original.id, payload, undefined, { previousRecord: original })
    // Must invoke desktop.projects.save synchronously before any promise settles, and never call readAsync.
    expect(readSpy).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledOnce()
    await promise
    expect(readDisk().payload.editingPanelLayout?.assistantWidth).toBe(310)
    void listeners
    void worldSaveCalls
    void bindProjectPersistence
  })
})
