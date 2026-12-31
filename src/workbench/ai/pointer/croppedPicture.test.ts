import { describe, expect, it } from 'vitest'
import { croppedPicture } from './croppedPicture'

describe('小图只露圈住的那一块', () => {
  it('横的、竖的、贴边的：那一块总在窗口正中，窗口里没有空白', () => {
    const boxes = [{ x: 0.565, y: 0.58, width: 0.145, height: 0.16 }, { x: 0, y: 0, width: 0.6, height: 0.1 }, { x: 0.9, y: 0.2, width: 0.1, height: 0.8 }]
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
