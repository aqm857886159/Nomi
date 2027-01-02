import { beforeEach, describe, expect, it, vi } from 'vitest'
import { verbToTransportCall } from '../../../../electron/agentLane/laneVerbTransport'
import { createPiGenerationTransportAdapterForTest } from '../../../../electron/capabilityCore/generationPlanning.testkit'
import { withFixedCatalog } from '../../../../electron/capabilityCore/generationFixedCatalog.testkit'
import { createGenerationPlanningHandler } from '../../../../electron/capabilityCore/mcpGenerationTools'
import { createInMemoryGenerationOperationStore } from '../../../../electron/capabilityCore/mcpGenerationOperationMemoryStore'
import { createModuleRegistry } from '../../../../electron/capabilityCore/moduleRegistry'
import type { ProjectLeaseV2 } from '../../../../electron/capabilityCore/projectLease'
import { createProductionGenerationOperationStore } from '../../../../electron/productionRun/productionGenerationOperationStore'
import { generationPlanInputSchema } from '../../../../electron/shared/agentCapabilities/generationPlanSchemas'
import type { GenerationInvocationContext } from '../../../../electron/shared/agentCapabilities/generationInvocationContext'
import { generateModelSchema } from '../../../../electron/shared/agentCapabilities/verbs/verbProjections'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { hasAgentStoryboardDesign, upsertAgentStoryboardDesign } from './agentStoryboardDesign'

const binding = { projectId: 'p', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }
const lease = { ...binding, version: 2 } as ProjectLeaseV2
vi.mock('../../project/projectCanvasReadSurface', () => ({
  withProjectAction: (action: (value: unknown) => unknown) => action({
    binding, signal: new AbortController().signal, assertCurrent: () => undefined,
  }),
}))
const ids = Array.from({ length: 12 }, (_, i) => i + 1)
const shot = (i: number) => 'shot-' + i
const card = (i: number) => 'card-' + i
const saved = (operationId: string, indices: number[]) => ({
  projectId: 'p', origin: { sourceDocument: { documentId: 'doc' } },
  generationPlan: { operationId, shots: indices.map(i => ({ shotId: shot(i), nodeId: card(i), candidate: { revision: 1 } })) },
})
const fixture = (pure = false) => {
  const runs = [saved('op-adfc', ids), saved('op-a4cb', [3])]
  const operations = createInMemoryGenerationOperationStore()
  const canvasRuns = runs.map(row => ({ ...row, origin: {} }))
  operations.canvasShots = createProductionGenerationOperationStore({} as never, { listRuns: () => (pure ? canvasRuns : runs) as never }).canvasShots
  const canvas = vi.spyOn(operations, 'present')
  if (pure) {
    const operation = { projectId: 'p', operationId: 'op-a4cb', state: 'submitted', shots: [{ shotId: shot(3) }] }
    vi.spyOn(operations, 'read').mockReturnValue(operation as never)
    canvas.mockReturnValue({ ...operation, presentationOutcome: { generating: [], removed: [], takenByCanvas: [],
      failedBeforeSending: [], undecided: [{ shotId: shot(3) }] } } as never)
  }
  const decision = vi.fn(async (_op: string, payload: unknown) => {
    const { designId, shotIds } = payload as { designId: string; shotIds?: string[] }
    return { status: 'presented', designId, shotIds: shotIds ?? [], decision: 'declined' }
  })
  const planning = createGenerationPlanningHandler(withFixedCatalog({
    registry: createModuleRegistry([]), operations,
    requestRenderer: async (op, payload) => {
      if (op !== 'storyboard.has-design') throw new Error(op)
      return hasAgentStoryboardDesign(payload as Record<string, unknown>)
    },
    requestRendererDecision: decision,
  }))
  const adapter = createPiGenerationTransportAdapterForTest(binding, { planning, leaseFor: () => lease })
  const generate = async (args: unknown, context?: GenerationInvocationContext) => {
    const transport = verbToTransportCall({ toolName: 'generate', toolCallId: 'call', args }, [])
    if (!transport || transport.lane !== 'generation') throw new Error('generate did not reach planning')
    return adapter.tryExecute(transport.call, new AbortController().signal, context)
  }
  return { decision, generate, canvas }
}

beforeEach(() => {
  const store = useWorkbenchStore.getState()
  store.hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
  store.hydrateStoryboardDesigns({})
  useGenerationCanvasStore.setState({ nodes: [], edges: [] })
  for (const designId of ['op-a4cb', 'op-adfc']) {
    const indices = designId === 'op-adfc' ? ids : [3]
    upsertAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId, initiator: 'agent', plan: {
      title: 'Same title', anchors: [], shots: indices.map((i, index) => ({
        index: index + 1, shotId: shot(i), shotKind: 'image', durationSec: 0, anchorIds: [], prompt: designId + ' ' + i,
      })),
    } })
  }
  useGenerationCanvasStore.setState({ nodes: ids.map(i => ({
    id: card(i), kind: 'image', title: 'Same title', result: { id: 'r-' + i, versionNo: 4 },
    meta: { storyboardDesignId: i === 3 ? 'op-a4cb' : 'op-adfc', shotId: shot(i), productionCandidateRevision: 8 },
  })) as never })
})

describe('generate by current card', () => {
  it('binds only the moved third card to the new plan and leaves all eleven others addressable', async () => {
    const { generate, decision, canvas } = fixture()
    expect(await generate({ shotIds: [card(3)] })).toMatchObject({ ok: true })
    expect(decision).toHaveBeenNthCalledWith(1, 'storyboard.present', expect.objectContaining({
      designId: 'op-a4cb', sourceDocumentId: 'doc', shotIds: ['shot-3'],
      presentationTargets: [{ shotId: 'shot-3', nodeId: 'card-3', prior: 8, resultId: 'r-3', versionNo: 4 }],
    }))
    const rest = ids.filter(i => i !== 3)
    expect(await generate({ shotIds: rest.map(card) })).toMatchObject({ ok: true })
    expect(decision).toHaveBeenNthCalledWith(2, 'storyboard.present', expect.objectContaining({
      designId: 'op-adfc', shotIds: rest.map(shot),
    }))
    expect(await generate({ operationId: 'op-adfc' })).toMatchObject({ ok: true })
    expect(decision.mock.calls[2][1]).toMatchObject({ designId: 'op-adfc', excludedShotIds: ['shot-3'] })
    expect(decision.mock.calls[2][1]).not.toHaveProperty('shotIds')
    expect(canvas).not.toHaveBeenCalled()
  })

  it('rejects all of a mixed plan, names each owner, and refuses stale or ambiguous addresses before offering', async () => {
    const { generate, decision, canvas } = fixture()
    expect(await generate({ shotIds: ['card-3', 'card-9'] })).toMatchObject({
      ok: false, message: expect.stringMatching(/card-3.*op-a4cb[\s\S]*card-9.*op-adfc/),
    })
    expect(await generate({ operationId: 'op-adfc', shotIds: ['shot-3'] })).toMatchObject({ ok: false })
    expect(await generate({ shotIds: ['shot-3'] })).toMatchObject({ ok: false })
    const nodes = useGenerationCanvasStore.getState().nodes
    useGenerationCanvasStore.setState({ nodes: [...nodes, { ...nodes[2], id: 'duplicate' }] })
    expect(await generate({ shotIds: ['card-3'] })).toMatchObject({ ok: false })
    expect(decision).not.toHaveBeenCalled()
    expect(canvas).not.toHaveBeenCalled()
  })

  it('checks a pure canvas candidate revision and resolves its owner before preview and presentation', async () => {
    useWorkbenchStore.getState().hydrateStoryboardDesigns({})
    const bind = (revision: number) => useGenerationCanvasStore.setState({ nodes: [{
      id: 'card-3', kind: 'image', meta: { productionRunId: 'op-a4cb', productionShotId: 'shot-3', productionCandidateRevision: revision },
    }] as never })
    bind(2)
    const { generate, decision, canvas } = fixture(true)
    expect(await generate({ shotIds: ['card-3'] })).toMatchObject({ ok: false })
    bind(1)
    const checkPresentation = vi.fn(async () => ({ ok: false as const, code: 'director_preview_pending' as const }))
    expect(await generate({ shotIds: ['card-3'] }, { checkPresentation })).toMatchObject({ ok: false, code: 'director_preview_pending' })
    expect(checkPresentation).toHaveBeenCalledWith('op-a4cb', ['shot-3'], ['card-3'])
    expect(canvas).not.toHaveBeenCalled()
    expect(await generate({ shotIds: ['card-3'] })).toMatchObject({ ok: true, result: { shots: ['shot-3'] } })
    expect(canvas.mock.calls[0].slice(0, 4)).toEqual(['p', 'op-a4cb', expect.any(String), ['shot-3']])
    expect(decision).not.toHaveBeenCalled()
  })

  it('preserves the selected document and forbids a model override or an external id-less call', async () => {
    const { generate, decision } = fixture()
    const storyboardTarget = { projectId: 'p', sourceDocumentId: 'doc', sourceDocumentRevision: 1, sourceDocumentContentHash: 'h',
      targetKind: 'storyboard' as const, requestId: 'u', plans: [{ id: 'op-adfc', title: 'A' }], designId: 'op-adfc', shotIds: ['shot-9'] }
    expect(await generate({ shotIds: ['card-2'] }, { storyboardTarget })).toMatchObject({ ok: false })
    expect(await generate({ shotIds: ['card-3'] }, { storyboardTarget })).toMatchObject({ ok: false })
    expect(decision).not.toHaveBeenCalled()
    expect(await generate({ shotIds: ['card-9'] }, { storyboardTarget })).toMatchObject({ ok: true })
    expect(decision).toHaveBeenCalledTimes(1)
    expect(generateModelSchema.safeParse({}).success).toBe(false)
    expect(generateModelSchema.safeParse({ shotIds: ['card-9'], force: true }).success).toBe(false)
    expect(generationPlanInputSchema.safeParse({ operation: 'present', shotIds: ['card-9'] }).success).toBe(false)
  })
})
