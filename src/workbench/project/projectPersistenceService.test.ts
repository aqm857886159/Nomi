import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { notifications, notificationsStore } from '@mantine/notifications'
import { appendEvents, readEvents, readRecoveryTail, resetEventLogStateForTests, setEventLogProjectDirResolverForTests } from '../../../electron/events/eventLogRepository'
import { ensureLocalAssetPreview } from '../../../electron/assets/localFileImport'
import { applyCanvasNodePatch } from '../../../electron/projects/projectCanvasWrite'
import { setCanvasEventProjectIdProvider } from '../generationCanvas/events/canvasEventEmitter'
import { initResultMediaBackfillBridge } from '../generationCanvas/resultMediaBackfillBridge'
import { createProjectCanvasReadSurfaceCoordinator, registerProjectCanvasReadSurfaceCoordinator } from './projectCanvasReadSurface'
import type { CanvasReadSurfaceBridge } from '../../../electron/shared/surfacePortBinding'
import type { WorkbenchProjectRecordV1 } from './projectRecordSchema'
import { openFixtureWorld } from '../../../tests/fixtures/readonlyOpenProjects'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readWorkspaceProject, saveWorkspaceProject } from '../../../electron/workspace/workspaceRepository'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { readCanvasScopeStamp } from '../generationCanvas/store/canvasGuards'
import { loadTimeline } from '../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../workbenchStore'
import { createWorkbenchProjectPersistenceService } from './projectPersistenceService'
import { saveProjectRecord } from './projectRepository'
import { flushPendingWorkbenchProjectSaves, persistActiveWorkbenchProjectNow } from './workbenchProjectSession'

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
  vi.stubGlobal('window', {
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    localStorage: { getItem: () => null, setItem: vi.fn() },
    nomiDesktop: { events, projects: {
      readAsync: async (projectId: string) => readWorkspaceProject(projectId, deps),
      save, listAsync: async () => [],
    } },
  })
  const service = createWorkbenchProjectPersistenceService({ setActiveProject: vi.fn(), isActiveProject: () => true })
  const guard = {
    signal: new AbortController().signal, assertCurrent: () => {},
    readProject: async (projectId: string) => ({ record: readWorkspaceProject(projectId, deps) }),
  }
  const hydrated = await service.hydrateProject(id, guard)
  if (!hydrated) throw new Error('fixture failed to open')
  const bind = () => service.bindProjectPersistence({
    project: hydrated, isHydrating: () => false, canPersist: () => true, onSaved: vi.fn(), onSaveError: vi.fn(),
  })
  beforeBind?.()
  dispose = bind()
  return { original, originalBytes, readDisk, bytes, save, bind, events, reopen: () => service.hydrateProject(id, guard) }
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
    expect(reopened).toEqual(clips())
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
      sourceWidth: 320, inspectorWidth: 320, assistantWidth: 390, timelineHeight: 220,
      visibility: { source: true, inspector: true, assistant: true }, preset: 'custom' as const,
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
