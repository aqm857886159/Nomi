import { randomUUID } from 'node:crypto'
import { sameProjectAgentBinding, type ProjectBinding } from '../shared/projectBinding'
import { documentWriteSemanticInputSchema } from '../shared/agentCapabilities/documentWrite'
import { documentReadSemanticInputSchema } from '../shared/agentCapabilities/documentRead'
import type { ProjectAgentProposalReceiptService } from './projectAgentProposalReceiptStore'
import { readProjectDocument, writeProjectDocument } from './documentSurface'
import { executeMcpDocumentWriteWithReceipt } from './mcpDocumentWriteReceipt'
import { executeProjectTimeline } from './projectTimeline'
import { executeProjectMedia } from './projectMedia'
import { RpcError } from './rpcError'

type ProjectMethod = 'document.read' | 'document.write' | 'timeline.read' | 'timeline.write' | 'asset.read'
export type AuthoringContext = {
  documentConfirmed?: boolean
  planConfirmed?: boolean
  signal?: AbortSignal
  proposalReceiptFor?: (binding: ProjectBinding) => ProjectAgentProposalReceiptService | undefined | Promise<ProjectAgentProposalReceiptService | undefined>
  readExport?: (input: Record<string, unknown>) => Promise<unknown>
  liveProject?: (binding: ProjectBinding) => ((op: ProjectMethod | 'canvas.write', input: Record<string, unknown>) => Promise<unknown>) | undefined
}

export function authoringScope(method: ProjectMethod, operation: unknown) {
  switch (method) {
    case 'document.read': return 'document:read'
    case 'document.write': return 'document:write'
    case 'asset.read': return 'asset:read'
    case 'timeline.read': return 'timeline:read'
    case 'timeline.write': return operation === 'preview' ? 'timeline:read' : 'timeline:write'
  }
}

// Transport fields are never forwarded to the surface. Re-resolve the live port after
// asynchronous receipt preparation, and never retry a failed live write on disk.
export async function executeProjectAuthoring(
  method: ProjectMethod, binding: ProjectBinding, params: Record<string, unknown>, ctx: AuthoringContext,
) {
  const { projectId } = binding
  const { projectId: _hint, leaseHandle: _handle, ...input } = params
  const live = () => {
    ctx.signal?.throwIfAborted()
    return ctx.liveProject?.(binding)
  }
  const documentId = typeof input.documentId === 'string' ? input.documentId : undefined
  switch (method) {
    case 'document.read': {
      const { scope } = documentReadSemanticInputSchema.parse({ scope: input.scope })
      const port = live()
      return port ? port(method, { scope, documentId }) : readProjectDocument(projectId, documentId, scope, binding)
    }
    case 'document.write': {
      if (!ctx.documentConfirmed) throw new RpcError('human_approval_required', 403, { code: 'human_approval_required' })
      const edit = documentWriteSemanticInputSchema.parse({ operation: input.operation, content: input.content })
      const service = await ctx.proposalReceiptFor?.(binding)
      if (!service) throw new RpcError('durable_document_receipt_unavailable', 501, { code: 'capability_receipt_unresolved' })
      if (!sameProjectAgentBinding(service.binding, binding)) throw new RpcError('Document receipt binding mismatch', 409, { code: 'project_binding_stale' })
      return executeMcpDocumentWriteWithReceipt({
        service, operation: edit.operation,
        execute: () => {
          const port = live()
          return port ? port(method, { ...edit, documentId }) : writeProjectDocument(projectId, documentId, edit.operation, edit.content, binding)
        },
      })
    }
    case 'timeline.read':
    case 'timeline.write': {
      const mutates = method === 'timeline.write' && input.operation !== 'preview'
      if (mutates && !ctx.planConfirmed) throw new RpcError('Host approval is required before editing the timeline', 403, { code: 'human_approval_required' })
      const port = live()
      const payload = {
        ...input,
        ...(mutates ? { receiptProposalId: `mcp-edit:${randomUUID()}`, approvalId: `mcp-host:${randomUUID()}`, actionHash: randomUUID() } : {}),
      }
      return port ? port(method, payload) : executeProjectTimeline(binding, method, payload, ctx.signal)
    }
    case 'asset.read': {
      const port = live()
      return port ? port(method, input) : executeProjectMedia(binding, input, ctx.signal)
    }
  }
}
