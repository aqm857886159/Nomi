// 把一件东西拎进时间轴：没有内容的行平时不出现，拎着东西进来才亮出能收它的那一行。
// 所以不能先找那一行再 dragTo——要一步步拎进来，等它亮了再停上去。松不松手由调用方定。
import { expect } from './_assert.mjs'

const center = async (locator) => {
  const box = await locator.boundingBox()
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

export async function carryToLane(win, source, panel, { timeout, right = 320 }) {
  const lane = panel.locator('[data-testid="timeline-track"] [data-drop-valid="true"]')
  const from = await center(source)
  const tracks = await panel.locator('.workbench-timeline__tracks').boundingBox()
  await win.mouse.move(from.x, from.y)
  await win.mouse.down()
  await win.mouse.move(from.x + 12, from.y + 12, { steps: 3 })
  await win.mouse.move(tracks.x + right - 20, tracks.y + 60, { steps: 8 })
  await expect(lane, '拎着素材进来，能收它的那一行没有亮出来').toHaveCount(1, { timeout })
  await win.mouse.move(tracks.x + right, (await center(lane)).y, { steps: 4 })
}
