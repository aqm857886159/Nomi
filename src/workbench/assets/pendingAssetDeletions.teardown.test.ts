import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import type { AssetRef } from './assetTypes'
import type { ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { clearHistory } from '../generationCanvas/events/canvasPatchHistory'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import {
  clearActiveWorkbenchProjectSaveTarget,
  setActiveWorkbenchProjectSaveTarget,
} from '../project/workbenchProjectSession'
import { useTimelineVersionStore } from '../timeline/versions/timelineVersionStore'
import { deleteAssetResult } from './deleteAssetResult'
import {
  __resetPendingAssetDeletionsForTests,
  listPersistedAssetDeletions,
  releaseLoadedProjectAssetDeletions,
  subscribePendingAssetDeletions,
  sweepPersistedAssetDeletions,
} from './pendingAssetDeletions'

const deleteFiles = vi.fn()
const logReport = vi.fn()
const hadWindow = 'window' in globalThis
const previousWindow = (globalThis as { window?: unknown }).window

function installDesktopBridge(): void {
  ;(globalThis as { window?: unknown }).window = {
    nomiDesktop: {
      workspace: { deleteFiles },
      log: { report: logReport },
    },
  }
}

function restoreWindow(): void {
  if (hadWindow) (globalThis as { window?: unknown }).window = previousWindow
  else delete (globalThis as { window?: unknown }).window
}

function loaded(projectId: string): ProjectExecutionContext {
  return {
    binding: { projectId, immutableProjectUuid: `uuid-${projectId}`, projectGeneration: 1 },
    signal: new AbortController().signal,
    assertCurrent: () => undefined,
  }
}

function image(id: string, projectId: string): GenerationNodeResult {
  return { id, type: 'image', url: `nomi-local://asset/${projectId}/assets/generated/${id}.png`, createdAt: 1 }
}

function node(result: GenerationNodeResult, history: GenerationNodeResult[]): GenerationCanvasNode {
  return { id: 'node-1', kind: 'image', title: 'result', position: { x: 0, y: 0 }, status: 'success', result, history }
}

function projectAsset(projectId: string, resultId: string): AssetRef {
  return {
    id: `node-1:${resultId}`,
    kind: 'image',
    name: 'result',
    renderUrl: `nomi-local://asset/${projectId}/assets/generated/${resultId}.png`,
    source: 'project',
    origin: { source: 'project', projectId, relativePath: `assets/generated/${resultId}.png` },
  }
}

function setCanvas(projectId: string, nodes: GenerationCanvasNode[]): void {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] }, projectId)
  // This fixture opened a readable project with no saved cuts. Null means the list is still unknown.
  useTimelineVersionStore.setState({ rows: [], files: [] })
  setActiveWorkbenchProjectSaveTarget({
    projectId,
    canPersist: () => true,
    persist: async () => ({ id: projectId } as never),
  })
}

let editStepCounter = 0
function toggleGesture(): void {
  const store = useGenerationCanvasStore.getState()
  store.updateNodes([{ nodeId: 'node-1', patch: { title: `step-${++editStepCounter}` } }])
}

async function flushTicks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 10))
}

describe('pendingAssetDeletions lifecycle, teardown isolation, and cross-project safety', () => {
  beforeEach(() => {
    installDesktopBridge()
    deleteFiles.mockReset().mockResolvedValue({ ok: true, deletedCount: 1, failedCount: 0 })
    logReport.mockReset()
    __resetPendingAssetDeletionsForTests()
    clearHistory()
    setCanvas('project-A', [node(image('a', 'project-A'), [image('a', 'project-A')])])
  })

  afterEach(() => {
    __resetPendingAssetDeletionsForTests()
    clearActiveWorkbenchProjectSaveTarget()
    useTimelineVersionStore.setState(useTimelineVersionStore.getInitialState())
    clearHistory()
    restoreWindow()
  })

  it.each([
    { label: 'unread', files: null },
    { label: 'used by a saved cut', files: ['assets/generated/kept.png'] },
  ])('does not trash a file when timeline references are $label', async ({ files }) => {
    useTimelineVersionStore.setState({ files })
    const result = await sweepPersistedAssetDeletions('project-A', [
      { source: 'asset-library', relativePath: 'assets/generated/kept.png' },
    ])
    expect(result).toEqual({ keptReferencedCount: 1, deletedFileCount: 0, failedFileCount: 0 })
    expect(deleteFiles).not.toHaveBeenCalled()
  })

  it('cancels a queued undo-eviction microtask when test reset runs before the microtask executes', async () => {
    for (let i = 0; i < 80; i += 1) toggleGesture()
    await deleteAssetResult(projectAsset('project-A', 'a'), loaded('project-A'))

    // Evict the deletion step (queues microtask), then reset immediately before the microtask ticks.
    for (let i = 0; i < 80; i += 1) toggleGesture()
    __resetPendingAssetDeletionsForTests()
    const nextListener = vi.fn()
    const unsubscribe = subscribePendingAssetDeletions(nextListener)
    deleteFiles.mockReset()

    await flushTicks()
    unsubscribe()

    expect(deleteFiles).not.toHaveBeenCalled()
    expect(nextListener).not.toHaveBeenCalled()
    expect(listPersistedAssetDeletions()).toBeUndefined()
    expect(logReport).not.toHaveBeenCalled()
  })

  it('never requeues an outgoing project failure into the newly opened project after a project switch', async () => {
    let failTrash!: (reason?: unknown) => void
    deleteFiles.mockImplementationOnce(() => new Promise((_, reject) => { failTrash = reject }))

    for (let i = 0; i < 80; i += 1) toggleGesture()
    await deleteAssetResult(projectAsset('project-A', 'a'), loaded('project-A'))
    for (let i = 0; i < 80; i += 1) toggleGesture()
    await vi.waitFor(() => expect(deleteFiles).toHaveBeenCalledOnce())

    // Creator switches from project-A to project-B while project-A's background trash is still in flight.
    await releaseLoadedProjectAssetDeletions()
    clearHistory()
    setCanvas('project-B', [node(image('b', 'project-B'), [image('b', 'project-B')])])

    // Project-A's in-flight trash fails (e.g. EBUSY on Windows): file stays safe on disk and must NOT leak into project-B's manifest.
    failTrash(new Error('EBUSY'))
    await flushTicks()

    expect(listPersistedAssetDeletions()).toBeUndefined()
  })

  it('absorbs queued undo-eviction entries when the project closes synchronously before the microtask ticks', async () => {
    for (let i = 0; i < 80; i += 1) toggleGesture()
    await deleteAssetResult(projectAsset('project-A', 'a'), loaded('project-A'))

    // Evict the step (queues microtask), then immediately close the project in the same turn.
    for (let i = 0; i < 80; i += 1) toggleGesture()
    const outcome = await releaseLoadedProjectAssetDeletions()
    await flushTicks()

    expect(outcome.deletedFileCount).toBe(1)
    expect(deleteFiles).toHaveBeenCalledExactlyOnceWith({
      projectId: 'project-A',
      relativePaths: ['assets/generated/a.png'],
    })
  })

  it('ignores stale sweep completion after reset without requeuing or firing onListChanged into the next test', async () => {
    let finishSweep!: (value: { ok: boolean; deletedCount: number; failedCount: number } | undefined) => void
    deleteFiles.mockImplementationOnce(() => new Promise((resolve) => { finishSweep = resolve }))
    const onListChanged = vi.fn()

    const sweep = sweepPersistedAssetDeletions(
      'project-A',
      [{ source: 'asset-library', relativePath: 'assets/generated/stale.png' }],
      onListChanged,
    )
    await vi.waitFor(() => expect(deleteFiles).toHaveBeenCalledOnce())

    // Simulate test ending and next test resetting state before IPC resolves (returning undefined after mockReset).
    __resetPendingAssetDeletionsForTests()
    const nextListener = vi.fn()
    const unsubscribe = subscribePendingAssetDeletions(nextListener)

    finishSweep(undefined)
    await sweep
    await flushTicks()
    unsubscribe()

    expect(onListChanged).not.toHaveBeenCalled()
    expect(nextListener).not.toHaveBeenCalled()
    expect(listPersistedAssetDeletions()).toBeUndefined()
    expect(logReport).not.toHaveBeenCalled()
  })

  it('never leaks an unhandled rejection if renderer logging itself throws during background deletion failure', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      throw new Error('console torn down')
    })
    process.on('unhandledRejection', onUnhandled)
    try {
      deleteFiles.mockRejectedValueOnce(new Error('EBUSY'))

      for (let i = 0; i < 80; i += 1) toggleGesture()
      await deleteAssetResult(projectAsset('project-A', 'a'), loaded('project-A'))
      for (let i = 0; i < 80; i += 1) toggleGesture()
      await flushTicks()

      expect(unhandled).toEqual([])
      // File stays tracked for retry while the project is still open (file remains safe on disk).
      expect(listPersistedAssetDeletions()).toEqual([
        { source: 'asset-library', relativePath: 'assets/generated/a.png', failedAttempts: 1 },
      ])
    } finally {
      process.off('unhandledRejection', onUnhandled)
      consoleSpy.mockRestore()
    }
  })

  it('registers an inflight probe that flags unawaited releases and neuters them on settle without false positives', async () => {
    const probes = (globalThis as Record<symbol, Map<string, { count: () => number; settle: () => Promise<void> }> | undefined>)[Symbol.for('nomi.inflightProbes')]
    const probe = probes?.get('pending-asset-deletions')
    expect(probe).toBeDefined()
    expect(probe!.count()).toBe(0)

    let finishTrash!: (value: { ok: boolean; deletedCount: number; failedCount: number }) => void
    deleteFiles.mockImplementationOnce(() => new Promise((resolve) => { finishTrash = resolve }))
    const onListChanged = vi.fn()

    const inFlight = sweepPersistedAssetDeletions(
      'project-A',
      [{ source: 'asset-library', relativePath: 'assets/generated/leaked.png' }],
      onListChanged,
    )
    await vi.waitFor(() => expect(deleteFiles).toHaveBeenCalledOnce())
    // Old-case proof: an unawaited release is visible to tests/setup/inflightWork.ts.
    expect(probe!.count()).toBe(1)

    // Settling the probe disposes the leaked work cleanly so it cannot poison the next test.
    await probe!.settle()
    expect(probe!.count()).toBe(0)
    finishTrash({ ok: false, deletedCount: 0, failedCount: 1 })
    await inFlight
    expect(onListChanged).not.toHaveBeenCalled()
    expect(listPersistedAssetDeletions()).toBeUndefined()

    // Positive control: a properly awaited release leaves count === 0.
    deleteFiles.mockResolvedValueOnce({ ok: true, deletedCount: 1, failedCount: 0 })
    await sweepPersistedAssetDeletions('project-A', [{ source: 'asset-library', relativePath: 'assets/generated/clean.png' }])
    expect(probe!.count()).toBe(0)
  })
})
