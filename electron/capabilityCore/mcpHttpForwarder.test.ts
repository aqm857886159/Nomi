// #1142 复审阻断 3：Claude Desktop 转发口只把身份发给「本机此刻活着的那个 Nomi 的稳定地址」。
// 判据住在 mcpHttpEndpoint（liveForwarderUrl / forwarderFetch），转发口进程每个出站请求都过它。
// capability 目录指到临时目录、端口是测试自己开的计数服务器，不碰 ~/.nomi，也不碰任何宿主配置。
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

import { getDefaultEnvironment } from '@modelcontextprotocol/client/stdio'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { NOMI_LIVE_DRAFT_UI_URI } from './mcpAppWidget'
import { mcpServerEntry } from './mcpConfig'
import { forwarderEntry } from './mcpHostEntries'
import { NOMI_LEGACY_UNSIGNED_ENTRY_MESSAGE, NOMI_UNREACHABLE_MESSAGE } from './mcpHttpBridge'
import { ForwarderTargetRefused, forwarderFetch, liveForwarderUrl, mcpHttpUrl, writeMcpHttpEndpoint } from './mcpHttpEndpoint'
import { createMcpProtocol } from './mcpProtocol'
import { ensureToken, signMcpClient } from './security'
import { askLiveNomi } from './__tests__/mcpHostTestUtils'

const require = createRequire(import.meta.url)
const tsxCli = require.resolve('tsx/cli')
const forwarderSource = path.join(process.cwd(), 'electron', 'capabilityCore', 'mcpHttpForwarder.ts')
const DEAD_PID = 2_147_483_000

type Seen = { method: string; url: string; client: string | undefined; proof: string | undefined }
let capabilityDir = ''
const servers: http.Server[] = []

/** 一个只记账的本机服务器：谁连过来、带没带身份头，一目了然。 */
async function countingServer(): Promise<{ port: number; seen: Seen[] }> {
  const seen: Seen[] = []
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method ?? '', url: req.url ?? '', client: req.headers['x-nomi-mcp-client'] as string | undefined, proof: req.headers['x-nomi-mcp-client-proof'] as string | undefined })
    req.resume()
    req.on('end', () => { res.writeHead(500); res.end() })
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { port: (server.address() as { port: number }).port, seen }
}

function writeInstance(pid = process.pid): void {
  fs.writeFileSync(path.join(capabilityDir, 'instance.json'), JSON.stringify({
    version: 2, pid, port: 30001, token: 'fixture', projectsRoot: capabilityDir, heartbeatAt: Date.now(),
  }))
}

function writeEndpoint(port: number, pid: number): void {
  fs.writeFileSync(path.join(capabilityDir, 'mcp-http.json'), JSON.stringify({ url: mcpHttpUrl(port), port, pid }))
}

let watcher: fs.FSWatcher | null = null
beforeEach(() => {
  capabilityDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-forwarder-'))
  watcher = fs.watch(capabilityDir, somethingChanged)
  vi.stubEnv('NOMI_CAPABILITY_DIR', capabilityDir)
  ensureToken()
  writeInstance()
})
afterEach(async () => {
  for (const describe of waiting.values()) console.error(`还在等：${describe()}`)
  waiting.clear()
  watcher?.close()
  vi.unstubAllEnvs()
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
  fs.rmSync(capabilityDir, { recursive: true, force: true })
})

describe('liveForwarderUrl：三项全对才给地址', () => {
  it('端口 = 稳定端口、端点文件记的正是它、写它的进程活着 → 给；任一项不对 → null', () => {
    writeMcpHttpEndpoint(4242)
    expect(liveForwarderUrl({ NOMI_MCP_HTTP_PORT: '4242' })).toBe('http://127.0.0.1:4242/mcp')
    expect(liveForwarderUrl({ NOMI_MCP_HTTP_PORT: '4242', NOMI_MCP_HTTP_URL: 'http://127.0.0.1:4242/mcp' })).toBe('http://127.0.0.1:4242/mcp')
    writeInstance(process.ppid)
    expect(liveForwarderUrl({ NOMI_MCP_HTTP_PORT: '4242' })).toBeNull()
    writeInstance()
    // 宿主配置里的地址被改成别的端口 / 路径 / 主机
    for (const url of ['http://127.0.0.1:1/mcp', 'http://127.0.0.1:4242/other', 'http://evil.example:4242/mcp', 'http://localhost:4242/mcp']) {
      expect(liveForwarderUrl({ NOMI_MCP_HTTP_PORT: '4242', NOMI_MCP_HTTP_URL: url }), url).toBeNull()
    }
    // 没有稳定端口（显式随机 / 隔离目录又没给端口）
    expect(liveForwarderUrl({ NOMI_MCP_HTTP_PORT: '0' })).toBeNull()
    expect(liveForwarderUrl({ NOMI_CAPABILITY_DIR: capabilityDir })).toBeNull()
    // 端点文件记的是别的端口 / 写它的进程已经死了 / 没有端点文件（Nomi 没开）
    writeEndpoint(4243, process.pid)
    expect(liveForwarderUrl({ NOMI_MCP_HTTP_PORT: '4242' })).toBeNull()
    writeEndpoint(4242, DEAD_PID)
    expect(liveForwarderUrl({ NOMI_MCP_HTTP_PORT: '4242' })).toBeNull()
    fs.rmSync(path.join(capabilityDir, 'mcp-http.json'))
    expect(liveForwarderUrl({ NOMI_MCP_HTTP_PORT: '4242' })).toBeNull()
  })
})

describe('forwarderFetch：每个出站请求发出前重核，身份头只在核过之后加', () => {
  it('对上了：请求到达，带着这个宿主的身份头；对不上（别的端口 / 进程死了）：抛错，服务器一个请求都没收到', async () => {
    const live = await countingServer()
    const stray = await countingServer()
    const env = { NOMI_MCP_HTTP_PORT: String(live.port) }
    const proof = signMcpClient('claude-desktop')!
    const send = forwarderFetch('claude-desktop', proof, fetch, env)
    writeMcpHttpEndpoint(live.port)
    await (await send(mcpHttpUrl(live.port), { method: 'POST', body: '{}' })).text()
    expect(live.seen).toEqual([{ method: 'POST', url: '/mcp', client: 'claude-desktop', proof }])
    await expect(send(mcpHttpUrl(stray.port), { method: 'POST', body: '{}' })).rejects.toBeInstanceOf(ForwarderTargetRefused)
    await expect(send(`http://127.0.0.1:${live.port}/other`, { method: 'GET' })).rejects.toBeInstanceOf(ForwarderTargetRefused)
    // 即使环境和端点记录同时改指另一个活端口，已建连接也不能跟着改送身份。
    env.NOMI_MCP_HTTP_PORT = String(stray.port)
    writeMcpHttpEndpoint(stray.port)
    await expect(send(mcpHttpUrl(stray.port), { method: 'DELETE' })).rejects.toBeInstanceOf(ForwarderTargetRefused)
    env.NOMI_MCP_HTTP_PORT = String(live.port)
    writeEndpoint(live.port, DEAD_PID)
    await expect(send(mcpHttpUrl(live.port), { method: 'POST', body: '{}' })).rejects.toBeInstanceOf(ForwarderTargetRefused)
    expect(stray.seen).toEqual([])
    expect(live.seen).toHaveLength(1)
  })
})


// ── 真转发口进程（tsx 跑 mcpHttpForwarder.ts）× 假 Nomi 子进程 ─────────────────────────────────
// 验收判据（Fable 盲审，设计卡 docs/plan/2026-12-17-mcp-session-home.md ★9）：
//   1 关着时不拉起：被动帧（含静态 ui:// 读）每帧有效结果、tools/list 与活着的目录逐字节一致、拉起 0 次；
//   2 真调用只拉起一次：上游先收到重放的 initialize，宿主随后收到 list_changed、能列出动态技能；
//   5 手动退出后不被唤回：ping / 刷新列表若干轮拉起 0 次，之后一次真调用拉起 1 次。
// 假 Nomi 照真 Nomi 的 HTTP 规矩答（会话号、404、202、GET 405），被动帧的答案就是活着的目录（下方 liveAnswers），
// 所以主线上只有「拉起次数」这一条断言会红。拉起记账：假 Nomi 启动即往 launches 追加一行（带 NOMI_LAUNCH_BACKGROUND）。

type Frame = { jsonrpc?: string; id?: number | string; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { message?: string } }
type Launch = { pid: number; background: string | null; proof: string | null }
type UpstreamFrame = { pid: number; method: string | null; id: number | string | null; session: string | null; client: string | null; clientInfo: { name?: string } | null }

const HOST_INIT = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } }
const DYNAMIC_SKILL = { uri: 'nomi://skill/fake-skill/1.0.0/SKILL.md', name: 'fake skill', mimeType: 'text/markdown' }
const PASSIVE_FRAMES: ReadonlyArray<Readonly<{ method: string; params?: Record<string, unknown> }>> = [
  { method: 'initialize', params: HOST_INIT },
  { method: 'tools/list' },
  { method: 'resources/list' },
  { method: 'resources/templates/list' },
  { method: 'prompts/list' },
  { method: 'ping' },
  { method: 'resources/read', params: { uri: NOMI_LIVE_DRAFT_UI_URI } },
]
const answerKey = (frame: { method: string; params?: Record<string, unknown> }) => frame.method === 'resources/read' ? `resources/read ${String(frame.params?.uri)}` : frame.method

/** 活着的 Nomi（同一个 createNomiMcpServer，技能库读不到）对每一帧被动请求的回答：判据 1 的逐字节标准。 */
async function liveAnswers(locale: 'zh-CN' | 'en'): Promise<Record<string, unknown>> {
  const replies = await askLiveNomi(createMcpProtocol, locale, PASSIVE_FRAMES.map((frame, index) => ({ jsonrpc: '2.0' as const, id: index + 1, ...frame })))
  return Object.fromEntries(PASSIVE_FRAMES.map((frame, index) => [answerKey(frame), replies[index]?.result]))
}

// 假 Nomi：照真 Nomi 的 Streamable HTTP 规矩答；收到 SIGTERM 就像用户退出 Nomi 一样先清两份广告再走。
const FAKE_NOMI = String.raw`
const fs = require('node:fs'), http = require('node:http'), path = require('node:path')
const dir = process.env.NOMI_CAPABILITY_DIR, port = Number(process.env.NOMI_MCP_HTTP_PORT)
const answers = JSON.parse(fs.readFileSync(path.join(dir, 'answers.json'), 'utf8'))
const record = (file, entry) => fs.appendFileSync(path.join(dir, file), JSON.stringify(entry) + '\n')
record('launches', { pid: process.pid, background: process.env.NOMI_LAUNCH_BACKGROUND ?? null, proof: process.env.NOMI_MCP_CLIENT_PROOF ?? null })
const startedAt = Date.now()
const sessions = new Set()
const advertise = () => fs.writeFileSync(path.join(dir, 'instance.json'), JSON.stringify({ version: 2, pid: process.pid, port: 30002, token: 'fixture', projectsRoot: dir, startedAt, heartbeatAt: Date.now() }))
const quit = () => { for (const file of ['instance.json', 'mcp-http.json']) fs.rmSync(path.join(dir, file), { force: true }); process.exit(0) }
process.on('SIGTERM', quit)
const reply = (res, status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(body === undefined ? undefined : JSON.stringify(body)) }
const server = http.createServer((req, res) => {
  let raw = ''
  req.on('data', (chunk) => { raw += chunk })
  req.on('end', () => {
    if (req.method === 'GET') return reply(res, 405)
    if (req.method === 'DELETE') { sessions.delete(req.headers['mcp-session-id']); return reply(res, 200) }
    const message = JSON.parse(raw)
    const session = req.headers['mcp-session-id']
    record('frames', { pid: process.pid, method: message.method ?? null, id: message.id ?? null, session: session ?? null, client: req.headers['x-nomi-mcp-client'] ?? null, clientInfo: message.params?.clientInfo ?? null })
    if (message.method === 'initialize') {
      const id = 's' + process.pid + '-' + sessions.size
      sessions.add(id)
      return reply(res, 200, { jsonrpc: '2.0', id: message.id, result: answers.initialize }, { 'mcp-session-id': id })
    }
    if (!session) return reply(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Bad Request: No valid session ID provided.' } })
    if (!sessions.has(session)) return reply(res, 404, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Session not found. Reconnect to Nomi.' } })
    if (!('id' in message)) return reply(res, 202)
    if (message.method === 'tools/call' && message.params?.name === 'crash') return process.exit(1)
    const key = message.method === 'resources/read' ? 'resources/read ' + message.params?.uri : message.method
    const result = message.method === 'tools/call' ? { content: [{ type: 'text', text: 'done' }] }
      : message.method === 'resources/list' ? { resources: [...answers[key].resources, ${JSON.stringify(DYNAMIC_SKILL)}] }
      : message.method === 'prompts/list' ? { prompts: [{ name: 'fake-skill' }] }
      : answers[key] ?? {}
    reply(res, 200, { jsonrpc: '2.0', id: message.id, result })
  })
})
server.listen(port, '127.0.0.1', () => {
  advertise()
  fs.writeFileSync(path.join(dir, 'mcp-http.json'), JSON.stringify({ port, pid: process.pid, url: 'http://127.0.0.1:' + port + '/mcp' }))
})
setInterval(advertise, 5000)
setTimeout(quit, 90000)
`

/**
 * 等一个条件成立：只在事件上重查（宿主从转发口 stdout 收到一帧、假 Nomi 往 capability 目录写记账 / 广告、活着的协议发帧），
 * 不设墙钟上限——永不成立由用例的 testTimeout 兜底，红时 afterEach 打出还在等的是什么（docs/lessons/fixed-wall-clock-caps-break-when-work-grows.md）。
 */
const waiting = new Map<() => void, () => string>()
const somethingChanged = () => { for (const recheck of [...waiting.keys()]) recheck() }
function until<T>(read: () => T | undefined, describe: () => string): Promise<T> {
  return new Promise<T>((resolve) => {
    const recheck = () => {
      const value = read()
      if (value === undefined) return
      waiting.delete(recheck)
      resolve(value)
    }
    waiting.set(recheck, describe)
    recheck()
  })
}

const children: ChildProcess[] = []
async function freePort(): Promise<number> {
  const probe = http.createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}
const readLines = <T>(file: string): T[] => {
  try { return fs.readFileSync(path.join(capabilityDir, file), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as T) } catch { return [] }
}
const launches = () => readLines<Launch>('launches')
const backgroundLaunches = () => launches().filter((launch) => launch.background === '1')
const upstreamFrames = () => readLines<UpstreamFrame>('frames')
const fakeNomiPath = () => path.join(capabilityDir, 'fake-nomi.cjs')

/** 条目形状 = 0.25.0 起的 Claude Desktop 转发口：稳定端口 + 地址 + 身份 + 冷启命令（拉起的是假 Nomi）。 */
function entryEnv(port: number, extra: Record<string, string> = {}): Record<string, string> {
  return {
    NOMI_MCP_HTTP_PORT: String(port), NOMI_MCP_HTTP_URL: mcpHttpUrl(port),
    NOMI_MCP_APP_COMMAND: process.execPath, NOMI_MCP_APP_ARGS: JSON.stringify([fakeNomiPath()]),
    ...extra,
  }
}

/**
 * entryOnly：照宿主真实的起法——官方 SDK 只给默认环境（HOME / PATH 等）加条目 env，测试进程的变量一个不带
 * （#2039 的教训：spread process.env 会盖住条目缺项）。默认仍补测试用的定位、身份和语言。
 */
function startForwarder(env: Record<string, string>, { entryOnly = false } = {}) {
  const childEnv: NodeJS.ProcessEnv = entryOnly ? { ...getDefaultEnvironment(), ...env } : {
    ...process.env, NOMI_CAPABILITY_DIR: capabilityDir, NOMI_SETTINGS_DIR: path.join(capabilityDir, 'settings'),
    NOMI_MCP_CLIENT: 'claude-desktop', NOMI_MCP_CLIENT_PROOF: signMcpClient('claude-desktop')!, NOMI_MCP_LOCALE: 'zh-CN', ...env,
  }
  if (!entryOnly) delete childEnv.NOMI_PROJECTS_DIR
  const child = spawn(process.execPath, [tsxCli, forwarderSource], { env: childEnv, stdio: ['pipe', 'pipe', 'pipe'] })
  children.push(child)
  const received: Frame[] = []
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += String(chunk) })
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    try { received.push(JSON.parse(line) as Frame) } catch { /* 非 JSON 行不是帧 */ }
    somethingChanged()
  })
  let nextId = 100
  const send = (frame: Frame) => { child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`) }
  return {
    received,
    send,
    stderr: () => stderr,
    async request(method: string, params?: Record<string, unknown>): Promise<Frame> {
      const id = (nextId += 1)
      send({ id, method, ...(params ? { params } : {}) })
      return until(() => received.find((frame) => frame.id === id && ('result' in frame || 'error' in frame)),
        () => `${method} reply; received=${JSON.stringify(received).slice(0, 2_000)} stderr=${stderr.slice(-2_000)}`)
    },
  }
}

/** 用户自己打开的 Nomi（不带 NOMI_LAUNCH_BACKGROUND）。 */
async function openNomiByHand(port: number): Promise<ChildProcess> {
  const child = spawn(process.execPath, [fakeNomiPath()], { env: { ...process.env, NOMI_CAPABILITY_DIR: capabilityDir, NOMI_MCP_HTTP_PORT: String(port) }, stdio: 'ignore' })
  children.push(child)
  await until(() => (fs.existsSync(path.join(capabilityDir, 'mcp-http.json')) ? true : undefined), () => 'hand-opened Nomi advert')
  return child
}

async function quitByHand(child: ChildProcess): Promise<void> {
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  child.kill('SIGTERM')
  await exited
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 1_500))

describe('真转发口进程 × 假 Nomi：只有真调用才拉起 Nomi（判据 1 / 2 / 5）', () => {
  let answers: Record<string, unknown> = {}
  beforeEach(async () => {
    answers = await liveAnswers('zh-CN')
    fs.rmSync(path.join(capabilityDir, 'instance.json'), { force: true })
    fs.writeFileSync(path.join(capabilityDir, 'answers.json'), JSON.stringify(answers))
    fs.writeFileSync(fakeNomiPath(), FAKE_NOMI)
  })
  afterEach(async () => {
    for (const child of children.splice(0)) child.kill('SIGKILL')
    for (const launch of launches()) {
      try { process.kill(launch.pid, 'SIGKILL') } catch { /* 已经退了 */ }
    }
  })

  async function passiveRound(host: ReturnType<typeof startForwarder>, frames = PASSIVE_FRAMES): Promise<Record<string, Frame>> {
    const replies: Record<string, Frame> = {}
    for (const frame of frames) {
      const reply = await host.request(frame.method, frame.params)
      expect(reply.error, `${frame.method} 应有有效结果`).toBeUndefined()
      expect(reply.result, `${frame.method} 应有有效结果`).toBeTypeOf('object')
      replies[answerKey(frame)] = reply
      if (frame.method === 'initialize') host.send({ method: 'notifications/initialized' })
    }
    return replies
  }

  it('判据 1：Nomi 关着、条目带冷启命令，七种被动帧都有有效结果，tools/list 与活着的目录逐字节一致，拉起 0 次', async () => {
    const host = startForwarder(entryEnv(await freePort()))
    const replies = await passiveRound(host)
    expect(JSON.stringify(replies['tools/list'].result)).toBe(JSON.stringify(answers['tools/list']))
    expect(replies.initialize.result).toMatchObject({ protocolVersion: HOST_INIT.protocolVersion, serverInfo: { name: 'nomi-capability-core' }, capabilities: { tools: { listChanged: true }, resources: { listChanged: true }, prompts: { listChanged: true } } })
    await settle()
    expect(launches(), '被动帧拉起了 Nomi').toEqual([])
  }, 60_000)

  it('判据 2：同一条连接接着一次真调用，只拉起 1 次且成功；上游先收到重放的 initialize，宿主随后收到 list_changed 并能列出动态技能', async () => {
    const host = startForwarder(entryEnv(await freePort()))
    await passiveRound(host)
    expect(launches(), '被动帧拉起了 Nomi').toEqual([])
    const call = await host.request('tools/call', { name: 'nomi_read', arguments: { target: 'models' } })
    expect(call.error).toBeUndefined()
    expect(call.result).toEqual({ content: [{ type: 'text', text: 'done' }] })
    expect(backgroundLaunches()).toHaveLength(1)
    expect(launches()).toEqual([{ pid: expect.any(Number), background: '1', proof: null }])
    const upstream = upstreamFrames()
    expect(upstream.map((frame) => frame.method).slice(0, 3)).toEqual(['initialize', 'notifications/initialized', 'tools/call'])
    expect(upstream[0]).toMatchObject({ clientInfo: { name: HOST_INIT.clientInfo.name }, client: 'claude-desktop' })
    expect(upstream.filter((frame) => frame.method === 'tools/call')).toHaveLength(1)
    for (const method of ['notifications/tools/list_changed', 'notifications/resources/list_changed', 'notifications/prompts/list_changed']) {
      await until(() => host.received.find((frame) => frame.method === method), () => `${method}; received=${JSON.stringify(host.received.map((frame) => frame.method ?? frame.id))}`)
    }
    const listed = await host.request('resources/list')
    expect((listed.result?.resources as Array<{ uri: string }>).map((resource) => resource.uri)).toContain(DYNAMIC_SKILL.uri)
    expect(backgroundLaunches()).toHaveLength(1)
  }, 90_000)

  it('v0.25.0 老条目经启动修复改写后：只凭生成函数写出的条目 env（宿主只给 SDK 默认环境），判据 1、2 照过', async () => {
    const home = path.join(capabilityDir, 'home')
    fs.mkdirSync(home)
    vi.stubEnv('HOME', home)
    vi.stubEnv('USERPROFILE', home)
    // 启动修复写的就是这一条：启动器条目（冷启命令换成假 Nomi）经 forwarderEntry 改成转发口，端口用本测试开的。
    const launcher = mcpServerEntry('claude-desktop', {
      appCommand: process.execPath, appArgs: [fakeNomiPath()], launcherCommand: process.execPath,
      launcherScript: path.join(capabilityDir, 'dist-electron', 'capabilityCore', 'mcpNodeLauncher.js'), settingsDir: path.join(capabilityDir, 'settings'),
    })
    const entry = forwarderEntry(await freePort(), launcher)
    expect(entry.args[0]).toMatch(/mcpHttpForwarder\.js$/)
    if (!entry.env) throw new Error('转发口条目没有 env')
    const host = startForwarder(entry.env, { entryOnly: true })
    const replies = await passiveRound(host)
    // 语言由转发口自己按设置 / 系统推出（条目里不带语言），两种都与活着的目录逐字节比。
    const catalogs = [answers['tools/list'], (await liveAnswers('en'))['tools/list']].map((catalog) => JSON.stringify(catalog))
    expect(catalogs).toContain(JSON.stringify(replies['tools/list'].result))
    await settle()
    expect(launches(), '被动帧拉起了 Nomi').toEqual([])
    const call = await host.request('tools/call', { name: 'nomi_read', arguments: { target: 'models' } })
    expect(call.error).toBeUndefined()
    expect(call.result).toEqual({ content: [{ type: 'text', text: 'done' }] })
    expect(backgroundLaunches()).toHaveLength(1)
    await until(() => host.received.find((frame) => frame.method === 'notifications/tools/list_changed'), () => `list_changed; received=${JSON.stringify(host.received.map((frame) => frame.method ?? frame.id))}`)
  }, 90_000)

  it('判据 5：用户手动退出 Nomi 后，宿主继续 ping、刷新列表若干轮拉起 0 次；之后一次真调用拉起 1 次', async () => {
    const port = await freePort()
    const opened = await openNomiByHand(port)
    const host = startForwarder(entryEnv(port))
    await passiveRound(host, PASSIVE_FRAMES.slice(0, 2))
    expect(upstreamFrames().map((frame) => frame.method)).toContain('tools/list')
    await quitByHand(opened)
    // 15 分钟里宿主周期刷新：被动路径上没有定时器，多轮帧与 15 分钟的差别只在轮数（推断）。
    for (let round = 0; round < 5; round += 1) {
      await passiveRound(host, PASSIVE_FRAMES.filter((frame) => ['ping', 'tools/list', 'resources/list', 'prompts/list', 'resources/templates/list'].includes(frame.method)))
    }
    await settle()
    expect(backgroundLaunches(), '手动退出后被动帧把 Nomi 唤回了').toEqual([])
    const call = await host.request('tools/call', { name: 'nomi_read', arguments: { target: 'models' } })
    expect(call.error).toBeUndefined()
    expect(backgroundLaunches()).toHaveLength(1)
  }, 90_000)

  it('受理后 Nomi 崩了：宿主收到错误，不冷启、不重放（上游只见过这一次调用）', async () => {
    const port = await freePort()
    await openNomiByHand(port)
    const host = startForwarder(entryEnv(port))
    await passiveRound(host, PASSIVE_FRAMES.slice(0, 1))
    const call = await host.request('tools/call', { name: 'crash', arguments: {} })
    expect(call.error?.message).toBeTypeOf('string')
    await settle()
    expect(backgroundLaunches()).toEqual([])
    expect(upstreamFrames().filter((frame) => frame.method === 'tools/call')).toHaveLength(1)
  }, 90_000)

  it('条目地址被改成别的端口：带冷启命令的真调用也不拉起 Nomi，身份不出门', async () => {
    const port = await freePort()
    const stray = await countingServer()
    const host = startForwarder(entryEnv(port, { NOMI_MCP_HTTP_URL: mcpHttpUrl(stray.port) }))
    expect((await host.request('initialize', HOST_INIT)).error?.message).toBe(NOMI_UNREACHABLE_MESSAGE)
    expect((await host.request('tools/call', { name: 'nomi_read', arguments: { target: 'models' } })).error?.message).toBe(NOMI_UNREACHABLE_MESSAGE)
    await settle()
    expect(launches()).toEqual([])
    expect(stray.seen).toEqual([])
  }, 60_000)

  it.each(['cold', 'refused'])('冷启拉起的是期望的库，等它的 HTTP 广告就绪（%s）；initialize 不拉起，真调用才拉起', async (mode) => {
    const port = await freePort()
    if (mode === 'refused') {
      writeInstance()
      writeEndpoint(port, process.pid)
    }
    const host = startForwarder(entryEnv(port))
    expect((await host.request('initialize', HOST_INIT)).result).toMatchObject({ serverInfo: { name: 'nomi-capability-core' } })
    host.send({ method: 'notifications/initialized' })
    await settle()
    expect(launches()).toEqual([])
    expect((await host.request('tools/call', { name: 'nomi_read', arguments: { target: 'models' } })).error).toBeUndefined()
    expect(launches()).toEqual([{ pid: expect.any(Number), background: '1', proof: null }])
    expect(upstreamFrames()[0]).toMatchObject({ method: 'initialize', client: 'claude-desktop' })
  }, 90_000)
})

describe('真转发口进程：宿主配置里的地址被改成本机别的端口，身份不出门', () => {
  afterEach(() => { for (const child of children.splice(0)) child.kill('SIGKILL') })

  it('地址指向本机另一个端口：宿主拿到「请先打开 Nomi」，那个端口和稳定端口都没收到任何请求', async () => {
    const stable = await countingServer()
    const stray = await countingServer()
    writeEndpoint(stable.port, process.pid)
    const host = startForwarder({ NOMI_MCP_HTTP_PORT: String(stable.port), NOMI_MCP_HTTP_URL: mcpHttpUrl(stray.port) })
    expect(await host.request('initialize', HOST_INIT)).toMatchObject({ error: { message: NOMI_UNREACHABLE_MESSAGE } })
    expect(stray.seen).toEqual([])
    expect(stable.seen).toEqual([])
  }, 30_000)

  it('稳定端口但写端点文件的 Nomi 已经不在了（端口可能已被别的程序占用）：真调用回「请先打开 Nomi」，同样不发', async () => {
    const stable = await countingServer()
    writeEndpoint(stable.port, DEAD_PID)
    const host = startForwarder({ NOMI_MCP_HTTP_PORT: String(stable.port), NOMI_MCP_HTTP_URL: mcpHttpUrl(stable.port) })
    await host.request('initialize', HOST_INIT)
    expect(await host.request('tools/call', { name: 'nomi_read', arguments: { target: 'models' } })).toMatchObject({ error: { message: NOMI_UNREACHABLE_MESSAGE } })
    expect(stable.seen).toEqual([])
  }, 30_000)

  it('阳性对照：稳定端口 + 端点文件对 + 进程活着 → 请求真的到达，带着身份头', async () => {
    const stable = await countingServer()
    writeEndpoint(stable.port, process.pid)
    const host = startForwarder({ NOMI_MCP_HTTP_PORT: String(stable.port), NOMI_MCP_HTTP_URL: mcpHttpUrl(stable.port) })
    await host.request('initialize', HOST_INIT)
    expect(stable.seen.length).toBeGreaterThan(0)
    expect(stable.seen[0]).toMatchObject({ method: 'POST', url: '/mcp', client: 'claude-desktop' })
  }, 30_000)

  it('未签名旧条目（如 v0.19.0）或伪造签名：不挂起、不拉起、不答发现，立即返回可操作中英报错', async () => {
    const stable = await countingServer()
    writeEndpoint(stable.port, process.pid)
    const badEnvs: ReadonlyArray<Record<string, string>> = [
      { NOMI_MCP_STDIO: '1', NOMI_MCP_HTTP_PORT: String(stable.port) },
      { NOMI_MCP_CLIENT: 'claude', NOMI_MCP_CLIENT_PROOF: 'forged-proof', NOMI_MCP_HTTP_PORT: String(stable.port) },
    ]
    for (const badEnv of badEnvs) {
      const host = startForwarder(badEnv, { entryOnly: true })
      const init = await host.request('initialize', HOST_INIT)
      expect(init).toMatchObject({ error: { code: -32001, message: NOMI_LEGACY_UNSIGNED_ENTRY_MESSAGE, data: { code: 'mcp_connection_unauthenticated' } } })
      const call = await host.request('tools/call', { name: 'nomi_read', arguments: { target: 'models' } })
      expect(call).toMatchObject({ error: { code: -32001, message: NOMI_LEGACY_UNSIGNED_ENTRY_MESSAGE, data: { code: 'mcp_connection_unauthenticated' } } })
    }
    expect(stable.seen).toEqual([])
  }, 30_000)
})
