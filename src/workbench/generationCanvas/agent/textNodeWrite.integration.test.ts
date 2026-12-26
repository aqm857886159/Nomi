import { createHttpFixture } from '../../../../tests/agent-runtime/httpFixture.mjs'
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
import { textNodeBody, tiptapDocFromPlainText } from '../../../../electron/shared/canvas/textNodeBody'
import { abandonPendingCanvasWrite } from '../events/canvasWriteBoundary'
import { clearHistory } from '../events/canvasPatchHistory'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { TiptapDocJson } from '../model/generationCanvasTypes'
import { projectConnectedTextInputs, withConnectedTextPrompts } from '../runner/connectedTextPrompt'
import { readGenerationCanvasSnapshot } from './generationCanvasTools'
import { resetClientIdRegistry } from './applyCanvasToolCall'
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
      return { ok: result.ok, text: result.ok ? result.text : renderLaneToolFailure(result.failure) }
    } catch (error) {
      if (!(error instanceof LaneDomainFailure)) throw error
      return { ok: false, text: renderLaneToolFailure(error.failure) }
    } finally { lane.toolLifecycle.settled(wire) }
  }
  return {
    projectDir: root, tools: lane.tools, toolLifecycle: lane.toolLifecycle,
    nextTurn() { turn++ },
    look() { return call('look_at_canvas', {}) },
    append(nodeId: string, text: string) { return call('write_node_text', { nodeId, text, mode: 'append' }) },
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
  async function requireCurrent(lane: Awaited<ReturnType<typeof openTextLane>>, id: string, text: string, afterApproval?: () => void, unseen = false) {
    const result = await lane.replace(id, '夜里，' + first, afterApproval)
    expect(bodyOf(id)).toBe(text)
    expect(receiptHarness.commits).toHaveLength(0)
    // 只是没看过 → 普通结果；他改过 → 拦。两种都不写。
    expect(result.ok, result.text).toBe(unseen)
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
    await requireCurrent(lane, id, hand)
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
    const lane = await openTextLane()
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
    await requireCurrent(lane, id, hand, () => edit(id))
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
    const lane = await openTextLane()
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
    const lane = await openTextLane()
    const read = await lane.look()
    expect(read.text).toContain(text)
    const write = await lane.replace(id, '夜里，' + text)
    expect(write, write.text).toMatchObject({ ok: true })
    expect(bodyOf(id)).toBe('夜里，' + text)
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
