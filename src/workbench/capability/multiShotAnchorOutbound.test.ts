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

// PR-0 / #277：Agent 草稿落画布后「锚 → 视频」有边：
//   ① 锚还没出图：同批里锚先跑第 1 波、视频后跑第 2 波；只选视频也会自动把未出图的锚补进第 1 波；
//   ② 锚已经出图（即使没点定妆）：批量 / 助手交接直接把视频交出去，发出的请求带着锚产物的真实地址（i2v / t2v / 多参考）。
// 落地时节点还没选模型（模型 / 档案是节点挂载后由卡片自己补的），所以边是在「无模型」时连的；发送时的模式从边推出来。
const calls = vi.hoisted(() => ({ runTask: vi.fn(), fetchResult: vi.fn() }))
vi.mock('../library/localProjectStore', () => ({
  readLocalProjectAsync: async () => null,
  saveLocalProject: async (id: string, payload: unknown, name: string) => ({ id, name, version: 1 as const, payload }),
}))
vi.mock('../api/taskApi', async (original) => ({
  ...await original<typeof import('../api/taskApi')>(),
  canvasResendDecide: (input: Parameters<typeof import('../api/canvasResendDecideTestUtils').canvasResendDecideLikeMain>[0]) => import('../api/canvasResendDecideTestUtils').then((fake) => fake.canvasResendDecideLikeMain(input)),
  runWorkbenchTaskByVendor: (vendor: string, request: unknown, projectId: string) => calls.runTask(vendor, request, projectId),
  canvasOpenRuns: vi.fn(async () => []),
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
  vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockResolvedValue(true)
  harness = createProjectSessionTestHarness()
  projectTarget = await harness.open('project-a')
  resetClientIdRegistry()
  state().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
})
afterEach(() => { vi.restoreAllMocks(); harness.dispose() })

describe('#277 未出图按波次先出锚；有图未定妆直接放行', () => {
  it('锚还没出图：一次「全部」里锚第 1 波先出、视频第 2 波随后发出，不卡在定妆', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(false) })
    const target = nodeId(landed, 's-1')
    for (const shotId of ids) patchMeta(nodeId(landed, shotId), { modelKey: 'img-model', modelVendor: 'acme', vendor: 'acme' })
    patchMeta(target, { modelKey: 'vid-model', modelVendor: 'acme', vendor: 'acme' })
    const everything = plan([...ids.map((shotId) => nodeId(landed, shotId)), target])
    expect(everything.blocked).toEqual([])
    expect(everything.waves).toHaveLength(2)
    expect(everything.waves[1]).toEqual([target])
    await runGenerationNodesByPlan(everything, { target: projectTarget })
    expect(sentRequests()).toHaveLength(4)
    expect(videoRequests()).toHaveLength(1)
  })

  it('锚出图了但没定妆：只选视频再按，直接发出（不再要求先点定妆）', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(true) })
    const target = nodeId(landed, 's-1')
    patchMeta(target, { modelKey: 'vid-model', modelVendor: 'acme', vendor: 'acme' })
    const p = plan([target])
    expect(p.blocked).toEqual([])
    expect(p.waves).toEqual([[target]])
    await runGenerationNodesByPlan(p, { target: projectTarget })
    expect(videoRequests()).toHaveLength(1)
  })
})

describe('有图直接发（含老项目已定妆标记）：视频被交出去，发出的请求带着锚产物的真实地址', () => {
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
    expect(videoRequests()).toHaveLength(1)
    const request = videoRequests()[0]!
    expect(request.kind).toBe('image_to_video')
    const sent = asset(request)
    for (const shotId of expectedAnchors) expect(sent, shotId).toContain(IMG_URL(shotId))
  })

  it('老项目已定妆标记照常可读、同样正常发出', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(true) })
    const target = nodeId(landed, 's-1')
    patchMeta(target, { modelKey: 'vid-model', modelVendor: 'acme', vendor: 'acme' })
    for (const shotId of ids) freeze(nodeId(landed, shotId))
    await runGenerationNodesByPlan(plan([target]), { target: projectTarget })
    expect(videoRequests()).toHaveLength(1)
  })
})

describe('#277 交给画布前的预检：有图未定妆直接放行；没图未入批仍拦 upstream_not_ready', () => {
  const codes = (nodeIds: string[]) => Object.fromEntries([...handOverPrecheck(nodeIds, { nodes: state().nodes, edges: state().edges })].map(([id, failure]) => [id, `${failure.kind}:${failure.code}`]))

  it.each([['a-char'], ['a-scene'], ['a-prop']])('只有 %s 没定妆（已有图，其余已定妆）：视频直接放行', async (unfrozen) => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(true) })
    const target = nodeId(landed, 's-1')
    patchMeta(target, { modelKey: 'vid-model', modelVendor: 'acme', vendor: 'acme', archetype: { id: 'dreamina-seedance-2', modeId: 'multimodal' } })
    for (const shotId of ids.filter((id) => id !== unfrozen)) freeze(nodeId(landed, shotId))
    expect(codes([target])).toEqual({})
  })

  it('锚没图且不在这一批：视频仍被拦 upstream_not_ready；同批带上锚则都不拦', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(false) })
    const target = nodeId(landed, 's-1')
    for (const shotId of ids) patchMeta(nodeId(landed, shotId), { modelKey: 'img-model', modelVendor: 'acme', vendor: 'acme', archetype: { id: 'gpt-image-2', modeId: 't2i' } })
    patchMeta(target, { modelKey: 'vid-model', modelVendor: 'acme', vendor: 'acme', archetype: { id: 'dreamina-seedance-2', modeId: 'multimodal' } })
    expect(codes([target])).toEqual({ [target]: 'parameter_rejected:upstream_not_ready' })
    expect(codes([...ids.map((shotId) => nodeId(landed, shotId)), target])).toEqual({})
  })
})
