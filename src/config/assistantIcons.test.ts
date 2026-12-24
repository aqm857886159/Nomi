import { describe, expect, it } from 'vitest'
import { BUILTIN_MCP_CLIENTS } from '../../electron/shared/mcpClientRegistry'
import { ASSISTANT_BRAND_ICONS, getAssistantBrandIcon } from './assistantIcons'

describe('assistantIcons（外部 MCP 助手官方品牌徽标唯一对照表）', () => {
  it('每个内置 MCP 客户端都映射到独立官方图标，绝不静默退回通用 MCP 图标', () => {
    const genericMcp = ASSISTANT_BRAND_ICONS.mcp
    expect(genericMcp.src).toBeTruthy()
    for (const client of BUILTIN_MCP_CLIENTS) {
      if (client === 'nomi-acp') continue
      expect(client in ASSISTANT_BRAND_ICONS, `${client} 必须显式登记在 ASSISTANT_BRAND_ICONS`).toBe(true)
      const resolved = getAssistantBrandIcon(client)
      expect(resolved.src, client).toBeTruthy()
      expect(resolved.src, `${client} 不应退回通用 MCP 图标`).not.toBe(genericMcp.src)
    }
  })

  it('Claude Desktop 使用真实 Claude 图标，与 Claude Code 及通用 MCP 各自区分', () => {
    const claudeCode = getAssistantBrandIcon('claude')
    const claudeDesktop = getAssistantBrandIcon('claude-desktop')
    const genericMcp = getAssistantBrandIcon('mcp')

    const decode = (src: string) => decodeURIComponent(src)
    expect(decode(claudeDesktop.src)).toContain('<title>Claude</title>')
    expect(decode(claudeCode.src)).toContain('<title>Claude Code</title>')
    expect(decode(genericMcp.src)).toContain('<title>ModelContextProtocol</title>')
    expect(claudeDesktop.monochrome).toBe(false)
    expect(claudeDesktop.src).not.toBe(genericMcp.src)
    expect(claudeDesktop.src).not.toBe(claudeCode.src)
  })

  it('未知客户端名才退回通用 MCP 图标', () => {
    expect(getAssistantBrandIcon('unknown-custom-mcp-host')).toBe(ASSISTANT_BRAND_ICONS.mcp)
  })
})
