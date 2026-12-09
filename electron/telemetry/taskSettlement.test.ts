import { describe, expect, it, vi } from 'vitest'
import { SETTLED_TASKS, isTaskSettledProps } from '../shared/contracts/taskSettlement'
import { generationIdentity, projectDomainProblem } from '../shared/observability/errorTaxonomy'
import type { TaskResult } from '../runtime'
import type { TaskRequest } from '../taskTypes'
import { observeGenerationSubmit, settleGenerationCancellation, settleGenerationPoll } from '../tasks/generationSettlement'

const { record } = vi.hoisted(() => ({ record: vi.fn() }))
vi.mock('electron', () => ({ app: { getVersion: () => '0.25.1' } }))
vi.mock('./telemetryOutbox', () => ({ recordTelemetryEvent: record }))

describe('task.settled', () => {
  it('admits only the exact success/cancelled/failure shapes and the taxonomy class paired with its own code', () => {
    expect([...SETTLED_TASKS].sort()).toEqual([
      'model.connect', 'image.generate', 'video.generate', 'sample.upscale', 'image.layers', 'video.deconstruct',
      'asset.import', 'video.export', 'agent.turn', 'app.update.check', 'app.update.download', 'app.update.install', 'app.session',
    ].sort())
    for (const task of SETTLED_TASKS) {
      const base = { task, durationBucket: '1-5s' }
      for (const result of ['success', 'cancelled']) {
        expect(isTaskSettledProps({ ...base, result })).toBe(true)
        expect(isTaskSettledProps({ ...base, result, ...projectDomainProblem('trajectory', 'tool_cancelled') })).toBe(result === 'cancelled')
      }
      for (const identity of [generationIdentity('content-policy'), generationIdentity('network'), generationIdentity('auth'),
        generationIdentity('server'), generationIdentity('local-processing'), generationIdentity('input'), generationIdentity('unknown')]) {
        const failure = { ...base, result: 'failure', ...identity }
        expect(isTaskSettledProps(failure)).toBe(true)
        expect(isTaskSettledProps({ ...failure, message: 'raw text' })).toBe(false)
      }
      for (const bad of [{ result: 'failure' }, { result: 'failure', class: 'ours', code: 'generation.auth' },
        { result: 'failure', class: 'network', code: 'unknown.unregistered' }, { result: 'cancel' }]) {
        expect(isTaskSettledProps({ ...base, ...bad })).toBe(false)
      }
    }
  })

  it('observes sync and async terminals once across repeated polls, pre-submit failures, and cancellation', async () => {
    const request: TaskRequest = { kind: 'text_to_video', prompt: '', extras: { archetype: { modeId: 'sample-final' } } }
    const result = (id: string, status: TaskResult['status']): TaskResult => ({ id, status, kind: request.kind, assets: [], raw: {} })
    const sync = result('sync', 'succeeded')
    expect(await observeGenerationSubmit(request, async () => sync)).toBe(sync)
    for (const id of ['done', 'cancel']) {
      await observeGenerationSubmit(request, async () => result(id, 'queued'))
      settleGenerationPoll(result(id, 'running'))
      if (id === 'cancel') settleGenerationCancellation(id)
      settleGenerationPoll(result(id, 'succeeded'))
      settleGenerationPoll(result(id, 'succeeded'))
    }
    const error = { ...projectDomainProblem('nomi', 'asset-invalid'), raw: '/Users/alice/private' }
    await expect(observeGenerationSubmit(request, async () => { throw error })).rejects.toBe(error)
    await vi.waitFor(() => expect(record.mock.calls.map(([event]) => event.props.result).sort()).toEqual(['cancelled', 'failure', 'success', 'success']))
    const events = record.mock.calls.map(([envelope]) => envelope.props)
    expect(events.map(event => event.result).sort()).toEqual(['cancelled', 'failure', 'success', 'success'])
    expect(events.every(event => event.task === 'sample.upscale' && isTaskSettledProps(event))).toBe(true)
    expect(events.find(event => event.result === 'failure')).toMatchObject({ class: 'user', code: 'nomi.asset-invalid' })
  })
})
