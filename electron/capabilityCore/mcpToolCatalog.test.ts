import { describe, expect, it, vi } from 'vitest'

import { listProductionPlaybookNames, registerProductionPlaybook } from '../productionRun/productionPlaybooks'
import { createMcpProtocol, type McpTransport } from './mcpProtocol'
import { MCP_TOOL_RESOLVER, assertMcpToolTitles } from './mcpToolCatalog'
import { emitMcpToolCatalogChanged } from './mcpToolCatalogChanges'

const settle = async () => {
  for (let index = 0; index < 8; index += 1) await new Promise<void>((resolve) => setImmediate(resolve))
}

const SEMANTIC_TOOLS = [
  'nomi_canvas_maintenance', 'nomi_document_read', 'nomi_document_edit',
  'nomi_timeline_edit', 'nomi_export_job', 'nomi_media_query',
] as const

describe('MCP semantic tool titles', () => {
  it('provides a human title in both supported locales for every semantic tool', () => {
    for (const name of SEMANTIC_TOOLS) {
      const tool = MCP_TOOL_RESOLVER.resolve(name)
      expect(tool?.title, `${name} has a zh-CN title`).toBeTruthy()
      const localized = tool?.titleByLocale
      expect(localized?.['zh-CN'], `${name} has a localized zh-CN title`).toBeTruthy()
      expect(localized?.en, `${name} has a localized en title`).toBeTruthy()
      expect(localized?.en).not.toBe(localized?.['zh-CN'])
    }
  })

  it.each(['nomi_media_query', 'nomi_operation_cancel', 'nomi_run_cancel'])('rejects a missing title for %s', (name) => {
    const titles = MCP_TOOL_RESOLVER.list().map(({ name, title, titleByLocale }) => ({ name, title, titleByLocale }))
    expect(() => assertMcpToolTitles(titles)).not.toThrow()
    const missingTitle = titles.map((tool) => tool.name === name ? { ...tool, title: '' } : tool)
    expect(() => assertMcpToolTitles(missingTitle)).toThrow(name)
  })
})

describe('MCP dynamic playbook catalog projection (G3)', () => {
  it('caches the frozen snapshot across repeated reads when playbooks do not change', () => {
    const first = MCP_TOOL_RESOLVER.list()
    emitMcpToolCatalogChanged()
    const second = MCP_TOOL_RESOLVER.list()
    expect(second).toBe(first)
    expect(Object.isFrozen(first)).toBe(true)
    const runStart = MCP_TOOL_RESOLVER.resolve('nomi_run_start')
    expect(runStart).toBe(first.find((tool) => tool.name === 'nomi_run_start'))
  })

  it('updates tools/list enum and tools/call validation after registerProductionPlaybook in sorted order', async () => {
    const frames: Array<{ id?: unknown; method?: string; result?: unknown }> = []
    const invoke = vi.fn(async () => ({ runId: 'run-dyn-1', status: 'draft' }))
    const transport: McpTransport = {
      send: (frame) => frames.push(frame as { id?: unknown; method?: string; result?: unknown }),
      invoke,
      isAppOpen: () => false,
    }
    const protocol = createMcpProtocol(transport)
    try {
      protocol.handleIncoming({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'catalog-test', version: '1' } },
      })
      await settle()

      const before = MCP_TOOL_RESOLVER.list()
      const originalStart = MCP_TOOL_RESOLVER.resolve('nomi_run_start')
      const zebra = {
        name: 'zebra.promo',
        stages: [{ stageId: 'brief', title: 'Brief' }, { stageId: 'direction', title: 'Direction' }],
        briefStageId: 'brief',
        directionStageId: 'direction',
      }
      registerProductionPlaybook(zebra)
      const updated = MCP_TOOL_RESOLVER.resolve('nomi_run_start')
      expect(updated).not.toBe(originalStart)
      expect(updated?.runtimeInputSchema).toHaveProperty('properties.playbook.enum', ['brand.promo', 'zebra.promo'])
      expect(Object.isFrozen(updated?.inputSchema)).toBe(true)
      expect(() => registerProductionPlaybook(zebra)).toThrow('production_playbook_already_registered')
      expect(MCP_TOOL_RESOLVER.resolve('nomi_run_start')).toBe(updated)
      registerProductionPlaybook({
        name: 'alpha.promo',
        stages: [{ stageId: 'brief', title: 'Brief' }, { stageId: 'direction', title: 'Direction' }],
        briefStageId: 'brief',
        directionStageId: 'direction',
      })
      await settle()

      expect(frames.some((frame) => frame.method === 'notifications/tools/list_changed')).toBe(true)

      protocol.handleIncoming({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
      await settle()
      const listed = frames.find((frame) => frame.id === 2)?.result as {
        tools: Array<{ name: string; inputSchema: { properties?: { playbook?: { enum?: string[]; description?: string } } } }>
      }
      const playbookSchema = listed.tools.find((tool) => tool.name === 'nomi_run_start')?.inputSchema.properties?.playbook
      expect(playbookSchema?.enum).toEqual(['alpha.promo', 'brand.promo', 'zebra.promo'])
      expect(playbookSchema?.enum).toEqual(listProductionPlaybookNames())
      expect(playbookSchema?.description).toContain('alpha.promo')
      expect(playbookSchema?.description).toContain('zebra.promo')

      const snapshotAfterA = MCP_TOOL_RESOLVER.list()
      const snapshotAfterB = MCP_TOOL_RESOLVER.list()
      expect(snapshotAfterB).toBe(snapshotAfterA)
      expect(snapshotAfterA).not.toBe(before)
      for (const tool of before) {
        if (tool !== originalStart) expect(MCP_TOOL_RESOLVER.resolve(tool.name)).toBe(tool)
      }
      expect(originalStart?.inputSchema).toHaveProperty('properties.playbook.enum', ['brand.promo'])

      protocol.handleIncoming({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'nomi_run_start',
          arguments: { leaseHandle: 'lease-1', projectId: 'project-1', playbook: 'alpha.promo', brief: { goal: 'Dynamic playbook run' } },
        },
      })
      await settle()
      const callResult = frames.find((frame) => frame.id === 3)?.result as { isError?: boolean }
      expect(callResult.isError).toBeFalsy()
      expect(invoke).toHaveBeenCalledWith('production.start', expect.objectContaining({ playbook: 'alpha.promo' }), expect.anything())

      protocol.handleIncoming({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'nomi_run_start',
          arguments: { leaseHandle: 'lease-1', projectId: 'project-1', playbook: 'unregistered.promo', brief: { goal: 'Should fail' } },
        },
      })
      await settle()
      const rejected = frames.find((frame) => frame.id === 4)?.result as { isError?: boolean; structuredContent?: { nomiOutcome?: { errorCode?: string } } }
      expect(rejected.isError).toBe(true)
      expect(rejected.structuredContent?.nomiOutcome?.errorCode).toBe('capability_input_invalid')
    } finally {
      protocol.dispose()
    }
  })
})
