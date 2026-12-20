import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { arrivalBounds, composerOverflowSide, isNodeSeen, nextComposerWatch, nextUnseenArrivals, resolveArrivalHint } from './canvasArrivalModel'

const node = (id: string, x: number, y: number, categoryId = 'shots'): GenerationCanvasNode =>
  ({ id, kind: 'image', title: id, position: { x, y }, size: { width: 200, height: 112 }, categoryId }) as GenerationCanvasNode

/** 用户眼前那块：画布坐标 (0,0) 起 1000×600。 */
const visible = { x: 0, y: 0, width: 1000, height: 600 }

describe('nextUnseenArrivals', () => {
  it('the first snapshot after opening a project is the baseline, not arrivals', () => {
    const nodes = [node('a', 5000, 0), node('b', 0, 5000)]
    expect(nextUnseenArrivals({ previousIds: null, unseen: [], nodes, activeCategoryId: 'shots', visible })).toEqual([])
  })

  it('reported case: a paid-card shot landing off-screen stays pending until it is seen', () => {
    const before = [node('a', 100, 100)]
    const after = [...before, node('shot', 2400, 100)]
    const pending = nextUnseenArrivals({ previousIds: new Set(['a']), unseen: [], nodes: after, activeCategoryId: 'shots', visible })
    expect(pending).toEqual(['shot'])
    // 用户自己拖过去（或点提示过去）→ 看见了 → 不再提示
    const panned = { ...visible, x: 2000 }
    expect(nextUnseenArrivals({ previousIds: new Set(['a', 'shot']), unseen: pending, nodes: after, activeCategoryId: 'shots', visible: panned })).toEqual([])
  })

  it('class: a node created inside the view is seen at once; deleted arrivals drop out', () => {
    const after = [node('a', 100, 100), node('here', 300, 200), node('far', 3000, 200)]
    const pending = nextUnseenArrivals({ previousIds: new Set(['a']), unseen: [], nodes: after, activeCategoryId: 'shots', visible })
    expect(pending).toEqual(['far'])
    const afterDelete = after.filter((entry) => entry.id !== 'far')
    expect(nextUnseenArrivals({ previousIds: new Set(after.map((entry) => entry.id)), unseen: pending, nodes: afterDelete, activeCategoryId: 'shots', visible })).toEqual([])
  })
})

describe('resolveArrivalHint', () => {
  it('points at the side where the unseen nodes are', () => {
    const nodes = [node('r', 2400, 200), node('l', -900, 200), node('d', 400, 1800), node('u', 400, -1500)]
    const cases: Array<[string, string]> = [['r', 'right'], ['l', 'left'], ['d', 'down'], ['u', 'up']]
    for (const [id, direction] of cases) {
      const hint = resolveArrivalHint({ unseen: [id], nodes, activeCategoryId: 'shots', visible })
      expect(hint).toMatchObject({ kind: 'direction', direction, count: 1, nodeIds: [id] })
    }
  })

  it('names the other category when the new nodes live there, never switching by itself', () => {
    const nodes = [node('c1', 0, 0, 'cast'), node('c2', 300, 0, 'cast')]
    expect(resolveArrivalHint({ unseen: ['c1', 'c2'], nodes, activeCategoryId: 'shots', visible }))
      .toMatchObject({ kind: 'category', categoryId: 'cast', count: 2 })
  })

  it('no unseen nodes → no hint', () => {
    expect(resolveArrivalHint({ unseen: [], nodes: [node('a', 0, 0)], activeCategoryId: 'shots', visible })).toBeNull()
  })
})

describe('seen / bounds', () => {
  it('a node counts as seen only in the active category with its centre on screen', () => {
    expect(isNodeSeen(node('a', 100, 100), 'shots', visible)).toBe(true)
    expect(isNodeSeen(node('a', 100, 100, 'cast'), 'shots', visible)).toBe(false)
    expect(isNodeSeen(node('a', 950, 100), 'shots', visible)).toBe(false)
  })

  it('bounds cover every arrival for the jump', () => {
    // 尺寸读节点尺寸的唯一解析口（resolveNodeVisualSize 会把过小的持久化尺寸拉到下限），这里不抄数字。
    const size = resolveNodeVisualSize(node('b', 400, 300))
    expect(arrivalBounds(['a', 'b'], [node('a', 0, 0), node('b', 400, 300)])).toEqual({ x: 0, y: 0, width: 400 + size.width, height: 300 + size.height })
  })
})

// 生成框被挡（2026-12-20 #2005 第 3 轮）：程序不挪画布、生成框钉在节点下方被挡就挡；生成框不在空地里时同一颗胶囊说「生成面板在…」。
describe('composer hint: when to watch, which side', () => {
  const square = { ...node('n', 0, 0), size: { width: 340, height: 340 } } as GenerationCanvasNode
  const portrait: GenerationCanvasNode = { ...square, result: { id: 'r', type: 'image', url: 'nomi-local://r.png', createdAt: 1 }, meta: { imageWidth: 1024, imageHeight: 1792 } }

  it('watches a node that was just created and selected (not revealed by the derive path)', () => {
    expect(nextComposerWatch(null, square, true)?.armed).toBe(true)
    expect(nextComposerWatch(null, square, false)?.armed).toBe(false)
  })

  it('reported case (Mac2 12-19, 9:16 result): the selected node changing size by itself arms the watch', () => {
    const before = nextComposerWatch(null, square, false)!
    expect(before.armed).toBe(false)
    const after = nextComposerWatch(before, portrait, false)!
    expect(resolveNodeVisualSize(portrait).height).toBeGreaterThan(resolveNodeVisualSize(square).height)
    expect(after.armed).toBe(true)
  })

  it('class: the user moving the view or re-selecting the same unchanged node never arms it; a different selection drops it', () => {
    const watching = { ...nextComposerWatch(null, square, false)!, armed: false }
    expect(nextComposerWatch(watching, square, false)?.armed).toBe(false)
    const armed = nextComposerWatch(null, square, true)!
    const other = { ...square, id: 'other' } as GenerationCanvasNode
    expect(nextComposerWatch(armed, other, false)?.armed).toBe(false)
    expect(nextComposerWatch(armed, null, false)).toBeNull()
  })

  it('names the side the composer sticks out of the stage most; whole inside (within half a pixel) → no hint', () => {
    // 1100×720 的舞台（1032×632）；停靠条上沿在 576，那一带停靠条给生成框让位，不算被挡。
    const stage = { left: 0, top: 0, width: 1032, height: 632 }
    expect(composerOverflowSide({ left: 262, top: 420, width: 600, height: 216 }, stage)).toBe('down')
    expect(composerOverflowSide({ left: -41, top: 300, width: 600, height: 236 }, stage)).toBe('left')
    expect(composerOverflowSide({ left: 600, top: 100, width: 600, height: 216 }, stage)).toBe('right')
    expect(composerOverflowSide({ left: 262, top: 416.4, width: 600, height: 216 }, stage)).toBeNull()
    expect(composerOverflowSide({ left: 262, top: 403, width: 600, height: 216 }, stage)).toBeNull()
  })
})
