import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionManager } from '@earendil-works/pi-coding-agent'
import { LANE_APPROVAL_NOTE_TYPE, laneToolTextOf, type LaneHandle } from '../shared/agentLane/laneContracts'
import type { CanvasWritePort, DocumentWritePort } from '../capabilityCore/capabilityExecutorRegistry'
import type { DesktopCanvasReadRuntime } from '../capabilityCore/canvasReadMainRuntime'
import type { CanvasWriteRawEvidence } from '../shared/agentCapabilities/canvasWriteEvidence'
import { createMainCapabilityExecutorRegistry } from '../capabilityCore/capabilityExecutorRegistry'
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from '../capabilityCore/canvasReadSurfaceRegistry'
import { createProjectAgentProposalReceiptService } from '../capabilityCore/projectAgentProposalReceiptStore'
import { createDesktopLaneTools } from './laneDesktopTools'
import { executeLaneReceiptCommand } from './laneReceiptCommands'
import { LANE_RECEIPT_AUTHORITY_NOTE } from '../shared/agentLane/laneReceiptAuthority'
import { openLane } from './laneHost.mjs'
import { bindLaneProjectSession } from './laneProjectSession'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { openAndCommit } from '../capabilityCore/canvasReadSurfaceTestSupport'
import { laneSessionDirectory, openLaneSession } from './laneSession.mjs'
import { findLaneReceiptAuthority } from './laneReceiptAuthority.mjs'

async function storedApproval(root: string, callId: string, proposalId: string) {
  const directory = laneSessionDirectory(root, 'main')
  const files = (await fs.readdir(directory)).filter(name => name.endsWith('.jsonl'))
  expect(files).toHaveLength(1)
  const [file] = files
  const rows = (await fs.readFile(path.join(directory, file), 'utf8')).trim().split('\n').map(row => JSON.parse(row))
  const related = rows.filter(row => row.type === 'custom' && row.data?.toolCallId === callId)
  return {
    approval: related.filter(row => row.customType === LANE_APPROVAL_NOTE_TYPE).length,
    authority: related.filter(row => row.customType === LANE_RECEIPT_AUTHORITY_NOTE && row.data.receiptProposalId === proposalId).length,
    assistant: rows.filter(row => row.type === 'message' && row.message.role === 'assistant').length,
    toolResult: rows.filter(row => row.type === 'message' && row.message.role === 'toolResult').length,
  }
}

// Replace only the GUI's global registry with an actual temporary Surface registry.
// Verified invocation factories, capability executor, lane, approvals and G5 service stay real.
const desktopRuntime = vi.hoisted(() => ({ registry: undefined as unknown }))
vi.mock('../capabilityCore/canvasReadSurfaceRuntime', () => ({ canvasReadSurfaceRuntime: desktopRuntime }))
vi.mock('../productionRun/productionRunRuntime', () => ({ getProductionRunService: () => ({}) }))

const binding = { projectId: 'desktop-fixture', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }
const documentTarget = { kind: 'document' as const, documentId: 'document-fixture', anchor: { kind: 'whole-document' as const } }
const documentPreconditions = { document: { revision: 1, contentHash: 'fnv1a-before' } }
const rawEvidence: CanvasWriteRawEvidence = {
  node: { id: 'node-fixture', kind: 'image', title: 'Fixture shot', prompt: 'Original fixture prompt',
    categoryId: 'shots', groupId: null,
    model: { modelKey: 'fixture-model', vendorKey: 'fixture-vendor', archetypeId: null, modeId: null, variantId: null }, currentResult: null },
  groups: [],
}
const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

async function fixture(
  kind: 'document' | 'canvas' | 'delete',
  receiptMode: 'committed' | 'missing' | 'mismatch' | 'import-failed' | 'written-then-revoked' = 'committed',
) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nomi-desktop-lane-receipts-'))
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }))
  await fs.mkdir(path.join(root, '.nomi'))
  const documentFile = path.join(root, 'fixture-document.txt')
  const canvasFile = path.join(root, 'fixture-canvas.json')
  await fs.writeFile(documentFile, 'Original fixture document.')
  const deleteEvidence = { nodes: ['delete-one', 'delete-two'].map(id => ({ ...rawEvidence.node, id, position: { x: 0, y: 0 } })),
    edges: [], groups: [], resolvedReferences: [{ requestedId: 'delete-one', nodeId: 'delete-one' }] }
  // `make_artifact` → `create_canvas_nodes` 是批量写：证据是 batch 形状（nodes/edges/groups），与删除同形。
  const batchEvidence = { nodes: [{ ...rawEvidence.node, position: { x: 0, y: 0 } }], edges: [], groups: [], resolvedReferences: [] }
  await fs.writeFile(canvasFile, JSON.stringify(kind === 'delete' ? deleteEvidence : kind === 'canvas' ? batchEvidence : rawEvidence))
  const receipts = createProjectAgentProposalReceiptService({ projectRoot: root, binding })
  const ownerAuthority = createSurfaceOwnerAuthority()
  const owner = ownerAuthority.capture({ contents: {}, frame: {}, webContentsId: 1, processId: 2, frameRoutingId: 3,
    origin: 'file://', isLive: () => true })
  const registry = createCanvasReadSurfaceRegistry({ ownerAuthority, resolveProjectIdentity: async () => ({ ...binding,
    canonicalRootPath: root, canonicalRootDigest: 'fixture-root-digest' }) })
  const suspended = registry.suspend(owner, { surfaceInstanceId: 'fixture-surface' })
  const committed = await openAndCommit(registry, owner, { projectId: binding.projectId, suspension: suspended })
  const session = registry.openProjectSession(owner, committed.binding)
  desktopRuntime.registry = registry
  const order: string[] = []
  let authorityHiddenDuringWrite = false
  let beforeWriting: Awaited<ReturnType<typeof storedApproval>> | undefined
  const documentPort: DocumentWritePort = { write: async (input) => {
    order.push('document-write')
    expect(receipts.read()).toMatchObject({ lifecycle: 'preparing' })
    expect(input.target).toEqual(documentTarget)
    expect(input.preconditions).toEqual(documentPreconditions)
    const previous = await fs.readFile(documentFile, 'utf8')
    await fs.writeFile(documentFile, input.operation === 'append' ? previous + input.content : input.content)
    if (receiptMode === 'written-then-revoked') registry.revokeProjectSession(session)
    return { applied: true, revision: 2, contentHash: 'fnv1a-after' }
  } }
  const canvasPort: CanvasWritePort = {
    capture: async (input) => {
      order.push('canvas-capture')
      const evidence = JSON.parse(await fs.readFile(canvasFile, 'utf8'))
      if (kind === 'delete') evidence.resolvedReferences = (input.input as { nodeIds: string[] }).nodeIds
        .map(id => ({ requestedId: id, nodeId: id }))
      return evidence
    },
    write: async (input) => {
      order.push('canvas-write')
      if (receiptMode === 'import-failed') throw Object.assign(new Error('/private/provider-token'), {
        code: 'capability_execution_failed', reason: 'no-disk-space',
      })
      const authority = lane.receiptAuthority(input.receiptProposalId)
      expect(authority).toEqual({ receiptProposalId: input.receiptProposalId, approvalId: input.approvalId, actionHash: input.actionHash })
      authorityHiddenDuringWrite = !lane.projection().parts.some((part) => part.kind === 'host-note' && part.noteType === LANE_RECEIPT_AUTHORITY_NOTE)
      expect(authorityHiddenDuringWrite).toBe(true)
      if (kind === 'canvas' && receiptMode === 'committed') {
        beforeWriting = await storedApproval(root, 'fixture-call', input.receiptProposalId)
      }
      const proposal = { proposalId: input.receiptProposalId, hostApprovalId: receiptMode === 'mismatch' ? 'wrong-approval' : input.approvalId,
        hostActionHash: input.actionHash, summary: 'Update fixture prompt', stepLabels: ['Update fixture prompt'],
        compensation: [], watchNodes: [], reconciliationOk: true }
      const writeReceipt = (lifecycle: 'preparing' | 'committed') => executeLaneReceiptCommand(receipts, lane, {
        kind: 'receipt-write', workspaceId: 'fixture-workspace', input: {
          expectedRevision: receipts.read()?.revision ?? 0, proposalId: proposal.proposalId,
          operationId: `canvas-${lifecycle}`, lifecycle, proposal,
        },
      })
      if (receiptMode !== 'missing') { writeReceipt('preparing'); order.push('canvas-preparing') }
      const deletedNodeIds = kind === 'delete' ? (input.input as { nodeIds: string[] }).nodeIds : []
      if (kind === 'delete') expect(input.input).toMatchObject({ operation: 'delete_canvas_nodes', reason: 'Unused fixture shot' })
      const previous = JSON.parse(await fs.readFile(canvasFile, 'utf8')) as typeof deleteEvidence
      const next = kind === 'delete'
        ? { ...previous, nodes: previous.nodes.filter(node => !deletedNodeIds.includes(node.id)) }
        : { ...rawEvidence, node: { ...rawEvidence.node, prompt: (input.input as { prompt: string }).prompt } }
      await fs.writeFile(canvasFile, JSON.stringify(next))
      if (receiptMode !== 'missing') { writeReceipt('committed'); order.push('canvas-committed') }
      if (kind === 'delete') return { applied: true, proposalId: input.receiptProposalId,
        operation: 'delete_canvas_nodes', deletedNodeIds, reconciliation: { ok: true, deviationCount: 0 } }
      // `make_artifact` 的收据形状（create_canvas_nodes）：新建的产物节点 id 映射回去。
      return { applied: true, proposalId: input.receiptProposalId, changeId: `canvas:v1:${input.receiptProposalId}`, operation: 'create_canvas_nodes', affectedNodeIds: ['node-artifact'],
        affectedEdgeIds: [], clientIdToNodeId: { 'artifact-1': 'node-artifact' }, connectedCount: 0, skippedEdges: [],
        reconciliation: { ok: true, deviationCount: 0 } }
    },
  }
  const timelineWrites: unknown[] = []
  let captures = 0
  const capture = () => { captures += 1; return registry.captureProjectSessionPort(session) }
  const executor = createMainCapabilityExecutorRegistry({ resolveCanvasReadPort: async () => ({ read: async () => ({}) }),
    resolveDocumentWritePort: async () => documentPort, resolveCanvasWritePort: async () => { capture(); return canvasPort },
    resolveTimelineReadPort: async () => ({ read: async () => ({ operation: 'read_timeline', revision: 'timeline-now', aspectRatio: '16:9', fps: 30, scale: 1,
      playheadFrame: 0, durationFrames: 0, valid: true, pictures: [], sounds: [], textClips: [], transitions: [] }) }),
    resolveTimelineWritePort: async () => ({ write: async ({ input }) => { timelineWrites.push(input); throw new Error('recorded') } }) })
  const surface = { executor, surfaceCapture: {},
    surfacePortRuntime: { createCanvasWritePort: () => { capture(); return canvasPort } } } as unknown as DesktopCanvasReadRuntime
  const policy = { mode: 'request' as const }
  const assembly = createDesktopLaneTools({ session, binding, surface, receipts,
    context: () => ({ approvalPolicy: policy, documentId: 'document-fixture',
      target: documentTarget, preconditions: documentPreconditions }),
    // 同一份快照的另一半：付费那一侧问的是「这笔钱要不要停下来问」。
    approvalPolicy: () => policy,
    generationFactory: () => undefined, modelDefaults: undefined,
    spendCard: { whenCardCloses: () => ({ closed: Promise.resolve(), settled: Promise.resolve(), dispose: () => undefined }) } })
  cleanups.push(async () => assembly.dispose())
  const toolName = kind === 'document' ? 'write_script' : kind === 'delete' ? 'delete_from_canvas' : 'make_artifact'
  const args = kind === 'document' ? { content: ' Appended fixture.', where: 'end' }
    : kind === 'delete' ? { nodeIds: ['delete-one'], reason: 'Unused fixture shot' }
    : { fileType: 'text', title: 'Fixture artifact', content: 'Updated fixture content' }
  const http = await createHttpFixture([{ type: 'tool', calls: [{ id: 'fixture-call', name: toolName, arguments: args }] },
    ...(kind === 'delete' && receiptMode === 'committed' ? [{ type: 'tool' as const,
      calls: [{ id: 'second-delete', name: toolName, arguments: { nodeIds: ['delete-two'], reason: 'Unused fixture shot' } }] }] : []),
    { type: 'text', text: 'Fixture complete.' }])
  cleanups.push(http.close)
  const lane: LaneHandle = await openLane({ fetch: globalThis.fetch, projectDir: root, model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture',
    baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' }, systemPrompt: 'Receipt fixture.',
    tools: assembly.tools, toolLifecycle: assembly.toolLifecycle,
    approval: { hasUserInterface: true, spendPolicy: () => policy,
      // 「每步问」档已删：可撤销的写入在两档下都不弹卡。这些用例要量的是收据 / 批准机器本身，
      // 所以用宿主「这一次必须当次确认」的事实（`forceConfirmation`，逃逸命令走的同一条）把它拦进批准路径；删除本来就问。
      ...(kind === 'delete' ? {} : { resolveSubject: (request: { toolName: string }) => ({ forceConfirmation: true as const, subject: { toolName: request.toolName, capabilityId: request.toolName, effect: 'reversible_write' as const, effectClass: 'reversible_local' as const, requiresPlanReview: false, destructiveHint: false } }) }) } })
  cleanups.push(() => lane.close())
  let closed!: () => void
  const closedPromise = new Promise<void>(resolve => { closed = resolve })
  const onClosed = vi.fn(() => { assembly.dispose(); closed() })
  const owned = bindLaneProjectSession(lane, registry, session, onClosed)
  const pending = (run: Promise<unknown>) => Promise.race([
    lane.projection().pending ? Promise.resolve() : new Promise<void>((resolve) => {
      const stop = lane.subscribe((projection) => { if (projection.pending) { stop(); resolve() } })
    }),
    run.then(() => { throw new Error(`Fixture finished before approval: ${JSON.stringify(lane.projection().parts)}`) }),
  ])
  return { lane: owned, revoke: () => registry.revokeProjectSession(session), closedPromise, onClosed, receipts, order, pending, root, assembly, toolName, args, documentFile, canvasFile,
    timelineWrites, captures: () => captures, authorityHiddenDuringWrite: () => authorityHiddenDuringWrite, beforeWriting: () => beforeWriting }
}

describe('desktop lane verified writes and durable receipts', () => {
  it('retains preparing evidence when a real document write commits before session revocation', async () => {
    const f = await fixture('document', 'written-then-revoked')
    const run = f.lane.execute({ kind: 'prompt', text: 'Append the fixture.' })
    await f.pending(run)
    await f.lane.execute({ kind: 'approval', toolCallId: 'fixture-call', action: 'allow-once' })
    await run
    await f.closedPromise
    expect(await fs.readFile(f.documentFile, 'utf8')).toBe('Original fixture document. Appended fixture.')
    expect(f.receipts.read()).toMatchObject({ lifecycle: 'preparing', revision: 1 })
  })

  it('session revocation cancels a real pending lane approval and closes model execution without writing', async () => {
    const f = await fixture('canvas')
    const run = f.lane.execute({ kind: 'prompt', text: 'Create the fixture artifact.' })
    await f.pending(run)
    expect(f.lane.projection().pending?.toolCallId).toBe('fixture-call')
    f.revoke()
    await f.closedPromise
    expect(f.onClosed).toHaveBeenCalledOnce()
    await run
    expect(f.lane.projection().pending).toBeUndefined()
    expect(f.order).toEqual(['canvas-capture'])
    expect(f.receipts.read()).toBeNull()
  })

  it('deletion requires a fresh once-only approval, retains reason and count, and commits the actual G5 deletion', async () => {
    const f = await fixture('delete')
    const run = f.lane.execute({ kind: 'prompt', text: 'Remove the unused fixture shots.' })
    await f.pending(run)
    expect(f.lane.projection().pending).toMatchObject({ effectClass: 'irreversible', grantable: false,
      args: { nodeIds: ['delete-one'], reason: 'Unused fixture shot' }, pendingCount: 1 })
    expect(f.receipts.read()).toBeNull()
    expect(JSON.parse(await fs.readFile(f.canvasFile, 'utf8')).nodes).toHaveLength(2)
    await expect(f.lane.execute({ kind: 'approval', toolCallId: 'fixture-call', action: 'allow-session' })).rejects.toThrow()
    expect(f.lane.projection().pending?.toolCallId).toBe('fixture-call')
    await f.lane.execute({ kind: 'approval', toolCallId: 'fixture-call', action: 'allow-once' })
    await f.pending(run)
    expect(f.lane.projection().pending).toMatchObject({ toolCallId: 'second-delete', effectClass: 'irreversible', grantable: false })
    expect(JSON.parse(await fs.readFile(f.canvasFile, 'utf8')).nodes.map((node: { id: string }) => node.id)).toEqual(['delete-two'])
    const receipt = f.receipts.read()
    expect(receipt).toMatchObject({ lifecycle: 'committed', revision: 2 })
    expect(createProjectAgentProposalReceiptService({ projectRoot: f.root, binding }).read()).toEqual(receipt)
    await f.lane.execute({ kind: 'approval', toolCallId: 'second-delete', action: 'deny' })
    await run
    expect(f.order.filter(item => item === 'canvas-write')).toHaveLength(1)
    expect(f.authorityHiddenDuringWrite()).toBe(true)
    expect(f.lane.projection().parts.find(part => part.kind === 'tool')).toMatchObject({ toolCall: { status: 'completed' } })
    const tool = f.assembly.tools.find(candidate => candidate.name === f.toolName)!
    expect(await tool.execute(f.args, { toolCallId: 'fixture-call', signal: new AbortController().signal })).toMatchObject({ ok: false })
  })

  it('cannot report deletion success without the actual matching committed G5 receipt', async () => {
    const f = await fixture('delete', 'missing')
    const run = f.lane.execute({ kind: 'prompt', text: 'Remove the unused fixture shot.' })
    await f.pending(run)
    await f.lane.execute({ kind: 'approval', toolCallId: 'fixture-call', action: 'allow-once' })
    await run
    expect(f.receipts.read()).toBeNull()
    const failedPart = f.lane.projection().parts.find(part => part.kind === 'tool')
    expect(failedPart?.kind === 'tool' ? failedPart.toolCall.status : '').toBe('failed')
    expect(failedPart?.kind === 'tool' ? laneToolTextOf(failedPart.toolCall) : '').toContain('capability_receipt_unresolved')
  })

  it('prepares and approves one document write, commits its real G5 receipt and preserves both on reopen', async () => {
    const f = await fixture('document')
    const run = f.lane.execute({ kind: 'prompt', text: 'Append the fixture.' })
    await f.pending(run)
    expect(f.receipts.read()).toBeNull()
    expect(await fs.readFile(f.documentFile, 'utf8')).toBe('Original fixture document.')
    await f.lane.execute({ kind: 'approval', toolCallId: 'fixture-call', action: 'allow-once' })
    await run
    expect(f.order).toEqual(['document-write'])
    expect(await fs.readFile(f.documentFile, 'utf8')).toBe('Original fixture document. Appended fixture.')
    const receipt = f.receipts.read()
    expect(receipt).toMatchObject({ lifecycle: 'committed', revision: 2, proposal: {
      hostApprovalId: expect.stringMatching(/^approval-/), hostActionHash: expect.any(String) } })
    expect(createProjectAgentProposalReceiptService({ projectRoot: f.root, binding }).read()).toEqual(receipt)
    expect(f.lane.projection().parts.find((part) => part.kind === 'tool')).toMatchObject({ toolCall: { status: 'completed' } })
    const tool = f.assembly.tools.find((candidate) => candidate.name === f.toolName)!
    expect(await tool.execute(f.args, { toolCallId: 'fixture-call', signal: new AbortController().signal })).toMatchObject({ ok: false })
    expect(await fs.readFile(f.documentFile, 'utf8')).toBe('Original fixture document. Appended fixture.')
  })

  it('persists authority before the canvas write, commits through the renderer and finds one match on reopen', async () => {
    const f = await fixture('canvas')
    const run = f.lane.execute({ kind: 'prompt', text: 'Update the fixture prompt.' })
    await f.pending(run)
    expect(f.order).toEqual(['canvas-capture'])
    await f.lane.execute({ kind: 'approval', toolCallId: 'fixture-call', action: 'allow-once' })
    await run
    expect(f.authorityHiddenDuringWrite()).toBe(true)
    expect(f.order).toEqual(['canvas-capture', 'canvas-write', 'canvas-preparing', 'canvas-committed'])
    expect(f.beforeWriting()).toMatchObject({ approval: 1, authority: 1, assistant: 1, toolResult: 0 })
    expect(JSON.parse(await fs.readFile(f.canvasFile, 'utf8')).node.id).toBe('node-fixture')
    expect(f.receipts.read()).toMatchObject({ lifecycle: 'committed', revision: 2 })
    expect(f.lane.projection().parts.find((part) => part.kind === 'tool')).toMatchObject({ toolCall: { status: 'completed' } })
    const proposal = f.receipts.read()!.proposal
    const expected = { receiptProposalId: proposal.proposalId, approvalId: proposal.hostApprovalId, actionHash: proposal.hostActionHash }
    const tool = f.assembly.tools.find(item => item.name === f.toolName)!
    expect(await tool.execute(f.args, { toolCallId: 'fixture-call', signal: new AbortController().signal })).toMatchObject({ ok: false })
    expect(f.order.filter(item => item === 'canvas-write')).toHaveLength(1)
    await f.lane.close()
    const reopened = await openLaneSession({ projectDir: f.root, sessionId: f.lane.sessionId, readOnly: true })
    try {
      const transcript = reopened.session.activeTranscript()
      expect(findLaneReceiptAuthority({ transcript, queues: [] }, proposal.proposalId)).toEqual(expected)
      expect(await storedApproval(f.root, 'fixture-call', proposal.proposalId)).toMatchObject({ approval: 1, authority: 1, toolResult: 1 })
    } finally { await reopened.release() }
  })

  it('receipt persistence failure blocks the canvas write, even with a user grant', async () => {
    const f = await fixture('canvas')
    const run = f.lane.execute({ kind: 'prompt', text: 'Update the fixture prompt.' })
    await f.pending(run)
    const append = SessionManager.prototype.appendCustomEntry
    const failed = vi.spyOn(SessionManager.prototype, 'appendCustomEntry').mockImplementation(function (this: SessionManager, type, data) {
      if (this.getSessionId() === f.lane.sessionId && type === LANE_RECEIPT_AUTHORITY_NOTE) throw new Error('fixture write refused')
      return append.call(this, type, data)
    })
    try {
      await f.lane.execute({ kind: 'approval', toolCallId: 'fixture-call', action: 'allow-once' })
      await run
      expect(failed).toHaveBeenCalledWith(LANE_RECEIPT_AUTHORITY_NOTE, expect.objectContaining({ toolCallId: 'fixture-call' }))
    } finally { failed.mockRestore() }
    expect(f.order).toEqual(['canvas-capture'])
    expect(f.receipts.read()).toBeNull()
    expect(f.lane.projection().parts.find(part => part.kind === 'tool')).toMatchObject({ toolCall: { status: 'failed' } })
  })

  it('receipt persistence finishing after cancellation cannot arm a document write', async () => {
    const f = await fixture('document')
    const abort = new AbortController()
    const call = { toolCallId: 'late', toolName: f.toolName, args: f.args }
    const { toolLifecycle, tools } = f.assembly
    await toolLifecycle.prepare(call, abort.signal)
    let finish!: () => void
    const pending = new Promise<void>(resolve => { finish = resolve })
    const host = {
      signal: abort.signal, canAskUser: false, wordsId: () => 'said-1', userWrote: () => false,
      waitForUser: () => { throw new Error('unexpected wait') }, onProgress: () => {},
    }
    const approval = toolLifecycle.approved(call, () => pending, host)
    const duplicate = vi.fn(async () => undefined)
    await expect(toolLifecycle.approved(call, duplicate, host)).rejects.toThrow('capability_authority_invalid')
    expect(duplicate).not.toHaveBeenCalled()
    const tool = tools.find(item => item.name === call.toolName)!
    const execute = () => tool.execute(call.args, { toolCallId: call.toolCallId, signal: new AbortController().signal })
    expect(await execute()).toMatchObject({ ok: false })
    abort.abort()
    toolLifecycle.settled(call)
    finish()
    await expect(approval).rejects.toThrow()
    expect(await execute()).toMatchObject({ ok: false })
    expect(f.order).toEqual([])
    expect(f.receipts.read()).toBeNull()
  })

  it('画布上刚改完就说「撤掉」：不用点名，撤的是画布那一笔，版本用现在的', async () => {
    const f = await fixture('canvas')
    const run = f.lane.execute({ kind: 'prompt', text: 'Update the fixture prompt.' })
    await f.pending(run)
    await f.lane.execute({ kind: 'approval', toolCallId: 'fixture-call', action: 'allow-once' })
    await run
    const { signal } = new AbortController()
    const call = { toolCallId: 'undo-call', toolName: 'undo', args: {} }
    await f.assembly.toolLifecycle.prepare(call, signal)
    await f.assembly.toolLifecycle.approved(call, async () => undefined, { turnId: 'turn-undo' } as Parameters<typeof f.assembly.toolLifecycle.approved>[2])
    await f.assembly.tools.find(({ name }) => name === 'undo')!.execute(call.args, { toolCallId: call.toolCallId, signal })
    expect(f.timelineWrites).toEqual([{ operation: 'undo_timeline_edit', changeId: `canvas:v1:${f.receipts.read()?.proposal?.proposalId}`, expectedRevision: 'timeline-now' }])
  })

  it('recaptures the canvas write port at prepare and again at execute, instead of keeping either freeze', async () => {
    const f = await fixture('canvas')
    expect(f.captures()).toBe(0)
    const run = f.lane.execute({ kind: 'prompt', text: 'Update the fixture prompt.' })
    await f.pending(run)
    const afterPrepare = f.captures()
    expect(afterPrepare).toBeGreaterThan(0)
    await f.lane.execute({ kind: 'approval', toolCallId: 'fixture-call', action: 'allow-once' })
    await run
    expect(f.captures(), 'execute must ask for the current surface, not reuse the prepare souvenir').toBeGreaterThan(afterPrepare)
    expect(f.lane.projection().parts.find((part) => part.kind === 'tool')).toMatchObject({ toolCall: { status: 'completed' } })
  })

  it('refuses to report canvas success if the renderer omits its committed G5 receipt', async () => {
    const f = await fixture('canvas', 'missing')
    const run = f.lane.execute({ kind: 'prompt', text: 'Update the fixture prompt.' })
    await f.pending(run)
    await f.lane.execute({ kind: 'approval', toolCallId: 'fixture-call', action: 'allow-once' })
    await run
    expect(f.receipts.read()).toBeNull()
    const failedPart = f.lane.projection().parts.find((part) => part.kind === 'tool')
    expect(failedPart?.kind === 'tool' ? failedPart.toolCall.status : '').toBe('failed')
    expect(failedPart?.kind === 'tool' ? laneToolTextOf(failedPart.toolCall) : '').toContain('capability_receipt_unresolved')
  })

  it('rejects a mismatched renderer approval before either the receipt or canvas changes', async () => {
    const f = await fixture('canvas', 'mismatch')
    const run = f.lane.execute({ kind: 'prompt', text: 'Update the fixture prompt.' })
    await f.pending(run)
    await f.lane.execute({ kind: 'approval', toolCallId: 'fixture-call', action: 'allow-once' })
    await run
    expect(f.receipts.read()).toBeNull()
    expect(JSON.parse(await fs.readFile(f.canvasFile, 'utf8')).nodes[0].prompt).toBe('Original fixture prompt')
    expect(f.lane.projection().parts.find((part) => part.kind === 'tool')).toMatchObject({ toolCall: { status: 'failed' } })
  })

  it('cannot execute a prepared document write without approval', async () => {
    const f = await fixture('document')
    const signal = new AbortController().signal
    const call = { toolCallId: 'unapproved-call', toolName: f.toolName, args: f.args }
    await f.assembly.toolLifecycle.prepare(call, signal)
    const tool = f.assembly.tools.find((candidate) => candidate.name === call.toolName)!
    expect(await tool.execute(call.args, { toolCallId: call.toolCallId, signal })).toMatchObject({ ok: false })
    expect(f.receipts.read()).toBeNull()
    expect(await fs.readFile(f.documentFile, 'utf8')).toBe('Original fixture document.')
    expect(f.order).toEqual([])
  })
})

it('tells the Agent the import failure and recovery action instead of requesting a fresh surface', async () => {
  const f = await fixture('canvas', 'import-failed')
  const run = f.lane.execute({ kind: 'prompt', text: 'Create the fixture artifact.' })
  await f.pending(run)
  await f.lane.execute({ kind: 'approval', toolCallId: 'fixture-call', action: 'allow-once' })
  await run
  const result = f.lane.projection().parts.find(part => part.kind === 'tool')
  expect(result?.kind === 'tool' ? result.toolCall.status : '').toBe('failed')
  const resultText = result?.kind === 'tool' ? laneToolTextOf(result.toolCall) : ''
  expect(resultText).toContain('insufficient free space')
  expect(resultText).toContain('Free space on the project disk')
  expect(JSON.stringify(result)).not.toContain('/private/provider-token')
  expect(JSON.stringify(result)).not.toContain('Read the current surface again')
})
