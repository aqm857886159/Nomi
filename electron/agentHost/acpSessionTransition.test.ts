import { describe, expect, it } from 'vitest'
import { decideAcpSessionTransition } from './acpSessionTransition'

describe('decideAcpSessionTransition (T3 Code 5-state policy)', () => {
  it('returns reuse when driver, continuationKey, and model are unchanged', () => {
    expect(decideAcpSessionTransition(
      { driver: 'codex', continuationKey: 'thread-1', model: 'gpt-5' },
      { driver: 'codex', continuationKey: 'thread-1', model: 'gpt-5' },
    )).toEqual({ kind: 'reuse', reason: 'unchanged' })
  })

  it('returns switch_model_in_session when only model changed and driver supports in-session switch', () => {
    expect(decideAcpSessionTransition(
      { driver: 'opencode', continuationKey: 'thread-1', model: 'm1', supportsInSessionModelSwitch: true },
      { driver: 'opencode', continuationKey: 'thread-1', model: 'm2' },
    )).toEqual({ kind: 'switch_model_in_session', reason: 'model-changed' })
  })

  it('returns restart_and_resume when model changed without in-session switch but resume is supported', () => {
    expect(decideAcpSessionTransition(
      { driver: 'codex', continuationKey: 'thread-1', model: 'm1', supportsResume: true },
      { driver: 'codex', continuationKey: 'thread-1', model: 'm2' },
    )).toEqual({ kind: 'restart_and_resume', reason: 'model-requires-restart' })
  })

  it('returns create_with_handoff when there is no session, driver/thread changed, or resume is unsupported', () => {
    expect(decideAcpSessionTransition(null, { driver: 'codex', continuationKey: 't1' })).toEqual({
      kind: 'create_with_handoff',
      reason: 'no-active-session',
    })
    expect(decideAcpSessionTransition(
      { driver: 'codex', continuationKey: 't1', model: 'm1' },
      { driver: 'claude-agent', continuationKey: 't1', model: 'm1' },
    )).toEqual({ kind: 'create_with_handoff', reason: 'driver-or-thread-changed' })
    expect(decideAcpSessionTransition(
      { driver: 'codex', continuationKey: 't1', model: 'm1', supportsResume: false },
      { driver: 'codex', continuationKey: 't1', model: 'm2' },
    )).toEqual({ kind: 'create_with_handoff', reason: 'resume-unsupported' })
  })

  it('returns reject when target is disallowed or active session is locked', () => {
    expect(decideAcpSessionTransition(
      { driver: 'codex', continuationKey: 't1', model: 'm1' },
      { driver: 'codex', continuationKey: 't1', model: 'm1', allowed: false },
    )).toEqual({ kind: 'reject', reason: 'target-not-allowed' })
    expect(decideAcpSessionTransition(
      { driver: 'codex', continuationKey: 't1', model: 'm1', locked: true },
      { driver: 'codex', continuationKey: 't1', model: 'm1' },
    )).toEqual({ kind: 'reject', reason: 'session-locked' })
  })
})
