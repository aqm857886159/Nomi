import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindConfirmDialogHost, type DialogRequest } from '../../../src/design/confirmDialogStore'
import { handleCapabilityApply } from '../../../src/workbench/capability/capabilityApplyHandler'
import { mutateCatalog, readCatalog } from '../../catalog/catalogStore'
import { dispatch, type DispatchContext } from '../dispatcher'
import { createMcpConnectionContext } from '../mcpConnectionContext'
import { callMcpLoopbackRpc } from '../mcpLoopbackRpcCall'
import { MCP_TOOL_RESOLVER } from '../mcpToolCatalog'
import { createProductionProjectSessionRuntime } from '../projectSessionRuntime'
import { RendererUnavailableError } from '../rendererBridge'
import { startRpcServer } from '../rpcServer'
import { CAPABILITY_DIR_ENV, ensureToken, signMcpClient } from '../security'
import { currentCatalogFingerprint, dispatchModelOnboarding } from './dispatch'
import { removeProviderWithConfirmation } from './providerRemoval'

vi.mock('electron', async (original) => ({
  ...await original<Record<string, unknown>>(),
  app: { getPath: () => process.env.NOMI_SETTINGS_DIR, getAppPath: () => process.cwd() },
  ipcMain: { on: () => undefined, handle: () => undefined, removeHandler: () => undefined },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from('enc:' + value),
    decryptString: (value: Buffer) => value.toString().slice(4),
  },
}))

let root: string
const vendorKey = 'relay'
const method = 'model.onboarding.remove'
const base = () => ({ vendorKey, ifUnchanged: currentCatalogFingerprint() })
const connection = () => ({ ...base(), target: 'connection' })
const subset = () => ({ ...base(), target: 'models', modelKeys: ['b', ' a ', 'b'] })
const bytes = () => fs.readFileSync(path.join(root, 'model-catalog.json'), 'utf8')
const cards: DialogRequest[] = []
const requestRendererDecision = vi.fn(handleCapabilityApply)
const unrelated = (): never => { throw new Error('Removal must not access a project or start a task') }
const direct: DispatchContext = {
  origin: { host: 'codex' }, planConfirmed: true, approvalPolicy: () => ({ mode: 'direct' }),
  runTask: unrelated, makeGateway: unrelated,
  productionRuns: {
    createDraft: unrelated, readProjection: unrelated, readEvents: unrelated,
    readArtifactProjection: unrelated, readFull: unrelated, command: unrelated,
  },
}

// Only Electron delivery and the final human gesture are substituted. The handler, dialog
// store, catalog, credential records and transaction are the production implementations.
async function pendingCard() {
  await vi.waitFor(() => expect(cards).toHaveLength(1))
  const card = cards.shift()!
  expect(card).toMatchObject({ kind: 'confirm', tone: 'danger', danger: true })
  expect(JSON.stringify(card)).not.toContain('private-')
  return card
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-remove-provider-'))
  vi.stubEnv('NOMI_SETTINGS_DIR', root)
  vi.stubEnv(CAPABILITY_DIR_ENV, path.join(root, 'capability'))
  requestRendererDecision.mockClear()
  expect(bindConfirmDialogHost(card => cards.push(card))).toEqual([])
  mutateCatalog(tx => {
    for (const key of [vendorKey, 'other']) {
      tx.upsertVendor({ key, name: 'Provider ' + key, baseUrlHint: 'https://example.test/v1', authType: 'bearer' })
      tx.upsertApiKey(key, { apiKey: 'private-' + key })
      for (const modelKey of ['a', 'b', 'keep']) {
        tx.upsertModel({ vendorKey: key, modelKey, labelZh: 'Image ' + modelKey, kind: 'image' })
        tx.upsertMapping({ vendorKey: key, modelKey, taskKind: 'text_to_image', create: { method: 'POST', path: '/images' } })
      }
    }
  })
})

afterEach(() => {
  bindConfirmDialogHost(null)
  for (const card of cards.splice(0)) card.resolve(false)
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('creator approval for irreversible onboarding proposals', () => {
  it('shows the app-global card before any write and leaves the key and catalog untouched on dismissal', async () => {
    const before = bytes()
    const reply = dispatch(method, connection(), { ...direct, requestRendererDecision })
    const card = await pendingCard()
    expect(requestRendererDecision).toHaveBeenCalledWith('provider.remove.confirm', {
      target: 'connection', vendorKey, vendorName: 'Provider relay', modelCount: 3, hasSavedKey: true, builtinBackWithKey: false,
    })
    expect(bytes()).toBe(before)
    expect(readCatalog().apiKeysByVendor[vendorKey]).toBeDefined()
    card.resolve(false)
    expect(await reply).toMatchObject({ ok: false, code: 'declined' })
    expect(bytes()).toBe(before)
  })

  it('deletes only the sorted, deduplicated models and their mappings, retaining both keys and all connections', async () => {
    const before = readCatalog()
    const original = bytes()
    const args = subset()
    const reply = dispatchModelOnboarding(method, args, { owner: 'codex', requestRendererDecision })
    const card = await pendingCard()
    expect(requestRendererDecision).toHaveBeenCalledWith('provider.remove.confirm', {
      target: 'models', vendorKey, vendorName: 'Provider relay', modelKeys: ['a', 'b'], modelLabels: ['Image a', 'Image b'],
    })
    expect(bytes()).toBe(original)
    args.modelKeys.push('keep')
    card.resolve(true)
    expect(await reply).toMatchObject({
      ok: true, state: { vendorKey, deletedModelKeys: ['a', 'b'] }, nextAction: { kind: 'none' },
      blastRadius: { modelsDisappearing: 2, recordsDeleted: 2 },
    })
    const after = readCatalog()
    expect(after.apiKeysByVendor).toEqual(before.apiKeysByVendor)
    expect(after.vendors).toEqual(before.vendors)
    expect(after.models).toEqual(before.models.filter(row => row.vendorKey !== vendorKey || row.modelKey === 'keep'))
    expect(after.mappings).toEqual(before.mappings.filter(row => row.vendorKey !== vendorKey || row.modelKey === 'keep'))
  })

  it('waits through signed loopback RPC and removes exactly one connection only after the in-app click', async () => {
    const token = ensureToken()
    const proof = signMcpClient('codex')!
    const client = createMcpConnectionContext({ client: 'codex', proof })
    const runtime = createProductionProjectSessionRuntime({ getOpenProjectSelection: () => null, isServerAllowlisted: () => false })
    const server = await startRpcServer({
      runTask: unrelated,
      projectSessionAuthority: runtime.authority, requestRendererDecision,
    })
    try {
      const tool = MCP_TOOL_RESOLVER.resolve('nomi_remove_provider')!
      const before = readCatalog()
      const original = bytes()
      const reply = callMcpLoopbackRpc({
        instance: { token, port: server.port }, fetchImpl: fetch, clientProof: proof, connection: client,
        method: tool.method, params: tool.build({ ...connection(), vendorKey: ' relay ' }) as Record<string, unknown>,
        options: { planConfirmed: true, documentConfirmed: true },
      })
      const card = await pendingCard()
      expect(bytes()).toBe(original)
      expect(before.apiKeysByVendor[vendorKey]).toBeDefined()
      card.resolve(true)
      expect(await reply).toMatchObject({
        ok: true, state: { vendorKey, deleted: true }, nextAction: { kind: 'none' }, blastRadius: { modelsDisappearing: 3 },
      })
      const after = readCatalog()
      expect(after.vendors).toEqual(before.vendors.filter(row => row.key !== vendorKey))
      expect(after.models).toEqual(before.models.filter(row => row.vendorKey !== vendorKey))
      expect(after.mappings).toEqual(before.mappings.filter(row => row.vendorKey !== vendorKey))
      expect(after.apiKeysByVendor[vendorKey]).toBeUndefined()
      expect(after.apiKeysByVendor.other).toEqual(before.apiKeysByVendor.other)
    } finally {
      await server.close()
    }
  })

  it('warns about a disabled saved key even when the connection has no models', async () => {
    mutateCatalog(tx => {
      tx.deleteModels(['a', 'b', 'keep'].map(modelKey => ({ vendorKey, modelKey })))
      tx.upsertApiKey(vendorKey, { apiKey: 'private-disabled', enabled: false })
    })
    const before = bytes()
    const reply = removeProviderWithConfirmation(connection(), { requestRendererDecision })
    const card = await pendingCard()
    expect(requestRendererDecision).toHaveBeenCalledWith('provider.remove.confirm', expect.objectContaining({
      target: 'connection', modelCount: 0, hasSavedKey: true,
    }))
    card.resolve(false)
    expect(await reply).toMatchObject({ code: 'declined' })
    expect(bytes()).toBe(before)
  })

  it('also trims at the transaction boundary for direct catalog callers, including suppression', () => {
    mutateCatalog(tx => tx.deleteConnection('  relay  ', true))
    const after = readCatalog()
    expect(after.suppressedBuiltinVendors).toContain(vendorKey)
    expect(after.vendors.map(row => row.key)).toEqual(['other'])
    expect(after.apiKeysByVendor[vendorKey]).toBeUndefined()
    expect(after.models.every(row => row.vendorKey === 'other')).toBe(true)
  })

  it('never widens an omitted, malformed or partially invalid selection or accepts caller approval', async () => {
    const before = bytes()
    const malformed = [undefined, null, {}, 'a', [], [' '], ['a', null], ['a', 0], ['a', ''], Array(2),
      ['a', '\tb'], ['a', 'b\n'], ['a\u0000b'], ['a\u202eb'], ['a\u2069'], ['x'.repeat(161)], Array(201).fill('a')]
    for (const args of [
      base(), { ...base(), modelKeys: ['a'] }, { ...base(), target: 'models' }, { ...base(), target: 'all' },
      { ...connection(), modelKeys: ['a'] }, { ...connection(), modelKeys: undefined }, { ...connection(), confirmed: true },
      { ...connection(), answer: { action: 'accept', confirm: true } }, { ...connection(), receiptToken: 'forged' },
      { ...connection(), vendorKey: '\nrelay' }, { ...connection(), vendorKey: 're\u200flay' },
      ...malformed.map(modelKeys => ({ ...subset(), modelKeys })),
    ]) {
      expect(await removeProviderWithConfirmation(args, { requestRendererDecision })).toMatchObject({ ok: false, code: 'invalid_scope' })
    }
    expect(requestRendererDecision).not.toHaveBeenCalled()
    expect(bytes()).toBe(before)
  })

  it('rejects stale reads, missing rows and implicit cascades before asking', async () => {
    mutateCatalog(tx => tx.upsertVendor({ key: 'other', meta: { adapterCandidateSourceVendorKey: vendorKey } }))
    const before = bytes()
    const propose = (args: Record<string, unknown>) => removeProviderWithConfirmation(args, { requestRendererDecision })
    expect(await propose({ ...connection(), ifUnchanged: 'stale' })).toMatchObject({ code: 'stale_fingerprint' })
    expect(await propose({ ...connection(), vendorKey: 'missing' })).toMatchObject({ code: 'not_found' })
    expect(await propose({ ...subset(), modelKeys: ['a', 'missing'] })).toMatchObject({ code: 'not_found' })
    expect(await propose(connection())).toMatchObject({ code: 'invalid_scope', nextAction: expect.stringMatching(/dependent/) })
    expect(requestRendererDecision).not.toHaveBeenCalled()
    expect(bytes()).toBe(before)
  })

  it('fails closed without the GUI even with other approvals, and requires a strict positive reply', async () => {
    const before = bytes()
    expect(await dispatchModelOnboarding(method, connection(), { owner: 'codex' })).toMatchObject({ code: 'approval_required' })
    expect(await dispatch(method, subset(), direct))
      .toMatchObject({ code: 'approval_required' })
    for (const ask of [
      () => { throw new RendererUnavailableError() },
      async () => { throw new Error('Window closed') },
    ]) {
      expect(await removeProviderWithConfirmation(connection(), { requestRendererDecision: ask }))
        .toMatchObject({ ok: false, code: 'approval_required', nextAction: expect.stringContaining('Nomi') })
    }
    for (const result of [true, null, {}, { confirmed: 'true' }, { action: 'accept', confirm: true }, { confirmed: false }]) {
      expect(await removeProviderWithConfirmation(subset(), { requestRendererDecision: async () => result }))
        .toMatchObject({ code: 'declined' })
    }
    expect(bytes()).toBe(before)
  })

  it('cancels before asking or mid-wait, removes the listener and ignores the late click', async () => {
    const before = bytes()
    const controller = new AbortController()
    const signal = controller.signal
    const remove = vi.spyOn(signal, 'removeEventListener')
    const reply = dispatch(method, connection(), { ...direct, requestRendererDecision, signal })
    const card = await pendingCard()
    controller.abort()
    expect(await reply).toMatchObject({ ok: false, code: 'cancelled' })
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    card.resolve(true)
    await requestRendererDecision.mock.results[0]!.value
    expect(await removeProviderWithConfirmation(subset(), { requestRendererDecision, signal })).toMatchObject({ code: 'cancelled' })
    expect(requestRendererDecision).toHaveBeenCalledTimes(1)
    expect(bytes()).toBe(before)
  })

  it('rejects a newly dependent connection even if the model fingerprint stays current', async () => {
    const args = connection()
    const reply = removeProviderWithConfirmation(args, { requestRendererDecision })
    const card = await pendingCard()
    mutateCatalog(tx => tx.upsertVendor({ key: 'other', meta: { adapterCandidateSourceVendorKey: vendorKey } }))
    expect(currentCatalogFingerprint()).toBe(args.ifUnchanged)
    const changed = bytes()
    card.resolve(true)
    expect(await reply).toMatchObject({ ok: false, code: 'invalid_scope' })
    expect(bytes()).toBe(changed)
  })

  it.each(['key', 'vendor', 'model', 'mapping', 'catalog'])('rejects a changed %s while the card is open', async change => {
    const args = change === 'model' || change === 'mapping' ? subset() : connection()
    const reply = removeProviderWithConfirmation(args, { requestRendererDecision })
    const card = await pendingCard()
    mutateCatalog((tx, state) => {
      if (change === 'key') tx.upsertApiKey(vendorKey, { apiKey: 'replacement' })
      if (change === 'vendor') tx.upsertVendor({ key: vendorKey, name: 'Renamed' })
      if (change === 'model') tx.upsertModel({ vendorKey, modelKey: 'a', kind: 'image', labelZh: 'Renamed' })
      if (change === 'mapping') {
        const mapping = state.mappings.find(row => row.vendorKey === vendorKey && row.modelKey === 'a')!
        tx.upsertMapping({ ...mapping, create: { method: 'POST', path: '/changed' } })
      }
      if (change === 'catalog') tx.upsertModel({ vendorKey: 'other', modelKey: 'arrived', kind: 'image' })
    })
    if (change !== 'catalog') expect(currentCatalogFingerprint()).toBe(args.ifUnchanged)
    const changed = bytes()
    card.resolve(true)
    expect(await reply).toMatchObject({ ok: false, code: 'stale_fingerprint' })
    expect(bytes()).toBe(changed)
  })
})
