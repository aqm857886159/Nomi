export type AcpTransitionKind = 'reuse' | 'switch_model_in_session' | 'restart_and_resume' | 'create_with_handoff' | 'reject'
export type AcpTransitionState = {
  driver: string; continuationKey: string; model?: string
  supportsInSessionModelSwitch?: boolean; supportsResume?: boolean; locked?: boolean
}
export type AcpTransitionTarget = { driver: string; continuationKey: string; model?: string; allowed?: boolean }
export type AcpTransitionDecision = { kind: AcpTransitionKind; reason: string }

/** Pure 5-state session transition policy (T3 Code ProviderSessionTransitionPolicy). */
export function decideAcpSessionTransition(current: AcpTransitionState | null, next: AcpTransitionTarget): AcpTransitionDecision {
  if (next.allowed === false) return { kind: 'reject', reason: 'target-not-allowed' }
  if (current?.locked) return { kind: 'reject', reason: 'session-locked' }
  if (!current) return { kind: 'create_with_handoff', reason: 'no-active-session' }
  if (current.driver !== next.driver || current.continuationKey !== next.continuationKey) {
    return { kind: 'create_with_handoff', reason: 'driver-or-thread-changed' }
  }
  if (current.model === next.model) return { kind: 'reuse', reason: 'unchanged' }
  if (current.supportsInSessionModelSwitch) return { kind: 'switch_model_in_session', reason: 'model-changed' }
  return current.supportsResume !== false
    ? { kind: 'restart_and_resume', reason: 'model-requires-restart' }
    : { kind: 'create_with_handoff', reason: 'resume-unsupported' }
}
