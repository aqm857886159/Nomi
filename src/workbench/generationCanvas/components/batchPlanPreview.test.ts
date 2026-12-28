import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { batchPlacement } from './batchPlacement'
import { BATCH_RUN_TOAST_ID, confirmAndRunPlan, describeBlockedNotice, runPlanWithToasts } from './batchPlanPreview'
import { groupGenerateRows } from './groupGenerate'
import { canvasOpenRuns } from '../../api/taskApi'
import { planCanvasGenerationScope } from '../runner/generationScopeFacts'
import { runGenerationNodesByPlan } from '../runner/generationRunWaves'
import { consentsForTest } from '../runner/approvedCanvasRequestTestUtils'
import { withProjectAction, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { createProjectSessionTestHarness, testProjectBinding, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { confirmGenerationSpend as ConfirmGenerationSpendFn, PlanRow } from '../spend/spendConfirm'
import { verifyShotsAndReport } from '../agent/shotVerifyStore'

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  toastPush: vi.fn(),
  confirmGenerationSpend: vi.fn<typeof ConfirmGenerationSpendFn>(async () => true),
  consentCanvasShots: vi.fn(async (input: { shots: Array<{ runRecordId: string }> }) => input.shots.map((shot) => `canvas-${shot.runRecordId}`)),
  nodes: [{ id: 'a', kind: 'image', title: 'A', position: { x: 0, y: 0 } }] as GenerationCanvasNode[],
  edges: [] as GenerationCanvasEdge[],
}))

vi.mock('../runner/approvedCanvasRequest', async importOriginal => ({
  ...await importOriginal<typeof import('../runner/approvedCanvasRequest')>(),
  ...(await import('../runner/approvedCanvasRequestTestUtils')).approvalsForTest,
}))
vi.mock('../../../ui/toast', () => ({
  toast: mocks.toast,
  useToastStore: { getState: () => ({ push: mocks.toastPush }) },
}))

vi.mock('../../api/taskApi', () => ({
  canvasOpenRuns: vi.fn(async () => []), consentCanvasShots: mocks.consentCanvasShots, withdrawCanvasShots: vi.fn() }))

vi.mock('../spend/spendConfirm', () => ({
  spendCostKind: vi.fn((kind: string) => kind === 'video' ? 'video' : 'image'),
  spendCostKindForNodes: vi.fn(() => 'image'),
  generationNodeLedger: vi.fn(() => 'run'),
  planRowTicked: vi.fn((row: { checked?: boolean }) => Boolean(row.checked)),

  confirmGenerationSpend: mocks.confirmGenerationSpend,
  describeGenerationCost: vi.fn(() => '1 image'),
  generationCostContextForNodes: vi.fn(() => ({ vendorKey: 'v', modelKey: 'm', etaStats: [] })),
  withGenerationEtaStats: vi.fn(async (context: object) => context),
}))

vi.mock('../store/generationCanvasStore', () => ({
  useGenerationCanvasStore: { getState: () => ({ nodes: mocks.nodes, edges: mocks.edges }) },
}))

vi.mock('../agent/shotVerifyStore', () => ({ verifyShotsAndReport: vi.fn() }))



vi.mock('../runner/catalogTaskResolve', () => ({
  selectedVendor: vi.fn(() => 'relay'),
  selectedModelKey: vi.fn(() => 'image-model'),
}))

vi.mock('../runner/generationRunWaves', () => ({
  runGenerationNodesByPlan: vi.fn(async () => ({ totalCount: 1, skipped: [], successes: [], failures: [] })),
}))

/** 执行计划只能由共用主人造：按当前（假）画布，把这些节点规划成一批。 */
function planOf(ids: string[]) {
  return planCanvasGenerationScope('group', ids, { nodes: mocks.nodes, edges: mocks.edges })
}

describe('describeBlockedNotice — 批量「缺啥提示啥」', () => {
  it('无 blocked → null（不提示）', () => {
    expect(describeBlockedNotice({ blocked: [] })).toBeNull()
  })

  it('上游参考未生成被拦 → 提示「在等上游参考」', () => {
    const p = { blocked: [{ nodeId: 's2', reason: 'missing-upstream' as const, detail: '上游「创作工位」还没有生成结果' }] }
    const msg = describeBlockedNotice(p)
    expect(msg).toContain('1 个在等上游参考')
    expect(msg).toContain('先把它们生成')
  })

  it('循环引用单独计数', () => {
    const p = {
      blocked: [
        { nodeId: 'a', reason: 'cycle' as const, detail: '与其他节点构成循环引用' },
        { nodeId: 'b', reason: 'missing-upstream' as const, detail: 'x' },
      ],
    }
    const msg = describeBlockedNotice(p)!
    expect(msg).toContain('1 个在等上游参考')
    expect(msg).toContain('1 个存在循环引用')
  })
})

describe('confirmAndRunPlan 报价前拦截（#277）', () => {
  let projectSession: ProjectSessionTestHarness
  afterEach(() => { projectSession.dispose() })
  beforeEach(async () => {
    vi.clearAllMocks()
    projectSession = createProjectSessionTestHarness()
    await projectSession.open('project-a')
    vi.mocked(runGenerationNodesByPlan).mockResolvedValue({ totalCount: 1, skipped: [], successes: [], failures: [] })
    mocks.confirmGenerationSpend.mockResolvedValue(true)
  })

  it('上游锚没图且此刻不可勾（生成中）→ 报价前直接拦截，不弹确认卡', async () => {
    mocks.nodes = [
      { id: 'anchor', kind: 'character', title: '林夏卡', position: { x: 0, y: 0 }, status: 'running', meta: { referenceSheet: true } } as GenerationCanvasNode,
      { id: 'shot', kind: 'video', title: '镜头 1', position: { x: 0, y: 0 }, status: 'idle' } as GenerationCanvasNode,
    ]
    mocks.edges = [{ id: 'e1', source: 'anchor', target: 'shot', mode: 'character_ref' } as GenerationCanvasEdge]
    const plan = planOf(['shot'])
    const outcome = await confirmAndRunPlan(plan, {
      initiator: 'user',
      placement: batchPlacement({ kind: 'selection', nodeIds: ['shot'] }),
      itemized: { rows: [{ id: 'shot', label: '镜头 1', checked: true }] },
    })
    expect(outcome).toBe('nothing-to-run')
    expect(mocks.confirmGenerationSpend).not.toHaveBeenCalled()
    expect(runGenerationNodesByPlan).not.toHaveBeenCalled()
    expect(mocks.toastPush).toHaveBeenCalledOnce()
    expect(mocks.toastPush.mock.calls[0][0].message).toContain('1 个在等上游参考')
  })

  it.each([true, false])('混合批次先提示一次缺上游，只报价并派发可跑镜头（逐项勾选=%s）', async (itemized) => {
    mocks.nodes = [
      { id: 'anchor', kind: 'character', title: '林夏卡', position: { x: 0, y: 0 }, status: 'running', meta: { referenceSheet: true } },
      { id: 'readyShot', kind: 'video', title: '镜头 1', position: { x: 0, y: 0 }, status: 'idle' },
      { id: 'blockedShot', kind: 'video', title: '镜头 2', position: { x: 0, y: 0 }, status: 'idle' },
    ]
    mocks.edges = [{ id: 'e1', source: 'anchor', target: 'blockedShot', mode: 'character_ref' }]
    const nodeIds = ['readyShot', 'blockedShot']
    const rows = nodeIds.map(id => ({ id, label: id, checked: true }))
    const placement = batchPlacement({ kind: 'selection', nodeIds })
    vi.spyOn(placement, 'isVisible').mockReturnValue(false)
    vi.mocked(runGenerationNodesByPlan).mockResolvedValueOnce({
      totalCount: 1,
      successes: [{ nodeId: 'readyShot', result: { id: 'r1', type: 'video', url: 'nomi-local://ready.mp4', createdAt: 1 } }],
      skipped: [],
      failures: [],
    })
    const outcome = await confirmAndRunPlan(planOf(nodeIds), {
      initiator: 'user',
      placement,
      itemized: itemized ? { rows } : undefined,
    })

    expect(outcome).toBe('started')
    expect(mocks.toastPush).toHaveBeenCalledTimes(2)
    expect(mocks.toastPush.mock.calls[0][0].message).toContain('1 个在等上游参考')
    expect(mocks.toastPush.mock.calls[1][0].message).toBe('已完成 1 个')
    expect(mocks.toastPush.mock.invocationCallOrder[0]).toBeLessThan(mocks.confirmGenerationSpend.mock.invocationCallOrder[0])
    expect(mocks.confirmGenerationSpend).toHaveBeenCalledOnce()
    expect(mocks.confirmGenerationSpend).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'readyShot' })],
      expect.objectContaining({
        price: [expect.objectContaining({ rowId: 'readyShot' })],
        ...(itemized ? { planRows: [rows[0]] } : {}),
      }),
    )
    expect(mocks.consentCanvasShots).toHaveBeenCalledWith(expect.objectContaining({
      shots: [expect.objectContaining({ nodeId: 'readyShot' })],
    }))
    expect(runGenerationNodesByPlan).toHaveBeenCalledOnce()
    expect(vi.mocked(runGenerationNodesByPlan).mock.calls[0][0].waves).toEqual([['readyShot']])
  })

  it.each([['在卡上逐项勾', true], ['不逐项', false]])('一批里既有钱花了没取回的、又有缺上游的（%s）：各说一次，都不进报价也不派发', async (_name, itemized) => {
    mocks.nodes = [
      { id: 'anchor', kind: 'character', title: '林夏卡', position: { x: 0, y: 0 }, status: 'running', meta: { referenceSheet: true } },
      { id: 'paidShot', kind: 'video', title: '镜头 1', position: { x: 0, y: 0 }, status: 'idle' },
      { id: 'readyShot', kind: 'video', title: '镜头 2', position: { x: 0, y: 0 }, status: 'idle' },
      { id: 'blockedShot', kind: 'video', title: '镜头 3', position: { x: 0, y: 0 }, status: 'idle' },
    ]
    mocks.edges = [{ id: 'e1', source: 'anchor', target: 'blockedShot', mode: 'character_ref' }]
    vi.mocked(canvasOpenRuns).mockResolvedValueOnce([
      { nodeId: 'paidShot', runId: 'canvas-paid', runRecordId: 'paid', startedAt: 1, reason: 'unretrieved', hasTaskId: true, jobId: 'paid' },
    ] as Awaited<ReturnType<typeof canvasOpenRuns>>)
    const nodeIds = ['paidShot', 'readyShot', 'blockedShot']
    await confirmAndRunPlan(planOf(nodeIds), {
      initiator: 'user',
      placement: batchPlacement({ kind: 'selection', nodeIds }),
      ...(itemized ? { itemized: { rows: nodeIds.map(id => ({ id, label: id, checked: true })) } } : {}),
    })

    const said = mocks.toastPush.mock.calls.map(([note]) => note.message as string).join('\n')
    const times = (text: string) => said.split(text).length - 1
    expect(times('1 个在等上游参考')).toBe(1)
    expect(times(i18n.t('generationCommon.batchPlan.confirmResend', { count: 1 }))).toBe(1)
    expect(said).not.toContain(i18n.t('generationCommon.batchPlan.openRunsSkipped', { count: 1 }))
    expect(mocks.confirmGenerationSpend.mock.calls[0][0]).toEqual([expect.objectContaining({ id: 'readyShot' })])
    expect(mocks.consentCanvasShots.mock.calls[0][0].shots).toEqual([expect.objectContaining({ nodeId: 'readyShot' })])
    expect(vi.mocked(runGenerationNodesByPlan).mock.calls[0][0].waves).toEqual([['readyShot']])
  })

  it('上游锚有图但没点过定妆 → 正常报价并直接派发（不误拦）', async () => {
    mocks.nodes = [
      { id: 'anchor', kind: 'character', title: '林夏卡', position: { x: 0, y: 0 }, status: 'success', meta: { referenceSheet: true }, result: { id: 'r1', type: 'image', url: 'https://cdn/a.png', createdAt: 1 } } as GenerationCanvasNode,
      { id: 'shot', kind: 'video', title: '镜头 1', position: { x: 0, y: 0 }, status: 'idle' } as GenerationCanvasNode,
    ]
    mocks.edges = [{ id: 'e1', source: 'anchor', target: 'shot', mode: 'character_ref' } as GenerationCanvasEdge]
    const plan = planOf(['shot'])
    const outcome = await confirmAndRunPlan(plan, {
      initiator: 'user',
      placement: batchPlacement({ kind: 'selection', nodeIds: ['shot'] }),
      itemized: { rows: [{ id: 'shot', label: '镜头 1', checked: true }] },
    })
    expect(outcome).toBe('started')
    expect(mocks.confirmGenerationSpend).toHaveBeenCalledOnce()
    expect(runGenerationNodesByPlan).toHaveBeenCalledOnce()
  })

  it('上游锚没图且空闲 → group 规划把锚补进第 1 波，报价前就一起列出', async () => {
    mocks.nodes = [
      { id: 'anchor', kind: 'character', title: '林夏卡', position: { x: 0, y: 0 }, status: 'idle', meta: { referenceSheet: true } } as GenerationCanvasNode,
      { id: 'shot', kind: 'video', title: '镜头 1', position: { x: 0, y: 0 }, status: 'idle' } as GenerationCanvasNode,
    ]
    mocks.edges = [{ id: 'e1', source: 'anchor', target: 'shot', mode: 'character_ref' } as GenerationCanvasEdge]
    const plan = planOf(['shot'])
    expect(plan.waves).toEqual([['anchor'], ['shot']])
    expect(plan.blocked).toEqual([])
  })

  it('real group rows: U=running, A=success (unchecked), S=idle, R=idle → S 用已有结果照常派发，零拦截提示', async () => {
    mocks.nodes = [
      { id: 'U', kind: 'character', title: '上游参考', position: { x: 0, y: 0 }, status: 'running', meta: { referenceSheet: true } },
      { id: 'A', kind: 'character', title: '定妆锚', position: { x: 0, y: 0 }, status: 'success', meta: { referenceSheet: true }, result: { id: 'r-a', type: 'image', url: 'https://cdn/a.png', createdAt: 1 } },
      { id: 'S', kind: 'video', title: '镜头 S', position: { x: 0, y: 0 }, status: 'idle' },
      { id: 'R', kind: 'video', title: '镜头 R', position: { x: 0, y: 0 }, status: 'idle' },
    ]
    mocks.edges = [
      { id: 'e1', source: 'U', target: 'A', mode: 'character_ref' },
      { id: 'e2', source: 'A', target: 'S', mode: 'character_ref' },
    ]
    const plan = planOf(['U', 'A', 'S', 'R'])
    const rows = groupGenerateRows(plan)
    expect(rows.map(row => [row.id, row.checked, Boolean(row.disabled)])).toEqual([
      ['U', false, true],
      ['A', false, false],
      ['S', true, false],
      ['R', true, false],
    ])
    const placement = batchPlacement({ kind: 'selection', nodeIds: ['U', 'A', 'S', 'R'] })
    vi.spyOn(placement, 'isVisible').mockReturnValue(true)

    const outcome = await confirmAndRunPlan(plan, {
      initiator: 'user',
      placement,
      itemized: { rows },
    })

    expect(outcome).toBe('started')
    expect(mocks.toastPush).not.toHaveBeenCalled()
    expect(mocks.confirmGenerationSpend).toHaveBeenCalledOnce()
    expect(mocks.confirmGenerationSpend).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'S' }), expect.objectContaining({ id: 'R' })],
      expect.objectContaining({
        price: [expect.objectContaining({ rowId: 'S' }), expect.objectContaining({ rowId: 'R' })],
      }),
    )
    expect(mocks.consentCanvasShots).toHaveBeenCalledWith(expect.objectContaining({
      shots: [expect.objectContaining({ nodeId: 'S' }), expect.objectContaining({ nodeId: 'R' })],
    }))
    expect(runGenerationNodesByPlan).toHaveBeenCalledOnce()
    expect(vi.mocked(runGenerationNodesByPlan).mock.calls[0][0].waves).toEqual([['S', 'R']])
    expect(vi.mocked(runGenerationNodesByPlan).mock.calls[0][0].blocked).toEqual([])
  })

  it.each([
    ['逐项勾选', '还在出', true, 'running'], ['逐项勾选', '已经出完', true, 'success'],
    ['一口价', '还在出', false, 'running'], ['一口价', '已经出完', false, 'success'],
  ] as const)('卡开着时他在节点上单独出了第 1 张（%s，%s）：确认后只发另外两张', async (_card, _when, itemized, status) => {
    const ids = ['a', 'b', 'c']
    mocks.nodes = ids.map((id): GenerationCanvasNode => ({ id, kind: 'image', title: id, position: { x: 0, y: 0 }, status: 'idle' }))
    mocks.edges = []
    const plan = planOf(ids)
    mocks.confirmGenerationSpend.mockImplementationOnce(async () => {
      mocks.nodes = mocks.nodes.map((node) => node.id !== 'a' ? node : {
        ...node, status, runs: [{ id: 'run-alone', status, startedAt: 1 }],
        ...(status === 'success' ? { result: { id: 'r-alone', type: 'image', url: 'https://cdn/alone.png', createdAt: 1 } } : {}),
      } as GenerationCanvasNode)
      return true
    })

    const outcome = await confirmAndRunPlan(plan, {
      initiator: 'user',
      placement: batchPlacement({ kind: 'selection', nodeIds: ids }),
      ...(itemized ? { itemized: { rows: groupGenerateRows(plan) } } : {}),
    })

    expect(outcome).toBe('started')
    expect(mocks.consentCanvasShots.mock.calls.flatMap(([input]) => (input.shots as unknown as Array<{ nodeId: string }>).map((shot) => shot.nodeId))).toEqual(['b', 'c'])
    expect(vi.mocked(runGenerationNodesByPlan).mock.calls.map(([sent]) => sent.waves)).toEqual([[['b', 'c']]])
  })

  it('tick done with occupied peer: A=success, S=idle, R=idle (occupied) → 确认卡保留 A 可勾，勾上后按波次一起派发', async () => {
    mocks.nodes = [
      { id: 'A', kind: 'character', title: '定妆锚', position: { x: 0, y: 0 }, status: 'success', meta: { referenceSheet: true }, result: { id: 'r-a', type: 'image', url: 'https://cdn/a.png', createdAt: 1 } },
      { id: 'S', kind: 'video', title: '镜头 S', position: { x: 0, y: 0 }, status: 'idle' },
      { id: 'R', kind: 'video', title: '镜头 R', position: { x: 0, y: 0 }, status: 'idle' },
    ]
    mocks.edges = [{ id: 'e1', source: 'A', target: 'S', mode: 'character_ref' }]
    vi.mocked(canvasOpenRuns).mockResolvedValueOnce([{ nodeId: 'R' } as never])
    const plan = planOf(['A', 'S', 'R'])
    const rows = groupGenerateRows(plan)
    let cardRows: readonly PlanRow[] = []
    mocks.confirmGenerationSpend.mockImplementationOnce(async (_nodes, opts) => {
      cardRows = opts.planRows ?? []
      const rowA = cardRows.find(row => row.id === 'A')
      if (rowA) opts.onPlanToggle?.(rowA, true)
      return true
    })

    const outcome = await confirmAndRunPlan(plan, {
      initiator: 'user',
      placement: batchPlacement({ kind: 'selection', nodeIds: ['A', 'S', 'R'] }),
      itemized: { rows },
    })

    expect(outcome).toBe('started')
    expect(cardRows.map(row => [row.id, row.checked, Boolean(row.disabled)])).toEqual([
      ['A', false, false],
      ['S', true, false],
    ])
    expect(mocks.confirmGenerationSpend).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'A' }), expect.objectContaining({ id: 'S' })],
      expect.objectContaining({
        price: [expect.objectContaining({ rowId: 'A' }), expect.objectContaining({ rowId: 'S' })],
      }),
    )
    expect(mocks.consentCanvasShots).toHaveBeenCalledWith(expect.objectContaining({
      shots: [expect.objectContaining({ nodeId: 'A' }), expect.objectContaining({ nodeId: 'S' })],
    }))
    expect(runGenerationNodesByPlan).toHaveBeenCalledOnce()
    expect(vi.mocked(runGenerationNodesByPlan).mock.calls[0][0].waves).toEqual([['A'], ['S']])
    expect(vi.mocked(runGenerationNodesByPlan).mock.calls[0][0].blocked).toEqual([])
  })
})

describe('runPlanWithToasts concurrency', () => {
  let projectSession: ProjectSessionTestHarness
  // 批量运行属于发起它的项目：测试里用真实签发点拿到 project-a 的上下文。
  const origin = () => batchPlacement({ kind: 'list', key: 'storyboard:example' })
  const openProject = (): ProjectExecutionContext => withProjectAction((project) => project)!
  afterEach(() => { vi.unstubAllGlobals(); projectSession.dispose() })
  beforeEach(async () => {
    vi.clearAllMocks()
    mocks.nodes = [{ id: 'a', kind: 'image', title: 'A', position: { x: 0, y: 0 } }]
    mocks.edges = []
    projectSession = createProjectSessionTestHarness()
    await projectSession.open('project-a')
    vi.mocked(runGenerationNodesByPlan).mockResolvedValue({ totalCount: 1, skipped: [], successes: [], failures: [] })
    mocks.confirmGenerationSpend.mockResolvedValue(true)
  })

  it('preserves the confirmation reason when the host refuses during dispatch', async () => {
    const error = new Error('node_generation_in_flight: resend_confirmation_required')
    vi.mocked(runGenerationNodesByPlan).mockResolvedValueOnce({
      totalCount: 1, skipped: [], successes: [], failures: [{ nodeId: 'a', error }],
    })
    await runPlanWithToasts(planOf(['a']), { placement: origin(), project: openProject() })
    const notice = mocks.toastPush.mock.calls[0][0]
    expect(notice.type).toBe('info')
    expect(notice.message).toContain('确认')
    expect(notice.message).not.toContain('还没结束')
  })

  it('F6: an admission refusal is an informational skip with no retry action', async () => {
    vi.mocked(runGenerationNodesByPlan).mockResolvedValueOnce({ totalCount: 1, skipped: [], successes: [], failures: [{ nodeId: 'a', error: new Error('node_generation_in_flight') }] })
    await runPlanWithToasts(planOf(['a']), { placement: origin(), project: openProject() })
    expect(mocks.toastPush).toHaveBeenCalledOnce()
    expect(mocks.toastPush.mock.calls[0][0]).toMatchObject({ type: 'info', message: '1 张上一次还没结束，这次跳过了。' })
    expect(mocks.toastPush.mock.calls[0][0].actionLabel).toBe(i18n.t('generationCommon.batchPlan.viewResults'))
  })

  // 2026-09-26 用户拍板（T-QA-36）：点「生成全部」只花生成的钱，跑完不再自动调文本模型审片。
  // 以前这条钉的是「批量后按镜头身份审片」；现在钉反面：有成功的镜头也不审。
  it('does not run the paid shot review after a user batch, even when shots succeed', async () => {
    mocks.nodes = [
      { id: 'video', kind: 'video', title: 'Video', position: { x: 0, y: 0 }, shotIndex: 5 },
      { id: 'frame', kind: 'image', title: 'Frame', position: { x: 0, y: 0 }, meta: { storyboardKeyframe: true } },
      { id: 'anchor', kind: 'image', title: 'Anchor', position: { x: 0, y: 0 }, shotIndex: 4, meta: { referenceSheet: true } },
    ]
    mocks.edges = [{ id: 'pair', source: 'frame', target: 'video', mode: 'first_frame' }]
    vi.mocked(runGenerationNodesByPlan).mockResolvedValueOnce({
      totalCount: 2, skipped: [],
      successes: ['frame', 'anchor'].map(nodeId => ({ nodeId, result: { id: `${nodeId}-r`, type: 'image', url: `nomi-local://${nodeId}.png`, createdAt: 1 } })),
      failures: [],
    })
    const project = openProject()
    await runPlanWithToasts(planOf(['frame', 'anchor']), { placement: origin(), project })
    // 阳性对照：这一批确实跑了、有成功的镜头；在这个前提下审片一次都没被调。
    expect(runGenerationNodesByPlan).toHaveBeenCalledTimes(1)
    expect(verifyShotsAndReport).not.toHaveBeenCalled()
  })

  it('passes the chosen concurrency to the dependency-wave runner', async () => {
    const dependencyPlan = planOf(['a'])

    const canvasConsents = consentsForTest({ a: 'run-a-1' })
    await runPlanWithToasts(dependencyPlan, { canvasConsents, concurrency: 4, placement: origin(), project: openProject() })

    expect(runGenerationNodesByPlan).toHaveBeenCalledWith(dependencyPlan, {
      target: testProjectBinding('project-a'),
      canvasConsents,
      concurrency: 4,
      // 托管决定必须原样透传到波次运行器——中途丢了就等于让 runner 自己去问（F16b 第二张卡）。
    })
  })

  it('keeps ordinary progress and success on nodes without toast echoes', async () => {
    vi.mocked(runGenerationNodesByPlan).mockResolvedValueOnce({
      totalCount: 1, skipped: [],
      successes: [{ nodeId: 'a', result: { id: 'result-a', type: 'image', url: 'data:image/png;base64,a', createdAt: 1 } }],
      failures: [],
    })

    const placement = origin()
    vi.spyOn(placement, 'isVisible').mockReturnValue(true)
    await runPlanWithToasts(planOf(['a']), { placement, project: openProject() })

    expect(mocks.toastPush).not.toHaveBeenCalled()
  })

  it('keeps an off-screen batch silent when there are no results, skips or notices', async () => {
    const placement = origin()
    vi.spyOn(placement, 'isVisible').mockReturnValue(false)
    await runPlanWithToasts(planOf(['a']), { placement, project: openProject() })

    expect(mocks.toastPush).not.toHaveBeenCalled()
  })

  describe('跑完那句：有几样说几样，停了、没生成都不说成失败', () => {
    const made = (count: number) => Array.from({ length: count }, (_, index) => ({ nodeId: `ok-${index}`, result: { id: `r-${index}`, type: 'image' as const, url: 'x', createdAt: 1 } }))
    const unmade = (because: 'already-running' | 'confirmation-required' | 'stopped' | 'text-kept' | 'upstream', count: number) => Array.from({ length: count }, (_, index) => ({ nodeId: `${because}-${index}`, because }))
    const failed = (count: number) => Array.from({ length: count }, (_, index) => ({ nodeId: `bad-${index}`, error: new Error('offline') }))
    afterEach(async () => { await i18n.changeLanguage('zh-CN') })

    it.each([
      ['一张不少', { successes: made(3), skipped: [], failures: [] }, 'success', '已完成 3 个', 'Completed 3'],
      ['停了一张，后面两张没轮到', { successes: made(3), skipped: [...unmade('stopped', 1), ...unmade('upstream', 2)], failures: [] }, 'info',
        '已完成 3 个 · 停了 1 个 · 接在后面的 2 个没生成', 'Completed 3 · Stopped 1 · 2 connected after that were not generated'],
      ['一张都没完成', { successes: [], skipped: [...unmade('stopped', 1), ...unmade('upstream', 1)], failures: [] }, 'info',
        '停了 1 个 · 接在后面的 1 个没生成', 'Stopped 1 · 1 connected after that was not generated'],
      ['又有失败又有停', { successes: made(1), skipped: unmade('stopped', 1), failures: failed(1) }, 'warning',
        '已完成 1 · 失败 1 · 停了 1 个', 'Done 1 · 1 failed · Stopped 1'],
      ['一段写好了，原文改过没替换', { successes: made(1), skipped: [...unmade('text-kept', 1), ...unmade('upstream', 1)], failures: [] }, 'info',
        '已完成 1 个 · 1 段写好了没替换 · 接在后面的 1 个没生成', 'Completed 1 · 1 written but not replaced · 1 connected after that was not generated'],
      ['未取回的结果要确认重发', { successes: [], skipped: unmade('confirmation-required', 1), failures: [] }, 'info',
        i18n.t('generationCommon.batchPlan.confirmResend', { count: 1, lng: 'zh-CN' }),
        i18n.t('generationCommon.batchPlan.confirmResend', { count: 1, lng: 'en' })],
      ['上次未结束的跳过，本批另有一张被拒绝', { successes: [], skipped: unmade('already-running', 1), failures: failed(1) }, 'error',
        '批量生成失败：1 个未完成 · 1 张上一次还没结束，这次跳过了。', 'Batch generation failed: 1 unfinished · 1 previous request has not finished and was skipped this time.'],
      ['上一次还在跑，接在它后面的没生成', { successes: made(1), skipped: [...unmade('already-running', 1), ...unmade('upstream', 1)], failures: [] }, 'info',
        '已完成 1 个 · 接在后面的 1 个没生成 · 1 张上一次还没结束，这次跳过了。', 'Completed 1 · 1 connected after that was not generated · 1 previous request has not finished and was skipped this time.'],
    ])('%s', async (_name, result, type, zh, en) => {
      for (const [language, message] of [['zh-CN', zh], ['en', en]] as const) {
        await i18n.changeLanguage(language)
        mocks.toastPush.mockClear()
        vi.mocked(runGenerationNodesByPlan).mockResolvedValueOnce({ totalCount: 9, ...result })
        await runPlanWithToasts(planOf(['a']), { placement: origin(), project: openProject() })
        expect(mocks.toastPush.mock.calls.map(([notice]) => ({ type: notice.type, message: notice.message }))).toEqual([{ type, message }])
      }
    })
  })

  it('never retries an old batch against the newly active project', async () => {
    vi.mocked(runGenerationNodesByPlan).mockResolvedValueOnce({
      totalCount: 1, skipped: [], successes: [], failures: [{ nodeId: 'a', error: new Error('failed') }],
    })
    await runPlanWithToasts(planOf(['a']), { placement: origin(), project: openProject() })
    await projectSession.open('project-b')
    const dispatchEvent = vi.fn((_event: Event) => true) // No application navigation handler accepted this request.
    vi.stubGlobal('window', { dispatchEvent })
    await mocks.toastPush.mock.calls[0][0].onAction()
    expect(runGenerationNodesByPlan).toHaveBeenCalledTimes(1)
    expect(mocks.confirmGenerationSpend).not.toHaveBeenCalled()
    expect(dispatchEvent.mock.calls[0][0]).toHaveProperty('detail.projectId', 'project-a')
  })

  it('does not replace another project recovery action when node IDs match and no grant is supplied', async () => {
    vi.mocked(runGenerationNodesByPlan).mockResolvedValue({ totalCount: 1, skipped: [], successes: [], failures: [{ nodeId: 'a', error: new Error('offline') }] })
    await runPlanWithToasts(planOf(['a']), { placement: origin(), project: openProject() })
    await projectSession.open('project-b')
    await runPlanWithToasts(planOf(['a']), { placement: origin(), project: openProject() })
    const [first, second] = mocks.toastPush.mock.calls.map(([notice]) => notice)
    expect(first.id).not.toBe(second.id)
    expect(first.id).toContain('project-a')
    expect(second.id).toContain('project-b')
    const dispatchEvent = vi.fn((_event: Event) => true)
    vi.stubGlobal('window', { dispatchEvent })
    await first.onAction()
    expect(dispatchEvent.mock.calls[0][0]).toHaveProperty('detail.projectId', 'project-a')
    expect(mocks.confirmGenerationSpend).not.toHaveBeenCalled()
  })

  it.each([true, false])('reads visibility at settlement, including mixed failures and skips (visible=%s)', async visible => {
    const placement = origin()
    let onScreen = !visible
    vi.spyOn(placement, 'isVisible').mockImplementation(() => onScreen)
    const viewResults = vi.spyOn(placement, 'viewResults')
    vi.mocked(runGenerationNodesByPlan).mockImplementationOnce(async () => {
      onScreen = visible
      return { totalCount: 2, successes: [], skipped: [], failures: [
        { nodeId: 'a', error: new Error('mock failure') },
        { nodeId: 'b', error: new Error('node_generation_in_flight') },
      ] }
    })
    await runPlanWithToasts(planOf(['a']), { placement, project: openProject() })
    expect(placement.isVisible).toHaveBeenCalledOnce()
    expect(mocks.toastPush).toHaveBeenCalledTimes(visible ? 0 : 1)
    if (!visible) {
      expect(mocks.toastPush.mock.calls[0][0]).toMatchObject({
        id: `${BATCH_RUN_TOAST_ID}:project-a:a`, type: 'error', actionLabel: i18n.t('generationCommon.batchPlan.viewResults'), onAction: viewResults,
      })
    }
  })

  it('offers a single way back even for a background success or runner exception', async () => {
    const placement = origin()
    vi.mocked(runGenerationNodesByPlan).mockResolvedValueOnce({
      totalCount: 1, skipped: [], failures: [],
      successes: [{ nodeId: 'a', result: { id: 'result-a', type: 'image', url: 'local', createdAt: 1 } }],
    }).mockRejectedValueOnce(new Error('interrupted'))
    for (const type of ['success', 'error']) {
      mocks.toastPush.mockClear()
      await runPlanWithToasts(planOf(['a']), { project: openProject(), placement })
      expect(mocks.toastPush).toHaveBeenCalledOnce()
      expect(mocks.toastPush.mock.calls[0][0]).toMatchObject({ type, onAction: placement.viewResults })
    }
  })
})
