// 写进宿主配置的 nomi 条目，单凭它自己就得找回写它的那个实例。
//
// 客户端（Claude Code / Codex …）起 launcher 时给的是官方 SDK 的默认环境（HOME / PATH 等）加条目 env，
// 不会带上 Nomi 进程自己的环境。所以这里每条用例都照这个形状起**真的** launcher（源码经 tsx 跑），
// 走官方 Client + StdioClientTransport，不往 env 里塞任何测试进程的变量——旧用例 spread process.env，
// 正好看不见「定位只存在于 Nomi 进程环境里」这类缺口（2026-12-17 夜跑 mcp-connection-* 两条红的根因）。
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let appDir = ''
let userDataDir = ''

vi.mock('electron', () => ({
  app: {
    getAppPath: () => appDir,
    getPath: () => userDataDir,
    getName: () => 'Nomi',
    isPackaged: false,
  },
}))

import { mcpServerEntry } from './mcpConfig'
import { writeInstanceAdvertisement } from './lockfile'
import { MCP_HTTP_DEFAULT_PORT, MCP_HTTP_PORT_ENV, writeMcpHttpEndpoint } from './mcpHttpEndpoint'
import { CAPABILITY_DIR_ENV, ensureToken } from './security'
import { getProjectLocationState, PROJECT_ROOT_ENV } from '../runtimePaths'
import { pickProjectLocation } from '../settings/projectLocationIpc'
import { SETTINGS_ROOT_ENV } from '../settings/settingsRoot'

const require = createRequire(import.meta.url)
const tsxCli = require.resolve('tsx/cli')
const launcherSource = path.join(process.cwd(), 'electron', 'capabilityCore', 'mcpNodeLauncher.ts')
const roots: string[] = []
const servers: http.Server[] = []
const clients: Client[] = []

function tempDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `nomi-mcp-location-${label}-`))
  roots.push(dir)
  return dir
}

/** 创作者的主目录：客户端起 launcher 时 SDK 默认环境带过去的就是它。 */
function useHome(home: string): void {
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
}

async function freePort(): Promise<number> {
  const probe = http.createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', () => resolve()))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}

/** 假的 Nomi Streamable HTTP 端点：tools/call 回一个记号，证明 forwarder 连到的是这一个实例。 */
async function fakeInstance(marker: string, listenPort = 0): Promise<number> {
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
      return reply(response, 200, { jsonrpc: '2.0', id: frame.id, result: { content: [{ type: 'text', text: marker }] } })
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(listenPort, '127.0.0.1', () => resolve()))
  return (server.address() as { port: number }).port
}

/** 照 appIntegration + startDesktopMcpHttp 写广告的方式：库根与「是否默认」都从 getProjectLocationState 这一个主人读。 */
async function advertiseThisInstance(marker: string, listenPort = 0): Promise<number> {
  const port = await fakeInstance(marker, listenPort)
  const location = getProjectLocationState()
  const now = Date.now()
  writeInstanceAdvertisement({
    version: 2, pid: process.pid, port, token: crypto.randomBytes(8).toString('hex'),
    startedAt: now, projectsRoot: location.path, heartbeatAt: now, appVersion: 'test',
  }, location.source === 'default')
  writeMcpHttpEndpoint(port)
  return port
}

/** 客户端视角：只拿写进配置的条目 env，交给官方 SDK 起 launcher（SDK 自己垫默认环境）。 */
async function connectAsHost(env: Record<string, string> | undefined): Promise<Client> {
  const transport = new StdioClientTransport({ command: process.execPath, args: [tsxCli, launcherSource], env, stderr: 'pipe' })
  let stderr = ''
  transport.stderr?.on('data', (chunk: Buffer | string) => { stderr += String(chunk) })
  const client = new Client({ name: 'entry-location-test', version: '1' })
  client.onerror = () => {}
  clients.push(client)
  try {
    await client.connect(transport, { timeout: 20_000 })
  } catch (error) {
    throw new Error(`launcher 握手失败：${error instanceof Error ? error.message : String(error)} ${stderr}`.slice(0, 800), { cause: error })
  }
  return client
}

async function listedProjects(client: Client): Promise<string> {
  const result = await client.callTool({ name: 'nomi_read', arguments: { target: 'projects' } }, { timeout: 20_000 })
  return JSON.stringify(result)
}

beforeEach(() => {
  appDir = tempDir('app')
  userDataDir = tempDir('user-data')
  for (const name of [CAPABILITY_DIR_ENV, PROJECT_ROOT_ENV, SETTINGS_ROOT_ENV, MCP_HTTP_PORT_ENV]) vi.stubEnv(name, undefined)
})
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => undefined)
  for (const server of servers.splice(0)) server.close()
  vi.unstubAllEnvs()
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('写进宿主配置的条目自带实例定位', () => {
  it('能力目录被指到别处的实例：条目写明它与隔离端口，launcher 只凭条目就验得过签名', async () => {
    useHome(tempDir('empty-home'))
    const capabilityDir = tempDir('capability')
    const isolatedPort = String(await freePort())
    vi.stubEnv(CAPABILITY_DIR_ENV, capabilityDir)
    vi.stubEnv(MCP_HTTP_PORT_ENV, isolatedPort)
    ensureToken()
    const entry = mcpServerEntry('claude')
    expect(entry.env?.[CAPABILITY_DIR_ENV]).toBe(capabilityDir)
    expect(entry.env?.[MCP_HTTP_PORT_ENV]).toBe(isolatedPort)

    const client = await connectAsHost(entry.env)
    const tools = await client.listTools(undefined, { timeout: 20_000 })
    expect(tools.tools.length).toBeGreaterThan(0)
  })

  it('项目库由环境指定的实例：条目写明它与隔离端口，launcher 连到的是这个库的实例', async () => {
    useHome(tempDir('empty-home'))
    vi.stubEnv(CAPABILITY_DIR_ENV, tempDir('capability'))
    const library = tempDir('env-library')
    vi.stubEnv(PROJECT_ROOT_ENV, library)
    ensureToken()
    const port = await advertiseThisInstance('ENV-LIBRARY')
    vi.stubEnv(MCP_HTTP_PORT_ENV, String(port))
    const entry = mcpServerEntry('claude')
    expect(entry.env?.[PROJECT_ROOT_ENV]).toBe(library)
    expect(entry.env?.[MCP_HTTP_PORT_ENV]).toBe(String(port))

    expect(await listedProjects(await connectAsHost(entry.env))).toContain('ENV-LIBRARY')
  })

  it('默认位置的创作者：条目不多写定位，照样验得过签名', async () => {
    useHome(tempDir('creator-home'))
    ensureToken()
    const entry = mcpServerEntry('claude')
    expect(entry.env?.[CAPABILITY_DIR_ENV]).toBeUndefined()
    expect(entry.env?.[PROJECT_ROOT_ENV]).toBeUndefined()
    expect(entry.env?.[MCP_HTTP_PORT_ENV]).toBeUndefined()
    expect(entry.env?.[SETTINGS_ROOT_ENV]).toBe(userDataDir)

    const client = await connectAsHost(entry.env)
    const tools = await client.listTools(undefined, { timeout: 20_000 })
    expect(tools.tools.length).toBeGreaterThan(0)
  })

  it('在设置里换过项目目录的创作者：条目只带设置根，launcher 经 project-location.json 连到换过的库', async () => {
    useHome(tempDir('creator-home'))
    ensureToken()
    // 走创作者在设置里点「更改位置」的那条产品路径（选目录对话框换成直接给一个目录）。
    const moved = tempDir('moved-library')
    const picked = await pickProjectLocation({ showOpenDialog: async () => ({ canceled: false, filePaths: [moved] }) })
    expect(picked.ok).toBe(true)
    expect(getProjectLocationState()).toEqual({ path: moved, source: 'custom' })
    await advertiseThisInstance('MOVED-LIBRARY', MCP_HTTP_DEFAULT_PORT)
    const entry = mcpServerEntry('claude')
    expect(entry.env?.[PROJECT_ROOT_ENV]).toBeUndefined()
    expect(entry.env?.[CAPABILITY_DIR_ENV]).toBeUndefined()
    expect(entry.env?.[MCP_HTTP_PORT_ENV]).toBeUndefined()

    expect(await listedProjects(await connectAsHost(entry.env))).toContain('MOVED-LIBRARY')
  })
})
