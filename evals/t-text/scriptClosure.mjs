import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const MODULE_EXTS = ['.ts', '.tsx', '.mts', '.mjs', '.js', '.cts', '.cjs', '.json']
const CODE_EXTS = new Set(['.ts', '.tsx', '.mts', '.mjs', '.js', '.cts', '.cjs'])
const TS_SOURCE_FALLBACKS = new Map([
  ['.js', ['.ts', '.tsx']],
  ['.mjs', ['.mts']],
  ['.cjs', ['.cts']],
])

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

function isWithinDir(dir, target) {
  const rel = path.relative(dir, target)
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function isImportMetaUrl(node) {
  return (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === 'url' &&
    ts.isMetaProperty(node.expression) &&
    node.expression.keywordToken === ts.SyntaxKind.ImportKeyword
  )
}

function importModuleSpecifier(node, runtimeOnly) {
  if (!ts.isStringLiteralLike(node.moduleSpecifier)) return null
  if (!runtimeOnly) return node.moduleSpecifier.text
  const clause = node.importClause
  if (!clause) return node.moduleSpecifier.text
  if (clause.isTypeOnly) return null
  const named = clause.namedBindings
  if (named && ts.isNamedImports(named)) {
    const hasRuntimeNamed = named.elements.some((el) => !el.isTypeOnly)
    if (!clause.name && !hasRuntimeNamed) return null
  }
  return node.moduleSpecifier.text
}

function exportModuleSpecifier(node, runtimeOnly) {
  if (!node.moduleSpecifier || !ts.isStringLiteralLike(node.moduleSpecifier)) return null
  if (!runtimeOnly) return node.moduleSpecifier.text
  if (node.isTypeOnly) return null
  const clause = node.exportClause
  if (clause && ts.isNamedExports(clause) && !clause.elements.some((el) => !el.isTypeOnly)) return null
  return node.moduleSpecifier.text
}

function extractRelativeSpecifiers(source, filePath, { runtimeOnly, followDynamicAndAssets }) {
  const specifiers = []
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true)
  const pushIfRelative = (text) => {
    if (typeof text === 'string' && (text.startsWith('./') || text.startsWith('../'))) {
      specifiers.push(text)
    }
  }

  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      pushIfRelative(importModuleSpecifier(node, runtimeOnly))
    } else if (ts.isExportDeclaration(node)) {
      pushIfRelative(exportModuleSpecifier(node, runtimeOnly))
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      if (!runtimeOnly || !node.isTypeOnly) {
        const expr = node.moduleReference.expression
        if (ts.isStringLiteralLike(expr)) pushIfRelative(expr.text)
      }
    } else if (followDynamicAndAssets && ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteralLike(node.arguments[0])) {
        pushIfRelative(node.arguments[0].text)
      } else if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'require' &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        pushIfRelative(node.arguments[0].text)
      }
    } else if (followDynamicAndAssets && ts.isNewExpression(node)) {
      if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'URL' &&
        node.arguments?.length === 2 &&
        ts.isStringLiteralLike(node.arguments[0]) &&
        isImportMetaUrl(node.arguments[1])
      ) {
        pushIfRelative(node.arguments[0].text)
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  return specifiers
}

function resolveRelativeTarget({ rootAbs, scopeAbs, fromAbs, fromRepoRel, specifier, onMissing }) {
  const clean = specifier.split(/[?#]/, 1)[0]
  const base = path.resolve(path.dirname(fromAbs), clean)
  const ext = path.extname(clean)
  const candidates = [base]

  if (!ext) {
    for (const candidateExt of MODULE_EXTS) candidates.push(base + candidateExt)
    for (const candidateExt of MODULE_EXTS) candidates.push(path.join(base, 'index' + candidateExt))
  } else {
    const tsFallbacks = TS_SOURCE_FALLBACKS.get(ext)
    if (tsFallbacks) {
      const stem = base.slice(0, -ext.length)
      for (const fallbackExt of tsFallbacks) candidates.push(stem + fallbackExt)
    }
  }

  for (const candidate of candidates) {
    if (!isFile(candidate)) continue
    const real = fs.realpathSync(candidate)
    if (!isWithinDir(scopeAbs, real)) return null
    return {
      abs: real,
      repoRel: path.relative(rootAbs, real).split(path.sep).join('/'),
    }
  }

  if (onMissing === 'throw' && isWithinDir(scopeAbs, base)) {
    throw new Error(`Missing relative import ${specifier} from ${fromRepoRel}`)
  }
  return null
}

/**
 * Compute the transitive closure of local relative dependencies reachable from
 * `entryFiles` within `root` (constrained to `allowedRoot` when non-empty).
 */
export function collectRelativeDeps(root, entryFiles, options = {}) {
  const {
    allowedRoot = 'scripts',
    includeEntry = true,
    runtimeOnly = false,
    followDynamicAndAssets = true,
    onMissing = 'ignore',
  } = options

  const rootAbs = fs.realpathSync(root)
  const cleanScope = allowedRoot ? String(allowedRoot).split(path.sep).join('/').replace(/^\/+|\/+$/g, '') : ''
  const scopeAbs = cleanScope ? fs.realpathSync(path.join(rootAbs, cleanScope)) : rootAbs

  const collected = new Map()
  const entryKeys = new Set()
  const queue = []

  for (const entry of entryFiles) {
    const normalizedEntry = String(entry).split(path.sep).join('/').replace(/^\.\//, '')
    const abs = path.resolve(rootAbs, normalizedEntry)
    if (!isFile(abs)) throw new Error(`Entry file does not exist: ${entry}`)
    const real = fs.realpathSync(abs)
    if (!isWithinDir(scopeAbs, real)) {
      throw new Error(`Entry file must live under ${cleanScope || 'repo root'}: ${entry}`)
    }
    const repoRel = path.relative(rootAbs, real).split(path.sep).join('/')
    entryKeys.add(repoRel)
    if (!collected.has(repoRel)) {
      collected.set(repoRel, real)
      queue.push({ repoRel, abs: real })
    }
  }

  while (queue.length > 0) {
    const current = queue.shift()
    if (!CODE_EXTS.has(path.extname(current.abs))) continue
    const source = fs.readFileSync(current.abs, 'utf8')
    const specifiers = extractRelativeSpecifiers(source, current.abs, { runtimeOnly, followDynamicAndAssets })
    for (const specifier of specifiers) {
      const target = resolveRelativeTarget({
        rootAbs,
        scopeAbs,
        fromAbs: current.abs,
        fromRepoRel: current.repoRel,
        specifier,
        onMissing,
      })
      if (!target || collected.has(target.repoRel)) continue
      collected.set(target.repoRel, target.abs)
      queue.push(target)
    }
  }

  if (!includeEntry) {
    for (const key of entryKeys) collected.delete(key)
  }

  return [...collected.keys()].sort()
}

/**
 * Compute the transitive closure of local `scripts/` modules and relative assets
 * reachable from `entryScripts` (relative to `root`).
 */
export function collectLocalScriptClosure(root, entryScripts) {
  return collectRelativeDeps(root, entryScripts, {
    allowedRoot: 'scripts',
    includeEntry: true,
    runtimeOnly: false,
    followDynamicAndAssets: true,
    onMissing: 'ignore',
  })
}
