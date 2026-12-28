// Single stdio -> local Streamable HTTP forwarder shared by every MCP entry (current & legacy).
// Passive frames are answered locally without booting Nomi; the first real call cold-boots Nomi
// in the background and forwards to it. Unsigned/invalid legacy entries fail closed immediately
// with an actionable zh/en message — never booting, never answering discovery, never hanging.
import { Socket } from 'node:net'

import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { isJSONRPCRequest } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'

import { bridgeStdioToHttp, NOMI_LEGACY_UNSIGNED_ENTRY_MESSAGE, type OfflineDiscovery } from './mcpHttpBridge'
import { McpConnectionAuthenticationError } from './mcpConnectionContext'
import { ensureLiveInstance, probeLoopbackConnect, readLiveInstance, resolveDefaultAppCommand, resolveLauncherLocale, stopTestInstance } from './mcpInstanceBoot'
import { MCP_HTTP_DEFAULT_PORT, configuredForwarderUrl, forwarderFetch, liveForwarderUrl, mcpHttpUrl } from './mcpHttpEndpoint'
import { answerPassiveRequest, isPassiveRequest } from './mcpPassiveDiscovery'
import { jsonRpcErrorResponse } from './mcpProtocol'
import { MCP_CANCELLED_IN_FLIGHT_EVENT, MCP_TRANSPORT_ERROR_EVENT } from './mcpStdioDiagnostics'
import { MCP_CLIENT_ENV, MCP_CLIENT_PROOF_ENV, verifyMcpClient } from './security'

const client = String(process.env[MCP_CLIENT_ENV] || '').trim()
const proof = String(process.env[MCP_CLIENT_PROOF_ENV] || '').trim()
const reportError = (error: Error) => process.stderr.write(`[nomi-mcp] ${MCP_TRANSPORT_ERROR_EVENT} message=${JSON.stringify(error.message)}\n`)

// Windows Electron replaces process.stdin with an EOF-only Readable (lib/common/init.ts).
// Read the host's inherited pipe directly. Bare Node launchers must keep the SDK's own stream.
const input = process.platform === 'win32' && process.type === 'browser' && process.stdin.fd !== 0
  ? new Socket({ fd: 0, readable: true, writable: false })
  : undefined
const transport = new StdioServerTransport(input)

if (!verifyMcpClient(client, proof)) {
  transport.onmessage = (message) => {
    if (isJSONRPCRequest(message)) {
      void transport.send(jsonRpcErrorResponse(message.id, -32001, NOMI_LEGACY_UNSIGNED_ENTRY_MESSAGE, { code: new McpConnectionAuthenticationError().code })).catch(reportError)
    }
  }
  transport.onerror = reportError
  transport.onclose = () => { process.exit(0) }
  void transport.start()
} else {
  const target = configuredForwarderUrl()
  // 地址被改的条目：一帧也不本地答、一次也不拉起，每个请求都回「请先打开 Nomi」，身份不出门。
  let forwarderDispatcher: Promise<unknown> | undefined
  const loopbackAgent = () => (
    forwarderDispatcher ??= import('undici').then(({ Agent }) => new Agent({ headersTimeout: 0, bodyTimeout: 0 }))
  )
  const ready = (_instance: unknown, signal?: AbortSignal) => {
    const live = liveForwarderUrl()
    if (!live) return 'pending' as const
    const port = Number(new URL(live).port)
    return Number.isInteger(port) && port > 0 ? probeLoopbackConnect(port, signal) : ('ready' as const)
  }
  const appCommand = String(process.env.NOMI_MCP_APP_COMMAND || '').trim() || resolveDefaultAppCommand()
  const offlineDiscovery: OfflineDiscovery | undefined = target ? {
    isPassive: isPassiveRequest,
    answer: (request) => answerPassiveRequest(request, resolveLauncherLocale()),
    instance: () => {
      if (!liveForwarderUrl()) return null
      const live = readLiveInstance()
      return live ? `${live.pid}:${live.startedAt}` : null
    },
    ...(appCommand ? { boot: async (signal: AbortSignal) => { await ensureLiveInstance(signal, undefined, ready) } } : {}),
  } : undefined

  const upstream = new StreamableHTTPClientTransport(new URL(target ?? mcpHttpUrl(MCP_HTTP_DEFAULT_PORT)), {
    fetch: forwarderFetch(client, proof, async (input, init) => {
      return fetch(input, { ...init, dispatcher: await loopbackAgent() } as RequestInit)
    }),
    requestInit: { redirect: 'error' },
  })

  // stdout 整条给 JSON-RPC；诊断只走 stderr。
  void bridgeStdioToHttp(transport, upstream, {
    onError: reportError,
    onClose: (inFlightAtClose) => {
      if (inFlightAtClose > 0) process.stderr.write(`[nomi-mcp] ${MCP_CANCELLED_IN_FLIGHT_EVENT} count=${inFlightAtClose}\n`)
    },
    offline: offlineDiscovery,
  }).then(() => { stopTestInstance(); process.exit(0) })
}
