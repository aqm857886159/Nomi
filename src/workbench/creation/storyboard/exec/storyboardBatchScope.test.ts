// 分镜批量「这一批生成谁」：真实 runStoryboardBatch → confirmStoryboardPlanBatch（读卡上的行）→ confirmAndRunPlan → 咽喉；
// 只假执行器、主进程 IPC 与付费卡的点击。成员由共用主人（generationShotScope）定，这里钉入口读到的结论。
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import i18n from '../../../../i18n'
import * as catalog from '../../../../config/modelCatalogCache'
import * as canvasFeedback from '../../../generationCanvas/components/canvasFeedback'
import { runStoryboardBatch } from './storyboardRowActions'
import { deriveStoryboardRowRuntimes } from './storyboardRowStatus'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { useSpendConfirmStore } from '../../../generationCanvas/spend/spendConfirm'
import { useWorkbenchStore } from '../../../workbenchStore'
import { withCanvasGestureContext, type CanvasGestureContext } from '../../../generationCanvas/events/canvasGestureContext'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../../project/projectSessionTestHarness'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../../generationCanvas/model/generationCanvasTypes'
import type { StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import type { PlanRow } from '../../../shared/PlanRows'
import type { PriceCandidate } from '../../../generationCanvas/spend/useNodePricePreview'

const calls = vi.hoisted(() => ({ execute: vi.fn(), consent: vi.fn(), open: vi.fn(), imageDefault: {} as { modelKey?: string; modelVendor?: string } }))
vi.mock('../../../../desktop/bridge', () => ({ getDesktopBridge: () => ({ projects: { applyCanvasNodePatch: vi.fn(async () => ({ applied: true })) } }) }))
vi.mock('../../../library/localProjectStore', () => ({
  readLocalProjectAsync: async () => null,
  saveLocalProject: async (id: string, payload: unknown, name: string) => ({ id, name, version: 1, payload }),
}))
vi.mock('../../../api/taskApi', () => ({ canvasOpenRuns: calls.open, consentCanvasShots: calls.consent, withdrawCanvasShots: vi.fn(), releaseCanvasShotRun: vi.fn(async () => undefined) }))
vi.mock('../../../generationCanvas/runner/generationNodeExecutor', () => ({ generationNodeExecutor: calls.execute }))
vi.mock('../../../generationCanvas/runner/nodeModelHealth', () => ({ recordNodeModelFailure: vi.fn(), recordNodeModelSuccess: vi.fn() }))
vi.mock('../../../../config/useModelOptions', () => ({ preloadModelOptions: async () => [] }))
vi.mock('../../../generationCanvas/agent/availableModels', async importOriginal => ({
  ...await importOriginal<typeof import('../../../generationCanvas/agent/availableModels')>(),
  resolveStoryboardImageDefault: async () => calls.imageDefault, resolveStoryboardVideoDefault: async () => ({}), listAvailableModelsForAgent: async () => [],
}))
vi.mock('../../../generationCanvas/agent/applyCanvasToolCall', () => ({
  applyCanvasToolCall: async (_tool: string, args: { nodes: { clientId: string; prompt?: string; storyboardKeyframe?: boolean; metadata?: Record<string, unknown> }[] }, gesture?: CanvasGestureContext) => {
    const write = () => {
      const clientIdToNodeId: Record<string, string> = {}
      for (const node of args.nodes) {
        clientIdToNodeId[node.clientId] = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: node.prompt ?? 'fixture', meta: { ...node.metadata, ...(node.storyboardKeyframe ? { storyboardKeyframe: true } : {}) } }).id
      }
      return { clientIdToNodeId }
    }
    return gesture ? withCanvasGestureContext(gesture, write) : write()
  },
}))

const result = (id: string): GenerationNodeResult => ({ id: `result-${id}`, type: 'image', url: `https://fixture.invalid/${id}.png`, createdAt: 1 })

let session: ProjectSessionTestHarness
const cards: Array<{ skippedCount?: number; planRows?: readonly PlanRow[]; price?: readonly PriceCandidate[] }> = []
beforeEach(async () => {
  vi.clearAllMocks()
  cards.length = 0
  calls.imageDefault = {}
  calls.open.mockReset().mockResolvedValue([])
  calls.consent.mockReset().mockImplementation(async (input: { shots: Array<{ runRecordId: string }> }) => input.shots.map(shot => `canvas-${shot.runRecordId}`))
  calls.execute.mockReset().mockImplementation(async (node: GenerationCanvasNode) => [result(node.id)])
  session = createProjectSessionTestHarness()
  await session.open('project-a')
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  // 卡开了就点「取消」：这里只读卡上的行，不跑。
  useSpendConfirmStore.setState({ pending: null, queue: [], requestConfirm: async (request: { planRows?: readonly PlanRow[]; price?: readonly PriceCandidate[] }) => { cards.push(request); return false } })
})
afterEach(() => { session.dispose(); vi.restoreAllMocks() })

function seed(current: StoryboardPlan) {
  useWorkbenchStore.setState({ activeDocumentId: 'doc', activeStoryboardId: 'design', storyboardDesignsByDocumentId: { doc: [{ id: 'design', plan: current, documentId: 'doc', title: 'design', committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 } as never] } })
}
const rowsOf = (current: StoryboardPlan) => deriveStoryboardRowRuntimes({ plan: current, designId: 'design', nodes: useGenerationCanvasStore.getState().nodes, imageModelOptions: [], videoModelOptions: [] })
const context = (current: StoryboardPlan) => ({ documentId: 'doc', designId: 'design', plan: current, initiator: 'user' as const })
const anchorRows = () => (cards[0]?.planRows ?? []).filter(row => row.id?.startsWith('anchor:')).map(row => row.id)

function anchorNode(anchorId: string, patch: Partial<GenerationCanvasNode>): void {
  const store = useGenerationCanvasStore.getState()
  const id = store.addNode({ kind: 'image', prompt: anchorId, meta: { storyboardDesignId: 'design', anchorId, referenceSheet: true } }).id
  store.updateNode(id, patch)
}

const twoAnchors = (prompt: string): StoryboardPlan => ({
  title: 'Scope',
  anchors: [
    { id: 'hero', name: 'Hero', kind: 'character', carrier: 'visual', description: 'Hero' },
    { id: 'castle', name: 'Castle', kind: 'scene', carrier: 'visual', description: 'Castle' },
  ],
  shots: [{ index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 2, anchorIds: ['hero', 'castle'], prompt }],
})

it('可找回的参考卡不进分镜批量卡（已经付过钱，出路是免费找回）——旧漏洞：只看有没有图，会列进来再付一次', async () => {
  const current = twoAnchors('Hero walks into the Castle')
  seed(current)
  anchorNode('hero', { status: 'recoverable', error: 'poll timed out' })
  await runStoryboardBatch(context(current), rowsOf(current))
  expect(cards).toHaveLength(1)
  expect(anchorRows()).toEqual(['anchor:castle'])
})

it('已出图的参考卡、生成中的参考卡不进分镜批量卡', async () => {
  const current = twoAnchors('Hero walks into the Castle')
  seed(current)
  anchorNode('hero', { status: 'success', result: result('hero') })
  anchorNode('castle', { status: 'running' })
  await runStoryboardBatch(context(current), rowsOf(current))
  expect(anchorRows()).toEqual([])
})

// 参考卡波次（anchor-wave）的「空闲有结果」格 = 不上卡：出过图、之后回到空闲的参考卡，分镜批量照旧不算它（「生成未生成的」），要重做得单发。
it('出过图、现在空闲的参考卡不进分镜批量卡（照今天的样子）', async () => {
  const current = twoAnchors('Hero walks into the Castle')
  seed(current)
  anchorNode('hero', { status: 'idle', result: result('hero') })
  await runStoryboardBatch(context(current), rowsOf(current))
  expect(anchorRows()).toEqual(['anchor:castle'])
})

// 定妆（meta.frozen）照旧：定了妆的参考卡不再进批量卡重跑（原判据 `!card.locked`，现由主人的「已有结果」格子给出同一结论）。
it('定了妆的参考卡不进分镜批量卡（定妆规则行为不变）', async () => {
  const current = twoAnchors('Hero walks into the Castle')
  seed(current)
  anchorNode('hero', { status: 'success', result: result('hero'), meta: { storyboardDesignId: 'design', anchorId: 'hero', referenceSheet: true, frozen: { at: 1, by: 'user' } } as never })
  await runStoryboardBatch(context(current), rowsOf(current))
  expect(anchorRows()).toEqual(['anchor:castle'])
})

// 已知问题（现状钉住，另做）：参考卡成员按 anchorIds 算；这一镜提示词里没提它的名字时，它出图后自动引用不会把它绑进任何一镜
// （storyboardAutoReference 按名字补），所以这一份钱白花。改法另议，这里只钉住今天的行为，改了这条会红、提醒去看待办。
it('已知问题：anchorIds 里有、提示词没提名字的参考卡仍被列进批量卡（出图后不会被绑进任何一镜）', async () => {
  const current = twoAnchors('Hero stands alone in a field')
  seed(current)
  await runStoryboardBatch(context(current), rowsOf(current))
  expect(anchorRows()).toEqual(['anchor:hero', 'anchor:castle'])
})

// 分镜方案「生成未生成的 N 镜」卡上的预估（0.26 体检 M2）：卡上每一行都带着它要问的价（参考卡、镜头都按随后真发的草稿问），
// 由卡上的共用费用块按勾选合计——旧代码这张卡不带任何问价单，卡上没有价。
it('分镜批量卡每一行都带着要问的价（参考卡按草稿问、镜头按随后真发的那几个问）', async () => {
  const current = twoAnchors('Hero walks into the Castle')
  seed(current)
  await runStoryboardBatch(context(current), rowsOf(current))
  const rowIds = (cards[0]?.planRows ?? []).map(row => row.id)
  expect(rowIds).toEqual(['anchor:hero', 'anchor:castle', 'shot:shot-1'])
  expect(new Set((cards[0]?.price ?? []).map(candidate => candidate.rowId))).toEqual(new Set(rowIds))
})

// 草稿那条路真问得出价：选了默认模型时，每一行的问价单都是那家、那个模型（不是全变成「价未知」——
// 草稿图拼坏时问价会吞错回 null，卡上只剩「价未知」而别的断言照绿，这条专门钉住它）。
it('分镜批量卡：有默认模型时每一行都问得出价（问价单是那家那个模型，不是空的）', async () => {
  calls.imageDefault = { modelKey: 'gpt-image-2', modelVendor: 'apimart' }
  const current = twoAnchors('Hero walks into the Castle')
  seed(current)
  await runStoryboardBatch(context(current), rowsOf(current))
  const price = cards[0]?.price ?? []
  expect(price.map(candidate => candidate.rowId)).toEqual(expect.arrayContaining(['anchor:hero', 'anchor:castle', 'shot:shot-1']))
  for (const candidate of price) {
    expect(candidate.request, candidate.rowId).toMatchObject({ vendorKey: 'apimart', request: { extras: expect.objectContaining({ modelKey: 'gpt-image-2' }) } })
  }
})

it('quotes only four of six shots when two saved providers have disappeared', async () => {
  const current: StoryboardPlan = {
    title: 'Scope',
    anchors: [],
    shots: [1, 2, 3, 4, 5, 6].map(index => ({
      index, shotId: String(index), shotKind: 'image' as const, durationSec: 2, anchorIds: [],
      prompt: 'Scene', modelKey: 'zz-shared', modelVendor: index % 3 ? 'live' : 'deleted',
    })),
  }
  seed(current)
  const rows = deriveStoryboardRowRuntimes({
    plan: current, nodes: [], designId: 'design', videoModelOptions: [],
    imageModelOptions: [{ value: 'zz-shared', label: 'Shared', vendor: 'live' }],
  })
  await runStoryboardBatch(context(current), rows)
  const expected = ['shot:1', 'shot:2', 'shot:4', 'shot:5']
  expect(cards).toHaveLength(1)
  expect(cards[0].skippedCount).toBe(2)
  expect(cards[0].planRows?.map(row => row.id)).toEqual(expected)
  expect(cards[0].price?.map(candidate => candidate.rowId)).toEqual(expected)
  expect(cards[0].planRows?.map(row => row.aside)).toEqual(Array(4).fill('Shared'))
})

it('does not quote or dispatch when every saved provider is gone', async () => {
  const current = twoAnchors('Scene')
  current.shots[0].modelKey = 'zz-shared'
  current.shots[0].modelVendor = 'deleted'
  seed(current)
  const rows = deriveStoryboardRowRuntimes({
    plan: current, nodes: [], designId: 'design', videoModelOptions: [],
    imageModelOptions: [{ value: 'zz-shared', label: 'Shared', vendor: 'live' }],
  })
  await expect(runStoryboardBatch(context(current), rows)).resolves.toBe('nothing-to-run')
  expect(cards).toHaveLength(0)
  expect(calls.consent).not.toHaveBeenCalled()
  expect(calls.execute).not.toHaveBeenCalled()
})

it('uses the original-model label when a sendable catalog row only repeats its internal key', async () => {
  const current = twoAnchors('Scene')
  current.shots[0].anchorIds = []
  current.shots[0].modelKey = 'zz-shared'
  current.shots[0].modelVendor = 'live'
  seed(current)
  const rows = deriveStoryboardRowRuntimes({
    plan: current, nodes: [], designId: 'design', videoModelOptions: [],
    imageModelOptions: [{ value: 'zz-shared', label: 'zz-shared', vendor: 'live' }],
  })
  await runStoryboardBatch(context(current), rows)
  expect(cards[0].planRows?.map(row => row.aside)).toEqual([i18n.t('generationCommon.parameters.originalModel')])
  expect(JSON.stringify(cards[0].planRows)).not.toContain('zz-shared')
})

it('reports a deleted provider separately from an occupied shot when neither can run', async () => {
  const current: StoryboardPlan = {
    title: 'Mixed skips',
    anchors: [],
    shots: ['deleted', 'live'].map((modelVendor, index) => ({
      index: index + 1,
      shotId: modelVendor,
      shotKind: 'image' as const,
      durationSec: 2,
      anchorIds: [],
      prompt: 'Scene',
      modelKey: 'zz-shared',
      modelVendor,
    })),
  }
  seed(current)
  const node = useGenerationCanvasStore.getState().addNode({
    kind: 'image',
    prompt: 'Scene',
    meta: { storyboardDesignId: 'design', shotId: 'live' },
  })
  calls.open.mockResolvedValue([{ nodeId: node.id }])
  const rows = deriveStoryboardRowRuntimes({
    plan: current,
    nodes: useGenerationCanvasStore.getState().nodes,
    designId: 'design',
    videoModelOptions: [],
    imageModelOptions: [{ value: 'zz-shared', label: 'Shared', vendor: 'live' }],
  })
  const feedback = vi.spyOn(canvasFeedback, 'reportCanvasFeedback').mockImplementation(() => {})
  await expect(runStoryboardBatch(context(current), rows)).resolves.toBe('nothing-to-run')
  expect(feedback).toHaveBeenCalledTimes(2)
  expect(feedback).toHaveBeenCalledWith(
    i18n.t('generationCommon.batchPlan.excluded', { count: 1 }),
    'warning',
    expect.objectContaining({ identity: 'storyboard-batch-unavailable' }),
  )
  expect(feedback).toHaveBeenCalledWith(
    i18n.t('generationCommon.batchPlan.openRunsSkipped', { count: 1 }),
    'info',
    expect.objectContaining({ identity: 'canvas-open-skipped' }),
  )
  expect(cards).toHaveLength(0)
  expect(calls.consent).not.toHaveBeenCalled()
  expect(calls.execute).not.toHaveBeenCalled()
})

it('resolves catalog display name and attaches deduplicated reference count and thumbnails on the batch confirm card', async () => {
  const current: StoryboardPlan = {
    title: 'Product edit',
    anchors: [],
    shots: [{
      index: 1,
      shotId: 'product-1',
      shotKind: 'image',
      durationSec: 2,
      anchorIds: [],
      prompt: 'Morning bathroom marble vanity',
      modelKey: 'gemini-nano-banana-2.1',
      modelVendor: 'apimart',
      referenceBindings: {
        image_ref: [
          { url: 'nomi-local://asset/hand-cream.png', name: 'Hand cream' },
          { url: 'nomi-local://asset/hand-cream.png', name: 'Hand cream duplicate' },
        ],
      },
    }],
  }
  seed(current)
  catalog.resetCatalogStoreForTests()
  catalog.applyPushedCatalogSnapshot({
    revision: 1,
    vendors: [{ key: 'apimart', name: 'APIMart' }],
    models: [{
      vendorKey: 'apimart',
      modelKey: 'gemini-nano-banana-2.1',
      kind: 'image',
      labelZh: 'Nano Banana 2.1',
      published: true,
    }],
  })
  try {
    const rows = deriveStoryboardRowRuntimes({
      plan: current,
      nodes: [],
      designId: 'design',
      videoModelOptions: [],
      imageModelOptions: [{ value: 'gemini-nano-banana-2.1', label: 'gemini-nano-banana-2.1', vendor: 'apimart' }],
    })
    await runStoryboardBatch(context(current), rows)
    expect(cards[0].planRows).toHaveLength(1)
    expect(cards[0].planRows?.[0]).toMatchObject({
      aside: 'Nano Banana 2.1',
      detail: i18n.t('storyboardEditor.batch.refCount', { count: 1 }),
      thumbnails: ['nomi-local://asset/hand-cream.png'],
    })
    expect(JSON.stringify(cards[0].planRows)).not.toContain('gemini-nano-banana-2.1')
  } finally {
    catalog.resetCatalogStoreForTests()
  }
})
