import fc from 'fast-check'
import { expect, it } from 'vitest'
import { resolveExactGroupPlacement, type Size, NODE_RENDER_SAFETY } from './canvasNodeLayout'

it('matches exhaustive integer placement for random rigid clusters, zooms and obstacles', () => {
  const size = fc.record({ width: fc.integer({ min: 1, max: 6 }), height: fc.integer({ min: 1, max: 6 }) })
  const coord = fc.tuple(fc.integer({ min: -12, max: 24 }), fc.constantFrom(1, 2, 3)).map(([n, d]) => n / d)
  const box = fc.record({ kind: fc.constant('card'), position: fc.record({ x: coord, y: coord }), size })
  const footprint = (_kind: string, s: Size = { width: 1, height: 1 }) => ({ width: s.width + 1, height: s.height + 1 })
  const measure = (c: { kind: string; size?: Size }) => {
    const spaced = footprint(c.kind, c.size)
    return { width: spaced.width - NODE_RENDER_SAFETY, height: spaced.height - NODE_RENDER_SAFETY }
  }
  fc.assert(fc.property(fc.array(box, { minLength: 1, maxLength: 3 }), fc.array(box, { maxLength: 7 }),
    fc.constantFrom(0.5, 0.75, 1, 1.5, 2), fc.integer({ min: 8, max: 20 }), fc.integer({ min: 8, max: 20 }),
    (boxes, existing, zoom, width, height) => {
      const area = { x: -2.5, y: 1.25, width: width / zoom, height: height / zoom }
      const x = Math.min(...boxes.map((b) => b.position.x))
      const y = Math.min(...boxes.map((b) => b.position.y))
      const w = Math.max(...boxes.map((b) => b.position.x + b.size.width)) - x
      const h = Math.max(...boxes.map((b) => b.position.y + b.size.height)) - y
      const overhang = boxes.length === 1 ? 2 / zoom : 0
      const pad = 2 / zoom
      const collision = (dx: number, dy: number) => boxes.some((b) => existing.some((e) =>
        b.position.x + dx < e.position.x + (e.size.width + 1) && b.position.x + dx + (b.size.width + 1) > e.position.x &&
        b.position.y + dy < e.position.y + (e.size.height + 1) && b.position.y + dy + (b.size.height + 1) > e.position.y))
      const result = resolveExactGroupPlacement(measure, boxes, existing, {
        area, visualBounds: { x, y, width: w, height: h }, overhang, pad,
      })
      expect(collision(result.x, result.y)).toBe(false)
      const padX = Math.max(0, Math.min(pad, (area.width - w - 2 * overhang) / 2))
      const padY = Math.max(0, Math.min(pad, (area.height - h) / 2))
      // Search every translation in the viewport, using direct AABB tests independent of the solver.
      const score = (dx: number, dy: number) => {
        const left = x + dx - area.x, right = area.width - w - left
        const top = y + dy - area.y, bottom = area.height - h - top
        if (Math.min(left, right, top, bottom) < 0) return Infinity
        if (Math.min(left, right) >= overhang + padX && Math.min(top, bottom) >= padY) return 0
        if (Math.min(left, right) >= overhang) return 1
        const middle = area.x - x + (area.width - w) / 2
        if (w + 2 * overhang > area.width && Math.abs(dx - middle) === Math.abs(Math.round(middle) - middle)) return 2
        return 3
      }
      let tier = Infinity, distance = Infinity
      for (let dx = Math.floor(area.x - x) - 1; dx <= Math.ceil(area.x + area.width - x) + 1; dx++) {
        for (let dy = Math.floor(area.y - y) - 1; dy <= Math.ceil(area.y + area.height - y) + 1; dy++) {
          if (collision(dx, dy)) continue
          const t = score(dx, dy)
          if (!Number.isFinite(t)) continue
          if (t < tier) { tier = t; distance = Infinity }
          if (t === tier) distance = Math.min(distance, dx * dx + dy * dy)
        }
      }
      if (Number.isFinite(tier)) {
        expect(score(result.x, result.y)).toBe(tier)
        expect(result.x ** 2 + result.y ** 2).toBe(distance)
      }
    }), { seed: 25608, numRuns: 2000 })
})

// 这几条按「带间距占多大」写期望；间距现在由排版自己加，量尺先扣掉。
const bare = (s: Size) => ({ width: s.width - NODE_RENDER_SAFETY, height: s.height - NODE_RENDER_SAFETY })

it('rejects a contact that still overlaps after applying a fractional card position', () => {
  const size = { width: 2, height: 2 }
  const box = { kind: 'card', size, position: { x: -40 / 3, y: 0 } }
  const obstacle = { ...box, position: { x: -22 / 3, y: 0 } }
  const area = { x: -5.5, y: 0, width: 5, height: 2 }
  // At dx=8, the translated left edge is strictly left of the obstacle's right edge in JS.
  expect(box.position.x + 8).toBeLessThan(obstacle.position.x + size.width)
  expect(resolveExactGroupPlacement(() => bare(size), [box], [obstacle], {
    area, visualBounds: { ...box.position, ...size }, overhang: 0, pad: 0,
  })).toEqual({ x: 9, y: 0 })
})

it('balances clipping of an oversized composer and retains the full card if its centre is blocked', () => {
  const size = { width: 20, height: 20 }
  const box = { kind: 'card', size, position: { x: 0, y: 0 } }
  const view = { area: { x: 0, y: 0, width: 80, height: 20 }, visualBounds: { ...box.position, ...size }, overhang: 40, pad: 16 }
  expect(resolveExactGroupPlacement(() => bare(size), [box], [], view)).toEqual({ x: 30, y: 0 })
  expect(resolveExactGroupPlacement(() => bare(size), [box], [{ ...box, position: { x: 30, y: 0 } }], view)).toEqual({ x: 0, y: 0 })
})

it('ignores obstacles from another category and falls below a completely occupied viewport', () => {
  const size = { width: 20, height: 20 }
  const box = { kind: 'card', categoryId: 'shots', size, position: { x: 0, y: 0 } }
  const area = { x: 0, y: 0, width: 40, height: 40 }
  const view = { area, visualBounds: { ...box.position, ...size }, overhang: 0, pad: 0 }
  const obstacle = { ...box, size: area }
  const measure = (c: { size?: typeof size }) => ({ width: (c.size ?? size).width - NODE_RENDER_SAFETY, height: (c.size ?? size).height - NODE_RENDER_SAFETY })
  expect(resolveExactGroupPlacement(measure, [box], [{ ...obstacle, categoryId: 'assets' }], view)).toEqual({ x: 0, y: 0 })
  expect(resolveExactGroupPlacement(measure, [box], [obstacle], view).y).toBeGreaterThanOrEqual(area.height)
})
