#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { loadConceptRegistry, CONCEPT_OWNERS_DIR } from './concept-registry-lib.mjs'
import { FRONTEND_RUNTIME_PACKAGES } from './build-capability-index.mjs'
import { isFixSubject, isRevertOfFix, loadHistory } from './fix-churn.mjs'
import { conceptUnits, selfWrittenUnits, SELF_WRITTEN_WINDOW_DAYS } from './fix-churn-units.mjs'
import { scanSymbols, sourceStamps } from './edit-time-symbols.mjs'

const architecture = 'docs/ARCHITECTURE-NOW.md'
const routing = 'docs/engineering/test-routing.json'
const frameworks = 'docs/engineering/framework-boundaries.json'
const selfWritten = 'docs/engineering/self-written.json'
const fixes = 'docs/fixes'
const suffix = '.root-cause.json'
const safe = (read, fallback) => { try { return read() ?? fallback } catch { return fallback } }
const list = values => Array.isArray(values) ? values.filter(Boolean) : []
const names = (root, dir, ext) => safe(() => fs.readdirSync(path.join(root, dir))
  .filter(name => name.endsWith(ext)).sort(), [])
const hash = value => createHash('sha256').update(value).digest('hex')

export function normalizePath(value, root) {
  if (typeof value !== 'string' || !value || /[\0\r\n]/.test(value)) return ''
  let file = value.replaceAll('\\', '/')
  if (file.split('/').includes('..')) return ''
  if (path.isAbsolute(file)) {
    if (!root) return ''
    file = path.relative(root, file).replaceAll('\\', '/')
  }
  if (/^(?:\.\.(?:\/|$)|[A-Za-z]:|\/)/.test(file)) return ''
  return path.posix.normalize(file).replace(/^\.\//, '')
}

export const matchesScope = (file, scope) => scope.endsWith('/') ? file.startsWith(scope) : file === scope

function parseArchitecture(source) {
  const routes = []
  let subsystem = false
  for (const line of source.split(/\r?\n/)) {
    if (line.startsWith('## ')) subsystem = line.startsWith('## 子系统现状')
    if (!line.startsWith('|')) continue
    const cells = line.replace(/\|\s*$/, '').split('|').slice(1).map(s => s.trim().replaceAll('\x60', ''))
    const [paths, name, ipc, contract, test, wiring = ''] = cells
    const anchors = value => value.match(/[\w./-]+\/[\w./-]+#[\w$]+/g) ?? []
    if (subsystem) {
      for (const anchor of anchors(ipc ?? '')) {
        const scope = normalizePath(anchor.split('#')[0])
        const parents = routes.filter(row => paths.startsWith(row.name) && row.ipc)
        if (!parents.length) routes.push({ scope, name: paths, wiring: [anchor] })
        for (const row of parents) row.wiring.push(anchor)
      }
    } else if ([5, 6].includes(cells.length) && paths.includes('/')) {
      for (const scope of paths.split(/\s+/).map(p => normalizePath(p)).filter(Boolean)) {
        routes.push({ scope, name, ipc, contract, test, wiring: anchors(wiring) })
      }
    }
  }
  return routes.sort((a, b) => b.scope.length - a.scope.length)
}

export function computeInputFingerprint(root) {
  const files = [architecture, routing, frameworks, selfWritten, 'package.json',
    ...names(root, CONCEPT_OWNERS_DIR, '.json').map(n => CONCEPT_OWNERS_DIR + '/' + n),
    ...names(root, fixes, suffix).map(n => fixes + '/' + n)]
  return hash(files.map(file => {
    const stat = fs.statSync(path.join(root, file), { throwIfNoEntry: false })
    return [file, stat?.size, stat?.mtimeMs, stat?.ctimeMs, stat?.ino].join(':')
  }).join('\n'))
}

// Avoid starting Git on every keystroke. For packed refs or other storage let Git resolve HEAD.
function revision(root) {
  const dot = path.join(root, '.git')
  if (!fs.existsSync(dot)) return 'unversioned'
  const read = file => safe(() => fs.readFileSync(file, 'utf8').trim(), '')
  const dir = fs.statSync(dot).isDirectory() ? dot : path.resolve(root, read(dot).replace(/^gitdir: /, ''))
  const ref = read(path.join(dir, 'HEAD'))
  if (/^[a-f0-9]{40,64}$/.test(ref)) return ref
  const common = path.resolve(dir, read(path.join(dir, 'commondir')))
  const branch = normalizePath(ref.replace(/^ref: /, ''))
  const sha = branch.startsWith('refs/') && read(path.join(common, branch))
  if (sha) return ref + sha
  return ref + safe(() => execFileSync('git', ['rev-parse', 'HEAD'],
    { cwd: root, encoding: 'utf8', stdio: 'pipe', timeout: 60 }).trim(), 'unborn')
}

export function indexCachePath(root, fingerprint = computeInputFingerprint(root)) {
  const head = revision(root)
  const id = hash(JSON.stringify([path.resolve(root), head, fingerprint]))
  return path.join(root, '.claude/cache', 'edit-time-v2-' + id + '.json')
}

const locations = rows => list(rows).map(({ path: file, symbol, kind }) =>
  ({ path: normalizePath(file), symbol, kind })).filter(row => row.path)
const paths = rows => list(rows).map(row => normalizePath(row.path ?? row)).filter(Boolean)
function readContract(data, slug) {
  const { problem_type, class_root, recurrence_of, change_kind } = data
  return {
    slug, date: slug.slice(0, 10), problem_type, class_root, recurrence_of, change_kind,
    doors: locations(data.doors), shared_boundaries: locations(data.shared_boundaries),
    scope_paths: paths(data.scope_paths), regression_tests: paths(data.regression_tests),
    invariant_owner_layer: { layer: data.invariant_owner_layer?.layer, tests: paths(data.invariant_owner_layer?.tests) },
  }
}

function invert(items, keys) {
  const result = Object.create(null)
  items.forEach((item, i) => {
    for (const key of new Set(keys(item))) if (key) (result[key] ??= []).push(i)
  })
  return result
}

function frameworkHints(doc, pkg) {
  const installed = new Set([...Object.keys(pkg.dependencies ?? {}),
    ...FRONTEND_RUNTIME_PACKAGES.filter(name => name in (pkg.devDependencies ?? {}))])
  return list(doc.frameworks).flatMap(f => {
    const packages = list(f.packages).filter(name => installed.has(name))
    return packages.length ? list(f.capabilities).map(cap => ({
      packages, id: cap.id, scopes: paths(cap.scope),
    })) : []
  })
}

// On a cold edit only read metadata, never walk source files or the Git history.
export function buildEditTimeIndex(root = process.cwd(), { light = false, targetRel, memo, deadline = Infinity } = {}) {
  const read = file => safe(() => fs.readFileSync(path.join(root, file), 'utf8'), '')
  const json = file => safe(() => JSON.parse(read(file)), {})
  const routes = parseArchitecture(read(architecture))
  const table = json(routing)
  const hints = safe(() => frameworkHints(json(frameworks), json('package.json')), [])
  // The canonical registry loader is all-or-nothing. Keep full registries off the cold hook.
  const tooLarge = light && Number.isFinite(deadline) && names(root, CONCEPT_OWNERS_DIR, '.json').length > 200
  const registry = tooLarge || performance.now() >= deadline ? {} : safe(() => loadConceptRegistry(root), {})
  const concepts = list(registry.concepts).map(c => ({
    subject: c.subject, name: c.name, owner: locations([c.owner])[0], write_api: locations(c.write_api),
    allowed_consumers: paths(c.allowed_consumers), forbidden_derivations: list(c.forbidden_derivations),
    derived: [], parity_test: normalizePath(c.parity_test),
  })).filter(c => c.owner)
  const contracts = []
  for (const name of names(root, fixes, suffix).reverse()) {
    if (performance.now() >= deadline) break
    const raw = read(fixes + '/' + name)
    if (light && targetRel && !raw.includes(targetRel) && !raw.includes('\\')) continue
    const item = safe(() => readContract(JSON.parse(raw), name.slice(0, -suffix.length)))
    if (item) contracts.push(item)
  }
  const targets = new Set([
    ...concepts.flatMap(c => [c.owner, ...c.write_api]).map(d => d.symbol),
    ...contracts.flatMap(c => [...c.doors, ...c.shared_boundaries]).map(d => d.symbol),
    ...routes.flatMap(r => r.wiring.map(anchor => anchor.split('#')[1])),
  ])
  const symbols = light ? {} : safe(() => scanSymbols(root, concepts, targets, memo), {})
  const history = light ? [] : loadHistory(root, { days: SELF_WRITTEN_WINDOW_DAYS })
    .filter(c => isFixSubject(c.subject) || isRevertOfFix(c.subject))
  return {
    routes, table, hints, concepts, contracts, ...symbols, history,
    units: [...conceptUnits({ concepts }), ...selfWrittenUnits(json(selfWritten))],
    byConcept: invert(concepts, c => [c.owner.path, ...paths(c.write_api), ...c.allowed_consumers, ...c.derived]),
    byContract: invert(contracts, c => [...c.scope_paths, ...paths(c.doors), ...paths(c.shared_boundaries)]),
  }
}

export function readEditTimeIndexCache(root, file = indexCachePath(root)) {
  return safe(() => {
    const index = JSON.parse(fs.readFileSync(file, 'utf8'))
    return index.byConcept && index.byContract && Array.isArray(index.contracts)
      && Array.isArray(index.concepts) && Array.isArray(index.routes) ? index : null
  }, null)
}

export function writeEditTimeIndexCache(root, index, file = indexCachePath(root)) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.' + process.pid
  fs.writeFileSync(tmp, JSON.stringify(index))
  fs.renameSync(tmp, file)
  return index
}

export function ensureEditTimeIndexCache(root, options) {
  const file = indexCachePath(root)
  const hit = readEditTimeIndexCache(root, file)
  if (hit?.stamps && JSON.stringify(hit.stamps) === JSON.stringify(sourceStamps(root))) return hit
  const index = buildEditTimeIndex(root, options)
  if (file === indexCachePath(root)) writeEditTimeIndexCache(root, index, file)
  return index
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename && process.argv.includes('--build')) {
  const args = process.argv.slice(2)
  const root = path.resolve(args.includes('--root') ? args[args.indexOf('--root') + 1] || '.' : '.')
  if (args.includes('--background')) {
    const child = spawn(process.execPath, [import.meta.filename, '--build', '--root', root],
      { detached: true, stdio: 'ignore', windowsHide: true })
    child.on('error', () => {}).unref()
  } else safe(() => ensureEditTimeIndexCache(root))
}
