import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NomiEvent } from '../../events/types'
import { readModelSettingsAccount, readVendorAccountBalance } from './vendorAccountBalance'
import { readModelUnitPrices, summarizeModelUsage, UNIT_PRICE_MODEL_KEYS } from './modelSettingsUsage'
import { quoteReferenceSpec } from './vendorPricePreview'
import { applyBuiltinSeeds } from '../../catalog/seedBuiltins'

import { buildWorld } from '../../../tests/world'
import { readCatalog } from '../../catalog/catalogStore'
import { probeDirectKeyCredential } from '../../catalog/directKeyCredential'
import * as secrets from '../../catalog/secrets'
import * as transport from '../../vendor/vendorBaseFallback'

vi.mock('../../catalog/secrets', async original => ({ ...await original<typeof secrets>(), decryptApiKeyRecord: vi.fn() }))
vi.mock('../../vendor/vendorBaseFallback', async original => ({ ...await original<typeof transport>(), fetchVendorWithBaseFallback: vi.fn() }))

afterEach(() => vi.restoreAllMocks())

const now = Date.UTC(2026, 10, 24)
function run(id: string, age: number, cost: number | null, vendor = 'apimart', status = 'succeeded'): NomiEvent[] {
  const base = { v: 1 as const, id, ts: new Date(now - age * 86400000).toISOString(), source: 'runtime' as const, projectId: 'test' }
  return [{ ...base, seq: 1, type: 'vendor.call.requested', payload: { runId: id, recipe: { vendorKey: vendor, modelKey: 'image' } } },
    { ...base, seq: 2, type: 'vendor.call.completed', payload: { runId: id, status, cost: cost === null ? null : { amount: cost, unit: 'credits' } } }]
}
describe('local generation receipts', () => {
  it('separates account, time window and project identity, counts charged runs once, and keeps known totals alongside unknown runs', async () => {
    const first = run('same', 1, 3)
    const result = await summarizeModelUsage('apimart', [
      [...first, first[1], ...run('failed-charged', 1, 10, 'apimart', 'failed'), ...run('outside', 31, 100), ...run('other', 1, 3, 'kie')],
      [...run('same', 7, 0), ...run('old', 30, null)],
    ], now)
    expect(result[7]).toEqual([{ modelKey: 'image', runs: 3, credits: 13, failedChargedRuns: 1 }])
    expect(result[30]).toEqual([{ modelKey: 'image', runs: 4, credits: 13, unknownRuns: 1, failedChargedRuns: 1 }])
  })
  it('includes failed runs only when the provider returned a positive charge, ignoring unbilled or refunded failures', async () => {
    const result = await summarizeModelUsage('apimart', [[
      ...run('ok-1', 1, 1.5),
      ...run('ok-2', 1, 1.5),
      ...run('failed-billed', 1, 1.5, 'apimart', 'failed'),
      ...run('failed-unknown', 1, null, 'apimart', 'failed'),
      ...run('failed-refunded', 1, 0, 'apimart', 'failed'),
      ...run('ok-unknown', 1, null, 'apimart', 'succeeded'),
    ]], now)
    expect(result[7]).toEqual([{ modelKey: 'image', runs: 4, credits: 4.5, unknownRuns: 1, failedChargedRuns: 1 }])
  })
  it('keeps the known sum for 9 billed runs plus 1 unknown run and converts APIMart USD receipts using the snapshot rate', async () => {
    const nine = Array.from({ length: 9 }, (_, i) => run(`ok-${i}`, 1, 1)).flat()
    const usdRun: NomiEvent[] = [
      { v: 1, id: 'usd-req', seq: 1, ts: new Date(now - 86400000).toISOString(), source: 'runtime', type: 'vendor.call.requested', payload: { runId: 'usd-1', recipe: { vendorKey: 'apimart', modelKey: 'video' } } },
      { v: 1, id: 'usd-done', seq: 2, ts: new Date(now - 86400000).toISOString(), source: 'runtime', type: 'vendor.call.completed', payload: { runId: 'usd-1', status: 'succeeded', cost: { amount: 0.15, unit: 'usd', provider: 'apimart' } } },
    ]
    const result = await summarizeModelUsage('apimart', [[...nine, ...run('unknown-1', 1, null), ...usdRun]], now)
    expect(result[7]).toEqual([
      { modelKey: 'image', runs: 10, credits: 9, unknownRuns: 1 },
      { modelKey: 'video', runs: 1, credits: 1.5 },
    ])
  })
  it('never double-counts when poll completion and error fallback both emit completion events', async () => {
    const completed = run('poll-1', 1, 2.5)
    const ipcGuardFallback: NomiEvent = {
      v: 1, id: 'guard-1', seq: 3, ts: new Date(now - 86400000).toISOString(), source: 'runtime',
      type: 'vendor.call.completed', payload: { runId: 'failed-abc12345', status: 'failed', assetCount: 0 },
    }
    const result = await summarizeModelUsage('apimart', [[...completed, completed[1], ipcGuardFallback]], now)
    expect(result[7]).toEqual([{ modelKey: 'image', runs: 1, credits: 2.5 }])
  })
  it('starts today at local midnight, inside the rolling windows', async () => {
    const noon = new Date(2026, 10, 24, 12).getTime()
    const at = (id: string, hours: number) => run(id, hours / 24, 1).map(e => ({ ...e, ts: new Date(noon - hours * 3600000).toISOString() }))
    const result = await summarizeModelUsage('apimart', [[...at('morning', 2), ...at('last-night', 13), ...at('days-ago', 72)]], noon)
    expect(result.today).toEqual([{ modelKey: 'image', runs: 1, credits: 1 }])
    expect(result[7]).toEqual([{ modelKey: 'image', runs: 3, credits: 3 }])
  })
  it('quotes every reference row from the built-in catalog with its own recorded rate or the reason it has none', async () => {
    const world = buildWorld({ projects: [] })
    const restore = world.activate()
    try {
      const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, '2026-11-08T00:00:00Z').state
      // 设置页和发送键同一个价目主人：参考规格一行一个价，或一个原因（同一份入仓快照，不联网）。
      const rows = readModelUnitPrices('apimart', query => quoteReferenceSpec(query, catalog))
      // A key the catalog does not carry silently drops its row; every reference key must resolve.
      expect(rows.map(r => r.modelKey)).toEqual([...UNIT_PRICE_MODEL_KEYS])
      for (const row of rows) {
        expect(row.preview, row.modelKey).not.toBeNull()
        expect(row.preview!.asOf ?? 'catalog', row.modelKey).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      }
      const byKey = Object.fromEntries(rows.map(r => [r.modelKey, r.preview]))
      expect(byKey['gpt-image-2.6-flare']).toMatchObject({ kind: 'output-estimate' })
      expect(byKey['gpt-image-2']).toMatchObject({ kind: 'estimate' })
      expect(byKey['gemini-nano-banana-2.1']).toMatchObject({ kind: 'rough', basis: 'official-token', sourceReason: 'token' })
      // 目录键 doubao-seedance-2.5 与真请求同一规范化成价目里的 seedance-2.5；没规范化会落成「价目未收录」。
      expect(byKey['doubao-seedance-2.5']).toMatchObject({ kind: 'estimate', credits: 2.16 })
    } finally { restore(); world.cleanup() }
  })
  it('makes no network request for other vendors', async () => {
    const request = vi.mocked(transport.fetchVendorWithBaseFallback).mockClear()
    expect(await readModelSettingsAccount('kie', true)).toBeNull()
    expect(request).not.toHaveBeenCalled()
  })
})

it('shares a single bare balance read across settings, credential save and send without inferring a key quota', async () => {
  const vendorKey = 'metaso'
  const key = { vendorKey, apiKey: 'fixture-only', enc: 'safeStorage', enabled: true }
  const world = buildWorld({ encryptedApiKeys: { [vendorKey]: key }, projects: [] })
  const restore = world.activate()
  try {
    const apiKey = 'metaso-loopback-test-key'
    const vendor = readCatalog().vendors.find(row => row.key === vendorKey)!
    vi.mocked(secrets.decryptApiKeyRecord).mockReturnValue(apiKey)
    const reads = vi.mocked(transport.fetchVendorWithBaseFallback).mockClear().mockResolvedValue(Response.json({ balance: 0 }))
    const [settings, account, probe] = await Promise.all([
      readModelSettingsAccount(vendorKey, true), readVendorAccountBalance({ vendorKey }),
      probeDirectKeyCredential(vendor, apiKey, { fetchImpl: (url, init) => reads(String(url), init ?? {}) }),
    ])
    expect(probe).toBe('saved')
    expect(reads).toHaveBeenCalledTimes(1)
    expect(settings).toMatchObject({ accountCredits: 0, keyCredits: null, unlimited: false, quotaStaleSince: null })
    expect(account).toMatchObject({ remainCredits: 0 })
    expect(await probeDirectKeyCredential(vendor, apiKey, { fetchImpl: async () => new Response(null, { status: 401 }) })).toBe('invalid-key')
  } finally { restore(); world.cleanup(); vi.mocked(transport.fetchVendorWithBaseFallback).mockReset() }
})

describe('APIMart account snapshot', () => {
  it('shares reads, distinguishes zero and unlimited, and keeps stale credits only within one credential revision', async () => {
    const vendor = { key: 'apimart', name: 'APIMart', baseUrlHint: 'https://api.apimart.ai', enabled: true, authType: 'bearer' as const }
    const key = { vendorKey: vendor.key, apiKey: 'fixture-one', enc: 'safeStorage', enabled: true }
    const world = buildWorld({ encryptedApiKeys: { apimart: key }, projects: [] })
    const restore = world.activate()
    try {
      vi.mocked(secrets.decryptApiKeyRecord).mockReturnValue('sample-key-1234')
      let online = true
      let funds: Record<string, number> = { remain_credits: 0 }
      const reads = vi.mocked(transport.fetchVendorWithBaseFallback).mockImplementation(async (url, init) => {
        expect(init?.method).toBe('GET')
        expect(init?.redirect).toBe('error')
        if (String(url).endsWith('/user/balance')) return online ? Response.json({ data: funds }) : new Response(null, { status: 503 })
        return Response.json({ unlimited_quota: true })
      })
      const [first, same] = await Promise.all([readModelSettingsAccount('apimart', true), readModelSettingsAccount('apimart')])
      expect(reads).toHaveBeenCalledTimes(2)
      expect(first).toMatchObject({ accountCredits: 0, keySuffix: '1234', unlimited: true, accountStaleSince: null })
      expect(same).toEqual(first)
      online = false
      expect(await readModelSettingsAccount('apimart', true)).toMatchObject({ accountCredits: 0, accountStaleSince: first?.observedAt, unlimited: true })
      online = true
      funds = { remain_balance: 0.75 }
      const amount = await readModelSettingsAccount('apimart', true)
      expect(amount).toMatchObject({ accountCredits: null, reportedBalance: 0.75, accountStaleSince: null })
      online = false
      expect(await readModelSettingsAccount('apimart', true)).toMatchObject({
        accountCredits: null, reportedBalance: 0.75, accountStaleSince: amount?.observedAt,
      })
      buildWorld({ rootDir: world.rootDir, projects: [], encryptedApiKeys: { apimart: { ...key, apiKey: 'fixture-two' } } })
      expect(await readModelSettingsAccount('apimart')).toMatchObject({ accountCredits: null, reportedBalance: null, accountStaleSince: null })
      buildWorld({ rootDir: world.rootDir, projects: [], catalog: { vendors: [{ ...vendor, baseUrlHint: 'https://relay.invalid' }] } })
      expect(await readModelSettingsAccount('apimart', true)).toBeNull()
      expect(reads).toHaveBeenCalledTimes(10)
    } finally { restore(); world.cleanup() }
  })
})
