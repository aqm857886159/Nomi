import { desktopT } from '../desktopStrings'
import { describe, expect, it, vi, type MockedFunction } from 'vitest'

import { handleSemanticGenerationGate, waitForOperation } from './mcpSemanticGenerationFlow'
import type { SemanticGenerationFlowDependencies } from './mcpSemanticGenerationFlow'
import type { GenerationGateChallengeProjection, GenerationGateConfirmation } from './mcpProtocol'

const challenge: GenerationGateChallengeProjection = {
  challengeId: 'challenge-1',
  model: 'fixture-model',
  costScope: 'generation_submit',
  maximumCost: 6,
  currency: 'CNY',
  expiresAt: '2026-09-04T00:10:00.000Z',
  handoff: { contractHash: 'digest-1', challengeToken: 'opaque-token' },
}

const confirmation: GenerationGateConfirmation = {
  challengeId: challenge.challengeId,
  confirmed: true,
  surface: 'client',
  nextAction: 'in_client',
  receiptId: 'receipt-1',
  receiptToken: 'receipt-token-1',
}

type InvokeMock = MockedFunction<SemanticGenerationFlowDependencies['invoke']>

function dependencies(overrides: Partial<{
  invoke: InvokeMock
  requestConfirmation: (received: GenerationGateChallengeProjection, signal?: AbortSignal) => Promise<GenerationGateConfirmation>
  locale: () => 'zh-CN' | 'en'
}> = {}) {
  const invoke = vi.fn<SemanticGenerationFlowDependencies['invoke']>(async (method, _params, _signal) => {
    if (method === 'nomi_request_generation_gate') return challenge
    if (method === 'nomi_decide_generation_gate') return { operationId: 'op-1', leaseHandle: 'lease-submit' }
    return { operationId: 'op-1', nextAction: 'observe' }
  })
  const requestConfirmation = vi.fn(async () => confirmation)
  const reply = vi.fn()
  const activeInvoke = overrides.invoke ?? invoke
  const activeRequestConfirmation = overrides.requestConfirmation ?? requestConfirmation
  return {
    invoke: activeInvoke,
    requestConfirmation: activeRequestConfirmation,
    buildResult: vi.fn((_toolName: string, _args: Record<string, unknown>, result: unknown) => result as Record<string, unknown>),
    reply,
    locale: overrides.locale ?? (() => 'en' as const),
    invokeSpy: activeInvoke,
    requestConfirmationSpy: activeRequestConfirmation,
  }
}

describe('semantic generation flow', () => {
  it('requests, confirms, decides, and starts the same operation with the receipt', async () => {
    const deps = dependencies()
    const signal = new AbortController().signal

    await handleSemanticGenerationGate('call-1', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-1', leaseHandle: 'lease-gate' }, deps, signal)

    expect(deps.invokeSpy.mock.calls.map(([method]) => method)).toEqual([
      'nomi_request_generation_gate',
      'nomi_decide_generation_gate',
      'nomi_start_generation',
    ])
    expect(deps.requestConfirmationSpy).toHaveBeenCalledWith(challenge, signal)
    expect(deps.invokeSpy.mock.calls[1]?.[1]).toMatchObject({
      operationId: 'op-1',
      contractHash: 'digest-1',
      receiptId: 'receipt-1',
      receiptToken: 'receipt-token-1',
    })
    expect(deps.invokeSpy.mock.calls[2]?.[1]).toMatchObject({
      operationId: 'op-1',
      leaseHandle: 'lease-submit',
      receiptId: 'receipt-1',
      receiptToken: 'receipt-token-1',
    })
    expect(deps.reply).toHaveBeenCalledTimes(1)
  })

  it('does not decide or start after a decline without a receipt', async () => {
    const deps = dependencies({
      requestConfirmation: vi.fn(async () => ({ ...confirmation, confirmed: false, receiptId: undefined, receiptToken: undefined })),
    })

    await handleSemanticGenerationGate('call-2', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-1' }, deps)

    expect(deps.invokeSpy).toHaveBeenCalledTimes(1)
    expect(deps.reply).toHaveBeenCalledWith('call-2', expect.objectContaining({
      isError: true,
      structuredContent: { nomiOutcome: expect.objectContaining({ errorCode: 'human_approval_required' }) },
    }))
  })

  it('uses the semantic public-challenge fallback while keeping the sealed handoff private', async () => {
    const invoke = vi.fn<SemanticGenerationFlowDependencies['invoke']>(async (method) => {
      if (method === 'nomi_request_generation_gate') return challenge
      if (method === 'nomi_decide_generation_gate') return { operationId: 'op-1' }
      return { operationId: 'op-1', nextAction: 'observe' }
    })
    const deps = dependencies({ invoke })

    await handleSemanticGenerationGate('call-public-fallback', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-1', leaseHandle: 'lease-gate' }, deps)

    expect(invoke).toHaveBeenCalledTimes(3)
    expect(invoke.mock.calls[1]?.[1]).toMatchObject({ contractHash: 'digest-1' })
    expect(invoke.mock.calls[2]?.[1]).toMatchObject({ leaseHandle: 'lease-gate' })
    const result = deps.reply.mock.calls[0]?.[1] as { challenge?: Record<string, unknown> }
    expect(result.challenge).toMatchObject({ challengeId: 'challenge-1', model: 'fixture-model' })
    expect(result.challenge).not.toHaveProperty('handoff')
  })

  it('does not invent a contract hash when a public challenge has no handoff', async () => {
    const invoke = vi.fn<SemanticGenerationFlowDependencies['invoke']>(async (method) => {
      if (method === 'nomi_request_generation_gate') return { ...challenge, handoff: undefined }
      if (method === 'nomi_decide_generation_gate') return { operationId: 'op-1' }
      return { operationId: 'op-1', nextAction: 'observe' }
    })
    const deps = dependencies({ invoke })

    await handleSemanticGenerationGate('call-no-handoff', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-1' }, deps)

    expect(invoke.mock.calls[1]?.[1]).toMatchObject({ contractHash: undefined })
    expect(deps.reply).toHaveBeenCalledTimes(1)
  })

  it('uses the localized boundary response for an unconfirmed semantic challenge', async () => {
    const deps = dependencies({
      locale: () => 'zh-CN',
      requestConfirmation: vi.fn(async () => ({ ...confirmation, confirmed: false, receiptId: undefined, receiptToken: undefined })),
    })

    await handleSemanticGenerationGate('call-zh-boundary', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-1' }, deps)

    expect(deps.reply).toHaveBeenCalledWith('call-zh-boundary', expect.objectContaining({
      content: [{ type: 'text', text: desktopT('spend.confirmInClient', {}, 'zh-CN') }],
      isError: true,
    }))
  })

  it('does not decide or start when a confirmed client returns no receipt', async () => {
    const deps = dependencies({
      requestConfirmation: vi.fn(async () => ({ ...confirmation, receiptId: undefined, receiptToken: undefined })),
    })

    await handleSemanticGenerationGate('call-boundary', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-1' }, deps)

    expect(deps.invokeSpy).toHaveBeenCalledTimes(1)
    expect(deps.reply).toHaveBeenCalledWith('call-boundary', expect.objectContaining({
      isError: true,
      structuredContent: { nomiOutcome: expect.objectContaining({ errorCode: 'human_approval_required' }) },
    }))
  })

  it('surfaces a downstream receipt_invalid error and never starts the provider task', async () => {
    const invoke = vi.fn<SemanticGenerationFlowDependencies['invoke']>(async (method) => {
      if (method === 'nomi_request_generation_gate') return challenge
      if (method === 'nomi_decide_generation_gate') {
        throw Object.assign(new Error('Approval receipt project revision does not match the current project'), { code: 'receipt_invalid' })
      }
      return { operationId: 'op-1', nextAction: 'observe' }
    })
    const deps = dependencies({ invoke })

    await expect(handleSemanticGenerationGate('call-receipt-invalid', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-1' }, deps))
      .rejects.toMatchObject({ code: 'receipt_invalid' })
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(invoke).not.toHaveBeenCalledWith('nomi_start_generation', expect.anything(), expect.anything())
  })

  it.each([
    ['cancel', Object.assign(new Error('request cancelled'), { name: 'AbortError' }), 'confirmation'],
    ['timeout', new Error('confirmation timeout'), 'confirmation'],
    ['network', new Error('loopback network unavailable'), 'request'],
  ])('does not start on %s failure', async (_label, failure, phase) => {
    const deps = phase === 'request'
      ? dependencies({ invoke: vi.fn(async () => { throw failure }) })
      : dependencies({ requestConfirmation: vi.fn(async () => { throw failure }) })

    await expect(handleSemanticGenerationGate('call-failure', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-1' }, deps))
      .rejects.toThrow(failure.message)
    expect(deps.invokeSpy).toHaveBeenCalledTimes(phase === 'request' ? 1 : 1)
    expect(deps.requestConfirmationSpy).toHaveBeenCalledTimes(phase === 'confirmation' ? 1 : 0)
  })
})

describe('bounded operation reads', () => {
  it.each(['failed', 'succeeded', 'needs_attention', 'cancelled'])('does not poll a terminal %s', async state => {
    const deps = dependencies()
    const result = { operation: { state } }
    expect(await waitForOperation(result, {}, 100, deps)).toBe(result)
    expect(deps.invokeSpy).not.toHaveBeenCalled()
  })

  it('returns the last known state at the deadline, even with a slow read', async () => {
    const invoke = vi.fn(() => new Promise<unknown>(() => {}))
    const result = { state: 'submitted' }
    expect(await waitForOperation(result, { projectId: 'p', operationId: 'op' }, 100, { invoke })).toBe(result)
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('stops observing on request cancellation without cancelling or restarting the operation', async () => {
    const deps = dependencies()
    const stop = new AbortController()
    const waiting = waitForOperation({ state: 'submitted', projectId: 'p', operationId: 'op' }, {}, 30000, deps, stop.signal)
    stop.abort()
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
    expect(deps.invokeSpy).not.toHaveBeenCalled()
  })

  it('returns latest submitted state instead of throwing when a follow-up poll fails transiently', async () => {
    const invoke = vi.fn(async () => {
      throw new Error('temporary loopback hiccup')
    })
    const initial = { projectId: 'proj-1', operationId: 'op-paid-1', leaseHandle: 'lease-1', state: 'submitted' }
    const result = await waitForOperation(initial, {}, 500, { invoke })
    expect(result).toBe(initial)
    expect(invoke).toHaveBeenCalledWith(
      'nomi_operation_read',
      { projectId: 'proj-1', leaseHandle: 'lease-1', operationId: 'op-paid-1' },
      expect.anything(),
    )
  })

  it('preserves the upgraded leaseHandle and operationId if nomi_start_generation fails after gate decision', async () => {
    const invoke = vi.fn<SemanticGenerationFlowDependencies['invoke']>(async (method) => {
      if (method === 'nomi_request_generation_gate') return challenge
      if (method === 'nomi_decide_generation_gate') return { operationId: 'op-1', leaseHandle: 'lease-upgraded-submit' }
      throw new Error('transient start timeout')
    })
    const deps = dependencies({ invoke })

    await handleSemanticGenerationGate(
      'call-start-err',
      'nomi_operation_gate',
      { phase: 'request' },
      { operationId: 'op-1', leaseHandle: 'lease-gate' },
      deps,
    )

    expect(deps.reply).toHaveBeenCalledWith('call-start-err', expect.objectContaining({
      isError: true,
      structuredContent: {
        nomiOutcome: expect.objectContaining({
          operationId: 'op-1',
          leaseHandle: 'lease-upgraded-submit', gateApproved: true, errorCode: 'generation_start_failed_after_approval',
          nextAction: 'reconcile_or_execute',
        }),
      },
    }))
  })
})

it.each([{ projectId: 'p' }, { operationId: 'o' }])('never polls an incomplete identity %j', async initial => {
  const deps = dependencies()
  expect(await waitForOperation(initial, {}, 20, deps)).toBe(initial)
  expect(deps.invoke).not.toHaveBeenCalled()
})

it('retains the latest observed operation across a second poll failure', async () => {
  const latest = { operationId: 'op', state: 'processing' }
  const invoke = vi.fn().mockResolvedValueOnce(latest).mockRejectedValueOnce(new Error('lease expired'))
  const observed = await waitForOperation({ operation: { projectId: 'p', operationId: 'op' } }, { leaseHandle: 'lease' }, 5000, { invoke })
  expect(observed).toBe(latest)
  expect(invoke).toHaveBeenCalledTimes(2)
  expect(invoke).toHaveBeenLastCalledWith('nomi_operation_read', { projectId: 'p', operationId: 'op', leaseHandle: 'lease' }, expect.anything())
})

it('propagates cancellation during a poll instead of returning a successful submission', async () => {
  const stop = new AbortController()
  const invoke = vi.fn(async () => {
    stop.abort()
    stop.signal.throwIfAborted()
  })
  await expect(waitForOperation({ projectId: 'p', operationId: 'op' }, {}, 500, { invoke }, stop.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(invoke).toHaveBeenCalledOnce()
})

it.each(['en', 'zh-CN'] as const)('reports a consumed approval and usable session on start failure in %s', async locale => {
  const invoke = vi.fn().mockResolvedValueOnce(challenge).mockResolvedValueOnce({})
    .mockRejectedValueOnce(Object.assign(new Error('do not forward opaque details'), { code: 'lease_expired' }))
  const deps = dependencies({ invoke, locale: () => locale })
  const built = { projectId: 'p', operationId: 'op', leaseHandle: 'existing' }
  await handleSemanticGenerationGate(1, 'nomi_operation_gate', {}, built, deps)
  const result = deps.reply.mock.calls[0][1]
  expect(result.structuredContent.nomiOutcome).toEqual({
    ...built, gateApproved: true, nextAction: 'reconcile_or_execute', capability: 'start_generation', errorCode: 'lease_expired',
  })
  expect(result.content[0].text).toMatch(locale === 'en' ? /do not approve/i : /不要再次批准/)
  expect(JSON.stringify(result)).not.toMatch(/opaque|receipt-token/)
  expect(invoke).toHaveBeenCalledTimes(3)
})

it('respects explicit cancellation during start', async () => {
  const stop = new AbortController()
  const invoke = vi.fn().mockResolvedValueOnce(challenge).mockResolvedValueOnce({}).mockImplementationOnce(async () => {
    stop.abort()
    stop.signal.throwIfAborted()
  })
  const deps = dependencies({ invoke })
  await expect(handleSemanticGenerationGate(1, 'nomi_operation_gate', {}, {}, deps, stop.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(deps.reply).not.toHaveBeenCalled()
})
