// A balance observation needs only a clock and a number. The empty-env
// worker must never load the full application catalog or write a TSX cache.
import { parentPort, workerData } from 'node:worker_threads'

const positive = n => Number.isSafeInteger(n) && n > 0
const nonNegative = n => Number.isFinite(n) && n >= 0

// The existing Mac reader returns remainUsd directly. A host with a full
// snapshot must also supply a fresh timestamp. Never log its URL or errors.
async function observation(read) {
  try {
    const result = await read()
    if (nonNegative(result)) return { usd: result }
    if (result?.unlimited === false && nonNegative(result.remainUsd) && positive(result.fetchedAt)) {
      return { usd: result.remainUsd, at: result.fetchedAt }
    }
  } catch {
    throw Error('missing_balance')
  }
  throw Error('missing_balance')
}

export async function readBalancePair(read) {
  const first = await observation(read)
  const start = performance.now()
  let elapsedMs = 0
  while (elapsedMs < 60_000) {
    await new Promise(resolve => setTimeout(resolve, Math.ceil(60_000 - elapsedMs)))
    elapsedMs = performance.now() - start
  }
  const second = await observation(read)
  if ((first.at === undefined) !== (second.at === undefined) ||
      (first.at !== undefined && second.at - first.at < 60_000)) throw Error('stale_balance')
  return Object.freeze({ firstUsd: first.usd, secondUsd: second.usd, elapsedMs, billedUsd: null })
}

// readBalancePair uses the host's timers. Give only this synthetic pair a
// private clock. No caller timers, environment variables or samples enter it.
if (parentPort && workerData?.type === 'short-film-balance') {
  const { mock } = await import('node:test')
  const fetchedAt = []
  let now = 1
  mock.method(performance, 'now', () => now)
  mock.method(globalThis, 'setTimeout', (resume, ms) => {
    now += ms
    queueMicrotask(resume)
  })
  try {
    const pair = await readBalancePair(() => {
      const second = fetchedAt.length === 1
      const at = now - (second ? workerData.secondReadAgeMs : 0)
      fetchedAt.push(at)
      return { unlimited: false, remainUsd: second ? 2.4 : 2.1, fetchedAt: at }
    })
    parentPort.postMessage({ synthetic: true, fetchedAt, ...pair })
  } catch (error) {
    parentPort.postMessage({ code: error.message === 'stale_balance' ? 'stale_balance' : 'missing_balance' })
  } finally { mock.restoreAll() }
}
