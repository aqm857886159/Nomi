import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { require as tsxRequire } from 'tsx/cjs/api'
import { makeTempDir } from './_test-temp.mjs'

const root = path.resolve(import.meta.dirname, '..')
const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const { seededChatModels } = tsxRequire('./model-radar.ts', import.meta.url)
const roster = seededChatModels('apimart')
const models = roster.map(model => model.modelKey)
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
  const output = result.stdout + result.stderr.replace(/^.*ExperimentalWarning: SQLite.*\n/gm, '')
  assert.doesNotMatch(output, /stub-secret|stub-id|second-fragment|invalid header value/i)
  assert.ok(!output.includes(cache), 'CLI disclosed the host cache directory')
  assert.doesNotMatch(output, /PROFILE (lookup|read)/)
  const requests = [...output.matchAll(/^HTTP (.*)$/gm)].map((match) => {
    const { redirect, ...request } = JSON.parse(match[1])
    assert.equal(redirect, 'error', request.url)
    return request
  })
  return { status: result.status, signal: result.signal, output, requests, dir: path.join(cache, 'model-radar') }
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
  assert.deepEqual(result.requests.filter(r => r.auth), [
    { method: 'GET', url: 'https://api.apimart.ai/v1/models?expand=category&category=chat', auth: 'exact' },
    { method: 'GET', url: 'https://api.higgsfield.ai/models', auth: 'exact' },
  ])
  assert.doesNotMatch(fs.readFileSync(path.join(result.dir, 'latest.json'), 'utf8'), /stub-secret/)
})

for (const [scenario, echo, apimartKey = 'other-key'] of [
  ['full credential', String.raw`\u0073tub-id:\u0073tub-secret`],
  ['id alone', String.raw`\u0073tub-id`],
  ['secret alone', String.raw`\u0073tub-secret`],
  ['another catalog key', String.raw`\u006Fther-key`],
  ['key formed by JSON serialization', String.raw`other\u000akey`, String.raw`other\nkey`],
]) {
  test(`escaped Higgsfield title fails only that catalog before any output: ${scenario}`, () => {
    const catalog = `{"items":[{"slug":"fixture","title":"Example ${echo}"}],"padding":"${'x'.repeat(200)}"}`
    assert.doesNotMatch(catalog, /stub-secret|stub-id/)
    assert.ok(!catalog.includes(apimartKey))
    const result = run('radar:models', {
      args: ['--with-authenticated-catalogs'],
      env: { ...keys, APIMART_API_KEY: apimartKey, HIGGSFIELD_CATALOG: catalog },
    })
    assert.equal(result.status, 0, result.output)
    const latest = fs.readFileSync(path.join(result.dir, 'latest.json'), 'utf8')
    assert.doesNotMatch(result.output + latest, /stub-secret|stub-id/)
    assert.ok(!(result.output + latest).includes(apimartKey))
    const { failures, diffs } = JSON.parse(latest)
    assert.deepEqual(failures, [{ vendor: 'higgsfield', error: '目录回显凭据，已丢弃响应。' }])
    assert.deepEqual(diffs.map(d => d.vendor), ['kie', 'apimart', 'apimart-llm'])
  })
}

test('a key matching only the final report blocks latest.json and every baseline', () => {
  const cache = makeTempDir('model-baseline-')
  const result = run('radar:models', {
    cache, args: ['--update-baseline'], env: { APIMART_API_KEY: '"apimartDocumentationMissing"' },
  })
  assert.equal(result.status, 1, result.output)
  assert.match(result.output, /目录回显凭据，已丢弃响应。/)
  assert.equal(fs.existsSync(path.join(result.dir, 'latest.json')), false)
  assert.deepEqual(fs.readdirSync(cache).filter(file => file.endsWith('.json')), [])
})

test('--update-baseline refuses an echo present only in a covered model’s serialized snapshot', () => {
  const cache = makeTempDir('model-baseline-')
  const args = ['--with-authenticated-catalogs', '--update-baseline']
  // Only the serialized snapshot contains the literal backslash-n. The raw catalog
  // uses a Unicode escape, the decoded title a newline, and the diff omits this model.
  const catalog = String.raw`{"items":[{"slug":"flux2","title":"other\u000akey"}],"padding":"${'x'.repeat(200)}"}`
  const env = { ...keys, HIGGSFIELD_CATALOG: catalog }
  const blocked = run('radar:models', { cache, args, env: { ...env, APIMART_API_KEY: String.raw`other\nkey` } })
  assert.equal(blocked.status, 1, blocked.output)
  assert.match(blocked.output, /目录回显凭据，已丢弃响应。/)
  assert.doesNotMatch(blocked.output, /other\\nkey/)
  assert.equal(fs.existsSync(path.join(blocked.dir, 'latest.json')), false)
  assert.deepEqual(fs.readdirSync(cache).filter(file => file.endsWith('.json')), [])

  const allowed = run('radar:models', { cache, args, env })
  assert.equal(allowed.status, 0, allowed.output)
  const { diffs } = JSON.parse(fs.readFileSync(path.join(allowed.dir, 'latest.json'), 'utf8'))
  const covered = diffs.find(d => d.vendor === 'higgsfield')
  assert.equal(covered.total, 1)
  assert.deepEqual([...covered.added, ...covered.uncovered], [])
  const { entries } = JSON.parse(fs.readFileSync(path.join(cache, 'higgsfield.json'), 'utf8'))
  assert.equal(entries[0].title, 'other\nkey')
})

function checkDisclosure(text) {
  assert.ok(models.length > 0)
  assert.match(text, new RegExp(`${models.length} 次 POST`))
  for (const model of models) assert.ok(text.includes(model), model)
  const microUsd = roster.reduce((sum, { tokenPricing: p }) => sum + 16 * p.inputPerMTokUsd + p.outputPerMTokUsd, 0)
  assert.equal(text.match(/USD ([\d.]+)/)?.[1], (microUsd / 1_000_000).toFixed(6))
}

test('probe discloses requests and estimated cost but refuses without explicit consent', () => {
  const result = run('radar:models:probe')
  assert.equal(result.status, 1, result.output)
  checkDisclosure(result.output)
  assert.match(result.output, /--spend-ok/)
  assert.deepEqual(result.requests, [])
  assert.equal(fs.existsSync(path.join(result.dir, 'liveness.json')), false)
})

for (const args of [['--help'], ['--dry-run'], ['--spend-ok=true'], ['--offline', '--spend-ok']]) {
  test(`probe rejects ${args.join(' ')} as consent`, () => {
    const result = run('radar:models:probe', { args })
    assert.equal(result.status, 1, result.output)
    checkDisclosure(result.output)
    assert.deepEqual(result.requests, [])
    assert.equal(fs.existsSync(path.join(result.dir, 'liveness.json')), false)
  })
}

test('another process holding BEGIN EXCLUSIVE prevents receipt reads and POSTs until close', () => {
  const cache = makeTempDir('model-probe-')
  const options = { cache, args: ['--spend-ok'] }
  const file = path.join(cache, 'model-radar', 'liveness.json')
  fs.mkdirSync(path.dirname(file))
  fs.writeFileSync(file, '{"receipts":[]}')
  const holder = new DatabaseSync(`${file}.lock.sqlite`)
  try {
    holder.exec('BEGIN EXCLUSIVE; CREATE TABLE held (id INTEGER);')
    const blocked = run('radar:models:probe', options)
    assert.equal(blocked.status, 1, blocked.output)
    assert.match(blocked.output, /无法独占探活收据，未发送请求。/)
    assert.doesNotMatch(blocked.output, /RECEIPTS read/)
    assert.deepEqual(blocked.requests, [])
  } finally {
    holder.close()
  }
  const resumed = run('radar:models:probe', options)
  assert.equal(resumed.status, 0, resumed.output)
  assert.deepEqual(resumed.requests.map(r => r.model), models)
})

test('opt-in discloses before sending just the listed probes and reuses weekly receipts', () => {
  const options = { cache: makeTempDir('model-probe-'), args: ['--', '--spend-ok'] }
  const result = run('radar:models:probe', options)
  assert.equal(result.status, 0, result.output)
  checkDisclosure(result.output.split('HTTP ')[0])
  assert.deepEqual(result.requests, models.map(model => ({
    method: 'POST', url: 'https://api.apimart.ai/api/v1/chat/completions', auth: 'exact', model,
  })))
  assert.doesNotMatch(fs.readFileSync(path.join(result.dir, 'liveness.json'), 'utf8'), /stub-secret/)
  const repeat = run('radar:models:probe', options)
  assert.equal(repeat.status, 0, repeat.output)
  assert.match(repeat.output, /最多 0 次 POST.*USD 0\.000000/)
  assert.deepEqual(repeat.requests, [])
})

for (const [scenario, env] of [
  ['invalid keys', { APIMART_API_KEY: 'stub-secret\r\nsecond-fragment', HIGGSFIELD_API_KEY: 'stub-id:stub-secret\n' }],
  ['fetch echoes valid keys in an exception', { ...keys, THROW_HEADER_ERROR: '1' }],
]) {
  test(`no credential or header error reaches either CLI or report when ${scenario}`, () => {
    const catalog = run('radar:models', { args: ['--with-authenticated-catalogs'], env })
    const probe = run('radar:models:probe', { args: ['--spend-ok'], env })
    assert.equal(catalog.status, 0, catalog.output)
    assert.equal(probe.status, 0, probe.output)
    const latest = fs.readFileSync(path.join(catalog.dir, 'latest.json'), 'utf8')
    const liveness = fs.readFileSync(path.join(probe.dir, 'liveness.json'), 'utf8')
    assert.doesNotMatch(latest + liveness, /stub-secret|stub-id|second-fragment|invalid header value/i)
    assert.deepEqual(JSON.parse(latest).failures.map(f => f.vendor), ['apimart-llm', 'higgsfield'])
    const receipts = JSON.parse(liveness).receipts
    assert.equal(receipts.length, models.length)
    assert.equal(catalog.requests.length, env.THROW_HEADER_ERROR ? 4 : 2)
    assert.equal(probe.requests.length, env.THROW_HEADER_ERROR ? models.length : 0)
    assert.ok(receipts.every(row => !row.ok && (env.THROW_HEADER_ERROR ? row.reason === 'network' : !row.checkedAt)))
  })
}

for (const [scenario, fault, sent] of [
  ['first write fails', { FAIL_AFTER_POSTS: '0' }, 0],
  ['completion write fails', { FAIL_AFTER_POSTS: '1' }, 1],
  ['SIGKILL interrupts the second POST', { CRASH_AT_POST: '2' }, 2],
]) {
  test(`retry only sends undispatched probes when ${scenario}`, () => {
    const options = { cache: makeTempDir('model-probe-'), args: ['--spend-ok'] }
    const first = run('radar:models:probe', { ...options, env: { ...keys, ...fault } })
    if (fault.CRASH_AT_POST) assert.equal(first.signal, 'SIGKILL')
    else assert.equal(first.status, 1)
    assert.deepEqual(first.requests.map(r => r.model), models.slice(0, sent))
    if (sent) {
      const { generatedAt, receipts } = JSON.parse(fs.readFileSync(path.join(first.dir, 'liveness.json'), 'utf8'))
      assert.equal(receipts.length, sent)
      assert.deepEqual(receipts.at(-1), { vendorKey: 'apimart', modelKey: models[sent - 1], checkedAt: generatedAt, ok: false, reason: 'dispatched' })
      assert.ok(receipts.slice(0, -1).every(row => row.ok))
    }
    const retry = run('radar:models:probe', options)
    assert.equal(retry.status, 0, retry.output)
    assert.deepEqual(retry.requests.map(r => r.model), models.slice(sent))
  })
}
