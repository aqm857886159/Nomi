#!/usr/bin/env node
// 推送前的 lint：只量**本分支改动的文件**，且只拦「比 origin/main 更糟」的部分（2026-10-08，#1129 多 1 条警告在 CI 才红）。
//
// 为什么不直接跑 `pnpm run lint:ci`：它扫全仓、要几十秒到分钟级，而 CI 的判据（--max-warnings=95）本质是「总警告数不许涨」。
// 总数 = 各文件警告数之和，所以「改动文件的警告数不比 base 版多」就推出「总数不涨」，用 ESLint 自己的 API 逐个比较即可：
//   · head 版：lintFiles(改动文件)；base 版：lintText(git show base:文件)，同一份配置、同一个解析器；
//   · 错误（error）一律拦，不看 base；警告只在「该文件比 base 多」时拦，并逐条列出新增的。
// 全仓总警告数这一项仍由 CI 的 lint:ci 兜底（它是整库类门岗，不放进推送前）。
//
// 批量抑制（eslint-suppressions.json；2026-10-22 起 scripts / tests/ux / evals 进 ESLint，存量错误冻结在这里）：
//   · 和 CLI 一样应用抑制（applySuppressions），否则推送前把存量当新错、CI 却放行；
//   · 改动文件里冻结的存量变少了却没收紧 → 只提示，并给出收紧命令
//     （两条分支各自收紧过、合到一起才变少的，不该让 main 停下，下一个改到那个文件的人收紧）；
//   · 抑制只许减少：eslint-suppressions.json 里任一文件 × 规则的冻结数比 base 多时，
//     推送前给出提醒，合并档由云端 PR Body 检查要求非作者「通过 + 提交号」放行。
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseSync } from 'oxc-parser'
import ts from 'typescript'

import { w2FoldedGuardBlocks } from './eslint-rules/w2-folded-guards.mjs'
import { baseRevision, jsonAtRevision } from './lib/baseRevision.mjs'
import { SUPPRESSIONS_FILE, describeSuppressionGrowth, suppressionApprovalSubject } from './lib/governanceRatchets.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LINTABLE = /\.(?:tsx?|jsx?|[cm][jt]s)$/
const PRUNE_COMMAND = 'pnpm exec eslint --prune-suppressions'

function git(args) {
  return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
}

/** 改动文件（A / M；删除的没有可 lint 的内容），带状态。 */
export function changedLintableFiles(base) {
  const parts = git(['diff', '-z', '--name-status', '--no-renames', base, 'HEAD']).split('\0').filter(Boolean)
  const files = []
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const status = parts[i][0]
    if (status !== 'D' && LINTABLE.test(parts[i + 1])) files.push({ path: parts[i + 1], status })
  }
  return files
}

const count = (messages, severity) => messages.filter((message) => message.severity === severity).length
const describe = (message) => `${message.line ?? 0}:${message.column ?? 0} ${message.ruleId ?? '(parse)'} ${message.message}`

/**
 * 纯函数：抑制只许减少——直接委托 governanceRatchets.mjs 的唯一主人 suppressionApprovalSubject。
 * 返回 { ok, lines }（上涨时 ok=false，由调用方决定硬拦或提醒；云端 PR Body 合并档要求非作者「通过 + 提交号」）。
 */
export function evaluateSuppressionGrowth(baseSuppressions, headSuppressions) {
  if (!baseSuppressions || !headSuppressions) {
    return { ok: false, lines: [`✖ ${SUPPRESSIONS_FILE}：取不到 PR head 或 base 上的内容，没法对比冻结数`] }
  }
  const subject = suppressionApprovalSubject(baseSuppressions, headSuppressions)
  if (!subject.needsApproval) return { ok: true, lines: [] }
  return {
    ok: false,
    lines: [`✖ ${SUPPRESSIONS_FILE}：${describeSuppressionGrowth(subject)}。冻结数只许减少；确需冻进存量，须在 PR 正文附非作者「通过 + 提交号」（由云端 PR Body 检查核验放行）`],
  }
}

export function judgeSuppressionGrowth(baseSuppressions, headSuppressions) {
  const verdict = evaluateSuppressionGrowth(baseSuppressions, headSuppressions)
  return verdict.ok ? [] : verdict.lines
}

// ESLint 的文件 × 规则计数认不出同文件里「旧函数降到 50、新函数升到 51」。
// 只给 ESLint 已报的超限点定位，复杂度仍全由原生规则算。用声明路径而非行号，允许移动和减枝。
function complexityOwners(result, violations) {
  const source = ts.createSourceFile(result.filePath, result.source, ts.ScriptTarget.Latest)
  const positions = violations.map(({ line, column }) => source.getPositionOfLineAndCharacter(line - 1, column - 1))
  const owners = positions.map(() => '')
  const anonymous = new Map()
  function visit(node, scope) {
    if (node.name) scope += '/' + node.name.getText(source)
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      if (ts.isIdentifier(callee)) scope += '/' + callee.text + '()'
      if (ts.isPropertyAccessExpression(callee)) scope += '/' + callee.name.text + '()'
    }
    if (ts.isFunctionLike(node) && node.body) {
      if (!node.name) {
        const index = (anonymous.get(scope) ?? 0) + 1
        anonymous.set(scope, index)
        scope += '#' + index
      }
      for (const [i, position] of positions.entries()) {
        if (node.pos <= position && position < node.end) owners[i] = scope
      }
    }
    ts.forEachChild(node, (child) => visit(child, scope))
  }
  visit(source, '')
  return owners
}

const isComplexity = (message) => message.ruleId === 'complexity'
const protectedRules = new Set(['complexity', ...w2FoldedGuardBlocks.flatMap(({ rules }) => Object.keys(rules))])
const fileWideDirective = /\/\*\s*eslint(?:-disable)?(?=\s|\*\/)/u

// 重新交给 ESLint 判定哪些诊断被块状禁用或内联规则配置藏掉。留住行列和局部行指令。
async function judgeFileWideDisables(eslint, file, head) {
  const filePath = path.join(repoRoot, file)
  const source = head.source ?? await readFile(filePath, 'utf8')
  if (!fileWideDirective.test(source)) return []
  let restored = source
  for (const { start, end } of parseSync(file, source).comments.toReversed()) {
    const comment = source.slice(start, end)
    if (comment.startsWith('/*') && fileWideDirective.exec(comment)?.index === 0) {
      restored = restored.slice(0, start) + comment.replace(/[^\r\n\u2028\u2029]/g, ' ') + restored.slice(end)
    }
  }
  if (restored === source) return []

  const [result] = await eslint.lintText(restored, { filePath })
  const key = (message) => `${message.ruleId}:${message.line}:${message.column}`
  const alreadyReported = new Set([
    ...head.messages.filter((message) => message.severity === 2),
    ...head.suppressedMessages.filter(isComplexity),
  ].map(key))
  return [...result.messages, ...result.suppressedMessages.filter((message) =>
    isComplexity(message) && message.suppressions.some(({ kind }) => kind === 'file'),
  )].filter((message) =>
    message.severity === 2 && protectedRules.has(message.ruleId) && !alreadyReported.has(key(message)),
  ).map((message) => `✖ ${file}：不能用整段 ESLint 指令跳过 ${message.ruleId}\n    ${describe(message)}`)
}

export function judgeComplexityReplacements(file, base, head) {
  const frozen = head.suppressedMessages.filter(isComplexity)
  if (!frozen.length) return []
  if (frozen.some((message) => message.suppressions.some(({ kind }) => kind === 'directive'))) {
    return [`✖ ${file}：不能用 eslint-disable 跳过 complexity，请拆分超限函数`]
  }
  const previous = base?.source ? [...base.messages, ...base.suppressedMessages].filter(isComplexity) : []
  const owners = new Set(previous.length ? complexityOwners(base, previous) : [])
  const current = complexityOwners(head, frozen)
  return frozen.flatMap((message, i) => current[i] && owners.delete(current[i])
    ? []
    : [`✖ ${file}：新增超限函数不能占用旧函数的冻结数\n    ${describe(message)}`])
}

/** 纯函数：文件里实际被抑制的条数 < 冻结条数 = 收掉了但旧账没跟着少。拦：留着的额度能让同一种写法长回来。 */
export function judgeUnprunedSuppressions(entries, suppressions) {
  const stale = []
  for (const { file, suppressedByRule, head = [] } of entries) {
    for (const [rule, entry] of Object.entries(suppressions?.[file] ?? {})) {
      // 超出冻结数时 ESLint 一条都不抑制、全部报成错误——那是 judgeLint 的事，这里不重复报。
      if (head.some((message) => message.severity === 2 && message.ruleId === rule)) continue
      const actual = suppressedByRule?.[rule] ?? 0
      if (actual < entry.count) stale.push(`    ${file} ${rule}：冻结 ${entry.count}，实际 ${actual}`)
    }
  }
  if (stale.length === 0) return []
  return [`✖ ${SUPPRESSIONS_FILE}：存量变少了，旧账要同一次跟着少（不然能原样长回来）\n${stale.join('\n')}\n  → 跑 ${PRUNE_COMMAND}，把收紧后的 ${SUPPRESSIONS_FILE} 一起提交`]
}

/** 纯函数：每个文件的 head / base 结果 → 拦截项文字。suppressions 只用来提示「冻结的存量被超过」。 */
export function judgeLint(entries, suppressions = {}) {
  const problems = []
  for (const { file, head, base } of entries) {
    const errors = head.filter((message) => message.severity === 2)
    if (errors.length) {
      const frozen = [...new Set(errors.map((message) => message.ruleId))].filter((rule) => suppressions[file]?.[rule])
      const hint = frozen.length
        ? `\n  （${frozen.map((rule) => `${rule} 冻结了 ${suppressions[file][rule].count} 处存量`).join('、')}；ESLint 按个数冻结，超出一处就把这条规则的全部列出——修掉新加的那处即可）`
        : ''
      problems.push(`✖ ${file}：${errors.length} 个错误\n${errors.slice(0, 8).map((message) => `    ${describe(message)}`).join('\n')}${hint}`)
    }
    const headWarnings = head.filter((message) => message.severity === 1)
    if (count(head, 1) > count(base, 1)) {
      const baseKeys = new Map()
      for (const message of base.filter((item) => item.severity === 1)) baseKeys.set(`${message.ruleId}|${message.message}`, (baseKeys.get(`${message.ruleId}|${message.message}`) ?? 0) + 1)
      const added = headWarnings.filter((message) => {
        const key = `${message.ruleId}|${message.message}`
        const left = baseKeys.get(key) ?? 0
        if (left > 0) { baseKeys.set(key, left - 1); return false }
        return true
      })
      problems.push(`✖ ${file}：警告 ${count(base, 1)} → ${count(head, 1)}（CI 的 lint:ci 对全仓警告总数设了上限，不许涨）\n${added.slice(0, 8).map((message) => `    新增 ${describe(message)}`).join('\n')}`)
    }
  }
  return problems
}

// 被批量抑制的条数（suppressions 里 kind === 'file'；行内 eslint-disable 是 'directive'，不算）。
function suppressedCounts(result) {
  const counts = {}
  for (const message of result?.suppressedMessages ?? []) {
    if (message.severity === 2 && message.suppressions?.some((item) => item.kind === 'file')) counts[message.ruleId] = (counts[message.ruleId] ?? 0) + 1
  }
  return counts
}

// 两个入口共用文件选择、ESLint 配置、禁用保护、函数归属检查和「收掉了旧账没跟着少」。CI 的全仓 CLI 另管错误和警告预算。
async function lintDiff(base, complexityOnly) {
  const files = changedLintableFiles(base)
  // 删掉的文件在旧账里的条目也要跟着删，不然同名新文件能白捡额度。
  const deleted = git(['diff', '-z', '--name-only', '--no-renames', '--diff-filter=D', base, 'HEAD']).split('\0').filter(Boolean)
    .map((file) => ({ file, suppressedByRule: {} }))
  if (!files.length) return { entries: complexityOnly ? deleted : [], replacements: [], deleted }
  const { ESLint } = await import('eslint')
  const eslint = new ESLint({ cwd: repoRoot, applySuppressions: true })
  const lintable = []
  for (const file of files) if (!(await eslint.isPathIgnored(path.join(repoRoot, file.path)))) lintable.push(file)
  if (!lintable.length) return { entries: complexityOnly ? deleted : [], replacements: [], deleted }
  const headResults = await eslint.lintFiles(lintable.map((file) => file.path))
  const relative = (result) => path.relative(repoRoot, result.filePath).split(path.sep).join('/')
  const byFile = new Map(headResults.map((result) => [relative(result), result]))
  const entries = complexityOnly ? [...deleted] : []
  const replacements = []
  for (const file of lintable) {
    const head = byFile.get(file.path)
    if (head && !head.fatalErrorCount) replacements.push(...await judgeFileWideDisables(eslint, file.path, head))
    if (complexityOnly && head && !head.fatalErrorCount) entries.push({ file: file.path, head: head.messages, suppressedByRule: suppressedCounts(head) })
    if (complexityOnly && !head?.suppressedMessages.some(isComplexity)) continue
    let baseResult
    if (file.status !== 'A') {
      let text = null
      try { text = git(['show', `${base}:${file.path}`]) } catch { text = null }
      if (text !== null) {
        const [result] = await eslint.lintText(text, { filePath: path.join(repoRoot, file.path) })
        baseResult = result
      }
    }
    if (head) replacements.push(...judgeComplexityReplacements(file.path, baseResult, head))
    if (!complexityOnly) entries.push({ file: file.path, head: head?.messages ?? [], base: baseResult?.messages ?? [], suppressedByRule: suppressedCounts(head) })
  }
  return { entries, replacements, deleted }
}

export async function main({ complexityOnly = false } = {}) {
  const base = baseRevision(repoRoot, complexityOnly ? process.env.LINT_BASE_REF : '')
  const { entries, replacements, deleted } = await lintDiff(base, complexityOnly)
  if (complexityOnly) {
    // 只看这份改动碰过的文件：全仓查的话，两份各自收掉一处、合到一起就把主线判红（2026-12-27 出过）。
    const problems = [...replacements, ...judgeUnprunedSuppressions(entries, jsonAtRevision(repoRoot, 'HEAD', SUPPRESSIONS_FILE) ?? {})]
    if (problems.length) console.error(problems.join('\n'))
    return problems.length ? 1 : 0
  }
  // 冻结数按提交里的版本算（推送的是提交，不是工作树）；冻结上涨在推送前给出提醒，由云端 PR Body 要求非作者「通过 + 提交号」阻断合并
  const headSuppressions = jsonAtRevision(repoRoot, 'HEAD', SUPPRESSIONS_FILE) ?? {}
  const suppressionVerdict = evaluateSuppressionGrowth(jsonAtRevision(repoRoot, base, SUPPRESSIONS_FILE) ?? {}, headSuppressions)
  const suppressionNotices = suppressionVerdict.ok ? [] : suppressionVerdict.lines.map((line) => line.replace(/^✖/, '⚠'))
  const problems = [
    ...judgeLint(entries, headSuppressions),
    ...replacements,
    ...judgeUnprunedSuppressions([...entries, ...deleted], headSuppressions),
  ]
  if (problems.length) {
    console.error(problems.join('\n'))
    return 1
  }
  if (suppressionNotices.length) console.warn(suppressionNotices.join('\n'))
  console.log(`✅ lint:changed：${entries.length} 个改动文件，错误 0，警告不比 origin/main 多`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main({ complexityOnly: process.argv.includes('--complexity-only') }).then((code) => { process.exitCode = code }, (error) => { console.error(error); process.exitCode = 1 })
}
