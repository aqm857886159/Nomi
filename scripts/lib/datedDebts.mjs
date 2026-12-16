// 三本登记、四类欠账，共用 UTC 日历日。提交检查只因登记错误失败，过期追责归夜跑汇总。
// 方向检查见 docs/engineering/direction-checks/2026-12-16-dated-debt-visibility.md。
import fs from 'node:fs'
import path from 'node:path'

import { CONCEPT_OWNERS_DIR, CONCEPT_SUBJECT_PATTERN, conceptFileName, loadConceptRegistry } from '../concept-registry-lib.mjs'

/** 提前多少天开始出声。两周 = 够派一条线、走完设计卡与独立验收。 */
export const DUE_SOON_WINDOW_DAYS = 14
/** 门岗与合并前扫描打这类警告时用的同一个标签，和常年在打的「[待裁]」「[上游对齐]」分开，一眼认得出。 */
export const DUE_SOON_TAG = `[${DUE_SOON_WINDOW_DAYS} 天内到期]`
/** 验收用：`DATED_DEBT_TODAY=2026-12-01 node scripts/check-framework-surface.mjs` 看那天门岗会说什么。 */
export const TODAY_ENV = 'DATED_DEBT_TODAY'

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 24 * 60 * 60 * 1000

export const FRAMEWORK_REGISTRY_FILE = 'docs/engineering/framework-boundaries.json'
export const FRAMEWORK_BASELINE_FILE = 'scripts/framework-boundary-baseline.json'

/** 形状合法且是真实存在的日历日（`2026-02-30` 不算）。 */
export function isDueDate(value) {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) return false
  const ms = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value
}

/** 今天（UTC）。环境里给了合法的 DATED_DEBT_TODAY 就用它（验收 / 测试），否则取当前时间。 */
export function todayUtc(env = process.env, now = new Date()) {
  const override = env?.[TODAY_ENV]?.trim()
  if (override) {
    if (!isDueDate(override)) throw new Error(`${TODAY_ENV} 必须是 YYYY-MM-DD，收到 ${JSON.stringify(override)}`)
    return override
  }
  return now.toISOString().slice(0, 10)
}

/** 从 today 到 due 还有几天（UTC 日历日，负数 = 已过）。 */
export function daysUntil(due, today) {
  return Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS)
}

/**
 * 一笔欠账今天算什么。`state`：
 *   'invalid'  到期日不是合法的 YYYY-MM-DD（形状红由各门岗自己报，文案各有出处）；
 *   'expired'  已过期（due < today），严重度由 assessDebt 判定；
 *   'due-soon' 今天到 windowDays 天内到期（两端都含）——警告；
 *   'ok'       更远。
 */
export function dueStatus(due, today, { windowDays = DUE_SOON_WINDOW_DAYS } = {}) {
  if (!isDueDate(due)) return { state: 'invalid', daysLeft: null }
  const daysLeft = daysUntil(due, today)
  if (daysLeft < 0) return { state: 'expired', daysLeft }
  if (daysLeft <= windowDays) return { state: 'due-soon', daysLeft }
  return { state: 'ok', daysLeft }
}

/** 「还剩几天」的同一种说法。 */
export function describeDue(due, daysLeft) {
  if (daysLeft < 0) return `已于 ${due} 到期（过了 ${-daysLeft} 天）`
  if (daysLeft === 0) return `今天（${due}）到期`
  return `${daysLeft} 天后（${due}）到期`
}

const EXPIRED_TAG = '[已过期]'

/** 推送前汇总也要保留成功门岗的欠账提醒。 */
export function datedDebtWarnings(output = '') {
  return output.split(/\r?\n/).filter((line) => line.startsWith(`⚠️ ${EXPIRED_TAG}`) || line.startsWith(`⚠️ ${DUE_SOON_TAG}`))
}

/** 同一笔账在门岗、合并、开场和夜跑使用相同的身份和责任线索。 */
export const debtOf = {
  reference(entry) {
    return { gate: 'check:framework-boundary', kind: '参考实现对照', id: entry.id, due: entry.due,
      owner: entry.plan || entry.doc, doc: entry.doc, source: FRAMEWORK_REGISTRY_FILE }
  },
  baseline(entry) {
    return { gate: 'check:framework-boundary', kind: '自研债', id: entry.identity, due: entry.due,
      owner: entry.plan, source: FRAMEWORK_BASELINE_FILE }
  },
  surface(framework, type, field) {
    const verdict = type.fields[field]
    return { gate: 'check:framework-surface', kind: '接触面字段', id: `${framework.id}/${type.name}.${field}`,
      due: verdict.due, owner: verdict.owner, source: FRAMEWORK_REGISTRY_FILE }
  },
  exception(concept, deadline) {
    const file = CONCEPT_SUBJECT_PATTERN.test(concept.subject) ? conceptFileName(concept.subject) : '?'
    return { gate: 'check:concept-owners', kind: '概念例外', id: `${concept.subject ?? concept.name}#${deadline.id}`,
      due: deadline.due, owner: concept.owner?.path ?? concept.name, reason: deadline.reason, source: `${CONCEPT_OWNERS_DIR}/${file}` }
  },
}

function debtDetails(debt, when) {
  return [`${debt.kind} ${debt.id}：${when}`, `owner ${debt.owner}`,
    debt.doc !== debt.owner && debt.doc, debt.reason].filter(Boolean).join(' · ')
}

/** 开场逐笔给出派工线索，省去相对天数和重复的登记路径。 */
export function expiredDebtReminder(debt) {
  return `⚠️ ${EXPIRED_TAG} ${debtDetails(debt, debt.due)}`
}

function describeDebt(debt, daysLeft) {
  return `${debtDetails(debt, describeDue(debt.due, daysLeft))} · 登记 ${debt.source}`
}

/** 过期默认只提醒。仅夜跑汇总显式要求过期判红，非法日期始终是登记错误。 */
export function assessDebt(debt, today, { strictExpired = false, windowDays } = {}) {
  const due = dueStatus(debt.due, today, { windowDays })
  if (due.state === 'invalid') return { ...due, error: `${debt.kind} ${debt.id}: due 必须是 YYYY-MM-DD 到期日，登记 ${debt.source}` }
  if (due.state === 'ok') return due
  const expired = due.state === 'expired'
  const message = `${expired ? EXPIRED_TAG : DUE_SOON_TAG} ${describeDebt(debt, due.daysLeft)}`
  return expired && strictExpired ? { ...due, error: message } : { ...due, warning: message }
}

export function collectDatedDebts({ frameworkRegistry = null, frameworkBaseline = null, concepts = [] } = {}) {
  const debts = []
  const frameworks = frameworkRegistry?.frameworks ?? []
  for (const entry of frameworkRegistry?.referenceConformanceDebt ?? []) {
    debts.push(debtOf.reference(entry))
  }
  for (const framework of frameworks) {
    for (const source of framework.surface?.sources ?? []) {
      for (const type of source.types ?? []) {
        for (const [field, verdict] of Object.entries(type.fields ?? {})) {
          if (verdict?.verdict === 'debt') debts.push(debtOf.surface(framework, type, field))
        }
      }
    }
  }
  for (const entry of frameworkBaseline?.debt ?? []) debts.push(debtOf.baseline(entry))
  for (const concept of concepts) {
    for (const deadline of concept.exception_deadlines ?? []) debts.push(debtOf.exception(concept, deadline))
  }
  return debts
}

function readJsonIfPresent(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
}

/** 工作树上的三本登记 → collectDatedDebts。读坏了抛错，由调用方决定红还是警告。 */
export function loadDatedDebts(repoRoot, { required = false } = {}) {
  const frameworkRegistry = readJsonIfPresent(path.join(repoRoot, FRAMEWORK_REGISTRY_FILE))
  const frameworkBaseline = readJsonIfPresent(path.join(repoRoot, FRAMEWORK_BASELINE_FILE))
  const concepts = loadConceptRegistry(repoRoot)?.concepts
  if (required && (!Array.isArray(frameworkRegistry?.frameworks) || !frameworkRegistry.frameworks.length
    || !Array.isArray(frameworkRegistry.referenceConformanceDebt)
    || !Array.isArray(frameworkBaseline?.debt) || !concepts?.length)) {
    throw new Error('欠账登记不完整，请核对框架、基线和概念登记')
  }
  const debts = collectDatedDebts({ frameworkRegistry, frameworkBaseline, concepts })
  for (const debt of debts) {
    if (!debt.id || !debt.owner) throw new Error(`${debt.source} 的${debt.kind}缺少标识或责任信息`)
  }
  return debts
}

/** 已过期或 windowDays 天内到期的那几笔，按到期日排。 */
export function upcomingDatedDebts(debts, today, { windowDays = DUE_SOON_WINDOW_DAYS } = {}) {
  return debts
    .map((debt) => {
      const status = assessDebt(debt, today, { windowDays })
      if (status.error) throw new Error(status.error)
      return { ...debt, ...status }
    })
    .filter((debt) => debt.state === 'expired' || debt.state === 'due-soon')
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.id.localeCompare(b.id)))
}

/**
 * 合并前扫描那一段的文字（只警告、不拦合并；行首不出现「结论」）。
 * 读登记失败也只打一行可见警告——这一段是提前量，不是判据，不能反过来把合并前扫描变成取数失败。
 */
export function dueSoonReportLines(repoRoot, today = todayUtc()) {
  let upcoming
  try {
    upcoming = upcomingDatedDebts(loadDatedDebts(repoRoot), today)
  } catch (error) {
    return [`⚠️ 读不到欠账登记（${error.message.split('\n')[0]}）——这一段没算出来，不影响本次结论`]
  }
  if (!upcoming.length) return [`· ${DUE_SOON_TAG} 没有（今天 ${today}）`]
  const lines = []
  for (const [state, tag] of [['expired', EXPIRED_TAG], ['due-soon', DUE_SOON_TAG]]) {
    const group = upcoming.filter((debt) => debt.state === state)
    if (!group.length) continue
    lines.push(`⚠️ ${tag} ${group.length} 笔（今天 ${today}，只提醒，不拦合并）`)
    for (const debt of group) lines.push(`  - ${describeDebt(debt, debt.daysLeft)}`)
  }
  return lines
}
