import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { materializeShots, type MaterializeShotInput } from './multiShotCanvasLanding'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { resetClientIdRegistry } from '../generationCanvas/agent/applyCanvasToolCall'
import { planCanvasGenerationScope } from '../generationCanvas/runner/generationScopeFacts'
import { runGenerationNodesByPlan } from '../generationCanvas/runner/generationRunWaves'
import type { ProjectBinding } from '../../../electron/shared/projectBinding'
import { resolveGenerationReferences } from '../generationCanvas/runner/generationReferenceResolver'

// PR-0 验收 #5 / #25 / #26 / #33：Agent 草稿落画布后「锚 → 视频」有边，
//   ① 锚都出了图但还没定妆：视频一次都不发给供应商（0 次请求），锚照常交出去；
//   ② 定妆后再按：视频被交出去，且发出的请求带着锚产物的真实地址（i2v、t2v 两种视频节点各一份）。
// 门与发动机都是现成的（冻结门 generationShotScope、画布按边分波），本文件只钉「边在了，两头就对」。
vi.mock('../api/taskApi', () => ({
  canvasOpenRuns: vi.fn(async () => []),
  mintSpendGrant: vi.fn(async () => 'grant-test'),
}))
const OP = 'canvas-landing:anchor-outbound'
const state = () => useGenerationCanvasStore.getState()
const IMG = (id: string) => ({ id: `r-${id}`, type: 'image' as const, url: `nomi-local://asset/p/${id}.png`, createdAt: 1 })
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
const freeze = (nodeIdToFreeze: string) => {
  const node = state().nodes.find((n) => n.id === nodeIdToFreeze)!
  state().updateNode(nodeIdToFreeze, { meta: { ...(node.meta ?? {}), frozen: { at: 1_700_000_000_000, by: 'user' } } } as never)
}
const fakeResult = [{ id: 'out', type: 'video' as const, url: 'nomi-local://asset/p/out.mp4', createdAt: 2 }]

let harness: ProjectSessionTestHarness
let projectTarget: ProjectBinding
beforeEach(async () => {
  harness = createProjectSessionTestHarness()
  projectTarget = await harness.open('project-a')
  resetClientIdRegistry()
  state().restoreSnapshot({ nodes: [], edges: [], groups: [] })
})
afterEach(() => { vi.restoreAllMocks(); harness.dispose() })

describe('未定妆：视频一次都不发（0 次供应商请求），定妆后能再交', () => {
  it('锚出图后未冻结：视频被冻结门拦在等待里、executor 0 次；冻结三张锚卡后同一批再按，视频被交出去', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(true) })
    const target = nodeId(landed, 's-1')
    const executor = vi.fn(async (_node: unknown) => fakeResult as never)

    const blocked = planCanvasGenerationScope('group', [target], { nodes: state().nodes, edges: state().edges })
    expect(blocked.waves).toEqual([])
    expect(blocked.blocked).toMatchObject([{ nodeId: target, reason: 'unfrozen-anchor' }])
    await runGenerationNodesByPlan(blocked, { target: projectTarget, executor })
    expect(executor).toHaveBeenCalledTimes(0)
    expect(state().nodes.find((n) => n.id === target)?.status ?? 'idle').toBe('idle')

    for (const shotId of ids) freeze(nodeId(landed, shotId))
    const ready = planCanvasGenerationScope('group', [target], { nodes: state().nodes, edges: state().edges })
    expect(ready.blocked).toEqual([])
    expect(ready.waves).toEqual([[target]])
    await runGenerationNodesByPlan(ready, { target: projectTarget, executor })
    expect(executor).toHaveBeenCalledTimes(1)
  })

  it('只冻结一部分：仍拦（道具卡没冻结也算）', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(true) })
    const target = nodeId(landed, 's-1')
    freeze(nodeId(landed, 'a-char')); freeze(nodeId(landed, 'a-scene'))
    const plan = planCanvasGenerationScope('group', [target], { nodes: state().nodes, edges: state().edges })
    expect(plan.blocked).toMatchObject([{ nodeId: target, reason: 'unfrozen-anchor' }])
  })
})

describe('定妆后：发给供应商的请求带着锚产物的真实地址', () => {
  it.each([
    ['i2v', { archetype: { id: 'hailuo-2.3', modeId: 'i2v' } }],
    ['t2v', { archetype: { id: 'hailuo-2.3', modeId: 't2v' } }],
    ['未选模型的视频节点', undefined],
  ] as const)('%s：三张锚的图都进了参考', async (_label, extraMeta) => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: shotsOf(true) })
    const target = nodeId(landed, 's-1')
    if (extraMeta) state().updateNode(target, { meta: { ...(state().nodes.find((n) => n.id === target)!.meta ?? {}), ...extraMeta } } as never)
    for (const shotId of ids) freeze(nodeId(landed, shotId))
    const refs = resolveGenerationReferences(state().nodes.find((n) => n.id === target)!, { nodes: state().nodes, edges: state().edges })
    const sent = [...refs.referenceImages, ...(refs.firstFrameUrl ? [refs.firstFrameUrl] : [])]
    for (const shotId of ids) expect(sent, shotId).toContain(`nomi-local://asset/p/${shotId}.png`)
  })
})
