import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { isListedOnly, probeOrphanLines, UNBALANCED_TEXT_SELECTOR } from './lib/orphanLineProbe.mjs'
import { applyAllowlist, judgeAllowlistGrowth, loadAllowlist, measureSite, orphanKey, validateAllowlist } from './check-site-orphan-lines.mjs'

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

test('反例 5：教程那张表、价格页和首页的短说明，把按词断行关掉，「创作」这类两字词就拆成两行，判红；带着就不红', async () => {
  const pages = ['/docs/start/what-is-nomi.html', '/docs/start/first-project.html', '/pricing.html', '/index.html', '/features.html']
  const broken = await measureSite({ siteDir, pages, css: 'th, td, p { word-break: normal !important; }' })
  assert.ok(broken.splits.some((hit) => hit.tag === 'td'), '关掉以后表格里应当有词被拆开')
  assert.ok(broken.splits.some((hit) => hit.tag === 'p'), '关掉以后短说明里应当有词被拆开')
  const whole = await measureSite({ siteDir, pages })
  assert.deepEqual([whole.splits, whole.cuts], [[], []])
})

test('反例 6：手机上不变小卡，教程那张四列表的右边就被切掉，判红', async () => {
  const css = '.row-cards tbody, .row-cards tr { display: table-row-group !important; } .row-cards tr { display: table-row !important; } .row-cards :is(th, td) { display: table-cell !important; min-width: 200px !important; }'
  assert.ok((await measureSite({ siteDir, pages: ['/docs/start/first-project.html'], css })).cuts.length)
})

const SENTENCE = '记下故事、脚本或镜头想法。选中一段可拆成镜头，或创建图片、视频节点。要拆整篇，点右上「拆成镜头」。'
async function probeSentence(textWrap, width, html = SENTENCE) {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    // 反例依赖每行恰好容纳 23 个汉字。部分系统的苹方在 13px 下实际字宽超过 13px。
    await page.setContent(`<body style="margin:0;font:13px/20px 'Noto Sans CJK SC','Songti SC',sans-serif"><p style="margin:0;width:${width}px;text-wrap:${textWrap}">${html}</p></body>`)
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

const WHY = '文档表格的窄栏：列宽由旁边的长列决定，换行规则救不了'
const CELL = { page: '/skills/a.html', width: 1440, tag: 'td', className: '', lastLine: '级）' }

test('白名单键：只取页面、宽度和标签.类名，空类名也保留点号', () => {
  assert.equal(orphanKey(CELL), '/skills/a.html|1440|td.')
  assert.equal(orphanKey({ ...CELL, tag: 'th', className: 'x' }), '/skills/a.html|1440|th.x')
})

test('白名单：没有对应违例的条目判过期', () => {
  assert.deepEqual(applyAllowlist([], { '/skills/a.html|1440|td.': WHY }).stale, ['/skills/a.html|1440|td.'])
})

test('白名单：表格改末行、多个单元格共用同一个键，均不误报违例或过期', () => {
  const heading = { ...CELL, tag: 'th', className: 'x', lastLine: 'card' }
  const entries = { '/skills/a.html|1440|td.': WHY, '/skills/a.html|1440|th.x': WHY }
  const edited = [{ ...CELL, lastLine: '版）' }, { ...heading, lastLine: 'edit' }]
  for (const hits of [[CELL, heading], edited, [CELL, heading, ...edited]]) {
    assert.deepEqual(applyAllowlist(hits, entries), { violations: [], stale: [] })
  }
})

test('白名单：正文、列表和不同页面、宽度、标签或类名的单元格逐条判红，同键违例也不合并', () => {
  const leaks = [
    { ...CELL, tag: 'p' },
    { ...CELL, tag: 'h2' },
    { ...CELL, tag: 'li' },
    { ...CELL, page: '/en/skills/a.html' },
    { ...CELL, width: 390 },
    { ...CELL, tag: 'th' },
    { ...CELL, className: 'x' },
    { ...CELL, className: 'x', lastLine: '字' },
  ]
  assert.deepEqual(applyAllowlist([CELL, ...leaks], { '/skills/a.html|1440|td.': WHY }), { violations: leaks, stale: [] })
})

test('反例 3：「全部写进白名单」走不通——正文段落、标题、列表项进白名单就红', () => {
  assert.throws(() => validateAllowlist({ '/models/minimax-h3.html|390|p.': WHY }), /只收表格单元格/)
  assert.throws(() => validateAllowlist({ '/models/minimax-h3.html|390|h2.': WHY }), /只收表格单元格/)
  assert.throws(() => validateAllowlist({ '/features.html|1440|h2.section-title': WHY }), /只收表格单元格/)
  assert.throws(() => validateAllowlist({ '/skills/a.html|1440|li.': WHY }), /只收表格单元格/)
})

test('白名单：拒绝带末行的旧键、缺段或格式错误的键和过短的理由', () => {
  for (const key of [
    '/skills/a.html|1440|td.|级）', '/docs/b.html|390|th.x|card', '/docs/b.html|390|th.x|',
    '|390|td.', '/a.html||td.', '/a.html|390px|td.', '/a.html|0|td.', '/a.html|390', '/a.html|390|td',
  ]) {
    assert.throws(() => validateAllowlist({ [key]: WHY }), /键格式/, key)
  }
  assert.throws(() => validateAllowlist({ '/a.html|390|td.': '太短' }), /缺理由/)
})

test('正例 3：表格单元格带理由可以进白名单', () => {
  assert.doesNotThrow(() => validateAllowlist({ '/skills/a.html|1440|td.': WHY, '/docs/b.html|390|th.x': WHY }))
})

test('官网真实白名单是空的：表格窄栏在基础样式里放宽了，不再靠豁免', () => {
  assert.deepEqual(loadAllowlist(), {})
})

test('白名单只减不增：比 merge-base 多一条就红；持平、减少、首发不红', () => {
  assert.equal(judgeAllowlistGrowth(8, 7).length, 1)
  assert.deepEqual(judgeAllowlistGrowth(7, 7), [])
  assert.deepEqual(judgeAllowlistGrowth(3, 7), [])
  assert.deepEqual(judgeAllowlistGrowth(7, undefined), [])
})
