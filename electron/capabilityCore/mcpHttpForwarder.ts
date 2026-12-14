// A URL-only entry cannot launch a missing desktop. The host owns this stdio process,
// which connects the SDK transports once the expected library advertises both listeners.
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'

import { bridgeStdioToHttp } from './mcpHttpBridge'
import { probeLoopbackConnect, runWithLiveInstance, stopTestInstance } from './mcpInstanceBoot'
import { MCP_HTTP_DEFAULT_PORT, ForwarderTargetRefused, configuredForwarderUrl, forwarderFetch, liveForwarderUrl, mcpHttpUrl } from './mcpHttpEndpoint'
import { MCP_TRANSPORT_ERROR_EVENT } from './mcpStdioDiagnostics'
import { MCP_CLIENT_ENV, MCP_CLIENT_PROOF_ENV, verifyMcpClient } from './security'

const client = String(process.env[MCP_CLIENT_ENV] || '').trim()
const proof = String(process.env[MCP_CLIENT_PROOF_ENV] || '').trim()
const target = configuredForwarderUrl()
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

const upstream = new StreamableHTTPClientTransport(new URL(target ?? mcpHttpUrl(MCP_HTTP_DEFAULT_PORT)), {
  fetch: async (input, init) => {
    const requested = input instanceof Request ? input.url : String(input)
    if (!target || requested !== target || !verifyMcpClient(client, proof)) throw new ForwarderTargetRefused(requested)
    // Never start an instance to close a session or reconnect a passive SSE listener.
    if (init?.method !== 'POST' || !process.env.NOMI_MCP_APP_COMMAND) return send(input, init)
    const signal = init.signal ?? undefined
    return runWithLiveInstance({ signal, ready }, () => send(input, init))
  },
  requestInit: { redirect: 'error' },
})

// stdout 整条给 JSON-RPC；诊断只走 stderr（事件名与两条启动器共用一个常量）。
void bridgeStdioToHttp(new StdioServerTransport(), upstream, {
  onError: (error) => process.stderr.write(`[nomi-mcp] ${MCP_TRANSPORT_ERROR_EVENT} message=${JSON.stringify(error.message)}\n`),
}).then(() => { stopTestInstance(); process.exit(0) })
