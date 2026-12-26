#!/usr/bin/env node
// 规则登记表门岗（2026-10-02，取代旧的「编号别名表」解析）。正本是 docs/engineering/rules.json，守五件事：
//   ① 家规面里出现的任何 R# / 旧号都解析得到一条规则（id、aliases 或 reserved）——合并规则的代价是引用悬空，
//      查不到的规则等于不存在；
//   ② 每条规则字段齐全；
//   ③ enforcement 只有 manual 的规则，level 必须是 suggestion（没有执行点的只能算建议）；
//   ④ 加一删二：比 origin/main 新增的规则必须带 replaces，列出至少 2 个已经删掉（不再是规则 id）的旧号；
//   ⑤ 视图 rules.md 和正本一致；
//   ⑥ 规则文件字节上限（docs/engineering/rule-homes.json，2026-12-20 取代只量 rule 字段的字数上限）：任一文件超自己的 maxBytes → 红；
//      maxBytes 比 merge-base 大、或 merge-base 登记过的文件被删掉条目 → 红（只许往下调）；
//   ⑦ review_on 早于今天 → 红；改了某条的 review_on 必须同条新增一项 reviews {date, caught, misfired, verdict}；
//   ⑧ 已知问题清单（docs/engineering/debt-lists.json）：文件名带 baseline / allowlist / known-red / debt / freeze 的 .json 没登记 → 红；
//      kind:debt 的项数比 merge-base 多、或 merge-base 登记过的文件还在条目却没了 → 红；登记的文件已不存在 → 红。
// `--health [--since <git ref>]` 打印发版规则体检要的数：过了复查日的条数、相对 ref 增删了哪几条。
// 不扫 docs/plan、docs/research、docs/audit、docs/lessons、docs/fixes 这些带日期的历史记录：它们写的是当时的编号。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BOUNDARIES_DIR } from './boundary-owners.mjs'
import { trackedFiles } from './lib/gitPaths.mjs'
import { renderView, RULES_JSON, RULES_VIEW } from './gen-rules-view.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 家规面：这些文件是「现在照着做」的，不是历史记录。 */
const SCANNED = [
  'CLAUDE.md',
  'AGENTS.md',
  'docs/engineering-rules.md',
  RULES_VIEW,
  'docs/lessons/INDEX.md',
  'docs/engineering/acceptance-walkthrough-doctrine.md',
  'docs/engineering/agent-orchestration-playbook.md',
  'docs/engineering/design-card.md',
  'scripts/claude-hooks/self-check.sh',
  'scripts/claude-hooks/completion-check.sh',
  'scripts/claude-hooks/model-doc-check.sh',
]

export const RULE_HOMES = 'docs/engineering/rule-homes.json'
export const DEBT_LISTS = 'docs/engineering/debt-lists.json'
const DEBT_KINDS = new Set(['debt', 'registry', 'capacity'])
const REVIEW_VERDICTS = new Set(['留', '改', '删'])
/** 这些目录是历史与证据（不是在读的清单），文件名撞上关键词也不算没登记。 */
const DEBT_SCAN_EXCLUDED = /^(docs\/(plan|research|lessons|audit|fixes|evidence|seo|direction-check|engineering\/direction-checks)\/|tests\/ux\/perf-results\/|tests\/ux\/full-walk\/escapeLedger\/|evals\/)/
const DEBT_NAME = /(baseline|allowlist|known-red|debt|freeze)/i

const REQUIRED = ['id', 'aliases', 'rule', 'disease', 'enforcement', 'evidence', 'owner', 'review_on', 'delete_when', 'level']
const LEVELS = new Set(['always', 'l2', 'suggestion'])
const ENFORCEMENT_PREFIX = /^(hook|gate|template|skill|coordinator-tool):\S|^manual$/

export function buildIndex(data) {
  const index = new Map()
  const errors = []
  const put = (key, id, kind) => {
    if (index.has(key) && index.get(key) !== id) errors.push(`${kind} ${key} 同时属于 ${index.get(key)} 和 ${id}`)
    index.set(key, id)
  }
  for (const r of data.rules ?? []) {
    put(r.id, r.id, '编号')
    for (const a of r.aliases ?? []) put(a, r.id, '旧号')
  }
  return { index, errors }
}

export function evaluate({ data, baseData = null, viewText = null, references = [], checkExists = null, today = null }) {
  const { index, errors } = buildIndex(data)
  const reserved = new Set(Object.keys(data.reserved ?? {}))
  const ids = new Set((data.rules ?? []).map((r) => r.id))

  // ② 字段齐全 + ③ 只有 manual 的必须是建议档
  for (const r of data.rules ?? []) {
    for (const f of REQUIRED) {
      const v = r[f]
      const empty = v === undefined || v === null || v === '' || (f === 'enforcement' && (!Array.isArray(v) || v.length === 0))
      if (empty && f !== 'aliases') errors.push(`规则 ${r.id ?? '(无 id)'} 缺字段 ${f}`)
    }
    if (!Array.isArray(r.aliases)) errors.push(`规则 ${r.id} 的 aliases 必须是数组（可为空）`)
    if (r.level && !LEVELS.has(r.level)) errors.push(`规则 ${r.id} 的 level 只能是 always / l2 / suggestion，现在是 ${r.level}`)
    const enf = Array.isArray(r.enforcement) ? r.enforcement : []
    for (const e of enf) if (!ENFORCEMENT_PREFIX.test(e)) errors.push(`规则 ${r.id} 的执行点 ${e} 不是 hook: / gate: / template: / skill: / coordinator-tool: / manual`)
    if (r.kind !== undefined && r.kind !== 'principle') errors.push(`规则 ${r.id} 的 kind 只能是 principle（或不写），现在是 ${r.kind}`)
    if (r.kind === 'principle' && !/^\d{4}-\d{2}-\d{2}$/.test(String(r.decided_on ?? ''))) {
      errors.push(`规则 ${r.id} 是 principle，必须带 decided_on（用户拍板日期，YYYY-MM-DD）`)
    }
    // 只有 manual 的规则只能是建议档——唯一例外是用户亲自拍板常驻的判断原则（kind: principle），它必须写明拍板日期
    if (enf.length > 0 && enf.every((e) => e === 'manual') && r.level !== 'suggestion' && r.kind !== 'principle') {
      errors.push(`规则 ${r.id} 的执行点只有 manual，level 必须是 suggestion（现在是 ${r.level}）；用户拍板常驻的判断原则要标 kind: principle 并写 decided_on`)
    }
    // 执行点必须真的存在（登记不是防线）
    if (checkExists) for (const e of enf) { const problem = checkExists(e); if (problem) errors.push(`规则 ${r.id} 的执行点 ${e} 不存在：${problem}`) }
  }

  // ④ 加一删二
  if (baseData) {
    const baseIds = new Set((baseData.rules ?? []).map((r) => r.id))
    // origin/main 上真实存在过的号（id 与旧号）：replaces 只能列这里面的，编造的号（从来没存在过）不算删过
    const baseKnown = new Set((baseData.rules ?? []).flatMap((r) => [r.id, ...(r.aliases ?? [])]))
    for (const r of data.rules ?? []) {
      if (baseIds.has(r.id)) continue
      const replaces = Array.isArray(r.replaces) ? r.replaces : []
      const real = [...new Set(replaces)].filter((old) => baseKnown.has(old) && !ids.has(old))
      if (real.length < 2) {
        const fake = replaces.filter((old) => !baseKnown.has(old))
        errors.push(`新增规则 ${r.id}（origin/main 上没有）必须带 replaces，列出至少 2 个 origin/main 上真实存在过、本次已删掉的号，现在只有 ${real.length} 个${fake.length > 0 ? `（${fake.join('、')} 在 origin/main 上从来没存在过）` : ''}`)
      }
    }
  }
  for (const r of data.rules ?? []) {
    for (const old of r.replaces ?? []) {
      if (ids.has(old)) errors.push(`规则 ${r.id} 的 replaces 里 ${old} 仍是规则 id——没删掉就不算替换`)
      else if (index.get(old) !== r.id) errors.push(`规则 ${r.id} 的 replaces 里 ${old} 没写进它的 aliases（删掉的号要能解析到它）`)
    }
  }

  errors.push(...checkReviews({ data, baseData, today }))

  // ⑤ 视图一致
  if (viewText !== null && viewText !== renderView(data)) {
    errors.push(`${RULES_VIEW} 和 ${RULES_JSON} 不一致——跑 node scripts/gen-rules-view.mjs`)
  }

  // ① 引用都解析得到
  for (const { file, line, token } of references) {
    if (!index.has(token) && !reserved.has(token)) {
      errors.push(`${file}:${line} 引用了 ${token}，它不是 ${RULES_JSON} 里任何规则的 id 或旧号（合并规则时漏写 aliases，或写错了号）`)
    }
  }
  return errors
}

/** ⑦ review_on 过期 → 红；改了 review_on 必须同条新增一项合格的 reviews 记录。today 为 null 就不查日期（只有测试这样用）。 */
export function checkReviews({ data, baseData = null, today = null }) {
  const errors = []
  const baseById = new Map((baseData?.rules ?? []).map((r) => [r.id, r]))
  for (const r of data.rules ?? []) {
    const on = String(r.review_on ?? '')
    if (today && on && on < today) errors.push(`规则 ${r.id} 的 review_on ${on} 早于今天 ${today}——复查后写 reviews 记录再续期，一个复查期一次都没管住的删`)
    const base = baseById.get(r.id)
    if (!base || String(base.review_on ?? '') === on) continue
    const before = Array.isArray(base.reviews) ? base.reviews.length : 0
    const reviews = Array.isArray(r.reviews) ? r.reviews : []
    const last = reviews[reviews.length - 1]
    const okShape =
      last &&
      /^\d{4}-\d{2}-\d{2}$/.test(String(last.date ?? '')) &&
      Number.isInteger(last.caught) && last.caught >= 0 &&
      Number.isInteger(last.misfired) && last.misfired >= 0 &&
      REVIEW_VERDICTS.has(last.verdict)
    if (reviews.length <= before || !okShape) {
      errors.push(`规则 ${r.id} 改了 review_on（${base.review_on} → ${on}）却没有新增合格的 reviews 记录 {date, caught, misfired, verdict: 留/改/删}`)
    }
  }
  return errors
}

/** ⑥ 规则文件字节上限。sizeOf(file) 返回字节数，文件不存在返回 null。baseHomes 为 merge-base 上的同一份登记（没有就 null）。 */
export function checkRuleHomes({ homes, baseHomes = null, sizeOf }) {
  if (!homes || typeof homes.files !== 'object' || homes.files === null) return [`缺 ${RULE_HOMES}（规则文件的字节上限登记，只许往下调）`]
  const errors = []
  for (const [file, entry] of Object.entries(homes.files)) {
    const max = entry?.maxBytes
    if (!Number.isInteger(max) || max < 0) {
      errors.push(`${RULE_HOMES}：${file} 的 maxBytes 必须是非负整数`)
      continue
    }
    const size = sizeOf(file)
    if (size === null) errors.push(`${RULE_HOMES}：${file} 不存在——文件删了就同一提交删掉这一项`)
    else if (size > max) errors.push(`${file} ${size} 字节，超过 ${RULE_HOMES} 登记的上限 ${max}（多 ${size - max}）——要加就在同一个改动里删掉等量旧话，上限只许往下调`)
  }
  for (const [file, entry] of Object.entries(baseHomes?.files ?? {})) {
    const now = homes.files[file]
    if (!now) errors.push(`${RULE_HOMES}：merge-base 上登记过的 ${file} 被删掉了条目（删条目就绕过了上限）`)
    else if (Number.isInteger(entry?.maxBytes) && now.maxBytes > entry.maxBytes) errors.push(`${RULE_HOMES}：${file} 的 maxBytes 从 ${entry.maxBytes} 调大到 ${now.maxBytes}——只许往下调`)
  }
  return errors
}

/** ⑧ 已知问题清单。files 是仓库里的全部文件路径。baseDebt 为 merge-base 上的同一份清单（没有就 null）。 */
export function checkDebtLists({ debt, baseDebt = null, files }) {
  if (!debt || !Array.isArray(debt.entries)) return [`缺 ${DEBT_LISTS}（基线 / 白名单 / 已知红文件的登记总账）`]
  const errors = []
  const tracked = new Set(files)
  const registered = new Set()
  for (const e of debt.entries) {
    if (!e || typeof e.file !== 'string' || !e.file || typeof e.gate !== 'string' || !e.gate || !DEBT_KINDS.has(e.kind)) {
      errors.push(`${DEBT_LISTS}：条目 ${JSON.stringify(e)} 必须是 {file, gate, kind: debt|registry|capacity}`)
      continue
    }
    if (registered.has(e.file)) errors.push(`${DEBT_LISTS}：${e.file} 登记了两次`)
    registered.add(e.file)
    if (!tracked.has(e.file)) errors.push(`${DEBT_LISTS}：${e.file} 已不存在——清零了就同一提交删掉这一项和读它的门岗代码`)
  }
  for (const f of files) {
    // 归属账一份合同一个文件，文件名就是 docs/fixes 里那份合同的名字，和 docs/fixes 一样不是名单
    if (f === DEBT_LISTS || !f.endsWith('.json') || DEBT_SCAN_EXCLUDED.test(f) || f.startsWith(`${BOUNDARIES_DIR}/`) || !DEBT_NAME.test(f.split('/').pop())) continue
    if (!registered.has(f)) errors.push(`${f} 是基线 / 白名单 / 已知红类文件，没登记进 ${DEBT_LISTS}（新门岗先清零再上线；确属合法名单就登记为 registry）`)
  }
  if (baseDebt) {
    const count = (d) => d.entries.filter((e) => e?.kind === 'debt').length
    if (Array.isArray(baseDebt.entries) && count(debt) > count(baseDebt)) errors.push(`${DEBT_LISTS}：kind:debt 从 ${count(baseDebt)} 项增到 ${count(debt)} 项——不许新增已知问题清单`)
    for (const b of baseDebt.entries ?? []) {
      if (b?.file && tracked.has(b.file) && !registered.has(b.file)) errors.push(`${DEBT_LISTS}：merge-base 上登记过的 ${b.file} 文件还在，条目却被删掉了——要清就删文件`)
    }
  }
  return errors
}

export function collectReferences(readFile, files = SCANNED) {
  const refs = []
  for (const file of files) {
    const text = readFile(file)
    if (text === null) continue
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/\bR(\d{1,2})(\.\d+)?\b/g)) {
        refs.push({ file, line: i + 1, token: `R${m[1]}${m[2] ?? ''}` })
      }
    })
  }
  return refs
}

/** 执行点是否真的存在。返回 null = 在；否则返回原因。括号里的说明不参与判断。 */
export function makeEnforcementChecker({ scripts, exists }) {
  const hasScript = (name) => Object.hasOwn(scripts, name)
  return (entry) => {
    if (entry === 'manual') return null
    const m = /^(hook|gate|template|skill|coordinator-tool):([^(（]+)/.exec(entry)
    if (!m) return null
    const kind = m[1]
    const target = m[2].trim()
    const isPath = target.includes('/') || /\.(?:mjs|cjs|js|ts|sh|md|json)$/.test(target)
    if (kind === 'hook') return exists(`scripts/claude-hooks/${target}.sh`) ? null : `没有 scripts/claude-hooks/${target}.sh`
    if (kind === 'skill') return ['.agents/skills', 'agent-skills', 'skills'].some((dir) => exists(`${dir}/${target}/SKILL.md`)) ? null : '没有这个技能（.agents/skills、agent-skills、skills 下都没有 SKILL.md）'
    if (kind === 'template') return exists(target) ? null : `没有文件 ${target}`
    // gate / coordinator-tool：文件路径，或 package.json 里的脚本名
    if (isPath) return exists(target) ? null : `没有文件 ${target}`
    return hasScript(target) ? null : `package.json 里没有脚本 ${target}`
  }
}

/** 发版规则体检的数（只算，不判）：过了复查日的条数、相对 base 增删的规则号。 */
export function ruleHealth(data, { today, baseData = null } = {}) {
  const overdue = (data.rules ?? []).filter((r) => String(r.review_on ?? '') < today).map((r) => r.id)
  const ids = new Set((data.rules ?? []).map((r) => r.id))
  const baseIds = new Set((baseData?.rules ?? []).map((r) => r.id))
  return {
    overdue,
    added: baseData ? [...ids].filter((id) => !baseIds.has(id)) : null,
    removed: baseData ? [...baseIds].filter((id) => !ids.has(id)) : null,
  }
}

/** origin/main（或给定 ref）上的 rules.json；读不到（浅克隆、首次引入）就返回 null，④ 跳过。 */
export function readBaseRules(cwd = repoRoot, refs = ['origin/main', 'main']) {
  for (const ref of refs) {
    const text = gitShow(cwd, ref, RULES_JSON)
    if (text !== null) return JSON.parse(text)
  }
  return null
}

function gitShow(cwd, ref, file) {
  try {
    return execFileSync('git', ['show', `${ref}:${file}`], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return null
  }
}

/** merge-base（HEAD 与 origin/main / main 的分叉点）的提交号；找不到（浅克隆、没有主线）返回 null。 */
export function resolveMergeBase(cwd = repoRoot, refs = ['origin/main', 'main']) {
  for (const ref of refs) {
    try {
      return execFileSync('git', ['merge-base', 'HEAD', ref], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null
    } catch {
      /* 试下一个 */
    }
  }
  return null
}

function readBaseJson(cwd, sha, file) {
  if (!sha) return null
  const text = gitShow(cwd, sha, file)
  return text === null ? null : JSON.parse(text)
}

function main() {
  const read = (file) => {
    const full = path.join(repoRoot, file)
    return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null
  }
  const raw = read(RULES_JSON)
  if (raw === null) {
    console.error(`✖ 读不到 ${RULES_JSON}`)
    process.exit(1)
  }
  const data = JSON.parse(raw)
  if (process.argv.includes('--health')) {
    const i = process.argv.indexOf('--since')
    const since = i > 0 ? process.argv[i + 1] : null
    const h = ruleHealth(data, { today: new Date().toISOString().slice(0, 10), baseData: since ? readBaseRules(repoRoot, [since]) : null })
    console.log(`规则体检：${data.rules.length} 条里过了复查日 ${h.overdue.length} 条${h.overdue.length ? `（${h.overdue.join('、')}）` : ''}`)
    if (since) console.log(h.added === null ? `读不到 ${since} 上的 ${RULES_JSON}` : `相对 ${since}：新增 ${h.added.join('、') || '无'}；删除 ${h.removed.join('、') || '无'}`)
    return
  }
  const references = collectReferences(read)
  const baseData = readBaseRules()
  const pkg = JSON.parse(read('package.json') ?? '{}')
  const checkExists = makeEnforcementChecker({ scripts: pkg.scripts ?? {}, exists: (p) => fs.existsSync(path.join(repoRoot, p)) })
  const mergeBase = resolveMergeBase()
  const sizeOf = (file) => {
    const full = path.join(repoRoot, file)
    return fs.existsSync(full) ? fs.statSync(full).size : null
  }
  const tracked = trackedFiles({ cwd: repoRoot })
  const parse = (file) => {
    const text = read(file)
    return text === null ? null : JSON.parse(text)
  }
  const errors = [
    ...evaluate({ data, baseData, viewText: read(RULES_VIEW) ?? '', references, checkExists, today: new Date().toISOString().slice(0, 10) }),
    ...checkRuleHomes({ homes: parse(RULE_HOMES), baseHomes: readBaseJson(repoRoot, mergeBase, RULE_HOMES), sizeOf }),
    ...checkDebtLists({ debt: parse(DEBT_LISTS), baseDebt: readBaseJson(repoRoot, mergeBase, DEBT_LISTS), files: tracked.filter((f) => fs.existsSync(path.join(repoRoot, f))) }),
  ]
  if (errors.length > 0) {
    console.error(`\n✖ check:rule-aliases 红了（${errors.length} 条）：`)
    for (const e of [...new Set(errors)]) console.error(`  - ${e}`)
    console.error(`\n合并规则时的规矩：旧号写进新规则的 aliases；新增规则要 replaces 至少 2 个已删的号；改完跑 node scripts/gen-rules-view.mjs。`)
    process.exit(1)
  }
  const aliasCount = [...buildIndex(data).index.keys()].length - data.rules.length
  console.log(
    `✔ check:rule-aliases：${data.rules.length} 条规则、${aliasCount} 个旧号，${references.length} 处引用全部解析得到${baseData ? '' : '（origin/main 上还没有 rules.json，加一删二跳过）'}`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
