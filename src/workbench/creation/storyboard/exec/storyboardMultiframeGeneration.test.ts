import React from 'react'
import { createReactTestRenderer } from '../../../ai/v4/testReactRenderer'
import { useStoryboardDefaultModel } from '../shotRow/useStoryboardDefaultModel'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyPushedCatalogSnapshot, getCatalogStoreGeneration, preloadModelOptions, resetCatalogStoreForTests } from '../../../../config/modelCatalogCache'
import { buildAgentModelEntries } from '../../../generationCanvas/agent/availableModels'
import type { ModelCatalogHealthDto, ModelCatalogModelDto } from '../../../api/modelCatalogApi'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../../project/projectSessionTestHarness'
import { GENERATION_RECOMMENDATION_TASK_KINDS } from '../../../../../electron/shared/contracts/generationRecommendationContract'
import { KLING_4_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/kling4'
import { FLUX_3_VIDEO_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/museFluxVideo'
import { DREAMINA_MULTIFRAME_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/dreaminaMultiframe'
import { splitTransitionLines } from '../../../../../electron/catalog/dreaminaCodec'
import { awaitedMediaToken } from '../../../../../electron/shared/canvas/approvedRequest'
import { buildCatalogTaskRequest } from '../../../generationCanvas/runner/catalogTaskActions'
import { resolveGenerationReferences } from '../../../generationCanvas/runner/generationReferenceResolver'
import { resolveModelArchetype, EVERY_VARIANT } from '../../../../../electron/shared/modelArchetypes'
import { savedShotSchema } from '../../../../../electron/shared/storyboard/storyboardPlanSchema'
import { patchGeneratedFramePlanById, setShotEndpointChoice, type ShotFrame } from '../../../../../electron/shared/storyboard/shotFrames'
import { compileShotOutbound } from '../../../generationCanvas/agent/storyboardPromptCompiler'
import { storyboardShotToCreateNodesArgs, type PlanAnchor, type PlanShot, type StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import type { GenerationNodeExecutor } from '../../../generationCanvas/runner/generationNodeExecutor'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../../workbenchStore'
import { useSpendConfirmStore } from '../../../generationCanvas/spend/spendConfirm'
import { deriveShotRowExec, type StoryboardRowRuntime } from './storyboardRowStatus'
import { effectiveStoryboardModelOption, shotModelChoice } from '../shotRow/shotRowModel'
import { lazyModelEntryIndex, shotFrameArgs, shotFrameDraft, shotRowArgs, shotRowDrafts } from './storyboardRowDrafts'
import { generateAnchorCard, generateShotFrame, regenerateAnchorCard, regenerateShotRow, runStoryboardBatch } from './storyboardRowActions'

/** 镜头行模型框里亮着的那一项：和生产同一口——先定身份，再按用户排的顺序找目录行。 */
const shownModelOption = (options: readonly ModelOption[], shot: PlanShot, node: GenerationCanvasNode, recommended: ModelOption) =>
  effectiveStoryboardModelOption(options, shotModelChoice(shot, node, { modelKey: recommended.modelKey, modelVendor: recommended.vendor }), calls.vendorOrder)

const calls = vi.hoisted(() => ({
  execute: vi.fn<GenerationNodeExecutor>(), confirm: vi.fn(), consent: vi.fn(), imageDefault: 'gpt-image-2', vendorOrder: [] as string[],
}))

const fixtureModels: ModelCatalogModelDto[] = [
  {
    modelKey: 'flux-3-video', labelZh: 'FLUX 3 Video', kind: 'video', vendorKey: 'apimart',
    meta: { archetypeId: 'flux-3-video' }, enabled: true, published: true,
    publishedModes: ['image_to_video', 'text_to_video'], availability: { usable: true }, createdAt: 't', updatedAt: 't',
  },
  {
    modelKey: 'kling-v4', labelZh: 'Kling 4', kind: 'video', vendorKey: 'apimart',
    meta: { archetypeId: 'kling-v4' }, enabled: true, published: true,
    publishedModes: ['image_to_video', 'text_to_video'], availability: { usable: true }, createdAt: 't', updatedAt: 't',
  },
  {
    modelKey: 'dreamina-multiframe', labelZh: 'Dreamina Multiframe', kind: 'video', vendorKey: 'dreamina',
    meta: { archetypeId: 'dreamina-multiframe' }, enabled: true, published: true,
    publishedModes: ['image_to_video'], availability: { usable: true }, createdAt: 't', updatedAt: 't',
  },
  {
    modelKey: 'MiniMax-H3', labelZh: 'MiniMax-H3', kind: 'video', vendorKey: 'apimart',
    enabled: true, published: true, publishedModes: ['image_to_video', 'text_to_video'], availability: { usable: true }, createdAt: 't', updatedAt: 't',
  },
  {
    modelKey: 'gpt-image-2.5-flare', labelZh: 'GPT Image 2.5 Flare', kind: 'image', vendorKey: 'apimart',
    meta: { archetypeId: 'gpt-image-2.5-flare' }, enabled: true, published: true,
    publishedModes: ['text_to_image', 'image_edit'], availability: { usable: true }, createdAt: 't', updatedAt: 't',
  },
  {
    modelKey: 'gpt-image-2.6-sunburst', labelZh: 'GPT Image 2.6 Sunburst', kind: 'image', vendorKey: 'apimart',
    meta: { archetypeId: 'gpt-image-2.6-sunburst' }, enabled: true, published: true,
    publishedModes: ['text_to_image', 'image_edit'], availability: { usable: true }, createdAt: 't', updatedAt: 't',
  },
  {
    modelKey: 'gpt-image-2', labelZh: 'GPT Image 2', kind: 'image', vendorKey: 'apimart',
    meta: { archetypeId: 'agnes-image' }, enabled: true, published: true,
    publishedModes: ['text_to_image'], availability: { usable: true }, createdAt: 't', updatedAt: 't',
  },
]

fixtureModels.push({ ...fixtureModels.at(-1)!, vendorKey: 'openai' })

const health: ModelCatalogHealthDto = {
  ok: true,
  counts: { vendors: 3, enabledVendors: 3, models: fixtureModels.length, enabledModels: fixtureModels.length, mappings: 6, enabledMappings: 6, enabledApiKeys: 0 },
  byKind: [
    { kind: 'image', enabledModels: 2, executableModels: 2 },
    { kind: 'video', enabledModels: 4, executableModels: 4 },
  ],
  issues: [],
}

vi.mock('../../../generationCanvas/runner/approvedCanvasRequest', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../generationCanvas/runner/approvedCanvasRequest')>()),
  ...(await import('../../../generationCanvas/runner/approvedCanvasRequestTestUtils')).approvalsForTest,
}))
vi.mock('../../../api/modelCatalogApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/modelCatalogApi')>()),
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
    { key: 'openai', name: 'OpenAI', enabled: true, authType: 'none', createdAt: 't', updatedAt: 't' },
    { key: 'dreamina', name: 'Dreamina', enabled: true, authType: 'none', createdAt: 't', updatedAt: 't' },
  ],
  getWorkbenchModelCatalogHealth: async () => health,
}))
vi.mock('../../../api/vendorPreferenceApi', () => ({ getVendorPreference: async () => ({ orderedVendorKeys: calls.vendorOrder }) }))
vi.mock('../../../api/taskApi', () => ({
  canvasResendDecide: (input: Parameters<typeof import('../../../api/canvasResendDecideTestUtils').canvasResendDecideLikeMain>[0]) =>
    import('../../../api/canvasResendDecideTestUtils').then((fake) => fake.canvasResendDecideLikeMain(input)),
  canvasOpenRuns: vi.fn(async () => []),
  consentCanvasShots: calls.consent,
  withdrawCanvasShots: vi.fn(),
  releaseCanvasShotRun: vi.fn(async () => undefined),
}))
vi.mock('../../../generationCanvas/runner/generationNodeExecutor', () => ({ generationNodeExecutor: calls.execute }))

const KLING_I2V = KLING_4_ARCHETYPE.modes.find((mode) => mode.id === 'i2v')!
const FLUX_I2V = FLUX_3_VIDEO_ARCHETYPE.modes.find((mode) => mode.id === 'i2v')!
const DREAMINA_MF = DREAMINA_MULTIFRAME_ARCHETYPE.modes.find((mode) => mode.id === 'multiframe')!

function assetFrames(count: number): ShotFrame[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `frame-${idx + 1}`,
    source: {
      kind: 'asset',
      binding: { url: `nomi-local://asset/p/assets/f-${idx + 1}.png`, name: `画面 ${idx + 1}` },
    },
  }))
}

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


const fixtureVendors = ['apimart', 'openai', 'dreamina'].map(key => ({ key, name: key, enabled: true }))
let catalogRevision = 0
function setImageDefault(modelKey: string) {
  calls.imageDefault = modelKey
  const recommendations = Object.fromEntries(GENERATION_RECOMMENDATION_TASK_KINDS.map(task => [task, {
    saved: task === 'text_to_image' || task === 'image_edit' ? { modelKey, vendorKey: 'apimart' } : null,
    short: [], long: [],
  }]))
  expect(applyPushedCatalogSnapshot({ revision: ++catalogRevision, models: fixtureModels, vendors: fixtureVendors, mappings: [], health, generationRecommendations: recommendations })).toBe('applied')
}

let session: ProjectSessionTestHarness

beforeEach(async () => {
  resetCatalogStoreForTests()
  setImageDefault('gpt-image-2')
  calls.execute.mockReset().mockImplementation(async (node) => [{
    id: `result-${node.id}`,
    type: node.kind === 'image' ? 'image' : 'video',
    url: `https://fixture.invalid/${node.id}.${node.kind === 'image' ? 'png' : 'mp4'}`,
    createdAt: 1,
  }])
  calls.confirm.mockReset().mockResolvedValue(true)
  calls.consent.mockReset().mockImplementation(async (input: { shots: Array<{ runRecordId: string }> }) =>
    input.shots.map((one) => `canvas-${one.runRecordId}`),
  )
  vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockImplementation(calls.confirm)
  session = createProjectSessionTestHarness()
  await session.open('project-a')
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  useWorkbenchStore.getState().hydrateWorkbenchDocuments(
    [{ id: 'doc', version: 1, title: '末班车', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }],
    'doc',
  )
})

afterEach(() => {
  session.dispose()
  vi.restoreAllMocks()
})

const quiet = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await vi.waitFor(() =>
    expect(Object.values(useGenerationQueueStore.getState().batches).every((b) => (b as { finishedAt?: number }).finishedAt)).toBe(true),
  )
}

describe('分镜多画面接上生成：出站、报价、批次与老项目一字不差', () => {
  // 0.26.0 存的老项目里，镜头可能只记着型号、没记哪一家。点之前就写明用哪一家，点了头，发出去的就是那一家。
  it('没记着哪一家的镜：清单上写明会用哪一家、一起报价，发出去的就是那一家；点头后那一家变了，写明新的那家再问一次，没点就不发', async () => {
    const old: PlanShot = { shotId: 'old', index: 1, shotKind: 'image', durationSec: 2, anchorIds: [], prompt: '旧图' }
    const bare: PlanShot = { ...old, shotId: 'bare', index: 2, modelKey: 'gpt-image-2' }
    const good: PlanShot = { ...old, shotId: 'good', index: 3, modelKey: 'gpt-image-2', modelVendor: 'apimart' }
    const canvas = useGenerationCanvasStore.getState
    const oldNode = { id: 'old-node', title: '旧图', kind: 'image' as const, position: { x: 0, y: 0 }, status: 'success' as const,
      meta: { storyboardDesignId: 'design', shotId: 'old' },
      result: { id: 'v1', createdAt: 1, type: 'image' as const, model: 'gpt-image-2', url: 'https://fixture.invalid/v1.png' } }
    const seed = (nodes: typeof oldNode[]) => canvas().restoreSnapshot({ nodes, edges: [], groups: [] })
    seed([oldNode])
    const plan = { title: '混排', anchors: [], shots: [old, bare, good] }
    const ctx = { documentId: 'doc', designId: 'design', plan, initiator: 'user' as const }
    const rows = (shots: PlanShot[], currentPlan = plan) => shots.map(shot => ({
      shot, mode: null, exec: deriveShotRowExec({ plan: currentPlan, shot, designId: 'design', nodes: canvas().nodes, mode: null }),
    }))
    await runStoryboardBatch(ctx, rows(plan.shots))
    await quiet()
    const card = calls.confirm.mock.calls[0]![0]
    const sent = () => calls.execute.mock.calls.map(([node]) => `shot:${String(node.meta?.shotId)} ${String(node.meta?.modelVendor)}`).sort()
    const shown = card.planRows.map((row: { id: string; detail: string }) => `${row.id} ${/（(.+?)）/.exec(row.detail)?.[1]?.toLowerCase()}`).sort()
    expect(shown).toEqual(['shot:bare openai', 'shot:good apimart', 'shot:old openai'])
    expect(card.planRows.every((row: { checked: boolean }) => row.checked)).toBe(true)
    expect(card.price.map((candidate: { rowId: string }) => candidate.rowId).sort()).toEqual(['shot:bare', 'shot:good', 'shot:old'])
    expect(sent()).toEqual(shown)

    // 报价那一刻还知道上次是 apimart 出的；确认卡开着时这条记录没了，算出来就成了另一家：不许拿旧的点头去发。
    const identified = { ...oldNode, result: { ...oldNode.result, provenance: { provider: 'apimart', modelKey: 'gpt-image-2', timestamp: 1 } } }
    seed([identified])
    calls.execute.mockClear()
    calls.confirm.mockClear().mockImplementationOnce(async () => { seed([oldNode]); return true }).mockResolvedValueOnce(false)
    const latePlan = { ...plan, shots: [old, good] }
    await runStoryboardBatch({ ...ctx, plan: latePlan }, rows(latePlan.shots, latePlan))
    await quiet()
    expect(calls.confirm.mock.calls[0]![0].planRows).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'shot:old', checked: true })]))
    const again = calls.confirm.mock.calls[1]![0].planRows.find((row: { id: string }) => row.id === 'old-node')
    expect(again.detail.toLowerCase()).toContain('openai')
    expect(sent()).toEqual([])
    expect(canvas().nodes.find(node => node.id === 'old-node')?.result?.id).toBe('v1')
  })

  it('主进程只改推荐时，行和首帧重新取完整身份；旧报价确认不能把新建议偷偷发出去', async () => {
    const first = { modelKey: 'gpt-image-2', vendorKey: 'apimart' }
    const next = { modelKey: 'gpt-image-2.6-sunburst', vendorKey: 'apimart' }
    const push = (model: typeof first | null) => applyPushedCatalogSnapshot({
      revision: ++catalogRevision, models: fixtureModels, vendors: fixtureVendors, mappings: [], health,
      generationRecommendations: Object.fromEntries(GENERATION_RECOMMENDATION_TASK_KINDS.map(task => [task, {
        saved: null, short: model && (task === 'text_to_image' || task === 'image_edit') ? [model] : [], long: [],
      }])),
    })
    expect(push(first)).toBe('applied')
    const options = await preloadModelOptions('image', 'any-published')
    const order: string[] = []
    const shot: PlanShot = { shotId: 'shot-1', index: 1, shotKind: 'image', durationSec: 2, anchorIds: [], prompt: '车站' }
    const plan = { title: '推荐', anchors: [], shots: [shot] }
    const ctx = { documentId: 'doc', designId: 'design', plan, initiator: 'user' as const }
    let shown: ReturnType<typeof useStoryboardDefaultModel> = {}
    const renderer = createReactTestRenderer()
    function Row() {
      shown = useStoryboardDefaultModel('image', options, order, shot)
      return null
    }
    renderer.render(React.createElement(Row))
    expect(shown).toMatchObject({ modelKey: first.modelKey, modelVendor: first.vendorKey, modelAuto: true })
    expect(push(next)).toBe('applied')
    renderer.flushPassiveEffects()
    expect(shown).toMatchObject({ modelKey: next.modelKey, modelVendor: next.vendorKey, modelAuto: true })
    const [draft] = await shotRowDrafts(ctx, shot, await shotRowArgs(ctx, shot, null), lazyModelEntryIndex())
    expect(draft.price.request).toMatchObject({ vendorKey: next.vendorKey, request: { extras: { modelKey: next.modelKey } } })

    calls.confirm.mockImplementationOnce(async () => { push(first); return true }).mockResolvedValueOnce(false)
    await runStoryboardBatch(ctx, [{ shot, mode: null, exec: deriveShotRowExec({ plan, shot, designId: 'design', nodes: [], mode: null }) }])
    await quiet()
    const sent = calls.execute.mock.calls.map(([node]) => node.meta?.modelKey)
    expect(sent).not.toContain(first.modelKey)
    expect(calls.confirm).toHaveBeenCalledTimes(2)
    expect(calls.confirm.mock.calls[1]?.[0].price[0].request).toMatchObject({ vendorKey: first.vendorKey, request: { extras: { modelKey: first.modelKey } } })
    expect(calls.confirm.mock.calls[0]?.[0].price[0].request).toMatchObject({ vendorKey: next.vendorKey, request: { extras: { modelKey: next.modelKey } } })

    expect(push(null)).toBe('applied')
    renderer.flushPassiveEffects()
    expect(shown.modelKey).toBeUndefined()
    const empty = { ...shot, shotId: 'new' }
    const emptyContext = { ...ctx, plan: { ...plan, shots: [empty] } }
    const missing = await shotRowArgs(emptyContext, empty, null)
    expect(missing.args.nodes.at(-1)?.modelKey).toBeUndefined()
    const [unknown] = await shotRowDrafts(emptyContext, empty, missing, lazyModelEntryIndex())
    expect(unknown.price.request).toBeNull()
    renderer.close()
  })
  it('新镜按真实任务和时长消费主进程推荐，落位档位与清晰度随报价一道走', async () => {
    const mini = { modelKey: 'doubao-seedance-2.0', vendorKey: 'apimart', variantId: 'mini', starterResolution: '480p' }
    const long = { modelKey: 'doubao-seedance-2.5', vendorKey: 'apimart', starterResolution: '480p' }
    const ref = { modelKey: 'kling-v4', vendorKey: 'apimart' }
    const edit = { modelKey: 'gpt-image-2.6-sunburst', vendorKey: 'apimart' }
    const models = [...fixtureModels,
      { ...fixtureModels[0]!, modelKey: mini.modelKey, meta: { archetypeId: 'seedance-2' } },
      { ...fixtureModels[0]!, modelKey: long.modelKey, meta: { archetypeId: 'seedance-2.5-apimart' } }]
    const recommendations = Object.fromEntries(GENERATION_RECOMMENDATION_TASK_KINDS.map(task => [task, {
      saved: null, short: task === 'text_to_video' ? [mini] : task === 'image_to_video' ? [ref] : task === 'image_edit' ? [edit] : [{ modelKey: 'gpt-image-2', vendorKey: 'apimart' }],
      long: task === 'text_to_video' ? [long] : [],
    }]))
    expect(applyPushedCatalogSnapshot({ revision: ++catalogRevision, models, vendors: [{ key: 'apimart', name: 'APIMart', enabled: true }], mappings: [], health, generationRecommendations: recommendations })).toBe('applied')
    const shots: PlanShot[] = [
      { shotId: 'short', index: 1, shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '短镜' },
      { shotId: 'long', index: 2, shotKind: 'video', durationSec: 20, anchorIds: [], prompt: '长镜' },
      { shotId: 'ref', index: 3, shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '图生', frames: [{ id: 'frame-1', source: { kind: 'asset', binding: { url: 'https://fixture.invalid/start.png' } } }] },
    ]
    const plan = { title: '推荐', anchors: [], shots }
    const ctx = { documentId: 'doc', designId: 'design', plan }
    const entries = lazyModelEntryIndex()
    const prepared = await Promise.all(shots.map(shot => shotRowArgs(ctx, shot, null)))
    expect(prepared.map(row => row.args.nodes.at(-1))).toMatchObject([
      { modelKey: mini.modelKey, modelVendor: mini.vendorKey, variantId: 'mini', modelAuto: true, params: { resolution: '480p', duration: 5 } },
      { modelKey: long.modelKey, modelVendor: long.vendorKey, modelAuto: true, params: { resolution: '480p', duration: 20 } },
      { modelKey: ref.modelKey, modelVendor: ref.vendorKey, modelAuto: true },
    ])
    const drafts = await Promise.all(shots.map((shot, index) => shotRowDrafts(ctx, shot, prepared[index]!, entries)))
    expect(drafts.map(row => row.at(-1)?.price.request)).toMatchObject([
      { vendorKey: mini.vendorKey, request: { extras: { modelKey: mini.modelKey, resolution: '480p' } } },
      { vendorKey: long.vendorKey, request: { extras: { modelKey: long.modelKey, resolution: '480p' } } },
      { vendorKey: ref.vendorKey, request: { extras: { modelKey: ref.modelKey } } },
    ])
    const generated: PlanShot = { ...shots[2]!, shotId: 'frame-edit', frames: [{ id: 'frame-1',
      source: { kind: 'generate', prompt: '参考图改一版', referenceBindings: { image_ref: [{ url: 'https://fixture.invalid/ref.png' }] } },
    }] }
    const frameContext = { ...ctx, plan: { ...plan, shots: [generated] } }
    const frameArgs = await shotFrameArgs(frameContext, generated, 'frame-1')
    expect(frameArgs?.nodes[0]).toMatchObject({ modelKey: edit.modelKey, modelVendor: edit.vendorKey, modelAuto: true })
    const frameDraft = await shotFrameDraft(frameContext, generated, 'frame-1', frameArgs, entries)
    expect(frameDraft?.price.request).toMatchObject({ vendorKey: edit.vendorKey, request: { kind: 'image_edit', extras: { modelKey: edit.modelKey } } })

  })

  it('五张换成收两张的模型：只发首尾两张、另三张没丢，换首尾与切回后原样都在', async () => {
    const fiveAssets = assetFrames(5)
    const klingShot: PlanShot = {
      index: 4,
      shotId: 'shot-4',
      shotKind: 'video',
      durationSec: 5,
      anchorIds: [],
      modelKey: 'kling-v4',
      modelVendor: 'apimart',
      modeId: 'i2v',
      prompt: '镜头穿过怀表的裂纹',
      frames: fiveAssets,
    }

    // 1. 默认 5 → 2：出站只有 #1（first_frame）和 #5（last_frame），#2/#3/#4 不发、也没从 shot.frames 丢掉
    const defaultOutbound = compileShotOutbound(klingShot, 'shot', { mode: KLING_I2V })
    expect(defaultOutbound.prompt).toBe('镜头穿过怀表的裂纹')
    expect(defaultOutbound.referenceBindings.first_frame?.map((b) => b.url)).toEqual(['nomi-local://asset/p/assets/f-1.png'])
    expect(defaultOutbound.referenceBindings.last_frame?.map((b) => b.url)).toEqual(['nomi-local://asset/p/assets/f-5.png'])
    expect(defaultOutbound.referenceBindings.image_ref).toBeUndefined()
    expect(klingShot.frames).toHaveLength(5)

    // 2. 「更换首尾」点 #4 与 #2 → 按顺序只发 #2（first_frame）和 #4（last_frame）
    const customPairShot: PlanShot = {
      ...klingShot,
      ...setShotEndpointChoice(klingShot, { modelKey: 'kling-v4', modeId: 'i2v', frameIds: ['frame-4', 'frame-2'] }),
    }
    const customOutbound = compileShotOutbound(customPairShot, 'shot', { mode: KLING_I2V })
    expect(customOutbound.referenceBindings.first_frame?.map((b) => b.url)).toEqual(['nomi-local://asset/p/assets/f-2.png'])
    expect(customOutbound.referenceBindings.last_frame?.map((b) => b.url)).toEqual(['nomi-local://asset/p/assets/f-4.png'])

    // 3. 切回 FLUX 3 Video（收 10 张）：五张按原顺序全部恢复出站
    const backToFlux: PlanShot = { ...customPairShot, modelKey: 'flux-3-video', modeId: 'i2v' }
    const fluxOutbound = compileShotOutbound(backToFlux, 'shot', { mode: FLUX_I2V })
    expect(fluxOutbound.referenceBindings.image_ref?.map((b) => b.url)).toEqual([
      'nomi-local://asset/p/assets/f-1.png',
      'nomi-local://asset/p/assets/f-2.png',
      'nomi-local://asset/p/assets/f-3.png',
      'nomi-local://asset/p/assets/f-4.png',
      'nomi-local://asset/p/assets/f-5.png',
    ])

    // 4. 五张待生成画面在 Kling 4 上做草稿与报价：只建首尾两张图 + 1 条视频（共 3 份，不为被排除的 3 张建节点或计价）
    const fiveGenShot: PlanShot = { ...klingShot, frames: generatedFrames(5) }
    const plan: StoryboardPlan = { title: '末班车', anchors: [], shots: [fiveGenShot] }
    const ctx = { documentId: 'doc', designId: 'design', plan }
    const prepared = await shotRowArgs(ctx, fiveGenShot, KLING_I2V)
    const drafts = await shotRowDrafts(ctx, fiveGenShot, prepared, lazyModelEntryIndex())
    expect(drafts).toHaveLength(3)
    expect(drafts.slice(0, 2).map((d) => d.node.meta?.storyboardFrameId)).toEqual(['frame-1', 'frame-5'])
    expect(drafts[2]?.node.kind).toBe('video')
  })

  it('二十张画面按顺序发出并带 19 段过渡词，草稿只为缺失的生成帧建图', async () => {
    const frames = assetFrames(20)
    frames[18] = { id: 'frame-19', source: { kind: 'generate', prompt: '挂钟特写', modelKey: 'gpt-image-2', modelVendor: 'apimart', modeId: 't2i' } }
    frames[19] = { id: 'frame-20', source: { kind: 'generate', prompt: '回到玻璃门前', modelKey: 'gpt-image-2', modelVendor: 'apimart', modeId: 't2i' } }
    const frameTransitions = frames.slice(0, -1).map((frame, index) => ({
      fromFrameId: frame.id,
      toFrameId: frames[index + 1]!.id,
      prompt: `过渡段 ${index + 1} 到 ${index + 2}`,
    }))
    const twentyShot: PlanShot = {
      index: 6,
      shotId: 'shot-6',
      shotKind: 'video',
      durationSec: 5,
      anchorIds: [],
      modelKey: 'dreamina-multiframe',
      modelVendor: 'dreamina',
      modeId: 'multiframe',
      prompt: '梦境快切',
      frames,
      frameTransitions,
    }

    const outbound = compileShotOutbound(twentyShot, 'shot', {
      mode: DREAMINA_MF,
      frameUrls: {
        'frame-19': 'nomi-local://asset/p/assets/f-19.png',
        'frame-20': 'nomi-local://asset/p/assets/f-20.png',
      },
    })
    expect(outbound.referenceBindings.image_ref?.map((b) => b.url)).toEqual(
      Array.from({ length: 20 }, (_, i) => `nomi-local://asset/p/assets/f-${i + 1}.png`),
    )
    const lines = splitTransitionLines(outbound.prompt)
    expect(lines).toHaveLength(19)
    expect(lines[0]).toBe('过渡段 1 到 2')
    expect(lines[18]).toBe('过渡段 19 到 20')

    const plan: StoryboardPlan = { title: '梦境', anchors: [], shots: [twentyShot] }
    const ctx = { documentId: 'doc', designId: 'design', plan }
    const prepared = await shotRowArgs(ctx, twentyShot, DREAMINA_MF)
    const drafts = await shotRowDrafts(ctx, twentyShot, prepared, lazyModelEntryIndex())
    expect(drafts).toHaveLength(3)
    expect(drafts.slice(0, 2).map((d) => d.node.meta?.storyboardFrameId)).toEqual(['frame-19', 'frame-20'])

    // 同一镜在报价时使用占位，取回两张生成图后用真实结果。两条链都必须保住原来的 20 个位置。
    const video = drafts.at(-1)!
    const expected = outbound.referenceBindings.image_ref!.map((item) => item.url)
    const pending = drafts.slice(0, 2)
    const quoted = [...expected.slice(0, 18), ...pending.map(({ node }) => awaitedMediaToken(node.id, 'image'))]
    const nodes = video.graph.nodes.map((node) => {
      const index = pending.findIndex((draft) => draft.node.id === node.id)
      if (index === -1) return node
      const url = expected[18 + index]!
      return { ...node, result: { id: url, type: 'image' as const, url, createdAt: 1 } }
    })
    const references = resolveGenerationReferences(video.node, { nodes, edges: video.graph.edges })
    const { request } = buildCatalogTaskRequest(video.node, { references })
    expect.soft(request.extras?.archetypeInput).toMatchObject({ mf_images: expected })
    expect.soft(request.extras?.referenceImages).toEqual(expected)
    expect.soft(video.price.request?.request.extras?.archetypeInput).toMatchObject({ mf_images: quoted })
    expect.soft(video.price.request?.request.extras?.referenceImages).toEqual(quoted)

    // A → B → A 指的是三个时间点，即使首尾是同一份素材，仍需向多帧接口投递三次。
    const loop = {
      ...twentyShot,
      frames: [frames[0]!, frames[1]!, { ...frames[0]!, id: 'frame-3' }],
      frameTransitions: frameTransitions.slice(0, 2),
    }
    const loopCtx = { ...ctx, plan: { ...plan, shots: [loop] } }
    const loopArgs = await shotRowArgs(loopCtx, loop, DREAMINA_MF)
    const [loopDraft] = await shotRowDrafts(loopCtx, loop, loopArgs, lazyModelEntryIndex())
    const loopRefs = resolveGenerationReferences(loopDraft!.node, loopDraft!.graph)
    const loopRequest = buildCatalogTaskRequest(loopDraft!.node, { references: loopRefs }).request
    expect(loopRequest.extras?.archetypeInput).toMatchObject({ mf_images: [expected[0], expected[1], expected[0]] })
  })

  it('没点过头绝不发请求；单帧生成只出该帧；先出首帧只出缺的首帧且跳过已出好的', async () => {
    const shot1: PlanShot = {
      index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 5, anchorIds: [],
      modelKey: 'kling-v4', modelVendor: 'apimart', modeId: 'i2v', prompt: '镜一',
      frames: generatedFrames(3),
    }
    const shot2: PlanShot = {
      index: 2, shotId: 'shot-2', shotKind: 'video', durationSec: 5, anchorIds: [],
      modelKey: 'kling-v4', modelVendor: 'apimart', modeId: 'i2v', prompt: '镜二',
      frames: generatedFrames(2),
    }
    const plan: StoryboardPlan = { title: '末班车', anchors: [], shots: [shot1, shot2] }
    useWorkbenchStore.getState().hydrateStoryboardDesigns({
      doc: [{ id: 'design', documentId: 'doc', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }],
    })
    const ctx = { initiator: 'user' as const, documentId: 'doc', designId: 'design', plan }
    const rows: StoryboardRowRuntime[] = [
      { shot: shot1, mode: KLING_I2V, exec: deriveShotRowExec({ plan, shot: shot1, designId: 'design', nodes: [], mode: KLING_I2V }) },
      { shot: shot2, mode: KLING_I2V, exec: deriveShotRowExec({ plan, shot: shot2, designId: 'design', nodes: [], mode: KLING_I2V }) },
    ]

    // 1. 没点过头（拒绝确认）→ 不建节点、不发任何请求
    calls.confirm.mockResolvedValueOnce(false)
    const declined = await runStoryboardBatch(ctx, rows)
    expect(declined).toBe('declined')
    expect(calls.execute).not.toHaveBeenCalled()
    expect(useGenerationCanvasStore.getState().nodes.filter((n) => n.kind !== 'shot_table')).toHaveLength(0)

    // 2. 单帧「生成图片」只出 frame-3，不触发视频、不建其他帧
    calls.confirm.mockResolvedValueOnce(true)
    await generateShotFrame(ctx, shot1, 'frame-3')
    await quiet()
    expect(calls.execute).toHaveBeenCalledTimes(1)
    const executedNode = calls.execute.mock.calls[0]![0]
    expect(executedNode.meta?.storyboardFrameId).toBe('frame-3')
    expect(executedNode.kind).toBe('image')

    // 模拟 frame-3 失败：exec.frameStates['frame-3'] 停在原格带失败原因
    useGenerationCanvasStore.getState().updateNode(executedNode.id, { status: 'error', error: '模型超时' })
    const failedExec = deriveShotRowExec({
      plan, shot: shot1, designId: 'design', nodes: useGenerationCanvasStore.getState().nodes, mode: KLING_I2V,
    })
    expect(failedExec.frameStates?.['frame-3']).toMatchObject({ status: 'failed', errorMessage: '模型超时' })

    // 3. 「先出首帧」打开：shot-1 首帧已出好、shot-2 首帧未出 → 只出 shot-2 首帧，不重出 shot-1 首帧也不出视频
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [{
        id: 'node-s1-f1', kind: 'image', title: '镜 1 首帧', position: { x: 0, y: 0 }, status: 'success',
        result: { id: 'res-s1-f1', type: 'image', url: 'nomi-local://asset/p/assets/s1-f1.png', createdAt: 1 },
        meta: { storyboardDesignId: 'design', shotId: 'shot-1', storyboardFrameId: 'frame-1', storyboardKeyframe: true },
      }],
      edges: [], groups: [], selectedNodeIds: [],
    })
    calls.execute.mockClear()
    calls.confirm.mockResolvedValueOnce(true)
    const rowsForFirst = [
      { shot: shot1, mode: KLING_I2V, exec: deriveShotRowExec({ plan, shot: shot1, designId: 'design', nodes: useGenerationCanvasStore.getState().nodes, mode: KLING_I2V }) },
      { shot: shot2, mode: KLING_I2V, exec: deriveShotRowExec({ plan, shot: shot2, designId: 'design', nodes: useGenerationCanvasStore.getState().nodes, mode: KLING_I2V }) },
    ]
    await runStoryboardBatch(ctx, rowsForFirst, { firstFramesOnly: true })
    await quiet()
    expect(calls.execute).toHaveBeenCalledTimes(1)
    const dispatchedNode = calls.execute.mock.calls[0]![0]
    expect(dispatchedNode.meta?.shotId).toBe('shot-2')
    expect(dispatchedNode.meta?.storyboardFrameId).toBe('frame-1')
    expect(dispatchedNode.kind).toBe('image')
  })

  it('未出过图的生成帧改回默认模型，首帧报价、整镜报价和原卡生成都用当前默认供应商', async () => {
    const shot: PlanShot = {
      index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 5, anchorIds: [],
      modelKey: 'kling-v4', modelVendor: 'apimart', modeId: 'i2v', prompt: '镜一',
      frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: '车站', modelKey: 'gpt-image-2', modelVendor: 'openai' } }],
    }
    const reset = { ...shot, ...patchGeneratedFramePlanById(shot, 'frame-1', {
      modelKey: undefined, modelVendor: undefined, modeId: undefined, variantId: undefined,
    }) }
    const plan: StoryboardPlan = { title: '末班车', anchors: [], shots: [reset] }
    const ctx = { initiator: 'user' as const, documentId: 'doc', designId: 'design', plan }
    const canvas = useGenerationCanvasStore.getState
    canvas().restoreSnapshot({
      nodes: [{
        id: 'existing', kind: 'image', title: '车站', position: { x: 0, y: 0 }, prompt: '车站',
        meta: { storyboardDesignId: 'design', shotId: 'shot-1', storyboardFrameId: 'frame-1', storyboardKeyframe: true,
          modelKey: 'gpt-image-2', modelVendor: 'openai', vendor: 'openai', modelAuto: true },
      }],
      edges: [], groups: [], selectedNodeIds: [],
    })

    const entries = lazyModelEntryIndex()
    const first = await shotFrameDraft(ctx, reset, 'frame-1', null, entries)
    const [row] = await shotRowDrafts(ctx, reset, await shotRowArgs(ctx, reset, KLING_I2V), entries)
    for (const draft of [first, row]) {
      expect(draft?.node).toMatchObject({ id: 'existing', meta: { modelVendor: 'apimart', vendor: 'apimart' } })
      expect(draft?.price.request).toMatchObject({ vendorKey: 'apimart', request: { extras: { modelKey: 'gpt-image-2' } } })
    }
    expect(canvas().nodes[0]?.meta?.modelVendor).toBe('openai')
    await generateShotFrame(ctx, reset, 'frame-1')
    await quiet()
    expect(calls.execute).toHaveBeenCalledTimes(1)
    const sent = calls.execute.mock.calls[0]![0]
    expect(sent).toMatchObject({ id: 'existing', meta: { modelVendor: 'apimart', vendor: 'apimart', storyboardFrameId: 'frame-1' } })
    expect(buildCatalogTaskRequest(sent, { references: resolveGenerationReferences(sent, canvas()) }).vendor).toBe('apimart')
  })

  it('旧 keyframe 缺模型、已出过图：换推荐不换旧图的模型，单帧报价与重生成同一家', async () => {
    // v0.24.1-storyboard 的旧 keyframe 结构，接入历史结果的真实 provenance/attempt 结构。
    const shot: PlanShot = savedShotSchema.parse({ index: 1, shotId: 'shot-1', shotKind: 'video',
      durationSec: 5, anchorIds: [], prompt: '镜一', modelKey: 'kling-v4', modelVendor: 'apimart',
      keyframe: { enabled: true, prompt: '车站' } })
    const plan: StoryboardPlan = { title: '旧项目', anchors: [], shots: [shot] }
    const ctx = { initiator: 'agent' as const, documentId: 'doc', designId: 'design', plan }
    const canvas = useGenerationCanvasStore.getState
    const oldResult = { id: 'old', type: 'image' as const, url: 'nomi-local://asset/project-a/assets/old.png',
      model: 'gpt-image-2', createdAt: 1,
      provenance: { provider: 'apimart', modelKey: 'gpt-image-2', timestamp: 1 } }
    canvas().restoreSnapshot({ nodes: [{ id: 'legacy-frame', kind: 'image', title: '首帧', position: { x: 0, y: 0 },
      status: 'success', prompt: '车站', result: oldResult, history: [oldResult],
      runs: [{ id: 'old-run', status: 'success', startedAt: 1, updatedAt: 1, resultId: oldResult.id,
        attempt: { vendorKey: 'apimart', modelKey: 'gpt-image-2' } }],
      // Before storyboardFrameId existed, the opening frame used storyboardKeyframe alone.
      meta: { storyboardDesignId: 'design', shotId: 'shot-1', storyboardKeyframe: true,
        modelKey: 'gpt-image-2', modelVendor: 'apimart', vendor: 'apimart' } }], edges: [], groups: [] })
    setImageDefault('gpt-image-2.6-sunburst')
    const before = structuredClone(canvas().nodes)
    const draft = await shotFrameDraft(ctx, shot, 'frame-1', null, lazyModelEntryIndex())
    expect(draft?.price.request).toMatchObject({ vendorKey: 'apimart', request: { extras: { modelKey: 'gpt-image-2' } } })
    expect(canvas().nodes).toEqual(before)
    await generateShotFrame(ctx, shot, 'frame-1')
    await quiet()
    expect(calls.execute).toHaveBeenCalledTimes(1)
    expect(calls.execute.mock.calls[0]![0]).toMatchObject({ id: 'legacy-frame', meta: { modelKey: 'gpt-image-2', modelVendor: 'apimart' } })
    expect(calls.confirm.mock.calls[0]![0].price).toEqual(expect.arrayContaining([expect.objectContaining({ request: expect.objectContaining({ vendorKey: 'apimart', request: expect.objectContaining({ extras: expect.objectContaining({ modelKey: 'gpt-image-2' }) }) }) })]))
    expect(buildCatalogTaskRequest(calls.execute.mock.calls[0]![0], { references: resolveGenerationReferences(calls.execute.mock.calls[0]![0], canvas()) }).vendor).toBe('apimart')
  })

  it('旧主镜结果的身份随出图回执走，已选的新模型优先于上次生成', async () => {
    const shot: PlanShot = savedShotSchema.parse({ index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 2, anchorIds: [], prompt: '镜一' })
    const old = { id: 'old', type: 'image' as const, url: 'nomi-local://asset/project-a/assets/old.png', model: 'gpt-image-2', createdAt: 1,
      provenance: { provider: 'openai', modelKey: 'gpt-image-2', timestamp: 1 } }
    const canvas = useGenerationCanvasStore.getState
    canvas().restoreSnapshot({ nodes: [{ id: 'legacy-shot', title: '镜一', kind: 'image', position: { x: 0, y: 0 }, status: 'success',
      result: old, history: [old], runs: [{ id: 'later-fail', status: 'error', startedAt: 2, updatedAt: 2, attempt: { modelKey: 'gpt-image-2.5-flare', vendorKey: 'apimart' } }, { id: 'old-run', status: 'success', resultId: 'old', startedAt: 1, updatedAt: 1,
        attempt: { modelKey: 'gpt-image-2', vendorKey: 'openai' } }],
      meta: { storyboardDesignId: 'design', shotId: 'shot-1' } }], edges: [], groups: [] })
    const [node] = canvas().nodes
    expect(shotModelChoice(shot, node)).toMatchObject({ modelKey: 'gpt-image-2', modelVendor: 'openai' })
    const plan = { title: '旧项目', anchors: [], shots: [shot] }
    const ctx = { initiator: 'agent' as const, documentId: 'doc', designId: 'design', plan }
    setImageDefault('gpt-image-2.6-sunburst')
    const options = await preloadModelOptions('image', 'any-published')
    const recommended = options.find(option => option.modelKey === calls.imageDefault)!
    expect(shownModelOption(options.filter(option => option.vendor !== 'openai'), shot, node, recommended)).toBeNull()
    const before = structuredClone(canvas().nodes)
    const [draft] = await shotRowDrafts(ctx, shot, await shotRowArgs(ctx, shot, null), lazyModelEntryIndex())
    expect(draft.price.request).toMatchObject({ vendorKey: 'openai', request: { extras: { modelKey: 'gpt-image-2' } } })
    expect(canvas().nodes).toEqual(before)
    const next = { ...shot, modelKey: 'gpt-image-2.6-sunburst', modelVendor: 'apimart' }
    expect(shotModelChoice(next, node)).toMatchObject({ modelKey: 'gpt-image-2.6-sunburst', modelVendor: 'apimart' })
    await regenerateShotRow(ctx, shot, node, null)
    await quiet()
    expect(calls.execute.mock.calls[0]![0].meta).toMatchObject({ modelKey: 'gpt-image-2', modelVendor: 'openai' })
    expect(calls.confirm.mock.calls[0]![0].price[0].request).toMatchObject({ vendorKey: 'openai', request: { extras: { modelKey: 'gpt-image-2' } } })
    await regenerateShotRow({ ...ctx, plan: { ...plan, shots: [next] } }, next, canvas().nodes[0], null)
    await quiet()
    expect(calls.execute.mock.calls[1]![0].meta).toMatchObject({ modelKey: 'gpt-image-2.6-sunburst', modelVendor: 'apimart' })
    expect(calls.confirm.mock.calls[1]![0].price[0].request).toMatchObject({ vendorKey: 'apimart', request: { extras: { modelKey: 'gpt-image-2.6-sunburst' } } })
    // 旧成片只记了型号、没记哪一家：打开不动画布；要花钱时按用户排的顺序定下哪一家，报价、点头、真发是同一家，不换成推荐的型号。
    calls.vendorOrder = ['openai']
    canvas().restoreSnapshot({ nodes: [{ ...node, meta: { storyboardDesignId: 'design', shotId: 'shot-1' },
      result: { ...old, provenance: undefined }, history: [], runs: [] }], edges: [], groups: [] })
    const unknown = canvas().nodes[0]
    const opened = structuredClone(canvas().nodes)
    const [unknownDraft] = await shotRowDrafts(ctx, shot, await shotRowArgs(ctx, shot, null), lazyModelEntryIndex())
    expect(unknownDraft.price.request).toMatchObject({ vendorKey: 'openai', request: { extras: { modelKey: 'gpt-image-2' } } })
    expect(shotModelChoice(shot, unknown)).toMatchObject({ modelKey: 'gpt-image-2', modelVendor: 'openai' })
    expect(shownModelOption(options, shot, unknown, recommended)).toMatchObject({ modelKey: 'gpt-image-2', vendor: 'openai' })
    expect(canvas().nodes).toEqual(opened)
    await regenerateShotRow(ctx, shot, unknown, null)
    await quiet()
    expect(calls.confirm.mock.calls[2]![0].price[0].request).toMatchObject({ vendorKey: 'openai', request: { extras: { modelKey: 'gpt-image-2' } } })
    expect(calls.execute.mock.calls[2]![0].meta).toMatchObject({ modelKey: 'gpt-image-2', modelVendor: 'openai' })
    expect(calls.execute).toHaveBeenCalledTimes(3)

    // A known failed address is used for a new quote and a fresh confirmation. No result existed.
    const failed = { ...node, status: 'error' as const, result: undefined, history: [],
      meta: { storyboardDesignId: 'design', shotId: 'shot-1' },
      runs: [{ id: 'old-failed', status: 'error' as const, startedAt: 3, updatedAt: 4,
        attempt: { modelKey: 'gpt-image-2.5-flare', vendorKey: 'apimart' } }] }
    canvas().restoreSnapshot({ nodes: [failed], edges: [], groups: [] })
    const [failedDraft] = await shotRowDrafts(ctx, shot, await shotRowArgs(ctx, shot, null), lazyModelEntryIndex())
    expect(failedDraft.price.request).toMatchObject({ vendorKey: 'apimart', request: { extras: { modelKey: 'gpt-image-2.5-flare' } } })
    await regenerateShotRow(ctx, shot, canvas().nodes[0], null)
    await quiet()
    expect(calls.execute.mock.calls[3]![0].meta).toMatchObject({ modelKey: 'gpt-image-2.5-flare', modelVendor: 'apimart' })
    expect(calls.confirm.mock.calls[3]![0].price[0].request).toMatchObject({ vendorKey: 'apimart', request: { extras: { modelKey: 'gpt-image-2.5-flare' } } })
    expect(canvas().nodes[0].runs?.[0].id).not.toBe('old-failed')
    // 失败那次只记了型号：沿用那个型号、只有一家接着就是那家，不借自动挑的那张卡的型号。型号没接着就不猜。
    const partial = { ...failed, meta: { ...failed.meta, modelKey: 'gpt-image-2.6-sunburst', modelVendor: 'apimart', modelAuto: true },
      runs: [{ ...failed.runs[0], attempt: { modelKey: 'gpt-image-2.5-flare', vendorKey: '' } }] }
    canvas().restoreSnapshot({ nodes: [partial], edges: [], groups: [] })
    const [partialDraft] = await shotRowDrafts(ctx, shot, await shotRowArgs(ctx, shot, null), lazyModelEntryIndex())
    expect(partialDraft.price.request).toMatchObject({ vendorKey: 'apimart', request: { extras: { modelKey: 'gpt-image-2.5-flare' } } })
    canvas().restoreSnapshot({ nodes: [{ ...partial, runs: [{ ...failed.runs[0], attempt: { modelKey: 'gone-model', vendorKey: '' } }] }], edges: [], groups: [] })
    await expect(shotRowDrafts(ctx, shot, await shotRowArgs(ctx, shot, null), lazyModelEntryIndex())).rejects.toThrow()
    expect(calls.execute).toHaveBeenCalledTimes(4)
  })

  it('从没出过图、没选过模型、仅旧版落过画布的主镜按新的推荐报价', async () => {
    const shot: PlanShot = savedShotSchema.parse({ index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 2, anchorIds: [], prompt: '镜一' })
    const plan: StoryboardPlan = { title: '旧项目', anchors: [], shots: [shot] }
    const ctx = { initiator: 'user' as const, documentId: 'doc', designId: 'design', plan }
    setImageDefault('gpt-image-2.6-sunburst')
    const canvas = useGenerationCanvasStore.getState
    canvas().restoreSnapshot({ nodes: [{ id: 'placed', title: '旧镜', kind: 'image', position: { x: 0, y: 0 }, status: 'idle',
      meta: { storyboardDesignId: 'design', shotId: 'shot-1', modelKey: 'gpt-image-2', modelVendor: 'apimart', vendor: 'apimart', modelAuto: true } }], edges: [], groups: [] })
    const options = await preloadModelOptions('image', 'any-published')
    const recommended = options.find(option => option.modelKey === 'gpt-image-2.6-sunburst')!
    expect(shownModelOption(options, shot, canvas().nodes[0], recommended)?.modelKey).toBe(recommended.modelKey)
    const before = structuredClone(canvas().nodes)
    const [draft] = await shotRowDrafts(ctx, shot, await shotRowArgs(ctx, shot, null), lazyModelEntryIndex())
    expect(draft?.price.request).toMatchObject({ vendorKey: 'apimart', request: { extras: { modelKey: recommended.modelKey } } })
    expect(canvas().nodes).toEqual(before)
  })

  it.each(['移到第一格', '删掉旧首帧'])('第二帧%s，报价和发单跟随原帧身份，旧图不被复用', async (action) => {
    const canvas = useGenerationCanvasStore.getState
    const [first] = generatedFrames(1)
    const next: ShotFrame = {
      id: 'frame-2',
      source: { kind: 'generate', prompt: '镜头跟随列车', modelKey: 'gpt-image-2', modelVendor: 'openai', modeId: 't2i' },
    }
    const setup = (frames: ShotFrame[]) => {
      const shot: PlanShot = {
        index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 5, anchorIds: [],
        modelKey: 'kling-v4', modelVendor: 'apimart', modeId: 'i2v', prompt: '镜一', frames,
      }
      const plan: StoryboardPlan = { title: '末班车', anchors: [], shots: [shot] }
      useWorkbenchStore.getState().hydrateStoryboardDesigns({
        doc: [{ id: 'design', documentId: 'doc', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }],
      })
      return { ctx: { initiator: 'user' as const, documentId: 'doc', designId: 'design', plan }, shot }
    }
    const old = setup([first!, next])
    await generateShotFrame(old.ctx, old.shot, first!.id)
    await quiet()
    const original = canvas().nodes.find(node => node.meta?.storyboardFrameId === first!.id)!
    expect(original.meta?.modelVendor).toBe('apimart')
    expect(original.result?.url).toBeTruthy()
    const { ctx, shot } = setup(action === '移到第一格' ? [next, first!] : [next])
    const args = await shotFrameArgs(ctx, shot, next.id)
    const draft = await shotFrameDraft(ctx, shot, next.id, args, lazyModelEntryIndex())
    expect(draft?.price.request?.vendorKey).toBe('openai')
    await generateShotFrame(ctx, shot, next.id)
    await quiet()
    expect(calls.execute).toHaveBeenCalledTimes(2)
    const sent = calls.execute.mock.calls[1]![0]
    expect(sent.id).not.toBe(original.id)
    expect(sent.meta).toMatchObject({ storyboardFrameId: next.id, modelVendor: 'openai' })
    expect(buildCatalogTaskRequest(sent, { references: resolveGenerationReferences(sent, canvas()) }).vendor).toBe('openai')
    expect(canvas().nodes.find(n => n.id === original.id)).toMatchObject({
      result: original.result, prompt: original.prompt, meta: { storyboardFrameId: first!.id, modelVendor: 'apimart' },
    })
  })

  it('已落首图和视频后再加第二张，只补尾图并接回原视频，重复放置不生成', async () => {
    const canvas = useGenerationCanvasStore.getState
    const place = async (frames: ShotFrame[]) => {
      const shot: PlanShot = {
        index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 5, anchorIds: [],
        modelKey: 'kling-v4', modelVendor: 'apimart', modeId: 'i2v', prompt: '镜一', frames,
      }
      const plan: StoryboardPlan = { title: '末班车', anchors: [], shots: [shot] }
      const ctx = { initiator: 'user' as const, documentId: 'doc', designId: 'design', plan }
      const exec = deriveShotRowExec({ plan, shot, designId: ctx.designId, nodes: canvas().nodes, mode: KLING_I2V })
      await runStoryboardBatch(ctx, [{ shot, mode: KLING_I2V, exec }], { placementOnly: true, groupTitle: plan.title })
    }
    await place(generatedFrames(1))
    const opening = canvas().nodes.find(node => node.meta?.storyboardFrameId === 'frame-1')!
    const video = canvas().nodes.find(node => node.kind === 'video')!
    canvas().updateNodePrompt(opening.id, '在画布上改过的首图')
    canvas().updateNodePrompt(video.id, '在画布上改过的视频')
    await place(generatedFrames(2))
    expect(canvas().nodes).toHaveLength(3)
    const closing = canvas().nodes.find(node => node.meta?.storyboardFrameId === 'frame-2')!
    expect(closing.kind).toBe('image')
    expect(canvas().nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: opening.id, prompt: '在画布上改过的首图' }),
      expect.objectContaining({ id: video.id, prompt: '在画布上改过的视频' }),
    ]))
    expect(canvas().edges).toHaveLength(2)
    expect(canvas().edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: opening.id, target: video.id, mode: 'first_frame' }),
      expect.objectContaining({ source: closing.id, target: video.id, mode: 'last_frame' }),
    ]))
    const before = structuredClone({ nodes: canvas().nodes, edges: canvas().edges, groups: canvas().groups })
    await place(generatedFrames(2))
    expect({ nodes: canvas().nodes, edges: canvas().edges, groups: canvas().groups }).toEqual(before)
    expect(calls.confirm).not.toHaveBeenCalled()
    expect(calls.consent).not.toHaveBeenCalled()
    expect(calls.execute).not.toHaveBeenCalled()
  })

  it('旧首帧迁入后加尾图，原片行和剪辑秒数不改变首尾与视频的三笔报价请求', async () => {
    const base: PlanShot = {
      index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 5, anchorIds: [],
      modelKey: 'kling-v4', modelVendor: 'apimart', modeId: 'i2v', prompt: '穿过车站',
    }
    const first = { prompt: '站台入口', modelKey: 'gpt-image-2', modelVendor: 'apimart', modeId: 't2i' }
    const old = { ...base, keyframe: { enabled: true, ...first } }
    const original = structuredClone(old)
    const migrated = savedShotSchema.parse(old)
    const learnedFrom = { tableNodeId: 'table', rowIds: ['fact-3', 'fact-4'], seconds: 4.5, note: '合并站台两镜' }
    const tail = generatedFrames(2)[1]!
    const remade = savedShotSchema.parse({ ...migrated, learnedFrom, frames: [...migrated.frames!, tail] })
    const direct: PlanShot = { ...base, frames: [{ id: 'frame-1', source: { kind: 'generate', ...first } }, tail] }
    expect(remade).toEqual({ ...direct, learnedFrom })
    const entries = lazyModelEntryIndex()
    const prices = async (shot: PlanShot) => {
      const ctx = { documentId: 'doc', designId: 'design', plan: { title: '末班车', anchors: [], shots: [shot] } }
      const drafts = await shotRowDrafts(ctx, shot, await shotRowArgs(ctx, shot, KLING_I2V), entries)
      return drafts.map(({ price }) => price)
    }
    const baseline = await prices(direct)
    expect(baseline.map(({ request }) => request?.request.extras?.modelKey)).toEqual(['gpt-image-2', 'gpt-image-2', 'kling-v4'])
    expect(await prices(remade)).toEqual(baseline)
    expect(old).toEqual(original)
    expect(calls.execute).not.toHaveBeenCalled()
  })

  it('少于两张的老项目（0 张与 1 张首帧）：出站、落画布与草稿请求与改前一字不差', async () => {
    const minimax = resolveModelArchetype({ modelKey: 'MiniMax-H3', vendorKey: 'apimart' }, { variant: EVERY_VARIANT })!
    const minimaxMode = minimax.modes.find((m) => m.slots.length > 0)!
    const slotKind = minimaxMode.slots[0]!.kind

    // 0 张老项目镜头
    const legacyZero: PlanShot = {
      index: 1, shotId: 'legacy-0', shotKind: 'video', durationSec: 5, anchorIds: [],
      modelKey: 'MiniMax-H3', modelVendor: 'apimart', modeId: minimaxMode.id,
      prompt: '一条巨龙盘在山顶',
      referenceBindings: { [slotKind]: [{ url: 'nomi-local://asset/p/assets/row-ref.png', name: '参考' }] },
    }
    expect(compileShotOutbound(legacyZero, 'shot')).toEqual({
      prompt: '一条巨龙盘在山顶',
      referenceBindings: { [slotKind]: [{ url: 'nomi-local://asset/p/assets/row-ref.png', name: '参考' }] },
    })

    // 1 张首帧老项目镜头
    const legacyOne: PlanShot = {
      index: 2, shotId: 'legacy-1', shotKind: 'video', durationSec: 5, anchorIds: [],
      modelKey: 'MiniMax-H3', modelVendor: 'apimart', modeId: minimaxMode.id,
      prompt: '推镜穿过雨幕',
      frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: '雨夜玻璃门首帧', modelKey: 'gpt-image-2', modelVendor: 'apimart' } }],
    }
    expect(compileShotOutbound(legacyOne, 'shot')).toEqual({ prompt: '推镜穿过雨幕', referenceBindings: {} })
    expect(compileShotOutbound(legacyOne, 'keyframe')).toEqual({ prompt: '雨夜玻璃门首帧', referenceBindings: {} })

    const plan: StoryboardPlan = { title: '老项目', anchors: [], shots: [legacyZero, legacyOne] }
    const argsZero = storyboardShotToCreateNodesArgs(plan, legacyZero, { storyboardDesignId: 'design' })
    expect(argsZero.nodes).toHaveLength(1)
    expect(argsZero.edges).toHaveLength(0)

    const argsOne = storyboardShotToCreateNodesArgs(plan, legacyOne, { storyboardDesignId: 'design' })
    expect(argsOne.nodes.map((n) => ({ clientId: n.clientId, kind: n.kind, prompt: n.prompt, storyboardKeyframe: n.storyboardKeyframe }))).toEqual([
      { clientId: 'legacy-1-keyframe', kind: 'image', prompt: '雨夜玻璃门首帧', storyboardKeyframe: true },
      { clientId: 'legacy-1', kind: 'video', prompt: '推镜穿过雨幕', storyboardKeyframe: undefined },
    ])
    expect(argsOne.edges).toEqual([
      { sourceClientId: 'legacy-1-keyframe', targetClientId: 'legacy-1', mode: 'first_frame' },
    ])
  })
})

describe('旧参考卡与生成画面的付费参数', () => {
  const flare = { modelKey: 'gpt-image-2.5-flare', modelVendor: 'apimart', modeId: 't2i' }
  it('整批确认后改了默认模型，新建参考卡不能按新上限擅改张数', async () => {
    const anchor: PlanAnchor = { id: 'hero', name: 'Hero', kind: 'character', carrier: 'visual', description: 'Hero', params: { n: 10 } }
    const shot: PlanShot = { index: 1, shotId: 'hero-shot', shotKind: 'image', durationSec: 0, anchorIds: ['hero'], prompt: 'Hero', ...flare, modeId: 'i2i' }
    const plan: StoryboardPlan = { title: '旧方案', anchors: [anchor], shots: [shot] }
    const ctx = { initiator: 'user' as const, designId: 'design', documentId: 'doc', plan }
    const mode = resolveModelArchetype({ modelKey: flare.modelKey, vendorKey: flare.modelVendor, meta: { archetypeId: flare.modelKey } }, { variant: EVERY_VARIANT })!.modes.find(mode => mode.id === shot.modeId)!
    const exec = deriveShotRowExec({ plan, shot, designId: ctx.designId, nodes: [], mode })
    calls.confirm.mockImplementationOnce(async () => { setImageDefault(flare.modelKey); return true })
    await runStoryboardBatch(ctx, [{ shot, mode, exec }])
    await quiet()
    expect(calls.confirm.mock.calls[0]![0].planRows.find((row: { id: string }) => row.id === 'anchor:hero')).toMatchObject({ checked: true })
    expect(useGenerationCanvasStore.getState().nodes.find(node => node.meta?.anchorId === anchor.id)).toBeUndefined()
    expect(calls.execute).not.toHaveBeenCalled()
    expect(anchor.params!.n).toBe(10)
  })
  it('参考卡首次生成和重生成保留旧 n=10 的原意图，采用 4 后才允许生成', async () => {
    const anchor: PlanAnchor = { id: 'hero', name: 'Hero', kind: 'character', carrier: 'visual', description: 'Hero', ...flare, params: { n: 10 } }
    const plan: StoryboardPlan = { title: '旧方案', anchors: [anchor], shots: [] }
    const ctx = { initiator: 'user' as const, designId: 'design', documentId: 'doc', plan }
    await expect(generateAnchorCard(ctx, anchor)).rejects.toThrow(/10.*4/)
    expect(calls.execute).not.toHaveBeenCalled()
    const shots: PlanShot[] = [
      { index: 1, shotId: 'hero-shot', shotKind: 'image', durationSec: 2, anchorIds: ['hero'], prompt: 'Hero', ...flare, modeId: 'i2i' },
      { index: 2, shotId: 'other-shot', shotKind: 'image', durationSec: 2, anchorIds: [], prompt: 'A cup', ...flare },
    ]
    const batchPlan = { ...plan, shots }
    const batchContext = { ...ctx, plan: batchPlan }
    const batchRows = () => shots.map(shot => {
      const mode = resolveModelArchetype({ modelKey: flare.modelKey, vendorKey: flare.modelVendor, meta: { archetypeId: flare.modelKey } }, { variant: EVERY_VARIANT })!.modes.find(mode => mode.id === shot.modeId)!
      return { shot, mode, exec: deriveShotRowExec({ plan: batchPlan, shot, designId: ctx.designId, nodes: useGenerationCanvasStore.getState().nodes, mode }) }
    })
    calls.confirm.mockReset().mockResolvedValue(false)
    await runStoryboardBatch(batchContext, batchRows())
    const card = calls.confirm.mock.calls[0]![0]
    expect(card.planRows.find((row: { id: string }) => row.id === 'anchor:hero')).toMatchObject({ disabled: true, detail: expect.stringMatching(/10.*4/) })
    expect(card.planRows.find((row: { id: string }) => row.id === 'shot:other-shot')).toMatchObject({ checked: true })
    expect(calls.execute).not.toHaveBeenCalled()
    calls.confirm.mockReset().mockResolvedValue(true)
    await runStoryboardBatch(ctx, [], { placementOnly: true })
    const node = useGenerationCanvasStore.getState().nodes.find(n => n.meta?.anchorId === 'hero')!
    expect(node).toBeTruthy()
    await expect(regenerateAnchorCard(ctx, anchor, node)).rejects.toThrow(/10.*4/)
    expect(calls.execute).not.toHaveBeenCalled()
    const adjusted = { ...anchor, params: { n: 4 } }
    await generateAnchorCard({ ...ctx, plan: { ...plan, anchors: [adjusted] } }, adjusted)
    await quiet()
    expect(calls.execute).toHaveBeenCalledTimes(1)
    expect(calls.execute.mock.calls[0]![0].meta?.n).toBe(4)
    expect(anchor.params!.n).toBe(10)
    calls.confirm.mockReset().mockResolvedValue(false)
    await runStoryboardBatch(batchContext, batchRows())
    expect(calls.confirm.mock.calls[0]![0].planRows.find((row: { id: string }) => row.id === 'anchor:hero')).toBeUndefined()

    // 没选模型的历史参考卡仍按当前默认 Flare 的限制复查。
    setImageDefault(flare.modelKey)
    const defaultAnchor: PlanAnchor = { ...anchor, id: 'default-hero', modelKey: undefined, modelVendor: undefined, modeId: undefined }
    const defaultContext = { ...ctx, plan: { ...plan, anchors: [defaultAnchor] } }
    await expect(generateAnchorCard(defaultContext, defaultAnchor)).rejects.toThrow(/10.*4/)
    await runStoryboardBatch(defaultContext, [], { placementOnly: true })
    const defaultNode = useGenerationCanvasStore.getState().nodes.find(n => n.meta?.anchorId === defaultAnchor.id)!
    expect(defaultNode.meta).toMatchObject({ modelKey: flare.modelKey })
    await expect(regenerateAnchorCard(defaultContext, defaultAnchor, defaultNode)).rejects.toThrow(/10.*4/)
  })
  it('旧生成帧首次单发、重生、整镜批量及仅首帧批量按实际要发送的帧阻断，其他镜未被误伤', async () => {
    const makeShot = (index: number, n: number): PlanShot => ({
      index, shotId: 'old-' + index, shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '车站',
      modelKey: 'kling-v4', modelVendor: 'apimart', modeId: 'i2v',
      frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: '首帧', ...flare, params: { n } } }],
    })
    const old = makeShot(1, 10)
    const good = makeShot(2, 4)
    const plan: StoryboardPlan = { title: '旧方案', anchors: [], shots: [old, good] }
    const ctx = { initiator: 'user' as const, designId: 'design', documentId: 'doc', plan }
    const rows = () => plan.shots.map(shot => ({ shot, mode: KLING_I2V, exec: deriveShotRowExec({ plan, shot, designId: ctx.designId, nodes: useGenerationCanvasStore.getState().nodes, mode: KLING_I2V }) }))
    await expect(generateShotFrame(ctx, old, 'frame-1')).rejects.toThrow(/10.*4/)
    expect(calls.execute).not.toHaveBeenCalled()
    await runStoryboardBatch(ctx, rows(), { placementOnly: true })
    await expect(generateShotFrame(ctx, old, 'frame-1')).rejects.toThrow(/10.*4/)
    expect(calls.execute).not.toHaveBeenCalled()
    for (const firstFramesOnly of [false, true]) {
      calls.confirm.mockReset().mockResolvedValue(false)
      await runStoryboardBatch(ctx, rows(), { firstFramesOnly })
      const card = calls.confirm.mock.calls[0]![0]
      expect(card.planRows.find((row: { id: string }) => row.id === 'shot:old-1')).toMatchObject({ disabled: true, detail: expect.stringMatching(/10.*4/) })
      expect(card.planRows.find((row: { id: string }) => row.id === 'shot:old-2')).toMatchObject({ checked: true })
    }
    expect(calls.execute).not.toHaveBeenCalled()
    expect(old.frames![0].source).toMatchObject({ params: { n: 10 } })

    // 该帧已经出图，整镜不重发它，因此也不能用旧帧参数阻止视频。
    const canvas = useGenerationCanvasStore.getState()
    const opening = canvas.nodes.find(node => node.meta?.shotId === old.shotId && node.meta?.storyboardFrameId === 'frame-1')!
    canvas.updateNode(opening.id, { status: 'success', result: { id: 'old-opening', type: 'image', url: 'https://fixture.invalid/opening.png', createdAt: 1 } })
    calls.confirm.mockReset().mockResolvedValue(false)
    await runStoryboardBatch(ctx, rows())
    expect(calls.confirm.mock.calls[0]![0].planRows.find((row: { id: string }) => row.id === 'shot:old-1')).toMatchObject({ checked: true })

    // 仅首帧这张卡不付视频的时长，视频 99 秒不阻碍这次出一张合法图。
    good.durationSec = 99
    calls.confirm.mockReset().mockResolvedValue(false)
    await runStoryboardBatch(ctx, rows(), { firstFramesOnly: true })
    expect(calls.confirm.mock.calls[0]![0].planRows.find((row: { id: string }) => row.id === 'shot:old-2')).toMatchObject({ checked: true })

    // 没选模型的旧画面也要按当前真正发的 Flare 检查。
    setImageDefault(flare.modelKey)
    const defaultShot = { ...makeShot(3, 10), frames: [{ id: 'frame-1', source: { kind: 'generate' as const, prompt: '首帧', params: { n: 10 } } }] }
    const defaultContext = { ...ctx, plan: { ...plan, shots: [defaultShot] } }
    await expect(generateShotFrame(defaultContext, defaultShot, 'frame-1')).rejects.toThrow(/10.*4/)

    // 只出首尾的模型不发送被排除的中间图，哪怕该图存着旧 n=10。
    const middle = makeShot(4, 4)
    middle.frames = [
      middle.frames![0]!,
      { id: 'frame-2', source: { kind: 'generate', prompt: 'unused', ...flare, params: { n: 10 } } },
      { id: 'frame-3', source: { kind: 'generate', prompt: 'tail', ...flare, params: { n: 4 } } },
    ]
    const middlePlan = { ...plan, shots: [middle] }
    const middleContext = { ...ctx, plan: middlePlan }
    const middleRow = { shot: middle, mode: KLING_I2V, exec: deriveShotRowExec({ plan: middlePlan, shot: middle, designId: ctx.designId, nodes: [], mode: KLING_I2V }) }
    calls.confirm.mockReset().mockResolvedValue(false)
    await runStoryboardBatch(middleContext, [middleRow])
    expect(calls.confirm.mock.calls[0]![0].planRows.find((row: { id: string }) => row.id === 'shot:old-4')).toMatchObject({ checked: true })
  })
})
