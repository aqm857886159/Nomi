// 验收线提供的确认缝回归。真 runStoryboardAction / runStoryboardBatch / generateShotRow / confirmAndRunPlan /
// confirmAndRunNode / 队列 / 咽喉 runGenerationNode；只假执行器和主进程 IPC。断言写「该有的样子」，红 = 复现。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStoryboardActionGuard, runStoryboardAction } from './storyboardActionGuard'
import { generateAnchorCard, generateShotRow, runStoryboardBatch, regenerateShotRow } from './storyboardRowActions'
import { deriveAnchorCardRuntimes, deriveStoryboardBatch, deriveStoryboardRowRuntimes } from './storyboardRowStatus'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { listAvailableModelsForAgent } from '../../../generationCanvas/agent/availableModels'
import { preloadModelOptions } from '../../../../config/useModelOptions'
import { resolveShotArchetypeMode } from '../shotRow/shotRowModel'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { useSpendConfirmStore } from '../../../generationCanvas/spend/spendConfirm'
import { useWorkbenchStore } from '../../../workbenchStore'
import { withCanvasGestureContext, type CanvasGestureContext } from '../../../generationCanvas/events/canvasGestureContext'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../../project/projectSessionTestHarness'
import { confirmAndRunNode } from '../../../generationCanvas/runner/generationRunController'
import { RecoverableTimeoutError } from '../../../generationCanvas/runner/recoverableTimeout'
import { encodeStructuredErrorMessage } from '../../../../../electron/vendor/vendorHttp'
import { generationFailureActions } from '../../../observability/generationFailureActions'
import { offersPaidRerun } from '../../../../../electron/shared/generationFailureCopy'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../../generationCanvas/model/generationCanvasTypes'
import type { StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { PRICED_SHOT, pricedCatalog } from './storyboardLandingTestUtils'
import { buildAgentModelEntries } from '../../../generationCanvas/agent/availableModels'
import { buildModelEntryIndex, plannedNodeMetaOf } from '../../../../../electron/shared/canvas/plannedNodeMeta'
import i18n from '../../../../i18n'

const calls = vi.hoisted(() => ({ execute: vi.fn(), disk: new Map<string, unknown>(), consent: vi.fn(), unknown: vi.fn(), release: vi.fn(async (_input: { runRecordId: string }) => undefined), withdraw: vi.fn(), notify: vi.fn(), defaultImage: { modelKey: 'gpt-image-2', modelVendor: 'apimart' } as { modelKey: string; modelVendor: string } }))
vi.mock('../../../generationCanvas/runner/approvedCanvasRequest', async importOriginal => ({
  ...await importOriginal<typeof import('../../../generationCanvas/runner/approvedCanvasRequest')>(),
  ...(await import('../../../generationCanvas/runner/approvedCanvasRequestTestUtils')).approvalsForTest,
}))
vi.mock('../../../../desktop/bridge', () => ({ getDesktopBridge: () => ({ projects: { applyCanvasNodePatch: vi.fn(async () => ({ applied: true })) } }) }))
vi.mock('../../../library/localProjectStore', () => ({
  readLocalProjectAsync: async (id: string) => structuredClone(calls.disk.get(id) ?? null),
  saveLocalProject: async (id: string, payload: unknown, name: string) => ({ id, name, version: 1, payload }),
}))
vi.mock('../../../api/taskApi', () => ({ canvasResendDecide: (input: Parameters<typeof import('../../../api/canvasResendDecideTestUtils').canvasResendDecideLikeMain>[0]) => import('../../../api/canvasResendDecideTestUtils').then(fake => fake.canvasResendDecideLikeMain(input)), canvasOpenRuns: calls.unknown, consentCanvasShots: calls.consent, withdrawCanvasShots: calls.withdraw, releaseCanvasShotRun: calls.release }))
vi.mock('../../../generationCanvas/runner/generationNodeExecutor', () => ({ generationNodeExecutor: calls.execute }))
vi.mock('../../../generationCanvas/runner/nodeModelHealth', () => ({ recordNodeModelFailure: vi.fn(), recordNodeModelSuccess: vi.fn() }))
vi.mock('../../../../config/useModelOptions', async original => ({ ...await original<typeof import('../../../../config/useModelOptions')>(), preloadModelOptions: vi.fn(async () => []) }))
vi.mock('../../../../ui/notificationPolicy', async original => ({ ...await original<typeof import('../../../../ui/notificationPolicy')>(), notify: calls.notify }))
vi.mock('../../../generationCanvas/agent/availableModels', async importOriginal => ({
  ...await importOriginal<typeof import('../../../generationCanvas/agent/availableModels')>(),
  resolveStoryboardImageDefault: async () => calls.defaultImage, resolveStoryboardVideoDefault: async () => ({}), listAvailableModelsForAgent: vi.fn(async () => (await import('./storyboardLandingTestUtils')).pricedCatalog()),
}))
vi.mock('../../../generationCanvas/agent/applyCanvasToolCall', () => ({
  applyCanvasToolCall: async (_tool: string, args: { nodes: { clientId: string; kind?: string; prompt?: string }[]; edges?: { sourceClientId: string; targetClientId: string; mode?: string }[] }, gesture?: CanvasGestureContext) => {
    const index = buildModelEntryIndex([
      ...pricedCatalog(),
      ...buildAgentModelEntries([{ value: 'doubao-seedance-2.0', label: 'Seedance 2.0', vendor: 'apimart', modelKey: 'doubao-seedance-2.0', kind: 'video' }]),
    ])
    const write = () => {
      const clientIdToNodeId: Record<string, string> = {}
      for (const node of args.nodes) {
        clientIdToNodeId[node.clientId] = useGenerationCanvasStore.getState().addNode({ kind: (node.kind ?? 'image') as GenerationCanvasNode['kind'], prompt: node.prompt ?? 'fixture', meta: plannedNodeMetaOf(node as Parameters<typeof plannedNodeMetaOf>[0], index) }).id
      }
      for (const edge of args.edges ?? []) {
        const sourceId = clientIdToNodeId[edge.sourceClientId] ?? edge.sourceClientId
        const targetId = clientIdToNodeId[edge.targetClientId] ?? edge.targetClientId
        useGenerationCanvasStore.getState().connectNodes(sourceId, targetId, (edge.mode ?? 'reference') as never)
      }
      return { clientIdToNodeId }
    }
    return gesture ? withCanvasGestureContext(gesture, write) : write()
  },
}))

const facts: Record<string, unknown> = {}
const imageResult = (id: string): GenerationNodeResult => ({ id: 'result-' + id + '-' + Math.random(), type: 'image', url: 'https://fixture.invalid/' + id + '.png', createdAt: 1 })
/** 执行器一次交回这一镜的全部结果（这里一张）。 */
const imageRun = (id: string) => [imageResult(id)] as const
const plan = (shots = 2): StoryboardPlan => ({
  title: 'Lock', anchors: [{ id: 'actor', name: 'Actor', kind: 'character', carrier: 'visual', description: 'Actor' }],
  shots: Array.from({ length: shots }, (_, i) => i + 1).map(index => ({ index, shotId: `shot-${index}`, shotKind: 'image' as const, durationSec: 2, anchorIds: ['actor'], prompt: `Actor walks ${index}` })),
})
/** 镜头带着真模型：卡上有问价单，才看得出后来换了清晰度。 */
const priced = (shots = 2): StoryboardPlan => { const base = plan(shots); return { ...base, shots: base.shots.map(shot => ({ ...shot, ...PRICED_SHOT })) } }
const store = () => useGenerationCanvasStore.getState()
const nodes = () => store().nodes
const nodeOfShot = (shotId: string) => nodes().find(node => node.meta?.shotId === shotId && !node.meta?.storyboardKeyframe) as GenerationCanvasNode
const assetNode = () => nodes().find(node => node.meta?.anchorId === 'actor') as GenerationCanvasNode
const sends = (shotId: string) => calls.execute.mock.calls.filter(([node]) => (node as GenerationCanvasNode).meta?.shotId === shotId && !(node as GenerationCanvasNode).meta?.storyboardKeyframe).length
const sendsOf = (id: string) => calls.execute.mock.calls.filter(([node]) => (node as GenerationCanvasNode).id === id).length
const assetSends = () => calls.execute.mock.calls.filter(([node]) => (node as GenerationCanvasNode).meta?.anchorId === 'actor').length
const refusal = () => new Error(encodeStructuredErrorMessage({ code: 'node_generation_in_flight', reason: 'in_flight' }, 'node_generation_in_flight: x'))
const deferred = () => { let resolve!: (value?: unknown) => void, reject!: (error: unknown) => void; const promise = new Promise((res, rej) => { resolve = res; reject = rej }); return { promise, resolve, reject } }
const quiet = async () => { await new Promise(resolve => setTimeout(resolve, 0)); await vi.waitFor(() => expect(Object.values(useGenerationQueueStore.getState().batches).every(b => (b as { finishedAt?: number }).finishedAt)).toBe(true)) }

let session: ProjectSessionTestHarness
const confirmCards: Array<{ title?: string; planRows?: Array<{ id?: string; checked?: boolean; disabled?: boolean }>; price?: Array<{ rowId: string; request: unknown }>; message?: string }> = []
const failures: unknown[] = []
beforeEach(async () => {
  vi.clearAllMocks()
  // 上一条用例没用完的「下一次就这么答」不许漏进来：clearAllMocks 不清那条队。
  vi.mocked(listAvailableModelsForAgent).mockReset()
  vi.mocked(preloadModelOptions).mockReset()
  confirmCards.length = 0
  failures.length = 0
  calls.defaultImage = { modelKey: 'gpt-image-2', modelVendor: 'apimart' }
  calls.unknown.mockReset().mockResolvedValue([])
  calls.execute.mockReset()
  calls.consent.mockReset().mockImplementation(async (input: { shots: Array<{ runRecordId: string }> }) => input.shots.map(shot => `canvas-${shot.runRecordId}`))
  session = createProjectSessionTestHarness()
  await session.open('project-a')
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  useSpendConfirmStore.setState({ pending: null, queue: [], requestConfirm: async (request: never) => { confirmCards.push(request); return true } } as never)
})
afterEach(() => { session.dispose(); vi.restoreAllMocks() })

function seed(current: StoryboardPlan) {
  useWorkbenchStore.setState({ activeDocumentId: 'doc', activeStoryboardId: 'design', storyboardDesignsByDocumentId: { doc: [{ id: 'design', plan: current, documentId: 'doc', title: 'design', committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 } as never] } })
}
const readCurrentPlan = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc[0].plan as StoryboardPlan
const rowsOf = (current: StoryboardPlan) => deriveStoryboardRowRuntimes({ plan: current, designId: 'design', nodes: nodes(), imageModelOptions: [], videoModelOptions: [] })
const addShot = (shotId: string, extra: Record<string, unknown> = {}, kind: 'image' | 'video' = 'image') => store().addNode({ kind, prompt: shotId, meta: { storyboardDesignId: 'design', shotId, ...extra } })
function holdAnchors() {
  const hold = deferred()
  calls.execute.mockImplementation(async (node: GenerationCanvasNode) => {
    if (node.meta?.anchorId) await hold.promise
    return imageRun(node.id)
  })
  return () => hold.resolve()
}
/** 编辑器上的同一套接线：整批 actionKey='table'，单行 actionKey='shot:<id>'，两者不互斥（本 PR 新增）。 */
function editor(current: StoryboardPlan) {
  const activeKeys = new Set<string>()
  const common = { projectId: 'project-a', documentId: 'doc', designId: 'design', plan: current, activeKeys, onPendingChange: () => undefined, onStart: () => undefined, onFailure: (error: unknown) => { failures.push(String((error as Error)?.message ?? error)) }, unavailable: (): never => { throw new Error('unavailable') } }
  return {
    runBatch: () => runStoryboardAction({ ...common, shotIds: current.shots.map(shot => shot.shotId!), actionKey: 'table', action: context => runStoryboardBatch(context, rowsOf(current)) }),
    clickRow: (shotId: string, mode: Parameters<typeof generateShotRow>[2] = null) => {
      const shot = current.shots.find(value => value.shotId === shotId)!
      return runStoryboardAction({ ...common, shotIds: [shotId], actionKey: `shot:${shotId}`, action: context => generateShotRow(context, shot, mode) })
    },
    clickAnchor: () => runStoryboardAction({ ...common, shotIds: [], actionKey: 'anchor:actor', action: context => generateAnchorCard(context, current.anchors[0]) }),
    retryRow: (shotId: string, node: GenerationCanvasNode) => {
      const shot = current.shots.find(value => value.shotId === shotId)!
      return runStoryboardAction({ ...common, shotIds: [shotId], actionKey: `retry:${shotId}`, action: context => regenerateShotRow(context, shot, node, null) })
    },
  }
}
const heldCards = (autoFirst = 0) => {
  const pending: Array<(value: boolean) => void> = []
  let seen = 0
  useSpendConfirmStore.setState({ requestConfirm: (request: never) => { confirmCards.push(request); seen += 1; if (seen <= autoFirst) return Promise.resolve(true); return new Promise<boolean>(resolve => { pending.push(resolve) }) } } as never)
  return pending
}
const priceChange = (shotId: string, resolution = '4K') => { const latest = readCurrentPlan(); useWorkbenchStore.getState().setStoryboardPlan({ ...latest, shots: latest.shots.map(shot => shot.shotId === shotId ? { ...shot, params: { resolution } } : shot) }, 'doc', 'design') }
const notified = () => calls.notify.mock.calls.map(([input]) => ({ reason: input.reason, type: input.type, message: input.message, actionLabel: input.actionLabel }))

describe('二-1 带关键帧的镜', () => {
  const videoPlan = () => { const current = plan(); current.shots[1] = { ...current.shots[1], shotKind: 'video', frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: '' } }] }; return current }
  it('T1a 关键帧早已出图：批量只发主节点一次，关键帧 0 次', async () => {
    const current = videoPlan(); seed(current)
    const main = addShot('shot-2', {}, 'video'), key = addShot('shot-2', { storyboardKeyframe: true })
    store().appendNodeRun(key.id, { id: 'key-run', status: 'success' }); store().addNodeResult(key.id, imageResult('key'))
    const keyResult = nodes().find(n => n.id === key.id)!.result?.id
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    release(); await batch; await quiet()
    facts.T1a = { main: sendsOf(main.id), keyframe: sendsOf(key.id), keyResultKept: nodes().find(n => n.id === key.id)!.result?.id === keyResult, order: calls.execute.mock.calls.map(([n]) => (n as GenerationCanvasNode).meta?.storyboardKeyframe ? 'keyframe' : (n as GenerationCanvasNode).meta?.anchorId ?? (n as GenerationCanvasNode).meta?.shotId), failures: [...failures] }
    expect(sendsOf(main.id)).toBe(1); expect(sendsOf(key.id)).toBe(0)
  })
  it('T1b 关键帧没出过图：先关键帧、后主节点，各一次', async () => {
    const current = videoPlan(); seed(current)
    const main = addShot('shot-2', {}, 'video'), key = addShot('shot-2', { storyboardKeyframe: true })
    useGenerationCanvasStore.setState(state => ({ edges: [...state.edges, { id: 'kf-edge', source: key.id, target: main.id } as never] }))
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    release(); await batch; await quiet()
    const order = calls.execute.mock.calls.map(([n]) => (n as GenerationCanvasNode).id)
    facts.T1b = { main: sendsOf(main.id), keyframe: sendsOf(key.id), keyBeforeMain: order.indexOf(key.id) < order.indexOf(main.id) }
    expect(sendsOf(key.id)).toBe(1); expect(sendsOf(main.id)).toBe(1); expect(order.indexOf(key.id)).toBeLessThan(order.indexOf(main.id))
  })
  it('T1c 关键帧失败后整批再跑：关键帧重发，主节点也发', async () => {
    const current = videoPlan(); seed(current)
    const main = addShot('shot-2', {}, 'video'), key = addShot('shot-2', { storyboardKeyframe: true })
    store().appendNodeRun(key.id, { id: 'key-failed', status: 'error' }); store().setNodeStatus(key.id, 'error', 'HTTP 500')
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    release(); await batch; await quiet()
    facts.T1c = { main: sendsOf(main.id), keyframe: sendsOf(key.id) }
    expect(sendsOf(key.id)).toBe(1); expect(sendsOf(main.id)).toBe(1)
    expect(nodes().find(node => node.id === key.id)?.runs?.[0].id).not.toBe('key-failed')
  })
  it('H-C 关了关键帧、残留关键帧节点可找回：这一镜不该被吞', async () => {
    const current = plan(); seed(current)
    const main = addShot('shot-2'), key = addShot('shot-2', { storyboardKeyframe: true })
    store().appendNodeRun(key.id, { id: 'key-rec', status: 'running', taskId: 'old' }); store().setNodeStatus(key.id, 'recoverable', 'late')
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    release(); await batch; await quiet()
    facts['H-C'] = { main: sendsOf(main.id), leftover: sendsOf(key.id), cardRows: confirmCards[0]?.planRows?.map(r => r.id), failures: [...failures], notified: notified() }
    expect(sendsOf(main.id)).toBe(1)
  })
  it('H-B 主节点失败 + 关键帧可找回：行进卡、卡上有它，然后被过滤（有没有提示）', async () => {
    const current = videoPlan(); seed(current)
    const main = addShot('shot-2', {}, 'video'), key = addShot('shot-2', { storyboardKeyframe: true })
    store().appendNodeRun(main.id, { id: 'main-failed', status: 'error' }); store().setNodeStatus(main.id, 'error', 'HTTP 500')
    store().appendNodeRun(key.id, { id: 'key-rec', status: 'running', taskId: 'old' }); store().setNodeStatus(key.id, 'recoverable', 'late')
    const row = rowsOf(current).find(r => r.shot.shotId === 'shot-2')!
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    release(); await batch; await quiet()
    facts['H-B'] = { rowStatus: row.exec.status, runnable: deriveStoryboardBatch([row]).runnable.length, cardRows: confirmCards[0]?.planRows?.map(r => r.id), main: sendsOf(main.id), notified: notified() }
    expect(sendsOf(key.id)).toBe(0)
    expect(nodes().find(node => node.id === key.id)?.status).toBe('recoverable')
  })
})

describe('二-3 记 run 号在第一张卡关闭之后', () => {
  it('T2a 卡开着，这一镜单发并跑完：确认后不得再发', async () => {
    const current = plan(); seed(current)
    const cards = heldCards()
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => imageRun(node.id))
    const ui = editor(current), batch = ui.runBatch()
    await vi.waitFor(() => expect(cards.length).toBe(1))
    await ui.clickRow('shot-2')
    expect(sends('shot-2')).toBe(1)
    const owned = nodeOfShot('shot-2').result?.id
    cards[0](true); await batch; await quiet()
    facts.T2a = { shot2: sends('shot-2'), resultReplaced: nodeOfShot('shot-2').result?.id !== owned, runs: nodeOfShot('shot-2').runs?.length, cards: confirmCards.length }
    expect(sends('shot-2')).toBe(1)
  })
  it('T2p 同一轮点行又点整批（prep 重叠，行的 await 还没走完卡就开了）：确认后不得再发', async () => {
    const current = plan(); seed(current)
    const cards = heldCards()
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => imageRun(node.id))
    const ui = editor(current)
    const single = ui.clickRow('shot-2'), batch = ui.runBatch()
    await vi.waitFor(() => expect(cards.length).toBe(1))
    await single
    const cardListedShot2 = confirmCards[0].planRows?.some(row => row.id === 'shot:shot-2')
    const owned = nodeOfShot('shot-2').result?.id
    cards[0](true); await batch; await quiet()
    facts.T2p = { cardListedShot2, shot2: sends('shot-2'), resultReplaced: nodeOfShot('shot-2').result?.id !== owned }
    expect(sends('shot-2')).toBe(1)
  })
  it('T2q 两张卡排队：A 卡（Agent 只发这一镜）确认跑完后再确认 B 卡（Agent 整批）：这一镜不得再发', async () => {
    const current = plan(); seed(current)
    const cards = heldCards()
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => imageRun(node.id))
    const placed = addShot('shot-2')
    const single = confirmAndRunNode(placed.id, { initiator: 'agent' })
    await vi.waitFor(() => expect(cards.length).toBe(1))
    const batch = editor(current).runBatch()
    await vi.waitFor(() => expect(cards.length).toBe(2))
    cards[0](true); await single
    expect(sends('shot-2')).toBe(1)
    cards[1](true); await batch; await quiet()
    facts.T2q = { shot2: sends('shot-2') }
    expect(sends('shot-2')).toBe(1)
  })
  it('T2b 第二张卡开着，这一镜单发并跑完：确认后不得再发', async () => {
    const current = plan(3); seed(current)
    const cards = heldCards(1)
    const release = holdAnchors()
    const batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    // 外部默认模型变了（非用户改镜），照旧弹第二张卡。
    calls.defaultImage = { modelKey: 'gemini-nano-banana-2.1-ext', modelVendor: 'apimart' }
    release()
    await vi.waitFor(() => expect(cards.length).toBe(1))
    // 参考图出好以后方案里多了引用，编辑器上那一行也跟着新了。
    await editor(readCurrentPlan()).clickRow('shot-2')
    expect(sends('shot-2')).toBe(1)
    const rowsOnCard = confirmCards[1].planRows?.map(row => ({ id: row.id, checked: row.checked }))
    cards[0](true); await batch; await quiet()
    facts.T2b = { rowsOnCard, shot2: sends('shot-2') }
    expect(sends('shot-2')).toBe(1)
  })
  it('T12 卡开着，这张资产卡单发并跑完：确认后资产不得再发', async () => {
    const current = plan(); seed(current)
    const cards = heldCards()
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => imageRun(node.id))
    const ui = editor(current), batch = ui.runBatch()
    await vi.waitFor(() => expect(cards.length).toBe(1))
    await ui.clickAnchor()
    expect(assetSends()).toBe(1)
    const owned = assetNode().result?.id
    cards[0](true); await batch; await quiet()
    facts.T12 = { asset: assetSends(), resultReplaced: assetNode().result?.id !== owned }
    expect(assetSends()).toBe(1)
  })
  it('T12b 过滤到入队的缝：资产波的 consent 卡住时单发资产并跑完：资产不得再发', async () => {
    const current = plan(); seed(current)
    const hold = deferred()
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => imageRun(node.id))
    let consents = 0
    calls.consent.mockImplementation(async (input: { shots: Array<{ runRecordId: string }> }) => { consents += 1; if (consents === 1) await hold.promise; return input.shots.map(shot => `canvas-${shot.runRecordId}`) })
    const ui = editor(current), batch = ui.runBatch()
    await vi.waitFor(() => expect(consents).toBe(1))
    await ui.clickAnchor()
    hold.resolve(); await batch; await quiet()
    facts.T12b = { asset: assetSends() }
    expect(assetSends()).toBe(1)
  })
})

describe('点过头以后变了', () => {
  it('只剩一镜要发、参考图出图的工夫里他自己换了清晰度：离开本批不弹窗不发', async () => {
    const current = priced(1); seed(current)
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    priceChange('shot-1')
    release(); await batch; await quiet()
    expect(confirmCards).toHaveLength(1)
    expect(sends('shot-1')).toBe(0)
    expect(calls.consent).toHaveBeenCalledTimes(1)
  })
  it('什么都没改：从头到尾一张卡，两镜各发一次', async () => {
    const current = priced(); seed(current)
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    release(); await batch; await quiet()
    expect(confirmCards).toHaveLength(1)
    expect([sends('shot-1'), sends('shot-2')]).toEqual([1, 1])
  })
  it.each([
    ['文生图换图生图', (shot: StoryboardPlan['shots'][number]) => ({ ...shot, prompt: 'Sailboat', anchorIds: [], modeId: 'i2i' })],
    ['改提示词', (shot: StoryboardPlan['shots'][number]) => ({ ...shot, prompt: 'Actor half typed' })],
    ['换清晰度', (shot: StoryboardPlan['shots'][number]) => ({ ...shot, params: { resolution: '4K' } })],
    ['删掉参考图', (shot: StoryboardPlan['shots'][number]) => ({ ...shot, referenceBindings: undefined })],
  ] as const)('D-0102 点了头还没发出去，他自己改了第 2 镜（%s）：第 2 镜离开本批不弹窗不发，第 1 镜照走', async (label, mutate) => {
    const current = priced()
    if (label === '删掉参考图') {
      current.shots[1] = { ...current.shots[1], referenceBindings: { image_ref: [{ url: 'https://fixture.invalid/extra.png' }] } }
    }
    seed(current)
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    const latest = readCurrentPlan()
    useWorkbenchStore.getState().setStoryboardPlan({
      ...latest,
      shots: latest.shots.map(shot => (shot.shotId === 'shot-2' ? mutate(shot) : shot)),
    }, 'doc', 'design')
    release(); await batch; await quiet()
    expect(confirmCards).toHaveLength(1)
    expect(sends('shot-1')).toBe(1)
    expect(sends('shot-2')).toBe(0)
    expect(nodeOfShot('shot-2')).toBeUndefined()
  })
  it('D-0102 改了第 2 镜又改回原样：等于没改，两镜照发、不弹窗', async () => {
    const current = priced(); seed(current)
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    const original = readCurrentPlan()
    useWorkbenchStore.getState().setStoryboardPlan({
      ...original,
      shots: original.shots.map(shot => (shot.shotId === 'shot-2' ? { ...shot, prompt: 'Temp edit', params: { resolution: '4K' } } : shot)),
    }, 'doc', 'design')
    useWorkbenchStore.getState().setStoryboardPlan(original, 'doc', 'design')
    release(); await batch; await quiet()
    expect(confirmCards).toHaveLength(1)
    expect([sends('shot-1'), sends('shot-2')]).toEqual([1, 1])
  })
  it('D-0102 已经发出去的一镜在途时被改：收不回，版本上记的是当时真发的那份型号与方式', async () => {
    const current = priced(1); current.anchors = []
    seed(current)
    const inflight = deferred()
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => {
      await inflight.promise
      return [{ ...imageResult(node.id), model: String(node.meta?.modelKey ?? ''), provenance: { provider: String(node.meta?.modelVendor ?? ''), modelKey: String(node.meta?.modelKey ?? ''), timestamp: 1, params: { extras: { archetype: node.meta?.archetype } } } }] as const
    })
    const batch = editor(current).runBatch()
    await vi.waitFor(() => expect(sends('shot-1')).toBe(1))
    const latest = readCurrentPlan()
    useWorkbenchStore.getState().setStoryboardPlan({
      ...latest,
      shots: latest.shots.map(shot => ({ ...shot, modeId: 'i2i', modelKey: 'gemini-nano-banana-2.1-ext' })),
    }, 'doc', 'design')
    inflight.resolve(); await batch; await quiet()
    const landed = nodeOfShot('shot-1')
    expect(landed.runs?.[0]?.attempt).toMatchObject({ modelKey: 'gpt-image-2', vendorKey: 'apimart' })
    expect(landed.result?.provenance).toMatchObject({ modelKey: 'gpt-image-2', provider: 'apimart' })
  })
  it.each([[true, 1], [false, 0]] as const)('D-0102 他没改镜、默认模型/报价自己变了：照今天样子重新问，答 %s 发 %i 次', async (answer, sent) => {
    const current = plan(1); seed(current)
    const cards = heldCards(1)
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    calls.defaultImage = { modelKey: 'gemini-nano-banana-2.1-ext', modelVendor: 'apimart' }
    release()
    await vi.waitFor(() => expect(cards.length).toBe(1))
    expect(confirmCards[1].planRows?.map(row => ({ id: row.id, checked: row.checked }))).toEqual([{ id: nodeOfShot('shot-1').id, checked: true }])
    cards[0](answer); await batch; await quiet()
    expect(sends('shot-1')).toBe(sent)
    expect(calls.consent).toHaveBeenCalledTimes(1 + sent)
  })
})

describe('首帧先出、视频后出期间改第 3 镜', () => {
  const keyframeVideoPlan = (): StoryboardPlan => {
    vi.mocked(listAvailableModelsForAgent).mockResolvedValue([
      ...pricedCatalog(),
      ...buildAgentModelEntries([{ value: 'doubao-seedance-2.0', label: 'Seedance 2.0', vendor: 'apimart', modelKey: 'doubao-seedance-2.0', kind: 'video' }]),
    ])
    return {
      title: 'KeyframeVideo',
      anchors: [],
      shots: [1, 2, 3].map(index => ({
        index,
        shotId: `shot-${index}`,
        shotKind: 'video' as const,
        durationSec: 5,
        anchorIds: [],
        prompt: `Video shot ${index}`,
        modelKey: 'doubao-seedance-2.0',
        modelVendor: 'apimart',
        frames: [{ id: 'frame-1', source: { kind: 'generate' as const, prompt: `Opening frame ${index}` } }],
      })),
    }
  }
  const holdKeyframes = () => {
    const hold = deferred()
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => {
      if (node.meta?.storyboardKeyframe) await hold.promise
      return [{
        id: `res-${node.id}`,
        type: node.kind === 'video' ? 'video' : 'image',
        url: node.kind === 'video' ? `https://fixture.invalid/${node.id}.mp4` : `https://fixture.invalid/${node.id}.png`,
        createdAt: 1,
      }] as const
    })
    return () => hold.resolve()
  }
  const editShot3 = (mutate: (shot: StoryboardPlan['shots'][number]) => StoryboardPlan['shots'][number]) => {
    const latest = readCurrentPlan()
    useWorkbenchStore.getState().setStoryboardPlan({
      ...latest,
      shots: latest.shots.map(shot => (shot.shotId === 'shot-3' ? mutate(shot) : shot)),
    }, 'doc', 'design')
  }

  it.each([
    ['改词', () => editShot3(shot => ({ ...shot, prompt: 'Video shot 3 rewritten' }))],
    ['换型号', () => editShot3(shot => ({ ...shot, modelKey: 'viduq3', durationSec: 8 }))],
    ['换首帧', () => editShot3(shot => ({ ...shot, frames: [{ id: 'frame-1', source: { kind: 'asset', binding: { url: 'https://fixture.invalid/new-opening.png' } } }] }))],
  ] as const)('首帧在出、视频还没发时第 3 镜%s：第 3 镜视频离开本批不发不报错不弹窗，行回生成，其余两镜照走', async (_label, mutate) => {
    const current = keyframeVideoPlan(); seed(current)
    const release = holdKeyframes()
    const batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(3))
    mutate()
    release(); await batch; await quiet()
    const shot3 = nodeOfShot('shot-3')
    const row3 = rowsOf(readCurrentPlan()).find(row => row.shot.shotId === 'shot-3')!
    expect(confirmCards).toHaveLength(1)
    expect([sends('shot-1'), sends('shot-2'), sends('shot-3')]).toEqual([1, 1, 0])
    expect(shot3.status).toBe('idle')
    expect(shot3.error).toBeFalsy()
    expect(shot3.runs ?? []).toHaveLength(0)
    expect(row3.exec.status).toBe('ready')
    expect(notified().filter(n => n.type === 'error' || n.type === 'warning')).toEqual([])
    expect(failures).toEqual([])
  })

  it('首帧在出时第 3 镜改了又改回原样：算没改，三镜视频照发、不弹窗', async () => {
    const current = keyframeVideoPlan(); seed(current)
    const release = holdKeyframes()
    const batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(3))
    const original = readCurrentPlan()
    editShot3(shot => ({ ...shot, prompt: 'Temp rewrite', durationSec: 8 }))
    useWorkbenchStore.getState().setStoryboardPlan(original, 'doc', 'design')
    release(); await batch; await quiet()
    expect(confirmCards).toHaveLength(1)
    expect([sends('shot-1'), sends('shot-2'), sends('shot-3')]).toEqual([1, 1, 1])
    expect(nodeOfShot('shot-3').status).toBe('success')
  })

  it('助手起的那批在首帧出图期间改第 3 镜：第 3 镜离开本批不发不报错，提示第 3 镜改过没发', async () => {
    const current = keyframeVideoPlan(); seed(current)
    const release = holdKeyframes()
    const guard = createStoryboardActionGuard({
      plan: current, designId: 'design', shotIds: current.shots.map(s => s.shotId!),
      readPlan: async () => readCurrentPlan(),
      editPlan: edit => useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId: 'design' }, edit)?.plan ?? null,
    })
    const batch = runStoryboardBatch(
      { initiator: 'agent', documentId: 'doc', designId: 'design', plan: current, actionGuard: guard, assertCurrent: ids => guard.assertCurrent(ids), assertAuthorCurrent: guard.assertAuthorCurrent },
      rowsOf(current),
    )
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(3))
    editShot3(shot => ({ ...shot, prompt: 'Agent batch shot 3 edited' }))
    release(); await batch; await quiet()
    expect([sends('shot-1'), sends('shot-2'), sends('shot-3')]).toEqual([1, 1, 0])
    expect(nodeOfShot('shot-3').status).toBe('idle')
    expect(notified().filter(n => n.type === 'error' || n.type === 'warning')).toEqual([])
    expect(notified().some(n => n.message === i18n.t('storyboardEditor.batch.editedLeftBatch', { shots: '3', count: 1 }))).toBe(true)
  })

  it('助手起的那批里第 2 镜被删掉：不发第 2 镜，也不说成「第 2 镜改过，没发」', async () => {
    const current = priced(); seed(current)
    const release = holdAnchors()
    const guard = createStoryboardActionGuard({
      plan: current, designId: 'design', shotIds: current.shots.map(s => s.shotId!),
      readPlan: async () => readCurrentPlan(),
      editPlan: edit => useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId: 'design' }, edit)?.plan ?? null,
    })
    const leftOut: string[] = []
    const batch = runStoryboardBatch(
      { initiator: 'agent', documentId: 'doc', designId: 'design', plan: current, actionGuard: guard, assertCurrent: ids => guard.assertCurrent(ids), assertAuthorCurrent: guard.assertAuthorCurrent },
      rowsOf(current),
      undefined,
      undefined,
      ids => leftOut.push(...ids),
    )
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    const latest = readCurrentPlan()
    useWorkbenchStore.getState().setStoryboardPlan({ ...latest, shots: latest.shots.filter(shot => shot.shotId !== 'shot-2') }, 'doc', 'design')
    release(); await batch; await quiet()
    expect([sends('shot-1'), sends('shot-2')]).toEqual([1, 0])
    expect(leftOut).toEqual([])
    expect(notified().some(n => n.reason === 'shot-edited-left-batch')).toBe(false)
  })
})

describe('二-4 全部被单独发过', () => {
  const allTaken = async (spendChanged: boolean, viaAgent: boolean) => {
    const current = spendChanged ? priced() : plan(); seed(current)
    const release = holdAnchors()
    const onConsented = vi.fn()
    let batch: Promise<unknown>
    const ui = editor(current)
    if (viaAgent) {
      const guard = createStoryboardActionGuard({ plan: current, designId: 'design', shotIds: current.shots.map(s => s.shotId!), readPlan: async () => readCurrentPlan(), editPlan: edit => useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId: 'design' }, edit)?.plan ?? null })
      batch = runStoryboardBatch({ initiator: 'agent', documentId: 'doc', designId: 'design', plan: current, actionGuard: guard, assertCurrent: () => guard.assertCurrent(), assertAuthorCurrent: guard.assertAuthorCurrent }, rowsOf(current), undefined, onConsented)
    } else batch = runStoryboardAction({ projectId: 'project-a', documentId: 'doc', designId: 'design', plan: current, activeKeys: new Set(), onPendingChange: () => undefined, onStart: () => undefined, onFailure: (error: unknown) => { failures.push(String(error)) }, unavailable: (): never => { throw new Error('unavailable') }, shotIds: current.shots.map(s => s.shotId!), actionKey: 'table', action: context => runStoryboardBatch(context, rowsOf(current)) })
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    await ui.clickRow('shot-1'); await ui.clickRow('shot-2')
    if (spendChanged) priceChange('shot-1')
    const cardsBefore = confirmCards.length
    release()
    const outcome = await Promise.race([batch, new Promise(resolve => setTimeout(() => resolve('HUNG'), 1500))])
    await quiet()
    return { outcome, s1: sends('shot-1'), s2: sends('shot-2'), extraCards: confirmCards.length - cardsBefore, onConsented: onConsented.mock.calls.length, notified: notified(), failures: [...failures] }
  }
  it('T3a 普通路', async () => { const fact = await allTaken(false, false); facts.T3a = fact; expect(fact.outcome).not.toBe('HUNG'); expect(fact.notified.filter(n => n.type === 'error')).toEqual([]) })
  it('T3b spendChanged 路', async () => { const fact = await allTaken(true, false); facts.T3b = fact; expect(fact.outcome).not.toBe('HUNG'); expect(fact.notified.filter(n => n.type === 'error')).toEqual([]) })
  it('T3c Agent：onConsented 不触发时不会一直等', async () => { const fact = await allTaken(false, true); facts.T3c = fact; expect(fact.outcome).not.toBe('HUNG') })
  it('H-F 选中的全在队列里：Agent 被告知「用户拒绝」？', async () => {
    const current = plan(); seed(current)
    const a = addShot('shot-1'), b = addShot('shot-2')
    const anchor = store().addNode({ kind: 'image', prompt: 'actor', meta: { storyboardDesignId: 'design', anchorId: 'actor' } })
    store().appendNodeRun(anchor.id, { id: 'done', status: 'success' }); store().addNodeResult(anchor.id, imageResult('a'))
    useGenerationQueueStore.getState().enqueueBatch([[a.id, b.id]], 'project-a')
    const rows = rowsOf(current)
    const outcome = await runStoryboardBatch({ initiator: 'agent', documentId: 'doc', designId: 'design', plan: current }, rows)
    facts['H-F'] = { outcome, rowStatus: rows.map(r => r.exec.status), runnable: deriveStoryboardBatch(rows).runnable.length, cards: confirmCards.length }
    expect(outcome).not.toBe('declined')
  })
})

describe('二-5 过滤之后到入队之间的缝', () => {
  it.each([
    { pausedShot: 'shot-1', modelLoaded: false },
    { pausedShot: 'shot-2', modelLoaded: false },
    { pausedShot: 'shot-2', modelLoaded: true },
  ])('delay=0 末镜单发，整批在 $pausedShot 等目录，单行档案就绪 $modelLoaded，恢复时不能覆盖在途镜', async ({ pausedShot, modelLoaded }) => {
    const current = plan()
    // 这里量的是在途镜头的归属。图片停留 2 秒不是这个视频方式的合法时长。
    current.shots = current.shots.map(shot => ({ ...shot, shotKind: 'video', durationSec: 5, modelKey: 'seedance-2-5', modelVendor: 'kie', modeId: 'omni' }))
    seed(current)
    const catalog = deferred(), upload = deferred()
    const model = { label: 'Seedance', value: 'seedance-2-5', vendor: 'kie', kind: 'video' as const }
    // 报价也读一次目录；这里停的是点了确认之后、写回镜头节点的那一次。
    useSpendConfirmStore.setState({ requestConfirm: async (request: never) => {
      confirmCards.push(request)
      vi.mocked(listAvailableModelsForAgent).mockClear()
      vi.mocked(preloadModelOptions).mockResolvedValueOnce([]).mockResolvedValueOnce([model])
      // Pause either before the batch reaches the last row, or inside that row's async projection.
      if (pausedShot === 'shot-2') vi.mocked(listAvailableModelsForAgent).mockResolvedValueOnce([])
      vi.mocked(listAvailableModelsForAgent).mockImplementationOnce(async () => { await catalog.promise; return [] })
      return true
    } } as never)
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => {
      if (node.meta?.shotId === 'shot-2') await upload.promise
      return imageRun(node.id)
    })
    const batch = editor(current).runBatch()
    let click: Promise<unknown> | undefined
    try {
      await vi.waitFor(() => expect(listAvailableModelsForAgent).toHaveBeenCalledTimes(pausedShot === 'shot-1' ? 1 : 2))
      const refreshed = readCurrentPlan()
      const reference = assetNode().result!.url
      expect(refreshed.shots[1].referenceBindings?.image_ref?.[0]?.url).toBe(reference)
      const mode = modelLoaded ? resolveShotArchetypeMode(model, refreshed.shots[1])!.mode : null
      await new Promise(resolve => setTimeout(resolve, 0))
      click = editor(refreshed).clickRow('shot-2', mode)
      await vi.waitFor(() => expect(sends('shot-2')).toBe(1))
      const { prompt, meta } = nodeOfShot('shot-2')
      if (modelLoaded) expect(meta?.referenceImageUrls).toEqual([reference])
      catalog.resolve()
      await batch
      expect(sends('shot-1')).toBe(1)
      expect(nodeOfShot('shot-2').prompt).toBe(prompt)
      expect(nodeOfShot('shot-2').meta).toBe(meta)
      expect(failures).toEqual([])
    } finally {
      catalog.resolve()
      upload.resolve()
      await Promise.all([click, batch])
      await quiet()
    }
    expect(sends('shot-2')).toBe(1)
    expect(nodeOfShot('shot-2').status).toBe('success')
  })

  it('T4 consent 卡住时单发这一镜并跑完：不得再发', async () => {
    const current = plan(3); seed(current)
    const hold = deferred()
    const release = holdAnchors()
    let consents = 0
    calls.consent.mockImplementation(async (input: { shots: Array<{ runRecordId: string }> }) => { consents += 1; if (consents === 2) await hold.promise; return input.shots.map(shot => `canvas-${shot.runRecordId}`) })
    const ui = editor(current), batch = ui.runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    release()
    await vi.waitFor(() => expect(consents).toBe(2))
    await editor(readCurrentPlan()).clickRow('shot-2')
    expect(sends('shot-2')).toBe(1)
    const owned = nodeOfShot('shot-2').result?.id
    hold.resolve(); await batch; await quiet()
    facts.T4 = { shot2: sends('shot-2'), resultReplaced: nodeOfShot('shot-2').result?.id !== owned, consentedForShot2: true }
    expect(sends('shot-2')).toBe(1)
  })
  it('T4b consent 卡住时单发，单发还在飞：批次那一发被主进程拒，节点结局如何', async () => {
    const current = plan(3); seed(current)
    const hold = deferred()
    const single = deferred()
    let shot2Calls = 0
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => {
      if (node.meta?.shotId === 'shot-2') { shot2Calls += 1; if (shot2Calls === 1) { await single.promise; return imageRun(node.id) } throw refusal() }
      return imageRun(node.id)
    })
    let consents = 0
    calls.consent.mockImplementation(async (input: { shots: Array<{ runRecordId: string }> }) => { consents += 1; if (consents === 2) await hold.promise; return input.shots.map(shot => `canvas-${shot.runRecordId}`) })
    const ui = editor(current), batch = ui.runBatch()
    await vi.waitFor(() => expect(consents).toBe(2))
    const click = editor(readCurrentPlan()).clickRow('shot-2')
    await vi.waitFor(() => expect(shot2Calls).toBe(1))
    hold.resolve(); await batch
    const midway = { status: nodeOfShot('shot-2').status, error: String(nodeOfShot('shot-2').error ?? '').slice(0, 60), runs: nodeOfShot('shot-2').runs?.map(r => r.status) }
    single.resolve(); await click; await quiet()
    const end = nodeOfShot('shot-2')
    facts.T4b = { midway, endStatus: end.status, endError: String(end.error ?? '').slice(0, 60), hasResult: Boolean(end.result?.id), runs: end.runs?.map(r => ({ status: r.status, resultId: Boolean(r.resultId) })), notified: notified() }
  })
})

describe('二-6 吞掉本该发的镜', () => {
  it('T5 资产阶段删了节点：重建后仍是同一份就照发不弹窗；删卡导致请求变了就离开本批', async () => {
    // 同一份（无额外参考变化、同模型）：重建后照发、不弹第二张卡。
    const samePlan = plan()
    samePlan.shots[1] = { ...samePlan.shots[1], anchorIds: [], prompt: 'Sailboat 2' }
    seed(samePlan)
    const placed = addShot('shot-2', { modelKey: PRICED_SHOT.modelKey, modelVendor: PRICED_SHOT.modelVendor })
    const old = { ...imageResult('old'), provenance: { provider: PRICED_SHOT.modelVendor, modelKey: PRICED_SHOT.modelKey, timestamp: 1 } }
    store().appendNodeRun(placed.id, { id: 'old', status: 'success', attempt: { modelKey: PRICED_SHOT.modelKey, vendorKey: PRICED_SHOT.modelVendor }, resultId: old.id })
    store().addNodeResult(placed.id, old)
    const release = holdAnchors(), batch = editor(samePlan).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    expect(confirmCards[0]?.planRows?.find(row => row.id === 'shot:shot-2')).toMatchObject({ checked: true })
    expect(confirmCards[0]?.price?.find(row => row.rowId === 'shot:shot-2')?.request).toMatchObject({ vendorKey: PRICED_SHOT.modelVendor, request: { extras: { modelKey: PRICED_SHOT.modelKey } } })
    store().deleteNode(placed.id)
    release(); await batch; await quiet()
    const rebuilt = nodeOfShot('shot-2')
    facts.T5 = { rebuiltExists: Boolean(rebuilt), sameId: rebuilt?.id === placed.id, shot2: sends('shot-2'), notified: notified(), failures: [...failures] }
    expect(confirmCards).toHaveLength(1)
    expect(sends('shot-2')).toBe(1)
    expect(rebuilt.id).not.toBe(placed.id)
    expect(sendsOf(placed.id)).toBe(0)
    expect(calls.execute.mock.calls.find(([node]) => node.id === rebuilt.id)?.[0].meta).toMatchObject({ modelKey: PRICED_SHOT.modelKey, modelVendor: PRICED_SHOT.modelVendor })
  })
  it('T5b 资产阶段删了节点、默认模型不同导致重建请求变了：第 2 镜离开本批不发不弹窗', async () => {
    const current = plan()
    current.shots[1] = { ...current.shots[1], anchorIds: [], prompt: 'Sailboat 2' }
    seed(current)
    calls.defaultImage = { modelKey: 'gemini-nano-banana-2.1-ext', modelVendor: 'apimart' }
    const placed = addShot('shot-2', { modelKey: PRICED_SHOT.modelKey, modelVendor: PRICED_SHOT.modelVendor })
    store().appendNodeRun(placed.id, { id: 'old', status: 'error', attempt: { modelKey: PRICED_SHOT.modelKey, vendorKey: PRICED_SHOT.modelVendor } })
    store().setNodeStatus(placed.id, 'error', 'HTTP 429')
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    store().deleteNode(placed.id)
    release(); await batch; await quiet()
    expect(confirmCards).toHaveLength(1)
    expect(sends('shot-1')).toBe(1)
    expect(sends('shot-2')).toBe(0)
    expect(nodeOfShot('shot-2')).toBeUndefined()
  })
  it('T5 裸结果无法确定旧镜身份：灰行无价，删后仍不授权，健康镜照发', async () => {
    const current = plan(); seed(current)
    const placed = addShot('shot-2')
    store().appendNodeRun(placed.id, { id: 'old', status: 'success' }); store().addNodeResult(placed.id, imageResult('old'))
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    expect(confirmCards[0]?.planRows?.find(row => row.id === 'shot:shot-2')).toMatchObject({ checked: false, disabled: true })
    expect(confirmCards[0]?.price?.map(row => row.rowId)).not.toContain('shot:shot-2')
    store().deleteNode(placed.id)
    release(); await batch; await quiet()
    expect(nodeOfShot('shot-2')).toBeUndefined()
    expect(calls.consent.mock.calls.flatMap(([input]) => input.shots).map(shot => shot.nodeId)).not.toContain(placed.id)
    expect(sends('shot-1')).toBe(1)
    expect(sends('shot-2')).toBe(0)
    expect(calls.consent.mock.calls.flatMap(([input]) => input.shots).map(shot => shot.nodeId).sort()).toEqual([assetNode().id, nodeOfShot('shot-1').id].sort())
  })
  it('T6 用户复制出同镜号的节点（带 meta）：批次发给谁', async () => {
    const current = plan(); seed(current)
    const original = addShot('shot-2')
    const copy = addShot('shot-2')
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    release(); await batch; await quiet()
    facts.T6 = { original: sendsOf(original.id), copy: sendsOf(copy.id) }
    expect(sendsOf(original.id) + sendsOf(copy.id)).toBe(1)
  })
  it('T13a 失败行重试照常发', async () => {
    const current = plan(); seed(current)
    const placed = addShot('shot-2')
    store().appendNodeRun(placed.id, { id: 'failed', status: 'error' }); store().setNodeStatus(placed.id, 'error', 'HTTP 429 concurrency limit exceeded')
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    release(); await batch; await quiet()
    facts.T13a = { shot2: sends('shot-2'), status: nodeOfShot('shot-2').status }
    expect(sends('shot-2')).toBe(1)
    expect(nodeOfShot('shot-2').runs?.[0].id).not.toBe('failed')
  })
  it('T13b 资产阶段切了别的方案：批次不串、镜头按原方案发', async () => {
    const current = plan(); seed(current)
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    useWorkbenchStore.setState({ activeStoryboardId: 'other-design' })
    release(); await batch; await quiet()
    facts.T13b = { s1: sends('shot-1'), s2: sends('shot-2'), failures: [...failures], metaDesign: [...new Set(nodes().map(n => n.meta?.storyboardDesignId))] }
    expect(sends('shot-1')).toBe(1)
  })
  it('T13c 资产阶段删了方案：不发、一句人话（不吞）', async () => {
    const current = plan(); seed(current)
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    useWorkbenchStore.setState({ storyboardDesignsByDocumentId: { doc: [] } })
    release(); await batch.catch(error => failures.push(String(error))); await quiet()
    facts.T13c = { s1: sends('shot-1'), s2: sends('shot-2'), failures: [...failures], notified: notified() }
    expect(sends('shot-1') + sends('shot-2')).toBe(0)
    expect(failures.length + calls.notify.mock.calls.length).toBeGreaterThan(0)
  })
  it('T13d 资产阶段切了项目：不往新项目写、不发', async () => {
    const current = plan(); seed(current)
    const release = holdAnchors(), batch = editor(current).runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    await session.open('project-b')
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    release(); await batch.catch(error => failures.push(String(error))); await quiet().catch(() => undefined)
    facts.T13d = { s1: sends('shot-1'), s2: sends('shot-2'), nodesInB: nodes().length, failures: [...failures].map(f => String(f).slice(0, 100)), notified: notified() }
    expect(sends('shot-1') + sends('shot-2')).toBe(0)
    expect(nodes().length).toBe(0)
  })
  it('T10 过滤前的 materialize 碰到别人在跑的节点：在跑节点的提示词 / 引用不被批次改', async () => {
    const current = plan(); seed(current)
    const single = deferred()
    const hold = deferred()
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => {
      if (node.meta?.anchorId) await hold.promise
      if (node.meta?.shotId === 'shot-2') await single.promise
      return imageRun(node.id)
    })
    const ui = editor(current), batch = ui.runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    const click = ui.clickRow('shot-2')
    await vi.waitFor(() => expect(sends('shot-2')).toBe(1))
    const before = structuredClone(nodeOfShot('shot-2'))
    hold.resolve(); await batch
    const after = nodeOfShot('shot-2')
    facts.T10 = { samePrompt: before.prompt === after.prompt, sameRefs: JSON.stringify(before.references ?? []) === JSON.stringify(after.references ?? []), sameMeta: JSON.stringify(before.meta) === JSON.stringify(after.meta), promptBefore: before.prompt, promptAfter: after.prompt }
    single.resolve(); await click; await quiet()
    expect(before.prompt).toBe(after.prompt)
  })
  it('T11 资产单发在跑时点整批：镜头发不发、带不带参考', async () => {
    const current = plan(); seed(current)
    const hold = deferred()
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => { if (node.meta?.anchorId) await hold.promise; return imageRun(node.id) })
    const ui = editor(current)
    const single = ui.clickAnchor()
    await vi.waitFor(() => expect(assetSends()).toBe(1))
    const batch = ui.runBatch()
    const outcome = await Promise.race([batch, new Promise(resolve => setTimeout(() => resolve('STILL-RUNNING'), 300))])
    const midway = { outcome, s1: sends('shot-1'), s2: sends('shot-2'), cardRows: confirmCards[0]?.planRows?.map(r => r.id), s1Refs: nodeOfShot('shot-1')?.references, s1Prompt: nodeOfShot('shot-1')?.prompt }
    hold.resolve(); await single; await batch; await quiet()
    facts.T11 = { midway, assetSends: assetSends(), end: { s1: sends('shot-1'), s2: sends('shot-2') } }
  })
})

describe('A11 第二张卡', () => {
  it('H-D2 两镜整批，其中一镜单发过，外部默认模型变了：只剩那一镜照新价再问一次，两镜各发一次', async () => {
    const current = plan(); seed(current)
    const release = holdAnchors(), ui = editor(current), batch = ui.runBatch()
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    await ui.clickRow('shot-2')
    calls.defaultImage = { modelKey: 'gemini-nano-banana-2.1-ext', modelVendor: 'apimart' }
    release(); await batch; await quiet()
    facts['H-D2'] = { cards: confirmCards.length, shot1: sends('shot-1'), shot2: sends('shot-2') }
    expect(confirmCards.map(card => card.planRows?.length)).toEqual([3, 1])
    expect(sends('shot-1')).toBe(1)
    expect(sends('shot-2')).toBe(1)
  })
  it('H-D3 Agent 发起的一镜整批：外部默认模型变了时 Agent 判据下有第二张卡（对照）', async () => {
    const current = plan(1); seed(current)
    const guard = createStoryboardActionGuard({ plan: current, designId: 'design', shotIds: ['shot-1'], readPlan: async () => readCurrentPlan(), editPlan: edit => useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId: 'design' }, edit)?.plan ?? null })
    const release = holdAnchors()
    const batch = runStoryboardBatch({ initiator: 'agent', documentId: 'doc', designId: 'design', plan: current, actionGuard: guard, assertCurrent: () => guard.assertCurrent(), assertAuthorCurrent: guard.assertAuthorCurrent }, rowsOf(current))
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    calls.defaultImage = { modelKey: 'gemini-nano-banana-2.1-ext', modelVendor: 'apimart' }
    release(); await batch; await quiet()
    facts['H-D3'] = { cards: confirmCards.length, shot1: sends('shot-1') }
    expect(confirmCards.length).toBe(2)
  })
  it('H-D4 第二张卡：节点已成功的那镜默认不勾，只剩它一镜改价且用户发起：是什么结局', async () => {
    const current = plan(); seed(current)
    const placed = addShot('shot-1', { modelKey: 'gpt-image-2', modelVendor: 'apimart' })
    store().appendNodeRun(placed.id, { id: 'old', status: 'success', attempt: { vendorKey: 'apimart', modelKey: 'gpt-image-2' } }); store().addNodeResult(placed.id, imageResult('old'))
    const release = holdAnchors()
    const rows = rowsOf(current).filter(row => row.shot.shotId === 'shot-1')
    const batch = runStoryboardAction({ projectId: 'project-a', documentId: 'doc', designId: 'design', plan: current, activeKeys: new Set(), onPendingChange: () => undefined, onStart: () => undefined, onFailure: (error: unknown) => { failures.push(String(error)) }, unavailable: (): never => { throw new Error('unavailable') }, shotIds: ['shot-1'], actionKey: 'table', action: context => runStoryboardBatch(context, rows) })
    await vi.waitFor(() => expect(calls.execute).toHaveBeenCalledTimes(1))
    priceChange('shot-1')
    release(); const outcome = await batch; await quiet()
    facts['H-D4'] = { outcome, cards: confirmCards.length, shot1: sends('shot-1'), notified: notified() }
  })
})

describe('在途拒绝卡的出路（要 R1 的渲染层 worker 还活着）', () => {
  const inFlightPair = async () => {
    const current = plan(); seed(current)
    const placed = addShot('shot-2')
    const r1 = deferred()
    let shot2Calls = 0
    let r1Ctx: { onProgress?: (p: { phase: string; message: string; taskId?: string }) => void } = {}
    calls.execute.mockImplementation(async (node: GenerationCanvasNode, ctx: typeof r1Ctx) => {
      if (node.meta?.shotId === 'shot-2') {
        shot2Calls += 1
        if (shot2Calls === 1) { r1Ctx = ctx; ctx.onProgress?.({ phase: 'running', message: 'running', taskId: 'task-1' }); await r1.promise; return imageRun(node.id) }
        throw refusal()
      }
      return imageRun(node.id)
    })
    const first = confirmAndRunNode(placed.id, { initiator: 'user' })
    await vi.waitFor(() => expect(shot2Calls).toBe(1))
    vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockResolvedValueOnce(false)
    await confirmAndRunNode(placed.id, { initiator: 'user' })
    expect(shot2Calls).toBe(2)
    return { current, placed, r1, first, r1Ctx: () => r1Ctx, shot2Calls: () => shot2Calls }
  }
  const look = (node: GenerationCanvasNode) => {
    const run = node.runs?.[0]
    const actions = generationFailureActions(String(node.error ?? ''), run as never)
    return { status: node.status, error: String(node.error ?? '').slice(0, 70), hasResult: Boolean(node.result?.id), runs: node.runs?.map(r => ({ id: r.id.slice(-6), status: r.status, taskId: r.taskId ?? null, resultId: Boolean(r.resultId) })), kind: actions.kind, primary: actions.primary, secondary: actions.secondary, paidRerun: offersPaidRerun(actions) }
  }
  it('H-A 拒绝卡进了批次，资产阶段原任务晚成功：批次不得再发', async () => {
    const { current, placed, r1, first, shot2Calls } = await inFlightPair()
    const beforeBatch = look(nodes().find(n => n.id === placed.id)!)
    const rowStatus = rowsOf(current).find(r => r.shot.shotId === 'shot-2')!.exec.status
    const hold = deferred()
    const original = calls.execute.getMockImplementation()!
    calls.execute.mockImplementation(async (node: GenerationCanvasNode, ctx: never) => { if (node.meta?.anchorId) await hold.promise; return node.meta?.shotId === 'shot-2' && shot2Calls() >= 2 ? (calls.execute.mock.calls.length, imageRun(node.id)) : original(node, ctx) })
    const ui = editor(current), batch = ui.runBatch()
    await vi.waitFor(() => expect(assetSends()).toBe(1))
    r1.resolve(); await first
    const afterLate = look(nodes().find(n => n.id === placed.id)!)
    hold.resolve(); await batch; await quiet()
    facts['H-A'] = { beforeBatch, rowStatus, afterLate, cardRows: confirmCards[0]?.planRows?.map(r => r.id), sendsShot2: sends('shot-2'), expected: 2 }
    expect(sends('shot-2')).toBe(2)
  })
  it('I1 原任务先完成、拒绝后写入：有结果但一直说还在生成，出路', async () => {
    const current = plan(); seed(current)
    const placed = addShot('shot-2')
    const r2 = deferred()
    let shot2Calls = 0
    const r1 = deferred()
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => {
      if (node.meta?.shotId === 'shot-2') { shot2Calls += 1; if (shot2Calls === 1) { await r1.promise; return imageRun(node.id) } await r2.promise; throw refusal() }
      return imageRun(node.id)
    })
    const first = confirmAndRunNode(placed.id, { initiator: 'user' })
    await vi.waitFor(() => expect(shot2Calls).toBe(1))
    const second = confirmAndRunNode(placed.id, { initiator: 'user' })
    await vi.waitFor(() => expect(shot2Calls).toBe(2))
    r1.resolve(); await first
    r2.resolve(); await second
    const node = nodes().find(n => n.id === placed.id)!
    const row = rowsOf(current).find(r => r.shot.shotId === 'shot-2')!
    facts.I1 = { ...look(node), rowStatus: row.exec.status, batchRunnable: deriveStoryboardBatch(rowsOf(current)).runnable.map(r => r.shot.shotId) }
    expect(node.status).not.toBe('error')
  })
  it('I2 拒绝后原任务轮询 tick：拒绝文案被清掉、错误动作变成什么', async () => {
    const { placed, r1, first, r1Ctx } = await inFlightPair()
    const refused = look(nodes().find(n => n.id === placed.id)!)
    r1Ctx().onProgress?.({ phase: 'polling', message: 'still polling', taskId: 'task-1' })
    const afterTick = look(nodes().find(n => n.id === placed.id)!)
    const progress = nodes().find(n => n.id === placed.id)!.progress
    r1.resolve(); await first; await quiet()
    const end = look(nodes().find(n => n.id === placed.id)!)
    facts.I2 = { refused, afterTick, progress, end }
    expect(afterTick.status).toBe('running')
    expect(afterTick.error).toBeFalsy()
    expect(progress?.taskId).toBe('task-1')
  })
  it('I3 渲染层：拒绝之后 R1 超时变可找回，放手放的是 R1', async () => {
    const current = plan(); seed(current)
    const placed = addShot('shot-2')
    const r1 = deferred()
    let shot2Calls = 0
    calls.execute.mockImplementation(async (node: GenerationCanvasNode, ctx: { canvasRun?: { runRecordId: string } }) => {
      shot2Calls += 1
      if (shot2Calls === 1) { facts.I3r1 = ctx.canvasRun?.runRecordId ?? null; await r1.promise; return imageRun(node.id) }
      throw refusal()
    })
    const first = confirmAndRunNode(placed.id, { initiator: 'user' })
    await vi.waitFor(() => expect(shot2Calls).toBe(1))
    // R1 的号由它自己报（执行器拿到的运行记录号）：花钱的那次在主进程准入之前不在运行记录里（归属规则 D1）。
    const r1Id = facts.I3r1
    await confirmAndRunNode(placed.id, { initiator: 'user' })
    r1.reject(new RecoverableTimeoutError({ taskId: 'accepted', vendor: 'fixture', taskKind: 'text_to_image', modelKey: 'fixture-image' }))
    await first
    await vi.waitFor(() => expect(nodes().find(n => n.id === placed.id)!.status).toBe('recoverable'))
    const released = calls.release.mock.calls.map(args => (args[0] as unknown as { runRecordId: string }).runRecordId)
    const node = nodes().find(n => n.id === placed.id)!
    facts.I3 = { r1Id, released, runs: node.runs?.map(r => r.id), status: node.status, error: String(node.error ?? '').slice(0, 60), statusOfRuns: node.runs?.map(r => r.status) }
    expect(released).toContain(r1Id)
    void current
  })
  it('H-E 批次里被拒的那张只给跳过信息，不给付费重试', async () => {
    const current = plan(); seed(current)
    const refusedNode = addShot('shot-1'), ok = addShot('shot-2')
    const anchor = store().addNode({ kind: 'image', prompt: 'actor', meta: { storyboardDesignId: 'design', anchorId: 'actor' } })
    store().appendNodeRun(anchor.id, { id: 'done', status: 'success' }); store().addNodeResult(anchor.id, imageResult('a'))
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => { if (node.id === refusedNode.id) throw refusal(); return imageRun(node.id) })
    await editor(current).runBatch(); await quiet()
    const note = notified()
    const sendsBefore = sendsOf(refusedNode.id)
    facts['H-E'] = { note, sendsBefore, sendsAfterRetry: sendsOf(refusedNode.id), okSends: sendsOf(ok.id) }
    expect(note.filter(n => n.reason === 'generation-failed')).toEqual([])
    expect(note.some(n => n.reason === 'generation-skipped' && n.type === 'info')).toBe(true)
    expect(sendsOf(refusedNode.id)).toBe(sendsBefore)
  })
  it('T8 主节点已上锁且没有结果（老数据）：行是什么状态、批次吞不吞', async () => {
    const current = plan(); seed(current)
    const frozen = addShot('shot-2', { frozen: true })
    const anchor = store().addNode({ kind: 'image', prompt: 'actor', meta: { storyboardDesignId: 'design', anchorId: 'actor' } })
    store().appendNodeRun(anchor.id, { id: 'done', status: 'success' }); store().addNodeResult(anchor.id, imageResult('a'))
    calls.execute.mockImplementation(async (node: GenerationCanvasNode) => imageRun(node.id))
    const rows = rowsOf(current)
    await editor(current).runBatch(); await quiet()
    facts.T8 = { rowStatus: rows.find(r => r.shot.shotId === 'shot-2')!.exec.status, onCard: confirmCards[0]?.planRows?.some(r => r.id === 'shot:shot-2'), sends: sendsOf(frozen.id), notified: notified(), anchorCards: deriveAnchorCardRuntimes({ plan: current, designId: 'design', nodes: nodes() }).length }
  })
})
