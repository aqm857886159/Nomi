import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { everyBuiltInArchetype } from '../../../../../electron/shared/modelArchetypes'
import type { ArchetypeMode, ModelArchetype } from '../../../../../electron/shared/modelArchetypes/types'
import type { ShotFrame } from '../../../../../electron/shared/storyboard/shotFrames'
import { notifyModelOptionsRefresh, preloadModelOptions } from '../../../../config/modelCatalogCache'
import type { ModelOption } from '../../../../config/models'
import type { ModelCatalogModelDto } from '../../../api/modelCatalogApi'
import { materializeProductionStoryboard } from '../../../capability/productionCapabilityOps'
import { shotFrameClientId, type PlanShot, type StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { buildCatalogTaskRequest } from '../../../generationCanvas/runner/catalogTaskActions'
import { resolveGenerationReferences } from '../../../generationCanvas/runner/generationReferenceResolver'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../../project/projectSessionTestHarness'
import { useWorkbenchStore } from '../../../workbenchStore'
import { resolveShotArchetypeMode } from '../shotRow/shotRowModel'
import { lazyModelEntryIndex, shotRowArgs, shotRowDrafts } from './storyboardRowDrafts'
import { shotPriceKey, storyboardRowRequests } from './storyboardRowPrices'
import { deriveStoryboardRowRuntimes } from './storyboardRowStatus'

/**
 * 分镜一镜里的画面：行上写发几张、发哪几张，报价就按它算，真拼出来的请求里就是它。
 * 三处都走真的那条路（行运行态 / 整批问价 / 单行草稿 / 整方案落画布），只看拼好的请求，不发。
 */

const catalog = vi.hoisted(() => ({ models: [] as unknown[] }))
vi.mock('../../../api/modelCatalogApi', async (importOriginal) => ({
  ...await importOriginal<object>(),
  listWorkbenchModelCatalogModels: async ({ kind, vendorKey }: { kind?: string; vendorKey?: string } = {}) =>
    (catalog.models as ModelCatalogModelDto[]).filter((model) => (!kind || model.kind === kind) && (!vendorKey || model.vendorKey === vendorKey)),
  getWorkbenchAgentModelSnapshot: async (known?: number) => {
    const cache = await import('../../../../config/modelCatalogCache')
    const { buildAgentModelEntries } = await import('../../../generationCanvas/agent/availableModels')
    const revision = cache.getCatalogStoreGeneration()
    if (known === revision) return { revision }
    const options = await Promise.all([cache.preloadModelOptions('image', 'any-published'), cache.preloadModelOptions('video', 'any-published')])
    return { revision, entries: buildAgentModelEntries(options.flat()) }
  },
  listWorkbenchModelCatalogVendors: async () => [...new Set((catalog.models as ModelCatalogModelDto[]).map((model) => model.vendorKey))]
    .map((key) => ({ key, name: key, enabled: true, authType: 'none', createdAt: 't', updatedAt: 't' })),
  getWorkbenchModelCatalogHealth: async () => ({ ok: true, counts: { vendors: 1, enabledVendors: 1, models: 2, enabledModels: 2, mappings: 2, enabledMappings: 2, enabledApiKeys: 0 },
    byKind: [{ kind: 'image', enabledModels: 1, executableModels: 1 }, { kind: 'video', enabledModels: 1, executableModels: 1 }], issues: [] }),
}))
vi.mock('../../../api/vendorPreferenceApi', () => ({ getVendorPreference: async () => ({ orderedVendorKeys: [] }) }))

let session: ProjectSessionTestHarness
beforeEach(async () => {
  session = createProjectSessionTestHarness()
  await session.open('project-picture')
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  useWorkbenchStore.getState().hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'd', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }], 'doc')
})
afterEach(() => { session.dispose(); vi.restoreAllMocks() })

const VIDEO_ARCHETYPES = everyBuiltInArchetype().filter((archetype) => archetype.kind === 'video')
const archetypeOf = (id: string) => VIDEO_ARCHETYPES.find((archetype) => archetype.id === id)!
const modelKeyOf = (archetype: ModelArchetype) => archetype.identifierPatterns[0]!
/** 一个模型在哪几家上张数上限不同，就在哪几家上都量一遍。 */
const vendorsOf = (archetype: ModelArchetype) => [...new Set([
  archetype.sources?.find((source) => (source as { vendorKey?: string }).vendorKey)?.vendorKey ?? 'apimart',
  ...archetype.modes.flatMap((mode) => mode.slots.flatMap((slot) => Object.keys((slot as { vendorMax?: object }).vendorMax ?? {}))),
])]
const catalogModel = (modelKey: string, kind: 'image' | 'video', vendorKey: string, archetypeId?: string) => ({
  modelKey, labelZh: modelKey, kind, vendorKey, ...(archetypeId ? { meta: { archetypeId } } : {}), enabled: true, published: true,
  publishedModes: kind === 'image' ? ['text_to_image', 'image_edit'] : ['text_to_video', 'image_to_video'], availability: { usable: true }, createdAt: 't', updatedAt: 't',
})

const pictures = (count: number, source: 'asset' | 'generate' = 'asset'): ShotFrame[] => Array.from({ length: count }, (_, index) => {
  const id = `frame-${index + 1}`
  return source === 'asset'
    ? { id, source: { kind: 'asset', binding: { url: `nomi-local://asset/p/${id}.png` } } }
    : { id, source: { kind: 'generate', prompt: '推门', modelKey: 'gpt-image-2', modelVendor: 'apimart' } }
})
const shotOf = (archetype: ModelArchetype, vendor: string, patch: Partial<PlanShot>): PlanShot => ({
  index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '推门', modelKey: modelKeyOf(archetype), modelVendor: vendor, ...patch,
})

type Sent = { kind: string; mode: string | undefined; media: string[] }
/** 请求里真带着的图，按名字：画面叫它的编号，参考图叫 ref-N。还没出的画面在请求里是占位，换回编号。 */
function sentIn(request: { kind: string; extras?: Record<string, unknown> }, shot: PlanShot): Sent {
  const media: string[] = []
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === 'object') Object.values(value).forEach(walk)
    else if (typeof value === 'string' && value.startsWith('nomi-local://')) {
      const name = value.split('/').at(-1)!.replace(/\.[a-z0-9]+$/, '')
      media.push((shot.frames ?? []).find((frame) => shotFrameClientId(shot, frame.id) === name)?.id ?? name)
    }
  }
  walk(request.extras?.archetypeInput)
  return { kind: request.kind, mode: (request.extras?.archetype as { modeId?: string } | undefined)?.modeId, media: [...new Set(media)].sort() }
}

async function measure(archetype: ModelArchetype, vendor: string, patch: Partial<PlanShot>) {
  const shot = shotOf(archetype, vendor, patch)
  catalog.models = [catalogModel(modelKeyOf(archetype), 'video', vendor, archetype.id), catalogModel('gpt-image-2', 'image', 'apimart')]
  notifyModelOptionsRefresh()
  const [imageModelOptions, videoModelOptions] = await Promise.all([preloadModelOptions('image', 'any-published'), preloadModelOptions('video', 'any-published')]) as [ModelOption[], ModelOption[]]
  const plan: StoryboardPlan = { title: 't', anchors: [], shots: [shot] }
  const ctx = { documentId: 'doc', designId: 'design', plan }
  const clear = () => useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })

  clear()
  const row = deriveStoryboardRowRuntimes({ plan, designId: 'design', imageModelOptions, videoModelOptions, nodes: [] })[0]!
  const display = resolveShotArchetypeMode(videoModelOptions[0], shot)!.frameDisplay
  const quoted = (await storyboardRowRequests(ctx, { shots: [{ shot, mode: row.mode }], cards: [] })).get(shotPriceKey(shot))!.at(-1)!
  const draft = (await shotRowDrafts(ctx, shot, await shotRowArgs(ctx, shot, row.mode), lazyModelEntryIndex())).at(-1)!

  // 整方案落画布（助手 / MCP 走的那条）：画面图都出好以后，视频卡自己会拼出什么。
  clear()
  await materializeProductionStoryboard({ plan })
  const landed = useGenerationCanvasStore.getState()
  const nodes = landed.nodes.map((node): GenerationCanvasNode => node.kind === 'image'
    ? { ...node, status: 'success', result: { id: `r-${node.id}`, type: 'image', url: `nomi-local://asset/p/${String(node.meta?.storyboardFrameId)}.png`, createdAt: 1 } }
    : node)
  const requestOf = (node: GenerationCanvasNode, graph: { nodes: GenerationCanvasNode[]; edges: typeof landed.edges }) =>
    sentIn(buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, graph) }).request, shot)
  return {
    display,
    row,
    says: display.items.filter((item) => item.included).map((item) => item.frame.id).sort(),
    quote: sentIn(quoted.request!, shot),
    send: requestOf(draft.node, draft.graph),
    canvas: requestOf(nodes.find((node) => node.kind === 'video')!, { nodes, edges: landed.edges }),
  }
}

it('Grok 官方放 1 张画面、没选方式：行上写发、报价走图生、请求里就是这张', async () => {
  const { row, says, quote, send, canvas } = await measure(archetypeOf('grok-imagine-video-1.5-official'), 'apimart', { frames: pictures(1) })
  const picture = { kind: 'image_to_video', mode: 'i2v', media: ['frame-1'] }
  expect({ mode: row.mode?.id, says, quote, send, canvas }).toEqual({ mode: 'i2v', says: ['frame-1'], quote: picture, send: picture, canvas: picture })
})

/** 单放图就能跑的方式：有收图的格，别的格都可以空着。只看档案自己的声明。 */
const isImageSlot = (slot: ArchetypeMode['slots'][number]) => ['image_ref', 'first_frame', 'last_frame'].includes(slot.kind)
const takesPicturesAlone = (mode: ArchetypeMode) => mode.slots.some(isImageSlot) && mode.slots.every((slot) => slot.min === 0 || isImageSlot(slot))

it('每个视频模型还没放画面时：有收图的方式，自动和手动选了它，加号都能点；只有文生的点不了', () => {
  const wrong = VIDEO_ARCHETYPES.flatMap((archetype) => vendorsOf(archetype).flatMap((vendor) => {
    const option: ModelOption = { value: modelKeyOf(archetype), label: archetype.label, vendor, meta: { archetypeId: archetype.id } }
    const canAdd = (modeId?: string) => !resolveShotArchetypeMode(option, shotOf(archetype, vendor, { frames: [], modeId }))!.frameDisplay.isAtCapacity
    const expected = archetype.modes.some(takesPicturesAlone)
    return [undefined, ...archetype.modes.filter(takesPicturesAlone).map((mode) => mode.id)]
      .filter((modeId) => canAdd(modeId) !== expected).map((modeId) => `${archetype.id}@${vendor} ${modeId ?? '自动'}`)
  }))
  expect(wrong).toEqual([])
})

it('旧形状的镜（1 张待生成首帧）：行上、报价、单行生成、整方案落画布给出同一个结果', async () => {
  const { row, says, quote, send, canvas } = await measure(archetypeOf('grok-imagine-video-1.5-official'), 'apimart', { frames: pictures(1, 'generate') })
  const picture = { kind: 'image_to_video', mode: 'i2v', media: ['frame-1'] }
  expect({ mode: row.mode?.id, says, quote, send, canvas }).toEqual({ mode: 'i2v', says: ['frame-1'], quote: picture, send: picture, canvas: picture })
})
