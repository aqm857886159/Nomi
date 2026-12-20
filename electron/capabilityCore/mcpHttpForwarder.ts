// A URL-only entry cannot launch a missing desktop. The host owns this stdio process,
// which connects the SDK transports once the expected library advertises both listeners.
// Nomi 没开时被动帧由共用核本地答（不拉起）；第一个真调用才冷启（docs/plan/2026-12-17-mcp-session-home.md）。
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'

import { bridgeStdioToHttp, type OfflineDiscovery } from './mcpHttpBridge'
import { ensureLiveInstance, probeLoopbackConnect, readLiveInstance, resolveLauncherLocale, stopTestInstance } from './mcpInstanceBoot'
import { MCP_HTTP_DEFAULT_PORT, ForwarderTargetRefused, configuredForwarderUrl, forwarderFetch, liveForwarderUrl, mcpHttpUrl } from './mcpHttpEndpoint'
import { answerPassiveRequest, isPassiveRequest } from './mcpPassiveDiscovery'
import { MCP_TRANSPORT_ERROR_EVENT } from './mcpStdioDiagnostics'
import { MCP_CLIENT_ENV, MCP_CLIENT_PROOF_ENV, verifyMcpClient } from './security'

const client = String(process.env[MCP_CLIENT_ENV] || '').trim()
const proof = String(process.env[MCP_CLIENT_PROOF_ENV] || '').trim()
const target = configuredForwarderUrl()
// 地址被改、身份签名不对的条目：一帧也不本地答、一次也不拉起，每个请求都回「请先打开 Nomi」。
const trusted = Boolean(target) && verifyMcpClient(client, proof)
let forwarderDispatcher: Promise<unknown> | undefined
const loopbackAgent = () => (
  forwarderDispatcher ??= import('undici').then(({ Agent }) => new Agent({ headersTimeout: 0, bodyTimeout: 0 }))
)
const send = forwarderFetch(client, proof, async (input, init) => (
  fetch(input, { ...init, dispatcher: await loopbackAgent() } as RequestInit)
))
const ready = (_instance: unknown, signal?: AbortSignal) => {
  const live = liveForwarderUrl()
  if (!live) return 'pending' as const
  const port = Number(new URL(live).port)
  return Number.isInteger(port) && port > 0 ? probeLoopbackConnect(port, signal) : ('ready' as const)
}

const offline: OfflineDiscovery | undefined = trusted ? {
  isPassive: isPassiveRequest,
  answer: (request) => answerPassiveRequest(request, resolveLauncherLocale()),
  instance: () => {
    if (!liveForwarderUrl()) return null
    const live = readLiveInstance()
    return live ? `${live.pid}:${live.startedAt}` : null
  },
  ...(process.env.NOMI_MCP_APP_COMMAND ? { boot: async (signal: AbortSignal) => { await ensureLiveInstance(signal, undefined, ready) } } : {}),
} : undefined

const upstream = new StreamableHTTPClientTransport(new URL(target ?? mcpHttpUrl(MCP_HTTP_DEFAULT_PORT)), {
  fetch: async (input, init) => {
    const requested = input instanceof Request ? input.url : String(input)
    if (!trusted || requested !== target) throw new ForwarderTargetRefused(requested)
    return send(input, init)
  },
  requestInit: { redirect: 'error' },
})

// stdout 整条给 JSON-RPC；诊断只走 stderr（事件名与两条启动器共用一个常量）。
void bridgeStdioToHttp(new StdioServerTransport(), upstream, {
  onError: (error) => process.stderr.write(`[nomi-mcp] ${MCP_TRANSPORT_ERROR_EVENT} message=${JSON.stringify(error.message)}\n`),
  offline,
}).then(() => { stopTestInstance(); process.exit(0) })
