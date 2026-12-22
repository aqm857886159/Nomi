import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MEASUREMENT_PENDING, loadScenarios } from './perf-scenarios-lib.mjs'

/**
 * 夜跑「性能场景冒烟」该跑哪些场景（只看有没有数，不判预算）。分三类，互不重叠：
 *   · runnable：夜里逐条冒烟，没数 = 红；
 *   · needsRealMedia：场景自己声明要本机真素材（登记表 needsRealMedia 字段），夜跑机器没有就不量，单列一类，不算 no-data、不算红；
 *     设了 NOMI_REAL_MEDIA_DIR 的机器照常量（归 runnable）；
 *   · pending：待测场景（登记了、还没量过），统一跑法本来就跳过它。
 * 只读登记表，没有第二份名单。
 */
export function perfSmokePlan(entries, env = process.env) {
  const plan = { runnable: [], needsRealMedia: [], pending: [] }
  for (const { data } of entries) {
    if (!data?.id) continue
    if (data.measurement?.state === MEASUREMENT_PENDING) plan.pending.push(data.id)
    else if (data.needsRealMedia && !env.NOMI_REAL_MEDIA_DIR) plan.needsRealMedia.push(data.id)
    else plan.runnable.push(data.id)
  }
  return plan
}

export function perfSmokePlanFor(root, env = process.env) {
  return perfSmokePlan(loadScenarios(root), env)
}

export function parseSmokeRetries(raw, isSmoke) {
  if (raw === undefined || raw === null || raw === '') return 0
  const text = String(raw)
  if (text !== '0' && text !== '1') throw new Error(`--smoke-retries 只允许 0 或 1（收到：${text}）`)
  const retries = Number(text)
  if (retries > 0 && !isSmoke) throw new Error('--smoke-retries 只能配合 --smoke 使用')
  return retries
}

export function runSmokeWithRetry({ retries, attempt, onRetry }) {
  if (retries !== 0 && retries !== 1) throw new Error(`retries 只允许 0 或 1（收到：${String(retries)}）`)
  const maxAttempts = 1 + retries
  let last
  for (let n = 1; n <= maxAttempts; n++) {
    last = attempt(n)
    if (last?.ok) return { ...last, attempts: n }
    if (n < maxAttempts) onRetry?.(n, last)
  }
  return { ...last, attempts: maxAttempts }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const plan = perfSmokePlanFor(root)
  if (process.argv[2] !== '--ids') { console.error('用法：node scripts/nightly-perf-smoke.mjs --ids  （每行一个要冒烟的场景 id）'); process.exitCode = 2 }
  else for (const id of plan.runnable) console.log(id)
}
