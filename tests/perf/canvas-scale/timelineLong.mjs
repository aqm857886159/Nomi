// 长片时间轴：48 镜、三分钟、整条配乐（夹具 tests/ux/_longTimeline.mjs）。拖播放头和缩放各一条。
import fs from 'node:fs'
import path from 'node:path'
import { LONG_MEDIA_SETTLE, LONG_SHOT_COUNT, longTimeline } from '../../ux/_longTimeline.mjs'

export const TIMELINE_LONG_SCENARIOS = Object.freeze(['timeline-long-scrub', 'timeline-long-zoom'])
const PREVIEW = '.workbench-preview'

/** 起 App 之前把夹具项目换成长片。 */
export function seedLongTimeline(fixture) {
  const { nodes, ...content } = longTimeline({ projectId: fixture.record.id, projectRoot: fixture.projectRoot })
  fixture.record.payload = {
    ...fixture.record.payload, ...content,
    generationCanvas: { ...fixture.record.payload.generationCanvas, nodes, edges: [], groups: [], selectedNodeIds: [] },
  }
  for (const name of ['project.json', 'project.backup.json']) {
    const file = path.join(fixture.projectRoot, '.nomi', name)
    if (fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(fixture.record, null, 1))
  }
}

/** 看全片，等每一段都画出来、波形解完（解码不算在手势里）。 */
async function settle(page) {
  await page.locator(PREVIEW).getByRole('button', { name: /重置缩放|看全片|Reset zoom|Fit timeline/ }).first().click()
  await page.mouse.move(5, 5)
  let previous = ''
  for (let stable = 0, attempt = 0; attempt < LONG_MEDIA_SETTLE.attempts && stable < 8; attempt += 1) {
    await page.waitForTimeout(LONG_MEDIA_SETTLE.intervalMs)
    const now = await page.evaluate((root) => {
      const panel = document.querySelector(root)
      return [panel.querySelectorAll('[data-testid="timeline-clip"]').length, panel.querySelectorAll('[data-wave="drawn"]').length, panel.querySelector('.workbench-timeline__tracks').scrollWidth].join(':')
    }, PREVIEW)
    stable = now === previous ? stable + 1 : 0
    previous = now
  }
  const clips = Number(previous.split(':')[0])
  if (clips < LONG_SHOT_COUNT) throw new Error(`时间轴上只有 ${clips} 段，夹具没打开成长片`)
}

const firstClipWidth = (page) => page.evaluate((root) => document.querySelector(`${root} [data-testid="timeline-clip"][data-clip-id="shot-01"]`).getBoundingClientRect().width, PREVIEW)

export async function timelineLong(page, scenario, ctx) {
  await settle(page)
  return scenario === 'timeline-long-zoom' ? zoom(page, ctx) : scrub(page, ctx)
}

async function scrub(page, ctx) {
  const box = await page.evaluate((root) => {
    const rect = (name) => document.querySelector(`${root} .workbench-timeline__${name}`).getBoundingClientRect()
    const left = Math.max(rect('ruler-content').left, rect('ruler-spacer').right)
    const shot = (id) => document.querySelector(`${root} [data-testid="timeline-clip"][data-clip-id="${id}"]`).getBoundingClientRect().left
    return { left, right: Math.min(rect('ruler-content').right, rect('tracks').right), y: rect('ruler-content').top + rect('ruler-content').height / 2, twentyShots: shot('shot-21') - shot('shot-01') }
  }, PREVIEW)
  const playhead = () => page.evaluate((root) => document.querySelector(`${root} .workbench-timeline__playhead`).getBoundingClientRect().left, PREVIEW)
  const left = box.left + 24
  // 拖过的是前 20 镜，不是固定多少像素：看全片的比例一变，同样的像素会多跨几镜、多换几次画面，前后就没法比。
  const span = box.twentyShots
  if (left + span > box.right - 24) throw new Error(`前 20 镜宽 ${Math.round(span)}px，一屏里拖不完`)
  await page.mouse.move(left, box.y)
  await page.mouse.down()
  await page.waitForTimeout(150)
  const start = await playhead()
  let travel = 0
  await ctx.startWindow(page)
  for (let step = 1; step <= 120; step += 1) {
    await page.mouse.move(left + (span * (1 - Math.cos((step / 120) * Math.PI * 2))) / 2, box.y)
    if (step === 60) travel = Math.abs((await playhead()) - start)
    await page.waitForTimeout(14)
  }
  const raw = await ctx.stopWindow(page)
  await page.mouse.up()
  if (travel < 100) throw new Error(`播放头只走了 ${Math.round(travel)}px，拖的不是标尺`)
  return { raw, playheadTravelPx: Math.round(travel), path: 'long timeline ruler scrub' }
}

async function zoom(page, ctx) {
  const box = await page.locator(`${PREVIEW} .workbench-timeline__tracks`).boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.keyboard.down('Control')
  const before = await firstClipWidth(page)
  let widest = 0
  await ctx.startWindow(page)
  for (let step = 1; step <= 120; step += 1) {
    await page.mouse.wheel(0, step <= 60 ? -40 : 40)
    if (step === 60) widest = await firstClipWidth(page)
    await page.waitForTimeout(14)
  }
  const raw = await ctx.stopWindow(page)
  await page.keyboard.up('Control')
  if (widest < before * 1.5) throw new Error(`滚轮放大后第一段从 ${Math.round(before)} 只到 ${Math.round(widest)}，没有真的缩放`)
  return { raw, clipWidthFromTo: [Math.round(before), Math.round(widest)], path: 'long timeline wheel zoom in and out' }
}
