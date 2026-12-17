// 找回这一次能怎么停：和第一次发出去时同一条路，由找回自己在翻成「在跑」那一刻声明（model/taskCancelRoute）。
// 本机任务：主进程发的任务号还在，按它取消照样能停 → 取回途中有停止钮。
// 云端只能查询的任务：没有能停下上游的路（停了钱照花、上游照跑）→ 取回途中没有停止钮，和第一次一样。
// 两条一起写：只写第一条，「谁都给停的路」也能过；只写第二条，「谁都不给」也能过。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runGenerationNodesBatch } from './generationRunController'
import { useGenerationQueueStore } from './generationQueueStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { setCanvasEventSinkForTests } from '../events/canvasEventEmitter'
import { clearHistory } from '../events/canvasPatchHistory'
import { tagNomiError } from '../../../../electron/shared/nomiErrorCodes'
import { recoverNodeResult } from './recoverTaskActions'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { fetchWorkbenchTaskResultByVendor } from '../../api/taskApi'
import { taskCancelRoute } from '../model/taskCancelRoute'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import type { ProjectBinding } from '../../../../electron/shared/projectBinding'

vi.mock('../../api/taskApi', () => ({
  canvasOpenRuns: vi.fn(async () => []),
  mintSpendGrant: vi.fn(async () => 'grant-test'),
  fetchWorkbenchTaskResultByVendor: vi.fn(),
  // 令牌路交出去的旧记录（没有单镜 Run）：Run 那一侧回 null，走按任务号查。
  pollCanvasShotRun: vi.fn(async () => null),
  releaseCanvasShotRun: vi.fn(async () => undefined),
}))

const LOCAL_JOB = 'local-00000000-0000-4000-8000-0000000000c1'

let projectSession: ProjectSessionTestHarness
let projectTarget: ProjectBinding
beforeEach(async () => {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  clearHistory()
  setCanvasEventSinkForTests(() => {})
  vi.mocked(fetchWorkbenchTaskResultByVendor).mockReset()
  projectSession = createProjectSessionTestHarness()
  projectTarget = await projectSession.open('project-test')
})
afterEach(() => projectSession.dispose())

const nodeOf = (id: string) => useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === id)

/** 拿到任务号之后取回没成 → 卡落「可找回」，带着这次的任务号。 */
async function recoverableWith(taskId: string): Promise<string> {
  const id = useGenerationCanvasStore.getState().addNode({
    kind: 'image',
    prompt: '镜头 1',
    meta: { modelVendor: 'apimart', modelKey: 'MiniMax-H3' },
  }).id
  await runGenerationNodesBatch([id], { target: projectTarget,
    executor: async (node) => {
      useGenerationCanvasStore.getState().setNodeProgress(node.id, { taskId, heartbeat: { phase: 'still-generating' } })
      throw new Error(tagNomiError('retrieval-download', '取回卡在「下载结果」这一步：HTTP 403'))
    },
  }).catch(() => undefined)
  expect(nodeOf(id)?.status).toBe('recoverable')
  expect(nodeOf(id)?.runs?.[0]?.taskId).toBe(taskId)
  return id
}

/** 点「重新拉取」，查询悬着不回：在取回途中看这张卡能怎么停，看完让查询以失败收尾。 */
async function routeWhileRetrieving(id: string, taskId: string) {
  let answer!: (value: unknown) => void
  vi.mocked(fetchWorkbenchTaskResultByVendor).mockReturnValue(new Promise((resolve) => { answer = resolve }) as never)
  const recovering = withProjectAction((project) => recoverNodeResult(id, project))
  await vi.waitFor(() => expect(vi.mocked(fetchWorkbenchTaskResultByVendor)).toHaveBeenCalled())
  const node = nodeOf(id)
  const seen = { status: node?.status, route: taskCancelRoute(node) }
  answer({ result: { id: taskId, status: 'failed', kind: 'text_to_image', assets: [], raw: {} } })
  await recovering
  return seen
}

describe('找回这一次能怎么停', () => {
  it('本机任务：取回途中照样能按任务号停（和第一次发出去时同一条路）', async () => {
    const id = await recoverableWith(LOCAL_JOB)
    const seen = await routeWhileRetrieving(id, LOCAL_JOB)
    expect(seen.status).toBe('running')
    expect(seen.route).toEqual({ via: 'local-job', jobId: LOCAL_JOB })
  })

  it('云端只能查询的任务：取回途中没有停的路（停不下上游，不给停止钮）', async () => {
    const id = await recoverableWith('task-cloud-1')
    const seen = await routeWhileRetrieving(id, 'task-cloud-1')
    expect(seen.status).toBe('running')
    expect(seen.route).toBeNull()
  })
})
