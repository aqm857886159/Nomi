// Real-process test: legacy mcpNodeLauncher.ts (now a thin shell over mcpHttpForwarder.ts)
// relaunches a Nomi that crashed, lingered while quitting, or advertised a refused port.
// Fake Nomi runs headless with Streamable HTTP /mcp + instance.json + mcp-http.json in a temp dir.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import crypto from 'node:crypto'
import net from 'node:net'
import http from 'node:http'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

import { afterEach, describe, expect, it } from 'vitest'

type RpcFrame = { id?: unknown; result?: unknown; error?: { message?: string } }

const require = createRequire(import.meta.url)
const launcherSource = path.join(process.cwd(), 'electron', 'capabilityCore', 'mcpNodeLauncher.ts')
const tsxCli = require.resolve('tsx/cli')
const roots: string[] = []
const children = new Set<ChildProcessWithoutNullStreams>()

const FAKE_NOMI = `
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
const cap = process.argv[2]
const lingerMs = Number(process.argv[3] || 0)
const httpPort = Number(process.argv[4])
const advertFile = path.join(cap, 'instance.json')
const endpointFile = path.join(cap, 'mcp-http.json')
fs.appendFileSync(path.join(cap, 'starts.log'), 'start ' + process.pid + '\\n')
const token = 'relaunch-token'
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
    if (request.url === '/rpc' && frame.method === '__quit') {
      clearInterval(globalThis.hb)
      fs.rmSync(advertFile, { force: true })
      fs.rmSync(endpointFile, { force: true })
      reply(response, 200, { ok: true, result: {} })
      setTimeout(() => process.exit(0), lingerMs)
      return
    }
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
    if (!sid || !sessions.has(sid)) {
      return reply(response, sid ? 404 : 400, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Session not found' } })
    }
    if (!('id' in frame)) return reply(response, 202)
    return reply(response, 200, {
      jsonrpc: '2.0', id: frame.id,
      result: { content: [{ type: 'text', text: 'relaunched-' + process.pid }] },
    })
  })
})
server.listen(httpPort, '127.0.0.1', () => {
  const startedAt = Date.now()
  const write = () => {
    const tmp = advertFile + '.' + process.pid + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify({
      version: 2, pid: process.pid, port: httpPort, token,
      startedAt, projectsRoot: cap, heartbeatAt: Date.now(), appVersion: 'test',
    }))
    fs.renameSync(tmp, advertFile)
    fs.writeFileSync(endpointFile, JSON.stringify({ url: 'http://127.0.0.1:' + httpPort + '/mcp', port: httpPort, pid: process.pid }))
  }
  write()
  globalThis.hb = setInterval(write, 1000)
})
`

async function freePort(): Promise<number> {
  const probe = http.createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const port = (probe.address() as net.AddressInfo).port
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}

async function startLauncher(root: string, lingerMs: number, explicitPort?: number) {
  const capabilityDir = path.join(root, 'capability')
  fs.mkdirSync(capabilityDir, { recursive: true })
  const port = explicitPort ?? await freePort()
  const fake = path.join(root, 'fake-nomi.mjs')
  fs.writeFileSync(fake, FAKE_NOMI, 'utf8')
  const token = crypto.randomBytes(32).toString('base64url')
  fs.writeFileSync(path.join(capabilityDir, 'token'), token, { encoding: 'utf8', mode: 0o600 })
  const proof = crypto.createHmac('sha256', token).update('nomi-mcp-client:v1:codex').digest('base64url')
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NOMI_CAPABILITY_DIR: capabilityDir,
    NOMI_SETTINGS_DIR: capabilityDir,
    NOMI_MCP_HTTP_PORT: String(port),
    NOMI_MCP_APP_COMMAND: process.execPath,
    NOMI_MCP_APP_ARGS: JSON.stringify([fake, capabilityDir, String(lingerMs), String(port)]),
    NOMI_MCP_EXIT_BOOTSTRAPPED_APP: '1',
    NOMI_MCP_CLIENT: 'codex',
    NOMI_MCP_CLIENT_PROOF: proof,
  }
  delete env.NOMI_PROJECTS_DIR
  delete env.NOMI_MCP_LOCALE
  delete env.NOMI_RPC_TIMEOUT_MS
  const child = spawn(process.execPath, [tsxCli, launcherSource], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  children.add(child)
  const pending = new Map<number, (frame: RpcFrame) => void>()
  let sequence = 0
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += String(chunk) })
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let frame: RpcFrame
    try { frame = JSON.parse(line) as RpcFrame } catch { return }
    pending.get(Number(frame.id))?.(frame)
  })
  const rpc = (method: string, params: Record<string, unknown> = {}) => new Promise<RpcFrame>((resolve) => {
    const id = ++sequence
    pending.set(id, resolve)
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
  return {
    rpc,
    stderr: () => stderr,
    init: () => rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } }),
    readProjects: () => rpc('tools/call', { name: 'nomi_read', arguments: { target: 'projects' } }),
    advert: () => JSON.parse(fs.readFileSync(path.join(capabilityDir, 'instance.json'), 'utf8')) as { pid: number; port: number; token: string },
    starts: () => fs.readFileSync(path.join(capabilityDir, 'starts.log'), 'utf8').trim().split('\n').length,
    text: (frame: RpcFrame) => JSON.stringify(frame),
  }
}

afterEach(async () => {
  await Promise.all([...children].map((child) => new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve()
    child.once('exit', () => resolve())
    child.stdin.end()
    child.kill('SIGTERM')
  })))
  children.clear()
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

function tempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-relaunch-'))
  roots.push(root)
  return root
}

async function waitForPidDead(pid: number): Promise<void> {
  for (;;) {
    try { process.kill(pid, 0) } catch { return }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('mcpNodeLauncher relaunches a Nomi that went away (via single HTTP forwarder)', () => {
  it('killed Nomi + immediate next call -> relaunched and answered (no 60s dead wait)', async () => {
    const launcher = await startLauncher(tempRoot(), 0)
    await launcher.init()
    expect(launcher.text(await launcher.readProjects())).toContain('relaunched-')
    expect(launcher.starts()).toBe(1)

    const firstPid = launcher.advert().pid
    process.kill(firstPid, 'SIGKILL')
    await waitForPidDead(firstPid)
    const second = await launcher.readProjects()
    expect(launcher.text(second), launcher.stderr()).toContain('relaunched-')
    const secondPid = launcher.advert().pid

    expect(secondPid).not.toBe(firstPid)
    expect(launcher.text(second)).toContain(`relaunched-${secondPid}`)
    expect(launcher.starts()).toBe(2)
  }, 30_000)

  it('advert already cleared but the process lingers while quitting -> next call waits for exit, relaunches, answers', async () => {
    const launcher = await startLauncher(tempRoot(), 3_000)
    await launcher.init()
    await launcher.readProjects()
    const { port, token } = launcher.advert()
    const quit = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ method: '__quit', params: {} }),
    })
    expect(quit.ok).toBe(true)

    const next = await launcher.readProjects()

    expect(launcher.text(next)).toContain('relaunched-')
    expect(launcher.starts()).toBe(2)
  }, 30_000)

  it('concurrent calls on a dead Nomi spawn exactly one replacement (single flight)', async () => {
    const launcher = await startLauncher(tempRoot(), 0)
    await launcher.init()
    await launcher.readProjects()
    const firstPid = launcher.advert().pid
    process.kill(firstPid, 'SIGKILL')
    await waitForPidDead(firstPid)

    const frames = await Promise.all([launcher.readProjects(), launcher.readProjects(), launcher.readProjects()])
    const secondPid = launcher.advert().pid

    expect(secondPid).not.toBe(firstPid)
    for (const frame of frames) expect(launcher.text(frame)).toContain(`relaunched-${secondPid}`)
    expect(launcher.starts()).toBe(2)
  }, 30_000)

  it('advert looks alive (pid still exists) but the port refuses -> treated as dead, relaunched, request not lost', async () => {
    const root = tempRoot()
    const capabilityDir = path.join(root, 'capability')
    fs.mkdirSync(capabilityDir, { recursive: true })
    const closedPort = await freePort()
    fs.writeFileSync(path.join(capabilityDir, 'instance.json'), JSON.stringify({
      version: 2, pid: process.pid, port: closedPort, token: 'dead', startedAt: Date.now(),
      projectsRoot: capabilityDir, heartbeatAt: Date.now(), appVersion: 'test',
    }))
    fs.writeFileSync(path.join(capabilityDir, 'mcp-http.json'), JSON.stringify({
      url: `http://127.0.0.1:${closedPort}/mcp`, port: closedPort, pid: process.pid,
    }))
    const launcher = await startLauncher(root, 0, closedPort)
    await launcher.init()

    const frame = await launcher.readProjects()

    expect(launcher.text(frame)).toContain('relaunched-')
    expect(launcher.starts()).toBe(1)
  }, 30_000)
})
