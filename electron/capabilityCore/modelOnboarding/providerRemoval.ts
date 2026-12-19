import { createHash, randomUUID } from 'node:crypto'
import { builtinVendorSeed } from '../../catalog/builtinVendorSeeds'
import { mutateCatalog, readCatalog, type CatalogMutation } from '../../catalog/catalogStore'
import type { CatalogState } from '../../catalog/types'
import { vendorLineageClosure } from '../../catalog/vendorLineageLifecycle'
import { isJsonRecord } from '../../jsonUtils'
import { assertVerifiedMcpConnectionContext, type McpConnectionContext } from '../mcpConnectionContext'
import { noBlast, type OnboardingResult } from './envelope'
import { catalogFingerprint } from './fingerprint'
import {
  normalizeRemovalScope, PROVIDER_REMOVAL_METHODS, removalFailure, removalScopeDigest,
  type RemovalMethod, type RemovalScope,
} from './removalContract'

export function currentCatalogFingerprint(catalog: Readonly<CatalogState> = readCatalog()): string {
  return catalogFingerprint(catalog.models.map(row => ({ vendor: row.vendorKey, modelKey: row.modelKey })))
}

type Binding = Readonly<{
  principal: string
  sessionId: string
  scopeDigest: string
  expiresAt: number
  targetRevision: string
}>
type Grant = Binding & { phase: 'approved' }
type Challenge = Binding & { phase: 'pending' }
type Failure = ReturnType<typeof removalFailure>

// Opaque handles only. No signed bearer survives a restart or a switch between GUI and headless.
const tickets = new Map<string, Challenge | Grant>()
const TTL_MS = 60_000

function take(token: unknown, connection: McpConnectionContext | undefined): Challenge | Grant | Failure {
  if (!connection || typeof token !== 'string' || !token) return removalFailure('approval_required')
  assertVerifiedMcpConnectionContext(connection)
  const ticket = tickets.get(token)
  if (!ticket) return removalFailure('replay_rejected')
  tickets.delete(token) // Burn before validation, including a changed scope or a failed catalog commit.
  if (ticket.principal !== connection.principal || ticket.sessionId !== connection.sessionId) return removalFailure('approval_required')
  if (Date.now() >= ticket.expiresAt) return removalFailure('expired')
  return ticket
}

// models.list fingerprints identities only. Keep this additional comparison private to main so
// replacing the connection or saving a new key while the form is open invalidates the old grant.
function targetRevision(catalog: Readonly<CatalogState>, scope: RemovalScope): string {
  const key = scope.vendorKey
  return createHash('sha256').update(JSON.stringify([
    catalog.vendors.find(row => row.key === key), catalog.apiKeysByVendor[key],
    catalog.models.filter(row => row.vendorKey === key), catalog.mappings.filter(row => row.vendorKey === key),
  ])).digest('hex')
}

function checkCatalog(catalog: Readonly<CatalogState>, scope: RemovalScope): Failure | undefined {
  if (scope.catalogFingerprint !== currentCatalogFingerprint(catalog)) return removalFailure('stale_fingerprint')
  if (!catalog.vendors.some(row => row.key === scope.vendorKey)) return removalFailure('not_found')
  if (scope.scopeKind === 'models') {
    const present = new Set(catalog.models.filter(row => row.vendorKey === scope.vendorKey).map(row => row.modelKey))
    if (!scope.modelKeys.every(key => present.has(key))) return removalFailure('not_found')
  } else if (vendorLineageClosure(catalog, scope.vendorKey).size !== 1) {
    return {
      ...removalFailure('invalid_scope'),
      message: 'Deleting this connection would also remove dependent connections.',
      nextAction: 'Review the dependent connections in Nomi Settings before removing this one.',
    }
  }
}

function challengeRemoval(input: unknown, connection?: McpConnectionContext) {
  const now = Date.now()
  const expiresAt = now + TTL_MS
  const scope = normalizeRemovalScope(input, expiresAt)
  if (!scope) return removalFailure('invalid_scope')
  const catalog = readCatalog()
  const error = checkCatalog(catalog, scope)
  if (error) return error
  if (!connection) return removalFailure('approval_required')
  assertVerifiedMcpConnectionContext(connection)
  for (const [token, ticket] of tickets) if (ticket.expiresAt <= now) tickets.delete(token)
  const challengeToken = randomUUID()
  const scopeDigest = removalScopeDigest(scope)
  tickets.set(challengeToken, {
    phase: 'pending', principal: connection.principal, sessionId: connection.sessionId,
    scopeDigest, expiresAt, targetRevision: targetRevision(catalog, scope),
  })
  return { challengeToken, scopeDigest, expiresAt }
}

function approveRemoval(params: Record<string, unknown>, connection?: McpConnectionContext) {
  const ticket = take(params.challengeToken, connection)
  if ('ok' in ticket) return ticket
  if (ticket.phase !== 'pending') return removalFailure('replay_rejected')
  // Same trust boundary as generation's answerFromClient. Never use a permission hint or policy.
  const answer = params.answer
  if (!isJsonRecord(answer)) return removalFailure('approval_required')
  if (answer.action === 'cancel') return removalFailure('cancelled')
  if (answer.action === 'decline' || (answer.action === 'accept' && answer.confirm === false)) return removalFailure('declined')
  if (answer.action !== 'accept' || answer.confirm !== true) return removalFailure('approval_required')
  const receiptToken = randomUUID()
  tickets.set(receiptToken, { ...ticket, phase: 'approved' })
  return { receiptToken }
}

function applyRemoval(tx: CatalogMutation, catalog: Readonly<CatalogState>, scope: RemovalScope, grant: Grant): OnboardingResult | Failure {
  if (removalScopeDigest(scope) !== grant.scopeDigest) return removalFailure('invalid_scope')
  const error = checkCatalog(catalog, scope)
  if (error) return error
  if (targetRevision(catalog, scope) !== grant.targetRevision) return removalFailure('stale_fingerprint')
  if (Date.now() >= grant.expiresAt) return removalFailure('expired')

  const { vendorKey } = scope
  if (scope.scopeKind === 'models') {
    const { modelKeys } = scope
    tx.deleteModels(modelKeys.map(modelKey => ({ vendorKey, modelKey })))
    return {
      ok: true, vendorKey, state: { vendorKey, deletedModelKeys: modelKeys }, unverified: [],
      changes: [{ state: 'S11.6', summary: `Deleted ${modelKeys.length} model(s) from ${vendorKey}.` }],
      blastRadius: { ...noBlast(), modelsDisappearing: modelKeys.length, recordsDeleted: modelKeys.length },
      nextAction: { kind: 'none', userSees: `${modelKeys.length} model(s) are gone for good. The connection and its key are untouched.` },
    }
  }

  const deletedCount = catalog.models.filter(row => row.vendorKey === vendorKey).length
  const seed = builtinVendorSeed(vendorKey)
  tx.deleteConnection(vendorKey, Boolean(seed))
  return {
    ok: true, vendorKey, state: { vendorKey, deleted: true }, unverified: [],
    changes: [{ state: 'S11.6', summary: `Deleted the ${vendorKey} connection, its saved keys and ${deletedCount} model(s).` }],
    blastRadius: { ...noBlast(), modelsDisappearing: deletedCount, recordsDeleted: deletedCount + 1 },
    nextAction: {
      kind: 'none',
      userSees: seed && seed.authType !== 'none'
        ? `${vendorKey} and its saved keys were deleted. Saving this provider's key again (Settings or set_key) brings the connection back with its built-in models.`
        : `${vendorKey} and its saved keys were deleted. Its models will not return on the next start.`,
    },
  }
}

/** Only this main-process owner can exchange a human answer for a scoped, single-use grant. */
export function dispatchProviderRemoval(method: RemovalMethod, params: Record<string, unknown>, connection?: McpConnectionContext) {
  if (method === PROVIDER_REMOVAL_METHODS.challenge) return challengeRemoval(params, connection)
  if (method === PROVIDER_REMOVAL_METHODS.approve) return approveRemoval(params, connection)
  if (!Object.hasOwn(params, 'receiptToken')) {
    // Keep useful diagnostics for old callers without ever issuing a challenge or touching a writer.
    const scope = normalizeRemovalScope(params, Date.now() + TTL_MS)
    if (!scope) return removalFailure('invalid_scope')
    return checkCatalog(readCatalog(), scope) ?? removalFailure('approval_required')
  }
  const grant = take(params.receiptToken, connection)
  if ('ok' in grant) return grant
  if (grant.phase !== 'approved') return removalFailure('replay_rejected')
  if (Object.keys(params).some(key => key !== 'request' && key !== 'receiptToken')) return removalFailure('invalid_scope')
  const scope = normalizeRemovalScope(params.request, grant.expiresAt)
  if (!scope) return removalFailure('invalid_scope')
  return mutateCatalog((tx, catalog) => applyRemoval(tx, catalog, scope, grant))
}
