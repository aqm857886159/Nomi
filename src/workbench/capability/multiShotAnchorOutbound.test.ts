import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { materializeShots, type MaterializeShotInput } from './multiShotCanvasLanding'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { resetClientIdRegistry } from '../generationCanvas/agent/applyCanvasToolCall'
import { planCanvasGenerationScope } from '../generationCanvas/runner/generationScopeFacts'
import { runGenerationNodesByPlan } from '../generationCanvas/runner/generationRunWaves'
import type { ProjectBinding } from '../../../electron/shared/projectBinding'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { useSpendConfirmStore } from '../generationCanvas/spend/spendConfirm'
import { handOverPrecheck } from '../production/handOverPrecheck'
import type { TaskRequestDto, TaskResultDto } from '../api/taskApi'

// PR-0 验收 #5 / #25 / #26 / #33：Agent 草稿落画布后「锚 → 视频」有边，
//   ① 锚都出了图但还没定妆：视频一次都不发给供应商（0 次请求），锚照常交出去；
//   ② 定妆后再按：视频被交出去，且发出的请求（真执行器、真发动机，只把渲染层 ↔ 主进程那条边换成假的）带着锚产物的真实地址；i2v、t2v 各一份。
// 落地时节点还没选模型（模型 / 档案是节点挂载后由卡片自己补的），所以边是在「无模型」时连的；发送时的模式从边推出来。
const calls = vi.hoisted(() => ({ runTask: vi.fn(), fetchResult: vi.fn(), mint: vi.fn() }))
vi.mock('../library/localProjectStore', () => ({
  readLocalProjectAsync: async () => null,
  saveLocalProject: async (id: string, payload: unknown, name: string) => ({ id, name, version: 1 as const, payload }),
}))
vi.mock('../api/taskApi', async (original) => ({
  ...await original<typeof import('../api/taskApi')>(),
  canvasResendDecide: (input: Parameters<typeof import('../api/canvasResendDecideTestUtils').canvasResendDecideLikeMain>[0]) => import('../api/canvasResendDecideTestUtils').then((fake) => fake.canvasResendDecideLikeMain(input)),
  runWorkbenchTaskByVendor: (vendor: string, request: unknown, projectId: string) => calls.runTask(vendor, request, projectId),
  canvasOpenRuns: vi.fn(async () => []),
  mintSpendGrant: calls.mint,
  submitCanvasShotRun: (input: { projectId: string; runRecordId: string; vendor: string; request: { extras?: Record<string, unknown> } }) =>
    calls.runTask(input.vendor, { ...input.request, extras: { ...input.request.extras, runRecordId: input.runRecordId } }, input.projectId),
  pollCanvasShotRun: async () => { throw new Error('同步受理，不该轮询') },
  releaseCanvasShotRun: vi.fn(async () => undefined),
}))
vi.mock('../api/modelCatalogApi', async (original) => ({
  ...await original<typeof import('../api/modelCatalogApi')>(),
  listWorkbenchModelCatalogVendors: async () => { throw new Error('no catalog bridge in tests') },
}))
const OP = 'canvas-landing:anchor-outbound'
const state = () => useGenerationCanvasStore.getState()
const IMG_URL = (id: string) => `nomi-local://asset/project-a/${id}.png`
const IMG = (id: string) => ({ id: `r-${id}`, type: 'image' as const, url: IMG_URL(id), createdAt: 1 })
const anchor = (shotId: string, anchorKind: 'character' | 'scene' | 'prop', withResult: boolean): MaterializeShotInput => ({
  shotId, role: 'anchor', kind: 'image', anchorKind, prompt: shotId, candidate: { candidateId: `c-${shotId}`, revision: 1 },
  ...(withResult ? { results: [IMG(shotId)] } : {}),
})
const video = (shotId: string, anchorIds: string[]): MaterializeShotInput => ({
  shotId, role: 'shot', kind: 'video', prompt: '缓推', anchorIds, candidate: { candidateId: `c-${shotId}`, revision: 1 },
})
const ids = ['a-char', 'a-scene', 'a-prop']
const shotsOf = (withResult: boolean) => [anchor('a-char', 'character', withResult), anchor('a-scene', 'scene', withResult), anchor('a-prop', 'prop', withResult), video('s-1', ids)]
const nodeId = (landed: Awaited<ReturnType<typeof materializeShots>>, shotId: string) => landed.bindings.find((b) => b.shotId === shotId)!.nodeId
const patchMeta = (id: string, meta: Record<string, unknown>) =>
  state().updateNode(id, { meta: { ...(state().nodes.find((n) => n.id === id)!.meta ?? {}), ...meta } } as never)
const freeze = (id: string) => patchMeta(id, { frozen: { at: 1_700_000_000_000, by: 'user' } })
const plan = (selection: string[]) => planCanvasGenerationScope('group', selection, { nodes: state().nodes, edges: state().edges })
const sentRequests = () => calls.runTask.mock.calls.map((call) => call[1] as TaskRequestDto)
const videoRequests = () => sentRequests().filter((request) => request.kind.includes('video'))
const asset = (request: TaskRequestDto) => JSON.stringify(request)

let harness: ProjectSessionTestHarness
let projectTarget: ProjectBinding
beforeEach(async () => {
  calls.runTask.mockReset().mockImplementation(async (_vendor: string, request: TaskRequestDto): Promise<TaskResultDto> => ({
    id: `task-${calls.runTask.mock.calls.length}`, kind: request.kind, status: 'succeeded',
    assets: [{ type: request.kind.includes('video') ? 'video' : 'image', url: 'nomi-local://asset/project-a/out.bin' }], raw: {},
  }))
  calls.fetchResult.mockReset()
  calls.mint.mockReset().mockImplementation(async () => 'grant')
  vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockResolvedValue(true)
  harness = createProjectSessionTestHarness()
  projectTarget = await harness.open('project-a')
  resetClientIdRegistry()
  state().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
})
afterEach(() => { vi.restoreAllMocks(); harness.dispose() })

describe('未定妆：视频一次都不发（0 次供应商请求），锚照常交出去', () => {
  it('锚还没出图、都没定妆：一次「全部」里锚各发一笔，视频 0 笔、留在等待里', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(false) })
    const target = nodeId(landed, 's-1')
    for (const shotId of ids) patchMeta(nodeId(landed, shotId), { modelKey: 'img-model', modelVendor: 'acme', vendor: 'acme' })
    patchMeta(target, { modelKey: 'vid-model', modelVendor: 'acme', vendor: 'acme' })
    const everything = plan([...ids.map((shotId) => nodeId(landed, shotId)), target])
    expect(everything.blocked).toMatchObject([{ nodeId: target, reason: 'unfrozen-anchor' }])
    await runGenerationNodesByPlan(everything, { target: projectTarget })
    expect(sentRequests()).toHaveLength(3)
    expect(videoRequests()).toHaveLength(0)
    expect(state().nodes.find((n) => n.id === target)?.status ?? 'idle').toBe('idle')
  })

  it('锚出图了但没定妆：只选视频再按，仍是 0 笔；只冻结一部分同样 0 笔', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(true) })
    const target = nodeId(landed, 's-1')
    patchMeta(target, { modelKey: 'vid-model', modelVendor: 'acme', vendor: 'acme' })
    await runGenerationNodesByPlan(plan([target]), { target: projectTarget })
    freeze(nodeId(landed, 'a-char')); freeze(nodeId(landed, 'a-scene'))
    await runGenerationNodesByPlan(plan([target]), { target: projectTarget })
    expect(calls.runTask).toHaveBeenCalledTimes(0)
  })
})

describe('定妆后再按：视频被交出去，发出的请求带着锚产物的真实地址', () => {
  // 参考槽数是模型自己的限制：只有首帧槽的 i2v 模型发得出去的是第一张锚（角色），多参考模型三张都进。
  // t2v 档案：连了锚图之后发送侧按输入把模式推成 image_to_video（档案模式是发送时算的，不是落地时钉的），所以 t2v 节点也不会把锚丢掉。
  it.each([
    ['i2v（只有首帧槽）', { archetype: { id: 'hailuo-2.3', modeId: 'i2v' } }, ['a-char']],
    ['t2v 档案（连了锚图后按输入推成图生视频）', { archetype: { id: 'hailuo-2.3', modeId: 't2v' } }, ['a-char']],
    ['多参考模型（Seedance 全能参考）', { archetype: { id: 'dreamina-seedance-2', modeId: 'multimodal' } }, ids],
    ['未选档案的视频节点', {}, ids],
  ] as const)('%s', async (_label, extraMeta, expectedAnchors) => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(true) })
    const target = nodeId(landed, 's-1')
    patchMeta(target, { modelKey: 'vid-model', modelVendor: 'acme', vendor: 'acme', ...extraMeta })
    await runGenerationNodesByPlan(plan([target]), { target: projectTarget })
    expect(calls.runTask, '定妆前不发').toHaveBeenCalledTimes(0)

    for (const shotId of ids) freeze(nodeId(landed, shotId))
    await runGenerationNodesByPlan(plan([target]), { target: projectTarget })
    expect(videoRequests()).toHaveLength(1)
    const request = videoRequests()[0]!
    expect(request.kind).toBe('image_to_video')
    const sent = asset(request)
    for (const shotId of expectedAnchors) expect(sent, shotId).toContain(IMG_URL(shotId))
  })

  it('定妆前发出的请求里没有任何锚地址（锚的图不会在没过目时偷偷带出去）', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(false) })
    for (const shotId of ids) patchMeta(nodeId(landed, shotId), { modelKey: 'img-model', modelVendor: 'acme', vendor: 'acme' })
    await runGenerationNodesByPlan(plan(ids.map((shotId) => nodeId(landed, shotId))), { target: projectTarget })
    expect(videoRequests()).toHaveLength(0)
    expect(sentRequests().every((request) => request.kind.includes('image'))).toBe(true)
  })
})

describe('#9/#22/#25/#26 交给画布前的预检：三种锚都一样，被拦的视频不算「没发出去」之外的任何东西，定妆后可再交', () => {
  const codes = (nodeIds: string[]) => Object.fromEntries([...handOverPrecheck(nodeIds, { nodes: state().nodes, edges: state().edges })].map(([id, failure]) => [id, `${failure.kind}:${failure.code}`]))

  it.each([['a-char'], ['a-scene'], ['a-prop']])('只有 %s 没定妆（其余已定妆）：视频被拦 anchor_not_frozen；它定妆后放行', async (unfrozen) => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(true) })
    const target = nodeId(landed, 's-1')
    patchMeta(target, { modelKey: 'vid-model', modelVendor: 'acme', vendor: 'acme', archetype: { id: 'dreamina-seedance-2', modeId: 'multimodal' } })
    for (const shotId of ids.filter((id) => id !== unfrozen)) freeze(nodeId(landed, shotId))
    expect(codes([target])).toEqual({ [target]: 'parameter_rejected:anchor_not_frozen' })
    freeze(nodeId(landed, unfrozen))
    expect(codes([target])).toEqual({})
  })

  it('同批里锚本身不被拦（锚照常交出），只有引用它们的视频被拦', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(false) })
    const target = nodeId(landed, 's-1')
    for (const shotId of ids) patchMeta(nodeId(landed, shotId), { modelKey: 'img-model', modelVendor: 'acme', vendor: 'acme', archetype: { id: 'gpt-image-2', modeId: 't2i' } })
    patchMeta(target, { modelKey: 'vid-model', modelVendor: 'acme', vendor: 'acme', archetype: { id: 'dreamina-seedance-2', modeId: 'multimodal' } })
    const result = codes([...ids.map((shotId) => nodeId(landed, shotId)), target])
    for (const shotId of ids) expect(result[nodeId(landed, shotId)], shotId).toBeUndefined()
    expect(result[target]).toMatch(/^parameter_rejected:(anchor_not_frozen|upstream_not_ready)$/)
  })
})
