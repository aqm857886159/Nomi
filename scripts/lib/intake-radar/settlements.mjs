import { require as tsxRequire } from 'tsx/cjs/api'
import { safeIdentifier } from './trajectorySample.mjs'

/** 版本号比大小。认不出的（`unknown`）排最小。 */
export function compareVersions(a, b) {
  const parts = (version) => (/^\d+\.\d+\.\d+/.test(version) ? version.match(/^(\d+)\.(\d+)\.(\d+)/).slice(1).map(Number) : [-1, -1, -1])
  const [left, right] = [parts(a), parts(b)]
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2]
}

const RESULT_KEYS = ['success', 'failure', 'cancel']

export function emptyCounts() {
  return { success: 0, failure: 0, cancel: 0, total: 0 }
}

export function addResult(counts, result) {
  if (RESULT_KEYS.includes(result)) counts[result] += 1
  counts.total += 1
}

export function withRates(counts) {
  const rate = (n) => ratio(n, counts.total) ?? 0
  return { ...counts, successRate: rate(counts.success), failureRate: rate(counts.failure), cancelRate: rate(counts.cancel) }
}

export const ratio = (n, d) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null)

/** 补丁版号；老事件没有 appPatch → `x.y.?`（不能和补丁版混算，单独一行）。 */
export function patchVersionOf(evt) {
  const sp = evt.systemProps ?? {}
  const version = evt.version ?? evt.props?.version
  if (typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version)) return version
  if (!Number.isInteger(sp.appMajor) || !Number.isInteger(sp.appMinor)) return 'unknown'
  return `${sp.appMajor}.${sp.appMinor}.${Number.isInteger(sp.appPatch) ? sp.appPatch : '?'}`
}

// S8 consumes only an explicit problem identity. No message or legacy reason is classified here.
const { GENERATION, isDomainWireCode, projectDomainProblem } =
  tsxRequire('../../../electron/shared/observability/errorTaxonomyDomains.ts', import.meta.url)

function registeredClass(code) {
  const parts = code.split('.')
  if (parts.length !== 2) return null
  const [domain, reason] = parts
  if (Object.hasOwn(Object.prototype, domain)) return null
  if (domain === 'generation') return Object.hasOwn(GENERATION, reason) ? GENERATION[reason].class : null
  // The typed registry accepts only known domains. Incoming data may come from a newer version.
  try {
    return isDomainWireCode(domain, reason) ? projectDomainProblem(domain, reason).class : null
  } catch (err) {
    if (err instanceof TypeError) return null
    throw err
  }
}

function taskOf({ eventName, props }) {
  switch (eventName) {
    case 'task.settled': return safeIdentifier(props?.task)
    case 'generation.completed': return `generation.${safeIdentifier(props?.capability) ?? 'unknown'}`
    case 'export.completed': return 'export'
    case 'agent.turn.completed': return 'agent.turn'
    case 'update.action': return `update.${safeIdentifier(props?.action) ?? 'unknown'}`
    default: return null
  }
}

export function summarizeSettlements(events, newEventKeys) {
  const tasks = new Map()
  const problems = new Map()
  const previouslySeenCodes = new Set()
  const newKeys = new Set(newEventKeys)
  let failures = 0
  let attributed = 0
  for (const event of events) {
    const { props = {} } = event
    const result = props?.result === 'cancelled' ? 'cancel' : props?.result
    const task = taskOf(event)
    if (task && RESULT_KEYS.includes(result)) {
      const version = patchVersionOf(event)
      const key = `${task}|${version}`
      const row = tasks.get(key) ?? { task, version, ...emptyCounts() }
      addResult(row, result)
      tasks.set(key, row)
    }
    // A failed trajectory describes an already-settled turn. Counting it here would inflate M1.
    const failed = (task && result === 'failure') || event.eventName === 'agent.tool.failed' || (event.eventName === 'onboarding.step' && props?.step === 'verify_failed')
    if (!failed && !(task && result === 'cancel' && props?.code)) continue
    const identifier = safeIdentifier(props?.code)
    const code = identifier && /^[a-z][\w.-]*$/i.test(identifier) ? identifier : null
    const owner = code && registeredClass(code)
    const problemClass = owner && owner === props?.class ? owner : 'unknown'
    const status = !code ? '缺少码' : !owner ? '未登记' : owner !== props?.class ? '分类不符' : '已登记'
    if (failed) {
      failures++
      if (problemClass !== 'unknown') attributed++
    }
    if (code && !newKeys.has(event.sourceKey)) previouslySeenCodes.add(code)
    const key = `${status}|${problemClass}|${code}`
    const row = problems.get(key) ?? { class: problemClass, code, status, count: 0, sessions: new Set(), missingSession: 0 }
    row.count++
    if (typeof event.sessionId === 'string' && event.sessionId.trim()) row.sessions.add(event.sessionId)
    else row.missingSession++
    problems.set(key, row)
  }
  const ranking = [...problems.values()].map(row => ({
    ...row, sessions: row.sessions.size, firstSeen: Boolean(row.code && !previouslySeenCodes.has(row.code)),
  })).sort((a, b) => b.count - a.count || (a.code ?? '').localeCompare(b.code ?? '') || a.status.localeCompare(b.status))
  return {
    tasks: [...tasks.values()].map(withRates).sort((a, b) => a.task.localeCompare(b.task) || compareVersions(a.version, b.version)),
    ranking, failures, attributed, attributionRate: ratio(attributed, failures),
  }
}
