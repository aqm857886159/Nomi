import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DeconstructionProgress } from '../../../electron/shared/canvas/shotTable'
import { abandonPendingCanvasWrite } from '../generationCanvas/events/canvasWriteBoundary'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import type { ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { agentTakingApart, takeApartVideoOp } from './takeApartVideoOp'

const bridge = { deconstruct: vi.fn(), cancelDeconstruct: vi.fn(async () => undefined), onDeconstructionProgress: vi.fn() }
vi.mock('../ai/resolveUsableAssistantModelPref', () => ({ resolveUsableAssistantModelPref: async () => undefined }))

const project = {
  binding: { projectId: 'film-project', immutableProjectUuid: 'uuid', projectGeneration: 1 },
  signal: new AbortController().signal, assertCurrent: () => undefined,
} as unknown as ProjectExecutionContext

const shot = { index: 1, startSeconds: 0, endSeconds: 2, durationSeconds: 2, sourceFrameUrl: 'nomi-local://film-project/f.png',
  shotSize: 'close', mood: '', visual: 'A door opens', onScreenText: '', dialogue: '', carriedOver: false, imagePrompt: '', motionPrompt: '', custom: {} }
const evidence = { shots: [shot, { ...shot, index: 2, startSeconds: 2, endSeconds: 4, visual: '', visionFailed: true, failureReason: 'no answer' }],
  durationSeconds: 4, hasAudio: false, failedShotIndexes: [2] }

let film = ''
let finish: (value: unknown) => void = () => undefined
let fail: (error: Error) => void = () => undefined
let report: (event: DeconstructionProgress) => void = () => undefined

beforeEach(() => {
  abandonPendingCanvasWrite()
  vi.clearAllMocks()
  vi.stubGlobal('window', { nomiDesktop: { video: bridge } })
  bridge.onDeconstructionProgress.mockImplementation((listener: (event: DeconstructionProgress) => void) => { report = listener; return () => undefined })
  bridge.deconstruct.mockImplementation(() => new Promise((resolve, reject) => { finish = resolve; fail = reject }))
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'video', title: 'Film', position: { x: 0, y: 0 }, meta: {} })
  useGenerationCanvasStore.getState().updateNode(node.id, { result: { id: 'r', type: 'video', url: 'nomi-local://film-project/film.mp4', createdAt: 1 } })
  film = node.id
})

afterEach(() => { vi.unstubAllGlobals() })

const ask = (action: string, nodeId = film) => takeApartVideoOp({ nodeId, action }, project)
const called = () => vi.waitFor(() => expect(bridge.deconstruct).toHaveBeenCalledTimes(1))

it('走的是「拆成镜头表」那一条路：一条片子一张表、一次拆解，读到第几镜随时看得见', async () => {
  expect(ask('start')).toMatchObject({ status: 'running', shots: 0 })
  await called()
  const { requestId, projectId } = bridge.deconstruct.mock.calls[0]![0] as { requestId: string; projectId: string }

  const table = ask('look').tableNodeId
  expect(agentTakingApart(table)).toBe(true)
  expect(agentTakingApart('another-table')).toBe(false)
  // 拆到一半又叫一次：不另起，也不另建一张表。
  expect(ask('start')).toMatchObject({ status: 'running' })
  report({ requestId, projectId, reading: { cut: [{ index: 1, startSeconds: 0, endSeconds: 2 }, { index: 2, startSeconds: 2, endSeconds: 4 }] } })
  report({ requestId, projectId, reading: { shot } })
  report({ requestId, projectId, phase: 1, detail: '读到第 1 镜，共 2 镜' })
  await vi.waitFor(() => expect(ask('look')).toMatchObject({ status: 'running', phase: 1, detail: '读到第 1 镜，共 2 镜', nextShot: 2 }))
  finish(evidence)
  await vi.waitFor(() => expect(ask('look')).toMatchObject({ status: 'ready', shots: 2, unreadShots: 1 }))

  const tables = useGenerationCanvasStore.getState().nodes.filter((node) => node.kind === 'shot_table')
  expect(tables).toHaveLength(1)
  expect(agentTakingApart(table)).toBe(false)
  expect(ask('look').tableNodeId).toBe(tables[0]!.id)
  expect(ask('start', tables[0]!.id)).toMatchObject({ status: 'ready' })
  expect(bridge.deconstruct).toHaveBeenCalledTimes(1)
})

it('没拆成就说原因；看一眼不会自己重来，再叫一次才重来', async () => {
  ask('start')
  await called()
  fail(new Error('No model can read pictures'))
  await vi.waitFor(() => expect(ask('look')).toMatchObject({ status: 'failed', detail: expect.stringContaining('No model can read pictures') }))
  ask('look'); ask('look')
  expect(bridge.deconstruct).toHaveBeenCalledTimes(1)

  // 刚重来的那一眼不能还是上一次的「没拆成」。
  expect(ask('start')).toMatchObject({ status: 'running' })
  await vi.waitFor(() => expect(bridge.deconstruct).toHaveBeenCalledTimes(2))
})

it('停下就是停下；点名的不是一条片子，什么都不建', async () => {
  ask('start')
  await called()
  expect(ask('stop')).toMatchObject({ tableNodeId: expect.any(String) })
  await vi.waitFor(() => expect(ask('look').status).toBe('cancelled'))
  expect(bridge.cancelDeconstruct).toHaveBeenCalledTimes(1)

  const picture = useGenerationCanvasStore.getState().addNode({ kind: 'image', title: 'Product', position: { x: 0, y: 0 }, meta: {} })
  const before = useGenerationCanvasStore.getState().nodes.length
  expect(ask('start', picture.id)).toMatchObject({ status: 'failed', detail: expect.stringContaining(picture.id) })
  expect(useGenerationCanvasStore.getState().nodes).toHaveLength(before)
})
