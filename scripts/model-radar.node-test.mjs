import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { require as tsxRequire } from 'tsx/cjs/api'
import { makeTempDir } from './_test-temp.mjs'

const root = path.resolve(import.meta.dirname, '..')
const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const { seededModelKeys } = tsxRequire('./model-radar.ts', import.meta.url)
const models = seededModelKeys('apimart', 'text')
const keys = { APIMART_API_KEY: 'stub-secret', HIGGSFIELD_API_KEY: 'stub-id:stub-secret' }
const sandbox = new URL('./fixtures/model-radar-sandbox.mjs', import.meta.url).href

function run(command, { cache = makeTempDir('model-radar-'), args = [], env = keys } = {}) {
  assert.match(scripts[command] ?? '', /^tsx scripts\/model-[\w-]+\.ts$/, command)
  const entry = scripts[command].split(' ')[1]
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--import', sandbox, entry, ...args], {
    cwd: root, encoding: 'utf8',
    env: { HOME: cache, USERPROFILE: cache, NOMI_REAL_PROFILE_USER_DATA: cache, NOMI_INTAKE_CACHE: cache, ...env },
  })
  if (result.error) throw result.error
  const output = result.stdout + result.stderr
  assert.doesNotMatch(output, /stub-secret/)
  assert.doesNotMatch(output, /PROFILE (lookup|read)/)
  const requests = [...output.matchAll(/^HTTP (.*)$/gm)].map((match) => JSON.parse(match[1]))
  return { status: result.status, output, requests, dir: path.join(cache, 'model-radar') }
}

for (const scenario of ['no credentials', 'new cache', 'fresh receipts', 'expired receipts']) {
  test(`radar:models only reads public indexes with ${scenario}`, () => {
    const cache = makeTempDir('model-radar-')
    const receipts = path.join(cache, 'model-radar', 'liveness.json')
    if (scenario.endsWith('receipts')) {
      const checkedAt = scenario === 'fresh receipts' ? new Date().toISOString() : '2020-01-01T00:00:00Z'
      fs.mkdirSync(path.dirname(receipts))
      fs.writeFileSync(receipts, JSON.stringify({ receipts: models.map(modelKey => ({ vendorKey: 'apimart', modelKey, checkedAt, ok: true })) }))
    }
    const result = run('radar:models', { cache, env: scenario === 'no credentials' ? {} : keys })
    assert.equal(result.status, 0, result.output)
    assert.equal(result.requests.filter(r => r.method === 'POST').length, 0)
    assert.deepEqual(result.requests, [
      { method: 'GET', url: 'https://docs.kie.ai/llms.txt', auth: false },
      { method: 'GET', url: 'https://docs.apimart.ai/llms.txt', auth: false },
    ])
    assert.doesNotMatch(result.output, /RECEIPTS read/)
    assert.equal(fs.existsSync(receipts), scenario.endsWith('receipts'))
    const latest = JSON.parse(fs.readFileSync(path.join(result.dir, 'latest.json'), 'utf8'))
    assert.deepEqual(latest.diffs.map(d => [d.vendor, d.total]), [['kie', 1], ['apimart', 1]])
  })
}

test('authenticated inventory stays GET-only and missing environment keys never fall back to the profile', () => {
  const args = ['--with-authenticated-catalogs', '--no-liveness']
  const missing = run('radar:models', { args, env: {} })
  assert.equal(missing.status, 0, missing.output)
  assert.match(missing.output, /APIMART_API_KEY/)
  assert.match(missing.output, /HIGGSFIELD_API_KEY/)
  assert.equal(missing.requests.length, 2)
  const result = run('radar:models', { args: ['--with-authenticated-catalogs'] })
  assert.equal(result.status, 0, result.output)
  assert.ok(result.requests.every(r => r.method === 'GET'))
  assert.deepEqual(result.requests.filter(r => r.auth).map(r => [r.method, r.url]), [
    ['GET', 'https://api.apimart.ai/v1/models?expand=category&category=chat'],
    ['GET', 'https://api.higgsfield.ai/models'],
  ])
  assert.doesNotMatch(fs.readFileSync(path.join(result.dir, 'latest.json'), 'utf8'), /stub-secret/)
})

function checkDisclosure(text) {
  assert.ok(models.length > 0)
  assert.match(text, new RegExp(`${models.length} 次 POST`))
  for (const model of models) assert.ok(text.includes(model), model)
  assert.ok(Number(text.match(/USD ([\d.]+)/)?.[1]) > 0, text)
}

test('probe discloses requests and estimated cost but refuses without explicit consent', () => {
  const result = run('radar:models:probe')
  assert.equal(result.status, 1, result.output)
  checkDisclosure(result.output)
  assert.match(result.output, /--spend-ok/)
  assert.deepEqual(result.requests, [])
  assert.equal(fs.existsSync(path.join(result.dir, 'liveness.json')), false)
})

test('an offline invocation cannot accidentally consent to spending', () => {
  const result = run('radar:models:probe', { args: ['--offline', '--spend-ok'] })
  assert.equal(result.status, 1, result.output)
  checkDisclosure(result.output)
  assert.deepEqual(result.requests, [])
})

test('a second paid run cannot dispatch while another process owns the receipt lock', () => {
  const cache = makeTempDir('model-probe-')
  const lock = path.join(cache, 'model-radar', 'liveness.json.lock')
  fs.mkdirSync(path.dirname(lock))
  fs.writeFileSync(lock, String(process.pid))
  const result = run('radar:models:probe', { cache, args: ['--spend-ok'] })
  assert.equal(result.status, 1, result.output)
  assert.match(result.output, /收据/)
  assert.deepEqual(result.requests, [])
  assert.equal(fs.readFileSync(lock, 'utf8'), String(process.pid))
})

test('opt-in discloses before sending just the listed probes and reuses weekly receipts', () => {
  const options = { cache: makeTempDir('model-probe-'), args: ['--', '--spend-ok'] }
  const result = run('radar:models:probe', options)
  assert.equal(result.status, 0, result.output)
  checkDisclosure(result.output.split('HTTP ')[0])
  assert.deepEqual(result.requests, models.map(model => ({
    method: 'POST', url: 'https://api.apimart.ai/api/v1/chat/completions', auth: true, model,
  })))
  assert.doesNotMatch(fs.readFileSync(path.join(result.dir, 'liveness.json'), 'utf8'), /stub-secret/)
  const repeat = run('radar:models:probe', options)
  assert.equal(repeat.status, 0, repeat.output)
  assert.match(repeat.output, /最多 0 次 POST.*USD 0\.000000/)
  assert.deepEqual(repeat.requests, [])
})
