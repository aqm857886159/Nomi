import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bundleProduct, openProductPage, type ProductBundle } from '../../../../design/productPage.testkit'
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
import { NodeEmptyStateContext } from './src/workbench/generationCanvas/nodes/render/NodeEmptyStateContext'
import TextNodeComposer from './src/workbench/generationCanvas/nodes/TextNodeComposer'
import { NodeFailureReport } from './src/workbench/generationCanvas/nodes/NodeErrorReport'
import { applyPushedCatalogSnapshot } from './src/config/modelCatalogCache'
import { createCanvasKeydownHandler } from './src/workbench/generationCanvas/components/useCanvasShortcuts'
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
const nothing = () => {}
/** 画布拖节点那一套挂在卡的外框上：不带 nodrag 的地方一按下，事件就被它截走，React 收不到（d3-drag 的 mousedowned）。 */
const swallowPress = (event) => { if (!event.target.closest('.nodrag')) event.stopImmediatePropagation() }
const asCanvasNode = (frame) => { frame?.addEventListener('mousedown', swallowPress) }
let show, showBeside
function Shown() {
  const [{ shown, box }, setShown] = React.useState({ shown: null }), [beside, setBeside] = React.useState(null)
  show = (shown, box) => setShown({ shown, box })
  showBeside = setBeside
  const node = useGenerationCanvasStore((state) => state.nodes.find((item) => item.id === shown))
  const other = useGenerationCanvasStore((state) => state.nodes.find((item) => item.id === beside))
  if (shown === 'writing') return <div style={{ width: 700, height: 500 }}><WorkbenchEditor /></div>
  return <div data-workspace-input-active="true" style={{ display: 'flex', gap: 24 }}>
    {node ? <div>
      <div data-node ref={asCanvasNode} tabIndex={0} style={{ position: 'relative', width: 340, height: 320, ...box }}>
        <NodeFailureReport node={node} onFeedback={() => {}} summaryVisible={false} />
        <NodeEmptyStateContext.Provider value={{ engaged: Boolean(beside), readOnly: false }}><TextDocumentNode node={node} /></NodeEmptyStateContext.Provider>
      </div>
      {beside ? <div style={{ width: 340 }}><TextNodeComposer inFlow node={node} visualSize={{ width: 340, height: 320 }} readOnly={false} onFeedback={(message) => window.pageErrors.push(message)} /></div> : null}
    </div> : null}
    {other ? <div data-beside style={{ width: 340, height: 320 }}><TextDocumentNode node={other} /></div> : null}
  </div>
}
applyPushedCatalogSnapshot({
  revision: 1, vendors: [{ key: 'v', name: 'V', enabled: true, authType: 'bearer' }], mappings: [],
  models: [{ modelKey: 'm', vendorKey: 'v', labelZh: 'm', kind: 'text', enabled: true, published: true, publishedModes: ['chat'], availability: { usable: true }, createdAt: 't', updatedAt: 't' }],
  health: { ok: true, counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 1 }, byKind: [{ kind: 'text', enabledModels: 1, executableModels: 1 }], issues: [] },
})
window.markdown = (text) => ({ type: 'doc', content: markdownToTiptapContent(text) })
window.add = (contentJson) => {
  const node = canvas().addNode({ kind: 'text', title: '', prompt: '' })
  canvas().writeNodeBody(node.id, contentJson)
  canvas().updateNode(node.id, { meta: { modelVendor: 'v', modelKey: 'm' } })
  return node.id
}
/** 画布自己的键盘：选着这张卡，按退格、删除键就删卡。画布上每张卡的外框都接得住键盘（data-node 的 tabIndex）。 */
window.select = (id) => {
  canvas().selectNode(id)
  window.addEventListener('keydown', createCanvasKeydownHandler({
    stageRef: { current: document.querySelector('[data-workspace-input-active]') }, selectedNodeCount: 1, selectedGroupCount: 0, activeCategoryId: 'shots',
    deleteSelectedNodes: canvas().deleteSelectedNodes, setActiveEdge: nothing, cancelConnection: nothing, groupSelectedNodes: nothing, ungroupSelectedNodes: nothing,
    copySelectedNodes: nothing, cutSelectedNodes: nothing, pasteNodes: nothing, zoomByStep: nothing, undo: nothing, redo: nothing,
    duplicateSelectedNodes: nothing, connectSelectedNodes: nothing, openAddNodeMenu: nothing, tidyCanvas: nothing,
  }))
}
window.show = (id, box) => show(id, box)
window.language = (language) => i18n.changeLanguage(language)
/** 旁边再放一张卡，这张卡下面带上它的加工框。 */
window.showBeside = (id) => showBeside(id)
/** 备好这张卡：写法、要求照给的来；创作者按下以后模型回 reply；不给就一个字都没回，给 null 就是还没发出去就不行。 */
window.prepare = (id, { meta, ...patch }, reply) => {
  canvas().updateNode(id, { ...patch, meta: { ...find(id).meta, ...meta } })
  nextReply = reply
}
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
  if (mode) canvas().updateNode(id, { meta: { ...find(id).meta, textGenMode: mode } }, { history: false })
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
window.end = async (how) => { pressed = false; turn[how](); await turn.ended(); await new Promise((done) => setTimeout(done, 20)) }
/** 从头到尾一次：模型每隔 gap 毫秒回一段。 */
window.continueWriting = async (id, parts, gap, mode) => {
  await window.begin(id, mode)
  for (const part of parts) { await window.say(part); window.pass(gap) }
  await window.end('finish')
}
/** 创作者按了发送、预设或「试试」以后的那次运行（见 FAKE_RUN）：写法、要求都照节点上的来，停在写完之前。 */
let nextReply, pressed = false
window.composerRun = async (node) => {
  await new Promise((done) => setTimeout(done, 60)) // 真发出去之前要先读盘、确认，那一会儿卡还是原来的样子
  if (nextReply === null) return canvas().updateNode(node.id, { status: 'error', error: '还没发出去就不行' })
  await window.begin(node.id, null)
  if (nextReply) await window.say(nextReply)
  pressed = true
  await turn.ended()
}
window.pressedRun = () => pressed
/** 只拖住发起函数的返回，不拖住正文提交。记录写完这一笔编辑时的选区（含编辑器自己补的尾段）。 */
window.holdReturn = () => {
  const send = window.composerRun
  const heldReturn = new Promise((resolve) => { window.returnFromSend = resolve })
  window.composerRun = async (node) => { await send(node); await heldReturn }
  const editor = window.editor()
  function remember({ transaction }) {
    if (!transaction.docChanged) return
    const { selection, doc } = editor.state
    window.atEndOnWrite = () => selection.empty && selection.head === doc.content.size - 1
    editor.off('transaction', remember)
  }
  editor.on('transaction', remember)
}
/** 排队时先让创作者接手，再让模型开始写。 */
window.holdStart = () => {
  const send = window.composerRun
  const heldStart = new Promise((resolve) => { window.startSend = resolve })
  window.composerRun = async (node) => { await heldStart; await send(node) }
}
window.statusOf = (id) => find(id).status
/** 键盘此刻在哪。 */
window.keyboardIn = () => {
  const at = document.activeElement
  if (at.closest('[data-beside] .ProseMirror')) return '旁边那张卡'
  if (at.closest('[data-node] .ProseMirror, [data-text-body-unread]')) return '正文'
  if (at.matches('[data-node] section')) return '正文外面那层'
  return at.closest('[data-text-composer="instruction"]') ? '要求框' : '页面上'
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

/** 发送之后的确认、排队、真模型换成 window.composerRun；按下的入口和写完以后的事都走产品代码。 */
const FAKE_RUN = {
  name: 'fake-run',
  setup(build: { onLoad: (options: { filter: RegExp }, load: () => { contents: string; loader: string }) => void }) {
    build.onLoad({ filter: /nodes\/composerRun\.ts$/ }, () => ({ contents: 'export const startGenerationFromComposer = (node) => window.composerRun(node)', loader: 'ts' }))
  },
}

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
/** 模型最后写的那一样。表格、待办后面编辑器会自动补一个空段。 */
const ENDINGS = {
  段落: ['她数了三遍。\n\n', '没有人应她。'],
  小标题: ['她数了三遍。\n\n', '## 雨夜码头'],
  列表: ['她数了三遍。\n\n', '- 船舱\n', '- 码头'],
  待办: REPLIES.待办.parts,
  表格: REPLIES.表格.parts,
  高亮: ['她把', '==半张旧船票=='],
} as const
type Ending = keyof typeof ENDINGS

/** v0.25.1 真窗口留下的节点：续写成功、画面空白、字还在盘上（来历见 tests/fixtures/old-user-data/README.md）。 */
const oldNodeBody = (name: string): Doc => {
  const file = join(process.cwd(), 'tests/fixtures/old-user-data/projects/v0.25.1-text-node', name, '.nomi/project.json')
  return JSON.parse(readFileSync(file, 'utf8')).payload.generationCanvas.nodes[0].contentJson
}

const EDITOR = '[data-node] .ProseMirror'
const UNREAD = '[data-node] [data-text-body-unread]'
const BESIDE = '[data-beside] .ProseMirror'
const SEND = '[data-text-composer="send"]'
const REQUEST = '[data-text-composer="instruction"]'
const UNDO = 'ControlOrMeta+z'
const REDO = 'ControlOrMeta+Shift+z'

let browser: Browser
let script: ProductBundle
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
const wordsIn = (doc: unknown): string => JSON.stringify(doc).match(/"text":"[^"]*"/g)?.map((item) => item.slice(8, -1)).join('') ?? ''
const savedWords = async (id: string): Promise<string> => wordsIn(await run('body', id))
const typeAtEnd = async (text: string): Promise<void> => {
  await page.locator(`${EDITOR} p`).first().click()
  await page.evaluate(() => (window as unknown as { editor: () => { commands: { focus: (at: string) => void } } }).editor().commands.focus('end'))
  await page.keyboard.type(text)
}
/** 光标放到第一段末尾。 */
const caretAfterFirst = async (): Promise<void> => {
  await page.locator(`${EDITOR} p`).first().click()
  await selectText(await page.evaluate('window.editor().state.doc.firstChild.nodeSize - 1') as number)
}
const docNow = (): Promise<Doc> => page.evaluate('window.editor().getJSON()') as Promise<Doc>
const selectText = (from: number, to = from): Promise<void> => page.evaluate(
  (range) => { (window as unknown as { editor: () => { commands: { setTextSelection: (range: object) => void } } }).editor().commands.setTextSelection(range) }, { from, to })
/** 点进第一段，在它末尾接着打；返回打完以后的整篇。 */
const typeInFirstParagraph = async (text: string): Promise<Doc> => {
  await caretAfterFirst()
  await page.keyboard.type(text)
  return docNow()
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
  script = await bundleProduct(HARNESS, { plugins: [FAKE_RUN] })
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

  it.each([
    ...(Object.keys(ENDINGS) as Ending[]).map((ending) => ['续写', 'append', ending] as const),
    ...(['待办', '表格'] as const).flatMap((ending) => [['整篇重写', 'replace', ending], ['改写选中的字', 'rewrite', ending]] as const),
  ])('%s（%s）以%s结尾，写完马上在原来那段里打一个字：一次只退一样，重做全回来', async (_kind, mode, ending) => {
    const id = await open(ORIGINAL)
    const opened = await docNow()
    const typedBefore = await typeInFirstParagraph('前')
    if (mode === 'rewrite') await selectText(FIRST.length + 4, FIRST.length + 4 + SECOND.length)
    await run('continueWriting', id, ENDINGS[ending], 20, mode)
    await expect.poll(async () => wordsIn(await docNow())).toBe(await savedWords(id))
    const written = await docNow()
    const typedAfter = await typeInFirstParagraph('好')
    const steps: Doc[] = []
    for (const key of [UNDO, UNDO, UNDO, REDO, REDO, REDO]) { await page.keyboard.press(key); steps.push(await docNow()) }
    expect(steps).toEqual([written, typedBefore, opened, typedBefore, written, typedAfter])
    expect(await run('body', id)).toEqual(typedAfter)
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

// 整组生成时，卡多半不在眼前（画布只画看得见的），编辑器没开着就没有撤销记录；原文换掉了，照样得拿得回来。
describe('没开着的时候原文被换掉', () => {
  const RICH = [
    '## 雨夜码头', `${FIRST}**半张旧船票**，==别丢==。`, '- [ ] 拍雨夜\n- [x] 拍天台', '| 镜号 | 景别 |\n| --- | --- |\n| 1 | 远景 |', '1. 门口\n2. 推门', SECOND,
  ].join('\n\n')
  /** 这张卡没开着，一次整篇重写从头写到完；再打开。 */
  const replacedWhileClosed = async (ending: Ending) => {
    const original = await run<Doc>('markdown', RICH)
    const id = await run<string>('add', original)
    await run('continueWriting', id, ENDINGS[ending], 20, 'replace')
    await run('show', id)
    await page.locator(EDITOR).waitFor()
    return { id, original }
  }
  /** 编辑器给每块补上的默认属性不算不一样。 */
  const readBack = (doc: Doc): Promise<Doc> => page.evaluate((json) => (window as unknown as { editor: () => { schema: { nodeFromJSON: (json: unknown) => { toJSON: () => Doc } } } }).editor().schema.nodeFromJSON(json).toJSON(), doc)

  it.each(Object.keys(ENDINGS) as Ending[])('写回来的以%s结尾：打开看到的是新的一版；点进去打一个字，⌘Z 先退这个字，再按一次原文整篇回来，格式和段落都在；重做全回来', async (ending) => {
    const { id, original } = await replacedWhileClosed(ending)
    const words = await savedWords(id)
    expect(wordsIn(await docNow())).toBe(words)
    const typed = await typeInFirstParagraph('好')
    await page.keyboard.press(UNDO)
    expect(wordsIn(await docNow())).toBe(words)
    await page.keyboard.press(UNDO)
    expect(await docNow()).toEqual(await readBack(original))
    expect(await run('body', id)).toEqual(await readBack(original))
    await page.keyboard.press(REDO)
    await page.keyboard.press(REDO)
    expect(await docNow()).toEqual(typed)
  })

  it('打开只是看看：盘上一个字不动，也不算改过', async () => {
    const { id } = await replacedWhileClosed('段落')
    const saved = await run('body', id)
    await page.locator(`${EDITOR} p`).first().click()
    expect(await run('body', id)).toEqual(saved)
  })

  it('原文拿回来以后关掉再开：还是原文，⌘Z 不再翻回去', async () => {
    const { id, original } = await replacedWhileClosed('段落')
    await page.locator(`${EDITOR} p`).first().click()
    await page.keyboard.press(UNDO)
    await reopen(id)
    await page.locator(`${EDITOR} p`).first().click()
    await page.keyboard.press(UNDO)
    expect(await docNow()).toEqual(await readBack(original))
  })

  it('换掉以后自己又改过：关掉再开，⌘Z 不会一下退回原文，把改的一起盖掉', async () => {
    const { id } = await replacedWhileClosed('段落')
    const mine = await typeInFirstParagraph('好')
    await reopen(id)
    await page.locator(`${EDITOR} p`).first().click()
    await page.keyboard.press(UNDO)
    expect(await docNow()).toEqual(mine)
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
    await selectText(1, FIRST.length + 1)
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

  it.each(['接着看', '往上滚'])('按了续写又%s，写完尊重滚到的地方，接着打字在新字后面', async (what) => {
    await styled()
    const { id } = await openTwo(LONG)
    await run('prepare', id, { meta: { textGenMode: 'append' } }, lines(10))
    await press(id, SEND)
    await toBottom()
    if (what === '往上滚') {
      await page.locator('[data-node] section').hover()
      await page.mouse.wheel(0, -160)
      await expect.poll(async () => (await region()).left).toBeGreaterThan(100)
    }
    const before = await region()
    await letItFinish()
    const after = await region()
    if (what === '往上滚') expect(after.top).toBe(before.top)
    else expect(after.left).toBeLessThanOrEqual(1)
    expect(await keyboardIn()).toBe('正文')
    await page.keyboard.type('好')
    expect((await savedWords(id)).endsWith('新 10好')).toBe(true)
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

  it('「看结果」开着，按退格、删除键，点了里面的字再按：卡都在', async () => {
    const id = await leftOver('她把旧船票折进口袋。')
    await run('select', id)
    await page.locator(SEE).click()
    for (const from of ['一打开', '点了字']) {
      if (from === '点了字') await page.locator(`${RESULT} p`).click()
      await page.keyboard.press('Backspace')
      await page.keyboard.press('Delete')
      expect(await page.locator('[data-node]').count(), from).toBe(1)
    }
    expect(await page.locator(RESULT).locator('p').allInnerTexts()).toEqual(['她把旧船票折进口袋。'])
  })

  it.each([['能改的正文', ORIGINAL], ['只给看的正文', FUTURE]])('%s：点一下正在写的字，再按退格、删除键，写完接着按：卡都在', async (kind, body) => {
    await styled()
    const id = await open(body)
    await run('select', id)
    await run('begin', id)
    await run('say', REWRITTEN)
    await page.locator(`${WRITING} p`).click()
    await settle()
    // 点它和点正文下面一样：打的字接在他自己的字后面，不进正在写的那段。
    if (kind === '能改的正文') {
      await page.keyboard.type('好的')
      expect(await seen()).toEqual([FIRST, `${SECOND}好的`, REWRITTEN])
    }
    for (const when of ['写着', '写完了']) {
      if (when === '写完了') await run('end', 'finish')
      await page.keyboard.press('Backspace')
      await settle()
      expect(await page.locator('[data-node]').count(), when).toBe(1)
    }
    if (kind === '能改的正文') expect(await seen()).toEqual([FIRST, SECOND, REWRITTEN])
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

const settle = () => page.evaluate(() => new Promise((done) => setTimeout(done, 100)))
const OTHER = '雨还没停。'
const REWRITTEN = '她把旧船票折进口袋。'
/** 甲卡带着加工框，旁边是乙卡。 */
const openTwo = async (body: Doc = ORIGINAL): Promise<{ id: string; beside: string }> => {
  const id = await open(body)
  const beside = await run<string>('add', { type: 'doc', content: [paragraph(OTHER)] })
  await run('showBeside', beside)
  await page.locator(BESIDE).waitFor()
  return { id, beside }
}
const keyboardIn = () => run<string>('keyboardIn')
const typeBeside = async (text: string): Promise<void> => {
  await page.locator(`${BESIDE} p`).last().click() // 这句很短，点在中间就是点在它后面
  await page.keyboard.type(text)
}
/** 按下以后模型写着，等创作者干完别的，再让它写完。 */
const modelIsWriting = async (id: string): Promise<void> => {
  await expect.poll(() => run('pressedRun')).toBe(true)
  expect(await run('statusOf', id)).toBe('running')
}
const press = async (id: string, button: string): Promise<void> => {
  await page.locator(button).click()
  await modelIsWriting(id)
}
const letItFinish = async (how = 'finish'): Promise<void> => {
  await run('end', how)
  await settle()
}

/** 把「正文已经落好」和「发起函数返回」分开。编辑器得在前一步就能接着写，不能等最后才把手里的半句话拽走。 */
describe('续写落字当下就接着写', () => {
  const endings = [
    ['段落', ENDINGS.段落.join(''), '没有人应她。'],
    ['表格', ENDINGS.表格.join(''), '远景'],
    ['待办', ENDINGS.待办.join(''), '拍天台'],
    ['代码块', '```\nshot()\n```', 'shot()'],
  ] as const
  it.each(endings.flatMap(([kind, reply, last]) => ['她没有回头', 'hello'].map((input) => [kind, input, reply, last] as const)))(
    '%s 后立刻输入 %s，五个字在同一处，一次撤销只退五个字',
    async (kind, input, reply, last) => {
      const { id } = await openTwo()
      await run('prepare', id, { meta: { textGenMode: 'append' } }, reply)
      await run('holdReturn')
      await press(id, SEND)
      await run('end', 'finish')
      await expect.poll(() => run('statusOf', id)).toBe('success')
      const written = await docNow()
      expect(wordsIn(written).endsWith(last)).toBe(true)
      expect(written.content.slice(0, 2)).toEqual(ORIGINAL.content)
      expect(await keyboardIn()).toBe('正文')
      // 中文走 beforeinput / input，英文每个字还会触发 keydown。
      await page.keyboard.type(input.slice(0, 2))
      await run('returnFromSend')
      await settle()
      await page.keyboard.type(input.slice(2))
      const typed = await docNow()
      expect(typed.content.at(-1)).toEqual(paragraph((kind === '段落' ? last : '') + input))
      expect(await savedWords(id)).toBe(wordsIn(written) + input)
      expect(await run('atEndOnWrite')).toBe(true)
      await page.keyboard.press(UNDO)
      expect(await docNow()).toEqual(written)
      await page.keyboard.press(UNDO)
      expect(await docNow()).toEqual(ORIGINAL)
      await page.keyboard.press(REDO)
      await page.keyboard.press(REDO)
      expect(await docNow()).toEqual(typed)
    },
  )

  it.each(['点回第一段', '直接输入', '组字', '粘贴'])('等待时%s，写完仍从自己选的位置接着打', async (action) => {
    const { id } = await openTwo()
    await run('prepare', id, { meta: { textGenMode: 'append' } }, REWRITTEN)
    await press(id, SEND)
    await expect.poll(keyboardIn).toBe('正文')
    const body = page.locator(EDITOR + '[contenteditable="true"]')
    if (action === '点回第一段') {
      await body.locator('p').first().click()
      await selectText(FIRST.length + 1)
    } else if (action === '直接输入') {
      await page.keyboard.insertText('前')
    } else if (action === '组字') {
      await body.dispatchEvent('compositionstart', { data: '' })
    } else {
      await body.evaluate((element) => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', '前')
        element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
      })
    }
    await letItFinish()
    if (action === '组字') await body.dispatchEvent('compositionend', { data: '' })
    await page.keyboard.insertText('后')
    const expected = action === '点回第一段' ? [FIRST + '后', SECOND] : [FIRST, SECOND + (action === '组字' ? '后' : '前后')]
    expect(await seen()).toEqual([...expected, REWRITTEN])
  })

  it('重试还在排队时已去旁边那张卡，错误卡撤开也不能收走键盘', async () => {
    const { id, beside } = await openTwo()
    await run('select', id)
    await run('prepare', id, { meta: { textGenMode: 'append' } })
    await press(id, SEND)
    await letItFinish('breakOff')
    await run('prepare', id, { meta: { textGenMode: 'append' } }, REWRITTEN)
    await run('holdStart')
    await page.getByRole('button', { name: await run<string>('say18n', 'observability.action.retry.main') }).click()
    await expect.poll(keyboardIn).toBe('正文外面那层')
    await typeBeside('船')
    await run('startSend')
    await modelIsWriting(id)
    await letItFinish()
    expect(await keyboardIn()).toBe('旁边那张卡')
    await page.keyboard.type('票')
    expect(await savedWords(beside)).toBe(`${OTHER}船票`)
    expect(await seen()).toEqual([FIRST, SECOND, REWRITTEN])
  })

  it('快捷键发送后直接在要求框输入，写完不能拿走键盘', async () => {
    const { id } = await openTwo()
    await run('prepare', id, { meta: { textGenMode: 'append' } }, REWRITTEN)
    await page.locator(REQUEST).click()
    await page.keyboard.press('ControlOrMeta+Enter')
    await modelIsWriting(id)
    await page.keyboard.insertText('短')
    await letItFinish()
    await page.keyboard.insertText('一点')
    expect(await keyboardIn()).toBe('要求框')
    expect(await page.locator(REQUEST).inputValue()).toBe('短一点')
    expect(await seen()).toEqual([FIRST, SECOND, REWRITTEN])
  })
})

describe('往正文里落字，键盘在哪还在哪', () => {
  it.each(['append', 'rewrite'])('%s 还在写，人已经去旁边那张卡打字：每个字都留在那张卡里', async (mode) => {
    const { id, beside } = await openTwo()
    await page.locator(`${EDITOR} p`).first().click()
    await selectText(1, FIRST.length + 1)
    await run('begin', id, mode)
    await run('say', REWRITTEN)
    await typeBeside('船')
    await run('end', 'finish')
    await page.locator(EDITOR).filter({ hasText: REWRITTEN }).waitFor()
    await settle()
    await page.keyboard.type('票')
    expect(await savedWords(beside)).toBe(`${OTHER}船票`)
    expect(await seen()).toEqual(mode === 'append' ? [FIRST, SECOND, REWRITTEN] : [REWRITTEN, SECOND])
  })

  it.each([
    ['续写', { meta: { textGenMode: 'append' } }, SEND, [FIRST, SECOND, `${REWRITTEN}好`]],
    ['改写选中的字', { meta: { textGenMode: 'rewrite' } }, SEND, [`${REWRITTEN}好`, SECOND]],
    ['整篇重写', { meta: { textGenMode: 'replace' } }, SEND, [`${REWRITTEN}好`]],
    ['发送（只写了要求）', { prompt: '改短一点' }, SEND, [`${REWRITTEN}好`]],
    ['扩写', {}, '[data-text-process-presets] [data-preset="expand"]', [`${REWRITTEN}好`]],
  ])('自己按了%s，哪儿都没点：写完直接接着打，字落在新写的后面', async (_kind, patch, button, expected) => {
    const { id } = await openTwo()
    await page.locator(`${EDITOR} p`).first().click()
    await selectText(1, FIRST.length + 1)
    await run('prepare', id, patch, REWRITTEN)
    await press(id, button)
    await letItFinish()
    expect(await keyboardIn()).toBe('正文')
    await page.keyboard.type('好')
    expect(await seen()).toEqual(expected)
  })

  it('空卡点「试试」：写完直接接着打', async () => {
    const { id } = await openTwo({ type: 'doc', content: [] })
    await run('prepare', id, { prompt: '雨夜码头' }, REWRITTEN)
    await press(id, '[data-text-empty-try] [data-preset="expand"]')
    await letItFinish()
    expect(await keyboardIn()).toBe('正文')
    await page.keyboard.type('好')
    expect(await seen()).toEqual([`${REWRITTEN}好`])
  })

  it('按了续写又去忙别的：写完键盘不回来', async () => {
    const { id, beside } = await openTwo()
    await run('prepare', id, { meta: { textGenMode: 'append' } }, REWRITTEN)
    // 去旁边那张卡打字。
    await press(id, SEND)
    await typeBeside('船')
    await letItFinish()
    expect(await keyboardIn()).toBe('旁边那张卡')
    await page.keyboard.type('票')
    expect(await savedWords(beside)).toBe(`${OTHER}船票`)
    // 在要求框里写起了下一句。
    await press(id, SEND)
    await page.locator(REQUEST).click()
    await page.keyboard.type('再短')
    await letItFinish()
    expect(await keyboardIn()).toBe('要求框')
    await page.keyboard.type('一点')
    expect(await page.locator(REQUEST).inputValue()).toBe('再短一点')
    expect(await seen()).toEqual([FIRST, SECOND, REWRITTEN, REWRITTEN])
  })

  it('在要求框里按 ⌘↵ 发出去：写的时候键盘还在要求框，写完直接接着打', async () => {
    const { id } = await openTwo()
    await run('prepare', id, { meta: { textGenMode: 'append' } }, REWRITTEN)
    await page.locator(REQUEST).click()
    await page.keyboard.type('短一点')
    await page.keyboard.press('ControlOrMeta+Enter')
    await modelIsWriting(id)
    await settle()
    expect(await keyboardIn()).toBe('要求框')
    await letItFinish()
    expect(await keyboardIn()).toBe('正文')
    await page.keyboard.type('好')
    expect(await seen()).toEqual([FIRST, SECOND, `${REWRITTEN}好`])
  })
})

/** 按下以后按钮马上变灰，键盘要是掉到页面上，退格删的就是整张卡（独立验收在真窗口抓到）。 */
describe('自己按下的一次写：从按下起，退格只归正文，不删卡', () => {
  const EXPAND = '[data-text-process-presets] [data-preset="expand"]'
  /** 这张卡选着、画布的删除键管用；按下以后模型写着不交。 */
  const pressAndHold = async (body: Doc, patch: object, button: string, reply?: string): Promise<string> => {
    const { id } = await openTwo(body)
    await run('select', id)
    if (body === ORIGINAL) {
      await page.locator(`${EDITOR} p`).first().click()
      await selectText(1, FIRST.length + 1)
    }
    await run('prepare', id, patch, reply)
    await press(id, button)
    return id
  }
  const eraseTwice = async (): Promise<void> => {
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Delete')
    await settle()
    expect(await page.locator('[data-node]').count(), '卡还在').toBe(1)
  }

  it.each([
    ['续写', ORIGINAL, { meta: { textGenMode: 'append' } }, SEND, 'success'],
    // 退格删的是他自己的字：原文动过了，会换掉原文的就不换，新的留在「看结果」。
    ['改写选中的字', ORIGINAL, { meta: { textGenMode: 'rewrite' } }, SEND, 'idle'],
    ['整篇重写', ORIGINAL, { meta: { textGenMode: 'replace' } }, SEND, 'idle'],
    ['扩写', ORIGINAL, {}, EXPAND, 'idle'],
    ['空卡点「试试」', { type: 'doc', content: [] } as Doc, { prompt: '雨夜码头' }, '[data-text-empty-try] [data-preset="expand"]', 'success'],
    ['只给看的正文续写', FUTURE, { meta: { textGenMode: 'append' } }, SEND, 'success'],
  ])('%s：还在出字就按退格、删除键，写完再按，卡都在；点标题栏再按才删', async (_kind, body, patch, button, outcome) => {
    const id = await pressAndHold(body, patch, button, REWRITTEN)
    await expect.poll(keyboardIn).toBe('正文')
    await eraseTwice()
    expect(await run('statusOf', id)).toBe('running')
    await letItFinish()
    expect(await run('statusOf', id)).toBe(outcome)
    expect((await seen()).join('').includes(REWRITTEN)).toBe(outcome === 'success')
    expect(await keyboardIn()).toBe('正文')
    await eraseTwice()
    await page.locator('[data-node] header').click()
    await page.keyboard.press('Backspace')
    await page.locator('[data-node]').waitFor({ state: 'detached' })
  })

  it('中途点「停止」：键盘还在正文', async () => {
    const id = await pressAndHold(ORIGINAL, { meta: { textGenMode: 'append' } }, SEND)
    await page.locator('[data-text-node-footer="running"] button').click()
    await expect.poll(() => run('statusOf', id)).toBe('idle')
    expect(await keyboardIn()).toBe('正文')
    await eraseTwice()
  })

  it('一按就没写成：键盘也不留在盖住的正文里', async () => {
    const { id } = await openTwo()
    await run('select', id)
    await run('prepare', id, { meta: { textGenMode: 'append' } }, null)
    await page.locator(SEND).click()
    await expect.poll(() => run('statusOf', id)).toBe('error')
    await settle()
    expect(await keyboardIn()).toBe('正文外面那层')
    await eraseTwice()
    expect(await savedWords(id)).toBe(`${FIRST}${SECOND}`)
  })

  it('没写成：错误卡盖着正文，按退格不删看不见的字，也不删卡；点「重试」以后又归正文', async () => {
    const id = await pressAndHold(ORIGINAL, { meta: { textGenMode: 'append' } }, SEND)
    await letItFinish('breakOff')
    expect(await run('statusOf', id)).toBe('error')
    expect(await keyboardIn()).toBe('正文外面那层')
    await eraseTwice()
    expect(await savedWords(id)).toBe(`${FIRST}${SECOND}`)
    await run('prepare', id, { meta: { textGenMode: 'append' } }, REWRITTEN)
    await page.getByRole('button', { name: await run<string>('say18n', 'observability.action.retry.main') }).click()
    await modelIsWriting(id)
    await expect.poll(keyboardIn).toBe('正文')
    await eraseTwice()
    await letItFinish()
    expect(await seen()).toEqual([FIRST, SECOND.slice(0, -1), REWRITTEN])
  })

  it('没写成，点「重试」，还没发出去就按退格：卡还在，盖住的字一个不少', async () => {
    const id = await pressAndHold(ORIGINAL, { meta: { textGenMode: 'append' } }, SEND)
    await letItFinish('breakOff')
    await run('prepare', id, { meta: { textGenMode: 'append' } }, REWRITTEN)
    await page.evaluate(() => {
      const send = window as unknown as { composerRun: (node: unknown) => Promise<void> }
      const real = send.composerRun
      send.composerRun = async (node) => { await new Promise((done) => setTimeout(done, 600)); await real(node) }
    })
    await page.getByRole('button', { name: await run<string>('say18n', 'observability.action.retry.main') }).click()
    await settle()
    expect(await run('statusOf', id)).toBe('error')
    await eraseTwice()
    expect(await savedWords(id)).toBe(`${FIRST}${SECOND}`)
    await modelIsWriting(id)
    await expect.poll(keyboardIn).toBe('正文')
    await letItFinish()
    expect(await seen()).toEqual([FIRST, SECOND, REWRITTEN])
  })

  it('没写成，把错误卡收起来：键盘回到正文，按退格不删卡', async () => {
    await pressAndHold(ORIGINAL, { meta: { textGenMode: 'append' } }, SEND)
    await letItFinish('breakOff')
    await page.getByRole('button', { name: await run<string>('say18n', 'error.dismiss') }).click()
    await expect.poll(keyboardIn).toBe('正文')
    await eraseTwice()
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

  it('点了正文、选中几个字，按退格或删除键：这张卡还在', async () => {
    const id = await open(FUTURE)
    await run('select', id)
    for (const key of ['Backspace', 'Delete']) {
      await page.locator(UNREAD).click()
      await page.keyboard.press(key)
      expect(await dragOver(UNREAD)).toContain(SECOND)
      await page.keyboard.press(key)
    }
    expect(await seen()).toEqual([FIRST, SECOND])
    expect(await run('body', id)).toEqual(FUTURE)
  })

  it('只在画布上选中这张卡、没点过正文，按退格照样删掉', async () => {
    const id = await open(FUTURE)
    await run('select', id)
    await page.keyboard.press('Backspace')
    await page.locator('[data-node]').waitFor({ state: 'detached' })
  })

  it.each([['不认识的格式', FUTURE], ['认得的格式', ORIGINAL]])('%s：点了正文再点标题栏，按退格照样删掉这张卡', async (_kind, body) => {
    const id = await open(body)
    await run('select', id)
    await page.locator('[data-node] section p').first().click()
    await page.locator('[data-node] header').click()
    await page.keyboard.press('Backspace')
    await page.locator('[data-node]').waitFor({ state: 'detached' })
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
