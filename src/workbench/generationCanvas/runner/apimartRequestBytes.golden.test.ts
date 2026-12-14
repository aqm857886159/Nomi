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
import { buildCatalogTaskRequest } from './catalogTaskActions'
import { resolveGenerationReferences } from './generationReferenceResolver'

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
