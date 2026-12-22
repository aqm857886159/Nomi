import { spawnSync } from 'node:child_process'
import path from 'node:path'
import ts from 'typescript'

const VENDOR_INDEX = 'electron/catalog/builtinVendorSeeds.ts'
const PRICE_SNAPSHOT = 'electron/catalog/priceSnapshot.json'
const STRICT_TAG = /^v(\d+)\.(\d+)\.(\d+)$/
const VENDOR_MODEL_PATH = /^electron\/catalog\/|^electron\/shared\/(?:videoCapabilities|modelArchetypes)\/|^src\/config\/knownVendors\.ts$/
const VENDOR_MODEL_SUBJECT = /\b(models?|catalog|metaso|seedance|kling|gpt-?6|happywan|minimax|higgsfield)\b/i
const RUNTIME_PATH = /^(?:src|electron)\//
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec|node-test)\.[cm]?[jt]sx?$/i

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

export function extractBuiltinVendors(repoRoot, ref) {
  const indexSource = gitShow(repoRoot, ref, VENDOR_INDEX)
  if (indexSource === null) throw new Error(`Missing ${VENDOR_INDEX} at ref ${ref}`)
  return extractBuiltinVendorsFromSource(indexSource, (relPath) => gitShow(repoRoot, ref, relPath))
}

export function extractPriceSnapshotModels(repoRoot, ref) {
  const raw = gitShow(repoRoot, ref, PRICE_SNAPSHOT)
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

export function classifyReleaseCommit({ subject, files = [] }) {
  const text = String(subject || '')
  const nonTestFiles = files.filter((file) => !TEST_FILE.test(file) && !file.startsWith('docs/'))
  const touchesVendorModel = nonTestFiles.some((file) => VENDOR_MODEL_PATH.test(file))
  const isNoisyMergeOrChore = /^Merge remote-tracking branch\b|\/(?:chore|docs|test|refactor|ci)\/|\b(?:chore|docs|test|refactor|ci)\(/i.test(text)
  if (touchesVendorModel || (!isNoisyMergeOrChore && nonTestFiles.length > 0 && VENDOR_MODEL_SUBJECT.test(text))) {
    return 'vendorsAndModels'
  }
  const touchesRuntime = files.some((file) => RUNTIME_PATH.test(file) && !TEST_FILE.test(file))
  if (touchesRuntime && /(?:^|[/: ])feat(?:\b|[(/])/i.test(text)) return 'userFeatures'
  if (touchesRuntime && /(?:^|[/: ])fix(?:\b|[(/])/i.test(text)) return 'userFixes'
  return 'internal'
}

function collectFirstParentCommits(repoRoot, prevTag, targetRef) {
  const result = spawnSync('git', ['log', '-z', '--first-parent', '--name-only', '--format=COMMIT:%H%x1f%s%x00', `${prevTag}..${targetRef}`], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.status !== 0) throw new Error(`git log failed for ${prevTag}..${targetRef}: ${result.stderr.trim()}`)
  const buckets = { vendorsAndModels: [], userFeatures: [], userFixes: [], internal: [] }
  let current = null
  const flush = () => {
    if (!current) return
    buckets[classifyReleaseCommit(current)].push(current)
    current = null
  }
  for (const token of result.stdout.split('\0')) {
    const cleaned = token.replace(/^\n+/, '')
    if (!cleaned) continue
    if (cleaned.startsWith('COMMIT:')) {
      flush()
      const sep = cleaned.indexOf('\x1f')
      const sha = cleaned.slice(7, sep)
      const subject = cleaned.slice(sep + 1)
      current = { sha: sha.slice(0, 9), subject, files: [] }
    } else if (current) {
      current.files.push(cleaned)
    }
  }
  flush()
  return buckets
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

export function auditReleaseHighlights({ repoRoot, prevTag, targetRef = 'HEAD', showcase = null, allowOmit = [] }) {
  if (!resolveGitRef(repoRoot, prevTag)) throw new Error(`Previous ref not found: ${prevTag}`)
  if (!resolveGitRef(repoRoot, targetRef)) throw new Error(`Target ref not found: ${targetRef}`)
  const oldVendors = new Set(extractBuiltinVendors(repoRoot, prevTag).map((v) => v.key))
  const newVendors = extractBuiltinVendors(repoRoot, targetRef)
  const addedVendors = newVendors.filter((v) => !oldVendors.has(v.key))

  const oldModels = extractPriceSnapshotModels(repoRoot, prevTag)
  const newModels = extractPriceSnapshotModels(repoRoot, targetRef)
  const addedModels = {}
  for (const [vendorKey, ids] of Object.entries(newModels)) {
    const prevSet = new Set(oldModels[vendorKey] ?? [])
    const added = ids.filter((id) => !prevSet.has(id))
    if (added.length) addedModels[vendorKey] = added
  }

  const commits = collectFirstParentCommits(repoRoot, prevTag, targetRef)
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
  return { prevTag, targetRef, addedVendors, addedModels, commits, missingVendors, ok: missingVendors.length === 0 }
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
    `## 供应商 / 模型相关提交（${report.commits.vendorsAndModels.length}）`,
    ...(report.commits.vendorsAndModels.length
      ? report.commits.vendorsAndModels.map((c) => `- \`${c.sha}\` ${c.subject}`)
      : ['- （无）']),
    '',
    `## 用户可见新功能（${report.commits.userFeatures.length}）`,
    ...(report.commits.userFeatures.length
      ? report.commits.userFeatures.map((c) => `- \`${c.sha}\` ${c.subject}`)
      : ['- （无）']),
    '',
    `## 用户可见修复（${report.commits.userFixes.length}）`,
    ...(report.commits.userFixes.length
      ? report.commits.userFixes.map((c) => `- \`${c.sha}\` ${c.subject}`)
      : ['- （无）']),
    '',
    `## 内部工程提交计数：${report.commits.internal.length}`,
  ]
  if (report.missingVendors.length) {
    lines.push(
      '',
      '## ✖ 亮点清单漏项',
      ...report.missingVendors.map((v) => `- 漏掉新增供应商 **${v.name}**（\`${v.key}\`），缺失语言：${v.missingIn.join(', ')}`),
    )
  }
  return lines.join('\n') + '\n'
}
