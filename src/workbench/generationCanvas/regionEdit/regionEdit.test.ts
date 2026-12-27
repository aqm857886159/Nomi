// 「改一块」在真请求体这一层：框好、写一句、点一下 → 发给供应商的那份报文里到底有什么。
// 改坏法一（什么都不做）：圈图没进请求 → 「带着圈发出去」红；改坏法二（全部拦下）：普通整张改图发不出去 → 「整张改图照常」红。
import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../config/models'
import { applyBuiltinSeeds } from '../../../../electron/catalog/seedBuiltins'
import { renderFinalPriceRequest } from '../../../../electron/ai/onboarding/vendorPriceRequest'
import { quoteFinalRequest } from '../../../../electron/ai/onboarding/vendorPricePreview'
import { EVERY_VARIANT, resolveModelArchetype } from '../../../../electron/shared/modelArchetypes'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { createGenerationNode } from '../model/graphOps'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import {
  drawRegionPaint, freezeRegionEdit, regionEditExecutionNode, regionEditSpecOf, regionFromDrag, regionPixels, type RegionEditRequest, type RegionRect,
} from './regionEdit'

const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, 'seed').state
const readMappings = ((vendorKey: string) => catalog.mappings.filter((mapping) => mapping.vendorKey === vendorKey)) as never
const FIRST = 'nomi-local://asset/p/first.png'
const LATER = 'nomi-local://asset/p/later.png'
const PAINT = 'data:image/png;base64,UEFJTlQ='
const RECT: RegionRect = { x: 0.1, y: 0.6, width: 0.5, height: 0.2 }
const SIZE = { width: 480, height: 832 }

function card(meta: Record<string, unknown> = {}): GenerationCanvasNode {
  return {
    ...createGenerationNode({ id: 'shot', kind: 'image', prompt: '门口中景，他侧过身回头' }),
    status: 'success',
    result: { id: 'v1', type: 'image', url: FIRST, createdAt: 1 },
    meta: { modelKey: 'doubao-seedream-5-0', modelVendor: 'apimart', vendor: 'apimart', referenceImageUrls: ['nomi-local://asset/p/face.png'], ...meta },
  } as GenerationCanvasNode
}
const metaOf = (modelKey: string, vendor = 'apimart', extra: Record<string, unknown> = {}) => ({ modelKey, modelVendor: vendor, vendor, ...extra })
const option = (modelKey: string, vendor = 'apimart') => ({ value: modelKey, label: modelKey, vendor, modelKey, kind: 'image' }) as unknown as ModelOption

function painted(frozen: ReturnType<typeof freezeRegionEdit>): RegionEditRequest {
  if (typeof frozen === 'string') throw new Error(frozen)
  return { ...frozen, paint: { ...frozen.paint, url: PAINT } }
}
function freeze(modelKey: string, extra: Record<string, unknown> = {}, node = card(), vendor = 'apimart'): RegionEditRequest {
  const spec = regionEditSpecOf(option(modelKey, vendor), readMappings)
  if (!spec) throw new Error(`${modelKey} 收不了圈`)
  return painted(freezeRegionEdit({ node, size: SIZE, rect: RECT, text: '伞换成红的', meta: metaOf(modelKey, vendor, extra), spec }))
}
function payload(node: GenerationCanvasNode, regionEdit?: RegionEditRequest) {
  const running = regionEdit ? regionEditExecutionNode(node, regionEdit) : node
  const { vendor, request } = buildCatalogTaskRequest(running, {
    references: resolveGenerationReferences(running, { nodes: [running], edges: [] }),
    referenceContext: { nodes: [running], edges: [] },
    ...(regionEdit ? { regionEdit } : {}),
  })
  return { vendorKey: vendor, request }
}
function wireBody(node: GenerationCanvasNode, regionEdit?: RegionEditRequest): Record<string, unknown> {
  const final = renderFinalPriceRequest(payload(node, regionEdit), catalog)
  if (!final || !('body' in final)) throw new Error(`渲染不出请求体：${JSON.stringify(final)}`)
  return final.body
}

const EDITORS = [
  ['gpt-image-2.5-flare', 'mask_url'], ['gpt-image-2.5-sunburst', 'mask_url'],
  ['gpt-image-2.6-flare', 'markup_url'], ['gpt-image-2.6-sunburst', 'markup_url'], ['gemini-nano-banana-3', 'mask_url'],
] as const

describe('框好以后发出去的那份请求', () => {
  it.each(EDITORS)('%s：带着圈（%s），第一张、也只有一张，就是点下去那一刻的那一版', (modelKey, key) => {
    const body = wireBody(card(), freeze(modelKey))
    expect(body[key]).toBe(PAINT)
    expect(body.image_urls).toEqual([FIRST])
    expect(String(body.prompt)).toContain('伞换成红的')
    expect(String(body.prompt)).not.toContain('门口中景')
    expect(body.n ?? 1).toBe(1)
  })

  it('点下去以后换了主图、改了卡上的模型，发的还是冻住的那一版', () => {
    const request = freeze('gpt-image-2.6-flare')
    const moved = card({ modelKey: 'gpt-image-2.5-flare' })
    const body = wireBody({ ...moved, result: { ...moved.result!, id: 'v9', url: LATER } }, request)
    expect(body.image_urls).toEqual([FIRST])
    expect(body.model).toBe('gpt-image-2.6-flare')
  })

  it('比例跟着原图走，不跟卡上选过的比例（跟错了新旧两版对不上）', () => {
    expect(wireBody(card(), freeze('gpt-image-2.6-flare', { size: '1:1', aspect_ratio: '1:1' })).size).toBe('9:16')
  })

  it('整张改图照常发得出去，不带圈；节点上残留一张圈图也混不进去', () => {
    const whole = card({ ...metaOf('gpt-image-2.6-flare'), archetype: { id: 'gpt-image-2.6-flare', modeId: 'i2i' }, referenceImageUrls: [FIRST], markup_url: PAINT })
    const body = wireBody({ ...whole, result: undefined, status: 'idle' })
    expect(body.image_urls).toEqual([FIRST])
    expect(body.markup_url).toBeUndefined()
    expect(String(body.prompt)).toContain('门口中景')
  })

  it('只能整张改的模型：不列它，硬塞进去也不发成没带圈的整张重画', () => {
    for (const modelKey of ['doubao-seedream-5-0', 'flux-3-image', 'nano-banana-3-ext', 'gemini-nano-banana-3-ext']) expect(regionEditSpecOf(option(modelKey), readMappings), modelKey).toBeNull()
    const request = { ...freeze('gpt-image-2.6-flare'), meta: metaOf('doubao-seedream-5-0') }
    expect(() => payload(card(), request)).toThrow()
  })

  it('能不能只改一块从目录算出来：声明了收圈、这家的改图请求也真读那个键，才算能', () => {
    const listed = catalog.models.filter((model) => regionEditSpecOf(option(model.modelKey, model.vendorKey), readMappings)).map((model) => `${model.vendorKey}/${model.modelKey}`)
    for (const [modelKey] of EDITORS) expect(listed).toContain(`apimart/${modelKey}`)
    // 同一个模型，这家的接口没有蒙版这一栏、那家有：按家算，不按模型名。
    expect(listed).not.toContain('apimart/gpt-image-2')
    expect(listed).toContain('fal/openai/gpt-image-2')
    for (const id of listed) {
      const [vendorKey, ...rest] = id.split('/')
      const spec = resolveModelArchetype({ modelKey: rest.join('/'), vendorKey, meta: {} }, { variant: EVERY_VARIANT })!.regionEdit!
      const edit = catalog.mappings.find((mapping) => mapping.vendorKey === vendorKey && mapping.taskKind === 'image_edit' && (mapping.modelKey === rest.join('/') || !mapping.modelKey) && JSON.stringify(mapping.create?.body ?? {}).includes(spec.key))
      expect(edit, id).toBeTruthy()
    }
  })
})

describe('发之前看见的价', () => {
  const quoted = (modelKey: string, extra: Record<string, unknown> = {}, size = SIZE) => {
    const spec = regionEditSpecOf(option(modelKey), readMappings)!
    const request = painted(freezeRegionEdit({ node: card(), size, rect: RECT, text: '伞换成红的', meta: metaOf(modelKey, 'apimart', extra), spec }))
    const quote = quoteFinalRequest(payload(card(), request), catalog)
    return quote && quote.kind !== 'unknown' ? (quote as { usd: number }).usd : quote
  }
  it('照这次真发的那份报：出图 + 每张输入图（蒙版也算一张）', () => {
    const input = (1536 * 6.4) / 1e6
    expect(quoted('gpt-image-2.6-flare', { resolution: '1k', quality: 'medium' })).toBeCloseTo(0.022176 + input, 6)
    expect(quoted('gpt-image-2.5-flare', { resolution: '1k', quality: 'medium' })).toBeCloseTo(0.00672 + 2 * input, 6)
  })
  it('成图和原图一样大的模型按原图面积落档', () => {
    const input = (1120 * 1.2) / 1e6
    expect(quoted('gemini-nano-banana-3')).toBeCloseTo(0.02688 + 2 * input, 6)
    expect(quoted('gemini-nano-banana-3', {}, { width: 2048, height: 1152 })).toBeCloseTo(0.04032 + 2 * input, 6)
  })
})

describe('框的位置', () => {
  it('往哪个方向拖都是同一块；拖出图外收回来；只点一下不算', () => {
    const rect = regionFromDrag({ x: 0.6, y: 0.8 }, { x: 0.1, y: 0.6 })!
    expect(rect).toEqual(regionFromDrag({ x: 0.1, y: 0.6 }, { x: 0.6, y: 0.8 }))
    expect(regionFromDrag({ x: 0.9, y: 0.9 }, { x: 1.4, y: 1.2 })).toMatchObject({ x: 0.9, y: 0.9 })
    expect(regionFromDrag({ x: 0.5, y: 0.5 }, { x: 0.505, y: 0.505 })).toBeNull()
  })
  it('圈图和原图同尺寸，三种画法画在同一块上，贴边的线不出界', () => {
    const calls: Array<[string, ...unknown[]]> = []
    const context = {
      fillStyle: '', strokeStyle: '', lineWidth: 0,
      fillRect(...args: number[]) { calls.push(['fill', this.fillStyle, ...args]) },
      clearRect(...args: number[]) { calls.push(['clear', ...args]) },
      strokeRect(...args: number[]) { calls.push(['stroke', this.strokeStyle, ...args]) },
    }
    const box = regionPixels(RECT, SIZE)
    expect(box).toEqual({ x: 48, y: 499, width: 240, height: 167 })
    drawRegionPaint(context as never, 'white', RECT, SIZE)
    drawRegionPaint(context as never, 'erase', RECT, SIZE)
    expect(calls).toEqual([
      ['fill', '#000000', 0, 0, 480, 832], ['fill', '#ffffff', 48, 499, 240, 167],
      ['fill', '#000000', 0, 0, 480, 832], ['clear', 48, 499, 240, 167],
    ])
    calls.length = 0
    drawRegionPaint(context as never, 'outline', { x: 0, y: 0, width: 1, height: 1 }, SIZE)
    const [, , x, y, w, h] = calls[0] as [string, string, number, number, number, number]
    expect(x - context.lineWidth / 2).toBeGreaterThanOrEqual(0)
    expect(y - context.lineWidth / 2).toBeGreaterThanOrEqual(0)
    expect(x + w + context.lineWidth / 2).toBeLessThanOrEqual(480)
    expect(y + h + context.lineWidth / 2).toBeLessThanOrEqual(832)
  })
})
