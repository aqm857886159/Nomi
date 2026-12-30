import { describe, expect, it } from 'vitest'
import { nextNumber, parseThingUrl, sameThing, thingUrl, withoutThingUrls, withoutThingUrlsIn, type Thing } from './thingLink'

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

describe('画不出标签的地方只留名字', () => {
  it('卡、片段、第几秒都只剩名字；别的链接、代码里的方括号不动', () => {
    expect(withoutThingUrls('把 [镜 03](nomi:canvas/gen-3?v=a&box=0.1,0.2,0.3,0.4) 接到 [镜 05](nomi:clip/c5) 前面，见 [0:09](nomi:time/9)'))
      .toBe('把 镜 03 接到 镜 05 前面，见 0:09')
    const others = '看 [说明](https://nomi.video/docs) 和 list[0](x)、[镜 03]'
    expect(withoutThingUrls(others)).toBe(others)
    expect(withoutThingUrls('[a\\[1\\]](nomi:canvas/g)')).toBe('a[1]')
  })

  it('整份参数里每一句都过一遍；没有链接就是原来那一份', () => {
    const plain = { shots: [{ title: '开场', durationSec: 5 }], note: null }
    expect(withoutThingUrlsIn(plain)).toBe(plain)
    expect(withoutThingUrlsIn({ shots: [{ title: '接 [镜 03](nomi:canvas/g)', durationSec: 5 }], note: null }))
      .toEqual({ shots: [{ title: '接 镜 03', durationSec: 5 }], note: null })
  })
})
