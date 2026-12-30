import {
  assertCanvasWriteAdmissionMatches,
  assertDirectorWriteAdmissionMatches,
  extractConfirmedTidyCategoryId,
  requestedReferenceIds,
  canvasWriteAmbiguousRawEvidenceSchema,
  canvasWriteBatchRawEvidenceSchema,
  CanvasWriteEvidenceError,
  canvasWriteEvidenceHash,
  canvasWriteRawEvidenceSchema,
  type CanvasAmbiguousReference,
  type CanvasWriteAmbiguousRawEvidence,
  type CanvasWriteBatchRawEvidence,
  type CanvasWriteRawEvidence,
} from '../../../../electron/shared/agentCapabilities/canvasWriteEvidence'
import {
  canvasWriteSemanticInputSchema,
  type CanvasWriteInput,
  isNodeTargetedWriteOperation,
  type NodeTargetedWriteOperation,
  type CanvasWriteOperation,
  type CanvasWriteResult,
} from '../../../../electron/shared/agentCapabilities/canvasWrite'
import { makeChangeId } from '../../../../electron/shared/agentCapabilities/changeId'
import {
  canvasDeleteSemanticInputSchema,
  type CanvasDeleteInput,
  type CanvasDeleteResult,
} from '../../../../electron/shared/agentCapabilities/canvasDelete'
import {
  assertCanvasDeleteAdmissionMatches,
} from '../../../../electron/shared/agentCapabilities/canvasDeleteEvidence'
import {
  directorWriteReferenceIds,
  directorWriteResultSchema,
  directorWriteSemanticInputSchema,
  isDirectorWriteInput,
  type DirectorWriteInput,
  type DirectorWriteResult,
} from '../../../../electron/shared/agentCapabilities/directorWrite'
import { surfacePortFailure, SurfacePortWireError } from '../../../../electron/shared/surfacePortBinding'
import type { GenerationCanvasSnapshot, GenerationNodeResult } from '../model/generationCanvasTypes'
import { textNodeBody } from '../../../../electron/shared/canvas/textNodeBody'
import { stamp } from '../../../../electron/shared/agentCapabilities/seenWrite'
import { buildStepDetailLabels, summarizeToolCall } from '../components/toolCallSummary'
import { resolveCanvasNodeReference } from './clientIdRegistry'
import { createProposalReceiptCoordinator } from './proposalUndo'
import { applyProposalBatch } from './proposalTxn'
import { useWorkbenchStore } from '../../workbenchStore'

function trimmedString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function firstString(meta: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = trimmedString(meta[key])
    if (value) return value
  }
  return null
}

function resultPointer(result: GenerationNodeResult | undefined): CanvasWriteRawEvidence['node']['currentResult'] {
  if (!result) return null
  return {
    id: result.id,
    type: result.type,
    ...(trimmedString(result.taskId) ? { taskId: trimmedString(result.taskId)! } : {}),
    ...(trimmedString(result.assetId) ? { assetId: trimmedString(result.assetId)! } : {}),
    ...(trimmedString(result.assetRefId) ? { assetRefId: trimmedString(result.assetRefId)! } : {}),
  }
}

function nodeEvidence(node: GenerationCanvasSnapshot['nodes'][number]) {
  const meta = node.meta ?? {}
  const archetype =
    meta.archetype && typeof meta.archetype === 'object' && !Array.isArray(meta.archetype)
      ? (meta.archetype as Record<string, unknown>)
      : {}
  return {
    id: node.id, kind: node.kind, title: node.title, prompt: node.prompt ?? '',
    categoryId: trimmedString(node.categoryId),
    groupId: trimmedString(node.groupId),
    model: {
      modelKey: firstString(meta, ['modelKey', 'modelAlias', 'imageModel', 'videoModel']),
      vendorKey: firstString(meta, ['modelVendor', 'vendor', 'imageModelVendor', 'videoModelVendor']),
      archetypeId: trimmedString(archetype.id),
      modeId: trimmedString(archetype.modeId),
      variantId: trimmedString(archetype.variantId),
    },
    currentResult: resultPointer(node.result),
  }
}

function groupEvidence(group: GenerationCanvasSnapshot['groups'][number]) {
  return { id: group.id, categoryId: group.categoryId, nodeIds: [...group.nodeIds] }
}

function captureStoryboardTarget(input: { operation: string }): CanvasWriteBatchRawEvidence['storyboard'] {
  if (input.operation !== 'propose_storyboard_plan' && input.operation !== 'patch_shots') return undefined
  const state = useWorkbenchStore.getState()
  const document = state.workbenchDocuments.find(item => item.id === state.activeDocumentId)
  if (!document) throw new CanvasWriteEvidenceError('capability_target_stale')
  const designs = state.storyboardDesignsByDocumentId[document.id] ?? []
  const design = state.activeStoryboardId
    ? designs.find(item => item.id === state.activeStoryboardId)
    : designs[0]
  if ((state.activeStoryboardId && !design) || (input.operation === 'patch_shots' && !design)) {
    throw new CanvasWriteEvidenceError('capability_target_stale')
  }
  return { documentId: document.id, storyboardId: design?.id ?? null,
    contentHash: canvasWriteEvidenceHash('storyboard', { document, design: design ?? null }) }
}

function captureCanvasWriteBatchRawEvidence(
  snapshot: GenerationCanvasSnapshot,
  input?: Exclude<CanvasWriteInput, { operation: NodeTargetedWriteOperation }>,
  requestedIds: readonly string[] = input ? [...new Set(requestedReferenceIds(input))] : [],
): CanvasWriteBatchRawEvidence {
  const resolvedReferences: Array<{ requestedId: string; nodeId: string }> = []
  const ambiguousReferences: CanvasAmbiguousReference[] = []
  for (const requestedId of requestedIds) {
    const resolution = resolveCanvasNodeReference(requestedId, snapshot.nodes)
    if (resolution.kind === 'resolved') {
      resolvedReferences.push({ requestedId, nodeId: resolution.nodeId })
    } else if (resolution.kind === 'ambiguous') {
      ambiguousReferences.push({
        requestedId,
        candidates: resolution.candidates.map((candidate) => ({ id: candidate.id, title: candidate.title })),
      })
    }
  }
  const evidence = {
    nodes: snapshot.nodes.map((node) => ({
      ...nodeEvidence(node),
      position: {
        x: Number.isFinite(node.position.x) ? node.position.x : 0,
        y: Number.isFinite(node.position.y) ? node.position.y : 0,
      },
    })),
    edges: snapshot.edges.map((edge, index) => ({
      id: edge.id || `edge-${index + 1}`,
      source: edge.source,
      target: edge.target,
      mode: edge.mode ?? 'reference',
      ...(typeof edge.order === 'number' ? { order: edge.order } : {}),
    })),
    groups: snapshot.groups.map(groupEvidence),
    resolvedReferences,
    ...(ambiguousReferences.length ? { ambiguousReferences } : {}),
    ...(input ? { storyboard: captureStoryboardTarget(input) } : {}),
    ...(input?.operation === 'tidy_canvas'
      ? { activeCategoryId: trimmedString(useWorkbenchStore.getState().activeCategoryId) ?? 'shots' }
      : {}),
  }
  const parsed = canvasWriteBatchRawEvidenceSchema.safeParse(evidence)
  if (!parsed.success) throw new CanvasWriteEvidenceError('capability_input_invalid')
  return parsed.data
}

/** 3D-BOX（director.write）取证：整张画布的批量证据 + 它点名的那一个节点（目标镜头 / 要改的 3D-BOX 节点）。 */
export function captureDirectorWriteRawEvidence(
  snapshot: GenerationCanvasSnapshot,
  input: DirectorWriteInput,
): CanvasWriteBatchRawEvidence {
  return captureCanvasWriteBatchRawEvidence(snapshot, undefined, directorWriteReferenceIds(input))
}

export function captureCanvasDeleteRawEvidence(
  snapshot: GenerationCanvasSnapshot,
  input: CanvasDeleteInput,
): CanvasWriteBatchRawEvidence {
  return captureCanvasWriteBatchRawEvidence(snapshot, undefined, input.nodeIds)
}

export function captureCanvasWriteRawEvidence(
  snapshot: GenerationCanvasSnapshot,
  requestedNodeId: string | Readonly<{ operation: CanvasWriteOperation; input?: unknown }>,
  resolveNodeId?: (nodeId: string) => string,
): CanvasWriteRawEvidence | CanvasWriteBatchRawEvidence | CanvasWriteAmbiguousRawEvidence {
  if (typeof requestedNodeId !== 'string') {
    if (isNodeTargetedWriteOperation(requestedNodeId.operation)) {
      const input =
        requestedNodeId.input && typeof requestedNodeId.input === 'object'
          ? (requestedNodeId.input as Record<string, unknown>)
          : {}
      return captureCanvasWriteRawEvidence(snapshot, String(input.nodeId ?? ''), resolveNodeId)
    }
    const parsed = canvasWriteSemanticInputSchema.safeParse(requestedNodeId.input)
    return captureCanvasWriteBatchRawEvidence(
      snapshot,
      parsed.success && !isNodeTargetedWriteOperation(parsed.data.operation)
        ? (parsed.data as Exclude<CanvasWriteInput, { operation: NodeTargetedWriteOperation }>) : undefined,
    )
  }
  const trimmed = requestedNodeId.trim()
  let canonicalNodeId: string
  if (resolveNodeId) {
    canonicalNodeId = resolveNodeId(trimmed)
  } else {
    const resolution = resolveCanvasNodeReference(trimmed, snapshot.nodes)
    if (resolution.kind === 'ambiguous') {
      const ambiguous = canvasWriteAmbiguousRawEvidenceSchema.safeParse({
        ambiguousReferences: [{
          requestedId: trimmed,
          candidates: resolution.candidates.map((candidate) => ({ id: candidate.id, title: candidate.title })),
        }],
      })
      if (!ambiguous.success) throw new CanvasWriteEvidenceError('capability_input_invalid')
      return ambiguous.data
    }
    if (resolution.kind === 'missing') throw new CanvasWriteEvidenceError('capability_target_stale')
    canonicalNodeId = resolution.nodeId
  }
  const node = snapshot.nodes.find((candidate) => candidate.id === canonicalNodeId)
  if (!node) throw new CanvasWriteEvidenceError('capability_target_stale')

  const bodyText = node.kind === 'text' ? textNodeBody(node) : undefined
  const evidence = {
    node: { ...nodeEvidence(node), ...(bodyText === undefined ? {} : { bodyHash: stamp(bodyText), bodyText }) },
    groups: snapshot.groups
      .filter((group) => group.id === node.groupId || group.nodeIds.includes(node.id))
      .map(groupEvidence),
  }
  const parsed = canvasWriteRawEvidenceSchema.safeParse(evidence)
  if (!parsed.success) throw new CanvasWriteEvidenceError('capability_input_invalid')
  return parsed.data
}

export type CanvasWriteTargetExecution = Readonly<{
  input: unknown
  target: unknown
  preconditions: unknown
  receiptProposalId: string
  approvalId: string
  /** Optional for direct MCP calls: only Host-claimed executions may carry Host correlation. */
  actionHash?: string
  signal: AbortSignal
  assertCurrent(): void
}>

function wireError(error: unknown): SurfacePortWireError {
  return new SurfacePortWireError(surfacePortFailure(error))
}

function assertExecutionCurrent(request: CanvasWriteTargetExecution): void {
  if (request.signal.aborted) throw new SurfacePortWireError('capability_cancelled')
  request.assertCurrent()
}

const mutationSchema = canvasDeleteSemanticInputSchema.or(directorWriteSemanticInputSchema).or(canvasWriteSemanticInputSchema)

export async function executeCanvasWriteTarget(
  request: CanvasWriteTargetExecution,
  readSnapshot: () => GenerationCanvasSnapshot,
): Promise<CanvasWriteResult | CanvasDeleteResult | DirectorWriteResult> {
  assertExecutionCurrent(request)
  const parsed = mutationSchema.safeParse(request.input)
  if (!parsed.success) throw new SurfacePortWireError('capability_input_invalid')
  // 整理画布未显式指定分类时，执行与回执统一沿用准入阶段锁定的分类，避免切标签后静默改到另一组。
  const confirmedTidyCategory =
    parsed.data.operation === 'tidy_canvas'
      ? (parsed.data.categoryId ?? extractConfirmedTidyCategoryId(request.preconditions) ?? undefined)
      : undefined
  const input =
    parsed.data.operation === 'tidy_canvas' && confirmedTidyCategory
      ? { ...parsed.data, categoryId: confirmedTidyCategory }
      : parsed.data
  const { operation } = input
  const before = isDirectorWriteInput(input) ? undefined : readSnapshot()
  const storyboardTarget = captureStoryboardTarget(input)
  const receipt = createProposalReceiptCoordinator({
    summary: summarizeToolCall(operation, input),
    stepLabels: buildStepDetailLabels(operation, input),
    hostApprovalId: request.approvalId,
    hostActionHash: request.actionHash,
  })
  let admittedNodeId: string | undefined
  function verify() {
    try {
      assertExecutionCurrent(request)
      const snapshot = readSnapshot()
      const expected = { target: request.target, preconditions: request.preconditions }
      if (input.operation === 'delete_canvas_nodes') {
        assertCanvasDeleteAdmissionMatches(captureCanvasDeleteRawEvidence(snapshot, input), input, expected)
      } else if (isDirectorWriteInput(input)) {
        assertDirectorWriteAdmissionMatches(captureDirectorWriteRawEvidence(snapshot, input), expected, directorWriteReferenceIds(input))
      } else {
        // The IPC capture path accepts unknown arguments. Here the transaction already
        // owns parsed input and only the live snapshot needs to be captured again.
        const raw = 'nodeId' in input
          ? captureCanvasWriteRawEvidence(snapshot, input.nodeId)
          : captureCanvasWriteBatchRawEvidence(snapshot, input)
        admittedNodeId = assertCanvasWriteAdmissionMatches(raw, expected, input).target.nodeIds[0]
      }
    } catch (error) {
      throw wireError(error)
    }
  }
  let directorAnswer: ReturnType<typeof directorWriteResultSchema.parse> | undefined
  let outcome: Awaited<ReturnType<typeof applyProposalBatch>>
  try {
    outcome = await applyProposalBatch(
      [{
        toolCallId: request.approvalId,
        // patch_shots is an argument of the public tool, never a direct tool name.
        toolName: operation === 'patch_shots' ? 'nomi_canvas_plan' : operation,
        effectiveArgs: input,
        ...(storyboardTarget ? { storyboardTarget } : {}),
      }],
      { canWrite: () => {
        assertExecutionCurrent(request)
        return true
      } },
      receipt,
      {
        proposalId: request.receiptProposalId,
        beforePrepare: verify,
        beforeApply() {
          if (operation === 'set_node_text') verify()
          if (storyboardTarget && canvasWriteEvidenceHash('storyboard-target', captureStoryboardTarget(input))
            !== canvasWriteEvidenceHash('storyboard-target', storyboardTarget)) {
            throw new SurfacePortWireError('capability_target_stale')
          }
        },
        validateStepResult(result, proposalId) {
          if (!isDirectorWriteInput(input)) return
          if (!result || typeof result !== 'object' || Array.isArray(result)) {
            throw new SurfacePortWireError('capability_execution_failed')
          }
          const domain = result as Record<string, unknown>
          const answer = directorWriteResultSchema.safeParse({
            ...domain,
            proposalId,
            operation: input.operation,
            ...(domain.applied === true ? { changeId: makeChangeId('canvas', proposalId) } : {}),
          })
          if (!answer.success) throw new SurfacePortWireError('capability_execution_failed')
          directorAnswer = answer.data
        },
      },
    )
  } catch (error) {
    throw wireError(error)
  }
  if (outcome.status !== 'committed') throw wireError(outcome.failure)
  const { proposalId, results } = outcome
  if (isDirectorWriteInput(input)) {
    if (!directorAnswer) throw new SurfacePortWireError('capability_receipt_unresolved')
    return directorAnswer
  }
  const result = results[0]
  const domain = result && typeof result === 'object' && !Array.isArray(result) ? result as Record<string, unknown> : undefined
  const after = readSnapshot()
  const committed = { applied: true as const, proposalId, reconciliation: {
    ok: outcome.reconciliation.ok, deviationCount: outcome.reconciliation.deviations.length,
  } }
  if (operation === 'delete_canvas_nodes') {
    const ids = (request.target as { nodeIds?: unknown }).nodeIds
    const targets = new Set(Array.isArray(ids) ? ids : [])
    const live = new Set(after.nodes.map(node => node.id))
    const deletedNodeIds = before!.nodes.flatMap(({ id }) => targets.has(id) && !live.has(id) ? [id] : [])
    if (deletedNodeIds.length !== input.nodeIds.length) throw new SurfacePortWireError('capability_receipt_unresolved')
    return { ...committed, operation, deletedNodeIds }
  }
  const updated = { ...committed, changeId: makeChangeId('canvas', proposalId) }
  if (operation === 'set_node_prompt' || operation === 'set_node_text') {
    if (!admittedNodeId) throw new SurfacePortWireError('capability_receipt_unresolved')
    return { ...updated, operation, affectedNodeIds: [admittedNodeId] }
  }
  if (operation === 'create_canvas_nodes' || operation === 'connect_canvas_edges') {
    const oldEdges = new Set(before!.edges.map(edge => edge.id))
    const edges = after.edges.filter(edge => !oldEdges.has(edge.id))
    const connections = {
      affectedEdgeIds: edges.map(edge => edge.id),
      connectedCount: typeof domain?.connectedCount === 'number' ? domain.connectedCount : operation === 'create_canvas_nodes' ? 0 : edges.length,
      skippedEdges: Array.isArray(domain?.skippedEdges) ? domain.skippedEdges : [],
    }
    if (operation === 'connect_canvas_edges') {
      const affectedNodeIds = Array.from(new Set(edges.flatMap(edge => [edge.source, edge.target])))
      return { ...updated, ...connections, operation, affectedNodeIds }
    }
    const oldNodes = new Set(before!.nodes.map(node => node.id))
    const affectedNodeIds = after.nodes.flatMap(({ id }) => oldNodes.has(id) ? [] : [id])
    const mapping = domain?.clientIdToNodeId
    const clientIdToNodeId = mapping && typeof mapping === 'object' ? mapping as Record<string, string> : {}
    return { ...updated, ...connections, operation, affectedNodeIds, clientIdToNodeId }
  }
  if (operation === 'patch_shots') {
    const indexes = domain?.changedShotIndexes, fields = domain?.changedFields
    return {
      ...updated, operation, result,
      changedShotIndexes: Array.isArray(indexes) ? indexes.filter((value): value is number => typeof value === 'number') : [],
      changedFields: Array.isArray(fields) ? fields.filter((value): value is string => typeof value === 'string') : [],
    }
  }
  if (operation === 'propose_storyboard_plan' || operation === 'create_staging_reference' || operation === 'create_camera_move') {
    return { ...updated, operation, result }
  }
  const categoryId = input.categoryId ?? 'shots'
  const affectedNodeIds = after.nodes.filter(node => (node.categoryId ?? 'shots') === categoryId).map(node => node.id)
  return { ...updated, operation: input.operation, affectedNodeIds, categoryId, nodeCount: affectedNodeIds.length }
}
