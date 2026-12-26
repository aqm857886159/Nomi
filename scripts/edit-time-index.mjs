#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { loadConceptRegistry, CONCEPT_OWNERS_DIR } from './concept-registry-lib.mjs'
import { contractsOnDisk } from './contract-files.mjs'
import { FRONTEND_RUNTIME_PACKAGES } from './build-capability-index.mjs'
import { isFixSubject, isRevertOfFix, loadHistory } from './fix-churn.mjs'
import { conceptUnits, selfWrittenUnits } from './fix-churn-units.mjs'
import { readLedger, moveResolver, BOUNDARIES_DIR } from './boundary-owners.mjs'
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
const contractFiles = root => safe(() => [...contractsOnDisk(root)], [])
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
    ...names(root, BOUNDARIES_DIR, '.json').map(n => BOUNDARIES_DIR + '/' + n),
    ...contractFiles(root).map(([, file]) => file)]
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
  return path.join(root, '.claude/cache', 'edit-time-v3-' + id + '.jsonl')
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
  // 合同是立约当天的快照；代码后来搬去哪只读台账（boundary-owners.mjs 的唯一读法），不在这里另拼搬家表。
  const moves = safe(() => moveResolver(readLedger(root)), { follow: () => [], sources: () => [] })
  const origins = targetRel ? moves.sources(targetRel) : []
  const contracts = []
  for (const [name, file] of contractFiles(root).reverse()) {
    if (performance.now() >= deadline) break
    const raw = read(file)
    if (light && targetRel && !raw.includes(targetRel) && !origins.some(file => raw.includes(file)) && !raw.includes('\\')) continue
    const item = safe(() => readContract(JSON.parse(raw), path.basename(name, suffix)))
    if (item) contracts.push(item)
  }
  const targets = new Set([
    ...concepts.flatMap(c => [c.owner, ...c.write_api]).map(d => d.symbol),
    ...contracts.flatMap(c => [...c.doors, ...c.shared_boundaries]).map(d => d.symbol),
    ...routes.flatMap(r => r.wiring.map(anchor => anchor.split('#')[1])),
  ])
  const symbols = light ? {} : safe(() => scanSymbols(root, concepts, targets, memo), {})
  const history = light ? [] : loadHistory(root)
    .filter(c => isFixSubject(c.subject) || isRevertOfFix(c.subject))
  return {
    routes, table, hints, concepts, contracts, ...symbols, history,
    units: [...conceptUnits({ concepts }), ...selfWrittenUnits(json(selfWritten))],
    byConcept: invert(concepts, c => [c.owner.path, ...paths(c.write_api), ...c.allowed_consumers, ...c.derived]),
    byContract: invert(contracts, c => {
      const contract = fixes + '/' + c.slug + suffix
      const refs = [...c.scope_paths.map(path => ({ path })), ...c.doors, ...c.shared_boundaries]
      return [...c.scope_paths, ...paths(c.doors), ...paths(c.shared_boundaries),
        ...refs.flatMap(({ path, symbol }) => moves.follow({ contract, path, symbol }))]
    }),
  }
}

// JSON Lines. The header locates contracts and source records by byte offset.
// Keep the public index shape identical while only decoding the records actually selected.
const perFile = ['byConcept', 'byContract', 'readers', 'neighbours', 'stamps', 'declarations']
function encodeIndex(index) {
  const core = { ...index }
  const rows = []
  let bytes = 0
  function append(value) {
    const line = JSON.stringify(value) + '\n'
    const offset = bytes
    bytes += Buffer.byteLength(line)
    rows.push(line)
    return offset
  }
  const contracts = index.contracts.map(append)
  delete core.contracts
  const columns = perFile.filter(key => index[key])
  const files = Object.create(null)
  for (const key of columns) delete core[key]
  for (const file of new Set(columns.flatMap(key => Object.keys(index[key])))) {
    files[file] = append(columns.map(key => index[key][file]))
  }
  return JSON.stringify({ core, columns, files, contracts, bytes }) + '\n' + rows.join('')
}

function decodeIndex(buffer) {
  const start = buffer.indexOf(10) + 1
  const { core, columns, files, contracts, bytes } = JSON.parse(buffer.toString('utf8', 0, start))
  if (buffer.length !== start + bytes || !Array.isArray(core.concepts) || !columns.includes('byContract')) return null
  const read = offset => JSON.parse(buffer.toString('utf8', start + offset, buffer.indexOf(10, start + offset)))
  const records = new Map()
  const record = offset => {
    if (!records.has(offset)) records.set(offset, read(offset))
    return records.get(offset)
  }
  const lookup = (keys, load) => new Proxy(keys, {
    ownKeys(target) {
      if (Array.isArray(target)) return Reflect.ownKeys(target)
      return Object.keys(target).filter(name => load(record(target[name])) !== undefined)
    },
    get(target, key) {
      const offset = target[key]
      if (!Object.hasOwn(target, key) || key === 'length') return offset
      return load(record(offset))
    },
  })
  core.contracts = lookup(contracts, row => row)
  columns.forEach((key, i) => { core[key] = lookup(files, row => row[i] ?? undefined) })
  return core
}

export function readEditTimeIndexCache(root, file = indexCachePath(root)) {
  return safe(() => decodeIndex(fs.readFileSync(file)), null)
}

export function writeEditTimeIndexCache(root, index, file = indexCachePath(root)) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.' + process.pid
  fs.writeFileSync(tmp, encodeIndex(index))
  fs.renameSync(tmp, file)
  return index
}

export function ensureEditTimeIndexCache(root, options) {
  const file = indexCachePath(root)
  const hit = readEditTimeIndexCache(root, file)
  if (hit?.stamps) {
    const current = sourceStamps(root)
    if (Object.keys(current).length === Object.keys(hit.stamps).length
      && Object.entries(current).every(([name, stamp]) => hit.stamps[name] === stamp)) return hit
  }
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
