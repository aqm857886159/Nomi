import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright'
import { shared } from '../content.mjs'
import { withoutBreakMarks } from '../html-scan.mjs'
import { loadSiteData } from './data.mjs'
import { languageOf, promptGroups } from './prompt-entries.mjs'
import { promptPages, renderPromptGroup } from './prompts-pages.mjs'
import { renderPromptDetail } from './prompt-detail.mjs'

const data = loadSiteData()
const facts = Object.freeze({ ...shared, groupQrExpired: false })
const group = (id, locale = 'zh-CN', from = data) => promptGroups(from, locale).find((candidate) => candidate.id === id)

test('目录里每一条单条提示词都有自己的一页，类目页的卡片指过去、抄得到原文', () => {
  const entries = promptGroups(data, 'zh-CN').flatMap((candidate) => candidate.entries)
  assert.deepEqual(entries.filter((entry) => entry.source).map((entry) => entry.name).sort(), data.library.filter((item) => item.kind === 'effect').map((item) => item.name).sort())
  assert.equal(new Set(entries.map((entry) => entry.path)).size, entries.length)
  const camera = group('camera')
  const html = withoutBreakMarks(renderPromptGroup('zh-CN', facts, camera))
  for (const entry of camera.entries) assert.ok(html.includes(`href="${entry.path}"`) && html.includes(entry.summary), entry.name)
  assert.match(html, /data-copy-text="Slow drift across an empty/)
})

// 有的浏览器不让网页写剪贴板。上线前点一遍的脚本和真浏览器一样放开了，这条后路只有这里走。
test('浏览器不让写剪贴板：点卡片上的「复制」，到那一条自己的页，再点就选中整条原文', async () => {
  const camera = group('camera')
  const pages = new Map([[camera.path, renderPromptGroup('zh-CN', facts, camera)], ...camera.entries.map((entry) => [entry.path, renderPromptDetail('zh-CN', facts, camera, entry)])])
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.addInitScript(() => { navigator.clipboard.writeText = () => Promise.reject(new DOMException('不让写', 'NotAllowedError')) })
    await page.route('**/*', (route) => { const body = pages.get(new URL(route.request().url()).pathname); return body ? route.fulfill({ contentType: 'text/html; charset=utf-8', body }) : route.abort() })
    await page.goto(`https://nomi.test${camera.path}`)
    const card = page.locator('.prompt-card').first(), path = await card.locator('a').getAttribute('href'), entry = camera.entries.find((one) => one.path === path)
    await card.locator('[data-copy]').click()
    await page.waitForURL(`**${path}`)
    assert.equal((await page.locator('h1').innerText()).replace(/\s/g, ''), entry.title.replace(/\s/g, ''))
    const copy = page.locator('[data-copy-whole]:visible').first(), whole = await copy.getAttribute('data-copy-text')
    await copy.click()
    assert.equal(await page.evaluate(() => getSelection().toString().trim()), whole.trim())
  } finally { await browser.close() }
})

test('还没发布的片子不提前上：护手霜那一条等 0.26.0', () => {
  const has = (releasedVersion) => group('advertising', 'zh-CN', { ...data, releasedVersion }).entries.some((entry) => entry.name === 'hand-cream-15s')
  assert.equal(has('0.25.2'), false)
  assert.equal(has('0.26.0'), true)
})

test('公开合集里一条一页给人看，页面写明不进搜索；目录里的照常进', () => {
  const collection = promptGroups(data, 'en').find((candidate) => candidate.collection)
  assert.match(renderPromptDetail('en', facts, collection, collection.entries[0]), /<meta name="robots" content="noindex,follow" \/>/)
  assert.match(renderPromptDetail('en', facts, group('camera', 'en'), group('camera', 'en').entries[0]), /<meta name="robots" content="index,follow/)
  assert.ok(promptPages(data).some((page) => page.output.en.includes(collection.entries[0].path)))
})

test('原文是哪种语言，看字不看要换的地方', () => {
  assert.equal(languageOf('Smooth dolly tracking behind the walking {主体}, steady'), 'en')
  assert.equal(languageOf('以参考中的 {场景} 为同一空间，制作 3 格 storyboard'), 'zh-CN')
})
