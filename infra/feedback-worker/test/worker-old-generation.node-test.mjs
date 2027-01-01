// 线上收件口比客户端旧是常态：部署和发版不是同一刻。这里拿 2026-12-27 部署的那一代（cc794e4ea5）的
// 真代码收一批新旧混在一起的事件：只许丢它不认识的那一条。代码从 git 历史里取，不在仓里存第二份。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import 'tsx'

const DEPLOYED = 'cc794e4ea5406bc1f32c91abe51fea444cc1f166'
const repoRoot = path.resolve(import.meta.dirname, '../../..')

test('已部署那一代收新客户端的一批：app.previous_exit 丢掉，其余一条不少、一格不少', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-old-intake-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const tar = path.join(dir, 'old.tar')
  execFileSync('git', ['archive', '-o', tar, DEPLOYED, 'electron', 'infra/feedback-worker', 'package.json', 'tsconfig*.json'], { cwd: repoRoot })
  execFileSync('tar', ['-xf', 'old.tar'], { cwd: dir })
  // 那一代用的是 zod 3 和 zod-to-json-schema；现在装的是 zod 4（自带 zod/v3，同一套接口），后者只剩间接依赖。
  // 只改临时目录里抄本的两个引入名，校验逻辑一个字不动。
  const store = path.join(repoRoot, 'node_modules/.pnpm')
  const jsonSchemaPackage = fs.readdirSync(store).find((name) => name.startsWith('zod-to-json-schema@'))
  assert.ok(jsonSchemaPackage, 'zod-to-json-schema 已经不在依赖里：那一代代码跑不起来了，换个法子证明老收件口，别跳过')
  const jsonSchemaDir = pathToFileURL(path.join(store, jsonSchemaPackage, 'node_modules/zod-to-json-schema/dist/esm/index.js')).href
  for (const name of fs.readdirSync(dir, { recursive: true })) {
    if (!name.endsWith('.ts') || name.startsWith('node_modules')) continue
    const file = path.join(dir, name)
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8')
      .replace(/(from\s+)(["'])zod\2/g, '$1$2zod/v3$2')
      .replace(/(from\s+)(["'])zod-to-json-schema\2/g, `$1$2${jsonSchemaDir}$2`))
  }
  fs.symlinkSync(path.join(repoRoot, 'node_modules'), path.join(dir, 'node_modules'), 'junction')
  const { default: oldWorker } = await import(pathToFileURL(path.join(dir, 'infra/feedback-worker/src/worker.mjs')).href)

  const event = (eventName, props) => ({
    schemaVersion: 1, eventName, timestamp: '2027-01-01T00:00:00.000Z', sessionId: 'Abc12345_D67890xy', props,
    systemProps: { appMajor: 0, appMinor: 25, appPatch: 3, locale: 'zh-CN', osFamily: 'windows' },
  })
  const started = event('app.started', { appMajor: 0, appMinor: 25, osFamily: 'windows', locale: 'zh-CN', lastExit: 'abnormal', installAgeBucket: 'd1-7' })
  const previous = event('app.previous_exit', { stage: 'window-blank' })
  const adopted = event('timeline.adopted', { capability: 'video', source: 'agent' })
  const puts = []
  const env = { INTAKE_TOKEN: 'dev-token', INTAKE_BUCKET: { put: async (key, body) => { puts.push(body) } } }
  const response = await oldWorker.fetch(new Request('https://intake.example/v1/events', {
    method: 'POST', headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
    body: JSON.stringify({ events: [started, previous, adopted] }),
  }), env)

  assert.equal(response.status, 200)
  assert.equal((await response.json()).accepted, 2)
  const record = JSON.parse(puts[0])
  assert.deepEqual(record.payload.events, [started, adopted])
  assert.equal(record.rejected, 1)
  // 这一批确实是现在的清单认得的：现在的收件口三条全收。
  const { default: currentWorker } = await import('../src/worker.mjs')
  const current = await currentWorker.fetch(new Request('https://intake.example/v1/events', {
    method: 'POST', headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
    body: JSON.stringify({ events: [started, previous, adopted] }),
  }), env)
  assert.equal((await current.json()).accepted, 3)
})
