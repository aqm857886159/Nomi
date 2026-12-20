import { GENERIC_MCP_CLIENT } from '../../../electron/shared/mcpConnectionContract'
import type { McpInfo } from '../../desktop/mcpBridgeTypes'

type HttpEntry = { url: string; headers: Record<string, string> }

/** 两个复制入口只转交主进程签发的通用条目。误传专属条目或旧版无签名快照时不提供复制。 */
export function genericMcpSnippet(server: McpInfo['server'] | HttpEntry): string | null {
  if ('url' in server) {
    if ('command' in server || 'env' in server || server.headers?.['x-nomi-mcp-client'] !== GENERIC_MCP_CLIENT
      || !server.headers['x-nomi-mcp-client-proof']?.trim()) return null
  } else {
    if ('headers' in server || server.env?.NOMI_MCP_CLIENT !== GENERIC_MCP_CLIENT
      || !server.env.NOMI_MCP_CLIENT_PROOF?.trim() || 'NOMI_MCP_CODEX_WRITES_PROOF' in server.env) return null
  }
  return JSON.stringify({ mcpServers: { nomi: server } }, null, 2)
}
