import { describe, expect, it } from 'vitest'
import { croppedPicture, nextNumber, parseThingUrl, sameThing, thingUrl, type Thing } from './thingLink'

const cup = { x: 0.565, y: 0.58, width: 0.145, height: 0.16 }
const area = (box = cup, take = 'v1'): Thing => ({ kind: 'area', nodeId: 'n3', take, box })

describe('一样东西一条链接', () => {
  it('写出去再读回来还是同一样，号也在', () => {
    const things: Thing[] = [{ kind: 'node', nodeId: '镜/3 (a)' }, { kind: 'node', nodeId: 'n3', take: 'v1' }, area(), { kind: 'clip', clipId: 'c-5' }, { kind: 'time', seconds: 9.5 }]
    for (const thing of things) {
      expect(parseThingUrl(thingUrl({ thing, n: 2 }))).toEqual({ thing, n: 2 })
      expect(parseThingUrl(thingUrl({ thing }))).toEqual({ thing })
    }
    expect(thingUrl({ thing: area(), n: 1 })).toBe('nomi:canvas/n3?v=v1&box=0.565,0.58,0.145,0.16&n=1')
  })

  it('别的网址、写坏的框一律不认', () => {
    for (const url of ['https://a.com/x', 'nomi:canvas/', 'nomi:audio/a', 'nomi:time/abc', 'nomi:canvas/n3?v=v1&box=0.5,0.5,0.9,0.1', 'nomi:canvas/n3?v=v1&box=0,0,0,0', 'nomi:canvas/n3?box=0,0,1,1', 'nomi:clip/%E0%A4%A']) {
      expect(parseThingUrl(url), url).toBeNull()
    }
  })
})

describe('同一处', () => {
  it('手画两次差一点点还是同一处；同图另一处、另一版的同一处不是', () => {
    expect(sameThing(area(), area({ x: 0.57, y: 0.575, width: 0.145, height: 0.16 }))).toBe(true)
    expect(sameThing(area(), area({ x: 0.74, y: 0.37, width: 0.16, height: 0.3 }))).toBe(false)
    expect(sameThing(area(), area(cup, 'v2'))).toBe(false)
    expect(sameThing(area(), { kind: 'node', nodeId: 'n3' })).toBe(false)
    expect(sameThing({ kind: 'node', nodeId: 'n3', take: 'v1' }, { kind: 'node', nodeId: 'n3' })).toBe(false)
  })

  it('删掉 ① 以后再指的是 ③，不占回 ①，② 也不改号', () => {
    expect(nextNumber([])).toBe(1)
    expect(nextNumber([{ thing: area(), n: 2 }])).toBe(3)
  })
})

describe('小图只露圈住的那一块', () => {
  it('横的、竖的、贴边的：那一块总在窗口正中，窗口里没有空白', () => {
    const boxes = [cup, { x: 0, y: 0, width: 0.6, height: 0.1 }, { x: 0.9, y: 0.2, width: 0.1, height: 0.8 }]
    for (const box of boxes) for (const aspect of [16 / 9, 9 / 16, 1]) {
      const { width, height, image } = croppedPicture(box, aspect, 20, { min: 14, max: 34 })
      expect(width).toBeGreaterThanOrEqual(14)
      expect(width).toBeLessThanOrEqual(34)
      expect(image.left + (box.x + box.width / 2) * image.width).toBeCloseTo(width / 2)
      expect(image.top + (box.y + box.height / 2) * image.height).toBeCloseTo(height / 2)
      expect(image.width / image.height).toBeCloseTo(aspect)
      expect(box.width * image.width).toBeGreaterThanOrEqual(width - 0.001)
      expect(box.height * image.height).toBeGreaterThanOrEqual(height - 0.001)
    }
  })
})
