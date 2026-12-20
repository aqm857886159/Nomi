// Parse each source once outside PreToolUse. A spelling alone never connects two modules.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { isWatchedSource } from './fix-churn.mjs'

function summarize(ts, file, text) {
  const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
  const identifiers = new Set()
  const declared = new Set()
  const exports = new Set()
  const imports = []
  const visit = node => {
    if (ts.isIdentifier(node)) identifiers.add(node.text)
    if (node.name && ts.isIdentifier(node.name) && (ts.isVariableDeclaration(node)
      || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isMethodDeclaration(node)
      || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node))) {
      declared.add(node.name.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  for (const node of ast.statements) {
    if (ts.isImportDeclaration(node)) {
      const { name, namedBindings } = node.importClause ?? {}
      const names = name ? ['default'] : []
      if (namedBindings) {
        if (ts.isNamespaceImport(namedBindings)) names.push('*')
        else for (const entry of namedBindings.elements) names.push((entry.propertyName ?? entry.name).text)
      }
      if (names.length) imports.push([node.moduleSpecifier.text, names])
    } else if (ts.isExportDeclaration(node)) {
      const entries = node.exportClause?.elements ?? []
      for (const item of entries) exports.add(item.name.text)
      if (node.moduleSpecifier) imports.push([node.moduleSpecifier.text,
        entries.length ? entries.map(item => (item.propertyName ?? item.name).text) : ['*']])
    } else if (ts.isExportAssignment(node)) exports.add('default')
    else if (node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
      if (node.modifiers.some(m => m.kind === ts.SyntaxKind.DefaultKeyword)) exports.add('default')
      else if (node.name) exports.add(node.name.text)
      else for (const decl of node.declarationList?.declarations ?? []) exports.add(decl.name.text)
    }
  }
  return { identifiers, exports, imports, declared }
}

export function sourceStamps(root) {
  const stamps = {}
  function walk(dir) {
    if (!fs.existsSync(path.join(root, dir))) return
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (['node_modules', 'dist', 'tests', '__tests__', '.tmp'].includes(entry.name)) continue
      const file = dir + '/' + entry.name
      if (entry.isDirectory()) { walk(file); continue }
      if (!entry.isFile() || !isWatchedSource(file)) continue
      const absolute = path.join(root, file)
      const { mtimeMs, size, ino } = fs.statSync(absolute)
      const stamp = [mtimeMs, size, ino].join('/')
      stamps[file] = stamp
    }
  }
  walk('src')
  walk('electron')
  return stamps
}

const stem = file => file.replace(/\.[cm]?[jt]sx?$/, '')
export function scanSymbols(root, concepts, targets, memo = new Map()) {
  const ts = createRequire(import.meta.url)('typescript')
  const modules = new Map()
  const byName = new Map()
  const forbidden = new Map()
  const readers = {}
  const neighbours = {}
  const declarations = {}
  for (const concept of concepts) {
    for (const item of concept.forbidden_derivations) {
      const symbol = item.symbol ?? item
      if (typeof symbol !== 'string') continue
      if (!forbidden.has(symbol)) forbidden.set(symbol, [])
      forbidden.get(symbol).push(concept)
    }
  }

  const stamps = sourceStamps(root)
  for (const [file, stamp] of Object.entries(stamps)) {
    const absolute = path.join(root, file)
    if (memo.get(absolute)?.stamp !== stamp) {
      memo.set(absolute, { stamp, summary: summarize(ts, file, fs.readFileSync(absolute, 'utf8')) })
    }
    const info = memo.get(absolute).summary
    declarations[file] = [...info.declared].filter(symbol => targets.has(symbol))
    modules.set(file, info)
    byName.set(stem(file), file)
    for (const [symbol, owners] of forbidden) {
      if (info.identifiers.has(symbol)) for (const owner of owners) owner.derived.push(file)
    }
  }
  for (const [file, info] of modules) {
    const dir = path.posix.dirname(file)
    for (const [spec, names] of info.imports) {
      if (!spec?.startsWith('.')) continue
      const key = stem(path.posix.join(dir, spec))
      const target = byName.get(key) ?? byName.get(key + '/index')
      if (!target || target === file) continue
      const symbols = modules.get(target).exports
      const verified = names.filter(name => name === '*' ? symbols.size : symbols.has(name))
      if (!verified.length) continue
      ;(readers[target] ??= []).push({ path: file, symbols: verified })
      if (path.posix.dirname(target) === dir) {
        ;(neighbours[file] ??= []).push(target)
        ;(neighbours[target] ??= []).push(file)
      }
    }
  }
  return { readers, neighbours, declarations, stamps }
}
