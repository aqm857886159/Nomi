import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NomiEvent } from '../../events/types'
import { PI_CONTEXT_OVERFLOW_MESSAGE } from '../../shared/agentLane/laneAssistantFault'
import { otherChatCosts, readProjectChatUsage } from '../../agentLane/laneSession.mjs'
import { readModelSettingsAccount, readVendorAccountBalance } from './vendorAccountBalance'
import { readModelUnitPrices, summarizeModelChatUsage, summarizeModelUsage, UNIT_PRICE_MODEL_KEYS } from './modelSettingsUsage'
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

  it('counts priced, unpriced, compaction, and cross-provider chat turns per vendor while excluding local assistants', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-chat-usage-v3-'))
    try {
      const laneDir = path.join(dir, '.nomi', 'agent-sessions', '--nomi-lane-main--')
      fs.mkdirSync(laneDir, { recursive: true })
      const sessionId = '01a2b103-3ff8-7455-8b61-e18b9aeb0001'
      const ts = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString()
      const ms = (hoursAgo: number) => now - hoursAgo * 3_600_000
      const usage = (total: number) => ({
        input: 1000, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 1100,
        cost: { input: total, output: 0, cacheRead: 0, cacheWrite: 0, total },
      })
      const lines = [
        { type: 'session', version: 3, id: sessionId, timestamp: ts(48), cwd: '/nomi-lane/main' },
        // Turn 1: priced apimart ($0.10)
        { type: 'custom_message', customType: 'nomi.input', id: 'u1', parentId: null, timestamp: ts(20), content: 'one', display: true, details: {} },
        { type: 'message', id: 'a1', parentId: 'u1', timestamp: ts(20), message: { role: 'assistant', provider: 'apimart', model: 'gemini-4-neon', timestamp: ms(20), content: [{ type: 'text', text: 'ok' }], usage: usage(0.10) } },
        { type: 'custom', customType: 'nomi.ui.trace', id: 'n1', parentId: null, timestamp: ts(20), data: { runId: 'r1', fromTipId: null, tipId: 'a1', startedAt: ms(20), endedAt: ms(20) + 100, status: 'completed', pricing: 'priced', error: null, model: { provider: 'apimart', model: 'gemini-4-neon' }, tools: [] } },
        // Turn 2: priced apimart ($0.25)
        { type: 'custom_message', customType: 'nomi.input', id: 'u2', parentId: 'a1', timestamp: ts(18), content: 'two', display: true, details: {} },
        { type: 'message', id: 'a2', parentId: 'u2', timestamp: ts(18), message: { role: 'assistant', provider: 'apimart', model: 'gemini-4-neon', timestamp: ms(18), content: [{ type: 'text', text: 'ok' }], usage: usage(0.25) } },
        { type: 'custom', customType: 'nomi.ui.trace', id: 'n2', parentId: null, timestamp: ts(18), data: { runId: 'r2', fromTipId: 'a1', tipId: 'a2', startedAt: ms(18), endedAt: ms(18) + 100, status: 'completed', pricing: 'priced', error: null, model: { provider: 'apimart', model: 'gemini-4-neon' }, tools: [] } },
        // Turn 3: priced apimart ($0.40) + background compaction usage ($0.12) + hook compaction swap without usage (must not double-count or mark unknown)
        { type: 'custom_message', customType: 'nomi.input', id: 'u3', parentId: 'a2', timestamp: ts(10), content: 'three', display: true, details: {} },
        { type: 'message', id: 'a3', parentId: 'u3', timestamp: ts(10), message: { role: 'assistant', provider: 'apimart', model: 'gemini-4-neon', timestamp: ms(10), content: [{ type: 'text', text: 'ok' }], usage: usage(0.40) } },
        { type: 'usage', id: 'c3', parentId: 'a3', timestamp: ts(9.9), kind: 'compaction', provider: 'apimart', model: 'gemini-4-neon', usage: usage(0.12), note: JSON.stringify({ pricing: 'priced', tipId: 'a3' }) },
        { type: 'compaction', id: 'c3swap', parentId: 'c3', timestamp: ts(9.8), summary: 'compacted', firstKeptEntryId: 'u3', tokensBefore: 9000, fromHook: true },
        { type: 'custom', customType: 'nomi.ui.trace', id: 'n3', parentId: null, timestamp: ts(10), data: { runId: 'r3', fromTipId: 'a2', tipId: 'c3swap', startedAt: ms(10), endedAt: ms(10) + 100, status: 'completed', pricing: 'priced', error: null, model: { provider: 'apimart', model: 'gemini-4-neon' }, tools: [] } },
        // Turn 4: unpriced apimart (must NOT be counted as 0)
        { type: 'custom_message', customType: 'nomi.input', id: 'u4', parentId: 'c3swap', timestamp: ts(8), content: 'four', display: true, details: {} },
        { type: 'message', id: 'a4', parentId: 'u4', timestamp: ts(8), message: { role: 'assistant', provider: 'apimart', model: 'custom-unpriced', timestamp: ms(8), content: [{ type: 'text', text: 'ok' }], usage: usage(0) } },
        { type: 'custom', customType: 'nomi.ui.trace', id: 'n4', parentId: null, timestamp: ts(8), data: { runId: 'r4', fromTipId: 'c3swap', tipId: 'a4', startedAt: ms(8), endedAt: ms(8) + 100, status: 'completed', pricing: 'unpriced', error: null, model: { provider: 'apimart', model: 'custom-unpriced' }, tools: [] } },
        // Turn 5: local assistant (must be excluded even with non-zero cost)
        { type: 'custom_message', customType: 'nomi.input', id: 'u5', parentId: 'a4', timestamp: ts(6), content: 'five', display: true, details: {} },
        { type: 'message', id: 'a5', parentId: 'u5', timestamp: ts(6), message: { role: 'assistant', provider: 'local-text', model: 'ollama-qwen', timestamp: ms(6), content: [{ type: 'text', text: 'local' }], usage: usage(0.99) } },
        { type: 'custom', customType: 'nomi.ui.trace', id: 'n5', parentId: null, timestamp: ts(6), data: { runId: 'r5', fromTipId: 'a4', tipId: 'a5', startedAt: ms(6), endedAt: ms(6) + 100, status: 'completed', pricing: 'priced', error: null, model: { provider: 'local-text', model: 'ollama-qwen' }, tools: [] } },
        // Turn 6: single turn split across two providers (apimart $0.20 + openai $0.35)
        { type: 'custom_message', customType: 'nomi.input', id: 'u6', parentId: 'a5', timestamp: ts(2), content: 'six', display: true, details: {} },
        { type: 'message', id: 'a6a', parentId: 'u6', timestamp: ts(2), message: { role: 'assistant', provider: 'apimart', model: 'gemini-4-neon', timestamp: ms(2), content: [{ type: 'text', text: 'part1' }], usage: usage(0.20) } },
        { type: 'custom', customType: 'nomi.ui.trace', id: 'n6a', parentId: null, timestamp: ts(2), data: { runId: 'r6a', fromTipId: 'a5', tipId: 'a6a', startedAt: ms(2), endedAt: ms(2) + 50, status: 'aborted', pricing: 'priced', error: null, model: { provider: 'apimart', model: 'gemini-4-neon' }, tools: [] } },
        { type: 'message', id: 'a6b', parentId: 'a6a', timestamp: ts(1.9), message: { role: 'assistant', provider: 'openai', model: 'gpt-5', timestamp: ms(1.9), content: [{ type: 'text', text: 'part2' }], usage: usage(0.35) } },
        { type: 'custom', customType: 'nomi.ui.trace', id: 'n6b', parentId: null, timestamp: ts(1.9), data: { runId: 'r6b', fromTipId: 'a6a', tipId: 'a6b', startedAt: ms(1.9), endedAt: ms(1.9) + 50, status: 'completed', pricing: 'priced', error: null, model: { provider: 'openai', model: 'gpt-5' }, tools: [] } },
      ]
      fs.writeFileSync(path.join(laneDir, `2026-11-23T00-00-00-000Z_${sessionId}.jsonl`), `${lines.map(l => JSON.stringify(l)).join('\n')}\n`)

      const gen = await summarizeModelUsage('apimart', [run('img-1', 1, 3)], now)
      expect(gen[7]).toEqual([{ modelKey: 'image', runs: 1, credits: 3 }])

      const apimart = summarizeModelChatUsage('apimart', [await readProjectChatUsage(dir, 'apimart', now)])
      expect(apimart[7]).toMatchObject({ messages: 5, unit: 'credits', unknownMessages: 1 })
      expect(apimart[7]?.estimatedUsd).toBeCloseTo(1.07, 6)
      expect(apimart[7]?.estimatedCredits).toBeCloseTo(10.7, 6)
      expect(apimart[7]?.incomplete).toBeUndefined()

      const openai = summarizeModelChatUsage('openai', [await readProjectChatUsage(dir, 'openai', now)])
      expect(openai[7]).toMatchObject({ messages: 1, unit: 'usd', estimatedCredits: null })
      expect(openai[7]?.estimatedUsd).toBeCloseTo(0.35, 6)
      expect(openai[7]?.unknownMessages).toBeUndefined()

      const local = summarizeModelChatUsage('local-text', [await readProjectChatUsage(dir, 'local-text', now)])
      expect(local[7]).toBeUndefined()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('matches top-bar projectCost across all vendors, reads historical v4 read-only, skips overflow duplicates, and flags unreadable sessions as incomplete', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-chat-usage-v4-'))
    try {
      const laneDir = path.join(dir, '.nomi', 'agent-sessions', '--nomi-lane-main--')
      fs.mkdirSync(laneDir, { recursive: true })
      const sessionId = '01a2a259-a1bd-71a2-8750-5b1d1cc7a705'
      const tsMs = now - 3 * 3_600_000
      const usage = (total: number) => ({
        input: 5000, output: 300, cacheRead: 0, cacheWrite: 0, totalTokens: 5300,
        cost: { input: total, output: 0, cacheRead: 0, cacheWrite: 0, total },
      })
      const v4Lines = [
        { v: 4, kind: 'header', id: sessionId, storageVersion: 1, createdAt: tsMs, cwd: '/nomi-lane/main' },
        { seq: 1, kind: 'entry', entry: { id: 'u1', parentId: null, timestamp: tsMs, type: 'message', message: { role: 'nomi.input', content: 'old v4 prompt', timestamp: tsMs, context: {} } } },
        { seq: 2, kind: 'entry', entry: { id: 'a1', parentId: 'u1', timestamp: tsMs + 1000, type: 'message', message: { role: 'assistant', provider: 'apimart', model: 'gemini-4-neon', timestamp: tsMs + 1000, content: [{ type: 'text', text: 'reply' }], usage: usage(0.30) } } },
        // Duplicate overflow stub copied from a1 — must not double-count
        { seq: 3, kind: 'entry', entry: { id: 'a1dup', parentId: 'a1', timestamp: tsMs + 1001, type: 'message', message: { role: 'assistant', provider: 'apimart', model: 'gemini-4-neon', timestamp: tsMs + 1000, content: [], stopReason: 'error', errorMessage: PI_CONTEXT_OVERFLOW_MESSAGE, usage: usage(0.30) } } },
        // Synchronous compaction inside the same run
        { seq: 4, kind: 'entry', entry: { id: 'cmp1', parentId: 'a1dup', timestamp: tsMs + 2000, type: 'compaction', summary: 'summary', firstKeptEntryId: 'u1', tokensBefore: 9000, usage: usage(0.12) } },
        { seq: 5, kind: 'entry', entry: { id: 'n1', parentId: null, timestamp: tsMs + 3000, type: 'custom', customType: 'nomi.ui.trace', data: { runId: 'r1', fromTipId: null, tipId: 'cmp1', startedAt: tsMs, endedAt: tsMs + 3000, status: 'completed', pricing: 'priced', error: null, model: { provider: 'apimart', model: 'gemini-4-neon' }, tools: [] } } },
      ]
      const filePath = path.join(laneDir, `2026-11-23T00-00-00-000Z_${sessionId}.jsonl`)
      const rawBefore = `${v4Lines.map(l => JSON.stringify(l)).join('\n')}\n`
      fs.writeFileSync(filePath, rawBefore)

      // Second session on another vendor so parity checks sum across all vendors
      const lane2Dir = path.join(dir, '.nomi', 'agent-sessions', '--nomi-lane-second--')
      fs.mkdirSync(lane2Dir, { recursive: true })
      const session2 = '01a2a259-a1bd-71a2-8750-5b1d1cc7a706'
      const v3Lines = [
        { type: 'session', version: 3, id: session2, timestamp: new Date(tsMs).toISOString(), cwd: '/nomi-lane/second' },
        { type: 'custom_message', customType: 'nomi.input', id: 'u2', parentId: null, timestamp: new Date(tsMs).toISOString(), content: 'second', display: true, details: {} },
        { type: 'message', id: 'a2', parentId: 'u2', timestamp: new Date(tsMs + 1000).toISOString(), message: { role: 'assistant', provider: 'openai', model: 'gpt-5', timestamp: tsMs + 1000, content: [{ type: 'text', text: 'ok' }], usage: usage(0.18) } },
        { type: 'custom', customType: 'nomi.ui.trace', id: 'n2', parentId: null, timestamp: new Date(tsMs + 2000).toISOString(), data: { runId: 'r2', fromTipId: null, tipId: 'a2', startedAt: tsMs, endedAt: tsMs + 2000, status: 'completed', pricing: 'priced', error: null, model: { provider: 'openai', model: 'gpt-5' }, tools: [] } },
      ]
      fs.writeFileSync(path.join(lane2Dir, `2026-11-23T00-00-00-000Z_${session2}.jsonl`), `${v3Lines.map(l => JSON.stringify(l)).join('\n')}\n`)

      const topBar = await otherChatCosts(dir, '', '')
      const apimart = summarizeModelChatUsage('apimart', [await readProjectChatUsage(dir, 'apimart', now)])
      const openai = summarizeModelChatUsage('openai', [await readProjectChatUsage(dir, 'openai', now)])
      expect(apimart[30]).toMatchObject({ messages: 1, unit: 'credits' })
      expect(apimart[30]?.estimatedUsd).toBeCloseTo(0.42, 6)
      expect(apimart[30]?.estimatedCredits).toBeCloseTo(4.2, 6)
      expect(openai[30]?.estimatedUsd).toBeCloseTo(0.18, 6)
      expect(topBar.state).toBe('known')
      expect(topBar.state === 'known' ? topBar.value : -1).toBeCloseTo((apimart[30]?.estimatedUsd ?? 0) + (openai[30]?.estimatedUsd ?? 0), 6)
      expect(fs.readFileSync(filePath, 'utf8')).toBe(rawBefore)

      // Add a corrupt session file: must not silently drop it, must mark incomplete while preserving known sum
      const badDir = path.join(dir, '.nomi', 'agent-sessions', '--nomi-lane-broken--')
      fs.mkdirSync(badDir, { recursive: true })
      fs.writeFileSync(path.join(badDir, 'broken.jsonl'), '{"not valid json\n')
      const partial = summarizeModelChatUsage('apimart', [await readProjectChatUsage(dir, 'apimart', now)])
      expect(partial[30]).toMatchObject({ messages: 1, unit: 'credits', incomplete: true })
      expect(partial[30]?.estimatedCredits).toBeCloseTo(4.2, 6)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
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
