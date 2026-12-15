import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { toCatalogModelOptions } from '../../../src/config/modelOptionMappers'
import { createGenerationNode } from '../../../src/workbench/generationCanvas/model/graphOps'
import { buildCatalogTaskRequest } from '../../../src/workbench/generationCanvas/runner/catalogTaskActions'
import { resolveGenerationReferences } from '../../../src/workbench/generationCanvas/runner/generationReferenceResolver'
import { estimateNodePrice, optionForNode } from '../../../src/workbench/generationCanvas/spend/planCostEstimate'
import { priceRequest } from '../../../src/workbench/generationCanvas/spend/useNodePricePreview'
import { buildWorld } from '../../../tests/world'
import { RendererUnavailableError } from '../../capabilityCore/rendererBridge'
import { listModelCatalogModels, readCatalog } from '../../catalog/catalogStore'
import { runTask, taskCache } from '../../runtime'
import { archetypeForNode } from '../../shared/canvas/edgeAdmission'
import { __resetSpendGrantsForTests, mintSpendGrant } from '../../spendGrant'
import { quoteSpendLine } from '../../spendQuote'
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

function preview(node: ReturnType<typeof video>) {
  const option = optionForNode(node, toCatalogModelOptions(listModelCatalogModels({ kind: 'video' })))
  expect(option).toMatchObject({ vendor: vendorKey, modelKey })
  const price = estimateNodePrice(node, option)
  if (!price.known) throw new Error('Missing catalog credit estimate')
  const payload = priceRequest(node, { nodes: [node], edges: [] })!
  expect(payload).toMatchObject({ vendorKey, request: { kind: 'text_to_video', extras: { modelKey } } })
  const outcome = priceQueryFromRequest(payload, readCatalog())!
  expect(outcome).toHaveProperty('query')
  const query = (outcome as Extract<typeof outcome, { query: unknown }>).query
  expect(query).toMatchObject({ vendorKey, count: 1, referenceCount: 0 })
  return { model: query.modelId, resolution: query.resolution, duration: query.durationSec,
    size: query.size, generate_audio: query.hasAudio, credits: price.amount }
}

async function submit(node: ReturnType<typeof video>, credits: number) {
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
  function runWithBudget(amount: number) {
    const grantId = mintSpendGrant({ nodeIds: [node.id], maxAttemptsPerNode: 1,
      quote: { lines: [{ vendorKey, modelKey, amount }], amount } })
    return runTask({ vendor, request: { ...request, extras: { ...request.extras, grantId } } })
  }

  // Integer catalog credits: one credit short requires fresh consent (no renderer here).
  // Together these real gate decisions identify the charge exactly, including undercharging.
  await expect(runWithBudget(credits - 1)).rejects.toBeInstanceOf(RendererUnavailableError)
  expect(fetch).not.toHaveBeenCalled()
  const result = await runWithBudget(credits)
  const admitted = taskCache.get(result.id)!
  taskCache.delete(result.id)
  expect(admitted).toMatchObject({ vendor: vendorKey, model: { modelKey } })
  const charge = quoteSpendLine({ vendorKey: admitted.vendor, modelKey: admitted.model!.modelKey,
    parameters: admitted.request.extras })
  expect(result).toMatchObject({ id: node.id, status: 'queued' })
  expect(fetch).toHaveBeenCalledTimes(1)
  const [[url, init]] = fetch.mock.calls
  expect(String(url)).toBe('https://api.apimart.ai/v1/videos/generations')
  expect(init?.method).toBe('POST')
  const { model, resolution, duration, size, generate_audio } = JSON.parse(String(init?.body))
  return { model, resolution, duration, size, generate_audio, credits: charge.amount }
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
  expect(estimate).toEqual({ model: 'seedance-2.5', ...params, credits: 10 })
  assertEstimatedMatchesSubmitted(estimate, await submit(node, estimate.credits))
})

it('detects a resolution and charge changed between preview and submission', async () => {
  const estimate = preview(video(conflicting))
  const submitted = await submit(video(conflicting, '480p'), 5)
  expect(submitted).toMatchObject({ resolution: '480p', credits: 5 })
  expect(() => assertEstimatedMatchesSubmitted(estimate, submitted)).toThrow()
})

it('keeps flat upload references for a legacy ComfyUI vendor despite a stored archetype', () => {
  const node = video({ videoModelVendor: 'comfyui-local-studio', videoModel: 'workflow' })
  const input = 'https://assets.example/frame.png'
  node.meta = { ...node.meta, archetype: { id: archetypeId }, referenceImages: [input] }
  expect(archetypeForNode(node)?.id).toBe(archetypeId)
  expect(resolveGenerationReferences(node).referenceImages).toEqual([input])
})
