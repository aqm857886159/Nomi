import assert from 'node:assert/strict'
import fs from 'node:fs'
import { makeTempDir } from './_test-temp.mjs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PAIR_MIDLINE_TOLERANCE_PX, isGeneratedPage, measurePairs, pairProblems } from './check-site-layout.mjs'

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../marketing')
const PAGES = ['/index.html', '/en/index.html', '/ja/index.html', '/features.html', '/ja/features.html', '/ja/quickstart.html', '/quickstart.html']

function fixtureSite(html) {
  const dir = makeTempDir('site-layout-')
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><meta charset="utf-8"><body style="margin:0">${html}`)
  return dir
}
const LONG = '这是一段足够长的说明文字，用来撑出左栏的高度。'.repeat(12)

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
