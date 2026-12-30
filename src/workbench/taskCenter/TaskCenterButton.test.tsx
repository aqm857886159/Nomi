// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopBridge, ExportJobEvent, ExportJobSnapshot } from '../../desktop/bridge'
import type { ProductionRunListChange, ProductionRunSummary } from '../../../electron/shared/contracts/productionRunTypes'
import '../../i18n'
import { TaskCenterButton } from './TaskCenterButton'
import { TaskCenterPanel } from './TaskCenterPanel'
import { useTaskCenterOverlayStore } from './taskCenterOverlayStore'
import { useProductionRunStore } from '../production/productionRunStore'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'

vi.mock('./TaskCenterPanel', () => ({ TaskCenterPanel: vi.fn(() => null) }))

function run(status: ProductionRunSummary['status'], revision = 0, projectId = 'a', runId = 'r'): ProductionRunSummary {
  return {
    projectId, runId, status, revision, stageId: 'generate', origin: { host: 'nomi' },
    playbook: { name: 'brand.promo', version: '1.0.0' },
    budget: { currency: 'CNY', authorized: 0, reserved: 0, actual: 0, unsettled: 0, unknownInFlight: 0 },
    updatedAt: new Date().toISOString(),
  }
}

function job(status: ExportJobSnapshot['status'], ratio = 0, projectId = 'a', id = 'j'): ExportJobSnapshot {
  return {
    projectId, id, status, progress: { stage: status, ratio, message: '' },
    updatedAt: new Date().toISOString(), cancelled: status === 'cancelled',
  } as ExportJobSnapshot
}

function fixture() {
  const runListeners = new Set<(event: ProductionRunListChange) => void>()
  const jobListeners = new Set<(event: ExportJobEvent) => void>()
  const productionRuns = {
    list: vi.fn(async (_id: string): Promise<ProductionRunSummary[]> => []),
    onChange: vi.fn((_id: string, listener: (event: ProductionRunListChange) => void) => {
      runListeners.add(listener)
      return () => runListeners.delete(listener)
    }),
  }
  const exports = {
    list: vi.fn(async (): Promise<ExportJobSnapshot[]> => []),
    onEvent: vi.fn((listener: (event: ExportJobEvent) => void) => {
      jobListeners.add(listener)
      return () => jobListeners.delete(listener)
    }),
  }
  window.nomiDesktop = { productionRuns, exports } as unknown as DesktopBridge
  const host = document.createElement('div')
  const root = createRoot(host)
  return {
    productionRuns, exports, runListeners, jobListeners,
    render: (projectId: string | null) => act(async () => { root.render(<TaskCenterButton projectId={projectId} />) }),
    unmount: () => act(() => root.unmount()),
    change: (event: ProductionRunListChange) => act(() => { runListeners.forEach(listener => listener(event)) }),
    pushJob: (type: ExportJobEvent['type'], snapshot: ExportJobSnapshot) => act(() => {
      jobListeners.forEach(listener => listener({ type, projectId: snapshot.projectId, jobId: snapshot.id, snapshot }))
    }),
    ring: () => host.querySelector('[data-task-center-ring]'),
    dot: () => host.querySelector('[data-task-center-dot]'),
    pending: () => host.querySelector('[data-task-center-trigger]')?.getAttribute('data-task-center-pending'),
    progress: () => host.querySelector('[data-task-center-trigger]')?.getAttribute('data-task-center-progress'),
    panel: () => vi.mocked(TaskCenterPanel).mock.calls.at(-1)![0],
  }
}

describe('TaskCenterButton project snapshots', () => {
  let view: ReturnType<typeof fixture>
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.useFakeTimers()
    view = fixture()
  })
  afterEach(() => {
    view.unmount()
    useProductionRunStore.getState().reset()
    expect(view.runListeners.size + view.jobListeners.size).toBe(0)
    delete window.nomiDesktop
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('keeps the production activity ring during generation and export', async () => {
    const { entries, batches } = useGenerationQueueStore.getState()
    try {
      await view.render('a')
      act(() => useGenerationQueueStore.setState({
        entries: [{
          id: 'b1:shot',
          batchId: 'b1',
          nodeId: 'shot',
          waveIndex: 0,
          state: 'queued',
          enqueuedAt: 1000,
        }],
        batches: {
          b1: {
            id: 'b1', projectId: 'a', createdAt: 0, total: 1,
            cancelRequested: false, paused: false, consecutiveFailures: 0,
          },
        },
      }))
      expect(view.pending()).toBe('1')
      expect(view.ring()).toBeNull()

      view.change({ type: 'upsert', summary: run('running', 1) })
      expect(view.pending()).toBe('2')
      expect(view.ring()?.querySelector('circle[stroke-dasharray="28 54"]')).toBeTruthy()
      expect(view.ring()?.querySelector('[stroke-dashoffset]')).toBeNull()
      expect(view.progress()).toBeNull()

      view.pushJob('progress', job('encoding', 0.65))
      expect(view.ring()).toBeTruthy()
      expect(view.progress()).toBeNull()

      view.change({ type: 'upsert', summary: run('completed', 2) })
      expect(view.ring()).toBeNull()
      expect(view.pending()).toBe('2')
    } finally {
      act(() => useGenerationQueueStore.setState({ entries, batches }))
    }
  })

  it('loads both snapshots once and stays idle after 3500ms', async () => {
    view.productionRuns.list.mockResolvedValue([run('completed')])
    view.exports.list.mockResolvedValue([job('encoding', 0.42), job('failed', 0, 'b')])
    await view.render('a')
    expect(view.progress()).toBeNull()
    expect(view.panel().exportJobs[0]?.progress.ratio).toBe(0.42)
    expect(view.dot()).toBeNull()
    expect(view.panel().productionRuns[0]?.status).toBe('completed')
    await act(async () => { vi.advanceTimersByTime(3500) })
    expect([view.productionRuns.list.mock.calls.length, view.exports.list.mock.calls.length]).toEqual([1, 1])
    expect(view.productionRuns.list).toHaveBeenCalledWith('a')
  })

  it('shows waiting, running, failure, completion, cancellation and removal immediately without reading again', async () => {
    await view.render('a')
    const push = (status: ProductionRunSummary['status'], revision: number, runId = 'r') =>
      view.change({ type: 'upsert', summary: run(status, revision, 'a', runId) })
    push('awaiting_direction', 0)
    expect(view.dot()).toBeTruthy()
    push('running', 1)
    expect(view.dot()).toBeNull()
    expect(view.ring()).toBeTruthy()
    push('needs_attention', 2)
    expect(view.dot()).toBeTruthy()
    push('running', 3)
    push('completed', 4)
    push('running', 1)
    expect(view.ring()).toBeNull()
    expect(view.panel().productionRuns.map(item => item.status)).toEqual(['completed'])
    push('draft', 0, 'other')
    push('cancelled', 1, 'other')
    expect(view.dot()).toBeNull()
    expect(view.panel().productionRuns).toContainEqual(expect.objectContaining({ status: 'cancelled' }))
    view.change({ type: 'deleted', projectId: 'a', runId: 'other', revision: 2 })
    expect(view.panel().productionRuns.map(item => item.runId)).toEqual(['r'])
    expect(view.productionRuns.list).toHaveBeenCalledTimes(1)
  })

  it('does not reinsert a removed row from a stale open detail or replace a same-revision draft projection', async () => {
    await view.render('a')
    const summary = { ...run('draft'), generationPlan: { state: 'draft' as const, cardHidden: true } }
    view.change({ type: 'upsert', summary })
    act(() => { useProductionRunStore.setState({ projectId: 'a', run: run('draft') as never }) })
    expect(view.dot()).toBeNull()
    view.change({ type: 'deleted', projectId: 'a', runId: 'r', revision: 1 })
    expect(view.panel().productionRuns).toEqual([])
    view.change({ type: 'upsert', summary: run('running', 2) })
    expect(view.ring()).toBeTruthy()
  })

  it('keeps export progress in the panel and does not toggle it closed on a second request', async () => {
    view.exports.list.mockRejectedValueOnce(new Error('no active project'))
    await view.render('a')
    view.pushJob('status', job('queued'))
    expect(view.pending()).toBe('1')
    expect(view.ring()).toBeNull()
    view.pushJob('progress', job('encoding', 0.65))
    expect(view.progress()).toBeNull()
    expect(view.ring()).toBeNull()
    for (let count = 0; count < 2; count += 1) {
      act(() => useTaskCenterOverlayStore.setState(({ openRequestSeq }) => ({ openRequestSeq: openRequestSeq + 1 })))
      expect(view.panel().opened).toBe(true)
      expect(view.panel().exportJobs[0]?.progress.ratio).toBe(0.65)
    }
    view.pushJob('result', job('succeeded', 1))
    expect(view.ring()).toBeNull()
    expect(view.panel().exportJobs[0]?.status).toBe('succeeded')
    view.pushJob('status', job('queued', 0, 'a', 'cancel'))
    view.pushJob('status', job('cancelled', 0, 'a', 'cancel'))
    expect(view.dot()).toBeNull()
    expect(view.ring()).toBeNull()
    view.pushJob('error', job('failed', 0, 'a', 'fail'))
    expect(view.dot()).toBeTruthy()
    expect(view.panel().exportJobs).toHaveLength(3)
    expect(view.exports.list).toHaveBeenCalledTimes(1)
  })

  it('merges late snapshots without undoing a push or reviving a removed row', async () => {
    let finishRuns!: (rows: ProductionRunSummary[]) => void
    let finishJobs!: (rows: ExportJobSnapshot[]) => void
    view.productionRuns.list.mockReturnValueOnce(new Promise(resolve => { finishRuns = resolve }))
    view.exports.list.mockReturnValueOnce(new Promise(resolve => { finishJobs = resolve }))
    await view.render('a')
    view.change({ type: 'upsert', summary: run('completed', 3) })
    view.change({ type: 'deleted', projectId: 'a', runId: 'gone', revision: 4 })
    view.pushJob('progress', job('encoding', 0.81))
    expect(view.progress()).toBeNull()
    expect(view.panel().exportJobs[0]?.progress.ratio).toBe(0.81)
    await act(async () => {
      finishRuns([run('running', 1), run('running', 2, 'a', 'gone'), run('completed', 1, 'a', 'past')])
      finishJobs([job('queued'), job('cancelled', 0, 'a', 'past')])
    })
    expect(view.progress()).toBeNull()
    expect(view.panel().exportJobs[0]?.progress.ratio).toBe(0.81)
    expect(view.panel().productionRuns.map(item => item.runId).sort()).toEqual(['past', 'r'])
    expect(view.panel().exportJobs).toHaveLength(2)
  })

  it('detaches on project changes and ignores stale callbacks, foreign events and previous responses', async () => {
    let finishRuns!: (rows: ProductionRunSummary[]) => void
    let finishJobs!: (rows: ExportJobSnapshot[]) => void
    view.productionRuns.list.mockReturnValueOnce(new Promise(resolve => { finishRuns = resolve }))
    view.exports.list.mockReturnValueOnce(new Promise(resolve => { finishJobs = resolve }))
    await view.render('a')
    const [old] = view.runListeners
    view.change({ type: 'upsert', summary: run('running') })
    await view.render('b')
    expect(view.runListeners.size).toBe(1)
    expect(view.jobListeners.size).toBe(1)
    expect(view.ring()).toBeNull()
    view.change({ type: 'upsert', summary: run('running') })
    view.pushJob('error', job('failed'))
    view.pushJob('progress', job('encoding', 0.35, 'b'))
    await act(async () => {
      old({ type: 'upsert', summary: run('awaiting_direction') })
      finishRuns([run('running')])
      finishJobs([job('failed')])
    })
    expect(view.progress()).toBeNull()
    expect(view.panel().exportJobs[0]?.progress.ratio).toBe(0.35)
    expect(view.dot()).toBeNull()
    expect(view.panel().productionRuns).toEqual([])
    await view.render(null)
    expect(view.runListeners.size + view.jobListeners.size).toBe(0)
    expect(view.panel().exportJobs).toEqual([])
    expect(view.productionRuns.list).toHaveBeenCalledTimes(2)
    expect(view.exports.list).toHaveBeenCalledTimes(2)
  })
})
