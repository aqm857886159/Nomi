// 「等画面静止再截图」对着真的 Playwright 对象跑（2026-12-23）。
//
// 毛病的形状：screenshotSettled 靠「有没有 waitForFunction」分整页和局部；Playwright 1.66 给局部也加了同名函数，
// 第一个参数却换成了元素，于是拍局部永远等不到静止，一夜红了 22 条走查。假对象照着旧样子写，复现不了，所以这里用真 Chromium。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { chromium } from 'playwright'
import { screenshotSettled } from './_assert.mjs'

let browser
let page
beforeAll(async () => { browser = await chromium.launch({ headless: true }) }, 120_000)
afterAll(async () => { await browser?.close() })
// 每条用一张新页：setContent 不换 window，上一条「一直在动」的循环会接着推这一条的方块。
beforeEach(async () => { page = await browser.newPage() })
afterEach(async () => { await page.close() })

const BOX = '<div id="box" style="position:absolute;left:10px;top:10px;width:80px;height:40px;background:#888"></div>'
/** 每帧挪一下，永远不停。 */
const MOVING = `${BOX}<script>let n = 0; const step = () => { document.getElementById('box').style.left = (n++ % 200) + 'px'; requestAnimationFrame(step) }; step()</script>`
const targets = { 整页: () => page, 局部: () => page.locator('#box') }

describe.each(Object.keys(targets))('screenshotSettled 拍%s', (name) => {
  test('画面静止：拍得到', async () => {
    await page.setContent(BOX)
    expect((await screenshotSettled(targets[name]())).length).toBeGreaterThan(0)
  })

  test('画面一直在动：报没安定，不拍', async () => {
    await page.setContent(MOVING)
    await expect(screenshotSettled(targets[name](), { quiescenceTimeout: 600 })).rejects.toThrow('仍未视觉安定')
  })
})

test('不是超时的错误原样抛出，不说成「还在动」', async () => {
  await page.close()
  const error = await screenshotSettled(page).catch((caught) => caught)
  expect(error.message).toContain('has been closed')
  expect(error.message).not.toContain('仍未视觉安定')
})
