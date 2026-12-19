import assert from 'node:assert/strict'
import test from 'node:test'
import { findLanguageRedirects } from './check-site-no-lang-redirect.mjs'
import { readRelative, repoRoot } from './marketing/html-scan.mjs'

const page = (script) => new Map([['marketing/index.html', `<html><head><script>${script}</script></head><body></body></html>`]])

test('反例：旧写法（按 navigator.languages 决定 location.replace）红', () => {
  const old = `(() => { const l = navigator.languages || [navigator.language]; if (String(l[0]).startsWith('en')) location.replace('/en/' + location.search) })()`
  assert.equal(findLanguageRedirects(page(old)).length, 1)
})

test('反例：语言值经几个变量转手、跳转在多行 if 块里，也红', () => {
  const chained = `
    const langs = navigator.languages || [navigator.language || '']
    const locale = langs
      .map((value) => String(value).toLowerCase())
      .find(Boolean)
    const wantsEnglish = locale === 'en'
    if (wantsEnglish) {
      location.replace('/en/')
    }`
  assert.equal(findLanguageRedirects(page(chained)).length, 1)
})

test('正例：同一个脚本里有读语言的提示条逻辑，又有和语言无关的下载跳转，绿', () => {
  const mixed = `
    const first = String(navigator.languages[0]).toLowerCase()
    if (first.startsWith('en')) bar.hidden = false
    link.addEventListener('click', async () => {
      const request = await resolveDownload()
      if (request.url) location.href = request.url
    })`
  assert.deepEqual(findLanguageRedirects(page(mixed)), [])
})

test('反例：换成 location.assign、location.href = 也红', () => {
  assert.equal(findLanguageRedirects(page(`if (navigator.language.startsWith('en')) location.assign('/en/')`)).length, 1)
  assert.equal(findLanguageRedirects(page(`if (navigator.language.startsWith('en')) { window.location.href = '/en/' }`)).length, 1)
  assert.equal(findLanguageRedirects(page(`if (navigator.language.startsWith('en')) window.location = '/en/'`)).length, 1)
})

test('正例：只读语言来显示提示条、没有任何跳转，绿', () => {
  const hint = `const first = String(navigator.languages[0]).toLowerCase(); if (first.startsWith('en')) bar.hidden = false; bar.addEventListener('click', () => { link.href = '/en/' })`
  assert.deepEqual(findLanguageRedirects(page(hint)), [])
  assert.deepEqual(findLanguageRedirects(page(`if (location.href === '/') {}`)), [])
})

test('正例：已构建的两个首页（带语言建议条）绿，且建议条是显式提示、没有跳转', () => {
  const pages = new Map(['marketing/index.html', 'marketing/en/index.html'].map((file) => [file, readRelative(repoRoot, file)]))
  assert.equal(pages.size, 2)
  assert.deepEqual(findLanguageRedirects(pages), [])
  for (const [, html] of pages) {
    assert.match(html, /data-locale-hint[^>]*\bhidden\b/)
    assert.match(html, /data-locale-hint-close/)
    assert.match(html, /navigator\.languages/)
  }
})
