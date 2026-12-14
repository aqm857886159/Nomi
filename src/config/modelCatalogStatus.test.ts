import { describe, expect, it } from 'vitest'
import {
  deriveCatalogCollectionState,
  deriveModelCatalogStatus,
  hasBlockingCatalogIncompleteIssue,
  isConfirmedEmptyCatalogStatus,
  resolveCatalogKind,
} from './modelCatalogStatus'
import type { ModelCatalogHealthDto } from '../workbench/api/modelCatalogApi'

function makeHealth(overrides: Partial<ModelCatalogHealthDto> = {}): ModelCatalogHealthDto {
  return {
    ok: true,
    readOnly: null,
    counts: {
      vendors: 1,
      enabledVendors: 1,
      models: 1,
      enabledModels: 1,
      mappings: 1,
      enabledMappings: 1,
      enabledApiKeys: 1,
    },
    byKind: [{ kind: 'image', enabledModels: 1, executableModels: 1 }],
    issues: [],
    ...overrides,
  }
}

describe('resolveCatalogKind', () => {
  it('maps each node kind to its own catalog bucket (never silently to text)', () => {
    expect(resolveCatalogKind('image')).toBe('image')
    expect(resolveCatalogKind('imageEdit')).toBe('image')
    expect(resolveCatalogKind('video')).toBe('video')
    expect(resolveCatalogKind('audio')).toBe('audio')
    // Regression: a 3D node must fetch from the 'model3d' catalog bucket.
    expect(resolveCatalogKind('model3d')).toBe('model3d')
  })

  it('defaults unknown/text kinds to the text bucket', () => {
    expect(resolveCatalogKind('text')).toBe('text')
    expect(resolveCatalogKind(undefined)).toBe('text')
  })
})

describe('isConfirmedEmptyCatalogStatus (strict tri-state empty vs failure)', () => {
  it('returns true only for confirmed empty states and false for failures/loading/ready', () => {
    expect(isConfirmedEmptyCatalogStatus('catalog_empty')).toBe(true)
    expect(isConfirmedEmptyCatalogStatus('kind_empty')).toBe(true)
    expect(isConfirmedEmptyCatalogStatus('api_unreachable')).toBe(false)
    expect(isConfirmedEmptyCatalogStatus('incomplete')).toBe(false)
    expect(isConfirmedEmptyCatalogStatus('loading')).toBe(false)
    expect(isConfirmedEmptyCatalogStatus('stale_kept')).toBe(false)
    expect(isConfirmedEmptyCatalogStatus('ready')).toBe(false)
    expect(isConfirmedEmptyCatalogStatus(undefined)).toBe(false)
  })
})

describe('deriveCatalogCollectionState & deriveModelCatalogStatus', () => {
  const option = { value: 'm', label: 'M' } as never

  it('keeps cold-start unknown state (health === null, no error, empty options) in loading instead of confirmed_empty', () => {
    const derived = deriveCatalogCollectionState({
      kind: 'image',
      options: [],
      health: null,
      error: null,
      loading: false,
    })
    expect(derived.status).toBe('loading')
    expect(derived.catalogState).toEqual({ status: 'loading' })
  })

  it('keeps saying why while the last list is still on screen (stale_kept)', () => {
    const derived = deriveCatalogCollectionState({
      kind: 'image',
      options: [option],
      health: null,
      error: new Error('boom'),
      loading: false,
    })
    expect(derived.status).toBe('stale_kept')
    expect(derived.message).toContain('boom')
    expect(derived.catalogState.status).toBe('failed')
    if (derived.catalogState.status === 'failed') {
      expect(derived.catalogState.stale).toEqual([option])
    }
  })

  it('with nothing to keep, IPC failure maps to failed/api_unreachable and never confirmed_empty', () => {
    const derived = deriveCatalogCollectionState({
      kind: 'image',
      options: [],
      health: null,
      error: new Error('boom'),
      loading: false,
    })
    expect(derived.status).toBe('api_unreachable')
    expect(derived.message).toContain('boom')
    expect(derived.catalogState.status).toBe('failed')
    expect(isConfirmedEmptyCatalogStatus(derived.status)).toBe(false)
  })

  it('classifies enabledModels === 0 as confirmed_empty (catalog_empty)', () => {
    const derived = deriveCatalogCollectionState({
      kind: 'image',
      options: [],
      health: makeHealth({
        ok: false,
        counts: { vendors: 0, enabledVendors: 0, models: 0, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 },
        byKind: [{ kind: 'image', enabledModels: 0, executableModels: 0 }],
        issues: [{ code: 'catalog_empty', severity: 'error', message: 'empty' }],
      }),
      error: null,
      loading: false,
      revision: 3,
    })
    expect(derived.status).toBe('catalog_empty')
    expect(derived.catalogState).toEqual({ status: 'confirmed_empty', reason: 'catalog_empty', revision: 3 })
  })

  it('classifies fresh-install missing key (executableModels === 0, no locked/corrupt issues) as confirmed_empty (kind_empty)', () => {
    const health = makeHealth({
      ok: false,
      counts: { vendors: 1, enabledVendors: 1, models: 2, enabledModels: 2, mappings: 2, enabledMappings: 2, enabledApiKeys: 0 },
      byKind: [{ kind: 'image', enabledModels: 2, executableModels: 0 }],
      issues: [{ code: 'vendor_api_key_missing', severity: 'error', message: 'API key missing: apimart', vendorKey: 'apimart' }],
    })
    expect(hasBlockingCatalogIncompleteIssue(health, 'image')).toBe(false)
    const derived = deriveCatalogCollectionState({
      kind: 'image',
      options: [],
      health,
      error: null,
      loading: false,
      revision: 4,
    })
    expect(derived.status).toBe('kind_empty')
    expect(derived.catalogState).toEqual({ status: 'confirmed_empty', reason: 'kind_empty', revision: 4 })
  })

  it('classifies locked keychain / needs-resave / readOnly catalog as failed (incomplete), never confirmed_empty', () => {
    for (const health of [
      makeHealth({
        ok: false,
        byKind: [{ kind: 'image', enabledModels: 1, executableModels: 0 }],
        issues: [{ code: 'vendor_api_key_locked', severity: 'error', message: 'keychain locked', vendorKey: 'apimart' }],
      }),
      makeHealth({
        ok: false,
        byKind: [{ kind: 'image', enabledModels: 1, executableModels: 0 }],
        issues: [{ code: 'vendor_api_key_needs_resave', severity: 'error', message: 're-save key', vendorKey: 'apimart' }],
      }),
      makeHealth({
        ok: false,
        readOnly: { reason: 'unreadable_file', detail: 'corrupt catalog', quarantinedPath: 'model-catalog.corrupt.json' },
        byKind: [{ kind: 'image', enabledModels: 0, executableModels: 0 }],
      }),
    ]) {
      expect(hasBlockingCatalogIncompleteIssue(health, 'image')).toBe(true)
      const derived = deriveCatalogCollectionState({
        kind: 'image',
        options: [],
        health,
        error: null,
        loading: false,
      })
      expect(derived.status).toBe('incomplete')
      expect(derived.catalogState.status).toBe('failed')
      expect(isConfirmedEmptyCatalogStatus(derived.status)).toBe(false)
    }
  })

  it('returns non-empty ready tuple with revision when options exist', () => {
    const derived = deriveCatalogCollectionState({
      kind: 'image',
      options: [option],
      health: makeHealth(),
      error: null,
      loading: false,
      revision: 7,
    })
    expect(derived.status).toBe('ready')
    expect(derived.catalogState).toEqual({ status: 'ready', items: [option], revision: 7 })
    expect(deriveModelCatalogStatus({ kind: 'image', options: [option], health: makeHealth(), error: null, loading: false }).status).toBe('ready')
  })
})
