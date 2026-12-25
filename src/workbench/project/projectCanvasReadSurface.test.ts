import { SurfacePortWireError, unwrapSurfacePortIpcResponse, type CanvasReadSurfaceBridge, type SurfacePortHandlerResult } from '../../../electron/shared/surfacePortBinding'
import { describe, expect, it, vi } from 'vitest'
import { acrossContextBridge } from '../../../tests/setup/acrossContextBridge'

import {
  ProjectHydrationSupersededError,
  captureCurrentProjectCanvasReadSurfaceBinding,
  withMainProjectAction,
  withProjectAction,
  type ProjectExecutionContext,
  createProjectCanvasReadSurfaceCoordinator,
  registerProjectCanvasReadSurface,
  registerProjectCanvasReadSurfaceCoordinator,
  sealCurrentProjectCanvasReadSnapshot,
} from './projectCanvasReadSurface'

/** Test-side action start: issue the originating project exactly as a user action would. */
function issueProject(): ProjectExecutionContext {
  return withProjectAction((project) => project, () => { throw new SurfacePortWireError('project_identity_unavailable') })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function suspension(id: string) {
  return {
    version: 1 as const,
    suspensionId: `suspension-${id}`,
    surfaceInstanceId: 'surface-document-1',
    portRevision: Number(id),
    nonce: `suspension-nonce-${id}`,
  }
}

function binding(id: string, projectId = 'project-a') {
  return {
    version: 1 as const,
    bindingId: `binding-${id}`,
    binding: {
      projectId,
      immutableProjectUuid: `uuid-${projectId}`,
      projectGeneration: 1,
    },
    webContentsId: 1,
    processId: 2,
    frameRoutingId: 3,
    origin: 'file://',
    surfaceInstanceId: 'surface-document-1',
    portRevision: Number(id),
    nonce: `binding-nonce-${id}`,
  }
}

// Model the reply consumer for existing ownership assertions; separate tests inspect raw DTOs.
function decodedHandler<T>(handler: ((request: T) => unknown) | undefined) {
  return handler ? (request: T): unknown => {
    const reply = handler(request)
    return reply instanceof Promise ? reply.then(unwrapSurfacePortIpcResponse) : unwrapSurfacePortIpcResponse(reply)
  } : undefined
}

function harness() {
  let suspensionId = 0
  let readHandler: ((request: { binding: ReturnType<typeof binding> }) => unknown | Promise<unknown>) | undefined
  let documentReadHandler:
    | ((request: {
        binding: ReturnType<typeof binding>
        documentId: string
        scope: 'full' | 'selection'
      }) => unknown | Promise<unknown>)
    | undefined
  type DocumentWriteHandler = (request: {
    binding: ReturnType<typeof binding>
    documentId: string
    operation: 'insert' | 'replace' | 'append'
    content: string
    target: unknown
    preconditions: unknown
    onCancel: () => () => void
  }) => unknown | Promise<unknown>
  let canvasWriteCaptureHandler:
    | ((request: {
        binding: ReturnType<typeof binding>
        operation: 'set_node_prompt'
        nodeId: string
      }) => unknown | Promise<unknown>)
    | undefined
  let canvasWriteExecuteHandler:
    | ((request: {
        binding: ReturnType<typeof binding>
        input: unknown
        target: unknown
        preconditions: unknown
        receiptProposalId: string
        approvalId: string
        actionHash: string
        onCancel: () => () => void
      }) => unknown | Promise<unknown>)
    | undefined
  let timelineReadHandler:
    | ((request: {
        binding: ReturnType<typeof binding>
        input: { operation: 'read_timeline' }
        onCancel: () => () => void
        target: unknown
        preconditions: unknown
      }) => unknown | Promise<unknown>)
    | undefined
  let timelineWriteHandler:
    | ((request: {
        binding: ReturnType<typeof binding>
        input: { operation: 'undo_timeline_edit'; changeId: string; expectedRevision: string }
        target: unknown
        preconditions: unknown
        receiptProposalId: string
        approvalId: string
        actionHash: string
        onCancel: () => () => void
      }) => unknown | Promise<unknown>)
    | undefined
  const bridge = {
    suspend: vi.fn(async () => ({ suspension: suspension(String(++suspensionId)) })),
    readProjectForOpening: vi.fn(async (input: { projectId: string }): Promise<{ record: unknown }> => ({ record: { id: input.projectId } })),
    commitCanvasRead: vi.fn(async (input: { projectId: string }) => ({
      binding: binding(String(suspensionId), input.projectId),
    })),
    captureCanvasReadSnapshot: vi.fn(async () => ({
      handle: { version: 1 as const, handleId: 'captured-a', nonce: 'captured-nonce-a' },
    })),
    release: vi.fn(async () => ({ released: true as const })),
    onCanvasRead: vi.fn((handler: typeof readHandler) => {
      readHandler = decodedHandler(handler)
      return () => {
        readHandler = undefined
      }
    }),
    onDocumentRead: vi.fn((handler: typeof documentReadHandler) => {
      documentReadHandler = decodedHandler(handler)
      return () => {
        documentReadHandler = undefined
      }
    }),
    onDocumentWrite: vi.fn((_handler: DocumentWriteHandler) => () => undefined),
    onCanvasWriteCapture: vi.fn((handler: typeof canvasWriteCaptureHandler) => {
      canvasWriteCaptureHandler = decodedHandler(handler)
      return () => {
        canvasWriteCaptureHandler = undefined
      }
    }),
    onCanvasWriteExecute: vi.fn((handler: typeof canvasWriteExecuteHandler) => {
      canvasWriteExecuteHandler = decodedHandler(handler)
      return () => {
        canvasWriteExecuteHandler = undefined
      }
    }),
    onTimelineRead: vi.fn((handler: typeof timelineReadHandler) => {
      timelineReadHandler = decodedHandler(handler)
      return () => {
        timelineReadHandler = undefined
      }
    }),
    onTimelineWrite: vi.fn((handler: typeof timelineWriteHandler) => {
      timelineWriteHandler = decodedHandler(handler)
      return () => {
        timelineWriteHandler = undefined
      }
    }),
    // Asset/export surfaces are not exercised by these canvas-read cases, but the
    // bridge contract now requires them; register inert subscriptions.
    onAssetRead: vi.fn(() => () => {}),
    onExportRead: vi.fn(() => () => {}),
    onExportWrite: vi.fn(() => () => {}),
  }
  const coordinator = createProjectCanvasReadSurfaceCoordinator({
    getSurfaceBridge: () => bridge,
    createSurfaceInstanceId: () => 'surface-document-1',
  })
  return {
    coordinator,
    bridge,
    read: (request: { binding: ReturnType<typeof binding> }) => readHandler?.(request),
    readDocument: (request: { binding: ReturnType<typeof binding>; documentId: string; scope: 'full' | 'selection' }) =>
      documentReadHandler?.(request),
    captureCanvasWrite: (request: Parameters<NonNullable<typeof canvasWriteCaptureHandler>>[0]) =>
      canvasWriteCaptureHandler?.(request),
    executeCanvasWrite: (request: Parameters<NonNullable<typeof canvasWriteExecuteHandler>>[0]) =>
      canvasWriteExecuteHandler?.(request),
    readTimeline: (request: Parameters<NonNullable<typeof timelineReadHandler>>[0]) =>
      timelineReadHandler?.(request),
    writeTimeline: (request: Parameters<NonNullable<typeof timelineWriteHandler>>[0]) =>
      timelineWriteHandler?.(request),
  }
}

describe('project canvas-read Surface hydration coordinator', () => {
  it('keeps project IO alive across transport changes but permanently revokes A → B → A', async () => {
    const test = harness()
    const unregister = registerProjectCanvasReadSurfaceCoordinator(test.coordinator)
    try {
      const first = test.coordinator.beginHydration()
      await first.commitCanvasRead('project-a')
      const context = issueProject()
      // Same project, fresh transient transport evidence: identity remains usable.
      test.bridge.commitCanvasRead.mockResolvedValueOnce({ binding: binding('99', 'project-a') })
      await first.commitCanvasRead('project-a')
      expect(() => context.assertCurrent()).not.toThrow()
      const other = test.coordinator.beginHydration(); await other.commitCanvasRead('project-b')
      const returned = test.coordinator.beginHydration(); await returned.commitCanvasRead('project-a')
      expect(context.signal.aborted).toBe(true)
      expect(() => context.assertCurrent()).toThrow('project_binding_stale')
      expect(() => issueProject().assertCurrent()).not.toThrow()
    } finally { unregister() }
  })

  it('revokes project IO at release initiation even when release fails', async () => {
    const test = harness()
    const unregister = registerProjectCanvasReadSurfaceCoordinator(test.coordinator)
    const epoch = test.coordinator.beginHydration(); await epoch.commitCanvasRead('project-a')
    const context = issueProject()
    test.bridge.release.mockRejectedValueOnce(new Error('main release failed'))
    const release = test.coordinator.releaseCurrent()
    expect(context.signal.aborted).toBe(true)
    expect(() => context.assertCurrent()).toThrow('project_binding_stale')
    await expect(release).rejects.toThrow('main release failed')
    // Existing exact authority remains available for a retry, not for new IO.
    expect(test.coordinator.getCurrentBinding()).not.toBeNull()
    expect(withProjectAction((project) => project)).toBeUndefined()
    await test.coordinator.releaseCurrent()
    unregister()
  })

  it('issues a main-started action only while main\'s captured binding is still the current epoch', async () => {
    const test = harness()
    const unregister = registerProjectCanvasReadSurfaceCoordinator(test.coordinator)
    try {
      const bindingA = await test.coordinator.beginHydration().commitCanvasRead('project-a')
      expect(withMainProjectAction(bindingA, (project) => project.binding)).toEqual(bindingA!.binding)
      expect(withMainProjectAction({ ...bindingA, nonce: 'forged' }, (project) => project)).toBeUndefined()
      expect(withMainProjectAction({ ...bindingA, binding: undefined }, (project) => project)).toBeUndefined()
      expect(withMainProjectAction(null, (project) => project)).toBeUndefined()
      await test.coordinator.beginHydration().commitCanvasRead('project-b')
      expect(withMainProjectAction(bindingA, (project) => project)).toBeUndefined()
      // A → B → A: the same project id in a new epoch is a different binding; the old action cannot revive.
      await test.coordinator.beginHydration().commitCanvasRead('project-a')
      expect(withMainProjectAction(bindingA, (project) => project)).toBeUndefined()
    } finally { unregister() }
  })

  it('does not let a replaced coordinator authorize old project IO', async () => {
    const test = harness()
    const unregister = registerProjectCanvasReadSurfaceCoordinator(test.coordinator)
    await test.coordinator.beginHydration().commitCanvasRead('project-a')
    const context = issueProject()
    unregister()
    expect(context.signal.aborted).toBe(true)
    expect(() => context.assertCurrent()).toThrow('project_binding_stale')
    expect(withProjectAction((project) => project)).toBeUndefined()
    const unregisterAgain = registerProjectCanvasReadSurfaceCoordinator(test.coordinator)
    try { expect(() => context.assertCurrent()).toThrow('project_binding_stale') }
    finally { unregisterAgain() }
  })

  it('starts main suspend synchronously before returning the hydration epoch', async () => {
    const test = harness()
    const epoch = test.coordinator.beginHydration()

    expect(test.bridge.suspend).toHaveBeenCalledWith({ surfaceInstanceId: 'surface-document-1' })
    await expect(epoch.waitUntilSuspended()).resolves.toBeUndefined()
    expect(epoch.signal.aborted).toBe(false)
  })

  it('aborts an older hydration and rejects its delayed suspend reply before any read can start', async () => {
    const test = harness()
    const oldReply = deferred<{ suspension: ReturnType<typeof suspension> }>()
    test.bridge.suspend.mockImplementationOnce(() => oldReply.promise)
    const old = test.coordinator.beginHydration()
    const current = test.coordinator.beginHydration()
    oldReply.resolve({ suspension: suspension('99') })

    await expect(old.waitUntilSuspended()).rejects.toBeInstanceOf(ProjectHydrationSupersededError)
    expect(old.signal.aborted).toBe(true)
    await expect(current.waitUntilSuspended()).resolves.toBeUndefined()
    expect(current.signal.aborted).toBe(false)
  })

  it('normalizes a stale main rejection to superseded after a newer hydration wins', async () => {
    const test = harness()
    const lateCommit = deferred<{ binding: ReturnType<typeof binding> }>()
    test.bridge.commitCanvasRead.mockImplementationOnce(() => lateCommit.promise)
    const stale = test.coordinator.beginHydration()
    await stale.waitUntilSuspended()
    const committing = stale.commitCanvasRead('project-a')
    const rejected = expect(committing).rejects.toBeInstanceOf(ProjectHydrationSupersededError)
    await vi.waitFor(() => expect(test.bridge.commitCanvasRead).toHaveBeenCalledOnce())
    const current = test.coordinator.beginHydration()
    lateCommit.reject(new Error('surface_port_stale'))

    await rejected
    await expect(current.waitUntilSuspended()).resolves.toBeUndefined()
  })

  it('publishes a binding only for the current epoch after the caller finishes restore and active publish', async () => {
    const test = harness()
    const epoch = test.coordinator.beginHydration()
    await epoch.waitUntilSuspended()
    expect(test.coordinator.getCurrentBinding()).toBeNull()

    const committed = await epoch.commitCanvasRead('project-a')

    expect(committed).not.toBeNull()
    if (!committed) throw new Error('current hydration did not publish a binding')
    expect(committed.binding.projectId).toBe('project-a')
    expect(test.coordinator.getCurrentBinding()).toEqual(committed)
  })

  it('keeps failed hydration suspended and rotates even when reopening the same project id', async () => {
    const test = harness()
    const failed = test.coordinator.beginHydration()
    await failed.waitUntilSuspended()
    expect(test.bridge.commitCanvasRead).not.toHaveBeenCalled()

    const reload = test.coordinator.beginHydration()
    await reload.waitUntilSuspended()
    expect(failed.signal.aborted).toBe(true)
    expect(test.bridge.suspend).toHaveBeenCalledTimes(2)
    await reload.commitCanvasRead('project-a')
  })

  it('releases only the current suspension or binding and makes stale epochs unable to clear a newer one', async () => {
    const test = harness()
    const stale = test.coordinator.beginHydration()
    await stale.waitUntilSuspended()
    const current = test.coordinator.beginHydration()
    await current.waitUntilSuspended()

    await expect(stale.release()).rejects.toBeInstanceOf(ProjectHydrationSupersededError)
    expect(test.bridge.release).not.toHaveBeenCalled()
    await current.commitCanvasRead('project-b')
    await current.release()
    expect(test.bridge.release).toHaveBeenCalledWith({ authority: binding('2', 'project-b') })
    expect(test.coordinator.getCurrentBinding()).toBeNull()
  })

  it('keeps the current authority retryable until main acknowledges release', async () => {
    const test = harness()
    const epoch = test.coordinator.beginHydration()
    await epoch.waitUntilSuspended()
    const committed = await epoch.commitCanvasRead('project-a')
    let mainAlreadyReleased = false
    test.bridge.release
      .mockImplementationOnce(async () => {
        // Main performed the side effect, but Electron lost the ACK.
        mainAlreadyReleased = true
        throw new Error('main release failed')
      })
      .mockImplementationOnce(async () => {
        expect(mainAlreadyReleased).toBe(true)
        return { released: true as const }
      })

    await expect(test.coordinator.releaseCurrent()).rejects.toThrow('main release failed')
    expect(epoch.signal.aborted).toBe(false)
    expect(test.coordinator.getCurrentBinding()).toEqual(committed)

    await expect(test.coordinator.releaseCurrent()).resolves.toBeUndefined()
    expect(test.coordinator.getCurrentBinding()).toBeNull()
  })

  it('reads a project for opening with this hydration\'s own suspension, and never for a superseded one', async () => {
    const test = harness()
    const epoch = test.coordinator.beginHydration()
    await expect(epoch.readProject('project-a')).resolves.toEqual({ record: { id: 'project-a' } })
    expect(test.bridge.readProjectForOpening).toHaveBeenCalledWith({ projectId: 'project-a', suspension: suspension('1') })

    const late = deferred<{ record: unknown }>()
    test.bridge.readProjectForOpening.mockImplementationOnce(() => late.promise)
    const reading = expect(epoch.readProject('project-a')).rejects.toBeInstanceOf(ProjectHydrationSupersededError)
    await vi.waitFor(() => expect(test.bridge.readProjectForOpening).toHaveBeenCalledTimes(2))
    test.coordinator.beginHydration()
    late.resolve({ record: { id: 'project-a' } })
    await reading
    await expect(epoch.readProject('project-a')).rejects.toBeInstanceOf(ProjectHydrationSupersededError)
    expect(test.bridge.readProjectForOpening).toHaveBeenCalledTimes(2)
  })

  it('hands an opening that never committed back to main, and leaves a committed or superseded one alone', async () => {
    const test = harness()
    const failed = test.coordinator.beginHydration()
    await failed.readProject('project-a')
    await failed.releaseUnlessCommitted()
    expect(test.bridge.release).toHaveBeenCalledExactlyOnceWith({ authority: suspension('1') })

    const superseded = test.coordinator.beginHydration()
    await superseded.waitUntilSuspended()
    const opened = test.coordinator.beginHydration()
    await superseded.releaseUnlessCommitted()
    await opened.commitCanvasRead('project-b')
    await opened.releaseUnlessCommitted()
    expect(test.bridge.release).toHaveBeenCalledOnce()
    expect(test.coordinator.getCurrentBinding()?.binding.projectId).toBe('project-b')
  })

  it('uses a fail-closed no-port epoch in browser mode without blocking ordinary project hydration', async () => {
    const coordinator = createProjectCanvasReadSurfaceCoordinator({
      getSurfaceBridge: () => null,
      createSurfaceInstanceId: () => 'browser-surface',
    })
    const epoch = coordinator.beginHydration()

    await expect(epoch.waitUntilSuspended()).resolves.toBeUndefined()
    await expect(epoch.readProject('project-a')).resolves.toBeNull()
    await expect(epoch.commitCanvasRead('project-a')).resolves.toBeNull()
    await expect(epoch.releaseUnlessCommitted()).resolves.toBeUndefined()
    expect(coordinator.getCurrentBinding()).toBeNull()
  })

  it('serves a live snapshot only for the coordinator current binding without copying project truth', async () => {
    const test = harness()
    const readSnapshot = vi.fn(() => ({ nodes: [{ id: 'live-node' }] }))
    const unsubscribe = test.coordinator.registerCanvasReadSource(readSnapshot)
    const epoch = test.coordinator.beginHydration()
    await epoch.waitUntilSuspended()
    const committed = await epoch.commitCanvasRead('project-a')

    expect(test.read({ binding: structuredClone(committed!) })).toEqual({ nodes: [{ id: 'live-node' }] })
    expect(readSnapshot).toHaveBeenCalledOnce()
    expect(() =>
      test.read({
        binding: { ...structuredClone(committed!), nonce: 'forged' },
      }),
    ).toThrow(expect.objectContaining({ code: 'surface_port_stale' }))

    test.coordinator.beginHydration()
    expect(() => test.read({ binding: structuredClone(committed!) })).toThrow(
      expect.objectContaining({ code: 'surface_port_suspended' }),
    )
    unsubscribe()
  })

  it('shares only the exact coordinator pointer when chat submission captures the opaque binding', async () => {
    const test = harness()
    const unregister = registerProjectCanvasReadSurfaceCoordinator(test.coordinator)
    const epoch = test.coordinator.beginHydration()
    await epoch.waitUntilSuspended()
    expect(captureCurrentProjectCanvasReadSurfaceBinding()).toBeNull()
    const committed = await epoch.commitCanvasRead('project-a')

    expect(captureCurrentProjectCanvasReadSurfaceBinding()).toBe(committed)
    unregister()
    expect(captureCurrentProjectCanvasReadSurfaceBinding()).toBeNull()
  })

  it('seals the exact submitted binding and snapshot synchronously without rechecking a later Surface', async () => {
    const test = harness()
    const unregister = registerProjectCanvasReadSurfaceCoordinator(test.coordinator)
    const epoch = test.coordinator.beginHydration()
    await epoch.waitUntilSuspended()
    const committed = await epoch.commitCanvasRead('project-a')
    const snapshot = { nodes: [], edges: [], groups: [], selectedNodeIds: [] }

    const sealed = sealCurrentProjectCanvasReadSnapshot(committed!, snapshot)
    expect(test.bridge.captureCanvasReadSnapshot).toHaveBeenCalledWith({ binding: committed, snapshot })
    test.coordinator.beginHydration()

    await expect(sealed).resolves.toEqual({ version: 1, handleId: 'captured-a', nonce: 'captured-nonce-a' })
    await expect(sealCurrentProjectCanvasReadSnapshot(committed!, snapshot)).rejects.toMatchObject({
      code: 'surface_port_suspended',
    })
    unregister()
  })

  it('registers and tears down the exact coordinator and its read source as one lifecycle', async () => {
    const test = harness()
    const readSnapshot = vi.fn(() => ({ nodes: [{ id: 'live-node' }] }))
    const readDocument = vi.fn(({ scope }: { documentId: string; scope: 'full' | 'selection' }) => ({
      text: scope === 'full' ? 'full draft' : 'selected text',
    }))
    const unregister = registerProjectCanvasReadSurface(test.coordinator, readSnapshot, readDocument)
    const epoch = test.coordinator.beginHydration()
    await epoch.waitUntilSuspended()
    const committed = await epoch.commitCanvasRead('project-a')

    expect(captureCurrentProjectCanvasReadSurfaceBinding()).toBe(committed)
    expect(test.read({ binding: committed! })).toEqual({ nodes: [{ id: 'live-node' }] })
    expect(
      test.readDocument({
        binding: structuredClone(committed!),
        documentId: 'document-a',
        scope: 'selection',
      }),
    ).toEqual({ text: 'selected text' })
    expect(readDocument).toHaveBeenCalledWith({ documentId: 'document-a', scope: 'selection' })
    expect(() =>
      test.readDocument({
        binding: { ...structuredClone(committed!), nonce: 'forged' },
        documentId: 'document-a',
        scope: 'full',
      }),
    ).toThrow(expect.objectContaining({ code: 'surface_port_stale' }))

    unregister()
    expect(captureCurrentProjectCanvasReadSurfaceBinding()).toBeNull()
    expect(test.read({ binding: committed! })).toBeUndefined()
    expect(
      test.readDocument({
        binding: committed!,
        documentId: 'document-a',
        scope: 'full',
      }),
    ).toBeUndefined()
  })

  it('suspends document reads immediately when the active project rotates', async () => {
    const test = harness()
    const unregister = registerProjectCanvasReadSurface(
      test.coordinator,
      () => ({}),
      () => ({ text: 'draft' }),
    )
    const epoch = test.coordinator.beginHydration()
    await epoch.waitUntilSuspended()
    const committed = await epoch.commitCanvasRead('project-a')
    expect(test.readDocument({ binding: committed!, documentId: 'document-a', scope: 'full' })).toEqual({
      text: 'draft',
    })

    test.coordinator.beginHydration()
    expect(() => test.readDocument({ binding: committed!, documentId: 'document-a', scope: 'full' })).toThrow(
      expect.objectContaining({ code: 'surface_port_suspended' }),
    )
    unregister()
  })

  it('shares the exact binding for Canvas write capture/execute and suspends both on rotation', async () => {
    const test = harness()
    const capture = vi.fn<NonNullable<Parameters<typeof registerProjectCanvasReadSurface>[4]>>(({ nodeId }) => ({
      node: { id: nodeId },
      groups: [],
    }))
    const execute = vi.fn(({ receiptProposalId }: { receiptProposalId: string }) => ({
      applied: true,
      proposalId: receiptProposalId,
    }))
    const unregister = registerProjectCanvasReadSurface(
      test.coordinator,
      () => ({}),
      undefined,
      undefined,
      capture,
      execute,
    )
    const epoch = test.coordinator.beginHydration()
    await epoch.waitUntilSuspended()
    const committed = await epoch.commitCanvasRead('project-a')
    const captureRequest = { binding: committed!, operation: 'set_node_prompt' as const, nodeId: 'node-real' }
    expect(test.captureCanvasWrite(captureRequest)).toEqual({ node: { id: 'node-real' }, groups: [] })
    const executeRequest = {
      binding: committed!,
      input: {},
      target: {},
      preconditions: {},
      receiptProposalId: 'receipt-a',
      approvalId: 'approval-a',
      actionHash: 'action-a',
      onCancel: () => () => undefined,
    }
    await expect(test.executeCanvasWrite(executeRequest)).resolves.toEqual({ applied: true, proposalId: 'receipt-a' })

    test.coordinator.beginHydration()
    expect(() => test.captureCanvasWrite(captureRequest)).toThrow(
      expect.objectContaining({ code: 'surface_port_suspended' }),
    )
    await expect(test.executeCanvasWrite(executeRequest)).rejects.toThrow(
      expect.objectContaining({ code: 'surface_port_suspended' }),
    )
    unregister()
  })

  it('rejects Timeline read/write from an old binding as soon as the project Surface rotates', async () => {
    const test = harness()
    const read = vi.fn(() => ({ operation: 'read_timeline', revision: 'deadbeef' }))
    const write = vi.fn(() => ({ operation: 'undo_timeline_edit', ok: true, undone: true, revision: 'cafebabe' }))
    const unregister = registerProjectCanvasReadSurface(
      test.coordinator,
      () => ({}),
      undefined,
      undefined,
      undefined,
      undefined,
      read,
      write,
    )
    const epoch = test.coordinator.beginHydration()
    await epoch.waitUntilSuspended()
    const committed = await epoch.commitCanvasRead('project-a')
    const target = { kind: 'timeline', clipIds: [] }
    const preconditions = { timeline: { revision: 'deadbeef' } }
    const readRequest = {
      binding: committed!,
      input: { operation: 'read_timeline' as const },
      onCancel: () => () => undefined,
      target,
      preconditions,
    }
    const writeRequest = {
      binding: committed!,
      input: {
        operation: 'undo_timeline_edit' as const,
        changeId: 'timeline:v1:receipt-a',
        expectedRevision: 'deadbeef',
      },
      target,
      preconditions,
      receiptProposalId: 'receipt-a',
      approvalId: 'approval-a',
      actionHash: 'action-a',
      onCancel: () => () => undefined,
    }
    await expect(test.readTimeline(readRequest)).resolves.toEqual({ operation: 'read_timeline', revision: 'deadbeef' })
    await expect(test.writeTimeline(writeRequest)).resolves.toEqual({
      operation: 'undo_timeline_edit', ok: true, undone: true, revision: 'cafebabe',
    })

    test.coordinator.beginHydration()
    await expect(test.readTimeline(readRequest)).rejects.toThrow(
      expect.objectContaining({ code: 'surface_port_suspended' }),
    )
    await expect(test.writeTimeline(writeRequest)).rejects.toThrow(
      expect.objectContaining({ code: 'surface_port_suspended' }),
    )
    expect(read).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledTimes(1)
    unregister()
  })
})

it.each([
  ['registerCanvasReadSource', 'onCanvasRead'],
  ['registerDocumentReadSource', 'onDocumentRead'],
  ['registerDocumentWriteSource', 'onDocumentWrite'],
  ['registerCanvasWriteCaptureSource', 'onCanvasWriteCapture'],
  ['registerCanvasWriteExecuteSource', 'onCanvasWriteExecute'],
  ['registerTimelineReadSource', 'onTimelineRead'],
  ['registerTimelineWriteSource', 'onTimelineWrite'],
  ['registerAssetReadSource', 'onAssetRead'],
  ['registerExportReadSource', 'onExportRead'],
  ['registerExportWriteSource', 'onExportWrite'],
] as const)('%s serializes failures in renderer before invoking the bridge', async (register, subscribe) => {
  const test = harness()
  const epoch = test.coordinator.beginHydration()
  const activeBinding = await epoch.commitCanvasRead('project-a')
  const registerSource = test.coordinator[register] as (source: () => unknown) => () => void
  registerSource(async () => { throw new SurfacePortWireError({ code: 'capability_execution_failed', reason: 'no-disk-space' }) })
  const callback = (test.bridge[subscribe].mock.calls[0] as unknown as [(request: unknown) => SurfacePortHandlerResult])[0]
  expect(await callback({
    binding: activeBinding, onCancel: () => () => undefined,
    operation: 'set_node_prompt', input: {}, target: {}, preconditions: {},
    documentId: 'doc', scope: 'full',
  })).toEqual({ ok: false, error: { code: 'capability_execution_failed', reason: 'no-disk-space' } })
})

it.each([
  ['registerAssetReadSource', 'onAssetRead'],
  ['registerTimelineReadSource', 'onTimelineRead'],
  ['registerDocumentWriteSource', 'onDocumentWrite'],
  ['registerCanvasWriteExecuteSource', 'onCanvasWriteExecute'],
  ['registerTimelineWriteSource', 'onTimelineWrite'],
  ['registerExportWriteSource', 'onExportWrite'],
] as const)('%s：点取消，窗口这边收得到——信号是窗口自己造的，听完就退订', async (register, subscribe) => {
  const test = harness()
  const epoch = test.coordinator.beginHydration()
  const binding = await epoch.commitCanvasRead('project-a')
  let signal!: AbortSignal
  const registerSource = test.coordinator[register] as (source: (request: { signal: AbortSignal }) => unknown) => () => void
  registerSource((request) => {
    signal = request.signal
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new SurfacePortWireError('capability_cancelled')), { once: true })
    })
  })
  const handler = (test.bridge[subscribe].mock.calls[0] as unknown as [(request: unknown) => SurfacePortHandlerResult])[0]
  let cancel!: () => void
  const unsubscribe = vi.fn()
  const result = handler(acrossContextBridge({
    binding, input: {}, target: {}, preconditions: {},
    onCancel: (abort: () => void) => { cancel = abort; return unsubscribe },
  }))
  expect(signal).toBeInstanceOf(AbortSignal)
  expect(() => signal.throwIfAborted()).not.toThrow()
  cancel()
  expect(signal.aborted).toBe(true)
  await expect(result).resolves.toEqual({ ok: false, error: { code: 'capability_cancelled' } })
  expect(unsubscribe).toHaveBeenCalledOnce()
})

it.each(['cancel', 'switch'])('rejects a late preview after %s even if decode resolves', async (action) => {
  const test = harness()
  const binding = await test.coordinator.beginHydration().commitCanvasRead('project-a')
  let finish!: () => void
  let cancel!: () => void
  let signal!: AbortSignal
  test.coordinator.registerTimelineReadSource(request => {
    signal = request.signal
    return new Promise(resolve => { finish = () => resolve({ image: 'stale' }) })
  })
  const handler = (test.bridge.onTimelineRead.mock.calls[0] as unknown as
    [Parameters<CanvasReadSurfaceBridge['onTimelineRead']>[0]])[0]
  const result = handler({
    binding: binding!, input: { operation: 'preview_timeline', frame: 0 }, target: {}, preconditions: {},
    onCancel: abort => { cancel = abort; return () => undefined },
  })
  if (action === 'cancel') cancel()
  else await test.coordinator.beginHydration().commitCanvasRead('project-b')
  expect(signal.aborted).toBe(true)
  finish()
  await expect(result).resolves.toMatchObject({
    ok: false, error: { code: action === 'cancel' ? 'capability_cancelled' : 'surface_port_stale' },
  })
})
