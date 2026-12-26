// 找回（免费续查）只认任务自己的项目身份：运行记录在提交时固定的 projectId。
// 旧记录没有这一栏时由「记录持久化在哪个项目」派生（点击找回时就在签发的项目画布上）；
// 记录说它属于别的项目就拒绝并说明，绝不把原项目的产物落进当前项目。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeRunRecord } from '../model/generationCanvasTypes'
import type { WorkbenchProjectRecordV1 } from '../../project/projectRecordSchema'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { tagNomiError } from '../../../../electron/shared/nomiErrorCodes'
import { landObservedCanvasRun, recoverNodeResult, resumeRecoverableProjectTasks } from './recoverTaskActions'
import { fetchWorkbenchTaskResultByVendor, type FetchWorkbenchTaskResultResponseDto } from '../../api/taskApi'
import { setCanvasEventSinkForTests } from '../events/canvasEventEmitter'
import { clearHistory } from '../events/canvasPatchHistory'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { createProjectSessionTestHarness, testProjectBinding, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import type { DesktopBridge } from '../../../desktop/bridge'
import i18n from '../../../i18n'
import { CANVAS_TEST_PROJECT, setupCanvasShots } from '../../../../electron/capabilityCore/canvasShotTestUtils'
import type { CanvasTaskResult } from '../../../../electron/capabilityCore/canvasTransportProvider'
import { canvasRunIdFor, markCanvasRunSettled } from '../../../../electron/productionRun/canvasShotRunIndex'
import { markSingleShotAttention } from '../../../../electron/productionRun/singleShotRunLifecycle'
import { jobAwaitsRetrieval } from '../../../../electron/shared/productionShotPhase'

const disk = vi.hoisted(() => new Map<string, unknown>())
const applyCanvasNodePatch = vi.hoisted(() => vi.fn())
const canvasPollMock = vi.hoisted(() => vi.fn<NonNullable<DesktopBridge['tasks']['canvasPoll']>>(async () => null))
vi.mock('../../../desktop/bridge', () => ({
  getDesktopBridge: () => ({ projects: { applyCanvasNodePatch }, tasks: { canvasPoll: canvasPollMock } }),
}))
vi.mock('../../library/localProjectStore', () => ({
  readLocalProjectAsync: vi.fn(async (projectId: string) => structuredClone(disk.get(projectId) ?? null)),
  saveLocalProject: vi.fn(async (projectId: string, payload: unknown, name?: string) => {
    disk.set(projectId, structuredClone({ id: projectId, name, version: 1, immutableProjectUuid: testProjectBinding(projectId).immutableProjectUuid, projectGeneration: testProjectBinding(projectId).projectGeneration, payload }))
    return disk.get(projectId)
  }),
}))
// 这些是旧运行记录（没有单镜 Run）：Run 那一侧回 null，照旧路查。
vi.mock('../../api/taskApi', async () => ({
  ...await vi.importActual<typeof import('../../api/taskApi')>('../../api/taskApi'),
  fetchWorkbenchTaskResultByVendor: vi.fn(),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function recoverableNode(run: Partial<GenerationNodeRunRecord>): string {
  const store = useGenerationCanvasStore.getState()
  const node = store.addNode({ kind: 'image', prompt: '镜头 1', meta: { modelVendor: 'apimart', modelKey: 'image-model' } })
  store.appendNodeRun(node.id, { id: 'run-1', status: 'running', startedAt: 1, updatedAt: 1, taskId: 'task-paid-1', ...run })
  store.setNodeStatus(node.id, 'recoverable', 'timed out')
  return node.id
}

const recoverInOpenProject = (nodeId: string) => withProjectAction((project) => recoverNodeResult(nodeId, project))

const succeeded = (url: string): FetchWorkbenchTaskResultResponseDto => ({
  vendor: 'apimart',
  result: { id: 'task-paid-1', kind: 'text_to_image', status: 'succeeded', assets: [{ type: 'image', url }], raw: {} },
})

let session: ProjectSessionTestHarness
beforeEach(async () => {
  disk.clear()
  applyCanvasNodePatch.mockReset().mockImplementation(async ({ projectId, nodeId, patch }: {
    projectId: string
    nodeId: string
    patch: Record<string, unknown>
  }) => {
    const record = disk.get(projectId) as WorkbenchProjectRecordV1 | undefined
    if (!record) return { applied: false }
    const canvas = record.payload.generationCanvas
    const nodes = canvas.nodes.map((node) => node.id === nodeId ? { ...node, ...patch } : node)
    disk.set(projectId, structuredClone({ ...record, payload: { ...record.payload, generationCanvas: { ...canvas, nodes } } }))
    return { applied: true }
  })
  vi.mocked(fetchWorkbenchTaskResultByVendor).mockReset()
  canvasPollMock.mockReset()
  useGenerationCanvasStore.setState({ persistRevision: useGenerationCanvasStore.getInitialState().persistRevision })
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
  clearHistory()
  setCanvasEventSinkForTests(() => {})
  session = createProjectSessionTestHarness()
  await session.open('project-a')
})
afterEach(() => {
  setCanvasEventSinkForTests(null)
  session.dispose()
})

it('stops at the recovery deadline even when the next poll would fall later', async () => {
  const id = recoverableNode({})
  vi.mocked(fetchWorkbenchTaskResultByVendor).mockResolvedValue({
    vendor: 'apimart', result: { id: 'task-paid-1', kind: 'text_to_image', status: 'running', assets: [], raw: {} },
  })
  vi.useFakeTimers()
  try {
    const recovery = withProjectAction(project => recoverNodeResult(id, project, { pollIntervalMs: 15 * 60_000 }))
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    const node = useGenerationCanvasStore.getState().nodes.find(value => value.id === id)
    expect(node?.status).toBe('recoverable')
    expect(node?.runs?.[0]?.taskId).toBe('task-paid-1')
    await recovery
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    expect(fetchWorkbenchTaskResultByVendor).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it('does not query the vendor after the recovery deadline when pollCanvasShotRun returns null', async () => {
  const id = recoverableNode({})
  vi.useFakeTimers()
  try {
    canvasPollMock.mockImplementation(async () => {
      vi.advanceTimersByTime(10 * 60_000 + 10)
      return null
    })
    await withProjectAction(project => recoverNodeResult(id, project, { pollIntervalMs: 3000 }))
    expect(canvasPollMock).toHaveBeenCalledTimes(1)
    expect(fetchWorkbenchTaskResultByVendor).not.toHaveBeenCalled()
    expect(useGenerationCanvasStore.getState().nodes.find(value => value.id === id)?.status).toBe('recoverable')
  } finally {
    vi.useRealTimers()
  }
})

describe('settled script delivery before the renderer recorded admission', () => {
  const stalled = (nodeId: string) => ({ ...testProjectBinding('project-a'), nodeId, runRecordId: 'early-click', stalledAt: 15 })
  const error = tagNomiError('custom-script-stalled', 'Stopped after the reply')
  const reply = { id: 'local-receipt', kind: 'text_to_image', status: 'failed', assets: [], raw: {}, error }
  const card = () => useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: '留着原来的文字' }).id

  it('rebuilds the missing click from the original project and persists it only once', async () => {
    const id = card()
    canvasPollMock.mockResolvedValue(reply)
    const notify = () => landObservedCanvasRun(stalled(id))
    await notify()
    const readNode = () => useGenerationCanvasStore.getState().nodes.find(node => node.id === id)
    expect(readNode()).toMatchObject({ status: 'error', error, prompt: '留着原来的文字', runs: [
      { id: 'early-click', startedAt: 15, status: 'error', error, projectId: 'project-a' },
    ] })
    expect(readNode()?.runs?.[0]?.taskId).toBeFalsy()
    expect(canvasPollMock).toHaveBeenCalledWith({ projectId: 'project-a', runRecordId: 'early-click' })
    const saved = useGenerationCanvasStore.getState().persistRevision
    await notify()
    expect(readNode()?.runs).toHaveLength(1)
    expect(useGenerationCanvasStore.getState().persistRevision).toBe(saved)
    expect(fetchWorkbenchTaskResultByVendor).not.toHaveBeenCalled()
  })

  it('does not synthesize a run from a normal late failure, a missing node or an ordinary provider error', async () => {
    const id = card()
    const notice = stalled(id)
    await landObservedCanvasRun({ ...notice, stalledAt: undefined })
    await landObservedCanvasRun(stalled('missing'))
    expect(canvasPollMock).not.toHaveBeenCalled()
    canvasPollMock.mockResolvedValue({ ...reply, error: 'provider failed' })
    await landObservedCanvasRun(notice)
    expect(useGenerationCanvasStore.getState().nodes[0]?.runs ?? []).toHaveLength(0)
  })

  it('a newer success arriving while the old result is read still owns the card', async () => {
    const id = card()
    const answer = deferred<typeof reply>()
    canvasPollMock.mockReturnValue(answer.promise)
    const landing = landObservedCanvasRun(stalled(id))
    await vi.waitFor(() => expect(canvasPollMock).toHaveBeenCalledOnce())
    useGenerationCanvasStore.getState().appendNodeRun(id, { id: 'new', projectId: 'project-a', startedAt: 20, updatedAt: 21, status: 'success' })
    answer.resolve(reply)
    await landing
    expect(useGenerationCanvasStore.getState().nodes[0]).toMatchObject({ status: 'success', runs: [expect.objectContaining({ id: 'new' })] })
  })

  it('holds a settled paid result arriving while the card is deleted and delivers it when undo restores the card', async () => {
    const id = recoverableNode({ projectId: 'project-a' })
    useGenerationCanvasStore.getState().deleteNode(id)
    expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)).toBeUndefined()
    canvasPollMock.mockResolvedValue({
      id: 'task-paid-1', kind: 'text_to_image', status: 'succeeded',
      assets: [{ type: 'image', url: 'nomi-local://asset/project-a/settled-while-deleted.png' }], raw: {},
    })
    await landObservedCanvasRun({ ...testProjectBinding('project-a'), nodeId: id, runRecordId: 'run-1' })
    expect(canvasPollMock).toHaveBeenCalledWith({ projectId: 'project-a', runRecordId: 'run-1' })
    expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)).toBeUndefined()

    useGenerationCanvasStore.getState().undo()
    expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)).toMatchObject({
      status: 'success',
      result: { url: 'nomi-local://asset/project-a/settled-while-deleted.png' },
      runs: [expect.objectContaining({ id: 'run-1', status: 'success' })],
    })

    useGenerationCanvasStore.getState().redo()
    expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)).toBeUndefined()
    useGenerationCanvasStore.getState().undo()
    expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)).toMatchObject({
      status: 'success',
      result: { url: 'nomi-local://asset/project-a/settled-while-deleted.png' },
    })
  })

  it('holds a settled stalled script notice while the card is deleted and delivers it on undo', async () => {
    const id = card()
    useGenerationCanvasStore.getState().deleteNode(id)
    canvasPollMock.mockResolvedValue(reply)
    await landObservedCanvasRun(stalled(id))
    expect(canvasPollMock).toHaveBeenCalledWith({ projectId: 'project-a', runRecordId: 'early-click' })
    useGenerationCanvasStore.getState().undo()
    expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)).toMatchObject({
      status: 'error', error, runs: [{ id: 'early-click', startedAt: 15, status: 'error', error, projectId: 'project-a' }],
    })
  })
})

describe('recovery reads only the task identity', () => {
  it('an old record without a projectId derives it from the project the record is persisted in', async () => {
    const nodeId = recoverableNode({})
    vi.mocked(fetchWorkbenchTaskResultByVendor).mockResolvedValue(succeeded('nomi-local://asset/project-a/recovered.png'))
    await recoverInOpenProject(nodeId)
    expect(vi.mocked(fetchWorkbenchTaskResultByVendor)).toHaveBeenCalledWith(expect.objectContaining({ taskId: 'task-paid-1', projectId: 'project-a' }))
    expect(useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)).toMatchObject({
      status: 'success', result: { url: 'nomi-local://asset/project-a/recovered.png' },
    })
  })

  it('a record that names another project is refused with an explanation and never polled from here', async () => {
    const nodeId = recoverableNode({ projectId: 'project-z' })
    await recoverInOpenProject(nodeId)
    expect(vi.mocked(fetchWorkbenchTaskResultByVendor)).not.toHaveBeenCalled()
    expect(useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)).toMatchObject({
      status: 'error', error: i18n.t('generationCommon.recoverable.otherProjectTask'),
    })
  })

  it('switching projects while recovery polls lands the result on the original project, not the new one', async () => {
    const nodeId = recoverableNode({ projectId: 'project-a' })
    const poll = deferred<FetchWorkbenchTaskResultResponseDto>()
    vi.mocked(fetchWorkbenchTaskResultByVendor).mockReturnValue(poll.promise)
    const recovering = recoverInOpenProject(nodeId)
    await vi.waitFor(() => expect(vi.mocked(fetchWorkbenchTaskResultByVendor)).toHaveBeenCalledOnce())

    const a = useGenerationCanvasStore.getState()
    disk.set('project-a', structuredClone({ id: 'project-a', name: 'A', version: 1, immutableProjectUuid: testProjectBinding('project-a').immutableProjectUuid, projectGeneration: testProjectBinding('project-a').projectGeneration, payload: { generationCanvas: { nodes: a.nodes, edges: a.edges, groups: a.groups, selectedNodeIds: [] } } }))
    await session.open('project-b')
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })

    poll.resolve(succeeded('nomi-local://asset/project-a/recovered.png'))
    await recovering
    expect(useGenerationCanvasStore.getState().nodes).toEqual([])
    const record = disk.get('project-a') as WorkbenchProjectRecordV1
    expect(record.payload.generationCanvas.nodes.find((node: GenerationCanvasNode) => node.id === nodeId)).toMatchObject({
      status: 'success', result: { url: 'nomi-local://asset/project-a/recovered.png' },
    })
  })

  // C6（⑬）：已付费任务「重新取回」时，查询被 Nomi 自己挂了提交前的码（出站守卫按提交挂码）——
  // 节点必须留在可找回（主动作 = 再查一次），绝不进带「重试生成」的错误态。
  it('a recovery query refused with a pre-submit code stays recoverable, never the paid-retry error state', async () => {
    const nodeId = recoverableNode({ projectId: 'project-a' })
    vi.mocked(fetchWorkbenchTaskResultByVendor).mockRejectedValue(new Error('NOMI_ERR::outbound-blocked-credential-origin:: 这次生成**没有发出去**'))
    await recoverInOpenProject(nodeId)
    expect(useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)?.status).toBe('recoverable')
  })
})

// 一次出 N 张（设计卡 docs/plan/2026-11-09-multi-result-landing.md ★9 第 4 条）：可找回的那一笔重新取回，
// 交回几张就落几张，都挂这一笔自己的运行记录号；以前只落第一张。
describe('recovery lands every output of the task', () => {
  it.each([1, 2, 4])('重新取回出 %i 张：版本历史 N 条、都挂这一笔的运行记录、当前是最后一张', async (count) => {
    const nodeId = recoverableNode({ projectId: 'project-a' })
    const urls = Array.from({ length: count }, (_, index) => `nomi-local://asset/project-a/recovered-${index + 1}.png`)
    vi.mocked(fetchWorkbenchTaskResultByVendor).mockResolvedValue({
      vendor: 'apimart',
      result: { id: 'task-paid-1', kind: 'text_to_image', status: 'succeeded', assets: urls.map((url) => ({ type: 'image', url })), raw: {} },
    })
    await recoverInOpenProject(nodeId)

    const node = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === nodeId)!
    const history = [...(node.history ?? [])].sort((left, right) => (left.versionNo ?? 0) - (right.versionNo ?? 0))
    expect(history.map((entry) => entry.url)).toEqual(urls)
    expect(history.every((entry) => entry.taskId === 'task-paid-1')).toBe(true)
    expect(node.runs).toHaveLength(1)
    expect(node.runs?.[0]).toMatchObject({ id: 'run-1', status: 'success', resultId: history.at(-1)!.id })
    expect(node.result?.url).toBe(urls.at(-1))
    expect(vi.mocked(fetchWorkbenchTaskResultByVendor)).toHaveBeenCalledOnce()
  })
})

describe('project open auto-resume & native progress / settledCredits persistence', () => {
  it('automatically resumes recoverable nodes with valid taskId on project open, updates real progress%, deduplicates concurrent recovery, and skips submission-unknown', async () => {
    const store = useGenerationCanvasStore.getState()
    const okId = recoverableNode({ projectId: 'project-a', taskId: 'task-auto-ok' })
    const failId = store.addNode({ kind: 'image', prompt: '失败镜', meta: { modelVendor: 'apimart', modelKey: 'image-model' } }).id
    store.appendNodeRun(failId, { id: 'run-fail', projectId: 'project-a', status: 'running', startedAt: 2, updatedAt: 2, taskId: 'task-auto-fail' })
    store.setNodeStatus(failId, 'recoverable', 'timed out')

    const unknownId = store.addNode({ kind: 'image', prompt: '未知提交', meta: { modelVendor: 'apimart', modelKey: 'image-model' } }).id
    store.appendNodeRun(unknownId, { id: 'run-unknown', projectId: 'project-a', status: 'error', startedAt: 3, updatedAt: 3, error: 'NOMI_ERR::submission-unknown::unknown' })
    store.setNodeStatus(unknownId, 'error', 'NOMI_ERR::submission-unknown::unknown')

    const secondPollGate = deferred<FetchWorkbenchTaskResultResponseDto>()
    let okCalls = 0
    vi.mocked(fetchWorkbenchTaskResultByVendor).mockImplementation(async (req) => {
      if (req.taskId === 'task-auto-ok') {
        okCalls += 1
        if (okCalls === 1) {
          return { vendor: 'apimart', result: { id: 'task-auto-ok', kind: 'text_to_image', status: 'running', progressPercent: 58, assets: [], raw: {} } }
        }
        return secondPollGate.promise
      }
      return {
        vendor: 'apimart',
        result: { id: 'task-auto-fail', kind: 'text_to_image', status: 'failed', settledCredits: 0, error: 'upstream generation failed', assets: [], raw: {} },
      }
    })

    const resumed = withProjectAction((project) => resumeRecoverableProjectTasks(project, { pollIntervalMs: 5 }))
    // Concurrent manual click on the same node must deduplicate with the running auto-resume
    const manualDuplicate = recoverInOpenProject(okId)

    await vi.waitFor(() => {
      const liveOk = useGenerationCanvasStore.getState().nodes.find((n) => n.id === okId)
      expect(liveOk?.progress?.report?.percent).toBe(58)
    })

    secondPollGate.resolve({
      vendor: 'apimart',
      result: {
        id: 'task-auto-ok',
        kind: 'text_to_image',
        status: 'succeeded',
        settledCredits: 1.5,
        remoteExpiresAt: 1_900_000_000_000,
        assets: [{ type: 'image', url: 'nomi-local://asset/project-a/auto-ok.png' }],
        raw: {},
      },
    })

    await Promise.all([resumed, manualDuplicate])

    const finalNodes = useGenerationCanvasStore.getState().nodes
    const okNode = finalNodes.find((n) => n.id === okId)!
    const failNode = finalNodes.find((n) => n.id === failId)!
    const unknownNode = finalNodes.find((n) => n.id === unknownId)!

    expect(okCalls).toBe(2)
    expect(okNode).toMatchObject({
      status: 'success',
      result: { url: 'nomi-local://asset/project-a/auto-ok.png', settledCredits: 1.5, remoteExpiresAt: 1_900_000_000_000 },
    })
    expect(okNode.runs?.[0]).toMatchObject({ status: 'success', settledCredits: 1.5, remoteExpiresAt: 1_900_000_000_000 })
    expect(failNode.runs?.[0]).toMatchObject({ status: 'error', settledCredits: 0 })
    expect(unknownNode.status).toBe('error')
    expect(vi.mocked(fetchWorkbenchTaskResultByVendor).mock.calls.some(([c]) => c.taskId === 'run-unknown')).toBe(false)
  })

  it('auto-resume keeps non-terminal processing and transient query errors purely in memory (zero persistRevision bump, zero canvas events) until a real terminal outcome arrives', async () => {
    const store = useGenerationCanvasStore.getState()
    const processingId = recoverableNode({ projectId: 'project-a', taskId: 'task-still-processing' })
    const transientFailId = store.addNode({ kind: 'video', prompt: '瞬断镜', meta: { modelVendor: 'apimart', modelKey: 'video-model' } }).id
    store.appendNodeRun(transientFailId, { id: 'run-transient', projectId: 'project-a', status: 'running', startedAt: 2, updatedAt: 2, taskId: 'task-transient-err' })
    store.setNodeStatus(transientFailId, 'recoverable', 'timed out')

    const emittedEvents: unknown[] = []
    setCanvasEventSinkForTests((batch) => { emittedEvents.push(...batch) })
    const baselineRevision = useGenerationCanvasStore.getState().persistRevision

    const secondPollGate = deferred<FetchWorkbenchTaskResultResponseDto>()
    let processingPolls = 0
    vi.mocked(fetchWorkbenchTaskResultByVendor).mockImplementation(async (req) => {
      if (req.taskId === 'task-still-processing') {
        processingPolls += 1
        if (processingPolls === 1) {
          return { vendor: 'apimart', result: { id: 'task-still-processing', kind: 'text_to_image', status: 'running', progressPercent: 35, assets: [], raw: {} } }
        }
        return secondPollGate.promise
      }
      throw new Error('NOMI_ERR::retrieval-query:: network temporarily unreachable')
    })

    const resumed = withProjectAction((project) => resumeRecoverableProjectTasks(project, { pollIntervalMs: 5 }))

    await vi.waitFor(() => {
      const live = useGenerationCanvasStore.getState().nodes.find((n) => n.id === processingId)
      expect(live?.status).toBe('running')
      expect(live?.progress?.report?.percent).toBe(35)
      const fallback = useGenerationCanvasStore.getState().nodes.find((n) => n.id === transientFailId)
      expect(fallback?.status).toBe('recoverable')
    })

    // While still processing (or falling back to recoverable on transient network error), zero disk-dirtying revisions or event log writes may occur!
    expect(useGenerationCanvasStore.getState().persistRevision).toBe(baselineRevision)
    expect(emittedEvents).toEqual([])

    // Once a genuine terminal result arrives, persistence revision advances and run-updated event is emitted.
    secondPollGate.resolve(succeeded('nomi-local://asset/project-a/final-landed.png'))
    await resumed

    expect(useGenerationCanvasStore.getState().persistRevision).toBeGreaterThan(baselineRevision)
    expect(emittedEvents.length).toBeGreaterThan(0)
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === processingId)).toMatchObject({
      status: 'success',
      result: { url: 'nomi-local://asset/project-a/final-landed.png' },
    })
  })

  it('keeps persistRevision at 0 before and during vendor polling when legacy taskId lives only on node.progress', async () => {
    const legacyWithRun: GenerationCanvasNode = {
      id: 'node-progress-only-with-run',
      kind: 'image',
      title: '镜头 1',
      prompt: '老项目仅 progress 带 taskId（有空壳 run）',
      position: { x: 0, y: 0 },
      status: 'recoverable',
      error: 'timed out',
      meta: { modelVendor: 'apimart', modelKey: 'image-model' },
      runs: [{ id: 'run-legacy-shell', projectId: 'project-a', status: 'recoverable', startedAt: 1, updatedAt: 1 }],
      progress: { taskId: 'task-progress-only-1', heartbeat: { phase: 'generating', updatedAt: 1 }, updatedAt: 1 },
    }
    const legacyWithoutRun: GenerationCanvasNode = {
      id: 'node-progress-only-no-run',
      kind: 'image',
      title: '镜头 2',
      prompt: '老项目仅 progress 带 taskId（无 runs）',
      position: { x: 320, y: 0 },
      status: 'recoverable',
      error: 'timed out',
      meta: { modelVendor: 'apimart', modelKey: 'image-model' },
      runs: [],
      progress: { taskId: 'task-progress-only-2', heartbeat: { phase: 'generating', updatedAt: 1 }, updatedAt: 1 },
    }
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [legacyWithRun, legacyWithoutRun],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })
    expect(useGenerationCanvasStore.getState().persistRevision).toBe(0)

    const emittedEvents: unknown[] = []
    setCanvasEventSinkForTests((batch) => { emittedEvents.push(...batch) })

    const firstReplyGate = deferred<void>()
    const terminalReplyGate = deferred<void>()
    const callCounts = new Map<string, number>()
    vi.mocked(fetchWorkbenchTaskResultByVendor).mockImplementation(async (req) => {
      const count = (callCounts.get(req.taskId) ?? 0) + 1
      callCounts.set(req.taskId, count)
      if (count === 1) {
        await firstReplyGate.promise
        return {
          vendor: 'apimart',
          result: { id: req.taskId, kind: 'text_to_image', status: 'running', progressPercent: 44, assets: [], raw: {} },
        }
      }
      await terminalReplyGate.promise
      return {
        vendor: 'apimart',
        result: {
          id: req.taskId,
          kind: 'text_to_image',
          status: 'succeeded',
          assets: [{ type: 'image', url: `nomi-local://asset/project-a/${req.taskId}.png` }],
          raw: {},
        },
      }
    })

    const resumed = withProjectAction((project) => resumeRecoverableProjectTasks(project, { pollIntervalMs: 5 }))

    // Before ANY vendor reply arrives, both nodes have already flipped to running + retrievingResult: persistRevision MUST stay 0!
    await vi.waitFor(() => {
      expect(callCounts.get('task-progress-only-1')).toBe(1)
      expect(callCounts.get('task-progress-only-2')).toBe(1)
    })
    for (const expected of [
      { id: 'node-progress-only-with-run', taskId: 'task-progress-only-1' },
      { id: 'node-progress-only-no-run', taskId: 'task-progress-only-2' },
    ]) {
      const live = useGenerationCanvasStore.getState().nodes.find((n) => n.id === expected.id)
      expect(live?.status).toBe('running')
      expect(live?.progress?.taskId).toBe(expected.taskId)
    }
    expect(useGenerationCanvasStore.getState().persistRevision).toBe(0)
    expect(emittedEvents).toEqual([])

    // Non-terminal vendor reply (44%) must ALSO keep persistRevision at 0!
    firstReplyGate.resolve()
    await vi.waitFor(() => {
      expect(callCounts.get('task-progress-only-1')).toBe(2)
      expect(callCounts.get('task-progress-only-2')).toBe(2)
    })
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'node-progress-only-with-run')?.progress?.report?.percent).toBe(44)
    expect(useGenerationCanvasStore.getState().persistRevision).toBe(0)
    expect(emittedEvents).toEqual([])

    // Terminal vendor reply finally advances persistRevision and settles both nodes.
    terminalReplyGate.resolve()
    await resumed
    expect(useGenerationCanvasStore.getState().persistRevision).toBeGreaterThan(0)
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'node-progress-only-with-run')?.status).toBe('success')
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'node-progress-only-no-run')?.status).toBe('success')
  })

  it('wires pollCanvasShotRun to the real main-process CanvasShotRuns host and performs zero batch writes, zero lock opens, and zero disk mutations on non-terminal awaitsRetrieval and queued -> running polls', async () => {
    function snapshotTree(rootDir: string): Record<string, string> {
      const out: Record<string, string> = {}
      const visit = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) visit(full)
          else if (entry.isFile()) {
            const rel = path.relative(rootDir, full).split(path.sep).join('/')
            out[rel] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')
          }
        }
      }
      visit(rootDir)
      return out
    }

    const terminalGate = deferred<void>()
    const pollCounts = new Map<string, number>()
    let submitSeq = 0
    const settledAsset = { type: 'image', url: `nomi-local://asset/${CANVAS_TEST_PROJECT}/assets/out.png` }
    let pollPhase: 'seed-queued' | 'readonly-resume' = 'seed-queued'

    const host = setupCanvasShots({
      vendorKey: 'apimart',
      transport: {
        execute: async () => {
          submitSeq += 1
          const id = submitSeq === 1 ? 'task-host-await' : 'task-host-queued'
          return { id, kind: 'text_to_image', status: 'queued', assets: [], raw: { status: 'queued' } }
        },
        fetchResult: async (payload): Promise<{ result: CanvasTaskResult }> => {
          const taskId = String(payload.taskId)
          if (pollPhase === 'seed-queued') {
            return { result: { id: taskId, kind: 'text_to_image', status: 'queued', assets: [], raw: { id: taskId, status: 'queued' } } }
          }
          const call = (pollCounts.get(taskId) ?? 0) + 1
          pollCounts.set(taskId, call)
          if (call === 1) {
            return {
              result: {
                id: taskId,
                kind: 'text_to_image',
                status: 'running',
                progressPercent: 61,
                assets: [],
                raw: { id: taskId, kind: 'text_to_image', status: 'running', progressPercent: 61, assets: [] },
              },
            }
          }
          await terminalGate.promise
          return {
            result: {
              id: taskId,
              kind: 'text_to_image',
              status: 'succeeded',
              assets: [settledAsset],
              raw: { id: taskId, kind: 'text_to_image', status: 'succeeded', assets: [settledAsset] },
            },
          }
        },
      },
    })

    try {
      // Seed Run 1: old single-shot Run whose previous observation failed (jobAwaitsRetrieval(job) === true)
      await host.submit('node-host-await', 'run-await-retrieval', 'await retrieval shot', { modelKey: 'img-model' })
      const awaitRunId = canvasRunIdFor('run-await-retrieval')
      const queuedRunId = canvasRunIdFor('run-queued-to-running')
      const seededAwaitRun = host.repository.read(CANVAS_TEST_PROJECT, awaitRunId)!
      markSingleShotAttention(host.repository, CANVAS_TEST_PROJECT, awaitRunId, seededAwaitRun.jobs[0]!.jobId, {
        cause: new Error('previous observation interrupted'),
      })
      markCanvasRunSettled(host.root, awaitRunId)
      const attentionRun = host.repository.read(CANVAS_TEST_PROJECT, awaitRunId)!
      expect(attentionRun.status).toBe('needs_attention')
      expect(jobAwaitsRetrieval(attentionRun.jobs[0])).toBe(true)

      // Seed Run 2: old single-shot Run whose runtime-envelope has lastPoll.status === 'queued' (queued -> running transition)
      await host.submit('node-host-queued', 'run-queued-to-running', 'queued shot', { modelKey: 'img-model' })
      const queuedPoll = await host.runs.poll({
        projectId: CANVAS_TEST_PROJECT,
        runRecordId: 'run-queued-to-running',
        senderId: host.senderId,
      })
      expect(queuedPoll?.status).toBe('queued')

      // Open CANVAS_TEST_PROJECT in workbench session and wire pollCanvasShotRun to the REAL main-process host!
      await session.open(CANVAS_TEST_PROJECT)
      pollPhase = 'readonly-resume'
      canvasPollMock.mockImplementation((input) => host.runs.poll({ ...input, senderId: host.senderId }))

      useGenerationCanvasStore.getState().restoreSnapshot({
        nodes: [
          {
            id: 'node-host-await',
            kind: 'image',
            title: '镜头 A',
            prompt: 'await retrieval shot',
            position: { x: 0, y: 0 },
            status: 'recoverable',
            error: 'previous observation interrupted',
            meta: { modelVendor: 'apimart', modelKey: 'img-model' },
            runs: [{ id: 'run-await-retrieval', projectId: CANVAS_TEST_PROJECT, status: 'recoverable', startedAt: 1, updatedAt: 1, taskId: 'task-host-await' }],
          },
          {
            id: 'node-host-queued',
            kind: 'image',
            title: '镜头 B',
            prompt: 'queued shot',
            position: { x: 320, y: 0 },
            status: 'recoverable',
            error: 'timed out',
            meta: { modelVendor: 'apimart', modelKey: 'img-model' },
            runs: [{ id: 'run-queued-to-running', projectId: CANVAS_TEST_PROJECT, status: 'recoverable', startedAt: 2, updatedAt: 2, taskId: 'task-host-queued' }],
          },
        ],
        edges: [],
        selectedNodeIds: [],
        groups: [],
      })
      expect(useGenerationCanvasStore.getState().persistRevision).toBe(0)

      const emittedEvents: unknown[] = []
      setCanvasEventSinkForTests((batch) => { emittedEvents.push(...batch) })
      const beforeTree = snapshotTree(host.root)
      const executeSpy = vi.spyOn(host.repository, 'execute')
      const executeBatchSpy = vi.spyOn(host.repository, 'executeBatch')
      const lockOpens: string[] = []
      const origOpenSync = fs.openSync.bind(fs)
      const openSyncSpy = vi.spyOn(fs, 'openSync').mockImplementation(((targetPath: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
        const asText = String(targetPath)
        if (asText.endsWith('.lifecycle-lock') || asText.endsWith('.lock')) lockOpens.push(asText)
        return origOpenSync(targetPath, flags, mode)
      }) as typeof fs.openSync)

      try {
        const resumed = withProjectAction((project) => resumeRecoverableProjectTasks(project, { pollIntervalMs: 5 }))

        // Wait until BOTH runs completed their first real host poll ("running" 61%) and entered poll #2 gate
        await vi.waitFor(() => {
          expect(pollCounts.get('task-host-await')).toBe(2)
          expect(pollCounts.get('task-host-queued')).toBe(2)
        })

        // Verify pollCanvasShotRun actually hit the real host (NOT null fallback!) and updated in-memory progress
        expect(vi.mocked(fetchWorkbenchTaskResultByVendor)).not.toHaveBeenCalled()
        for (const runRecordId of ['run-await-retrieval', 'run-queued-to-running']) {
          expect(canvasPollMock).toHaveBeenCalledWith({ projectId: CANVAS_TEST_PROJECT, runRecordId, transient: true })
        }
        expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'node-host-await')?.progress?.report?.percent).toBe(61)
        expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'node-host-queued')?.progress?.report?.percent).toBe(61)

        // HARD READ-ONLY INVARIANTS WHILE NON-TERMINAL:
        // 1) Zero repository commands (no reopenSingleShotRetrieval job.status/stage.upsert/run.status, no job.patch)
        expect(executeSpy).not.toHaveBeenCalled()
        expect(executeBatchSpy).not.toHaveBeenCalled()
        // 2) Zero lifecycle/run lock acquisitions
        expect(lockOpens).toEqual([])
        // 3) Recursive SHA256 snapshot of the entire project root (runs/*, runtime-envelope.json, .nomi/*) is byte-identical
        expect(snapshotTree(host.root)).toEqual(beforeTree)
        // 4) Renderer persistRevision is still 0 and zero canvas events emitted
        expect(useGenerationCanvasStore.getState().persistRevision).toBe(0)
        expect(emittedEvents).toEqual([])

        // Release terminal succeeded replies and verify full durable settlement on both host Runs and canvas store!
        terminalGate.resolve()
        await resumed

        expect(useGenerationCanvasStore.getState().persistRevision).toBeGreaterThan(0)
        expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'node-host-await')?.status).toBe('success')
        expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'node-host-queued')?.status).toBe('success')
        expect(host.repository.read(CANVAS_TEST_PROJECT, awaitRunId)).toMatchObject({
          status: 'completed',
          jobs: [expect.objectContaining({ status: 'ready' })],
        })
        expect(host.repository.read(CANVAS_TEST_PROJECT, queuedRunId)).toMatchObject({
          status: 'completed',
          jobs: [expect.objectContaining({ status: 'ready' })],
        })
      } finally {
        openSyncSpy.mockRestore()
        executeSpy.mockRestore()
        executeBatchSpy.mockRestore()
      }
    } finally {
      fs.rmSync(host.root, { recursive: true, force: true })
    }
  })
})
