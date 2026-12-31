import assert from 'node:assert/strict'
import fs from 'node:fs'
import { makeTempDir } from './_test-temp.mjs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { DOCS_CSS, PAIR_MIDLINE_TOLERANCE_PX, isGeneratedPage, measureLayout, pairProblems, rawStyleProblems } from './check-site-layout.mjs'
import { rawPageStyles, rawStyleValues } from './lib/siteStyleRules.mjs'
import { renderTurns } from './marketing/shell.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const siteDir = path.resolve(here, '../marketing')
const OLD_DIR = path.join(here, 'fixtures/site-foundation')
const OLD_PAGE = '/old-skill-page.html'
/** 点过头的那一种页（技能页）加各类页一张：技能列表、提示词、模型、对比、价格、常见问题、更新、看片、首页。 */
const FOUNDATION_PAGES = ['/skills/director-consistency.html', '/en/skills/director-consistency.html', '/skills.html', '/prompts/camera.html', '/models/seedance-2-5.html', '/models/compare.html', '/pricing.html', '/faq.html', '/changelog.html', '/watch/ai-unboxing.html', '/index.html']
const read = (page) => fs.readFileSync(path.join(siteDir, page), 'utf8')
const foundationOf = async (page, css) => (await measureLayout({ siteDir, pages: [page], css })).foundation
const measurePairs = async (options) => (await measureLayout(options)).rows
const PAGES = ['/index.html', '/en/index.html', '/ja/index.html', '/features.html', '/ja/features.html', '/ja/quickstart.html', '/quickstart.html']

function fixtureSite(html) {
  const dir = makeTempDir('site-layout-')
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><meta charset="utf-8"><body style="margin:0">${html}`)
  return dir
}
const LONG = '这是一段足够长的说明文字，用来撑出左栏的高度。'.repeat(12)

test('底子·正例：各类页一张，样式里没有直接写的数，字号、边线、同行标题都守住', async () => {
  assert.deepEqual(rawStyleProblems(FOUNDATION_PAGES, read, fs.readFileSync(path.join(here, '..', DOCS_CSS), 'utf8')), [])
  assert.deepEqual((await measureLayout({ siteDir, pages: FOUNDATION_PAGES })).foundation, [])
})

test('底子·反例：换底子之前线上的技能页，两把尺子都要红（字号 13 种、左右边线各 3 条）', async () => {
  const kinds = new Set(rawPageStyles(fs.readFileSync(path.join(OLD_DIR, OLD_PAGE), 'utf8')).map((item) => item.kind))
  for (const kind of ['没用底子', '颜色', '圆角', '字号', '行高', '间距', '宽度']) assert.ok(kinds.has(kind), `应当扫出「${kind}」，实际：${[...kinds].join('、')}`)
  const { foundation } = await measureLayout({ siteDir: OLD_DIR, pages: [OLD_PAGE] })
  for (const word of ['字号 13 种', '左边线 3 条', '右边线 3 条']) assert.ok(foundation.some((line) => line.includes(word)), `应当报「${word}」，实际：${foundation.join(' | ')}`)
})

test('底子·种坏样子 1：在好页面的样式里直接写字号、颜色、圆角、宽度的数，各红一条；写名字、一像素的线不红', () => {
  const bad = rawPageStyles(read('/skills.html').replace('</style>', '.x { font-size: 15px; color: #fff; border-radius: 10px; max-width: 640px; }</style>'))
  assert.deepEqual(bad.map((item) => item.kind), ['字号', '颜色', '圆角', '宽度'])
  assert.deepEqual(rawPageStyles(read('/skills.html').replace('<main', '<main style="padding:12px"')).map((item) => item.kind), ['间距'])
  assert.deepEqual(rawStyleValues('.x { font: var(--type-body); border: 1px solid var(--border-subtle); padding: 0 var(--space-3); border-radius: 50%; }'), [])
})

test('底子·种坏样子 2：同一行里有一张卡的标题被顶低，红；一节自己缩进去，多出一条左边线，红', async () => {
  const titles = await foundationOf('/skills.html', '.card-grid > :nth-child(3n+2) :is(h2, h3) { padding-top: 0; margin-top: 24px; }')
  assert.ok(titles.some((line) => line.includes('同一行的标题高低差')), titles.join(' | '))
  const shifted = await foundationOf('/faq.html', 'main > .block:nth-of-type(3) > .wrap { padding-left: 90px; }')
  assert.ok(shifted.some((line) => line.includes('主内容左边线')), shifted.join(' | '))
})

test('底子·种坏样子 3：页面自己多用一档字号、手机上目录还吸在屏幕上，都红', async () => {
  const sizes = await foundationOf('/skills/director-consistency.html', '.prose p { font-size: 18px; } .prose li { font-size: 15px; }')
  assert.ok(sizes.some((line) => line.includes('字号 7 种')), sizes.join(' | '))
  const stuck = await foundationOf('/skills/director-consistency.html', '.toc { position: sticky !important; top: 0; }')
  assert.ok(stuck.some((line) => line.includes('@390px')), stuck.join(' | '))
})

test('底子·种坏样子 4：竖图不设上限（换底子那天的样子），手机上开头一张图超过半屏，红；设了上限不红', async () => {
  const page = '/prompts/bathroom-mirror-skincare-truth.html'
  assert.deepEqual(await foundationOf(page, ''), [])
  const tall = await foundationOf(page, '.prompt-cover .film-frame { width: 100% !important; } .prompt-cover .film-frame > img { max-height: none !important; width: 100% !important; }')
  assert.ok(tall.some((line) => line.includes('超过半屏')), tall.join(' | '))
})

test('底子·种坏样子 5：手机上一问一答从一截中间折，红；只在两截之间断、一截自己就超过一行，不红', async () => {
  const pages = ['/index.html', '/en/index.html', '/ja/index.html', '/features.html', '/ja/features.html']
  const turns = async (options) => (await measureLayout(options)).foundation.filter((line) => line.includes('折成'))
  assert.deepEqual(await turns({ siteDir, pages }), [])
  // 去掉「放得下就不拆」那一条，就是 12-31 首页手机版的样子。真页面只认报不报，不写死是哪一句：文案会改。
  const before = await turns({ siteDir, pages, css: '.turn { display: inline !important; }' })
  for (const page of pages) assert.ok(before.some((line) => line.startsWith(page)), `${page} 应当报，实际：${before.join(' | ')}`)
  // 那天的原句单独留在这里，不靠首页：好写法不红；换成坏写法，从「存一次」那一截中间折断，就报这一句。
  const line = `<main style="width:240px;font-size:16px">${renderTurns('每次都要重写？存一次，下回打 / 就调出来。')}</main>`
  const drawn = (display) => turns({ siteDir: fixtureSite(`<style>.turn { display: ${display}; }</style>${line}`), pages: ['/index.html'] })
  assert.deepEqual(await drawn('inline-block'), [])
  const split = await drawn('inline')
  assert.equal(split.length, 1)
  assert.match(split[0], /「存一次，下回打 \/ 就调出来。」一行放得下却折成 2 行/)
  // 不用现成零件、直接写一段字，照样量得出来；一截本来就比一行长的，照常折。
  const plain = (text) => turns({ siteDir: fixtureSite(`<main><p style="width:200px;font-size:16px">${text}</p></main>`), pages: ['/index.html'] })
  assert.equal((await plain('每次都要重写？存一次，下回就调出来。')).length, 1)
  assert.deepEqual(await plain('每次都要重写？<br>存一次，下回打一个斜杠它就自己出来了，不用再从头写。'), [])
})

test('底子·种坏样子 6：整宽画面上面的字靠左（12-31 用户指出的首屏），红；居中却没落在页面正中，也红', async () => {
  for (const page of ['/index.html', '/watch/camera-angle.html']) {
    assert.deepEqual(await foundationOf(page, ''), [])
    const left = await foundationOf(page, '.centered > .wrap > *, .centered .words > * { text-align: left !important; }')
    assert.ok(left.some((line) => line.includes('下面是整宽的画面，字要居中')), left.join(' | '))
  }
  const off = await foundationOf('/index.html', '.home-hero .lede { margin-inline: 0 !important; }')
  assert.ok(off.some((line) => line.includes('居中却落在')), off.join(' | '))
})

test('底子·种坏样子 7：大标题带句号，中英日都红；问号、缩写、版本号不红，技能原文照抄的不红', async () => {
  const stops = async (options) => (await measureLayout(options)).foundation.filter((line) => line.includes('带句号'))
  const plain = (html) => stops({ siteDir: fixtureSite(`<main>${html}</main>`), pages: ['/index.html'] })
  for (const bad of ['<h2>先看片子。</h2>', '<h2>まずは映像で。</h2>', '<h1>What changed in every release.</h1>', '<h2>免费。就在你电脑里</h2>', '<h2><span>Free.</span><span>On your own computer</span></h2>']) assert.equal((await plain(bad)).length, 1, bad)
  assert.deepEqual(await plain('<h1>What does it cost?</h1><h2>免费，就在你电脑里</h2><h2>Made in the U.S.</h2><h2>v0.25.2</h2><h2>1. Shot design</h2><h3>正文小标题。</h3>'), [])
  assert.deepEqual(await stops({ siteDir, pages: ['/skills/manju-laoli-suite/files/engines/sd-asset-engine/prop-template.html'] }), [])
})

test('底子·种坏样子 8：手机上叠成一列，同一页里有的段居中、有的段靠左（12-31 首页手机版），红；整页都靠左的不红', async () => {
  const mixed = async (page, css) => (await foundationOf(page, css)).filter((line) => line.includes('靠左，同一页'))
  for (const page of ['/index.html', '/en/index.html', '/ja/index.html', '/features.html', '/quickstart.html']) assert.deepEqual(await mixed(page, ''), [])
  // 去掉断点里跟着居中的那两行，就是改之前的样子：配画面的几段都靠左。
  // 该红的是哪几段，从页面里数：左字右图的每一段。首页加一段、减一段，这里跟着变。
  const beside = read('/index.html').split('<section').filter((part) => /class="wrap (?:pair|reading)"/.test(part) && part.includes('class="words"') && part.includes('<figure'))
    .map((part) => /<h2[^>]*>(.*?)<\/h2>/s.exec(part)[1].replace(/<[^>]+>/g, '').trim().slice(0, 20))
  assert.ok(beside.length > 1)
  const red = await mixed('/index.html', '.reading > .words, .pair > .words { --words: start !important; }')
  assert.deepEqual(red.map((line) => /「(.*?)」/.exec(line)[1]).sort(), beside.sort())
})

// 2027-01-01 线上的功能页：小标题里有几个字没切进去，浏览器换成电脑自带的，一行里粗细不一。
test('标题的字·种坏样子：标题要的那份字里没有它的字，红；中英日功能页照现在这样，不红', async () => {
  const letters = async (css) => (await measureLayout({ siteDir, pages: [], titlePages: ['/features.html', '/en/features.html', '/ja/features.html'], css })).letters
  assert.deepEqual(await letters(''), [])
  // 小标题的字在 700 那份里，改去要 600 那份，就是漏切的样子。
  const red = await letters('h3.t-title { font-weight: 600 !important; } @font-face { font-family: "后备"; src: local("这台电脑没装的字"); }')
  for (const page of ['/features.html', '/ja/features.html']) assert.equal(red.filter((line) => line.startsWith(`${page}：`)).length, 4, red.join(' | '))
})

test('字·种坏样子 9：页面自己写字距、粗细、行距、字体，或者写一个没有的名字、把标题那款字拿去别处，各红一条；用名字、照抄上一层的不红', () => {
  const bad = rawPageStyles(read('/skills.html').replace('</style>', '.a { letter-spacing: -0.02em; } .b { font-weight: 500; } .c { line-height: 1.3; } .d { font-family: Georgia, serif; } .e { font: var(--type-loud); } .f { font: var(--type-title); }</style>'))
  assert.deepEqual(bad.map((item) => item.kind), ['字距', '粗细', '行高', '字体', '字没用名字', '标题那款字用错地方'])
  assert.deepEqual(rawStyleValues('.x { font: var(--type-caption-strong); } .y { font: inherit; }'), [])
})

test('字·种坏样子 10：标题换成正文那款字，红；正文换成标题那款字，红', async () => {
  const plain = await foundationOf('/pricing.html', '.block h2 { font: var(--type-lead); }')
  assert.ok(plain.some((line) => line.includes('是标题，却没用标题那款字')), plain.join(' | '))
  const loud = await foundationOf('/pricing.html', 'main td { font-family: var(--font-title); }')
  assert.ok(loud.some((line) => line.includes('用了标题那款字，它不是标题')), loud.join(' | '))
})

test('正例：首页、功能页、快速上手中英在 1440 和 1024 宽下，每个两栏内容块中线都对齐', async () => {
  const rows = await measurePairs({ siteDir, pages: PAGES })
  assert.ok(rows.length >= 30, `应量到不少两栏，实际 ${rows.length}`)
  assert.deepEqual(pairProblems(rows), [])
})

test('反例 1（老首页价格区的形态）：左栏文字比右栏表格长一大截、顶对齐，中线差远超 8px，门岗红', async () => {
  const dir = fixtureSite(`<div class="pair" style="display:grid;grid-template-columns:1fr 1fr;gap:64px;align-items:start">
    <div><h2>价格</h2><p>${LONG}</p></div>
    <div><table><tr><td>模型</td><td>价格</td></tr><tr><td>一</td><td>二</td></tr></table></div></div>`)
  const rows = await measurePairs({ siteDir: dir, pages: ['/index.html'] })
  const problems = pairProblems(rows)
  assert.ok(rows.length === 2 && problems.some((line) => line.includes('中线差')), `应当报中线差，实际：${problems.join(' | ')}`)
})

test('反例 2：对同一个两栏，格子等高但内容没居中（旧门岗量格子会绿），新门岗红', async () => {
  const dir = fixtureSite(`<div class="pair" style="display:grid;grid-template-columns:1fr 1fr;gap:64px;align-items:stretch">
    <div><p>${LONG}</p></div><div><img width="400" height="120" alt="x" style="display:block"></div></div>`)
  const rows = await measurePairs({ siteDir: dir, pages: ['/index.html'] })
  assert.ok(pairProblems(rows).some((line) => line.includes('中线差')))
})

test('反例 3：不看类名，自己写的两栏外壳（没有 .pair / .cols）也认得出来并报红', async () => {
  const dir = fixtureSite(`<div class="my-row" style="display:flex;gap:40px"><div style="flex:1"><p>${LONG}</p></div><div style="flex:1"><img width="400" height="120" alt="x" style="display:block"></div></div>`)
  const rows = await measurePairs({ siteDir: dir, pages: ['/index.html'] })
  assert.ok(pairProblems(rows).some((line) => line.includes('自己写了两栏外壳')))
})

test('反例 4：把现有首页的两栏上沿错开，门岗红在中线', async () => {
  const rows = await measurePairs({ siteDir, pages: ['/index.html'], css: '.pair > :first-child { margin-top: 80px; }' })
  assert.ok(pairProblems(rows).some((line) => line.includes('中线差')))
})

test('容差：恰好等于容差不红，超出一点就红；.cols 量上沿', () => {
  const row = { page: '/x', width: 1440, selector: 'div.pair', id: 'a', shell: 'pair', topDelta: 0, midlineDelta: PAIR_MIDLINE_TOLERANCE_PX }
  assert.deepEqual(pairProblems([row]), [])
  assert.equal(pairProblems([{ ...row, midlineDelta: PAIR_MIDLINE_TOLERANCE_PX + 0.5 }]).length, 1)
  assert.equal(pairProblems([{ ...row, shell: 'cols', midlineDelta: 300, topDelta: 10 }]).length, 1)
  assert.deepEqual(pairProblems([{ ...row, shell: 'cols', midlineDelta: 300, topDelta: 0 }]), [])
})

test('文档站页面不归这条门岗', () => {
  assert.equal(isGeneratedPage('/docs/start/what-is-nomi.html'), false)
  assert.equal(isGeneratedPage('/en/docs.html'), false)
  assert.equal(isGeneratedPage('/ja/docs.html'), false)
  assert.equal(isGeneratedPage('/ja/features.html'), true)
  assert.equal(isGeneratedPage('/features.html'), true)
})
