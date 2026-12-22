import { describe, expect, it } from 'vitest'

import { validateToolOutput } from './mcpCanonicalToolResult'
import { MCP_TOOL_RESOLVER } from './mcpToolCatalog'

describe('MCP structuredContent after presentation', () => {
  const document = MCP_TOOL_RESOLVER.resolve('nomi_document_read')!

  it('accepts a valid document and skips the success schema for errors', async () => {
    const schema = document.outputSchema!
    await expect(validateToolOutput({ content: [], structuredContent: { text: 'Draft' } }, schema)).resolves.toBeUndefined()
    await expect(validateToolOutput({ content: [], isError: true, structuredContent: { denied: true } }, schema)).resolves.toBeUndefined()
  })

  it.each([undefined, { text: 2 }, { text: 'Draft', privateField: 'private-value' }])(
    'rejects missing or malformed successful output without disclosing the payload (%#)', async structuredContent => {
      await expect(validateToolOutput({ content: [], structuredContent }, document.outputSchema!))
        .rejects.toMatchObject({ code: 'capability_output_invalid', message: 'capability_output_invalid' })
    },
  )

  it('accepts both applied and cancelled edits with localized presentation fields', async () => {
    const schema = MCP_TOOL_RESOLVER.resolve('nomi_canvas_edit')!.outputSchema!
    const applied = {
      applied: true, operation: 'tidy_canvas', proposalId: 'p', changeId: 'c', affectedNodeIds: ['n'],
      nodeCount: 1, categoryId: 'shots', reconciliation: { ok: true, deviationCount: 0 },
    }
    const cancelled = { operation: 'create_canvas_nodes', cancelled: true, reason: 'declined', ids: [] }
    for (const receipt of [applied, cancelled]) {
      const structuredContent = { ...receipt, userSees: 'Result' }
      await expect(validateToolOutput({ content: [], structuredContent }, schema)).resolves.toBeUndefined()
    }
    await expect(validateToolOutput({ content: [], structuredContent: { operation: 'unknown' } }, schema))
      .rejects.toThrow('capability_output_invalid')
  })
})
