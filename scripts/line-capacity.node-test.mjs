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

// 固定磁盘余量为 73 条，隔离 Mac1 实测的 CPU 负载对开线建议的影响。
const mac1 = { freeGB: 115, memPct: 60, cores: 10 }

for (const load1 of [20, 70, 90]) {
  test(`Mac1 回放：10 核、1 分钟负载 ${load1}，磁盘够 73 条也不再开线`, () => {
    const result = capacity({ ...mac1, load1 })
    assert.equal(result.byDisk, 73)
    assert.equal(result.lines, 0)
    assert.equal(result.limitedBy, 'cpu')
  })
}

test('按剩余整核开线，同一负载在不同核数上余量不同', () => {
  assert.deepEqual(capacity({ ...mac1, load1: 3 }), { lines: 7, byDisk: 73, memOk: true, limitedBy: null })
  assert.equal(capacity({ ...mac1, load1: 3, cores: 4 }).lines, 1)
  assert.equal(capacity({ ...mac1, load1: 8.01 }).lines, 1)
  assert.equal(capacity({ ...mac1, load1: 10 }).lines, 0)
})

test('CPU 有余量时，仍受磁盘留底和内存门槛约束', () => {
  const healthy = { ...mac1, load1: 3 }
  assert.equal(capacity({ ...healthy, freeGB: 9 }).lines, 2)
  assert.equal(capacity({ ...healthy, freeGB: 5.5 }).limitedBy, 'disk')
  const lowMem = capacity({ ...healthy, memPct: 20 })
  assert.equal(lowMem.lines, 0)
  assert.equal(lowMem.limitedBy, 'memory')
})
