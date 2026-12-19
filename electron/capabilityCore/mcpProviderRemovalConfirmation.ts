import { isJsonRecord } from '../jsonUtils'
import type { ElicitationClient } from './mcpElicitation'
import type { ResultLocale } from './mcpToolResults'
import {
  normalizeRemovalScope, PROVIDER_REMOVAL_METHODS, removalFailure, removalScopeDigest, isRemovalFailure,
  type RemovalScope,
} from './modelOnboarding/removalContract'

function confirmation(scope: RemovalScope, locale: ResultLocale) {
  const vendor = JSON.stringify(scope.vendorKey)
  const models = scope.scopeKind === 'models' ? scope.modelKeys.map(key => JSON.stringify(key)).join(', ') : null
  return locale === 'en' ? {
    title: 'Confirm permanent deletion',
    message: models !== null
      ? `Permanently delete only these models from ${vendor}? ${models}. Keep the connection and its saved keys.`
      : `Permanently delete the entire connection ${vendor}, all its models and all its saved API keys?`,
    description: 'This cannot be undone. Check the box only if you approve this deletion.',
  } : {
    title: '确认永久删除',
    message: models !== null
      ? `永久删除 ${vendor} 的这些模型吗？${models}。保留连接和已存密钥。`
      : `永久删除连接 ${vendor}、它的全部模型和已保存的全部 API 密钥吗？`,
    description: '删除后无法撤销。只有同意本次删除才勾选。',
  }
}

/** One tool call, one human question. The private challenge and receipt never enter the tool result. */
export async function handleProviderRemovalConfirmation(
  request: Record<string, unknown>,
  invoke: (method: string, params: Record<string, unknown>) => Promise<unknown>,
  elicitation: ElicitationClient,
  locale: ResultLocale,
  signal: AbortSignal,
) {
  const { challenge, approve, execute } = PROVIDER_REMOVAL_METHODS
  if (signal.aborted) return removalFailure('cancelled')
  // Check freshness before asking. Even an old client can learn that its target no longer exists.
  const pending = await invoke(challenge, request)
  if (isRemovalFailure(pending)) return pending
  if (!isJsonRecord(pending) || typeof pending.challengeToken !== 'string' || typeof pending.expiresAt !== 'number') {
    return removalFailure('approval_required')
  }
  const scope = normalizeRemovalScope(request, pending.expiresAt)
  if (!scope || removalScopeDigest(scope) !== pending.scopeDigest) return removalFailure('invalid_scope')
  if (signal.aborted) return removalFailure('cancelled')
  const timeoutMs = scope.expiresAt - Date.now()
  if (timeoutMs <= 0) return removalFailure('expired')
  let decision
  try {
    decision = await elicitation.booleanConfirm({ ...confirmation(scope, locale), timeoutMs }, signal)
  } catch (error) {
    if (signal.aborted) return removalFailure('cancelled')
    throw error
  }
  if (signal.aborted) return removalFailure('cancelled')
  if (decision.action === 'timeout') return removalFailure('expired')
  if (!decision.supported || !decision.answer) return removalFailure('approval_required')

  const receipt = await invoke(approve, { challengeToken: pending.challengeToken, answer: decision.answer })
  if (isRemovalFailure(receipt)) return receipt
  if (signal.aborted) return removalFailure('cancelled')
  if (!decision.confirmed || !isJsonRecord(receipt) || typeof receipt.receiptToken !== 'string') {
    return removalFailure('approval_required')
  }
  return invoke(execute, { request, receiptToken: receipt.receiptToken })
}
