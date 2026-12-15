// 性质：参考列表 ⊆ 在用 ∪ 未用到 ∪ 先放一边——三臂（nodeReferenceLayout）每一臂都成立（设计卡 ★9 反例 9）。
//
// 以前「没选模型」的节点参考区读口直接返回空（referenceSlots 早退、nodeAssetSlotValues 的 `archMode ? … : 空`），
// 列表里的图既不在用、也不算未用到 = 看不见：提示词库「放上画布」带来的参考图在生成框里一张都没有（library-layout 586 红了 3 周）。
// 现在三臂都走同一个投影 resolveReferencePlacement，摆法问 referenceLayoutOf：
//   - 档案：档案当前方式（全部内置档案 × 每个方式）；
//   - 通用（没选模型 / 自定义中转）：每种媒体一个不设上限的列表格——列表全在用，一张不淡显；
//   - 只认声明槽（ComfyUI）：零格——列表全算未用到（淡显，行尾「这个工作流用不上」）。
// 改坏法：任何一臂的投影又写回 `{ slots: [], unused: [] }`（或早退返回空）→ 那一臂的格子全红。
import { describe, expect, it } from 'vitest'
import { everyBuiltInArchetype } from '../../../../electron/shared/modelArchetypes'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { createGenerationNode } from '../model/graphOps'
import { readParkedReferences, readReferenceList } from '../nodes/controls/referenceList'
import { nodeReferenceArm } from './nodeReferenceLayout'
import { resolveReferencePlacement } from './referenceSlots'

const url = (name: string) => `nomi-local://asset/p/${name}.png`
const urls = (count: number) => Array.from({ length: count }, (_, i) => url(`u${i}`))
const source = (id: string): GenerationCanvasNode => ({ id, kind: 'image', title: id, position: { x: 0, y: 0 }, meta: {}, result: { type: 'image', url: url(id) } as never })

type Cell = { label: string; node: GenerationCanvasNode; nodes: GenerationCanvasNode[]; edges: GenerationCanvasEdge[] }

const LIST_SIZES = [1, 4, 60]
const EDGE_COUNTS = [0, 2]

function cellsFor(label: string, kind: GenerationCanvasNode['kind'], meta: Record<string, unknown>): Cell[] {
  return LIST_SIZES.flatMap((size) => EDGE_COUNTS.map((edgeCount) => {
    const node = { ...createGenerationNode({ id: 'n', kind, prompt: '一个镜头' }), meta: { ...meta, referenceImageUrls: urls(size) } }
    const sources = Array.from({ length: edgeCount }, (_, i) => source(`s${i}`))
    const edges: GenerationCanvasEdge[] = sources.map((s, i) => ({ id: `e${i}`, source: s.id, target: 'n', mode: 'reference', order: i }))
    return { label: `${label}/${size} 张/${edgeCount} 边`, node, nodes: [...sources, node], edges }
  }))
}

function projection({ node, nodes, edges }: Cell) {
  const placement = resolveReferencePlacement(node, nodes, edges)
  const inUse = new Set(placement.slots.flatMap((slot) => slot.fills.flatMap((fill) => (fill.origin.type === 'upload' && fill.url ? [fill.url] : []))))
  return { placement, inUse, list: readReferenceList(node.meta), parked: readParkedReferences(node.meta) }
}

const RELAY = { modelKey: 'my-relay', modelVendor: 'custom-openai-relay', vendor: 'custom-openai-relay' }
const COMFY = { modelKey: 'my-flow', modelVendor: 'comfyui-local', vendor: 'comfyui-local' }
const COMFY_DECLARED = {
  ...COMFY,
  parameterReferenceSlots: { modelKey: 'my-flow', vendorKey: 'comfyui-local', slots: [{ key: 'image', label: 'Image', group: 'reference', mediaKind: 'image' }] },
}

const GENERIC = [
  ...cellsFor('未选模型 · 图片', 'image', {}),
  ...cellsFor('未选模型 · 视频', 'video', {}),
  ...cellsFor('中转 · 图片', 'image', RELAY),
  ...cellsFor('中转 · 视频', 'video', RELAY),
]
const DECLARED_ONLY = [
  ...cellsFor('ComfyUI 没声明 · 视频', 'video', COMFY),
  ...cellsFor('ComfyUI 声明一格 · 图片', 'image', COMFY_DECLARED),
]
const ARCHETYPE = everyBuiltInArchetype().flatMap((archetype) => archetype.modes.flatMap((mode) =>
  cellsFor(`${archetype.id}:${mode.id}`, archetype.kind === 'image' ? 'image' : archetype.kind === 'video' ? 'video' : archetype.kind as GenerationCanvasNode['kind'], {
    modelKey: archetype.id, archetype: { id: archetype.id, modeId: mode.id },
  })))

describe('性质：参考列表 ⊆ 在用 ∪ 未用到 ∪ 先放一边（三臂）', () => {
  it('夹具真的落在三臂上（不是全掉进同一臂）', () => {
    expect(new Set(GENERIC.map((cell) => nodeReferenceArm(cell.node.meta).kind))).toEqual(new Set(['generic']))
    expect(new Set(DECLARED_ONLY.map((cell) => nodeReferenceArm(cell.node.meta).kind))).toEqual(new Set(['declared-only']))
    const archetypeArms = ARCHETYPE.map((cell) => nodeReferenceArm(cell.node.meta).kind)
    expect(archetypeArms.filter((kind) => kind === 'archetype').length).toBeGreaterThanOrEqual(600)
  })

  it.each([['通用', GENERIC], ['只认声明槽', DECLARED_ONLY], ['档案', ARCHETYPE]] as const)('%s臂：列表里每一张都有去处', (_arm, cells) => {
    const lost: string[] = []
    for (const cell of cells) {
      const { placement, inUse, list, parked } = projection(cell)
      const accounted = new Set([...inUse, ...placement.unused, ...parked])
      const missing = list.filter((item) => !accounted.has(item))
      if (missing.length) lost.push(`${cell.label}: 丢了 ${missing.length} 张`)
    }
    expect(lost).toEqual([])
  })

  it('通用臂：列表全在用（正常亮度，不淡显），顺序和列表一致', () => {
    for (const cell of GENERIC) {
      const { placement, inUse, list } = projection(cell)
      expect([...inUse], cell.label).toEqual(list)
      expect(placement.unused, cell.label).toEqual([])
    }
  })

  it('只认声明槽（ComfyUI）：一格都不落，列表全算未用到', () => {
    for (const cell of DECLARED_ONLY) {
      const { placement, inUse, list } = projection(cell)
      expect(placement.slots, cell.label).toEqual([])
      expect(inUse.size, cell.label).toBe(0)
      expect(placement.unused, cell.label).toEqual(list)
    }
  })
})
