import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright'
import { shared } from '../content.mjs'
import { withoutBreakMarks } from '../html-scan.mjs'
import { loadSiteData } from './data.mjs'
import { languageOf, promptGroups } from './prompt-entries.mjs'
import { promptPages, renderPromptGroup, renderPromptIndex } from './prompts-pages.mjs'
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

test('开源合集卡写清能做什么并列出三条标题，不搬图，仓库名缩进署名行', () => {
  for (const locale of ['zh-CN', 'en']) {
    const groups = promptGroups(data, locale)
    const html = withoutBreakMarks(renderPromptIndex(locale, facts, data, groups))
    const section = html.slice(html.indexOf('id="collections"'), html.indexOf('id="recall-preset"'))
    assert.doesNotMatch(section, /<img\b/, `${locale}: collection cards must not copy sample images`)
    for (const shipped of groups.filter((candidate) => candidate.collection)) {
      const repo = shipped.collection.sourceUrl.replace('https://github.com/', '')
      assert.ok(section.includes(`href="${locale === 'en' ? `/en${shipped.path}` : shipped.path}"`), `${locale}: ${shipped.id} card links to collection page`)
      for (const sample of shipped.entries.slice(0, 3)) {
        assert.ok(section.includes(`<li>${sample.title}</li>`), `${locale}: ${shipped.id} card lists sample title ${sample.title}`)
      }
      assert.doesNotMatch(section, new RegExp(`<p class="card-text">${repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</p>`), `${locale}: ${shipped.id} card-text must describe what it does, not only the repo slug`)
    }
  }
})

test('三个提示词合集页开头写明样图在原仓库并直接给原仓链接，不搬图', () => {
  for (const [locale, phrase] of [['zh-CN', '样图在原仓库'], ['en', 'Sample images are in the original repository']]) {
    const shipped = promptGroups(data, locale).filter((candidate) => candidate.collection)
    assert.equal(shipped.length, 3, `${locale}: expected 3 shipped collection pages`)
    for (const collectionGroup of shipped) {
      const html = withoutBreakMarks(renderPromptGroup(locale, facts, collectionGroup))
      const hero = html.match(/<section class="page-hero">([\s\S]*?)<\/section>/)?.[1] ?? ''
      assert.ok(hero.includes(phrase), `${locale}: ${collectionGroup.id} hero must state "${phrase}"`)
      assert.ok(hero.includes(`href="${collectionGroup.collection.sourceUrl}"`), `${locale}: ${collectionGroup.id} hero must link to ${collectionGroup.collection.sourceUrl}`)
      assert.doesNotMatch(html.slice(html.indexOf('id="prompts"')), /<img\b/, `${locale}: ${collectionGroup.id} must not copy sample images`)
    }
  }
})
