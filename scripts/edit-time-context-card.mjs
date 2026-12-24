import fs from 'node:fs'
import path from 'node:path'
import { directionMessage } from './fix-churn.mjs'
import { hasSymbolDeclaration } from './docs-index-lib.mjs'
import { createRequire } from 'node:module'
import { selectFocusedTargets } from './test-focused.mjs'
import { matchesScope, normalizePath } from './edit-time-index.mjs'

export const MAX_COMBINED_BYTES = 2560
export const hookOutput = message => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: message } })
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
const location = ({ path: file, symbol }) => file + (symbol ? '#' + symbol : '')
const unique = values => [...new Set(values.filter(Boolean))]
const at = (index, file) => (index.byContract[file] ?? []).map(id => index.contracts[id])
const direct = (c, file) => [...c.doors, ...c.shared_boundaries].some(d => d.path === file)
const recurring = c => new Set(c.doors.map(d => d.path)).size >= 2 ? (c.recurrence_of ? 2 : 1) : 0

function historyFor(index, exact, concepts, verified) {
  const found = new Map(exact.map(c => [c.slug, c]))
  const boundaries = [...exact.flatMap(c => c.shared_boundaries), ...concepts.map(c => c.owner)]
  for (const boundary of exact.length >= 3 ? [] : boundaries) {
    if (!verified(boundary)) continue
    for (const c of at(index, boundary.path)) {
      if (c.shared_boundaries.some(b => location(b) === location(boundary))) found.set(c.slug, c)
    }
  }
  return [...found.values()].sort((a, b) => Number(exact.includes(b)) - Number(exact.includes(a))
    || compare(b.date, a.date) || recurring(b) - recurring(a) || compare(a.slug, b.slug))
}

function phrase(text) {
  const words = String(text ?? '').trim().split(/[。；\n]|[.!?]\s/)[0].match(/[\w./#$-]+|[^\s]/gu) ?? []
  let result = ''
  for (const word of words) {
    const next = result + (/\w$/.test(result) && /^\w/.test(word) ? ' ' : '') + word
    if (Buffer.byteLength(next) > 88) return result ? result + '…' : ''
    result = next
  }
  return result
}

function summarize(c) {
  const problem = phrase(c.problem_type)
  const cause = phrase(c.class_root)
  return c.slug + (problem ? ' · ' + problem : '') + (cause ? '（' + cause + '）' : '')
}

function role(c, file) {
  if (c.owner.path === file) return '主人'
  if (c.write_api.some(d => d.path === file)) return '写口'
  if (c.allowed_consumers.includes(file)) return '共享消费者'
  return null
}

function selectLocations({ file, exists, index, exact, concepts, present, verified, current }) {
  const candidates = new Map()
  const anchors = new Map()
  // Prefer a surviving boundary used directly by this file over historical co-occurrence.
  const linked = d => d.path === file || index.readers?.[d.path]?.some(reader =>
    reader.path === file && reader.symbols.includes(d.symbol))
  const add = (d, tier, label, source, main = false) => {
    if (!d?.path || (!main && d.path === file) || /\.(?:test|spec|node-test)\./.test(d.path)) return
    if (d.symbol && (!anchors.has(d.path) || main)) anchors.set(d.path, d)
    const key = main && d.path === file ? location(d) : d.path
    const boundary = main && linked(d) ? 2 : main ? 1 : 0
    const prev = candidates.get(key)
    if (prev && prev.tier < tier) return
    if (!prev || prev.tier > tier) candidates.set(key, { ...d, tier, label, boundary, sources: new Set() })
    const entry = candidates.get(key)
    entry.sources.add(source)
    if (boundary > entry.boundary || (main && boundary === entry.boundary && compare(d.symbol, entry.symbol) < 0)) {
      Object.assign(entry, d, { boundary, label })
    }
  }
  for (const c of exact) {
    const tier = direct(c, file) ? 1 : 2
    for (const b of c.shared_boundaries) add(b, tier, '共同边界', c.slug, true)
    for (const d of c.doors) add(d, tier, d.kind === 'write' ? '写入口' : '共用入口', c.slug)
  }
  for (const c of concepts) {
    const label = exists ? '概念主人（本处为' + (role(c, file) ?? '核对禁推导符号') + '）' : '可复用主人'
    add(c.owner, 3, label, c.subject, true)
    if (!exists) continue
    const owner = candidates.get(c.owner.path === file ? location(c.owner) : c.owner.path)
    if (owner && owner.tier < 3) owner.label = label
    for (const d of c.write_api) add(d, 3, '写口', c.subject)
    for (const path of c.allowed_consumers) add({ path }, 3, '共享消费者', c.subject)
    if (exact.some(hit => direct(hit, file) && hit.doors.some(d => d.path !== file))) continue
    for (const source of [c.owner, ...c.write_api]) {
      for (const reader of index.readers?.[source.path] ?? []) {
        if (reader.symbols.includes(source.symbol) && current(reader.path)) add(reader, 4, '引用', c.subject)
      }
      for (const contract of at(index, source.path)) {
        if (contract.shared_boundaries.some(b => location(b) === location(source))) {
          for (const d of contract.doors) add(d, 4, '共用入口', contract.slug)
        }
      }
    }
  }
  if (exists && (exact.length || concepts.length) && current(file)) {
    for (const reader of index.readers?.[file] ?? []) if (current(reader.path)) add(reader, 4, '引用', file)
  }
  const ranked = [...candidates.values()].sort((a, b) => a.tier - b.tier || b.boundary - a.boundary
    || b.sources.size - a.sources.size || compare(location(a), location(b)))
  const lines = []
  let bytes = 0
  const strong = ranked.some(row => row.tier === 1 && present(row.path))
  for (const row of ranked) {
    if ((strong && row.tier === 2) || !present(row.path)) continue
    const alt = anchors.get(row.path)
    const anchor = verified(row) ? row : alt && verified(alt) && alt
    const line = row.label + ' ' + (anchor ? location(anchor) : row.path)
    lines.push(line)
    bytes += Buffer.byteLength(line)
    if (bytes > MAX_COMBINED_BYTES) break
  }
  return lines
}

function verification({ root, file, exists, concepts, history, route, table, present, neutral }) {
  const focused = selectFocusedTargets(exists ? [file] : [], root)
  const directTests = [...focused.vitest, ...focused.node]
  if (neutral) return directTests.filter(present)
  const tests = unique([
    ...concepts.map(c => c.parity_test), ...history.flatMap(c => c.invariant_owner_layer.tests),
    ...directTests, ...history.flatMap(c => c.regression_tests), normalizePath(route?.test),
  ]).filter(present).sort((a, b) => Number(b.includes('.class.test.')) - Number(a.includes('.class.test.')))
  const requirements = table.categories.flatMap(({ label, id }) => {
    const evidence = (table.rules[id]?.evidence ?? []).filter(e => e.when === 'pr').map(e => e.id)
    return [label + (evidence.length ? ' · ' + evidence.join('、') : '')]
  })
  return [...tests, ...requirements, ...focused.elsewhere.map(({ script }) => 'pnpm run ' + script), ...focused.related.map(target => 'vitest related --run ' + target)]
}

function fit({ hotEntry, locations, neighbours, hints, history, tests }) {
  let direction = hotEntry?.hot ? directionMessage([hotEntry]) : ''
  function render() {
    const section = (name, rows) => rows.length && '【' + name + '】\n' + rows.join('\n')
    return [direction, section('主人与联动', [...locations, ...hints, ...neighbours]),
      section('旧案', history), section('必跑', tests)].filter(Boolean).join('\n')
  }
  const fits = () => Buffer.byteLength(hookOutput(render()), 'utf8') <= MAX_COMBINED_BYTES
  for (const [rows, keep] of [[neighbours, 0], [hints, 0], [history, 1], [locations, 1]]) {
    while (rows.length > keep && !fits()) rows.pop()
  }
  if (!fits() && direction) {
    direction = '【方向检查】先做类根因复盘 docs/engineering/direction-check-template.md，提交 fix 附 Direction-Check: <复盘路径>'
  }
  while (tests.length > 1 && !fits()) tests.pop()
  return fits() ? render() : ''
}

export function buildEditTimeContextCard({ targetRel, exists, hotEntry, root, index, registries }) {
  const file = normalizePath(targetRel, root)
  if (!file) return ''
  const files = new Map()
  const present = name => {
    if (!name || normalizePath(name) !== name) return false
    if (!files.has(name)) {
      const absolute = path.join(root, name)
      files.set(name, fs.existsSync(absolute) && fs.statSync(absolute, { throwIfNoEntry: false }))
    }
    return files.get(name)?.isFile?.() ?? false
  }
  const current = name => {
    if (!present(name)) return false
    const { mtimeMs, size, ino } = files.get(name)
    return index.stamps?.[name] === [mtimeMs, size, ino].join('/')
  }
  const checked = new Map()
  const verified = d => {
    if (!d.symbol || !present(d.path)) return false
    if (current(d.path)) {
      return index.declarations[d.path].includes(d.symbol)
    }
    const key = location(d)
    if (!checked.has(key)) checked.set(key, hasSymbolDeclaration(path.join(root, d.path), d.symbol))
    return checked.get(key)
  }
  const exact = exists ? at(index, file) : []
  const concepts = (index.byConcept[file] ?? []).map(i => index.concepts[i])
    .filter(c => !c.derived.includes(file) || current(file) || role(c, file))
  if (!exists) {
    for (const c of index.concepts) {
      if (!concepts.includes(c) && c.allowed_consumers.some(scope => matchesScope(file, scope))) concepts.push(c)
    }
  }
  const history = exists ? historyFor(index, exact, concepts, verified).slice(0, 3) : []
  const route = index.routes.find(r => matchesScope(file, r.scope))
  const neighbours = exists && !exact.length && !concepts.length && current(file)
    ? unique(index.neighbours?.[file] ?? []).filter(current).sort().map(f => '同目录引用 ' + f) : []
  const rules = registries?.routing ?? index.table ?? {}
  let inferred = { categories: [] }
  try {
    // The routing library reads the design template on import. Probe repos may not have docs.
    const { inferRoutes } = createRequire(import.meta.url)('./pr-judgement-lib.mjs')
    inferred = inferRoutes([{ path: file, status: exists ? 'M' : 'A' }], '', rules)
  } catch { /* invalid routing data */ }
  const neutral = exists && !exact.length && !concepts.length && !route && !neighbours.length && !inferred.fourClass
  const table = { ...inferred, rules: rules.categories ?? {} }
  const tests = verification({ root, file, exists, concepts, history, route, table, present, neutral })
  const locations = selectLocations({ file, exists, index, exact, concepts, present, verified, current })
  const hints = []
  if (route) {
    const boundary = [route.name, route.ipc && 'IPC/边界 ' + route.ipc, route.contract && '合同 ' + route.contract]
    hints.push(boundary.filter(Boolean).join(' · '))
    for (const item of unique(route.wiring)) {
      const [path, symbol] = item.split('#')
      if (normalizePath(path) && verified({ path, symbol }) && !locations.some(line => line.endsWith(' ' + item))) hints.push('接线 ' + item)
    }
  }
  if (!exists) {
    for (const hint of index.hints) {
      if (hint.scopes.some(s => matchesScope(file, s))) hints.push(hint.packages.join('、') + ' · ' + hint.id)
    }
  }
  return fit({ hotEntry, locations, neighbours, hints, history: history.map(summarize), tests })
}
