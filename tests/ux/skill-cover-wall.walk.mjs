import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp } from './_launchApp.mjs'
import { buildWorld } from './_world.mjs'
import { expect } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { libraryContentTruth } from './_libraryTruth.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
const out = walkEvidenceDir()
// 一个项目都没有时不露三个标签：先放一个项目。
const run = await launchNomiApp({ name: 'skill-cover-wall', settleMs: 0, world: await buildWorld({ projects: [{ name: '走查' }] }),
  initialLocalStorage: { 'nomi-color-scheme': 'light', 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen' },
})
const page = run.win
page.setDefaultTimeout(stationTimeout({ operations: 2 }))
const media = []
// 期望数量不抄常数：内容入仓 / 清理后自动跟着 skills/ 走（技能 = 创作者可见技能，效果 = 同批技能包的效果投影）。
const truth = await libraryContentTruth()
// 2026-10-24 改版：技能库只列技能、效果住在提示词库（Q1）；库是虚拟列表（屏外的卡不挂载），首页每组只露一行。
// 所以在项目库页签里按左侧分类逐组点开（一组全部摊开），一边滚一边把每张卡的封面都看一遍：图片解码出来、视频出了首帧。
async function wallOf(tab, kind, cardSelector, categoryPrefix) {
  await page.locator(`[data-library-tab-button="${tab}"]`).click()
  const host = page.locator('[data-library-host="page"]')
  const categories = host.locator(`[data-library-category^="${categoryPrefix}"]`)
  await expect(categories.first()).toBeVisible()
  const ids = await categories.evaluateAll(buttons => buttons.map(button => ({ id: button.getAttribute('data-library-category'), count: Number(button.lastElementChild.textContent) })))
  const seen = new Map()
  for (const { id, count } of ids) {
    await host.locator(`[data-library-category="${id}"]`).click()
    const scroller = host.locator('[data-library-scroll]')
    await scroller.evaluate(element => { element.scrollTop = 0 })
    const inGroup = new Set()
    let stuckAtBottom = 0
    for (let step = 0; step < 260 && inGroup.size < count; step += 1) {
      const cards = host.locator(cardSelector)
      await expect(cards.first()).toBeVisible()
      const attr = cardSelector.match(/\[(data-[a-z-]+)\]/)[1]
      const view = await scroller.boundingBox()
      // eslint-disable-next-line playwright-wait/no-restricted-syntax -- 虚拟列表只挂看得见的几张，没有确切个数；上面等到首张可见，外层按 count 滚到收齐
      for (const card of await cards.all()) {
        const cardId = await card.getAttribute(attr)
        if (inGroup.has(cardId)) continue
        const box = await card.boundingBox()
        // 只检查已滚进滚动视口的卡：overscan 在视口下方数行里的 loading="lazy" 图片还没进入浏览器懒加载范围。
        if (!box || !view || box.y + box.height <= view.y || box.y >= view.y + view.height) continue
        await expect.poll(() => card.evaluate(element => {
          const image = element.querySelector('img[data-skill-media="image"]')
          if (image) return image.complete && image.naturalWidth > 0
          const video = element.querySelector('[data-skill-media="video"] video')
          return Boolean(video && video.readyState >= 2)
        }), { message: `${kind} 封面没出来：${cardId}` }).toBe(true)
        inGroup.add(cardId)
        seen.set(cardId, { id: cardId, group: id, loaded: true })
      }
      if (inGroup.size >= count) break
      const moved = await scroller.evaluate(element => {
        const before = element.scrollTop
        element.scrollTop = Math.min(element.scrollHeight, before + Math.max(160, Math.floor(element.clientHeight * 0.5)))
        return element.scrollTop !== before
      })
      if (moved) { stuckAtBottom = 0; continue }
      stuckAtBottom += 1
      if (stuckAtBottom >= 3) break
      await scroller.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    }
    expect(inGroup.size, `${kind} 分组 ${id} 的卡没看全`).toBe(count)
    await page.screenshot({ path: path.join(out, `wall-${kind}-${String(seen.size).padStart(2, '0')}.png`) })
  }
  return [...seen.values()]
}
try {
  await (await run.app.browserWindow(page)).evaluate(w => w.setBounds({ x: 0, y: 0, width: 1680, height: 980 }))
  const skills = await wallOf('skills', 'skill', '[data-skill-card]', 'builtin:')
  const effects = await wallOf('prompts', 'effect', '[data-prompt-card]', 'builtin:category:')
  media.push(...skills.map(item => ({ ...item, kind: 'skill' })), ...effects.map(item => ({ ...item, kind: 'effect' })))
  expect(skills.length, `技能库里的技能和内容真源对不上（真源 ${truth.skills}）`).toBe(truth.skills)
  expect(effects.length, `提示词库里的效果和内容真源对不上（真源 ${truth.effects}）`).toBe(truth.effects)
  fs.writeFileSync(path.join(out, 'cover-wall.json'), JSON.stringify({ passed: true, paidCalls: 0, media }, null, 2) + '\n')
} catch (error) {
  await page.screenshot({ path: path.join(out, 'wall-FAIL.png') })
  fs.writeFileSync(path.join(out, 'wall-dom.html'), await page.content())
  throw error
} finally { await run.close() }
