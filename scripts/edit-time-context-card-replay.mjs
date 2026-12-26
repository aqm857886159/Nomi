#!/usr/bin/env node
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { makeTempDir } from './_test-temp.mjs'
import { contractsOnDisk } from './contract-files.mjs'
import { ensureEditTimeIndexCache, readEditTimeIndexCache } from './edit-time-index.mjs'
import { decideEditTimeReminder } from './edit-time-reminder.mjs'

const repo = path.resolve(import.meta.dirname, '..')
const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'scripts/fixtures/edit-time-context-card-replay-37.json')))
const { audit, cases } = manifest
const categories = ['siblings', 'history', 'tests']
const run = (cwd, bin, args, options = {}) => execFileSync(bin, args, {
  cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 32 * 1024 * 1024, ...options,
})
const git = (cwd, ...args) => run(cwd, 'git', args).trim()
const oldSource = name => run(repo, 'git', ['show', audit.baseline + ':scripts/' + name])
const reminder = 'edit-time-reminder.mjs'
const old = oldSource(reminder)
const current = fs.readFileSync(path.join(repo, 'scripts', reminder), 'utf8')
const sample = cases[0]
const pointers = [...sample.expected_siblings, sample.slug, ...sample.expected_tests]
const payload = file => ({ tool_name: 'Edit', tool_input: { file_path: file } })

// Keep a single private Git checkout. Only the measurement tools stay fixed across snapshots.
// All production sources, tests, lookup data and the old boundary ledger come from the tested tree.
function checkout(tools = false) {
  const root = makeTempDir('edit-replay')
  git(repo, 'clone', '--quiet', '--shared', '--no-checkout', repo, root)
  git(root, 'sparse-checkout', 'set', '--no-cone', '/src/', '/electron/', '/package.json',
    '/docs/engineering/', '/docs/fixes/', '/docs/ARCHITECTURE-NOW.md', '/tests/',
    '/scripts/**/*.node-test.*', '/scripts/**/*.test.*')
  git(root, 'checkout', '-q', '--detach', 'HEAD')
  if (!tools) return root
  const scripts = path.join(root, 'scripts')
  fs.mkdirSync(scripts, { recursive: true })
  for (const name of fs.readdirSync(path.join(repo, 'scripts'))) {
    if (name.endsWith('.node-test.mjs') || name === reminder || name === 'build-capability-index.mjs') continue
    if (/\.[cm]js$/.test(name)) fs.copyFileSync(path.join(repo, 'scripts', name), path.join(scripts, name))
  }
  for (const name of ['lib', 'claude-hooks', 'packaging']) {
    fs.cpSync(path.join(repo, 'scripts', name), path.join(scripts, name), {
      recursive: true, filter: file => !/\.(?:node-test|test)\./.test(file),
    })
  }
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(root, 'node_modules'), 'dir')
  fs.writeFileSync(path.join(scripts, 'build-capability-index.mjs'), oldSource('build-capability-index.mjs'))
  return root
}

function readiness(root) {
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true })
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root, WORKERS_CI: '1' }
  const script = path.join(root, 'scripts/claude-hooks/edit-time-index-warm.sh')
  const saved = path.join(root, 'warm.sh')
  fs.renameSync(script, saved)
  for (const name of ['package.json', '.claude/settings.json', 'scripts/git-hooks.json']) {
    fs.writeFileSync(path.join(root, name), run(repo, 'git', ['show', audit.baseline + ':' + name]))
  }
  fs.writeFileSync(path.join(root, 'scripts', reminder), old)
  run(root, 'pnpm', ['run', 'postinstall'], { env })
  const before = Boolean(readEditTimeIndexCache(root))
  fs.renameSync(saved, script)
  for (const name of ['package.json', '.claude/settings.json', 'scripts/git-hooks.json']) {
    fs.copyFileSync(path.join(repo, name), path.join(root, name))
  }
  fs.writeFileSync(path.join(root, 'scripts', reminder), current)
  const settings = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json')))
  const warm = settings.hooks.SessionStart.flatMap(group => group.hooks).find(h => h.command.includes('edit-time-index-warm.sh'))
  const start = performance.now()
  run(root, 'pnpm', ['run', 'postinstall'], { env })
  const installed = Boolean(readEditTimeIndexCache(root)?.readers)
  run(root, 'sh', ['-c', warm.command], { env })
  const result = decideEditTimeReminder(payload(sample.trigger_file), { root })
  const ready = installed && result.cacheReady
  console.log('postinstall + SessionStart (desktop downloads skipped)', { installed, ready, ms: Math.round(performance.now() - start) })
  assert.ok(ready && pointers.every(p => result.message.includes(p)))
  return [Number(before), Number(ready)]
}

function measure(root, file, source, env) {
  const entry = path.join(root, 'scripts', reminder)
  // Bind both versions to the same fixed tools, never import future tests or contracts.
  const base = pathToFileURL(path.join(env.REPLAY_TOOLS, 'scripts')).href
  fs.writeFileSync(entry, source.replaceAll("from './", "from '" + base + "/"))
  const input = JSON.stringify(payload(file))
  const start = performance.now()
  const out = run(root, 'bash', [path.join(repo, 'scripts/claude-hooks/edit-time-reminder.sh')], { env, input })
  const ms = performance.now() - start
  fs.unlinkSync(entry)
  const message = out ? JSON.parse(out).hookSpecificOutput.additionalContext : ''
  if (source === current) assert.ok(Buffer.byteLength(out) <= 2560)
  return { message, ms, bytes: Buffer.byteLength(message) }
}

function replay(root, group, sha, rows, memo) {
  git(root, 'checkout', '-q', '--detach', sha)
  assert.equal(git(root, 'rev-parse', 'HEAD'), sha)
  const timestamp = git(root, 'show', '-s', '--format=%ct', 'HEAD')
  const clock = path.join(root, '.replay-clock.mjs')
  fs.writeFileSync(clock, 'Date.now = () => ' + timestamp + '000\n')
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root, GIT_TEST_DATE_NOW: timestamp,
    NODE_OPTIONS: '--import=' + JSON.stringify(clock) }
  const start = performance.now()
  process.env.GIT_TEST_DATE_NOW = timestamp
  const index = ensureEditTimeIndexCache(root, { memo })
  assert.ok(index.readers && index.contracts.length)
  const cold = performance.now() - start
  const results = []
  const now = Date.now
  try {
    Date.now = () => Number(timestamp) * 1000
    for (const row of rows) {
      const file = row.trigger_file
      assert.ok(fs.existsSync(path.join(root, file)), file)
      const visible = {}
      for (const kind of categories) {
        visible[kind] = row['expected_' + kind].filter(name => fs.existsSync(path.join(root,
          kind === 'history' ? contractsOnDisk(root).get('docs/fixes/' + name + '.root-cause.json') ?? 'docs/fixes/' + name : name)))
        if (group === 'pre_fix' || sha === audit.baseline) assert.deepEqual(visible[kind], row['visible_at_' + group][kind])
      }
      const before = measure(root, file, old, env)
      const after = measure(root, file, current, env)
      const decision = decideEditTimeReminder(payload(file), { root })
      assert.ok(decision.cacheReady)
      assert.equal(decision.message, after.message, row.slug)
      results.push({ row, sha, visible, before, after, elapsed: decision.elapsedMs, cold })
      if (row === sample || row === cases[1]) {
        const counts = [before, after].map(m => pointers.filter(p => m.message.includes(p)).length)
        console.log(group, row.slug, 'four pointers Old/New', counts.join(' → '), 'visible', pointers.filter(p => Object.values(visible).flat().includes(p)).length)
        if (row === sample && group === 'baseline') assert.deepEqual(counts, [0, 4])
        if (row === cases[1] && group === 'pre_fix') assert.equal(counts[1], 4)
      }
    }
  } finally { Date.now = now }
  return results
}

const quantile = (values, q) => values.sort((a, b) => a - b)[Math.ceil(values.length * q) - 1]
function report(group, results, ready) {
  console.log('\n' + group + ' · ' + results.length + ' cases')
  console.log('| metric | Old | New | Δ |')
  console.log('| --- | ---: | ---: | ---: |')
  const regression = []
  const scores = []
  for (const kind of categories) {
    const seen = new Set()
    const invisible = new Set()
    let before = 0
    let after = 0
    for (const r of results) {
      for (const expected of r.row['expected_' + kind]) {
        const key = [r.sha, r.row.trigger_file, expected].join(':')
        if (!r.visible[kind].includes(expected)) { invisible.add(key); continue }
        if (seen.has(key)) continue
        seen.add(key)
        const hit = m => m.message.split(/[\s#（）、]+/u).includes(expected)
        before += Number(hit(r.before))
        after += Number(hit(r.after))
        if (hit(r.before) && !hit(r.after)) regression.push([r.row.slug, kind, expected].join(' · '))
      }
    }
    scores.push([kind.replace(/s$/, '') + '_recall', before, after, seen.size, invisible.size])
  }
  for (const [name, a, b, n] of scores) {
    console.log(n ? '| ' + name + ' | ' + a + '/' + n + ' | ' + b + '/' + n + ' | ' + ((b-a)*100/n).toFixed(2) + ' pp |'
      : '| ' + name + ' | N/A | N/A | N/A |')
  }
  for (const [name, key, q] of [['median_bytes', 'bytes', .5], ['max_bytes', 'bytes', 1], ['p95_ms', 'ms', .95]]) {
    const [a, b] = ['before', 'after'].map(side => quantile(results.map(r => r[side][key]), q))
    console.log('| ' + name + ' | ' + a.toFixed(1) + ' | ' + b.toFixed(1) + ' | ' + (b-a).toFixed(1) + ' |')
  }
  console.log('| cache_ready_before_first_edit (isolated) | ' + ready[0] + '/1 | ' + ready[1] + '/1 | ' + (ready[1]-ready[0])*100 + ' pp |')
  console.log('Invisible (excluded):', scores.map(([name,,,, count]) => name + '=' + count).join(', '))
  console.log('New cold build p95_ms', Math.round(quantile(results.map(r => r.cold), .95)),
    'cached decision p95_ms', Math.round(quantile(results.map(r => r.elapsed), .95)),
    'over 150ms', results.filter(r => r.elapsed > 150).length)
  console.log('Recall regressions:', regression.length, regression.join('\n'))
}

function main() {
  assert.equal(new Set(cases.map(row => row.slug)).size, 37)
  const tools = checkout(true)
  const ready = readiness(tools)
  process.env.REPLAY_TOOLS = tools
  const root = checkout()
  const memo = new Map()
  const base = git(repo, 'rev-parse', 'HEAD')
  console.log('Frozen Old', audit.baseline, 'baseline', base)
  report('baseline', replay(root, 'baseline', base, cases, memo), ready)
  const results = []
  for (const row of cases) {
    assert.equal(git(repo, 'rev-parse', row.fix_sha + '^1'), row.pre_fix_sha)
    results.push(...replay(root, 'pre_fix', row.pre_fix_sha, [row], memo))
    console.error(results.length + '/37', row.slug)
  }
  report('pre_fix', results, ready)
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) main()
