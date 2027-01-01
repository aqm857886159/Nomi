import { ownPendingCanvasWrite, abandonPendingCanvasWrite } from '../../events/canvasWriteBoundary'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { readShotTable } from '../../../../../electron/shared/canvas/shotTable'
import { tagNomiError } from '../../../../../electron/shared/nomiErrorCodes'
import { deconstructionReading } from './deconstructionLifecycle'
import { cancelDeconstruction, deconstructToShotTable, ensureDeconstructionShotTable, retryShot } from './factBridge'

const bridge = vi.hoisted(() => ({ deconstruct: vi.fn(), cancelDeconstruct: vi.fn(async () => ({ ok: true })), onDeconstructionProgress: vi.fn((_listener: (event: unknown) => void) => vi.fn()) }))
vi.mock('../../../../desktop/bridge', () => ({ getDesktopBridge: () => ({ video: bridge }) }))

const project = vi.hoisted(() => ({ controller: new AbortController() }))
/** 发起拆解时签发的原项目（替身）；replace 即换项目。 */
function originProject() {
  const signal = project.controller.signal
  return { binding: { projectId: 'isolated-project', immutableProjectUuid: 'uuid', projectGeneration: 1 }, signal,
    assertCurrent() { if (signal.aborted) throw Object.assign(new Error('stale'), { code: 'project_binding_stale' }) } }
}

const evidence = {
  shots: [{ index: 1, startSeconds: 0, endSeconds: 2, durationSeconds: 2,
    sourceFrameUrl: 'nomi-local://isolated-project/frame.png', shotSize: 'close', mood: 'quiet', visual: 'Door opens',
    onScreenText: '', dialogue: '', carriedOver: false, imagePrompt: 'A door', motionPrompt: 'Opening', custom: {} }],
  durationSeconds: 2, hasAudio: false, failedShotIndexes: [],
}

beforeEach(() => {
  project.controller = new AbortController()
  abandonPendingCanvasWrite()
  bridge.deconstruct.mockReset()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
})

function source(legacy = false): string {
  const node = useGenerationCanvasStore.getState().addNode({
    kind: 'video', title: 'Reference', position: { x: 0, y: 0 },
    meta: legacy ? { videoDeconstruction: evidence } : {},
  })
  useGenerationCanvasStore.getState().updateNode(node.id, {
    result: { id: 'result', type: 'video', url: 'nomi-local://isolated-project/video.mp4', createdAt: 1 },
  })
  return node.id
}

describe('fact table engine bridge', () => {
  it('migrates cached evidence once, connects its source and retains the migration backup', async () => {
    const sourceId = source(true)
    const id = ensureDeconstructionShotTable(sourceId)
    expect(await deconstructToShotTable(sourceId, originProject())).toBe(id)
    const state = useGenerationCanvasStore.getState()
    expect(state.nodes.filter((node) => node.kind === 'shot_table')).toHaveLength(1)
    expect(state.edges.some((edge) => edge.source === sourceId && edge.target === id)).toBe(true)
    expect(state.nodes.find((node) => node.id === sourceId)?.meta?.videoDeconstruction).toEqual(evidence)
    expect(readShotTable(state.nodes.find((node) => node.id === id)?.meta)?.rows?.[0].keyframeRef).toBe(evidence.shots[0].sourceFrameUrl)
    expect(bridge.deconstruct).not.toHaveBeenCalled()
  })

  it('persists real engine results in the table and leaves source metadata unmodified', async () => {
    bridge.deconstruct.mockResolvedValue(evidence)
    const sourceId = source()
    const id = await deconstructToShotTable(sourceId, originProject())
    const state = useGenerationCanvasStore.getState()
    const table = readShotTable(state.nodes.find((node) => node.id === id)?.meta)
    expect(table?.source).toMatchObject({ kind: 'deconstruction', status: 'ready' })
    expect(table?.rows?.[0].cells.visual).toBe('Door opens')
    expect(state.nodes.find((node) => node.id === sourceId)?.meta?.videoDeconstruction).toBeUndefined()
  })

  it('records real failure and permits a successful retry without creating another table', async () => {
    bridge.deconstruct.mockRejectedValueOnce(new Error('Unable to read video')).mockResolvedValueOnce(evidence)
    const sourceId = source()
    const id = await deconstructToShotTable(sourceId, originProject())
    expect(readShotTable(useGenerationCanvasStore.getState().nodes.find((node) => node.id === id)?.meta)?.source)
      .toMatchObject({ status: 'failed', errorMessage: 'Unable to read video' })
    expect(await deconstructToShotTable(sourceId, originProject())).toBe(id)
    expect(useGenerationCanvasStore.getState().nodes.filter((node) => node.kind === 'shot_table')).toHaveLength(1)
  })

  it('报价变更只存旧版能读的错误码，别的入口不能跳过按钮，继续时带回看到的报价', async () => {
    const sourceId = source()
    const errorMessage = tagNomiError('price-changed', 'different wording')
    bridge.deconstruct.mockRejectedValueOnce(new Error(errorMessage)).mockResolvedValueOnce(evidence)
    const id = await deconstructToShotTable(sourceId, originProject())
    const table = () => readShotTable(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.meta)
    const meta = useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.meta
    const persisted = JSON.parse(JSON.stringify(meta))
    expect(persisted.shotTable.source).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining(errorMessage) })
    expect(persisted.shotTable.source).not.toHaveProperty('failureKind')
    expect(readShotTable(persisted)?.source.failureKind).toBeUndefined()
    await deconstructToShotTable(sourceId, originProject())
    expect(bridge.deconstruct).toHaveBeenCalledTimes(1)
    await deconstructToShotTable(sourceId, originProject(), undefined, 'visible-quote')
    expect(bridge.deconstruct).toHaveBeenLastCalledWith(expect.objectContaining({ resumeQuoteId: 'visible-quote' }))
    expect(table()?.source.status).toBe('ready')
    expect(table()?.source.failureKind).toBeUndefined()
  })
})


it('retries only the requested shot and preserves its measured evidence', async () => {
  const sourceId = source(true)
  const id = ensureDeconstructionShotTable(sourceId)!
  bridge.deconstruct.mockResolvedValue({ ...evidence, shots: [{ ...evidence.shots[0], visual: 'New reading', startSeconds: 1 }] })
  await retryShot(id, 'fact-1', originProject())
  expect(bridge.deconstruct).toHaveBeenCalledWith(expect.objectContaining({ shotIndexes: [1] }))
  const table = readShotTable(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.meta)
  expect(table?.rows?.[0].cells.visual).toBe('New reading')
  expect(table?.rows?.[0].startSeconds).toBe(0)
})

it('keeps runtime progress out of user undo steps', async () => {
  const sourceId = source()
  bridge.deconstruct.mockResolvedValue(evidence)
  const id = await deconstructToShotTable(sourceId, originProject())
  useGenerationCanvasStore.getState().undo()
  expect(useGenerationCanvasStore.getState().nodes.some(node => node.id === id)).toBe(false)
  expect(useGenerationCanvasStore.getState().nodes.some(node => node.id === sourceId)).toBe(true)
})

// 迟到的结果照旧不许写回；改变的只是**表停在哪一格**——T-ED-06 之前它停在非终态，
// 用户既看不到原因也点不动重试。现在它落 `interrupted`（中断，可找回）。
it('rejects an old completion when the same project canvas is restored', async () => {
  const sourceId = source()
  bridge.deconstruct.mockImplementation(async () => {
    const state = useGenerationCanvasStore.getState()
    state.restoreSnapshot({ nodes: state.nodes, edges: state.edges, groups: state.groups, selectedNodeIds: state.selectedNodeIds })
    return evidence
  })
  const id = await deconstructToShotTable(sourceId, originProject())
  expect(readShotTable(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.meta)?.source).toMatchObject({ status: 'interrupted' })
})


it('旧表重读传原时段，保留原对白、承接标记与其他镜', async () => {
  const first = { ...evidence.shots[0], index: 1, endSeconds: 4, durationSeconds: 4 }
  const second = { ...first, index: 2, startSeconds: 4, endSeconds: 6, durationSeconds: 2,
    dialogue: '原对白', carriedOver: true, visionFailed: true, visual: '' }
  const saved = { ...evidence, shots: [first, second], hasAudio: true, durationSeconds: 6, failedShotIndexes: [2] }
  bridge.deconstruct.mockResolvedValueOnce(saved)
  const id = (await deconstructToShotTable(source(), originProject()))!
  const rows = () => readShotTable(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.meta)?.rows
  const before = rows()?.[0]
  bridge.deconstruct.mockResolvedValueOnce({ ...saved, failedShotIndexes: [],
    shots: [{ ...second, visual: '再读成功', dialogue: '', carriedOver: false, visionFailed: false }] })
  await retryShot(id, 'fact-2', originProject())
  expect(bridge.deconstruct).toHaveBeenLastCalledWith(expect.objectContaining({
    nodeId: id, shotIndexes: [2], retryShotRange: { startSeconds: 4, endSeconds: 6 },
  }))
  expect(rows()?.[0]).toEqual(before)
  expect(rows()?.[1]).toMatchObject({ startSeconds: 4, endSeconds: 6, carriedOver: true,
    cells: { dialogue: '原对白', visual: '再读成功' } })
})

it('旧表没有对白格时，重读后仍可读取这张表', async () => {
  const id = ensureDeconstructionShotTable(source(true))!
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find(item => item.id === id)!
  const table = readShotTable(node.meta)!
  const row = { ...table.rows[0]!, visionFailed: true, cells: { visual: '' } }
  store.updateNode(id, { meta: { ...node.meta, shotTable: { ...table, rows: [row] } } })
  const savedCells = () => readShotTable(useGenerationCanvasStore.getState().nodes.find(item => item.id === id)?.meta)?.rows[0]?.cells
  expect(savedCells()).toEqual({ visual: '' })
  bridge.deconstruct.mockResolvedValueOnce({ ...evidence, retryShot: true })
  await retryShot(id, 'fact-1', originProject())
  expect(savedCells()).toMatchObject({ visual: 'Door opens', dialogue: '' })
})

it('makes one retry one undo step and preserves the table', async () => {
  const sourceId = source(true)
  const id = ensureDeconstructionShotTable(sourceId)!
  bridge.deconstruct.mockResolvedValue({ ...evidence, shots: [{ ...evidence.shots[0], visual: 'New reading' }] })
  await retryShot(id, 'fact-1', originProject())
  useGenerationCanvasStore.getState().undo()
  expect(readShotTable(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.meta)?.rows?.[0].cells.visual).toBe('Door opens')
  useGenerationCanvasStore.getState().undo()
  expect(useGenerationCanvasStore.getState().nodes.some(node => node.id === id)).toBe(false)
})

it('ignores a single-shot retry completed after restoring the same project', async () => {
  const sourceId = source(true)
  const id = ensureDeconstructionShotTable(sourceId)!
  bridge.deconstruct.mockImplementation(async () => {
    const state = useGenerationCanvasStore.getState()
    state.restoreSnapshot({ nodes: state.nodes, edges: state.edges, groups: state.groups, selectedNodeIds: state.selectedNodeIds })
    return { ...evidence, shots: [{ ...evidence.shots[0], visual: 'Obsolete reading' }] }
  })
  await retryShot(id, 'fact-1', originProject())
  expect(readShotTable(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.meta)?.rows?.[0].cells.visual).toBe('Door opens')
})


it('defers an async result until an unrelated proposal releases the canvas', async () => {
  const sourceId = source()
  const cancel = vi.fn()
  let release: (() => void) | undefined
  let started!: () => void
  const engineStarted = new Promise<void>(resolve => { started = resolve })
  bridge.deconstruct.mockImplementation(async () => {
    release = await ownPendingCanvasWrite('unrelated-proposal', cancel)
    started()
    return evidence
  })
  const operation = deconstructToShotTable(sourceId, originProject())
  await engineStarted
  await Promise.resolve()
  await Promise.resolve()
  expect(cancel).not.toHaveBeenCalled()
  release!()
  const id = await operation
  expect(readShotTable(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.meta)?.source).toMatchObject({ status: 'ready' })
})

// 同上：迟到的结果被挡住这件事不变，变的是表不再被永久焊在 `running`（T-ED-06）。
it('never writes a late engine result after the originating project was replaced, even A to B to A', async () => {
  const sourceId = source()
  const id = ensureDeconstructionShotTable(sourceId)!
  bridge.deconstruct.mockImplementation(async () => { project.controller.abort(); project.controller = new AbortController(); return evidence })
  await deconstructToShotTable(sourceId, originProject())
  expect(readShotTable(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.meta)?.source).toMatchObject({ status: 'interrupted' })
})

/** 起一次两镜的拆解，停在读画面那里：`say` = 主进程这时报的，`finish` = 整份读完了。 */
async function readingTwoShots() {
  const sourceId = source()
  const id = ensureDeconstructionShotTable(sourceId)!
  let finish!: (result: unknown) => void
  bridge.deconstruct.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  const done = deconstructToShotTable(sourceId, originProject())
  await vi.waitFor(() => expect(bridge.deconstruct).toHaveBeenCalledTimes(1))
  const { requestId, projectId } = bridge.deconstruct.mock.calls[0]![0] as { requestId: string; projectId: string }
  const listener = bridge.onDeconstructionProgress.mock.lastCall![0]
  const say = (reading: unknown): void => listener({ requestId, projectId, reading })
  // 切点是 ffmpeg 量的原始数，一串小数；进来就收到 0.1 秒一格，和拆完那张表一样。
  say({ cut: [{ index: 1, startSeconds: 0, endSeconds: 2.0020833 }, { index: 2, startSeconds: 2.0020833, endSeconds: 4 }] })
  return { id, done, say, finish }
}
const lost = { ...evidence.shots[0], index: 2, startSeconds: 2, endSeconds: 4, visual: '', visionFailed: true, failureReason: 'no answer' }
const rowsOf = (id: string) => readShotTable(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.meta)?.rows ?? []

it('读完一镜就看得见一镜，整份回来后以表为准，读着的那份收掉', async () => {
  const { id, done, say, finish } = await readingTwoShots()
  expect(deconstructionReading(id)).toEqual([{ index: 1, startSeconds: 0, endSeconds: 2 }, { index: 2, startSeconds: 2, endSeconds: 4 }])
  say({ shot: evidence.shots[0] })
  say({ lines: [{ index: 1, text: 'hello' }] })
  expect(deconstructionReading(id)).toMatchObject([{ index: 1, read: { visual: 'Door opens' }, words: 'hello' }, { index: 2, words: '' }])
  expect(rowsOf(id)).toEqual([])
  finish({ ...evidence, shots: [evidence.shots[0], lost], failedShotIndexes: [2] })
  await done
  expect(rowsOf(id).map((row) => Boolean(row.visionFailed))).toEqual([false, true])
  expect(deconstructionReading(id)).toBeUndefined()
})

it('还在拆就重读了没读出来的那一镜：读回来的那份跟着整份一起落进表', async () => {
  const { id, done, say, finish } = await readingTwoShots()
  say({ shot: lost })
  bridge.deconstruct.mockResolvedValueOnce({ ...evidence, retryShot: true, shots: [{ ...lost, visual: 'Read again', visionFailed: undefined }] })
  await retryShot(id, 'fact-2', originProject())
  expect(bridge.deconstruct).toHaveBeenLastCalledWith(expect.objectContaining({
    nodeId: id, shotIndexes: [2], retryShotRange: { startSeconds: 2, endSeconds: 4 },
  }))
  expect(deconstructionReading(id)?.[1]?.read?.visual).toBe('Read again')
  finish({ ...evidence, shots: [evidence.shots[0], { ...lost, dialogue: '原对白', carriedOver: true }], failedShotIndexes: [2] })
  await done
  expect(rowsOf(id).map((row) => [Boolean(row.visionFailed), row.cells.visual])).toEqual([[false, 'Door opens'], [false, 'Read again']])
  expect(rowsOf(id)[1]).toMatchObject({ carriedOver: true, cells: { dialogue: '原对白' } })
})

it('停了以后不再填', async () => {
  const { id, done, say, finish } = await readingTwoShots()
  cancelDeconstruction(id)
  finish(null)
  await done
  say({ shot: evidence.shots[0] })
  expect(deconstructionReading(id)).toBeUndefined()
  expect(rowsOf(id)).toEqual([])
})
