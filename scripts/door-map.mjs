#!/usr/bin/env node
// 数门（R21 / R27，2026-09-11）。输入一个状态的 mutator / store 符号或文件，
// 输出它的**全部写入口与读入口**——能直接粘进根因合同 `doors` 字段的数组。
//
// 为什么要它：2026-09-11 连着三簇 bug 同一个根因形状——**不变量只在一扇门上实现，
// 另一个入口绕过去**（画布写入的两条落地路径、付费收据的两个装配点、SkillRecord 的 7 条投影）。
// 每次都被单独修一次，因为修的人被任务书框在一个文件里：他看得见症状那扇门，看不见另外几扇。
// 「同类问题还能从别的入口回来吗」这一问此前**只能靠人去 grep**，而高负载下人不会去数。
// 数门是机器的活：AST 扫一遍，把门摆在桌面上，再决定修在哪一层。
//
// 判据刻意**宁可多数一扇，不肯漏数一扇**（同 check-gates-chain 的取向）：
// 多数出来的门看得见、人扫一眼就能划掉；漏数的门看不见，而它正是下一份合同的来源。
//
// 用法：
//   node scripts/door-map.mjs applyCanvasToolCall
//   node scripts/door-map.mjs electron/productionRun/productionRunApprovalReceipt.ts
//   node scripts/door-map.mjs readSkillRecords discoverSkillRecords
//   node scripts/door-map.mjs --write=setFoo --read=getFoo
//   node scripts/door-map.mjs applyCanvasToolCall --roots=src --include-tests
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_ROOTS = ['src', 'electron']
const SOURCE_EXTENSION = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
const SKIP_PATH = /(?:^|\/)(?:node_modules|dist|release|\.tmp)(?:\/|$)/
const TEST_PATH = /\.(?:test|spec)\.[^.]+$|\.node-test\.[cm]?js$|(?:^|\/)(?:tests?|__tests__)(?:\/|$)/

/**
 * 默认分类：调用**读取型**符号算读入口，调用其它符号算写入口，非调用引用（类型引用、
 * 当值传递）一律算读入口。名字不足以判断时用 `--write=` / `--read=` 显式钉死——
 * 启发式是为了少打字，不是为了替人判断。
 */
const READER_NAME = /^(?:read|get|list|find|discover|peek|select|query|load|snapshot|collect|resolve)[A-Z0-9_]/

function usage(message) {
  if (message) console.error(`✖ ${message}\n`)
  console.error(`数门（door map）——列出一个状态的全部写入口与读入口

用法：
  node scripts/door-map.mjs <符号或文件> [更多符号或文件...] [选项]

选项：
  --write=a,b        把这些符号的调用点一律记为写入口
  --read=a,b         把这些符号的调用点一律记为读入口
  --roots=src,electron   扫描根目录（默认 src,electron）
  --include-tests    把测试文件也算成门（默认不算：测试不是生产入口）

输出：stdout 是能直接粘进 docs/fixes/*.root-cause.json 的 doors 数组；stderr 是人看的摘要。`)
  process.exit(message ? 1 : 0)
}

function parseArgs(argv) {
  const targets = []
  const forced = new Map()
  let roots = DEFAULT_ROOTS
  let includeTests = false
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') usage()
    else if (arg === '--include-tests') includeTests = true
    else if (arg.startsWith('--roots=')) roots = arg.slice(8).split(',').map((s) => s.trim()).filter(Boolean)
    else if (arg.startsWith('--write=') || arg.startsWith('--read=')) {
      const kind = arg.startsWith('--write=') ? 'write' : 'read'
      for (const name of arg.slice(arg.indexOf('=') + 1).split(',').map((s) => s.trim()).filter(Boolean)) {
        forced.set(name, kind)
        targets.push(name)
      }
    } else if (arg.startsWith('-')) usage(`不认识的选项：${arg}`)
    else targets.push(arg)
  }
  if (targets.length === 0) usage('至少要给一个符号名或文件路径')
  return { targets, forced, roots, includeTests }
}

function scriptKindOf(file) {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX
  // 门岗脚本、hook 与构建脚本住在 .mjs/.cjs 里，它们一样是状态的入口（只是默认 roots 不扫 scripts/）。
  return /\.(?:js|mjs|cjs)$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS
}

function parse(file, text) {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindOf(file))
}

function collectSourceFiles(roots, includeTests) {
  const files = []
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name)
      const rel = path.relative(repoRoot, full).split(path.sep).join('/')
      if (SKIP_PATH.test(rel)) continue
      if (entry.isDirectory()) walk(full)
      else if (SOURCE_EXTENSION.test(entry.name) && (includeTests || !TEST_PATH.test(rel))) files.push(rel)
    }
  }
  for (const root of roots) walk(path.resolve(repoRoot, root))
  return files
}

/** 一个文件导出的全部符号名——把「给我这个文件的门」翻译成「给我它导出的这些符号的门」。 */
export function exportedSymbolsOf(relFile, text = fs.readFileSync(path.resolve(repoRoot, relFile), 'utf8')) {
  const source = parse(relFile, text)
  const names = new Set()
  const isExported = (node) => (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export) !== 0
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      if (!isExported(statement.declarationList.declarations[0] ?? statement)) continue
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.add(declaration.name.text)
      }
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement)
        || ts.isTypeAliasDeclaration(statement) || ts.isEnumDeclaration(statement))
      && statement.name && isExported(statement)
    ) {
      names.add(statement.name.text)
    } else if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) names.add(element.name.text)
    }
  }
  return [...names]
}

/** 这个 identifier 是「声明它自己」还是「用它」。声明、import/export 绑定、对象字面量的键都不算门。 */
function isBindingOccurrence(node) {
  const parent = node.parent
  if (!parent) return false
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent)
    || ts.isNamespaceImport(parent) || ts.isImportEqualsDeclaration(parent)) return true
  if (parent.name !== node) return false
  return ts.isFunctionDeclaration(parent) || ts.isClassDeclaration(parent) || ts.isVariableDeclaration(parent)
    || ts.isInterfaceDeclaration(parent) || ts.isTypeAliasDeclaration(parent) || ts.isEnumDeclaration(parent)
    || ts.isEnumMember(parent) || ts.isMethodDeclaration(parent) || ts.isMethodSignature(parent)
    || ts.isPropertyDeclaration(parent) || ts.isPropertySignature(parent) || ts.isPropertyAssignment(parent)
    || ts.isParameter(parent) || ts.isBindingElement(parent) || ts.isModuleDeclaration(parent)
}

/** 这个 identifier 是不是被调用（含 `ns.symbol(...)` 这种命名空间调用）。 */
function isCallTarget(node) {
  const parent = node.parent
  if (!parent) return false
  if (ts.isCallExpression(parent) && parent.expression === node) return true
  return ts.isPropertyAccessExpression(parent) && parent.name === node
    && !!parent.parent && ts.isCallExpression(parent.parent) && parent.parent.expression === parent
}

function classify(symbol, called, forced) {
  const override = forced.get(symbol)
  if (override) return override
  if (!called) return 'read'
  return READER_NAME.test(symbol) ? 'read' : 'write'
}

/**
 * 每一处出现（带行号）——**只给人看**。行号会随无关的排版改动漂移，所以它不进合同：
 * 2026-09-11 到 09-18 之间，钉着行号的门表长出一整族「门表的行号跟上 xxx」提交
 * （批次 3 一次集成修了 16 处），而它们一次都没有发现过真正的门增删。
 */
export function mapDoorOccurrences({ files, readFile, targetSymbols, forced = new Map(), includeKeys = false }) {
  const wanted = new Set(targetSymbols)
  const occurrences = []
  for (const file of files) {
    const text = readFile(file)
    if (![...wanted].some((symbol) => text.includes(symbol))) continue
    const source = parse(file, text)
    const visit = (node) => {
      // includeKeys：`{ burnLabels: true }` 这种对象键也算一处（默认不算，门表口径不变）。
      const key = includeKeys && node.parent && ts.isPropertyAssignment(node.parent) && node.parent.name === node
      if (ts.isIdentifier(node) && wanted.has(node.text) && (key || !isBindingOccurrence(node))) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
        occurrences.push({ kind: classify(node.text, isCallTarget(node), forced), path: file, line, symbol: node.text })
      }
      ts.forEachChild(node, visit)
    }
    ts.forEachChild(source, visit)
  }
  const seen = new Set()
  return occurrences
    .filter((door) => {
      const key = `${door.kind}|${door.path}|${door.line}|${door.symbol}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path) || a.line - b.line || a.symbol.localeCompare(b.symbol))
}

/**
 * 门表本体（进合同的那份）。**一扇门 = 一个文件里的一个符号**，同一个文件里调它三次仍是一扇门：
 * 门问的是「这份状态还能从哪里被碰到」，那是模块级的事实；哪一行碰的是排版。
 * 所以本函数按 `{kind, path, symbol}` 去重，输出里没有 `line`。
 */
export function dedupeDoors(occurrences) {
  const seen = new Set()
  const doors = []
  for (const { kind, path: file, symbol } of occurrences) {
    const key = `${kind}|${file}|${symbol}`
    if (seen.has(key)) continue
    seen.add(key)
    doors.push({ kind, path: file, symbol })
  }
  return doors
}

export function mapDoors(options) {
  return dedupeDoors(mapDoorOccurrences(options))
}

/** 给合同检查用：按文件或符号数门，返回门表（不带行号）。合同缺 doors 时由检查自己调它补全（R21.3）。 */
export function doorsForTargets(targets, { roots = DEFAULT_ROOTS, includeTests = false } = {}) {
  const targetSymbols = new Set()
  for (const target of targets) {
    if (SOURCE_EXTENSION.test(target) && fs.existsSync(path.resolve(repoRoot, target))) {
      for (const name of exportedSymbolsOf(target)) targetSymbols.add(name)
    } else if (!target.includes('/')) {
      targetSymbols.add(target)
    }
  }
  if (targetSymbols.size === 0) return []
  return mapDoors({
    files: collectSourceFiles(roots, includeTests),
    readFile: (file) => fs.readFileSync(path.resolve(repoRoot, file), 'utf8'),
    targetSymbols,
    forced: new Map(),
  })
}

/** 生产代码（src、electron，不含测试）的文件与读法；一趟要数好几个名字，读过的不再读第二遍。 */
export function productionSources(roots = DEFAULT_ROOTS) {
  const texts = new Map()
  const readFile = (file) => texts.get(file) ?? texts.set(file, fs.readFileSync(path.resolve(repoRoot, file), 'utf8')).get(file)
  return { files: collectSourceFiles(roots, false), readFile }
}

function main() {
  const { targets, forced, roots, includeTests } = parseArgs(process.argv.slice(2))
  const targetSymbols = new Set()
  for (const target of targets) {
    if (SOURCE_EXTENSION.test(target) && fs.existsSync(path.resolve(repoRoot, target))) {
      const exported = exportedSymbolsOf(target)
      if (exported.length === 0) usage(`${target} 没有导出任何符号，数不出门`)
      for (const name of exported) targetSymbols.add(name)
    } else if (target.includes('/')) {
      usage(`文件不存在：${target}（符号名请直接写名字，不要带斜杠）`)
    } else {
      targetSymbols.add(target)
    }
  }

  const files = collectSourceFiles(roots, includeTests)
  const scan = {
    files,
    readFile: (file) => fs.readFileSync(path.resolve(repoRoot, file), 'utf8'),
    targetSymbols,
    forced,
  }
  // 一次 AST 扫描两份输出：门表（进合同）与出现处（给人看）。
  const occurrences = mapDoorOccurrences(scan)
  const doors = dedupeDoors(occurrences)

  const writes = doors.filter((door) => door.kind === 'write')
  const reads = doors.filter((door) => door.kind === 'read')
  console.error(`数门：${[...targetSymbols].sort().join(', ')}`)
  console.error(`  扫了 ${files.length} 个文件（roots=${roots.join(',')}${includeTests ? '，含测试' : '，不含测试'}）`)
  console.error(`  写入口 ${writes.length} 扇 · 读入口 ${reads.length} 扇 · 共 ${doors.length} 扇`
    + `（${occurrences.length} 处出现——同一个文件里调多次仍算一扇门）`)
  // 行号只在这里出现（给人跳过去看），不进 stdout 那份门表——见 mapDoors 抬头。
  for (const door of occurrences) console.error(`  [${door.kind}] ${door.path}:${door.line} ${door.symbol}`)
  console.error(`\n把下面这段粘进 docs/fixes/<日期>-<题目>.root-cause.json 的 "doors"；`)
  console.error(`门 ≥2 扇而本次没合并它们，必须在 "door_reduction.why_not" 里写清为什么。`)
  console.log(JSON.stringify(doors, null, 2))
}

// 手拼 `file://${argv[1]}` 在 Windows 上永远不等（盘符与反斜杠），脚本会静默零输出——用 pathToFileURL 比。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
