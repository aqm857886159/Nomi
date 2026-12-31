import { expect, it } from 'vitest'
import { canResumeAfterReconcile } from './productionRunReconcile'
import type { ProductionRun } from './productionRunTypes'

it('resumes only a cleared recovery stop with no outstanding blockers', () => {
  const now = new Date().toISOString()
  const job = { jobId: 'a', stageId: 'generate', status: 'reconciling' } as ProductionRun['jobs'][number]
  const run = { stageId: job.stageId, status: 'needs_attention', stop: { reason: 'restart_recovery', at: now },
    jobs: [job], gates: [], stages: [] } as unknown as ProductionRun
  expect(canResumeAfterReconcile(run, job, now)).toBe(true)
  expect(canResumeAfterReconcile({ ...run, stop: { reason: 'consent_expired', at: now } }, job, now)).toBe(false)
  run.jobs.push({ ...job, jobId: 'b', status: 'submission_unknown' })
  expect(canResumeAfterReconcile(run, job, now)).toBe(false)
  run.jobs[1] = { ...job, jobId: 'b', status: 'authorized', authorizationDigest: 'digest' }
  run.gates.push({ scope: 'budget_envelope', authorizationDigest: 'digest', status: 'approved', decidedAt: '2001-01-01', gateId: 'gate' } as ProductionRun['gates'][number])
  expect(canResumeAfterReconcile(run, job, now)).toBe(false)
})
