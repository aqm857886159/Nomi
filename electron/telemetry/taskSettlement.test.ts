import { describe, expect, it, vi } from 'vitest'
import { SETTLED_TASKS, isTaskSettledProps } from '../shared/contracts/taskSettlement'
import { generationIdentity, projectDomainProblem } from '../shared/observability/errorTaxonomy'
import { PreSendError } from '../shared/generationDefiniteSendRefusal'
import { VendorRequestError } from '../shared/vendorFailure'
import type { TaskResult } from '../runtime'
import type { TaskRequest } from '../taskTypes'
import { SubmissionNotDispatchedError, SubmissionReceiptUnknownError } from '../productionRun/submissionOutbox'
import { observeGenerationSubmission, observeGenerationSubmit, recordPreSendRefusal, settleGenerationCancellation, settleGenerationPoll } from '../tasks/generationSettlement'
import { recordTaskSettlement } from './taskSettlement'

const { record, logWarnMock } = vi.hoisted(() => ({ record: vi.fn(), logWarnMock: vi.fn() }))
vi.mock('electron', () => ({ app: { getVersion: () => '0.25.1' } }))
vi.mock('./telemetryOutbox', () => ({ recordTelemetryEvent: record }))
vi.mock('../logging/logger', () => ({ logWarn: (...args: unknown[]) => logWarnMock(...args) }))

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

  it('records main-process direct submissions and group-request refusals that never registered a task kind', async () => {
    record.mockClear()
    const refused = new PreSendError('reference-limit-exceeded', 'PRIVATE prompt', { max: '3', count: '5' })
    await expect(observeGenerationSubmission(async () => { throw new SubmissionNotDispatchedError(refused, 'never_reached_network') }, { taskMode: 'text_to_video' })).rejects.toThrow()
    recordPreSendRefusal('text_to_image', new PreSendError('api-key-missing', 'PRIVATE prompt'))
    recordPreSendRefusal('not-a-mode', refused)
    await vi.waitFor(() => expect(record).toHaveBeenCalledTimes(2))
    expect(record.mock.calls.map(([event]) => event.props).map(({ task, code }) => ({ task, code }))).toEqual([
      { task: 'video.generate', code: 'nomi.reference-limit-exceeded' }, { task: 'image.generate', code: 'nomi.api-key-missing' },
    ])
    expect(JSON.stringify(record.mock.calls)).not.toContain('PRIVATE')
  })

  it('settles once at the outer submissionOutbox boundary after 5xx rewrite, safe retry, connect_failed, and durable receipt recovery', async () => {
    record.mockClear()
    const request: TaskRequest = { kind: 'text_to_image', prompt: 'rain' }
    const result = (id: string, status: TaskResult['status']): TaskResult => ({ id, status, kind: request.kind, assets: [], raw: {} })
    const server503 = new VendorRequestError(
      'Provider request failed (HTTP 503): Upstream cluster overloaded',
      { vendorKey: 'acme', method: 'POST', url: 'https://api.example/v1/images/generations', httpStatus: 503, upstreamMsg: 'Upstream cluster overloaded', category: 'server', retryable: true },
      { httpStatus: 503, envelopeFailure: false, taskIdReturned: false },
    )
    const quota429 = new VendorRequestError(
      'Provider request failed (HTTP 429): Rate limit reached',
      { vendorKey: 'acme', method: 'POST', url: 'https://api.example/v1/images/generations', httpStatus: 429, upstreamMsg: 'Rate limit reached', category: 'quota', retryable: true },
      { httpStatus: 429, envelopeFailure: false, taskIdReturned: false },
    )

    // 1. 5xx rewritten to SubmissionReceiptUnknownError by outbox: must emit ONLY nomi.submission-unknown (never generation.server).
    await expect(
      observeGenerationSubmission(async () => {
        try {
          await observeGenerationSubmit(request, async () => { throw server503 })
        } catch (error) {
          throw new SubmissionReceiptUnknownError(error instanceof Error ? error.message : undefined)
        }
      }),
    ).rejects.toBeInstanceOf(SubmissionReceiptUnknownError)

    // 2. 429 provider_rejected re-thrown untouched: emits vendor / generation.quota once.
    await expect(
      observeGenerationSubmission(async () => observeGenerationSubmit(request, async () => { throw quota429 })),
    ).rejects.toBe(quota429)

    // 3. Safe retry on connect_failed then success: emits success ONCE (not failure + success).
    let attempts = 0
    await expect(
      observeGenerationSubmission(async () => {
        try {
          return await observeGenerationSubmit(request, async () => {
            attempts += 1
            if (attempts === 1) throw new SubmissionNotDispatchedError(new Error('connect ECONNREFUSED'), 'connect_failed')
            return result('retried-ok', 'succeeded')
          })
        } catch {
          return await observeGenerationSubmit(request, async () => result('retried-ok', 'succeeded'))
        }
      }),
    ).resolves.toMatchObject({ id: 'retried-ok', status: 'succeeded' })

    // 4. connect_failed exhausting retry: emits network / generation.network once via structured { code, reason }.
    await expect(
      observeGenerationSubmission(async () => {
        try {
          await observeGenerationSubmit(request, async () => { throw new Error('connect refused') })
        } catch {
          throw new SubmissionNotDispatchedError(new Error('Provider unreachable'), 'connect_failed')
        }
      }),
    ).rejects.toBeInstanceOf(SubmissionNotDispatchedError)

    // 5. Durable receipt recovered after transient download error: no premature failure; poll settles success once.
    await expect(
      observeGenerationSubmission(async () => {
        try {
          await observeGenerationSubmit(request, async () => { throw new Error('download interrupted') })
        } catch {
          return { providerTaskId: 'durable-sync-1' }
        }
        return { providerTaskId: 'unused' }
      }, { taskIdOf: (v) => v.providerTaskId }),
    ).resolves.toEqual({ providerTaskId: 'durable-sync-1' })
    settleGenerationPoll(result('durable-sync-1', 'succeeded'))

    await vi.waitFor(() => expect(record).toHaveBeenCalledTimes(5))
    const props = record.mock.calls.map(([envelope]) => envelope.props)
    expect(props).toEqual([
      expect.objectContaining({ task: 'image.generate', result: 'failure', class: 'unknown', code: 'nomi.submission-unknown' }),
      expect.objectContaining({ task: 'image.generate', result: 'failure', class: 'vendor', code: 'generation.quota' }),
      expect.objectContaining({ task: 'image.generate', result: 'success' }),
      expect.objectContaining({ task: 'image.generate', result: 'failure', class: 'network', code: 'generation.network' }),
      expect.objectContaining({ task: 'image.generate', result: 'success' }),
    ])
    expect(props.every(isTaskSettledProps)).toBe(true)
  })

  it('never leaks an unhandled rejection when detached telemetry recording fails and logWarn itself throws during teardown', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)
    try {
      record.mockImplementationOnce(() => { throw new Error('telemetry outbox closed') })
      logWarnMock.mockImplementationOnce(() => { throw new Error('No "logWarn" export on partial mock') })

      recordTaskSettlement('video.deconstruct', 100, { result: 'success' })
      await new Promise((resolve) => setTimeout(resolve, 20))

      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
      logWarnMock.mockReset()
      record.mockReset()
    }
  })
})
