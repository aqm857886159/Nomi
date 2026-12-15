import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const MODULE_EXTS = ['.mjs', '.js', '.mts', '.ts', '.cjs', '.cts', '.json']
const CODE_EXTS = new Set(['.mjs', '.js', '.mts', '.ts', '.cjs', '.cts'])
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

function isImportMetaUrl(node) {
  return (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === 'url' &&
    ts.isMetaProperty(node.expression) &&
    node.expression.keywordToken === ts.SyntaxKind.ImportKeyword
  )
}

function extractRelativeSpecifiers(source, filePath) {
  const specifiers = []
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true)
  const addRelative = (literal) => {
    if (!literal || !ts.isStringLiteralLike(literal)) return
    const text = literal.text
    if (text.startsWith('./') || text.startsWith('../')) specifiers.push(text)
  }

  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      addRelative(node.moduleSpecifier)
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      addRelative(node.moduleReference.expression)
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        addRelative(node.arguments[0])
      } else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
        addRelative(node.arguments[0])
      }
    } else if (ts.isNewExpression(node)) {
      if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'URL' &&
        node.arguments?.length === 2 &&
        isImportMetaUrl(node.arguments[1])
      ) {
        addRelative(node.arguments[0])
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  return specifiers
}

function resolveRelativeInScripts(scriptsRoot, fromAbs, specifier) {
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
    const relFromScripts = path.relative(scriptsRoot, real)
    if (!relFromScripts || relFromScripts.startsWith('..') || path.isAbsolute(relFromScripts)) return null
    return {
      abs: real,
      repoRel: 'scripts/' + relFromScripts.split(path.sep).join('/'),
    }
  }
  return null
}

/**
 * Compute the transitive closure of local `scripts/` modules and relative assets
 * reachable from `entryScripts` (relative to `root`).
 */
export function collectLocalScriptClosure(root, entryScripts) {
  const resolvedRoot = fs.realpathSync(root)
  const scriptsRoot = fs.realpathSync(path.join(resolvedRoot, 'scripts'))
  const collected = new Map()
  const queue = []

  for (const entry of entryScripts) {
    const normalizedEntry = String(entry).split(path.sep).join('/').replace(/^\.\//, '')
    const abs = path.resolve(resolvedRoot, normalizedEntry)
    if (!isFile(abs)) throw new Error(`Entry script does not exist: ${entry}`)
    const real = fs.realpathSync(abs)
    const relFromScripts = path.relative(scriptsRoot, real)
    if (!relFromScripts || relFromScripts.startsWith('..') || path.isAbsolute(relFromScripts)) {
      throw new Error(`Entry script must live under scripts/: ${entry}`)
    }
    const repoRel = 'scripts/' + relFromScripts.split(path.sep).join('/')
    if (!collected.has(repoRel)) {
      collected.set(repoRel, real)
      queue.push({ repoRel, abs: real })
    }
  }

  while (queue.length > 0) {
    const current = queue.shift()
    if (!CODE_EXTS.has(path.extname(current.abs))) continue
    const source = fs.readFileSync(current.abs, 'utf8')
    for (const specifier of extractRelativeSpecifiers(source, current.abs)) {
      const target = resolveRelativeInScripts(scriptsRoot, current.abs, specifier)
      if (!target || collected.has(target.repoRel)) continue
      collected.set(target.repoRel, target.abs)
      queue.push(target)
    }
  }

  return [...collected.keys()].sort()
}
