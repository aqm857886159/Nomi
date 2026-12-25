import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTempDir } from './_test-temp.mjs'
import { authorizeBatch, probeWeeklyModels, type LivenessReceipt } from './model-liveness'
import { RadarError } from './model-radar'
import { APIMART_VENDOR_SEED } from '../electron/catalog/apimartVendor'

function tempReceipt(previous?: LivenessReceipt[]) {
  const file = path.join(makeTempDir('weekly-probe-'), 'liveness.json')
  if (previous) fs.writeFileSync(file, JSON.stringify({ receipts: previous }))
  return file
}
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
    const receipts = await probeWeeklyModels({ ...input, now })
    expect(receipts.map((row) => row.ok)).toEqual([true, false])
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({ model: 'one', max_tokens: 1, stream: false })
    expect(fetcher.mock.calls[0][0]).toBe('https://api.apimart.ai/api/v1/chat/completions')
    expect(fetcher.mock.calls[0][1].headers).toEqual({ Authorization: 'Bearer SENTINEL', 'Content-Type': 'application/json' })
    expect(readReceipts(input.receiptPath)).toEqual(receipts)
    expect(JSON.stringify(receipts)).not.toContain('SENTINEL')
    await probeWeeklyModels({ ...input, now: '2026-09-09T00:00:00Z' })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('offers only due models for approval and never looks up keys after refusal', async () => {
    const apiKey = vi.fn()
    const offered: string[] = []
    await expect(probeWeeklyModels({
      receiptPath: tempReceipt([
        { vendorKey: 'apimart', modelKey: 'fresh', ok: true, checkedAt: '2026-09-07T00:00:00Z' },
        { vendorKey: 'apimart', modelKey: 'due', ok: true, checkedAt: '2026-09-01T00:00:00Z' },
      ]),
      vendors: [APIMART_VENDOR_SEED], models: () => [{ modelKey: 'fresh' }, { modelKey: 'due' }],
      apiKey, now,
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
    const receipts = await probeWeeklyModels({ receiptPath: tempReceipt(), vendors: [APIMART_VENDOR_SEED], models: () => [{ modelKey: 'one' }], apiKey: () => key, now, authorize: () => fetcher })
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
      receiptPath: tempReceipt(), vendors: [APIMART_VENDOR_SEED], now, apiKey: () => 'SENTINEL',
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
    const previous = [6, 7, 8].map(days => ({
      vendorKey: 'apimart', modelKey: `day-${days}`, checkedAt: new Date(Date.parse(now) - days * 86400000).toISOString(), ok: false,
    }))
    const receiptPath = tempReceipt(previous)
    const snapshots: LivenessReceipt[][] = []
    const receipts = await probeWeeklyModels({
      receiptPath, vendors: [APIMART_VENDOR_SEED], now, models: () => previous, apiKey: () => 'SENTINEL',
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

  it('keeps a dispatch 604,791 seconds later even if its completion write failed in a slow batch', async () => {
    const receiptPath = tempReceipt()
    let ms = Date.parse(now)
    const clock = () => new Date(ms).toISOString()
    const fetcher = vi.fn(async () => {
      ms += 15_000
      if (fetcher.mock.calls.length === 2) {
        vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('completion write failed') })
      }
      return success()
    })
    const input = {
      receiptPath, vendors: [APIMART_VENDOR_SEED], now: clock, models: () => [{ modelKey: 'first' }, { modelKey: 'second' }],
      apiKey: () => 'SENTINEL', authorize: () => fetcher,
    }
    await expect(probeWeeklyModels(input)).rejects.toThrow('completion write failed')
    const previous = readReceipts(receiptPath)
    const secondDispatch = Date.parse(now) + 15_000
    ms = secondDispatch + 604_791_000
    await probeWeeklyModels(input)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(previous).toMatchObject([
      { modelKey: 'first', checkedAt: new Date(secondDispatch).toISOString(), ok: true },
      { modelKey: 'second', checkedAt: new Date(secondDispatch).toISOString(), reason: 'dispatched' },
    ])
    expect(readReceipts(receiptPath)).toEqual(previous)
  })

  it('preserves receipts when the clock jumps backward and still probes new models', async () => {
    const previous = [{ vendorKey: 'apimart', modelKey: 'fresh', checkedAt: now, ok: true }]
    const receiptPath = tempReceipt(previous)
    const fetcher = vi.fn(success)
    await probeWeeklyModels({
      receiptPath, vendors: [APIMART_VENDOR_SEED], now: '2026-09-07T23:59:59Z',
      models: () => [{ modelKey: 'fresh' }, { modelKey: 'new' }], apiKey: () => 'SENTINEL', authorize: () => fetcher,
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(readReceipts(receiptPath)).toEqual([previous[0], expect.objectContaining({ modelKey: 'new', ok: true })])
  })

  it.each([
    { clock: 'invalid', checkedAt: now },
    { clock: now, checkedAt: 'invalid' },
  ])('rejects clock=$clock, checkedAt=$checkedAt before approval and leaves the ledger intact', async ({ clock, checkedAt }) => {
    const previous = [{ vendorKey: 'apimart', modelKey: 'one', ok: true, checkedAt }]
    const receiptPath = tempReceipt(previous)
    const fetcher = vi.fn(success)
    const authorize = vi.fn(() => fetcher)
    await expect(probeWeeklyModels({
      receiptPath, vendors: [APIMART_VENDOR_SEED], now: clock, models: () => previous,
      apiKey: () => 'SENTINEL', authorize,
    })).rejects.toThrow(RadarError)
    expect(authorize).not.toHaveBeenCalled()
    expect(fetcher).not.toHaveBeenCalled()
    expect(readReceipts(receiptPath)).toEqual(previous)
  })

  it.each([
    { dispatch: 'invalid', completion: '2026-09-08T00:00:02Z', expected: '2026-09-08T00:00:02Z' },
    { dispatch: now, completion: 'invalid', expected: now },
    { dispatch: 'invalid', completion: 'invalid', expected: null },
  ])('keeps a valid checkpoint across dispatch=$dispatch and completion=$completion', async ({ dispatch, completion, expected }) => {
    const receiptPath = tempReceipt([{ vendorKey: 'apimart', modelKey: 'one', ok: false, reason: 'credential-missing' }])
    const times = [now, dispatch, completion]
    const checkpoints: LivenessReceipt[][] = []
    const fetcher = vi.fn(() => {
      checkpoints.push(readReceipts(receiptPath))
      return success()
    })
    const input = {
      receiptPath, vendors: [APIMART_VENDOR_SEED], models: () => [{ modelKey: 'one' }],
      apiKey: () => 'SENTINEL', authorize: () => fetcher,
    }
    const batch = probeWeeklyModels({ ...input, now: () => times.shift()! })
    if (expected === null) {
      await expect(batch).rejects.toThrow(RadarError)
      expect(readReceipts(receiptPath)).toEqual(checkpoints[0])
    } else {
      await batch
      expect(readReceipts(receiptPath)).toMatchObject([{ checkedAt: expected, ok: true }])
    }
    expect(checkpoints).toMatchObject([[{ checkedAt: now, reason: 'dispatched' }]])
    await probeWeeklyModels({ ...input, now: '2026-09-08T00:00:03Z' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('keeps a full week from dispatch when the clock rolls back an hour during POST', async () => {
    const receiptPath = tempReceipt()
    const dispatch = Date.parse(now)
    let ms = dispatch
    const fetcher = vi.fn(async () => {
      ms -= 3_600_000
      return success()
    })
    const run = () => probeWeeklyModels({
      receiptPath, vendors: [APIMART_VENDOR_SEED], now: () => new Date(ms).toISOString(),
      models: () => [{ modelKey: 'one' }], apiKey: () => 'SENTINEL', authorize: () => fetcher,
    })
    await run()
    const completed = readReceipts(receiptPath)
    ms = dispatch + 604_791_000
    await run()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(completed).toMatchObject([{ checkedAt: new Date(dispatch).toISOString(), ok: true }])
    expect(readReceipts(receiptPath)).toEqual(completed)
    ms = dispatch + 604_800_000
    await run()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('holds an exclusive SQLite transaction across an awaited POST and releases it after the batch', async () => {
    const receiptPath = tempReceipt()
    const models = Array.from({ length: 24 }, (_, i) => ({ modelKey: `m${i}` }))
    const posts: string[] = []
    let resume!: () => void
    const pending = new Promise<void>(resolve => { resume = resolve })
    const run = () => probeWeeklyModels({
      receiptPath, vendors: [APIMART_VENDOR_SEED], now, models: () => models, apiKey: () => 'SENTINEL',
      authorize: () => async (_url, init) => {
        posts.push(JSON.parse(String(init?.body)).model)
        if (posts.length === 1) await pending
        return success()
      },
    })
    const suspended = run()
    const other = new DatabaseSync(`${receiptPath}.lock.sqlite`)
    try {
      expect(posts).toEqual(['m0'])
      expect(() => other.exec('SELECT * FROM sqlite_schema')).toThrow(/locked|busy/i)
      expect(() => other.exec('BEGIN EXCLUSIVE')).toThrow(/locked|busy/i)
      await expect(run()).rejects.toThrow('无法独占探活收据，未发送请求。')
      expect(posts).toEqual(['m0'])
      expect(readReceipts(receiptPath)).toMatchObject([{ modelKey: 'm0', reason: 'dispatched' }])
    } finally {
      other.close()
      resume()
      await suspended
    }
    await run()
    expect(posts).toEqual(models.map(model => model.modelKey))
    expect(readReceipts(receiptPath)).toHaveLength(models.length)
  })

  it('rejects malformed or impossible ISO timestamps before sending any POST', async () => {
    const receiptPath = tempReceipt()
    const fetcher = vi.fn(success)
    await expect(probeWeeklyModels({
      receiptPath, vendors: [APIMART_VENDOR_SEED], now: 'not-a-date-1',
      models: () => [{ modelKey: 'one' }], apiKey: () => 'SENTINEL', authorize: () => fetcher,
    })).rejects.toThrow('探活时钟无效，未发送请求。')
    expect(fetcher).toHaveBeenCalledTimes(0)

    for (const bad of ['not-a-date-1', '2026-02-30T00:00:00Z']) {
      fs.writeFileSync(receiptPath, JSON.stringify({
        generatedAt: now,
        receipts: [{ vendorKey: APIMART_VENDOR_SEED.key, modelKey: 'one', checkedAt: bad, ok: true }],
      }))
      await expect(probeWeeklyModels({
        receiptPath, vendors: [APIMART_VENDOR_SEED], now,
        models: () => [{ modelKey: 'one' }], apiKey: () => 'SENTINEL', authorize: () => fetcher,
      })).rejects.toThrow('探活收据 checkedAt 无效，未发送请求。')
      expect(fetcher).toHaveBeenCalledTimes(0)
    }

    fs.rmSync(receiptPath, { force: true })
    const times = [now, 'not-a-date-1', 'not-a-date-1']
    await expect(probeWeeklyModels({
      receiptPath, vendors: [APIMART_VENDOR_SEED], now: () => times.shift() ?? now,
      models: () => [{ modelKey: 'one' }, { modelKey: 'two' }], apiKey: () => 'SENTINEL', authorize: () => fetcher,
    })).rejects.toThrow('探活派发和完成时间均无效，已保留派发收据并停止后续请求。')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(readReceipts(receiptPath)).toMatchObject([{ modelKey: 'one', checkedAt: now, reason: 'dispatched' }])

    await probeWeeklyModels({
      receiptPath, vendors: [APIMART_VENDOR_SEED], now: '2026-09-08T00:00:03Z',
      models: () => [{ modelKey: 'one' }], apiKey: () => 'SENTINEL', authorize: () => fetcher,
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('retains the absent model across a 24 → 23 → 24 roster change without refreshing its timestamp', async () => {
    const receiptPath = tempReceipt()
    const fetcher = vi.fn(success)
    const run = (length: number, at: string) => probeWeeklyModels({
      receiptPath, vendors: [APIMART_VENDOR_SEED], now: at, apiKey: () => 'SENTINEL', authorize: () => fetcher,
      models: () => Array.from({ length }, (_, i) => ({ modelKey: `m${i}` })),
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
