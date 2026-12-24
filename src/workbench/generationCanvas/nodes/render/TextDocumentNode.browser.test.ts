import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bundleProduct, openProductPage } from '../../../../design/productPage.testkit'
import { assertTailwindApplied, freshTailwindCss } from '../../../../../tests/ux/_freshTailwindCss.mjs'

/**
 * 画布文字节点：盘上有的字，节点里就看得见；接着写，一个字不少（2026-12-24，正式版 v0.25.1 上坐实）。
 * 续写结果带待办、高亮、表格时，节点的编辑器少认这三种，整篇换成空白，一打字就把创作者的原文从盘上盖掉。
 * 真画布 store + 真节点 + 真续写流程 + 真键盘；唯一的假东西是模型的回复。
 */
const HARNESS = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { ReactFlowProvider } from '@xyflow/react'
import i18n from './src/i18n'
import { NomiPreviewHost } from './src/design/previewHost'
import TextDocumentNode from './src/workbench/generationCanvas/nodes/render/TextDocumentNode'
import { NodeFailureReport } from './src/workbench/generationCanvas/nodes/NodeErrorReport'
import WorkbenchEditor from './src/workbench/creation/WorkbenchEditor'
import { useWorkbenchStore } from './src/workbench/workbenchStore'
import { useGenerationCanvasStore } from './src/workbench/generationCanvas/store/generationCanvasStore'
import { generateText } from './src/workbench/generationCanvas/runner/textActions'
import { runGenerationNode } from './src/workbench/generationCanvas/runner/generationRunController'
import { requestTaskCancel } from './src/workbench/generationCanvas/runner/localTaskControl'
import { withConnectedTextPrompts } from './src/workbench/generationCanvas/runner/connectedTextPrompt'
import { createProjectSessionTestHarness } from './src/workbench/project/projectSessionTestHarness'
import { markdownToTiptapContent } from './electron/shared/document/markdownToTiptap'

window.pageErrors = []
window.addEventListener('error', (event) => window.pageErrors.push(String(event.message)))
window.addEventListener('unhandledrejection', (event) => window.pageErrors.push(String(event.reason)))

/** 撤销历史按钟点分步：钟停着，隔多久由这里拨，不看机器快慢。 */
let now = Date.now()
Date.now = () => now
window.pass = (ms) => { now += ms }

const canvas = useGenerationCanvasStore.getState
const find = (id) => canvas().nodes.find((node) => node.id === id)
const project = createProjectSessionTestHarness()
let show
function Shown() {
  const [{ shown, box }, setShown] = React.useState({ shown: null })
  show = (shown, box) => setShown({ shown, box })
  const node = useGenerationCanvasStore((state) => state.nodes.find((item) => item.id === shown))
  if (shown === 'writing') return <div style={{ width: 700, height: 500 }}><WorkbenchEditor /></div>
  return node ? (
    <div data-node style={{ position: 'relative', width: 340, height: 320, ...box }}>
      <NodeFailureReport node={node} onFeedback={() => {}} summaryVisible={false} />
      <TextDocumentNode node={node} />
    </div>
  ) : null
}
window.markdown = (text) => ({ type: 'doc', content: markdownToTiptapContent(text) })
window.add = (contentJson) => {
  const node = canvas().addNode({ kind: 'text', title: '', prompt: '' })
  canvas().writeNodeBody(node.id, contentJson)
  canvas().updateNode(node.id, { meta: { modelVendor: 'v', modelKey: 'm' } })
  return node.id
}
window.show = (id, box) => show(id, box)
window.language = (language) => i18n.changeLanguage(language)
window.openWriting = (contentJson) => {
  const store = useWorkbenchStore.getState()
  store.setWorkbenchDocument({ ...store.workbenchDocument, contentJson })
  show('writing')
}
/** 换到另一篇稿子，不给号就新开一篇；返回原来那篇的号。 */
window.switchDocument = (id) => {
  const store = useWorkbenchStore.getState(), from = store.activeDocumentId
  if (id) store.setActiveDocumentId(id)
  else store.addWorkbenchDocument()
  return from
}
window.draft = () => { const { workbenchDocuments, activeDocumentId } = useWorkbenchStore.getState(); return workbenchDocuments.find((item) => item.id === activeDocumentId).contentJson }
window.body = (id) => find(id).contentJson
/** 编辑器以外的一方（Agent、画布撤销）换掉正文。 */
window.writeFromOutside = (id, contentJson) => canvas().writeNodeBody(id, contentJson)
/** 起一次运行，走产品自己的流程，停在模型还没出字；之后由用例说模型什么时候写、什么时候停。 */
let turn
window.begin = async (id, mode = 'append') => {
  const target = await project.open('project-test')
  canvas().updateNode(id, { meta: { ...find(id).meta, textGenMode: mode } }, { history: false })
  let text = ''
  await new Promise((started) => {
    const ended = runGenerationNode(id, { target, executor: (node, context) => generateText(node, { ...context,
      runTextStream: (_vendor, _request, _project, { onDelta, signal }) => new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true })
        turn = {
          say: (delta) => { text += delta; onDelta(delta) },
          finish: () => resolve({ id: 'task', kind: 'chat', status: 'succeeded', assets: [], raw: { choices: [{ message: { content: text } }] } }),
          breakOff: () => reject(new Error('fetch failed')),
          stop: () => requestTaskCancel(find(id), () => {}),
          ended: () => ended,
        }
        started()
      }),
    }) }).then(() => undefined, () => undefined)
  })
}
/** 模型又写了几个字 / 写完 / 停下 / 断线；画面跟上了才返回。 */
window.say = async (delta) => { turn.say(delta); await new Promise((done) => setTimeout(done, 20)) }
window.end = async (how) => { turn[how](); await turn.ended(); await new Promise((done) => setTimeout(done, 20)) }
/** 从头到尾一次：模型每隔 gap 毫秒回一段。 */
window.continueWriting = async (id, parts, gap, mode) => {
  await window.begin(id, mode)
  for (const part of parts) { await window.say(part); window.pass(gap) }
  await window.end('finish')
}
/** 连在这个节点后面的那一个，真正发给模型的提示词。 */
window.downstreamPrompt = (id) => {
  const source = find(id)
  const node = { id: 'down', kind: 'image', title: '', position: { x: 0, y: 0 }, prompt: '' }
  const edges = [{ id: 'edge', source: id, target: 'down', mode: 'reference', order: 0 }]
  return withConnectedTextPrompts(node, { nodes: [source, node], edges }).prompt
}
window.editor = () => document.querySelector('.ProseMirror').editor
/** 全选复制时，编辑器放进剪贴板的那段纯文字（不碰系统剪贴板）。 */
window.copiedText = () => { const { view } = window.editor(); return view.serializeForClipboard(view.state.doc.slice(0, view.state.doc.content.size)).text }
window.say18n = (key) => i18n.t('generationCommon.' + key)
createRoot(document.getElementById('root')).render(
  <NomiPreviewHost locale="zh-CN"><ReactFlowProvider><Shown /></ReactFlowProvider></NomiPreviewHost>,
)
`

type Doc = { type: 'doc'; content: unknown[] }
const FIRST = '林夏把旧船票攥在手里。'
const SECOND = '远处汽笛响了两声。'
const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const ORIGINAL: Doc = { type: 'doc', content: [paragraph(FIRST), paragraph(SECOND)] }
/** 写作页那边能存下来、但编辑器认不得的一种：待办里第一件东西是代码。 */
const UNREAD_DRAFT: Doc = { type: 'doc', content: [paragraph(FIRST), { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'codeBlock', content: [{ type: 'text', text: SECOND }] }] }] }] }
const FUTURE: Doc = { type: 'doc', content: [paragraph(FIRST), { type: 'shotCard', attrs: { tone: 'night' }, content: [paragraph(SECOND)] }] }
/** 模型写回来的三种内容，各切成几段；words 是写完后画面上必须都在的字。 */
const REPLIES = {
  待办: { parts: ['她数了三遍。\n\n', '- [ ] 拍雨夜\n', '- [x] 拍天台'], words: ['她数了三遍。', '拍雨夜', '拍天台'] },
  高亮: { parts: ['她把', '==半张旧船票==', '塞回口袋。'], words: ['她把半张旧船票塞回口袋。'] },
  表格: { parts: ['她数了三遍。\n\n', '| 镜号 | 景别 |\n| --- | --- |\n', '| 1 | 远景 |'], words: ['她数了三遍。', '镜号', '景别', '1', '远景'] },
} as const

/** v0.25.1 真窗口留下的节点：续写成功、画面空白、字还在盘上（来历见 tests/fixtures/old-user-data/README.md）。 */
const oldNodeBody = (name: string): Doc => {
  const file = join(process.cwd(), 'tests/fixtures/old-user-data/projects/v0.25.1-text-node', name, '.nomi/project.json')
  return JSON.parse(readFileSync(file, 'utf8')).payload.generationCanvas.nodes[0].contentJson
}

const EDITOR = '[data-node] .ProseMirror'
const UNREAD = '[data-node] [data-text-body-unread]'
const UNDO = 'ControlOrMeta+z'
const REDO = 'ControlOrMeta+Shift+z'

let browser: Browser
let script: string
let page: Page

const run = <Result>(name: string, ...args: unknown[]): Promise<Result> =>
  page.evaluate(([fn, list]) => (window as unknown as Record<string, (...values: unknown[]) => unknown>)[fn](...list), [name, args] as const) as Promise<Result>
const open = async (contentJson: unknown): Promise<string> => {
  const id = await run<string>('add', contentJson)
  await run('show', id)
  await page.locator('[data-node] section').waitFor()
  return id
}
const reopen = async (id: string): Promise<void> => {
  await run('show', null)
  await page.locator('[data-node]').waitFor({ state: 'detached' })
  await run('show', id)
  await page.locator('[data-node] section').waitFor()
}
/** 画面上看得见的字：一段、一条、一格各算一个，空的不算。 */
const seen = (): Promise<string[]> => page.locator(`${EDITOR} p, ${UNREAD}`).allTextContents()
  .then((texts) => texts.flatMap((text) => text.split('\n')).map((text) => text.trim()).filter(Boolean))
const savedWords = async (id: string): Promise<string> => JSON.stringify(await run('body', id)).match(/"text":"[^"]*"/g)?.map((item) => item.slice(8, -1)).join('') ?? ''
const typeAtEnd = async (text: string): Promise<void> => {
  await page.locator(`${EDITOR} p`).first().click()
  await page.evaluate(() => (window as unknown as { editor: () => { commands: { focus: (at: string) => void } } }).editor().commands.focus('end'))
  await page.keyboard.type(text)
}
/** 光标放到第一段末尾。 */
const caretAfterFirst = async (): Promise<void> => {
  await page.locator(`${EDITOR} p`).first().click()
  await page.evaluate((at) => (window as unknown as { editor: () => { commands: { focus: (at: number) => void } } }).editor().commands.focus(at), FIRST.length + 1)
}
/** 用鼠标从这块字的左上角拖到右下角，返回真的选中了什么。 */
const dragOver = async (selector: string): Promise<string> => {
  const box = await page.locator(selector).boundingBox()
  if (!box) throw new Error(`看不见 ${selector}`)
  await page.mouse.move(box.x + 1, box.y + 4)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 2, box.y + box.height - 2, { steps: 8 })
  await page.mouse.up()
  return page.evaluate(() => String(window.getSelection()))
}
/** 一直按到再按也没变化，记下每一步画面上有什么。 */
const pressUntilStill = async (key: string): Promise<string[][]> => {
  const steps: string[][] = []
  let before = await seen()
  for (let index = 0; index < 12; index += 1) {
    await page.keyboard.press(key)
    const now = await seen()
    if (now.join('|') === before.join('|')) break
    steps.push(now)
    before = now
  }
  return steps
}

beforeAll(async () => {
  script = await bundleProduct(HARNESS)
  browser = await chromium.launch()
}, 120_000)
afterAll(async () => { await browser?.close() })
beforeEach(async () => {
  page = await browser.newPage({ viewport: { width: 900, height: 700 }, permissions: ['clipboard-read', 'clipboard-write'] })
  page.setDefaultTimeout(5000)
  await openProductPage(page, { scripts: [script] })
})
afterEach(async () => {
  expect(await page.evaluate('window.pageErrors')).toEqual([])
  await page.close()
})

describe('v0.25.1 留下的「看着空、其实字还在」的节点', () => {
  it.each([
    ['todo', '拍雨夜'],
    ['highlight', '半张旧船票'],
    ['table', '远景'],
  ])('%s：打开就看得见，打一个字再重开，原来的一个字不少', async (name, added) => {
    const id = await open(oldNodeBody(name))
    const shown = await seen()
    expect(shown).toEqual(expect.arrayContaining([FIRST, SECOND]))
    expect(shown.join('')).toContain(added)
    await typeAtEnd('好')
    await reopen(id)
    const after = await seen()
    expect(after).toEqual(expect.arrayContaining([FIRST, SECOND]))
    expect(after.join('')).toContain(added)
    expect(after.join('')).toContain('好')
    expect(await savedWords(id)).toContain(`${FIRST}${SECOND}`)
    expect(await savedWords(id)).toContain('好')
  })

  it('已经变空又打过字的：盘上只剩后来打的那个字，照原样显示', async () => {
    await open(oldNodeBody('typed-after-blank'))
    expect(await seen()).toEqual(['好'])
  })
})

describe('续写写回待办、高亮、表格', () => {
  it.each(Object.entries(REPLIES))('%s：原文和新内容都看得见，不用重开；接着打字，全都在', async (_kind, { parts, words }) => {
    const id = await open(ORIGINAL)
    await run('continueWriting', id, parts, 20)
    expect(await seen()).toEqual([FIRST, SECOND, ...words])
    await typeAtEnd('好')
    await reopen(id)
    expect((await seen()).join('')).toBe([FIRST, SECOND, ...words, '好'].join(''))
  })

  it.each(Object.entries(REPLIES))('%s，写完马上打一个字：撤一次只退这个字，再撤一次退掉续写', async (_kind, { parts, words }) => {
    const id = await open(ORIGINAL)
    await run('continueWriting', id, parts, 20)
    await typeAtEnd('好')
    expect(await pressUntilStill(UNDO)).toEqual([[FIRST, SECOND, ...words], [FIRST, SECOND]])
    const again = await pressUntilStill(REDO)
    expect(again.at(-1)?.join('')).toBe([FIRST, SECOND, ...words, '好'].join(''))
    expect(await savedWords(id)).toContain(`${FIRST}${SECOND}`)
  })

  it('原文是当场打的，打完马上续写：撤掉续写那段，两句都在；重做全部回来', async () => {
    const id = await open({ type: 'doc', content: [] })
    await page.locator(EDITOR).click()
    await page.keyboard.type(FIRST)
    await page.keyboard.press('Enter')
    await page.keyboard.type(SECOND)
    await run('continueWriting', id, REPLIES.表格.parts, 20)
    const full = await seen()
    expect(full).toEqual([FIRST, SECOND, ...REPLIES.表格.words])
    await page.locator(`${EDITOR} p`).first().click()
    await page.keyboard.press(UNDO)
    expect(await seen()).toEqual([FIRST, SECOND])
    await pressUntilStill(UNDO)
    expect((await pressUntilStill(REDO)).at(-1)).toEqual(full)
  })

  it('模型写得慢：撤销一次就回到续写之前，重做一次整段回来', async () => {
    const id = await open(ORIGINAL)
    await run('continueWriting', id, REPLIES.待办.parts, 800)
    const full = await seen()
    await page.locator(`${EDITOR} p`).first().click()
    await page.keyboard.press(UNDO)
    expect(await seen()).toEqual([FIRST, SECOND])
    await page.keyboard.press(REDO)
    expect(await seen()).toEqual(full)
  })

  it('接连续写两次：撤销一次只退第二次的', async () => {
    const id = await open(ORIGINAL)
    await run('continueWriting', id, REPLIES.高亮.parts, 20)
    const once = await seen()
    await run('continueWriting', id, ['没有人', '应她。'], 20)
    expect(await seen()).toEqual([...once, '没有人应她。'])
    await page.locator(`${EDITOR} p`).first().click()
    await page.keyboard.press(UNDO)
    expect(await seen()).toEqual(once)
  })
})

describe('模型在写，创作者接着打字', () => {
  const MINE = '她又看了一眼。'
  const THEIRS = '她数了三遍。'

  it('光标不挪，打的一个字不少；写完两边都在，撤销各退各的', async () => {
    const id = await open(ORIGINAL)
    await run('begin', id)
    await caretAfterFirst()
    await page.keyboard.type(MINE.slice(0, 2))
    await run('say', '她数了')
    await page.keyboard.type(MINE.slice(2, 5))
    await run('say', '三遍。')
    await page.keyboard.type(MINE.slice(5))
    expect(await seen()).toEqual([`${FIRST}${MINE}`, SECOND, THEIRS])
    expect(await savedWords(id)).toBe(`${FIRST}${MINE}${SECOND}`)
    await run('end', 'finish')
    expect(await seen()).toEqual([`${FIRST}${MINE}`, SECOND, THEIRS])
    await page.keyboard.type('好')
    expect(await seen()).toEqual([`${FIRST}${MINE}好`, SECOND, THEIRS])
    expect(await pressUntilStill(UNDO)).toEqual([[`${FIRST}${MINE}`, SECOND, THEIRS], [`${FIRST}${MINE}`, SECOND], [FIRST, SECOND]])
    expect((await pressUntilStill(REDO)).at(-1)).toEqual([`${FIRST}${MINE}好`, SECOND, THEIRS])
  })

  it('拼音还没选字，模型就写完了：组着的字不断，选完照样进正文', async () => {
    const id = await open(ORIGINAL)
    await run('begin', id)
    await run('say', THEIRS)
    await caretAfterFirst()
    const ime = await page.context().newCDPSession(page)
    await ime.send('Input.imeSetComposition', { text: 'ta', selectionStart: 2, selectionEnd: 2 })
    await run('end', 'finish')
    await ime.send('Input.imeSetComposition', { text: 'ta you', selectionStart: 6, selectionEnd: 6 })
    await ime.send('Input.insertText', { text: '她又' })
    expect(await seen()).toEqual([`${FIRST}她又`, SECOND, THEIRS])
    expect(await savedWords(id)).toBe(`${FIRST}她又${SECOND}${THEIRS}`)
  })

  it.each([['停下', 'stop'], ['断线', 'breakOff']])('写到一半%s：收到的接在后面，撤一次退掉，再撤退自己的', async (_why, how) => {
    const id = await open(ORIGINAL)
    await run('begin', id)
    await caretAfterFirst()
    await page.keyboard.type(MINE)
    await run('say', '她数了')
    await run('end', how)
    expect(await seen()).toEqual([`${FIRST}${MINE}`, SECOND, '她数了'])
    expect(await pressUntilStill(UNDO)).toEqual([[`${FIRST}${MINE}`, SECOND], [FIRST, SECOND]])
  })
})

describe('改写选中的字', () => {
  const NEW = '她把旧船票折进口袋。'
  const pick = (from: number, to: number) => page.evaluate((range) => (window as unknown as { editor: () => { commands: { setTextSelection: (range: object) => void } } }).editor().commands.setTextSelection(range), { from, to })
  /** 选中第二段，让模型改写。 */
  const rewriteSecond = async (id: string): Promise<void> => {
    await page.locator(`${EDITOR} p`).first().click()
    await pick(FIRST.length + 3, FIRST.length + 3 + SECOND.length)
    await run('begin', id, 'rewrite')
  }

  it('写的时候在前面打字：换的还是选的那段，打的字都在；撤一次原句回来', async () => {
    const id = await open(ORIGINAL)
    await rewriteSecond(id)
    await caretAfterFirst()
    await page.keyboard.type('她又看了一眼。')
    await run('say', NEW)
    await run('end', 'finish')
    expect(await seen()).toEqual([`${FIRST}她又看了一眼。`, NEW])
    expect(await pressUntilStill(UNDO)).toEqual([[`${FIRST}她又看了一眼。`, SECOND], [FIRST, SECOND]])
  })

  it('选完又点到别处：换的还是起跑时选的那段', async () => {
    const id = await open(ORIGINAL)
    await rewriteSecond(id)
    await pick(1, 3)
    await run('say', NEW)
    await run('end', 'finish')
    expect(await seen()).toEqual([FIRST, NEW])
  })

  it.each([['停下', 'stop'], ['断线', 'breakOff'], ['那段改过', 'finish']])('%s：一个字不动', async (_why, how) => {
    const id = await open(ORIGINAL)
    await rewriteSecond(id)
    await run('say', NEW)
    const expected = how === 'finish' ? [FIRST, `${SECOND.slice(0, -1)}好。`] : [FIRST, SECOND]
    if (how === 'finish') {
      await pick(FIRST.length + 2 + SECOND.length, FIRST.length + 2 + SECOND.length)
      await page.keyboard.type('好')
    }
    await run('end', how)
    expect(await seen()).toEqual(expected)
  })

  it('换好了马上接着打一个字：撤一次只退这个字，再撤一次原句回来', async () => {
    const id = await open(ORIGINAL)
    await page.locator(`${EDITOR} p`).first().click()
    await page.evaluate((to) => (window as unknown as { editor: () => { commands: { setTextSelection: (range: object) => void } } }).editor().commands.setTextSelection({ from: 1, to }), FIRST.length + 1)
    await run('continueWriting', id, [NEW], 20, 'rewrite')
    await page.locator(EDITOR).filter({ hasText: NEW }).waitFor()
    await page.keyboard.type('好')
    expect(await seen()).toEqual([`${NEW}好`, SECOND])
    expect(await pressUntilStill(UNDO)).toEqual([[NEW, SECOND], [FIRST, SECOND]])
  })
})

describe('写的时候看得见，没换上的拿得回来', () => {
  const WRITING = '[data-node] [data-text-writing]'
  const SEE = '[data-node] [data-text-see-result]'
  const RESULT = '[data-text-written-result]'
  const LONG: Doc = { type: 'doc', content: Array.from({ length: 30 }, (_, index) => paragraph(`第 ${index + 1} 段。`)) }
  const lines = (count: number, from = 1) => Array.from({ length: count }, (_, index) => `新 ${index + from}\n\n`).join('')
  /** 滚到哪了、底下还剩多少。跟随要等钟走一下才滚，所以每看一次拨一点。 */
  const region = async () => {
    await run('pass', 2)
    return page.locator('[data-node] section').evaluate((element) => ({ top: element.scrollTop, left: element.scrollHeight - element.clientHeight - element.scrollTop }))
  }
  /** 这一行在正文里的位置（滚动不算）。 */
  const placeOf = (text: string) => page.locator('[data-node] p', { hasText: text }).evaluate((line) => {
    const scroll = line.closest('section')!
    return line.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop
  })
  const toBottom = () => expect.poll(async () => (await region()).left).toBeLessThanOrEqual(1)
  const footer = () => page.locator('[data-text-node-footer] > span').first().innerText()
  const styled = async () => { await page.addStyleTag({ content: freshTailwindCss() }); await assertTailwindApplied(page, '文字节点') }
  /** 整篇重写写到一半（或写完但原文改过），正文没换，字留在「看结果」里。 */
  const leftOver = async (text: string, how = 'stop'): Promise<string> => {
    const id = await open(ORIGINAL)
    await run('begin', id, 'replace')
    await run('say', text)
    if (how === 'finish') await typeAtEnd('好')
    await run('end', how)
    return id
  }

  it('原文很长：跟着新字往下走；写完变成正文，字不挪位，最后一行还在眼前', async () => {
    await styled()
    const id = await open(LONG)
    expect((await region()).top).toBe(0)
    await run('begin', id)
    for (let from = 1; from <= 21; from += 10) {
      await run('say', lines(10, from))
      await toBottom()
    }
    const before = await placeOf('新 30')
    await run('end', 'finish')
    expect(await page.locator(WRITING).count()).toBe(0)
    expect(await placeOf('新 30')).toBe(before)
    expect((await region()).left).toBeLessThanOrEqual(1)
  })

  it('空节点从头写：第一行就在以后的位置，写完不跳', async () => {
    await styled()
    const id = await open({ type: 'doc', content: [] })
    await run('begin', id)
    await run('say', FIRST)
    const before = await placeOf(FIRST)
    await run('end', 'finish')
    expect(await placeOf(FIRST)).toBe(before)
  })

  it.each(['往上滚', '在正文里打字'])('%s：不再跟；下一次写又跟', async (what) => {
    await styled()
    const id = await open(LONG)
    await run('begin', id)
    await run('say', lines(2))
    await toBottom()
    if (what === '往上滚') {
      await page.locator('[data-node] section').hover()
      await page.mouse.wheel(0, -60)
      await expect.poll(async () => (await region()).left).toBeGreaterThan(30)
    } else {
      await page.locator(`${EDITOR} p`, { hasText: '第 30 段' }).click()
      await page.keyboard.type('好')
    }
    const { top } = await region()
    await run('say', lines(10, 3))
    for (let look = 0; look < 5; look += 1) {
      await page.waitForTimeout(40)
      expect((await region()).top).toBe(top)
    }
    await run('end', 'finish')
    await run('begin', id)
    await run('say', lines(2, 40))
    await toBottom()
  })

  it.each([
    ['整篇', '停下', 'stop', 'unfinished'], ['整篇', '写完但原文改过', 'finish', 'edited'],
    ['选中', '停下', 'stop', 'unfinishedSelection'], ['选中', '写完但那段改过', 'finish', 'editedSelection'],
  ])('%s，%s：底下说一句，点「看结果」拿得到；下一次开始写就收起', async (what, _why, how, key) => {
    await styled()
    const id = await open(ORIGINAL)
    await page.locator(`${EDITOR} p`).last().click({ clickCount: 3 })
    await run('begin', id, what === '选中' ? 'rewrite' : 'replace')
    await run('say', '她把旧船票折进口袋。')
    expect(await page.locator(WRITING).count()).toBe(what === '选中' ? 0 : 1)
    if (how === 'finish') {
      await typeAtEnd('')
      await page.keyboard.press('Backspace')
    }
    await run('end', how)
    expect(await seen()).toEqual([FIRST, how === 'finish' ? SECOND.slice(0, -1) : SECOND])
    expect(await footer()).toBe(await run('say18n', `textDocument.${key}`))
    await reopen(id)
    await page.locator(SEE).click()
    expect(await page.locator(RESULT).locator('p').allInnerTexts()).toEqual(['她把旧船票折进口袋。'])
    await page.keyboard.press('Escape')
    expect(await page.locator(RESULT).count()).toBe(0)
    // 开着的时候又写起来（Agent 发起的）：那一行和那一块都收起；这次又停下，也不会自己弹开。
    await page.locator(SEE).click()
    await run('begin', id, 'replace')
    expect(await page.locator(`${SEE}, ${RESULT}`).count()).toBe(0)
    await run('say', '另一版。')
    await run('end', 'stop')
    await page.locator(SEE).waitFor()
    expect(await page.locator(RESULT).count()).toBe(0)
  })

  it('一个字都没收到就停下：没有这一行', async () => {
    const id = await open(ORIGINAL)
    await run('begin', id, 'replace')
    await run('end', 'stop')
    expect(await page.locator('[data-text-node-footer]').count()).toBe(0)
  })

  it('复制出来贴回节点：表格、待办、高亮都还在', async () => {
    const written = '她把==旧船票==塞回口袋。\n\n- [ ] 拍雨夜\n- [x] 拍天台\n\n| 镜号 | 景别 |\n| --- | --- |\n| 1 | 远景 |'
    await leftOver(written)
    await page.locator(SEE).click()
    await page.locator('[data-text-written-copy]').click()
    await expect.poll(() => page.locator('[data-text-written-copy]').innerText()).toBe(await run('say18n', 'error.copied'))
    await page.keyboard.press('Escape')
    const pasted = await open({ type: 'doc', content: [] })
    await page.locator(EDITOR).click()
    await page.keyboard.press('ControlOrMeta+v')
    await page.locator(`${EDITOR} td`).first().waitFor()
    const expected = await run<Doc>('markdown', written)
    // 表格后面编辑器自己留一个空段，好接着打字；不是贴丢了什么。
    const { content } = await run<Doc>('body', pasted)
    expect(content.at(-1)).toEqual({ type: 'paragraph' })
    expect(content.slice(0, -1)).toMatchObject(expected.content as object[])
  })

  it('断线：错误提示里「重试」后面就是「看结果」；关掉提示，底下那一行接着说', async () => {
    await styled()
    await leftOver('她把旧船票', 'breakOff')
    const alert = page.locator('[data-node] [role="alert"]')
    const see = await run('say18n', 'textDocument.seeResult')
    const names = (await alert.locator('[data-board="retired.fail-footer-overflow"] button').allInnerTexts()).map((name) => name.trim())
    expect(names.indexOf(see as string)).toBe(1)
    await alert.locator(SEE.split(' ')[1]).click()
    expect(await page.locator(RESULT).locator('p').allInnerTexts()).toEqual(['她把旧船票'])
    await page.keyboard.press('Escape')
    await alert.getByRole('button', { name: await run('say18n', 'error.dismiss') }).click()
    expect(await footer()).toBe(await run('say18n', 'textDocument.unfinished'))
  })

  it.each([
    ['画布最右下角', { position: 'fixed', right: 0, bottom: 0 }],
    ['缩到最小，贴着右下角', { position: 'fixed', right: 0, bottom: 0, transform: 'scale(.2)', transformOrigin: 'right bottom' }],
    ['缩到最小，贴着左上角', { position: 'fixed', left: 0, top: 0, transform: 'scale(.2)', transformOrigin: 'left top' }],
  ])('%s：「看结果」那一块整个在窗口里，字很长就在里面滚', async (_where, box) => {
    await styled()
    const id = await leftOver(lines(60))
    await run('show', id, box)
    await page.locator(SEE).evaluate((button) => (button as HTMLElement).click())
    const rect = await page.locator(RESULT).boundingBox()
    expect(rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= 900 && rect.y + rect.height <= 700).toBe(true)
    await page.locator('[data-text-written-copy]').click()
  })
})

describe('正文里有这一版不认识的格式', () => {
  it('看得见字，说清楚怎么办，写不进去；点了、打了字，盘上原样', async () => {
    const id = await open(FUTURE)
    expect(await seen()).toEqual([FIRST, SECOND])
    expect(await page.locator('[data-text-node-footer="unread"]').innerText()).toBe(await run('say18n', 'textDocument.unread'))
    expect(await page.locator('[data-node] [contenteditable="true"]').count()).toBe(0)
    await page.locator(UNREAD).click()
    await page.keyboard.type('好')
    await page.keyboard.press(UNDO)
    expect(await run('body', id)).toEqual(FUTURE)
  })

  it('开着的时候换进认得的就能写，再换进不认识的又只给看，都不空白', async () => {
    const id = await open(FUTURE)
    await run('writeFromOutside', id, ORIGINAL)
    await page.locator(EDITOR).waitFor()
    expect(await seen()).toEqual([FIRST, SECOND])
    await typeAtEnd('好')
    expect(await seen()).toEqual([FIRST, `${SECOND}好`])
    await run('writeFromOutside', id, FUTURE)
    await page.locator(UNREAD).waitFor()
    expect(await seen()).toEqual([FIRST, SECOND])
    expect(await run('body', id)).toEqual(FUTURE)
  })

  it('写作页也一样：给看、说同一句话、写不进去', async () => {
    await run('openWriting', UNREAD_DRAFT)
    const text = await page.locator('[data-document-unread]').innerText()
    expect(text).toContain(FIRST)
    expect(text).toContain(SECOND)
    expect(text).toContain(await run('say18n', 'textDocument.unread'))
    expect(await page.locator('.workbench-editor [contenteditable="true"]').count()).toBe(0)
    // 翻一眼空白的新稿子再回来，还是只给看；空稿子那句「开始写」不会盖在原文上。
    const starter = page.locator('[data-board="u3.creation.empty-starter"]')
    expect(await starter.count()).toBe(0)
    const id = await run<string>('switchDocument')
    await starter.waitFor()
    await run('switchDocument', id)
    await page.locator('[data-document-unread]').waitFor()
    expect(await starter.count()).toBe(0)
    expect(await page.locator('.workbench-editor [contenteditable="true"]').count()).toBe(0)
    expect(await run('draft')).toEqual(UNREAD_DRAFT)
  })

  it('只给看的时候，字能用鼠标选中（这是把原文拿出来的唯一办法）', async () => {
    await open(FUTURE)
    const inNode = await dragOver(UNREAD)
    expect(inNode).toContain(FIRST)
    expect(inNode).toContain(SECOND)
    await run('openWriting', UNREAD_DRAFT)
    const inWriting = await dragOver('[data-document-unread] .workbench-editor__content')
    expect(inWriting).toContain(FIRST)
    expect(inWriting).toContain(SECOND)
  })
})

describe('节点和写作页', () => {
  it('认得的内容一样多', async () => {
    const kinds = () => page.evaluate(`(() => { const { schema } = window.editor(); return [Object.keys(schema.nodes).sort(), Object.keys(schema.marks).sort()] })()`)
    await open(ORIGINAL)
    const inNode = await kinds()
    await run('openWriting', ORIGINAL)
    await page.locator('.workbench-editor .ProseMirror').waitFor()
    expect(inNode).toEqual(await kinds())
  })

  it.each(['节点', '写作页'])('%s的表格：在最后一格按 Tab，多出一行接着写', async (where) => {
    const doc = await run<Doc>('markdown', '| 镜号 | 景别 |\n| --- | --- |\n| 1 | 远景 |')
    if (where === '节点') await open(doc)
    else await run('openWriting', doc)
    await page.locator('.ProseMirror td').last().click()
    await page.keyboard.press('Tab')
    await page.keyboard.type('2')
    expect(await page.locator('.ProseMirror tr').evaluateAll((rows) => rows.map((row) => [...row.children].map((cell) => (cell as HTMLElement).innerText.trim())))).toEqual([['镜号', '景别'], ['1', '远景'], ['2', '']])
  })

  it('节点格式条还是那 14 颗；选中一句不冒 AI 改写', async () => {
    await open(ORIGINAL)
    await page.locator(`${EDITOR} p`).first().click({ clickCount: 3 })
    await page.locator('[data-rich-text-action="bold"]').waitFor()
    expect(await page.locator('[data-rich-text-action]').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-rich-text-action')))).toEqual([
      'bold', 'italic', 'strike', 'code', 'h1', 'h2', 'h3', 'blockquote', 'horizontal-rule', 'bullet-list', 'ordered-list', 'link', 'undo', 'redo',
    ])
    expect(await page.evaluate('window.editor().extensionManager.extensions.some((extension) => extension.name === "aiRewrite")')).toBe(false)
  })

  it.each([
    ['表格', '| 镜头 | 内容 |\n| --- | --- |\n| 1 | 船票 |\n| 2 | 码头 |', '镜头\t内容\n1\t船票\n2\t码头'],
    ['待办', '- [ ] 买船票\n- [x] 订旅馆\n  - [ ] 靠江的房间', '买船票\n订旅馆\n靠江的房间'],
    ['列表', '- 雨夜码头\n- 船舱特写\n  - 船票', '雨夜码头\n船舱特写\n船票'],
  ])('%s连到下游：每格每条都分得开，和写作页复制出来的是同样几截', async (_kind, markdown, expected) => {
    const doc = await run<Doc>('markdown', markdown)
    const id = await open(doc)
    const sent = await run<string>('downstreamPrompt', id)
    expect(sent).toContain(expected)
    await run('openWriting', doc)
    await page.locator('.workbench-editor .ProseMirror').waitFor()
    const copied = (await run<string>('copiedText')).split(/\n+/).filter(Boolean)
    expect(expected.split(/[\n\t]/)).toEqual(copied)
  })
})
