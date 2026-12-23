// 本机 HTTP 直连里「助手连上了」的记账边界：只有口令验过的真助手握手才记；口令错、没带身份、
// Nomi 自己的连接测试（nomi-verify）都不记——否则「测试连接」会让卡片误以为助手来过。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MCP_VERIFY_PROBE_NAME, mcpHttpIdentityHeaders } from './mcpHttpEndpoint'
import { createLoopbackMcpHttpSession, startMcpHttpServer, type McpHttpServerHandle } from './mcpHttpServer'
import { createMcpUsageRegistry } from './mcpUsageRegistry'
import { ensureToken, signMcpClient } from './security'

let capabilityDir: string
let server: McpHttpServerHandle
const connected = vi.fn<(client: string, name: string | undefined) => void>()
const rpc = vi.fn(() => null)

beforeEach(async () => {
  connected.mockReset()
  rpc.mockClear()
  capabilityDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-http-usage-'))
  vi.stubEnv('NOMI_CAPABILITY_DIR', capabilityDir)
  ensureToken()
  server = await startMcpHttpServer({
    port: 0,
    onClientConnected: connected,
    sessionFor: (identity) => createLoopbackMcpHttpSession({ identity, rpc, fetchImpl: fetch, getLocale: () => 'zh-CN' }),
  })
})

afterEach(async () => {
  await server.close()
  vi.unstubAllEnvs()
})

const initialize = (name: string) => JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name, version: '1' } } })
const post = (body: string, headers: Record<string, string>) => fetch(server.url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
  body,
})
const identity = (client: string) => mcpHttpIdentityHeaders(client, signMcpClient(client) ?? '')

describe('HTTP 握手记账', () => {
  it.each<{ status: number; headers: Record<string, string>; bodies: string[] }>([
    { status: 406, headers: { accept: 'application/json' }, bodies: [initialize('claude-code')] },
    { status: 415, headers: { 'content-type': 'text/plain' }, bodies: [initialize('claude-code')] },
    { status: 400, headers: {}, bodies: [
      '{',
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      // 参数能过 isInitializeRequest，但整个 JSON-RPC 帧不合法。
      JSON.stringify({ ...JSON.parse(initialize('claude-code')), jsonrpc: '1.0' }),
    ] },
  ])('拒绝 $status 不刷新上次连接，随后合法握手只刷新一次', async ({ status, headers, bodies }) => {
    let now = 100
    const usage = createMcpUsageRegistry({ now: () => now })
    usage.connected('claude', 'previous')
    connected.mockImplementation(usage.connected)
    now = 200
    for (const body of bodies) {
      const rejected = await post(body, { ...identity('claude'), ...headers })
      await rejected.text()
      expect(rejected.status).toBe(status)
      expect.soft(connected, body).not.toHaveBeenCalled()
      expect.soft(usage.snapshot().claude, body).toMatchObject({ lastSeenAt: 100, reportedName: 'previous' })
    }
    connected.mockClear()
    now = 300
    const accepted = await post(initialize('claude-code'), identity('claude'))
    await accepted.text()
    expect(accepted.status).toBe(200)
    expect(connected).toHaveBeenCalledExactlyOnceWith('claude', 'claude-code')
    expect(usage.snapshot().claude).toMatchObject({ lastSeenAt: 300, reportedName: 'claude-code' })
  })

  it('口令验过的助手握手 → 记一次，带上它的自报名', async () => {
    const response = await post(initialize('claude-code'), identity('claude'))
    expect(response.status).toBe(200)
    await response.text()
    const initialized = await post(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), {
      ...identity('claude'), 'mcp-session-id': response.headers.get('mcp-session-id')!, 'mcp-protocol-version': '2025-11-25',
    })
    expect(initialized.status).toBe(202)
    expect(connected).toHaveBeenCalledExactlyOnceWith('claude', 'claude-code')
    expect(rpc).not.toHaveBeenCalled()
  })

  it('断线后重连 → 再记一次（账本里计数不清零，由账本决定）', async () => {
    await (await post(initialize('claude-code'), identity('claude'))).text()
    await (await post(initialize('claude-code'), identity('claude'))).text()
    expect(connected).toHaveBeenCalledTimes(2)
  })

  it('口令错 / 没带身份 → 一次都不记', async () => {
    await (await post(initialize('claude-code'), mcpHttpIdentityHeaders('claude', 'not-a-proof'))).text()
    await (await post(initialize('claude-code'), {})).text()
    expect(connected).not.toHaveBeenCalled()
  })

  it('自报名冒充别的助手也没用：记在口令认出的那个 key 名下', async () => {
    await (await post(initialize('cursor'), identity('claude'))).text()
    expect(connected).toHaveBeenCalledWith('claude', 'cursor')
  })

  it('Nomi 自己的连接测试（nomi-verify）不算助手来过', async () => {
    await (await post(initialize(MCP_VERIFY_PROBE_NAME), identity('claude'))).text()
    expect(connected).not.toHaveBeenCalled()
  })
})
