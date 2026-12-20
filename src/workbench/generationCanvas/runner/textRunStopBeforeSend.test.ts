// 文本卡从点下生成起就有「停止」（2026-12-18 #2056 验收）：排队中、解析模型中点停 = 撤回，请求一条都不发，卡回空闲。
// 这段以前没有停的路——排队等准入、推理模型出第一个字都可能等很久，创作者在 main 上一直能停，不能在这里收掉。
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { confirmAndRunNode } from './generationRunController'
import { generateText, type GenerateTextOptions } from './textActions'
import { requestTaskCancel } from './localTaskControl'
import { taskCancelRoute } from '../model/taskCancelRoute'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useGenerationQueueStore } from './generationQueueStore'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import type { WorkbenchProjectRecordV1 } from '../../project/projectRecordSchema'

const calls = vi.hoisted(() => ({ execute: vi.fn(), disk: new Map<string, WorkbenchProjectRecordV1>() }))
vi.mock('../../library/localProjectStore', () => ({
  readLocalProjectAsync: async (id: string) => structuredClone(calls.disk.get(id) ?? null),
  saveLocalProject: async (id: string, payload: WorkbenchProjectRecordV1['payload'], name: string) => {
    const record = { ...calls.disk.get(id), id, name, version: 1 as const, payload } as WorkbenchProjectRecordV1
    calls.disk.set(id, structuredClone(record))
    return record
  },
}))
vi.mock('../../api/taskApi', () => ({
  canvasOpenRuns: vi.fn(async () => []), withdrawCanvasShots: vi.fn(), releaseCanvasShotRun: vi.fn(async () => undefined) }))
vi.mock('./generationNodeExecutor', () => ({ generationNodeExecutor: calls.execute }))

let session: ProjectSessionTestHarness
beforeEach(() => {
  calls.disk.clear()
  calls.execute.mockReset()
  session = createProjectSessionTestHarness()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
})
afterEach(() => { session.dispose(); vi.restoreAllMocks() })

const live = (id: string) => useGenerationCanvasStore.getState().nodes.find((node) => node.id === id)!
const streamNeverCalled = () => vi.fn<NonNullable<GenerateTextOptions['runTextStream']>>(async () => {
  throw new Error('the request must not be sent')
})
/** 生产里的文本执行者，把要发的那一步换成计数器；进度原样转交（停止钮读的就是它写下的那份）。 */
function textExecutor(stream: NonNullable<GenerateTextOptions['runTextStream']>, extra: Partial<GenerateTextOptions> = {}) {
  calls.execute.mockImplementation((node, context) => generateText(node, {
    projectTarget: context.projectTarget, onProgress: context.onProgress, runTextStream: stream, ...extra,
  }))
}
function addTextNode() {
  return useGenerationCanvasStore.getState().addNode({ kind: 'text', prompt: 'write a line', meta: { modelVendor: 'v', modelKey: 'm', textGenMode: 'replace' } })
}

it('queued: stop withdraws the run — the executor never starts, no request is sent, the card returns to idle', async () => {
  await session.open('project-a')
  const node = addTextNode()
  const stream = streamNeverCalled()
  textExecutor(stream)
  let reached!: () => void
  let release!: () => void
  const atQueue = new Promise<void>((resolve) => { reached = resolve })
  const held = new Promise<void>((resolve) => { release = resolve })
  // 运行已经立起、还没交给执行者的那一段（排队）：在这里停住。
  const outcome = confirmAndRunNode(node.id, {
    initiator: 'user', assertCurrent: async () => {}, assertAuthorCurrent: async () => { reached(); await held },
  })
  await atQueue
  const queued = live(node.id)
  expect(['queued', 'running']).toContain(queued.status)
  expect(taskCancelRoute(queued)).toEqual({ via: 'text-stream' })
  requestTaskCancel(queued, () => {})
  release()
  await outcome
  expect(calls.execute).not.toHaveBeenCalled()
  expect(stream).not.toHaveBeenCalled()
  expect(live(node.id).status).toBe('idle')
})

it('resolving: stop while the model is being resolved sends no request and returns the card to idle', async () => {
  await session.open('project-a')
  const node = addTextNode()
  const stream = streamNeverCalled()
  let vendorsAsked!: () => void
  const resolving = new Promise<void>((resolve) => { vendorsAsked = resolve })
  // 解析模型那一步一直不回：停必须不靠它回来。
  textExecutor(stream, { listCatalogVendors: () => { vendorsAsked(); return new Promise(() => {}) } })
  const outcome = confirmAndRunNode(node.id, { initiator: 'user' })
  await resolving
  await vi.waitFor(() => expect(live(node.id).progress?.heartbeat?.phase).toBe('resolving'))
  const current = live(node.id)
  expect(taskCancelRoute(current)).toEqual({ via: 'text-stream' })
  requestTaskCancel(current, () => {})
  await outcome
  expect(calls.execute).toHaveBeenCalledOnce()
  expect(stream).not.toHaveBeenCalled()
  expect(live(node.id).status).toBe('idle')
})

it('streaming answer finishes normally: the stop route is taken back once saving starts', async () => {
  await session.open('project-a')
  const node = addTextNode()
  const seen: Array<string | undefined> = []
  textExecutor(async (_vendor, _request, _projectId, options) => {
    seen.push(taskCancelRoute(live(node.id))?.via)
    options.onDelta?.('a finished line')
    return { id: 'text-task', kind: 'chat', status: 'succeeded', assets: [], raw: { choices: [{ message: { content: 'a finished line' } }] } }
  })
  await confirmAndRunNode(node.id, { initiator: 'user' })
  // 流开着时能停；落完了卡上不再挂停的路。
  expect(seen).toEqual(['text-stream'])
  expect(live(node.id).status).toBe('success')
  expect(taskCancelRoute(live(node.id))).toBeNull()
})
