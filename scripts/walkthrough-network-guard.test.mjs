import { makeTempDir } from './_test-temp.mjs'
// 走查网络闸（scripts/walkthrough-network-guard.cjs）先验它会红：每一层都拿一次真实的出门尝试去撞，必须被拦下、记账；
// 本机回环必须放行。起一个装了闸的 node 子进程（Chromium 那一层只在 Electron 主进程里有，这里验不到，由走查的 layers 检查兜）。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

import { afterEach, describe, expect, it } from 'vitest'

import { PassThrough } from 'node:stream'
import { closeNomiApp, networkGuardLogFailure, observeNetworkGuardStderr } from '../tests/ux/_launchApp.mjs'
import { fullWalkExitCode } from '../tests/ux/full-walk/egress.mjs'

const guard = path.join(path.dirname(fileURLToPath(import.meta.url)), 'walkthrough-network-guard.cjs')
const { scrubText } = createRequire(import.meta.url)('./walkthrough-url-shape.cjs')
const temps = []

// 子进程里先于网闸装上的「不出网」层：网闸放行的连接走到这里就以 ENETUNREACH 结束，并记一条 offline。
// 这些用例只验网闸怎么判、怎么记，不许真连外网——有的网络会把外连接住、对方不发数据就一直不放，
// 子进程就永远不退出；而 spawnSync 是同步的，vitest 的用例超时打断不了它，整轮测试会一直挂着。
// 本机回环和 unix socket 照旧放行（hold-response、loopback 两条用例要真的连本机）。
const OFFLINE_PRELOAD = `
const fs = require('node:fs')
const net = require('node:net')
const realConnect = net.Socket.prototype.connect
function isLoopback(host) {
  if (host === undefined || host === null || host === '') return true
  const value = String(host).trim().toLowerCase().replace(/^\\[/, '').replace(/\\]$/, '')
  return ['localhost', '::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1'].includes(value) || /^127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$/.test(value)
}
net.Socket.prototype.connect = function offlineConnect(...args) {
  let options = args[0]
  if (Array.isArray(options)) options = options[0]
  const target = options && typeof options === 'object'
    ? { host: options.host, port: options.port, path: options.path }
    : typeof options === 'string' && Number.isNaN(Number(options)) ? { path: options } : { port: options, host: typeof args[1] === 'string' ? args[1] : undefined }
  if (target.path || isLoopback(target.host)) return realConnect.apply(this, args)
  fs.appendFileSync(process.env.NOMI_WALK_NET_LOG, JSON.stringify({ kind: 'offline', host: String(target.host), port: Number(target.port) || 0 }) + '\\n')
  const error = Object.assign(new Error('connect ENETUNREACH ' + target.host + ':' + target.port + ' (unit test is offline)'), { code: 'ENETUNREACH', syscall: 'connect' })
  process.nextTick(() => this.destroy(error))
  return this
}
`
// 「不出网」层之外的兜底：子进程 20 秒还没结束就算这条用例失败，不再无限等。
const CHILD_LIMIT_MS = 20_000

function runGuarded(code, extraEnv = {}) {
  const dir = makeTempDir('nomi-net-guard-')
  temps.push(dir)
  const log = path.join(dir, 'net.jsonl')
  const offline = path.join(dir, 'offline.cjs')
  fs.writeFileSync(offline, OFFLINE_PRELOAD)
  const result = spawnSync(process.execPath, ['-r', offline, '-r', guard, '-e', code], {
    env: { ...process.env, NOMI_WALK_NET_LOG: log, HTTPS_PROXY: '', HTTP_PROXY: '', ALL_PROXY: '', https_proxy: '', http_proxy: '', all_proxy: '', ...extraEnv },
    encoding: 'utf8',
    timeout: CHILD_LIMIT_MS,
  })
  if (result.error) throw new Error(`guarded child did not finish within ${CHILD_LIMIT_MS} ms (${result.error.code ?? result.error.message})`)
  const entries = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []
  return { stdout: result.stdout, stderr: result.stderr, status: result.status, entries }
}

afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('walkthrough network guard', () => {
  it('reports the first log write failure on stderr after recording startup', () => {
    const { status, stderr, entries } = runGuarded(`
      const fs = require('node:fs')
      const append = fs.appendFileSync
      fs.appendFileSync = (file, ...args) => {
        if (file === process.env.NOMI_WALK_NET_LOG) throw Object.assign(new Error('private path'), { code: 'ENOSPC' })
        return append(file, ...args)
      }
      process.once('beforeExit', () => {
        void fetch('https://shutdown-check.invalid/1').catch(() => undefined)
        void fetch('https://shutdown-check.invalid/2').catch(() => undefined)
      })
    `, { NOMI_WALK_ALLOW_ORIGINS: '' })
    expect(status).toBe(0)
    expect(entries.map(({ kind }) => kind)).toEqual(['guard-loaded'])
    const failures = stderr.trim().split('\n').filter((line) => line.startsWith('{"kind":"guard-error"')).map(JSON.parse)
    expect(failures).toEqual([expect.objectContaining({ kind: 'guard-error', layer: 'log-write', code: 'ENOSPC' })])
    expect(stderr).not.toContain('private path')
  })

  it('reports which layers it installed', () => {
    const { entries } = runGuarded('0')
    const loaded = entries.filter((entry) => entry.kind === 'guard-loaded')
    expect(loaded).toHaveLength(1)
    expect(loaded[0].layers).toEqual(expect.arrayContaining(['fetch', 'http', 'https', 'socket']))
  })

  it('NOMI_WALK_ALLOW_ORIGINS lets exactly the authorised provider through (paid real-model walks) and still blocks everything else', () => {
    const { entries } = runGuarded(`
      fetch('https://allowed.invalid/v1/chat/completions', { method: 'POST', body: '{}' }).catch(() => undefined)
        .then(() => fetch('https://other.invalid/v1/x')).catch(() => undefined)
    `, { NOMI_WALK_ALLOW_ORIGINS: 'https://allowed.invalid/v1', CI: '' })
    const blocked = entries.filter((entry) => entry.kind === 'blocked')
    expect(blocked.map((entry) => entry.host)).toEqual(['other.invalid'])
    // 放行的那一笔走到「不出网」层就停：fetch 底下的连接也经过它，测试不会真连外网。
    expect(entries.filter((entry) => entry.kind === 'offline').map((entry) => entry.host)).toEqual(['allowed.invalid'])
  })

  it('NOMI_WALK_HOLD_RESPONSE lets the request reach the provider and holds only its answer until released', () => {
    const dir = makeTempDir('nomi-net-guard-hold-')
    temps.push(dir)
    const releaseFile = path.join(dir, 'release')
    const { stdout, status, stderr, entries } = runGuarded(`
      const http = require('node:http')
      const fs = require('node:fs')
      const seen = []
      const server = http.createServer((request, response) => { seen.push(request.method + ' ' + request.url); response.end('{}') })
      server.listen(0, '127.0.0.1', async () => {
        const origin = 'http://127.0.0.1:' + server.address().port
        const free = await fetch(origin + '/v1/tasks/1', { method: 'GET' })
        const quick = await fetch(origin + '/v1/other', { method: 'POST' })
        let answered = false
        const held = fetch(origin + '/v1/images/generations', { method: 'POST', body: '{}' }).then((response) => { answered = true; return response.status })
        await new Promise((resolve) => setTimeout(resolve, 400))
        const receivedWhileHeld = seen.includes('POST /v1/images/generations')
        const answeredWhileHeld = answered
        fs.writeFileSync(${JSON.stringify(releaseFile)}, '')
        const status = await held
        const after = await fetch(origin + '/v1/images/generations', { method: 'POST', body: '{}' })
        server.close()
        console.log(JSON.stringify({ free: free.status, quick: quick.status, receivedWhileHeld, answeredWhileHeld, status, after: after.status, creates: seen.filter((line) => line.endsWith('/generations')).length }))
      })
    `, { NOMI_WALK_HOLD_RESPONSE: JSON.stringify({ method: 'POST', pathSuffix: '/images/generations', releaseFile }), CI: '' })
    expect(status, stderr).toBe(0)
    expect(JSON.parse(stdout)).toEqual({ free: 200, quick: 200, receivedWhileHeld: true, answeredWhileHeld: false, status: 200, after: 200, creates: 2 })
    expect(entries.filter((entry) => entry.kind === 'response-held').map((entry) => new URL(entry.url).pathname)).toEqual(['/v1/images/generations'])
  })

  it('NOMI_WALK_NET_BODIES=1 records the body of allowed public requests, scrubbed (no headers, no signed query, no key-shaped strings)', () => {
    const { entries } = runGuarded(`
      const form = new FormData()
      form.append('file', new Blob([new Uint8Array(4)], { type: 'image/png' }), 'first.png')
      fetch('https://allowed.invalid/v1/videos/generations', { method: 'POST', headers: { Authorization: 'Bearer sk-live-1234567890abcdef' },
        body: JSON.stringify({ image_urls: ['https://cdn.invalid/a.png?sig=SECRET&exp=1'], note: 'Bearer sk-live-1234567890abcdef' }) }).catch(() => undefined)
        .then(() => fetch('https://allowed.invalid/upload', { method: 'POST', body: form })).catch(() => undefined)
    `, { NOMI_WALK_ALLOW_ORIGINS: 'https://allowed.invalid', NOMI_WALK_NET_BODIES: '1', CI: '' })
    const recorded = entries.filter((entry) => entry.kind === 'allowed-request')
    expect(recorded).toHaveLength(2)
    expect(recorded[0]).toMatchObject({ method: 'POST', host: 'allowed.invalid', url: 'https://allowed.invalid/v1/videos/generations' })
    const text = recorded[0].body.text
    expect(JSON.parse(text).image_urls).toEqual(['https://cdn.invalid/a.png?<redacted>'])
    expect(JSON.stringify(entries)).not.toMatch(/SECRET|sk-live-1234567890abcdef/)
    expect(recorded[0]).not.toHaveProperty('headers')
    expect(recorded[1].body.form).toEqual([{ field: 'file', fileName: 'first.png', size: 4, type: 'image/png' }])
  })

  it('scrubs a signed URL whose path contains a space instead of truncating before the query', () => {
    const { entries } = runGuarded(`
      fetch('https://allowed.invalid/v1/videos/generations', { method: 'POST',
        body: JSON.stringify({ image_urls: ['https://cdn.invalid/first ref.png?sig=SECRET&exp=1'] }) }).catch(() => undefined)
    `, { NOMI_WALK_ALLOW_ORIGINS: 'https://allowed.invalid', NOMI_WALK_NET_BODIES: '1', CI: '' })
    const request = entries.find((entry) => entry.kind === 'allowed-request')
    expect(JSON.parse(request.body.text).image_urls).toEqual(['https://cdn.invalid/first ref.png?<redacted>'])
    expect(JSON.stringify(entries)).not.toContain('SECRET')
  })

  it('scrubs a signed URL before truncating an oversized JSON body and records truncated', () => {
    const { entries } = runGuarded(`
      fetch('https://allowed.invalid/v1/videos/generations', { method: 'POST',
        body: JSON.stringify({ image_urls: ['https://cdn.invalid/first ref.png?sig=SECRET&exp=1'], padding: 'x'.repeat(70000) }) }).catch(() => undefined)
    `, { NOMI_WALK_ALLOW_ORIGINS: 'https://allowed.invalid', NOMI_WALK_NET_BODIES: '1', CI: '' })
    const request = entries.find((entry) => entry.kind === 'allowed-request')
    expect(request.body.text).toContain('https://cdn.invalid/first ref.png?<redacted>')
    expect(request.body.text).not.toContain('SECRET')
    expect(request.body.truncated).toBe(true)
  })

  it('scrubs signed URLs in FormData string fields with and without spaces', () => {
    const { entries } = runGuarded(`
      const form = new FormData()
      form.append('withSpace', 'https://cdn.invalid/first ref.png?sig=SPACE_SECRET')
      form.append('withoutSpace', 'https://cdn.invalid/last.png?sig=PLAIN_SECRET')
      fetch('https://allowed.invalid/upload', { method: 'POST', body: form }).catch(() => undefined)
    `, { NOMI_WALK_ALLOW_ORIGINS: 'https://allowed.invalid', NOMI_WALK_NET_BODIES: '1', CI: '' })
    const request = entries.find((entry) => entry.kind === 'allowed-request')
    expect(request.body.form).toEqual([
      { field: 'withSpace', value: 'https://cdn.invalid/first ref.png?<redacted>' },
      { field: 'withoutSpace', value: 'https://cdn.invalid/last.png?<redacted>' },
    ])
    expect(JSON.stringify(entries)).not.toMatch(/SPACE_SECRET|PLAIN_SECRET/)
  })

  it('scrubs signed URLs embedded in plain text bodies', () => {
    const { entries } = runGuarded(`
      fetch('https://allowed.invalid/v1/text', { method: 'POST',
        body: 'before https://cdn.invalid/first ref.png?sig=SPACE_SECRET after https://cdn.invalid/last.png?sig=PLAIN_SECRET end' }).catch(() => undefined)
    `, { NOMI_WALK_ALLOW_ORIGINS: 'https://allowed.invalid', NOMI_WALK_NET_BODIES: '1', CI: '' })
    const request = entries.find((entry) => entry.kind === 'allowed-request')
    expect(request.body.text).toBe('before https://cdn.invalid/first ref.png?<redacted> after https://cdn.invalid/last.png?<redacted> end')
    expect(JSON.stringify(entries)).not.toMatch(/SPACE_SECRET|PLAIN_SECRET/)
  })

  it('scrubs a signed URL embedded in a JSON sentence value', () => {
    const { entries } = runGuarded(`
      fetch('https://allowed.invalid/v1/note', { method: 'POST',
        body: JSON.stringify({ note: 'before https://cdn.invalid/first ref.png?sig=SECRET after' }) }).catch(() => undefined)
    `, { NOMI_WALK_ALLOW_ORIGINS: 'https://allowed.invalid', NOMI_WALK_NET_BODIES: '1', CI: '' })
    const request = entries.find((entry) => entry.kind === 'allowed-request')
    expect(JSON.parse(request.body.text).note).toBe('before https://cdn.invalid/first ref.png?<redacted> after')
    expect(JSON.stringify(entries)).not.toContain('SECRET')
  })

  it('scrubs an oversized response string before a caller truncates it', () => {
    const text = JSON.stringify({ url: 'https://cdn.invalid/first ref.png?sig=SECRET' }) + 'x'.repeat(4096)
    const scrubbed = scrubText(text)
    expect(scrubbed).toContain('https://cdn.invalid/first ref.png?<redacted>')
    expect(scrubbed).not.toContain('SECRET')
  })

  it('without NOMI_WALK_NET_BODIES nothing about allowed requests is recorded (other walks unchanged)', () => {
    const { entries } = runGuarded(`
      fetch('https://allowed.invalid/v1/x', { method: 'POST', body: '{"a":1}' }).catch(() => undefined)
    `, { NOMI_WALK_ALLOW_ORIGINS: 'https://allowed.invalid', CI: '' })
    expect(entries.filter((entry) => entry.kind === 'allowed-request')).toEqual([])
  })

  it('records scrubbed allowed-response rows when an allowed vendor returns an HTTP error or 200 error envelope, even without NOMI_WALK_NET_BODIES, while keeping normal 200 responses silent', () => {
    // ISO timestamps can include 12.5 (e.g. 20:00:12.519Z). Use a balance that cannot be a timestamp.
    const testBalance = 7319.582463
    const dir = makeTempDir('nomi-net-guard-vendor-resp-')
    temps.push(dir)
    const log = path.join(dir, 'net.jsonl')
    const stubFetch = path.join(dir, 'stub-fetch.cjs')
    fs.writeFileSync(stubFetch, `
      globalThis.fetch = async (input) => {
        const pathname = new URL(typeof input === 'string' ? input : input.url).pathname
        if (pathname === '/v1/responses') {
          return new Response(JSON.stringify({
            error: { message: '账户余额不足，请充值 Bearer sk-live-1234567890abcdef https://cdn.invalid/a.png?sig=SECRET', code: 'insufficient_balance' },
          }), { status: 402, headers: { 'content-type': 'application/json' } })
        }
        if (pathname === '/v1/videos/generations') {
          return new Response(JSON.stringify({ code: 402, msg: '账户余额不足，请充值' }), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        if (pathname === '/v1/balance') {
          return new Response(JSON.stringify({ remain_balance: ${testBalance} }), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        return new Response(new Uint8Array(64), { status: 200, headers: { 'content-type': 'video/mp4' } })
      }
    `)
    const result = spawnSync(process.execPath, ['-r', stubFetch, '-r', guard, '-e', `
      ;(async () => {
        await fetch('https://allowed.invalid/v1/balance', { method: 'GET' })
        await fetch('https://allowed.invalid/v1/media.mp4', { method: 'GET' })
        await fetch('https://allowed.invalid/v1/responses?token=URL_SECRET', { method: 'POST', body: '{"model":"gpt-6.1-sol"}' })
        await fetch('https://allowed.invalid/v1/videos/generations', { method: 'POST', body: '{"model":"kling"}' })
      })()
    `], {
      env: { ...process.env, NOMI_WALK_NET_LOG: log, NOMI_WALK_ALLOW_ORIGINS: 'https://allowed.invalid', CI: '' },
      encoding: 'utf8',
      timeout: CHILD_LIMIT_MS,
    })
    expect(result.status, result.stderr).toBe(0)
    const rawLog = fs.readFileSync(log, 'utf8')
    expect(rawLog).not.toMatch(/sk-live-1234567890abcdef|SECRET|URL_SECRET|remain_balance/)
    expect(rawLog).not.toContain(String(testBalance))
    const entries = rawLog.split('\n').filter(Boolean).map((line) => JSON.parse(line))
    expect(entries.filter((entry) => entry.kind === 'allowed-request')).toEqual([])
    const responses = entries.filter((entry) => entry.kind === 'allowed-response')
    expect(responses).toHaveLength(2)
    expect(responses[0]).toMatchObject({
      kind: 'allowed-response',
      via: 'fetch',
      method: 'POST',
      host: 'allowed.invalid',
      url: 'https://allowed.invalid/v1/responses',
      status: 402,
    })
    expect(responses[0].text).toContain('账户余额不足，请充值')
    expect(responses[1]).toMatchObject({
      kind: 'allowed-response',
      via: 'fetch',
      method: 'POST',
      host: 'allowed.invalid',
      url: 'https://allowed.invalid/v1/videos/generations',
      status: 200,
    })
  })

  it('NOMI_WALK_ALLOW_ORIGINS is ignored under CI (an inherited variable cannot open the public network there)', () => {
    const { entries } = runGuarded(`
      fetch('https://allowed.invalid/v1/chat/completions', { method: 'POST', body: '{}' }).catch(() => undefined)
    `, { NOMI_WALK_ALLOW_ORIGINS: 'https://allowed.invalid/v1', CI: 'true' })
    expect(entries.filter((entry) => entry.kind === 'blocked').map((entry) => entry.host)).toEqual(['allowed.invalid'])
  })

  it('"*.domain" lets the domain and its subdomains through, and nothing that merely looks like it', () => {
    const { entries } = runGuarded(`
      const urls = ['https://getapib.org/a', 'https://img.getapib.org/a.png', 'https://a.b.getapib.org/a.png',
        'https://getapib.org.evil.test/a', 'https://evilgetapib.org/a', 'https://getapib.org.evil.test/b']
      Promise.all(urls.map((url) => fetch(url).catch(() => undefined)))
    `, { NOMI_WALK_ALLOW_ORIGINS: '*.getapib.org', CI: '' })
    expect(entries.filter((entry) => entry.kind === 'blocked').map((entry) => entry.host).sort())
      .toEqual(['evilgetapib.org', 'getapib.org.evil.test', 'getapib.org.evil.test'])
  })

  it('"*.domain" also opens the connection layer for subdomains but not look-alikes', () => {
    const { entries } = runGuarded(`
      const net = require('node:net')
      for (const host of ['cdn.getapib.org', 'getapib.org.evil.test']) net.connect(443, host).on('error', () => undefined)
    `, { NOMI_WALK_ALLOW_ORIGINS: '*.getapib.org', CI: '' })
    expect(entries.filter((entry) => entry.kind === 'blocked' && entry.via === 'socket').map((entry) => entry.host)).toEqual(['getapib.org.evil.test'])
    expect(entries.filter((entry) => entry.kind === 'offline').map((entry) => entry.host)).toEqual(['cdn.getapib.org'])
  })

  it('"*.domain" is ignored under CI too', () => {
    const { entries } = runGuarded(`fetch('https://img.getapib.org/a.png').catch(() => undefined)`, { NOMI_WALK_ALLOW_ORIGINS: '*.getapib.org', CI: 'true' })
    expect(entries.filter((entry) => entry.kind === 'blocked').map((entry) => entry.host)).toEqual(['img.getapib.org'])
  })

  it('an exact origin pins the port on every layer: another port is blocked and recorded (fetch, http, socket)', () => {
    const { entries } = runGuarded(`
      const net = require('node:net')
      const https = require('node:https')
      fetch('https://allowed.invalid:8443/ok').catch(() => undefined)
      fetch('https://allowed.invalid:9999/x').catch(() => undefined)
      fetch('https://allowed.invalid/default-443').catch(() => undefined)
      try { https.request({ hostname: 'allowed.invalid', port: 9999, path: '/x' }).on('error', () => undefined).destroy() } catch {}
      net.connect(8443, 'allowed.invalid').on('error', () => undefined)
      net.connect(9999, 'allowed.invalid').on('error', () => undefined)
    `, { NOMI_WALK_ALLOW_ORIGINS: 'https://allowed.invalid:8443', CI: '' })
    const blocked = entries.filter((entry) => entry.kind === 'blocked').map((entry) => `${entry.via} ${entry.url}`).sort()
    expect(blocked).toEqual([
      'fetch https://allowed.invalid/default-443',
      'fetch https://allowed.invalid:9999/x',
      'https.request https://allowed.invalid:9999/x',
      'socket tcp://allowed.invalid:9999',
    ].sort())
  })

  it('a default-port origin means 443 for https: socket on 443 passes, other ports are blocked', () => {
    const { entries } = runGuarded(`
      const net = require('node:net')
      net.connect(443, 'allowed.invalid').on('error', () => undefined)
      net.connect(9999, 'allowed.invalid').on('error', () => undefined)
    `, { NOMI_WALK_ALLOW_ORIGINS: 'https://allowed.invalid/v1', CI: '' })
    expect(entries.filter((entry) => entry.kind === 'blocked').map((entry) => entry.url)).toEqual(['tcp://allowed.invalid:9999'])
  })

  it('"*.domain" only opens the standard ports (443 / 80) on fetch and socket', () => {
    const { entries } = runGuarded(`
      const net = require('node:net')
      fetch('https://img.getapib.org/a').catch(() => undefined)
      fetch('https://img.getapib.org:8443/a').catch(() => undefined)
      net.connect(443, 'img.getapib.org').on('error', () => undefined)
      net.connect(8443, 'img.getapib.org').on('error', () => undefined)
    `, { NOMI_WALK_ALLOW_ORIGINS: '*.getapib.org', CI: '' })
    expect(entries.filter((entry) => entry.kind === 'blocked').map((entry) => entry.url).sort())
      .toEqual(['https://img.getapib.org:8443/a', 'tcp://img.getapib.org:8443'].sort())
  })

  it('blocks fetch to a public host and records who called it', () => {
    const { stdout, entries } = runGuarded(`
      function probeVendorModels() { return fetch('https://api.vendor.invalid/models?key=secret') }
      probeVendorModels().then(() => console.log('LEAKED'), (error) => console.log('REJECTED ' + error.message))
    `)
    expect(stdout).toContain('REJECTED')
    const blocked = entries.filter((entry) => entry.kind === 'blocked')
    expect(blocked).toHaveLength(1)
    expect(blocked[0]).toMatchObject({ via: 'fetch', host: 'api.vendor.invalid', url: 'https://api.vendor.invalid/models' })
    expect(blocked[0].stack).toContain('probeVendorModels')
  })

  it('a blocked fetch looks like a real connect refusal (cause on the connect phase), so the app can tell nothing was written', () => {
    const { stdout } = runGuarded(`
      fetch('https://api.vendor.invalid/v1/images', { method: 'POST', body: '{}' }).then(() => console.log('LEAKED'), (error) => {
        console.log('CAUSE ' + error.name + ' ' + (error.cause && error.cause.code) + ' ' + (error.cause && error.cause.syscall))
      })
    `)
    expect(stdout).toContain('CAUSE TypeError ECONNREFUSED connect')
  })

  it('blocks a raw socket that bypasses fetch and http', () => {
    const { stdout, entries } = runGuarded(`
      require('node:net').connect(443, 'api.vendor.invalid').on('error', (error) => console.log('SOCKET ' + error.code))
    `)
    expect(stdout).toContain('SOCKET ECONNREFUSED')
    expect(entries.filter((entry) => entry.kind === 'blocked')).toEqual([
      expect.objectContaining({ via: 'socket', host: 'api.vendor.invalid', url: 'tcp://api.vendor.invalid:443' }),
    ])
  })

  it('blocks http.request to a public host', () => {
    const { stdout, entries } = runGuarded(`
      try { require('node:http').request('http://api.vendor.invalid/v1/tasks') ; console.log('LEAKED') } catch (error) { console.log('THREW ' + error.message) }
    `)
    expect(stdout).toContain('THREW')
    expect(entries.filter((entry) => entry.kind === 'blocked')).toEqual([expect.objectContaining({ via: 'http.request', host: 'api.vendor.invalid' })])
  })

  it('lets loopback through untouched', () => {
    const { stdout, entries } = runGuarded(`
      const net = require('node:net')
      const server = net.createServer((socket) => socket.end('ok')).listen(0, '127.0.0.1', () => {
        net.connect(server.address().port, '127.0.0.1').on('data', (data) => { console.log('LOCAL ' + data); server.close() })
      })
    `)
    expect(stdout).toContain('LOCAL ok')
    expect(entries.filter((entry) => entry.kind === 'blocked')).toEqual([])
  })
})

describe('walkthrough guard verdict through shutdown', () => {
  it('keeps the first stderr guard failure when lines are split and later diagnostics follow', async () => {
    const stderr = new PassThrough()
    const app = { async close() { stderr.end() } }
    observeNetworkGuardStderr(app, stderr)
    const first = { kind: 'guard-error', layer: 'log-write', code: 'ENOSPC' }
    const line = JSON.stringify(first)
    stderr.write(line.slice(0, 15))
    expect(networkGuardLogFailure(app)).toBeNull()
    stderr.write(line.slice(15) + '\r\n')
    stderr.write('ordinary diagnostic\n'.repeat(500))
    stderr.write(JSON.stringify({ ...first, code: 'EIO' }) + '\n')
    await expect(closeNomiApp(app)).rejects.toThrow('ENOSPC')
    expect(networkGuardLogFailure(app)).toEqual(first)
  })

  it('makes a guard error arriving during close a harness failure without changing old clean reports', async () => {
    const stderr = new PassThrough()
    const failure = { kind: 'guard-error', layer: 'log-write', code: 'EIO' }
    const app = { async close() { stderr.end(JSON.stringify(failure) + '\n') } }
    observeNetworkGuardStderr(app, stderr)
    const oldReport = () => ({ completed: true, violations: [], egress: { guardReady: true } })
    expect(fullWalkExitCode(oldReport())).toBe(0)
    expect(networkGuardLogFailure(app)).toBeNull()
    await expect(closeNomiApp(app)).rejects.toThrow('EIO')
    const report = oldReport()
    expect(fullWalkExitCode(report, null, networkGuardLogFailure(app))).toBe(2)
    expect(report.egress).toEqual({ guardReady: false, guardErrors: [failure] })
    expect(report.completed).toBe(false)
  })
})
