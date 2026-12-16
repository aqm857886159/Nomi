import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { createGenerationNode } from '../../../src/workbench/generationCanvas/model/graphOps'
import { buildCatalogTaskRequest } from '../../../src/workbench/generationCanvas/runner/catalogTaskActions'
import { resolveGenerationReferences } from '../../../src/workbench/generationCanvas/runner/generationReferenceResolver'
import { priceRequest } from '../../../src/workbench/generationCanvas/spend/useNodePricePreview'
import { buildWorld } from '../../../tests/world'
import { RendererUnavailableError } from '../../capabilityCore/rendererBridge'
import { readCatalog } from '../../catalog/catalogStore'
import { ledgerShotPriceOf } from '../../productionRun/shotPricing'
import { runTask, taskCache } from '../../runtime'
import { archetypeForNode } from '../../shared/canvas/edgeAdmission'
import type { VendorPricePreview } from '../../shared/contracts/vendorPricePreview'
import { sumPricesByUnit } from '../../shared/contracts/vendorPriceTotals'
import { __resetSpendGrantsForTests, mintSpendGrant } from '../../spendGrant'
import { quoteSpendLine } from '../../spendQuote'
import { quoteFinalRequest } from './vendorPricePreview'
import { priceQueryFromRequest } from './vendorPriceRequest'

const modelKey = 'doubao-seedance-2.5'
const vendorKey = 'apimart'
const archetypeId = 'seedance-2.5-apimart'
const staleModel = { videoModelVendor: 'kie', videoModel: 'bytedance/seedance-2-5' }
const legacy = { videoModelVendor: vendorKey, videoModel: modelKey }
const conflicting = { ...staleModel, modelVendor: vendorKey, modelKey }
const params = { resolution: '1080p', duration: 8, size: '9:16', generate_audio: false }

beforeAll(() => {
  const world = buildWorld({
    projects: [],
    catalog: {
      vendors: [{ key: vendorKey, authType: 'none' }],
      models: [{ vendorKey, modelKey, pricing: {
        enabled: true, cost: 2, specCosts: [
          { specKey: 'resolution:1080p', enabled: true, cost: 5 },
          { specKey: 'duration:8', enabled: true, cost: 3 },
        ],
      } }],
    },
  })
  const restore = world.activate()
  return () => {
    restore()
    world.cleanup()
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  __resetSpendGrantsForTests()
})

function video(identity: Record<string, string>, resolution = params.resolution) {
  const node = createGenerationNode({ id: 'parity-video', kind: 'video', prompt: 'Waves breaking' })
  node.meta = { ...identity, ...params, resolution }
  return node
}

/**
 * 卡片和批量条看到的价：两者每一镜问的都是 `priceRequest(node, graph)` 那一份请求，经 IPC
 * `nomi:onboarding:vendor-price-preview` 交给价目主人 `quoteFinalRequest(payload, readCatalog())`（发送键同一条）。
 */
function preview(node: ReturnType<typeof video>) {
  const payload = priceRequest(node, { nodes: [node], edges: [] })!
  expect(payload).toMatchObject({ vendorKey, request: { kind: 'text_to_video', extras: { modelKey } } })
  const outcome = priceQueryFromRequest(payload, readCatalog())!
  expect(outcome).toHaveProperty('query')
  const query = (outcome as Extract<typeof outcome, { query: unknown }>).query
  expect(query).toMatchObject({ vendorKey, count: 1, referenceCount: 0 })
  const price = quoteFinalRequest(payload, readCatalog())
  if (!price || price.kind === 'unknown' || price.kind === 'local') throw new Error('Missing catalog estimate')
  // 批量条：同一份价经唯一的按单位合计函数，一镜的合计就是这一镜的价（同一个单位、同一个数）。
  const [subtotal] = sumPricesByUnit([{ vendorKey: payload.vendorKey, price }]).subtotals
  expect(subtotal).toMatchObject({ unit: price.unit, usd: price.usd, credits: price.credits })
  return { model: query.modelId, resolution: query.resolution, duration: query.durationSec,
    size: query.size, generate_audio: query.hasAudio, price }
}

/** 同一份价换一个点数额（预算差一点时用）：单位、换算比例不变。 */
function withCredits(price: VendorPricePreview, credits: number): VendorPricePreview {
  if (price.kind === 'unknown' || price.kind === 'local' || price.unit !== 'usd' || price.credits === undefined) throw new Error('expected converted catalog credits')
  return { ...price, usd: credits * (price.usd / price.credits), credits }
}

async function submit(node: ReturnType<typeof video>, price: VendorPricePreview) {
  const archetype = archetypeForNode(node)
  expect(archetype?.id).toBe(archetypeId)
  const references = resolveGenerationReferences(node, { nodes: [node], edges: [] })
  const textToVideo = archetype!.modes.find(mode => mode.id === 't2v')!
  expect(references.archetypeMode?.mode).toBe(textToVideo)
  const { vendor, request } = buildCatalogTaskRequest(node, { references })
  expect({ vendor, request }).toMatchObject({
    vendor: vendorKey, request: { kind: 'text_to_video', extras: { modelKey, archetype: { id: archetypeId, modeId: 't2v' } } },
  })

  const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
    Response.json({ code: 200, data: [{ task_id: node.id }] }))
  vi.stubGlobal('fetch', fetch)
  function runWithBudget(budget: VendorPricePreview) {
    const lines = [{ vendorKey, modelKey, price: budget }]
    const grantId = mintSpendGrant({ nodeIds: [node.id], maxAttemptsPerNode: 1, quote: { lines, totals: sumPricesByUnit(lines) } })
    return runTask({ vendor, request: { ...request, extras: { ...request.extras, grantId } } })
  }

  // Integer catalog credits: one credit short requires fresh consent (no renderer here).
  // Together these real gate decisions identify the charge exactly, including undercharging.
  const credits = (price as { credits: number }).credits
  await expect(runWithBudget(withCredits(price, credits - 1))).rejects.toBeInstanceOf(RendererUnavailableError)
  expect(fetch).not.toHaveBeenCalled()
  const result = await runWithBudget(price)
  const admitted = taskCache.get(result.id)!
  taskCache.delete(result.id)
  expect(admitted).toMatchObject({ vendor: vendorKey, model: { modelKey } })
  // 令牌金额：价目主人对真放行的那份请求报的价。
  const charge = quoteSpendLine({ vendorKey: admitted.vendor, modelKey: admitted.model!.modelKey, request: admitted.request })
  // 封印（画布单镜）记进 Run 账本的数：同一份报价里用户填的那个目录数。
  expect(ledgerShotPriceOf(charge.price)).toEqual({ known: true, amount: (charge.price as { credits: number }).credits })
  expect(result).toMatchObject({ id: node.id, status: 'queued' })
  expect(fetch).toHaveBeenCalledTimes(1)
  const [[url, init]] = fetch.mock.calls
  expect(String(url)).toBe('https://api.apimart.ai/v1/videos/generations')
  expect(init?.method).toBe('POST')
  const { model, resolution, duration, size, generate_audio } = JSON.parse(String(init?.body))
  return { model, resolution, duration, size, generate_audio, price: charge.price }
}

function assertEstimatedMatchesSubmitted(estimate: ReturnType<typeof preview>, submitted: Awaited<ReturnType<typeof submit>>) {
  expect(submitted).toEqual(estimate)
}

it.each([
  ['legacy-only', legacy],
  ['canonical with conflicting legacy fields', conflicting],
] as const)('matches preview to paid submission (%s)', async (_name, identity) => {
  const node = video(identity)
  const estimate = preview(node)
  expect(estimate).toMatchObject({ model: 'seedance-2.5', ...params, price: { origin: 'catalog', credits: 10 } })
  assertEstimatedMatchesSubmitted(estimate, await submit(node, estimate.price))
})

it('detects a resolution and charge changed between preview and submission', async () => {
  const estimate = preview(video(conflicting))
  const changed = preview(video(conflicting, '480p'))
  const submitted = await submit(video(conflicting, '480p'), changed.price)
  expect(submitted).toMatchObject({ resolution: '480p', price: { credits: 5 } })
  expect(() => assertEstimatedMatchesSubmitted(estimate, submitted)).toThrow()
})

it('keeps flat upload references for a legacy ComfyUI vendor despite a stored archetype', () => {
  const node = video({ videoModelVendor: 'comfyui-local-studio', videoModel: 'workflow' })
  const input = 'https://assets.example/frame.png'
  node.meta = { ...node.meta, archetype: { id: archetypeId }, referenceImages: [input] }
  // ComfyUI is declared-only, so without a customCapabilityContract, stale meta.archetype is ignored.
  expect(archetypeForNode(node)).toBeNull()
  const resolved = resolveGenerationReferences(node)
  expect(resolved.archetypeMode).toBeUndefined()
  expect(resolved.referenceImages).toEqual([input])
})
