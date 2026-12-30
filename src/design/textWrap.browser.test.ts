import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import tailwindConfig from '../../tailwind.config'
import { bundleProduct, openProductPage } from './productPage.testkit'

// 换行名单（src/design/unbalancedText.json）里的两种字，在真浏览器里用真 CSS（tailwind.config.ts 编出的 base 与 utilities）量，368px 宽。
// ① 助手的回答（真组件 MessageResponse）：每行写满这一栏，逐字流入时第一行断点一次都不挪，说完那一下整段也不动。
// ② 还在变的文字（流式中的思考与写作，`data-streaming="true"`）：流式中断点不挪，结束后整段只重排一次。
// 反证（量具没瞎）：同一句放进普通段落，平衡会把每行缩短、断点来回挪。

// 把编辑条的真实类名和四种故意写入的换行类一并交给 Tailwind 扫描。
const WRAP_CLASSES = 'workbench-ai-rewrite-bar text-pretty text-balance text-wrap text-nowrap whitespace-nowrap'

const HOST = `
import React from 'react'; import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom';
import { MessageResponse } from './src/workbench/ai/v4/vendor/aiElementsPrimitives';
const root = createRoot(document.getElementById('root'));
const P = ({ text }) => <p id="t" style={{ margin: 0 }}>{text}</p>;
window.__render = (text, kind) => flushSync(() => root.render(
  <div style={{ width: 368, font: '14px/21px sans-serif' }}>{kind === 'answer' ? <MessageResponse><P text={text} /></MessageResponse> : <div data-streaming={kind === 'streaming' ? 'true' : undefined} data-v4-panel={kind === 'panel' ? 'true' : undefined}><P text={text} /></div>}</div>));
`

const SENTENCES = {
  zh: [...'我先看一下时间轴上的镜头顺序，再根据你的描述把第三个镜头换成夜景，并且把配乐的节奏放慢一些，这样整体会更安静。'],
  en: 'Let me read the timeline first, then swap the third shot for a night scene and slow the music down a little so the whole cut feels calmer and more patient.'.split(/(?<= )/),
}

/** answer = 助手的回答；streaming = 流式中的思考与写作；panel = 助手面板里的段落（没成的原因、红条）；plain = 别的文字。 */
type Kind = 'answer' | 'streaming' | 'panel' | 'plain'
/** gap：除最后一行外，最短的那行离右边还差几像素（只有一行 = 0）。 */
type Frame = { firstBreak: number | null; wrapStyle: string; gap: number }

let browser: Browser
let page: Page
beforeAll(async () => {
  const script = await bundleProduct(HOST)
  const css = await postcss([tailwindcss({ ...tailwindConfig, content: [{ raw: WRAP_CLASSES, extension: 'html' }], safelist: [] })])
    .process('@tailwind base; @tailwind utilities;', { from: undefined })
  browser = await chromium.launch()
  page = await browser.newPage()
  await openProductPage(page, { styles: [css.css], scripts: [script] })
}, 120_000)
afterAll(async () => { await browser?.close() })

/** 渲染一帧并量：第一行在第几个字处断开（还只有一行 = null）、这一段实际用的平衡方式、每行空出多少。 */
async function frame(text: string, kind: Kind): Promise<Frame> {
  return page.evaluate(({ text, kind }) => {
    (window as unknown as { __render: (t: string, k: string) => void }).__render(text, kind)
    const el = document.getElementById('t')!
    const node = el.firstChild as Text
    const range = document.createRange()
    const topOf = (i: number) => { range.setStart(node, i); range.setEnd(node, i + 1); return range.getBoundingClientRect().top }
    const top0 = topOf(0)
    let firstBreak: number | null = null
    for (let i = 1; i < node.length; i += 1) if (topOf(i) > top0 + 2) { firstBreak = i; break }
    range.selectNodeContents(el)
    const lines = [...range.getClientRects()].slice(0, -1).map((line) => el.getBoundingClientRect().right - line.right)
    return { firstBreak, wrapStyle: getComputedStyle(el).textWrapStyle, gap: Math.max(0, ...lines) }
  }, { text, kind })
}

/** 逐段流入，数第一行断点挪了几次（只算已经折行之后的帧）。 */
async function stream(units: string[], kind: Kind): Promise<{ moves: number; frames: Frame[] }> {
  const frames: Frame[] = []
  let text = ''
  for (const unit of units) { text += unit; frames.push(await frame(text, kind)) }
  const breaks = frames.map((f) => f.firstBreak).filter((b): b is number => b !== null)
  return { moves: breaks.filter((b, i) => i > 0 && b !== breaks[i - 1]).length, frames }
}

/** 一行最多空出一个词：英文最长的词 6 个字母，中文一个字加标点。 */
const ONE_WORD = 60

it('换行只由根与编辑区决定，临时写上换行类也不接管', async () => {
  const result = await page.evaluate(() => {
    const probe = (className: string, parent = document.body) => {
      const el = document.createElement('p')
      el.className = className
      parent.append(el)
      const style = getComputedStyle(el)
      const wrap = [style.textWrapStyle, style.getPropertyValue('text-wrap-mode')]
      el.remove()
      return wrap
    }
    const editor = document.createElement('div')
    editor.contentEditable = 'true'
    document.body.append(editor)
    const rules = [
      probe('text-pretty'), probe('text-wrap'), probe('text-nowrap'),
      probe('text-balance', editor), probe('workbench-ai-rewrite-bar', editor),
      probe('whitespace-nowrap'),
    ]
    editor.remove()
    return rules
  })
  expect(result).toEqual([
    ['balance', 'wrap'], ['balance', 'wrap'], ['balance', 'wrap'],
    ['auto', 'wrap'], ['balance', 'wrap'], ['balance', 'nowrap'],
  ])
})

describe('助手的回答写满这一栏', () => {
  for (const [lang, units] of Object.entries(SENTENCES)) {
    it(`${lang}：每行都写到右边，流入时和说完那一下第一行都不挪`, async () => {
      const said = await stream(units, 'answer')
      expect(said.frames.every((f) => f.wrapStyle === 'auto')).toBe(true)
      expect(said.moves).toBe(0)
      expect(said.frames.at(-1)!.gap).toBeLessThan(ONE_WORD)
    }, 60_000)
  }

  it('反证：同一句放进普通段落，每行都被缩短一大截', async () => {
    const short = '先把第三个镜头换成夜景，再把配乐放慢一些，这样结尾会更安静。'
    expect((await frame(short, 'plain')).gap).toBeGreaterThan(ONE_WORD)
    expect((await frame(short, 'answer')).gap).toBeLessThan(ONE_WORD)
    expect((await frame(short, 'panel')).gap).toBeLessThan(ONE_WORD)
  })
})

describe('流式中的思考与写作不平衡，结束后只重排一次', () => {
  for (const [lang, units] of Object.entries(SENTENCES)) {
    it(`${lang}：流式中第一行断点一次都不挪，结束后整段平衡、只重排一次`, async () => {
      const streaming = await stream(units, 'streaming')
      expect(streaming.frames.every((f) => f.wrapStyle === 'auto')).toBe(true)
      expect(streaming.frames.filter((f) => f.firstBreak !== null).length).toBeGreaterThan(3)
      expect(streaming.moves).toBe(0)
      const full = units.join('')
      const last = streaming.frames[streaming.frames.length - 1]
      const done = await frame(full, 'plain')
      const again = await frame(full, 'plain')
      expect(done.wrapStyle).toBe('balance')
      expect(again.firstBreak).toBe(done.firstBreak)
      expect([last.firstBreak, done.firstBreak, again.firstBreak].filter((b, i, all) => i > 0 && b !== all[i - 1]).length).toBeLessThanOrEqual(1)
    }, 60_000)

    it(`${lang} 反证：不带「流式中」逐字流入，平衡让第一行断点来回挪`, async () => {
      const balanced = await stream(units, 'plain')
      expect(balanced.frames.every((f) => f.wrapStyle === 'balance')).toBe(true)
      expect(balanced.moves).toBeGreaterThan(0)
    }, 60_000)
  }
})
