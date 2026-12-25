import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTempDir } from './_test-temp.mjs'
import { authorizeBatch, probeWeeklyModels, type LivenessReceipt } from './model-liveness'
import { APIMART_VENDOR_SEED } from '../electron/catalog/apimartVendor'

const tempReceipt = () => path.join(makeTempDir('weekly-probe-'), 'liveness.json')
const readReceipts = (file: string): LivenessReceipt[] => JSON.parse(fs.readFileSync(file, 'utf8')).receipts
const now = '2026-09-08T00:00:00Z'
const success = async () => Response.json({ choices: [{ message: { content: 'Hi' } }] })

describe('weekly vendor-declared liveness', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('renders each model into the declared cheapest request and isolates failures without leaking secrets', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: 'Hi' } }] })))
      .mockResolvedValueOnce(new Response('echo SENTINEL', { status: 400 }))
    const input = { receiptPath: tempReceipt(), vendors: [APIMART_VENDOR_SEED], models: () => [{ modelKey: 'one' }, { modelKey: 'two' }],
      apiKey: () => 'SENTINEL', authorize: () => fetcher }
    const receipts = await probeWeeklyModels({ ...input, previous: [], now: '2026-09-08T00:00:00Z' })
    expect(receipts.map((row) => row.ok)).toEqual([true, false])
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({ model: 'one', max_tokens: 1, stream: false })
    expect(fetcher.mock.calls[0][0]).toBe('https://api.apimart.ai/api/v1/chat/completions')
    expect(fetcher.mock.calls[0][1].headers).toEqual({ Authorization: 'Bearer SENTINEL', 'Content-Type': 'application/json' })
    expect(readReceipts(input.receiptPath)).toEqual(receipts)
    expect(JSON.stringify(receipts)).not.toContain('SENTINEL')
    await probeWeeklyModels({ ...input, previous: receipts, now: '2026-09-09T00:00:00Z' })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('offers only due models for approval and never looks up keys after refusal', async () => {
    const apiKey = vi.fn()
    const offered: string[] = []
    await expect(probeWeeklyModels({
      receiptPath: tempReceipt(), vendors: [APIMART_VENDOR_SEED], models: () => [{ modelKey: 'fresh' }, { modelKey: 'due' }],
      apiKey, now: '2026-09-08T00:00:00Z',
      previous: [
        { vendorKey: 'apimart', modelKey: 'fresh', ok: true, checkedAt: '2026-09-07T00:00:00Z' },
        { vendorKey: 'apimart', modelKey: 'due', ok: true, checkedAt: '2026-09-01T00:00:00Z' },
      ],
      authorize: (targets) => {
        offered.push(...targets.map(({ model }) => model.modelKey))
        throw new Error('declined')
      },
    })).rejects.toThrow('declined')
    expect(offered).toEqual(['due'])
    expect(apiKey).not.toHaveBeenCalled()
  })
  it.each(['', 'SENTINEL\r', '\nSENTINEL', 'SENT\tINEL', 'SENT\x01INEL', 'SENT\x7fINEL', 'SENT\x85INEL'])('missing or invalid key #%# never dispatches or earns a timestamp', async (key) => {
    const fetcher = vi.fn()
    const receipts = await probeWeeklyModels({ receiptPath: tempReceipt(), vendors: [APIMART_VENDOR_SEED], models: () => [{ modelKey: 'one' }], apiKey: () => key, previous: [], now, authorize: () => fetcher })
    expect(receipts[0]).toMatchObject({ ok: false, reason: key ? 'credential-invalid' : 'credential-missing' })
    expect(receipts[0].checkedAt).toBeUndefined()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('sends 32 one-token requests for USD 0.001184 and rejects 33 before any dispatch', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetcher = vi.fn(success)
    vi.stubGlobal('fetch', fetcher)
    // 16 input tokens at $2/M plus 1 output token at $5/M = 37 microdollars per model.
    const tokenPricing = { inputPerMTokUsd: 2, outputPerMTokUsd: 5, source: { url: 'https://example.test', checkedAt: now } }
    const run = (length: number) => probeWeeklyModels({
      receiptPath: tempReceipt(), vendors: [APIMART_VENDOR_SEED], now, previous: [], apiKey: () => 'SENTINEL',
      models: () => Array.from({ length }, (_, i) => ({ modelKey: `m${i}`, tokenPricing })),
      authorize: targets => authorizeBatch(targets, true),
    })
    await run(32)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('USD 0.001184。'))
    expect(fetcher).toHaveBeenCalledTimes(32)
    fetcher.mockClear()
    await expect(run(33)).rejects.toThrow(/32/)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('keeps a six-day-old attempt, sends at seven and eight days, and writes before each POST', async () => {
    const receiptPath = tempReceipt()
    const previous = [6, 7, 8].map(days => ({
      vendorKey: 'apimart', modelKey: `day-${days}`, checkedAt: new Date(Date.parse(now) - days * 86400000).toISOString(), ok: false,
    }))
    const snapshots: LivenessReceipt[][] = []
    const receipts = await probeWeeklyModels({
      receiptPath, vendors: [APIMART_VENDOR_SEED], previous, now, models: () => previous, apiKey: () => 'SENTINEL',
      authorize: () => async () => {
        snapshots.push(readReceipts(receiptPath))
        return success()
      },
    })
    const pending = (modelKey: string) => ({ vendorKey: 'apimart', modelKey, checkedAt: now, ok: false, reason: 'dispatched' })
    const done = (modelKey: string) => ({ vendorKey: 'apimart', modelKey, checkedAt: now, ok: true, status: 200 })
    expect(snapshots).toEqual([[previous[0], pending('day-7')], [previous[0], done('day-7'), pending('day-8')]])
    expect(receipts).toEqual([previous[0], done('day-7'), done('day-8')])
    expect(readReceipts(receiptPath)).toEqual(receipts)
  })

  it('retains the absent model across a 24 → 23 → 24 roster change without refreshing its timestamp', async () => {
    const receiptPath = tempReceipt()
    const fetcher = vi.fn(success)
    const run = (length: number, at: string) => probeWeeklyModels({
      receiptPath, vendors: [APIMART_VENDOR_SEED], now: at, apiKey: () => 'SENTINEL', authorize: () => fetcher,
      models: () => Array.from({ length }, (_, i) => ({ modelKey: `m${i}` })),
      previous: fs.existsSync(receiptPath) ? readReceipts(receiptPath) : [],
    })
    const first = await run(24, now)
    expect(fetcher).toHaveBeenCalledTimes(24)
    await run(23, '2026-09-09T00:00:00Z')
    expect(readReceipts(receiptPath)).toEqual(first)
    await run(24, '2026-09-14T00:00:00Z')
    expect(fetcher).toHaveBeenCalledTimes(24)
    expect(readReceipts(receiptPath)).toEqual(first)
  })
})
