import { describe, expect, it } from 'vitest'
import { findCoordinateOnlyClicks, findCoordinateOnlyDragStarts } from './check-canvas-gesture-determinism.mjs'

describe('canvas benchmark click hit ownership', () => {
  it.each([
    'await page.mouse.click(box.x + box.width * 0.45, box.y + 14)',
    'await page.mouse.click(pick.box.x + pick.box.width * 0.45, pick.box.y + 14)',
    'await page.mouse.click(\n rect.left + 20,\n rect.top + 10\n)',
  ])('rejects unverified coordinate arithmetic: %s', source => {
    expect(findCoordinateOnlyClicks(source)).toHaveLength(1)
  })
  it('accepts points obtained from the shared hit owner', () => {
    expect(findCoordinateOnlyClicks(`
      const hit = await findNodeHitPoint(page, { nodeSelector })
      if (!hit) throw new Error('No selectable point')
      await page.mouse.click(hit.x, hit.y)
      await page.mouse.click(blank.x, blank.y)
    `)).toEqual([])
  })
})

describe('canvas drag-start hit ownership', () => {
  it.each([
    `await getWin().mouse.move(onNode.x + onNode.width / 2, onNode.y + onNode.height / 2)\nawait getWin().mouse.down()`,
    `await getWin().mouse.move(videoStart.x + videoStart.width / 2, videoStart.y + 12)\nawait getWin().mouse.down()`,
    `const otherDragPoint = { x: otherBox.x + otherBox.width / 2, y: otherBox.y + 12 }\nawait getWin().mouse.move(otherDragPoint.x, otherDragPoint.y)\nawait getWin().mouse.down()`,
  ])('rejects unverified bounding-box drag starts: %s', source => {
    expect(findCoordinateOnlyDragStarts(source)).toHaveLength(1)
  })

  it('accepts hit-verified drag starts and post-down drag endpoint arithmetic', () => {
    expect(findCoordinateOnlyDragStarts(`
      const hit = await findNodeHitPoint(getWin(), { nodeSelector: OWN.image })
      await getWin().mouse.move(hit.x, hit.y)
      await getWin().mouse.down()
      await getWin().mouse.move(hit.x - 60, hit.y + 40, { steps: 10 })
    `)).toEqual([])
    expect(findCoordinateOnlyDragStarts(`
      const handlePoint = { x: Math.round(imageBox.x + imageBox.width + 10), y: Math.round(imageBox.y + imageBox.height / 2) }
      const handleHit = await getWin().evaluate((point) => Boolean(document.elementFromPoint(point.x, point.y)), handlePoint)
      assert(handleHit.magnetic, 'handle clickable')
      await getWin().mouse.move(handlePoint.x, handlePoint.y)
      await getWin().mouse.down()
    `)).toEqual([])
    expect(findCoordinateOnlyDragStarts(`
      const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      {
        const start = await findBlank(page)
        await page.mouse.move(start.x, start.y)
        await page.mouse.down()
      }
    `)).toEqual([])
  })
})
