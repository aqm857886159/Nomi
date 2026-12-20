import { createRequire } from 'node:module'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import tailwindConfig from '../../tailwind.config'

// 还在变的文字不平衡（名单：src/design/unbalancedText.json）。在真浏览器里用真 CSS（tailwind.config.ts 编出的 base 层）和真组件
// （Agent 回复的 MessageResponse）量流式：368px 宽、逐字流入，流式过程中第一行的断点一次都不挪；结束后整段只重排一次，之后不再动。
// 反证（量具没瞎）：同一句不带「流式中」流入，第一行断点一定会挪——平衡按整段重排，这正是流式时要躲开的。

async function bundle(contents: string): Promise<string> {
  const require = createRequire(import.meta.url)
  const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
  const result = await build({ stdin: { contents, resolveDir: process.cwd(), loader: 'tsx' }, jsx: 'automatic', bundle: true, write: false, platform: 'browser', format: 'iife', loader: { '.css': 'empty' }, logLevel: 'error', define: { 'process.env.NODE_ENV': '"development"' } })
  return result.outputFiles[0].text
}

const HOST = `
import React from 'react'; import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom';
import { MessageResponse } from './src/workbench/ai/v4/vendor/aiElementsPrimitives';
const root = createRoot(document.getElementById('root'));
window.__render = (text, streaming) => flushSync(() => root.render(
  <div style={{ width: 368, font: '14px/21px sans-serif' }}><MessageResponse streaming={streaming}><p id="t" style={{ margin: 0 }}>{text}</p></MessageResponse></div>));
`

const SENTENCES = {
  zh: [...'我先看一下时间轴上的镜头顺序，再根据你的描述把第三个镜头换成夜景，并且把配乐的节奏放慢一些，这样整体会更安静。'],
  en: 'Let me read the timeline first, then swap the third shot for a night scene and slow the music down a little so the whole cut feels calmer and more patient.'.split(/(?<= )/),
}

type Frame = { firstBreak: number | null; wrapStyle: string }

let browser: Browser
let page: Page
beforeAll(async () => {
  const script = await bundle(HOST)
  const css = await postcss([tailwindcss({ ...tailwindConfig, content: [{ raw: '', extension: 'html' }], safelist: [] })])
    .process('@tailwind base;', { from: undefined })
  browser = await chromium.launch()
  page = await browser.newPage()
  await page.setContent('<main id="root"></main>')
  await page.addStyleTag({ content: css.css })
  await page.addScriptTag({ content: script })
}, 120_000)
afterAll(async () => { await browser?.close() })

/** 渲染一帧并量：第一行在第几个字处断开（还只有一行 = null），以及这一段实际用的平衡方式。 */
async function frame(text: string, streaming: boolean): Promise<Frame> {
  return page.evaluate(({ text, streaming }) => {
    (window as unknown as { __render: (t: string, s: boolean) => void }).__render(text, streaming)
    const el = document.getElementById('t')!
    const node = el.firstChild as Text
    const range = document.createRange()
    const topOf = (i: number) => { range.setStart(node, i); range.setEnd(node, i + 1); return range.getBoundingClientRect().top }
    const top0 = topOf(0)
    let firstBreak: number | null = null
    for (let i = 1; i < node.length; i += 1) if (topOf(i) > top0 + 2) { firstBreak = i; break }
    return { firstBreak, wrapStyle: getComputedStyle(el).textWrapStyle }
  }, { text, streaming })
}

/** 逐段流入，数第一行断点挪了几次（只算已经折行之后的帧）。 */
async function stream(units: string[], streaming: boolean): Promise<{ moves: number; frames: Frame[] }> {
  const frames: Frame[] = []
  let text = ''
  for (const unit of units) { text += unit; frames.push(await frame(text, streaming)) }
  const breaks = frames.map((f) => f.firstBreak).filter((b): b is number => b !== null)
  return { moves: breaks.filter((b, i) => i > 0 && b !== breaks[i - 1]).length, frames }
}

describe('流式中的模型输出不平衡，结束后只重排一次', () => {
  for (const [lang, units] of Object.entries(SENTENCES)) {
    it(`${lang}：流式中第一行断点一次都不挪，结束后整段平衡、只重排一次`, async () => {
      const streaming = await stream(units, true)
      expect(streaming.frames.every((f) => f.wrapStyle === 'auto')).toBe(true)
      expect(streaming.frames.filter((f) => f.firstBreak !== null).length).toBeGreaterThan(3)
      expect(streaming.moves).toBe(0)
      const full = units.join('')
      const last = streaming.frames[streaming.frames.length - 1]
      const done = await frame(full, false)
      const again = await frame(full, false)
      expect(done.wrapStyle).toBe('balance')
      expect(again.firstBreak).toBe(done.firstBreak)
      expect([last.firstBreak, done.firstBreak, again.firstBreak].filter((b, i, all) => i > 0 && b !== all[i - 1]).length).toBeLessThanOrEqual(1)
    }, 60_000)

    it(`${lang} 反证：不带「流式中」逐字流入，平衡让第一行断点来回挪`, async () => {
      const balanced = await stream(units, false)
      expect(balanced.frames.every((f) => f.wrapStyle === 'balance')).toBe(true)
      expect(balanced.moves).toBeGreaterThan(0)
    }, 60_000)
  }
})
