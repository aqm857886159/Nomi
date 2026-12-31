import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { validateSamples } from './composer-refs-bench.mjs'
import { landedCards, successfulCards } from './gen-landing-bench.mjs'

test('landing needs exactly the requested unique successful cards with decoded images', () => {
  const card = { id: 'a', status: 'success', ready: true }
  assert.throws(() => landedCards([], 2, []))
  assert.throws(() => landedCards(['a', 'a'], 2, [card, card]))
  for (const change of [{ ready: null }, { ready: false }, { id: 'b' }, { status: 'pending' }]) {
    assert.equal(landedCards(['a'], 1, [{ ...card, ...change }]), false)
  }
  assert.equal(landedCards(['a'], 1, [card]), true)
  assert.equal(successfulCards(['a'], 1, []), false)
  assert.equal(successfulCards(['a'], 1, [card, card]), false)
  assert.equal(successfulCards(['a'], 1, [{ id: 'a', status: 'success' }]), true)
})

test('composer rejects bad runs before launch and incomplete or invalid measurements before writing', () => {
  for (const runs of ['0', '-1', '1.5', 'NaN']) {
    const result = spawnSync(process.execPath, ['tests/perf/composer-refs-bench.mjs', '--runs', runs], { encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /--runs must be a positive integer/)
  }
  const sample = { responseMs: 0, longTasks: 0 }
  assert.throws(() => validateSamples(2, [sample]))
  for (const responseMs of [NaN, Infinity, -1, null]) assert.throws(() => validateSamples(1, [{ ...sample, responseMs }]))
  validateSamples(1, [sample])
})

test('scale summaries only compare and deduplicate within a batch, commit and machine', t => {
  const dir = makeTempDir('scale-reports-')
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const files = [{}, { runs: 3 }, { label: 'other' }, { commit: 'new' }, { machineDetails: { dpr: 2 } }]
    .map(({ runs = 1, ...meta }, i) => {
      const file = path.join(dir, `report-${i}.json`)
      const row = { scenario: i < 2 ? 'drag-nodes-1' : 'pan', scale: 'I60', runs, frameP50Ms: 2, samples: [{ elapsedMs: 100 }] }
      fs.writeFileSync(file, JSON.stringify({ label: 'batch', commit: 'old', machineDetails: { dpr: 1 }, ...meta, results: [row] }))
      return file
    })
  const out = execFileSync(process.execPath, ['tests/perf/summarize-scale-results.mjs', ...files], { encoding: 'utf8' })
  assert.equal(out.match(/^## /gm)?.length, 4)
  assert.ok(!out.includes(files[0]))
  for (const file of files.slice(1)) assert.ok(out.includes(file))
  assert.equal(out.match(/1\.0×/g)?.length, 1)
})
