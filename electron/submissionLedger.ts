// 进程内提交合并器：同幂等键进行中放 inflight（永不过期、永不被淘汰），已落定放有界 LRUCache（成功/失败 TTL 内重放，绝不二次下单）。
import { LRUCache } from 'lru-cache'

const DEFAULT_TTL_MS = 5 * 60 * 1000
const MAX_SETTLED_ENTRIES = 1024

export type SubmissionLedger<T = unknown> = {
  readonly inflight: Map<string, Promise<T>>
  readonly settled: LRUCache<string, Promise<T>>
}

export type DedupeOptions = {
  /** settle 后保留多久（ms）；<= 0 表示落定即清。 */
  ttlMs?: number
}

export function createSubmissionLedger<T = unknown>(
  options: { max?: number; now?: () => number } = {},
): SubmissionLedger<T> {
  return {
    inflight: new Map<string, Promise<T>>(),
    settled: new LRUCache<string, Promise<T>>({
      max: Math.max(1, options.max ?? MAX_SETTLED_ENTRIES),
      ttl: DEFAULT_TTL_MS,
      ttlResolution: 0,
      perf: { now: options.now ?? Date.now },
    }),
  }
}

/** 按 `key` memo 化提交内核 `fn`：进行中 + settle 后 ttl 内只执行一次，其余同键调用重放同一个 promise。 */
export function dedupeSubmission<T>(
  ledger: SubmissionLedger<T>,
  key: string,
  fn: () => Promise<T>,
  options: DedupeOptions = {},
): Promise<T> {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
  ledger.settled.purgeStale()

  const existing = ledger.inflight.get(key) ?? ledger.settled.get(key)
  if (existing) return existing

  const promise = fn()
  ledger.inflight.set(key, promise)
  const onSettle = () => {
    if (ledger.inflight.get(key) !== promise) return
    ledger.inflight.delete(key)
    if (ttlMs > 0) ledger.settled.set(key, promise, { ttl: ttlMs })
  }
  promise.then(onSettle, onSettle)
  return promise
}

const defaultLedger = createSubmissionLedger<unknown>()

function readIdempotencyKey(payload: unknown): string {
  const key = (payload as { request?: { extras?: { idempotencyKey?: unknown } } })?.request?.extras?.idempotencyKey
  return typeof key === 'string' ? key.trim() : ''
}

/** 在提交入口按 payload.request.extras.idempotencyKey 去重；无键则原样执行。 */
export function runTaskWithIdempotency<T>(payload: unknown, run: () => Promise<T>, options?: DedupeOptions): Promise<T> {
  const key = readIdempotencyKey(payload)
  return key ? dedupeSubmission(defaultLedger as SubmissionLedger<T>, key, run, options) : run()
}
