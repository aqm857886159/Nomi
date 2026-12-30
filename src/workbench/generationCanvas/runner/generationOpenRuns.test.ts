import i18n from '../../../i18n'
import { normalizeCatalogTaskResults } from './catalogTaskResultParse'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { recoverNodeResult } from './recoverTaskActions'
import { useWorkbenchStore } from '../../workbenchStore'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { confirmAndRunNode } from './generationRunController'
import { sampleByTaskId } from '../model/sampleFacts'
import { batchPlacement } from '../components/batchPlacement'
import { confirmAndRunPlan } from '../components/batchPlanPreview'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useGenerationQueueStore } from './generationQueueStore'
import { useSpendConfirmStore } from '../spend/spendConfirm'
import * as madeWith from '../spend/nodeMadeWith'
import { createProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import { encodeStructuredErrorMessage } from '../../../../electron/vendor/vendorHttp'
import { planOfWaves } from './generationScopeTestPlans.testkit'
import { productionRunApi } from '../../production/productionRunApi'
import { resetCatalogStoreForTests, seedModelCatalogForTests } from '../../../config/modelCatalogCache'
const calls = vi.hoisted(() => ({ poll: vi.fn(), open: vi.fn(), execute: vi.fn(), consent: vi.fn(), notify: vi.fn(), hosting: vi.fn() }))
vi.mock('./approvedCanvasRequest', async importOriginal => ({
  ...await importOriginal<typeof import('./approvedCanvasRequest')>(),
  ...(await import('./approvedCanvasRequestTestUtils')).approvalsForTest,
}))
vi.mock('../../api/taskApi', () => ({ canvasResendDecide: (input: Parameters<typeof import('../../api/canvasResendDecideTestUtils').canvasResendDecideLikeMain>[0]) => import('../../api/canvasResendDecideTestUtils').then(fake => fake.canvasResendDecideLikeMain(input)), canvasOpenRuns: calls.open, pollCanvasShotRun: calls.poll, fetchWorkbenchTaskResultByVendor: vi.fn(), consentCanvasShots: calls.consent, withdrawCanvasShots: vi.fn(), releaseCanvasShotRun: vi.fn(async () => undefined) }))
vi.mock('./generationNodeExecutor', () => ({ generationNodeExecutor: calls.execute }))
vi.mock('./nodeModelHealth', () => ({ recordNodeModelFailure: vi.fn(), recordNodeModelSuccess: vi.fn() }))
vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: () => ({ projects: {} }) }))
vi.mock('../../../ui/notificationPolicy', async original => ({ ...await original<typeof import('../../../ui/notificationPolicy')>(), notify: calls.notify }))
let session: ReturnType<typeof createProjectSessionTestHarness>
const store = () => useGenerationCanvasStore.getState()
const add = (meta?: Record<string, unknown>) => {
 const node = store().addNode({ kind: 'image', prompt: 'same shot', meta })
 store().appendNodeRun(node.id, { id: 'original', status: 'recoverable', projectId: 'project-a' })
 store().setNodeStatus(node.id, 'recoverable')
 return node.id
}
beforeEach(async () => {
 vi.clearAllMocks(); calls.hosting.mockResolvedValue({allowed:true,needsConfirmation:false}); calls.poll.mockReset(); calls.open.mockReset().mockResolvedValue([])
 calls.execute.mockReset().mockImplementation(async node => [{ id: 'result-' + node.id, type: 'image', url: 'https://fixture.invalid/image.png', createdAt: 1 }])
 calls.consent.mockReset().mockImplementation(async ({ shots }) => shots.map((shot: { runRecordId: string }) => 'canvas-' + shot.runRecordId))
 session = createProjectSessionTestHarness(); await session.open('project-a')
 resetCatalogStoreForTests()
 seedModelCatalogForTests({
   ok: true,
   counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 1 },
   byKind: [],
   issues: [],
 } as Parameters<typeof seedModelCatalogForTests>[0], [
   {
     kind: 'image',
     requiredMode: 'text_to_image',
     options: [{ vendor: 'acme', modelKey: 'img-model', label: 'img-model', value: 'img-model', kind: 'image' }],
   },
 ])
 store().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
 useGenerationQueueStore.setState({ entries: [], batches: {} })
 vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockResolvedValue(true)
})
afterEach(() => { resetCatalogStoreForTests(); session.dispose(); vi.restoreAllMocks() })
it('a saved recovery card without an open marker asks before the next paid click and stays retrievable on decline', async () => {
 const node = store().addNode({ kind: 'image', prompt: 'saved order' })
 store().appendNodeRun(node.id, { id: 'legacy', status: 'recoverable', projectId: 'project-a', taskId: 'saved-task' })
 store().setNodeStatus(node.id, 'recoverable')
 const before = structuredClone(store().nodes.find(value => value.id === node.id))
 const request = vi.mocked(useSpendConfirmStore.getState().requestConfirm).mockResolvedValue(false)
 expect(await confirmAndRunNode(node.id, { initiator: 'user' })).toBe('declined')
 expect(request).toHaveBeenCalledOnce()
 expect(calls.execute).not.toHaveBeenCalled()
 expect(store().nodes.find(value => value.id === node.id)).toEqual(before)
})

it.each([
 { runRecordId: 'original', hasTaskId: true, recoverable: true },
 { runRecordId: 'original', hasTaskId: false, recoverable: false },
 { runRecordId: 'older', hasTaskId: true, recoverable: false },
])('the resend prompt only recommends retrieval for the same accepted task ($runRecordId, $hasTaskId)', async ({ runRecordId, hasTaskId, recoverable }) => {
 const node = store().addNode({ kind: 'image', prompt: 'slow order' })
 store().appendNodeRun(node.id, { id: 'original', status: 'recoverable', projectId: 'project-a', taskId: 'accepted-task', startedAt: 2 })
 store().setNodeStatus(node.id, 'recoverable')
 calls.open.mockResolvedValue([{ nodeId: node.id, runId: 'canvas-' + runRecordId, runRecordId, startedAt: 1, reason: 'in_flight', hasTaskId }])
 const request = vi.mocked(useSpendConfirmStore.getState().requestConfirm).mockResolvedValue(false)
 expect(await confirmAndRunNode(node.id, { initiator: 'user' })).toBe('declined')
 const message = recoverable ? i18n.t('generationCommon.spend.resend.unretrieved') : i18n.t('generationCommon.spend.resend.unknown')
 expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message }))
 expect(calls.execute).not.toHaveBeenCalled()
 expect(store().nodes.find(item => item.id === node.id)?.runs?.[0]).toMatchObject({ id: 'original', status: 'recoverable', taskId: 'accepted-task' })
})

it('F3/F12: opening confirmation changes neither the original runs nor the free recovery state', async () => {
 vi.mocked(useSpendConfirmStore.getState().requestConfirm).mockResolvedValue(false)
 const id = add(); const before = structuredClone(store().nodes.find(node => node.id === id)!)
 calls.open.mockResolvedValue([{ nodeId: id, runId: 'canvas-original', runRecordId: 'original', startedAt: 1, reason: 'in_flight', hasTaskId: false }])
 await confirmAndRunNode(id, { initiator: 'user' })
 expect(calls.execute).not.toHaveBeenCalled()
 expect(store().nodes.find(node => node.id === id)).toEqual(before)
 expect(useSpendConfirmStore.getState().requestConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: i18n.t('generationCommon.spend.resend.waiting') }))
})
it('F4: continuation still sends when the host reports that the old Run has already finished', async () => {
 const id = add()
 await confirmAndRunNode(id, { initiator: 'user', resend: true })
 expect(calls.execute).toHaveBeenCalledOnce()
 expect(store().nodes.find(node => node.id === id)?.status).toBe('success')
})
it('F9: Agent acknowledgements do not bypass an open request', async () => {
 const id = add();const runs = structuredClone(store().nodes.find(node => node.id === id)?.runs)
 calls.open.mockResolvedValue([{ nodeId: id, runId: 'canvas-original', runRecordId: 'original', startedAt: 1, reason: 'in_flight', hasTaskId: true }])
 await expect(confirmAndRunNode(id, { initiator: 'agent' })).rejects.toMatchObject({ code: 'node_generation_in_flight' })
 expect(calls.execute).not.toHaveBeenCalled();expect(store().nodes.find(node => node.id === id)?.runs).toEqual(runs)
})
it.each(['in_flight', 'unretrieved'])('F6: batch confirmation excludes %s targets from cost rows and consent', async reason => {
 // 本地还当它空闲（可找回的本地态生成范围早就不给勾）、主进程那边它的出价还开着：这道兜底认主进程。
 const id = store().addNode({ kind: 'image', prompt: 'same shot' }).id;const other = store().addNode({ kind: 'image', prompt: 'other' }).id
 calls.open.mockImplementation(async ({ nodeId }) => nodeId === other ? [] : [{ nodeId: id, runId: 'canvas-original', runRecordId: 'original', startedAt: 1, reason, jobId: 'paid', hasTaskId: false }])
 await confirmAndRunPlan(planOfWaves([[id, other]]), { placement: batchPlacement({ kind: 'selection', nodeIds: [id, other] }), initiator: 'user' })
 expect(calls.consent.mock.calls[0][0].shots.map((shot: { nodeId: string }) => shot.nodeId)).toEqual([other])
 expect(calls.execute.mock.calls.map(([node]) => node.id)).toEqual([other])
 expect(calls.notify.mock.calls.some(([note]) => note.reason === 'generation-failed')).toBe(false)
 expect(calls.notify.mock.calls.find(([note]) => note.reason === 'generation-skipped')?.[0]).toMatchObject({ type: 'info' })
})
it('F8: two clicks while preflight is still pending produce one new intent', async () => {
 const id = add(); let release!: (value: never[]) => void
 calls.open.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
 const first = confirmAndRunNode(id, { initiator: 'user' });const second = confirmAndRunNode(id, { initiator: 'user' })
 await vi.waitFor(() => expect(release).toBeTypeOf('function'))
 release([]);await Promise.all([first, second]);expect(calls.execute).toHaveBeenCalledOnce()
})
it('F12: a host admission race withdraws the refused record and restores recovery before asking', async () => {
 vi.mocked(useSpendConfirmStore.getState().requestConfirm).mockResolvedValue(false)
 const id = add();const runs = structuredClone(store().nodes.find(node => node.id === id)?.runs)
 calls.open.mockResolvedValueOnce([]).mockResolvedValue([{ nodeId: id, runId: 'canvas-original', runRecordId: 'original', startedAt: 1, reason: 'in_flight', hasTaskId: true }])
 calls.execute.mockRejectedValueOnce(new Error(encodeStructuredErrorMessage({ code: 'node_generation_in_flight', reason: 'in_flight' }, 'node_generation_in_flight')))
 await confirmAndRunNode(id, { initiator: 'user' })
 const node = store().nodes.find(value => value.id === id)!
 expect(node.runs).toEqual(runs);expect(node.status).toBe('recoverable');expect(node.error).toBeUndefined()
 expect(useGenerationQueueStore.getState().entries.every(entry => entry.state === 'cancelled')).toBe(true)
 expect(useSpendConfirmStore.getState().requestConfirm).toHaveBeenCalledOnce()
})

// 2026-12-07 付费找回 PR0：主进程的判定按那一笔自己的记录号写进那一条记录（不新增、不丢记录），卡片从记录算；不再只改显示。
it.each(['in_flight', 'needs_reconcile'] as const)('F12: repairing a stale running card for %s writes the host verdict into that same record', async reason => {
 vi.mocked(useSpendConfirmStore.getState().requestConfirm).mockResolvedValue(false)
 const id = add();store().setNodeStatus(id, 'running')
 const [before] = structuredClone(store().nodes.find(node => node.id === id)!.runs!)
 calls.open.mockResolvedValue([{ nodeId: id, runId: 'canvas-original', runRecordId: 'original', startedAt: 1, reason, hasTaskId: false }])
 await confirmAndRunNode(id, { initiator: 'user' })
 const node = store().nodes.find(value => value.id === id)!
 expect(node.runs).toHaveLength(1)
 expect(node.runs![0]).toMatchObject({ id: before!.id, projectId: before!.projectId, startedAt: before!.startedAt, status: reason === 'in_flight' ? 'recoverable' : 'error' })
 if (reason === 'needs_reconcile') expect(node.runs![0]!.error).toContain('submission-unknown')
 expect(node.status).toBe(reason === 'in_flight' ? 'recoverable' : 'error')
 expect(calls.execute).not.toHaveBeenCalled()
 expect(useSpendConfirmStore.getState().requestConfirm).toHaveBeenCalledOnce()
})

it('F4: late result after acknowledged resend changes neither the current card nor its timeline', async () => {
 const id = add()
 const timeline = vi.spyOn(useWorkbenchStore.getState(), 'reconcileTimelineForUpdatedNodes').mockImplementation(() => undefined)
 let finish!: (value: unknown) => void
 calls.execute.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
 const old = confirmAndRunNode(id, { initiator: 'user' })
 await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledOnce())
 const outstanding = store().nodes.find(node => node.id === id)!.runs![0]!.id
 calls.open.mockResolvedValue([{ nodeId: id, runId: `canvas-${outstanding}`, runRecordId: outstanding, startedAt: 1, reason: 'in_flight', hasTaskId: true }])
 await confirmAndRunNode(id, { initiator: 'user', resend: true })
 const current = store().nodes.find(node => node.id === id)!.result!
 finish([{ id: 'late-old-result', type: 'image', url: 'https://fixture.invalid/old.png', createdAt: 1 }])
 await old
 expect(store().nodes.find(node => node.id === id)?.result?.id).toBe(current.id)
 expect(timeline.mock.calls.map(([, result]) => result?.id)).toEqual([current.id])
})

it.each(['success', 'failed', 'query-error', 'running'] as const)('F4: outstanding free query cannot overwrite a later acknowledged result or its status (%s)', async outcome => {
 const id = add({ vendor: 'acme', modelVendor: 'acme', modelKey: 'img-model' })
 let finish!: (value: unknown) => void
 calls.poll.mockImplementationOnce(() => new Promise((resolve, reject) => { finish = outcome === 'query-error' ? reject : resolve })).mockResolvedValueOnce(null)
 const retrieval = recoverNodeResult(id, withProjectAction(project => project)!)
 await vi.waitFor(() => expect(calls.poll).toHaveBeenCalledOnce())
 calls.open.mockResolvedValue([{ nodeId: id, runId: 'canvas-original', runRecordId: 'original', startedAt: 1, reason: 'in_flight', hasTaskId: true }])
 await confirmAndRunNode(id, { initiator: 'user', resend: true })
 const current = store().nodes.find(node => node.id === id)!.result!
 finish(outcome === 'query-error' ? new Error('old query failed') : { id: 'old-task', kind: 'text_to_image', status: outcome === 'success' ? 'succeeded' : outcome, assets: [{ type: 'image', url: 'nomi-local://asset/project-a/assets/old.png' }], raw: {} })
 await retrieval
 expect(store().nodes.find(node => node.id === id)?.result?.id).toBe(current.id)
 expect(store().nodes.find(node => node.id === id)?.status).toBe('success')
})

it('G1/G5/G10: explicit resend asks with an empty host and cancellation writes nothing', async () => {
 const id = add(); const before = structuredClone(store().nodes.find(node => node.id === id))
 const request = vi.mocked(useSpendConfirmStore.getState().requestConfirm).mockResolvedValue(false)
 const outcome = await confirmAndRunNode(id, { initiator: 'user', resend: true })
 expect(request).toHaveBeenCalledWith(expect.objectContaining({ kind: 'generation', title: i18n.t('generationCommon.spend.resend.title.image'), message: i18n.t('generationCommon.spend.resend.waiting'), confirmLabel: i18n.t('generationCommon.observability.action.releaseRegenerate.main'), cancelLabel: i18n.t('common.cancel') }))
 expect(calls.open).toHaveBeenCalledOnce();expect(outcome).toBe('declined'); expect(calls.execute).not.toHaveBeenCalled();expect(store().nodes.find(node => node.id === id)).toEqual(before)
})
it('G1/G8: the existing spend card owns the entire pending click and one confirmation sends once', async () => {
 const id = add(); let decide!: (ok: boolean) => void
 const request = vi.mocked(useSpendConfirmStore.getState().requestConfirm).mockImplementation(() => new Promise(resolve => { decide = resolve }))
 calls.open.mockResolvedValue([{ nodeId:id, runId:'canvas-original',runRecordId:'original',startedAt:1, reason:'in_flight', hasTaskId:false }])
 const first = confirmAndRunNode(id, { initiator:'user' })
 await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
 await confirmAndRunNode(id, { initiator:'user', resend:true });expect(request).toHaveBeenCalledOnce();expect(calls.execute).not.toHaveBeenCalled()
 decide(true);await first;expect(calls.execute).toHaveBeenCalledOnce()
})
it('G7: release failure is visible and preserves the card for a later retry', async () => {
 const id=add();const before=structuredClone(store().nodes.find(node=>node.id===id))
 calls.open.mockResolvedValue([{nodeId:id,runId:'canvas-original',runRecordId:'original',startedAt:1,jobId:'old-job',reason:'needs_reconcile',hasTaskId:false}])
 const read = vi.spyOn(productionRunApi, 'read').mockResolvedValue({ runId: 'old', revision: 3 } as never)
 const command = vi.spyOn(productionRunApi, 'command').mockRejectedValueOnce(new Error('cannot release')).mockResolvedValue({ run: { runId: 'old', revision: 4 }, events: [] } as never)
 await confirmAndRunNode(id,{initiator:'user',resend:true})
 // 卡片还在：同一条记录，带着主进程「结果不明」的判定，等下一次放行重发。
 expect(calls.execute).not.toHaveBeenCalled();expect(store().nodes.find(node=>node.id===id)?.runs?.map(run=>run.id)).toEqual(before?.runs?.map(run=>run.id))
 expect(store().nodes.find(node=>node.id===id)?.runs?.[0]?.error).toContain('submission-unknown')
 expect(calls.notify).toHaveBeenCalledWith(expect.objectContaining({message:i18n.t('generationCommon.observability.releaseConfirm.failed')}))
 // 只放行主进程判定里列出的那一笔，带着它的号。
 expect(command.mock.calls[0]?.[2]).toMatchObject({ type: 'job.reconcile', payload: { jobId: 'old-job', outcome: 'user_checked_abandon', resendDecisionId: expect.stringMatching(/^test-decision-/) } })
 calls.open.mockResolvedValue([])
 await confirmAndRunNode(id,{initiator:'user',resend:true});expect(calls.execute).toHaveBeenCalledOnce()
 expect(read).toHaveBeenCalled()
})
it('G9: admission races may ask once more but never loop or turn a machine refusal into a card', async () => {
 const id=add();calls.open.mockResolvedValue([{nodeId:id,runId:'canvas-original',runRecordId:'original',startedAt:1,reason:'in_flight',hasTaskId:false}])
 calls.execute.mockRejectedValue(new Error(encodeStructuredErrorMessage({code:'node_generation_in_flight',reason:'in_flight'},'node_generation_in_flight')))
 await confirmAndRunNode(id,{initiator:'user'})
 expect(calls.execute).toHaveBeenCalledTimes(2);expect(useSpendConfirmStore.getState().requestConfirm).toHaveBeenCalledTimes(2)
})

 it('G6: resend card has no per-run hosting disclosure', async () => {
  const id=add();calls.open.mockResolvedValue([{nodeId:id,runId:'canvas-original',runRecordId:'original',startedAt:1,reason:'in_flight',hasTaskId:false}])
   await confirmAndRunNode(id,{initiator:'user'})
  expect(useSpendConfirmStore.getState().requestConfirm).toHaveBeenCalledOnce()
  expect(vi.mocked(useSpendConfirmStore.getState().requestConfirm).mock.calls[0]?.[0]).not.toHaveProperty('hostingDisclosure')
  expect(calls.execute).toHaveBeenCalledOnce()
 })
 it('G5: missing dependencies decline before any disclosure or spend decision', async () => {
  const id=add();await confirmAndRunNode(id,{initiator:'user',resend:true,prepareDependencies:()=>true})
  expect(calls.hosting).not.toHaveBeenCalled();expect(useSpendConfirmStore.getState().requestConfirm).not.toHaveBeenCalled();expect(calls.execute).not.toHaveBeenCalled()
 })

function sampleWithSwitchableConnection() {
  const meta = { modelVendor: 'apimart', modelKey: 'doubao-seedance-2.5-sample', archetype: { id: 'seedance-2.5-apimart-sample', modeId: 't2v' } }
  const node = store().addNode({ kind: 'video', prompt: '灯塔', meta })
  const show = (modelVendor: string) => {
    const [draft] = normalizeCatalogTaskResults({
      id: 'draft', kind: 'text_to_video', status: 'succeeded', raw: {},
      assets: [{ type: 'video', url: 'draft.mp4' }],
      provenance: { provider: 'apimart', timestamp: Date.now(), params: { extras: { ...meta, modelVendor } } },
    }, node)
    store().updateNode(node.id, { result: draft, history: [draft], status: 'success' })
    expect(sampleByTaskId(store().nodes.find(n => n.id === node.id)!, 'draft')?.vendorKey).toBe(modelVendor)
  }
  show('apimart')
  return { node, show }
}

it('样片转正片在确认期间换成同号的另一条连接，不能用新来源执行', async () => {
  const { node, show } = sampleWithSwitchableConnection()
  const swap = vi.fn(async () => show('apimart--other'))
  const outcome = await confirmAndRunNode(node.id, {
    sampleFinal: { draftTaskId: 'draft', resolution: '4k' }, initiator: 'user',
    assertCurrent: swap, assertAuthorCurrent: async () => {},
  }).catch((error: unknown) => error)
  expect(swap).toHaveBeenCalledOnce()
  expect(calls.execute).not.toHaveBeenCalled()
  expect(outcome).toBeInstanceOf(Error)
  expect(String(outcome)).toContain(i18n.t('generationCommon.sample.sourceMismatch'))
})

it('样片原单待核对时，重发确认中换成同号的另一条连接，保留旧单且不二次派发', async () => {
  const { node, show } = sampleWithSwitchableConnection()
  calls.open.mockResolvedValue([{ nodeId: node.id, runId: 'canvas-original', runRecordId: 'original',
    jobId: 'old-job', startedAt: 1, reason: 'needs_reconcile', hasTaskId: false }])
  calls.execute.mockRejectedValueOnce(new Error('node_generation_in_flight: resend_confirmation_required'))
  const card = vi.mocked(useSpendConfirmStore.getState().requestConfirm).mockImplementationOnce(async () => {
    show('apimart--other')
    return true
  })
  const read = vi.spyOn(productionRunApi, 'read').mockRejectedValue(new Error('must not release the original'))
  const outcome = await confirmAndRunNode(node.id, {
    initiator: 'user', sampleFinal: { draftTaskId: 'draft', resolution: '1080p' },
  })
  expect(card).toHaveBeenCalledOnce()
  expect(outcome).toBe('unavailable')
  expect(read).not.toHaveBeenCalled()
  expect(calls.execute).toHaveBeenCalledOnce()
  expect(store().nodes.find(candidate => candidate.id === node.id)?.runs).toContainEqual(
    expect.objectContaining({ id: 'original', error: expect.stringContaining('submission-unknown') }),
  )
  expect(calls.notify).toHaveBeenCalledWith(expect.objectContaining({
    message: i18n.t('generationCommon.observability.releaseConfirm.blockedKeepOpen', {
      reason: i18n.t('generationCommon.sample.sourceMismatch'),
    }),
  }))
})

function samplePair() {
  const meta = { modelVendor: 'apimart', modelKey: 'doubao-seedance-2.5-sample', archetype: { id: 'seedance-2.5-apimart-sample', modeId: 't2v' } }
  const node = store().addNode({ kind: 'video', prompt: '灯塔', meta })
  const receipt = { id: 'draft', kind: 'text_to_video' as const, status: 'succeeded' as const, raw: {},
    assets: [{ type: 'video' as const, url: 'draft.mp4' }],
    provenance: { provider: 'apimart', timestamp: Date.now(), params: { extras: meta } } }
  const [draft] = normalizeCatalogTaskResults(receipt, node)
  const [hd] = normalizeCatalogTaskResults({ ...receipt, id: 'hd', provenance: { ...receipt.provenance, params: { extras: {
    ...meta, archetype: { ...meta.archetype, modeId: 'sample-final' }, draft_task_id: 'draft' } } } }, node)
  return { node, draft, hd }
}

it.each([false, true])('样片转正片切到本地后，助手仍按原样片确认一次（同意 %s）', async accepted => {
  const { node, draft, hd } = samplePair()
  const local = { modelVendor: 'comfyui-local', modelKey: 'local-video' }
  store().updateNode(node.id, { meta: local, result: draft, history: [draft], status: 'success' })
  const summary = vi.spyOn(madeWith, 'nodeMadeWith')
  const card = vi.mocked(useSpendConfirmStore.getState().requestConfirm).mockImplementationOnce(async () => {
    expect(calls.execute).not.toHaveBeenCalled()
    return accepted
  })
  calls.execute.mockResolvedValue([hd])
  const sampleFinal = { draftTaskId: 'draft', resolution: '1080p' }
  const options = { initiator: 'agent' as const, sampleFinal }
  const first = confirmAndRunNode(node.id, options)
  const again = confirmAndRunNode(node.id, options)
  expect(await Promise.all([first, again])).toEqual([accepted ? 'started' : 'declined', 'nothing-to-run'])

  const extras = {
    modelKey: 'doubao-seedance-2.5-sample', archetype: { modeId: 'sample-final' },
    draft_task_id: 'draft', resolution: '1080p',
  }
  const execution = { id: node.id, prompt: '', references: [], meta: { ...extras, modelVendor: 'apimart' } }
  expect(card).toHaveBeenCalledOnce()
  expect(card.mock.calls[0][0].price).toMatchObject([{
    rowId: node.id, request: { vendorKey: 'apimart', request: { prompt: '', extras } },
  }])
  expect(summary.mock.calls[0]).toMatchObject([execution, { nodes: [execution], edges: [] }])
  expect(calls.execute).toHaveBeenCalledTimes(accepted ? 1 : 0)
  if (accepted) {
    expect(calls.execute.mock.calls[0]).toMatchObject([execution, { nodes: [execution], edges: [], sampleFinal }])
    const { canvasRun, idempotencyKey } = calls.execute.mock.calls[0][1]
    expect(canvasRun.runRecordId).toEqual(expect.any(String))
    expect(idempotencyKey).toBe(canvasRun.runRecordId)
  }
  expect(store().nodes.find(n => n.id === node.id)).toMatchObject({ meta: local, result: { id: accepted ? hd.id : draft.id } })
})

it('样片转正片不借待落地草稿的报价或批准', async () => {
  const { node, draft } = samplePair()
  store().updateNode(node.id, { result: draft, history: [draft], status: 'success' })
  const materialize = vi.fn(async () => node.id)
  await expect(confirmAndRunNode(node.id, {
    initiator: 'agent', sampleFinal: { draftTaskId: 'draft', resolution: '1080p' },
    deferredMaterialization: {
      draftNode: store().nodes.find(n => n.id === node.id)!, graph: store(),
      price: { rowId: node.id, request: null }, materialize,
    },
  })).rejects.toThrow(i18n.t('generationCommon.sample.sourceMismatch'))
  expect(materialize).not.toHaveBeenCalled()
  expect(useSpendConfirmStore.getState().requestConfirm).not.toHaveBeenCalled()
  expect(calls.execute).not.toHaveBeenCalled()
})

it.each(['completed', 'provider_task_failed', 'polling'] as const)('样片原单 %s 先交主进程；只按主进程的决定号重发', async (original) => {
  const { node, draft, hd } = samplePair()
  store().updateNode(node.id, { result: draft, history: original === 'completed' ? [hd, draft] : [draft], status: 'success' })
  calls.execute.mockResolvedValue([hd])
  if (original === 'polling') {
    calls.open.mockResolvedValue([{ nodeId: node.id, runId: 'canvas-original', runRecordId: 'original', startedAt: 1, reason: 'in_flight', hasTaskId: true }])
  } else {
    calls.execute.mockRejectedValueOnce(new Error('node_generation_in_flight: resend_confirmation_required'))
  }

  const options = { sampleFinal: { draftTaskId: 'draft', resolution: '1080p' }, initiator: 'user' as const }
  expect(await confirmAndRunNode(node.id, options)).toBe('started')
  const card = vi.mocked(useSpendConfirmStore.getState().requestConfirm)
  if (original === 'polling') {
    expect(card).not.toHaveBeenCalled()
    expect(calls.execute).toHaveBeenCalledOnce()
  } else {
    expect(card).toHaveBeenCalledTimes(1)
    expect(card.mock.calls[0][0].confirmLabel).toBe(i18n.t(original === 'completed'
      ? 'generationCommon.sample.secondFinal.confirm' : 'generationCommon.observability.action.releaseRegenerate.main'))
    expect(calls.execute).toHaveBeenCalledTimes(2)
    expect(calls.execute.mock.calls[1][1].canvasRun.resendDecisionId).toMatch(/^test-decision-/)
  }
  expect(store().nodes.find(candidate => candidate.id === node.id)?.result?.id).toBe(hd.id)
})

it('active in-session polling run stays running with progress when resend confirmation is asked and declined', async () => {
  const node = store().addNode({ kind: 'image', prompt: 'live shot' })
  let finish!: (value: unknown) => void
  calls.execute.mockImplementationOnce(async (execNode, execOpts) => {
    execOpts?.onProgress?.({ taskId: 'task-live', heartbeat: { phase: 'generating', message: 'Generating' } })
    execOpts?.onProgress?.({ report: { percent: 40 } })
    return await new Promise((resolve) => { finish = resolve })
  })

  const liveRun = confirmAndRunNode(node.id, { initiator: 'user' })
  await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(store().nodes.find((candidate) => candidate.id === node.id)?.status).toBe('running'))

  const activeRunId = store().nodes.find((candidate) => candidate.id === node.id)!.runs![0]!.id
  calls.open.mockResolvedValue([{ nodeId: node.id, runId: `canvas-${activeRunId}`, runRecordId: activeRunId, startedAt: 1, reason: 'in_flight', hasTaskId: true }])
  vi.mocked(useSpendConfirmStore.getState().requestConfirm).mockResolvedValueOnce(false)

  expect(await confirmAndRunNode(node.id, { initiator: 'user' })).toBe('declined')

  const afterDecline = store().nodes.find((candidate) => candidate.id === node.id)!
  expect(afterDecline.status).toBe('running')
  expect(afterDecline.runs?.[0]?.status).toBe('running')
  expect(afterDecline.progress).toMatchObject({ taskId: 'task-live', heartbeat: { phase: 'generating' }, report: { percent: 40 } })

  finish([{ id: 'live-done', type: 'image', url: 'https://fixture.invalid/live.png', createdAt: 2 }])
  await liveRun
  expect(store().nodes.find((candidate) => candidate.id === node.id)?.status).toBe('success')
})
