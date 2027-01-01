import { describe, expect, it } from 'vitest'
import {
  layoutBatchWith,
  layoutPlannedNodesWith,
  layoutStoryboardNodesWith,
  overlaps,
  resolveExactGroupPlacement,
  resolveInsertionPositionInAreaWith,
  resolveInsertionPositionWith,
  trajectoryOriginWith,
  NODE_RENDER_SAFETY,
  type CardMeasure,
  type MeasuredCard,
  type NodeBox,
  type Size,
} from './canvasNodeLayout'

const footprint = (kind: string, explicit?: Size): Size => {
  if (explicit) return { width: explicit.width + 20, height: explicit.height + 20 }
  if (kind === 'character' || kind === 'scene') return { width: 200, height: 150 }
  if (kind === 'image') return { width: 300, height: 220 }
  if (kind === 'video') return { width: 400, height: 260 }
  return { width: 240, height: 180 }
}
// 上面是「带间距占多大」；间距现在由排版自己加，所以量尺交出去之前先扣掉，期望坐标一个不用改。
const measure: CardMeasure = (c) => {
  const size = footprint(c.kind, c.size)
  return { width: size.width - NODE_RENDER_SAFETY, height: size.height - NODE_RENDER_SAFETY }
}
const card = (kind: string, size?: Size): MeasuredCard => ({ kind, size })

describe('canvasNodeLayout core geometry & layout invariants', () => {
  it('overlaps enforces strict AABB intersection (touching edges do not overlap)', () => {
    const aPos = { x: 10, y: 20 }
    const aSize = { width: 100, height: 80 }
    // Touching right, left, bottom, top edges -> false
    expect(overlaps(aPos, aSize, { x: 110, y: 20 }, { width: 50, height: 80 })).toBe(false)
    expect(overlaps(aPos, aSize, { x: -40, y: 20 }, { width: 50, height: 80 })).toBe(false)
    expect(overlaps(aPos, aSize, { x: 10, y: 100 }, { width: 100, height: 50 })).toBe(false)
    expect(overlaps(aPos, aSize, { x: 10, y: -30 }, { width: 100, height: 50 })).toBe(false)
    // 1px interior penetration on each axis -> true
    expect(overlaps(aPos, aSize, { x: 109, y: 20 }, { width: 50, height: 80 })).toBe(true)
    expect(overlaps(aPos, aSize, { x: -39, y: 20 }, { width: 50, height: 80 })).toBe(true)
    expect(overlaps(aPos, aSize, { x: 10, y: 99 }, { width: 100, height: 50 })).toBe(true)
    expect(overlaps(aPos, aSize, { x: 10, y: -29 }, { width: 100, height: 50 })).toBe(true)
  })

  it('resolveInsertionPositionInAreaWith keeps base when free, searches nearest slot, and honors areaSize bounds', () => {
    const area = { x: 10, y: 20, width: 600, height: 400 }
    const newSize = { width: 100, height: 80 }
    // Oversized width or height returns null immediately; exact stage-sized card still fits!
    expect(resolveInsertionPositionInAreaWith(measure, card('image', { width: 601, height: 80 }), { x: 50, y: 50 }, [], area, { width: 601, height: 80 })).toBeNull()
    expect(resolveInsertionPositionInAreaWith(measure, card('image', { width: 100, height: 401 }), { x: 50, y: 50 }, [], area, { width: 100, height: 401 })).toBeNull()
    expect(resolveInsertionPositionInAreaWith(measure, card('image', { width: 600, height: 400 }), { x: 10, y: 20 }, [], area, { width: 600, height: 400 })).toEqual({ x: 10, y: 20 })
    // Exact boundary fit on all 4 corners returns base directly (and occupied corner still fits at exact opposite edge)
    expect(resolveInsertionPositionInAreaWith(measure, card('image', newSize), { x: 10, y: 20 }, [], area, newSize)).toEqual({ x: 10, y: 20 })
    expect(resolveInsertionPositionInAreaWith(measure, card('image', newSize), { x: 510, y: 340 }, [], area, newSize)).toEqual({ x: 510, y: 340 })

    // Out-of-bounds base (9, 20), (10, 19), (511, 20), (10, 341) rejects base and snaps back inside area
    expect(resolveInsertionPositionInAreaWith(measure, card('image', newSize), { x: 9, y: 20 }, [], area, newSize)).toEqual({ x: 10, y: 20 })
    expect(resolveInsertionPositionInAreaWith(measure, card('image', newSize), { x: 10, y: 19 }, [], area, newSize)).toEqual({ x: 10, y: 20 })
    expect(resolveInsertionPositionInAreaWith(measure, card('image', newSize), { x: 511, y: 20 }, [], area, newSize)).toEqual({ x: 510, y: 20 })
    expect(resolveInsertionPositionInAreaWith(measure, card('image', newSize), { x: 60, y: 350 }, [], area, { width: 100, height: 120 })).toEqual({ x: 60, y: 295 })

    // Tight stage where only exact right/bottom edge grid point fits when left/top is blocked
    const tightArea = { x: 0, y: 0, width: 125, height: 105 }
    const blocker: NodeBox[] = [{ kind: 'image', position: { x: -100, y: -80 }, size: newSize }]
    expect(resolveInsertionPositionInAreaWith(measure, card('image', newSize), { x: 0, y: 0 }, blocker, tightArea, newSize)).toEqual({ x: 25, y: 0 })

    // Occupied base shifts to nearest non-colliding grid slot
    const existing: NodeBox[] = [{ kind: 'image', position: { x: 100, y: 100 }, size: newSize }]
    const placed = resolveInsertionPositionInAreaWith(measure, card('image', newSize), { x: 100, y: 100 }, existing, area, newSize)
    expect(placed).not.toBeNull()
    expect(overlaps(placed!, footprint('image', newSize), existing[0].position, footprint('image', newSize))).toBe(false)
    expect(placed!.x >= area.x && placed!.x + newSize.width <= area.x + area.width).toBe(true)
    expect(placed!.y >= area.y && placed!.y + newSize.height <= area.y + area.height).toBe(true)
  })

  it('resolveInsertionPositionWith walks spiral rings, honors reject predicate, and falls below everything when full', () => {
    const base = { x: 100, y: 100 }
    expect(resolveInsertionPositionWith(measure, card('character'), base, [])).toEqual(base)

    // First ring step right = width(200) + GAP(48) = 248 -> (348, 100)
    const occupiedBase: NodeBox[] = [{ kind: 'character', position: { x: 100, y: 100 } }]
    expect(resolveInsertionPositionWith(measure, card('character'), base, occupiedBase)).toEqual({ x: 348, y: 100 })

    // Reject predicate skips base and right slot, landing on next spiral slot (0, +1) -> (100, 100 + 150 + 48 = 298)
    const rejected = resolveInsertionPositionWith(measure, card('character'), base, [], 1, (pos) => (pos.x === 100 && pos.y === 100) || (pos.x === 348 && pos.y === 100))
    expect(rejected).toEqual({ x: 100, y: 298 })

    // maxRings = 0 with blocked base falls back to belowEverything: max(100, 400 + 150) + 48 = 598
    const dense: NodeBox[] = [
      { kind: 'character', position: { x: 100, y: 100 } },
      { kind: 'character', position: { x: 100, y: 400 } },
    ]
    expect(resolveInsertionPositionWith(measure, card('character'), base, dense, 0)).toEqual({ x: 100, y: 598 })
  })

  it('resolveExactGroupPlacement handles empty input and unrestricted placement without view', () => {
    expect(resolveExactGroupPlacement(measure, [], [{ kind: 'image', position: { x: 0, y: 0 } }])).toEqual({ x: 0, y: 0 })
    const box: NodeBox = { kind: 'character', categoryId: 'c1', position: { x: 0, y: 0 } }
    // character footprint is 200x150, so shortest L2 escape without viewport bounds is (0, -150) (150 < 200)
    expect(resolveExactGroupPlacement(measure, [box], [{ kind: 'character', categoryId: 'c1', position: { x: 0, y: 0 } }])).toEqual({ x: 0, y: -150 })
  })

  it('trajectoryOriginWith uses (160,160) when empty or above threshold, and maxBottom + 80 below existing nodes', () => {
    expect(trajectoryOriginWith(measure, [])).toEqual({ x: 160, y: 160 })
    expect(trajectoryOriginWith(measure, [{ kind: 'character' }])).toEqual({ x: 160, y: 160 })
    // y=-100 + height 150 = 50; 50 + 80 = 130 < 160 -> clamped to 160
    expect(trajectoryOriginWith(measure, [{ kind: 'character', position: { x: 0, y: -100 } }])).toEqual({ x: 160, y: 160 })
    // y=200 + height 220 = 420; 420 + 80 = 500
    expect(trajectoryOriginWith(measure, [{ kind: 'image', position: { x: 10, y: 200 } }])).toEqual({ x: 160, y: 500 })
  })

  it('layoutPlannedNodesWith arranges >=2 distinct known layers in columns and falls back to grid otherwise', () => {
    // Layered: character(layer 0, w=200, h=150), scene(layer 0, w=200, h=150), image(layer 1, w=300, h=220), video(layer 2, w=400, h=260)
    const layered = layoutPlannedNodesWith(measure, ['video', 'character', 'scene', 'image'].map((kind) => card(kind)), [])
    // Layer 0 at x=160, Layer 1 at x=360, Layer 2 at x=660
    expect(layered).toEqual([
      { x: 660, y: 160 }, // video (layer 2, first item)
      { x: 160, y: 160 }, // character (layer 0, first item)
      { x: 160, y: 310 }, // scene (layer 0, second item: 160 + 150)
      { x: 360, y: 160 }, // image (layer 1, first item)
    ])

    // Single layer (only images, <2 distinct layers) -> ceil(sqrt(3))=2 cols grid with 300x220 cells
    const singleLayerGrid = layoutPlannedNodesWith(measure, ['image', 'image', 'image'].map((kind) => card(kind)), [])
    expect(singleLayerGrid).toEqual([
      { x: 160, y: 160 },
      { x: 460, y: 160 },
      { x: 160, y: 380 },
    ])

    // Unknown kind mixed in -> falls back to grid even with character + video
    const unknownKindGrid = layoutPlannedNodesWith(measure, ['character', 'note', 'video'].map((kind) => card(kind)), [])
    expect(unknownKindGrid).toEqual([
      { x: 160, y: 160 },
      { x: 560, y: 160 },
      { x: 160, y: 420 },
    ])

    // Empty planned list returns []
    expect(layoutPlannedNodesWith(measure, [], [])).toEqual([])
  })

  it('layoutStoryboardNodesWith places anchors on top row and wraps shots at 4 per row below CLEARANCE_Y', () => {
    const planned = ['character', 'scene', 'image', 'image', 'image', 'image', 'image']
    const positions = layoutStoryboardNodesWith(measure, planned.map((kind) => card(kind)), 2, [])
    // Anchors: character(200x150) at (160,160), scene(200x150) at (360,160); shotTop = 160 + 150 + 80 = 390
    expect(positions.slice(0, 2)).toEqual([
      { x: 160, y: 160 },
      { x: 360, y: 160 },
    ])
    // 5 shots (300x220) wrap at 4 per row
    expect(positions.slice(2)).toEqual([
      { x: 160, y: 390 },
      { x: 460, y: 390 },
      { x: 760, y: 390 },
      { x: 1060, y: 390 },
      { x: 160, y: 610 },
    ])

    // Zero anchors -> shotTop stays at origin.y (160)
    expect(layoutStoryboardNodesWith(measure, ['image', 'image'].map((kind) => card(kind)), 0, [])).toEqual([
      { x: 160, y: 160 },
      { x: 460, y: 160 },
    ])
  })

  it('layoutBatchWith handles 0, 1 (collision-avoided), and >=2 planned kinds', () => {
    expect(layoutBatchWith(measure, [], [])).toEqual([])
    const one = layoutBatchWith(measure, ['character'].map((kind) => card(kind)), [{ kind: 'character', position: { x: 160, y: 80 } }])
    // trajectoryOrigin y = max(160, 80 + 150 + 80) = 310, free at (160, 310)
    expect(one).toEqual([{ x: 160, y: 310 }])
    const two = layoutBatchWith(measure, ['character', 'video'].map((kind) => card(kind)), [])
    expect(two).toEqual([
      { x: 160, y: 160 },
      { x: 360, y: 160 },
    ])
  })
})
