// Local fixture only. The renderer request after the card click is the controlled race boundary.
import { readdirSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore as store } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { composerWindow } from '../../src/workbench/generationCanvas/nodes/composerBridgeTestUtils'
import { buildCatalogTaskRequest } from '../../src/workbench/generationCanvas/runner/catalogTaskActions'
import { resolveGenerationReferences } from '../../src/workbench/generationCanvas/runner/generationReferenceResolver'
import { matchApprovedRequest } from '../shared/canvas/approvedRequest'
import type { CanvasConsents } from '../../src/workbench/generationCanvas/runner/approvedCanvasRequest'
import { captureApprovedGenerationInputs } from '../../src/workbench/generationCanvas/runner/runProjectDelivery'
import { handOverShotsOp } from '../../src/workbench/capability/productionHandOverShotsOp'
import { createProjectSessionTestHarness } from '../../src/workbench/project/projectSessionTestHarness'
import { productionRunsRoot } from '../productionRun/productionRunPaths'
import { HAND_OVER_SHOTS_OP } from '../shared/contracts/canvasHandOver'
import type { CanvasConsentShot } from './appIntegrationCanvasShot'
import { createPendingSpendActions } from './appIntegrationSpendConfirm'
import { createCanvasHandOver } from './canvasHandOver'
import { now, OPERATION_ID, PROJECT_ID, receiptOfCanvasRun, resetSpendFixture, shotsDraft, spendWorld } from './agentPanelSpendConfirmTestUtils'

const bridge = vi.hoisted(() => ({ consent: vi.fn(), withdraw: vi.fn(), dispatch: vi.fn() }))
vi.mock('../../src/workbench/generationCanvas/runner/generationRunWaves', () => ({
  runGenerationNodesByPlan: bridge.dispatch,
}))

type Dispatch = {
  canvasConsents: CanvasConsents
  assertApprovedInputs: ReturnType<typeof captureApprovedGenerationInputs>
}
const fixtureImage = 'nomi-local://asset/project-1/assets/out.png'
const previous = store.getState()
afterEach(() => {
  store.setState({ nodes: previous.nodes, edges: previous.edges })
  for (const mock of Object.values(bridge)) mock.mockReset()
  vi.unstubAllGlobals()
  resetSpendFixture()
})

describe('local gesture evidence', () => {
  it.each(['reference', 'resolution', 'model'] as const)('refuses a changed %s before consent and sends the reviewed edit once', async field => {
    const session = createProjectSessionTestHarness()
    try {
      await session.open(PROJECT_ID)
      const world = spendWorld()
      const { repository, canvas, vendor } = world
      vendor.answer = async n => ({ id: 'video-' + n, kind: field === 'reference' ? 'image_to_video' : 'text_to_video', status: 'queued', assets: [] })
      await shotsDraft(world, [{ modelId: 'vid-model' }])
      const landed = world.renderer.nodeOf('shot-1')!
      const id = landed.nodeId
      vi.stubGlobal('window', composerWindow({
        'tasks.canvasConsent': bridge.consent,
        'tasks.canvasWithdraw': bridge.withdraw,
        'modelCatalog.listVendors': async () => [{ key: landed.vendor, enabled: true }],
        'modelCatalog.listModels': async () => [],
      }))
      const node: GenerationCanvasNode = {
        id, title: landed.shotId, kind: landed.kind, prompt: landed.prompt, position: { x: 0, y: 0 },
        meta: {
          ...landed.parameters, modelVendor: landed.vendor, modelKey: landed.modelKey,
          productionRunId: landed.runId, productionShotId: landed.shotId, productionCandidateRevision: landed.candidateRevision,
          parameterControls: [{ key: 'resolution', type: 'select', options: ['480p', '720p'], defaultValue: '480p' }],
        },
      }
      store.setState({ nodes: [node], edges: [] })
      const edited = field === 'reference' ? { ...node, references: [fixtureImage] }
        : field === 'model' ? { ...node, meta: { ...node.meta, modelKey: 'vid-model-b' } }
        : { ...node, meta: { ...node.meta, resolution: '720p' } }

      // Keep the real renderer consent API so each approved request is bound to its project.
      // Only the desktop IPC and batch scheduler are replaced in this windowless fixture.
      bridge.consent.mockImplementation(async (request: { projectId: string; shots: CanvasConsentShot[] }) =>
        canvas.runs.consent({ ...request, senderId: canvas.senderId }))
      bridge.dispatch.mockImplementation(async (plan: { waves: string[][] }, options: Dispatch) => {
        expect(plan.waves).toEqual([[id]])
        const { runRecordId, approved } = options.canvasConsents.get(id)!
        const graph = store.getState()
        options.assertApprovedInputs(graph, id, runRecordId)
        const current = graph.nodes.find(n => n.id === id)!
        const task = buildCatalogTaskRequest(current, {
          idempotencyKey: runRecordId, references: resolveGenerationReferences(current, graph),
        })
        const fill = matchApprovedRequest(approved, task.request)
        if (!fill) throw new Error('generation_input_changed')
        return canvas.runs.submit({
          projectId: PROJECT_ID, nodeId: id, runRecordId, fill,
          gesture: canvas.gesture, senderId: canvas.senderId,
        })
      })
      const requests: unknown[] = []
      const handover = createCanvasHandOver({
        runs: { read: (p, r) => repository.read(p, r), execute: (p, r, c) => repository.execute(p, r, c) },
        landShots: world.canvasLanding.landBeforeDispatch,
        subscribe: world.subscribe, now,
        requestRenderer: async (op, payload) => {
          if (op !== HAND_OVER_SHOTS_OP) throw new Error(op)
          requests.push(structuredClone(payload))
          if (requests.length === 1) store.setState({ nodes: [edited] })
          return handOverShotsOp(payload as Record<string, unknown>)
        },
      })
      const card = createPendingSpendActions({
        isProjectOpen: () => true, operations: world.operations, handOver: handover.handOver, now,
        runs: { read: (p, r) => repository.read(p, r), list: p => repository.list(p) },
      })
      const gesture = () => {
        const shown = world.pending()!
        expect(shown.shots.map(s => [s.shotId, s.nodeId])).toEqual([['shot-1', id]])
        const inputStamp = captureApprovedGenerationInputs([id]).inputStamp(id)!
        return { ...world.identityOf(shown), handOverRevision: shown.handOverRevision, shotIds: ['shot-1'], inputStamps: { 'shot-1': inputStamp } }
      }

      const original = gesture()
      expect(vendor.executes).toEqual([])
      // listRuns intentionally hides ordinary canvas runs. Count every durable run in this isolated project.
      const runIds = () => readdirSync(productionRunsRoot(world.root), { withFileTypes: true })
        .filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
      const count = () => runIds().length
      const before = count()
      expect(runIds()).toEqual([OPERATION_ID])
      const planBudget = () => repository.readBudgetLedger(PROJECT_ID, OPERATION_ID).entries
      const planBefore = planBudget()
      const ledger = () => world.run().generationPlan!.presentations!.at(-1)!.handOvers!
      const refused = () => {
        expect(bridge.consent).not.toHaveBeenCalled()
        expect(bridge.dispatch).not.toHaveBeenCalled()
        expect(vendor.executes).toHaveLength(0)
        expect(count()).toBe(before)
        expect(planBudget()).toEqual(planBefore)
        expect(ledger()).toMatchObject([{ shotId: 'shot-1', settled: { outcome: 'not_sent' } }])
        expect(ledger()[0]!.canvasRunId).toBeUndefined()
      }
      // The IPC can acknowledge a gesture even when the shot is refused. Check the durable outcome.
      await card.handOverShots(original)
      expect(requests).toMatchObject([{ shots: [{ shotId: 'shot-1', nodeId: id, inputStamp: original.inputStamps['shot-1'] }] }])
      expect(world.pending()?.shots).toMatchObject([
        { shotId: 'shot-1', offer: 'not_sent', failure: { kind: 'not_sent', code: 'generation_quote_changed' } },
      ])
      refused()
      const refreshed = gesture()
      expect(refreshed.handOverRevision).toBeGreaterThan(original.handOverRevision)
      expect(refreshed.inputStamps).not.toEqual(original.inputStamps)
      expect(await card.handOverShots(original)).toMatchObject({ ok: false, message: 'generation_quote_changed' })
      expect(requests).toHaveLength(1)
      refused()

      expect(await card.handOverShots(refreshed)).toMatchObject({ ok: true })
      expect(bridge.dispatch).toHaveBeenCalledTimes(1)
      await bridge.dispatch.mock.results[0]!.value
      expect(await card.handOverShots(refreshed)).toMatchObject({ ok: false })
      expect(requests).toHaveLength(2)
      expect(requests[1]).toMatchObject({ shots: [{ nodeId: id, inputStamp: refreshed.inputStamps['shot-1'] }] })
      expect(bridge.consent).toHaveBeenCalledTimes(1)
      expect(bridge.withdraw).not.toHaveBeenCalled()
      expect(world.sentShots()).toEqual(['shot-1'])
      expect(vendor.executes[0]!.request).toMatchObject({
        kind: field === 'reference' ? 'image_to_video' : 'text_to_video',
        extras: {
          nodeId: id, productionRunId: OPERATION_ID, productionShotId: 'shot-1',
          resolution: field === 'resolution' ? '720p' : '480p',
          modelKey: field === 'model' ? 'vid-model-b' : landed.modelKey,
          ...(field === 'reference' ? { referenceImages: [fixtureImage] } : {}),
        },
      })
      expect(count()).toBe(before + 1)
      expect(ledger().map(entry => entry.settled?.outcome)).toEqual(['not_sent', 'accepted'])
      const runId = ledger()[1]!.canvasRunId!
      expect(runIds()).toEqual([OPERATION_ID, runId].sort())
      expect(world.run(runId).jobs).toMatchObject([{ status: 'provider_accepted', providerTaskId: 'video-1' }])
      expect(repository.readApprovals(PROJECT_ID, runId)).toHaveLength(1)
      expect(receiptOfCanvasRun(world, runId)).toMatchObject({ decidedBy: 'human:gesture' })
      const budget = repository.readBudgetLedger(PROJECT_ID, runId)
      expect(budget.entries.filter(e => e.kind === 'reserve')).toMatchObject([{ amount: null }])
      expect(budget.entries.filter(e => e.kind === 'settle')).toEqual([])
      expect(planBudget()).toEqual(planBefore)
      expect(world.pending()).toBeUndefined()
    } finally {
      session.dispose()
    }
  })
})
