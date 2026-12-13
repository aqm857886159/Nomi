import crypto from 'node:crypto'
import { addProjectNodes, connectProjectNodes, deleteProjectNodes, setProjectNodePrompt } from './core'
import {
  CANVAS_WRITE_HEADLESS_OPERATIONS,
  CANVAS_WRITE_LIVE_RENDERER_OPERATIONS,
  CANVAS_WRITE_OPERATIONS,
  canvasWriteSemanticInputSchema,
  type CanvasWriteOperation,
} from '../shared/agentCapabilities/canvasWrite'
import { canvasDeleteSemanticInputSchema } from '../shared/agentCapabilities/canvasDelete'
import { makeChangeId } from '../shared/agentCapabilities/changeId'
import { sameProjectAgentBinding, type ProjectBinding } from '../shared/projectBinding'
import { BoundedCache } from '../shared/boundedCache'
import { CanvasGraphError, type CanvasSnapshot } from './canvasGraph'
import { withPreApprovedPlan } from './gateway'
import type { DispatchContext } from './dispatcher'
import type { ProjectLeaseV2 } from './projectLease'
import { RpcError } from './rpcError'

function proposalId(): string {
  return `proposal-${crypto.randomUUID()}`
}

function canvasRecovery(deviationCount = 0) {
  return { ok: deviationCount === 0, deviationCount }
}

const MAX_CANVAS_DELETE_UNDO_ENTRIES = 32
const canvasDeleteUndoJournal = new BoundedCache<
  string,
  Readonly<{ binding: ProjectBinding; snapshot: CanvasSnapshot; deletedNodeIds: readonly string[] }>
>({ maxEntries: MAX_CANVAS_DELETE_UNDO_ENTRIES, order: 'fifo' })

/**
 * 主进程（无头 stdio / 磁盘网关）自己就能落账的画布操作。
 * 补集（分镜/站位/运镜/时间轴落地/整理布局）的耐久 owner 在渲染层创作区，主进程只能诚实地说「需要 GUI」，
 * 不再假装那是一次生成计划。
 */
const HEADLESS_CANVAS_OPERATIONS: ReadonlySet<CanvasWriteOperation> = new Set<CanvasWriteOperation>(
  CANVAS_WRITE_HEADLESS_OPERATIONS,
)

export async function dispatchCanvasWrite(
  params: Record<string, unknown>,
  ctx: DispatchContext,
  lease: ProjectLeaseV2,
): Promise<unknown> {
  const raw = { ...params }
  delete raw.leaseHandle
  delete raw.projectId
  if (!CANVAS_WRITE_OPERATIONS.includes(raw.operation as CanvasWriteOperation)) {
    throw new RpcError(`未知的画布操作：${JSON.stringify(raw.operation ?? null)}`, 400, {
      code: 'capability_input_invalid',
      nextAction: `Use one of: ${CANVAS_WRITE_OPERATIONS.join(', ')}`,
      capability: 'canvas.write' as never,
    })
  }
  const input = canvasWriteSemanticInputSchema.parse(raw)
  const base = ctx.makeGateway(lease.projectId, lease)
  if (input.operation === 'set_node_prompt') {
    const result = await setProjectNodePrompt(base, input.nodeId, input.prompt)
    if (!result.changed) throw new CanvasGraphError('node_not_found', `Canvas node not found: ${input.nodeId}`)
    const proposal = proposalId()
    return {
      applied: true,
      proposalId: proposal,
      changeId: makeChangeId('canvas', proposal),
      operation: input.operation,
      affectedNodeIds: [input.nodeId],
      reconciliation: canvasRecovery(),
    }
  }
  if (input.operation === 'create_canvas_nodes') {
    const artifactNodes = input.nodes.filter((node) => node.artifact !== undefined).map((node) => node.clientId)
    if (artifactNodes.length > 0) {
      throw new RpcError(`这个宿主还不能保存手写产物的正文（${artifactNodes.join(', ')}）`, 400, {
        code: 'capability_unsupported',
        nextAction: 'Create the node without artifact content, or author the artifact inside the Nomi app.',
        capability: 'canvas.write' as never,
      })
    }
    const created = await addProjectNodes(
      ctx.planConfirmed ? withPreApprovedPlan(base) : base,
      input.nodes.map((node) => ({
        kind: node.kind,
        title: node.title,
        prompt: node.prompt,
        ...(node.position ? { x: node.position.x, y: node.position.y } : {}),
        ...(node.vendor || node.modelVendor ? { vendor: node.vendor || node.modelVendor } : {}),
        ...(node.modelKey ? { modelKey: node.modelKey } : {}),
      })),
      lease.projectId,
    )
    if (created.cancelled) {
      return {
        applied: false,
        proposalId: proposalId(),
        operation: input.operation,
        cancelled: true,
        affectedNodeIds: [],
        affectedEdgeIds: [],
        clientIdToNodeId: {},
        connectedCount: 0,
        skippedEdges: [],
        reconciliation: canvasRecovery(),
      }
    }
    const clientIdToNodeId = Object.fromEntries(input.nodes.map((node, index) => [node.clientId, created.ids[index]]))
    const edges = (input.edges ?? []).map((edge) => ({
      source: clientIdToNodeId[edge.sourceClientId] ?? edge.sourceClientId,
      target: clientIdToNodeId[edge.targetClientId] ?? edge.targetClientId,
      ...(edge.mode ? { mode: edge.mode } : {}),
    }))
    const connected = edges.length
      ? await connectProjectNodes(ctx.makeGateway(lease.projectId, lease), edges)
      : { edgeIds: [], skipped: [] }
    const skippedEdges = connected.skipped.map((item) => ({
      source: item.connection.source,
      target: item.connection.target,
      reason: item.reason,
    }))
    const proposal = proposalId()
    return {
      applied: true,
      proposalId: proposal,
      changeId: makeChangeId('canvas', proposal),
      operation: input.operation,
      affectedNodeIds: created.ids,
      affectedEdgeIds: connected.edgeIds,
      clientIdToNodeId,
      connectedCount: connected.edgeIds.length,
      skippedEdges,
      reconciliation: canvasRecovery(skippedEdges.length),
    }
  }
  if (input.operation === 'connect_canvas_edges') {
    const connected = await connectProjectNodes(
      ctx.makeGateway(lease.projectId, lease),
      input.edges.map((edge) => ({
        source: edge.sourceClientId,
        target: edge.targetClientId,
        ...(edge.mode ? { mode: edge.mode } : {}),
      })),
    )
    const skippedEdges = connected.skipped.map((item) => ({
      source: item.connection.source,
      target: item.connection.target,
      reason: item.reason,
    }))
    const proposal = proposalId()
    return {
      applied: true,
      proposalId: proposal,
      changeId: makeChangeId('canvas', proposal),
      operation: input.operation,
      affectedNodeIds: [],
      affectedEdgeIds: connected.edgeIds,
      connectedCount: connected.edgeIds.length,
      skippedEdges,
      reconciliation: canvasRecovery(skippedEdges.length),
    }
  }
  const port = ctx.liveProject?.(lease)
  if (port) {
    const prefix = input.operation === 'patch_shots' ? 'mcp-canvas-plan' : 'mcp-canvas'
    const suffix = input.operation === 'patch_shots' ? '' : `:${input.operation}`
    return port('canvas.write', {
      input,
      receiptProposalId: `${prefix}${suffix}:${crypto.randomUUID()}`,
      approvalId: `${prefix}-approval${suffix}:${crypto.randomUUID()}`,
    })
  }
  throw new RpcError(
    `画布操作 ${input.operation} 需要 Nomi 创作区正在运行（它的耐久 owner 是创作区，不是主进程）`,
    501,
    {
      code: 'capability_unsupported',
      nextAction: `Open the Nomi creation surface and retry. Operations available on this transport right now: ${[...HEADLESS_CANVAS_OPERATIONS].join(', ')}; with a project-session lease while Nomi is open also: ${CANVAS_WRITE_LIVE_RENDERER_OPERATIONS.join(', ')}`,
      capability: 'canvas.write' as never,
    },
  )
}

export async function dispatchCanvasDelete(
  params: Record<string, unknown>,
  ctx: DispatchContext,
  lease: ProjectLeaseV2,
): Promise<unknown> {
  const gateway = ctx.makeGateway(lease.projectId, lease)
  if (params.operation === 'undo_canvas_delete') {
    const undoToken = typeof params.undoToken === 'string' ? params.undoToken.trim() : ''
    const entry = canvasDeleteUndoJournal.get(undoToken)
    if (!entry || !sameProjectAgentBinding(entry.binding, lease)) {
      throw new RpcError('Canvas undo token is invalid or expired', 409, {
        code: 'capability_input_invalid',
        nextAction: 'Use the latest deletion receipt or refresh the Canvas and retry',
        capability: 'canvas.delete',
      })
    }
    const current = await gateway.readDoc()
    const currentIds = new Set(current.nodes.map((node) => node.id))
    const restoredNodes = entry.snapshot.nodes.filter(
      (node) => entry.deletedNodeIds.includes(node.id) && !currentIds.has(node.id),
    )
    const restoredIds = restoredNodes.map((node) => node.id)
    if (!restoredNodes.length) {
      throw new RpcError('Canvas deletion has already been undone or superseded', 409, {
        code: 'capability_input_invalid',
        nextAction: 'Refresh the Canvas and continue from its current state',
        capability: 'canvas.delete',
      })
    }
    const restoredIdSet = new Set([...currentIds, ...restoredIds])
    const currentEdgeIds = new Set(current.edges.map((edge) => edge.id))
    const restoredEdges = entry.snapshot.edges.filter(
      (edge) => !currentEdgeIds.has(edge.id) && restoredIdSet.has(edge.source) && restoredIdSet.has(edge.target),
    )
    await gateway.apply(
      { ...current, nodes: [...current.nodes, ...restoredNodes], edges: [...current.edges, ...restoredEdges] },
      current,
      { restoredEdgeIds: restoredEdges.map((edge) => edge.id) },
    )
    canvasDeleteUndoJournal.delete(undoToken)
    return {
      applied: true,
      proposalId: proposalId(),
      operation: 'undo_canvas_delete',
      restoredNodeIds: restoredIds,
      recoveryActions: ['undo_applied'],
      reconciliation: canvasRecovery(),
    }
  }
  if (params.operation !== 'delete_canvas_nodes' || params.confirmation !== true) {
    throw new RpcError('Human confirmation is required before deleting Canvas nodes', 403, {
      code: 'human_approval_required',
      nextAction: 'Confirm the destructive Canvas maintenance request and retry',
      capability: 'canvas.write' as never,
    })
  }
  const input = canvasDeleteSemanticInputSchema.parse({
    operation: 'delete_canvas_nodes',
    nodeIds: params.nodeIds,
    ...(typeof params.reason === 'string' ? { reason: params.reason } : {}),
  })
  const before = await gateway.readDoc()
  const deleted = await deleteProjectNodes(gateway, input.nodeIds)
  if (!deleted.deleted.length) throw new CanvasGraphError('node_not_found', 'One or more canvas nodes were not found')
  const undoToken = `undo-${crypto.randomUUID()}`
  canvasDeleteUndoJournal.set(undoToken, { binding: lease, snapshot: before, deletedNodeIds: deleted.deleted })
  return {
    applied: true,
    proposalId: proposalId(),
    operation: input.operation,
    deletedNodeIds: deleted.deleted,
    undoToken,
    recoveryActions: ['Call nomi_canvas_maintenance with this undoToken before making another canvas edit.'],
    reconciliation: canvasRecovery(),
  }
}
