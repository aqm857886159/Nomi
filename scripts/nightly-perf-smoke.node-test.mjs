import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadScenarios, validateScenarios } from './perf-scenarios-lib.mjs'
import { parseSmokeRetries, perfSmokePlan, perfSmokePlanFor, runSmokeWithRetry } from './nightly-perf-smoke.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const scenario = (id, extra = {}) => ({ file: `tests/perf/scenarios/${id}.json`, data: { id, ...extra } })

test('夜里该冒烟的清单：普通场景要量；声明需真素材的单列；待测的不在内；设了素材目录的机器照常量', () => {
  const entries = [scenario('plain'), scenario('needs-media', { needsRealMedia: '4K 真素材，不进仓库' }), scenario('later', { measurement: { state: 'pending', reason: '还差夹具' } })]
  const plan = perfSmokePlan(entries, {})
  assert.deepEqual(plan, { runnable: ['plain'], needsRealMedia: ['needs-media'], pending: ['later'] })
  assert.deepEqual(perfSmokePlan(entries, { NOMI_REAL_MEDIA_DIR: '/x' }).runnable, ['plain', 'needs-media'], '本机设了素材目录就照常量，字段不是跳过开关')
})

test('反例：拿一条普通场景故意加上字段，它就出现在「需真素材」一类；去掉后回到正常量', () => {
  const plain = scenario('ordinary')
  assert.deepEqual(perfSmokePlan([plain], {}).needsRealMedia, [])
  const marked = scenario('ordinary', { needsRealMedia: '故意加上，应当被单列' })
  assert.deepEqual(perfSmokePlan([marked], {}), { runnable: [], needsRealMedia: ['ordinary'], pending: [] })
  assert.deepEqual(perfSmokePlan([plain], {}).runnable, ['ordinary'])
})

test('真登记表：每条场景只落在一类里；needsRealMedia 的理由要写明，且脚本真的依赖本机真素材（不能当跳过开关）', () => {
  const entries = loadScenarios(repoRoot)
  const plan = perfSmokePlanFor(repoRoot, {})
  const all = [...plan.runnable, ...plan.needsRealMedia, ...plan.pending]
  assert.equal(new Set(all).size, all.length)
  assert.equal(all.length, entries.length)
  const importsRealMedia = (file, seen = new Set(), depth = 0) => {
    if (seen.has(file) || depth > 4 || !fs.existsSync(file)) return false
    seen.add(file)
    const text = fs.readFileSync(file, 'utf8')
    if (/requireRealMediaAssets|fixtures\/realMedia/.test(text)) return true
    return [...text.matchAll(/from\s+'(\.[^']+)'/g)].some((m) => importsRealMedia(path.resolve(path.dirname(file), m[1]), seen, depth + 1))
  }
  for (const id of plan.needsRealMedia) {
    const { data } = entries.find((entry) => entry.data?.id === id)
    assert.ok(importsRealMedia(path.join(repoRoot, data.script)), `${id} 带 needsRealMedia，但它的脚本链里没有用到本机真素材：别拿这个字段当跳过开关`)
    assert.ok(!data.args.includes('--repo-media'), `${id} 已经用仓库自带素材，不需要本机真素材`)
  }
})

test('登记表校验：needsRealMedia 必须是写了理由的字符串', () => {
  const base = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests/perf/scenarios/inline-whiteboard-drag.json'), 'utf8'))
  const check = (extra) => validateScenarios([{ file: `tests/perf/scenarios/${base.id}.json`, data: { ...base, ...extra } }], { exists: () => true, baselineMode: 'skip' })
  assert.deepEqual(check({}), [])
  assert.ok(check({ needsRealMedia: true }).some((line) => /needsRealMedia/.test(line)))
  assert.ok(check({ needsRealMedia: '' }).some((line) => /needsRealMedia/.test(line)))
})

test('smoke retries: strict bounds and bounded single retry behavior', () => {
  assert.equal(parseSmokeRetries(undefined, true), 0)
  assert.equal(parseSmokeRetries('0', true), 0)
  assert.equal(parseSmokeRetries('1', true), 1)
  assert.equal(parseSmokeRetries('0', false), 0)
  assert.throws(() => parseSmokeRetries('2', true), /0|1/)
  assert.throws(() => parseSmokeRetries('-1', true), /0|1/)
  assert.throws(() => parseSmokeRetries('abc', true), /0|1/)
  assert.throws(() => parseSmokeRetries('1', false), /--smoke/)

  const seen1 = []
  const passFirst = runSmokeWithRetry({
    retries: 1,
    attempt: (n) => { seen1.push(n); return { ok: true, value: 'data-1' } },
  })
  assert.deepEqual(seen1, [1])
  assert.deepEqual(passFirst, { ok: true, value: 'data-1', attempts: 1 })

  const seen2 = []
  const retriedPass = runSmokeWithRetry({
    retries: 1,
    attempt: (n) => { seen2.push(n); return n === 1 ? { ok: false, value: 'err-1' } : { ok: true, value: 'data-2' } },
  })
  assert.deepEqual(seen2, [1, 2])
  assert.deepEqual(retriedPass, { ok: true, value: 'data-2', attempts: 2 })

  const seen3 = []
  const retriedFail = runSmokeWithRetry({
    retries: 1,
    attempt: (n) => { seen3.push(n); return { ok: false, value: `err-${n}` } },
  })
  assert.deepEqual(seen3, [1, 2])
  assert.deepEqual(retriedFail, { ok: false, value: 'err-2', attempts: 2 })

  const seen4 = []
  const noRetry = runSmokeWithRetry({
    retries: 0,
    attempt: (n) => { seen4.push(n); return { ok: false, value: 'err-1' } },
  })
  assert.deepEqual(seen4, [1])
  assert.deepEqual(noRetry, { ok: false, value: 'err-1', attempts: 1 })
  assert.throws(() => runSmokeWithRetry({ retries: 2, attempt: () => ({ ok: true }) }), /0 或 1/)
})
