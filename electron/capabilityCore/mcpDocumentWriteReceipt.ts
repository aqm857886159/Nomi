import crypto from 'node:crypto'

import type { ProjectAgentCommittedProposalRecord } from '../shared/projectAgentProposalReceipt'
import type { ProjectAgentProposalReceiptService } from './projectAgentProposalReceiptStore'

function proposalFor(input: Readonly<{
  proposalId: string
  operation: string
}>): ProjectAgentCommittedProposalRecord {
  return {
    proposalId: input.proposalId,
    summary: `MCP document ${input.operation}`,
    stepLabels: [`document.write:${input.operation}`],
    compensation: [],
    watchNodes: [],
    reconciliationOk: true,
  }
}

function friendlyReceiptConflict(error: unknown): unknown {
  if (error && typeof error === 'object' && (error as { code?: unknown }).code === 'revision_conflict') {
    return Object.assign(
      new Error(
        'Another write to this script just updated it. Wait a moment, read the script to see the latest content, then send your write again.',
        { cause: error },
      ),
      { code: 'revision_conflict' as const },
    )
  }
  return error
}

/**
 * The MCP transport is allowed to request a document write, but it never owns
 * the durable journal. The main-process service prepares before crossing the
 * renderer/disk boundary and commits only after the real write succeeds.
 */
export async function executeMcpDocumentWriteWithReceipt(input: Readonly<{
  service: ProjectAgentProposalReceiptService
  operation: string
  execute: () => Promise<unknown>
}>): Promise<unknown> {
  const proposalId = `mcp-document-${crypto.randomUUID()}`
  const proposal = proposalFor({ proposalId, operation: input.operation })
  const current = input.service.read()
  let preparing: ReturnType<ProjectAgentProposalReceiptService['write']>
  try {
    preparing = input.service.write({
      expectedRevision: current?.revision ?? 0,
      proposalId,
      operationId: `mcp-document-prepare:${proposalId}`,
      lifecycle: 'preparing',
      proposal,
    })
  } catch (error) {
    throw friendlyReceiptConflict(error)
  }
  try {
    const result = await input.execute()
    if (!result || typeof result !== 'object' || (result as { applied?: unknown }).applied !== true) {
      throw new Error('capability_execution_failed')
    }
    input.service.write({
      expectedRevision: preparing.revision,
      proposalId,
      operationId: `mcp-document-commit:${proposalId}`,
      lifecycle: 'committed',
      proposal,
    })
    return result
  } catch (error) {
    // Close a failed prepare with durable evidence. A lost CAS remains a
    // preparing receipt, which is intentionally recovered/fail-closed later.
    try {
      input.service.transition({
        expectedRevision: preparing.revision,
        proposalId,
        operationId: `mcp-document-failed:${proposalId}`,
        lifecycle: 'undone',
      })
    } catch {
      // Preserve the original failure; the orphan is evidence for recovery.
    }
    throw friendlyReceiptConflict(error)
  }
}
