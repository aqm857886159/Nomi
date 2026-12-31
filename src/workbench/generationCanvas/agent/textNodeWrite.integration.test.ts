import { createHttpFixture } from '../../../../tests/agent-runtime/httpFixture.mjs'
import { seedTimeline } from '../../../../tests/setup/timelineLane'
import { executeTimelineReadTarget } from '../../timeline/agent/timelineCapabilityTarget'
import { openLane } from '../../../../electron/agentLane/laneHost.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { createDesktopLaneTools } from '../../../../electron/agentLane/laneDesktopTools'
import { createMainCapabilityExecutorRegistry, type CanvasWritePort } from '../../../../electron/capabilityCore/capabilityExecutorRegistry'
import type { DesktopCanvasReadRuntime } from '../../../../electron/capabilityCore/canvasReadMainRuntime'
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from '../../../../electron/capabilityCore/canvasReadSurfaceRegistry'
import { createProjectAgentProposalReceiptService } from '../../../../electron/capabilityCore/projectAgentProposalReceiptStore'
import { openAndCommit } from '../../../../electron/capabilityCore/canvasReadSurfaceTestSupport'
import { LaneDomainFailure, renderLaneToolFailure } from '../../../../electron/shared/agentLane/laneToolContract'
import { readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload } from '../../project/workbenchProjectSession'
import { normalizePayload } from '../../project/projectNormalize'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { projectCanvasRead } from '../../../../electron/shared/agentCapabilities/canvasRead'
import { formatCanvasForAgent } from '../../../../electron/shared/agentCapabilities/canvasReadCompact'
import { buildCanvasWriteAdmissionForOperation } from '../../../../electron/shared/agentCapabilities/canvasWriteEvidence'
import type { CanvasWriteInput } from '../../../../electron/shared/agentCapabilities/canvasWrite'
import { docToPlainText, textNodeBody, tiptapDocFromPlainText } from '../../../../electron/shared/canvas/textNodeBody'
import { abandonPendingCanvasWrite } from '../events/canvasWriteBoundary'
import { clearHistory } from '../events/canvasPatchHistory'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { TiptapDocJson } from '../model/generationCanvasTypes'
import { projectConnectedTextInputs, withConnectedTextPrompts } from '../runner/connectedTextPrompt'
import { readGenerationCanvasSnapshot } from './generationCanvasTools'
import { resetClientIdRegistry } from './clientIdRegistry'
import * as coordinator from './proposalUndo'

const receiptHarness = vi.hoisted(() => ({
  metadata: [] as Array<{ summary?: string; stepLabels?: string[] }>,
  commits: [] as Array<{ compensation: Array<Record<string, unknown>> }>,
}))

vi.mock('./proposalUndo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./proposalUndo')>()
  return {
    ...actual,
    createProposalReceiptCoordinator(metadata: { summary?: string; stepLabels?: string[] }) {
      receiptHarness.metadata.push(metadata)
      return {
        async prepare() { return true },
        async commit(input: { compensation: Array<Record<string, unknown>> }) {
          receiptHarness.commits.push(input)
          return true
        },
        async abort() {},
        async disposition() { return 'committed' as const },
      }
    },
  }
})

import { applyCompensationOps } from './proposalUndo'
import { captureCanvasWriteRawEvidence, executeCanvasWriteTarget, type CanvasWriteTargetExecution } from './canvasWriteTarget'

function buildRequest(input: CanvasWriteInput): CanvasWriteTargetExecution {
  const nodeId = input.operation === 'set_node_text' ? input.nodeId : ''
  const evidence = captureCanvasWriteRawEvidence(readGenerationCanvasSnapshot(), nodeId)
  return {
    input,
    ...buildCanvasWriteAdmissionForOperation(evidence, input),
    receiptProposalId: 'receipt-text',
    approvalId: 'approval-text',
    actionHash: 'a'.repeat(64),
    signal: new AbortController().signal,
    assertCurrent: vi.fn(),
  }
}

const store = () => useGenerationCanvasStore.getState()
const bodyOf = (id: string) => textNodeBody(store().nodes.find((node) => node.id === id)!)

function addTextNode(text: string, title = '风格说明') {
  const node = store().addNode({ kind: 'text', title, prompt: '' })
  store().writeNodeBody(node.id, tiptapDocFromPlainText(text) as TiptapDocJson)
  return node
}

beforeEach(() => {
  abandonPendingCanvasWrite()
  store().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
  clearHistory()
  resetClientIdRegistry()
  receiptHarness.metadata.length = 0
  receiptHarness.commits.length = 0
})
afterEach(() => abandonPendingCanvasWrite())

describe('Agent 写文本节点正文（真实宿主执行路径）', () => {
  it('replace：正文落到节点上，回执带正文步骤名，对账通过', async () => {
    const node = addTextNode('旧的风格说明')
    const result = await executeCanvasWriteTarget(
      buildRequest({ operation: 'set_node_text', nodeId: node.id, text: '暖色胶片颗粒\n柔和逆光' }),
      readGenerationCanvasSnapshot,
    )
    expect(result).toMatchObject({ applied: true, operation: 'set_node_text', affectedNodeIds: [node.id], reconciliation: { ok: true } })
    expect(bodyOf(node.id)).toBe('暖色胶片颗粒\n柔和逆光')
    expect(receiptHarness.metadata[0]?.stepLabels?.join('|')).toContain('风格说明')
  })

  it('append：新段落接在原正文后面', async () => {
    const node = addTextNode('第一段')
    await executeCanvasWriteTarget(
      buildRequest({ operation: 'set_node_text', nodeId: node.id, text: '第二段', mode: 'append' }),
      readGenerationCanvasSnapshot,
    )
    expect(bodyOf(node.id)).toBe('第一段\n第二段')
  })

  it('整笔撤销（回执补偿）把正文放回写之前的样子', async () => {
    const node = addTextNode('原样')
    const before = JSON.parse(JSON.stringify(store().nodes.find((n) => n.id === node.id)!.contentJson))
    await executeCanvasWriteTarget(
      buildRequest({ operation: 'set_node_text', nodeId: node.id, text: 'Agent 改的' }),
      readGenerationCanvasSnapshot,
    )
    expect(bodyOf(node.id)).toBe('Agent 改的')
    const compensation = receiptHarness.commits[0]!.compensation
    expect(compensation).toEqual([expect.objectContaining({ kind: 'restore-text', nodeId: node.id })])
    applyCompensationOps(compensation as never)
    expect(store().nodes.find((n) => n.id === node.id)!.contentJson).toEqual(before)
  })

  it('用户 Ctrl+Z（画布撤销栈）也能把正文撤回', async () => {
    const node = addTextNode('撤销前')
    await executeCanvasWriteTarget(
      buildRequest({ operation: 'set_node_text', nodeId: node.id, text: '写入后' }),
      readGenerationCanvasSnapshot,
    )
    expect(bodyOf(node.id)).toBe('写入后')
    store().undo()
    expect(bodyOf(node.id)).toBe('撤销前')
  })

  it('批准之后用户又改了正文：这次写是过期的，不覆盖用户的字', async () => {
    const node = addTextNode('初稿')
    const request = buildRequest({ operation: 'set_node_text', nodeId: node.id, text: 'Agent 的版本' })
    store().writeNodeBody(node.id, tiptapDocFromPlainText('用户抢先改了') as TiptapDocJson, { persist: false })
    await expect(executeCanvasWriteTarget(request, readGenerationCanvasSnapshot)).rejects.toMatchObject({ code: 'capability_target_stale' })
    expect(bodyOf(node.id)).toBe('用户抢先改了')
    expect(receiptHarness.commits).toEqual([])
  })

  it('不是文本节点：拒绝，节点不被写出正文', async () => {
    const image = store().addNode({ kind: 'image', title: '图', prompt: 'p' })
    await expect(executeCanvasWriteTarget(
      buildRequest({ operation: 'set_node_text', nodeId: image.id, text: 'x' }), readGenerationCanvasSnapshot,
    )).rejects.toBeTruthy()
    expect(store().nodes.find((n) => n.id === image.id)!.contentJson).toBeUndefined()
  })

  it('说的 = 摆的：Agent 读到的正文、下游拼进去的文字、刚写入的文字是同一份', async () => {
    const text = addTextNode('旧')
    const image = store().addNode({ kind: 'image', title: '成片', prompt: '基础提示词' })
    store().connectNodes(text.id, image.id)
    await executeCanvasWriteTarget(
      buildRequest({ operation: 'set_node_text', nodeId: text.id, text: '冷蓝色夜景' }),
      readGenerationCanvasSnapshot,
    )
    const snapshot = readGenerationCanvasSnapshot()
    const read = projectCanvasRead(snapshot).nodes.find((n) => n.id === text.id)
    const target = snapshot.nodes.find((n) => n.id === image.id)!
    const context = { nodes: snapshot.nodes, edges: snapshot.edges }
    const inputs = projectConnectedTextInputs(target, context)
    expect(read?.text).toBe('冷蓝色夜景')
    expect(inputs.map((input) => input.text)).toEqual([read?.text])
    expect(withConnectedTextPrompts(target, context).prompt).toBe('基础提示词\n\n冷蓝色夜景')
    expect(formatCanvasForAgent(projectCanvasRead(snapshot))).toContain('冷蓝色夜景')
  })
})

const desktopRuntime = vi.hoisted(() => ({ registry: undefined as unknown }))
vi.mock('../../../../electron/capabilityCore/canvasReadSurfaceRuntime', () => ({ canvasReadSurfaceRuntime: desktopRuntime }))
vi.mock('../../../../electron/productionRun/productionRunRuntime', () => ({ getProductionRunService: () => ({}) }))

const cleanupCanvasLanes: (() => void | Promise<void>)[] = []
afterEach(async () => { for (const close of cleanupCanvasLanes.splice(0).reverse()) await close() })

async function openTextLane(selected: string[] = []) {
  const binding = { projectId: 'canvas-fixture', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nomi-hand-edit-'))
  cleanupCanvasLanes.push(async () => {
    if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir()) || !path.basename(root).startsWith('nomi-hand-edit-')) throw new Error('test root')
    await fs.rm(root, { recursive: true, force: true })
  })
  await fs.mkdir(path.join(root, '.nomi'))
  const receipts = createProjectAgentProposalReceiptService({ projectRoot: root, binding })
  const ownerAuthority = createSurfaceOwnerAuthority()
  const owner = ownerAuthority.capture({ contents: {}, frame: {}, webContentsId: 1, processId: 2, frameRoutingId: 3,
    origin: 'file://', isLive: () => true })
  const registry = createCanvasReadSurfaceRegistry({ ownerAuthority, resolveProjectIdentity: async () => ({ ...binding,
    canonicalRootPath: root, canonicalRootDigest: 'fixture-root-digest' }) })
  const suspension = registry.suspend(owner, { surfaceInstanceId: 'fixture-surface' })
  const committed = await openAndCommit(registry, owner, { projectId: binding.projectId, suspension })
  const session = registry.openProjectSession(owner, committed.binding)
  desktopRuntime.registry = registry
  const port: CanvasWritePort = {
    capture: async ({ nodeId }) => captureCanvasWriteRawEvidence(readGenerationCanvasSnapshot(), nodeId!),
    write: async (input) => {
      const output = await executeCanvasWriteTarget({ ...input, assertCurrent: () => undefined }, readGenerationCanvasSnapshot)
      // Mirror the existing host receipt contract only after the renderer has actually committed.
      const proposal = { proposalId: input.receiptProposalId, hostApprovalId: input.approvalId, hostActionHash: input.actionHash,
        summary: 'Update node text', stepLabels: ['Text'], compensation: [], watchNodes: [], reconciliationOk: true }
      for (const lifecycle of ['preparing', 'committed'] as const) receipts.write({
        expectedRevision: receipts.read()?.revision ?? 0, proposalId: input.receiptProposalId,
        operationId: lifecycle + '-' + input.receiptProposalId, lifecycle, proposal,
      })
      return output
    },
  }
  const executor = createMainCapabilityExecutorRegistry({
    resolveCanvasReadPort: async () => ({ read: async () => projectCanvasRead(readGenerationCanvasSnapshot()) }),
    resolveTimelineReadPort: async () => ({ read: async ({ input }) =>
      executeTimelineReadTarget(input as Parameters<typeof executeTimelineReadTarget>[0]) }),
    resolveCanvasWritePort: async () => port,
  })
  const surface = { executor, surfacePortRuntime: { createCanvasWritePort: () => port } } as unknown as DesktopCanvasReadRuntime
  const lane = createDesktopLaneTools({ binding, session, surface, receipts,
    context: () => ({ approvalPolicy: { mode: 'direct' }, target: { kind: 'canvas', nodeIds: selected } }), approvalPolicy: () => ({ mode: 'direct' }),
    modelDefaults: undefined, generationFactory: () => undefined,
    spendCard: { whenCardCloses: () => { throw new Error('no spend path in text edits') } },
  })
  cleanupCanvasLanes.push(() => lane.dispose())
  let seq = 0
  let turn = 1
  async function call(toolName: string, args: Record<string, unknown>, afterApproval?: () => void) {
    const wire = { toolName, args, toolCallId: 'canvas-case-' + ++seq }
    const signal = new AbortController().signal
    try {
      await lane.toolLifecycle.prepare(wire, signal)
      await lane.toolLifecycle.approved(wire, async () => undefined, { turnId: 'canvas-turn-' + turn } as Parameters<typeof lane.toolLifecycle.approved>[2])
      afterApproval?.()
      const result = await lane.tools.find(tool => tool.name === toolName)!.execute(args, { signal, toolCallId: wire.toolCallId })
      return { ok: result.ok, text: result.ok ? result.text : renderLaneToolFailure(result.failure),
        staleReason: result.ok ? undefined : result.failure.staleReason }
    } catch (error) {
      if (!(error instanceof LaneDomainFailure)) throw error
      return { ok: false, text: renderLaneToolFailure(error.failure), staleReason: error.failure.staleReason }
    } finally { lane.toolLifecycle.settled(wire) }
  }
  return {
    projectDir: root, tools: lane.tools, toolLifecycle: lane.toolLifecycle,
    nextTurn() { turn++ },
    look() { return call('look_at_canvas', {}) },
    append(nodeId: string, text: string, afterApproval?: () => void) { return call('write_node_text', { nodeId, text, mode: 'append' }, afterApproval) },
    replace(nodeId: string, text: string, afterApproval?: () => void) { return call('write_node_text', { nodeId, text }, afterApproval) },
  }
}

describe('Text visible to the model versus the canonical canvas', () => {
  const first = '阿桥推开木门'
  const hand = '阿桥用缠着纱布的左手推开木门'
  const long = '木'.repeat(800 - hand.length) + hand
  function edit(id: string) {
    store().writeNodeBody(id, tiptapDocFromPlainText(hand) as TiptapDocJson, { persist: false })
    expect(bodyOf(id)).toBe(hand)
  }
  async function requireCurrent(lane: Awaited<ReturnType<typeof openTextLane>>, id: string, text: string, afterApproval?: () => void, unseen = false, reason?: 'creator_hand_edit') {
    const result = await lane.replace(id, '夜里，' + first, afterApproval)
    expect(bodyOf(id)).toBe(text)
    expect(receiptHarness.commits).toHaveLength(0)
    // 只是没看过 → 普通结果；他改过 → 拦。两种都不写。
    expect(result.ok, result.text).toBe(unseen)
    expect(result.staleReason).toBe(reason)
    expect(result.text).toContain(text)
    const shown = result.text.slice(result.text.indexOf(text), result.text.indexOf(text) + text.length)
    const retry = await lane.replace(id, '夜里，' + shown)
    expect(retry, retry.text).toMatchObject({ ok: true })
    expect(bodyOf(id)).toBe('夜里，' + text)
    expect(receiptHarness.commits).toHaveLength(1)
  }
  it('C01 protects hand edits made between a real canvas read and a new write', async () => {
    const id = addTextNode(first).id
    const lane = await openTextLane()
    const read = await lane.look()
    expect(read.text).toContain(first)
    edit(id)
    lane.nextTurn()
    await requireCurrent(lane, id, hand, undefined, false, 'creator_hand_edit')
  })
  it('C02 an unselected 800-character body on an 84-node canvas needs its hidden tail first', async () => {
    const id = addTextNode(long).id
    for (let n = 0; n < 83; n++) store().addNode({ kind: 'text', title: '空白' + n, prompt: '' })
    store().selectNodes([])
    expect(store().nodes).toHaveLength(84)
    const lane = await openTextLane()
    const read = await lane.look()
    expect(read.text).toContain(id)
    expect(read.text).toContain('木'.repeat(20))
    expect(read.text).not.toContain(hand)
    await requireCurrent(lane, id, long)
  })
  it('C03 selected, fully returned 800-character body accepts three sequential edits on the first try', async () => {
    const id = addTextNode(long).id
    store().selectNodes([id])
    const lane = await openTextLane([id])
    const read = await lane.look()
    expect(read.text).toContain(long)
    for (const text of ['夜里，', '傍晚，', '上午，']) {
      const write = await lane.replace(id, text + long)
      expect(write, write.text).toMatchObject({ ok: true })
      expect(bodyOf(id)).toBe(text + long)
    }
    expect(receiptHarness.commits).toHaveLength(3)
  })
  it('C04 edits after preparation stay safe and the new text is actually returned', async () => {
    const id = addTextNode(first).id
    const lane = await openTextLane()
    expect((await lane.look()).text).toContain(first)
    await requireCurrent(lane, id, hand, () => edit(id), false, 'creator_hand_edit')
  })
  it('C05 a new session after restoration has not implicitly seen the hand-edited body', async () => {
    const id = addTextNode(first).id
    const lane = await openTextLane()
    expect((await lane.look()).text).toContain(first)
    edit(id)
    store().selectNodes([])
    const saved = JSON.stringify(readCurrentWorkbenchProjectPayload())
    store().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
    expect(store().nodes).toHaveLength(0)
    restoreWorkbenchProjectPayload(normalizePayload(JSON.parse(saved)))
    expect(bodyOf(id)).toBe(hand)
    await requireCurrent(await openTextLane(), id, hand, undefined, true)
  })
  it('C06 the transaction barrier rejects a write during receipt preparation and releases it afterwards', async () => {
    const id = addTextNode(first).id
    const request = buildRequest({ operation: 'set_node_text', nodeId: id, text: '夜里，' + first })
    const original = coordinator.createProposalReceiptCoordinator
    let interloper: unknown = null
    const hook = vi.spyOn(coordinator, 'createProposalReceiptCoordinator').mockImplementation((...args) => {
      const base = original(...args)
      return { ...base, prepare: async (...params) => {
        const ready = await base.prepare(...params)
        try { edit(id) } catch (error) { interloper = error }
        return ready
      } }
    })
    try {
      const result = await executeCanvasWriteTarget(request, readGenerationCanvasSnapshot)
      expect(interloper).toMatchObject({ name: 'AbortError', message: 'Canvas proposal receipt commit is in progress' })
      expect(result).toMatchObject({ applied: true })
      edit(id)
    } finally { hook.mockRestore() }
  })
  it('C07 selection alone cannot turn a clipped body into a full read', async () => {
    const huge = '木'.repeat(4200) + hand
    const id = addTextNode(huge).id
    store().selectNodes([id])
    const lane = await openTextLane([id])
    const read = await lane.look()
    expect(read.text).toContain('木'.repeat(80))
    expect(read.text).not.toContain(hand)
    const firstCall = await lane.replace(id, '修改')
    expect(bodyOf(id)).toBe(huge)
    expect(firstCall.ok).toBe(false)
    if (!firstCall.text.includes(huge)) {
      const blindRetry = await lane.replace(id, '修改')
      expect(bodyOf(id)).toBe(huge)
      expect(blindRetry.ok).toBe(false)
    }
  })
  it('C08 an append preserves the actual unseen tail without laundering it for a replace', async () => {
    const id = addTextNode(long).id
    store().selectNodes([])
    const lane = await openTextLane()
    const read = await lane.look()
    expect(read.text).not.toContain(hand)
    const append = await lane.append(id, '追加')
    expect(append, append.text).toMatchObject({ ok: true })
    expect(bodyOf(id)).toBe(long + '\n追加')
    if (!append.text.includes(long)) {
      const stale = await lane.replace(id, first)
      expect(bodyOf(id)).toBe(long + '\n追加')
      expect(stale.ok).toBe(false)
    }
  })
  for (const stale of [false, true]) {
    it(stale ? 'C11 selecting text before a send cannot authorize replacing a later hand edit'
      : 'C10 sending a selected text node shows only that body and permits a first-call edit', async () => {
      const id = addTextNode(long).id
      const other = addTextNode('不应出现在上下文中的秘密').id
      store().selectNodes([id])
      const { projectDir, tools, toolLifecycle } = await openTextLane([id])
      const latest = '她自己打好了绷带，抬手敲门'
      const http = await createHttpFixture([
        { type: 'tool', calls: [{ id: 'first', name: 'write_node_text', arguments: { nodeId: id, text: '夜里，' + long } }],
          beforeFinish: async () => { if (stale) store().writeNodeBody(id, tiptapDocFromPlainText(latest) as TiptapDocJson, { persist: false }) } },
        { type: 'text', text: '结束' },
      ])
      cleanupCanvasLanes.push(http.close)
      const lane = await openLane({ fetch: globalThis.fetch, projectDir, systemPrompt: '文字', tools, toolLifecycle,
        model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
        approval: { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' as const }) } })
      cleanupCanvasLanes.push(() => lane.close())
      await lane.execute({ kind: 'prompt', text: '帮我把选中的这段改成夜里' })
      expect(http.requests[0].raw).toContain(long)
      expect(http.requests[0].raw).not.toContain(bodyOf(other))
      expect(http.requests).toHaveLength(2)
      if (stale) expect(http.requests[1].raw).toContain(latest)
      expect(bodyOf(id)).toBe(stale ? latest : '夜里，' + long)
      expect(receiptHarness.commits).toHaveLength(stale ? 0 : 1)
    })
  }
  it('C12 appending to a node with only legacy displayed text keeps the text the model saw', async () => {
    const { id } = store().addNode({ kind: 'text', title: '旧稿', prompt: hand })
    const lane = await openTextLane()
    expect((await lane.look()).text).toContain(hand)
    expect(await lane.append(id, '她点了灯')).toMatchObject({ ok: true })
    expect(bodyOf(id)).toEqual(hand + '\n她点了灯')
  })
  it('C15 after a clipped correction the model may append but still cannot replace the unseen tail', async () => {
    const text = '云'.repeat(4200) + hand
    const id = addTextNode(text).id
    const lane = await openTextLane()
    const blocked = await lane.replace(id, '旧稿')
    expect(blocked.text).toContain('nothing was changed')
    expect(bodyOf(id)).toBe(text)
    expect(blocked.text).toContain('(partial)')
    expect(blocked.text).not.toContain(hand)
    const append = await lane.append(id, '又一段')
    expect(append, append.text).toMatchObject({ ok: true })
    expect((await lane.replace(id, '只留末段')).ok).toBe(false)
    expect(bodyOf(id)).toBe(text + '\n又一段')
  })

  it('C13 a hand-cleared text body is shown as empty and can be edited after the correction', async () => {
    const id = addTextNode(first).id
    const lane = await openTextLane()
    expect((await lane.look()).text).toContain(first)
    store().writeNodeBody(id, tiptapDocFromPlainText('') as TiptapDocJson, { persist: false })
    const blocked = await lane.replace(id, '旧内容')
    expect(bodyOf(id)).toBe('')
    expect(blocked.ok).toBe(false)
    expect(blocked.text).toContain('Current text of ' + id)
    const retry = await lane.replace(id, hand)
    expect(retry, retry.text).toMatchObject({ ok: true })
    expect(bodyOf(id)).toBe(hand)
  })
  it('C14 a selected short paragraph with a line break is actually shown in full', async () => {
    const text = first + '\n' + hand
    const id = addTextNode(text).id
    store().selectNodes([id])
    const lane = await openTextLane([id])
    const read = await lane.look()
    expect(read.text).toContain(text)
    const write = await lane.replace(id, '夜里，' + text)
    expect(write, write.text).toMatchObject({ ok: true })
    expect(bodyOf(id)).toBe('夜里，' + text)
  })
  for (const during of [false, true]) {
    it('C16 生成后手清空，追加不复活旧结果 · ' + (during ? '批准后' : '取证前'), async () => {
      const { id } = addTextNode(first)
      store().addNodeResult(id, { id: 'text-result', type: 'text', text: first, createdAt: 1 })
      const image = store().addNode({ kind: 'image', title: '成片', prompt: '夜景' })
      store().connectNodes(id, image.id)
      expect(projectConnectedTextInputs(image, readGenerationCanvasSnapshot()).map(input => input.text)).toEqual([first])
      const lane = await openTextLane()
      expect((await lane.look()).text).toContain(first)
      const clear = () => store().writeNodeBody(id, tiptapDocFromPlainText(''), { persist: false })
      if (!during) clear()
      const blocked = await lane.append(id, '尾声', during ? clear : undefined)
      const current = () => store().nodes.find(node => node.id === id)!
      expect(current().result?.text).toBe(first)
      expect(docToPlainText(current().contentJson)).toBe('')
      expect(projectCanvasRead(readGenerationCanvasSnapshot()).nodes.find(node => node.id === id)?.text).toBeUndefined()
      expect(projectConnectedTextInputs(image, readGenerationCanvasSnapshot())).toEqual([])
      expect(blocked.ok).toBe(false)
      expect(blocked.text).toContain('Current text of ' + id)
      expect(blocked.text).not.toContain(first)
      expect(receiptHarness.commits).toHaveLength(0)
      expect(await lane.append(id, '尾声')).toMatchObject({ ok: true })
      expect(current().contentJson).toEqual(tiptapDocFromPlainText('尾声'))
      expect(receiptHarness.commits).toHaveLength(1)
      applyCompensationOps(receiptHarness.commits[0]!.compensation as never)
      expect(current().contentJson).toEqual(tiptapDocFromPlainText(''))
      expect(bodyOf(id)).toBe('')
    })
  }

  it('C16 缺文档的旧结果追加后能撤回，富文本追加不改原段', async () => {
    const { id } = store().addNode({ kind: 'text', title: '旧节点', prompt: '旧要求' })
    store().addNodeResult(id, { id: 'legacy', type: 'text', text: first, createdAt: 1 })
    const lane = await openTextLane()
    expect((await lane.look()).text).toContain(first)
    expect(await lane.append(id, '尾声')).toMatchObject({ ok: true })
    expect(bodyOf(id)).toBe(first + '\n尾声')
    applyCompensationOps(receiptHarness.commits[0]!.compensation as never)
    expect(store().nodes.find(node => node.id === id)?.contentJson).toBeUndefined()
    expect(bodyOf(id)).toBe(first)
    const block = { type: 'paragraph', content: [{ type: 'text', text: first, marks: [{ type: 'bold' }] }] }
    store().writeNodeBody(id, { type: 'doc', content: [block] })
    await lane.look()
    expect(await lane.append(id, '尾声')).toMatchObject({ ok: true })
    expect(store().nodes.find(node => node.id === id)?.contentJson?.content?.[0]).toEqual(block)
  })

  async function textChat(selected: string[], contextWindow?: number) {
    const { projectDir, tools, toolLifecycle } = await openTextLane(selected)
    const http = await createHttpFixture()
    cleanupCanvasLanes.push(http.close)
    const lane = await openLane({ fetch: globalThis.fetch, projectDir, tools, toolLifecycle, systemPrompt: '文字',
      model: { ...(contextWindow ? { contextWindow } : {}), kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
      input: {
        capture: () => ({ approvalPolicy: { mode: 'direct' }, target: { kind: 'canvas', nodeIds: [...selected] } }),
        activate: () => undefined, rewritePayload: payload => payload,
        providerContent: async message => [{ type: 'text', text: message.content }],
      },
      approval: { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' as const }) },
    })
    cleanupCanvasLanes.push(() => lane.close())
    return { http, lane, projectDir }
  }
  const finish = { type: 'text' as const, text: '结束' }
  const write = (id: string, nodeId: string, text: string) =>
    ({ type: 'tool' as const, calls: [{ id, name: 'write_node_text', arguments: { nodeId, text } }] })

  async function recordedRows(projectDir: string) {
    const root = path.join(projectDir, '.nomi', 'agent-sessions')
    const files = (await fs.readdir(root, { recursive: true })).filter(file => file.endsWith('.jsonl'))
    expect(files.length).toBeGreaterThan(0)
    const rows = await Promise.all(files.map(file => fs.readFile(path.join(root, file), 'utf8')))
    return rows.flatMap(raw => raw.trim().split('\n').filter(Boolean).flatMap(line => {
      const row = JSON.parse(line)
      return Array.isArray(row) ? row : [row]
    }))
  }

  for (const variant of ['selection-hand', 'read-hand', 'read-same', 'own-same', 'read-reselect'] as const) {
    it('C19 整理后的正文与首次落笔 ' + variant, async () => {
      const original = '街口，保留纸鹤K19'
      const newer = '街口，保留纸鹤K19，她戴着蓝手套S19'
      const own = variant === 'own-same'
      const initial = own ? '街口，未写纸鹤' : original
      const id = addTextNode(initial).id
      const selected = [id]
      store().selectNodes(selected.slice())
      const { http, lane, projectDir } = await textChat(selected, 96_000)
      const sawTool = !own && variant !== 'selection-hand'
      const reselect = variant === 'read-reselect'
      const live = own || variant === 'read-same' ? original : newer
      const prompt = '记下这张卡的位置'
      if (own) http.push(write('c19own', id, original))
      if (sawTool) http.push({ type: 'tool', calls: [{ id: 'c19look', name: 'look_at_canvas', arguments: {} }] })
      http.push(finish)
      await lane.execute({ kind: 'prompt', text: prompt })
      expect(http.requests[0].raw).toContain('selectedText')
      expect(http.requests[0].raw).toContain(initial)
      const already = own ? 1 : 0
      expect(bodyOf(id)).toBe(original)
      expect(receiptHarness.commits).toHaveLength(already)
      if (sawTool) {
        const msgs = http.requests[1].body.messages as Array<{ role: string; tool_call_id?: string }>
        const read = msgs.find(m => m.role === 'tool' && m.tool_call_id === 'c19look')
        expect(read).toBeDefined()
        expect(JSON.stringify(read)).toContain(original)
      }
      selected.length = 0
      store().selectNodes([])
      const before = await recordedRows(projectDir)
      const inputRow = before.find(r => r.type === 'custom_message' && r.customType === 'nomi.input' && r.content === prompt)
      expect(inputRow).toBeDefined()
      // 工具回执与用户原话分开保存。
      expect(inputRow.content).toBe(prompt)
      expect(inputRow.details.target.nodeIds).toEqual([id])
      expect(JSON.stringify(inputRow)).not.toContain(initial)
      expect(before.some(r => r.type === 'compaction')).toBe(false)
      // 96k 的模型装到八成才整理，而且要收得回来：先攒一大段旧话，再说一句把它顶过线。
      http.push({ type: 'text', text: '历史材料。'.repeat(8000), usage: { input: 8000, output: 100 } })
      await lane.execute({ kind: 'prompt', text: '整理与场景无关的资料' })
      http.push(
        { type: 'text', text: '收尾材料。'.repeat(3000), usage: { input: 60000, output: 100 } },
        { type: 'text', text: 'SUMMARY_C19', usage: { input: 1200, output: 40 } },
      )
      await lane.execute({ kind: 'prompt', text: '再收个尾' })
      const records = await recordedRows(projectDir)
      expect(records.some(r => r.type === 'compaction' && String(r.summary).includes('SUMMARY_C19'))).toBe(true)
      if (live !== original) store().writeNodeBody(id, tiptapDocFromPlainText(live), { persist: false })
      if (reselect) { selected.push(id); store().selectNodes([id]) }
      expect(bodyOf(id)).toBe(live)
      const offset = http.requests.length
      http.push(write('c19edit', id, reselect ? '夜里，' + live : '夜里，街口'), finish)
      await lane.execute({ kind: 'prompt', text: '把刚才那张卡改成夜景' })
      const decision = http.requests[offset]
      expect(decision.raw).toContain('SUMMARY_C19')
      if (reselect) {
        expect(decision.raw).toContain(newer)
        expect(bodyOf(id)).toBe('夜里，' + newer)
        expect(receiptHarness.commits).toHaveLength(1)
        return
      }
      // 他改字以前的回执和自己写过的那次都收走了；整理时重读的画布现状还在，但不算「看过」，照样先给他看现在的字。
      expect(decision.raw).not.toContain('c19look')
      expect(decision.raw).not.toContain('c19own')
      expect(decision.raw).not.toContain('S19')
      expect(decision.raw).not.toContain('selectedText')
      expect.soft(receiptHarness.commits).toHaveLength(already)
      expect.soft(bodyOf(id)).toBe(live)
      const reply = http.requests[offset + 1].body.messages as Array<{ role: string; tool_call_id?: string }>
      const feedback = reply.find(m => m.role === 'tool' && m.tool_call_id === 'c19edit')
      expect(feedback).toBeDefined()
      expect(JSON.stringify(feedback)).toContain(live)
      expect(JSON.stringify(feedback).includes('You have not seen this yet')).toBe(variant !== 'read-hand')
      http.push(write('c19retry', id, '夜里，' + live), finish)
      await lane.execute({ kind: 'prompt', text: '继续' })
      expect(receiptHarness.commits).toHaveLength(already + 1)
      expect(bodyOf(id)).toBe('夜里，' + live)
    })
  }

  for (const own of [false, true]) {
    it(own ? 'C20 新摘要替掉旧回执，仍在请求里的自写全文可接着改'
      : 'C20 新摘要顶替旧工具全文后，不能沿用同值的全文依据', async () => {
      const marker = '留住纸鹤K20'
      const full = '墙'.repeat(1400) + marker
      const id = addTextNode(own ? first : full).id
      const selected = [id]
      store().selectNodes([id])
      const { http, lane } = await textChat(selected, 32_000)
      if (own) http.push(write('own20', id, full))
      http.push({ type: 'tool', calls: [{ id: 'full20', name: 'look_at_canvas', arguments: {} }] }, finish)
      await lane.execute({ kind: 'prompt', text: '看画布' })
      const firstMessages = http.requests.at(-1)!.body.messages as Array<{ role: string; tool_call_id?: string }>
      const oldRead = firstMessages.find(m => m.role === 'tool' && m.tool_call_id === 'full20')
      expect(oldRead).toBeDefined()
      expect(JSON.stringify(oldRead)).toContain(marker)
      selected.length = 0
      store().selectNodes([])
      // 旧读数平时原样留着，过了线才清。
      http.push({ type: 'tool', calls: [{ id: 'short20', name: 'look_at_canvas', arguments: {} }], usage: { input: 25_500, output: 10 } }, finish)
      await lane.execute({ kind: 'prompt', text: '再看画布' })
      const short = http.requests.at(-1)!.raw
      expect(short).toContain('Earlier look_at_canvas result omitted')
      expect(short).toContain('墙'.repeat(20))
      if (own) {
        expect(short.split(marker)).toHaveLength(2)
        http.push(write('edit20', id, '夜里，' + full), finish)
        await lane.execute({ kind: 'prompt', text: '改成夜景' })
        expect(http.requests.at(-2)!.raw).toContain(marker)
        expect(bodyOf(id)).toBe('夜里，' + full)
        expect(receiptHarness.commits).toHaveLength(2)
        return
      }
      expect(short).not.toContain(marker)
      http.push(write('edit20', id, '夜里的墙'), finish)
      await lane.execute({ kind: 'prompt', text: '改成夜景' })
      expect(http.requests.at(-2)!.raw).not.toContain(marker)
      expect.soft(bodyOf(id)).toBe(full)
      expect.soft(receiptHarness.commits).toHaveLength(0)
      expect(http.requests.at(-1)!.raw).toContain(marker)
      http.push(write('retry20', id, '夜里，' + full), finish)
      await lane.execute({ kind: 'prompt', text: '继续' })
      expect(bodyOf(id)).toBe('夜里，' + full)
      expect(receiptHarness.commits).toHaveLength(1)
    })
  }

  it('K21 同值全文回执与连续两次追加仍在，取消选中后可直接整段改', async () => {
    const original = '街口，保留纸鹤K21'
    const id = addTextNode(original).id
    const selected = [id]
    store().selectNodes([id])
    const { http, lane } = await textChat(selected)
    const append = (callId: string, text: string) => ({ type: 'tool' as const, calls: [
      { id: callId, name: 'write_node_text', arguments: { nodeId: id, text, mode: 'append' } },
    ] })
    http.push({ type: 'tool', calls: [{ id: 'base21', name: 'look_at_canvas', arguments: {} }] },
      append('first21', '纸灯亮起'), append('last21', '尾声'), finish)
    await lane.execute({ kind: 'prompt', text: '看画布，接着往下写两段' })
    const full = [original, '纸灯亮起', '尾声'].join('\n')
    expect(bodyOf(id)).toBe(full)
    expect(receiptHarness.commits).toHaveLength(2)
    selected.length = 0
    store().selectNodes([])
    const offset = http.requests.length
    http.push(write('night21', id, '夜里，' + full), finish)
    await lane.execute({ kind: 'prompt', text: '改成夜景' })
    const decision = http.requests[offset].raw
    expect(decision).not.toContain('selectedText')
    expect(decision.split(original)).toHaveLength(2)
    for (const part of ['base21', 'first21', '纸灯亮起', 'last21', '尾声']) expect(decision).toContain(part)
    expect(bodyOf(id)).toBe('夜里，' + full)
    expect(receiptHarness.commits).toHaveLength(3)
  })

  it('K21 只保留追加参数时，整段替换必须先看到原文和尾声', async () => {
    const original = '街口，保留纸鹤K21'
    const full = original + '\n尾声'
    const id = addTextNode(original).id
    const selected = [id]
    store().selectNodes([id])
    const { http, lane } = await textChat(selected)
    http.push({ type: 'tool', calls: [{ id: 'append21', name: 'write_node_text',
      arguments: { nodeId: id, text: '尾声', mode: 'append' } }] }, finish)
    await lane.execute({ kind: 'prompt', text: '在这张卡后面加一段' })
    expect(http.requests[0].raw).toContain(original)
    expect(bodyOf(id)).toBe(full)
    expect(receiptHarness.commits).toHaveLength(1)

    selected.length = 0
    store().selectNodes([])
    const offset = http.requests.length
    http.push(write('replace21', id, '夜里，街口'), finish)
    await lane.execute({ kind: 'prompt', text: '改成夜景' })
    const decision = http.requests[offset].raw
    expect(decision).toContain('append21')
    expect(decision).toContain('尾声')
    expect(decision).not.toContain('K21')
    expect.soft(receiptHarness.commits).toHaveLength(1)
    expect.soft(bodyOf(id)).toBe(full)
    const messages = http.requests[offset + 1].body.messages as Array<{ role: string; tool_call_id?: string; content: string }>
    const feedback = messages.find(m => m.role === 'tool' && m.tool_call_id === 'replace21')
    expect(feedback?.content).toContain(full)
    http.push(write('retry21', id, '夜里，' + full), finish)
    await lane.execute({ kind: 'prompt', text: '继续' })
    expect(bodyOf(id)).toBe('夜里，' + full)
    expect(receiptHarness.commits).toHaveLength(2)
  })

  for (const changed of [false, true]) {
    it(changed ? 'C18 查时间轴时又手改，纠正交付后可以续写' : 'C17 查时间轴后仍按选中的手改正文续写', async () => {
      seedTimeline()
      const { id } = addTextNode(first)
      const selected: string[] = []
      const { http, lane } = await textChat(selected)
      http.push({ type: 'tool', calls: [{ id: 'look', name: 'look_at_canvas', arguments: {} }] }, finish)
      await lane.execute({ kind: 'prompt', text: '读画布' })
      expect(http.requests[1].raw).toContain(first)
      edit(id)
      const secret = '别的节点的私文'
      addTextNode(secret)
      selected.push(id)
      const later = hand + '，右手提灯'
      http.push({ type: 'tool', calls: [{ id: 'timeline', name: 'read_timeline', arguments: {} }],
        beforeFinish: async () => { if (changed) store().writeNodeBody(id, tiptapDocFromPlainText(later), { persist: false }) } },
      { type: 'deferred', beforeReply: async () => write('night', id, '夜里，' + (http.requests.at(-1)!.raw.includes(hand) ? hand : first)) })
      if (changed) http.push(write('retry', id, '夜里，' + later))
      http.push(finish)
      await lane.execute({ kind: 'prompt', text: '看完时间轴，把这段改成夜景' })
      const [start, next, outcome] = http.requests.slice(2)
      expect(start.raw).toContain(hand)
      expect(next.raw).toContain('归途')
      expect(next.raw).toContain(first)
      expect(next.raw.split(hand)).toHaveLength(2)
      expect(next.raw).not.toContain(secret)
      expect(next.raw).not.toContain(later)
      if (changed) expect(outcome.raw).toContain(later)
      expect(receiptHarness.commits).toHaveLength(1)
      expect(bodyOf(id)).toBe('夜里，' + (changed ? later : hand))
    })
  }

  it('C18 同文新输入只带新选区，旧选区不再授权，独立读过的同值仍能写', async () => {
    const one = addTextNode(hand).id
    const two = addTextNode('新选区').id
    const selected = [one]
    const { http, lane } = await textChat(selected)
    const prompt = { kind: 'prompt' as const, text: '改这一段' }
    http.push(finish)
    await lane.execute(prompt)
    expect(http.requests[0].raw).toContain(hand)
    selected[0] = two
    http.push(write('stale', one, first), finish)
    await lane.execute(prompt)
    expect(http.requests[1].raw).not.toContain(hand)
    expect(http.requests[1].raw).toContain('新选区')
    expect(http.requests[2].raw).toContain(hand)
    expect(bodyOf(one)).toBe(hand)
    expect(receiptHarness.commits).toHaveLength(0)
    selected[0] = one
    http.push(finish)
    await lane.execute(prompt)
    selected.length = 0
    http.push(write('seen', one, '夜里，' + hand), finish)
    await lane.execute(prompt)
    expect(bodyOf(one)).toBe('夜里，' + hand)
    expect(receiptHarness.commits).toHaveLength(1)
  })

  it('C18 多选只授权投影预算内的完整正文，释放不影响已写成的字段', async () => {
    const clipped = addTextNode('超'.repeat(4001)).id
    const bodies = ['一', '二', '三', '四'].map(c => c.repeat(4000))
    const ids = bodies.map(text => addTextNode(text).id)
    const lane = await openTextLane([clipped, ...ids])
    const selected = await lane.toolLifecycle.modelInput('scope', [{ role: 'user' }], true, 'main')
    if (!selected) throw new Error('missing selection')
    const visible = JSON.parse(selected.text).selectedText as Record<string, string>
    expect(selected.text.length).toBeLessThanOrEqual(12000)
    expect(Object.keys(visible)).toHaveLength(2)
    expect(visible[clipped]).toBeUndefined()
    const [one, two] = Object.keys(visible)
    const omitted = ids.find(id => !(id in visible))!
    const release = selected.attached()
    expect((await lane.replace(omitted, '旧稿')).text).toContain('nothing was changed')
    expect((await lane.replace(clipped, '旧稿')).text).toContain('nothing was changed')
    expect(await lane.replace(one, '自己写成的')).toMatchObject({ ok: true })
    release!()
    expect((await lane.replace(two, '旧稿')).text).toContain('nothing was changed')
    expect(bodyOf(two)).toBe(visible[two])
    expect(await lane.replace(one, '接着改')).toMatchObject({ ok: true })
    expect(bodyOf(one)).toBe('接着改')
  })

  it('C18 同一输入在失败重试时不重新认领手改', async () => {
    const { id } = addTextNode(first)
    const { http, lane } = await textChat([id])
    http.push({ type: 'deferred', beforeReply: async () => {
      edit(id)
      return { type: 'error', status: 500, message: 'Internal Server Error' }
    } }, write('stale', id, '夜里，' + first), finish)
    await lane.execute({ kind: 'prompt', text: '改成夜里' })
    expect(http.requests[1].raw).toContain(first)
    expect(http.requests[1].raw).not.toContain(hand)
    expect(http.requests[2].raw).toContain(hand)
    expect(bodyOf(id)).toBe(hand)
    expect(receiptHarness.commits).toHaveLength(0)
  })

  it('C18 停止原输入后，无选区的下一句不能沿用旧选区权限', async () => {
    const { id } = addTextNode(hand)
    const selected = [id]
    const { http, lane } = await textChat(selected)
    let arrived!: () => void
    const started = new Promise<void>(resolve => { arrived = resolve })
    let resume!: () => void
    const waiting = new Promise<void>(resolve => { resume = resolve })
    http.push({ type: 'deferred', beforeReply: async () => { arrived(); await waiting; return finish } })
    const active = lane.execute({ kind: 'prompt', text: '先看看选区' })
    await started
    try { await lane.execute({ kind: 'abort' }) } finally { resume() }
    await active.catch(() => undefined)
    expect(http.requests[0].raw).toContain(hand)
    selected.length = 0
    http.push(write('blind', id, first), finish)
    await lane.execute({ kind: 'prompt', text: '改夜景' })
    expect(http.requests[1].raw).not.toContain(hand)
    expect(http.requests[2].raw).toContain(hand)
    expect(bodyOf(id)).toBe(hand)
    expect(receiptHarness.commits).toHaveLength(0)
  })

  it('C09 changing another node does not block a write or roll back that node', async () => {
    const id = addTextNode(first).id
    const other = addTextNode('另一个').id
    store().selectNodes([])
    const lane = await openTextLane()
    expect((await lane.look()).text).toContain(first)
    edit(other)
    expect(await lane.replace(id, '修改')).toMatchObject({ ok: true })
    expect(bodyOf(id)).toBe('修改')
    expect(bodyOf(other)).toBe(hand)
  })
})
