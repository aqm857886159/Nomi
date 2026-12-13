import { issueGenerationPlanningForTest } from './generationPlanningIssue'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { dispatch, RpcError } from './dispatcher'
import type { McpConnectionContext } from './mcpConnectionContext'
import { ProjectBindingStaleError, createProjectLeaseAuthority } from './projectLease'
import { createProjectLeaseStore } from './projectLeaseStore'
import { createProjectSessionAuthority } from './projectSessionAuthority'
import { createApprovalReceiptAuthority } from './approvalReceipt'

const tempDirs: string[] = []

const connection: McpConnectionContext = Object.freeze({
  authenticatedClient: 'codex',
  principal: 'mcp:codex',
  sessionId: 'mcp-session:test',
  connectionNonce: 'connection-test',
})

const projectIdentity = Object.freeze({
  projectId: 'project-1',
  immutableProjectUuid: 'immutable-project-uuid-1',
  projectGeneration: 1,
  canonicalRootDigest: 'root-digest-1',
})

function makeAuthority() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-dispatch-lease-'))
  tempDirs.push(dir)
  const authority = createProjectLeaseAuthority({
    macKey: 'dispatch-authority-key',
    keyId: 'dispatch-authority-v1',
    store: createProjectLeaseStore({
      filePath: path.join(dir, 'leases.json'),
      macKey: 'dispatch-store-key',
      keyId: 'dispatch-store-v1',
      now: () => '2026-08-23T00:00:00.000Z',
    }),
    verifyProjectIdentity: async (projectId) => {
      if (projectId !== projectIdentity.projectId) throw new Error('project identity unavailable')
      return projectIdentity
    },
    now: () => '2026-08-23T00:00:00.000Z',
    randomId: (() => {
      let index = 0
      return () => `lease-id-${++index}`
    })(),
  })
  return authority
}

async function makeLease(
  authority: ReturnType<typeof createProjectLeaseAuthority>,
  projectId = 'project-1',
  scopeSet = ['context:read'],
) {
  const handle = authority.issueSelectionHandle({
    projectId,
    immutableProjectUuid: 'immutable-project-uuid-1',
    projectGeneration: 1,
    canonicalRootDigest: 'root-digest-1',
    manifestDigest: 'manifest-digest-1',
    scopeSet,
  }, connection)
  return (await authority.issueLease(handle.token, connection)).token
}

function makeProjectSession(
  leaseAuthority: ReturnType<typeof createProjectLeaseAuthority>,
) {
  return {
    authority: createProjectSessionAuthority({
      leaseAuthority,
      resolveProjectSelection: async () => ({ ...projectIdentity, manifestDigest: 'manifest-digest-1' }),
    }),
    connection,
  }
}

function makeApprovalChallenge() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-dispatch-receipt-'))
  tempDirs.push(dir)
  const authority = createApprovalReceiptAuthority({
    filePath: path.join(dir, 'receipts.json'),
    macKey: 'dispatch-receipt-key',
    storeMacKey: 'dispatch-receipt-store-key',
    keyId: 'dispatch-receipt-v1',
    now: () => '2026-08-23T00:00:00.000Z',
    randomId: (() => {
      let index = 0
      return () => 'receipt-id-' + ++index
    })(),
  })
  const challenge = authority.requestChallenge({
    challengeKey: 'run-1:contract-1:generation_submit:revision-1',
    immutableProjectUuid: 'immutable-project-uuid-1',
    projectGeneration: 1,
    projectId: 'project-1',
    runId: 'run-1',
    gateId: 'gate-1',
    contractHash: 'contract-1',
    targetHash: 'contract-1',
    projectRevision: 1,
    costScope: 'CNY:5',
    pricingSnapshotHash: 'price-1',
    reservationPreview: { currency: 'CNY', maximum: 5 },
  })
  return { authority, challenge }
}

function makeApprovalReceipt() {
  const { authority, challenge } = makeApprovalChallenge()
  const gesture = authority.createMainProcessGestureAttestation(challenge.token, {
    webContentsId: 10,
    frameId: 2,
    origin: 'app://nomi',
    decision: 'accept',
  })
  const minted = authority.mintReceipt(challenge.token, gesture)
  return { authority, challengeToken: challenge.token, receiptId: minted.receipt.receiptId, token: minted.token }
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function context(overrides: Record<string, unknown> = {}) {
  const productionRuns = {
    createDraft: vi.fn(async () => ({ runId: 'run-1', status: 'draft' })),
    readProjection: vi.fn(async () => ({ runId: 'run-1', status: 'draft' })),
    readEvents: vi.fn(async () => ({ events: [], nextCursor: 0 })),
    readArtifactProjection: vi.fn(async () => ({ artifactId: 'artifact-1' })),
    readFull: vi.fn(() => ({ revision: 1, gates: [] })),
    command: vi.fn(async () => ({ run: {}, events: [] })),
  }
  return {
    productionRuns,
    ctx: {
      runTask: vi.fn(async () => ({ status: 'succeeded' })),
      makeGateway: vi.fn(() => { throw new Error('semantic stubs must not resolve a canvas gateway') }),
      productionRuns,
      origin: { host: 'external' as const },
      ...overrides,
    },
  }
}

describe('generation.single-shot dispatcher policy boundary', () => {
  // 2026-09-21：这里曾经有两条断言钉住「默认关」——`feature_disabled` 与 `phase_not_ready`。
  // 两个 env flag 与三段式 rollout 一起删了（用户拍板「这版要开」），于是这两个码不再存在。
  // 顶替它们的是下面这条：**没有任何环境变量能把语义路打回去**，调用停在真正该停的地方（缺租约）。
  it('语义路不再被任何环境变量打回；它停在缺租约那一步', async () => {
    const { ctx, productionRuns } = context({})
    const before = process.env.NOMI_MCP_GENERATION_SINGLE_SHOT_V1
    vi.stubEnv("NOMI_MCP_GENERATION_SINGLE_SHOT_V1", '0')
    try {
      await expect(dispatch('nomi_operation_create', { projectId: 'project-1' }, ctx as never))
        .rejects.toMatchObject({ code: 'lease_required', capability: 'create' })
      await expect(dispatch('nomi_start_generation', { runId: 'run-1' }, ctx as never))
        .rejects.toMatchObject({ code: 'lease_required', capability: 'start' })
    } finally {
      if (before === undefined) vi.stubEnv("NOMI_MCP_GENERATION_SINGLE_SHOT_V1", undefined)
      else vi.stubEnv("NOMI_MCP_GENERATION_SINGLE_SHOT_V1", before)
    }
    expect(productionRuns.createDraft).not.toHaveBeenCalled()
    expect(productionRuns.command).not.toHaveBeenCalled()
    expect(ctx.runTask).not.toHaveBeenCalled()
    expect(ctx.makeGateway).not.toHaveBeenCalled()
  })

  it('缺租约就停在缺租约那一步，不会穿到任何生产服务', async () => {
    const { ctx, productionRuns } = context({
    })

    await expect(dispatch('nomi_operation_create', { projectId: 'project-1' }, ctx as never))
      .rejects.toMatchObject({
        code: 'lease_required',
        nextAction: expect.any(String),
        capability: 'create',
      })
    expect(productionRuns.createDraft).not.toHaveBeenCalled()
  })

  it('allows context/read only through an explicitly supplied handler', async () => {
    const generationContext = vi.fn(async (params: Record<string, unknown>) => ({ params }))
    const { ctx } = context({
      generationContext,
    })

    await expect(dispatch('nomi_get_generation_context', { projectId: 'project-1' }, ctx as never))
      .rejects.toMatchObject({ code: 'lease_required', capability: 'context' })
    expect(generationContext).not.toHaveBeenCalled()
  })

  it('accepts only a verified project lease before invoking semantic context/read', async () => {
    const generationContext = vi.fn(async (params: Record<string, unknown>) => ({ params }))
    const liveAuthority = makeAuthority()
    const { ctx } = context({
      generationContext,
      projectSession: makeProjectSession(liveAuthority),
    })
    const liveLease = await makeLease(liveAuthority)

    await expect(dispatch('nomi_get_generation_context', { projectId: 'project-1', leaseHandle: liveLease }, ctx as never))
      .resolves.toEqual({ params: { projectId: 'project-1', leaseHandle: liveLease } })
    expect(generationContext).toHaveBeenCalledTimes(1)
    await expect(dispatch('nomi_get_generation_context', { projectId: 'project-2', leaseHandle: liveLease }, ctx as never))
      .rejects.toMatchObject({ code: 'project_scope_changed', capability: 'context' })
    await expect(dispatch('nomi_get_generation_context', { projectId: 'project-1', leaseHandle: `${liveLease.slice(0, -1)}x` }, ctx as never))
      .rejects.toMatchObject({ code: 'lease_invalid', capability: 'context' })
    expect(generationContext).toHaveBeenCalledTimes(1)
  })

  it('preserves project_binding_stale from the project-session authority without matching its message', async () => {
    const generationContext = vi.fn()
    const liveAuthority = makeAuthority()
    const projectSession = makeProjectSession(liveAuthority)
    const { ctx } = context({
      generationContext,
      projectSession: {
        ...projectSession,
        authority: {
          ...projectSession.authority,
          verifyLease: vi.fn(async () => { throw new ProjectBindingStaleError() }),
        },
      },
    })

    await expect(dispatch('nomi_get_generation_context', {
      projectId: 'project-1',
      leaseHandle: 'opaque-lease',
    }, ctx as never)).rejects.toMatchObject({
      code: 'project_binding_stale',
      capability: 'context',
    })
    expect(generationContext).not.toHaveBeenCalled()
  })

  it('routes editable semantic planning through one shared handler without touching a provider', async () => {
    const leaseAuthority = makeAuthority()
    const leaseHandle = await makeLease(leaseAuthority, 'project-1', ['generation:create', 'generation:plan', 'generation:preview'])
    const generationPlanning = vi.fn(async (input: { capability: string; params: Record<string, unknown>; lease: { projectId: string } }) => ({
      capability: input.capability,
      projectId: input.lease.projectId,
      candidateRevision: 2,
      contractHash: 'contract-hash-2',
      nextAction: 'preview',
    }))
    const { ctx } = context({
      projectSession: makeProjectSession(leaseAuthority),
      generationPlanning: issueGenerationPlanningForTest(generationPlanning),
    })

    await expect(dispatch('nomi_preview_execution', {
      projectId: 'project-1',
      leaseHandle,
      candidate: { moduleRef: 'generation.single-shot', providerId: 'provider.image', modelId: 'model.image.v1', mode: 'image-to-image' },
    }, ctx as never)).resolves.toEqual({
      capability: 'preview',
      projectId: 'project-1',
      candidateRevision: 2,
      contractHash: 'contract-hash-2',
      nextAction: 'preview',
    })
    expect(generationPlanning).toHaveBeenCalledTimes(1)
    expect(ctx.runTask).not.toHaveBeenCalled()
    expect(ctx.makeGateway).not.toHaveBeenCalled()
  })

  it('lets the same shared handler serve context/read when no second context owner exists', async () => {
    const leaseAuthority = makeAuthority()
    const leaseHandle = await makeLease(leaseAuthority, 'project-1', ['context:read'])
    const generationPlanning = vi.fn(async (input: { capability: string; lease: { projectId: string } }) => ({
      capability: input.capability,
      projectId: input.lease.projectId,
      nextAction: 'create',
    }))
    const { ctx } = context({
      projectSession: makeProjectSession(leaseAuthority),
      generationPlanning: issueGenerationPlanningForTest(generationPlanning),
    })

    await expect(dispatch('nomi_get_generation_context', { projectId: 'project-1', leaseHandle }, ctx as never))
      .resolves.toEqual({ capability: 'context', projectId: 'project-1', nextAction: 'create' })
    expect(generationPlanning).toHaveBeenCalledTimes(1)
  })

  it('requires a main-process receipt for gate decisions and never treats a boolean as proof', async () => {
    const leaseAuthority = makeAuthority()
    const leaseHandle = await makeLease(leaseAuthority, 'project-1', ['generation:gate'])
    const approval = makeApprovalReceipt()
    const { ctx } = context({
      projectSession: makeProjectSession(leaseAuthority),
      approvalReceiptAuthority: approval.authority,
      projectRevisionResolver: () => 1,
    })

    await expect(dispatch('nomi_decide_generation_gate', {
      projectId: 'project-1', leaseHandle, runId: 'run-1', gateId: 'gate-1', approved: true,
    }, ctx as never)).rejects.toMatchObject({
      code: 'human_approval_required',
      capability: 'gate_decide',
    })

    await expect(dispatch('nomi_decide_generation_gate', {
      projectId: 'project-1', leaseHandle, runId: 'run-1', gateId: 'gate-1',
      contractHash: 'contract-1', receiptId: approval.receiptId,
    }, ctx as never)).rejects.toMatchObject({
      code: 'not_ready',
      capability: 'gate_decide',
    })
    await expect(dispatch('nomi_decide_generation_gate', {
      projectId: 'project-1', leaseHandle, runId: 'run-1', gateId: 'gate-1',
      contractHash: 'contract-1', pricingSnapshotHash: 'price-new', receiptId: approval.receiptId,
    }, ctx as never)).rejects.toMatchObject({
      code: 'receipt_invalid',
      capability: 'gate_decide',
    })
    // Verification is read-only at this boundary; the ProductionRun gate owner consumes the receipt.
    expect(approval.authority.verifyReceipt(approval.token).receiptId).toBe(approval.receiptId)
  })

  it('passes one verified receipt and lease to the generation authorization owner without invoking a provider', async () => {
    const leaseAuthority = makeAuthority()
    const leaseHandle = await makeLease(leaseAuthority, 'project-1', ['generation:gate'])
    const approval = makeApprovalReceipt()
    const authorizeGeneration = vi.fn(async (input: { lease: unknown; receipt: { receiptId: string }; params: Record<string, unknown> }) => ({
      status: 'authorization_committed',
      receiptId: input.receipt.receiptId,
      projectId: input.params.projectId,
    }))
    const { ctx } = context({
      projectSession: makeProjectSession(leaseAuthority),
      approvalReceiptAuthority: approval.authority,
      projectRevisionResolver: () => 1,
      authorizeGeneration,
    })

    await expect(dispatch('nomi_decide_generation_gate', {
      projectId: 'project-1', leaseHandle, runId: 'run-1', gateId: 'gate-1',
      contractHash: 'contract-1', receiptId: approval.receiptId,
    }, ctx as never)).resolves.toMatchObject({
      status: 'authorization_committed',
      receiptId: approval.receiptId,
      projectId: 'project-1',
      leaseHandle: expect.any(String),
    })
    expect(authorizeGeneration).toHaveBeenCalledTimes(1)
    expect(authorizeGeneration.mock.calls[0]?.[0].lease).toMatchObject({
      projectId: 'project-1',
      scopeSet: expect.arrayContaining(['generation:gate', 'generation:submit']),
    })
    await expect(leaseAuthority.verifyLease(
      String(authorizeGeneration.mock.calls[0]?.[0].params.leaseHandle),
      { connection },
    )).resolves.toMatchObject({
      scopeSet: expect.arrayContaining(['generation:submit']),
    })
    expect(ctx.runTask).not.toHaveBeenCalled()
    expect(ctx.makeGateway).not.toHaveBeenCalled()
  })

  it('returns one server-owned generation challenge projection before any provider or spend call', async () => {
    const leaseAuthority = makeAuthority()
    const leaseHandle = await makeLease(leaseAuthority, 'project-1', ['generation:gate'])
    const requestGenerationGate = vi.fn(async (input: { lease: { projectId: string }; params: Record<string, unknown> }) => ({
      challengeId: 'challenge-1',
      confirmationText: '允许 Nomi 在当前项目使用模型 X，最多花费 ¥5，生成这一镜吗？',
      projectId: input.lease.projectId,
      model: input.params.model,
      maximumCost: 5,
    }))
    const { ctx } = context({
      projectSession: makeProjectSession(leaseAuthority),
      requestGenerationGate,
    })

    await expect(dispatch('nomi_request_generation_gate', {
      projectId: 'project-1', leaseHandle, model: 'model-x', runId: 'run-1', contractHash: 'contract-1',
    }, ctx as never)).resolves.toMatchObject({
      challengeId: 'challenge-1',
      confirmationText: expect.stringContaining('最多花费'),
    })
    expect(requestGenerationGate).toHaveBeenCalledTimes(1)
    expect(ctx.runTask).not.toHaveBeenCalled()
    expect(ctx.makeGateway).not.toHaveBeenCalled()
  })

  it('returns not_ready for context/read when no handler exists', async () => {
    const { ctx } = context({})

    await expect(dispatch('nomi_get_generation_context', {}, ctx as never))
      .rejects.toMatchObject({ code: 'not_ready', capability: 'context' })
  })

  it('keeps legacy production.start behaviour when no semantic fields are present', async () => {
    const { ctx, productionRuns } = context({})

    await expect(dispatch('production.start', {
      projectId: 'project-1', playbook: 'brand.promo', brief: { goal: 'legacy draft' },
    }, ctx as never)).resolves.toMatchObject({ runId: 'run-1' })
    expect(productionRuns.createDraft).toHaveBeenCalledTimes(1)
  })

  it('firewalls legacy routes carrying P3 semantic bindings before any service call', async () => {
    const { ctx, productionRuns } = context({})

    await expect(dispatch('production.start', {
      projectId: 'project-1', playbook: 'brand.promo', brief: { goal: 'must not route' },
      leaseHandle: 'lease-1', operationId: 'operation-1', runId: 'run-1', contractHash: 'hash-1',
    }, ctx as never)).rejects.toMatchObject({
      code: 'legacy_path_forbidden',
      nextAction: expect.any(String),
      capability: 'create',
    })
    expect(productionRuns.createDraft).not.toHaveBeenCalled()
  })

  it('firewalls the actual generate dispatcher method before it can reach the provider path', async () => {
    const { ctx } = context({})

    await expect(dispatch('generate', {
      projectId: 'project-1', vendor: 'provider', modelKey: 'model', intent: 'image', prompt: 'legacy',
      leaseHandle: 'lease-1', operationId: 'operation-1', contractHash: 'hash-1',
    }, ctx as never)).rejects.toMatchObject({
      code: 'legacy_path_forbidden',
      capability: 'create',
    })
    expect(ctx.runTask).not.toHaveBeenCalled()
    expect(ctx.makeGateway).not.toHaveBeenCalled()
  })

  it.each([
    'executionBinding', 'requestFingerprint', 'providerIdempotencyKey', 'runtimeEnvelopeRef',
    'runtimeEnvelopeHash', 'fencingEpoch', 'envelopeState', 'providerTaskId', 'sessionId', 'nonce',
    'baseRevision', 'projectRevision', 'attempt', 'runtimeEnvelope',
    'authorizationEnvelope', 'authorizationDigest', 'authorizationGateId', 'providerWirePayloadHash',
    'pricingSnapshotHash', 'gateId',
  ])('firewalls canonical binding marker %s on generate', async (field) => {
    const { ctx } = context({})
    await expect(dispatch('generate', {
      projectId: 'project-1', vendor: 'provider', modelKey: 'model', intent: 'image', prompt: 'legacy',
      [field]: 'sealed-value',
    }, ctx as never)).rejects.toMatchObject({ code: 'legacy_path_forbidden' })
    expect(ctx.runTask).not.toHaveBeenCalled()
    expect(ctx.makeGateway).not.toHaveBeenCalled()
  })

  it.each(['moduleRef', 'candidate', 'providerId'])('firewalls nested canonical wrapper marker %s inside generate params', async (field) => {
    const { ctx } = context({})
    await expect(dispatch('generate', {
      projectId: 'project-1', vendor: 'provider', modelKey: 'model', intent: 'image', prompt: 'legacy',
      params: { runtime: { [field]: { runId: 'run-1' } } },
    }, ctx as never)).rejects.toMatchObject({ code: 'legacy_path_forbidden' })
    expect(ctx.runTask).not.toHaveBeenCalled()
    expect(ctx.makeGateway).not.toHaveBeenCalled()
  })

  it('fails closed on excessively deep legacy payloads', async () => {
    let nested: Record<string, unknown> = { leaf: true }
    for (let index = 0; index < 40; index += 1) nested = { nested }
    const { ctx } = context({})
    await expect(dispatch('generate', {
      projectId: 'project-1', vendor: 'provider', modelKey: 'model', intent: 'image', prompt: 'legacy', params: nested,
    }, ctx as never)).rejects.toMatchObject({ code: 'legacy_path_forbidden' })
    expect(ctx.runTask).not.toHaveBeenCalled()
  })

  it('does not change unknown method errors', async () => {
    const { ctx } = context({})
    await expect(dispatch('nomi_unknown_generation_method', {}, ctx as never))
      .rejects.toMatchObject({ httpStatus: 404, message: '未知方法: nomi_unknown_generation_method' })
  })

  it('keeps runId-only production.control compatibility while rejecting a semantic binding', async () => {
    const { ctx, productionRuns } = context({})
    await dispatch('production.control', { projectId: 'project-1', runId: 'run-1', action: 'pause' }, ctx as never)
    expect(productionRuns.command).toHaveBeenCalledTimes(1)

    await expect(dispatch('production.control', {
      projectId: 'project-1', runId: 'run-1', action: 'pause', leaseHandle: 'lease-1', operationId: 'operation-1',
    }, ctx as never)).rejects.toMatchObject({ code: 'legacy_path_forbidden' })
    expect(productionRuns.command).toHaveBeenCalledTimes(1)
  })

  it.each([
    'production.get',
    'production.events',
    'production.artifact',
    'production.artifact.read',
    'production.artifact.revise',
    'production.artifact.review',
    'production.storyboard.materialize',
  ])('firewalls semantic bindings on legacy %s before read/write services', async (method) => {
    const { ctx, productionRuns } = context({})
    await expect(dispatch(method, {
      projectId: 'project-1', runId: 'run-1', artifactId: 'artifact-1', leaseHandle: 'lease-1',
    }, ctx as never)).rejects.toMatchObject({
      code: 'legacy_path_forbidden',
      nextAction: expect.any(String),
    })
    expect(productionRuns.readProjection).not.toHaveBeenCalled()
    expect(productionRuns.readEvents).not.toHaveBeenCalled()
    expect(productionRuns.readArtifactProjection).not.toHaveBeenCalled()
    expect(productionRuns.command).not.toHaveBeenCalled()
  })

  it('does not infer a P3 binding from bare legacy identifiers', async () => {
    const { ctx, productionRuns } = context({})
    await expect(dispatch('production.get', { projectId: 'project-1', runId: 'run-1' }, ctx as never))
      .resolves.toMatchObject({ runId: 'run-1' })
    expect(productionRuns.readProjection).toHaveBeenCalledWith('project-1', 'run-1')
  })

  it('exposes policy errors as RpcError instances', async () => {
    const { ctx } = context({})
    try {
      await dispatch('nomi_operation_create', {}, ctx as never)
      throw new Error('expected dispatch to reject')
    } catch (error) {
      expect(error).toBeInstanceOf(RpcError)
      expect(error).toMatchObject({ code: 'lease_required', capability: 'create' })
    }
  })
})

it.each(['root', 'handover', 'readable'])('direct policy uses the full Run history (%s)', async mode => {
  const projectSession = makeProjectSession(makeAuthority())
  const { leaseHandle, projectId } = await projectSession.authority.open({ bootstrap: { mode: 'current_project' } }, connection)
  const { authority, challenge: { token: challengeToken } } = makeApprovalChallenge()
  const challenge = { handoff: { challengeToken } }
  const readFull = vi.fn((_project: string, id: string) => {
    if (mode === 'root' || (mode === 'handover' && id === 'canvas')) throw new Error('history unavailable')
    if (id === 'canvas') return { jobs: [] }
    return { jobs: [], generationPlan: { presentations: [{ handOvers: [{ canvasRunId: 'canvas', shotId: 's' }] }] } }
  })
  const { ctx } = context({ projectSession, productionRuns: { readFull }, approvalReceiptAuthority: authority,
    origin: { host: 'codex' }, trustedHosts: () => ['codex'], approvalPolicy: () => ({ mode: 'direct' }), requestGenerationGate: async () => challenge })
  const result = await dispatch('nomi_request_generation_gate', { projectId, leaseHandle, operationId: 'run-1' }, ctx as never)
  expect(readFull).toHaveBeenCalledTimes(mode === 'root' ? 1 : 2)
  if (mode === 'readable') expect(result).toMatchObject({ handoff: { decidedBy: 'policy:full_auto', receiptToken: expect.any(String) } })
  else expect(result).toBe(challenge)
})
