/**
 * Structured error boundary shared by the local RPC client and MCP transport.
 *
 * 2026-09-21：`phase` 这一格随 env flag 与三段式 rollout 一起删除。序列化那一半在主进程 lane
 * 就已经不再写它，这里是解码那一半——留着等于永远收不到、也永远读不出来的一个字段，而下一个人
 * 会照着它以为「阶段」还是一个 Nomi 回答得出来的问题。
 */
import { sanitizeCapabilityErrorText } from '../shared/agentCapabilities/capabilityErrorProjection'
import { buildToolErrorOutcome } from './mcpToolErrorResults'
import type { GenerationProblem } from '../shared/generationProblem'

type RpcErrorWireDetails = Readonly<{
  message?: string
  code?: string
  derivedAction?: boolean
  errorCode?: string
  nextAction?: string
  problem?: GenerationProblem
  capability?: string
  details?: Readonly<Record<string, unknown>>
}>

type RpcErrorWirePayload = string | RpcErrorWireDetails

export class RpcTransportError extends Error {
  readonly code?: string
  readonly errorCode?: string
  readonly derivedAction?: boolean
  readonly nextAction?: string
  readonly problem?: GenerationProblem
  readonly capability?: string
  readonly details?: Readonly<Record<string, unknown>>

  constructor(message: string, details: RpcErrorWireDetails) {
    super(message)
    this.name = 'RpcTransportError'
    this.code = details.code
    this.errorCode = details.errorCode ?? details.code
    this.derivedAction = details.derivedAction
    this.nextAction = details.nextAction
    this.problem = details.problem
    this.capability = details.capability
    this.details = details.details
  }
}

/** Serialize local RPC failures without dropping the typed policy recovery contract. */
export function rpcErrorWirePayload(error: unknown): RpcErrorWirePayload {
  const { outcome } = buildToolErrorOutcome('rpc', error)
  const message = outcome.message
  if (!outcome.errorCode) {
    // Legacy plain errors remain strings. A suppressed diagnostic needs explicit recovery.
    const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
    if (message === raw && sanitizeCapabilityErrorText(raw) === raw) return message
  }
  const supplied = error && typeof error === 'object' && 'nextAction' in error && error.nextAction === outcome.nextAction
    && !('derivedAction' in error && error.derivedAction)
  return {
    ...(!supplied ? { derivedAction: true } : {}),
    message, nextAction: outcome.nextAction,
    ...(outcome.problem ? { problem: outcome.problem } : {}),
    ...(outcome.errorCode ? { code: outcome.errorCode } : {}),
    ...(typeof outcome.capability === 'string' ? { capability: outcome.capability } : {}),
    ...(outcome.details ? { details: outcome.details as Record<string, unknown> } : {}),
  }
}

/** Preserve structured policy details when an RPC response crosses stdio. */
export function rpcErrorFromPayload(body: unknown, status: number): Error {
  const record = body && typeof body === 'object' && !Array.isArray(body)
    ? body as Record<string, unknown>
    : {}
  const rawError = record.error
  const details = rawError && typeof rawError === 'object' && !Array.isArray(rawError)
    ? rawError as RpcErrorWireDetails
    : record.errorDetails && typeof record.errorDetails === 'object' && !Array.isArray(record.errorDetails)
      ? record.errorDetails as RpcErrorWireDetails
      : null
  const message = typeof rawError === 'string'
    ? rawError
    : typeof details?.message === 'string' ? details.message : `RPC ${status}`
  const safe = rpcErrorWirePayload(details ? new RpcTransportError(message, details) : new Error(message))
  if (typeof safe !== 'string') return new RpcTransportError(safe.message!, safe)
  // The old wire encoding is a string. Restore the action when decoding without
  // changing the Error class that existing callers use to identify this case.
  const { outcome } = buildToolErrorOutcome('rpc', safe)
  return Object.assign(new Error(safe), { nextAction: outcome.nextAction, derivedAction: true })
}
