import { describe, expect, it } from 'vitest'
import { genericMcpSnippet } from './mcpGenericSnippet'

const launcher = { command: 'node', args: ['launcher.js'] }
const env = { NOMI_MCP_STDIO: '1', NOMI_MCP_CLIENT: 'generic', NOMI_MCP_CLIENT_PROOF: 'generic-proof' }
const http = {
  url: 'http://127.0.0.1:47173/mcp',
  headers: { 'x-nomi-mcp-client': 'generic', 'x-nomi-mcp-client-proof': 'generic-proof' },
}

describe('genericMcpSnippet', () => {
  it.each([{ ...launcher, env }, http])('preserves the complete signed generic entry', server => {
    expect(JSON.parse(genericMcpSnippet(server)!)).toEqual({ mcpServers: { nomi: server } })
  })

  it.each([
    launcher,
    { ...launcher, env: { ...env, NOMI_MCP_CLIENT_PROOF: '' } },
    { ...launcher, env: { ...env, NOMI_MCP_CLIENT: 'claude' } },
    { ...launcher, env: { ...env, NOMI_MCP_CODEX_WRITES_PROOF: 'codex-only' } },
    { ...http, headers: { ...http.headers, 'x-nomi-mcp-client': 'cursor' } },
    { ...http, headers: { ...http.headers, 'x-nomi-mcp-client-proof': '' } },
    { ...http, ...launcher, env: { ...env, NOMI_MCP_CLIENT: 'codex' } },
  ])('does not export unsigned, mixed or client-specific credentials', server => {
    expect(genericMcpSnippet(server)).toBeNull()
  })
})
