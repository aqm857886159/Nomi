// The live retry action reads current failure provenance and opens a fresh spend card.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { batchPlacement } from './batchPlacement'
import { canRetryNode, runGroupGenerate } from './groupGenerate'
import { consentCanvasShots } from '../../api/taskApi'
import { confirmGenerationSpend } from '../spend/spendConfirm'
import { runGenerationNodesByPlan } from '../runner/generationRunWaves'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { FIVE_FAILURE_CASES, PAID_RERUN_EXPECTED, fiveFailureRaws } from '../../observability/testSupport/fiveFailures'

const mocks = vi.hoisted(() => ({
  toastPush: vi.fn(),
  nodes: [] as GenerationCanvasNode[],
  edges: [] as GenerationCanvasEdge[],
}))
vi.mock('../runner/approvedCanvasRequest', async importOriginal => ({
  ...await importOriginal<typeof import('../runner/approvedCanvasRequest')>(),
  approveCanvasRequests: (await import('../runner/approvedCanvasRequestTestUtils')).approveAllForTest,
}))
vi.mock('../../../ui/toast', () => ({ toast: vi.fn(), useToastStore: { getState: () => ({ push: mocks.toastPush }) } }))
vi.mock('../../api/taskApi', () => ({
  canvasOpenRuns: vi.fn(async () => []),
  consentCanvasShots: vi.fn(async (input: { shots: Array<{ runRecordId: string }> }) => input.shots.map((shot) => `canvas-${shot.runRecordId}`)),
  withdrawCanvasShots: vi.fn(),
}))
vi.mock('../spend/spendConfirm', () => ({
  spendCostKind: vi.fn(() => 'image'),
  spendCostKindForNodes: vi.fn(() => 'image'),
  generationNodeLedger: vi.fn(() => 'run'),
  confirmGenerationSpend: vi.fn(async () => true),
  describeGenerationCost: vi.fn(() => '1 image'),
  generationCostContextForNodes: vi.fn(() => ({ vendorKey: 'v', modelKey: 'm', etaStats: [] })),
  withGenerationEtaStats: vi.fn(async (context: object) => context),
}))
vi.mock('../store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: () => ({ nodes: mocks.nodes, edges: mocks.edges }) } }))
vi.mock('../agent/shotVerifyStore', () => ({ verifyShotsAndReport: vi.fn() }))
vi.mock('../runner/catalogTaskResolve', () => ({ selectedVendor: vi.fn(() => 'relay'), selectedModelKey: vi.fn(() => 'image-model') }))
vi.mock('../runner/generationRunWaves', () => ({ runGenerationNodesByPlan: vi.fn() }))

const UNKNOWN = 'NOMI_ERR::submission-unknown::The provider did not confirm this submission'
const node = (id: string): GenerationCanvasNode => ({ id, kind: 'image', title: id, position: { x: 0, y: 0 } }) as GenerationCanvasNode

let projectSession: ProjectSessionTestHarness
beforeEach(async () => {
  vi.clearAllMocks()
  mocks.nodes = [node('a'), node('b')]
  projectSession = createProjectSessionTestHarness()
  await projectSession.open('project-a')
})
afterEach(() => { projectSession.dispose() })

async function retryFailures(expected: string[]) {
  const placement = batchPlacement({ kind: 'frame', groupId: 'group' })
  const ids = mocks.nodes.map(n => n.id)
  expect(mocks.nodes.filter(canRetryNode).map(n => n.id)).toEqual(expected)
  vi.mocked(runGenerationNodesByPlan).mockResolvedValueOnce({ totalCount: expected.length, skipped: [], successes: [], failures: [] })
  expect(runGroupGenerate(ids, placement, 'retry-failed')).toBe(expected.length ? 'started' : 'empty')
  if (!expected.length) {
    expect(confirmGenerationSpend).not.toHaveBeenCalled()
    expect(consentCanvasShots).not.toHaveBeenCalled()
    return
  }
  await vi.waitFor(() => expect(runGenerationNodesByPlan).toHaveBeenCalledOnce())
  expect(confirmGenerationSpend).toHaveBeenCalledOnce()
  expect(vi.mocked(consentCanvasShots).mock.calls[0][0].shots.map(shot => shot.nodeId)).toEqual(expected)
  const [plan, options] = vi.mocked(runGenerationNodesByPlan).mock.calls[0]
  expect(plan.intent).toBe('retry-failed')
  expect([...options.canvasConsents!.keys()]).toEqual(expected)
  expect(plan.waves.flat()).toEqual(expected)
}

it('never retries unknown or already recovered results', async () => {
  mocks.nodes = [
    { ...node('a'), status: 'error', error: UNKNOWN },
    { ...node('b'), status: 'error', error: '500 Internal Server Error' },
    { ...node('c'), status: 'success' },
  ]
  await retryFailures(['b'])
})

it('all results unknown means no paid rerun or confirmation', async () => {
  mocks.nodes = mocks.nodes.map(n => ({ ...n, status: 'error', error: UNKNOWN }))
  await retryFailures([])
})

it('the shared five-failure matrix determines both the count and the paid submissions', async () => {
  const raws = await fiveFailureRaws()
  mocks.nodes = FIVE_FAILURE_CASES.map(kind => ({ ...node(kind), status: 'error', error: raws[kind] }))
  await retryFailures(FIVE_FAILURE_CASES.filter(kind => PAID_RERUN_EXPECTED[kind]))
})
