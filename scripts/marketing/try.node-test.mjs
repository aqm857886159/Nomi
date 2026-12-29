import assert from 'node:assert/strict'
import test from 'node:test'
import { demoFeatures } from '../../src/webDemo/features.mjs'
import { tour } from '../../src/webDemo/tour.ts'
import { deniedClasses, noteCount } from '../check-site-notes.mjs'
import { shared } from './content.mjs'
import { JSDOM } from 'jsdom'
import { CALCULATOR_CHECKED } from './prices.mjs'
import { descriptionInRange } from './seo-limits.mjs'
import { escapeText } from './shell.mjs'
import { TRY_FRAME_SRC, renderTryPage } from './try-page.mjs'

const runtimeFacts = Object.freeze({ ...shared, version: '0.25.0' })
const LOCALES = ['zh-CN', 'en']

test('try page quotes the calculator snapshot date in both locales', () => {
  for (const locale of LOCALES) {
    const html = renderTryPage(locale, runtimeFacts)
    const label = locale === 'en' ? 'Checked' : '核对日期'
    assert.ok(html.includes(label + ' ' + CALCULATOR_CHECKED), locale)
  }
})

test('try page renders all 6 tour steps and all 26 approved feature rows in both languages', () => {
  for (const locale of LOCALES) {
    const html = renderTryPage(locale, runtimeFacts)
    for (const step of tour) {
      assert.ok(html.includes(`data-try-step="${step.id}"`), `${locale} missing step ${step.id}`)
      assert.ok(html.includes(escapeText(step[locale])), `${locale} missing label ${step[locale]}`)
    }
    const groups = demoFeatures(locale)
    const rows = groups.flatMap((group) => group.items)
    assert.equal(rows.length, 26)
    for (const group of groups) {
      assert.ok(html.includes(`data-try-group="${group.id}"`), `${locale} missing group ${group.id}`)
      assert.ok(html.includes(escapeText(group.title)), `${locale} missing group title ${group.title}`)
    }
    for (const row of rows) {
      assert.ok(html.includes(escapeText(row.label)), `${locale} missing feature row ${row.id}`)
    }
  }
})

for (const locale of LOCALES) {
  test(locale + ' · unrecorded tour labels describe the panel and sample shots without promising playback', () => {
    const page = JSDOM.fragment(renderTryPage(locale, runtimeFacts))
    const agent = page.querySelector('[data-try-step="agent"]').textContent
    const shots = page.querySelector('[data-try-step="storyboard"]').textContent
    const card = page.querySelector('[data-try-group="replay"]').textContent
    assert.doesNotMatch([agent, shots, card].join(' '), /回放|录好|\b(replay|playback|recorded)\b/i)
    assert.match(agent, locale === 'en' ? /Agent panel/i : /Agent 面板/)
    assert.match(shots, locale === 'en' ? /sample shots/i : /示例分镜/)
    assert.match(card, locale === 'en' ? /not in this demo/i : /试玩未包含/)
  })
}

test('try page avoids dead static iframe links, small-print notes, and denied classes', () => {
  for (const locale of LOCALES) {
    const html = renderTryPage(locale, runtimeFacts)
    assert.equal(noteCount(html), 0, `${locale} new /try page must have zero <p class="note">`)
    assert.deepEqual(deniedClasses(html), [], `${locale} has denied small-print classes`)
    assert.ok(!/<iframe\b/i.test(html), `${locale} should not emit static <iframe> before probing /try-frame/`)
    assert.ok(html.includes(`data-try-frame-src="${TRY_FRAME_SRC}"`), `${locale} exposes frame probe src`)
    assert.ok(!/href="\/try-frame\//.test(html), `${locale} has no hardcoded href to /try-frame/`)
    assert.ok(html.includes('id="try-blocked-dialog"'), `${locale} includes blocked-action dialog`)
    assert.ok(html.includes('sandbox="allow-scripts allow-same-origin"') || html.includes("setAttribute('sandbox', 'allow-scripts allow-same-origin')"), `${locale} sandboxes the iframe`)
    assert.ok(html.includes('event.origin !== window.location.origin') && html.includes('event.source !== iframe.contentWindow'), `${locale} verifies postMessage origin and source`)
    assert.ok(html.includes('--ground: #0b0b0c') && !html.includes('function libraryCss()'), `${locale} renders real CSS tokens instead of function source`)
  }
})

test('english try page keeps visible main copy free of Han characters and fits SEO description limits', () => {
  const en = renderTryPage('en', runtimeFacts)
  const main = /<main id="main">([\s\S]*?)<\/main>/.exec(en)?.[1] ?? ''
  assert.doesNotMatch(main, /\p{Script=Han}/u)
  const dialog = /<dialog id="try-blocked-dialog"[\s\S]*?<\/dialog>/.exec(en)?.[0] ?? ''
  assert.doesNotMatch(dialog, /\p{Script=Han}/u)
  for (const locale of LOCALES) {
    const html = renderTryPage(locale, runtimeFacts)
    const desc = /<meta name="description" content="([^"]+)"/.exec(html)?.[1] ?? ''
    assert.ok(descriptionInRange(desc), `${locale} description out of 50-160 range: ${desc.length}`)
  }
})
