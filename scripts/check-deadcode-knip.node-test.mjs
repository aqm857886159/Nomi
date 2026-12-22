import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { makeTempDir } from './_test-temp.mjs'

// Run the actual CLI and replace only the installed Knip executable in an isolated checkout.
const root = makeTempDir('deadcode-knip')
const script = 'check-deadcode-knip.mjs'
const baselineFile = path.join(root, 'scripts/deadcode-knip-baseline.json')
const knip = path.join(root, 'node_modules/knip/bin/knip.js')
fs.mkdirSync(path.dirname(baselineFile))
fs.mkdirSync(path.dirname(knip), { recursive: true })
fs.copyFileSync(path.join(import.meta.dirname, script), path.join(root, 'scripts', script))
fs.symlinkSync(path.resolve(import.meta.dirname, '../node_modules/zod'), path.join(root, 'node_modules/zod'), 'junction')
fs.writeFileSync(knip, `
  process.stdout.write(process.env.REPORT)
  process.exitCode = Number(process.env.KNIP_STATUS)
`)

const empty = {
  binaries: [], catalog: [], catalogReferences: [], dependencies: [], devDependencies: [],
  duplicates: [], enumMembers: [], exports: [], files: [], namespaceMembers: [],
  optionalPeerDependencies: [], subpaths: [], types: [], unlisted: [], unresolved: [],
}
const zero = Object.fromEntries(Object.keys(empty).map(key => [key, 0]))
const limits = { ...zero, files: 1, exports: 2, duplicates: 1 }
const item = { name: 'unused' }
const row = { file: 'a.ts', ...empty, exports: [item], duplicates: [[item, { name: 'alias' }]] }
const equal = {
  issues: [
    row,
    { ...empty, file: 'b.ts', exports: [item], owners: [{ name: 'team' }] },
    { ...empty, file: 'unused.ts', files: [{ name: 'unused.ts' }] },
  ],
  suppressed: [row],
}
const mixed = { issues: [{ ...row, exports: [item, { name: 'other' }, { name: 'new' }] }], suppressed: [] }
const lower = { issues: [row], suppressed: [] }

const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
const git = (...args) => execFileSync('git', args, { cwd: root, env })
fs.writeFileSync(baselineFile, JSON.stringify(limits))
git('init', '-q')
git('add', 'scripts/deadcode-knip-baseline.json')
git('-c', 'user.name=fixture', '-c', 'user.email=fixture@example.org', '-c', 'commit.gpgSign=false',
  'commit', '-qm', 'baseline')
git('update-ref', 'refs/remotes/origin/main', 'HEAD')

function run(report, { update = false, status = 0, baseline = limits, baseRef = '' } = {}) {
  fs.writeFileSync(baselineFile, JSON.stringify(baseline))
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', script), ...(update ? ['--update-baseline'] : [])], {
    cwd: root, encoding: 'utf8',
    env: { ...env, KNIP_BASE_REF: baseRef, REPORT: typeof report === 'string' ? report : JSON.stringify(report), KNIP_STATUS: String(status) },
  })
  assert.ifError(result.error)
  return { ...result, saved: JSON.parse(fs.readFileSync(baselineFile, 'utf8')) }
}

test('one extra export fails even if files fall, including during an update', () => {
  for (const update of [false, true]) {
    const result = run(mixed, { update })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /exports.*current 3.*baseline 2/)
    assert.deepEqual(result.saved, limits)
  }
})

test('equal counts pass without a hint, counting duplicate groups and ignoring owners and suppressed rows', () => {
  const result = run(equal)
  assert.equal(result.status, 0, result.stderr)
  assert.doesNotMatch(result.stdout, /--update-baseline/)
})

test('lower counts pass with a tightening hint and only an explicit update writes them', () => {
  const result = run(lower)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /--update-baseline/)
  assert.deepEqual(result.saved, limits)
  const updated = run(lower, { update: true })
  assert.equal(updated.status, 0, updated.stderr)
  assert.deepEqual(updated.saved, { ...zero, exports: 1, duplicates: 1 })
})

test('invalid JSON, missing fields, malformed categories and unknown categories fail closed', () => {
  const badRows = [{ files: null }, { types: [{}] }, { exports: undefined }, { newKind: [item] }]
  const badReports = badRows.map(fields => ({ issues: [{ ...row, ...fields }], suppressed: [] }))
  for (const report of ['not JSON', {}, { issues: [] }, ...badReports]) {
    const result = run(report, { update: true })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Invalid Knip report/)
    assert.deepEqual(result.saved, limits)
  }
})

test('zero ceilings still block growth and a clean report can tighten every count to zero', () => {
  const result = run({ issues: [{ ...row, unlisted: [item] }], suppressed: [] })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /unlisted.*current 1.*baseline 0/)
  const clean = run({ issues: [], suppressed: [] }, { update: true })
  assert.equal(clean.status, 0, clean.stderr)
  assert.deepEqual(clean.saved, zero)
})

test('Knip execution errors fail even with valid JSON', () => {
  const result = run(lower, { update: true, status: 2 })
  assert.equal(result.status, 1)
  assert.deepEqual(result.saved, limits)
})

test('hand-raising the checked-in baseline cannot hide a regression', () => {
  const result = run(mixed, { baseline: { ...limits, exports: 3 } })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /baseline.*exports.*3.*2/)
})

test('an explicit Knip base protects the baseline without origin/main', () => {
  git('update-ref', '-d', 'refs/remotes/origin/main')
  try {
    const result = run(equal, { baseRef: 'HEAD' })
    assert.equal(result.status, 0, result.stderr)
    const raised = run(mixed, { baseRef: 'HEAD', baseline: { ...limits, exports: 3 } })
    assert.equal(raised.status, 1)
    assert.match(raised.stderr, /baseline.*exports.*3.*2/)
  } finally {
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  }
})
