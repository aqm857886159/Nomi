import type { McpServer } from '@agentclientprotocol/sdk'
import { mcpServerEntry, type McpLauncherRuntimeOverride } from '../capabilityCore/mcpConfig'
import { readMcpHttpEndpoint } from '../capabilityCore/mcpHttpEndpoint'
import { forwarderEntry } from '../capabilityCore/mcpHostEntries'

export const NOMI_ACP_MCP_SERVER_NAME = 'nomi-acp'

export type McpServerEntryShape = {
  command: string
  args: string[]
  env?: Record<string, string>
}

export function toAcpMcpServers(entry: McpServerEntryShape, name = NOMI_ACP_MCP_SERVER_NAME): McpServer[] {
  return [{
    name,
    command: entry.command,
    args: [...entry.args],
    env: Object.entries(entry.env ?? {}).map(([envName, value]) => ({ name: envName, value })),
  }]
}

/**
 * Builds the `nomi-acp` MCP server entry injected into every ACP session
 * (`session/new`, `session/load`, `session/resume`). Routes through the single
 * HTTP forwarder targeting this process's live loopback HTTP MCP endpoint
 * (where `ask_user` is gated to HMAC-verified `nomi-acp`), keeping universal
 * stdio transport compatibility across all ACP clients.
 */
export function buildNomiAcpMcpServers(runtime?: McpLauncherRuntimeOverride, explicitHttpPort?: number): McpServer[] {
  const entry = mcpServerEntry(NOMI_ACP_MCP_SERVER_NAME, runtime)
  const endpoint = readMcpHttpEndpoint()
  const livePort = explicitHttpPort ?? (endpoint && endpoint.pid === process.pid ? endpoint.port : undefined)
  const resolved = typeof livePort === 'number' && Number.isInteger(livePort) && livePort > 0
    ? forwarderEntry(livePort, entry)
    : entry
  return toAcpMcpServers(resolved, NOMI_ACP_MCP_SERVER_NAME)
}
