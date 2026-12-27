#!/usr/bin/env node
// 文件体积门岗（无共享基线版，2026-12-13）：按仓库 Prettier 配置归一化后统计代码行，防止压行或删注释逃过模块化边界。
// 黄牌、红牌的线见规则 R9「巨壳文件」。
// 基线不再存进共享 JSON（消除并行 PR 撞表），而是确定性基于 `git merge-base HEAD origin/main`
// （主干提交退回 `HEAD~1`；`--find-renames` 识别重命名）从源码现算：
//   · 新增或基线 <= 800 行的文件不得超过 800 行；
//   · 基线已 > 800 行的存量超线文件只减不增（增 1 行即红，缩减合并后自动锁紧，降到 <= 800 自动退表）。

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { loadTypeScript } from './lib/moduleReferences.mjs'
import * as prettier from 'prettier'

import { gitNameStatus, gitPaths } from './lib/gitPaths.mjs'

const ts = loadTypeScript()

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const MAX_LINES = 800
export const WARNING_LINES = 650
/** 受检目录的唯一真源：保留 src / electron / scripts，只扩不缩。 */
export const SCAN_DIRS = Object.freeze(['src', 'electron', 'scripts'])

const SOURCE_RE = /\.(?:[jt]sx?|[mc][jt]s)$/
const TEST_RE = /\.(?:test|node-test)\.(?:[jt]sx?|[mc][jt]s)$/
const JSX_RE = /\.[jt]sx$/
const JS_RE = /\.(?:jsx?|[mc]js)$/

const inDirs = (file, dirs) => dirs.some((dir) => file === dir || file.startsWith(`${dir}/`))

export function isScannedSourceFile(file) {
  return (
    inDirs(file, SCAN_DIRS) &&
    SOURCE_RE.test(file) &&
    !TEST_RE.test(file) &&
    !/\.d\.(?:ts|[mc]ts)$/.test(file) &&
    !/\.generated\.[^/]+$/.test(file) &&
    !/^src\/i18n\/(locales\/.*|resources)\.ts$/.test(file)
  )
}

function requestedPaths(env = process.env) {
  const raw = env.NOMI_FILESIZE_PATHS
  if (!raw) return null
  try {
    const values = JSON.parse(raw)
    if (!Array.isArray(values)) throw new Error('must be an array')
    return new Set(values.map((value) => String(value).replaceAll('\\', '/')))
  } catch (error) {
    throw new Error(`NOMI_FILESIZE_PATHS 不是 JSON 路径数组：${error.message}`, { cause: error })
  }
}

function gitText(args, root) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch {
    return null
  }
}

function gitRevParse(ref, root) {
  const out = gitText(['rev-parse', '--verify', `${ref}^{commit}`], root)
  return out ? out.trim() : null
}

function gitShow(ref, relativePath, root) {
  return gitText(['show', `${ref}:${relativePath}`], root)
}

function hasWorkingTreeChanges(root) {
  try {
    execFileSync('git', ['diff', '--quiet', 'HEAD'], { cwd: root, stdio: 'ignore' })
  } catch {
    return true
  }
  return gitPaths(['ls-files', '--others', '--exclude-standard', '--', ...SCAN_DIRS], { cwd: root }).length > 0
}

/**
 * 确定性计算基准提交：
 *   1. 若显式传入 `NOMI_FILESIZE_BASE_REF` 且有效，直接用它；
 *   2. 否则取 `git merge-base HEAD <originRef>`（默认 `origin/main`）；
 *   3. 当 `merge-base === HEAD`（例如直接推 `main` 或刚合并后的干净主干）：
 *      - 工作树有未提交改动 → 与 `HEAD` 比对；
 *      - 工作树干净 → 回退 `HEAD~1` 并对比 `HEAD~1..HEAD`；
 *   4. 若无 `origin/main`（本地孤立仓库 / 夹具）：工作树脏则比对 `HEAD`，否则回退 `HEAD~1`；
 *      单提交仓库无 `HEAD~1` 时返回 `baseRef: null`（所有受检文件均执行 `<= 800` 硬红线）。
 */
export function resolveBaseRef(root = DEFAULT_ROOT, env = process.env) {
  const explicit = env.NOMI_FILESIZE_BASE_REF?.trim()
  if (explicit) {
    const verified = gitRevParse(explicit, root)
    if (!verified) throw new Error(`NOMI_FILESIZE_BASE_REF 无效提交：${explicit}`)
    return { baseRef: verified, diffAgainstHead: false, mode: 'explicit-base' }
  }
  const headSha = gitRevParse('HEAD', root)
  if (!headSha) return { baseRef: null, diffAgainstHead: false, mode: 'no-head' }
  const dirty = hasWorkingTreeChanges(root)
  const originRef = env.NOMI_FILESIZE_ORIGIN_REF ?? 'origin/main'
  const mergeBase = gitText(['merge-base', 'HEAD', originRef], root)?.trim() || null
  if (mergeBase && mergeBase !== headSha) {
    return { baseRef: mergeBase, diffAgainstHead: false, mode: 'merge-base' }
  }
  if (dirty) return { baseRef: headSha, diffAgainstHead: false, mode: 'head-dirty' }
  const parentSha = gitRevParse('HEAD~1', root)
  if (parentSha) return { baseRef: parentSha, diffAgainstHead: true, mode: 'head-parent' }
  return { baseRef: null, diffAgainstHead: false, mode: 'no-base' }
}

function listAllTrackedSources(root) {
  return gitPaths(['ls-files', '--', ...SCAN_DIRS], { cwd: root })
    .filter(isScannedSourceFile)
    .filter((file) => fs.existsSync(path.join(root, file)))
}

function listChangedCandidates(root, baseInfo, selected) {
  const diffArgs = baseInfo.diffAgainstHead
    ? ['diff', '--find-renames', '--name-status', baseInfo.baseRef, 'HEAD']
    : ['diff', '--find-renames', '--name-status', baseInfo.baseRef]
  const diffEntries = gitNameStatus(diffArgs, { cwd: root })
  const byPath = new Map()
  for (const entry of diffEntries) {
    byPath.set(entry.path, entry)
  }
  if (!baseInfo.diffAgainstHead) {
    const untracked = gitPaths(['ls-files', '--others', '--exclude-standard', '--', ...SCAN_DIRS], { cwd: root })
    for (const file of untracked) {
      if (!byPath.has(file)) byPath.set(file, { status: 'A', path: file })
    }
  }

  const candidatePaths = selected === null ? [...byPath.keys()] : [...selected]
  const candidates = []
  for (const file of candidatePaths) {
    if (!isScannedSourceFile(file)) continue
    if (!fs.existsSync(path.join(root, file))) continue
    const entry = byPath.get(file)
    if (entry?.status === 'D') continue
    const basePath = entry
      ? entry.status.startsWith('R')
        ? entry.oldPath ?? null
        : entry.status === 'A' || entry.status.startsWith('C')
          ? null
          : file
      : file
    candidates.push({ file, basePath, status: entry?.status ?? 'M' })
  }
  return candidates.sort((left, right) => (left.file < right.file ? -1 : left.file > right.file ? 1 : 0))
}

function lineStarts(text) {
  const starts = [0]
  for (let index = 0; index < text.length; index += 1) if (text[index] === '\n') starts.push(index + 1)
  return starts
}

function lineAt(starts, position) {
  let low = 0
  let high = starts.length
  while (low + 1 < high) {
    const middle = (low + high) >> 1
    if (starts[middle] <= position) low = middle
    else high = middle
  }
  return low + 1
}

function formattedCodeLines(text, languageVariant) {
  const starts = lineStarts(text)
  const ends = [...starts.slice(1).map((position) => position - 1), text.length]
  const comments = []
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, languageVariant, text)
  let token
  while ((token = scanner.scan()) !== ts.SyntaxKind.EndOfFileToken) {
    if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) {
      comments.push([scanner.getTokenPos(), scanner.getTextPos()])
    }
  }
  const coveredByComment = (position) => comments.some(([start, end]) => position >= start && position < end)
  const codeLines = new Set()
  for (let index = 0; index < starts.length; index += 1) {
    const start = starts[index]
    const end = ends[index]
    let firstNonWhitespace = start
    while (firstNonWhitespace < end && /\s/.test(text[firstNonWhitespace])) firstNonWhitespace += 1
    if (firstNonWhitespace >= end) continue
    let hasCode = false
    for (let position = firstNonWhitespace; position < end; position += 1) {
      if (!/\s/.test(text[position]) && !coveredByComment(position)) {
        hasCode = true
        break
      }
    }
    if (hasCode) codeLines.add(index + 1)
  }
  return { codeLines, starts }
}

function declarationName(node) {
  if (ts.isVariableStatement(node)) return node.declarationList.declarations.map((item) => item.name.getText()).join(', ')
  if (node.name) return node.name.getText()
  return `<${ts.SyntaxKind[node.kind]}>`
}

// 桌面词典与 src/i18n/locales 一样是纯数据，但与取词函数同文件。
// 只扣除两张表内的静态文案，函数、计算属性和其它代码仍受原上限约束。
function excludeDesktopCopy(node, codeLines, starts) {
  if (!ts.isVariableStatement(node)) return
  const dict = node.declarationList.declarations.find(d => d.name.getText() === 'desktopTranslations')?.initializer
  if (!dict || !ts.isAsExpression(dict) || !ts.isObjectLiteralExpression(dict.expression)) return
  for (const locale of dict.expression.properties) {
    if (!ts.isPropertyAssignment(locale) || !ts.isObjectLiteralExpression(locale.initializer)) continue
    if (!['zh-CN', 'en'].includes(locale.name.text)) continue
    for (const entry of locale.initializer.properties) {
      if (!ts.isPropertyAssignment(entry) || !ts.isStringLiteral(entry.name) || !ts.isStringLiteral(entry.initializer)) continue
      for (let i = lineAt(starts, entry.getStart()); i <= lineAt(starts, entry.end); i++) codeLines.delete(i)
    }
  }
}

function topDeclarations(formatted, relativePath, codeLines, starts) {
  const jsx = JSX_RE.test(relativePath)
  const js = JS_RE.test(relativePath)
  const scriptKind = js ? (jsx ? ts.ScriptKind.JSX : ts.ScriptKind.JS) : jsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(relativePath, formatted, ts.ScriptTarget.Latest, true, scriptKind)
  if (sourceFile.parseDiagnostics.length > 0) {
    const message = ts.flattenDiagnosticMessageText(sourceFile.parseDiagnostics[0].messageText, ' ')
    throw new Error(`TypeScript AST 解析失败：${message}`)
  }
  const declarations = []
  for (const node of sourceFile.statements) {
    if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) || ts.isExportDeclaration(node)) continue
    if (relativePath === 'electron/desktopStrings.ts') excludeDesktopCopy(node, codeLines, starts)
    const start = lineAt(starts, node.getStart(sourceFile))
    const end = lineAt(starts, node.end)
    const lines = [...codeLines].filter((line) => line >= start && line <= end).length
    declarations.push({ name: declarationName(node), lines })
  }
  return declarations.sort((left, right) => right.lines - left.lines).slice(0, 3)
}

export async function analyzeSource(relativePath, source, { root = DEFAULT_ROOT, force = false } = {}) {
  const absolutePath = path.join(root, relativePath)
  const nonWhitespaceCharacters = source.replace(/\s/g, '').length
  // A formatted code line must contain at least one non-whitespace character,
  // so files below WARNING_LINES + 1 non-whitespace characters cannot reach WARNING_LINES.
  if (!force && nonWhitespaceCharacters < WARNING_LINES + 1) {
    return { relativePath, formattedLines: nonWhitespaceCharacters, declarations: [], skipped: true }
  }
  const options = (await prettier.resolveConfig(absolutePath)) ?? {}
  let formatted
  try {
    formatted = await prettier.format(source, { ...options, filepath: absolutePath })
  } catch (error) {
    throw new Error(`Prettier 格式化失败：${error.message}`, { cause: error })
  }
  const languageVariant = JSX_RE.test(relativePath) ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard
  const { codeLines, starts } = formattedCodeLines(formatted, languageVariant)
  const declarations = topDeclarations(formatted, relativePath, codeLines, starts)
  return { relativePath, formattedLines: codeLines.size, declarations, skipped: false }
}

function evaluateCandidate({ file, basePath, head, baseLines }) {
  const largest = head.declarations[0]?.name ?? '最大顶层声明'
  const currentLines = head.formattedLines
  if (currentLines <= MAX_LINES) {
    const warning =
      currentLines >= WARNING_LINES
        ? `⚠ ${file}: ${currentLines} 行达到黄牌（最大顶层声明 ${head.declarations.map((item) => `${item.name} ${item.lines} 行`).join('、') || '未识别'}；按职责拆分）`
        : null
    return { error: null, warning, note: null }
  }
  if (baseLines === null) {
    return {
      error: `✗ ${file}: ${currentLines} 行 > 上限 ${MAX_LINES}（新文件巨壳；最大顶层声明 ${largest}，请按职责拆分）`,
      warning: null,
      note: null,
    }
  }
  if (baseLines <= MAX_LINES) {
    return {
      error: `✗ ${file}: ${currentLines} 行 > 上限 ${MAX_LINES}（基准 ${basePath ?? file} 为 ${baseLines} 行；最大顶层声明 ${largest}，请按职责拆分）`,
      warning: null,
      note: null,
    }
  }
  if (currentLines > baseLines) {
    const delta = currentLines - baseLines
    return {
      error: `✗ ${file}: ${currentLines} 行 > 基准上限 ${baseLines} 行（+${delta} 行；最大顶层声明 ${largest}；存量超线文件只减不增）`,
      warning: null,
      note: null,
    }
  }
  if (currentLines < baseLines) {
    return {
      error: null,
      warning: null,
      note: `↓ ${file}: ${baseLines} → ${currentLines} 行（已瘦身 -${baseLines - currentLines} 行，合并后自动锁紧）`,
    }
  }
  return { error: null, warning: null, note: null }
}

async function runFullAudit(root) {
  const files = listAllTrackedSources(root)
  const oversized = []
  let yellowCount = 0
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    const result = await analyzeSource(file, source, { root })
    if (result.skipped) continue
    if (result.formattedLines > MAX_LINES) {
      oversized.push({ file, lines: result.formattedLines, declarations: result.declarations })
    } else if (result.formattedLines >= WARNING_LINES) {
      yellowCount += 1
    }
  }
  oversized.sort((left, right) => right.lines - left.lines)
  console.log(`全仓体积审计（SCAN_DIRS=${SCAN_DIRS.join(',')}；红线 ${MAX_LINES}，黄牌 ${WARNING_LINES}）：超红线 ${oversized.length} 个，黄牌 ${yellowCount} 个。`)
  for (const item of oversized) {
    const top = item.declarations.map((decl) => `${decl.name} ${decl.lines} 行`).join('、') || '未识别'
    console.log(`  · ${item.file}: ${item.lines} 行（${top}）`)
  }
}

export async function checkFileSizes({ root = DEFAULT_ROOT, env = process.env, argv = process.argv.slice(2) } = {}) {
  if (argv.includes('--full-audit')) {
    await runFullAudit(root)
    return { ok: true, errors: [], warnings: [], notes: [] }
  }
  const selected = requestedPaths(env)
  const baseInfo = resolveBaseRef(root, env)
  const errors = []
  const warnings = []
  const notes = []

  let candidates
  if (baseInfo.baseRef === null) {
    warnings.push('⚠ 未找到 merge-base 或 HEAD~1 基准提交，对受检源码执行硬红线 <= 800 校验（本地单提交夹具或浅克隆）')
    const allFiles = listAllTrackedSources(root)
    const files = selected === null ? allFiles : allFiles.filter((file) => selected.has(file))
    candidates = files.map((file) => ({ file, basePath: null, status: 'A' }))
  } else {
    candidates = listChangedCandidates(root, baseInfo, selected)
  }

  for (const candidate of candidates) {
    const source = fs.readFileSync(path.join(root, candidate.file), 'utf8')
    const head = await analyzeSource(candidate.file, source, { root })
    if (head.skipped) continue
    let baseLines = null
    if (head.formattedLines > MAX_LINES && baseInfo.baseRef && candidate.basePath) {
      const baseSource = gitShow(baseInfo.baseRef, candidate.basePath, root)
      if (baseSource !== null) {
        const baseAnalyzed = await analyzeSource(candidate.basePath, baseSource, { root, force: true })
        baseLines = baseAnalyzed.formattedLines
      }
    }
    const verdict = evaluateCandidate({ file: candidate.file, basePath: candidate.basePath, head, baseLines })
    if (verdict.error) errors.push(verdict.error)
    if (verdict.warning) warnings.push(verdict.warning)
    if (verdict.note) notes.push(verdict.note)
  }

  for (const warning of warnings) console.warn(warning)
  for (const note of notes) console.log(note)
  if (errors.length > 0) {
    console.error(`\n文件体积门岗未通过（格式化代码行；650 黄牌，800 红牌，基于 ${baseInfo.mode} 源码现算棘轮只减不增）：\n${errors.join('\n')}\n`)
    return { ok: false, errors, warnings, notes }
  }
  console.log(
    `✓ 文件体积门岗通过：格式化代码行；黄牌 ${WARNING_LINES}，红牌 ${MAX_LINES}；受检目录 ${SCAN_DIRS.join('/')}；基于 ${baseInfo.mode}${baseInfo.baseRef ? ` (${baseInfo.baseRef.slice(0, 9)})` : ''} 检查 ${candidates.length} 个变更源码文件（无共享基线 JSON）。`,
  )
  return { ok: true, errors, warnings, notes }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  checkFileSizes()
    .then((result) => {
      if (!result.ok) process.exitCode = 1
    })
    .catch((error) => {
      console.error(`文件体积门岗无法运行：${error.message}`)
      process.exitCode = 1
    })
}
