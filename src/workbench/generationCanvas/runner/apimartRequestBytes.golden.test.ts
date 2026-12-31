// APIMart 档案模型的请求逐字节不变（协调 12-15：通用臂首尾帧收口只许动没档案的节点）。
//
// 金样（apimartRequestBytes.golden.json）是在改前的代码（origin/main 1b895fb45）上录的：内置 APIMart 每个档案 × 每个方式 × 5 种参考摆放
// （列表 2 张 / 旧首尾帧键 / 两条参考边 / 首帧边 + 尾帧边 / 一条参考边 + 列表 1 张），渲染层发出的请求整份 JSON 取 sha256。
// 改坏法：档案节点被认成通用臂（通用首帧顺序与旧单格键抬升漏进档案节点）→ 哈希变，红；档案臂首尾帧对调 → 红。
// 只把 pickGenericFrames 的门放宽到档案臂、档案臂的格照旧优先，是线上等价的（档案臂先问落格推导、请求层再按上传图回退），金样不变是对的。
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { EVERY_VARIANT, resolveModelArchetype } from '../../../../electron/shared/modelArchetypes'
import { APIMART_VIDEO_MODELS } from '../../../../electron/catalog/apimartVideos'
import { APIMART_IMAGE_MODELS } from '../../../../electron/catalog/apimartImages'
import type { GenerationCanvasEdge, GenerationCanvasEdgeMode, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { createGenerationNode } from '../model/graphOps'
import { applyBuiltinSeeds } from '../../../../electron/catalog/seedBuiltins'
import { priceQueryFromFinalRequest, renderFinalPriceRequest } from '../../../../electron/ai/onboarding/vendorPriceRequest'
import { enModelDisplayText } from '../../../i18n/locales/modelDisplayText'
import { buildCatalogTaskRequest } from './catalogTaskActions'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { parameterControlChangePatch } from '../nodes/controls/parameterControlModel'

const url = (name: string) => `nomi-local://asset/p/${name}.png`
const source = (id: string): GenerationCanvasNode => ({ id, kind: 'image', title: id, position: { x: 0, y: 0 }, meta: {}, result: { type: 'image', url: url(id) } as never })

const PLACEMENTS: Record<string, { meta: Record<string, unknown>; modes: GenerationCanvasEdgeMode[] }> = {
  list2: { meta: { referenceImageUrls: [url('u1'), url('u2')] }, modes: [] },
  legacyFrames: { meta: { firstFrameUrl: url('F'), lastFrameUrl: url('L') }, modes: [] },
  refref: { meta: {}, modes: ['reference', 'reference'] },
  fflf: { meta: {}, modes: ['first_frame', 'last_frame'] },
  refList: { meta: { referenceImageUrls: [url('u1')] }, modes: ['reference'] },
}

function requestHash(modelKey: string, archetypeId: string, kind: 'image' | 'video', modeId: string, placement: typeof PLACEMENTS[string]): string {
  const base = createGenerationNode({ id: 'n', kind, prompt: '一个镜头' })
  const node: GenerationCanvasNode = { ...base, meta: { modelKey, modelVendor: 'apimart', vendor: 'apimart', archetype: { id: archetypeId, modeId }, ...placement.meta } }
  const sources = placement.modes.map((_, index) => source(`s${index}`))
  const edges: GenerationCanvasEdge[] = placement.modes.map((mode, index) => ({ id: `e${index}`, source: `s${index}`, target: 'n', mode, order: index }))
  const nodes = [...sources, node]
  try {
    const { request } = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, { nodes, edges }) })
    return createHash('sha256').update(JSON.stringify(request)).digest('hex').slice(0, 16)
  } catch (error) {
    return `throw:${error instanceof Error ? error.message : String(error)}`
  }
}

describe('APIMart 档案模型：渲染层请求逐字节不变（改前录的快照）', () => {
  const models = [
    ...APIMART_VIDEO_MODELS.map((model) => ({ modelKey: model.modelKey, kind: 'video' as const })),
    ...APIMART_IMAGE_MODELS.map((model) => ({ modelKey: model.modelKey, kind: 'image' as const })),
  ]
  const hashes: Record<string, string> = {}
  for (const { modelKey, kind } of models) {
    const archetype = resolveModelArchetype({ modelKey, vendorKey: 'apimart', meta: {} }, { variant: EVERY_VARIANT })
    if (!archetype) continue
    for (const mode of archetype.modes) {
      for (const [name, placement] of Object.entries(PLACEMENTS)) {
        hashes[`${modelKey}/${mode.id}/${name}`] = requestHash(modelKey, archetype.id, kind, mode.id, placement)
      }
    }
  }

  it('覆盖面：至少 20 个 APIMart 档案模型、300 格', () => {
    expect(new Set(Object.keys(hashes).map((key) => key.split('/')[0])).size).toBeGreaterThanOrEqual(20)
    expect(Object.keys(hashes).length).toBeGreaterThanOrEqual(300)
  })

  it('每格请求的哈希和改前一致', () => {
    const golden = JSON.parse(fs.readFileSync(new URL('./apimartRequestBytes.golden.json', import.meta.url), 'utf8')) as { hashes: Record<string, string> }
    expect(hashes).toEqual(golden.hashes)
  })
})

// D-1220-duration-auto：时长控件点「自动」→ 发出去的请求体 duration 是数字 -1（文档：交给模型自选）。
// 存的值从点击那一下来（parameterControlChangePatch(控件, 控件.autoValue)），再走真发的同一条路：
// 节点 → buildCatalogTaskRequest（方式参数 / 修下拉）→ 供应商模板渲染（buildProfileHttpRequest）。
// 改坏法：档案没声明「自动」档（什么都不做）→ 点不出 -1，红；发送前把 -1 当越界钳回 / 丢掉 / 落回默认 5 → 红；发成字符串 "-1" → 红。
describe('时长「自动」档：选中就发 -1', () => {
  const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, 'seed').state
  // 参数控件的值存在节点 meta 顶层（archetypeInput 只放槽位键），和面板里点「自动」写下的同一处。
  function wireBody(modelKey: string, archetypeId: string, params: Record<string, unknown>) {
    const base = createGenerationNode({ id: 'n', kind: 'video', prompt: '一个镜头' })
    const node: GenerationCanvasNode = { ...base, meta: { modelKey, modelVendor: 'apimart', vendor: 'apimart', archetype: { id: archetypeId, modeId: 't2v' }, ...params } }
    const { vendor, request } = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, { nodes: [node], edges: [] }) })
    const final = renderFinalPriceRequest({ vendorKey: vendor, request }, catalog)
    if (!final || !('body' in final)) throw new Error(`渲染不出请求体：${JSON.stringify(final)}`)
    return final.body
  }

  it.each([
    ['doubao-seedance-2.5', 'seedance-2.5-apimart', { resolution: '720p', generate_audio: true }],
    ['seedance-2-6', 'seedance-2-6-apimart', { resolution: '720p', generate_audio: true }],
    ['wan3.0-video', 'wan-3.0-apimart', { resolution: '720P', audio: true }],
  ] as const)('%s：点「自动」→ 请求体 duration: -1；拖到 8 秒 → 8', (modelKey, archetypeId, input) => {
    const archetype = resolveModelArchetype({ modelKey, vendorKey: 'apimart', meta: {} }, { variant: EVERY_VARIANT })!
    const duration = archetype.modes.find((mode) => mode.id === 't2v')!.params.find((control) => control.key === 'duration')!
    const clicked = parameterControlChangePatch(duration, String(duration.autoValue))
    expect(wireBody(modelKey, archetypeId, { ...input, ...clicked })).toHaveProperty('duration', -1)
    expect(wireBody(modelKey, archetypeId, { ...input, ...parameterControlChangePatch(duration, '8') })).toHaveProperty('duration', 8)
  })
})

describe('PixVerse V6 旧卡模式保真与多图融合线缆/报价契约', () => {
  const catalog = applyBuiltinSeeds({ version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, 'seed').state
  const img = (n: number) => `https://assets.example.com/pixverse-${n}.png`

  function wireAndQuote(urls: string[], modeId?: string) {
    const base = createGenerationNode({ id: 'pv6', kind: 'video', prompt: '镜头缓缓推进' })
    const node: GenerationCanvasNode = {
      ...base,
      meta: {
        modelKey: 'pixverse-v6', modelVendor: 'apimart', vendor: 'apimart',
        ...(modeId ? { archetype: { id: 'pixverse-v6', modeId, modeChosenBy: 'human' } } : {}),
        referenceImageUrls: urls,
      },
    }
    const { vendor, request } = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, { nodes: [node], edges: [] }) })
    const final = renderFinalPriceRequest({ vendorKey: vendor, request }, catalog)
    if (!final || !('body' in final)) throw new Error(`渲染不出请求体：${JSON.stringify(final)}`)
    return { request, body: final.body, quote: priceQueryFromFinalRequest(final) }
  }

  it('无偏好旧卡：1 张走 i2v（image_urls，无 size）、2 张走 firstlast（首尾帧，无 size）、3 张自动走 reference（img_references + size）', () => {
    const one = wireAndQuote([img(1)])
    expect(one.body).toMatchObject({ model: 'pixverse-v6', image_urls: [img(1)] })
    expect(one.body).not.toHaveProperty('size')
    expect(one.body).not.toHaveProperty('img_references')

    const two = wireAndQuote([img(1), img(2)])
    expect(two.body).toMatchObject({ model: 'pixverse-v6', first_frame_image: img(1), last_frame_image: img(2) })
    expect(two.body).not.toHaveProperty('size')
    expect(two.body).not.toHaveProperty('img_references')

    const three = wireAndQuote([img(1), img(2), img(3)])
    expect(three.body).toMatchObject({ model: 'pixverse-v6', img_references: [img(1), img(2), img(3)], size: '16:9' })
    expect(three.body).not.toHaveProperty('image_urls')
    expect(three.quote).toMatchObject({ query: { referenceCount: 3 } })
  })

  it('显式选择 reference（1 或 2 张）走 img_references + size 并计入报价参考数；显式 i2v 保 image_urls', () => {
    const refOne = wireAndQuote([img(1)], 'reference')
    expect(refOne.body).toMatchObject({ img_references: [img(1)], size: '16:9' })
    expect(refOne.body).not.toHaveProperty('image_urls')
    expect(refOne.quote).toMatchObject({ query: { referenceCount: 1 } })

    const refTwo = wireAndQuote([img(1), img(2)], 'reference')
    expect(refTwo.body).toMatchObject({ img_references: [img(1), img(2)], size: '16:9' })
    expect(refTwo.body).not.toHaveProperty('first_frame_image')
    expect(refTwo.quote).toMatchObject({ query: { referenceCount: 2 } })

    const i2vOne = wireAndQuote([img(1)], 'i2v')
    expect(i2vOne.body).toMatchObject({ image_urls: [img(1)] })
    expect(i2vOne.body).not.toHaveProperty('size')
  })

  it('Grok Imagine 2.0 供应商特化提示在英文词典里均有译文（Runway 3 张 / APIMart 5 张）', () => {
    expect(enModelDisplayText['用参考图（最多 3 张）指导或编辑图片']).toBe('Guide or edit an image with up to 3 reference images')
    expect(enModelDisplayText['用参考图（最多 5 张）指导或编辑图片']).toBe('Guide or edit an image with up to 5 reference images')
  })
})
