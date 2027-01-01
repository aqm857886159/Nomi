// 助手看过画布，改那一镜一次就写进去（nomi-collab #634）。
// 看和改走同一本「看过」账：`look_at_canvas` 真工具 → 模型真收到那段字（modelInput）→ `update_shots` 真工具落进文稿。
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createCanvasLaneTools } from '../../../../electron/agentLane/laneCanvasTools'
import { createLaneEditMemory } from '../../../../electron/agentLane/laneEditMemory'
import { createLaneExtendedDesktopPorts, type LaneExtendedDesktopPortsInput } from '../../../../electron/agentLane/laneExtendedDesktopPorts'
import { createModuleRegistry } from '../../../../electron/capabilityCore/moduleRegistry'
import { withFixedCatalog } from '../../../../electron/capabilityCore/generationFixedCatalog.testkit'
import { createPiGenerationTransportAdapterForTest } from '../../../../electron/capabilityCore/generationPlanning.testkit'
import { createInMemoryGenerationOperationStore } from '../../../../electron/capabilityCore/mcpGenerationOperationMemoryStore'
import { createGenerationPlanningHandler } from '../../../../electron/capabilityCore/mcpGenerationTools'
import type { ProjectLeaseV2 } from '../../../../electron/capabilityCore/projectLease'
import { projectCanvasRead } from '../../../../electron/shared/agentCapabilities/canvasRead'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { readCanvasReadSource } from '../../generationCanvas/agent/generationCanvasTools'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { hasAgentStoryboardDesign, patchAgentStoryboardDesign, readAgentStoryboardDesign } from './agentStoryboardDesign'
import { readAgentPricedOverview } from './exec/storyboardReceiptCosts'

const binding = { projectId: 'project-1', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }
vi.mock('../../project/projectCanvasReadSurface', () => ({
  withProjectAction: (action: (value: unknown) => unknown) => action({
    binding, signal: new AbortController().signal, assertCurrent: () => undefined,
  }),
}))

const lease = { ...binding, version: 2, keyId: 'k', algorithm: 'HMAC-SHA256', issuer: 'nomi-main', canonicalRootDigest: 'r',
  leasePrincipal: 'mcp:codex', sessionId: 'mcp-session:test', connectionNonce: 'n', manifestDigest: 'm', audience: 'nomi-mcp',
  issuedAt: '2026-10-05T00:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z', nonce: 'x', scopeSet: ['generation:create', 'generation:plan'],
  scopeHash: 'h', revocationEpoch: 0, mac: 'mac' } as ProjectLeaseV2

const renderer = async (op: string, payload: unknown): Promise<unknown> => {
  const data = payload as Record<string, unknown>
  if (op === 'storyboard.has-design') return hasAgentStoryboardDesign(data)
  if (op === 'storyboard.read-design') return readAgentStoryboardDesign(data)
  if (op === 'storyboard.patch-design') return patchAgentStoryboardDesign(data)
  throw new Error(`unexpected renderer op ${op}`)
}

const WORDS = '慢慢流下来'
const NEXT = '咖啡慢慢流下来，杯子旁边放一把银色小勺子'
const LONG = `${'清晨的厨房里，手冲壶的细水流沿着滤纸边缘一圈一圈地绕下去，'.repeat(3)}热气往上走`

const designs = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc ?? []
const row = () => (designs()[0]!.plan as StoryboardPlan).shots[1]!

/** 两镜的方案 + 画布上两张卡（卡上的字默认就是那一行的字）。 */
function film(words = WORDS, card = words) {
  const plan: StoryboardPlan = { title: '咖啡', anchors: [], shots: [1, 2].map((index) => ({
    index, shotId: `s${index}`, shotKind: 'image' as const, durationSec: 3, anchorIds: [],
    prompt: index === 2 ? words : '晨光手冲', params: { aspect_ratio: '16:9' },
  })) }
  useWorkbenchStore.getState().hydrateStoryboardDesigns({ doc: [{ id: 'design', documentId: 'doc', title: '咖啡', plan,
    committed: true, status: 'committed', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
  useGenerationCanvasStore.getState().restoreSnapshot({ edges: [], groups: [], selectedNodeIds: [], nodes: [1, 2].map((index) => ({
    id: `coffee-${index}`, kind: 'image' as const, categoryId: 'shots', title: `第 ${index} 张`,
    prompt: index === 2 ? card : '晨光手冲', position: { x: index * 400, y: 0 },
    meta: { storyboardDesignId: 'design', shotId: `s${index}` },
  })) })
}

function assistant() {
  const planning = createGenerationPlanningHandler(withFixedCatalog({
    registry: createModuleRegistry([{ moduleId: 'generation.single-shot', version: '1.0.0', inputKinds: ['text'], outputKinds: ['image'],
      modes: ['text-to-image'], parameterSchema: {}, assetInputSchema: {},
      providers: [{ providerId: 'apimart', models: [{ modelId: 'gpt-image-2', modes: ['text-to-image'], parameterSchema: {},
        capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } }] }] }]),
    operations: createInMemoryGenerationOperationStore(), requestRenderer: renderer, now: () => '2026-10-05T00:00:00.000Z' }))
  const generation = createPiGenerationTransportAdapterForTest(binding, { planning, leaseFor: () => lease })
  const memory = createLaneEditMemory(binding)
  const ports = createLaneExtendedDesktopPorts({ binding, memory, generation: () => generation,
    context: () => ({ approvalPolicy: { mode: 'direct' }, admissionSurface: 'document', availableModels: [],
      storyboardTarget: { projectId: binding.projectId, sourceDocumentId: 'doc', sourceDocumentRevision: 1,
        sourceDocumentContentHash: 'hash', targetKind: 'storyboard', requestId: 'turn', plans: [{ id: 'design', title: '咖啡' }] } }),
    receipts: { read: () => null },
  } as unknown as LaneExtendedDesktopPortsInput)
  const canvas = createCanvasLaneTools({
    read: async () => projectCanvasRead(readCanvasReadSource()),
    readPricedOverview: async () => readAgentPricedOverview({ documentId: 'doc' }),
    write: async () => { throw new Error('read only') },
  })
  const tools = [...canvas, ...ports.tools].map(memory.watch)
  const messages: { role: string; toolCallId: string; content: unknown }[] = []
  memory.modelInput('thread', messages)
  let seq = 0
  async function call(toolName: string, args: Record<string, unknown>) {
    const id = `call-${++seq}`
    const signal = new AbortController().signal
    const writes = toolName === 'update_shots'
    if (writes) {
      await ports.toolLifecycle.prepare({ toolName, args, toolCallId: id }, signal)
      await ports.toolLifecycle.approved({ toolName, args, toolCallId: id }, async () => undefined,
        { turnId: 'turn' } as Parameters<typeof ports.toolLifecycle.approved>[2])
    }
    const result = await tools.find((tool) => tool.name === toolName)!.execute(args, { signal, toolCallId: id })
    if (writes) ports.toolLifecycle.settled({ toolName, args, toolCallId: id })
    const text = result.ok ? result.text : JSON.stringify(result.failure)
    // 模型下一次开口时，这段字才算真的到了它眼前。
    messages.push({ role: 'toolResult', toolCallId: id, content: [{ type: 'text', text }] })
    memory.modelInput('thread', messages)
    return { ok: result.ok, text }
  }
  return {
    look: (nodeIds?: string[]) => call('look_at_canvas', nodeIds ? { nodeIds } : {}),
    edit: (item: Record<string, unknown>) => call('update_shots', { operationId: 'design', items: [{ shotId: 's2', ...item }] }),
  }
}

const UNSEEN = 'You have not seen this yet'

beforeEach(() => {
  useWorkbenchStore.getState().hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
})

describe('看过画布、那一格印全了：第一次就写进去', () => {
  it.each([
    ['字', { prompt: NEXT }, () => expect(row().prompt).toBe(NEXT)],
    ['比例', { aspectRatio: '9:16' }, () => expect(row().params?.aspect_ratio).toBe('9:16')],
    ['时长', { durationSec: 5 }, () => expect(row().durationSec).toBe(5)],
  ] as const)('改%s', async (_name, patch, written) => {
    film()
    const helper = assistant()
    await helper.look()
    const reply = await helper.edit(patch)
    expect(reply.text).not.toContain(UNSEEN)
    expect(reply.ok, reply.text).toBe(true)
    written()
  })

  it('只点名读过这张卡（没有方案那几行）也认得出是哪一镜', async () => {
    film(LONG)
    const helper = assistant()
    await helper.look(['coffee-2'])
    const reply = await helper.edit({ prompt: NEXT })
    expect(reply.text).not.toContain(UNSEEN)
    expect(row().prompt).toBe(NEXT)
  })
})

describe('没看全、或者看过以后变了：照旧先给它看，什么都不写', () => {
  it('词超过总表印得下的长度', async () => {
    film(LONG)
    const helper = assistant()
    await helper.look()
    const reply = await helper.edit({ prompt: NEXT })
    expect(reply.ok, reply.text).toBe(true)
    expect(reply.text).toContain(UNSEEN)
    expect(reply.text).toContain(LONG)
    expect(row().prompt).toBe(LONG)
  })

  it('看过以后他自己改了这一镜的字', async () => {
    film()
    const helper = assistant()
    await helper.look()
    const plan = designs()[0]!.plan as StoryboardPlan
    useWorkbenchStore.getState().setStoryboardPlan({ ...plan, shots: [plan.shots[0]!, { ...plan.shots[1]!, prompt: '他自己写的' }] }, 'doc', 'design')
    const reply = await helper.edit({ prompt: NEXT })
    expect(reply.text).toContain('他自己写的')
    expect(row().prompt).toBe('他自己写的')
  })

  it('卡上的字和分镜那一行不一样', async () => {
    film(WORDS, '卡上手改过的字')
    const helper = assistant()
    await helper.look()
    await helper.look(['coffee-2'])
    const reply = await helper.edit({ prompt: NEXT })
    expect(reply.ok, reply.text).toBe(true)
    expect(reply.text).toContain(UNSEEN)
    expect(row().prompt).toBe(WORDS)
  })
})
