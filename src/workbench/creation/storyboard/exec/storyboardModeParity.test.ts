import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getCatalogStoreGeneration, notifyModelOptionsRefresh, preloadModelOptions } from '../../../../config/modelCatalogCache'
import type { ModelOption } from '../../../../config/models'
import { buildAgentModelEntries } from '../../../generationCanvas/agent/availableModels'
import type { ModelCatalogHealthDto, ModelCatalogModelDto } from '../../../api/modelCatalogApi'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../../project/projectSessionTestHarness'
import { PIXVERSE_V6_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/pixverse6'
import type { ShotFrame } from '../../../../../electron/shared/storyboard/shotFrames'
import { resolveShotFramesForModel, resolveShotModeFromInputs } from '../../../../../electron/shared/storyboard/shotFrameResolver'
import type { PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { buildCatalogTaskRequest } from '../../../generationCanvas/runner/catalogTaskActions'
import { resolveGenerationReferences } from '../../../generationCanvas/runner/generationReferenceResolver'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { captureApprovedGenerationInputs } from '../../../generationCanvas/runner/runProjectDelivery'
import { writeBackToNode } from './storyboardNodeWriteBack'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../../workbenchStore'
import { deriveStoryboardRowRuntimes } from './storyboardRowStatus'
import { lazyModelEntryIndex, shotRowArgs, shotRowDrafts } from './storyboardRowDrafts'
import { shotPriceKey, storyboardRowRequests } from './storyboardRowPrices'
import { deriveStoryboardBatch } from './storyboardRowStatus'
import { resolveStoryboardBatchPlanMode, rowsNeedingOpeningFrame } from './storyboardFrameActions'

const fixtureModels: ModelCatalogModelDto[] = [
  {
    modelKey: 'kling-v4', labelZh: '可灵 4.0', kind: 'video', vendorKey: 'apimart',
    meta: { archetypeId: 'kling-v4' }, enabled: true, published: true,
    publishedModes: ['image_to_video', 'text_to_video'], availability: { usable: true }, createdAt: 't', updatedAt: 't',
  },
  {
    modelKey: 'gpt-image-2', labelZh: 'GPT Image 2', kind: 'image', vendorKey: 'apimart',
    meta: { archetypeId: 'agnes-image' }, enabled: true, published: true,
    publishedModes: ['text_to_image'], availability: { usable: true }, createdAt: 't', updatedAt: 't',
  },
]

const health: ModelCatalogHealthDto = {
  ok: true,
  counts: { vendors: 1, enabledVendors: 1, models: fixtureModels.length, enabledModels: fixtureModels.length, mappings: 2, enabledMappings: 2, enabledApiKeys: 0 },
  byKind: [
    { kind: 'image', enabledModels: 1, executableModels: 1 },
    { kind: 'video', enabledModels: 1, executableModels: 1 },
  ],
  issues: [],
}

vi.mock('../../../api/modelCatalogApi', () => ({
  listWorkbenchModelCatalogModels: async ({ kind, vendorKey }: { kind?: string; vendorKey?: string } = {}) =>
    fixtureModels.filter((model) => (!kind || model.kind === kind) && (!vendorKey || model.vendorKey === vendorKey)),
  getWorkbenchAgentModelSnapshot: async (knownRevision?: number) => {
    const revision = getCatalogStoreGeneration()
    if (knownRevision === revision) return { revision }
    const options = await Promise.all([preloadModelOptions('image', 'any-published'), preloadModelOptions('video', 'any-published')])
    return { revision, entries: buildAgentModelEntries(options.flat()) }
  },
  listWorkbenchModelCatalogVendors: async () => [
    { key: 'apimart', name: 'Apimart', enabled: true, authType: 'none', createdAt: 't', updatedAt: 't' },
  ],
  getWorkbenchModelCatalogHealth: async () => health,
}))
vi.mock('../../../api/vendorPreferenceApi', () => ({ getVendorPreference: async () => ({ orderedVendorKeys: [] }) }))

function generatedFrames(count: number): ShotFrame[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `frame-${idx + 1}`,
    source: {
      kind: 'generate',
      prompt: `生成第 ${idx + 1} 帧画面`,
      modelKey: 'gpt-image-2',
      modelVendor: 'apimart',
      modeId: 't2i',
    },
  }))
}

function adoptedFrameNode(designId: string, shotId: string, frameId: string, url: string): GenerationCanvasNode {
  return {
    id: `node-${shotId}-${frameId}`,
    kind: 'image',
    title: frameId,
    position: { x: 0, y: 0 },
    status: 'success',
    result: { id: `res-${frameId}`, type: 'image', url, createdAt: 1 },
    meta: {
      storyboardDesignId: designId,
      shotId,
      storyboardFrameId: frameId,
      ...(frameId === 'frame-1' ? { storyboardKeyframe: true } : {}),
    },
  }
}

function countVideoImages(extras: Record<string, unknown> | undefined): number {
  const input = (extras?.archetypeInput ?? {}) as Record<string, unknown>
  let count = 0
  if (typeof input.first_frame_image === 'string' && input.first_frame_image) count += 1
  if (typeof input.last_frame_image === 'string' && input.last_frame_image) count += 1
  if (Array.isArray(input.image_urls)) count += input.image_urls.length
  return count
}

let session: ProjectSessionTestHarness

beforeEach(async () => {
  notifyModelOptionsRefresh()
  session = createProjectSessionTestHarness()
  await session.open('project-mode-parity')
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  useWorkbenchStore.getState().hydrateWorkbenchDocuments(
    [{ id: 'doc', version: 1, title: '雨夜站台', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }],
    'doc',
  )
})

afterEach(() => {
  session.dispose()
  vi.restoreAllMocks()
})

it('分镜写回：改稿收回原同意后能写，另一批仍在跑时不能覆盖', async () => {
  const ctx = { documentId: 'doc', designId: 'design-1', plan: { title: '雨夜站台', anchors: [], shots: [] }, initiator: 'user' as const }
  const canvas = useGenerationCanvasStore.getState()
  const { id } = canvas.addNode({ kind: 'image', prompt: '原稿' })
  const queue = useGenerationQueueStore.getState()
  const batch = queue.enqueueBatch([[id]], 'project-mode-parity')
  queue.attachCanvasConsent(batch, undefined, captureApprovedGenerationInputs([id]).inspect)
  const write = (prompt: string) => writeBackToNode(ctx, id, () => ({ prompt }))
  const current = () => useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.prompt

  await write('不能替换排队中的原稿')
  expect(current()).toBe('原稿')
  canvas.updateNode(id, { prompt: '改稿' })
  await write('分镜新稿')
  expect(current()).toBe('分镜新稿')

  const second = queue.enqueueBatch([[id]], 'project-mode-parity')
  queue.markRunning(second, id)
  await write('不能盖掉还在跑的那笔')
  expect(current()).toBe('分镜新稿')
  queue.markSettled(second, id, 'success')
  await write('下一版')
  expect(current()).toBe('下一版')
})

describe('分镜行模式、报价、真发请求三处单一主人对拍', () => {
  it('可灵 4.0 + 5 张画面（未点过模式）：甲/乙/丙三种出图进度下，行显示模式、发送键问价模式与真发视频请求三处一致', async () => {
    const [imageModelOptions, videoModelOptions] = await Promise.all([
      preloadModelOptions('image', 'any-published'),
      preloadModelOptions('video', 'any-published'),
    ])
    const shot: PlanShot = {
      index: 1,
      shotId: 'shot-1',
      shotKind: 'video',
      durationSec: 5,
      anchorIds: [],
      modelKey: 'kling-v4',
      modelVendor: 'apimart',
      // 换到可灵 4.0 时用户没点过模式：modeId 为空
      prompt: '镜头缓缓推向湿漉漉的玻璃门。',
      frames: generatedFrames(5),
    }
    const plan: StoryboardPlan = { title: '雨夜站台', anchors: [], shots: [shot] }
    const ctx = { documentId: 'doc', designId: 'design-1', plan }

    const cases: Array<{ label: string; nodes: GenerationCanvasNode[]; expectedPendingFrames: number }> = [
      { label: '（甲）两张首尾都还没出图', nodes: [], expectedPendingFrames: 2 },
      {
        label: '（乙）首帧出了、尾帧没出',
        nodes: [adoptedFrameNode('design-1', 'shot-1', 'frame-1', 'nomi-local://asset/p/f1.png')],
        expectedPendingFrames: 1,
      },
      {
        label: '（丙）两张首尾都出了',
        nodes: [
          adoptedFrameNode('design-1', 'shot-1', 'frame-1', 'nomi-local://asset/p/f1.png'),
          adoptedFrameNode('design-1', 'shot-1', 'frame-5', 'nomi-local://asset/p/f5.png'),
        ],
        expectedPendingFrames: 0,
      },
    ]

    const report: Array<Record<string, unknown>> = []
    for (const c of cases) {
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: c.nodes, edges: [], groups: [], selectedNodeIds: [] })
      const [row] = deriveStoryboardRowRuntimes({
        plan,
        designId: 'design-1',
        imageModelOptions: imageModelOptions as ModelOption[],
        videoModelOptions: videoModelOptions as ModelOption[],
        nodes: c.nodes,
      })
      const rowModeId = row!.mode?.id ?? null

      // 发送键问价单
      const reqMap = await storyboardRowRequests(ctx, { shots: [{ shot: row!.shot, mode: row!.mode }], cards: [] })
      const priceReqs = reqMap.get(shotPriceKey(shot)) ?? []
      const videoPriceReq = priceReqs.at(-1)
      const videoPriceModeId = (videoPriceReq?.request.extras?.archetype as { modeId?: string } | undefined)?.modeId ?? null

      // 点下去真发的视频请求
      const prepared = await shotRowArgs(ctx, row!.shot, row!.mode)
      const drafts = await shotRowDrafts(ctx, row!.shot, prepared, lazyModelEntryIndex())
      const videoDraft = drafts.at(-1)!
      const refs = resolveGenerationReferences(videoDraft.node, { nodes: videoDraft.graph.nodes, edges: videoDraft.graph.edges })
      const outbound = buildCatalogTaskRequest(videoDraft.node, { references: refs })
      const outboundModeId = (outbound.request.extras?.archetype as { modeId?: string } | undefined)?.modeId ?? null
      const outboundImageCount = countVideoImages(outbound.request.extras)

      report.push({
        case: c.label,
        rowModeId,
        priceRequestCount: priceReqs.length,
        videoPriceKind: videoPriceReq?.request.kind ?? null,
        videoPriceModeId,
        outboundKind: outbound.request.kind,
        outboundModeId,
        outboundImageCount,
      })
    }

    for (let i = 0; i < cases.length; i += 1) {
      const r = report[i]!
      expect(r.rowModeId, `${cases[i]!.label} 行上显示的模式`).toBe('i2v')
      expect(r.videoPriceModeId, `${cases[i]!.label} 报价用的视频模式`).toBe('i2v')
      expect(r.outboundModeId, `${cases[i]!.label} 真发请求模式`).toBe('i2v')
      expect(r.outboundImageCount, `${cases[i]!.label} 真发请求带图数`).toBe(2)
      expect(r.priceRequestCount, `${cases[i]!.label} 报价请求笔数（待出画面 + 1 视频）`).toBe(cases[i]!.expectedPendingFrames + 1)
    }

    // 带独立首尾帧模式的模型（PixVerse V6：t2v / i2v / firstlast）：5 张未点过模式自动落到首尾帧，1 张落到图生视频
    const pixverseFive = resolveShotModeFromInputs(PIXVERSE_V6_ARCHETYPE, {
      shotKind: 'video',
      modelKey: 'pixverse-v6',
      frames: generatedFrames(5),
    })
    expect(pixverseFive.mode?.id).toBe('firstlast')
    expect(pixverseFive.frameDisplay.includedCount).toBe(2)
    const pixverseOne = resolveShotModeFromInputs(PIXVERSE_V6_ARCHETYPE, {
      shotKind: 'video',
      modelKey: 'pixverse-v6',
      frames: generatedFrames(1),
    })
    expect(pixverseOne.mode?.id).toBe('i2v')
    expect(pixverseOne.frameDisplay.includedCount).toBe(1)
  })

  it('用户自己点过「文生视频」（t2v）：听用户的，5 张画面全部标「这次不发」、不再写只发 2 张，报价与真发都是文生视频 0 张图', async () => {
    const [imageModelOptions, videoModelOptions] = await Promise.all([
      preloadModelOptions('image', 'any-published'),
      preloadModelOptions('video', 'any-published'),
    ])
    const shot: PlanShot = {
      index: 1,
      shotId: 'shot-1',
      shotKind: 'video',
      durationSec: 5,
      anchorIds: [],
      modelKey: 'kling-v4',
      modelVendor: 'apimart',
      modeId: 't2v',
      prompt: '镜头缓缓推向湿漉漉的玻璃门。',
      frames: generatedFrames(5),
    }
    const plan: StoryboardPlan = { title: '雨夜站台', anchors: [], shots: [shot] }
    const ctx = { documentId: 'doc', designId: 'design-1', plan }
    const [row] = deriveStoryboardRowRuntimes({
      plan,
      designId: 'design-1',
      imageModelOptions: imageModelOptions as ModelOption[],
      videoModelOptions: videoModelOptions as ModelOption[],
      nodes: [],
    })

    expect(row!.mode?.id).toBe('t2v')
    const display = resolveShotFramesForModel(shot, { mode: row!.mode })
    expect(display.includedCount).toBe(0)
    expect(display.isDowngraded).toBe(false)
    expect(display.items.every((item) => !item.included && item.badge === 'excluded')).toBe(true)

    const reqMap = await storyboardRowRequests(ctx, { shots: [{ shot: row!.shot, mode: row!.mode }], cards: [] })
    const priceReqs = reqMap.get(shotPriceKey(shot)) ?? []
    expect(priceReqs).toHaveLength(1)
    expect(priceReqs[0]?.request.kind).toBe('text_to_video')
    expect((priceReqs[0]?.request.extras?.archetype as { modeId?: string } | undefined)?.modeId).toBe('t2v')

    const prepared = await shotRowArgs(ctx, row!.shot, row!.mode)
    const drafts = await shotRowDrafts(ctx, row!.shot, prepared, lazyModelEntryIndex())
    expect(drafts).toHaveLength(1)
    const videoDraft = drafts[0]!
    const refs = resolveGenerationReferences(videoDraft.node, { nodes: videoDraft.graph.nodes, edges: videoDraft.graph.edges })
    const outbound = buildCatalogTaskRequest(videoDraft.node, { references: refs })
    expect(outbound.request.kind).toBe('text_to_video')
    expect((outbound.request.extras?.archetype as { modeId?: string } | undefined)?.modeId).toBe('t2v')
    expect(countVideoImages(outbound.request.extras)).toBe(0)

    // 页脚用同一行作决定，不能为已明确排除的首张追加独立图片任务。
    const runnable = [row!]
    expect.soft(resolveStoryboardBatchPlanMode(plan, ctx.designId, runnable, deriveStoryboardBatch(runnable).excluded, (key) => key).firstFramesOnly).toBe(false)
    expect(rowsNeedingOpeningFrame(ctx, runnable)).toHaveLength(0)
  })
})
