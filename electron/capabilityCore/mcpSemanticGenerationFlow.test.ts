import { describe, expect, it, vi, type MockedFunction } from 'vitest'

import { handleSemanticGenerationGate, waitForOperation } from './mcpSemanticGenerationFlow'
import type { SemanticGenerationFlowDependencies } from './mcpSemanticGenerationFlow'

type InvokeMock = MockedFunction<SemanticGenerationFlowDependencies['invoke']>

function dependencies(overrides: Partial<{
  invoke: InvokeMock
  locale: () => 'zh-CN' | 'en'
}> = {}) {
  const invoke = vi.fn<SemanticGenerationFlowDependencies['invoke']>(async (method) => {
    if (method === 'nomi_present_generation_plan') {
      return {
        projectId: 'project-1',
        operationId: 'op-1',
        shots: ['shot-1'],
        canvasLanding: { state: 'placed', nodes: [{ shotId: 'shot-1', nodeId: 'node-1' }], shotCount: 1 },
        nextAction: 'await_user',
      }
    }
    return { operationId: 'op-1', nextAction: 'observe' }
  })
  const reply = vi.fn()
  const activeInvoke = overrides.invoke ?? invoke
  return {
    invoke: activeInvoke,
    buildResult: vi.fn((_toolName: string, _args: Record<string, unknown>, result: unknown) => result as Record<string, unknown>),
    reply,
    locale: overrides.locale ?? (() => 'en' as const),
    invokeSpy: activeInvoke,
  }
}

describe('semantic generation flow (non-blocking ACP S1)', () => {
  it('presents the plan, reports placed nodes, and returns immediately with operationId', async () => {
    const deps = dependencies()
    const signal = new AbortController().signal

    await handleSemanticGenerationGate('call-1', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-1', leaseHandle: 'lease-gate' }, deps, signal)

    expect(deps.invokeSpy.mock.calls.map(([method]) => method)).toEqual(['nomi_present_generation_plan'])
    expect(deps.invokeSpy).toHaveBeenCalledWith('nomi_present_generation_plan', { operationId: 'op-1', leaseHandle: 'lease-gate' }, signal)
    expect(deps.reply).toHaveBeenCalledWith('call-1', expect.objectContaining({
      content: [{ type: 'text', text: expect.stringContaining('operationId: op-1') }],
      structuredContent: {
        nomiOutcome: expect.objectContaining({
          operationId: 'op-1',
          projectId: 'project-1',
          nextAction: 'await_user',
          shots: ['shot-1'],
          canvasLanding: { state: 'placed', nodes: [{ shotId: 'shot-1', nodeId: 'node-1' }], shotCount: 1 },
        }),
      },
    }))
  })

  it('uses localized zh-CN copy when the spend card is opened', async () => {
    const deps = dependencies({ locale: () => 'zh-CN' })

    await handleSemanticGenerationGate('call-zh', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-1' }, deps)

    const payload = deps.reply.mock.calls[0]?.[1] as { content: Array<{ text: string }> }
    expect(payload.content[0]?.text).toContain('已')
    expect(payload.content[0]?.text).toContain('op-1')
    expect(payload.content[0]?.text).toContain('1 个节点')
  })

  it.each(['en', 'zh-CN'] as const)('reports honest pending canvas landing status in %s when placement is not finished', async (locale) => {
    const invoke = vi.fn<SemanticGenerationFlowDependencies['invoke']>(async () => ({
      operationId: 'op-2',
      shots: ['s1', 's2'],
      canvasLanding: { state: 'not_placed', reason: 'project_closed' },
      nextAction: 'await_user',
    }))
    const deps = dependencies({ invoke, locale: () => locale })

    await handleSemanticGenerationGate('call-pending', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-2' }, deps)

    const payload = deps.reply.mock.calls[0]?.[1] as { content: Array<{ text: string }>; structuredContent: { nomiOutcome: Record<string, unknown> } }
    expect(payload.content[0]?.text).toContain('project_closed')
    expect(payload.content[0]?.text).toContain('op-2')
    expect(payload.structuredContent.nomiOutcome).toMatchObject({
      operationId: 'op-2',
      nextAction: 'await_user',
      canvasLanding: { state: 'not_placed', reason: 'project_closed' },
    })
  })

  it('returns observe immediately when direct-generation policy hands off the shots', async () => {
    const invoke = vi.fn<SemanticGenerationFlowDependencies['invoke']>(async () => ({
      operationId: 'op-direct',
      projectId: 'project-1',
      shots: ['s1'],
      canvasLanding: { state: 'placed', nodes: [{ shotId: 's1', nodeId: 'n1' }], shotCount: 1 },
      spendDecision: { decidedBy: 'policy:full_auto' },
      started: { handedToCanvas: ['s1'] },
      nextAction: 'observe',
    }))
    const deps = dependencies({ invoke, locale: () => 'en' })

    await handleSemanticGenerationGate('call-direct', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-direct' }, deps)

    const payload = deps.reply.mock.calls[0]?.[1] as { content: Array<{ text: string }>; structuredContent: { nomiOutcome: Record<string, unknown> } }
    expect(payload.content[0]?.text).toContain('direct-generation policy')
    expect(payload.structuredContent.nomiOutcome).toMatchObject({
      operationId: 'op-direct',
      nextAction: 'observe',
      spendDecision: { decidedBy: 'policy:full_auto' },
    })
  })

  it('propagates cancellation and host errors without replying or retrying', async () => {
    const failure = Object.assign(new Error('request cancelled'), { name: 'AbortError' })
    const deps = dependencies({ invoke: vi.fn(async () => { throw failure }) })

    await expect(handleSemanticGenerationGate('call-abort', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-1' }, deps))
      .rejects.toThrow('request cancelled')
    expect(deps.invokeSpy).toHaveBeenCalledTimes(1)
    expect(deps.reply).not.toHaveBeenCalled()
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

// Wait-for-operation tests remain intact below.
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


