// 「先生成这镜」：排队中的一镜只在原批次里往前挪，不另发一次。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { confirmAndRunNode } from './generationRunController'
import { runGenerationNodesByPlan } from './generationRunWaves'
import { planCanvasGenerationScope } from './generationScopeFacts'
import { useGenerationQueueStore } from './generationQueueStore'
import { jumpQueuedNode, readQueuedSendState } from './queueJump'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import type { ProjectBinding } from '../../../../electron/shared/projectBinding'

vi.mock('../../api/taskApi', () => ({
  canvasOpenRuns: vi.fn(async () => []),
  withdrawCanvasShots: vi.fn(async () => {}),
  releaseCanvasShotRun: vi.fn(async () => {}),
}))

let projectSession: ProjectSessionTestHarness
let target: ProjectBinding
beforeEach(async () => {
  projectSession = createProjectSessionTestHarness()
  target = await projectSession.open('project-test')
})
afterEach(() => projectSession.dispose())

/** 假供应商：每一笔都压着，`release` 一笔放一笔。 */
function heldVendor() {
  const sent: string[] = []
  const held = new Map<string, () => void>()
  const executor = async (node: GenerationCanvasNode) => {
    sent.push(node.id)
    await new Promise<void>((resolve) => held.set(node.id, resolve))
    return [{ id: node.id, type: 'image', url: `https://example.com/${node.id}.png`, createdAt: 1 } as GenerationNodeResult] as const
  }
  const release = (id: string) => { held.get(id)!(); held.delete(id) }
  return { sent, held, executor, release }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

function batch(count: number, edges: (ids: string[]) => GenerationCanvasEdge[] = () => []) {
  const store = useGenerationCanvasStore.getState()
  const ids = Array.from({ length: count }, (_, index) => store.addNode({ kind: 'image', prompt: `镜头 ${index + 1}` }).id)
  const plan = planCanvasGenerationScope('group', ids, { nodes: useGenerationCanvasStore.getState().nodes, edges: edges(ids) })
  const vendor = heldVendor()
  const done = runGenerationNodesByPlan(plan, { target, executor: vendor.executor, concurrency: 6 })
  const drain = async () => {
    while (vendor.held.size) { for (const id of [...vendor.held.keys()]) vendor.release(id); await settle() }
    return done
  }
  return { ids, vendor, drain }
}

describe('先生成这镜', () => {
  it('8 镜 2 排队：挪第 8 镜，它排在第 7 镜前面发；连点和走发送口都不多发，一共 8 次、在途不超过 6', async () => {
    const { ids, vendor, drain } = batch(8)
    await settle()
    expect(vendor.sent).toEqual(ids.slice(0, 6))
    expect([readQueuedSendState(ids[6]!), readQueuedSendState(ids[7]!)]).toEqual(['wait', 'jump'])

    jumpQueuedNode(ids[7]!)
    jumpQueuedNode(ids[7]!)
    await expect(confirmAndRunNode(ids[7]!, { initiator: 'user' })).resolves.toBe('nothing-to-run')
    await settle()
    expect(vendor.sent).toHaveLength(6)
    expect([readQueuedSendState(ids[6]!), readQueuedSendState(ids[7]!)]).toEqual(['jump', 'wait'])

    vendor.release(ids[0]!)
    await settle()
    expect(vendor.sent[6]).toBe(ids[7])
    expect(vendor.held.size).toBe(6)
    const result = await drain()
    expect(vendor.sent).toEqual([...ids.slice(0, 6), ids[7], ids[6]])
    expect(result.skipped).toEqual([])
  })

  it('在等上游出图的挪不了：上游那一波没出完，下游是「排队中」', async () => {
    const { ids, vendor, drain } = batch(3, (all) => [{ id: 'e', source: all[0]!, target: all[2]!, mode: 'first_frame' } as GenerationCanvasEdge])
    await settle()
    expect(vendor.sent).toEqual([ids[0], ids[1]])
    expect(readQueuedSendState(ids[2]!)).toBe('wait')
    jumpQueuedNode(ids[2]!)
    expect((await drain()).skipped).toEqual([])
    expect(vendor.sent).toEqual(ids)
  })

  it.each([[6, 7], [7, 6]])('第 %s 个给第 %s 个当首帧（从 0 数），挪一下别的排队镜头：谁都不报「接在后面没生成」', async (source, after) => {
    const { ids, vendor, drain } = batch(9, (all) => [{ id: 'e', source: all[source]!, target: all[after]!, mode: 'first_frame' } as GenerationCanvasEdge])
    await settle()
    expect(readQueuedSendState(ids[after]!)).toBe('wait')
    expect(readQueuedSendState(ids[8]!)).toBe('jump')
    jumpQueuedNode(ids[8]!)
    const result = await drain()
    expect(result.skipped).toEqual([])
    expect(vendor.sent.indexOf(ids[8]!)).toBe(6)
    expect(vendor.sent.indexOf(ids[source]!)).toBeLessThan(vendor.sent.indexOf(ids[after]!))
    expect(vendor.sent).toHaveLength(9)
  })

  it('挪完马上停掉：没发出的两镜一镜都不发，停了 2 个', async () => {
    const { ids, vendor, drain } = batch(8)
    await settle()
    jumpQueuedNode(ids[7]!)
    const { entries, cancelBatchRemaining } = useGenerationQueueStore.getState()
    expect(cancelBatchRemaining(entries.find((entry) => entry.nodeId === ids[7])!.batchId)).toBeGreaterThanOrEqual(2)
    const result = await drain()
    expect(vendor.sent).toHaveLength(6)
    expect(result.skipped.map((entry) => entry.nodeId).sort()).toEqual([ids[6], ids[7]].sort())
  })
})
