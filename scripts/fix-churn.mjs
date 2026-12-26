#!/usr/bin/env node
// 方向检查（RW）的唯一计数器：按文件、目录和登记单位数 fix 与「revert 一个 fix」提交。
// 谁都会走到这里：Claude 编辑提醒（edit-time-reminder）、git commit-msg（check-direction-trailer）、
// 派工前（node scripts/fix-churn.mjs <路径>）、历史回放（--range）。别处不许再写第二份数法（P1）。
//
// 命中（hot）：
//   · 文件 / 目录：近 14 天已有 ≥2 个 fix（这一刀是第 3 个），或出现过 ≥1 次 revert fix。
//     一个提交改多个文件只投一票，文件再多也不撤销升级。同一目录的提示合并显示。
//   · 文件慢烧：近 60 天已有 ≥9 个 fix（按 2 / 14 的频率向上取整）。不把整个目录的旧账算给单个文件。
// 例外：词典文件（登记表 DICTIONARY_FILES：渲染层 src/i18n/locales/*.ts、主进程 electron/desktopStrings.ts）什么功能都要改它，
//   按「文件」数一碰就响（2026-10-05 generationCommon.ts 近 14 天 30 个 fix；2026-10-24 desktopStrings.ts 第 10 个），真正重复的那类反而被淹掉。
//   词典文件改按「文件#功能键」各数各的（locale 取顶层键，主进程词典取点号键第一段；中英两段同名键算同一个；一个提交改到几个键各计一次；
//   落在键之外的行——文件头、export 行、helper、语言段开头——归「文件#(根)」），阈值和窗口不变；
//   词典不投目录票、不进概念 / 自写单位，只改词典的旧提交也不给它们记票（词典目录不是一个概念）。
//   盲区：同一类错（例如「界面谈钱」）若散在不同功能键里，这里数不到一起——由 check:i18n 的文案扫描补。
// 再加两种「按概念数」的单位（scripts/fix-churn-units.mjs 定义哪些单位、各含哪些文件）：
//   · 自写登记条目（self-written.json 的一条 entry，paths 下的文件合起来）：status 为 under-review / to-replace，
//     或 justified 但落在 genericZones 的通用能力——窗口 30 天，第 2 个 fix 就命中，提示「复盘先按模板 §5 写这一整块归谁」；
//   · 概念（docs/engineering/concept-owners/ 的一个 concept，owner + write_api 的文件合起来，≥2 个文件才单列）——14 天 / 第 3 个，
//     有「概念大小」上限（fix 碰过的不同源码文件 ≤ CONCEPT_MAX_FILES）。
//   原因：MCP 的修补一个月 14 次、散在 6 个文件，按文件 / 目录都凑不够 3 个。
// 第四种单位「交接处」（docs/engineering/seams.json）：14 天内第 2 次修（已有 ≥1 个 fix）。它只在写任务书时数（check-dispatch-brief 调 seamFixCommits），
//   不进 loadUnits，所以提交时的方向检查（trailer）不认它；数法（fix 判法、14 天窗口）和上面的单位同一套。
// 另外三条触发（评测分数回滚、同线第 3 轮修补、第三个特例分支）没有 git 上的可算信号，靠派工书 / 复盘模板人工判。
//
// 用法：
//   node scripts/fix-churn.mjs src/a/b.ts src/c        # 查给定路径（文件或目录）
//   node scripts/fix-churn.mjs --staged                # 查暂存区
//   node scripts/fix-churn.mjs --range origin/main..HEAD [--warn]   # 逐个 fix 提交回看：当时是不是热点、有没有带 trailer
//   加 --json 输出机器可读；有命中且未加 --warn 时退出码 1（派工脚本可据此改派复盘）。
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitPaths } from './lib/gitPaths.mjs'
import { isSeamProduction, loadUnits, SELF_WRITTEN_WINDOW_DAYS, unitMatches } from './fix-churn-units.mjs'

export const FIX_WINDOW_DAYS = 14
/** 近 14 天已有的 fix 数达到它，这一刀就是第 3 个。 */
export const PRIOR_FIX_THRESHOLD = 2
const DAY_MS = 86400000
const SLOW_WINDOW_DAYS = 60
const SLOW_PRIOR_FIXES = Math.ceil(PRIOR_FIX_THRESHOLD * SLOW_WINDOW_DAYS / FIX_WINDOW_DAYS)
export const REVIEW_DAYS = 30
// Git -G 使用 POSIX 正则。仅权限变化、空行变动不算修订。
export const REVIEW_EDIT = '-G[^[:space:]]'
export const TRAILER_KEY = 'Direction-Check'
export const FIX_SUBJECT = /^(fix|hotfix)(\(|:|!)/i
export const REVERT_OF_FIX = /^revert\b.*?["']?(fix|hotfix)(\(|:|!)/i
const SOURCE_FILE = /\.(ts|tsx|mts|cts|mjs)$/
const NOT_SOURCE = /\.(test|spec|node-test|e2e\.test)\.[cm]?[jt]sx?$|\.generated\.|\.d\.ts$/
const SEP1 = String.fromCharCode(1)
const SEP2 = String.fromCharCode(2)

const norm = (p) => String(p || '').split('\\').join('/')

/** 文件与登记单位共用源码范围。 */
export function isWatchedSource(rel) {
  const r = norm(rel)
  return /^(src|electron|scripts)\//.test(r) && SOURCE_FILE.test(r) && !NOT_SOURCE.test(r)
}

/** 单位里的文件要不要管：src/、electron/、scripts/ 下的非测试、非生成源码（自写登记里有 scripts 下的机制）。 */
export function isUnitSource(rel) {
  // 词典按「文件#功能键」另数，不进单位（否则每个 fix 都命中）
  return isWatchedSource(rel) && !isDictionaryFile(rel)
}

export const isFixSubject = (s) => FIX_SUBJECT.test(String(s || '').trim())
export const isRevertOfFix = (s) => REVERT_OF_FIX.test(String(s || '').trim())

const DICTIONARY_FILES = [
  { name: 'locale', test: (rel) => /^src\/i18n\/locales\/[^/]+\.ts$/.test(rel), lineNamespaces: namespaceLines },
  { name: 'desktop', test: (rel) => rel === 'electron/desktopStrings.ts', lineNamespaces: desktopNamespaceLines },
]
export const dictionaryFor = (rel) => DICTIONARY_FILES.find((entry) => entry.test(norm(rel)))
export const isDictionaryFile = (rel) => Boolean(dictionaryFor(rel))
export const isLocaleDict = (rel) => dictionaryFor(rel)?.name === 'locale'
export const ROOT_NS = '(根)'
const NS_OPEN = /^  (?:([A-Za-z0-9_$]+)|'([^']+)'|"([^"]+)")\s*:\s*[{[]\s*(?:\/\/.*)?$/
const NS_CLOSE = /^  [}\]][,)]*\s*(?:\/\/.*)?$/

/** 词典源码 → 每一行（1 起算）所属的顶层功能键。顶层 = 缩进 2 格、值是 { 或 [ 的键；其余（文件头、export 行、顶层单句、闭合后的空隙）= (根)。 */
export function namespaceLines(source) {
  const lines = String(source || '').split(/\r?\n/)
  const out = [null]
  let cur = ROOT_NS
  for (const line of lines) {
    if (cur === ROOT_NS) {
      const m = NS_OPEN.exec(line)
      if (m) cur = m[1] || m[2] || m[3]
      out.push(cur)
    } else {
      out.push(cur)
      if (NS_CLOSE.test(line)) cur = ROOT_NS
    }
  }
  return out
}

/** 主进程词典：按点号键第一段归族；非键行（头、helper、export、值是 { / [ 的语言段开头）归 (根)。 */
export function desktopNamespaceLines(source) {
  const lines = String(source || '').split(/\r?\n/)
  const out = [null]
  for (const line of lines) {
    const m = line.match(/^\s+"([^".]+)(?:\.[^"]+)?"\s*:(?!\s*[{[])/)
    out.push(m ? m[1] : ROOT_NS)
  }
  return out
}

function namespacesFor(source, dictionary) {
  return (dictionary?.lineNamespaces ?? namespaceLines)(source)
}

/** 解析 git diff -U0 的 hunk 头，返回 [{ oldStart, oldCount, newStart, newCount }]。 */
export function parseHunks(diffText) {
  const hunks = []
  for (const m of String(diffText || '').matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    hunks.push({ oldStart: +m[1], oldCount: m[2] === undefined ? 1 : +m[2], newStart: +m[3], newCount: m[4] === undefined ? 1 : +m[4] })
  }
  return hunks
}

/** 一次改动（hunks + 旧 / 新源码）碰到的功能键集合：删掉 / 改掉的行按旧源码归属，新增 / 改后的行按新源码归属。 */
export function touchedNamespaces(hunks, oldSource, newSource, dictionary) {
  const oldMap = namespacesFor(oldSource, dictionary)
  const newMap = namespacesFor(newSource, dictionary)
  const out = new Set()
  for (const h of hunks) {
    for (let i = 0; i < h.oldCount; i++) out.add(oldMap[h.oldStart + i] || ROOT_NS)
    for (let i = 0; i < h.newCount; i++) out.add(newMap[h.newStart + i] || ROOT_NS)
  }
  return out
}

/** 词典计数上下文：按 提交 + 文件 缓存「这个提交改到了哪些功能键」。git 失败 = 空集（fail-open）。 */
export function makeNsCtx(root, git = defaultGit) {
  const cache = new Map()
  const show = (spec) => { try { return git(root, ['show', spec]) } catch { return '' } }
  return {
    touched: new Map(),
    nsOf(commit, file) {
      const key = `${commit.sha}#${file}`
      if (!cache.has(key)) {
        let diff = ''
        try { diff = git(root, ['show', '-U0', '--no-renames', '--format=', commit.sha, '--', file]) } catch { diff = '' }
        cache.set(key, touchedNamespaces(parseHunks(diff), show(`${commit.sha}^:${file}`), show(`${commit.sha}:${file}`), dictionaryFor(file)))
      }
      return cache.get(key)
    },
  }
}

/** 暂存区对词典文件的改动 → Map(文件 → 功能键集合)，给 commit-msg 校验用。 */
export function stagedNamespaces(root, files, git = defaultGit) {
  const map = new Map()
  for (const f of files.map(norm).filter(isDictionaryFile)) {
    const show = (spec) => { try { return git(root, ['show', spec]) } catch { return '' } }
    let diff = ''
    try { diff = git(root, ['diff', '--cached', '-U0', '--no-renames', '--', f]) } catch { diff = '' }
    map.set(f, touchedNamespaces(parseHunks(diff), show(`HEAD:${f}`), show(`:${f}`), dictionaryFor(f)))
  }
  return map
}

// 普通文件和词典功能键共用两个窗口。复盘满月时，只有慢烧可能完全由复盘前的旧记录触发。
const fileCounts = () => ({ fixes: 0, reverts: 0, slowFixes: 0, recentFixes: 0 })
function countFix(counts, age) {
  counts.slowFixes++
  if (age < REVIEW_DAYS * DAY_MS) counts.recentFixes++
  if (age <= FIX_WINDOW_DAYS * DAY_MS) counts.fixes++
}

function fileReasons(counts, label, suffix = '') {
  const reasons = []
  const reason = (days, n) => `${label}近 ${days} 天已有 ${n} 个 fix，这一刀是第 ${n + 1} 个${suffix}`
  if (counts.fixes >= PRIOR_FIX_THRESHOLD) reasons.push(reason(FIX_WINDOW_DAYS, counts.fixes))
  if (counts.reverts) reasons.push(`${label}近 ${FIX_WINDOW_DAYS} 天出现过 ${counts.reverts} 次 revert fix`)
  if (counts.slowFixes >= SLOW_PRIOR_FIXES) reasons.push(reason(SLOW_WINDOW_DAYS, counts.slowFixes))
  return reasons
}

/** 在更老的提交里按「文件#功能键」计数。 */
export function tallyNamespaces(history, afterIndex, nowMs, file, ctx) {
  const counts = new Map()
  for (let i = afterIndex + 1; i < history.length; i++) {
    const c = history[i]
    const age = nowMs - c.ms
    if (age > SLOW_WINDOW_DAYS * DAY_MS || !c.files.includes(file)) continue
    const fix = isFixSubject(c.subject)
    if (!fix && (age > FIX_WINDOW_DAYS * DAY_MS || !isRevertOfFix(c.subject))) continue
    for (const ns of ctx.nsOf(c, file)) {
      const e = counts.get(ns) || fileCounts()
      if (fix) countFix(e, age); else e.reverts++
      counts.set(ns, e)
    }
  }
  return counts
}

/** 判一个词典文件：只看被这一刀碰到的功能键（touched 未知 = 报告该文件里所有已达阈值的功能键）。 */
function evaluateDictionary(history, afterIndex, nowMs, file, ctx, touched) {
  const counts = tallyNamespaces(history, afterIndex, nowMs, file, ctx)
  const base = path.posix.basename(file)
  const names = touched ? [...touched] : [...counts.keys()]
  const reasons = []
  let active = false
  for (const ns of names) {
    const e = counts.get(ns)
    if (!e) continue
    const hits = fileReasons(e, `${base}#${ns} `, '（词典按功能键计数）')
    if (hits.length && (e.recentFixes || e.reverts)) active = true
    reasons.push(...hits)
  }
  return { path: file, dir: path.posix.dirname(file), file: { fixes: 0, reverts: 0, fixFiles: 0 }, dirCounts: { fixes: 0, reverts: 0, fixFiles: 0 }, namespaces: Object.fromEntries(counts), hot: reasons.length > 0, active, reasons }
}

function defaultGit(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 20000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
}

/** 读一遍日志（新→旧）：[{ sha, ms, subject, files }]。pathspecs 为空 = 全仓。git 失败 = []（fail-open）。 */
export function loadHistory(root, { ref = 'HEAD', since, days = SLOW_WINDOW_DAYS, pathspecs = [], git = defaultGit } = {}) {
  let out = ''
  try {
    // 按路径查询也保留合并前各分支的修补，否则同一文件在编辑索引与 commit-msg 中可能差一票。
    const args = ['-c', 'core.quotePath=false', 'log', '--full-history', '--no-merges', `--since=${since || `${days} days ago`}`, '--no-renames', '--name-only', `--format=${SEP1}%H${SEP2}%cI${SEP2}%s`, ref]
    if (pathspecs.length) args.push('--', ...pathspecs)
    out = git(root, args)
  } catch { return [] }
  return out.split(SEP1).filter(Boolean).map((blk) => {
    const [head, ...files] = blk.split('\n')
    const [sha, iso, subject] = head.split(SEP2)
    return { sha, ms: Date.parse(iso), subject: (subject || '').trim(), files: files.map((f) => norm(f.trim())).filter(Boolean) }
  })
}

/** 在 history[afterIndex+1..]（比这一刀老）里数 fix / revert-fix。目录和 revert 只看短窗。 */
export function tally(history, afterIndex, nowMs, scope) {
  const isDir = !/\.[a-z0-9]+$/i.test(scope)
  const prefix = scope.replace(/\/?$/, '/')
  // 目录票不收词典文件：只改词典的提交不给所在目录记票（词典按「文件#功能键」另数）
  const touches = (f) => (isDir ? f.startsWith(prefix) && !isDictionaryFile(f) : f === scope)
  const windowMs = (isDir ? FIX_WINDOW_DAYS : SLOW_WINDOW_DAYS) * DAY_MS
  const counts = isDir ? { fixes: 0, reverts: 0 } : fileCounts()
  const fixFiles = new Set()
  for (let i = afterIndex + 1; i < history.length; i++) {
    const c = history[i]
    const age = nowMs - c.ms
    if (age > windowMs || !c.files.some(touches)) continue
    if (isFixSubject(c.subject)) {
      if (isDir) counts.fixes++
      else countFix(counts, age)
      if (age > FIX_WINDOW_DAYS * DAY_MS) continue
      for (const f of c.files) if (touches(f) && isWatchedSource(f)) fixFiles.add(f)
    } else if (age <= FIX_WINDOW_DAYS * DAY_MS && isRevertOfFix(c.subject)) counts.reverts++
  }
  return { ...counts, fixFiles: fixFiles.size }
}

/** 判一个文件：文件 + 所在目录各一票，返回命中原因。 */
export function evaluate(history, afterIndex, nowMs, rel, nsCtx) {
  const file = norm(rel)
  if (isDictionaryFile(file) && nsCtx) {
    // 历史里的提交：取它自己改到的功能键；实时（暂存区 / 只给路径）：用 nsCtx.touched 里登记的，没有就报全部达标的键
    const own = afterIndex >= 0 ? nsCtx.nsOf(history[afterIndex], file) : nsCtx.touched.get(file)
    return evaluateDictionary(history, afterIndex, nowMs, file, nsCtx, own)
  }
  const dir = path.posix.dirname(file)
  const f = tally(history, afterIndex, nowMs, file)
  const d = dir && dir !== '.' ? tally(history, afterIndex, nowMs, dir) : { fixes: 0, reverts: 0, fixFiles: 0 }
  const reasons = fileReasons(f, '文件')
  const repeatDir = d.fixes >= PRIOR_FIX_THRESHOLD
  if (repeatDir) reasons.push(`目录 ${dir}/ 近 ${FIX_WINDOW_DAYS} 天已有 ${d.fixes} 个 fix（涉及 ${d.fixFiles} 个源码文件），这一刀是第 ${d.fixes + 1} 个`)
  if (d.reverts >= 1) reasons.push(`目录 ${dir}/ 近 ${FIX_WINDOW_DAYS} 天出现过 ${d.reverts} 次 revert fix`)
  const hot = reasons.length > 0
  const active = hot && (repeatDir || d.reverts > 0 || f.recentFixes > 0 || f.reverts > 0)
  return { path: file, dir, file: f, dirCounts: d, hot, active, reasons }
}

/** 一个提交里属于这个单位的文件（词典不算；交接处只认生产文件）。 */
const unitFilesOf = (unit, c) => c.files.filter((f) => !isDictionaryFile(f) && unitMatches(unit, f) && (!unit.productionOnly || isSeamProduction(f)))

/** 交接处在窗口内的 fix 提交（新→旧，{ sha, subject, ms }）：数法同 tallyUnit（同一套 fix 判法、同一个窗口取法）。写任务书时用，不进提交时的方向检查。 */
export function seamFixCommits(history, nowMs, unit) {
  const cutoff = nowMs - unit.windowDays * DAY_MS
  return history.filter((c) => c.ms >= cutoff && isFixSubject(c.subject) && unitFilesOf(unit, c).length > 0).map(({ sha, subject, ms }) => ({ sha, subject, ms }))
}

/** 单位（登记条目 / 概念）在 history[afterIndex+1..] 里、自己的窗口内被 fix / revert-fix 碰了几次。 */
export function tallyUnit(history, afterIndex, nowMs, unit) {
  const cutoff = nowMs - unit.windowDays * DAY_MS
  let fixes = 0
  let reverts = 0
  const fixFiles = new Set()
  for (let i = afterIndex + 1; i < history.length; i++) {
    const c = history[i]
    if (c.ms < cutoff) continue
    // 词典不进单位：只改词典的旧提交也不给单位记票（否则含词典的概念把每条新文案都算一刀）
    const mine = unitFilesOf(unit, c)
    if (!mine.length) continue
    if (isFixSubject(c.subject)) { fixes++; for (const f of mine) if (isUnitSource(f)) fixFiles.add(f) }
    else if (isRevertOfFix(c.subject)) reverts++
  }
  return { fixes, reverts, fixFiles: fixFiles.size }
}

/** 这一刀碰到的文件属于哪些单位，逐个单位判一次（一个提交碰到单位里几个文件也只算一票）。返回 hit 形状同 evaluate（path = 单位名）。 */
export function evaluateUnits(history, afterIndex, nowMs, files, units) {
  const hits = []
  const mine = [...new Set(files.map(norm))].filter(isUnitSource)
  for (const unit of units ?? []) {
    if (!mine.some((f) => unitMatches(unit, f))) continue
    const t = tallyUnit(history, afterIndex, nowMs, unit)
    if (unit.maxFiles && t.fixFiles > unit.maxFiles) continue
    const reasons = []
    if (t.fixes >= unit.prior) {
      reasons.push(unit.kind === 'self-written'
        ? `状态 ${unit.status}，近 ${unit.windowDays} 天已有 ${t.fixes} 个 fix，这一刀是第 ${t.fixes + 1} 个——复盘先按模板 §5 写这一整块归谁（P0）；要继续补，必须在复盘里写清为什么现在换不了、哪天换`
        : `含 ${unit.patterns.length} 个文件，近 ${unit.windowDays} 天已有 ${t.fixes} 个 fix，这一刀是第 ${t.fixes + 1} 个`)
    }
    if (t.reverts >= 1) reasons.push(`近 ${unit.windowDays} 天出现过 ${t.reverts} 次 revert fix`)
    if (reasons.length) hits.push({ path: unit.label, unit: { kind: unit.kind, id: unit.id }, reasons, hot: true, active: true })
  }
  return hits
}

/** 兼容旧调用：文件近 N 天 fix 数。 */
export function countRecentFixes(root, rel, opts = {}) {
  const file = norm(rel)
  return tally(loadHistory(root, { ...opts, pathspecs: [file] }), -1, Date.now(), file).fixes
}

/** 单个路径的体检（给 edit-time-reminder 用）。 */
export function churnFor(root, rel, opts = {}) {
  const file = norm(rel)
  const dir = path.posix.dirname(file)
  const hit = evaluate(loadHistory(root, { ...opts, pathspecs: [dir === '.' ? file : dir] }), -1, Date.now(), file, makeNsCtx(root, opts.git))
  const units = opts.units ?? loadUnits(root)
  if (!units.some((u) => unitMatches(u, file))) return hit
  const unitHits = evaluateUnits(loadHistory(root, { ...opts, days: SELF_WRITTEN_WINDOW_DAYS }), -1, Date.now(), [file], units)
  return unitHits.length ? { ...hit, hot: true, active: true, reasons: [...hit.reasons, ...unitHits.flatMap((h) => h.reasons)] } : hit
}

/** 批量：只看 src/ electron/ scripts/ 的源码（测试、生成物、文档不算）。 */
export function findHotspots(root, paths, opts = {}) {
  const all = [...new Set(paths.map(norm))]
  const files = all.filter(isWatchedSource)
  // 单位（登记条目 / 概念）：只有这一刀碰到了某个单位的文件，才多读一遍 30 天的全仓日志
  const units = (opts.units ?? loadUnits(root)).filter((u) => all.some((f) => isUnitSource(f) && unitMatches(u, f)))
  const unitHits = units.length ? evaluateUnits(loadHistory(root, { ...opts, days: SELF_WRITTEN_WINDOW_DAYS }), -1, Date.now(), all, units) : []
  if (!files.length) return unitHits
  const dirs = [...new Set(files.map((f) => path.posix.dirname(f)))]
  const history = loadHistory(root, { ...opts, pathspecs: dirs })
  const now = Date.now()
  const nsCtx = makeNsCtx(root, opts.git)
  if (opts.touched) for (const [f, set] of opts.touched) nsCtx.touched.set(f, set)
  return [...files.map((f) => evaluate(history, -1, now, f, nsCtx)).filter((e) => e.hot), ...unitHits]
}

export const directionMessage = (hits) => [
  '【方向检查 · RW】这一刀碰的地方已经被反复修，别沿原方向打小补丁（用户看得到的坏结果照样修进产品根因，禁改测试绕过）：',
  ...new Set(hits.flatMap((h) => h.reasons.map((r) => r.startsWith('目录 ') ? `  · ${r}` : `  · ${h.path}：${r}`))),
  ...(hits.some((h) => h.unit?.kind === 'self-written')
    ? ['自写通用能力连修第 2 次：复盘 §5 / §6 第一个选项是「接入现成方案」（写清哪个库或标准、给出处）；只要成熟方案存在，推荐项默认是接入，除非有领域约束。复盘文档里要写出该登记条目的 id。']
    : []),
  '动作：先做「类根因复盘」（模板 docs/engineering/direction-check-template.md）。用户看得到的坏结果（主按钮被换成别的动作、能力被收掉、走查只改点击才绿）同一次修进产品，不停下只改测试。沿原方向再补一刀，由另一台机器上没写这份的伙伴复核后定（RW）。复盘前先写特征测试钉住现状。',
  `提交 fix 时在信息里加一行 \`${TRAILER_KEY}: <复盘文档路径>\`（git commit-msg 会校验）。`,
].join('\n')

/** 提交信息 trailer：取 `Direction-Check: path`（最后一个，忽略 # 注释行）。 */
export function parseDirectionTrailer(message) {
  const lines = String(message || '').split(/\r?\n/).filter((l) => !l.startsWith('#'))
  let value = null
  for (const l of lines) {
    const m = l.match(new RegExp(`^${TRAILER_KEY}:\\s*(\\S.*?)\\s*$`, 'i'))
    if (m) value = m[1]
  }
  return value
}

/** 以引用复盘的提交为准，取当时文档的最后修订时间。新检出工作树的 mtime 不代表复查。 */
export function reviewTime(root, rel, ref = 'HEAD', git = defaultGit) {
  const seconds = git(root, ['--literal-pathspecs', 'log', '-1', '--format=%ct', '--follow', REVIEW_EDIT, ref, '--', norm(rel)]).trim()
  return seconds ? Number(seconds) * 1000 : null
}

export function needsReopen(hits, reviewedAt, now = Date.now()) {
  return reviewedAt !== null && now - reviewedAt >= REVIEW_DAYS * DAY_MS && hits.some(h => h.active)
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────────
export function rangeReport(root, range, git = defaultGit, units = loadUnits(root)) {
  const inRange = new Set(git(root, ['log', '--no-merges', '--format=%H', range]).split('\n').filter(Boolean))
  if (!inRange.size) return []
  const head = range.includes('..') ? range.split('..')[1] || 'HEAD' : 'HEAD'
  const oldest = Math.min(...[...inRange].map((sha) => Date.parse(git(root, ['log', '-1', '--format=%cI', sha]).trim())))
  const history = loadHistory(root, { ref: head, since: new Date(oldest - SLOW_WINDOW_DAYS * DAY_MS).toISOString(), git })
  const rows = []
  const nsCtx = makeNsCtx(root, git)
  history.forEach((c, idx) => {
    if (!inRange.has(c.sha) || !isFixSubject(c.subject)) return
    const hits = [...new Set(c.files)].filter(isWatchedSource).map((f) => evaluate(history, idx, c.ms, f, nsCtx)).filter((e) => e.hot)
    hits.push(...evaluateUnits(history, idx, c.ms, c.files, units))
    if (!hits.length) return
    const trailer = parseDirectionTrailer(git(root, ['log', '-1', '--format=%B', c.sha]))
    // trailer 是提交那一刻立的证据：按提交自己的版本判那份复盘在不在（commit-msg 当时也是这么判的）。
    // 按 HEAD 判会把「复盘后来并进别的文档、旧路径删了」的老提交判成无效——惩罚照规矩合并文档的人；
    // 指向一份从来没存在过的路径，在提交自己的版本里也找不到，照样无效。
    let docOk = false
    if (trailer) {
      try {
        git(root, ['cat-file', '-e', `${c.sha}:${trailer}`])
        docOk = !needsReopen(hits, reviewTime(root, trailer, c.sha, git), c.ms)
      } catch { docOk = false }
    }
    rows.push({ sha: c.sha.slice(0, 9), subject: c.subject, hits, trailer, docOk })
  })
  return rows
}

function main(argv) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const flags = new Set(argv.filter((a) => a.startsWith('--') && a !== '--range'))
  const rangeIdx = argv.indexOf('--range')
  const json = flags.has('--json')
  if (rangeIdx >= 0) {
    const rows = rangeReport(root, argv[rangeIdx + 1])
    const bad = rows.filter((r) => !r.trailer || !r.docOk)
    if (json) console.log(JSON.stringify({ rows, missing: bad.length }, null, 2))
    else if (!bad.length) console.log(`方向检查：范围内 ${rows.length} 个热点 fix 提交，全部带了有效 ${TRAILER_KEY}。`)
    else {
      console.log(`方向检查（只警告）：${bad.length} 个 fix 提交碰了反复修的地方，却没带有效 ${TRAILER_KEY}：`)
      for (const r of bad) console.log(`  · ${r.sha} ${r.subject}\n      ${r.hits.flatMap((h) => h.reasons.map((x) => `${h.path}：${x}`)).slice(0, 2).join('；')}`)
      console.log('请先做类根因复盘（docs/engineering/direction-check-template.md），再在提交信息加 trailer。')
    }
    return flags.has('--warn') || !bad.length ? 0 : 1
  }
  let paths = argv.filter((a) => !a.startsWith('--'))
  let touched
  if (flags.has('--staged')) {
    paths = gitPaths(['diff', '--cached', '--name-only', '--no-renames'], { cwd: root })
    touched = stagedNamespaces(root, paths)
  }
  // 传了目录就展开成最长窗口内碰过的源码文件，再判
  const expanded = paths.flatMap((p) => (/\.[a-z0-9]+$/i.test(p) ? [p] : [...new Set(loadHistory(root, { pathspecs: [p] }).flatMap((c) => c.files))].filter(isWatchedSource)))
  const hits = findHotspots(root, expanded, { touched })
  if (json) console.log(JSON.stringify(hits, null, 2))
  else console.log(hits.length ? directionMessage(hits) : '方向检查：未命中热点。')
  return hits.length && !flags.has('--warn') ? 1 : 0
}

// 大目录的 JSON 可能超过管道缓冲区，等 stdout 排空再退出。
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))
