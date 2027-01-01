import { execFileSync, spawnSync } from 'node:child_process'
import path from 'node:path'
import { marked } from 'marked'
import ts from 'typescript'
import { isTestFilePath } from '../self-written-lib.mjs'
import { parseCatFileBatch } from './entryDirectory.mjs'
import { gitPaths } from './gitPaths.mjs'

const VENDOR_INDEX = 'electron/catalog/builtinVendorSeeds.ts'
const PRICE_SNAPSHOT = 'electron/catalog/priceSnapshot.json'
const STRICT_TAG = /^v(\d+)\.(\d+)\.(\d+)$/
const VENDOR_MODEL_PATH = /^electron\/catalog\/|^electron\/shared\/(?:videoCapabilities|modelArchetypes)\/|^src\/config\/knownVendors\.ts$/

export function resolveGitRef(repoRoot, ref) {
  const result = spawnSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return result.status === 0
}

export function gitShow(repoRoot, ref, relPath) {
  const result = spawnSync('git', ['show', `${ref}:${relPath}`], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return result.status === 0 ? result.stdout : null
}

function resolveRelativeModule(baseFile, specifier, readFile) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(baseFile), specifier))
  const candidates = base.endsWith('.ts') ? [base] : [`${base}.ts`, `${base}/index.ts`, base]
  for (const candidate of candidates) {
    const content = readFile(candidate)
    if (content !== null && content !== undefined) return { path: candidate, content }
  }
  return null
}

function parseSource(filePath, content) {
  return ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
}

function unwrapExpression(node) {
  let current = node
  while (
    current &&
    (ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isParenthesizedExpression(current) ||
      ts.isTypeAssertionExpression(current))
  ) {
    current = current.expression
  }
  return current
}

function findNamedImports(sourceFile) {
  const map = new Map()
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
    const specifier = stmt.moduleSpecifier.text
    if (!specifier.startsWith('.')) continue
    const named = stmt.importClause?.namedBindings
    if (!named || !ts.isNamedImports(named)) continue
    for (const element of named.elements) {
      if (element.isTypeOnly) continue
      const local = element.name.text
      const exported = element.propertyName?.text ?? local
      map.set(local, { specifier, exportName: exported })
    }
  }
  return map
}

function findLocalConstInitializer(sourceFile, name) {
  for (const stmt of sourceFile.statements) {
    if (!ts.isVariableStatement(stmt)) continue
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.name.text === name && decl.initializer) {
        return unwrapExpression(decl.initializer)
      }
    }
  }
  return null
}

function resolveStringSymbol(filePath, content, symbolName, readFile, depth = 0) {
  if (depth > 4) return null
  const sf = parseSource(filePath, content)
  const init = findLocalConstInitializer(sf, symbolName)
  if (init && (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init))) {
    return init.text
  }
  if (init && ts.isIdentifier(init)) {
    return resolveStringSymbol(filePath, content, init.text, readFile, depth + 1)
  }
  const imports = findNamedImports(sf)
  const imp = imports.get(symbolName)
  if (imp) {
    const resolved = resolveRelativeModule(filePath, imp.specifier, readFile)
    if (resolved) return resolveStringSymbol(resolved.path, resolved.content, imp.exportName, readFile, depth + 1)
  }
  for (const stmt of sf.statements) {
    if (!ts.isExportDeclaration(stmt) || !stmt.moduleSpecifier || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
    const spec = stmt.moduleSpecifier.text
    if (!spec.startsWith('.')) continue
    if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      const hit = stmt.exportClause.elements.find((el) => el.name.text === symbolName)
      if (hit) {
        const resolved = resolveRelativeModule(filePath, spec, readFile)
        if (resolved) return resolveStringSymbol(resolved.path, resolved.content, hit.propertyName?.text ?? symbolName, readFile, depth + 1)
      }
    }
  }
  return null
}

function readTopLevelProperty(objLiteral, propName, filePath, content, readFile) {
  for (const prop of objLiteral.properties) {
    if (!ts.isPropertyAssignment(prop)) continue
    const key = ts.isIdentifier(prop.name) ? prop.name.text : ts.isStringLiteral(prop.name) ? prop.name.text : null
    if (key !== propName) continue
    const value = unwrapExpression(prop.initializer)
    if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return value.text
    if (ts.isIdentifier(value)) return resolveStringSymbol(filePath, content, value.text, readFile)
    return null
  }
  return null
}

export function extractBuiltinVendorsFromSource(indexSource, readFile) {
  const sf = parseSource(VENDOR_INDEX, indexSource)
  const imports = findNamedImports(sf)
  const arrayExpr = findLocalConstInitializer(sf, 'BUILTIN_VENDOR_SEEDS')
  if (!arrayExpr || !ts.isArrayLiteralExpression(arrayExpr)) {
    throw new Error(`Could not find BUILTIN_VENDOR_SEEDS array in ${VENDOR_INDEX}`)
  }
  const result = []
  const unresolved = []
  for (const element of arrayExpr.elements) {
    const node = unwrapExpression(element)
    if (!ts.isIdentifier(node)) {
      unresolved.push(element.getText(sf))
      continue
    }
    const seed = node.text
    const imp = imports.get(seed)
    const mod = imp ? resolveRelativeModule(VENDOR_INDEX, imp.specifier, readFile) : null
    if (!mod) {
      unresolved.push(seed)
      continue
    }
    const modSf = parseSource(mod.path, mod.content)
    const seedInit = findLocalConstInitializer(modSf, imp.exportName)
    if (!seedInit || !ts.isObjectLiteralExpression(seedInit)) {
      unresolved.push(`${seed} (${mod.path})`)
      continue
    }
    const key = readTopLevelProperty(seedInit, 'key', mod.path, mod.content, readFile)
    const name = readTopLevelProperty(seedInit, 'name', mod.path, mod.content, readFile)
    if (!key || !name) {
      unresolved.push(`${seed} (${mod.path}: missing key/name)`)
      continue
    }
    result.push({ seed, key, name })
  }
  if (unresolved.length) {
    throw new Error(`Unresolved BUILTIN_VENDOR_SEEDS entries: ${unresolved.join(', ')}`)
  }
  return result
}

export function extractBuiltinVendors(repoRoot, ref, readFile = (file) => gitShow(repoRoot, ref, file)) {
  const indexSource = readFile(VENDOR_INDEX)
  if (indexSource === null) throw new Error(`Missing ${VENDOR_INDEX} at ref ${ref}`)
  return extractBuiltinVendorsFromSource(indexSource, readFile)
}

export function extractPriceSnapshotModels(repoRoot, ref, readFile = (file) => gitShow(repoRoot, ref, file)) {
  const raw = readFile(PRICE_SNAPSHOT)
  if (raw === null) return {}
  let data
  try {
    data = JSON.parse(raw)
  } catch (error) {
    throw new Error(`Invalid JSON in ${PRICE_SNAPSHOT} at ${ref}: ${error.message}`, { cause: error })
  }
  const out = {}
  for (const [vendorKey, entry] of Object.entries(data?.vendors ?? {})) {
    if (entry && typeof entry.models === 'object' && entry.models) {
      out[vendorKey] = Object.keys(entry.models).sort()
    }
  }
  return out
}

// Read both tagged trees, not the checkout. Batch the blobs so hundreds of dictionaries
// and vendor imports don't spawn a separate git process for each file on Windows.
function versionSources(repoRoot, ref) {
  const paths = gitPaths(['ls-tree', '-r', '--name-only', ref, '--', 'src/i18n/locales', 'electron/catalog', 'skills'], { cwd: repoRoot })
  const skills = new Set(paths.filter((file) => /^skills\/[^/]+\//.test(file)).map((file) => file.split('/')[1]))
  const locales = paths.filter((file) => /^src\/i18n\/locales\/[^/]+\.ts$/.test(file) && !isTestFilePath(file))
  const files = paths.filter((file) => /^electron\/catalog\/.*\.ts$/.test(file) && !isTestFilePath(file))
  const specs = [...locales, ...files, PRICE_SNAPSHOT].map((file) => `${ref}:${file}`)
  const data = execFileSync('git', ['cat-file', '--batch'], {
    cwd: repoRoot, input: specs.join('\n') + '\n', maxBuffer: 64 * 1024 * 1024,
  })
  const source = parseCatFileBatch(data, specs)
  const readFile = (file) => {
    const spec = `${ref}:${file}`
    if (!source.has(spec)) source.set(spec, gitShow(repoRoot, ref, file))
    return source.get(spec)
  }
  return { skills, locales, readFile }
}

// Interpret only the data projection Object.fromEntries(Object.values(rows).map(r => [r.key, r.label])).
// Never execute a callback or import tagged source as a live module.
function projectedEntries(node, value) {
  const receiver = (call, method) => ts.isCallExpression(call) && call.arguments.length === 1 &&
    ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === method && call.expression.expression
  const from = receiver(node, 'fromEntries')
  if (!from || !ts.isIdentifier(from) || from.text !== 'Object') return
  const map = node.arguments[0]
  const list = receiver(map, 'map')
  const values = list && receiver(list, 'values')
  if (!values || !ts.isIdentifier(values) || values.text !== 'Object') return
  const fn = map.arguments[0]
  if (!ts.isArrowFunction(fn) || fn.modifiers || fn.parameters.length !== 1) return
  const [param] = fn.parameters
  const pair = unwrapExpression(fn.body)
  if (!ts.isIdentifier(param.name) || param.initializer || param.dotDotDotToken ||
      !ts.isArrayLiteralExpression(pair) || pair.elements.length !== 2) return
  if (!pair.elements.every((field) => ts.isPropertyAccessExpression(field) &&
      ts.isIdentifier(field.expression) && field.expression.text === param.name.text)) return
  const fields = pair.elements.map((field) => field.name.text)
  return Object.fromEntries(Object.values(value(list.arguments[0])).map((row) => fields.map((key) => {
    if (!Object.hasOwn(row, key)) throw new Error(`Unknown dictionary field: ${key}`)
    return row[key]
  })))
}

// Evaluate the exported data, never execute code from an arbitrary release ref.
// A new expression form must be handled explicitly, not silently counted as deleted text.
function dictionaryWords({ locales, readFile }) {
  const modules = new Map()
  const words = new Map()
  function moduleAt(file) {
    if (modules.has(file)) return modules.get(file)
    const source = parseSource(file, readFile(file))
    const imports = findNamedImports(source)
    const values = new Map()
    function resolve(name) {
      if (values.has(name)) return values.get(name)
      const dep = imports.get(name)
      const imported = dep && resolveRelativeModule(file, dep.specifier, readFile)
      const init = findLocalConstInitializer(source, name)
      if (!imported && !init) throw new Error(`Unknown dictionary reference: ${file} ${name}`)
      const result = imported ? moduleAt(imported.path).resolve(dep.exportName) : value(init)
      values.set(name, result)
      return result
    }
    function value(expr) {
      const node = unwrapExpression(expr)
      if (ts.isStringLiteralLike(node)) return node.text
      if (ts.isIdentifier(node)) return resolve(node.text)
      if (ts.isArrayLiteralExpression(node)) return node.elements.map(value)
      if (ts.isObjectLiteralExpression(node)) {
        const obj = Object.create(null)
        for (const prop of node.properties) {
          if (ts.isSpreadAssignment(prop)) Object.assign(obj, value(prop.expression))
          else if (ts.isShorthandPropertyAssignment(prop)) obj[prop.name.text] = resolve(prop.name.text)
          else if (ts.isPropertyAssignment(prop) && prop.name.text !== undefined) obj[prop.name.text] = value(prop.initializer)
          else throw new Error(`Unsupported dictionary property in ${file}: ${prop.getText(source)}`)
        }
        return obj
      }
      if (ts.isTemplateExpression(node)) {
        return node.head.text + node.templateSpans.map((part) => value(part.expression) + part.literal.text).join('')
      }
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return value(node.left) + value(node.right)
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        const obj = value(node.expression)
        const key = ts.isPropertyAccessExpression(node) ? node.name.text : value(node.argumentExpression)
        if (Object.hasOwn(obj, key)) return obj[key]
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'join') {
        const parts = value(node.expression.expression)
        if (Array.isArray(parts)) return parts.join(node.arguments.length ? value(node.arguments[0]) : undefined)
      }
      // 冻起来的和没冻的是同一份字（uiActionLabels.ts）。
      if (ts.isCallExpression(node) && node.arguments.length === 1 && node.expression.getText(source) === 'Object.freeze') return value(node.arguments[0])
      if (ts.isCallExpression(node) && node.arguments.length === 2 && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'replace') {
        const [text, from, to] = [node.expression.expression, ...node.arguments].map(value)
        if ([text, from, to].every((part) => typeof part === 'string')) return text.replace(from, () => to)
      }
      const projected = projectedEntries(node, value)
      if (projected) return projected
      throw new Error(`Unsupported dictionary expression in ${file}: ${node.getText(source).slice(0, 100)}`)
    }
    const mod = { source, resolve }
    modules.set(file, mod)
    return mod
  }
  function collect(obj, name) {
    for (const item of Object.values(obj)) {
      if (typeof item === 'string' && /[\u4e00-\u9fff]/.test(item) && !words.has(item)) words.set(item, name)
      else if (item && typeof item === 'object') collect(item, name)
    }
  }
  for (const file of locales) {
    const { source, resolve } = moduleAt(file)
    for (const stmt of source.statements) {
      if (!ts.isVariableStatement(stmt) || !stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue
      for (const decl of stmt.declarationList.declarations) {
        const result = resolve(decl.name.text)
        if (result && typeof result === 'object') collect(result, path.posix.basename(file, '.ts'))
      }
    }
  }
  return words
}

function compareVersions(before, after, difference) {
  return { before: before.size, after: after.size, added: difference(after, before), removed: difference(before, after) }
}

function compareWords(a, b) {
  const words = [...a.keys()].filter((word) => !b.has(word))
  return { ...Object.groupBy(words, (word) => a.get(word)) }
}

function fileKind(file) {
  if (isTestFilePath(file) || /\.fixture|__fixtures__|\.(?:walk|probe)\.[cm]?[jt]sx?$/.test(file)) return '测试'
  if (file.startsWith('skills/')) return '产品'
  if (/^(?:docs|marketing-docs)\/|\.mdx?$/i.test(file)) return '文档'
  if (/^\.github\//.test(file)) return 'CI'
  if (/^scripts\//.test(file)) return '门岗/脚本'
  if (/^(?:src|electron)\//.test(file) && !file.includes('devlab')) return '产品'
  return '其他工程'
}

// The offline changelog gate has only Git's explicit PR numbers (merges or squashes).
// The full release audit always supplies GitHub's PR records, including closed requests.
function localChangelogRefs(repoRoot, range) {
  const log = execFileSync('git', ['log', '-z', '--diff-merges=first-parent', '--no-renames',
    '--name-only', '--format=%x00%H%x1f%P%x1f%s', range, '--'], {
    cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  })
  const refs = []
  for (const record of log.slice(1, -1).split('\0\0')) {
    if (!record) continue
    const [header, ...files] = record.split('\0')
    const [oid, parents, title] = header.split('\x1f')
    const number = parents.includes(' ') ? /^Merge pull request #(\d+)\b/.exec(title)?.[1] : /\(#(\d+)\)$/.exec(title)?.[1]
    if (!number) continue
    if (files.length) files[0] = files[0].replace(/^\n/, '')
    refs.push({ number: Number(number), title, files, commits: [oid], headRefOid: oid })
  }
  return refs
}

function collectReleaseRequests(repoRoot, range, pullRequests) {
  const history = execFileSync('git', ['rev-list', '--parents', range, '--'], {
    cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  })
  const reachable = new Set()
  const merged = new Map()
  for (const line of history.trim().split('\n')) {
    const [oid, , ...otherParents] = line.split(' ')
    if (oid) reachable.add(oid)
    for (const parent of otherParents) merged.set(parent, oid)
  }
  const buckets = { vendorsAndModels: [], product: [], internal: [] }
  for (const pr of pullRequests.toSorted((a, b) => a.number - b.number)) {
    const whole = reachable.has(pr.headRefOid)
    const hits = pr.commits.filter((oid) => reachable.has(oid))
    const hit = whole ? pr.headRefOid : hits.at(-1)
    if (!hit) continue
    let files = pr.files
    let mergeSha
    if (pr.totalFiles > files.length) {
      // The API only gave the first page (often all docs). Prefer the actual merge's
      // first-parent diff, even for an unnamed merge inside a release train.
      const merge = whole && merged.get(pr.headRefOid)
      if (merge) mergeSha = merge.slice(0, 10)
      const oids = merge ? [merge] : [...new Set([...hits, hit])]
      const paths = gitPaths(['show', '--pretty=format:', '--diff-merges=first-parent',
        '--no-renames', '--name-only', ...oids, '--'], { cwd: repoRoot })
      files = [...new Set([...files, ...paths])]
    }
    const product = files.filter((file) => fileKind(file) === '产品')
    const bucket = !product.length ? 'internal' : product.some((file) => VENDOR_MODEL_PATH.test(file)) ? 'vendorsAndModels' : 'product'
    buckets[bucket].push({
      sha: hit.slice(0, 9), mergeSha, pr: pr.number, subject: pr.title, summary: pr.summary, state: pr.state,
      files, kinds: [...new Set(files.map(fileKind))], whole,
    })
  }
  return buckets
}

export function latestChangelog(markdown) {
  const tokens = marked.lexer(markdown)
  const versionHeading = /^v?(\d+\.\d+\.\d+)\b/
  const start = tokens.findIndex((t) => t.type === 'heading' && t.depth === 2 && versionHeading.test(t.text))
  if (start < 0) return { version: null, items: [] }
  const items = []
  for (const block of tokens.slice(start + 1)) {
    if (block.type === 'heading' && block.depth <= 2) break
    marked.walkTokens([block], (token) => {
      if (token.type === 'list_item') {
        // Nested bullets must not supply the parent's only reference.
        items.push(token.tokens.filter((t) => t.type !== 'list').map((t) => t.raw).join('').trim())
      }
    })
  }
  return { version: versionHeading.exec(tokens[start].text)[1], items }
}

export function requiresPrAudit(version) {
  const parsed = version && parseSemver(version)
  return Boolean(parsed && compareSemver(parsed, [0, 25, 3]) >= 0)
}

function fileSummary(files, limit = Infinity) {
  return Object.entries(Object.groupBy(files, fileKind))
    .map(([kind, paths]) => `${kind}：${paths.slice(0, limit).join('、')}${paths.length > limit ? ` 等 ${paths.length} 个文件` : ''}`).join('；') || '无文件变动'
}

function checkPullRequests(changelog, version, commits, range) {
  const latest = latestChangelog(changelog)
  if (latest.version !== version || !latest.items.length) return [`CHANGELOG.md 最新正式版需有 v${version} 的条目及 PR 编号`]
  const byPr = new Map(Object.values(commits).flat().filter((c) => c.pr).map((c) => [c.pr, c]))
  const errors = []
  for (const item of latest.items) {
    const refs = new Set(item.match(/#[1-9]\d*\b/g))
    if (!refs.size) errors.push(`CHANGELOG.md 缺少 PR 编号（#NNN）：${item}`)
    for (const ref of refs) {
      const commit = byPr.get(Number(ref.slice(1)))
      if (!commit) errors.push(`CHANGELOG.md ${ref} 不在 ${range} 的可解析 PR 中`)
      // package.json 决定装进软件的是什么（体积、随包文件），光改它用户也感觉得到。
      else if (commits.internal.includes(commit) && !commit.files.includes('package.json')) errors.push(`CHANGELOG.md ${ref} 仅涉及内部工程，${fileSummary(commit.files)}`)
    }
  }
  return errors
}

function collectShowcaseText(showcase, locale) {
  if (!showcase) return ''
  return [
    showcase.hero?.[locale]?.headline ?? '',
    showcase.hero?.[locale]?.summary ?? '',
    ...(showcase.highlights ?? []).flatMap((h) => [h?.[locale]?.headline ?? '', h?.[locale]?.summary ?? '']),
    ...(showcase.improvements?.[locale] ?? []).flatMap((g) => [g?.heading ?? '', ...(g?.items ?? [])]),
    ...(showcase.telemetryFixes?.[locale] ?? []),
  ].join('\n')
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function vendorMentioned(text, vendor) {
  const lower = text.toLowerCase()
  const keyLower = vendor.key.toLowerCase()
  const keyPattern = new RegExp(`(?<![a-z0-9])${escapeRegExp(keyLower)}(?![a-z0-9])`, 'i')
  if (keyPattern.test(lower)) return true
  const norm = (s) => s.toLowerCase().replace(/[-_\s]+/g, ' ').trim()
  const normText = norm(text)
  const normName = norm(vendor.name)
  if (normName.length >= 2 && normText.includes(normName)) return true
  const shortName = norm(vendor.name.replace(/\s*AI$/i, '').replace(/（.*?）|\(.*?\)/g, ''))
  return shortName.length >= 2 && normText.includes(shortName)
}

function parseSemver(version) {
  const match = STRICT_TAG.exec(version.startsWith('v') ? version : `v${version}`)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

function compareSemver(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i]
  }
  return 0
}

export function findPreviousReleaseTag(repoRoot, currentVersion) {
  const current = parseSemver(currentVersion)
  if (!current) return null
  const result = spawnSync('git', ['tag', '-l', 'v*.*.*'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.status !== 0) return null
  const candidates = result.stdout
    .split('\n')
    .map((t) => t.trim())
    .filter((t) => STRICT_TAG.test(t))
    .map((tag) => ({ tag, ver: parseSemver(tag) }))
    .filter((item) => item.ver && compareSemver(item.ver, current) < 0)
    .sort((a, b) => compareSemver(b.ver, a.ver))
  return candidates[0]?.tag ?? null
}

export function auditReleaseHighlights({ repoRoot, prevTag, targetRef = 'HEAD', showcase = null, allowOmit = [], changelog, version = showcase?.version, pullRequests = undefined }) {
  if (!resolveGitRef(repoRoot, prevTag)) throw new Error(`Previous ref not found: ${prevTag}`)
  if (!resolveGitRef(repoRoot, targetRef)) throw new Error(`Target ref not found: ${targetRef}`)
  const before = versionSources(repoRoot, prevTag)
  const after = versionSources(repoRoot, targetRef)
  const oldVendors = new Set(extractBuiltinVendors(repoRoot, prevTag, before.readFile).map((v) => v.key))
  const newVendors = extractBuiltinVendors(repoRoot, targetRef, after.readFile)
  const addedVendors = newVendors.filter((v) => !oldVendors.has(v.key))

  const oldModels = extractPriceSnapshotModels(repoRoot, prevTag, before.readFile)
  const newModels = extractPriceSnapshotModels(repoRoot, targetRef, after.readFile)
  const addedModels = {}
  for (const [vendorKey, ids] of Object.entries(newModels)) {
    const prevSet = new Set(oldModels[vendorKey] ?? [])
    const added = ids.filter((id) => !prevSet.has(id))
    if (added.length) addedModels[vendorKey] = added
  }

  const range = `${prevTag}..${targetRef}`
  const requests = pullRequests ?? (requiresPrAudit(version) ? localChangelogRefs(repoRoot, range) : [])
  const commits = collectReleaseRequests(repoRoot, range, requests)
  const uiText = pullRequests && compareVersions(dictionaryWords(before), dictionaryWords(after), compareWords)
  const skills = compareVersions(before.skills, after.skills, (a, b) => [...a].filter((name) => !b.has(name)).sort())
  const prErrors = requiresPrAudit(version)
    ? checkPullRequests(changelog ?? '', version, commits, range)
    : []
  const omitted = new Set(allowOmit.map((k) => String(k).trim().toLowerCase()).filter(Boolean))
  const missingVendors = []
  if (showcase) {
    const zhText = collectShowcaseText(showcase, 'zh')
    const enText = collectShowcaseText(showcase, 'en')
    for (const vendor of addedVendors) {
      if (omitted.has(vendor.key.toLowerCase())) continue
      const zhCovered = vendorMentioned(zhText, vendor)
      const enCovered = vendorMentioned(enText, vendor)
      const missingIn = [...(!zhCovered ? ['zh'] : []), ...(!enCovered ? ['en'] : [])]
      if (missingIn.length) missingVendors.push({ ...vendor, missingIn })
    }
  }
  return { prevTag, targetRef, addedVendors, addedModels, commits, uiText, skills, missingVendors, prErrors, ok: missingVendors.length === 0 && prErrors.length === 0 }
}

export function formatHighlightAuditMarkdown(report) {
  const lines = [
    `# 发版亮点普查（${report.prevTag}..${report.targetRef}）`,
    '',
    `## 新增内置供应商（${report.addedVendors.length}）`,
    ...(report.addedVendors.length
      ? report.addedVendors.map((v) => `- **${v.name}**（\`${v.key}\`）`)
      : ['- （无）']),
    '',
    `## 新增模型快照（${Object.keys(report.addedModels).length} 家供应商有变动）`,
    ...(Object.keys(report.addedModels).length
      ? Object.entries(report.addedModels).map(([k, ids]) => `- **${k}**：${ids.map((id) => `\`${id}\``).join('、')}`)
      : ['- （无快照差异）']),
    '',
  ]
  const { commits, uiText, skills } = report
  const products = [...commits.vendorsAndModels, ...commits.product].sort((a, b) => a.pr - b.pr)
  const cell = (text = '') => text.replace(/\s+/g, ' ').replace(/\|/g, '\\|')
  lines.push(`## 进入这版的请求（${products.length + commits.internal.length}）`, '',
    `### 动到产品的请求（${products.length}）`, '',
    '逐行填「归哪」为亮点、改进、修好的或不写（附原因）。只并了部分提交、包含上游合并的请求需先核实实际交付。', '',
    '| 请求 | 标题 | 正文摘要 | 证据 | 归哪 |', '|---|---|---|---|---|')
  for (const request of products) {
    const files = request.files.filter((file) => fileKind(file) === '产品')
    const label = `#${request.pr}${request.whole ? '' : '（只并了一部分）'}`
    const proof = request.mergeSha ? `合入 \`${request.mergeSha}\`` : `可达 \`${request.sha}\``
    lines.push(`| ${label} | ${cell(request.subject)} | ${cell(request.summary)} | ${proof} · ${cell(fileSummary(files, 3))} | |`)
  }
  lines.push('')
  if (uiText) {
    lines.push(`## 中文界面文字（${uiText.before} → ${uiText.after}）`, '')
    for (const [title, groups] of [['新出现', uiText.added], ['不再出现', uiText.removed]]) {
      lines.push(`### ${title}（${Object.values(groups).flat().length}）`)
      for (const [name, words] of Object.entries(groups).sort((a, b) => b[1].length - a[1].length)) {
        lines.push(`- **${name}**（${words.length}）${words.map((text) => text.replace(/\n/g, ' ')).join('；')}`)
      }
      lines.push('')
    }
  }
  lines.push(`## 自带技能（${skills.before} → ${skills.after}）`,
    `- 新增（${skills.added.length}）${skills.added.join('、')}`,
    `- 移除（${skills.removed.length}）${skills.removed.join('、')}`, '',
    `## 内部工程（不可写入用户说明）（${commits.internal.length}）`,
    ...commits.internal.map((request) => `- #${request.pr} ${request.whole ? '' : '（只并了一部分）'}${cell(request.subject)} · ${fileSummary(request.files, 3)}`), '')
  if (report.prErrors.length) lines.push('## ✖ PR 核对', ...report.prErrors.map((error) => `- ${error}`))
  if (report.missingVendors.length) {
    lines.push(
      '',
      '## ✖ 亮点清单漏项',
      ...report.missingVendors.map((v) => `- 漏掉新增供应商 **${v.name}**（\`${v.key}\`），缺失语言：${v.missingIn.join(', ')}`),
    )
  }
  return lines.join('\n') + '\n'
}
