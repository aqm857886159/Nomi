// `production.hand-over-shots` 渲染层那一半：主进程只等「哪几镜没开出同意、为什么」，不等生成。
// 这里钉住每一种「不开同意」的原因都写进回话（码一路送到卡上），开了同意的那几镜走画布批量那一条派发
// （带 production 链接、claimAdmittedByHost），派发里本镜挂在提交前的同意当场收回。
// 边界都换成替身：项目身份、同意 IPC、素材托管解析、批量派发；画布 store 与预检用真的。
import { beforeEach, describe, expect, it, vi } from 'vitest'

const world = vi.hoisted(() => ({
  projectId: 'p1',
  current: true,
  hosting: { allowed: [] as unknown[], needsConfirmation: false, remember: false } as null | { allowed: unknown[]; needsConfirmation: boolean; remember: boolean },
  consentError: null as Error | null,
  consents: [] as Array<{ projectId: string; shots: Array<Record<string, unknown>> }>,
  withdrawals: [] as Array<{ projectId: string; runRecordIds: string[]; by: string }>,
  dispatches: [] as Array<{ waves: string[][]; options: Record<string, unknown> }>,
}))

vi.mock('../generationCanvas/runner/approvedCanvasRequest', async importOriginal => ({
  ...await importOriginal<typeof import('../generationCanvas/runner/approvedCanvasRequest')>(),
  ...(await import('../generationCanvas/runner/approvedCanvasRequestTestUtils')).approvalsForTest,
}))
vi.mock('../project/projectCanvasReadSurface', () => ({
  withProjectAction: (run: (project: unknown) => unknown) => run({
    binding: { projectId: world.projectId, immutableProjectUuid: 'u1', projectGeneration: 1 },
    assertCurrent: () => { if (!world.current) throw new Error('stale') },
  }),
  isProjectExecutionContextCurrent: () => world.current,
}))

vi.mock('../api/taskApi', () => ({
  consentCanvasShots: async (input: { projectId: string; shots: Array<Record<string, unknown>> }) => {
    if (world.consentError) throw world.consentError
    world.consents.push(input)
  },
  withdrawCanvasShots: (input: { projectId: string; runRecordIds: string[]; by: string }) => { world.withdrawals.push(input) },
}))

vi.mock('../generationCanvas/components/batchPlanPreview', () => ({
}))

vi.mock('../generationCanvas/runner/generationRunWaves', () => ({
  runGenerationNodesByPlan: async (plan: { waves: string[][] }, options: Record<string, unknown>) => {
    world.dispatches.push({ waves: plan.waves, options })
    return { totalCount: 0, successes: [], failures: [] }
  },
}))

import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { captureApprovedGenerationInputs } from '../generationCanvas/runner/runProjectDelivery'
import type { CanvasConsents } from '../generationCanvas/runner/approvedCanvasRequest'
import { handOverShotsOp } from './productionHandOverShotsOp'
import { stamp } from '../../../electron/shared/agentCapabilities/seenWrite'
import { canvasOfferTarget } from './landedShotIntent'

function shot(id: string, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  return {
    id, kind: 'video', title: id, position: { x: 0, y: 0 }, prompt: '纸船顺着水沟漂走',
    meta: { modelVendor: 'apimart', modelKey: 'doubao-seedance-2.0', archetype: { id: 'seedance-2-apimart', modeId: 't2v' } },
    ...extra,
  } as GenerationCanvasNode
}

const request = (shots: Array<[string, string]>, ) => ({
  projectId: 'p1', runId: 'run-1', shots: shots.map(([shotId, nodeId]) => ({ shotId, nodeId })),
})

beforeEach(() => {
  world.projectId = 'p1'
  world.current = true
  world.hosting = { allowed: [], needsConfirmation: false, remember: false }
  world.consentError = null
  world.consents.length = 0
  world.withdrawals.length = 0
  world.dispatches.length = 0
  useGenerationCanvasStore.setState({ nodes: [shot('n1'), shot('n2'), shot('n3', { prompt: '' })], edges: [] })
})

describe('handOverShotsOp', () => {
  it('keeps the original quote bound to its shot, prompt and result version until consent', async () => {
    const original = shot('n1')
    const node = { ...original, meta: { ...original.meta, productionRunId: 'run-1', productionShotId: 's1', productionCandidateRevision: 2 },
      result: { id: 'r1', type: 'video' as const, url: 'nomi-local://r1.mp4', createdAt: 1, versionNo: 1 } }
    const canvasStamp = stamp(canvasOfferTarget([node], 'run-1', 's1'))
    expect(canvasStamp).toBeTruthy()
    const input = { ...request([]), shots: [{ shotId: 's1', nodeId: 'n1', canvasStamp }] }
    for (const changed of [
      { ...node, result: { ...node.result, id: 'r2', versionNo: 2 } },
      { ...node, prompt: 'changed before consent' },
      { ...node, meta: { ...node.meta, productionCandidateRevision: 3 } },
      { ...node, meta: { ...node.meta, productionRunId: 'another-plan' } },
    ]) {
      useGenerationCanvasStore.setState({ nodes: [changed] })
      expect((await handOverShotsOp(input)).skipped).toEqual([
        { shotId: 's1', failure: { kind: 'not_sent', code: 'generation_requote_required' } },
      ])
    }
    expect(world.consents).toHaveLength(0)
    expect(world.dispatches).toHaveLength(0)
    useGenerationCanvasStore.setState({ nodes: [node] })
    expect((await handOverShotsOp(input)).skipped).toEqual([])
    expect(world.consents).toHaveLength(1)
  })

  it.each(['reference', 'resolution'] as const)('a %s change after the card click cannot consume that gesture at hand-over', async field => {
    const base = shot('n1')
    const shown = { ...base, meta: { ...base.meta, productionRunId: 'run-1', productionShotId: 's1',
      productionCandidateRevision: 2, resolution: '480p' } }
    const canvasStamp = stamp(canvasOfferTarget([shown], 'run-1', 's1'))
    useGenerationCanvasStore.setState({ nodes: [shown] })
    const click = captureApprovedGenerationInputs(['n1'])
    const inputStamp = click.inputStamp('n1')
    const input = { ...request([]), shots: [{ shotId: 's1', nodeId: 'n1', canvasStamp, inputStamp }] }
    const changed = field === 'reference'
      ? { ...shown, references: ['https://fixture.invalid/reference.png'] }
      : { ...shown, meta: { ...shown.meta, resolution: '720p' } }
    expect(stamp(canvasOfferTarget([changed], 'run-1', 's1'))).toBe(canvasStamp)
    useGenerationCanvasStore.setState({ nodes: [changed] })
    expect(click.inspect(useGenerationCanvasStore.getState(), 'n1')).toBe('content')
    expect((await handOverShotsOp(input)).skipped).toEqual([
      { shotId: 's1', failure: { kind: 'not_sent', code: 'generation_quote_changed' } },
    ])
    expect(world.consents).toHaveLength(0)
    expect(world.dispatches).toHaveLength(0)
    const current = captureApprovedGenerationInputs(['n1']).inputStamp('n1')
    expect(current).not.toBe(inputStamp)
    expect((await handOverShotsOp({ ...input, shots: [{ ...input.shots[0], inputStamp: current }] })).skipped).toEqual([])
    expect(world.consents).toHaveLength(1)
    expect(world.dispatches).toHaveLength(1)
  })

  it('上游旧图仍在，但重拍被撤下时，不能拿旧图替代已确认要等的新图', async () => {
    const model = { modelVendor: 'apimart', modelKey: 'seedream-5-5', resolution: '2K',
      productionRunId: 'run-1', productionCandidateRevision: 2 }
    const upstream = shot('n1', {
      kind: 'image', status: 'success',
      meta: { ...model, productionShotId: 's1', archetype: { id: model.modelKey, modeId: 't2i' } },
      result: { id: 'r1', type: 'image', url: 'https://fixture.invalid/old.png', createdAt: 1 },
    })
    const downstream = shot('n2', {
      kind: 'image', status: 'idle',
      meta: { ...model, productionShotId: 's2', archetype: { id: model.modelKey, modeId: 'edit' } },
    })
    const nodes = [upstream, downstream]
    useGenerationCanvasStore.setState({ nodes, edges: [{ id: 'ref', source: 'n1', target: 'n2', mode: 'reference' }] })
    const click = captureApprovedGenerationInputs(['n1', 'n2'])
    const shots = request([['s1', 'n1'], ['s2', 'n2']]).shots.map(target => ({
      ...target,
      canvasStamp: stamp(canvasOfferTarget(nodes, 'run-1', target.shotId)),
      inputStamp: click.inputStamp(target.nodeId),
    }))
    // 等主进程交回画布时，上游改了提示词，旧结果没有变。下游自己没有任何编辑。
    useGenerationCanvasStore.setState({ nodes: [{ ...upstream, prompt: '重新画一只船' }, downstream] })
    expect((await handOverShotsOp({ ...request([]), shots })).skipped).toEqual([
      { shotId: 's1', failure: { kind: 'not_sent', code: 'generation_requote_required' } },
      { shotId: 's2', failure: { kind: 'not_sent', code: 'generation_quote_changed' } },
    ])
    expect(world.consents).toHaveLength(0)
    expect(world.dispatches).toHaveLength(0)
    // 单独展示下游、用户重新确认已有参考图后，仍可正常发这一镜。
    const inputStamp = captureApprovedGenerationInputs(['n2']).inputStamp('n2')
    expect((await handOverShotsOp({ ...request([]), shots: [{ ...shots[1]!, inputStamp }] })).skipped).toEqual([])
    expect(world.consents).toHaveLength(1)
    expect(world.dispatches.map(item => item.waves)).toEqual([[['n2']]])
  })

  it('入参坏了才抛（capability_input_invalid）；预期之中的失败都写进回话', async () => {
    await expect(handOverShotsOp({ projectId: 'p1', runId: 'run-1', shots: [] })).rejects.toMatchObject({ code: 'capability_input_invalid' })
  })

  it('开同意：每一镜带 production 链接；本机判得出发不出去的不开，回原因', async () => {
    const reply = await handOverShotsOp(request([['s1', 'n1'], ['s2', 'n2'], ['s3', 'n3']]))
    expect(reply.skipped).toEqual([{ shotId: 's3', failure: { kind: 'parameter_rejected', code: 'prompt_required' } }])
    expect(world.consents).toHaveLength(1)
    expect(world.consents[0]!.shots.map((consent) => [consent.nodeId, consent.production])).toEqual([
      ['n1', { runId: 'run-1', shotId: 's1' }],
      ['n2', { runId: 'run-1', shotId: 's2' }],
    ])
    expect(world.consents[0]!.shots.every((consent) => Boolean(consent.approved) && typeof consent.runRecordId === 'string')).toBe(true)
  })

  it('派发走画布批量那一条：依赖波次 + claimAdmittedByHost + 同一份同意的 Run 号', async () => {
    await handOverShotsOp(request([['s1', 'n1'], ['s2', 'n2']]))
    await Promise.resolve()
    expect(world.dispatches).toHaveLength(1)
    const { waves, options } = world.dispatches[0]!
    expect(waves).toEqual([['n1', 'n2']])
    expect(options.claimAdmittedByHost).toBe(true)
    expect(options.keepsCut, '助手重拍的先给他看，不自己顶掉片子里那条').toBe(true)
    const consents = options.canvasConsents as CanvasConsents
    expect([...consents.keys()]).toEqual(['n1', 'n2'])
    expect([...consents.values()].map((consent) => consent.runRecordId)).toEqual(world.consents[0]!.shots.map((consent) => consent.runRecordId))
  })

  it('派发里本镜挂在提交前：这一镜的同意当场收回（by stopped，主进程按没发出去落定）；成功的不动', async () => {
    await handOverShotsOp(request([['s1', 'n1'], ['s2', 'n2']]))
    await Promise.resolve()
    const { options } = world.dispatches[0]!
    const onNodeResult = options.onNodeResult as (event: { ok: boolean; nodeId: string; error?: Error }) => void
    onNodeResult({ ok: true, nodeId: 'n1' })
    onNodeResult({ ok: false, nodeId: 'n2', error: new Error('inputs changed') })
    const consents = options.canvasConsents as CanvasConsents
    expect(world.withdrawals).toEqual([{ projectId: 'p1', runRecordIds: [consents.get('n2')?.runRecordId], by: 'stopped' }])
  })

  it('项目不是这一个 → 全部没发出去（project_not_open），一镜都不开同意', async () => {
    world.projectId = 'p-other'
    const reply = await handOverShotsOp(request([['s1', 'n1'], ['s2', 'n2']]))
    expect(reply.skipped.map((entry) => entry.failure.code)).toEqual(['project_not_open', 'project_not_open'])
    expect(world.consents).toHaveLength(0)
  })

  it('开同意被主进程拒（出价在两步之间关了）→ 整批没发出去（canvas_consent_failed），不派发', async () => {
    world.consentError = new Error('generation_hand_over_not_found')
    const reply = await handOverShotsOp(request([['s1', 'n1'], ['s2', 'n2']]))
    expect(reply.skipped.map((entry) => entry.failure.code)).toEqual(['canvas_consent_failed', 'canvas_consent_failed'])
    expect(world.dispatches).toHaveLength(0)
  })

  it('开同意那一下里换了项目：收回刚开的同意，不派发', async () => {
    let calls = 0
    world.current = true
    const original = world.consents.push.bind(world.consents)
    world.consents.push = (...items) => { calls += 1; world.current = false; return original(...items) }
    await handOverShotsOp(request([['s1', 'n1']]))
    world.consents.push = original
    expect(calls).toBe(1)
    expect(world.withdrawals).toEqual([{ projectId: 'p1', runRecordIds: [world.consents[0]!.shots[0]!.runRecordId], by: 'stopped' }])
    expect(world.dispatches).toHaveLength(0)
  })
})
