import { describe, expect, it } from 'vitest'
import { faceViewBox } from './faceView'

/** 把 inset(上 右 下 左) 换回图上的方块，好和脸的位置比。 */
function square(view: string | undefined, width: number, height: number) {
  const [top, right, bottom, left] = view!.match(/[\d.]+(?=%)/g)!.map(Number)
  return { x: left / 100 * width, y: top / 100 * height, width: (100 - left - right) / 100 * width, height: (100 - top - bottom) / 100 * height }
}
const box = (x: number, y: number, size: number) => ({ x, y, width: size, height: size })

// 数字是 2026-12-27 系统在真定妆图（420×752，上面全身三视图、下面一排大头照）上找到的脸。
describe('小方格取脸', () => {
  it('定妆图：取那排大头照的第一张，不取全身照上的小脸，也不带进旁边那张', () => {
    const faces = [box(35, 677, 44), box(137, 676, 44), box(238, 676, 44), box(339, 676, 44), box(289, 429, 40), box(123, 39, 40)]
    const got = square(faceViewBox(faces, 420, 752), 420, 752)
    expect(got.width).toBeCloseTo(got.height, 0)
    expect(got.x).toBeLessThan(35); expect(got.x + got.width).toBeGreaterThan(79); expect(got.x + got.width).toBeLessThan(137)
    expect(got.y).toBeLessThan(677); expect(got.y + got.height).toBeGreaterThan(721)
  })
  it('只有全身照：放大到那张脸', () => {
    const got = square(faceViewBox([box(123, 39, 40)], 420, 752), 420, 752)
    expect(got.width).toBeCloseTo(68, 0)
  })
  it('脸贴着边或占满整张：方块不出图', () => {
    for (const face of [box(0, 0, 80), box(340, 672, 80), box(10, 10, 400)]) {
      const got = square(faceViewBox([face], 420, 752), 420, 752)
      expect(got.x).toBeGreaterThanOrEqual(0); expect(got.y).toBeGreaterThanOrEqual(0)
      expect(got.x + got.width).toBeLessThanOrEqual(420.1); expect(got.y + got.height).toBeLessThanOrEqual(752.1)
      expect(got.width).toBeCloseTo(got.height, 0)
    }
  })
  it('没有脸、只有远处路过的人：照旧取整张图的上部', () => {
    expect(faceViewBox([], 420, 752)).toBeUndefined()
    expect(faceViewBox([box(200, 300, 20)], 420, 752)).toBeUndefined()
  })
})
