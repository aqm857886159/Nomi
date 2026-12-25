/** Weekly paid evidence is separate from free list evidence and never mutates the app catalog. */
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { buildHttpRequest, appendQueryParams } from '../electron/ai/requestPipeline.ts'
import { readNestedRecord } from '../electron/jsonUtils.ts'
import { BUILTIN_VENDOR_SEEDS, type ProbeDeclaration, type VendorSeed } from '../electron/catalog/builtinVendorSeeds.ts'
import type { Model } from '../electron/catalog/types.ts'
import { writeFileAtomicSync } from './lib/atomicFile.mjs'
import { modelRadarResultDir, radarApiKey, RadarError, seededChatModels } from './model-radar.ts'

export type LivenessReceipt = {
  vendorKey: string
  modelKey: string
  checkedAt?: string
  ok: boolean
  status?: number
  reason?: 'credential-missing' | 'credential-invalid' | 'dispatched' | 'network' | 'invalid-response' | 'upstream'
}
const WEEK_MS = 7 * 24 * 60 * 60_000
type ProbeModel = Pick<Model, 'modelKey' | 'tokenPricing'>
type Target = { vendor: VendorSeed; declaration: ProbeDeclaration; model: ProbeModel }

type ProbeInput = {
  vendors: readonly VendorSeed[]
  models: (vendorKey: string) => ProbeModel[]
  apiKey: (vendorKey: string) => string
  receiptPath: string
  now: string | (() => string)
  authorize: (targets: readonly Target[]) => typeof fetch
}

const ISO_TIMESTAMP_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|([+-])(\d{2}):(\d{2}))$/

function parseIsoTimestamp(value: unknown): number {
  if (typeof value !== 'string') return NaN
  const match = ISO_TIMESTAMP_RE.exec(value)
  if (!match) return NaN
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  const hour = Number(match[4]), minute = Number(match[5]), second = Number(match[6])
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return NaN
  if (match[7] && (Number(match[8]) > 23 || Number(match[9]) > 59)) return NaN
  const check = new Date(Date.UTC(year, month - 1, day))
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return NaN
  return Date.parse(value)
}

function maxIso(dispatchAt: string, completedAt: string): string {
  const dispatchMs = parseIsoTimestamp(dispatchAt)
  const completedMs = parseIsoTimestamp(completedAt)
  if (Number.isFinite(dispatchMs)) return completedMs > dispatchMs ? completedAt : dispatchAt
  if (Number.isFinite(completedMs)) return completedAt
  throw new RadarError('探活派发和完成时间均无效，已保留派发收据并停止后续请求。')
}

function loadReceipts(receiptPath: string, nowMs: number): LivenessReceipt[] {
  try {
    const { receipts } = JSON.parse(fs.readFileSync(receiptPath, 'utf8'))
    if (!Array.isArray(receipts)) throw new RadarError('探活收据格式错误，未发送请求。')
    return receipts.filter((row: LivenessReceipt) => {
      const checkedAt = row?.checkedAt
      if (checkedAt === undefined && (row?.reason === 'credential-missing' || row?.reason === 'credential-invalid')) return false
      const checkedMs = parseIsoTimestamp(checkedAt)
      if (!Number.isFinite(checkedMs)) throw new RadarError('探活收据 checkedAt 无效，未发送请求。')
      return nowMs - checkedMs < WEEK_MS
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

export async function probeWeeklyModels(input: ProbeInput): Promise<LivenessReceipt[]> {
  const lockDbPath = `${input.receiptPath}.lock.sqlite`
  fs.mkdirSync(path.dirname(lockDbPath), { recursive: true })
  const lock = new DatabaseSync(lockDbPath)
  try {
    try {
      lock.exec(`
        PRAGMA busy_timeout = 0;
        PRAGMA journal_mode = DELETE;
        BEGIN EXCLUSIVE;
        CREATE TABLE IF NOT EXISTS probe_lock (id INTEGER PRIMARY KEY);
      `)
    } catch {
      throw new RadarError('无法独占探活收据，未发送请求。')
    }
    // Read only after acquisition, and await every checkpoint and POST before releasing.
    return await runLockedBatch(input)
  } finally {
    // Closing rolls back the lock-only transaction. Never unlink or replace the lock database.
    lock.close()
  }
}

async function runLockedBatch(input: ProbeInput): Promise<LivenessReceipt[]> {
  const { now } = input
  const clock = typeof now === 'string' ? () => now : now
  // A roster change or a backward clock jump cannot expire an attempt.
  const nowIso = clock()
  const nowMs = parseIsoTimestamp(nowIso)
  if (!Number.isFinite(nowMs)) throw new RadarError('探活时钟无效，未发送请求。')
  const receipts = loadReceipts(input.receiptPath, nowMs)
  const persist = (generatedAt: string) => {
    writeFileAtomicSync(input.receiptPath, `${JSON.stringify({ generatedAt, receipts }, null, 2)}\n`)
  }
  const targets: Target[] = []
  for (const vendor of input.vendors) {
    const declaration = vendor.livenessProbe
    if (!declaration) continue
    for (const model of input.models(vendor.key)) {
      if (receipts.some(row => row.vendorKey === vendor.key && row.modelKey === model.modelKey)) continue
      targets.push({ vendor, declaration, model })
    }
  }

  // No default transport. The CLI must disclose this exact batch before obtaining one.
  const fetcher = input.authorize(targets)
  for (const { vendor, declaration, model: { modelKey } } of targets) {
    const apiKey = radarApiKey(input.apiKey(vendor.key))
    if (!apiKey) {
      receipts.push({ vendorKey: vendor.key, modelKey, ok: false, reason: apiKey === undefined ? 'credential-invalid' : 'credential-missing' })
      continue
    }
    const request = buildHttpRequest({ baseUrl: vendor.baseUrl, authType: vendor.authType ?? 'none', authHeaderName: vendor.authHeader || undefined,
      authQueryParam: vendor.authQueryParam || undefined, apiKey, context: { model: modelKey }, operation: declaration.request })
    const url = appendQueryParams(request.url, request.query)
    const body = JSON.stringify(request.body)
    const dispatchAt = clock()
    // Keep the pre-POST checkpoint readable even if the clock fails mid-batch.
    const checkpointAt = Number.isFinite(parseIsoTimestamp(dispatchAt)) ? dispatchAt : nowIso
    const receipt: LivenessReceipt = { vendorKey: vendor.key, modelKey, checkedAt: checkpointAt, ok: false }
    // Both writes must fail the batch. Once dispatched, even an unknown outcome consumes the week.
    receipts.push({ ...receipt, reason: 'dispatched' })
    persist(checkpointAt)
    try {
      const response = await fetcher(url, {
        method: request.method, headers: request.headers, body, redirect: 'error', signal: AbortSignal.timeout(15_000),
      })
      receipt.status = response.status
      if (!response.ok) receipt.reason = 'upstream'
      else {
        const result: unknown = await response.json()
        const value = readNestedRecord(result, declaration.successPath.split('.'))
        receipt.ok = value !== undefined && value !== null
        if (!receipt.ok) receipt.reason = 'invalid-response'
      }
    } catch { receipt.reason = 'network' }
    // Never persist upstream bodies, request headers, or exception messages (they may echo credentials).
    const completedAt = clock()
    receipt.checkedAt = maxIso(dispatchAt, completedAt)
    receipts[receipts.length - 1] = receipt
    persist(receipt.checkedAt)
  }
  // Missing/invalid keys have no dispatch to checkpoint and can be retried immediately.
  if (!targets.length || !receipts.at(-1)?.checkedAt) persist(nowIso)
  return receipts
}

// Budget for the short message plus chat framing. Tokenization and actual billing vary by provider.
const ESTIMATED_INPUT_TOKENS = 16
const MAX_REQUESTS = 32

export function authorizeBatch(targets: readonly Target[], spendOk: boolean): typeof fetch {
  let usd = 0
  for (const { vendor, model, declaration: { request } } of targets) {
    const price = model.tokenPricing
    const body = request.body as { max_tokens?: number } | undefined
    if (request.method !== 'POST' || body?.max_tokens !== 1 || !price) {
      throw new RadarError(`${vendor.key}/${model.modelKey} 无法按单 token 探活估价，整批未发送。`)
    }
    usd += (price.inputPerMTokUsd * ESTIMATED_INPUT_TOKENS + price.outputPerMTokUsd) / 1_000_000
  }
  console.log(`付费探活，最多 ${targets.length} 次 POST，每个到期模型一次。预计 USD ${usd.toFixed(6)}。`)
  console.log(`按内置价目、每次约 ${ESTIMATED_INPUT_TOKENS} 个输入 token 和 max_tokens=1 估算，实际费用以供应商账单为准。`)
  for (const { vendor, model } of targets) console.log(`  ${vendor.key}/${model.modelKey}`)
  if (targets.length > MAX_REQUESTS) throw new RadarError(`超出单次 ${MAX_REQUESTS} 个请求的上限，整批未发送。`)
  if (!spendOk) throw new RadarError('未发送请求。确认付费请运行 pnpm run radar:models:probe -- --spend-ok')
  return fetch
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  if (args[0] === '--') args.shift()
  const spendOk = args.length === 1 && args[0] === '--spend-ok'
  const receiptPath = path.join(modelRadarResultDir(), 'liveness.json')
  const receipts = await probeWeeklyModels({
    vendors: BUILTIN_VENDOR_SEEDS, models: seededChatModels, receiptPath, now: () => new Date().toISOString(),
    authorize: (targets) => authorizeBatch(targets, spendOk),
    apiKey: (key) => process.env[`${key.toUpperCase().replace(/-/g, '_')}_API_KEY`] ?? '',
  })
  const skipped = receipts.filter(row => row.reason === 'credential-missing' || row.reason === 'credential-invalid').length
  console.log(`七日探活收据中 ${receipts.filter((row) => row.ok).length}/${receipts.length} 成功，环境密钥缺失或无效跳过 ${skipped} 个。`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof RadarError ? error.message : '探活中断，请检查 model-radar/liveness.json 及缓存读写权限。')
    process.exitCode = 1
  })
}
