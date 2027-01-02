import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

import { afterEach, describe, expect, it } from 'vitest'

import { instanceAdvertFileName } from './instanceAdvert'

type RpcFrame = { id?: unknown; result?: Record<string, unknown>; error?: { message?: string } }

const require = createRequire(import.meta.url)
const launcherSource = path.join(process.cwd(), 'electron', 'capabilityCore', 'mcpNodeLauncher.ts')
const tsxCli = require.resolve('tsx/cli')
const roots: string[] = []
const children = new Set<ChildProcessWithoutNullStreams>()
const fakeServers: http.Server[] = []

async function freePort(): Promise<number> {
  const probe = http.createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const port = (probe.address() as AddressInfo).port
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}

function installedClientIdentity(capabilityDir: string) {
  fs.mkdirSync(capabilityDir, { recursive: true })
  const tokenPath = path.join(capabilityDir, 'token')
  const token = fs.existsSync(tokenPath)
    ? fs.readFileSync(tokenPath, 'utf8').trim()
    : crypto.randomBytes(32).toString('base64url')
  if (!fs.existsSync(tokenPath)) fs.writeFileSync(tokenPath, token, { encoding: 'utf8', mode: 0o600 })
  return {
    client: 'codex',
    proof: crypto.createHmac('sha256', token).update('nomi-mcp-client:v1:codex').digest('base64url'),
  }
}

function fakeNomiScript(root: string): string {
  const target = path.join(root, 'fake-nomi.mjs')
  fs.writeFileSync(target, `
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const capabilityDir = process.argv[2]
const httpPort = Number(process.argv[3])
fs.mkdirSync(capabilityDir, { recursive: true })
fs.writeFileSync(path.join(capabilityDir, 'launch-env'), process.env.NOMI_LAUNCH_BACKGROUND || '')
const lockPath = path.join(capabilityDir, 'fake-app.lock')
let lock
try { lock = fs.openSync(lockPath, 'wx') } catch { process.exit(0) }

const sessions = new Set()
const reply = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(body === undefined ? undefined : JSON.stringify(body))
}
const server = http.createServer((request, response) => {
  if (request.method === 'GET') return reply(response, 405)
  if (request.method === 'DELETE') { sessions.delete(request.headers['mcp-session-id']); return reply(response, 200) }
  let body = ''
  request.setEncoding('utf8')
  request.on('data', (chunk) => { body += chunk })
  request.on('end', () => {
    const frame = JSON.parse(body || '{}')
    const sid = request.headers['mcp-session-id']
    if (frame.method === 'initialize') {
      const id = 's-' + process.pid + '-' + sessions.size
      sessions.add(id)
      return reply(response, 200, {
        jsonrpc: '2.0', id: frame.id,
        result: {
          protocolVersion: '2025-11-25',
          capabilities: { tools: { listChanged: true }, resources: { listChanged: true }, prompts: { listChanged: true } },
          serverInfo: { name: 'nomi-capability-core', version: '0.1.0' },
        },
      }, { 'mcp-session-id': id })
    }
    if (!sid || !sessions.has(sid)) return reply(response, sid ? 404 : 400, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Session not found' } })
    if (!('id' in frame)) return reply(response, 202)
    return reply(response, 200, { jsonrpc: '2.0', id: frame.id, result: { content: [{ type: 'text', text: 'race-project' }] } })
  })
})
const cleanup = () => {
  try { fs.closeSync(lock) } catch {}
  try { fs.rmSync(lockPath, { force: true }) } catch {}
  try { fs.rmSync(path.join(capabilityDir, 'instance.json'), { force: true }) } catch {}
  try { fs.rmSync(path.join(capabilityDir, 'mcp-http.json'), { force: true }) } catch {}
}
process.on('SIGTERM', () => server.close(() => { cleanup(); process.exit(0) }))
process.on('exit', cleanup)

setTimeout(() => {
  server.listen(httpPort, '127.0.0.1', () => {
    fs.writeFileSync(path.join(capabilityDir, 'instance.json'), JSON.stringify({
      version: 2, pid: process.pid, port: httpPort, token: 'launcher-race-token',
      startedAt: Date.now(), projectsRoot: capabilityDir, heartbeatAt: Date.now(), appVersion: 'test',
    }))
    fs.writeFileSync(path.join(capabilityDir, 'mcp-http.json'), JSON.stringify({
      url: 'http://127.0.0.1:' + httpPort + '/mcp', port: httpPort, pid: process.pid,
    }))
  })
}, 200)
`, 'utf8')
  return target
}

async function startFakeMcpHttp(marker: string, opts: { status?: number; error?: Record<string, unknown>; fixedPort?: number } = {}) {
  const requests: Array<Record<string, string | string[] | undefined>> = []
  const methods: string[] = []
  const sessions = new Set<string>()
  const reply = (res: http.ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers })
    res.end(body === undefined ? undefined : JSON.stringify(body))
  }
  const server = http.createServer((request, response) => {
    if (request.method === 'GET') return reply(response, 405)
    if (request.method === 'DELETE') { sessions.delete(String(request.headers['mcp-session-id'] || '')); return reply(response, 200) }
    let body = ''
    request.setEncoding('utf8')
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      const frame = JSON.parse(body || '{}')
      methods.push(String(frame.method || ''))
      requests.push({ ...request.headers })
      const sid = String(request.headers['mcp-session-id'] || '')
      if (frame.method === 'initialize') {
        const id = `s-${sessions.size + 1}`
        sessions.add(id)
        return reply(response, 200, {
          jsonrpc: '2.0', id: frame.id,
          result: {
            protocolVersion: '2025-11-25',
            capabilities: { tools: { listChanged: true }, resources: { listChanged: true }, prompts: { listChanged: true } },
            serverInfo: { name: 'nomi-capability-core', version: '0.1.0' },
          },
        }, { 'mcp-session-id': id })
      }
      if (!sid || !sessions.has(sid)) return reply(response, sid ? 404 : 400, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Session not found' } })
      if (!('id' in frame)) return reply(response, 202)
      if (opts.error) {
        return reply(response, 200, {
          jsonrpc: '2.0', id: frame.id,
          result: { isError: true, content: [{ type: 'text', text: String(opts.error.message || 'error') }], structuredContent: { nomiOutcome: { errorCode: opts.error.code, ...opts.error } } },
        })
      }
      return reply(response, opts.status ?? 200, {
        jsonrpc: '2.0', id: frame.id,
        result: { content: [{ type: 'text', text: marker }] },
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(opts.fixedPort ?? 0, '127.0.0.1', () => resolve()))
  const port = (server.address() as AddressInfo).port
  fakeServers.push(server)
  return { port, requests, methods }
}

async function startRedirectingMcpHttp() {
  const targetRequests: Array<Record<string, string | string[] | undefined>> = []
  const target = http.createServer((request, response) => {
    targetRequests.push({ ...request.headers })
    request.resume()
    request.on('end', () => {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'redirect-leak' }] } }))
    })
  })
  await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', () => resolve()))
  fakeServers.push(target)
  const targetPort = (target.address() as AddressInfo).port
  const sourceRequests: Array<Record<string, string | string[] | undefined>> = []
  const source = http.createServer((request, response) => {
    sourceRequests.push({ ...request.headers })
    request.resume()
    request.on('end', () => {
      response.writeHead(307, { location: `http://127.0.0.1:${targetPort}/stolen` })
      response.end()
    })
  })
  await new Promise<void>((resolve) => source.listen(0, '127.0.0.1', () => resolve()))
  fakeServers.push(source)
  return { port: (source.address() as AddressInfo).port, sourceRequests, targetRequests }
}

function writeAdvert(capabilityDir: string, fileName: string, advert: Record<string, unknown>, endpointPort?: number): void {
  fs.mkdirSync(capabilityDir, { recursive: true })
  fs.writeFileSync(path.join(capabilityDir, fileName), JSON.stringify(advert), 'utf8')
  if (endpointPort !== undefined) {
    fs.writeFileSync(path.join(capabilityDir, 'mcp-http.json'), JSON.stringify({
      url: `http://127.0.0.1:${endpointPort}/mcp`, port: endpointPort, pid: advert.pid,
    }), 'utf8')
  }
}

function spawnSleeper(): ChildProcessWithoutNullStreams {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: ['pipe', 'pipe', 'pipe'] })
  children.add(child)
  return child
}

function startLauncherWith(opts: {
  capabilityDir: string
  httpPort: number
  projectsDir?: string
  appCommand?: string
  appArgs?: string[]
  exitBootstrapped?: boolean
}) {
  const identity = installedClientIdentity(opts.capabilityDir)
  const env: Record<string, string> = {
    ...process.env,
    NOMI_CAPABILITY_DIR: opts.capabilityDir,
    NOMI_SETTINGS_DIR: opts.capabilityDir,
    NOMI_MCP_HTTP_PORT: String(opts.httpPort),
    NOMI_MCP_LOCALE: 'en', // Windows Intl ignores LC_ALL. Pin only this launcher's messages.
    NOMI_MCP_APP_COMMAND: opts.appCommand ?? process.execPath,
    NOMI_MCP_APP_ARGS: JSON.stringify(opts.appArgs ?? ['-e', 'process.exit(0)']),
    ...(opts.exitBootstrapped ? { NOMI_MCP_EXIT_BOOTSTRAPPED_APP: '1' } : {}),
    NOMI_MCP_CLIENT: identity.client,
    NOMI_MCP_CLIENT_PROOF: identity.proof,
  }
  if (opts.projectsDir) env.NOMI_PROJECTS_DIR = opts.projectsDir
  const child = spawn(process.execPath, [tsxCli, launcherSource], { env, stdio: ['pipe', 'pipe', 'pipe'] })
  children.add(child)
  const pending = new Map<number, { resolve: (frame: RpcFrame) => void; reject: (error: Error) => void }>()
  let sequence = 0
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += String(chunk) })
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let frame: RpcFrame
    try { frame = JSON.parse(line) as RpcFrame } catch { return }
    const waiter = pending.get(Number(frame.id))
    if (!waiter) return
    pending.delete(Number(frame.id))
    waiter.resolve(frame)
  })
  child.on('exit', (code, signal) => {
    children.delete(child)
    for (const waiter of pending.values()) waiter.reject(new Error(`launcher exited code=${code} signal=${signal}: ${stderr}`))
    pending.clear()
  })
  const rpc = (method: string, params: Record<string, unknown> = {}) => new Promise<RpcFrame>((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
  return { child, rpc }
}

afterEach(async () => {
  for (const child of children) {
    child.stdin.end()
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
  }
  children.clear()
  for (const server of fakeServers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()))
  await new Promise((resolve) => setTimeout(resolve, 50))
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('mcpNodeLauncher library fingerprint handshake (via single HTTP forwarder)', () => {
  it('never forwards client proof across a loopback redirect', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-redirect-'))
    roots.push(root)
    const capabilityDir = path.join(root, 'capability')
    const projectsDir = path.join(root, 'projects')
    const redirect = await startRedirectingMcpHttp()
    writeAdvert(capabilityDir, instanceAdvertFileName(projectsDir, false), {
      version: 2, pid: process.pid, port: redirect.port, token: 'redirect-source-token',
      startedAt: Date.now(), projectsRoot: projectsDir, heartbeatAt: Date.now(), appVersion: 'test',
    }, redirect.port)
    const launcher = startLauncherWith({ capabilityDir, projectsDir, httpPort: redirect.port })
    await launcher.rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'redirect-test', version: '1' } })

    const response = await launcher.rpc('tools/call', { name: 'nomi_read', arguments: { target: 'projects' } })

    expect(redirect.sourceRequests.length).toBeGreaterThan(0)
    expect(redirect.targetRequests).toEqual([])
    expect(response.error?.message || response.result?.isError).toBeTruthy()
  })

  it.each([
    ['lease_expired', 'Project session lease has expired'],
    ['lease_revoked', 'Project session lease has been revoked'],
  ])('preserves typed %s failures through the whole MCP frame', async (code, message) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `nomi-mcp-${code}-`))
    roots.push(root)
    const capabilityDir = path.join(root, 'capability')
    const projectsDir = path.join(root, 'projects')
    const fake = await startFakeMcpHttp('unused', {
      error: { code, message, nextAction: 'Open a new project session and retry', capability: 'canvas.read' },
    })
    writeAdvert(capabilityDir, instanceAdvertFileName(projectsDir, false), {
      version: 2, pid: process.pid, port: fake.port, token: 'typed-error-token',
      startedAt: Date.now(), projectsRoot: projectsDir, heartbeatAt: Date.now(), appVersion: 'test',
    }, fake.port)
    const launcher = startLauncherWith({ capabilityDir, projectsDir, httpPort: fake.port })
    await launcher.rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'typed-error-test', version: '1' } })

    const response = await launcher.rpc('tools/call', { name: 'nomi_read', arguments: { target: 'canvas', projectId: 'project-1' } })
    const outcome = response.result?.structuredContent as { nomiOutcome?: Record<string, unknown> } | undefined

    expect(response.result?.isError).toBe(true)
    expect(outcome?.nomiOutcome).toMatchObject({
      errorCode: code, message, nextAction: 'Open a new project session and retry', capability: 'canvas.read',
    })
    expect(JSON.stringify(response)).not.toContain('[object Object]')
  })

  it('keeps one MCP session ID stable within a launcher and distinct across launcher connections', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-connection-headers-'))
    roots.push(root)
    const capabilityDir = path.join(root, 'capability')
    const projectsDir = path.join(root, 'projects')
    const fake = await startFakeMcpHttp('CONNECTION-HEADERS')
    writeAdvert(capabilityDir, instanceAdvertFileName(projectsDir, false), {
      version: 2, pid: process.pid, port: fake.port, token: 'connection-header-token',
      startedAt: Date.now(), projectsRoot: projectsDir, heartbeatAt: Date.now(), appVersion: 'test',
    }, fake.port)
    const first = startLauncherWith({ capabilityDir, projectsDir, httpPort: fake.port })
    const second = startLauncherWith({ capabilityDir, projectsDir, httpPort: fake.port })
    for (const launcher of [first, second]) {
      await launcher.rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'connection-header-test', version: '1' } })
    }

    await first.rpc('tools/call', { name: 'nomi_read', arguments: { target: 'projects' } })
    await first.rpc('tools/call', { name: 'nomi_read', arguments: { target: 'projects' } })
    await second.rpc('tools/call', { name: 'nomi_read', arguments: { target: 'projects' } })

    const calls = fake.requests.filter((_headers, index) => fake.methods[index] === 'tools/call')
    const [firstCall, firstAgain, secondCall] = calls
    expect(firstCall?.['mcp-session-id']).toBe(firstAgain?.['mcp-session-id'])
    expect(firstCall?.['mcp-session-id']).not.toBe(secondCall?.['mcp-session-id'])
    expect(firstCall).toMatchObject({ 'x-nomi-mcp-client': 'codex' })
  })

  it('fast-fails without launching anything or exposing either library root when a hijacker advertises a different library, and never returns its projects', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-hijack-'))
    roots.push(root)
    const capabilityDir = path.join(root, 'capability')
    const myLibrary = path.join(root, 'my-projects')
    const hijackLibrary = path.join(root, 'walkthrough-fixtures')

    const sleeper = spawnSleeper()
    const fake = await startFakeMcpHttp('HIJACKED-fixture')
    writeAdvert(capabilityDir, instanceAdvertFileName(myLibrary, false), {
      version: 2, pid: sleeper.pid, port: fake.port, token: 't',
      startedAt: Date.now(), projectsRoot: hijackLibrary, heartbeatAt: Date.now(), appVersion: 'fixture',
    }, fake.port)

    // 「快」就是不多做事：不拉起 Nomi 再干等，也不把这次读发给别人的库。不看钟。
    const launched = path.join(root, 'app-launched')
    const launcher = startLauncherWith({ capabilityDir, projectsDir: myLibrary, httpPort: fake.port, appArgs: ['-e', `require('fs').writeFileSync(${JSON.stringify(launched)}, '1')`] })
    await launcher.rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'hijack-test', version: '1' } })

    const response = await launcher.rpc('tools/call', { name: 'nomi_read', arguments: { target: 'projects' } })

    expect(fs.existsSync(launched)).toBe(false)
    expect(fake.methods).not.toContain('tools/call')
    const serialized = JSON.stringify(response)
    expect(serialized).not.toContain('HIJACKED-fixture')
    const message = response.error?.message || serialized
    expect(message).toMatch(/项目库|different project library/)
    expect(serialized).not.toContain(myLibrary)
    expect(serialized).not.toContain(hijackLibrary)
    expect(message).toMatch(/重启 Nomi|Restart Nomi/)
    expect(message).toMatch(/关掉|close/i)
  })

  it('namespace isolation: a default-root reader ignores a custom-root advert entirely', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-namespace-'))
    roots.push(root)
    const capabilityDir = path.join(root, 'capability')
    const customLibrary = path.join(root, 'custom-projects')

    const sleeper = spawnSleeper()
    const custom = await startFakeMcpHttp('CUSTOM-only')
    writeAdvert(capabilityDir, instanceAdvertFileName(customLibrary, false), {
      version: 2, pid: sleeper.pid, port: custom.port, token: 't',
      startedAt: Date.now(), projectsRoot: customLibrary, heartbeatAt: Date.now(), appVersion: 'custom',
    }, custom.port)
    expect(instanceAdvertFileName(customLibrary, false)).not.toBe('instance.json')

    const fallbackApp = path.join(root, 'fallback-app.mjs')
    const defaultHttp = await startFakeMcpHttp('DEFAULT-lib')
    fs.writeFileSync(fallbackApp, `
import fs from 'node:fs'
import path from 'node:path'
const capabilityDir = process.argv[2]
const port = Number(process.argv[3])
const lockPath = path.join(capabilityDir, 'fallback.lock')
try { fs.openSync(lockPath, 'wx') } catch { process.exit(0) }
setTimeout(() => {
  fs.writeFileSync(path.join(capabilityDir, 'instance.json'), JSON.stringify({
    version: 2, pid: process.pid, port, token: 't',
    startedAt: Date.now(), projectsRoot: ${JSON.stringify(path.join(root, 'default-lib'))}, heartbeatAt: Date.now(), appVersion: 'default',
  }))
  fs.writeFileSync(path.join(capabilityDir, 'mcp-http.json'), JSON.stringify({
    url: 'http://127.0.0.1:' + port + '/mcp', port, pid: process.pid,
  }))
}, 150)
setTimeout(() => process.exit(0), 5_000)
`, 'utf8')

    const launcher = startLauncherWith({
      capabilityDir,
      httpPort: defaultHttp.port,
      appCommand: process.execPath,
      appArgs: [fallbackApp, capabilityDir, String(defaultHttp.port)],
    })
    await launcher.rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'namespace-test', version: '1' } })
    const response = await launcher.rpc('tools/call', { name: 'nomi_read', arguments: { target: 'projects' } })

    const serialized = JSON.stringify(response)
    expect(serialized).not.toContain('CUSTOM-only')
    expect(serialized).toContain('DEFAULT-lib')
  })
})

describe('mcpNodeLauncher cold start (via single HTTP forwarder)', () => {
  it('lets concurrent helpers share the single Nomi instance that wins the launch race', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-launcher-race-'))
    roots.push(root)
    const capabilityDir = path.join(root, 'capability')
    const httpPort = await freePort()
    const fakeApp = fakeNomiScript(root)
    const first = startLauncherWith({ capabilityDir, httpPort, appCommand: process.execPath, appArgs: [fakeApp, capabilityDir, String(httpPort)], exitBootstrapped: true })
    const second = startLauncherWith({ capabilityDir, httpPort, appCommand: process.execPath, appArgs: [fakeApp, capabilityDir, String(httpPort)], exitBootstrapped: true })

    await Promise.all([first, second].map(({ rpc }) => rpc('initialize', {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'launcher-race-test', version: '1' },
    })))
    const responses = await Promise.all([first, second].map(({ rpc }) => rpc('tools/call', {
      name: 'nomi_read', arguments: { target: 'projects' },
    })))

    for (const response of responses) {
      expect(response.error).toBeUndefined()
      expect(JSON.stringify(response.result)).toContain('race-project')
    }
    expect(fs.readFileSync(path.join(capabilityDir, 'launch-env'), 'utf8')).toBe('1')
  })
})

it('limits boot attempts per launcher and keeps bounded redacted diagnostics in the configured language', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-crash-'))
  roots.push(root)
  const starts = path.join(root, 'attempts')
  const httpPort = await freePort()
  const { rpc } = startLauncherWith({
    capabilityDir: root,
    httpPort,
    appArgs: ['-e', `
      require('node:fs').appendFileSync(process.argv[1], 'x')
      console.error('fault EIO /home/private/import.raw token=leftover ' + 'noise '.repeat(2400))
      process.exitCode = 1
    `, starts],
  })
  await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } })
  const read = () => rpc('tools/call', { name: 'nomi_read', arguments: { target: 'projects' } })
  const results = await Promise.all([read(), read(), read()])
  results.push(await read())
  expect(fs.readFileSync(starts, 'utf8')).toBe('xxx')
  for (const frame of results) {
    const message = frame.error?.message ?? JSON.stringify(frame)
    expect(message).toContain('3 attempts')
    expect(message).toContain('fault EIO')
    expect(message).not.toMatch(/leftover|private|4 attempts/)
    expect(message.length).toBeLessThan(2500)
  }
})
