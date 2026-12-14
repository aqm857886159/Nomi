// 付费找回 PR0（2026-12-07）：钱花了、任务号还在的一镜，「去重新取回」之后关掉 Nomi 再打开——
// 只要它的记录还是可找回，卡片就显示「正在拉取」并自动续查，出片落地；只查不交（不铸付费令牌）。
// 修前：「去重新取回」只改显示、记录还是失败，重开后续查按号一写，卡片按记录重算回旧红卡，整段取回期间都是红的。
// 判据要能失败：什么都不做（修前）→ 续查期间是红卡，红；一律红卡 / 一律不查 → 看不到「正在拉取」或落不了地，红。
// 走的是生产那几段：存盘投影 readCurrentWorkbenchProjectPayload → 清空 → 加载入口 restoreWorkbenchProjectPayload（含装载收口）→ 开项自动续查。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { setCanvasEventSinkForTests } from '../events/canvasEventEmitter'
import { clearHistory } from '../events/canvasPatchHistory'
import { dismissRecoverableNode, reopenRecoverableNode, resumeRecoverableProjectTasks } from './recoverTaskActions'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { mintSpendGrant, pollCanvasShotRun } from '../../api/taskApi'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import { readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload } from '../../project/workbenchProjectSession'
import type { WorkbenchProjectPayload } from '../../project/projectRecordSchema'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

vi.mock('../../api/taskApi', () => ({
  canvasOpenRuns: vi.fn(async () => []),
  mintSpendGrant: vi.fn(async () => 'grant-test'),
  fetchWorkbenchTaskResultByVendor: vi.fn(),
  pollCanvasShotRun: vi.fn(async () => null),
  releaseCanvasShotRun: vi.fn(async () => undefined),
}))

const PROJECT_ID = 'project-a'
/** 0.24.0 及更早存在节点上的旧话：老项目里这一镜就是这张错误卡。 */
const OLD_STORED_SENTENCE = '生成结果未能安全落入项目，请查看任务并处理'
const RUNNING = { id: 'task-1', kind: 'text_to_image', status: 'running', assets: [], raw: {} }
const SUCCEEDED = { id: 'task-1', kind: 'text_to_image', status: 'succeeded', assets: [{ type: 'image', url: 'nomi-local://asset/project-a/landed.png' }], raw: {} }

let session: ProjectSessionTestHarness
beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.mocked(pollCanvasShotRun).mockReset()
  vi.mocked(mintSpendGrant).mockClear()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
  clearHistory()
  setCanvasEventSinkForTests(() => {})
  session = createProjectSessionTestHarness()
  await session.open(PROJECT_ID)
})
afterEach(() => { setCanvasEventSinkForTests(null); session.dispose() })

const nodeOf = (id: string): GenerationCanvasNode => useGenerationCanvasStore.getState().nodes.find((node) => node.id === id)!

/** 提交过、取回失败停成可找回（这一镜的钱花了，任务号在记录上），再被老项目写成旧错误卡。 */
function paidShotOnOldErrorCard(): string {
  const store = useGenerationCanvasStore.getState()
  const id = store.addNode({ kind: 'image', prompt: 'A small blue marble', meta: { modelVendor: 'apimart', modelKey: 'gpt-image-2' } }).id
  store.appendNodeRun(id, { id: 'run-1', projectId: PROJECT_ID, status: 'running', startedAt: 1, updatedAt: 1, taskId: 'task-1' })
  store.applyRunOutcome(id, { kind: 'status', runId: 'run-1', status: 'recoverable', error: 'NOMI_ERR::retrieval-query:: fetch failed' })
  store.setNodeStatus(id, 'error', OLD_STORED_SENTENCE)
  return id
}

/** 关掉 Nomi 再打开：存盘那一份经加载入口装回（装载收口在里面）。 */
function reopenApp(edit?: (payload: WorkbenchProjectPayload) => void): void {
  const payload = structuredClone(readCurrentWorkbenchProjectPayload())
  edit?.(payload)
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
  restoreWorkbenchProjectPayload(payload, PROJECT_ID)
}

/** 上游先回「还在跑」，放行后回「成了」：卡在「还在跑」那一刻看卡片长什么样。 */
function upstreamStillRunning(): { release: () => void; calls: () => number } {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  let calls = 0
  vi.mocked(pollCanvasShotRun).mockImplementation(async () => {
    calls += 1
    if (calls === 1) return RUNNING as never
    await gate
    return SUCCEEDED as never
  })
  return { release, calls: () => calls }
}

describe('「去重新取回」之后重开 Nomi：记录还是可找回，卡片显示正在拉取，不点也落地', () => {
  it('老错误卡 → 去重新取回 → 重开：续查期间是「正在拉取」，不是旧红卡；出片落地，只查不交', async () => {
    const id = paidShotOnOldErrorCard()
    expect(reopenRecoverableNode(id)).toBe(true)
    // 翻的是记录：显示从记录算。
    expect(nodeOf(id).runs?.[0]).toMatchObject({ id: 'run-1', status: 'recoverable', taskId: 'task-1' })
    expect(nodeOf(id).status).toBe('recoverable')

    reopenApp()
    expect(nodeOf(id)).toMatchObject({ status: 'recoverable', runs: [expect.objectContaining({ status: 'recoverable' })] })
    const upstream = upstreamStillRunning()
    const resumed = withProjectAction((project) => resumeRecoverableProjectTasks(project, { pollIntervalMs: 5 }))
    await vi.waitFor(() => expect(upstream.calls()).toBe(2))
    expect(nodeOf(id).status).toBe('running')
    expect(nodeOf(id).error).toBeUndefined()
    upstream.release()
    await resumed
    expect(nodeOf(id)).toMatchObject({ status: 'success', result: expect.objectContaining({ url: SUCCEEDED.assets[0]!.url }) })
    expect(nodeOf(id).runs?.[0]).toMatchObject({ id: 'run-1', status: 'success' })
    expect(vi.mocked(pollCanvasShotRun)).toHaveBeenCalledWith(expect.objectContaining({ projectId: PROJECT_ID, runRecordId: 'run-1', transient: true }))
    expect(vi.mocked(mintSpendGrant)).not.toHaveBeenCalled()
  })

  it('重开后查询报错：回到可找回面板（重新取回按钮还在），不是红卡', async () => {
    const id = paidShotOnOldErrorCard()
    reopenRecoverableNode(id)
    reopenApp()
    vi.mocked(pollCanvasShotRun).mockRejectedValue(new Error('fetch failed'))
    await withProjectAction((project) => resumeRecoverableProjectTasks(project, { pollIntervalMs: 5 }))
    expect(nodeOf(id).status).toBe('recoverable')
    expect(nodeOf(id).runs?.[0]?.status).toBe('recoverable')
  })

  it('标记失败的那一镜：重开后不自动去查，也不会被翻回可找回', async () => {
    const id = paidShotOnOldErrorCard()
    reopenRecoverableNode(id)
    dismissRecoverableNode(id)
    expect(nodeOf(id)).toMatchObject({ status: 'error', runs: [expect.objectContaining({ status: 'error' })] })
    reopenApp()
    await withProjectAction((project) => resumeRecoverableProjectTasks(project, { pollIntervalMs: 5 }))
    expect(vi.mocked(pollCanvasShotRun)).not.toHaveBeenCalled()
    expect(nodeOf(id)).toMatchObject({ status: 'error', error: i18n.t('generationCommon.recoverable.markedFailed') })
  })

  it('老存盘（旧版「去重新取回」只改了显示、记录还是失败）：装载时按那一下翻回可找回，续查期间同样是「正在拉取」', async () => {
    const id = paidShotOnOldErrorCard()
    // 旧版写下的就是这个形状：显示是可找回，记录（和它的原话）还是失败。
    reopenApp((payload) => {
      const stored = payload.generationCanvas?.nodes.find((node) => node.id === id) as { status?: string } | undefined
      stored!.status = 'recoverable'
    })
    expect(nodeOf(id)).toMatchObject({ status: 'recoverable', error: OLD_STORED_SENTENCE, runs: [expect.objectContaining({ status: 'recoverable', taskId: 'task-1' })] })
    const upstream = upstreamStillRunning()
    const resumed = withProjectAction((project) => resumeRecoverableProjectTasks(project, { pollIntervalMs: 5 }))
    await vi.waitFor(() => expect(upstream.calls()).toBe(2))
    expect(nodeOf(id).status).toBe('running')
    upstream.release()
    await resumed
    expect(nodeOf(id).status).toBe('success')
  })

  it('错误卡上没有任务号（同步供应商）：回不去，返回 false，记录一个字不改', () => {
    const store = useGenerationCanvasStore.getState()
    const id = store.addNode({ kind: 'image', prompt: 'x', meta: { modelVendor: 'apimart', modelKey: 'gpt-image-2' } }).id
    store.appendNodeRun(id, { id: 'run-sync', status: 'running', startedAt: 1, updatedAt: 1 })
    store.setNodeStatus(id, 'error', 'NOMI_ERR::retrieval-download:: Fetch failed: HTTP 403')
    const before = structuredClone(nodeOf(id).runs)
    expect(reopenRecoverableNode(id)).toBe(false)
    expect(nodeOf(id).runs).toEqual(before)
    expect(nodeOf(id).status).toBe('error')
  })
})

describe('显示从记录算：有运行记录的节点，写不出一份和记录对不上的显示', () => {
  it('记录都结束了：不带号的「可找回」写不出来，显示照记录重算（可找回只能由记录翻出来）', () => {
    const id = paidShotOnOldErrorCard()
    const store = useGenerationCanvasStore.getState()
    store.setNodeStatus(id, 'recoverable', OLD_STORED_SENTENCE)
    expect(nodeOf(id)).toMatchObject({ status: 'error', error: OLD_STORED_SENTENCE, runs: [expect.objectContaining({ status: 'error' })] })
    store.applyRunOutcome(id, { kind: 'status', status: 'recoverable', error: 'NOMI_ERR::retrieval-query:: fetch failed' })
    expect(nodeOf(id).status).toBe('error')
  })

  it('别的不带号显示照旧（批量里上游失败标红、等待中放回空闲），不被记录吞掉', () => {
    const id = paidShotOnOldErrorCard()
    const store = useGenerationCanvasStore.getState()
    store.setNodeStatus(id, 'idle')
    expect(nodeOf(id).status).toBe('idle')
    store.setNodeStatus(id, 'error', 'upstream failed in this batch')
    expect(nodeOf(id)).toMatchObject({ status: 'error', error: 'upstream failed in this batch' })
  })

  it('还没结束的记录：不带号的写照旧落在它上面（标记失败、本机取消都走这条）', () => {
    const store = useGenerationCanvasStore.getState()
    const id = store.addNode({ kind: 'image', prompt: 'x', meta: { modelVendor: 'apimart', modelKey: 'gpt-image-2' } }).id
    store.appendNodeRun(id, { id: 'run-live', status: 'running', startedAt: 1, updatedAt: 1, taskId: 'task-live' })
    store.setNodeStatus(id, 'error', 'boom')
    expect(nodeOf(id)).toMatchObject({ status: 'error', error: 'boom', runs: [expect.objectContaining({ status: 'error', error: 'boom' })] })
  })

  it('没有运行记录的节点（老节点、本机节点）：显示就是它唯一的账，照给的写', () => {
    const store = useGenerationCanvasStore.getState()
    const id = store.addNode({ kind: 'image', prompt: 'x' }).id
    store.setNodeStatus(id, 'running')
    expect(nodeOf(id).status).toBe('running')
    store.setNodeStatus(id, 'error', 'local failure')
    expect(nodeOf(id)).toMatchObject({ status: 'error', error: 'local failure' })
  })
})
