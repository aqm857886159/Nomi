// 带日期的欠账：唯一读法（2026-12-16，三笔 12-15 到期的登记欠账半夜把 main 打红之后）。
//
// 起因：框架边界、框架接触面、概念 owner 三道门岗各自写了一份 `due < today`，**只在过期那一刻翻红**——
// 到期前没有任何输出，协调每天合并时也看不到，于是 xyflow 参考实现对照、ReactFlowProps 三格、legacy-spend-ports
// 三笔欠账同一天到期，main 从 12-16 起红，所有 PR 推不上去。方向检查：docs/engineering/direction-checks/2026-12-16-dated-debt-visibility.md。
//
// 这里是「这笔欠账今天算什么」的唯一答案，三道门岗和合并前扫描（scripts/merge-preflight.mjs）都调它：
//   · 过期（due < today）→ 仅能证明无关的 PR / 合并组 / 任务分支警告，其余判红。
//   · 14 天内到期（含第 14 天、含今天） → 门岗打 ⚠️ 警告、不判红；合并前扫描列进「14 天内到期的欠账」，不拦合并；
//   · 更远                              → 不出声。
// 日期一律按 UTC 的 YYYY-MM-DD 比（与原先三道门岗的 `new Date().toISOString().slice(0, 10)` 同一口径）。
//
// 登记在哪（读的都是仓库真源，这里不另抄一份）：
//   docs/engineering/framework-boundaries.json   referenceConformanceDebt[].due、surface 里 verdict: debt 的字段 .due
//   scripts/framework-boundary-baseline.json     debt[].due
//   docs/engineering/concept-owners/*.json       exception_deadlines[].due
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { CONCEPT_OWNERS_DIR, CONCEPT_SUBJECT_PATTERN, conceptFileName, loadConceptRegistry } from '../concept-registry-lib.mjs'
import { declaredScopes } from '../framework-registry-scopes.mjs'
import { gitPaths } from './gitPaths.mjs'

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

const REVIEW_EVENTS = new Set(['pull_request', 'merge_group'])
const LOCAL_BRANCH = '本地任务分支'

/** 只读实际检出。CI 使用 Contracts 的事件基线，HEAD 是合并树；本地用任务分支分叉点。
 * 每个进程的调用者共用一份结果。空或不可信的差异不构成「无关」的证据。
 */
export function datedDebtContext(repoRoot, env = process.env) {
  const event = env.GITHUB_EVENT_NAME
  const pr = REVIEW_EVENTS.has(event)
  if (env.GITHUB_REF === 'refs/heads/main') return { reason: 'main 全量检查' }
  if (!pr && (event || env.CI || env.GITHUB_ACTIONS || env.GITHUB_REF)) return { reason: `${event || '未知 CI'} 全量检查` }
  const options = { cwd: repoRoot }
  const git = (...args) => execFileSync('git', args, { ...options, encoding: 'utf8', stdio: 'pipe' }).trim()
  const explicit = env.ROOT_CAUSE_BASE_REF ?? env.BASE_REF
  const ref = pr ? explicit : (explicit ?? env.FRAMEWORK_BOUNDARY_BASE_REF ?? env.CONCEPT_OWNERS_BASE_REF ?? 'origin/main')
  try {
    if (git('rev-parse', '--show-prefix')) return { reason: '检出根目录不符' }
    const branch = git('branch', '--show-current')
    if (branch === 'main' || (!pr && !branch)) return { reason: 'main 或未知本地分支，全量检查' }
    if (!ref?.trim() || /^0+$/.test(ref)) return { reason: '缺少有效基线' }
    const head = git('rev-parse', '--verify', 'HEAD')
    if (pr && (env.GITHUB_SHA || env.GITHUB_ACTIONS) && head !== env.GITHUB_SHA) return { reason: 'HEAD 与事件 SHA 不符' }
    const target = git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`)
    const base = git('merge-base', target, head)
    if (pr && base !== target) return { reason: '基线不是候选合并树的祖先' }
    // 改名拆成删、增；提交、暂存、工作区分别取，避免后一次回改恰好抹掉前一层的触及。
    const diff = (...args) => gitPaths(['diff', '--name-only', '--no-renames', ...args, '--'], options)
    const changedFiles = diff(base, head).concat(diff('--cached', head), diff(),
      gitPaths(['ls-files', '--others', '--exclude-standard'], options))
    return { changedFiles, label: event || LOCAL_BRANCH }
  } catch (error) {
    return { reason: `无法取得 Git 差异（基线 ${ref}）：${error.message.split('\n')[0]}` }
  }
}

// 登记路径是仓库相对路径或目录前缀。无法解释的路径不能被丢弃后用残缺的集合证明无关。
function validPath(value) {
  return typeof value === 'string' && value.trim() !== '' && value === value.trim()
    && !/[\\:*?[\]{}\0]/.test(value) && !value.replace(/\/$/, '').split('/').some((part) => ['', '.', '..'].includes(part))
}

function hasPaths(paths) {
  return Array.isArray(paths) && paths.length > 0
}

function scopeOf(paths, ...groups) {
  if (!groups.every(hasPaths)) return null
  const all = [...paths, ...groups.flat()]
  return all.every(validPath) ? [...new Set(all)] : null
}

export function referenceDebt(entry, framework) {
  // 只有 capabilityInventory 包名、没有框架范围时，不能凭对照文档未改就断言无关。
  const complete = framework && (!framework.surface || hasPaths(framework.surface.scope))
    && Array.isArray(framework.capabilities ?? []) && (framework.capabilities ?? []).every((cap) => hasPaths(cap?.scope))
  const scopes = complete && declaredScopes({ frameworks: [framework] }).map(({ scope }) => scope)
  return { gate: 'check:framework-boundary', kind: '参考实现对照', id: String(entry?.id ?? '?'), due: entry?.due,
    owner: entry?.plan ?? '', source: FRAMEWORK_REGISTRY_FILE, doc: entry?.doc,
    scope: scopeOf([entry?.doc], scopes) }
}

export function surfaceDebt(framework, type, field) {
  const verdict = type.fields[field]
  // anchors 是 JSX / 类型 / 调用符号，scanAssignments 只在 surface.scope 内找，整个目录覆盖所有命中点。
  return { gate: 'check:framework-surface', kind: '接触面字段', id: `${framework.id}/${type.name}.${field}`, due: verdict.due,
    owner: verdict.owner ?? '', source: FRAMEWORK_REGISTRY_FILE, scope: scopeOf([], framework.surface.scope) }
}

export function baselineDebt(entry) {
  const id = String(entry?.identity ?? '?')
  const file = /^[^/:]+\/[^/:]+\/[^/:]+::(.+)$/.exec(id)?.[1]
  return { gate: 'check:framework-boundary', kind: '自研债', id, due: entry?.due,
    owner: entry?.plan ?? '', source: FRAMEWORK_BASELINE_FILE, scope: scopeOf([entry?.plan, file]) }
}

export function exceptionDebt(concept, deadline) {
  const port = (entry) => entry?.path ?? entry?.file
  const writes = Array.isArray(concept.write_api) && concept.write_api.map(port)
  const file = CONCEPT_SUBJECT_PATTERN.test(concept.subject) ? conceptFileName(concept.subject) : null
  const scope = file && Array.isArray(concept.allowed_consumers)
    ? scopeOf([port(concept.owner), ...concept.allowed_consumers], writes, deadline?.paths) : null
  return { gate: 'check:concept-owners', kind: '概念例外', id: `${concept.subject ?? concept.name}#${deadline?.id}`, due: deadline?.due,
    owner: deadline?.reason ?? '', source: `${CONCEPT_OWNERS_DIR}/${file ?? '?'}`, scope }
}

/** 日期事实不因运行环境而变。只在这里决定是否阻断，缺上下文默认全量。 */
export function assessDebt(debt, today, context = {}) {
  const due = dueStatus(debt.due, today)
  const label = `${debt.kind} ${debt.id}`
  const detail = debt.doc ?? debt.owner
  if (due.state === 'invalid') return { ...due, error: `${label}: due 必须是 YYYY-MM-DD 到期日` }
  if (due.state === 'due-soon') {
    return { ...due, warning: `${DUE_SOON_TAG} ${label}：${describeDue(debt.due, due.daysLeft)}，过期后主线与相关改动阻断（${detail}）` }
  }
  if (due.state !== 'expired') return due
  const { changedFiles, reason, label: run } = context
  const message = `${label}：已于 ${debt.due} 到期仍未交付（${detail}），登记 ${debt.source}`
  let block = reason
  if (!block && run !== LOCAL_BRANCH && !REVIEW_EVENTS.has(run)) block = '未确认运行上下文，全量检查'
  if (!block && !hasPaths(changedFiles)) block = '无可核对的变更，全量检查'
  if (!block && !hasPaths(debt.scope)) block = '无法确定归属范围'
  if (!block) {
    const paths = [debt.source, ...debt.scope]
    const match = changedFiles.find((file) => paths.some((p) => file === p || file.startsWith(p.endsWith('/') ? p : p + '/')))
    if (!match) return { ...due, warning: `${EXPIRED_TAG} ${message}；${run} 未触及登记或归属范围，不阻断，主线仍判红` }
    block = `触及 ${match}`
  }
  return { ...due, error: `${message}；${block}。请处理该笔欠账后重跑` }
}

/** 合并前、夜跑和历史回放使用与三门相同的登记投影。 */
export function collectDatedDebts({ frameworkRegistry = null, frameworkBaseline = null, concepts = [] } = {}) {
  const debts = []
  const frameworks = frameworkRegistry?.frameworks ?? []
  for (const entry of frameworkRegistry?.referenceConformanceDebt ?? []) {
    debts.push(referenceDebt(entry, frameworks.find((framework) => framework.id === entry?.id)))
  }
  for (const framework of frameworks) {
    for (const source of framework.surface?.sources ?? []) {
      for (const type of source.types ?? []) {
        for (const [field, verdict] of Object.entries(type.fields ?? {})) {
          if (verdict?.verdict === 'debt') debts.push(surfaceDebt(framework, type, field))
        }
      }
    }
  }
  for (const entry of frameworkBaseline?.debt ?? []) debts.push(baselineDebt(entry))
  for (const concept of concepts) {
    for (const deadline of concept.exception_deadlines ?? []) debts.push(exceptionDebt(concept, deadline))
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
  if (required && (!hasPaths(frameworkRegistry?.frameworks) || !Array.isArray(frameworkRegistry.referenceConformanceDebt)
    || !Array.isArray(frameworkBaseline?.debt) || !hasPaths(concepts))) {
    throw new Error('欠账登记不完整，请核对框架、基线和概念登记')
  }
  return collectDatedDebts({ frameworkRegistry, frameworkBaseline, concepts })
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
    `⚠️ ${DUE_SOON_TAG} ${upcoming.length} 笔（今天 ${today}；过期后 main 与相关改动判红）——到期前派线：`,
    ...upcoming.map((debt) => `  - ${describeDue(debt.due, debt.daysLeft)} · ${debt.kind} ${debt.id} · 过期红在 ${debt.gate} · 登记 ${debt.source}`),
  ]
}
