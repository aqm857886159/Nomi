import type { DispatchContext } from './dispatcher'
import type { ProjectBinding } from '../shared/projectBinding'
import { RpcError, type RpcPublicErrorCode } from './rpcError'
import { readAutomationPolicySettings } from '../settings/automationPolicySettings'
import { projectMethodScope } from './projectSessionAuthority'

const PROJECT_SESSION_RETRY = 'Open a new project session and retry'

export function isTrustedGenerationHost(ctx: DispatchContext): boolean {
  const host = ctx.origin?.host
  return !!host && host !== 'external' && (ctx.trustedHosts?.() ?? readAutomationPolicySettings().trustedHosts).includes(host)
}

function errorCodeOf(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error
    ? String((error as { code?: unknown }).code ?? '') || undefined
    : undefined
}
export function leaseFailureCode(error: unknown): Extract<
  RpcPublicErrorCode,
  'lease_invalid' | 'project_scope_changed' | 'project_binding_stale' | 'lease_expired' | 'lease_revoked'
> {
  const code = errorCodeOf(error)
  const message = error instanceof Error ? error.message : ''
  if (code === 'project_binding_stale') return code
  if (code === 'project_scope_changed'
    && (/does not match (?:the )?current scope|scope is insufficient/i.test(message))) return code
  if (code === 'lease_expired' || code === 'lease_revoked') return code
  return 'lease_invalid'
}

function leasePublicError(error: unknown): RpcError {
  const code = leaseFailureCode(error)
  const message = code === 'lease_expired'
    ? 'Project session lease has expired'
    : code === 'lease_revoked'
      ? 'Project session lease has been revoked'
      : code === 'project_scope_changed'
        ? 'Project session lease does not authorize this project or capability'
        : code === 'project_binding_stale'
          ? 'Project binding is stale'
        : 'Project session lease is invalid'
  return new RpcError(message, 403, {
    code,
    nextAction: PROJECT_SESSION_RETRY,
    capability: 'project.session',
  })
}

function projectSessionOpenPublicError(error: unknown): RpcError {
  const code = errorCodeOf(error)
  if (code === 'lease_expired' || code === 'lease_revoked' || code === 'project_scope_changed'
    || code === 'project_binding_stale') {
    return leasePublicError(error)
  }
  if (code === 'lease_required') {
    return new RpcError('Project session request is invalid', 400, {
      code: 'lease_required',
      nextAction: 'Choose a project and open a new project session',
      capability: 'project.session',
    })
  }
  if (code === 'project_selection_denied') {
    return new RpcError('Project selection is not authorized', 403, {
      code,
      nextAction: 'Choose an authorized project in Nomi',
      capability: 'project.session',
    })
  }
  if (code === 'project_identity_unavailable') {
    return new RpcError('Project identity is unavailable', 503, {
      code,
      nextAction: 'Retry after the project identity is available',
      capability: 'project.session',
    })
  }
  return new RpcError('Project session is unavailable', 500, {
    code: 'project_session_unavailable',
    nextAction: 'Retry opening the project session',
    capability: 'project.session',
  })
}

export async function leasedProject(
  ctx: DispatchContext,
  params: Record<string, unknown>,
  scope: string,
): Promise<ProjectBinding> {
  const session = ctx.projectSession
  const leaseHandle = typeof params.leaseHandle === 'string' ? params.leaseHandle.trim() : ''
  if (!session || !leaseHandle) {
    throw new RpcError('A verified project-session lease is required', 403, {
      code: 'lease_required', nextAction: PROJECT_SESSION_RETRY, capability: 'project.session',
    })
  }
  try {
    const { projectId, immutableProjectUuid, projectGeneration } = await session.authority.verifyLease(leaseHandle, {
      connection: session.connection,
      ...(typeof params.projectId === 'string' && params.projectId.trim() ? { projectHint: params.projectId.trim() } : {}),
      scope,
    })
    return { projectId, immutableProjectUuid, projectGeneration }
  } catch (error) {
    throw leasePublicError(error)
  }
}

/**
 * The one check that a key opens only its own project, for methods that name a project in their params.
 * Internal calls carry neither a project session nor MCP identity and keep their own domain gates.
 * Returns the params without the transport handle and with the verified project id.
 */
export async function leasedProjectParams(
  method: string,
  params: Record<string, unknown>,
  ctx: DispatchContext,
): Promise<Record<string, unknown>> {
  if (!ctx.projectSession && !ctx.mcpCaller) return params
  const { leaseHandle: _transport, ...input } = params
  const binding = await leasedProject(ctx, params, projectMethodScope(method))
  // verifyLease checks the project hint. Keep projectId mandatory and use only the verified ID downstream.
  if (typeof input.projectId !== 'string' || input.projectId.trim() !== binding.projectId) {
    throw new RpcError('Project lease does not authorize this project', 403, { code: 'project_scope_changed' })
  }
  return { ...input, projectId: binding.projectId }
}

export async function openMcpSession(ctx: DispatchContext, params: Record<string, unknown>) {
  if (!ctx.projectSession) throw projectSessionOpenPublicError(undefined)
  try {
    const session = await ctx.projectSession.authority.open(params, ctx.projectSession.connection)
    return {
      ...session, client: ctx.origin?.host ?? 'external', trustedHost: isTrustedGenerationHost(ctx),
      approvalMode: ctx.approvalPolicy?.()?.mode ?? 'request',
      workflowHints: ['nomi_read(target="models") → nomi_read(target="model", model)', 'resources/list · prompts/list', 'Offer model variants, format, references and a quick draft or director playbook.'],
    }
  } catch (error) {
    throw projectSessionOpenPublicError(error)
  }
}
