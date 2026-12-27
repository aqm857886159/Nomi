import i18n from '../../../i18n'
// 特征测试：画布单节点 ↑ 的用户可见行为（发动机收敛第一刀 第 1–2 步动手前钉住，收敛后断言不变）。
// 设计卡：docs/plan/2026-10-05-engine-convergence-cut1-step12-design-card.md §7。
//
// 走真实的控制器（confirmAndRunNode / regenerateNodeInPlace）+ 真实的执行器（generationNodeExecutor →
// runCatalogGenerationTask），只在渲染层 ↔ 主进程那条边上换成假的（taskApi）。
// 收敛后这条边从「铸令牌 + runTask + 查任务」换成了单镜 Run 的「交 / 查」（submitCanvasShotRun / pollCanvasShotRun）：
// 节点状态、结果落地、任务队列、取消的样子一条没改；改的只有边上的调用形状（不再铸令牌，交的时候带这一次运行记录号）。
// 「写出去之后断了」那一条按 2026-10-05 拍板（F3）翻成「结果没法确认、确认可能再扣费后可以再发」；「当场拒绝」本来就是失败可再点。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasOpenRuns, canvasResendDecide } from '../../api/taskApi'
import { confirmAndRunNode, regenerateNodeInPlace } from './generationRunController'
import { startGenerationFromComposer } from '../nodes/composerRun'
import { recoverNodeResult } from './recoverTaskActions'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useGenerationQueueStore } from './generationQueueStore'
import { useSpendConfirmStore } from '../spend/spendConfirm'
import { priceCandidateOf } from '../spend/useNodePricePreview'
import { requestTaskCancel } from './localTaskControl'
import { classifyGenerationError } from '../../observability/classifyError'
import { matchNomiErrorCode, RETRIEVAL_UNAVAILABLE_MESSAGE } from '../../../../electron/shared/nomiErrorCodes'
import { semanticCanvasNodeSnapshotFromGraph, type CanvasScopeStamp } from '../../../../electron/shared/canvas/canvasNodeScopeSnapshot'
import { progressViewOf } from '../model/progressView'
import { canBatchRetryNode, canRetryNode } from '../components/groupGenerate'
import { generationFailureActions } from '../../observability/generationFailureActions'
import { readCanvasScopeStamp } from '../store/canvasGuards'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import type { WorkbenchProjectRecordV1 } from '../../project/projectRecordSchema'
import type { TaskRequestDto, TaskResultDto } from '../../api/taskApi'

/** 主进程那一侧（单镜 Run）的假样子：交 = (vendor, request)，查 = (taskId, taskKind)。 */
type SubmitInput = Parameters<typeof import('../../api/taskApi').submitCanvasShotRun>[0]

const calls = vi.hoisted(() => ({
  disk: new Map<string, unknown>(),
  directTask: vi.fn(),
  runTask: vi.fn(),
  submitScopeSnapshots: [] as Array<string | undefined>,
  submitScopeStamps: [] as Array<CanvasScopeStamp | undefined>,
  fetchResult: vi.fn(),
  release: vi.fn(),
  confirm: vi.fn(),
}))
vi.mock('../../library/localProjectStore', () => ({
  readLocalProjectAsync: async (id: string) => structuredClone(calls.disk.get(id) ?? null),
  saveLocalProject: async (id: string, payload: WorkbenchProjectRecordV1['payload'], name: string) => {
    const record = { ...(calls.disk.get(id) as object | undefined), id, name, version: 1 as const, payload }
    calls.disk.set(id, structuredClone(record))
    return record
  },
}))
vi.mock('../../api/taskApi', async (original) => ({
  ...await original<typeof import('../../api/taskApi')>(),
  canvasResendDecide: vi.fn((input: Parameters<typeof import('../../api/canvasResendDecideTestUtils').canvasResendDecideLikeMain>[0]) => import('../../api/canvasResendDecideTestUtils').then(fake => fake.canvasResendDecideLikeMain(input))), canvasOpenRuns: vi.fn(async () => []),
  runWorkbenchTaskByVendor: calls.directTask,
  submitCanvasShotRun: (input: SubmitInput) => {
    calls.submitScopeSnapshots.push(input.scopeSnapshot)
    calls.submitScopeStamps.push(input.scopeStamp)
    return calls.runTask(input.vendor, { ...input.request, extras: { ...input.request.extras, runRecordId: input.runRecordId } }, input.projectId)
  },
  pollCanvasShotRun: async (input: { projectId: string; runRecordId: string }) => {
    const latest = calls.runTask.mock.results.at(-1)?.value as Promise<TaskResultDto> | undefined
    const submitted = latest ? await latest.catch(() => undefined) : undefined
    const response = await calls.fetchResult({ taskId: submitted?.id ?? '', taskKind: submitted?.kind ?? 'text_to_image', vendor: 'acme', projectId: input.projectId, runRecordId: input.runRecordId })
    return response.result
  },
  releaseCanvasShotRun: calls.release,
}))
// 目录解析不是这里要钉的东西：拿不到目录 = 信任节点上钉的供应商（catalogTaskResolve 的既有退路）。
vi.mock('../../api/modelCatalogApi', async (original) => ({
  ...await original<typeof import('../../api/modelCatalogApi')>(),
  listWorkbenchModelCatalogVendors: async () => { throw new Error('no catalog bridge in tests') },
}))

const IMAGE_META = { modelKey: 'img-model', modelVendor: 'acme', vendor: 'acme' }
const LOCAL_URL = 'nomi-local://asset/project-a/out.png'

function succeeded(request: Pick<TaskRequestDto, 'kind'>, id = 'task-sync'): TaskResultDto {
  return { id, kind: request.kind, status: 'succeeded', assets: [{ type: 'image', url: LOCAL_URL }], raw: {} }
}

/** 主进程按 IPC 结构化标记送过来的错误（runTaskIpcGuard 的编码）。 */
function structuredIpcError(structured: Record<string, unknown>, message: string): Error {
  return new Error(`NOMI_VENDOR_ERR_B64::${Buffer.from(JSON.stringify(structured), 'utf8').toString('base64')}:: ${message}`)
}

let session: ProjectSessionTestHarness
beforeEach(async () => {
  calls.disk.clear()
  calls.directTask.mockReset()
  calls.runTask.mockReset()
  calls.submitScopeSnapshots.length = 0
  calls.submitScopeStamps.length = 0
  calls.fetchResult.mockReset()
  calls.release.mockReset().mockResolvedValue(undefined)
  calls.confirm.mockReset().mockResolvedValue(true)
  vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockImplementation(calls.confirm)
  session = createProjectSessionTestHarness()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  await session.open('project-a')
})
afterEach(() => { session.dispose(); vi.restoreAllMocks() })

function addImageNode(prompt = 'a red cube') {
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt })
  useGenerationCanvasStore.getState().updateNode(node.id, { meta: { ...IMAGE_META } })
  return node.id
}

const nodeOf = (id: string) => useGenerationCanvasStore.getState().nodes.find((node) => node.id === id)!
const queueOf = (id: string) => useGenerationQueueStore.getState().entries.filter((entry) => entry.nodeId === id)
const submitted = (index: number) => calls.runTask.mock.calls[index]?.[1] as TaskRequestDto

describe('画布单节点 ↑ —— 用户看得见的样子', () => {
  it('用户点 ↑：不弹卡，只发一笔，结果落在节点上，任务队列记成功', async () => {
    const id = addImageNode()
    const before = readCanvasScopeStamp()
    let atSubmit: CanvasScopeStamp | undefined
    calls.runTask.mockImplementation(async (_vendor: string, request: TaskRequestDto) => {
      atSubmit = readCanvasScopeStamp()
      return succeeded(request)
    })

    await expect(confirmAndRunNode(id, { initiator: 'user' })).resolves.toBe('started')

    expect(calls.confirm).not.toHaveBeenCalled()
    expect(calls.runTask).toHaveBeenCalledOnce()
    const [vendor, request, projectId] = calls.runTask.mock.calls[0] as [string, TaskRequestDto, string]
    expect(vendor).toBe('acme')
    expect(projectId).toBe('project-a')
    // 收敛后：不再铸令牌——批准就是这一下点击，记在主进程的单镜 Run 里。
    expect(calls.directTask).not.toHaveBeenCalled()
    expect(request.extras).toMatchObject({ nodeId: id })
    expect(request.extras?.grantId).toBeUndefined()
    // 同一次意图 = 节点这一次的运行记录号：幂等键与单镜 Run 号都认它（重试不二次下单靠它）。
    expect(request.extras?.idempotencyKey).toBe(nodeOf(id).runs?.[0]?.id)
    expect(request.extras?.runRecordId).toBe(nodeOf(id).runs?.[0]?.id)
    // 派发必须携带发起那一刻渲染层 store 算出的语义范围快照（与主进程共核），不靠主进程读盘重算。
    const expectedSnapshot = semanticCanvasNodeSnapshotFromGraph(useGenerationCanvasStore.getState(), id)
    expect(calls.submitScopeSnapshots[0]).toBe(expectedSnapshot)
    expect(calls.submitScopeStamps[0]?.epoch).toBe(before.epoch)
    expect(calls.submitScopeStamps[0]?.seq).toBeGreaterThanOrEqual(before.seq)
    expect(calls.submitScopeStamps[0]?.seq).toBeLessThanOrEqual(atSubmit!.seq)
    const node = nodeOf(id)
    expect(node.status).toBe('success')
    expect(node.result).toMatchObject({ type: 'image', url: LOCAL_URL })
    expect(node.runs?.[0]?.status).toBe('success')
    expect(queueOf(id).map((entry) => entry.state)).toEqual(['success'])
  })

  it('受理后轮询：等待期间节点挂着任务号（重开能找回），出片后落节点', async () => {
    const id = addImageNode()
    calls.runTask.mockImplementation(async (_vendor: string, request: TaskRequestDto) => ({ id: 'task-async', kind: request.kind, status: 'queued', assets: [], raw: {} }))
    let progressTaskIdWhileWaiting = ''
    calls.fetchResult.mockImplementation(async (input: { taskId: string; taskKind: TaskRequestDto['kind'] }) => {
      progressTaskIdWhileWaiting = nodeOf(id).progress?.taskId ?? ''
      return { vendor: 'acme', result: succeeded({ kind: input.taskKind }, input.taskId) }
    })

    await confirmAndRunNode(id, { initiator: 'user' })

    expect(calls.runTask).toHaveBeenCalledOnce()
    expect(calls.fetchResult).toHaveBeenCalledOnce()
    // 收敛后：查也经这一次运行的单镜 Run。
    expect(calls.fetchResult.mock.calls[0]?.[0]).toMatchObject({ taskId: 'task-async', vendor: 'acme', projectId: 'project-a', runRecordId: nodeOf(id).runs?.[0]?.id })
    expect(progressTaskIdWhileWaiting).toBe('task-async')
    expect(nodeOf(id)).toMatchObject({ status: 'success', result: { url: LOCAL_URL } })
    expect(queueOf(id).map((entry) => entry.state)).toEqual(['success'])
  })

  it('供应商当场明确拒绝：节点失败带原话，任务队列记失败；用户改了再点 ↑ 能重新发（F3：没受理、没扣钱）', async () => {
    const id = addImageNode()
    calls.runTask.mockRejectedValueOnce(new Error('acme rejected the request: prompt violates content policy'))

    await expect(confirmAndRunNode(id, { initiator: 'user' })).resolves.toBe('started')

    expect(calls.runTask).toHaveBeenCalledOnce()
    expect(nodeOf(id).status).toBe('error')
    expect(nodeOf(id).runs?.[0]).toMatchObject({ status: 'error', error: expect.stringContaining('content policy') })
    expect(queueOf(id).map((entry) => entry.state)).toEqual(['error'])

    calls.runTask.mockImplementation(async (_vendor: string, request: TaskRequestDto) => succeeded(request))
    useGenerationCanvasStore.getState().updateNode(id, { prompt: 'a blue cube' })
    await confirmAndRunNode(id, { initiator: 'user' })

    expect(calls.directTask).not.toHaveBeenCalled()
    expect(calls.runTask).toHaveBeenCalledTimes(2)
    // 再点一次 = 新的一次运行、新的单镜 Run。
    expect(submitted(1).extras?.runRecordId).not.toBe(submitted(0).extras?.runRecordId)
    expect(nodeOf(id)).toMatchObject({ status: 'success', result: { url: LOCAL_URL } })
  })

  it('上一次回话到了、脚本却停不下来：再点 ↑ 先问，取消就一笔都不发', async () => {
    const id = addImageNode()
    calls.runTask.mockRejectedValueOnce(new Error('NOMI_ERR::custom-script-stalled:: 脚本里有停不下来的循环。请求如果已经发出，服务商可能照常计费。'))
    await confirmAndRunNode(id, { initiator: 'user' })
    expect(classifyGenerationError(nodeOf(id).error ?? '').kind).toBe('custom-script-stalled')
    // 卡上只有「打开脚本」，不给一键「重试」（节点上点 ↑ 先问）；整组和「全部重试」不许带上它，一带就是不问就再发一笔。
    expect(generationFailureActions(nodeOf(id).error ?? '')).toMatchObject({ primary: 'open-script', secondary: null })
    expect([canRetryNode(nodeOf(id)), canBatchRetryNode(nodeOf(id))]).toEqual([false, false])

    calls.confirm.mockResolvedValueOnce(false)
    await expect(confirmAndRunNode(id, { initiator: 'user' })).resolves.toBe('declined')
    expect(calls.confirm).toHaveBeenCalledOnce()
    expect(calls.runTask).toHaveBeenCalledOnce()
  })

  it('写出去之后连接断了：结果没法确认（指去核对），这个节点在核对前再点被拒（F3，2026-10-05 拍板）', async () => {
    const id = addImageNode()
    // 主进程：这一次的单镜 Run 记成 submission_unknown，同一次意图的重试照 Run 账本回同一个「结果未知」；
    // 新的一次点击被准入口拒（这一镜在核对前不许再发）。
    calls.runTask.mockImplementation(async (_vendor: string, request: TaskRequestDto) => {
      if (request.extras?.runRecordId === submitted(0).extras?.runRecordId) {
        throw new Error('NOMI_ERR::submission-unknown:: acme create failed: socket hang up')
      }
      throw structuredIpcError({ code: 'production_shot_claimed', reason: 'needs_reconcile' }, 'production_shot_claimed: needs_reconcile')
    })

    await confirmAndRunNode(id, { initiator: 'user' })

    // 同一次意图（同一个运行记录号）：主进程只交过一笔；控制器的重试只是重放。
    expect(new Set(calls.runTask.mock.calls.map((call) => (call[1] as TaskRequestDto).extras?.runRecordId)).size).toBe(1)
    expect(nodeOf(id).status).toBe('error')
    expect(classifyGenerationError(nodeOf(id).runs?.[0]?.error ?? '').kind).toBe('submission-unknown')
    expect(queueOf(id).map((entry) => entry.state)).toEqual(['error'])

    calls.runTask.mockClear()
    const beforeRuns = structuredClone(nodeOf(id).runs)
    vi.mocked(useSpendConfirmStore.getState().requestConfirm).mockResolvedValueOnce(false)
    const openRun = nodeOf(id).runs![0]!
    vi.mocked(canvasOpenRuns).mockResolvedValueOnce([{ runId: `canvas-${openRun.id}`, runRecordId: openRun.id, startedAt: openRun.startedAt ?? 0, nodeId: id, reason: 'needs_reconcile', hasTaskId: false }])
    await confirmAndRunNode(id, { initiator: 'user' })
    expect(nodeOf(id).runs).toEqual(beforeRuns)
    expect(calls.runTask).not.toHaveBeenCalled()
    expect(useSpendConfirmStore.getState().requestConfirm).toHaveBeenCalledWith(expect.objectContaining({ confirmLabel: i18n.t('generationCommon.observability.action.releaseRegenerate.main'), kind: 'generation' }))
    expect(classifyGenerationError(nodeOf(id).runs?.[0]?.error ?? '').primary).toBe('release-regenerate')
  })

  it('供应商任务在轮询中失败：节点失败，任务队列记失败', async () => {
    const id = addImageNode()
    calls.runTask.mockImplementation(async (_vendor: string, request: TaskRequestDto) => ({ id: 'task-async', kind: request.kind, status: 'queued', assets: [], raw: {} }))
    calls.fetchResult.mockImplementation(async (input: { taskId: string; taskKind: TaskRequestDto['kind'] }) => ({
      vendor: 'acme', result: { id: input.taskId, kind: input.taskKind, status: 'failed', assets: [], raw: {}, error: 'upstream render failed' },
    }))

    await confirmAndRunNode(id, { initiator: 'user' })

    expect(nodeOf(id).status).toBe('error')
    expect(queueOf(id).map((entry) => entry.state)).toEqual(['error'])
    expect(nodeOf(id).result).toBeUndefined()
  })

  // 2026-12-18 改钉（docs/plan/2026-12-18-progress-by-source.md ★1c/★4）：停止钮由这次运行声明的停的路推出。
  // 这家只能轮询的云端供应商停不下上游（停了钱照花、上游照跑），main 上画布和任务中心本来就不给它停止钮；
  // 以前这两条测试是在产品里没有入口的地方直接调停止。现在钉的是「没声明 → 点了不动作，这次运行照常走完」。
  it('等结果时对没声明停的路的云端运行点停：不动作，结果照常落，任务队列记成功', async () => {
    const id = addImageNode()
    const present = vi.fn()
    calls.runTask.mockImplementation(async (_vendor: string, request: TaskRequestDto) => ({ id: 'task-async', kind: request.kind, status: 'queued', assets: [], raw: {} }))
    calls.fetchResult.mockImplementation(async (input: { taskId: string; taskKind: TaskRequestDto['kind'] }) => {
      requestTaskCancel(nodeOf(id), present)
      return { vendor: 'acme', result: succeeded({ kind: input.taskKind }, input.taskId) }
    })

    await confirmAndRunNode(id, { initiator: 'user' })

    expect(present).not.toHaveBeenCalled()
    expect(calls.fetchResult).toHaveBeenCalledOnce()
    expect(nodeOf(id)).toMatchObject({ status: 'success', result: { url: LOCAL_URL } })
    expect(queueOf(id).map((entry) => entry.state)).toEqual(['success'])
  })

  it('查询连着失败、等够宽限：节点可找回，说这次失败的原因，交给主进程观察者接着查；不重发', async () => {
    vi.useFakeTimers()
    try {
      const id = addImageNode()
      calls.runTask.mockImplementation(async (_vendor: string, request: TaskRequestDto) => ({ id: 'task-async', kind: request.kind, status: 'queued', assets: [], raw: {} }))
      calls.fetchResult.mockRejectedValue(new Error(`Error invoking remote method 'x': Error: ${RETRIEVAL_UNAVAILABLE_MESSAGE}`))
      const running = confirmAndRunNode(id, { initiator: 'user' }).catch(() => undefined)
      await vi.advanceTimersByTimeAsync(120_000)
      await running
      expect(calls.runTask).toHaveBeenCalledOnce()
      expect(nodeOf(id).status).toBe('recoverable')
      expect(matchNomiErrorCode(nodeOf(id).error ?? '')).toBe('retrieval-unavailable')
      expect(calls.release).toHaveBeenCalledWith({ projectId: 'project-a', runRecordId: submitted(0).extras?.runRecordId })
    } finally {
      vi.useRealTimers()
    }
  })

  it('点重新取回等满时限、单还没出来：退回可找回，交给主进程观察者接着查；不重发', async () => {
    vi.useFakeTimers()
    try {
      const id = addImageNode()
      const store = useGenerationCanvasStore.getState()
      store.appendNodeRun(id, { id: 'run-wait', status: 'running', startedAt: 1, updatedAt: 1, taskId: 'task-wait', projectId: 'project-a' })
      store.setNodeStatus(id, 'recoverable', 'timed out')
      calls.fetchResult.mockResolvedValue({ vendor: 'acme', result: { id: 'task-wait', kind: 'text_to_image', status: 'running', assets: [], raw: {} } })
      const recovering = withProjectAction((project) => recoverNodeResult(id, project))
      await vi.advanceTimersByTimeAsync(600_000 + 3_000)
      await recovering
      expect(calls.runTask).not.toHaveBeenCalled()
      expect(nodeOf(id).status).toBe('recoverable')
      expect(matchNomiErrorCode(nodeOf(id).error ?? '')).toBe('retrieval-timeout')
      expect(calls.release.mock.calls).toEqual([[{ projectId: 'project-a', runRecordId: 'run-wait' }]])
    } finally {
      vi.useRealTimers()
    }
  })

  // 同上（2026-12-18 改钉）：图片运行拿到回执之前，产品里没有任何停的入口（没有回执就没有能停的路）。
  it('提交还在路上时点停：没声明停的路，不动作，拿到回执后照常去查，结果照常落', async () => {
    const id = addImageNode()
    const present = vi.fn()
    calls.runTask.mockImplementation(async (_vendor: string, request: TaskRequestDto) => {
      requestTaskCancel(nodeOf(id), present)
      return { id: 'task-async', kind: request.kind, status: 'queued', assets: [], raw: {} }
    })
    calls.fetchResult.mockImplementation(async (input: { taskId: string; taskKind: TaskRequestDto['kind'] }) => (
      { vendor: 'acme', result: succeeded({ kind: input.taskKind }, input.taskId) }
    ))

    await confirmAndRunNode(id, { initiator: 'user' })

    expect(present).not.toHaveBeenCalled()
    expect(calls.fetchResult).toHaveBeenCalledOnce()
    expect(nodeOf(id)).toMatchObject({ status: 'success', result: { url: LOCAL_URL } })
    expect(queueOf(id).map((entry) => entry.state)).toEqual(['success'])
  })

  it('原地重新生成：同一个节点、结果进版本历史，旧结果不丢', async () => {
    const id = addImageNode()
    calls.runTask.mockImplementation(async (_vendor: string, request: TaskRequestDto) => succeeded(request, `task-${calls.runTask.mock.calls.length}`))
    await confirmAndRunNode(id, { initiator: 'user' })
    const first = nodeOf(id).result

    await expect(regenerateNodeInPlace(id, { initiator: 'user' })).resolves.toBe('started')

    expect(calls.confirm).not.toHaveBeenCalled()
    expect(calls.directTask).not.toHaveBeenCalled()
    expect(submitted(1).extras?.nodeId).toBe(id)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
    // 派发必须携带发起那一刻渲染层 store 算出的语义范围快照（与主进程共核），不靠主进程读盘重算。
    const expectedSnapshot = semanticCanvasNodeSnapshotFromGraph(useGenerationCanvasStore.getState(), id)
    expect(calls.submitScopeSnapshots[0]).toBe(expectedSnapshot)
    const node = nodeOf(id)
    expect(node.result?.id).not.toBe(first?.id)
    expect((node.history ?? []).some((entry) => entry.id === first?.id)).toBe(true)
  })

  it('Agent 发起的单节点生成：先弹卡，用户点取消就一笔都不发', async () => {
    const id = addImageNode()
    calls.confirm.mockResolvedValueOnce(false)

    await expect(confirmAndRunNode(id, { initiator: 'agent' })).resolves.toBe('declined')

    expect(calls.confirm).toHaveBeenCalledOnce()
    expect(calls.directTask).not.toHaveBeenCalled()
    expect(calls.runTask).not.toHaveBeenCalled()
    expect(nodeOf(id).status ?? 'idle').toBe('idle')
  })
})

describe('single-click preparation owns only its queued display', () => {
  it.each(['composer', 'resend'] as const)('asks once without republishing a recoverable node before or after cancellation (%s)', async entry => {
    const id = addImageNode()
    const store = useGenerationCanvasStore.getState()
    store.appendNodeRun(id, { id: 'original', status: 'recoverable', taskId: 'slow', projectId: 'project-a' })
    store.setNodeStatus(id, 'recoverable', 'still waiting')
    const beforePersistRevision = useGenerationCanvasStore.getState().persistRevision
    vi.mocked(canvasOpenRuns).mockResolvedValueOnce([{ nodeId: id, runId: 'canvas-original', runRecordId: 'original', startedAt: 1, reason: 'in_flight', hasTaskId: true }])
    calls.confirm.mockResolvedValueOnce(false)
    const changes: string[] = []
    const unsubscribe = useGenerationCanvasStore.subscribe((next, prev) => {
      if (next.nodes !== prev.nodes) changes.push(nodeOf(id).status ?? 'idle')
    })
    try {
      if (entry === 'composer') await startGenerationFromComposer(nodeOf(id), false)
      else await expect(confirmAndRunNode(id, { initiator: 'user', resend: true })).resolves.toBe('declined')
    } finally { unsubscribe() }
    expect(calls.confirm).toHaveBeenCalledOnce()
    expect(calls.runTask).not.toHaveBeenCalled()
    expect(changes).toEqual([])
    expect(useGenerationCanvasStore.getState().persistRevision).toBe(beforePersistRevision)
    expect(nodeOf(id)).toMatchObject({ status: 'recoverable', runs: [{ id: 'original', taskId: 'slow' }] })
  })

  it('keeps a free retrieval and a subsequent provider refusal on separate runs', async () => {
    const id = addImageNode()
    const store = useGenerationCanvasStore.getState()
    store.appendNodeRun(id, { id: 'original', status: 'recoverable', taskId: 'slow', projectId: 'project-a', startedAt: 1 })
    store.setNodeStatus(id, 'recoverable')
    calls.fetchResult.mockResolvedValueOnce({ result: succeeded({ kind: 'text_to_image' }, 'slow') })
    await withProjectAction(project => recoverNodeResult(id, project))
    expect(nodeOf(id)).toMatchObject({ status: 'success', result: { taskId: 'slow' } })
    expect(calls.runTask).not.toHaveBeenCalled()
    calls.runTask.mockRejectedValue(new Error('HTTP 429: concurrency limit exceeded; too many simultaneous requests'))
    await startGenerationFromComposer(nodeOf(id), true)
    expect(calls.runTask).toHaveBeenCalledOnce()
    expect(nodeOf(id)).toMatchObject({
      status: 'error', error: expect.stringContaining('429'), result: { taskId: 'slow' },
      runs: [{ status: 'error', id: submitted(0).extras?.runRecordId }, { status: 'success', id: 'original', taskId: 'slow' }],
    })
  })

  it('queues synchronously before the resend reply and hands the same ID to the paid run', async () => {
    const id = addImageNode()
    let send!: () => void
    vi.mocked(canvasResendDecide).mockImplementationOnce(() => new Promise(resolve => { send = () => resolve({ action: 'send' }) }))
    calls.runTask.mockImplementation(async (_vendor: string, request: TaskRequestDto) => succeeded(request))
    const work = confirmAndRunNode(id, { initiator: 'user' })
    const pending = nodeOf(id)
    expect(pending).toMatchObject({ status: 'queued', progress: { runId: expect.any(String) } })
    expect(progressViewOf(pending)?.phase).toBe('queued')
    expect(pending.runs ?? []).toHaveLength(0)
    expect(calls.runTask).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(send).toBeTypeOf('function'))
    send()
    await expect(work).resolves.toBe('started')
    expect(submitted(0).extras?.runRecordId).toBe(pending.progress?.runId)
    expect(nodeOf(id).runs?.map(run => run.id)).toEqual([pending.progress?.runId])
    expect(nodeOf(id).status).toBe('success')
  })

  it.each(['busy', 'variant', 'deferred', 'final'] as const)('leaves the original node alone during preparation (%s)', async mode => {
    const id = addImageNode()
    if (mode === 'busy') useGenerationCanvasStore.getState().updateNode(id, { status: 'running' })
    const original = nodeOf(id)
    const work = confirmAndRunNode(id, {
      initiator: 'user',
      rerun: mode === 'variant',
      deferredMaterialization: mode === 'deferred' ? { draftNode: original, graph: useGenerationCanvasStore.getState(), price: priceCandidateOf(original, useGenerationCanvasStore.getState()), materialize: async () => id } : undefined,
      sampleFinal: mode === 'final' ? { draftTaskId: 'sample', resolution: '1080p' } : undefined,
      prepareDependencies: () => true,
    })
    expect(nodeOf(id)).toBe(original)
    await expect(work).resolves.toBe('nothing-to-run')
    expect(nodeOf(id)).toBe(original)
    expect(calls.runTask).not.toHaveBeenCalled()
  })

  it.each(['refuse', 'throw', 'prepare', 'resend', 'spend', 'guard', 'unavailable'] as const)('clears the attempt before exit or modal (%s)', async exit => {
    const id = addImageNode()
    const clear = () => {
      expect(nodeOf(id).progress).toBeUndefined()
      expect(nodeOf(id).status).not.toBe('queued')
      expect(nodeOf(id).runs ?? []).toHaveLength(0)
    }
    calls.confirm.mockImplementationOnce(async () => { clear(); return false })
    vi.mocked(canvasResendDecide).mockImplementationOnce(async () => {
      if (exit === 'throw') throw new Error('lost IPC')
      if (exit === 'refuse') return { action: 'refuse', code: 'node_generation_in_flight' }
      if (exit === 'resend') return { action: 'ask', resultUnknown: false, decisionId: 'd', release: [], open: [] }
      return { action: 'send' }
    })
    const work = confirmAndRunNode(id, {
      initiator: exit === 'spend' ? 'agent' : 'user',
      prepareDependencies: () => exit === 'prepare',
      assertCurrent: async () => {
        if (exit === 'guard') throw new Error('stale')
        if (exit === 'unavailable') await session.open('project-a') // Same binding, new epoch.
      },
      assertAuthorCurrent: async () => {},
    })
    if (exit === 'refuse' || exit === 'throw' || exit === 'guard') await expect(work).rejects.toThrow()
    else if (exit === 'unavailable') await expect(work).resolves.toBe('unavailable')
    else await expect(work).resolves.toBe(exit === 'prepare' ? 'nothing-to-run' : 'declined')
    clear()
    expect(calls.runTask).not.toHaveBeenCalled()
  })
})
