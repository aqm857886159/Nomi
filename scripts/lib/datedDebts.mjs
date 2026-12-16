// 带日期的欠账：唯一读法（2026-12-16，三笔 12-15 到期的登记欠账半夜把 main 打红之后）。
//
// 起因：框架边界、框架接触面、概念 owner 三道门岗各自写了一份 `due < today`，**只在过期那一刻翻红**——
// 到期前没有任何输出，协调每天合并时也看不到，于是 xyflow 参考实现对照、ReactFlowProps 三格、legacy-spend-ports
// 三笔欠账同一天到期，main 从 12-16 起红，所有 PR 推不上去。方向检查：docs/engineering/direction-checks/2026-12-16-dated-debt-visibility.md。
//
// 这里是「这笔欠账今天算什么」的唯一答案，三道门岗和合并前扫描（scripts/merge-preflight.mjs）都调它：
//   · 过期（due < today）              → 门岗照旧判红（到期即红的规则一字未改）；
//   · 14 天内到期（含第 14 天、含今天） → 门岗打 ⚠️ 警告、不判红；合并前扫描列进「14 天内到期的欠账」，不拦合并；
//   · 更远                              → 不出声。
// 日期一律按 UTC 的 YYYY-MM-DD 比（与原先三道门岗的 `new Date().toISOString().slice(0, 10)` 同一口径）。
//
// 登记在哪（读的都是仓库真源，这里不另抄一份）：
//   docs/engineering/framework-boundaries.json   referenceConformanceDebt[].due、surface 里 verdict: debt 的字段 .due
//   scripts/framework-boundary-baseline.json     debt[].due
//   docs/engineering/concept-owners/*.json       exception_deadlines[].due
import fs from 'node:fs'
import path from 'node:path'

import { loadConceptRegistry } from '../concept-registry-lib.mjs'

/** 提前多少天开始出声。两周 = 够派一条线、走完设计卡与独立验收。 */
export const DUE_SOON_WINDOW_DAYS = 14
/** 门岗与合并前扫描打这类警告时用的同一个标签，和常年在打的「[待裁]」「[上游对齐]」分开，一眼认得出。 */
export const DUE_SOON_TAG = `[${DUE_SOON_WINDOW_DAYS} 天内到期]`
/** 回放用：`DATED_DEBT_TODAY=2026-12-01 node scripts/check-framework-surface.mjs` 看那天门岗会说什么。 */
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

/** 今天（UTC）。环境里给了合法的 DATED_DEBT_TODAY 就用它（回放 / 测试），否则取当前时间。 */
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
 *   'expired'  已过期（due < today）——判红；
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

/**
 * 从三本登记里读出全部带日期的欠账（只读，不判）。
 * 返回 `[{ gate, kind, id, due, owner, source }]`：gate = 哪道门岗会在它过期时判红。
 */
export function collectDatedDebts({ frameworkRegistry = null, frameworkBaseline = null, concepts = [] } = {}) {
  const debts = []
  for (const entry of Array.isArray(frameworkRegistry?.referenceConformanceDebt) ? frameworkRegistry.referenceConformanceDebt : []) {
    debts.push({ gate: 'check:framework-boundary', kind: '参考实现对照', id: String(entry?.id ?? '?'), due: entry?.due,
      owner: entry?.plan ?? '', source: FRAMEWORK_REGISTRY_FILE })
  }
  for (const framework of Array.isArray(frameworkRegistry?.frameworks) ? frameworkRegistry.frameworks : []) {
    for (const source of Array.isArray(framework?.surface?.sources) ? framework.surface.sources : []) {
      for (const type of Array.isArray(source?.types) ? source.types : []) {
        for (const [field, verdict] of Object.entries(type?.fields ?? {})) {
          if (verdict?.verdict !== 'debt') continue
          debts.push({ gate: 'check:framework-surface', kind: '接触面字段', id: `${framework.id}/${type.name}.${field}`, due: verdict.due,
            owner: verdict.owner ?? '', source: FRAMEWORK_REGISTRY_FILE })
        }
      }
    }
  }
  for (const entry of Array.isArray(frameworkBaseline?.debt) ? frameworkBaseline.debt : []) {
    debts.push({ gate: 'check:framework-boundary', kind: '自研债', id: String(entry?.identity ?? '?'), due: entry?.due,
      owner: entry?.plan ?? '', source: FRAMEWORK_BASELINE_FILE })
  }
  for (const concept of Array.isArray(concepts) ? concepts : []) {
    for (const deadline of Array.isArray(concept?.exception_deadlines) ? concept.exception_deadlines : []) {
      debts.push({ gate: 'check:concept-owners', kind: '概念例外', id: `${concept.subject ?? concept.name}#${deadline?.id}`, due: deadline?.due,
        owner: deadline?.reason ?? '', source: `docs/engineering/concept-owners/${concept.subject ?? '?'}.json` })
    }
  }
  return debts
}

function readJsonIfPresent(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
}

/** 工作树上的三本登记 → collectDatedDebts。读坏了抛错，由调用方决定红还是警告。 */
export function loadDatedDebts(repoRoot) {
  return collectDatedDebts({
    frameworkRegistry: readJsonIfPresent(path.join(repoRoot, FRAMEWORK_REGISTRY_FILE)),
    frameworkBaseline: readJsonIfPresent(path.join(repoRoot, FRAMEWORK_BASELINE_FILE)),
    concepts: loadConceptRegistry(repoRoot)?.concepts ?? [],
  })
}

/** 已过期或 windowDays 天内到期的那几笔，按到期日排。 */
export function upcomingDatedDebts(debts, today, { windowDays = DUE_SOON_WINDOW_DAYS } = {}) {
  return debts
    .map((debt) => ({ ...debt, ...dueStatus(debt.due, today, { windowDays }) }))
    .filter((debt) => debt.state === 'expired' || debt.state === 'due-soon')
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.id.localeCompare(b.id)))
}

/**
 * 合并前扫描那一段的文字（只警告、不拦合并；行首不出现「结论」）。
 * 读登记失败也只打一行可见警告——这一段是提前量，不是判据，不能反过来把合并前扫描变成取数失败。
 */
export function dueSoonReportLines(repoRoot, today = todayUtc()) {
  let debts
  try {
    debts = loadDatedDebts(repoRoot)
  } catch (error) {
    return [`⚠️ ${DUE_SOON_TAG} 读不到欠账登记（${error instanceof Error ? error.message.split('\n')[0] : String(error)}）——这一段没算出来，不影响本次结论`]
  }
  const upcoming = upcomingDatedDebts(debts, today)
  if (upcoming.length === 0) return [`· ${DUE_SOON_TAG} 没有（今天 ${today}）`]
  return [
    `⚠️ ${DUE_SOON_TAG} ${upcoming.length} 笔（今天 ${today}；过期的那道门岗会判红，main 跟着红）——到期前派线：`,
    ...upcoming.map((debt) => `  - ${describeDue(debt.due, debt.daysLeft)} · ${debt.kind} ${debt.id} · 过期红在 ${debt.gate} · 登记 ${debt.source}`),
  ]
}
