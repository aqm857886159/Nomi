// 一份进度两个人写（2026-12-18 复现）：ComfyUI 的 ws 桥报百分比、轮询同时每圈报「生成中 · 已等 N 秒」。
// 修之前两者整份替换同一个 node.progress：轮询一圈就把 ws 的百分比和 comfyui-* 阶段盖掉，
// 停止钮又是按阶段名判的，于是百分比和停止钮跟着轮询节拍时有时无。
// 这里走真的写入口：桥是产品的 initComfyuiProgressBridge，轮询是产品的 runCatalogGenerationTask，
// 落点是真的画布 store；只把桌面桥（ws 事件、/history 查询、打断）换成可控替身。
// 与产品的差别：onProgress 直接转给 store.setNodeProgress、补上这次的运行号，没经运行控制器（控制器对进度做的也只是原样转交 + 补运行号）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { TaskRequestDto, TaskResultDto } from '../../api/taskApi'

const desk = vi.hoisted(() => ({
  emit: null as null | ((event: unknown) => void),
  interrupt: vi.fn(async () => ({ ok: true, mode: 'targeted' as const })),
}))

const TARGET = { projectId: 'p-progress-owner', immutableProjectUuid: '22222222-2222-4222-8222-222222222222', projectGeneration: 1 } as const
const VENDOR = 'comfyui-local'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

async function flush(): Promise<void> {
  for (let step = 0; step < 20; step += 1) await Promise.resolve()
  await new Promise((done) => setTimeout(done, 0))
}

type Harness = Awaited<ReturnType<typeof setup>>

async function setup(nodeId: string) {
  vi.resetModules()
  vi.stubGlobal('window', Object.assign(Object.create(globalThis.window ?? {}), { nomiDesktop: { tasks: {
    onComfyuiProgress: (listener: (event: unknown) => void) => { desk.emit = listener; return () => { desk.emit = null } },
    comfyuiWatch: async () => ({ ok: true }),
    comfyuiUnwatch: async () => undefined,
    comfyuiInterrupt: desk.interrupt,
  } } }))
  const { useGenerationCanvasStore } = await import('../store/generationCanvasStore')
  const { initComfyuiProgressBridge } = await import('../comfyuiProgressBridge')
  const { runCatalogGenerationTask } = await import('./catalogTaskActions')
  const { generationFeedback } = await import('../../observability/generationFeedback')
  const { resolveRunningCancelKind } = await import('../../taskCenter/taskCenterHelpers')
  const { requestTaskCancel, clearTaskCancel } = await import('./localTaskControl')
  initComfyuiProgressBridge()
  const node: GenerationCanvasNode = {
    id: nodeId, kind: 'image', title: '', position: { x: 0, y: 0 }, prompt: 'a lighthouse at dusk', status: 'running',
    meta: { modelKey: 'comfy-flux', vendor: VENDOR },
  }
  useGenerationCanvasStore.setState({ nodes: [node], edges: [] } as never)
  const read = () => useGenerationCanvasStore.getState().nodes.find((entry) => entry.id === nodeId)!
  return { useGenerationCanvasStore, runCatalogGenerationTask, generationFeedback, resolveRunningCancelKind, requestTaskCancel, clearTaskCancel, read }
}

function startRun(h: Harness, nodeId: string, promptId: string, polls: Array<ReturnType<typeof deferred<{ vendor: string; result: TaskResultDto }>>>, runId = `run-${promptId}`) {
  const runTask = vi.fn(async (_vendor: string, request: TaskRequestDto): Promise<TaskResultDto> => (
    { id: promptId, kind: request.kind, status: 'queued', assets: [], raw: {} }
  ))
  // 运行控制器在发出去之前先立一条运行记录；进度按这次的号记账（D2），没有记录的号不落显示。
  h.useGenerationCanvasStore.getState().appendNodeRun(nodeId, { id: runId, status: 'running' })
  let call = 0
  const fetchTaskResult = vi.fn(() => polls[call++]!.promise)
  const running = h.runCatalogGenerationTask(h.read(), {
    projectTarget: TARGET, runTask, fetchTaskResult, pollIntervalMs: 1, pollRandom: () => 0.5,
    onProgress: (progress) => h.useGenerationCanvasStore.getState().setNodeProgress(nodeId, { ...progress, runId }),
  })
  return { running, runTask, fetchTaskResult }
}

const runningRound = (promptId: string) => ({ vendor: VENDOR, result: { id: promptId, kind: 'text_to_image' as const, status: 'running' as const, assets: [], raw: {} } })
const doneRound = (promptId: string) => ({ vendor: VENDOR, result: {
  id: promptId, kind: 'text_to_image' as const, status: 'succeeded' as const, assets: [{ type: 'image' as const, url: 'nomi-local://done.png' }], raw: {},
} })

describe('ComfyUI 进度：ws 报的百分比和停止钮不随轮询节拍时有时无', () => {
  beforeEach(() => { desk.interrupt.mockClear(); desk.emit = null })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('ws 报 40% 之后，轮询每走一圈，百分比仍是 40、停止钮仍在', async () => {
    const h = await setup('comfy-node')
    const polls = Array.from({ length: 4 }, () => deferred<{ vendor: string; result: TaskResultDto }>())
    const { running, fetchTaskResult } = startRun(h, 'comfy-node', 'prompt-a', polls)
    await vi.waitFor(() => expect(fetchTaskResult).toHaveBeenCalledTimes(1))
    desk.emit?.({ nodeId: 'comfy-node', promptId: 'prompt-a', kind: 'progress', percent: 40, startedNodes: 2, totalNodes: 5 })
    const samples: Array<{ percent: number | undefined; cancel: string }> = []
    for (let round = 0; round < 3; round += 1) {
      polls[round]!.resolve(runningRound('prompt-a'))
      await vi.waitFor(() => expect(fetchTaskResult).toHaveBeenCalledTimes(round + 2))
      await flush()
      const node = h.read()
      samples.push({ percent: h.generationFeedback(node, Date.now())?.percent, cancel: h.resolveRunningCancelKind(node) })
    }
    expect(samples).toEqual(Array.from({ length: 3 }, () => ({ percent: 40, cancel: 'interrupt' })))
    // ws 报新值：百分比跟着变（不是把第一次的值钉死）。
    desk.emit?.({ nodeId: 'comfy-node', promptId: 'prompt-a', kind: 'progress', percent: 85, startedNodes: 4, totalNodes: 5 })
    await flush()
    expect(h.generationFeedback(h.read(), Date.now())?.percent).toBe(85)
    polls[3]!.resolve(doneRound('prompt-a'))
    await running
  })

  it('点停止：打断的正是这次的 prompt，只打一次', async () => {
    const h = await setup('comfy-stop')
    const polls = Array.from({ length: 3 }, () => deferred<{ vendor: string; result: TaskResultDto }>())
    const { running, fetchTaskResult } = startRun(h, 'comfy-stop', 'prompt-stop', polls)
    const settled = running.then(() => 'done', (error: unknown) => (error as Error).name)
    await vi.waitFor(() => expect(fetchTaskResult).toHaveBeenCalledTimes(1))
    polls[0]!.resolve(runningRound('prompt-stop'))
    await vi.waitFor(() => expect(fetchTaskResult).toHaveBeenCalledTimes(2))
    await flush()
    expect(h.resolveRunningCancelKind(h.read())).toBe('interrupt')
    h.requestTaskCancel(h.read(), () => undefined)
    expect(desk.interrupt).toHaveBeenCalledTimes(1)
    expect(desk.interrupt).toHaveBeenCalledWith('prompt-stop')
    polls[1]!.resolve(runningRound('prompt-stop'))
    expect(await settled).toBe('LocalTaskCancelledError')
    h.clearTaskCancel('comfy-stop')
  })

  it('只靠轮询的供应商：查询回包报的百分比照常显示，但没有停止钮（停了也停不掉上游）', async () => {
    const h = await setup('relay-node')
    h.useGenerationCanvasStore.setState({ nodes: [{ ...h.read(), meta: { modelKey: 'vid', vendor: 'asyncv' } }] } as never)
    const polls = Array.from({ length: 3 }, () => deferred<{ vendor: string; result: TaskResultDto }>())
    const { running, fetchTaskResult } = startRun(h, 'relay-node', 'relay-task', polls)
    await vi.waitFor(() => expect(fetchTaskResult).toHaveBeenCalledTimes(1))
    polls[0]!.resolve({ vendor: 'asyncv', result: { id: 'relay-task', kind: 'text_to_image', status: 'running', assets: [], raw: {}, progressPercent: 60 } })
    await vi.waitFor(() => expect(fetchTaskResult).toHaveBeenCalledTimes(2))
    await flush()
    expect(h.generationFeedback(h.read(), Date.now())?.percent).toBe(60)
    expect(h.resolveRunningCancelKind(h.read())).toBe('none')
    polls[1]!.resolve({ vendor: 'asyncv', result: { id: 'relay-task', kind: 'text_to_image', status: 'succeeded', assets: [{ type: 'image', url: 'https://cdn.example/x.png' }], raw: {} } })
    await running
  })

  it('查询回包这一圈没带进度：保留供应商上一次报的数（上游没说变，就不替它说变）', async () => {
    const h = await setup('relay-keep')
    h.useGenerationCanvasStore.setState({ nodes: [{ ...h.read(), meta: { modelKey: 'vid', vendor: 'asyncv' } }] } as never)
    const polls = Array.from({ length: 3 }, () => deferred<{ vendor: string; result: TaskResultDto }>())
    const { running, fetchTaskResult } = startRun(h, 'relay-keep', 'relay-keep-task', polls)
    await vi.waitFor(() => expect(fetchTaskResult).toHaveBeenCalledTimes(1))
    polls[0]!.resolve({ vendor: 'asyncv', result: { id: 'relay-keep-task', kind: 'text_to_image', status: 'running', assets: [], raw: {}, progressPercent: 60 } })
    await vi.waitFor(() => expect(fetchTaskResult).toHaveBeenCalledTimes(2))
    polls[1]!.resolve({ vendor: 'asyncv', result: { id: 'relay-keep-task', kind: 'text_to_image', status: 'running', assets: [], raw: {} } })
    await vi.waitFor(() => expect(fetchTaskResult).toHaveBeenCalledTimes(3))
    await flush()
    expect(h.generationFeedback(h.read(), Date.now())?.percent).toBe(60)
    polls[2]!.resolve({ vendor: 'asyncv', result: { id: 'relay-keep-task', kind: 'text_to_image', status: 'succeeded', assets: [{ type: 'image', url: 'https://cdn.example/y.png' }], raw: {} } })
    await running
  })

  it('开始落地（正在保存）：停止钮收回，点了也不打断这次 prompt', async () => {
    const h = await setup('comfy-land')
    const polls = Array.from({ length: 2 }, () => deferred<{ vendor: string; result: TaskResultDto }>())
    const atFinalizing: string[] = []
    const unsubscribe = h.useGenerationCanvasStore.subscribe((state) => {
      const node = state.nodes.find((entry) => entry.id === 'comfy-land')
      if (node?.progress?.heartbeat?.phase === 'finalizing' && atFinalizing.length === 0) {
        atFinalizing.push(h.resolveRunningCancelKind(node))
        h.requestTaskCancel(node, () => undefined)
      }
    })
    const { running, fetchTaskResult } = startRun(h, 'comfy-land', 'prompt-land', polls)
    await vi.waitFor(() => expect(fetchTaskResult).toHaveBeenCalledTimes(1))
    polls[0]!.resolve(runningRound('prompt-land'))
    await vi.waitFor(() => expect(fetchTaskResult).toHaveBeenCalledTimes(2))
    await flush()
    expect(h.resolveRunningCancelKind(h.read())).toBe('interrupt')
    polls[1]!.resolve(doneRound('prompt-land'))
    await running
    unsubscribe()
    expect(atFinalizing).toEqual(['none'])
    expect(desk.interrupt).not.toHaveBeenCalled()
  })

  it('同一张卡新发一次：不继承上一次 ws 报的百分比', async () => {
    const h = await setup('comfy-again')
    const first = Array.from({ length: 2 }, () => deferred<{ vendor: string; result: TaskResultDto }>())
    const one = startRun(h, 'comfy-again', 'prompt-1', first)
    await vi.waitFor(() => expect(one.fetchTaskResult).toHaveBeenCalledTimes(1))
    desk.emit?.({ nodeId: 'comfy-again', promptId: 'prompt-1', kind: 'progress', percent: 70, startedNodes: 3, totalNodes: 4 })
    first[0]!.resolve(doneRound('prompt-1'))
    await one.running
    h.useGenerationCanvasStore.getState().trackNodeRun('comfy-again', 'run-prompt-1', { status: 'success' })
    const second = Array.from({ length: 2 }, () => deferred<{ vendor: string; result: TaskResultDto }>())
    const two = startRun(h, 'comfy-again', 'prompt-2', second)
    await vi.waitFor(() => expect(two.fetchTaskResult).toHaveBeenCalledTimes(1))
    await flush()
    expect(h.generationFeedback(h.read(), Date.now())?.percent).toBeUndefined()
    second[0]!.resolve(doneRound('prompt-2'))
    await two.running
  })
})
