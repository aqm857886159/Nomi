import { isAnchorCheckpointGate } from '../productionRun/anchorCheckpoint'
import { NothingToResumeError } from '../productionRun/resumeOutlook'
import type { DispatchContext } from './dispatcher'
import { leasedProject } from './dispatcherProjectSession'
import { guardLegacyGenerationRoute } from './generationDispatcher'
import { PRODUCTION_WRITE_METHODS } from './projectSessionAuthority'
import {
  artifactVersion,
  assertOnlyFields,
  optionalText,
  productionStartInput,
  requiredIdentifier,
  revisionInstruction,
} from './dispatcherParams'
import { issueTrustGrantChallenge } from './productionTrustGrantChallenge'
import { RpcError, throwIfRequestAborted } from './rpcError'

function artifactReadService(ctx: DispatchContext) {
  if (typeof ctx.productionRuns.readArtifactContent !== 'function') {
    throw new RpcError('Versioned artifact reads are unavailable', 501)
  }
  return ctx.productionRuns.readArtifactContent
}

function artifactRevisionService(ctx: DispatchContext) {
  if (typeof ctx.productionRuns.requestArtifactRevision !== 'function') {
    throw new RpcError('Artifact revisions are unavailable', 501)
  }
  return ctx.productionRuns.requestArtifactRevision
}

function artifactReviewService(ctx: DispatchContext) {
  if (typeof ctx.productionRuns.reviewArtifact !== 'function') {
    throw new RpcError('Artifact review is unavailable', 501)
  }
  return ctx.productionRuns.reviewArtifact
}

function storyboardMaterializeService(ctx: DispatchContext) {
  if (typeof ctx.productionRuns.materializeStoryboard !== 'function') {
    throw new RpcError('Storyboard materialization is unavailable', 501)
  }
  return ctx.productionRuns.materializeStoryboard
}

async function dispatchProductionControl(params: Record<string, unknown>, ctx: DispatchContext): Promise<unknown> {
  assertOnlyFields(params, new Set(['projectId', 'runId', 'action', 'trustLevel', 'receiptId', 'receiptToken']))
  const action = String(params.action || '')
  if (!['pause', 'resume', 'cancel', 'set_trust'].includes(action)) {
    throw new RpcError('Invalid production control action', 400)
  }
  const projectId = requiredIdentifier(params.projectId, 'project')
  const runId = requiredIdentifier(params.runId, 'run')
  const full = ctx.productionRuns.readFull(projectId, runId)
  if (!full) throw new RpcError(`Production run not found: ${runId}`, 404)
  if (action === 'set_trust') {
    const trustLevel = String(params.trustLevel || '')
    if (!['key_confirm', 'budget_only', 'confirm_all'].includes(trustLevel)) {
      throw new RpcError('Invalid trust level', 400)
    }
    if (
      trustLevel !== 'confirm_all' &&
      full.gates.some(
        (gate) => gate.status === 'waiting' && gate.scope === 'job_set' && gate.gateId.startsWith('gate-shot-'),
      )
    ) {
      throw new RpcError('Decide the waiting shot in Nomi before changing its trust level', 403)
    }
    const receiptId = optionalText(params.receiptId, 'approval receipt id', 200)
    const receiptToken = optionalText(params.receiptToken, 'approval receipt token', 8192)
    await ctx.productionRuns.command(projectId, runId, {
      commandId: `mcp-control-set_trust-${trustLevel}-${full.revision}`,
      expectedRevision: full.revision,
      type: 'run.control',
      payload: {
        action,
        trustLevel,
        ...(receiptId ? { receiptId } : {}),
        ...(receiptToken ? { receiptToken } : {}),
      },
      issuedAt: new Date().toISOString(),
    })
    return ctx.productionRuns.readProjection(projectId, runId)
  }
  try {
    await ctx.productionRuns.command(projectId, runId, {
      commandId: `mcp-control-${action}-${full.revision}`,
      expectedRevision: full.revision,
      type: 'run.control',
      payload: { action },
      issuedAt: new Date().toISOString(),
    })
  } catch (error) {
    if (!(error instanceof NothingToResumeError)) throw error
    return {
      ...ctx.productionRuns.readProjection(projectId, runId),
      resume: {
        outcome: 'nothing_to_resume',
        removed: error.outlook.removed,
        canvas: error.outlook.canvas,
        failed: error.outlook.failed,
      },
    }
  }
  return ctx.productionRuns.readProjection(projectId, runId)
}

async function dispatchProductionDecideGate(params: Record<string, unknown>, ctx: DispatchContext): Promise<unknown> {
  assertOnlyFields(params, new Set(['projectId', 'runId', 'gateId', 'decision', 'choiceKey']))
  const decision = String(params.decision || '')
  if (decision !== 'approved' && decision !== 'rejected') {
    throw new RpcError('Invalid production gate decision', 400)
  }
  const projectId = requiredIdentifier(params.projectId, 'project')
  const runId = requiredIdentifier(params.runId, 'run')
  const gateId = requiredIdentifier(params.gateId, 'gate')
  const rawChoice = typeof params.choiceKey === 'string' ? params.choiceKey.trim() : ''
  const choiceKey = /^[A-Za-z0-9._-]{1,40}$/.test(rawChoice) ? rawChoice : undefined
  const full = ctx.productionRuns.readFull(projectId, runId)
  if (!full) throw new RpcError(`Production run not found: ${runId}`, 404)
  const gate = full.gates.find((item) => item.gateId === gateId)
  if (!gate) throw new RpcError(`Production gate not found: ${gateId}`, 404)
  const creativeGate =
    gate.scope === 'stage' &&
    (gate.gateId.startsWith('gate-direction-') ||
      gate.gateId.startsWith('gate-sample-') ||
      gate.gateId.startsWith('gate-freeze-'))
  if (!creativeGate && !isAnchorCheckpointGate(gate)) {
    throw new RpcError('This production gate must be decided in Nomi', 403)
  }
  await ctx.productionRuns.command(projectId, runId, {
    commandId: `mcp-decide-${gateId}-${decision}-${full.revision}`,
    expectedRevision: full.revision,
    type: 'gate.decide',
    payload: { gateId, status: decision, ...(choiceKey ? { choiceKey } : {}) },
    issuedAt: new Date().toISOString(),
  })
  return ctx.productionRuns.readProjection(projectId, runId)
}

async function verifyProductionLeaseIfBound(
  params: Record<string, unknown>,
  ctx: DispatchContext,
  scope: string,
): Promise<Record<string, unknown>> {
  if (!ctx.projectSession || !PRODUCTION_WRITE_METHODS.has(scope)) return params
  const { leaseHandle: _transport, ...input } = params
  const binding = await leasedProject(ctx, params, scope)
  // verifyLease checks the project hint. Keep projectId mandatory and use only the verified ID downstream.
  if (requiredIdentifier(input.projectId, 'project') !== binding.projectId) {
    throw new RpcError('Project lease does not authorize this project', 403, { code: 'project_scope_changed' })
  }
  return { ...input, projectId: binding.projectId }
}

export async function dispatchProductionMethod(
  method: string,
  params: Record<string, unknown>,
  ctx: DispatchContext,
): Promise<unknown> {
  params = await verifyProductionLeaseIfBound(params, ctx, method)
  throwIfRequestAborted(ctx.signal)
  // The reversible creative gate has its own allowlist (including gateId). Only set_trust carries
  // a Run receipt, verified and consumed by productionRunService. Scan every other binding as before.
  if (method === 'production.control' && ctx.projectSession && params.action === 'set_trust'
    && typeof params.receiptId === 'string' && typeof params.receiptToken === 'string') {
    const { receiptId: _trustReceipt, ...rest } = params
    guardLegacyGenerationRoute(method, rest)
  } else if (method !== 'production.decide-gate') {
    guardLegacyGenerationRoute(method, params)
  }
  switch (method) {
    case 'production.start':
      return ctx.productionRuns.createDraft(productionStartInput(params, ctx.origin))
    case 'production.get':
      assertOnlyFields(params, new Set(['projectId', 'runId']))
      return ctx.productionRuns.readProjection(
        requiredIdentifier(params.projectId, 'project'),
        requiredIdentifier(params.runId, 'run'),
      )
    case 'production.events': {
      assertOnlyFields(params, new Set(['projectId', 'runId', 'afterCursor', 'waitMs']))
      const afterCursor = params.afterCursor === undefined ? 0 : Number(params.afterCursor)
      const waitMs = params.waitMs === undefined ? 0 : Number(params.waitMs)
      if (!Number.isInteger(afterCursor) || afterCursor < 0) {
        throw new RpcError('Invalid production event cursor', 400)
      }
      if (!Number.isFinite(waitMs) || waitMs < 0 || waitMs > 25_000) {
        throw new RpcError('Invalid production event waitMs', 400)
      }
      return ctx.productionRuns.readEvents(
        requiredIdentifier(params.projectId, 'project'),
        requiredIdentifier(params.runId, 'run'),
        afterCursor,
        Math.floor(waitMs),
        ...(ctx.signal ? [ctx.signal] as const : []),
      )
    }
    case 'production.artifact':
      assertOnlyFields(params, new Set(['projectId', 'runId', 'artifactId']))
      return ctx.productionRuns.readArtifactProjection(
        requiredIdentifier(params.projectId, 'project'),
        requiredIdentifier(params.runId, 'run'),
        requiredIdentifier(params.artifactId, 'artifact'),
      )
    case 'production.artifact.read':
      assertOnlyFields(params, new Set(['projectId', 'runId', 'artifactId']))
      return artifactReadService(ctx)(
        requiredIdentifier(params.projectId, 'project'),
        requiredIdentifier(params.runId, 'run'),
        requiredIdentifier(params.artifactId, 'artifact'),
      )
    case 'production.artifact.revise': {
      assertOnlyFields(params, new Set(['projectId', 'runId', 'artifactId', 'expectedVersion', 'instruction', 'kind']))
      const kind = params.kind === 'script' || params.kind === 'storyboard' ? params.kind : ''
      if (!kind) throw new RpcError('Artifact revision kind must be script or storyboard', 400)
      return artifactRevisionService(ctx)({
        projectId: requiredIdentifier(params.projectId, 'project'),
        runId: requiredIdentifier(params.runId, 'run'),
        artifactId: requiredIdentifier(params.artifactId, 'artifact'),
        expectedVersion: artifactVersion(params.expectedVersion),
        instruction: revisionInstruction(params.instruction),
        kind,
      })
    }
    case 'production.artifact.review': {
      assertOnlyFields(params, new Set(['projectId', 'runId', 'artifactId', 'expectedVersion', 'decision']))
      const decision =
        params.decision === 'approved' || params.decision === 'changes_requested' || params.decision === 'rejected'
          ? params.decision
          : ''
      if (!decision) throw new RpcError('Invalid artifact review decision', 400)
      return artifactReviewService(ctx)({
        projectId: requiredIdentifier(params.projectId, 'project'),
        runId: requiredIdentifier(params.runId, 'run'),
        artifactId: requiredIdentifier(params.artifactId, 'artifact'),
        expectedVersion: artifactVersion(params.expectedVersion),
        decision,
      })
    }
    case 'production.storyboard.materialize':
      assertOnlyFields(params, new Set(['projectId', 'runId', 'artifactId', 'expectedVersion']))
      return storyboardMaterializeService(ctx)({
        projectId: requiredIdentifier(params.projectId, 'project'),
        runId: requiredIdentifier(params.runId, 'run'),
        artifactId: requiredIdentifier(params.artifactId, 'artifact'),
        expectedVersion: artifactVersion(params.expectedVersion),
      })
    case 'production.trust-challenge':
      return issueTrustGrantChallenge(ctx, params)
    case 'production.control':
      return dispatchProductionControl(params, ctx)
    case 'production.decide-gate':
      return dispatchProductionDecideGate(params, ctx)
    default:
      throw new RpcError(`未知方法: ${method}`, 404)
  }
}
