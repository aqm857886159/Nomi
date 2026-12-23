import type { McpServer } from '@agentclientprotocol/sdk'
import { mcpServerEntry, type McpLauncherRuntimeOverride } from '../capabilityCore/mcpConfig'

export const NOMI_ACP_MCP_SERVER_NAME = 'nomi-acp'

export type McpServerEntryShape = {
  command: string
  args: string[]
  env: Record<string, string>
}

export function toAcpMcpServers(entry: McpServerEntryShape, name = NOMI_ACP_MCP_SERVER_NAME): McpServer[] {
  return [{
    name,
    command: entry.command,
    args: [...entry.args],
    env: Object.entries(entry.env).map(([envName, value]) => ({ name: envName, value })),
  }]
}

/**
 * Builds the `nomi-acp` stdio MCP server entry injected into every ACP session
 * (`session/new`, `session/load`, `session/resume`) so external CLIs immediately
 * receive Nomi's canvas/storyboard/generation tools without touching user configs.
 */
export function buildNomiAcpMcpServers(runtime?: McpLauncherRuntimeOverride): McpServer[] {
  return toAcpMcpServers(mcpServerEntry(NOMI_ACP_MCP_SERVER_NAME, runtime), NOMI_ACP_MCP_SERVER_NAME)
}
