import { createHash } from 'node:crypto'
import { builtinVendorSeed } from '../../catalog/builtinVendorSeeds'
import { mutateCatalog, readCatalog, readPersistedCatalogSnapshot } from '../../catalog/catalogStore'
import { credentialMaterialSaved } from '../../catalog/secrets'
import type { CatalogState } from '../../catalog/types'
import { vendorLineageClosure } from '../../catalog/vendorLineageLifecycle'
import { isJsonRecord } from '../../jsonUtils'
import type { ProviderRemovalConfirmPayload } from '../../shared/contracts/providerRemovalConfirm'
import { ignoreExpectedError } from '../../shared/expectedError'
import { noBlast, type OnboardingFailure, type OnboardingResult } from './envelope'
import { catalogFingerprint } from './fingerprint'
import { normalizeRemovalScope, removalFailure, type RemovalScope } from './removalContract'

export type ProviderRemovalDeps = {
  requestRendererDecision?: (op: string, payload: unknown) => Promise<unknown>
  signal?: AbortSignal
}

export function currentCatalogFingerprint(catalog: Readonly<CatalogState> = readCatalog()): string {
  return catalogFingerprint(catalog.models.map(row => ({ vendor: row.vendorKey, modelKey: row.modelKey })))
}

// The public fingerprint covers model identities only. Keep this comparison private to main.
function targetRevision(catalog: Readonly<CatalogState>, scope: RemovalScope): string {
  const key = scope.vendorKey
  return createHash('sha256').update(JSON.stringify([
    catalog.vendors.find(row => row.key === key), catalog.apiKeysByVendor[key],
    catalog.models.filter(row => row.vendorKey === key), catalog.mappings.filter(row => row.vendorKey === key),
  ])).digest('hex')
}

function checkCatalog(catalog: Readonly<CatalogState>, scope: RemovalScope): OnboardingFailure | undefined {
  if (scope.ifUnchanged !== currentCatalogFingerprint(catalog)) return removalFailure('stale_fingerprint')
  if (!catalog.vendors.some(row => row.key === scope.vendorKey)) return removalFailure('not_found')
  if (scope.target === 'models') {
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

function confirmationPayload(catalog: Readonly<CatalogState>, scope: RemovalScope): ProviderRemovalConfirmPayload {
  const { vendorKey, target } = scope
  const vendorName = catalog.vendors.find(row => row.key === vendorKey)?.name || vendorKey
  const models = catalog.models.filter(row => row.vendorKey === vendorKey)
  if (target === 'models') {
    const labels = new Map(models.map(row => [row.modelKey, row.labelZh]))
    return {
      target, vendorKey, vendorName, modelKeys: [...scope.modelKeys],
      modelLabels: scope.modelKeys.map(key => labels.get(key) || key),
    }
  }
  const seed = builtinVendorSeed(vendorKey)
  return {
    target, vendorKey, vendorName, modelCount: models.length,
    hasSavedKey: credentialMaterialSaved(catalog.apiKeysByVendor[vendorKey]),
    builtinBackWithKey: Boolean(seed && seed.authType !== 'none'),
  }
}

/** The caller proposes a scope. Only the trusted Nomi window can answer this request. */
export async function removeProviderWithConfirmation(
  params: unknown,
  { requestRendererDecision, signal }: ProviderRemovalDeps,
): Promise<OnboardingResult | OnboardingFailure> {
  const scope = normalizeRemovalScope(params)
  if (!scope) return removalFailure('invalid_scope')
  const catalog = readPersistedCatalogSnapshot()
  const error = checkCatalog(catalog, scope)
  if (error) return error
  const beforeRevision = targetRevision(catalog, scope)
  if (!requestRendererDecision) return removalFailure('approval_required')
  if (signal?.aborted) return removalFailure('cancelled')

  const payload = confirmationPayload(catalog, scope)
  try {
    const asked = requestRendererDecision('provider.remove.confirm', payload)
    const ABANDONED = Symbol('abandoned')
    let stopWatching = () => {}
    const result = signal
      ? await Promise.race([
          asked,
          new Promise<typeof ABANDONED>(resolve => {
            const onAbort = () => resolve(ABANDONED)
            signal.addEventListener('abort', onAbort, { once: true })
            stopWatching = () => signal.removeEventListener('abort', onAbort)
            if (signal.aborted) onAbort()
          }),
        ]).finally(() => stopWatching())
      : await asked
    if (result === ABANDONED || signal?.aborted) {
      asked.catch(error => ignoreExpectedError('provider-removal-abandoned-prompt-rejection', error))
      return removalFailure('cancelled')
    }
    if (!isJsonRecord(result) || result.confirmed !== true) return removalFailure('declined')
  } catch {
    return removalFailure(signal?.aborted ? 'cancelled' : 'approval_required')
  }

  return mutateCatalog<OnboardingResult | OnboardingFailure>((tx, latestCatalog) => {
    if (signal?.aborted) return removalFailure('cancelled')
    const changed = checkCatalog(latestCatalog, scope)
    if (changed) return changed
    if (targetRevision(latestCatalog, scope) !== beforeRevision) return removalFailure('stale_fingerprint')

    const { vendorKey } = scope
    if (scope.target === 'models') {
      const { modelKeys } = scope
      tx.deleteModels(modelKeys.map(modelKey => ({ vendorKey, modelKey })))
      return {
        ok: true, vendorKey, state: { vendorKey, deletedModelKeys: modelKeys }, unverified: [],
        changes: [{ state: 'S11.6', summary: `Deleted ${modelKeys.length} model(s) from ${vendorKey}.` }],
        blastRadius: { ...noBlast(), modelsDisappearing: modelKeys.length, recordsDeleted: modelKeys.length },
        nextAction: { kind: 'none', userSees: `Deleted ${modelKeys.length} model(s). The connection and its key are untouched.` },
      }
    }

    const count = latestCatalog.models.filter(row => row.vendorKey === vendorKey).length
    const seed = builtinVendorSeed(vendorKey)
    const key = credentialMaterialSaved(latestCatalog.apiKeysByVendor[vendorKey]) ? ' and its saved API key' : ''
    tx.deleteConnection(vendorKey, Boolean(seed))
    const summary = `Deleted the ${vendorKey} connection${key} along with ${count} model(s).`
    return {
      ok: true, vendorKey, state: { vendorKey, deleted: true }, unverified: [],
      changes: [{ state: 'S11.6', summary }],
      blastRadius: { ...noBlast(), modelsDisappearing: count, recordsDeleted: count + 1 },
      nextAction: {
        kind: 'none',
        userSees: seed && seed.authType !== 'none'
          ? `${summary} Saving this provider's key again brings back the connection and its built-in models.`
          : summary,
      },
    }
  })
}
