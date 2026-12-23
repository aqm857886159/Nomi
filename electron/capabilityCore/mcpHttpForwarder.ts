// Single stdio -> local Streamable HTTP forwarder shared by every MCP entry (current & legacy).
// Passive frames are answered locally without booting Nomi; the first real call cold-boots Nomi
// in the background and forwards to it. Unsigned/invalid legacy entries fail closed immediately
// with an actionable zh/en message — never booting, never answering discovery, never hanging.
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'

import { bridgeStdioToHttp, NOMI_LEGACY_UNSIGNED_ENTRY_MESSAGE, type OfflineDiscovery } from './mcpHttpBridge'
import { McpConnectionAuthenticationError } from './mcpConnectionContext'
import { ensureLiveInstance, probeLoopbackConnect, readLiveInstance, resolveDefaultAppCommand, resolveLauncherLocale, stopTestInstance } from './mcpInstanceBoot'
import { MCP_HTTP_DEFAULT_PORT, ForwarderTargetRefused, configuredForwarderUrl, forwarderFetch, liveForwarderUrl, mcpHttpUrl } from './mcpHttpEndpoint'
import { answerPassiveRequest, isPassiveRequest } from './mcpPassiveDiscovery'
import { jsonRpcErrorResponse } from './mcpProtocol'
import { MCP_CANCELLED_IN_FLIGHT_EVENT, MCP_TRANSPORT_ERROR_EVENT } from './mcpStdioDiagnostics'
import { MCP_CLIENT_ENV, MCP_CLIENT_PROOF_ENV, verifyMcpClient } from './security'

const client = String(process.env[MCP_CLIENT_ENV] || '').trim()
const proof = String(process.env[MCP_CLIENT_PROOF_ENV] || '').trim()
const reportError = (error: Error) => process.stderr.write(`[nomi-mcp] ${MCP_TRANSPORT_ERROR_EVENT} message=${JSON.stringify(error.message)}\n`)

if (!verifyMcpClient(client, proof)) {
  const transport = new StdioServerTransport()
  transport.onmessage = (message) => {
    if ('method' in message && 'id' in message && (typeof message.id === 'string' || typeof message.id === 'number')) {
      void transport.send(jsonRpcErrorResponse(message.id, -32001, NOMI_LEGACY_UNSIGNED_ENTRY_MESSAGE, { code: new McpConnectionAuthenticationError().code })).catch(reportError)
    }
  }
  transport.onerror = reportError
  transport.onclose = () => { process.exit(0) }
  void transport.start()
} else {
  const target = configuredForwarderUrl()
  // 地址被改的条目：一帧也不本地答、一次也不拉起，每个请求都回「请先打开 Nomi」，身份不出门。
  const trusted = Boolean(target)
  let forwarderDispatcher: Promise<unknown> | undefined
  const loopbackAgent = () => (
    forwarderDispatcher ??= import('undici').then(({ Agent }) => new Agent({ headersTimeout: 0, bodyTimeout: 0 }))
  )
  const send = forwarderFetch(client, proof, async (input, init) => {
    const headers = new Headers(init?.headers)
    // Prevent reusing a dead Nomi's idle keep-alive socket (which throws UND_ERR_SOCKET instead of ECONNREFUSED).
    if ((init?.method ?? 'GET').toUpperCase() === 'POST') headers.set('connection', 'close')
    return fetch(input, { ...init, headers, dispatcher: await loopbackAgent() } as RequestInit)
  })
  const ready = (_instance: unknown, signal?: AbortSignal) => {
    const live = liveForwarderUrl()
    if (!live) return 'pending' as const
    const port = Number(new URL(live).port)
    return Number.isInteger(port) && port > 0 ? probeLoopbackConnect(port, signal) : ('ready' as const)
  }
  const appCommand = String(process.env.NOMI_MCP_APP_COMMAND || '').trim() || resolveDefaultAppCommand()
  const offlineDiscovery: OfflineDiscovery | undefined = trusted ? {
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
    fetch: async (input, init) => {
      const requested = input instanceof Request ? input.url : String(input)
      if (!trusted || requested !== target) throw new ForwarderTargetRefused(requested)
      return send(input, init)
    },
    requestInit: { redirect: 'error' },
  })

  // stdout 整条给 JSON-RPC；诊断只走 stderr。
  void bridgeStdioToHttp(new StdioServerTransport(), upstream, {
    onError: reportError,
    onClose: (inFlightAtClose) => {
      if (inFlightAtClose > 0) process.stderr.write(`[nomi-mcp] ${MCP_CANCELLED_IN_FLIGHT_EVENT} count=${inFlightAtClose}\n`)
    },
    offline: offlineDiscovery,
  }).then(() => { stopTestInstance(); process.exit(0) })
}
