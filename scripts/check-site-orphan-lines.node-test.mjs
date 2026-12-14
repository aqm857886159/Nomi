import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { isListedOnly, probeOrphanLines, UNBALANCED_TEXT_SELECTOR } from './lib/orphanLineProbe.mjs'
import { applyAllowlist, judgeAllowlistGrowth, measureSite, validateAllowlist } from './check-site-orphan-lines.mjs'

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../marketing')
const real = (hits) => hits.filter((hit) => !isListedOnly(hit))
// 模拟「没有换行规则」的修复前状态：把整页的 text-wrap 压回普通换行。
const NO_RULE = '*, *::before, *::after { text-wrap-style: auto !important; }'

test('反例 1：今天线上的 MiniMax H3 页，把换行规则关掉就红（修复前形态）', async () => {
  const hits = real((await measureSite({ siteDir, pages: ['/models/minimax-h3.html', '/en/models/minimax-h3.html'], css: NO_RULE })).found)
  assert.ok(hits.length >= 3, `关掉 text-wrap 后应当量出短末行，实际 ${hits.length} 处`)
})

test('反例 4：「全部拦下」——根上改成 nowrap，短末行量到 0 条，但页面横向溢出照样红', async () => {
  const { found, overflows } = await measureSite({ siteDir, pages: ['/models/minimax-h3.html', '/en/models/minimax-h3.html'], css: 'body { text-wrap: nowrap; }' })
  assert.equal(real(found).length, 0, 'nowrap 时没有多行文字，短末行量具本来就量不到——所以要靠溢出这一项')
  assert.ok(overflows.length >= 2, `nowrap 后应当有页面横向溢出，实际 ${overflows.length} 处`)
})

test('正例 1：同一页带着换行规则，没有短末行（不误红）', async () => {
  const { found, overflows } = await measureSite({ siteDir, pages: ['/models/minimax-h3.html', '/en/models/minimax-h3.html'] })
  assert.deepEqual(real(found).map((hit) => `${hit.page}@${hit.width} ${hit.lastLine}`), [])
  assert.deepEqual(overflows, [], '带着换行规则的正常页面没有横向溢出')
})

const SENTENCE = '记下故事、脚本或镜头想法。选中一段可拆成镜头，或创建图片、视频节点。要拆整篇，点右上「拆成镜头」。'
async function probeSentence(textWrap, width, html = SENTENCE) {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.setContent(`<body style="margin:0;font:13px/20px 'PingFang SC','Noto Sans CJK SC',sans-serif"><p style="margin:0;width:${width}px;text-wrap:${textWrap}">${html}</p></body>`)
    return real(await page.evaluate(probeOrphanLines, UNBALANCED_TEXT_SELECTOR))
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

test('流式中的模型输出不量（名单 src/design/unbalancedText.json）：同一句普通换行、只差「流式中」属性，带了不红、没带照红', async () => {
  const streaming = await probeSentence('wrap', 300, `<span data-streaming="true" style="display:block">${SENTENCE}</span>`)
  assert.deepEqual(streaming, [])
  const done = await probeSentence('wrap', 300, `<span data-streaming="false" style="display:block">${SENTENCE}</span>`)
  assert.equal(done.length, 1)
  await assert.rejects(async () => {
    const browser = await chromium.launch()
    try { const page = await browser.newPage(); await page.evaluate(probeOrphanLines) } finally { await browser.close() }
  }, /不平衡」名单/)
})

test('白名单：没有对应违例的条目判过期', () => {
  assert.deepEqual(applyAllowlist([], { 'a|1|p.x|y': '理由理由理由理由理由理由' }).stale, ['a|1|p.x|y'])
})

const WHY = '文档表格的窄栏：列宽由旁边的长列决定，换行规则救不了'
test('反例 3：「全部写进白名单」走不通——正文段落、列表项进白名单就红', () => {
  assert.throws(() => validateAllowlist({ '/models/minimax-h3.html|390|p.|头」。': WHY }), /只收表格单元格/)
  assert.throws(() => validateAllowlist({ '/skills/a.html|1440|li.|的。': WHY }), /只收表格单元格/)
})

test('正例 3：表格单元格带理由可以进白名单', () => {
  assert.doesNotThrow(() => validateAllowlist({ '/skills/a.html|1440|td.|级）': WHY, '/docs/b.html|390|th.x|card': WHY }))
})

test('白名单只减不增：比 merge-base 多一条就红；持平、减少、首发不红；拿不到 merge-base 且非空就红', () => {
  assert.equal(judgeAllowlistGrowth(8, 7).length, 1)
  assert.deepEqual(judgeAllowlistGrowth(7, 7), [])
  assert.deepEqual(judgeAllowlistGrowth(3, 7), [])
  assert.deepEqual(judgeAllowlistGrowth(7, undefined), [])
  assert.equal(judgeAllowlistGrowth(7, null).length, 1)
  assert.deepEqual(judgeAllowlistGrowth(0, null), [])
})
