import fs from 'node:fs/promises'
import path from 'node:path'
import { expect } from './_assert.mjs'
import { ensureAgentPanelOpen, switchGenerationView, switchWorkspace } from './_shell.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { MIN_WINDOW } from './_minWindow.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'
import { FIXTURE_APIMART_VENDOR, FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  COMPOSER_INPUT, CREATION_PANEL, DOCUMENT, PROCESS_FAILED, chooseAssistantModel,
  createRuntimeWalk, hasToolResult, recorded, sendCreation, waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'

const TOOL_ERROR = '[data-v4-block="tool-error"]'
// 助手平常的一段回答：加粗、数字、条目、写满好几行的长句都有。
const ANSWER = [
  '三个 **15 秒**的镜头已经写进分镜表，一镜到底、不切。',
  '',
  '- **镜头 1（15s）**：清晨的街角，她推开咖啡馆的门，风铃响，镜头跟着她的手停在那只红杯上。',
  '- **镜头 2（15s）**：她坐到窗边，热气糊住玻璃，用手指在上面画了一道，外面的行人从那道缝里走过去。',
  '- **镜头 3（15s）**：杯子空了，镜头慢慢拉远，只剩窗上那道痕迹。',
  '',
  '下一步要补 **2 张**参考图：女孩的正面照、咖啡馆的外景。没有它们，三个镜头里的人会长得不一样。',
].join('\n')
/** 面板此刻的样子：头、名字、回答的字、换行、有没有被切掉压住。 */
const measureLook = (panel) => panel.evaluate((el) => {
  const box = (node) => node.getBoundingClientRect()
  const lines = (node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const rows = []
    for (const rect of range.getClientRects()) {
      const row = rows.find((item) => Math.abs(item.bottom - rect.bottom) < 6)
      if (row) row.right = Math.max(row.right, rect.right)
      else rows.push({ bottom: rect.bottom, right: rect.right })
    }
    return rows
  }
  const header = el.querySelector(':scope header')
  const figure = header.querySelector('[data-nomi-brand-place="panelHeader"]')
  const answer = [...el.querySelectorAll('[data-v4-block="assistant"] [data-ai-element="response"]')].at(-1)
  const flow = answer.closest('[data-v4-flow]') ?? answer.closest('[data-v4-block="assistant"]').parentElement
  const paragraphs = [...answer.querySelectorAll('p, li')]
  const gaps = paragraphs.flatMap((node) => {
    const limit = box(node).right
    return lines(node).slice(0, -1).map((row) => Math.max(0, limit - row.right))
  })
  const send = el.querySelector('[data-v4-control="send"]')
  const sendBox = box(send)
  // 圆钮：四个角本来就在钮外，取中心和上下左右贴边的四点
  const [midX, midY, reach] = [sendBox.left + sendBox.width / 2, sendBox.top + sendBox.height / 2, sendBox.width / 2 - 2]
  const touch = [[midX, midY], [midX - reach, midY], [midX + reach, midY], [midX, midY - reach], [midX, midY + reach]]
  const process = [...el.querySelectorAll('[data-v4-block="process"]')].filter((node) => node.querySelector('[data-v4-process-failed]')).at(-1)
  const failed = process?.querySelector('[data-v4-process-failed]')
  const text = getComputedStyle(answer.querySelector('p'))
  return {
    width: Math.round(box(el).width),
    name: header.innerText.trim().split("\n")[0].toUpperCase(),
    figures: el.querySelectorAll('header [data-nomi-agent-face]').length,
    figureWidth: figure ? Math.round(box(figure).width) : 0,
    moving: figure ? figure.getAnimations({ subtree: true }).length : -1,
    answer: { size: text.fontSize, color: text.color, width: Math.round(box(answer).width), room: Math.round(flow.clientWidth - parseFloat(getComputedStyle(flow).paddingLeft) - parseFloat(getComputedStyle(flow).paddingRight)) },
    bold: Number(getComputedStyle(answer.querySelector('strong')).fontWeight),
    dot: getComputedStyle(answer.querySelector('li'), '::marker').color,
    rightGap: { lines: gaps.length, average: Math.round(gaps.reduce((sum, gap) => sum + gap, 0) / Math.max(1, gaps.length)), widest: Math.round(Math.max(0, ...gaps)) },
    clipped: [header, flow, answer, ...paragraphs].filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => node.tagName),
    sendUncovered: touch.every(([x, y]) => send.contains(document.elementFromPoint(x, y))),
    process: process ? { open: process.open, height: Math.round(box(process).height), failed: failed.innerText, whole: failed.scrollWidth <= failed.clientWidth } : null,
  }
})
const walk = await createRuntimeWalk('b2c-form', { generationProvider: 'apimart' })
const receipt = { frames: {} }
let failure
try {
  // The isolated APIMart fixture supplies the two real catalog entries. Only the loopback text model is called.
  const catalogFile = path.join(walk.settingsDir, 'model-catalog.json')
  const catalog = JSON.parse(await fs.readFile(catalogFile, 'utf8'))
  const defaultModelKeys = ['gpt-image-2', 'MiniMax-H3']
  const defaults = catalog.models.filter((model) => model.vendorKey === FIXTURE_APIMART_VENDOR && defaultModelKeys.includes(model.modelKey))
  expect(defaults).toHaveLength(2)
  for (const model of defaults) model.enabled = true
  await fs.writeFile(catalogFile, JSON.stringify(catalog))

  const { win: page } = await walk.start({ first: true })
  await walk.resizeWindow(1440, 1000)
  const { projectRoot } = await walk.newProject()
  await walk.resizeWindow(1440, 1000)
  const panel = page.locator('[data-v4-panel]')
  const handle = page.locator('[data-assistant-pane] [role=separator]:visible')
  const width = () => panel.evaluate((el) => Math.round(el.getBoundingClientRect().width))
  const shot = walk.snap
  for (const surface of ['creation', 'storyboard', 'generation', 'preview']) {
    if (surface === 'storyboard') await openStoryboardEditor(page)
    else await switchWorkspace(page, surface)
    await ensureAgentPanelOpen(page, `核验 ${surface} 的停靠面板`, { form: 'dock' })
    await expect(panel).toBeVisible()
    await shot(`frame-${surface}`)
    receipt.frames[surface] = await panel.evaluate((el) => {
      const bounds = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, radius: style.borderRadius, border: style.borderWidth }
    })
  }
  await switchWorkspace(page, 'creation')
  await handle.focus()
  await page.keyboard.press('End')
  await expect.poll(width).toBe(600)
  await shot('width-600')
  await switchWorkspace(page, 'generation')
  await expect.poll(width).toBe(600)
  // 剪辑页右边是属性和助手共用的那张卡，宽自己记：别的页拖多宽都不动它。
  await switchWorkspace(page, 'preview')
  await expect.poll(width).toBe(Math.round(receipt.frames.preview.width))
  await shot('width-preview-keeps-its-own')
  await switchWorkspace(page, 'creation')
  await expect.poll(width).toBe(600)
  receipt.crossSurface600 = true
  await handle.focus()
  await page.keyboard.press('Home')
  await expect.poll(width).toBe(300)
  await shot('width-300')
  await page.keyboard.press('ArrowLeft')
  await expect.poll(width).toBe(310)
  await shot('width-before-refresh')
  await page.reload()
  await expect.poll(width).toBe(310)
  receipt.refreshWidth = 310
  await handle.focus()
  // 宽度动画落定后，下一发方向键才会从当前可见宽度继续累加。
  for (let expectedWidth = 320; expectedWidth <= 390; expectedWidth += 10) {
    await page.keyboard.press('ArrowLeft')
    await expect.poll(width).toBe(expectedWidth)
  }
  const modelTrigger = panel.locator('[data-v4-control="model"]')
  await modelTrigger.click()
  // M1 单层分签弹层：对话 / 图片默认 / 视频默认三个顶部分签；推理档位为对话分签顶部内联胶囊，不算在三个分签里。
  const modelTabs = panel.locator('[data-v4-popover="model"] [role="tab"]')
  await expect(modelTabs).toHaveCount(3)
  for (const [key, name] of [['imageDefault', 'GPT Image 2'], ['videoDefault', 'MiniMax H3']]) {
    const tab = panel.locator(`[data-v4-popover="model"] [role="tab"][data-v4-model-row="${uiText('zh-CN', `agentPanelV4.${key}`)}"]`)
    await tab.click()
    const option = panel.locator('[data-v4-popover="model"] [role="option"]').filter({
      has: page.locator('[data-v4-model-option-label]').and(page.getByText(name, { exact: true })),
    }).first()
    await option.click()
    await expect(modelTrigger).toHaveAttribute('aria-expanded', 'false')
    await modelTrigger.click()
    await tab.click()
    await expect(option).toHaveAttribute('aria-selected', 'true')
  }
  await shot('model-electron')
  receipt.models = await modelTabs.allTextContents()
  await modelTrigger.click()
  await expect.poll(width).toBe(390)
  const box = await handle.boundingBox()
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await page.mouse.move(center.x, center.y)
  await page.mouse.down()
  await page.mouse.move(center.x - 78, center.y, { steps: 8 })
  await page.mouse.up()
  await expect.poll(width).toBe(468)
  receipt.dragWidth = await width()
  expect(receipt.dragWidth).toBe(468)
  await handle.focus()
  await page.keyboard.press('Home')
  await expect.poll(width).toBe(300)
  for (let expectedWidth = 310; expectedWidth <= 390; expectedWidth += 10) {
    await page.keyboard.press('ArrowLeft')
    await expect.poll(width).toBe(expectedWidth)
  }
  await switchWorkspace(page, 'creation')
  await expect.poll(width).toBe(390)
  await chooseAssistantModel(page, FIXTURE_TEXT_MODEL_LABEL)
  await page.locator(DOCUMENT).fill('清晨，女孩走进咖啡馆，把红杯放在窗前。')
  const processRows = panel.locator('[data-v4-block="process"]')

  async function captureProcess(process, state) {
    await expect(process).toHaveAttribute('data-running', String(state === 'running'))
    await shot(`process-${state}-electron`)
    const summary = process.locator(':scope > summary')
    if (await process.getAttribute('open') === null) await summary.click()
    // 现役收据没有可展开的内容时直接渲染行，有详情时才用 summary。
    const toolRows = process.locator('[data-v4-block="tool"]:not(details), details[data-v4-block="tool"] > summary')
    await expect(toolRows).toHaveCount(3)
    for (const row of await toolRows.all()) await expect(row).toBeVisible()
    if (state === 'failed') await expect(process.locator(TOOL_ERROR)).toBeVisible()
    await page.mouse.move(10, 990)
    const styles = await toolRows.evaluateAll((rows) => rows.map((row) => {
      const css = getComputedStyle(row)
      return { background: css.backgroundColor, shadow: css.boxShadow, border: css.borderWidth }
    }))
    expect(styles).toEqual(Array.from({ length: 3 }, () => ({
      background: 'rgba(0, 0, 0, 0)', shadow: 'none', border: '0px',
    })))
    receipt[`process-${state}`] = styles
    await shot(`process-${state}-expanded-electron`)
    await summary.click()
  }

  for (const [index, fails] of [false, true].entries()) {
    const prompt = `B2C_FORM_${index}：读取文稿、核对画布，然后写入 8 个分镜。`
    const shots = Array.from({ length: 8 }, (_, shot) => ({
      title: `咖啡馆镜头 ${shot + 1}`, prompt: `清晨咖啡馆红杯，镜头 ${shot + 1}`,
    }))
    const calls = [
      { name: 'read_script', args: { scope: 'full' } },
      { name: 'look_at_canvas', args: {} },
      { name: 'add_shots', args: { media: 'image', shots: fails ? [] : shots } },
    ]
    const callIds = calls.map((_, i) => `b2c-${index}-${i}`)
    const toolRequests = calls.map((call, i) => walk.fixture.expectText({
      label: callIds[i],
      match: (body) => (i === 0 ? flattenRequestText(body).includes(prompt) : hasToolResult(body, callIds[i - 1]))
        && !hasToolResult(body, callIds[i]),
      reply: { type: 'tool', id: callIds[i], ...call },
    }))
    const streamingText = fails ? '' : '已写入 8 个分镜。'
    const finalText = fails ? '分镜未写入，请补充镜头内容。' : '下一步：补齐角色参考图。'
    const answer = streamingText + finalText
    const done = walk.fixture.expectText({
      label: `b2c result ${index}`,
      match: (body) => hasToolResult(body, callIds[2]),
      reply: { type: 'hold', ...(streamingText ? { text: streamingText } : {}) },
    })
    await sendCreation(page, prompt)
    for (const request of toolRequests) await recorded(request.received, 'real lane tool request')
    await recorded(done.received, 'real lane tool results')
    await expect.poll(() => readLaneTranscripts(projectRoot).flatMap(laneMessages)
      .filter((message) => message.role === 'toolResult' && callIds.includes(message.toolCallId))
      .map((message) => Boolean(message.isError))).toEqual([false, false, fails])
    const process = processRows.last()
    await expect(processRows).toHaveCount(index + 1)
    if (!fails) await captureProcess(process, 'running')
    done.release({ type: 'text', text: finalText })
    const visibleAnswer = panel.locator('[data-v4-block="assistant"]').getByText(answer, { exact: true })
    await waitForV4TurnIdle(page, { panel: CREATION_PANEL, settledBy: visibleAnswer })
    if (fails) {
      // 一步没成也只占一行：行上写清是哪一步，红条和重来在点开以后。
      await expect(process).not.toHaveAttribute('open', '')
      await expect(process.locator(PROCESS_FAILED)).toBeVisible()
    }
    else await expect(visibleAnswer).toBeVisible()
    await captureProcess(process, fails ? 'failed' : 'done')
  }
  // ── 整栏的样子：最窄 / 默认 / 最宽 × 中英 × 深浅 ─────────────────────────────
  const lookAsk = 'B2C_FORM_LOOK：把这一段拆成三个镜头。'
  walk.fixture.expectText({ label: 'answer to look at', match: (body) => flattenRequestText(body).includes(lookAsk), reply: { type: 'text', text: ANSWER } })
  await sendCreation(page, lookAsk)
  await waitForV4TurnIdle(page, { panel: CREATION_PANEL, settledBy: panel.locator('[data-v4-block="assistant"]').filter({ hasText: '下一步要补' }) })
  receipt.looks = {}
  const lookRight = (look, where) => {
    expect(look.name, `${where}：左上角一直是 NOMI，不跟着模型换`).toBe('NOMI')
    expect(look.figures, `${where}：顶上只有一个助手的头`).toBe(1)
    expect(look.figureWidth, `${where}：顶上是纸人的头`).toBeGreaterThan(0)
    expect(look.moving, `${where}：闲着时头一动不动`).toBe(0)
    expect(look.answer.size, `${where}：回答的字号`).toBe('14px')
    expect(look.answer.width, `${where}：回答占满栏宽`).toBeGreaterThanOrEqual(look.answer.room - 1)
    expect(look.bold, `${where}：加粗看得出来`).toBeGreaterThanOrEqual(600)
    expect(look.dot, `${where}：条目点比正文淡`).not.toBe(look.answer.color)
    expect(look.rightGap.average, `${where}：一行写满再换，右边不空一条`).toBeLessThan(24)
    expect(look.clipped, `${where}：没有字被切掉`).toEqual([])
    expect(look.sendUncovered, `${where}：发送键没被压住`).toBe(true)
    expect(look.process, `${where}：没成的那几步收成一行，写清哪一步`).toMatchObject({ open: false, whole: true })
    expect(look.process.height, `${where}：收起时只有一行高`).toBeLessThanOrEqual(28)
  }
  for (const [locale, scheme] of [['zh-CN', 'light'], ['zh-CN', 'dark'], ['en', 'light'], ['en', 'dark']]) {
    await page.evaluate(([nextLocale, nextScheme]) => {
      localStorage.setItem('nomi:locale:v1', nextLocale)
      localStorage.setItem('nomi-color-scheme', nextScheme)
    }, [locale, scheme])
    await page.reload()
    await switchWorkspace(page, 'creation')
    await ensureAgentPanelOpen(page, `${locale} ${scheme}`, { form: 'dock' })
    await expect(panel.locator('[data-v4-block="assistant"]').filter({ hasText: '下一步要补' })).toBeVisible()
    for (const [key, target] of [['Home', 300], ['default', 390], ['End', 600]]) {
      await handle.focus()
      if (key === 'default') {
        for (let next = 310; next <= target; next += 10) {
          await page.keyboard.press('ArrowLeft')
          await expect.poll(width).toBe(next)
        }
      } else {
        await page.keyboard.press(key)
        await expect.poll(width).toBe(target)
      }
      const where = `${locale}-${scheme}-${target}`
      receipt.looks[where] = await measureLook(panel)
      console.log(`[样子] ${where} ${JSON.stringify(receipt.looks[where])}`)
      await shot(`look-${where}`)
      lookRight(receipt.looks[where], where)
    }
  }
  // 最小的窗口：面板浮在画布上，画布和列表两种视图里发送键都点得到。
  await walk.resizeWindow(MIN_WINDOW.width, MIN_WINDOW.height)
  const draft = 'B2C_FORM_DRAFT: keep the red cup'
  const input = panel.locator(COMPOSER_INPUT)
  for (const view of ['canvas', 'list']) {
    await switchWorkspace(page, 'generation')
    await switchGenerationView(page, view, `最小窗切到 ${view}`)
    await ensureAgentPanelOpen(page, `最小窗 ${view}`)
    if (view === 'list') {
      await expect(page.locator('[data-generation-list]')).toBeVisible()
      await expect(page.locator('[data-generation-canvas-surface]')).toBeHidden()
    }
    const look = await measureLook(panel)
    receipt.looks[`min-${view}`] = look
    console.log(`[样子] min-${view} ${JSON.stringify(look)}`)
    await shot(`look-min-window-${view}`)
    expect(look.sendUncovered, `最小窗 ${view}：发送键没被压住`).toBe(true)
    expect(look.figures, `最小窗 ${view}：顶上还是纸人的头`).toBe(1)
    if (view === 'canvas') {
      await expect(page.locator('[data-canvas-examples]')).toBeVisible()
      await input.fill(draft)
    }
    await expect(input, `最小窗 ${view}：保留未发送的草稿`).toHaveText(draft)
  }
  await switchGenerationView(page, 'canvas', '从列表回到画布')
  await expect(page.locator('[data-canvas-examples]')).toBeVisible()
  await expect(input, '切回画布后草稿仍可继续写').toHaveText(draft)
  await expect(input).toBeEditable()

  expect(walk.fixture.images).toHaveLength(0)
  expect(walk.fixture.videos).toHaveLength(0)

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  const { root: dom } = await cdp.send('DOM.getDocument')
  const { nodeId } = await cdp.send('DOM.querySelector', {
    nodeId: dom.nodeId, selector: '[data-v4-panel] header [class*=font-nomi-display]',
  })
  if (nodeId) receipt.brandFonts = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
  walk.report.form = receipt
} catch (error) { failure = error }
await walk.finish(failure)
