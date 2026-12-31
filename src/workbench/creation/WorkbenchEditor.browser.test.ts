import { readFileSync } from 'node:fs'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import tailwindConfig from '../../../tailwind.config'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { drainWorkspacePersistenceWrites, readWorkspaceProject, saveWorkspaceProject } from '../../../electron/workspace/workspaceRepository'
import { buildWorld } from '../../../tests/world'
import { bundleProduct, openProductPage, type ProductBundle } from '../../design/productPage.testkit'

/**
 * 写作页里两篇文稿来回切：创作者写的字只会留在他写的那一篇（2026-12-24，正式版 v0.25.1 上坐实）。
 * 真 store + 真 WorkbenchEditor + 真键盘。判据只看 store 里两篇各自的正文（存盘存的就是它）和创作者下一次按键落在哪。
 * 唯一的假东西是改写模型的回复：不联网，固定回一句。
 */
const HARNESS = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Notifications } from '@mantine/notifications'
import { NomiPreviewHost } from './src/design/previewHost'
import WorkbenchEditor from './src/workbench/creation/WorkbenchEditor'
import DocumentListSidebar from './src/workbench/creation/DocumentListSidebar'
import { useCreationEditorFocusStore } from './src/workbench/creation/creationEditorFocus'
import { useWorkbenchStore } from './src/workbench/workbenchStore'
import { useGenerationCanvasStore } from './src/workbench/generationCanvas/store/generationCanvasStore'
import { getDocumentSessionPort } from './src/workbench/project/documentSessionPort'
import { openLocalProject, saveProjectRecord } from './src/workbench/project/projectRepository'
import { readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload } from './src/workbench/project/workbenchProjectSession'
import { workbenchStoreLifetime } from './src/workbench/workbenchStoreLifetime'
import { docToPlainText } from './electron/shared/canvas/textNodeBody'

window.pageErrors = []
window.addEventListener('error', (event) => window.pageErrors.push(String(event.message)))
window.addEventListener('unhandledrejection', (event) => window.pageErrors.push(String(event.reason)))

const store = useWorkbenchStore.getState
const doc = (lines) => ({ type: 'doc', content: lines.map((line) => typeof line === 'string' ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : line) })
const base = store().workbenchDocuments[0]
useWorkbenchStore.setState({
  workbenchDocuments: [
    { ...base, id: 'A', title: 'A', contentJson: doc(['A one.', 'A two.']), updatedAt: 1 },
    { ...base, id: 'B', title: 'B', contentJson: doc(['B one.', 'B two.']), updatedAt: 1 },
  ],
  activeDocumentId: 'A',
})
/** 从这个项目直接换到它的复制品（或关掉再打开）：文稿号一样，字是盘上那几行。先清空旧项目，读完盘再装进新的（NomiStudioApp 的次序）。 */
window.openCopiedProject = async (lines = ['Copy one.', 'Copy two.'], other) => {
  workbenchStoreLifetime.releaseProject()
  await new Promise((done) => setTimeout(done, 20))
  useWorkbenchStore.setState({ workbenchDocuments: [{ ...base, id: 'A', title: 'A', contentJson: doc(lines), updatedAt: 1 }, ...(other ? [{ ...base, id: 'B', title: 'B', contentJson: doc(other), updatedAt: 1 }] : [])], activeDocumentId: 'A' })
}
window.bodies = () => Object.fromEntries(store().workbenchDocuments.map((item) => [item.id, docToPlainText(item.contentJson)]))
window.saved = (id) => store().workbenchDocuments.find((item) => item.id === id).contentJson
window.stamps = () => Object.fromEntries(store().workbenchDocuments.map((item) => [item.id, item.updatedAt]))
window.open = (id) => store().setActiveDocumentId(id)
window.remove = (id) => store().deleteWorkbenchDocument(id)
window.addDocument = () => store().addWorkbenchDocument()
/** 编辑器以外的一方（Agent、外部工具）把整篇换成这几行；不是字的那行是现成的一块（表格）。 */
window.writeFromOutside = (id, lines) => {
  const current = store().workbenchDocuments.find((item) => item.id === id)
  store().setWorkbenchDocument({ ...current, contentJson: doc(lines), updatedAt: current.updatedAt + 1 })
}
/** Agent 往正开着的稿子末尾写一段，走产品的写口。 */
window.agentAppends = (documentId, content) => {
  const port = getDocumentSessionPort(), { revision, contentHash } = port.readState()
  port.applyDocumentWrite({ operation: 'append', content, target: { kind: 'document', documentId, anchor: { kind: 'whole-document' } }, preconditions: { document: { revision, contentHash } } })
}
/** Agent 写到创作者的光标那里，走产品的写口。 */
window.agentInserts = (documentId, content) => {
  const port = getDocumentSessionPort(), { revision, contentHash, anchor } = port.readState()
  port.applyDocumentWrite({ operation: 'insert', content, target: { kind: 'document', documentId, anchor }, preconditions: { document: { revision, contentHash } } })
}
/** 助手和外部工具问「光标在哪」拿到的那一份：没点过的稿子答整篇。 */
window.position = () => getDocumentSessionPort().readState().anchor.kind
window.liveEditor = () => document.querySelector('.ProseMirror').editor
const root = createRoot(document.getElementById('root'))
window.withDocs = () => {
  store().setWorkspaceMode('creation')
  root.render(
    <NomiPreviewHost locale="zh-CN">
      <div style={{ width: 650, height: 400 }}><WorkbenchEditor /></div>
      <div style={{ width: 240 }}><DocumentListSidebar /></div>
    </NomiPreviewHost>,
  )
}
window.drawerFocused = () => useCreationEditorFocusStore.getState().request === null && document.activeElement === window.liveEditor()?.view.dom
window.selectedDraft = () => getDocumentSessionPort().readSelectionText()
window.park = () => root.render(null)
window.show = () => root.render(
  <NomiPreviewHost locale="zh-CN"><div style={{ width: 800, height: 500 }}><WorkbenchEditor /></div><Notifications /></NomiPreviewHost>,
)

// 选段建草稿留在写作页。预先选一张真实画布卡，查后一张是否抢了原选区。
window.startDraftSelection = () => {
  useWorkbenchStore.setState({ workspaceMode: 'creation' })
  return useGenerationCanvasStore.getState().addNode({ kind: 'image', title: 'Before', prompt: 'Existing' }).id
}
window.readDraftSelection = () => {
  const { nodes, selectedNodeIds } = useGenerationCanvasStore.getState()
  return {
    mode: store().workspaceMode, selectedNodeIds,
    nodes: nodes.map(({ kind, prompt }) => ({ kind, prompt })),
    selection: window.liveEditor().state.selection.toJSON(),
  }
}

// 复现 700 × 720 工作区。只替换外壳的可移动浮窗，文稿、选区、按钮与滚动沿用产品。
window.withWritingPanel = locale => {
  useWorkbenchStore.setState({ storyboardPlannerLauncher: text => { window.receivedSelection = text } })
  window.writeFromOutside('A', Array.from({ length: 30 }, (_, i) => 'A small boat ' + i))
  root.render(
    <NomiPreviewHost locale={locale} colorScheme={locale === 'en' ? 'dark' : 'light'}>
      <div data-shell-content style={{ position: 'absolute', left: 60, top: 44, width: 632, height: 668 }}>
        <WorkbenchEditor />
        <div data-shell-agent-layer data-agent-form="collapsed" style={{ position: 'absolute', inset: 0, zIndex: 60, pointerEvents: 'none' }}>
          <div hidden style={{ position: 'absolute', width: 386, height: 503, pointerEvents: 'auto' }}>
            <section data-agent-float="creation" style={{ width: '100%', height: '100%', background: 'var(--nomi-paper)' }}><input /></section>
          </div>
        </div>
      </div>
    </NomiPreviewHost>,
  )
}

// 只有跨进程这一跳由测试桥接。写盘和重新打开走正常项目路径，编辑器重建时不回放输入。
window.saveDraft = async previousRecord => {
  const bridge = window.nomiDesktop
  try {
    window.nomiDesktop = { projects: { save: window.saveTestProject } }
    await saveProjectRecord(previousRecord.id, readCurrentWorkbenchProjectPayload(), undefined, { previousRecord })
  } finally { window.nomiDesktop = bridge }
}
window.restoreDraft = async record => {
  flushSync(window.park)
  workbenchStoreLifetime.releaseProject()
  const project = await openLocalProject(record.id, { readProject: async () => ({ record }) })
  restoreWorkbenchProjectPayload(project.payload, project.id)
  flushSync(window.show)
}
window.show()
`

let rewriteModelIntercepted = false
/** 改写只有模型的回复是假的：选字、开条、出结果、接受 / 放弃都走产品代码。 */
const FAKE_REWRITE_MODEL = {
  name: 'fake-rewrite-model',
  setup(build: { onLoad: (options: { filter: RegExp }, load: () => { contents: string; loader: string }) => void }) {
    build.onLoad({ filter: /[\\/]aiRewrite[\\/]rewriteModel\.ts$/ }, () => {
      rewriteModelIntercepted = true
      return { contents: `export async function runRewriteModel() { return { ok: true, text: 'Rewritten.' } }`, loader: 'ts' }
    })
  },
}

const EDITOR = '.workbench-editor .ProseMirror'
const UNDO = 'ControlOrMeta+z'
const REDO = 'ControlOrMeta+Shift+z'
// 到行首 / 行尾的键按平台给：Mac 上 Home 只是滚动、Shift+End 一路选到全文末尾，Windows 和 Linux 才停在这一行。
const [LINE_START, LINE_END] = process.platform === 'darwin' ? ['Meta+ArrowLeft', 'Meta+ArrowRight'] : ['Home', 'End']
const A = 'A one.\nA two.'
const B = 'B one.\nB two.'
const NOTICE = '.mantine-Notification-root'
/** 只有一格的表格：以它结尾时，编辑器会在后面自动补一个空段。 */
const TABLE = { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'From the Agent.' }] }] }] }] }

let browser: Browser
let script: ProductBundle
let page: Page

const call = <T>(code: string): Promise<T> => page.evaluate(code) as Promise<T>
const docNow = (): Promise<unknown> => call('window.liveEditor().getJSON()')
const bodies = (): Promise<Record<string, string>> => call('window.bodies()')
const open = async (id: string): Promise<void> => {
  await call(`window.open(${JSON.stringify(id)})`)
  await page.locator(EDITOR).filter({ hasText: `${id} two.` }).waitFor()
}
const press = async (key: string, times = 1): Promise<void> => { for (let index = 0; index < times; index += 1) await page.keyboard.press(key) }
/** 点到最后一段末尾，像创作者那样接着写。 */
const typeAtEnd = async (text: string): Promise<void> => {
  await page.locator(`${EDITOR} p`).last().click()
  await press(LINE_END)
  await page.keyboard.type(text)
}
/** 过了一秒：撤销按时间分步，半秒以内接着写的算同一步。 */
const secondLater = (): Promise<void> => call('(() => { const now = Date.now; Date.now = () => now() + 1000 })()')
/** 选中第一句，开 AI 编辑，等结果出来；焦点此时在改写条的输入框里。 */
const rewriteFirstLine = async (): Promise<void> => {
  await page.locator(`${EDITOR} p`).first().click({ position: { x: 1, y: 8 } })
  await press('Shift+ArrowRight', 'A one.'.length)
  await page.locator('.workbench-selection-popover__tool--ai').click()
  const input = page.locator('.workbench-ai-rewrite-bar input')
  await input.fill('shorter')
  await input.press('Enter')
  await page.locator('[data-rewrite-status="result"]').waitFor()
}

beforeAll(async () => {
  script = await bundleProduct(HARNESS, { plugins: [FAKE_REWRITE_MODEL] })
  if (!rewriteModelIntercepted) throw new Error('FAKE_REWRITE_MODEL 未接管文稿改写入口，停止打开测试页面')
  browser = await chromium.launch()
}, 120_000)
afterAll(async () => { await browser?.close() })
async function openEditorPage() {
  page = await browser.newPage({ viewport: { width: 900, height: 600 } })
  page.setDefaultTimeout(5000)
  await openProductPage(page, { scripts: [script] })
  await page.locator(EDITOR).waitFor()
}
beforeEach(openEditorPage, 30_000)
afterEach(async () => {
  try { expect(await call('window.pageErrors')).toEqual([]) } finally { await page.close() }
})

it('选段建图片和视频草稿时留在正文，画布原来选中的卡不变', async () => {
  const id = await call<string>('window.startDraftSelection()')
  const before = await docNow()
  const nodes = [{ kind: 'image', prompt: 'Existing' }]
  for (const [index, kind, prompt] of [[0, 'image', 'A one.'], [1, 'video', 'A two.']] as const) {
    await page.locator(EDITOR + ' p').nth(index).click()
    await press(LINE_START)
    await press(`Shift+${LINE_END}`)
    // 原生的选到行尾会先返回，再由 ProseMirror 处理 selectionchange。选段工具出现后才读端点。
    const action = page.locator('[data-selection-action="' + kind + '"]')
    await action.waitFor()
    const selected = await call('window.liveEditor().state.selection.toJSON()')
    expect(selected).toEqual({ type: 'text', anchor: index ? 9 : 1, head: index ? 15 : 7 })
    await action.click()
    nodes.push({ kind, prompt })
    expect(await call('window.readDraftSelection()')).toEqual({ mode: 'creation', selectedNodeIds: [id], nodes, selection: selected })
    expect(await docNow()).toEqual(before)
  }
})

it.each(['zh-CN', 'en'])('700px 写作浮窗移动和收起后，原段十个动作仍能命中 · %s', async locale => {
  await page.setViewportSize({ width: 700, height: 720 })
  const content = ['src/workbench/creation/*.tsx', 'src/workbench/common/*.tsx', 'src/workbench/WorkspacePanelFrame.ts', 'src/design/actions*.tsx']
  const css = await postcss([tailwindcss({ ...tailwindConfig, content, safelist: [] })])
    .process('@tailwind base; @tailwind utilities;', { from: undefined })
  await page.addStyleTag({ content: css.css + readFileSync('src/theme/nomi-tokens.css', 'utf8') + readFileSync('src/workbench/workbench.css', 'utf8') })
  await call('window.withWritingPanel("' + locale + '")')
  await page.locator(EDITOR).filter({ hasText: 'A small boat' }).waitFor()
  await call('window.liveEditor().chain().focus().setTextSelection({from: 35, to: 57}).run()')
  const bar = page.locator('.workbench-selection-popover')
  await bar.waitFor()
  const available = () => bar.locator('button:enabled').evaluateAll(buttons => buttons.filter(button => {
    const { left, right, top, height } = button.getBoundingClientRect()
    return [(left + right) / 2, right - 3].every(x => button.contains(document.elementFromPoint(x, top + height / 2)))
  }).length)
  // 跨段时只有链接本来就不能点。九项均命中，并单独核对禁用项，避免少渲染一颗也能通过。
  const checkCrossParagraph = async () => {
    await expect.poll(available).toBe(9)
    expect(await bar.locator('button:disabled').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-rich-text-action')))).toEqual(['link'])
  }
  const selection = () => call('window.liveEditor().state.selection.toJSON()')
  const scroll = page.locator('.workbench-editor__scroll')
  const original = await docNow()
  const selected = await selection()
  const offset = await scroll.evaluate(el => el.scrollTop)
  expect(selected).toEqual({ type: 'text', anchor: 35, head: 57 })
  expect(await bar.getAttribute('data-placement')).toBe('dock')
  await checkCrossParagraph()
  // 正常态按两种主题比较实际按钮，不能靠浮条底色掩盖单独的透明底。
  const pair = await bar.locator('[data-selection-cluster="beside-ai-edit"] button').evaluateAll(buttons =>
    buttons.map(button => {
      const { color, backgroundColor, borderColor, borderWidth, fontSize, fontWeight } = getComputedStyle(button)
      return { color, backgroundColor, borderColor, borderWidth, fontSize, fontWeight }
    }),
  )
  expect(pair).toHaveLength(2)
  expect(pair[0]).toEqual(pair[1])

  const layer = page.locator('[data-shell-agent-layer]')
  const move = (x: number, y: number) => layer.evaluate((el, [x, y]) => {
    if (el.getAttribute('data-agent-form') !== 'float') el.setAttribute('data-agent-form', 'float')
    const box = el.firstElementChild as HTMLElement
    if (box.hidden) box.hidden = false
    box.style.transform = 'translate(' + x + 'px,' + y + 'px)'
  }, [x, y])
  await move(231, 151)
  await layer.locator('input').click()
  await checkCrossParagraph()
  expect(await selection()).toEqual(selected)
  expect(await scroll.evaluate(el => el.scrollTop)).toBe(offset)
  expect(await docNow()).toEqual(original)

  // 横向没有一组格式按钮的空间时整条让路，保持高度和选区。只改 transform 也要恢复。
  await move(123, 151)
  await expect.poll(() => bar.evaluate(el => el instanceof HTMLElement && el.inert && getComputedStyle(el).visibility === 'hidden')).toBe(true)
  expect(await available()).toBe(0)
  await move(123, 0)
  await checkCrossParagraph()
  await move(231, 151)
  await checkCrossParagraph()
  await layer.evaluate(el => { el.setAttribute('data-agent-form', 'dock'); el.firstElementChild!.remove() })
  await checkCrossParagraph()
  expect(await selection()).toEqual(selected)
  await bar.locator('[data-rich-text-action="bold"]').click()
  expect(await call('window.liveEditor().isActive("bold")')).toBe(true)
  // 点完按钮，焦点下一帧才回到正文；回来以前按的撤销会落空。
  await page.waitForFunction('window.liveEditor().view.hasFocus()')
  await press(UNDO)
  expect(await docNow()).toEqual(original)
  await bar.locator('[data-selection-action="storyboard"]').click()
  expect(await call('window.receivedSelection')).toBe('small boat 2\nA small')
  await call('window.liveEditor().chain().focus().setTextSelection({from: 35, to: 45}).run()')
  await expect.poll(available).toBe(10)
  expect(await bar.locator('[data-rich-text-action="link"]').isEnabled()).toBe(true)
}, 30_000)

describe('写作页：两篇文稿各是各的', () => {
  it('甲乙互切，不管撤销多少次，两篇都还是自己的字', async () => {
    await typeAtEnd('!')
    await open('B')
    expect(await call('window.liveEditor().can().undo()')).toBe(false)
    await page.locator(EDITOR).click()
    await press(UNDO, 6)
    expect(await bodies()).toEqual({ A: `${A}!`, B })
    await typeAtEnd('?')
    await press(UNDO, 6)
    expect(await bodies()).toEqual({ A: `${A}!`, B })
    await open('A')
    await page.locator(EDITOR).click()
    await press(UNDO, 6)
    expect(await bodies()).toEqual({ A, B })
  })

  it('在甲篇打一个字，切去乙篇翻一眼再回来：撤销一次只退掉这个字，再撤也不会变成乙篇；重做、接着排版都照常', async () => {
    await typeAtEnd('好')
    await open('B')
    expect(await call('window.liveEditor().can().undo()')).toBe(false)
    await open('A')
    await page.locator(EDITOR).click()
    for (let step = 0; step < 3; step += 1) {
      await press(UNDO)
      expect(await bodies()).toEqual({ A, B })
    }
    await press('ControlOrMeta+Shift+z')
    expect(await bodies()).toEqual({ A: `${A}好`, B })
    await typeAtEnd('吗')
    for (const command of ['toggleHeading({ level: 2 })', 'toggleTaskList()', 'toggleBulletList()', 'toggleCodeBlock()']) {
      await secondLater()
      expect(await call(`window.liveEditor().commands.${command}`)).toBe(true)
      await press(UNDO)
      expect(await bodies()).toEqual({ A: `${A}好吗`, B })
    }
    await press('Enter')
    await page.keyboard.type('- 船票')
    expect(await page.locator(`${EDITOR} li`).textContent()).toBe('船票')
  })

  it('来回翻好几趟，每一趟写的都还能一步一步退回去', async () => {
    for (const text of ['1', '2', '3']) { await typeAtEnd(text); await open('B'); await open('A'); await secondLater() }
    await page.locator(EDITOR).click()
    for (const rest of ['12', '1', '']) {
      await press(UNDO)
      expect(await bodies()).toEqual({ A: `${A}${rest}`, B })
    }
  })

  it('离开的时候助手改过甲篇：切回来撤销是灰的，助手写的还在', async () => {
    await typeAtEnd('!')
    await open('B')
    await call(`window.writeFromOutside('A', ['A one.', 'A two.!', 'From the Agent.'])`)
    await open('A')
    expect(await call('window.liveEditor().can().undo()')).toBe(false)
    await page.locator(EDITOR).click()
    await press(UNDO, 3)
    expect(await bodies()).toEqual({ A: `${A}!\nFrom the Agent.`, B })
  })

  it('助手刚写进来就切走：切回来是助手写的那一版，撤销不会拿旧的盖掉它', async () => {
    await typeAtEnd('!')
    await call(`(() => { window.writeFromOutside('A', ['A one.', 'A two.', 'From the Agent.']); window.open('B') })()`)
    await page.locator(EDITOR).filter({ hasText: 'B two.' }).waitFor()
    await open('A')
    await page.locator(EDITOR).filter({ hasText: 'From the Agent.' }).click()
    await press(UNDO, 3)
    expect((await bodies()).A).not.toContain('B')
    await press('ControlOrMeta+Shift+z', 3)
    expect(await bodies()).toEqual({ A: `${A}\nFrom the Agent.`, B })
  })

  it('文稿删了、项目关了，留着的撤销记录跟着放掉', async () => {
    for (const leave of [`window.remove('A')`, `window.openCopiedProject()`]) {
      await open('A')
      await typeAtEnd('!')
      // 记录挂在 store 里那份正文上：那份正文没人拿着了，记录才放得掉。
      await call(`(() => { window.kept = new WeakRef(window.saved('A')) })()`)
      await open('B')
      await call(leave)
      await typeAtEnd('?')
      await expect.poll(async () => { await page.requestGC(); return call('Boolean(window.kept.deref())') }).toBe(false)
      if (leave.includes('remove')) await call(`window.openCopiedProject(['A one.', 'A two.'], ['B one.', 'B two.'])`)
    }
  })

  it('选着一句切走再回来：没有选着的字，也没有改写条冒出来', async () => {
    await rewriteFirstLine()
    await open('B')
    await open('A')
    expect(await call('window.liveEditor().state.selection.empty')).toBe(true)
    expect(await page.locator('.workbench-ai-rewrite-bar').count()).toBe(0)
  })

  it('来回翻很多趟，离开过的编辑器不会一个个攒着', async () => {
    await call('(() => { window.seen = [] })()')
    for (const id of ['B', 'A', 'B', 'A', 'B', 'A', 'B', 'A', 'B', 'A']) {
      await open(id)
      await call('window.seen.push(new WeakRef(window.liveEditor()))')
    }
    await page.requestGC()
    // 现在这个在用，刚离开的那个还有人拿着，乙篇的第一个也留着（乙篇的撤销记录用的是它那份 schema）；中间的都得放掉。
    expect(await call('window.seen.slice(1, -2).filter((ref) => ref.deref()).length')).toBe(0)
  })

  it('新建一篇以后撤销，新的那篇还是空的', async () => {
    await call('window.addDocument()')
    await expect.poll(() => page.locator(EDITOR).textContent()).toBe('')
    await page.locator(EDITOR).click()
    await press(UNDO, 3)
    const { A: first, B: second, ...added } = await bodies()
    expect({ first, second, added: Object.values(added) }).toEqual({ first: A, second: B, added: [''] })
  })

  it.each([
    ['稿子里逐字长出来', async () => {
      for (const words of ['From', 'From the', 'From the Agent.']) {
        await call(`window.writeFromOutside('A', ['A one.', 'A two.!', ${JSON.stringify(words)}])`)
        await page.locator(`${EDITOR} p`).last().filter({ hasText: words }).waitFor()
      }
    }],
    ['外部工具换掉整篇，以表格结尾', () => call<void>(`window.writeFromOutside('A', ['A one.', 'A two.!', ${JSON.stringify(TABLE)}])`)],
  ])('别处写进来的一段自己成一步，紧挨着前后打的字不跟着退：%s', async (_way, write) => {
    // 钟停着：分步不靠隔了多久。
    await call('(() => { const at = Date.now(); Date.now = () => at })()')
    const opened = await docNow()
    await typeAtEnd('!')
    const typedBefore = await docNow()
    await write()
    await page.locator(EDITOR).filter({ hasText: 'From the Agent.' }).waitFor()
    const written = await docNow()
    // 接着打在自己原来那段里，不是末尾那个空段。
    await page.locator(`${EDITOR} p`).first().click()
    await press(LINE_END)
    await page.keyboard.type('?')
    const steps: unknown[] = []
    for (let index = 0; index < 3; index += 1) { await press(UNDO); steps.push(await docNow()) }
    expect(steps).toEqual([written, typedBefore, opened])
  })

  it.each(Object.entries({
    普通: 'Last.', 小标题: '## Last.', 引用: '> Last.', 列表: '- one\n- Last.',
    待办: '- [ ] one\n- [x] Last.', 表格: '| one |\n| --- |\n| Last. |',
  }).flatMap(([ending, tail]) => ['点回第一句', '在它写的最后一块里', '不点直接接着'].map((where) => [ending, where, tail])))('Agent 写进来，结尾是%s，马上%s打：一次只退一样，重做全回来', async (_ending, where, tail) => {
    await call('(() => { const at = Date.now(); Date.now = () => at })()')
    const opened = await docNow()
    await typeAtEnd('!')
    const typedBefore = await docNow()
    await call(`window.agentAppends('A', ${JSON.stringify(`From the Agent.\n\n${tail}`)})`)
    await page.locator(EDITOR).filter({ hasText: 'Last.' }).waitFor()
    const written = await docNow()
    // 小标题、列表、表格后面编辑器会补一个空段：点最后一个 p 会落进那个空段，要点它写的字。
    if (where === '点回第一句') await page.locator(`${EDITOR} p`).first().click()
    // 只在正文的段落和标题里找：待办的勾选框另带一行读屏文字，里面也有这几个字。
    if (where === '在它写的最后一块里') await page.locator(`${EDITOR} :is(p, h2)`).filter({ hasText: 'Last.' }).click()
    await page.keyboard.type('?')
    const typedAfter = await docNow()
    const steps: unknown[] = []
    for (const key of [UNDO, UNDO, UNDO, REDO, REDO, REDO]) { await press(key); steps.push(await docNow()) }
    expect(steps).toEqual([written, typedBefore, opened, typedBefore, written, typedAfter])
  })

  it.each([
    ['段尾', undefined, 'From the Agent.', ['A one.', 'From the Agent.!', 'A two.']],
    ['段首', { x: 1, y: 8 }, 'From the Agent.', ['From the Agent.!', 'A one.', 'A two.']],
    ['段尾，写的是列表', undefined, '- From the\n- Agent.', ['A one.', 'From the', 'Agent.!', 'A two.']],
  ])('Agent 写在他的光标处（%s）：光标跟到新写的后面，接着打', async (_where, position, content, expected) => {
    await page.locator(`${EDITOR} p`).first().click({ position }) // 这句很短，点在中间就是点在它后面
    await call(`window.agentInserts('A', ${JSON.stringify(content)})`)
    await page.keyboard.type('!')
    expect((await page.locator(`${EDITOR} p`).allTextContents()).filter(Boolean)).toEqual(expected)
  })

  it('切走前最后一个字留在原来那篇；换到一半旧编辑器又来的字也写给它自己', async () => {
    await typeAtEnd('!')
    await call(`window.open('B')`)
    await page.locator(EDITOR).filter({ hasText: 'B two.' }).waitFor()
    expect(await bodies()).toEqual({ A: `${A}!`, B })
    await call(`(() => { const editor = window.liveEditor(); window.open('A'); editor.commands.insertContentAt(editor.state.doc.content.size - 1, '?') })()`)
    await page.locator(EDITOR).filter({ hasText: 'A two.!' }).waitFor()
    expect(await bodies()).toEqual({ A: `${A}!`, B: `${B}?` })
  })

  it('删掉正开着的那篇，它不会被写回来', async () => {
    await typeAtEnd('!')
    await call(`(() => { const editor = window.liveEditor(); window.remove('A'); editor.commands.insertContent('?') })()`)
    await page.locator(EDITOR).filter({ hasText: 'B two.' }).waitFor()
    expect(await bodies()).toEqual({ B })
  })

  it('输入法正组着字被切走：已经组出来的字留在原来那篇，新的那篇点一下就能接着写', async () => {
    const cdp = await page.context().newCDPSession(page)
    await typeAtEnd('')
    await cdp.send('Input.imeSetComposition', { text: '你', selectionStart: 1, selectionEnd: 1 })
    await open('B')
    expect(await bodies()).toEqual({ A: `${A}你`, B })
    await typeAtEnd('?')
    expect(await bodies()).toEqual({ A: `${A}你`, B: `${B}?` })
  })

  it('抽屉重选本篇，回到仍选中的那句话，不跳到末尾', async () => {
    await call('window.withDocs()')
    const row = page.locator('[data-document-row="A"] button[data-document-id="A"]')
    await row.waitFor()
    await page.locator(EDITOR + ' p').first().click({ position: { x: 1, y: 8 } })
    await press('ControlOrMeta+Home')
    await press('Shift+ArrowRight', 'A one.'.length)
    // 浏览器的选区先到，编辑器后跟上：等编辑器自己也选满这一句，才拿来当对照。
    await page.waitForFunction("window.getSelection()?.toString() === 'A one.' && window.liveEditor().state.selection.to === 7")
    const range = await call('window.liveEditor().state.selection.toJSON()')
    await row.click()
    await page.waitForFunction('window.drawerFocused()')
    expect(await call('window.liveEditor().state.selection.toJSON()')).toEqual(range)
    expect(await call('window.position()')).toBe('range')
    expect(await bodies()).toEqual({ A, B })
  })

  it('抽屉换到乙篇，自动聚焦后不补点正文，第一次键盘选字即可拿到乙的选区', async () => {
    await call('window.withDocs()')
    await page.locator('[data-document-row="B"] button[data-document-id="B"]').click()
    await page.locator(EDITOR).filter({ hasText: 'B two.' }).waitFor()
    await page.waitForFunction('window.drawerFocused()')
    await press('ControlOrMeta+Home')
    await press('Shift+ArrowRight', 'B one.'.length)
    await page.waitForFunction("window.selectedDraft() === 'B one.'")
    expect(await call('window.position()')).toBe('range')
    await page.keyboard.type('Next')
    expect(await bodies()).toEqual({ A, B: 'Next\nB two.' })
  })

  it('光标只算在点过的那一篇：切过去还没点，助手问到的是整篇，不是上一篇的位置', async () => {
    await typeAtEnd('!')
    expect(await call('window.position()')).not.toBe('whole-document')
    await open('B')
    expect(await call('window.position()')).toBe('whole-document')
    await page.locator(EDITOR).click()
    expect(await call('window.position()')).not.toBe('whole-document')
    await open('A')
    expect(await call('window.position()')).toBe('whole-document')
  })

  it('换到复制出来的项目，文稿号一样，撤销也退不出上一个项目的字', async () => {
    await typeAtEnd('!')
    await call('window.openCopiedProject()')
    await page.locator(EDITOR).filter({ hasText: 'Copy two.' }).click()
    await press(UNDO, 4)
    expect(await bodies()).toEqual({ A: 'Copy one.\nCopy two.' })
  })

  it('标题、两种列表和局部加粗一起写入，存一次重开后整段改动仍能一步撤销', async () => {
    const original = await docNow()
    const untouched = await call('window.saved("B")')
    const passage = '## 离港\n\n- 收好**船票**\n- 解缆\n\n1. 推镜\n2. 切远景'
    await page.locator(`${EDITOR} p`).last().click()
    expect(await call('window.position()')).toBe('cursor')
    await call(`window.agentAppends('A', ${JSON.stringify(passage)})`)
    const formatted = await docNow()
    const heading = () => page.locator(`${EDITOR} h2`)
    await heading().click()
    await press(UNDO)
    expect(await docNow()).toEqual(original)
    expect(await bodies()).toEqual({ A, B })
    await press(REDO)
    expect(await docNow()).toEqual(formatted)

    const saved = await call('window.saved("A")')
    const world = buildWorld({ builtinSeeds: false, projects: [{ name: '离港' }] })
    const restore = world.activate()
    try {
      const project = world.projects[0] as { id: string }
      const deps = { settingsRoot: world.settingsDir, defaultProjectsRoot: world.projectsDir }
      let saves = 0
      await page.exposeFunction('saveTestProject', async (id: string, input: Parameters<typeof saveWorkspaceProject>[1]) => {
        expect(id).toBe(project.id)
        saves += 1
        return { ok: true, value: await saveWorkspaceProject(id, input, deps) }
      })
      await call(`window.saveDraft(${JSON.stringify(project)})`)
      expect(saves).toBe(1)
      expect(await call('window.pageErrors')).toEqual([])
      await page.close()
      await openEditorPage()
      const record = readWorkspaceProject(project.id, deps)
      expect(record?.payload).toMatchObject({
        activeDocumentId: 'A', workbenchDocuments: [{ id: 'A', contentJson: saved }, { id: 'B', contentJson: untouched }],
      })

      await call(`window.restoreDraft(${JSON.stringify(record)})`)
      await heading().click()
      expect(await heading().allTextContents()).toEqual(['离港'])
      expect(await page.locator(`${EDITOR} ul > li`).allTextContents()).toEqual(['收好船票', '解缆'])
      expect(await page.locator(`${EDITOR} ul > li strong`).allTextContents()).toEqual(['船票'])
      expect(await page.locator(`${EDITOR} ol > li`).allTextContents()).toEqual(['推镜', '切远景'])
      expect(await docNow()).toEqual(formatted)
      expect(await call('window.liveEditor().can().undo()')).toBe(false)
      await press('ControlOrMeta+a')
      await press('Backspace')
      expect(await bodies()).toEqual({ A: '', B })
      await press(UNDO)
      expect(await docNow()).toEqual(formatted)
      expect(await call('window.saved("A")')).toEqual(saved)
      expect(await call('window.saved("B")')).toEqual(untouched)
    } finally {
      try { await drainWorkspacePersistenceWrites() } finally { restore(); world.cleanup() }
    }
  }, 30_000)

  it('关掉项目再打开，字一个不差，撤销也从头记', async () => {
    await typeAtEnd('!')
    await open('B')
    await call(`window.openCopiedProject(['A one.', 'A two.!'])`)
    await page.locator(EDITOR).filter({ hasText: 'A two.!' }).waitFor()
    expect(await call('window.liveEditor().can().undo()')).toBe(false)
  })

  it('只是来回切，两篇都不算改过', async () => {
    const before = await call('window.stamps()')
    await open('B')
    await open('A')
    expect(await call('window.stamps()')).toEqual(before)
  })
})

describe('写作页：Agent 往末尾加一段，正打着的那句不断', () => {
  it.each([['第一段', 0], ['最后一段', 1]] as const)('正在%s里打字', async (_where, index) => {
    const lines = ['A one.', 'A two.']
    await page.locator(`${EDITOR} p`).nth(index).click()
    await page.keyboard.type(' He')
    await call(`window.agentAppends('A', 'From the Agent.')`)
    await page.keyboard.type('llo')
    lines[index] += ' Hello'
    expect((await bodies()).A).toBe([...lines, 'From the Agent.'].join('\n'))
  })
})

describe('写作页：改写完以后，键盘还在正文里', () => {
  it('回车接受后不点正文，撤销一次回到原稿', async () => {
    await rewriteFirstLine()
    await press('Enter')
    expect((await bodies()).A).toBe('Rewritten.\nA two.')
    await press(UNDO)
    expect((await bodies()).A).toBe(A)
  })

  it('Esc 放弃后直接打字，字进正文', async () => {
    await rewriteFirstLine()
    await press('Escape')
    await page.keyboard.type('typed')
    expect((await bodies()).A).toContain('typed')
  })

  it('结果还没接受就切篇：两篇都没被写，照旧告诉创作者这次没写入', async () => {
    await rewriteFirstLine()
    await open('B')
    await page.locator(NOTICE).waitFor()
    expect(await page.locator('.workbench-ai-rewrite-bar').count()).toBe(0)
    expect(await bodies()).toEqual({ A, B })
  })
})
