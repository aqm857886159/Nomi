import assert from 'node:assert/strict'
import { test } from 'node:test'
import { capacity, PER_LINE_GB, RESERVE_GB } from './line-capacity.mjs'

test('磁盘够、内存够：按「可用减留底，再除每条占盘」给条数，不是固定 3 条', () => {
  const freeGB = RESERVE_GB + PER_LINE_GB * 6 + 0.1
  assert.deepEqual(capacity({ freeGB, memPct: 60 }), { lines: 6, byDisk: 6, memOk: true, limitedBy: null })
})

test('2026-12-20 实况：磁盘可用 9G 时还能开 2 条，卡在磁盘而不是条数', () => {
  assert.equal(capacity({ freeGB: 9, memPct: 65 }).lines, 2)
  assert.equal(capacity({ freeGB: 5.5, memPct: 65 }).limitedBy, 'disk')
})

test('可用内存低于门槛：磁盘再多也一条不开，并点名是内存', () => {
  assert.deepEqual(capacity({ freeGB: 100, memPct: 20 }), { lines: 0, byDisk: 63, memOk: false, limitedBy: 'memory' })
})

test('磁盘已低于留底：不出负数，判 0 条', () => {
  assert.equal(capacity({ freeGB: 3, memPct: 80 }).lines, 0)
})
