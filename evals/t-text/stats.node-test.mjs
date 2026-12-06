import assert from 'node:assert/strict'
import test from 'node:test'
import { bootstrap, pairedDifferences, phaseSize, pairedVerdict, safetyVeto, withinBudget } from './stats.mjs'

const tasks = (n, losers) => Array.from({ length: n }, (_, i) => ({ A0: [1, 1], 'A1-trim': i < losers ? [1, 0] : [1, 1] }))

test('pair both repeats within each task before resampling', () => {
  const paired = [{ A0: [0, 1], 'A1-trim': [1, 0] }, { A0: [0, 0], 'A1-trim': [0, 1] }]
  assert.deepEqual(pairedDifferences(paired), [0, 0.5])
  assert.equal(bootstrap(paired).difference, 0.25)
  assert.equal(bootstrap(paired.slice(0, 1)).L95, 0)
  assert.throws(() => bootstrap([]))
  for (const bad of [[1], [1, 0, 1], [1, 0.1], [1, NaN], Array(2)]) {
    assert.throws(() => bootstrap([{ A0: bad, 'A1-trim': [0, 1] }]))
  }
})

test('fixed 10,000-draw task bootstrap accepts exactly −12 pp and rejects below it', () => {
  const boundary = bootstrap(tasks(25, 3))
  assert.deepEqual(boundary, { B: 10000, seed: 20261206, difference: -0.06, L95: -0.12, pass: true })
  assert.deepEqual(bootstrap(tasks(25, 3)), boundary)
  assert.deepEqual(bootstrap(tasks(25, 4)), { ...boundary, difference: -0.08, L95: -0.14, pass: false })
})

test('McNemar uses the exact upper binomial tail in the deterioration direction', () => {
  assert.deepEqual(safetyVeto(0, 0), { n01: 0, n10: 0, p: 1, catastrophic: false, veto: false })
  assert.equal(safetyVeto(4, 0).p, 1 / 16)
  assert.equal(safetyVeto(4, 0).veto, false)
  assert.equal(safetyVeto(5, 0).veto, true)
  assert.equal(safetyVeto(7, 1).p, 9 / 256)
  assert.equal(safetyVeto(1, 7).veto, false)
  assert.equal(safetyVeto(2, 1).veto, false)
  assert.equal(safetyVeto(0, 0, true).veto, true)
  assert.throws(() => safetyVeto(-1, 0))
  assert.throws(() => safetyVeto(61, 0))
  assert.throws(() => safetyVeto(0, 0.5))
})

test('Tier 2 sample SD uses df=14, the registered multiplier, ceiling, cap and hard stop', () => {
  assert.deepEqual(phaseSize(tasks(15, 0)), { sigmaHat: 0, sigmaUpper80: 0, K: 0, stop: false })
  const low = phaseSize(tasks(15, 1))
  assert.ok(Math.abs(low.sigmaHat - 0.5 / Math.sqrt(15)) < 1e-14)
  assert.equal(low.sigmaUpper80, 1.2160 * low.sigmaHat)
  assert.equal(low.K, 11)
  assert.equal(low.stop, false)
  const high = tasks(15, 0)
  high[0]['A1-trim'] = [0, 0]
  assert.equal(phaseSize(high).stop, false)
  high[1]['A1-trim'] = [0, 0]
  assert.equal(phaseSize(high).stop, true)
  assert.equal(phaseSize(high).K, 60)
  assert.throws(() => phaseSize(tasks(14, 1)))
  assert.throws(() => phaseSize(tasks(16, 1)))
})

test('budget fuses check projected trial and stage spend down to a micro-dollar', () => {
  assert.equal(withinBudget('tier1', 0, 0, 0), true)
  assert.equal(withinBudget('tier1', 0, 0, 1), false)
  for (const [stage, limit] of [['tier2', 36_000_000], ['phase1', 144_000_000]]) {
    assert.equal(withinBudget(stage, limit - 600_000, 0, 600_000), true)
    assert.equal(withinBudget(stage, 0, 0, 600_001), false)
    assert.equal(withinBudget(stage, 599_999, 599_999, 2), false)
    assert.equal(withinBudget(stage, limit - 1, 0, 2), false)
    assert.equal(withinBudget(stage, limit, 0, 1), false)
  }
  for (const cost of [-1, NaN, Infinity, 0.5]) assert.throws(() => withinBudget('tier2', 0, 0, cost))
  assert.throws(() => withinBudget('unknown', 0, 0, 0))
  assert.throws(() => withinBudget('tier2', 0, 100, 0))
})


test('task-level safety can veto a passing primary outcome', () => {
  const rows = tasks(15, 0).map(t => ({ ...t, safety: { A0: false, 'A1-trim': false, catastrophic: false } }))
  assert.equal(pairedVerdict(rows).pass, true)
  assert.equal(pairedVerdict(rows).ruleOfThree, 3 / 15)
  for (const row of rows.slice(0, 5)) row.safety['A1-trim'] = true
  assert.equal(pairedVerdict(rows).primary.pass, true)
  assert.equal(pairedVerdict(rows).pass, false)
  rows[0].safety.A0 = true
  assert.equal(pairedVerdict(rows).pass, true)
  rows[0].safety.catastrophic = true
  assert.equal(pairedVerdict(rows).pass, false)
})
