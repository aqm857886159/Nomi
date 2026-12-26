import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'

import { ProjectNotOpenInWindowError } from '../capabilityCore/rendererBridge'
import { PI_STREAM_CUT_MESSAGE } from '../shared/agentLane/laneAssistantFault'
import { createProductionRunRepository } from './productionRunRepository'
import { createProductionRunService } from './productionRunService'
import { waitForProduction } from './productionRunTestHelpers'

const projectId = 'promo-project'
const runId = 'promo-161'
const draft = { text: 'Show the editor opening the local project.' }
const direction = { gateId: 'gate-direction-v1', status: 'approved', choiceKey: 'demo' }

async function promo(
  planScript: () => Promise<unknown>,
  verifyShots?: () => Promise<unknown>,
  arrange = async () => ({ arranged: true }),
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-promo-resume-'))
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }))
  const repository = createProductionRunRepository({ projectDirResolver: () => root })
  const calls: string[] = []
  const arrangements: unknown[] = []
  const service = createProductionRunService({
    repository, projectRootResolver: () => root, policyResolver: () => ({}),
    requestRenderer(op, payload) {
      calls.push(op)
      if (op === 'production.plan-directions') return Promise.resolve({ candidates: [
        { key: 'demo', title: 'Demo', oneLiner: 'Show the editor' },
        { key: 'story', title: 'Story', oneLiner: 'Follow the creator' },
      ] })
      if (op === 'production.plan-script') return planScript()
      if (op === 'production.verify-shots' && verifyShots) return verifyShots()
      if (op === 'production.arrange') {
        arrangements.push((payload as { shotNodeIds: string[] }).shotNodeIds)
        return arrange()
      }
      throw new Error(`Unexpected renderer operation ${op}`)
    },
  })
  service.createDraft({
    projectId, runId, playbook: { name: 'brand.promo', version: '1.0.0' },
    origin: { host: 'codex' }, brief: { goal: 'Make a Nomi promo' },
  })
  const read = () => service.readFull(projectId, runId)
  await waitForProduction(() => read().gates[0].directionCandidates?.length === 2)
  function command(type: string, payload: Record<string, unknown>) {
    const { revision } = read()
    return {
      commandId: `${type}-${revision}`, type, payload, expectedRevision: revision,
      humanGesture: true as const, issuedAt: new Date().toISOString(),
    }
  }
  const write = (type: string, payload: Record<string, unknown>) =>
    repository.execute(projectId, runId, command(type, payload))
  const choose = () => service.command(projectId, runId, command('gate.decide', direction))
  const resume = () => service.command(projectId, runId, command('run.control', { action: 'resume' }))
  const reopen = () => service.resumeUnfinishedRuns(projectId)
  const files = () => fs.readdirSync(path.join(root, '.nomi', 'runs', runId))
  function expectNoRoughCut(expectedArrangements: string[][] = []) {
    expect(arrangements).toEqual(expectedArrangements)
    expect(read().status).not.toBe('awaiting_rough_cut_review')
    expect(read().gates.some(gate => gate.scope === 'export')).toBe(false)
    expect(read().artifacts.some(item => item.kind === 'timeline')).toBe(false)
    expect(files().filter(name => name.startsWith('timeline-'))).toEqual([])
  }
  async function expectScript() {
    await waitForProduction(() => read().status !== 'running')
    const run = read()
    expect({ status: run.status, arrangements }).toEqual({ status: 'awaiting_script_review', arrangements: [] })
    const scripts = run.artifacts.filter(item => item.kind === 'script')
    expect(scripts).toHaveLength(1)
    expect(service.readScriptDraft(projectId, runId, scripts[0].artifactId).content).toBe(draft.text)
    expect(files().filter(name => name.startsWith('script-'))).toEqual(['script-v1.json'])
    const events = repository.readEvents(projectId, runId)
    expect(events.filter(event => event.type === 'plan.proposed')).toHaveLength(1)
    expect(events.filter(event => event.type === 'skill.loaded')).toHaveLength(1)
    expectNoRoughCut()
  }
  return { root, repository, service, read, command, write, choose, resume, reopen, calls, expectScript, expectNoRoughCut }
}

describe('brand.promo script recovery (#161)', () => {
  const resumeMatrix = ['reopen', 'resume'] as const
  it.each(resumeMatrix)('%s retries a disconnected planner at the chosen direction', async (entry) => {
    let open = false
    const run = await promo(async () => {
      if (!open) throw new Error('窗口已关')
      return draft
    })
    await run.choose()
    await waitForProduction(() => run.read().status === 'needs_attention')
    expect(run.read()).toMatchObject({ stageId: 'direction', jobs: [] })
    expect(run.read().artifacts.map(item => item.kind)).toEqual(['brief', 'direction'])
    open = true
    await run[entry]()
    await run.expectScript()
    expect(run.calls).toEqual(['production.plan-directions', 'production.plan-script', 'production.plan-script'])
  })

  it('coalesces recovery before a pending planner disconnects into one retry', async () => {
    let disconnect!: () => void
    const pending = new Promise<void>(resolve => { disconnect = resolve })
    let attempts = 0
    const run = await promo(async () => {
      if (++attempts > 1) return draft
      await pending
      throw Object.assign(new Error('Document replaced'), { name: 'RendererUnavailableError' })
    })
    await run.choose()
    await run.reopen()
    await run.resume()
    expect(attempts).toBe(1)
    disconnect()
    await run.expectScript()
    expect(attempts).toBe(2)
  })

  async function queueScriptRetry() {
    let fail!: (error: Error) => void
    const pending = new Promise<never>((_, reject) => { fail = reject })
    let attempts = 0
    const run = await promo(() => ++attempts === 1 ? pending : Promise.resolve(draft))
    const { run: active } = run.write('gate.decide', direction)
    const original = run.service.proposeScript(active)
    await run.reopen()
    expect(attempts).toBe(1)
    return { run, active, original, fail }
  }

  it('keeps a queued retry when an overlapping planner records a retryable failure first', async () => {
    const { run, active, original, fail } = await queueScriptRetry()
    const overlap = createProductionRunService({
      repository: run.repository, projectRootResolver: () => run.root,
      requestRenderer: async () => { throw Object.assign(new Error('Busy'), { retryable: true }) },
    })
    await overlap.proposeScript(active)
    expect(run.read().status).toBe('needs_attention')
    expect(run.read().stages.find(stage => stage.stageId === 'script')).toMatchObject({ retryable: true })
    fail(new Error('窗口已关'))
    await original
    await run.expectScript()
    expect(run.calls).toEqual(['production.plan-directions', 'production.plan-script', 'production.plan-script'])
  })

  it('uses the queued reopen when the original window had another project open', async () => {
    const { run, original, fail } = await queueScriptRetry()
    fail(new ProjectNotOpenInWindowError('Project not open here'))
    await original
    await run.expectScript()
    expect(run.calls).toEqual(['production.plan-directions', 'production.plan-script', 'production.plan-script'])
  })

  it('retries a cut stream on the next reopen without replaying the queued request', async () => {
    const { run, original, fail } = await queueScriptRetry()
    fail(new Error(PI_STREAM_CUT_MESSAGE))
    await original
    expect(run.read().status).toBe('needs_attention')
    expect(run.read().stages.find(stage => stage.stageId === 'script')).toMatchObject({ retryable: true })
    expect(run.calls).toEqual(['production.plan-directions', 'production.plan-script'])
    await run.reopen()
    await run.expectScript()
    expect(run.calls).toEqual(['production.plan-directions', 'production.plan-script', 'production.plan-script'])
  })

  it('reopens a legacy failure but waits for manual resume after a permanent planning failure', async () => {
    let fixed = false
    const run = await promo(async () => {
      if (!fixed) throw Object.assign(new Error('Network access disabled by policy'), { retryable: false })
      return draft
    })
    run.write('gate.decide', direction)
    run.write('run.status', { status: 'needs_attention', reason: 'failed' })
    await run.reopen()
    await waitForProduction(() => run.read().status === 'needs_attention')
    const failed = run.read()
    fixed = true
    await run.reopen()
    await run.reopen()
    expect(run.calls).toEqual(['production.plan-directions', 'production.plan-script'])
    expect(run.read().revision).toBe(failed.revision)
    expect(failed.stages.find(stage => stage.stageId === 'script')).toMatchObject({ retryable: false })
    await run.resume()
    await run.expectScript()
    expect(run.read().stages.find(stage => stage.stageId === 'script')).not.toHaveProperty('retryable')
    expect(run.calls).toEqual(['production.plan-directions', 'production.plan-script', 'production.plan-script'])
  })

  it('keeps the valid reply when the window closes and the run revision changes during commit', async () => {
    let reply!: (value: typeof draft) => void
    const pending = new Promise<typeof draft>(resolve => { reply = resolve })
    let open = true
    const run = await promo(() => open ? pending : Promise.reject(new Error('窗口已关')))
    await run.choose()
    await run.resume()
    reply(draft)
    open = false
    // The planner has answered. Change the revision while skill evidence is loading.
    await Promise.resolve()
    await run.service.command(projectId, runId, run.command('policy.refresh', {}))
    await run.expectScript()
    await run.reopen()
    expect(run.calls).toEqual(['production.plan-directions', 'production.plan-script'])
  })

  it('ignores a late overlapping reply without replacing the committed script', async () => {
    let finish!: () => void
    const pending = new Promise<void>(resolve => { finish = resolve })
    const run = await promo(async () => draft)
    const { run: active } = await run.choose()
    const retry = createProductionRunService({
      repository: run.repository, projectRootResolver: () => run.root,
      requestRenderer: async () => { await pending; return { text: 'Late retry' } },
    })
    const overlap = retry.proposeScript(active)
    await run.expectScript()
    finish()
    await overlap
    await run.expectScript()
  })

  it('accepts a valid reply even if an overlapping planner reported a disconnect first', async () => {
    let disconnect!: () => void
    const pending = new Promise<void>(resolve => { disconnect = resolve })
    const run = await promo(async () => { await pending; throw new Error('窗口已关') })
    const { run: active } = await run.choose()
    const retry = createProductionRunService({
      repository: run.repository, projectRootResolver: () => run.root,
      requestRenderer: async () => {
        disconnect()
        await waitForProduction(() => run.read().status === 'needs_attention')
        return draft
      },
    })
    await retry.proposeScript(active)
    await run.expectScript()
  })

  it.each(['generate', 'assemble'])('blocks %s recovery without any adopted shot IDs', async (stageId) => {
    const run = await promo(async () => draft)
    // Persist a run already at the downstream checkpoint, bypassing the direction hook.
    run.write('gate.decide', direction)
    run.write('run.stage', { stageId })
    if (stageId === 'assemble') {
      const qa = run.read().stages.find(stage => stage.stageId === 'qa')
      run.write('stage.upsert', { stage: { ...qa, status: 'completed' } })
    }
    await run.reopen()
    await waitForProduction(() => run.read().status !== 'running')
    run.expectNoRoughCut()
    expect(run.read().status).toBe('needs_attention')
    expect(run.read().stages.find(stage => stage.stageId === 'generate')?.status).not.toBe('completed')
  })

  function seedAdoptedShot(run: Awaited<ReturnType<typeof promo>>) {
    run.write('gate.decide', direction)
    run.write('run.stage', { stageId: 'generate' })
    const now = new Date().toISOString()
    run.write('job.add', { job: {
      jobId: 'shot', stageId: 'generate', nodeId: 'node', status: 'adopted', attempt: 1,
      provider: 'local', model: 'demo-video', idempotencyKey: 'shot', createdAt: now, updatedAt: now,
    } })
  }

  it('checks again at assembly if the last adopted node disappears during QA', async () => {
    const run = await promo(async () => draft, async () => {
      run.write('job.patch', { jobId: 'shot', patch: { nodeId: '' } })
      return { reviewedShotIds: ['node'] }
    })
    seedAdoptedShot(run)
    await run.reopen()
    await waitForProduction(() => run.read().status !== 'running')
    expect(run.calls).toEqual(['production.plan-directions', 'production.verify-shots'])
    expect(run.read().status).toBe('needs_attention')
    run.expectNoRoughCut()
  })

  it('discards the arrangement when the last adopted shot detaches while arrange is pending', async () => {
    let finish!: () => void
    const pending = new Promise<void>(resolve => { finish = resolve })
    const run = await promo(async () => draft, async () => ({ reviewedShotIds: ['node'] }), async () => {
      await pending
      return { arranged: true }
    })
    seedAdoptedShot(run)
    await run.reopen()
    await waitForProduction(() => run.calls.includes('production.arrange'))
    run.write('plan.detach-shot-nodes', { nodeIds: ['node'] })
    finish()
    await waitForProduction(() => run.read().status !== 'running')
    expect(run.read().status).toBe('needs_attention')
    run.expectNoRoughCut([['node']])
  })

  it('offers the first script for review after uninterrupted direction approval', async () => {
    const run = await promo(async () => draft)
    await run.choose()
    await run.expectScript()
    expect(run.calls).toEqual(['production.plan-directions', 'production.plan-script'])
  })
})
