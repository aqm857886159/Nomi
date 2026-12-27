import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import * as owner from './productionShotJobs'
import { buildQaRetryPlans } from '../productionRun/productionQaVerdict'
import type { ProductionGenerationPlan, ProductionJob, ProductionRun } from '../productionRun/productionRunTypes'

const t1 = '2026-11-17T10:00:00.000Z'
const t2 = '2026-11-17T11:00:00.000Z'
const t3 = '2026-11-17T12:00:00.000Z'
const candidate: ProductionGenerationPlan['candidate'] = {
  candidateId: 's', revision: 1, moduleId: 'm', providerId: 'local', modelId: 'm',
  mode: 't2v', prompt: '', parameters: {}, references: [],
}
const job = (jobId: string, extra: Partial<ProductionJob> = {}): ProductionJob => ({
  jobId, stageId: 'generate', status: 'ready', attempt: 1, nodeId: 'n', metadata: { shotId: 's' },
  provider: 'local', model: 'm', idempotencyKey: jobId, createdAt: t1, updatedAt: t1, ...extra,
})
function run(jobs: ProductionJob[], single = false): ProductionRun {
  return {
    schemaVersion: 1, runId: 'r', projectId: 'p', revision: 1, status: 'running', stageId: 'generate',
    playbook: { name: 'generation.single-shot', version: '1' }, origin: { host: 'semantic-mcp' },
    policy: { trustedHosts: [], allowedProviders: [], allowedModels: [], maxSpend: null, maxAttemptsPerJob: 9, minimizeUploads: true },
    budget: { currency: 'CNY', authorized: 100, reserved: 0, actual: 0, unsettled: 0, unknownInFlight: 0 },
    planVersion: 1, snapshotCursor: 0, stages: [], gates: [], jobs, artifacts: [], createdAt: t1, updatedAt: t1,
    generationPlan: { operationId: 'r', state: 'submitted', candidate, nodeId: 'n', updatedAt: t1,
      ...(single ? {} : { shots: [{ shotId: 's', nodeId: 'n', candidate, updatedAt: t1 },
        { shotId: 'other', nodeId: 'other-node', candidate: { ...candidate, candidateId: 'other' }, updatedAt: t1 }] }) },
  }
}
const verdict = [{ shotNodeId: 'n', passed: false, flagged: [{ score: 2 }] }]
afterEach(() => vi.restoreAllMocks())

describe('one ledger through seven real exits', () => {
  it('owner accepts only an address, with no ordering option', () => {
    expect(owner.latestJobForShot.length).toBe(2)
    expect(owner.jobsForShot.length).toBe(2)
    const r = run([job('old', { updatedAt: t3 }), job('new', { createdAt: t2, updatedAt: t2 })])
    const addressWithUnsupportedOrder = { nodeId: 'n', orderBy: 'updatedAt' }
    expect(owner.latestJobForShot(r, addressWithUnsupportedOrder)?.jobId).toBe('new')
    expectTypeOf<Parameters<typeof owner.latestJobForShot>>().toEqualTypeOf<[ProductionRun, (string | Readonly<{ nodeId: string }>)?]>()
  })

  it('legacy QA node-only parents use attempt, creation and stable ties', () => {
    const r = run([job('old', { metadata: undefined, updatedAt: t3 }), job('new', { metadata: undefined, createdAt: t2, updatedAt: t2 })])
    expect(buildQaRetryPlans(r, verdict)[0]?.parentJobId).toBe('new')
    delete r.generationPlan
    expect(buildQaRetryPlans(r, verdict)[0]?.parentJobId).toBe('new')
    r.jobs.push(job('higher', { metadata: undefined, attempt: 2, createdAt: '2026-11-16T00:00:00.000Z' }))
    expect(buildQaRetryPlans(r, verdict)[0]?.parentJobId).toBe('higher')
  })

})
