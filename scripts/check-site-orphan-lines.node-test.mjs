import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { probeOrphanLines } from './lib/orphanLineProbe.mjs'
import { midWordHits } from './lib/phraseBreakJudge.mjs'
import { phraseBoundaries } from '../electron/shared/phraseBoundaries.mjs'
import { phraseBreakHtml } from './marketing/phrase-breaks.mjs'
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

const SENTENCE = '记下故事、脚本或镜头想法。选中一段可拆成镜头，或创建图片、视频节点。要拆整篇，点右上「拆成镜头」。'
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

// 词中间断行（第 2 轮）：修复前 balance 在中文每个字之间都能断，把「中断」「导演台」拆到两行。
async function probeBreaks(html, width, fixed) {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    const body = fixed ? phraseBreakHtml(html) : html
    const style = `margin:0;width:${width}px;text-wrap:balance;${fixed ? 'word-break:keep-all;overflow-wrap:break-word' : ''}`
    await page.setContent(`<body style="margin:0;font:13px/20px 'PingFang SC','Noto Sans CJK SC',sans-serif"><div style="${style}">${body}</div></body>`)
    return midWordHits(await page.evaluate(probeOrphanLines, 'breaks'))
  } finally {
    await browser.close()
  }
}
const UPDATE = '<p>还有任务在跑，现在重启会中断它们。退出 Nomi 时会自动装好。</p>'
const LINKED = '<p>把全景 / 泼溅节点连到导演台节点，它们会出现在这里</p>'
const HOME = '<p>填上地址和 Key 就能接。</p>'

test('词边界：「中断」「节点」「导演台」「火山方舟」不是断点（BudouX 与 ICU 词典取交集）', () => {
  const cuts = (text) => [...phraseBoundaries(text)].map((k) => `${text.slice(0, k)}|${text.slice(k)}`)
  assert.ok(!cuts('现在重启会中断它们').some((cut) => /中\|断/.test(cut)))
  assert.ok(!cuts('连到导演台节点').some((cut) => /导演\|台|节\|点|导\|演/.test(cut)))
  assert.ok(!cuts('火山方舟可接').some((cut) => /火山\|方舟|火\|山/.test(cut)))
})

test('反例 3：更新提醒那句、导演台那句，不处理时 balance 把词拆开 → 红', async () => {
  // 字体因机器而异（本机 PingFang、CI 的 Linux 是 Noto 或回退字体）：同一宽度在不同字体里断点不同，
  // 所以不钉一个像素宽，而是扫一段宽度，只要求「不处理」在其中某些宽度上量得出断词（词中间断行本来就是常态）。
  const widths = [100, 120, 140, 160, 180, 200, 220, 240]
  const hitsAnywhere = async (html) => {
    for (const width of widths) if ((await probeBreaks(html, width, false)).length >= 1) return true
    return false
  }
  assert.ok(await hitsAnywhere(UPDATE), '更新提醒句修复前应当量出断词')
  assert.ok(await hitsAnywhere(LINKED), '导演台句修复前应当量出断词')
})

test('正例 3：同两句经生成阶段处理（<wbr> + keep-all），不断词；首页「填上地址和 Key 就能接」始终绿', async () => {
  for (const width of [160, 200, 220, 260, 300]) {
    assert.deepEqual(await probeBreaks(UPDATE, width, true), [], `更新提醒句 ${width}px`)
    assert.deepEqual(await probeBreaks(LINKED, width, true), [], `导演台句 ${width}px`)
    assert.deepEqual(await probeBreaks(HOME, width, true), [], `首页句 ${width}px`)
  }
})

test('「·」元数据行：只能在分隔符处断行，项内不拆（模型卡「可接 Kie.ai」「火山方舟」「Volcano Engine Ark」）', async () => {
  const row = '<p>5–15 秒 · 4K · 有声音 · 可接 Kie.ai · 火山方舟 · Volcano Engine Ark</p>'
  for (const width of [120, 160, 200]) {
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage()
      await page.setContent(`<body style="margin:0;font:13px/20px 'PingFang SC',sans-serif"><div style="width:${width}px;text-wrap:balance;word-break:keep-all;overflow-wrap:break-word">${phraseBreakHtml(row)}</div></body>`)
      const lines = await page.evaluate(() => {
        const node = document.querySelector('p').firstChild
        const out = []
        let last = null
        let cur = ''
        const range = document.createRange()
        for (let i = 0; i < node.length; i += 1) {
          range.setStart(node, i); range.setEnd(node, i + 1)
          const top = Math.round(range.getBoundingClientRect().top)
          if (last !== null && top !== last) { out.push(cur); cur = '' }
          last = top; cur += node.data[i]
        }
        return [...out, cur]
      })
      for (const item of ['可接\u00a0Kie.ai', '火山方舟', 'Volcano\u00a0Engine\u00a0Ark']) assert.ok(lines.some((line) => line.includes(item)), `${width}px：「${item}」被拆开：${JSON.stringify(lines)}`)
    } finally {
      await browser.close()
    }
  }
})

test('App 门岗的豁免清单：只认 streaming / lab-note，别的类名和没写的一律照判', () => {
  // 「中断」被拆成「中｜断」：词中间的断点（k=2 落在「…中|断…」）
  const text = '更新在安装前中断了一次'
  const k = text.indexOf('断')
  const block = (exempt) => ({ width: 700, tag: 'p', className: '', lines: 2, text, breaks: [k], exempt })
  assert.equal(midWordHits([block(null)]).length, 1, '没写豁免：红')
  assert.equal(midWordHits([block('streaming')]).length, 0, 'streaming：豁免')
  assert.equal(midWordHits([block('lab-note')]).length, 0, 'lab-note：豁免')
  assert.equal(midWordHits([block('editable')]).length, 1, '清单外的类名（含已删掉的 editable）：仍然红')
  assert.equal(midWordHits([block('whatever')]).length, 1, '随手编的类名：仍然红')
})
