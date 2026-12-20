import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { MAX_SNAPSHOT_AGE_DAYS, staleSnapshots } from './check-price-snapshot-age.mjs'

const file = (asOf) => ({ schema: 1, vendors: { apimart: { asOf, models: {} } } })
const now = new Date('2026-12-15T00:00:00Z')

test('在 30 天内：没问题', () => {
  assert.deepEqual(staleSnapshots(file('2026-12-14'), now), [])
  assert.deepEqual(staleSnapshots(file('2026-11-15'), now), [])
})

test('超过 30 天：报出哪一家、哪天的（反例：把比较改成 >= 31 或删掉判断 → 这条红）', () => {
  const problems = staleSnapshots(file('2026-11-14'), now)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /apimart.*2026-11-14.*31/)
  assert.equal(MAX_SNAPSHOT_AGE_DAYS, 30)
})

test('日期读不出也是红，不当作新鲜', () => {
  assert.equal(staleSnapshots(file('昨天'), now).length, 1)
  assert.equal(staleSnapshots({ vendors: { apimart: {} } }, now).length, 1)
})

test('仓里这份快照现在的日期是合法的', () => {
  const real = JSON.parse(readFileSync(new URL('../electron/catalog/priceSnapshot.json', import.meta.url), 'utf8'))
  assert.deepEqual(staleSnapshots(real, new Date(`${real.vendors.apimart.asOf}T12:00:00Z`)), [])
})

test('模型级 quoteSource.asOf 同样受 30 天与合法日期约束', () => {
  const withModelDate = (modelAsOf) => ({
    schema: 1,
    vendors: { metaso: { asOf: '2026-12-15', models: { happywan: { billing: 'per-unit', quoteSource: { url: 'https://metaso.cn/api/minimax/v2/credits/estimate', asOf: modelAsOf } } } } },
  })
  assert.deepEqual(staleSnapshots(withModelDate('2026-12-16'), now), [])
  const expired = staleSnapshots(withModelDate('2026-11-14'), now)
  assert.equal(expired.length, 1)
  assert.match(expired[0], /metaso\/happywan.*2026-11-14.*31/)
  assert.equal(staleSnapshots(withModelDate('昨天'), now).length, 1)
  assert.equal(staleSnapshots({ schema: 1, vendors: { metaso: { asOf: '2026-12-15', models: { happywan: { quoteSource: {} } } } } }, now).length, 1)
})
