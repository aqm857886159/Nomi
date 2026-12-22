import { spawnSync } from 'node:child_process'
import path from 'node:path'

const VENDOR_INDEX = 'electron/catalog/builtinVendorSeeds.ts'
const PRICE_SNAPSHOT = 'electron/catalog/priceSnapshot.json'
const STRICT_TAG = /^v(\d+)\.(\d+)\.(\d+)$/
const VENDOR_MODEL_PATH = /^electron\/catalog\/|^electron\/shared\/(?:videoCapabilities|modelArchetypes)\/|^src\/config\/knownVendors\.ts$/
const VENDOR_MODEL_SUBJECT = /\b(models?|catalog|metaso|seedance|kling|gpt-?6|happywan|minimax|higgsfield)\b/i
const RUNTIME_PATH = /^(?:src|electron)\//
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/i

function stripComments(source) {
  return String(source || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function resolveGitRef(repoRoot, ref) {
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

function resolveRelativeTs(baseFile, specifier) {
  const raw = path.posix.normalize(path.posix.join(path.posix.dirname(baseFile), specifier))
  return raw.endsWith('.ts') ? raw : `${raw}.ts`
}

function extractStringConstMap(source) {
  const map = new Map()
  for (const match of source.matchAll(/\b(?:export\s+)?const\s+([A-Za-z_]\w*)\s*(?::[^=]+)?=\s*(['"])([^'"]+)\2/g)) {
    map.set(match[1], match[3])
  }
  return map
}

function extractSeedField(seedBody, fieldName, constMap) {
  const literal = new RegExp(`\\b${fieldName}\\s*:\\s*(['"])([^'"]+)\\1`).exec(seedBody)
  if (literal) return literal[2]
  const ref = new RegExp(`\\b${fieldName}\\s*:\\s*([A-Za-z_]\\w*)`).exec(seedBody)
  if (ref && constMap.has(ref[1])) return constMap.get(ref[1])
  return null
}

function extractSeedObjectBody(source, seedName) {
  const pattern = new RegExp(`\\b(?:export\\s+)?const\\s+${seedName}\\b[^=]*=\\s*\\{`)
  const match = pattern.exec(source)
  if (!match) return null
  const start = match.index + match[0].length - 1
  let depth = 0
  let inQuote = null
  for (let i = start; i < source.length; i++) {
    const ch = source[i]
    if (inQuote) {
      if (ch === '\\') { i++; continue }
      if (ch === inQuote) inQuote = null
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') { inQuote = ch; continue }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return source.slice(start + 1, i)
    }
  }
  return null
}

export function extractBuiltinVendorsFromSource(indexSource, readFile) {
  const cleanIndex = stripComments(indexSource)
  const importMap = new Map()
  for (const match of cleanIndex.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/g)) {
    const targetPath = resolveRelativeTs(VENDOR_INDEX, match[2])
    for (const part of match[1].split(',')) {
      const cleaned = part.trim()
      if (!cleaned) continue
      const [orig, alias] = cleaned.split(/\s+as\s+/).map((s) => s.trim())
      importMap.set(alias || orig, { path: targetPath, exportName: orig })
    }
  }
  const arrayMatch = /BUILTIN_VENDOR_SEEDS\b[^=]*=\s*\[([\s\S]*?)\]/.exec(cleanIndex)
  if (!arrayMatch) return []
  const seeds = arrayMatch[1].split(',').map((s) => s.trim()).filter((s) => /^[A-Za-z_]\w*$/.test(s))
  const result = []
  const fileCache = new Map()
  for (const seed of seeds) {
    const info = importMap.get(seed)
    if (!info) continue
    if (!fileCache.has(info.path)) fileCache.set(info.path, readFile(info.path))
    const raw = fileCache.get(info.path)
    if (!raw) continue
    const clean = stripComments(raw)
    const body = extractSeedObjectBody(clean, info.exportName)
    if (!body) continue
    const constMap = extractStringConstMap(clean)
    const key = extractSeedField(body, 'key', constMap)
    const name = extractSeedField(body, 'name', constMap)
    if (key) result.push({ seed, key, name: name ?? key })
  }
  return result
}

export function extractBuiltinVendors(repoRoot, ref) {
  const indexSource = gitShow(repoRoot, ref, VENDOR_INDEX)
  if (!indexSource) return []
  return extractBuiltinVendorsFromSource(indexSource, (relPath) => gitShow(repoRoot, ref, relPath))
}

export function extractPriceSnapshotModels(repoRoot, ref) {
  const raw = gitShow(repoRoot, ref, PRICE_SNAPSHOT)
  if (!raw) return {}
  try {
    const data = JSON.parse(raw)
    const out = {}
    for (const [vendorKey, entry] of Object.entries(data?.vendors ?? {})) {
      if (entry && typeof entry.models === 'object' && entry.models) {
        out[vendorKey] = Object.keys(entry.models).sort()
      }
    }
    return out
  } catch {
    return {}
  }
}

export function classifyReleaseCommit({ subject, files = [] }) {
  const text = String(subject || '')
  if (files.some((file) => VENDOR_MODEL_PATH.test(file)) || VENDOR_MODEL_SUBJECT.test(text)) {
    return 'vendorsAndModels'
  }
  const touchesRuntime = files.some((file) => RUNTIME_PATH.test(file) && !TEST_FILE.test(file))
  if (touchesRuntime && /(?:^|[/: ])feat(?:\b|[(/])/i.test(text)) return 'userFeatures'
  if (touchesRuntime && /(?:^|[/: ])fix(?:\b|[(/])/i.test(text)) return 'userFixes'
  return 'internal'
}

function collectFirstParentCommits(repoRoot, prevTag, targetRef) {
  const result = spawnSync('git', ['log', '--first-parent', '--name-only', '--format=COMMIT:%H%x1f%s', `${prevTag}..${targetRef}`], {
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
  for (const line of result.stdout.split('\n')) {
    if (line.startsWith('COMMIT:')) {
      flush()
      const sep = line.indexOf('\x1f')
      const sha = line.slice(7, sep)
      const subject = line.slice(sep + 1)
      current = { sha: sha.slice(0, 9), subject, files: [] }
    } else if (current && line.trim()) {
      current.files.push(line.trim())
    }
  }
  flush()
  return buckets
}

function collectShowcaseText(showcase, locale) {
  if (!showcase) return ''
  const parts = [
    showcase.hero?.[locale]?.headline ?? '',
    showcase.hero?.[locale]?.summary ?? '',
    ...(showcase.highlights ?? []).flatMap((h) => [h?.[locale]?.headline ?? '', h?.[locale]?.summary ?? '']),
    ...(showcase.improvements?.[locale] ?? []).flatMap((g) => [g?.heading ?? '', ...(g?.items ?? [])]),
    ...(showcase.telemetryFixes?.[locale] ?? []),
  ]
  return parts.join('\n')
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
    const zhLower = zhText.toLowerCase()
    const enLower = collectShowcaseText(showcase, 'en').toLowerCase()
    for (const vendor of addedVendors) {
      if (omitted.has(vendor.key.toLowerCase())) continue
      const shortName = vendor.name.replace(/\s*AI$/i, '').trim()
      const zhCovered = zhLower.includes(vendor.key.toLowerCase()) || zhText.includes(vendor.name) || (shortName.length >= 2 && zhText.includes(shortName))
      const enCovered = enLower.includes(vendor.key.toLowerCase()) || enLower.includes(vendor.name.toLowerCase())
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
