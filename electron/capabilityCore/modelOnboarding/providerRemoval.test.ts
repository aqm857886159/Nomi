import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mutateCatalog, readCatalog } from '../../catalog/catalogStore'
import { removalSession } from '../__tests__/providerRemovalHarness'
import { dispatch, type DispatchContext } from '../dispatcher'
import { currentCatalogFingerprint, dispatchModelOnboarding } from './dispatch'
import { CAPABILITY_DIR_ENV } from '../security'

vi.mock('electron', async (original) => ({
  ...await original<Record<string, unknown>>(),
  ipcMain: { on: () => undefined, handle: () => undefined, removeHandler: () => undefined },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(`enc:${value}`),
    decryptString: (value: Buffer) => value.toString().slice(4),
  },
}))

let root: string
let session: ReturnType<typeof removalSession>
const vendorKey = 'relay'
const method = 'model.onboarding.remove'
const yes = { action: 'accept', confirm: true }
const request = () => ({ vendorKey, ifUnchanged: currentCatalogFingerprint() })
const subset = () => ({ ...request(), modelKeys: ['b', 'a', 'b'] })
const bytes = () => fs.readFileSync(path.join(root, 'model-catalog.json'), 'utf8')

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-remove-provider-'))
  vi.stubEnv('NOMI_SETTINGS_DIR', root)
  vi.stubEnv(CAPABILITY_DIR_ENV, path.join(root, 'capability'))
  session = removalSession()
  mutateCatalog(tx => {
    for (const key of [vendorKey, 'other']) {
      tx.upsertVendor({ key, name: key, baseUrlHint: 'https://example.test/v1', authType: 'bearer' })
      tx.upsertApiKey(key, { apiKey: `private-${key}` })
      for (const modelKey of ['a', 'b', 'keep']) tx.upsertModel({ vendorKey: key, modelKey, kind: 'image' })
    }
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

async function challenge(args: Record<string, unknown>) {
  const result = await session.invoke(method + '.challenge', args)
  expect(result).toMatchObject({ challengeToken: expect.any(String), scopeDigest: expect.any(String) })
  expect(JSON.stringify(result)).not.toContain('private-')
  return result as { challengeToken: string; scopeDigest: string; expiresAt: number }
}

async function grant(args: Record<string, unknown>) {
  const { challengeToken } = await challenge(args)
  const result = await session.invoke(method + '.approve', { challengeToken, answer: yes })
  expect(result).toMatchObject({ receiptToken: expect.any(String) })
  return (result as { receiptToken: string }).receiptToken
}

describe('main-process provider removal authority', () => {
  it('rejects bare calls and self-asserted flags even with automatic policy, a verified client and fresh fingerprint', async () => {
    const before = bytes()
    const args = request()
    expect(await dispatchModelOnboarding(method, args, { owner: 'codex' })).toMatchObject({ ok: false, code: 'approval_required' })
    expect(await dispatch(method, args, { origin: { host: 'codex' }, planConfirmed: true } as DispatchContext))
      .toMatchObject({ ok: false, code: 'approval_required' })
    expect(await session.invoke(method, args)).toMatchObject({ ok: false, code: 'approval_required' })
    expect(await session.invoke(method, { ...args, confirmed: true, answer: yes })).toMatchObject({ ok: false })
    expect(await session.invoke(method + '.approve', { answer: yes })).toMatchObject({ ok: false, code: 'approval_required' })
    expect(bytes()).toBe(before)
  })

  it('never widens a malformed model selection, even at the private dispatcher', async () => {
    const before = bytes()
    for (const modelKeys of [[], undefined, null, {}, 'a', [' '], ['a', 0], ['a', ''], ['a', null], ['a\u0000b'], Array(2)]) {
      const args = { ...request(), modelKeys }
      expect(await session.invoke(method + '.challenge', args)).toMatchObject({ ok: false, code: 'invalid_scope' })
      expect(await session.invoke(method, args)).toMatchObject({ ok: false, code: 'invalid_scope' })
    }
    expect(await session.invoke(method + '.challenge', { ...request(), modelKeys: ['a', 'missing'] }))
      .toMatchObject({ ok: false, code: 'not_found' })
    expect(bytes()).toBe(before)
  })

  it('binds the sorted unique list, vendor, expiry and connection scope separately', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now())
    const first = await challenge(subset())
    const same = await challenge({ ...request(), modelKeys: ['a', 'b'] })
    expect(first.scopeDigest).toBe(same.scopeDigest)
    expect(first.challengeToken).not.toBe(same.challengeToken)
    expect((await challenge(request())).scopeDigest).not.toBe(first.scopeDigest)
    expect((await challenge({ ...subset(), vendorKey: 'other' })).scopeDigest).not.toBe(first.scopeDigest)
    now.mockReturnValue(Date.now() + 1)
    expect((await challenge(subset())).scopeDigest).not.toBe(first.scopeDigest)
  })

  it('requires the original affirmative answer and burns challenges on refusals and approvals', async () => {
    const before = bytes()
    for (const answer of [{ confirmed: true }, { action: 'accept' }, { action: 'accept', confirm: 'true' },
      { action: 'decline', confirm: true }, { action: 'cancel', confirm: true }]) {
      const { challengeToken } = await challenge(request())
      expect(await session.invoke(method + '.approve', { challengeToken, answer })).toMatchObject({ ok: false })
      expect(await session.invoke(method + '.approve', { challengeToken, answer: yes })).toMatchObject({ ok: false, code: 'replay_rejected' })
    }
    const { challengeToken } = await challenge(subset())
    expect(await session.invoke(method + '.approve', { challengeToken, answer: yes })).toHaveProperty('receiptToken')
    expect(await session.invoke(method + '.approve', { challengeToken, answer: yes })).toMatchObject({ ok: false, code: 'replay_rejected' })
    expect(bytes()).toBe(before)
  })

  it('rejects cross-session answers, receipt substitution, scope changes and retries after a mismatch', async () => {
    const before = bytes()
    const other = removalSession()
    const { challengeToken } = await challenge(request())
    expect(await other.invoke(method + '.approve', { challengeToken, answer: yes })).toMatchObject({ ok: false })
    expect(await session.invoke(method, { request: request(), receiptToken: challengeToken })).toMatchObject({ ok: false })
    expect(await other.invoke(method, { request: request(), receiptToken: await grant(request()) })).toMatchObject({ ok: false })
    for (const changed of [request(), { ...subset(), vendorKey: 'other' }, { ...subset(), modelKeys: ['keep'] },
      { ...subset(), modelKeys: [] }, { ...subset(), ifUnchanged: 'models-000000000000' }]) {
      const receiptToken = await grant(subset())
      expect(await session.invoke(method, { request: changed, receiptToken })).toMatchObject({ ok: false })
      expect(await session.invoke(method, { request: subset(), receiptToken })).toMatchObject({ ok: false, code: 'replay_rejected' })
    }
    expect(bytes()).toBe(before)
  })

  it('checks main time on both transitions, including the exact expiry instant', async () => {
    const before = bytes()
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now())
    const args = request()
    const receiptToken = await grant(args)
    const { challengeToken, expiresAt } = await challenge(args)
    now.mockReturnValue(expiresAt)
    expect(await session.invoke(method + '.approve', { challengeToken, answer: yes })).toMatchObject({ ok: false, code: 'expired' })
    expect(await session.invoke(method, { request: args, receiptToken })).toMatchObject({ ok: false, code: 'expired' })
    expect(bytes()).toBe(before)
  })

  it('checks the live fingerprint and saved connection even when keys change without changing model IDs', async () => {
    for (const change of ['key', 'model']) {
      const args = request()
      const receiptToken = await grant(args)
      mutateCatalog(tx => {
        if (change === 'key') tx.upsertApiKey(vendorKey, { apiKey: 'replacement' })
        else tx.upsertModel({ vendorKey: 'other', modelKey: 'arrived', kind: 'image' })
      })
      const before = bytes()
      expect(await session.invoke(method, { request: args, receiptToken })).toMatchObject({ ok: false, code: 'stale_fingerprint' })
      expect(bytes()).toBe(before)
    }
  })

  it('refuses an implicit cascade to another vendor', async () => {
    mutateCatalog(tx => tx.upsertVendor({ key: 'other', meta: { adapterCandidateSourceVendorKey: vendorKey } }))
    const before = bytes()
    expect(await session.invoke(method + '.challenge', request())).toMatchObject({ ok: false, code: 'invalid_scope' })
    expect(bytes()).toBe(before)
  })

  it('consumes once even on simultaneous submissions, keeping sibling rows and every saved key', async () => {
    const args = { ...request(), modelKeys: ['a', 'b'] }
    const payload = { request: args, receiptToken: await grant(subset()) }
    const before = readCatalog()
    const replies = await Promise.all([session.invoke(method, payload), session.invoke(method, payload)])
    expect(replies).toEqual(expect.arrayContaining([
      expect.objectContaining({ ok: true, state: { vendorKey, deletedModelKeys: ['a', 'b'] }, nextAction: expect.objectContaining({ kind: 'none' }) }),
      expect.objectContaining({ ok: false, code: 'replay_rejected' }),
    ]))
    const after = readCatalog()
    expect(after.apiKeysByVendor).toEqual(before.apiKeysByVendor)
    expect(after.vendors).toEqual(before.vendors)
    expect(after.models).toEqual(before.models.filter(row => row.vendorKey !== vendorKey || row.modelKey === 'keep'))
  })

  it('removes exactly one approved connection and its key', async () => {
    const args = request()
    const before = readCatalog()
    expect(before.apiKeysByVendor[vendorKey]).toBeDefined()
    expect(await session.invoke(method, { request: args, receiptToken: await grant(args) }))
      .toMatchObject({ ok: true, state: { vendorKey, deleted: true }, nextAction: { kind: 'none' } })
    const after = readCatalog()
    expect(after.vendors).toEqual(before.vendors.filter(row => row.key !== vendorKey))
    expect(after.models).toEqual(before.models.filter(row => row.vendorKey !== vendorKey))
    expect(after.apiKeysByVendor[vendorKey]).toBeUndefined()
    expect(after.apiKeysByVendor.other).toEqual(before.apiKeysByVendor.other)
  })
})
