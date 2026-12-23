// C-4（MCP 真宿主实测 10-16）：用户在确认卡上点了「拒绝 / 取消」，工具结果必须是一个明确的终态，
// 不能还写「请确认这次生成」——否则 Agent 分不清「用户拒绝了」和「还没确认」，会反复催问。
import { describe, expect, it, vi } from 'vitest'

import { createGenerationGateConfirmation, type GenerationGateChallengeProjection } from './mcpGateConfirmation'
import { handleSemanticGenerationGate } from './mcpSemanticGenerationFlow'
import { handleTrustDowngrade } from './mcpTrustDowngrade'

const challenge: GenerationGateChallengeProjection = {
  challengeId: 'challenge-1', model: 'fixture-model', costScope: 'single-shot', maximumCost: null, unknownShotCount: 1,
  currency: 'CNY', expiresAt: '2099-01-01T00:00:00.000Z', handoff: { contractHash: 'digest-1', clientAttestation: true },
}

function gate(options: {
  elicit?: { supported: boolean; confirmed?: boolean; action?: 'accept' | 'decline' | 'cancel' | 'timeout' }
  nomi?: boolean | { confirmed: boolean; declined?: boolean }
}) {
  return createGenerationGateConfirmation({
    transport: {
      isAppOpen: () => true,
      getAuthenticatedClient: () => (options.elicit ? 'codex' : null),
      ...(options.nomi === undefined ? {} : { confirmGenerationInNomi: vi.fn(async () => options.nomi as never) }),
    },
    clientSupportsElicitation: () => options.elicit !== undefined,
    elicitBooleanConfirm: vi.fn(async () => options.elicit ?? { supported: false }),
  }).requestGenerationConfirmation
}

describe('确认被拒绝是一个终态，且与「还没确认」可区分', () => {
  it('客户端拒绝、取消和确认超时分别报告', async () => {
    expect(await gate({ elicit: { supported: true, confirmed: false, action: 'decline' } })(challenge)).toMatchObject({ confirmed: false, denial: 'declined' })
    expect(await gate({ elicit: { supported: true, confirmed: false, action: 'cancel' } })(challenge)).toMatchObject({ confirmed: false, denial: 'cancelled' })
    expect(await gate({ elicit: { supported: true, confirmed: false, action: 'timeout' } })(challenge)).toMatchObject({ confirmed: false, denial: 'timeout' })
  })

  it('Nomi 兜底卡点了「取消」→ declined，渲染端不可用时没有 denial', async () => {
    expect(await gate({ nomi: { confirmed: false, declined: true } })(challenge)).toMatchObject({ confirmed: false, denial: 'declined' })
    const unanswered = await gate({ nomi: { confirmed: false } })(challenge)
    expect(unanswered.confirmed).toBe(false)
    expect(unanswered.denial).toBeUndefined()
  })
})

describe('拒绝后的工具结果不再要求确认', () => {
  it('生成门（ACP S1）：不再在工具调用内等待确认或返回拒绝，立即出卡并返回 operationId', async () => {
    const reply = vi.fn()
    const invoke = vi.fn(async () => ({ operationId: 'op-1', shots: ['s1'], nextAction: 'await_user' }))
    await handleSemanticGenerationGate('call-1', 'nomi_operation_gate', { phase: 'request' }, { operationId: 'op-1' }, {
      invoke,
      buildResult: vi.fn((_tool, _args, result) => result as Record<string, unknown>),
      reply,
      locale: () => 'zh-CN' as const,
    })
    expect(invoke).toHaveBeenCalledWith('nomi_present_generation_plan', { operationId: 'op-1' }, undefined)
    const result = reply.mock.calls[0]![1] as { content: Array<{ text: string }>; structuredContent: { nomiOutcome: Record<string, unknown> } }
    expect(result.structuredContent.nomiOutcome).toMatchObject({ operationId: 'op-1', nextAction: 'await_user' })
    expect(result.content[0]!.text).toContain('op-1')
  })

  it('同类入口：降到「不再逐镜问」被拒绝，同样是明确终态', async () => {
    const reply = vi.fn()
    await handleTrustDowngrade(
      { id: 'c', toolName: 'nomi_run_control', args: { action: 'set_trust', trustLevel: 'budget_only' }, built: { projectId: 'p', runId: 'r' }, routedMethod: 'production.control' },
      {
        invokeForRequest: vi.fn(async () => challenge),
        requestGenerationConfirmation: vi.fn(async () => ({ challengeId: 'challenge-1', confirmed: false, surface: 'client' as const, nextAction: 'wait_for_reconciliation' as const, denial: 'declined' as const })),
        reply,
        buildToolResultPayload: vi.fn(),
        locale: () => 'zh-CN',
      },
    )
    const result = reply.mock.calls[0]![1] as { structuredContent?: { nomiOutcome?: Record<string, unknown> } }
    expect(result.structuredContent?.nomiOutcome).toMatchObject({ denied: true, reason: 'declined', nextAction: 'stop' })
  })
})
