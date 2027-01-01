import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bundleProduct, openProductPage, type ProductBundle } from '../../design/productPage.testkit'

/**
 * Agent 输入框：没发出去的草稿一个项目一份，换对话照旧跟着；撤销只退这条对话里打的字，不冒出别的对话已经发出去的话。
 * 真面板 + 真 store + 真 lane 客户端 + 真键盘，只替掉它对面的主进程（按命令回一份投影）。
 */
const HARNESS = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { NomiPreviewHost } from './src/design/previewHost'
import ProjectAgentResidentShell from './src/workbench/ai/ProjectAgentResidentShell'
import { AgentPanelHeaderSlotContext } from './src/ui/app-shell/shell/agentPanelHeaderSlot'
import WorkbenchEditor from './src/workbench/creation/WorkbenchEditor'
import { getDocumentSessionPort } from './src/workbench/project/documentSessionPort'
import { docToPlainText } from './electron/shared/canvas/textNodeBody'
import { EMPTY_LANE_WORKSPACE, laneClient } from './src/workbench/ai/lane/laneClient'
import { useWorkbenchStore } from './src/workbench/workbenchStore'
import { hydrateModelCatalog } from './src/config/modelCatalogCache'
import { NOMI_OPEN_APIMART_CONNECT_EVENT } from './src/ui/onboarding/apimartConnectRoute'
import { workbenchStoreLifetime } from './src/workbench/workbenchStoreLifetime'

window.pageErrors = []
window.addEventListener('error', (event) => window.pageErrors.push(String(event.message)))
window.addEventListener('unhandledrejection', (event) => window.pageErrors.push(String(event.reason)))
let models = []
window.nomiDesktop = { modelCatalog: { listModels: async () => models, listVendors: async () => [] } }
window.connectRequests = 0
window.addEventListener(NOMI_OPEN_APIMART_CONNECT_EVENT, () => { window.connectRequests++ })
window.catalog = async (kind, count) => {
  await hydrateModelCatalog()
  models = Array.from({ length: count }, (_, i) => ({
    id: kind + i, kind, vendorKey: 'fixture', modelKey: kind + i, labelZh: 'Model ' + i,
    enabled: true, availability: { usable: true }, updatedAt: '2026-12-13T00:00:00Z',
  }))
  const loaded = await hydrateModelCatalog({ force: true })
  if (!loaded?.fullModelsLoaded || loaded.models.length !== count) throw new Error('目录未就绪')
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
}

const lane = (laneName, sessionId) => ({ laneName, sessionId, createdAt: 1, updatedAt: 1 })
let publish
let projection
const show = (next) => { projection = next; publish(next) }
const projectionOf = (workspaceId, lanes, active) => ({
  ...EMPTY_LANE_WORKSPACE, workspaceId, lanes, active: { ...EMPTY_LANE_WORKSPACE.active, lane: active.laneName, sessionId: active.sessionId },
})
window.sent = []
laneClient.connect({
  onProjection: (listener) => { publish = listener; return () => undefined },
  send: async (command) => {
    if (command.kind === 'workspace-open') return { ok: true, workspaceId: 'workspace-' + command.binding.projectId }
    if (command.kind === 'lane-select') show(projectionOf(projection.workspaceId, projection.lanes, projection.lanes.find((item) => item.laneName === command.laneName)))
    if (command.kind === 'prompt') {
      window.sent.push(command.text)
      const part = { sequence: 0, entrySeq: window.sent.length, contentIndex: 0, kind: 'user', text: command.text }
      show({ ...projection, active: { ...projection.active, parts: [...projection.active.parts, part] } })
    }
    return { ok: true }
  },
})

const root = createRoot(document.getElementById('root'))
const render = (panel) => flushSync(() => root.render(<NomiPreviewHost locale="zh-CN"><div style={{ width: 390, height: 620 }}>{panel}</div></NomiPreviewHost>))
/** 和 NomiStudioApp 换项目同一个次序：先收走面板，再清旧项目的状态，接上新项目的对话，最后放出面板。 */
window.openProject = async (projectId) => {
  render(null)
  workbenchStoreLifetime.releaseProject()
  await laneClient.open({ projectId, immutableProjectUuid: projectId })
  const lanes = [lane('one', projectId + '-one'), lane('two', projectId + '-two')]
  show(projectionOf('workspace-' + projectId, lanes, lanes[0]))
  render(<ProjectAgentResidentShell surface="creation" />)
}
/** 稿子和输入框并排开着，像写作页那样；稿子长到一屏放不下。 */
window.openWritingBeside = (lines) => {
  const store = useWorkbenchStore.getState()
  store.setWorkbenchDocument({ ...store.workbenchDocument, contentJson: { type: 'doc', content: lines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) } })
  render(<div style={{ position: 'relative' }}><ProjectAgentResidentShell surface="creation" /><div data-writing style={{ position: 'fixed', left: 420, top: 0, width: 380, height: 400, overflow: 'auto' }}><WorkbenchEditor /></div></div>)
}
/** Agent 写稿子，走产品的写口。 */
window.agentWrites = (operation, content) => {
  const { activeDocumentId } = useWorkbenchStore.getState(), port = getDocumentSessionPort(), { revision, contentHash } = port.readState()
  port.applyDocumentWrite({ operation, content, target: { kind: 'document', documentId: activeDocumentId, anchor: { kind: 'whole-document' } }, preconditions: { document: { revision, contentHash } } })
}
window.writing = () => { const { workbenchDocuments, activeDocumentId } = useWorkbenchStore.getState(); return docToPlainText(workbenchDocuments.find((item) => item.id === activeDocumentId).contentJson) }
window.openNarrowPanel = () => render(
  <div style={{ width: 320, height: 620 }}>
    <AgentPanelHeaderSlotContext.Provider value={{ actions: null }}>
      <ProjectAgentResidentShell surface="creation" />
    </AgentPanelHeaderSlotContext.Provider>
  </div>,
)
window.openConversation = (laneName) => laneClient.selectLane(laneName)
window.draft = () => useWorkbenchStore.getState().projectAgentDraft
window.fillDraft = (text) => useWorkbenchStore.getState().setProjectAgentDraft(text)
window.box = () => document.querySelector('[data-prompt-box] .ProseMirror').editor
`

const BOX = '[data-prompt-box] .ProseMirror'
const UNDO = 'ControlOrMeta+z'

let browser: Browser
let script: ProductBundle
let page: Page

const call = <T>(code: string): Promise<T> => page.evaluate(code) as Promise<T>
const draft = (): Promise<string> => call('window.draft()')
const boxText = (): Promise<string | null> => page.locator(BOX).textContent()
const type = async (text: string): Promise<void> => { await page.locator(BOX).click(); await page.keyboard.type(text) }
const send = async (text: string): Promise<void> => {
  await type(text)
  await page.keyboard.press('Enter')
  await expect.poll(draft).toBe('')
}
const openConversation = async (laneName: 'one' | 'two'): Promise<void> => {
  await call(`window.openConversation('${laneName}')`)
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
}
/** 一直按撤销，记下每一步框里的字。 */
const undoSteps = async (times: number): Promise<string[]> => {
  await page.locator(BOX).click()
  const steps: string[] = []
  for (let index = 0; index < times; index += 1) { await page.keyboard.press(UNDO); steps.push(await draft()) }
  return steps
}

beforeAll(async () => {
  script = await bundleProduct(HARNESS)
  browser = await chromium.launch()
}, 120_000)
afterAll(async () => { await browser?.close() })
beforeEach(async () => {
  page = await browser.newPage({ viewport: { width: 600, height: 700 } })
  page.setDefaultTimeout(5000)
  await openProductPage(page, { scripts: [script] })
  await call(`window.openProject('p1')`)
  await page.locator(BOX).waitFor()
}, 30_000)
afterEach(async () => {
  try { expect(await call('window.pageErrors')).toEqual([]) } finally { await page.close() }
})

it('窄栏从更多打开历史，Esc 只关历史，随后仍能用键盘再开', async () => {
  await call('window.openNarrowPanel()')
  const more = page.locator('[data-v4-control="more"]')
  const history = page.locator('[data-menu-item="history"]')
  const threads = page.locator('[data-agent-thread-menu="true"]')
  await more.click()
  await history.click()
  await threads.waitFor()
  const closeHistory = async () => {
    await page.keyboard.press('Escape')
    await threads.waitFor({ state: 'detached' })
    expect(await more.isVisible()).toBe(true)
    // 下拉收起后焦点晚一小拍才回到「更多」：等它回来，回不来照样红。
    await expect.poll(() => more.evaluate(button => document.activeElement === button), { timeout: 3000 }).toBe(true)
  }
  await closeHistory()
  await page.keyboard.press('Enter')
  await history.press('Enter')
  await threads.waitFor()
  await closeHistory()
  expect(await call('window.sent')).toEqual([])
})

describe('助手选择模型', () => {
  it('全目录没有可选模型时只打开接入入口，只有图片模型时仍能选默认', async () => {
    const trigger = page.locator('[data-v4-control="model"]')
    await call("window.catalog('text', 0)")
    await trigger.click()
    expect(await call('window.connectRequests')).toBe(1)
    expect(await page.locator('[data-v4-popover="model"]').count()).toBe(0)
    await call("window.catalog('image', 1)")
    await trigger.click()
    await page.locator('[data-v4-model-tab="image"]').click()
    expect(await page.locator('[data-v4-model-list="image"] [role="option"]').count()).toBe(2)
    expect(await call('window.connectRequests')).toBe(1)
  })

  it('搜到模型直接回车，提交当前行后关弹层，重开仍选中，草稿未发送', async () => {
    await call("window.catalog('text', 10)")
    await type('尚未发送')
    const trigger = page.locator('[data-v4-control="model"]')
    await trigger.click()
    const input = page.locator('[data-v4-model-search] input')
    await input.waitFor()
    await input.fill('Model 7')
    await input.press('Enter')
    await expect.poll(() => trigger.getAttribute('aria-expanded')).toBe('false')
    await trigger.click()
    const chosen = page.locator('[data-v4-model-option="fixture/text7"]')
    await expect.poll(() => chosen.getAttribute('aria-selected')).toBe('true')
    await page.locator('[data-v4-model-option="fixture/text3"]').click()
    await expect.poll(() => trigger.getAttribute('aria-expanded')).toBe('false')
    expect(await draft()).toBe('尚未发送')
    expect(await call('window.sent')).toEqual([])
  })
})


describe('Agent 输入框：换对话', () => {
  it('没发的草稿跟着走；按几次撤销，都不冒出另一条对话已经发出去的话', async () => {
    await send('said in one')
    await type('not sent yet')
    await openConversation('two')
    expect(await boxText()).toBe('not sent yet')
    expect(new Set(await undoSteps(5))).toEqual(new Set(['not sent yet']))
    await type('!')
    await openConversation('one')
    expect(await boxText()).toBe('not sent yet!')
    expect(new Set(await undoSteps(5))).toEqual(new Set(['not sent yet!']))
  })

  it('同一条对话里，打的字和从别处填进来的一句都退得掉；说完一句、对话往下走，框不重建', async () => {
    await call(`window.firstBox = window.box()`)
    await send('hello')
    expect(await call('window.sent')).toEqual(['hello'])
    await page.waitForTimeout(600) // 发完框会清空；真人半秒内点不到下一句，挨太近时「清空」和「填进来」并成一步
    await call(`window.fillDraft('a starter line')`)
    await expect.poll(boxText).toBe('a starter line')
    await page.locator(BOX).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' more')
    expect(await undoSteps(2)).toEqual(['a starter line', ''])
    expect(await call('window.firstBox === window.box()')).toBe(true)
  })

  it('按回车发出去，手不离键盘马上打下一句：字一个不少，撤销一次只退刚打的，框是空的', async () => {
    await type('hello')
    await page.keyboard.press('Enter')
    await page.keyboard.type('next')
    await expect.poll(() => call('window.sent')).toEqual(['hello'])
    await expect.poll(boxText).toBe('next')
    await page.keyboard.press(UNDO)
    expect([await draft(), await boxText()]).toEqual(['', ''])
  })
})

describe('Agent 输入框：Agent 正往稿子里写', () => {
  const LINES = Array.from({ length: 40 }, (_, index) => `Line ${index + 1}.`)
  it.each([
    ['在末尾加一段', 'append', [...LINES, 'From the Agent.']],
    ['整篇重写', 'replace', ['From the Agent.']],
  ])('%s的时候接着打字：每个字都留在输入框，稿子只多它写的，写的那段看得见', async (_kind, operation, expected) => {
    await page.setViewportSize({ width: 820, height: 700 })
    await call(`window.openWritingBeside(${JSON.stringify(LINES)})`)
    await page.locator('[data-writing] .ProseMirror').waitFor()
    await page.locator(BOX).click()
    await page.keyboard.type('make it ')
    await call(`window.agentWrites('${operation}', 'From the Agent.')`)
    await page.evaluate(() => new Promise((done) => setTimeout(done, 100)))
    const added = await page.locator('[data-writing] .ProseMirror p').last().boundingBox()
    await page.keyboard.type('shorter')
    expect(await draft()).toBe('make it shorter')
    expect(await call('window.writing()')).toBe(expected.join('\n'))
    // 稿子那一块从 0 到 400。
    expect(added!.y).toBeGreaterThanOrEqual(0)
    expect(added!.y + added!.height).toBeLessThanOrEqual(401)
  })

  it('正在稿子开头打字，它往末尾加一段：画面不动', async () => {
    await page.setViewportSize({ width: 820, height: 700 })
    await call(`window.openWritingBeside(${JSON.stringify(LINES)})`)
    const lines = page.locator('[data-writing] .ProseMirror p')
    await lines.first().click()
    await page.keyboard.type('!')
    await call(`window.agentWrites('append', 'From the Agent.')`)
    await lines.last().filter({ hasText: 'From the Agent.' }).waitFor()
    await page.evaluate(() => new Promise((done) => setTimeout(done, 100)))
    expect((await lines.first().boundingBox())!.y).toBeGreaterThanOrEqual(0)
  })
})

describe('Agent 输入框：换项目', () => {
  it('上一个项目的草稿不带过来，撤销也退不出来', async () => {
    await send('said in p1')
    await type('p1 draft')
    await call(`window.openProject('p2')`)
    await page.locator(BOX).waitFor()
    expect(await draft()).toBe('')
    expect(new Set(await undoSteps(3))).toEqual(new Set(['']))
  })
})
