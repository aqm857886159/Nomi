import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { probeOrphanLines } from './lib/orphanLineProbe.mjs'
import { applyAllowlist, isListedOnly, measureSite } from './check-site-orphan-lines.mjs'

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../marketing')
const real = (hits) => hits.filter((hit) => !isListedOnly(hit))
// 模拟「没有换行规则」的修复前状态：把整页的 text-wrap 压回普通换行。
const NO_RULE = '*, *::before, *::after { text-wrap-style: auto !important; }'

test('反例 1：今天线上的 MiniMax H3 页，把换行规则关掉就红（修复前形态）', async () => {
  const hits = real(await measureSite({ siteDir, pages: ['/models/minimax-h3.html', '/en/models/minimax-h3.html'], css: NO_RULE }))
  assert.ok(hits.length >= 3, `关掉 text-wrap 后应当量出短末行，实际 ${hits.length} 处`)
})

test('正例 1：同一页带着换行规则，没有短末行（不误红）', async () => {
  const hits = real(await measureSite({ siteDir, pages: ['/models/minimax-h3.html', '/en/models/minimax-h3.html'] }))
  assert.deepEqual(hits.map((hit) => `${hit.page}@${hit.width} ${hit.lastLine}`), [])
})

const SENTENCE = '先写下故事、脚本或镜头想法。选中一段可拆成镜头，或创建图片、视频节点。要拆整篇，点右上「拆成镜头」。'
async function probeSentence(textWrap, width, html = SENTENCE) {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.setContent(`<body style="margin:0;font:13px/20px 'PingFang SC','Noto Sans CJK SC',sans-serif"><p style="margin:0;width:${width}px;text-wrap:${textWrap}">${html}</p></body>`)
    return real(await page.evaluate(probeOrphanLines))
  } finally {
    await browser.close()
  }
}

test('反例 2：创作页空白提示那句，300px 宽、普通换行，末行只剩「头」。」', async () => {
  const hits = await probeSentence('wrap', 300)
  assert.equal(hits.length, 1)
  assert.match(hits[0].lastLine, /^头/)
})

test('正例 2：同一句话、同一宽度，balance 之后不红；一段本来就排得好的文字也不红', async () => {
  assert.deepEqual(await probeSentence('balance', 300), [])
  assert.deepEqual(await probeSentence('wrap', 300, '这是一段排得很好的文字，末行有足够多的字，不会只剩一两个字落在最后一行，所以量具不会判红它。'), [])
})

test('白名单：没有对应违例的条目判过期', () => {
  assert.deepEqual(applyAllowlist([], { 'a|1|p.x|y': '理由理由理由理由理由理由' }).stale, ['a|1|p.x|y'])
})
