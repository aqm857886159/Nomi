import { modelRemoveInputSchema, type ModelRemoveInput } from '../../shared/agentCapabilities/modelOnboarding'
import type { RemovalFailureCode } from '../../shared/observability/errorTaxonomy'

export type RemovalScope =
  | Extract<ModelRemoveInput, { target: 'connection' }>
  | (Omit<Extract<ModelRemoveInput, { target: 'models' }>, 'modelKeys'> & { modelKeys: readonly [string, ...string[]] })

export function normalizeRemovalScope(input: unknown): RemovalScope | null {
  // The schema checks each raw ID (including controls and bidi) before trimming it.
  const parsed = modelRemoveInputSchema.safeParse(input)
  if (!parsed.success) return null
  if (parsed.data.target === 'connection') return parsed.data
  const [first, ...rest] = [...new Set(parsed.data.modelKeys)].sort()
  if (!first) return null
  return { ...parsed.data, modelKeys: [first, ...rest] }
}

const failures = {
  stale_fingerprint: ['The catalog changed. Nothing was removed.', 'Call nomi_read target=models again, review the current rows and request fresh confirmation.'],
  not_found: ['The connection or at least one requested model does not exist.', 'Call nomi_read target=models and check every ID against the same connection.'],
  invalid_scope: ['The requested removal scope is invalid.', 'Use vendorKey and ifUnchanged from nomi_read target=models. Choose target="models" with nonempty exact modelKeys or target="connection" for the entire connection and saved key.'],
  approval_required: ['Removal requires confirmation in the Nomi window. Nothing was deleted.', 'Open Nomi and ask the creator to review the proposal there.'],
  declined: ['The user declined removal. Nothing was deleted.', 'Stop and wait for new instructions from the user.'],
  cancelled: ['Removal was cancelled. Nothing was deleted.', 'Stop and wait for new instructions from the user.'],
} as const satisfies Record<RemovalFailureCode, readonly [message: string, nextAction: string]>

export function removalFailure(code: RemovalFailureCode): { ok: false; code: RemovalFailureCode; message: string; nextAction: string } {
  const [message, nextAction] = failures[code]
  return { ok: false, code, message, nextAction }
}
