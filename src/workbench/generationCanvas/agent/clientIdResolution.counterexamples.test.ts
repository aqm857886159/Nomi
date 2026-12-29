import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./availableModels', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./availableModels')>()),
  listAvailableModelsForAgent: vi.fn(async () => []),
}))

vi.mock('./proposalUndo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./proposalUndo')>()
  return {
    ...actual,
    createProposalReceiptCoordinator() {
      return {
        async prepare() { return true },
        async commit() { return true },
        async abort() { return undefined },
        async disposition() { return 'committed' as const },
      }
    },
  }
})

import { abandonPendingCanvasWrite } from '../events/canvasWriteBoundary'
import { clearHistory } from '../events/canvasPatchHistory'

import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from '../../../../electron/capabilityCore/canvasReadSurfaceRegistry'
import { openAndCommit } from '../../../../electron/capabilityCore/canvasReadSurfaceTestSupport'
import {
  createPiCanvasWriteTransportAdapter,
  projectCanonicalCanvasDisplayArgs,
} from '../../../../electron/capabilityCore/canvasWriteTransportAdapters'
import { createMainCapabilityExecutorRegistry, type CanvasWritePort } from '../../../../electron/capabilityCore/capabilityExecutorRegistry'
import { laneFailureOfThrown } from '../../../../electron/shared/agentLane/laneToolContract'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { readGenerationCanvasSnapshot } from './generationCanvasTools'
import { registerCanvasToolClientId, resetClientIdRegistry } from './clientIdRegistry'
import {
  captureCanvasDeleteRawEvidence,
  captureCanvasWriteRawEvidence,
  executeCanvasWriteTarget,
} from './canvasWriteTarget'

async function createLiveHarness() {
  const ownerAuthority = createSurfaceOwnerAuthority()
  const owner = ownerAuthority.capture({
    contents: {},
    frame: {},
    webContentsId: 1,
    processId: 2,
    frameRoutingId: 3,
    origin: 'file://',
    isLive: () => true,
  })
  let seq = 0
  const registry = createCanvasReadSurfaceRegistry({
    ownerAuthority,
    resolveProjectIdentity: async () => ({
      projectId: 'project-479',
      immutableProjectUuid: '00000000-0000-4000-8000-000000000479',
      projectGeneration: 1,
      canonicalRootPath: '/private/project-479',
      canonicalRootDigest: 'root-479',
    }),
    randomId: () => `id-${++seq}`,
  })
  const suspension = registry.suspend(owner, { surfaceInstanceId: 'surface-479' })
  const binding = await openAndCommit(registry, owner, { projectId: 'project-479', suspension })
  const session = registry.openProjectSession(owner, binding.binding)

  const port: CanvasWritePort = {
    capture: async (request) => {
      const snapshot = readGenerationCanvasSnapshot()
      if (request.operation === 'delete_canvas_nodes') {
        return captureCanvasDeleteRawEvidence(snapshot, request.input as { operation: 'delete_canvas_nodes'; nodeIds: string[] })
      }
      if ('nodeId' in request && typeof request.nodeId === 'string') {
        return captureCanvasWriteRawEvidence(snapshot, request.nodeId)
      }
      if (request.operation === 'create_director_plan' || request.operation === 'upsert_director_cast' || request.operation === 'upsert_director_camera') {
        throw new Error('Unexpected director operation in canvas test harness')
      }
      return captureCanvasWriteRawEvidence(snapshot, { operation: request.operation, input: request.input })
    },
    write: async (request) => executeCanvasWriteTarget(
      {
        input: request.input,
        target: request.target,
        preconditions: request.preconditions,
        receiptProposalId: request.receiptProposalId,
        approvalId: request.approvalId,
        actionHash: request.actionHash,
        signal: request.signal,
        assertCurrent: () => undefined,
      },
      readGenerationCanvasSnapshot,
    ),
  }

  const executor = createMainCapabilityExecutorRegistry({
    resolveCanvasReadPort: async () => ({ read: async () => ({}) }),
    resolveCanvasWritePort: async () => port,
  })

  const adapter = createPiCanvasWriteTransportAdapter({
    registry,
    session,
    requestId: 'request-479',
    surfacePortRuntime: { createCanvasWritePort: () => port },
    executor,
  })

  async function runPrepared(call: { toolCallId: string; toolName: string; args: Record<string, unknown> }) {
    const signal = new AbortController().signal
    const prepared = await adapter.prepare(call, signal)
    expect(prepared).not.toBeNull()
    const approval = {
      approvalId: `approval-${call.toolCallId}`,
      receiptProposalId: `receipt-${call.toolCallId}`,
      actionHash: prepared!.invocation.actionHash,
    }
    const decision = await adapter.execute(prepared!, approval, signal)
    return { prepared: prepared!, decision }
  }

  return { adapter, runPrepared }
}

describe('#479 canvas clientId single-resolution and ambiguity counterexamples', () => {
  beforeEach(() => {
    abandonPendingCanvasWrite()
    resetClientIdRegistry()
    clearHistory()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  })

  afterEach(() => {
    abandonPendingCanvasWrite()
  })

  it('counterexample 1: keeps an existing real canvas node id ahead of a colliding clientId alias', async () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        { id: 'shot-8', kind: 'image', title: '镜头拉远', position: { x: 0, y: 0 }, prompt: '旧词' },
        { id: 'node-ep2-8', kind: 'image', title: '另一集第8镜', position: { x: 400, y: 0 }, prompt: '第二集' },
      ],
      edges: [],
      groups: [],
    })
    registerCanvasToolClientId('shot-8', 'node-ep2-8')

    const { runPrepared } = await createLiveHarness()

    const edited = await runPrepared({
      toolCallId: 'edit-existing-shot-8',
      toolName: 'nomi_canvas_edit',
      args: { operation: 'set_node_prompt', nodeId: 'shot-8', prompt: '改第一集第八镜' },
    })
    expect(edited.decision).toMatchObject({ ok: true, result: { affectedNodeIds: ['shot-8'] } })
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'shot-8')?.prompt).toBe('改第一集第八镜')
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'node-ep2-8')?.prompt).toBe('第二集')

    const deleted = await runPrepared({
      toolCallId: 'delete-existing-shot-8',
      toolName: 'nomi_canvas_maintenance',
      args: { operation: 'delete_canvas_nodes', nodeIds: ['shot-8'] },
    })
    expect(deleted.decision).toMatchObject({ ok: true, result: { deletedNodeIds: ['shot-8'] } })
    expect(useGenerationCanvasStore.getState().nodes.map((n) => n.id)).toEqual(['node-ep2-8'])
  })

  it('counterexample 2: rejects ambiguous clientId across two live storyboards in prepare before confirmation while batch-local edges still land', async () => {
    const { adapter, runPrepared } = await createLiveHarness()

    const batch1 = await runPrepared({
      toolCallId: 'create-ep1',
      toolName: 'nomi_canvas_edit',
      args: {
        operation: 'create_canvas_nodes',
        summary: '第一集分镜',
        nodes: [
          { clientId: 'anchor-1', kind: 'image', title: '第一集主角', prompt: '主角定妆' },
          { clientId: 'shot-8', kind: 'video', title: '雨巷追逐', prompt: '雨巷镜头' },
        ],
        edges: [{ sourceClientId: 'anchor-1', targetClientId: 'shot-8', mode: 'reference' }],
      },
    })
    expect(batch1.decision.ok).toBe(true)
    const ep1Map = (batch1.decision as { ok: true; result: { clientIdToNodeId: Record<string, string> } }).result.clientIdToNodeId
    const nodeIdA = ep1Map['shot-8']

    const batch2 = await runPrepared({
      toolCallId: 'create-ep2',
      toolName: 'nomi_canvas_edit',
      args: {
        operation: 'create_canvas_nodes',
        summary: '第二集分镜',
        nodes: [
          { clientId: 'anchor-1', kind: 'image', title: '第二集主角', prompt: '第二集定妆' },
          { clientId: 'shot-8', kind: 'video', title: '天台对峙', prompt: '天台镜头' },
        ],
        edges: [{ sourceClientId: 'anchor-1', targetClientId: 'shot-8', mode: 'reference' }],
      },
    })
    expect(batch2.decision.ok).toBe(true)
    const ep2Map = (batch2.decision as { ok: true; result: { clientIdToNodeId: Record<string, string> } }).result.clientIdToNodeId
    const nodeIdB = ep2Map['shot-8']
    expect(nodeIdA).toBeTruthy()
    expect(nodeIdB).toBeTruthy()
    expect(nodeIdA).not.toBe(nodeIdB)

    const snapshot = readGenerationCanvasSnapshot()
    expect(snapshot.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: ep1Map['anchor-1'], target: nodeIdA }),
      expect.objectContaining({ source: ep2Map['anchor-1'], target: nodeIdB }),
    ]))

    let deleteError: unknown
    try {
      await adapter.prepare(
        { toolCallId: 'delete-ambiguous', toolName: 'nomi_canvas_maintenance', args: { operation: 'delete_canvas_nodes', nodeIds: ['shot-8'] } },
        new AbortController().signal,
      )
    } catch (error) {
      deleteError = error
    }
    expect(deleteError).toBeDefined()
    const deleteFailure = laneFailureOfThrown('delete_canvas_nodes', deleteError)
    expect(deleteFailure.code).toBe('capability_input_invalid')
    expect(deleteFailure.message).toContain('雨巷追逐')
    expect(deleteFailure.message).toContain('天台对峙')
    expect(deleteFailure.message).toContain(nodeIdA)
    expect(deleteFailure.message).toContain(nodeIdB)

    let editError: unknown
    try {
      await adapter.prepare(
        { toolCallId: 'edit-ambiguous', toolName: 'nomi_canvas_edit', args: { operation: 'set_node_prompt', nodeId: 'shot-8', prompt: '改后镜头描述' } },
        new AbortController().signal,
      )
    } catch (error) {
      editError = error
    }
    expect(editError).toBeDefined()
    const editFailure = laneFailureOfThrown('set_node_prompt', editError)
    expect(editFailure.code).toBe('capability_input_invalid')
    expect(editFailure.message).toContain('雨巷追逐')
    expect(editFailure.message).toContain('天台对峙')
    expect(editFailure.message).toContain(nodeIdA)
    expect(editFailure.message).toContain(nodeIdB)

    // Deleting nodeIdA by real id removes ambiguity so shot-8 uniquely resolves to nodeIdB.
    const removedA = await runPrepared({
      toolCallId: 'delete-real-a',
      toolName: 'nomi_canvas_maintenance',
      args: { operation: 'delete_canvas_nodes', nodeIds: [nodeIdA] },
    })
    expect(removedA.decision).toMatchObject({ ok: true, result: { deletedNodeIds: [nodeIdA] } })

    const editRemaining = await runPrepared({
      toolCallId: 'edit-remaining-b',
      toolName: 'nomi_canvas_edit',
      args: { operation: 'set_node_prompt', nodeId: 'shot-8', prompt: '独苗新词' },
    })
    expect(editRemaining.decision).toMatchObject({ ok: true, result: { affectedNodeIds: [nodeIdB] } })
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === nodeIdB)?.prompt).toBe('独苗新词')
  })

  it('counterexample 3: seals canonical nodeId once in prepare so later registry mutation cannot retarget approval or execute', async () => {
    const { adapter, runPrepared } = await createLiveHarness()

    const batch1 = await runPrepared({
      toolCallId: 'seed-ep1',
      toolName: 'nomi_canvas_edit',
      args: {
        operation: 'create_canvas_nodes',
        summary: '第一集第八镜',
        nodes: [{ clientId: 'shot-8', kind: 'image', title: '镜头拉远', prompt: '第一集镜头' }],
      },
    })
    const nodeIdA = (batch1.decision as { ok: true; result: { clientIdToNodeId: Record<string, string> } }).result.clientIdToNodeId['shot-8']

    const signal = new AbortController().signal
    const prepared = await adapter.prepare(
      {
        toolCallId: 'delete-shot-8-sealed',
        toolName: 'nomi_canvas_maintenance',
        args: { operation: 'delete_canvas_nodes', nodeIds: ['shot-8'] },
      },
      signal,
    )
    expect(prepared).not.toBeNull()
    expect(prepared!.invocation.input).toEqual({
      operation: 'delete_canvas_nodes',
      nodeIds: [nodeIdA],
    })
    expect(projectCanonicalCanvasDisplayArgs({ nodeIds: ['shot-8'] }, prepared!.invocation.input)).toEqual({
      nodeIds: [nodeIdA],
    })
    expect(prepared!.invocation.target).toEqual({
      kind: 'canvas',
      nodeIds: [nodeIdA],
    })

    // While confirmation is waiting, another storyboard materializes a new card with clientId "shot-8".
    const batch2 = await runPrepared({
      toolCallId: 'seed-ep2-while-waiting',
      toolName: 'nomi_canvas_edit',
      args: {
        operation: 'create_canvas_nodes',
        summary: '第二集第八镜',
        nodes: [{ clientId: 'shot-8', kind: 'image', title: '另一集第8镜', prompt: '第二集镜头' }],
      },
    })
    const nodeIdB = (batch2.decision as { ok: true; result: { clientIdToNodeId: Record<string, string> } }).result.clientIdToNodeId['shot-8']
    expect(nodeIdB).not.toBe(nodeIdA)

    const approval = {
      approvalId: 'approval-delete-shot-8-sealed',
      receiptProposalId: 'receipt-delete-shot-8-sealed',
      actionHash: prepared!.invocation.actionHash,
    }
    const decision = await adapter.execute(prepared!, approval, signal)
    expect(decision).toMatchObject({ ok: true, result: { deletedNodeIds: [nodeIdA] } })
    expect(useGenerationCanvasStore.getState().nodes.map((n) => n.id)).toEqual([nodeIdB])
  })

  it('counterexample 4: rejects unexpressible external-vs-local clientId collision on both edge endpoints before confirmation while preserving internal edges', async () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        { id: 'anchor-real', kind: 'image', title: '旧主角参考', position: { x: 0, y: 0 }, prompt: '旧参考' },
      ],
      edges: [],
      groups: [],
    })
    registerCanvasToolClientId('hero-ref', 'anchor-real')

    const { adapter, runPrepared } = await createLiveHarness()
    const signal = new AbortController().signal

    // 4a. Source endpoint references existing anchor-real via alias hero-ref while batch defines local clientId anchor-real.
    let sourceCollisionError: unknown
    try {
      await adapter.prepare(
        {
          toolCallId: 'create-source-collision',
          toolName: 'nomi_canvas_edit',
          args: {
            operation: 'create_canvas_nodes',
            summary: '带撞名源端的批次',
            nodes: [
              { clientId: 'anchor-real', kind: 'image', title: '新锚点', prompt: '新锚点词' },
              { clientId: 'new-shot', kind: 'video', title: '新镜头', prompt: '新镜头词' },
            ],
            edges: [{ sourceClientId: 'hero-ref', targetClientId: 'new-shot', mode: 'reference' }],
          },
        },
        signal,
      )
    } catch (error) {
      sourceCollisionError = error
    }
    expect(sourceCollisionError).toBeDefined()
    const sourceFailure = laneFailureOfThrown('create_canvas_nodes', sourceCollisionError)
    expect(sourceFailure.code).toBe('capability_input_invalid')
    expect(sourceFailure.message).toContain('anchor-real')
    expect(sourceFailure.message).toContain('hero-ref')

    // 4b. Target endpoint references existing anchor-real via alias hero-ref while batch defines local clientId anchor-real.
    let targetCollisionError: unknown
    try {
      await adapter.prepare(
        {
          toolCallId: 'create-target-collision',
          toolName: 'nomi_canvas_edit',
          args: {
            operation: 'create_canvas_nodes',
            summary: '带撞名目标端的批次',
            nodes: [
              { clientId: 'anchor-real', kind: 'image', title: '新锚点', prompt: '新锚点词' },
              { clientId: 'new-shot', kind: 'video', title: '新镜头', prompt: '新镜头词' },
            ],
            edges: [{ sourceClientId: 'new-shot', targetClientId: 'hero-ref', mode: 'reference' }],
          },
        },
        signal,
      )
    } catch (error) {
      targetCollisionError = error
    }
    expect(targetCollisionError).toBeDefined()
    const targetFailure = laneFailureOfThrown('create_canvas_nodes', targetCollisionError)
    expect(targetFailure.code).toBe('capability_input_invalid')
    expect(targetFailure.message).toContain('anchor-real')
    expect(targetFailure.message).toContain('hero-ref')

    // 4c. Same-batch internal edge (both endpoints are local clientIds) must still succeed and wire only the new nodes.
    const internalBatch = await runPrepared({
      toolCallId: 'create-internal-only',
      toolName: 'nomi_canvas_edit',
      args: {
        operation: 'create_canvas_nodes',
        summary: '同批内部连线',
        nodes: [
          { clientId: 'anchor-real', kind: 'image', title: '新内部锚点', prompt: '内部锚点词' },
          { clientId: 'new-shot', kind: 'video', title: '新内部镜头', prompt: '内部镜头词' },
        ],
        edges: [{ sourceClientId: 'anchor-real', targetClientId: 'new-shot', mode: 'reference' }],
      },
    })
    expect(internalBatch.decision.ok).toBe(true)
    const internalMap = (internalBatch.decision as { ok: true; result: { clientIdToNodeId: Record<string, string> } }).result.clientIdToNodeId
    expect(internalMap['anchor-real']).toBeTruthy()
    expect(internalMap['anchor-real']).not.toBe('anchor-real')
    expect(readGenerationCanvasSnapshot().edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: internalMap['anchor-real'], target: internalMap['new-shot'] }),
    ]))

    // 4d. Renaming the colliding temporary clientId lets the external reference succeed cleanly through approve + execute.
    const renamedBatch = await runPrepared({
      toolCallId: 'create-renamed-client-id',
      toolName: 'nomi_canvas_edit',
      args: {
        operation: 'create_canvas_nodes',
        summary: '改名后复用旧参考图',
        nodes: [
          { clientId: 'new-anchor', kind: 'image', title: '另一张新卡', prompt: '另一张词' },
          { clientId: 'new-shot-2', kind: 'video', title: '复用旧参考镜头', prompt: '镜头词' },
        ],
        edges: [{ sourceClientId: 'hero-ref', targetClientId: 'new-shot-2', mode: 'reference' }],
      },
    })
    expect(renamedBatch.prepared.invocation.target).toEqual({ kind: 'canvas', nodeIds: ['anchor-real'] })
    expect(renamedBatch.decision.ok).toBe(true)
    const renamedMap = (renamedBatch.decision as { ok: true; result: { clientIdToNodeId: Record<string, string> } }).result.clientIdToNodeId
    expect(readGenerationCanvasSnapshot().edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'anchor-real', target: renamedMap['new-shot-2'] }),
    ]))
  })
})
