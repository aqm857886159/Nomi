import { describe, expect, it, vi } from 'vitest'
import { startSealedGenerationOperation } from './generationDocumentPlan'
import { deriveCodexToolApprovals } from './mcpToolCatalog'

describe('deriveCodexToolApprovals (fail-closed from catalog)', () => {
  it('prompts for destructive tools without a Nomi-side gate and leaves Nomi-gated tools to Nomi', () => {
    const overrides = deriveCodexToolApprovals()
    expect(overrides).toEqual({
      nomi_operation_cancel: { approval_mode: 'prompt' },
      nomi_run_cancel: { approval_mode: 'prompt' },
    })
  })

  it('automatically prompts for any hypothetical future destructive tool without nomiSideGate', () => {
    const overrides = deriveCodexToolApprovals([
      { name: 'nomi_future_destroy', annotations: { destructiveHint: true, idempotentHint: false } },
      { name: 'nomi_future_gated', annotations: { destructiveHint: true, idempotentHint: false }, nomiSideGate: 'always_confirms' },
      { name: 'nomi_future_edit', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false, idempotentHint: false } },
    ])
    expect(overrides).toEqual({ nomi_future_destroy: { approval_mode: 'prompt' } })
  })

  it('proves nomi_operation_execute refuses to start an unapproved draft', () => {
    const start = vi.fn()
    expect(() => startSealedGenerationOperation({
      current: { state: 'draft', contract: {}, authorization: { status: 'pending' } },
      operationId: 'op-unapproved',
      start,
    })).toThrow(/user has not approved this draft yet/i)
    expect(start).not.toHaveBeenCalled()
  })
})
