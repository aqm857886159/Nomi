// 仅验证 HTTP 直连条目。身份头只发往本实例的稳定回环地址。
import { isStableLocalMcpUrl, type ConfiguredHttpEntry } from './mcpHostEntries'
import { MCP_HTTP_CLIENT_HEADER, MCP_HTTP_CLIENT_PROOF_HEADER, MCP_VERIFY_PROBE_NAME, readMcpHttpEndpoint } from './mcpHttpEndpoint'
import { mcpHttpStartFailure } from './mcpHttpListenState'
import { logWarn } from '../logging/logger'
import { verifyMcpClient, type AuthenticatedMcpClient } from './security'
import type { McpVerifyReason } from '../shared/mcpConnectionContract'

export type HttpVerifyOutcome =
  | { ok: true; latencyMs: number; toolCount: number | null }
  | { ok: false; reason: McpVerifyReason; detail: string }

const HANDSHAKE_TIMEOUT_MS = 15_000

/** 真握手：带着配置里的身份头连 url。SDK 按需加载，不进冷启动路径。 */
export async function verifyHttpEntry(client: AuthenticatedMcpClient, entry: ConfiguredHttpEntry): Promise<HttpVerifyOutcome> {
  if (!isStableLocalMcpUrl(entry.url)) {
    return { ok: false, reason: 'not-installed', detail: 'configured address is not this Nomi\'s stable local address; no request was sent' }
  }
  if (verifyMcpClient(entry.headers[MCP_HTTP_CLIENT_HEADER], entry.headers[MCP_HTTP_CLIENT_PROOF_HEADER]) !== client) {
    return { ok: false, reason: 'client-auth-missing', detail: 'identity headers missing or invalid' }
  }
  const notListening = mcpHttpStartFailure()
  if (notListening) return { ok: false, reason: 'http-not-listening', detail: notListening }
  const url = new URL(entry.url)
  const endpoint = readMcpHttpEndpoint()
  if (endpoint && (endpoint.pid !== process.pid || endpoint.url !== entry.url || endpoint.port !== Number(url.port))) {
    return { ok: false, reason: 'http-not-listening', detail: 'HTTP endpoint does not match this Nomi instance' }
  }
  const started = Date.now()
  const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client')
  const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: entry.headers, redirect: 'error' } })
  const probe = new Client({ name: MCP_VERIFY_PROBE_NAME, version: '1.0' })
  try {
    await probe.connect(transport, { timeout: HANDSHAKE_TIMEOUT_MS })
    const tools = await probe.listTools(undefined, { timeout: HANDSHAKE_TIMEOUT_MS })
    return { ok: true, latencyMs: Date.now() - started, toolCount: Array.isArray(tools.tools) ? tools.tools.length : null }
  } catch (error) {
    return { ok: false, reason: 'handshake-failed', detail: (error instanceof Error ? error.message : String(error)).slice(0, 400) }
  } finally {
    // close() 只关本地。先 DELETE 服务端会话，避免探针挤掉真实助手（C-1）。
    try { await transport.terminateSession() } catch (error) { logWarn('mcp', 'mcp-verify-http-terminate-failed', undefined, error) }
    try { await probe.close() } catch (error) { logWarn('mcp', 'mcp-verify-http-probe-close-failed', undefined, error) }
  }
}
