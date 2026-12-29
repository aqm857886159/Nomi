import { describe, expect, it } from 'vitest'
import type { GenerationHandOver, GenerationPresentation, ProductionRun } from '../../../../electron/shared/contracts/productionRunTypes'
import type { ToolReceipt, V4FlowItem } from '../v4/agentPanelV4Types'
import { scopeFactsOf } from '../../generationCanvas/runner/generationScopeFacts'
import type { GenerationCanvasNode, GenerationNodeStatus } from '../../generationCanvas/model/generationCanvasTypes'
import { flowWithReceipts, flowItemGenerations, receiptLine, receiptNodeForLine, receiptShotNodeIds, receiptShots } from './generationReceiptFacts'

const NOW = '2026-10-24T00:00:00.000Z'

function run(presentation: GenerationPresentation, operationId = 'op-1', claimed: readonly string[] = []): ProductionRun {
  const candidate = { candidateId: 'cand-1', revision: 1, moduleId: 'm', providerId: 'apimart', modelId: 'seedance-2', mode: 't2v', prompt: '', parameters: {}, references: [] }
  return {
    schemaVersion: 1, runId: `run-${operationId}`, projectId: 'proj-1', revision: 1, status: 'running', stageId: 'generate',
    playbook: { name: 'generation.multi-shot', version: '1.0.0' }, origin: { host: 'nomi' },
    policy: { trustedHosts: [], allowedProviders: [], allowedModels: [], maxSpend: null, maxAttemptsPerJob: 1, minimizeUploads: true },
    budget: { currency: 'CNY', authorized: 100, reserved: 0, actual: 0, unsettled: 0, unknownInFlight: 0 },
    planVersion: 1, snapshotCursor: 0, stages: [], gates: [], jobs: [], artifacts: [],
    generationPlan: {
      operationId, state: 'draft', candidate,
      shots: ['s1', 's2', 's3'].map((shotId) => ({
        shotId, nodeId: `node-${shotId}`, candidate: { ...candidate, candidateId: shotId }, updatedAt: NOW,
        ...(claimed.includes(shotId) ? { claim: { by: 'canvas' as const, attempt: 1, claimedAt: NOW } } : {}),
      })),
      presentations: [presentation],
      updatedAt: NOW,
    },
    createdAt: NOW, updatedAt: NOW,
  } as ProductionRun
}

const handOver = (shotId: string, outcome?: NonNullable<GenerationHandOver['settled']>['outcome']): GenerationHandOver => ({
  shotId, by: 'gesture', at: NOW, canvasRunId: `canvas-${shotId}`,
  ...(outcome ? { settled: { at: NOW, outcome, ...(outcome === 'not_sent' ? { failure: { kind: 'not_sent' as const, code: 'provider_unreachable' } } : {}) } } : {}),
})
const closed = { at: NOW, by: 'handed_to_canvas' as const }

describe('receiptShotNodeIds：收据下挂哪几镜', () => {
  it('卡关了：交出去的那几镜（按计划顺序），去掉的与没发出去的不挂', () => {
    const runs = { a: run({ shotIds: ['s1', 's2', 's3'], openedAt: NOW, fromGate: 0, removed: [{ shotId: 's2', at: NOW }], handOvers: [handOver('s3', 'accepted'), handOver('s1', 'not_sent')], closed }) }
    expect(receiptShotNodeIds(runs, 'op-1')).toEqual(['node-s3'])
  })

  it('结果未知的也挂（可能在生成，点了去核对）', () => {
    const runs = { a: run({ shotIds: ['s1', 's2'], openedAt: NOW, fromGate: 0, handOvers: [handOver('s1', 'accepted'), handOver('s2', 'unknown')], closed }) }
    expect(receiptShotNodeIds(runs, 'op-1')).toEqual(['node-s1', 'node-s2'])
  })

  it('和 Agent 读到的回执同一个口径：还在交的（卡关时已经绑上画布）、节点上自己拿走的也挂，按计划顺序', () => {
    const runs = { a: run({ shotIds: ['s1', 's2', 's3'], openedAt: NOW, fromGate: 0, handOvers: [handOver('s3', 'accepted'), handOver('s2')], closed: { at: NOW, by: 'user_wrote' } }, 'op-1', ['s1']) }
    expect(receiptShotNodeIds(runs, 'op-1')).toEqual(['node-s1', 'node-s2', 'node-s3'])
  })

  it('卡还开着：一个都不挂（那几镜在卡上，同一件事不摆两处）', () => {
    const runs = { a: run({ shotIds: ['s1', 's2'], openedAt: NOW, fromGate: 0, handOvers: [handOver('s1', 'accepted')] }) }
    expect(receiptShotNodeIds(runs, 'op-1')).toEqual([])
  })

  it('一镜都没交出去就关了（取消）：不挂', () => {
    const runs = { a: run({ shotIds: ['s1'], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: 'user_closed' } }) }
    expect(receiptShotNodeIds(runs, 'op-1')).toEqual([])
  })

  it('找不到那一次出价的 Run（别的项目 / 还没推到）：不挂', () => {
    const runs = { a: run({ shotIds: ['s1'], openedAt: NOW, fromGate: 0, handOvers: [handOver('s1', 'accepted')], closed }, 'op-other') }
    expect(receiptShotNodeIds(runs, 'op-1')).toEqual([])
    expect(receiptShotNodeIds({}, 'op-1')).toEqual([])
  })

  it('已交接且标记 canvasDetached（按 detachShotNodes 删掉 nodeId）的镜头仍保留在 receiptShots 中，并带上镜号与原标题', () => {
    const detached = run({ shotIds: ['s1', 's2', 's3'], openedAt: NOW, fromGate: 0, handOvers: [handOver('s1', 'accepted'), handOver('s2', 'accepted'), handOver('s3', 'accepted')], closed })
    detached.generationPlan!.shots![1]!.canvasDetached = true
    detached.generationPlan!.shots![1]!.title = '雨又落下'
    delete detached.generationPlan!.shots![1]!.nodeId
    detached.generationPlan!.shots![2]!.canvasDetached = true
    detached.generationPlan!.shots![2]!.title = '   '
    delete detached.generationPlan!.shots![2]!.nodeId
    expect(receiptShotNodeIds({ a: detached }, 'op-1')).toEqual(['node-s1'])
    expect(receiptShots({ a: detached }, 'op-1')).toEqual([
      { nodeId: 'node-s1', detached: false },
      { nodeId: undefined, detached: true, shotNumber: 2, title: '雨又落下' },
      { nodeId: undefined, detached: true, shotNumber: 3 },
    ])
  })

  it('单镜 plan.canvasDetached（无 shots、nodeId 已删）仍保留在 receiptShots 中', () => {
    const single = run({ shotIds: ['cand-1'], openedAt: NOW, fromGate: 0, handOvers: [handOver('cand-1', 'accepted')], closed })
    delete single.generationPlan!.shots
    delete single.generationPlan!.nodeId
    single.generationPlan!.canvasDetached = true
    expect(receiptShotNodeIds({ a: single }, 'op-1')).toEqual([])
    expect(receiptShots({ a: single }, 'op-1')).toEqual([{ nodeId: undefined, detached: true }])
    expect(receiptLine(receiptShots({ a: single }, 'op-1').map(() => undefined))).toMatchObject({
      phase: 'incomplete', total: 1, completed: 0, failed: 0,
    })
  })

  it('受理前失败的镜头（not_sent）仍会出现在 receiptShots 中供对话收据露出来，且 receiptShotNodeIds 维持不挂', () => {
    const runs = {
      a: run({
        shotIds: ['s1', 's2'],
        openedAt: NOW,
        fromGate: 0,
        handOvers: [handOver('s1', 'not_sent'), handOver('s2', 'accepted')],
        closed,
      }),
    }
    const shots = receiptShots(runs, 'op-1')
    expect(shots).toEqual([
      { nodeId: 'node-s1', detached: false, failedBeforeSending: true },
      { nodeId: 'node-s2', detached: false },
    ])
    expect(receiptShotNodeIds(runs, 'op-1')).toEqual(['node-s2'])

    const idleImage = { kind: 'image', status: 'idle' } as const
    const doneImage = { kind: 'image', status: 'success' } as const
    expect(receiptLine([receiptNodeForLine(shots[0]!, idleImage, false)])).toMatchObject({
      unit: 'image', phase: 'failed', total: 1, completed: 0, failed: 1,
    })
    expect(receiptLine([
      receiptNodeForLine(shots[0]!, idleImage, false),
      receiptNodeForLine(shots[1]!, doneImage, false),
    ])).toMatchObject({
      unit: 'image', phase: 'partial', total: 2, completed: 1, failed: 1,
    })
    expect(receiptLine([receiptNodeForLine(shots[0]!, idleImage, true)])).toMatchObject({
      unit: 'image', phase: 'generating', total: 1, completed: 0, failed: 0,
    })
    expect(receiptLine([receiptNodeForLine(shots[0]!, doneImage, false)])).toMatchObject({
      unit: 'image', phase: 'generated', total: 1, completed: 1, failed: 0,
    })
  })
})

describe('receiptLine · canvas parity on the same nodes', () => {
  it.each([
    ['generating', ['success', 'running', 'queued']],
    ['generating', ['error', 'success', 'queued']],
    ['generated', ['success', 'success']],
    ['failed', ['error', 'error']],
    ['partial', ['success', 'success', 'error']],
  ] as const)('%s for %j', (phase, statuses) => {
    const nodes = statuses.map((status: GenerationNodeStatus, index): GenerationCanvasNode => ({
      id: String(index), kind: 'video', status, title: 'shot', prompt: '', position: { x: 0, y: 0 }, categoryId: 'shots',
    }))
    const canvas = scopeFactsOf({ nodes, edges: [] }, { busy: 'status' }).items
    expect(receiptLine(nodes)).toMatchObject({
      unit: 'video', phase, total: canvas.length,
      completed: canvas.filter(item => item.settled).length,
      failed: canvas.filter(item => item.failed).length,
    })
  })

  it('keeps the image unit, separates zero-failure incomplete batches from partial failures, and never awards a check to absent or unresolved nodes', () => {
    const image = { kind: 'image', status: 'success' } as const
    expect(receiptLine([image])).toMatchObject({ unit: 'image', phase: 'generated', completed: 1 })
    for (const other of [undefined, { kind: 'image', status: 'idle' }, { kind: 'image', status: 'recoverable' }] as const) {
      expect(receiptLine([image, other])).toMatchObject({ unit: 'image', phase: 'incomplete', completed: 1, total: 2, failed: 0 })
      expect(receiptLine([other])).toMatchObject({ unit: 'image', phase: 'incomplete', completed: 0, total: 1, failed: 0 })
    }
    expect(receiptLine([{ kind: 'video', status: 'error' }, undefined])).toMatchObject({ unit: 'video', phase: 'partial', completed: 0, total: 2, failed: 1 })
    expect(receiptLine([])).toBeNull()
  })
})

describe('one receipt per operation, with the original row indices', () => {
  const tool = (operationId: string): V4FlowItem => ({
    kind: 'tool', receipt: { label: 'Generate', action: 'video', status: 'output-available', generation: { operationId } },
  })
  const reply: V4FlowItem = { kind: 'assistant', status: 'complete', text: 'Still running… check the task list for progress.' }
  const user: V4FlowItem = { kind: 'user', text: 'Make a video.' }
  const flow = [user, tool('one'), reply, reply, user, tool('two'), reply]
  it('closes each turn after all prose, before the next user, without consuming a single message', () => {
    const rows = flowWithReceipts(flow, undefined)
    expect(rows).toEqual([
      ...flow.slice(0, 4).map((item, index) => ({ item, index })), { operationId: 'one' },
      ...flow.slice(4).map((item, index) => ({ item, index: index + 4 })), { operationId: 'two' },
    ])
  })

  const stopMatrix = [
    ['unsent', 'canvas-n0', 'success', 'unsent'],
    ['unknown', 'canvas-n0', 'running', 'unknown'],
    ['pending', 'canvas-n0', 'running', 'stopped'],
    ['sent', 'canvas-n0', 'running', 'finishing'],
    ['sent', 'canvas-n0', 'success', 'ready'],
    ['unknown', 'canvas-n0', 'success', 'ready'],
    ['sent', 'n0', 'success', 'ready'],
    ['sent', 'canvas-canvas-n0', 'success', 'stopped'],
    ['sent', '', 'success', 'stopped'],
    ['sent', 'canvas-', 'success', 'stopped'],
    ['sent', 'canvas-n0', 'cancelled', 'stopped'],
    ['sent', 'canvas-n0', 'error', 'failed'],
  ] as const

  it.each(stopMatrix)('reconciles %s with %s (%s) as %s', (stop, canvasRunId, status, phase) => {
    const node = {
      kind: 'image', status: 'success',
      runs: [{ id: 'n0', status, startedAt: 0, updatedAt: 1 }],
    } as GenerationCanvasNode
    const shot = { nodeId: 'n0', detached: false, canvasRunId, stop }
    expect(receiptLine([receiptNodeForLine(shot, node, false)], stop)?.phase).toBe(phase)
  })

  it('does not credit a different run or an unknown submission with an old success', () => {
    const node = {
      kind: 'image', status: 'success',
      runs: [{ id: 'other', status: 'success', startedAt: 0, updatedAt: 1 }],
    } as GenerationCanvasNode
    const shot = { nodeId: 'n0', detached: false, canvasRunId: 'canvas-submitted', stop: 'unknown' as const }
    expect(receiptLine([receiptNodeForLine(shot, node, false)], shot.stop)?.phase).toBe('unknown')
  })

  it('retains the operation when the turn is stopped after handover', () => {
    const stopped: V4FlowItem = { kind: 'assistant', status: 'interrupted', text: '' }
    const rows = flowWithReceipts([user, tool('submitted'), stopped, user, tool('next')], undefined)
    expect(rows.filter(row => 'operationId' in row)).toEqual([
      { operationId: 'submitted', stopped: true },
      { operationId: 'next' },
    ])
  })

  it('places only the active offer under its own record, or once at the tail when still unrecorded', () => {
    const positions = (id: string) => flowWithReceipts(flow, id).map(row => 'item' in row ? row.index : 'operationId' in row ? row.operationId : 'storyboard')
    expect(positions('two')).toEqual([0, 1, 2, 3, 'one', 4, 5, 'two', 6])
    expect(positions('new')).toEqual([0, 1, 2, 3, 'one', 4, 5, 6, 'two', 'new'])
  })

  it('keeps distinct calls in order, and a repeated record does not duplicate its group', () => {
    const rows = flowWithReceipts([tool('a'), tool('b'), tool('a'), reply], undefined)
    expect(rows.slice(4)).toEqual([{ operationId: 'a' }, { operationId: 'b' }])
  })
})

describe('一份分镜在对话里只有一条', () => {
  const user: V4FlowItem = { kind: 'user', text: '第二镜改成夜景' }
  const reply: V4FlowItem = { kind: 'assistant', status: 'complete', text: '好了' }
  const wrote = (operationId: string): V4FlowItem => ({ kind: 'tool', receipt: { label: '写分镜', action: 'write', status: 'output-available', storyboard: { operationId, documentId: 'doc' } } } as V4FlowItem)
  const sent = (operationId: string): V4FlowItem => ({ kind: 'tool', receipt: { label: '生成', action: 'video', status: 'output-available', generation: { operationId } } } as V4FlowItem)
  const pointers = (flow: V4FlowItem[], offerId?: string) => flowWithReceipts(flow, offerId).flatMap((row, at) => ('storyboard' in row ? [{ at, id: row.storyboard.operationId, handedOver: row.handedOver }] : []))

  it('一句话里写了几次也只有一条，摆在这一轮的话后面', () => {
    expect(pointers([user, wrote('op-1'), wrote('op-1'), reply])).toEqual([{ at: 4, id: 'op-1', handedOver: false }])
  })

  it('后来又改过：跟到最后改它的那一轮，前面那条不留', () => {
    expect(pointers([user, wrote('op-1'), reply, user, wrote('op-1'), reply])).toEqual([{ at: 6, id: 'op-1', handedOver: false }])
  })

  it('两份就是两条，按写的先后', () => {
    expect(pointers([user, wrote('op-1'), wrote('op-2'), reply]).map(({ id }) => id)).toEqual(['op-1', 'op-2'])
  })

  it('交去生成、或正等他点头的那一份标出来：画布上的卡已经有人指着', () => {
    expect(pointers([user, wrote('op-1'), sent('op-1'), reply])).toMatchObject([{ handedOver: true }])
    expect(pointers([user, wrote('op-1'), reply], 'op-1')).toMatchObject([{ handedOver: true }])
  })
})

describe('flowItemGenerations：收起的过程行里的收据也露在外面', () => {
  const receipt = (operationId?: string): ToolReceipt => ({ label: '生成', action: 'video', status: 'output-available', ...(operationId ? { generation: { operationId } } : {}) })
  it('单条 / 工具组 / 过程行都认，没有出价的收据不认', () => {
    expect(flowItemGenerations({ kind: 'tool', receipt: receipt('op-1') } as V4FlowItem)).toEqual(['op-1'])
    expect(flowItemGenerations({ kind: 'tool', receipt: receipt() } as V4FlowItem)).toEqual([])
    expect(flowItemGenerations({ kind: 'tool-group', receipts: [receipt('op-1'), receipt(), receipt('op-2')] } as unknown as V4FlowItem)).toEqual(['op-1', 'op-2'])
    expect(flowItemGenerations({ kind: 'process', details: [{ item: { kind: 'tool', receipt: receipt('op-3') }, index: 0 }] } as unknown as V4FlowItem)).toEqual(['op-3'])
    expect(flowItemGenerations({ kind: 'user', text: 'x' } as V4FlowItem)).toEqual([])
  })
})
