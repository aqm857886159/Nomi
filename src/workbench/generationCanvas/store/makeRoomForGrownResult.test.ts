import { beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { clearHistory } from '../events/canvasPatchHistory'
import { MEDIA_DIMENSION_UPDATE_OPTIONS } from '../nodes/nodeSizing'
import { takePushedCards } from './makeRoomForGrownResult'
import { occupiedSize } from './resolveInsertionPosition'
import { resolveGroupFrameRect } from '../model/canvasGroupFrameRect'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'

const store = () => useGenerationCanvasStore.getState()
const card = (id: string, x: number, y: number): GenerationCanvasNode => ({ id, kind: 'image', title: id, categoryId: 'shots', position: { x, y }, size: { width: 340, height: 192 }, prompt: '', meta: {} })
const STEP = 192 + 80

/** gap = 放卡时上下留的间距；origin = 整版的起点（他拖过的卡位置带小数）。 */
function load(columns: number, rows: number, framed: boolean, gap = 80, origin = 0) {
  const nodes = Array.from({ length: columns * rows }, (_, i) => card(`c${Math.floor(i / rows)}r${i % rows}`, Math.floor(i / rows) * 500, origin + (i % rows) * (192 + gap)))
  const groups: NodeGroup[] = framed ? [{ id: 'g', name: 'g', categoryId: 'shots', nodeIds: nodes.filter((n) => n.id.startsWith('c0') && n.id !== 'c0r0').map((n) => n.id), createdAt: 1, updatedAt: 1 }] : []
  clearHistory()
  store().restoreSnapshot({ nodes, edges: [], groups })
}
const land = (id: string) => store().addNodeResult(id, { id: `r-${id}`, type: 'image', url: `nomi://${id}.png`, createdAt: 1 }, { width: 900, height: 1600 })

/** 新压出来的对数（同一张画布上两张卡、或一张卡与不含它的框，占地相交）。 */
function overlapping(): number {
  const { nodes, groups } = store()
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const boxes = nodes.map((n) => ({ id: n.id, ...n.position, ...occupiedSize(n) }))
  const hit = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  let count = 0
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => { if (hit(a, b)) count += 1 }))
  for (const group of groups) {
    const rect = resolveGroupFrameRect(group, byId)!.rect
    count += boxes.filter((b) => !group.nodeIds.includes(b.id) && hit(b, { x: rect.x, y: rect.y, width: rect.w, height: rect.h })).length
  }
  return count
}
const positions = () => JSON.stringify(store().nodes.map((n) => [n.id, n.position.x, n.position.y]))

const orders = (ids: string[]): string[][] => ids.length < 2 ? [ids] : ids.flatMap((id) => orders(ids.filter((other) => other !== id)).map((rest) => [id, ...rest]))

describe('结果长高后下面的卡让开', () => {
  beforeEach(() => clearHistory())

  it('几列、几张先后回来、有没有框：让开前有压住，让开后一处不剩，先后不影响位置', () => {
    let cases = 0
    let withoutPush = 0
    let withPush = 0
    // 手排得紧的两档（含小数位置）不套框：框头比间距高，一套框就先压住了上面那张。
    for (const [gap, origin] of [[80, 0], [20, 0], [20.5, 0.4]]) for (const columns of [1, 2]) for (const rows of [2, 3, 4]) for (const framed of [false, true]) {
      if (framed && (rows < 3 || gap < 80)) continue
      const arriving = Array.from({ length: Math.min(rows, 3) }, (_, i) => `c0r${i}`)
      const finals = new Set<string>()
      for (const order of orders(arriving)) {
        load(columns, rows, framed, gap, origin)
        const start = store().nodes.map((n) => n.position)
        order.forEach(land)
        cases += 1
        withPush += overlapping() ? 1 : 0
        finals.add(positions())
        // 对照：同样的结果、位置放回原处 = 不让开时压住几处。
        useGenerationCanvasStore.setState((state) => { state.nodes.forEach((n, i) => { n.position = start[i] }) })
        withoutPush += overlapping() ? 1 : 0
      }
      expect(finals.size, `间距${gap} ${columns}列 ${rows}张 框=${framed}`).toBe(1)
    }
    console.info(`${cases} 种走法：不让开有 ${withoutPush} 种压住卡，让开后 ${withPush} 种`)
    expect(withoutPush).toBeGreaterThan(0)
    expect(withPush).toBe(0)
  })

  it('他自己叠着的不动；别的列不动', () => {
    load(2, 2, false)
    store().moveNode('c0r1', { x: 0, y: 40 })
    const other = store().nodes.find((n) => n.id === 'c1r1')!.position
    land('c0r0')
    expect(store().nodes.find((n) => n.id === 'c0r1')!.position).toEqual({ x: 0, y: 40 })
    expect(store().nodes.find((n) => n.id === 'c1r1')!.position).toEqual(other)
  })

  it('撤销撤的还是他自己那一步，让开的位置留着', () => {
    load(2, 2, false)
    store().captureHistory()
    store().moveNode('c1r0', { x: 900, y: 0 })
    land('c0r0')
    const pushedY = store().nodes.find((n) => n.id === 'c0r1')!.position.y
    expect(pushedY).toBeGreaterThan(STEP)
    store().undo()
    expect(store().nodes.find((n) => n.id === 'c1r0')!.position).toEqual({ x: 500, y: 0 })
    expect(store().nodes.find((n) => n.id === 'c0r1')!.position.y).toBe(pushedY)
  })

  it('尺寸是画出来才量到的（不带尺寸落地）：照样让开、要存盘；撤销不把量到的尺寸和让开的位置撤回去', () => {
    load(2, 2, false)
    store().captureHistory()
    store().moveNode('c1r0', { x: 900, y: 0 })
    store().addNodeResult('c0r0', { id: 'r', type: 'image', url: 'nomi://r.png', createdAt: 1 })
    const revision = store().persistRevision
    store().updateNode('c0r0', { meta: { ...store().nodes[0].meta, imageWidth: 900, imageHeight: 1600, imageAspectRatio: 900 / 1600 } }, MEDIA_DIMENSION_UPDATE_OPTIONS)
    const pushedY = store().nodes.find((n) => n.id === 'c0r1')!.position.y
    expect(pushedY).toBeGreaterThan(STEP)
    expect(store().persistRevision).toBeGreaterThan(revision)
    expect(takePushedCards().map((n) => [n.id, n.position.y])).toContainEqual(['c0r1', STEP])
    store().undo()
    expect(store().nodes.find((n) => n.id === 'c1r0')!.position).toEqual({ x: 500, y: 0 })
    expect(store().nodes.find((n) => n.id === 'c0r0')!.meta?.imageHeight).toBe(1600)
    expect(store().nodes.find((n) => n.id === 'c0r1')!.position.y).toBe(pushedY)
  })

  it('他手排得紧（隔 20）的一列，一张只长高 3：下面各只挪 3', () => {
    clearHistory()
    store().restoreSnapshot({ nodes: [card('a', 0, 0), card('b', 0, 212), card('c', 0, 424)], edges: [], groups: [] })
    store().addNodeResult('a', { id: 'r', type: 'image', url: 'nomi://a.png', createdAt: 1 }, { width: 340, height: 195 })
    expect(store().nodes.map((n) => n.position.y)).toEqual([0, 215, 427])
  })
})
