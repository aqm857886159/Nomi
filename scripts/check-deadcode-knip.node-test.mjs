import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { makeTempDir } from './_test-temp.mjs'

// Run the actual CLI and replace only the installed Knip executable in an isolated directory.
const root = makeTempDir('deadcode-knip')
const script = 'check-deadcode-knip.mjs'
const knip = path.join(root, 'node_modules/knip/bin/knip.js')
fs.mkdirSync(path.join(root, 'scripts'))
fs.mkdirSync(path.dirname(knip), { recursive: true })
fs.copyFileSync(path.join(import.meta.dirname, script), path.join(root, 'scripts', script))
fs.symlinkSync(path.resolve(import.meta.dirname, '../node_modules/zod'), path.join(root, 'node_modules/zod'), 'junction')
fs.writeFileSync(knip, `
  process.stdout.write(process.argv.includes('--production') ? process.env.PRODUCTION_REPORT : process.env.REPORT)
  process.exitCode = Number(process.env.KNIP_STATUS)
`)

const empty = {
  binaries: [], catalog: [], catalogReferences: [], dependencies: [], devDependencies: [],
  duplicates: [], enumMembers: [], exports: [], files: [], namespaceMembers: [],
  optionalPeerDependencies: [], subpaths: [], types: [], unlisted: [], unresolved: [],
}
const item = { name: 'unused' }
const row = { file: 'a.ts', ...empty }
const clean = { issues: [], suppressed: [] }

// A production report has no development-only columns.
const developmentOnly = ['catalog', 'catalogReferences', 'devDependencies', 'subpaths']
const productionRow = Object.fromEntries(Object.entries(row).filter(([key]) => !developmentOnly.includes(key)))

function run(report, status = 0, production = clean) {
  const text = value => typeof value === 'string' ? value : JSON.stringify(value)
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', script)], {
    cwd: root, encoding: 'utf8',
    env: { ...process.env, REPORT: text(report), PRODUCTION_REPORT: text(production), KNIP_STATUS: String(status) },
  })
  assert.ifError(result.error)
  return result
}

test('clean scans pass without Git, owners and suppressed entries are not active findings', () => {
  for (const report of [clean, {
    issues: [{ ...row, owners: [{ name: 'team' }] }],
    suppressed: [{ ...row, exports: [item] }],
  }]) {
    const result = run(report)
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /0 findings/)
  }
})

for (const category of Object.keys(empty)) {
  test(`a single ${category} finding fails and identifies its source`, () => {
    const entries = category === 'duplicates' ? [[item, { name: 'alias' }]] : [item]
    const result = run({ issues: [{ ...row, [category]: entries }], suppressed: [] })
    assert.equal(result.status, 1)
    assert.ok(result.stderr.includes(`a.ts ${category}: unused`), result.stderr)
    if (category === 'duplicates') assert.match(result.stderr, /unused, alias/)
  })
}

test('reports every affected file and category together', () => {
  const result = run({ issues: [
    { ...row, exports: [item], types: [{ name: 'OldType' }] },
    { ...row, file: 'b.ts', files: [{ name: 'b.ts' }] },
  ], suppressed: [] })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /a\.ts exports: unused/)
  assert.match(result.stderr, /a\.ts types: OldType/)
  assert.match(result.stderr, /b\.ts files: b\.ts/)
})

test('product code that only tests still import fails, with the way out', () => {
  const result = run(clean, 0, { issues: [{ ...productionRow, exports: [item] }], suppressed: [] })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /a\.ts exports: unused/)
  assert.match(result.stderr, /@internal/)
})

test('invalid JSON, missing fields, malformed categories and unknown categories fail closed', () => {
  const badRows = [{ files: null }, { types: [{}] }, { exports: undefined }, { newKind: [item] }]
  const badReports = badRows.map(fields => ({ issues: [{ ...row, ...fields }], suppressed: [] }))
  for (const report of ['not JSON', {}, { issues: [] }, ...badReports]) {
    const result = run(report)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Invalid Knip report/)
  }
})

test('Knip execution errors fail even with clean JSON', () => {
  assert.equal(run(clean, 2).status, 1)
})
