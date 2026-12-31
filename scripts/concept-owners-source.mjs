import ts from 'typescript'

const SOURCE_EXTENSION = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
/** 产品代码只有这两处：每种扫描都只看它们。 */
export const PRODUCTION_ROOTS = ['src', 'electron']
/** 依赖、构建产物、临时编译输出。 */
const SKIPPED_DIRECTORY = /(?:^|\/)(?:node_modules|dist|release|\.tmp)(?:\/|$)/
/** 不是「生产或走查代码」的文件：单测、夹具、类型声明。它们里面的写法是替身。 */
const NOT_A_SOURCE_OF_TRUTH = /(?:^|\/)(?:__tests__|fixtures)(?:\/|$)|\.(?:test|spec)\.[^./]+$|\.node-test\.[cm]?js$|\.d\.ts$/

export function normalizePath(value) {
  return String(value ?? '').replaceAll('\\', '/').replace(/^\.\//, '')
}

/** 能当「真相」读的源码文件：扩展名对、不是单测/夹具/类型声明。 */
export function isScannableSource(file) {
  const rel = normalizePath(file)
  return SOURCE_EXTENSION.test(rel) && !NOT_A_SOURCE_OF_TRUTH.test(rel) && !SKIPPED_DIRECTORY.test(rel)
}

export function rootOf(file) {
  const rel = normalizePath(file)
  const slash = rel.indexOf('/')
  return slash === -1 ? '' : rel.slice(0, slash)
}

function scriptKindOf(file) {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX
  return /\.(?:js|mjs|cjs)$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS
}

/** 一个扫描进程最多算这么久（处理器时间，机器忙不误报）。超了当场红并说卡在哪个文件，不等云端作业半小时后被停。 */
export const SCAN_LIMIT_MS = 180_000
const scanning = { file: '', steps: 0 }

function assertScanInTime() {
  const { user, system } = process.cpuUsage()
  if ((user + system) / 1000 > SCAN_LIMIT_MS) throw new Error(`扫描没跑完：算了 ${SCAN_LIMIT_MS / 60_000} 分钟还停在 ${scanning.file}。多半是扫描写法对这个文件越走越多，修扫描，别删被扫的代码。`)
}

export function parseSource(file, text) {
  scanning.file = file
  assertScanInTime()
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindOf(file))
}

const IDENTIFIER_TOKEN = /[A-Za-z_$][A-Za-z0-9_$]*/g

/** 文本里出现过这批符号里的任何一个吗——解析 AST 之前的廉价预筛。 */
export function mentionsAny(text, wanted) {
  for (const match of text.matchAll(IDENTIFIER_TOKEN)) {
    if (wanted.has(match[0])) return true
  }
  return false
}

export function unwrapExpression(expression) {
  // 每 1024 步看一次表：只在换文件时看，单个文件里走不完就没人喊停。
  scanning.steps += 1
  if (scanning.steps % 1024 === 0) assertScanInTime()
  let current = expression
  while (current && (ts.isParenthesizedExpression(current) || ts.isAsExpression(current)
    || ts.isNonNullExpression(current) || ts.isTypeAssertionExpression(current)
    || (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(current)))) {
    current = current.expression
  }
  return current
}

export const EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken])
