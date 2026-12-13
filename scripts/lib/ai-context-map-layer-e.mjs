import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { compare, rank, targetInfo } from './ai-context-map-lib.mjs'

const code = /\.[cm]?[jt]sx?$/
const product = /^(?:src|electron)\//
const codeRoots = /^(?:src|electron|scripts|tests|evals|worker|infra)\//
const deprecatedRoots = /^(?:src|electron|scripts|worker)\//
const titleFiles = /^tests\/ux\/|\.(?:test|node-test|spec)\.[^/]+$/
const legacy = /legacy|deprecated|scene3d|old|compat|migration|retired|v0\.|历史|旧版|遗留|兼容/i
const planPath = /docs\/(?:plan|superpowers\/plans)\/[\w./+\u4e00-\u9fff-]+\.md\b/g

function add(map, key, n = 1) {
  map.set(key, (map.get(key) ?? 0) + n)
}

function total(map) {
  return [...map.values()].reduce((sum, n) => sum + n, 0)
}

function suppressionStats(json) {
  const counts = new Map()
  for (const rules of Object.values(json)) {
    for (const [rule, { count }] of Object.entries(rules)) add(counts, rule, count)
  }
  return { totalFiles: Object.keys(json).length, totalSuppressions: total(counts), byRuleTop: rank(counts, 'rule', 20) }
}

function walk(node, visit) {
  visit(node)
  ts.forEachChild(node, (child) => walk(child, visit))
}

function lineOf(tree, offset) {
  return tree.getLineAndCharacterOfPosition(offset).line + 1
}

function parse(file, text) {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
}

function declarations(file, text) {
  const result = []
  const tree = parse(file, text)
  walk(tree, (node) => {
    const doc = node.jsDoc?.find((item) => item.tags?.some(ts.isJSDocDeprecatedTag))
    if (!doc) return
    const names = ts.isVariableStatement(node) ? node.declarationList.declarations : [node]
    for (const { name } of names) {
      if (!name?.text) continue
      result.push({
        file,
        line: lineOf(tree, name.getStart(tree)),
        symbol: name.text,
        comment: doc.getText(tree).replace(/\s+/g, ' '),
        callCount: 0,
      })
    }
  })
  return result
}

// 引用点按语法树中的同名标识符统计，不将字符串、文档注释、声明或导入当作使用点。
function countReference(tree, node, bySymbol) {
  const rows = bySymbol.get(node.text)
  if (!rows) return
  const parent = node.parent
  if (ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isExportSpecifier(parent)) return
  if (parent.name === node && ts.isDeclaration(parent) && !ts.isShorthandPropertyAssignment(parent)) return
  const line = lineOf(tree, node.getStart(tree))
  for (const row of rows) {
    if (row.file !== tree.fileName || row.line !== line) row.callCount++
  }
}

function legacyTitle(node) {
  let callee = node.expression
  while (ts.isPropertyAccessExpression(callee) || ts.isCallExpression(callee)) callee = callee.expression
  if (!ts.isIdentifier(callee) || !['describe', 'it', 'test'].includes(callee.text)) return false
  const title = node.arguments[0]
  if (!title) return false
  if (ts.isStringLiteralLike(title)) return legacy.test(title.text)
  if (ts.isTemplateExpression(title)) return legacy.test(title.getText())
  return false
}

function scanDisables(tree, state) {
  const file = tree.fileName
  for (const hit of tree.text.matchAll(/\beslint-disable(?:-next-line|-line)?\b/g)) {
    if (product.test(file)) state.raw++
    const comment = ts.isInComment(tree, hit.index)
    if (!comment) continue
    const text = tree.text
      .slice(comment.pos + 2, comment.end)
      .replace(/\*\/$/, '')
      .trim()
    const directive = /^eslint-disable(?:-next-line|-line)?(?:\s+|$)([\s\S]*)$/.exec(text)
    if (!directive || tree.text.slice(comment.pos + 2, hit.index).trim()) continue
    add(state.disables, file)
    if (product.test(file)) state.productTotal++
    const rules = directive[1].split(/(?:^|\s)--+(?:\s|$)/, 1)[0].trim()
    for (const rule of rules ? rules.split(/[\s,]+/).filter(Boolean) : ['*']) add(state.rules, rule)
  }
}

function scanTypes(tree, state, host = tree, baseLine = 0) {
  function record(offset, kind) {
    const line = baseLine + lineOf(tree, offset)
    const start = host.getPositionOfLineAndCharacter(line - 1, 0)
    const end = host.text.indexOf('\n', start)
    const snippet = host.text.slice(start, end < 0 ? undefined : end).trim()
    state.details.push({ file: host.fileName, line, kind, snippet })
    if (host !== tree) state.generatedTypeHits++
  }
  for (const hit of tree.text.matchAll(/@ts-(?:ignore|expect-error)\b/g)) {
    const comment = ts.isInComment(tree, hit.index)
    if (!comment || !/^[\s/*]*$/.test(tree.text.slice(comment.pos, hit.index))) continue
    if (hit[0] === '@ts-ignore') record(hit.index, hit[0])
    else add(state.expect, host.fileName)
  }
  if (!tree.text.includes('any')) return
  walk(tree, (node) => {
    // 对 any 本身，类型节点就是词法单元。对 any[]，首个子词法单元才是 any。
    if (!ts.isAsExpression(node) || (node.type.getFirstToken(tree) ?? node.type).kind !== ts.SyntaxKind.AnyKeyword)
      return
    const keyword = node.getChildren(tree).find((part) => part.kind === ts.SyntaxKind.AsKeyword)
    record((keyword ?? node.type).getStart(tree), 'as any')
  })
}

// 仅当模板被写成 TS 文件且同一路径被交给子进程，才把模板体作为源码再次解析。
// 不执行模板。以占位字符串替代插值，换行数不变，命中位置仍指回宿主文件。
function scanChildScripts(tree, state) {
  if (!tree.text.includes('writeFile')) return
  const paths = new Map()
  const writes = []
  const launched = new Set()
  walk(tree, (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const value = node.initializer
      const name = ts.isCallExpression(value) ? value.arguments.at(-1) : value
      if (name && ts.isStringLiteralLike(name) && /\.[cm]?tsx?$/.test(name.text)) paths.set(node.name.text, name.text)
    }
    if (!ts.isCallExpression(node)) return
    const method = node.expression.name?.text ?? node.expression.text
    const [dest, body] = node.arguments
    if (/^writeFile(?:Sync)?$/.test(method) && dest && body && ts.isTemplateLiteral(body)) writes.push([dest, body])
    if (/^(?:spawn|execFile|fork)(?:Sync)?$/.test(method)) {
      for (const arg of node.arguments) {
        for (const part of ts.isArrayLiteralExpression(arg) ? arg.elements : [arg]) {
          if (ts.isIdentifier(part)) launched.add(part.text)
        }
      }
    }
  })
  for (const [dest, body] of writes) {
    if (!ts.isIdentifier(dest) || !paths.has(dest.text) || !launched.has(dest.text)) continue
    let source = body.rawText
    if (ts.isTemplateExpression(body)) {
      source = body.head.rawText
      for (const span of body.templateSpans) {
        const lines = lineOf(tree, span.literal.getStart(tree)) - lineOf(tree, span.pos)
        source += '"embedded"' + '\n'.repeat(lines) + span.literal.rawText
      }
    }
    const child = parse(paths.get(dest.text), source.replace(/\\([`$\\])/g, '$1'))
    scanTypes(child, state, tree, lineOf(tree, body.getStart(tree)) - 1)
  }
}

function scanPlans(file, text, state, tree) {
  for (const hit of text.matchAll(planPath)) {
    let line
    if (tree) {
      if (!ts.isInComment(tree, hit.index)) continue
      line = lineOf(tree, hit.index)
    } else {
      const before = text.slice(0, hit.index)
      if (/\.(?:css|swift)$/.test(file)) {
        if (before.lastIndexOf('/*') <= before.lastIndexOf('*/') && !/\/\/[^\n]*$/.test(before)) continue
      } else if (!/^\s*#[^\n]*$/.test(before.slice(before.lastIndexOf('\n') + 1))) continue
      line = before.split('\n').length
    }
    add(state.byPlan, hit[0])
    add(state.bySource, file)
    state.locations.push({ file, line, target: hit[0] })
  }
}

function scanCode(file, text, state, bySymbol) {
  const inScope = codeRoots.test(file)
  const typed = /\.[cm]?tsx?$/.test(file)
  const test = titleFiles.test(file)
  const tree = parse(file, text)
  if (inScope) {
    scanDisables(tree, state)
    scanPlans(file, text, state, tree)
  }
  if (typed) {
    scanTypes(tree, state)
    scanChildScripts(tree, state)
  }
  walk(tree, (node) => {
    if (ts.isIdentifier(node) || (ts.isStringLiteral(node) && ts.isElementAccessExpression(node.parent))) {
      countReference(tree, node, bySymbol)
    }
    if (test && ts.isCallExpression(node) && legacyTitle(node)) add(state.legacy, file)
  })
}

export function scanBoilerplate(root, files) {
  const state = {
    raw: 0,
    productTotal: 0,
    disables: new Map(),
    rules: new Map(),
    expect: new Map(),
    details: [],
    generatedTypeHits: 0,
    legacy: new Map(),
    locations: [],
    byPlan: new Map(),
    bySource: new Map(),
  }
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
  const deprecated = []
  const codeFiles = []
  let fixtureFileCount = 0
  let fixtureTotalBytes = 0
  for (const [file, row] of files) {
    if (/^tests\/fixtures\/|(?:^|\/)__fixtures__\//.test(file)) {
      fixtureFileCount++
      fixtureTotalBytes += row.bytes
    }
    if (code.test(file)) {
      codeFiles.push(file)
      if (!deprecatedRoots.test(file)) continue
      const text = read(file)
      if (text.includes('@deprecated')) deprecated.push(...declarations(file, text))
    } else if (codeRoots.test(file) && /\.(?:css|swift|sh|py|ps1)$/.test(file)) {
      scanPlans(file, read(file), state)
    }
  }
  const bySymbol = Map.groupBy(deprecated, (row) => row.symbol)
  for (const file of codeFiles) scanCode(file, read(file), state, bySymbol)
  const byLocation = (a, b) => compare(a.file, b.file) || a.line - b.line
  deprecated.sort((a, b) => b.callCount - a.callCount || byLocation(a, b) || compare(a.symbol, b.symbol))
  state.details.sort(byLocation)
  state.locations.sort(byLocation)
  const asAnyCount = state.details.filter((hit) => hit.kind === 'as any').length
  const suppressions = 'eslint-suppressions.json'
  return {
    eslintDisable: {
      srcAndElectronTotal: state.productTotal,
      repoCodeTotal: total(state.disables),
      srcAndElectronRawMatchCount: state.raw,
      byFileTop: rank(state.disables, 'file', 30),
      byRuleTop: rank(state.rules, 'rule', 30),
      eslintSuppressionsJson: suppressionStats(files.has(suppressions) ? JSON.parse(read(suppressions)) : {}),
    },
    asAnyAndTsIgnore: {
      total: state.details.length,
      inGeneratedChildScripts: state.generatedTypeHits,
      asAnyCount,
      tsIgnoreCount: state.details.length - asAnyCount,
      details: state.details,
      tsExpectErrorTotal: total(state.expect),
      tsExpectErrorByFileTop: rank(state.expect, 'file', 15),
    },
    deprecatedStillCalled: deprecated,
    legacyBehaviorTestsAndFixtures: {
      fixtureFileCount,
      fixtureTotalBytes,
      legacyTitleCount: total(state.legacy),
      byFileTop: rank(state.legacy, 'file', 25),
    },
    planDocCommentsInCode: {
      total: state.locations.length,
      locations: state.locations,
      byPlan: rank(state.byPlan, 'path').map((plan) => ({ ...plan, ...targetInfo(files, plan.path) })),
      byFileTop: rank(state.bySource, 'file', 25),
    },
  }
}

// pnpm 和项目配置可能先向 stdout 写诊断，JSON 本体也可能跨行。
export function parseToolJson(stdout, array) {
  const start = array ? '[' : '{'
  const end = stdout.lastIndexOf(array ? ']' : '}')
  for (let i = stdout.indexOf(start); i >= 0 && i < end; i = stdout.indexOf(start, i + 1)) {
    try {
      const parsed = JSON.parse(stdout.slice(i, end + 1))
      if (array ? Array.isArray(parsed) : Array.isArray(parsed.issues)) return parsed
    } catch {
      // 继续寻找日志前缀之后的 JSON。
    }
  }
  throw new Error('未找到有效的工具 JSON 报告')
}

function run(cwd, args) {
  const lint = args[0] === 'eslint'
  const result = spawnSync('pnpm', ['exec', ...args], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (result.error) throw result.error
  // ESLint 在发现 error 时仍然产出有效报告，配置或执行失败才中止。
  if (result.status !== 0 && !(lint && result.status === 1)) {
    throw new Error(args[0] + ' 执行失败 ' + result.status + '\n' + result.stderr.slice(-1500))
  }
  return parseToolJson(result.stdout, lint)
}

function relative(cwd, name) {
  return path.relative(cwd, path.resolve(cwd, name)).replaceAll('\\', '/')
}

export function knipStats(cwd, files, report) {
  const counts = { files: 0, dependencies: 0, devDependencies: 0, exports: 0, types: 0, duplicates: 0 }
  const byFile = new Map()
  const unused = new Set()
  for (const file of report.files ?? []) unused.add(relative(cwd, file))
  for (const issue of report.issues) {
    const file = relative(cwd, issue.file)
    if (!files.has(file)) continue
    if (issue.files?.length) unused.add(file)
    for (const kind of Object.keys(counts)) {
      if (kind === 'files') continue
      const count = issue[kind]?.length ?? 0
      counts[kind] += count
      if (count) add(byFile, file, count)
    }
  }
  for (const file of unused) {
    if (!files.has(file)) continue
    counts.files++
    add(byFile, file)
  }
  return { ...counts, topFiles: rank(byFile, 'file', 20) }
}

export function lintStats(cwd, files, results, budget) {
  const byFile = new Map()
  const byRule = new Map()
  let filesScanned = 0
  let errorCount = 0
  let warningCount = 0
  for (const result of results) {
    const file = relative(cwd, result.filePath)
    if (!files.has(file)) continue
    filesScanned++
    errorCount += result.errorCount
    warningCount += result.warningCount
    if (result.warningCount) add(byFile, file, result.warningCount)
    for (const message of result.messages) {
      if (message.severity === 1) add(byRule, message.ruleId ?? '(unknown)')
    }
  }
  if (results.length && !filesScanned) throw new Error('ESLint 输出路径与跟踪清单完全不匹配')
  return {
    filesScanned,
    errorCount,
    warningCount,
    budget,
    headroom: budget === null ? null : budget - warningCount,
    topFiles: rank(byFile, 'file', 20),
    topRules: rank(byRule, 'rule', 20),
  }
}

export function toolReports(root, files, skipTools) {
  const scripts = files.has('package.json')
    ? JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts
    : {}
  const match = scripts?.['lint:ci']?.match(/--max-warnings(?:=|\s+)(\d+)/)
  const budget = match ? Number(match[1]) : null
  if (skipTools) return { knipDeadCode: { skipped: true }, lintWarnings: { skipped: true, budget } }

  // 仅在结果中过滤未跟踪文件仍会污染 Knip 的可达性。在临时目录复原精确输入，只复用已安装的依赖。
  // makeTempDir 已解符号链接并登记退出清理与崩溃回收，确保父子进程共用同一物理根。
  const cwd = makeTempDir('nomi-context-tools-')
  try {
    for (const file of files.keys()) {
      const dest = path.join(cwd, file)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.copyFileSync(path.join(root, file), dest, fs.constants.COPYFILE_FICLONE)
    }
    const modules = path.join(root, 'node_modules')
    if (fs.existsSync(modules)) fs.symlinkSync(modules, path.join(cwd, 'node_modules'), 'junction')
    const knip = run(cwd, ['knip', '--no-exit-code', '--reporter', 'json'])
    const lint = run(cwd, ['eslint', '.', '--format', 'json'])
    return { knipDeadCode: knipStats(cwd, files, knip), lintWarnings: lintStats(cwd, files, lint, budget) }
  } finally {
    cleanupTestTemp(cwd)
  }
}
