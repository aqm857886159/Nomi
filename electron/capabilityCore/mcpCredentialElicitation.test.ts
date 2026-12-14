import { describe, expect, it, vi } from 'vitest'
import { runIntegrationCredentialElicitation } from './mcpCredentialElicitation'

const TICKET = {
  elicitationId: '550e8400-e29b-41d4-a716-446655440000',
  sessionId: 'integration-9',
  expiresAt: '2026-09-05T00:10:00.000Z',
  url: 'http://127.0.0.1:41234/integration-credential?t=' + 'a'.repeat(64),
  display: { name: 'APIMart', baseUrl: 'https://api.example.com', authType: 'bearer' },
}

function makeInvoke(states: string[]) {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  let index = 0
  const invoke = async (method: string, params: Record<string, unknown>) => {
    calls.push({ method, params })
    if (method === SETUP_METHOD) {
      // 2026-09-18（#754）：开场那一跳返回 §4.3 信封，会话投影在 `state` 里。
      return {
        ok: true,
        setupId: TICKET.sessionId,
        unverified: [{ claim: 'model_produces_output' }],
        state: { id: TICKET.sessionId, revision: 2, stage: 'needs_credential', credentialStatus: 'missing', credentialEntry: TICKET, credentialUiOpened: false },
      }
    }
    const status = states[Math.min(index++, states.length - 1)]
    return { id: TICKET.sessionId, revision: 3, stage: status === 'ready' ? 'draft' : 'needs_credential', credentialStatus: status }
  }
  return { invoke, calls }
}

const noWait = async () => {}
const SETUP_METHOD = 'model.onboarding.setup'
/** 回信是 §4.3 信封：会话投影在 `state` 里。 */
const state = (result: Record<string, unknown>) => result.state as Record<string, unknown>

describe('nomi_model_setup credential elicitation (MCP url mode)', () => {
  it('asks in url mode, waits for the real save, then notifies completion', async () => {
    const { invoke, calls } = makeInvoke(['missing', 'missing', 'ready'])
    const requestUrl = vi.fn(async () => ({ supported: true, action: 'accept' as const }))
    const notifyComplete = vi.fn()
    const outcome = await runIntegrationCredentialElicitation({
      built: { action: 'connect_provider', name: 'APIMart' },
      method: SETUP_METHOD,
      invoke,
      elicitation: { requestUrl, notifyComplete },
      wait: noWait,
    })
    expect(requestUrl).toHaveBeenCalledWith(
      expect.objectContaining({ elicitationId: TICKET.elicitationId, url: TICKET.url }),
      undefined,
    )
    // Consent is not completion: the session had to actually report a ready credential.
    expect(calls.filter((call) => call.method === 'integration.get')).toHaveLength(3)
    expect(notifyComplete).toHaveBeenCalledWith(TICKET.elicitationId, undefined)
    expect(outcome.kind).toBe('result')
    if (outcome.kind !== 'result') throw new Error('unreachable')
    expect(state(outcome.result).credentialStatus).toBe('ready')
    // The spent single-use URL never rides back out to the model.
    expect(state(outcome.result).credentialEntry).toBeUndefined()
    expect(JSON.stringify(outcome.result)).not.toContain('integration-credential')
  })

  it('keeps the flow alive with the manual route when the page never opened', async () => {
    // Codex CLI 0.153.4 declares url-mode and then declines every url elicitation without showing it
    // (measured 2026-09-06). Calling that "you cancelled it" and returning a tool error left the user
    // blamed for something they never saw, with no next step.
    const { invoke } = makeInvoke(['missing'])
    const outcome = await runIntegrationCredentialElicitation({
      built: { action: 'connect_provider', name: 'APIMart' },
      method: SETUP_METHOD,
      invoke,
      elicitation: { requestUrl: async () => ({ supported: true, action: 'decline' as const }), notifyComplete: vi.fn() },
      wait: noWait,
    })
    expect(outcome.kind).toBe('result')
    if (outcome.kind !== 'result') throw new Error('unreachable')
    const entry = state(outcome.result).credentialEntry as { mode: string; reason: string; instructions: string }
    expect(entry).toMatchObject({ mode: 'manual', reason: 'not_opened' })
    expect(entry.instructions).toMatch(/设置|Settings/)
    expect(entry.instructions).not.toMatch(/超时|timed out/)
    // The one-time ticket is never handed back out, decline or not.
    expect(JSON.stringify(outcome.result)).not.toContain('integration-credential')
  })

  it('gives up with the manual path when the page is never completed', async () => {
    const { invoke } = makeInvoke(['missing'])
    const outcome = await runIntegrationCredentialElicitation({
      built: { action: 'connect_provider', name: 'APIMart' },
      method: SETUP_METHOD,
      invoke,
      elicitation: { requestUrl: async () => ({ supported: true, action: 'accept' as const }), notifyComplete: vi.fn() },
      wait: noWait,
      waitMs: 0,
    })
    expect(outcome.kind).toBe('error')
  })

  it('withholds the URL from a client that cannot present it, and points at Nomi instead', async () => {
    const { invoke } = makeInvoke(['missing'])
    const outcome = await runIntegrationCredentialElicitation({
      built: { action: 'connect_provider', name: 'APIMart' },
      method: SETUP_METHOD,
      invoke,
      elicitation: { requestUrl: async () => ({ supported: false }), notifyComplete: vi.fn() },
      wait: noWait,
    })
    expect(outcome.kind).toBe('result')
    if (outcome.kind !== 'result') throw new Error('unreachable')
    expect(state(outcome.result).stage).toBe('needs_credential')
    expect(state(outcome.result).credentialEntry).toEqual({ mode: 'manual', instructions: expect.stringMatching(/设置|Settings/) })
    expect(JSON.stringify(outcome.result)).not.toContain('127.0.0.1')
  })

  it('says to start Nomi when the owning process cannot reach a GUI', async () => {
    const { invoke } = makeInvoke(['missing'])
    const outcome = await runIntegrationCredentialElicitation({
      built: { action: 'connect_provider', name: 'APIMart' },
      method: SETUP_METHOD,
      invoke,
      elicitation: { requestUrl: async () => ({ supported: false }), notifyComplete: vi.fn() },
      locale: 'en',
      wait: noWait,
    })
    expect(outcome.kind).toBe('result')
    if (outcome.kind !== 'result') throw new Error('unreachable')
    expect((state(outcome.result).credentialEntry as { instructions: string }).instructions).toMatch(/Nomi is not running/)
  })

  it('tells form-only clients that the Nomi window is already on the provider page', async () => {
    const { invoke } = makeInvoke(['missing'])
    const wrappedInvoke = async (method: string, params: Record<string, unknown>) => {
      const value = await invoke(method, params) as Record<string, unknown>
      // `credentialUiOpened` 住在信封的 state 里（与其它会话字段同处）。
      return method === SETUP_METHOD
        ? { ...value, state: { ...(value.state as Record<string, unknown>), credentialUiOpened: true } }
        : value
    }
    const outcome = await runIntegrationCredentialElicitation({
      built: { action: 'connect_provider', name: 'APIMart' },
      method: SETUP_METHOD,
      invoke: wrappedInvoke,
      elicitation: { requestUrl: async () => ({ supported: false }), notifyComplete: vi.fn() },
      wait: noWait,
    })
    expect(outcome.kind).toBe('result')
    if (outcome.kind !== 'result') throw new Error('unreachable')
    expect((state(outcome.result).credentialEntry as { instructions: string }).instructions).toMatch(/窗口已经打开|window is open/)
  })
  it.each(['timeout', 'client_error'] as const)('keeps the manual path and reports %s without the URL', async (action) => {
    const { invoke } = makeInvoke(['missing'])
    const outcome = await runIntegrationCredentialElicitation({
      built: { action: 'connect_provider' }, method: SETUP_METHOD, invoke, locale: 'en',
      elicitation: { requestUrl: async () => ({ supported: true, action }), notifyComplete: vi.fn() },
    })
    if (outcome.kind !== 'result') throw new Error('expected the manual route')
    expect(state(outcome.result).credentialEntry).toMatchObject({
      mode: 'manual', reason: action,
      instructions: expect.stringContaining(action === 'timeout' ? 'timed out' : 'client could not complete'),
    })
    expect(JSON.stringify(outcome.result)).not.toContain('127.0.0.1')
  })
})
