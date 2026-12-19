// Shared with the bare Node launcher. No catalog access or approval authority in this module.
import { createHash } from 'node:crypto'
import { MODEL_ONBOARDING_REMOVE_CAPABILITY, modelRemoveInputSchema } from '../../shared/agentCapabilities/modelOnboarding'

const execute = MODEL_ONBOARDING_REMOVE_CAPABILITY.id
export const PROVIDER_REMOVAL_METHODS = {
  challenge: `${execute}.challenge`,
  approve: `${execute}.approve`,
  execute,
} as const

export type RemovalMethod = typeof PROVIDER_REMOVAL_METHODS[keyof typeof PROVIDER_REMOVAL_METHODS]
export function isProviderRemovalMethod(method: string): method is RemovalMethod {
  return Object.values(PROVIDER_REMOVAL_METHODS).some(value => method === value)
}

export type RemovalScope = Readonly<{
  vendorKey: string
  catalogFingerprint: string
  expiresAt: number
} & ({ scopeKind: 'models'; modelKeys: readonly [string, ...string[]] } | { scopeKind: 'connection' })>

export function normalizeRemovalScope(input: unknown, expiresAt: number): RemovalScope | null {
  if (!input || typeof input !== 'object') return null
  const parsed = modelRemoveInputSchema.safeParse(input)
  if (!parsed.success || !Number.isSafeInteger(expiresAt)) return null
  const { vendorKey, modelKeys, ifUnchanged } = parsed.data
  const base = { vendorKey, catalogFingerprint: ifUnchanged, expiresAt }
  // The schema trims IDs. Never filter an invalid member into a smaller (or empty) list.
  const unsafe = (id: string) => /[\p{Cc}\p{Bidi_Control}]/u.test(id)
  if (unsafe(vendorKey)) return null
  if (modelKeys === undefined) {
    if (Object.hasOwn(input, 'modelKeys')) return null
    return { ...base, scopeKind: 'connection' }
  }
  if (modelKeys.some(unsafe)) return null
  const [first, ...rest] = [...new Set(modelKeys)].sort()
  if (!first) return null
  return { ...base, scopeKind: 'models', modelKeys: [first, ...rest] }
}

export function removalScopeDigest(scope: RemovalScope): string {
  return createHash('sha256').update(JSON.stringify([
    execute, scope.vendorKey, scope.scopeKind, scope.scopeKind === 'models' ? scope.modelKeys : null,
    scope.catalogFingerprint, scope.expiresAt,
  ])).digest('hex')
}

const failures = {
  stale_fingerprint: ['The catalog changed. Nothing was removed.', 'Call nomi_read target=models again, review the current rows and request fresh confirmation.'],
  not_found: ['The connection or at least one requested model does not exist.', 'Call nomi_read target=models and check every ID against the same connection.'],
  invalid_scope: ['The requested removal scope is invalid.', 'Use vendorKey and ifUnchanged from nomi_read target=models. Supply a nonempty list of exact modelKeys for a subset. Omit modelKeys only to remove the entire connection and its saved keys.'],
  approval_required: ['Permanent removal needs separate human approval.', 'Use a connected MCP client with form elicitation, or remove the items in Nomi Settings.'],
  declined: ['The user declined removal. Nothing was deleted.', 'Stop and wait for new instructions from the user.'],
  cancelled: ['Removal was cancelled. Nothing was deleted.', 'Stop and wait for new instructions from the user.'],
  expired: ['The removal confirmation expired.', 'Check with the user before reading the catalog again and requesting a new confirmation.'],
  replay_rejected: ['This removal authorization is no longer valid.', 'Check the result with nomi_read target=models. Never reuse an approval.'],
} as const

export type RemovalFailureCode = keyof typeof failures
export function removalFailure(code: RemovalFailureCode): { ok: false; code: RemovalFailureCode; message: string; nextAction: string } {
  const [message, nextAction] = failures[code]
  return { ok: false, code, message, nextAction }
}

export function isRemovalFailure(value: unknown): value is ReturnType<typeof removalFailure> {
  return !!value && typeof value === 'object' && 'ok' in value && value.ok === false
    && 'code' in value && typeof value.code === 'string' && Object.hasOwn(failures, value.code)
    && 'message' in value && typeof value.message === 'string'
    && 'nextAction' in value && typeof value.nextAction === 'string'
}
