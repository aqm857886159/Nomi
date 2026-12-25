/** Weekly paid evidence is separate from free list evidence and never mutates the app catalog. */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildHttpRequest, appendQueryParams } from '../electron/ai/requestPipeline.ts'
import { readNestedRecord } from '../electron/jsonUtils.ts'
import { BUILTIN_VENDOR_SEEDS, type ProbeDeclaration, type VendorSeed } from '../electron/catalog/builtinVendorSeeds.ts'
import type { Model } from '../electron/catalog/types.ts'
import { tryLock, unlock } from './daily-radar-session.mjs'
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

export async function probeWeeklyModels(input: {
  vendors: readonly VendorSeed[]
  models: (vendorKey: string) => ProbeModel[]
  apiKey: (vendorKey: string) => string
  previous: readonly LivenessReceipt[]
  receiptPath: string
  now: string
  authorize: (targets: readonly Target[]) => typeof fetch
}): Promise<LivenessReceipt[]> {
  // The ledger outlives temporary changes to the roster. Expire attempts by age alone.
  const now = Date.parse(input.now)
  const receipts = input.previous.filter(({ checkedAt }) => {
    const elapsed = now - Date.parse(checkedAt ?? '')
    return elapsed >= 0 && elapsed < WEEK_MS
  })
  const persist = () => writeFileAtomicSync(input.receiptPath, `${JSON.stringify({ generatedAt: input.now, receipts }, null, 2)}\n`)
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
    const receipt: LivenessReceipt = { vendorKey: vendor.key, modelKey, checkedAt: input.now, ok: false }
    // Both writes must fail the batch. Once dispatched, even an unknown outcome consumes the week.
    receipts.push({ ...receipt, reason: 'dispatched' })
    persist()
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
    receipts[receipts.length - 1] = receipt
    persist()
  }
  // Missing/invalid keys have no dispatch to checkpoint and can be retried immediately.
  if (!targets.length || !receipts.at(-1)?.checkedAt) persist()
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
  const lock = `${receiptPath}.lock`
  if (spendOk && !tryLock(lock)) throw new RadarError('无法独占探活收据，未发送请求。')
  try {
    const previous = fs.existsSync(receiptPath) ? JSON.parse(fs.readFileSync(receiptPath, 'utf8')).receipts : []
    if (!Array.isArray(previous)) throw new RadarError('探活收据格式错误，未发送请求。')
    const generatedAt = new Date().toISOString()
    const receipts = await probeWeeklyModels({
      vendors: BUILTIN_VENDOR_SEEDS, models: seededChatModels, previous, receiptPath, now: generatedAt,
      authorize: (targets) => authorizeBatch(targets, spendOk),
      apiKey: (key) => process.env[`${key.toUpperCase().replace(/-/g, '_')}_API_KEY`] ?? '',
    })
    const skipped = receipts.filter(row => row.reason === 'credential-missing' || row.reason === 'credential-invalid').length
    console.log(`七日探活收据中 ${receipts.filter((row) => row.ok).length}/${receipts.length} 成功，环境密钥缺失或无效跳过 ${skipped} 个。`)
  } finally {
    if (spendOk) unlock(lock)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof RadarError ? error.message : '探活中断，请检查 model-radar/liveness.json 及缓存读写权限。')
    process.exitCode = 1
  })
}
