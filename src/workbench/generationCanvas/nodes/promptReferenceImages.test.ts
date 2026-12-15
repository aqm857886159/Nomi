import { expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { NodeWriteAccess } from './nodeWriteAccess'
import { applyPromptReferenceImages } from './promptReferenceImages'
import { effectiveArchetypeMode } from './controls/archetypeMeta'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { resolveReferencePlacement } from '../runner/referenceSlots'

const REF = 'data:image/jpeg;base64,AAAA'
const OTHER = 'https://example.test/second.png'

function card(meta: Record<string, unknown>): { access: NodeWriteAccess; read: () => GenerationCanvasNode } {
  let current = { id: 'card', kind: 'image', title: 'Image', position: { x: 0, y: 0 }, meta } as GenerationCanvasNode
  return {
    access: {
      latestNode: (nodeId) => (nodeId === current.id ? current : undefined),
      updateNode: (nodeId, patch) => { if (nodeId === current.id) current = { ...current, ...patch } as GenerationCanvasNode },
    },
    read: () => current,
  }
}

const onModel = (modelKey: string, vendor: string, modeId?: string) => ({
  modelKey, modelAlias: modelKey, modelVendor: vendor, vendor,
  ...(modeId ? { archetype: { id: modelKey, modeId } } : {}),
})

it('a card that has no model yet: the images go into the reference list (deduped) and show in the generic list cell, in use', () => {
  const { access, read } = card({})
  applyPromptReferenceImages('card', [REF, REF, OTHER], access)
  expect(read().meta?.referenceImageUrls).toEqual([REF, OTHER])
  expect(read().meta?.archetype).toBeUndefined()
  // 生成框里看得见：通用列表格里两张都在用，不淡显（设计卡 ★9 反例 1 / 4）。
  const placement = resolveReferencePlacement(read(), [read()], [])
  expect(placement.slots.find((slot) => slot.slotKind === 'image_ref')?.fills.map((fill) => fill.url)).toEqual([REF, OTHER])
  expect(placement.unused).toEqual([])
})

it('a card already on a model that also edits images keeps its stored mode; the images make it send as the edit mode', () => {
  const { access, read } = card(onModel('gpt-image-2', 'apimart', 't2i'))
  applyPromptReferenceImages('card', [REF], access)
  // 机器不写方式（方式按输入现算）：存着的还是 t2i，放进来的图让这次按改图发。
  expect((read().meta?.archetype as { modeId?: string }).modeId).toBe('t2i')
  expect(read().meta?.referenceImageUrls).toEqual([REF])
  const archetype = archetypeForNode(read())!
  expect(effectiveArchetypeMode(archetype, read(), { nodes: [read()], edges: [] }).mode.id).toBe('i2i')
})

// 设计卡 ★9 反例 8（协调已定第 1 处）：先连了不收参考图的模型再放 = 先放再连这个模型，结果同一张——图留着、淡显「未用到」，不丢、不报「不支持」。
it('a model with no image reference in any mode keeps the images as unused (same result as placing first, then picking that model)', () => {
  const modelFirst = card(onModel('imagen-4', 'kie', 't2i'))
  applyPromptReferenceImages('card', [REF, OTHER], modelFirst.access)
  expect(modelFirst.read().meta?.referenceImageUrls).toEqual([REF, OTHER])
  const placement = resolveReferencePlacement(modelFirst.read(), [modelFirst.read()], [])
  expect(placement.slots.flatMap((slot) => slot.fills)).toEqual([])
  expect(placement.unused).toEqual([REF, OTHER])

  const imagesFirst = card({})
  applyPromptReferenceImages('card', [REF, OTHER], imagesFirst.access)
  const switched = { ...imagesFirst.read(), meta: { ...imagesFirst.read().meta, ...onModel('imagen-4', 'kie', 't2i') } }
  expect(resolveReferencePlacement(switched, [switched], []).unused).toEqual(placement.unused)
})

it('no reference images is a no-op', () => {
  const { access, read } = card({})
  applyPromptReferenceImages('card', ['', ''], access)
  expect(read().meta).toEqual({})
})
