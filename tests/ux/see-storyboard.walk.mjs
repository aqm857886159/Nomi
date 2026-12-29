#!/usr/bin/env node
// 真实用户任务（R13）：**「给我做一条 15 秒的护手霜短片，三个镜头」，话还没说完，左边就一镜一镜长出来；
// 他正在别处写字时，画面一点不动，聊天里有一条点一下就到的指向。**
//
// 2026-12-26 真对话：新项目里说完这句，三镜写完了左边仍是白纸，右边把三镜念了一遍；接着说「第二张改成夜景」，
// 被「两份方案里都有第二镜」拒了一次。12-27 起「左边跟不跟着助手走」只在 workbenchDocumentSlice 判一次：
// 左边空着就打开、边写边长；他在写字、在看别的、在画布或剪辑页，一格不动，只在聊天里留指向。
//
// 五段，每段一个新项目，每段都从屏幕上读一次、从项目存盘里再读一次：
//   ① 空项目说一句：左边自己打开、行数从 1 长到 3；写完三行真格子；再说「第二镜改成夜景」，一次就成。
//   ② 正在纸上写字：写分镜的全程左边没换过，字、光标、滚动都在原处；点指向才到那一份。
//   ③ 窄窗：点指向到那一份，「回到对话」不压着底栏，点它回得来。
//   ④ 在画布页说：不翻页，指向指到那三张卡；分镜表里不多出一份。
//   ⑤ 点「拆成镜头」、一口气写完（不分段）：回执说打开了，左边真的就是那一份；用键盘点「生成」，焦点留在钮上，再按不多发。
//
// 两种偷懒都会红：一律不打开 → ① ⑤ 红；一律抢过去 → ② 红。
// 只有供应商是本机夹具（零额度）；SDK、IPC、渲染层、存盘全是真的。工具参数照真对话的样子写，按真模型的节奏一段段吐。
//
// Run: pnpm run build && node tests/ux/see-storyboard.walk.mjs
import { clickOrFail, DEFAULT_TIMEOUT_MS, expect } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { FIXTURE_APIMART_VENDOR, FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  CANVAS_PANEL, CREATION_PANEL, DOCUMENT, STORYBOARD_PANEL, TOOL_RECEIPT,
  chooseAssistantModel, createRuntimeWalk, hasToolResult, openCanvas, readProject, recorded, sendCanvas, sendCreation, sendStoryboard, waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'
import { backToLibrary, ensureAgentPanelOpen, switchWorkspace } from './_shell.mjs'
import { draftShotIdsOf } from './full-walk/brain.mjs'

const VIDEO_MODEL = `kling-v3@${FIXTURE_APIMART_VENDOR}`
const PROMPTS = [
  '固定微距特写，镜头极缓慢前推。清晨窗边柔光落在浅木色台面上，一只手拧开乳白色铝管护手霜，挤出一道饱满的奶白乳霜落在手背中央。',
  '近景轻柔跟拍，平稳小幅侧移。双手在窗光里交叠，指腹打圈推开乳霜，乳霜化成透亮的水光融进皮肤。',
  '中近景缓慢拉远。她把手举到窗前翻看，光穿过指缝，手背细腻润泽；护手霜立在前景，画面停住。',
]
const NIGHT = '近景轻柔跟拍，平稳小幅侧移。夜里床头一盏暖灯，双手在灯下交叠，指腹打圈推开乳霜，水光映着灯色。'
const shotsOf = (prompts) => prompts.map((prompt, at) => ({ title: `护手霜 ${at + 1}`, prompt, durationSec: 5 }))
const draftArgs = { media: 'video', model: VIDEO_MODEL, aspectRatio: '9:16', shots: shotsOf(PROMPTS) }
/** 真模型写三镜大约十秒；这里压到五秒左右，仍是一小段一小段地到。 */
const PACE = { chunkChars: 6, intervalMs: 60 }

const EDITOR = '[data-storyboard-editor]:visible'
const ROW = (index) => `${EDITOR} [data-storyboard-row="${index}"]`
const POINTER = '[data-v4-block="storyboard-pointer"]'
const RETURN = '[data-node-pointer-return]:visible'

const LOCALE = process.env.NOMI_WALK_LOCALE ?? 'zh-CN'
const IS_EN = LOCALE === 'en'
const walk = await createRuntimeWalk(IS_EN ? 'see-storyboard-en' : 'see-storyboard', { generationProvider: 'apimart', trustFixtureOrigin: true, officialAddress: true })
let win
let projectId
let failure
let turn = 0

const designs = async () => Object.values((await readProject(win, projectId)).payload.storyboardDesignsByDocumentId ?? {}).flat()
const written = async () => (await designs()).filter((design) => design.plan.shots.some((shot) => shot.prompt?.trim()))
/** 存盘里那一份（只许有一份）每镜的提示词。 */
const savedPrompts = async () => {
  const all = await designs()
  return all.length === 1 ? all[0].plan.shots.map((shot) => shot.prompt) : `${all.length} 份方案`
}

async function freshProject() {
  if (projectId) await backToLibrary(win)
  projectId = (await walk.newProject()).projectId
}

/**
 * 从这一刻起，页面里每动一下就记一次：左边是不是分镜表、是哪一份、正在写的有几行、他在哪一页。
 * 只读，不碰任何状态；「全程没换过」要的是每一次，不是最后看一眼。
 */
async function watchLeft() {
  await win.evaluate(() => {
    window.__seeWatch?.observer.disconnect()
    const startedAt = performance.now()
    const seen = []
    const read = () => {
      const editor = [...document.querySelectorAll('[data-storyboard-editor]')].find((item) => item.getClientRects().length > 0)
      const now = {
        editor: editor?.getAttribute('data-storyboard-design') ?? null,
        growing: editor?.querySelectorAll('[data-storyboard-writing-rows] [data-storyboard-row-placeholder]').length ?? 0,
        page: document.querySelector('[data-shell-stage-center] [data-mode][aria-current="page"]')?.getAttribute('data-mode') ?? null,
      }
      const last = seen.at(-1)
      if (!last || last.editor !== now.editor || last.growing !== now.growing || last.page !== now.page) {
        seen.push({ ...now, ms: Math.round(performance.now() - startedAt) })
      }
    }
    read()
    const observer = new MutationObserver(read)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current', 'data-storyboard-design', 'hidden', 'class'] })
    window.__seeWatch = { observer, seen }
  })
}
const seenLeft = () => win.evaluate(() => window.__seeWatch.seen)
/** 这段对话里助手每动一次手，那一步成没成。 */
const steps = (panel) => win.locator(`${panel} ${TOOL_RECEIPT}`).evaluateAll((rows) => rows.map((row) => row.getAttribute('data-status')))

/** 他说一句，助手写三镜，再用一句话收尾。返回：放手让助手开始写、等它写完（带回它读到的回执）。 */
function expectDraft({ label, held = false, pace = PACE }) {
  turn += 1
  const id = `see-${turn}`
  const done = `写好了，都按五秒一镜、竖版来的（${turn}）。`
  const call = { type: 'tool', id, name: 'add_shots', args: draftArgs, ...pace }
  const first = walk.fixture.expectText({ label: `${label}：助手开始写分镜`, reply: held ? { type: 'hold' } : call })
  const second = walk.fixture.expectText({ label: `${label}：写完收尾`, match: (body) => hasToolResult(body, id), reply: { type: 'text', text: done } })
  return {
    started: () => recorded(first.received, `${label}：这句话到了模型那边`),
    write: () => first.release(call),
    async settled(panel) {
      const { body } = await recorded(second.received, `${label}：助手拿到回执`)
      await waitForV4TurnIdle(win, { panel, settledBy: win.locator(panel).getByText(done) })
      expect(await steps(panel), `${label}：助手只动了一次手，一次就成`).toEqual(['output-available'])
      return flattenRequestText(body)
    },
  }
}

/** 写到一半：聊天里已经占着那一行，说写到第几镜，点不动；写完原地换成指到它的那一条。 */
async function expectWritingRow(panel, label) {
  const row = win.locator(`${panel} ${POINTER}`)
  await expect(row, `${label}：聊天里正好一条`).toHaveCount(1)
  await expect(row, `${label}：说写到第几镜`).toContainText(/正在写第 \d 镜|Writing shot \d/)
  await expect(row.locator('button'), `${label}：还没写完，点不动`).toHaveAttribute('aria-disabled', 'true')
}

const promptText = (index) => win.locator(`${ROW(index)} [data-storyboard-prompt-block="true"]`).innerText()
async function expectRows(prompts, label) {
  await expect(win.locator(`${EDITOR} [data-storyboard-row]`), `${label}：左边正好 ${prompts.length} 行`).toHaveCount(prompts.length)
  for (const [at, prompt] of prompts.entries()) {
    await expect.poll(() => promptText(at + 1), { message: `${label}：第 ${at + 1} 行印着这一镜的话`, timeout: DEFAULT_TIMEOUT_MS }).toContain(prompt.slice(0, 40))
  }
  await expect.poll(savedPrompts, { message: `${label}：存盘里只有一份方案，${prompts.length} 镜都在`, timeout: DEFAULT_TIMEOUT_MS }).toEqual(prompts)
}
const toolReceipt = (request, id) => flattenRequestText({ messages: (request.body.messages ?? []).filter((message) => message.role === 'tool' && message.tool_call_id === id) })
const expectThreeRows = (prompts, label) => expectRows(prompts, label)

try {
  ({ win } = await walk.start({ first: true }))
  if (IS_EN) {
    await win.evaluate(() => { localStorage.setItem('nomi:locale:v1', 'en') })
    await win.reload({ waitUntil: 'domcontentloaded' })
  }

  // ── ① 空项目说一句 ───────────────────────────────────────────────────────────────
  await freshProject()
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL, CREATION_PANEL)
  const consent = win.getByRole('button', { name: /^(不分享|Don't share)$/ }).first()
  if (await consent.isVisible().catch(() => false)) await consent.click()
  await walk.snap('1-空项目')
  const blank = expectDraft({ label: '空项目' })
  await watchLeft()
  await sendCreation(win, '给我做一条 15 秒的护手霜短片，三个镜头')
  await expect(win.locator(`${EDITOR} [data-storyboard-writing="true"]`), '还在写，左边已经是分镜表').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await expect(win.locator(`${EDITOR} [data-storyboard-writing-rows] [data-storyboard-row-placeholder]`), '写到第二镜').toHaveCount(2, { timeout: DEFAULT_TIMEOUT_MS })
  await expectWritingRow(STORYBOARD_PANEL, '正在写')
  for (const [selector, what] of [['[data-storyboard-play-all]', '顺播那颗'], ['[data-place-storyboard]', '放到画布那颗'], ['[data-storyboard-batch]', '整批生成那颗']]) {
    await expect(win.locator(`${EDITOR} ${selector}`), `还没有写成的镜头，${what}点不动`).toBeDisabled()
  }
  await walk.snap('1-正在写第二镜')
  const receipt = await blank.settled(STORYBOARD_PANEL)
  await expectThreeRows(PROMPTS, '写完')
  const grew = await seenLeft()
  walk.report.blank = grew
  const counts = grew.map((item) => item.growing).filter((count, at, all) => count > 0 && count !== all[at - 1])
  expect(counts, '一镜一镜长出来，不是写完了一起冒出来').toEqual([1, 2, 3])
  // 起手式落下来换成带方案号的那份，所以号会变一次；他看着的是同一张表，一次也没合上过。
  const opened = grew.map((item) => item.editor).slice(grew.findIndex((item) => item.editor))
  expect(opened, '打开以后一次也没合上').not.toContain(null)
  expect(opened.at(-1), '最后看着的就是存盘里那一份').toBe((await designs())[0].id)
  expect(receipt, '回执告诉助手：他正看着这份，别再念').toContain('open in front of the user')
  await expect(win.locator(`${STORYBOARD_PANEL} ${POINTER}`), '聊天里一条指向').toHaveCount(1)
  // 约价：助手读到的，和那一行「生成」上印的是同一个数。
  const costs = [...receipt.matchAll(/\bcost=([^,;\n)]+)/g)].map((match) => match[1].trim())
  expect(costs, '回执里每镜一个约价').toHaveLength(3)
  const amount = /(约|最多|至少|about|up to|at least)\s*\D?[\d.]+/i
  expect(costs[0], '有公开价的那家，回执里是一个数，不是「价未知」').toMatch(amount)
  const button = win.locator(`${ROW(1)} [data-composer-action="generate"]`)
  await expect(button, '按钮上印的数就是回执里的数').toContainText(costs[0].match(amount)[0], { timeout: DEFAULT_TIMEOUT_MS })
  walk.report.price = { receipt: costs, button: await button.innerText() }
  await walk.snap('1-写完三镜')

  const shotIds = draftShotIdsOf(receipt)
  expect(shotIds, '助手拿得到三镜各自的编号').toHaveLength(3)
  walk.fixture.expectText({ label: '第二镜改夜景：只改这一次', reply: { type: 'tool', id: 'see-night', name: 'update_shots', args: { items: [{ shotId: shotIds[1], prompt: NIGHT }] } } })
  const nightDone = walk.fixture.expectText({ label: '第二镜改夜景：收尾', match: (body) => hasToolResult(body, 'see-night'), reply: { type: 'text', text: '第二镜换成夜里床头灯下了。' } })
  await sendStoryboard(win, '第二镜改成夜景')
  await recorded(nightDone.received, '改完的回执')
  await waitForV4TurnIdle(win, { panel: STORYBOARD_PANEL, settledBy: win.locator(STORYBOARD_PANEL).getByText('第二镜换成夜里床头灯下了。') })
  expect(await steps(STORYBOARD_PANEL), '写三镜、改一镜，各一次就成，没被拒').toEqual(['output-available', 'output-available'])
  await expectThreeRows([PROMPTS[0], NIGHT, PROMPTS[2]], '改夜景')
  await expect(win.locator(`${STORYBOARD_PANEL} ${POINTER}`), '改的是同一份，指向还是那一条').toHaveCount(1)
  await walk.snap('1-第二镜改成夜景')

  // 问价：「这三镜要花多少钱」→ look_at_canvas 返回每镜与合计约价，和生成按钮一致。
  walk.fixture.expectText({ label: '问价：调 look_at_canvas', reply: { type: 'tool', id: 'see-price', name: 'look_at_canvas', args: {} } })
  const priceDone = walk.fixture.expectText({ label: '问价：答出约价', match: (body) => hasToolResult(body, 'see-price'), reply: { type: 'hold' } })
  await sendStoryboard(win, IS_EN ? 'How much do these three shots cost?' : '这三镜要花多少钱')
  const priceReq = await recorded(priceDone.received, '问价拿到 look_at_canvas 回执')
  const priceToolMsg = (priceReq.body.messages ?? []).find((message) => message.role === 'tool' && message.tool_call_id === 'see-price')
  const priceToolText = flattenRequestText({ messages: priceToolMsg ? [priceToolMsg] : [] })
  const priceShotCosts = [...priceToolText.matchAll(/\bcost=([^,;\n)]+)/g)].map((match) => match[1].trim())
  const askedTotal = /镜头合计=([^，,\n)]+)/.exec(priceToolText)?.[1]?.trim() ?? ''
  expect(priceShotCosts, 'look_at_canvas 回执里正好三镜约价').toHaveLength(3)
  expect(askedTotal, 'look_at_canvas 算得出三镜合计约价').toMatch(amount)
  await expect(button, '按钮上印的数和 look_at_canvas 一致').toContainText(priceShotCosts[0].match(amount)[0], { timeout: DEFAULT_TIMEOUT_MS })
  const priceReply = IS_EN ? `These three shots cost ${askedTotal} in total.` : `这三镜一共 ${askedTotal}。`
  priceDone.release({ type: 'text', text: priceReply })
  await waitForV4TurnIdle(win, { panel: STORYBOARD_PANEL, settledBy: win.locator(STORYBOARD_PANEL).getByText(priceReply) })
  walk.report.askedPrice = { total: askedTotal, perShot: priceShotCosts, button: await button.innerText() }
  await walk.snap('1-问价')

  // 挪第二镜到最后：顺序从 [1, 2(夜景), 3] 变成 [1, 3, 2(夜景)]。
  walk.fixture.expectText({ label: '挪第二镜到最后', reply: { type: 'tool', id: 'see-move', name: 'arrange_shots', args: { move: { shotId: shotIds[1], toPosition: 3 } } } })
  const moveDone = walk.fixture.expectText({ label: '挪镜收尾', match: (body) => hasToolResult(body, 'see-move'), reply: { type: 'text', text: IS_EN ? 'Moved shot 2 to the end.' : '已把第二镜挪到最后。' } })
  await sendStoryboard(win, IS_EN ? 'Move shot 2 to the end' : '把第二镜挪到最后')
  walk.report['see-move'] = toolReceipt(await recorded(moveDone.received, '挪镜回执'), 'see-move')
  await waitForV4TurnIdle(win, { panel: STORYBOARD_PANEL, settledBy: win.locator(STORYBOARD_PANEL).getByText(IS_EN ? 'Moved shot 2 to the end.' : '已把第二镜挪到最后。') })
  await expectThreeRows([PROMPTS[0], PROMPTS[2], NIGHT], '挪第二镜到最后')
  await walk.snap('1-挪第二镜到最后')

  // 删第三镜（此时第三位是刚挪过去的 shotIds[1]）：表上少一镜，剩前两镜一字没变。
  walk.fixture.expectText({ label: '删第三镜', reply: { type: 'tool', id: 'see-remove', name: 'arrange_shots', args: { remove: [shotIds[1]] } } })
  const removeDone = walk.fixture.expectText({ label: '删镜收尾', match: (body) => hasToolResult(body, 'see-remove'), reply: { type: 'text', text: IS_EN ? 'Deleted shot 3.' : '已把第三个镜头删掉。' } })
  await sendStoryboard(win, IS_EN ? 'Delete the third shot' : '把第三个镜头删掉')
  walk.report['see-remove'] = toolReceipt(await recorded(removeDone.received, '删镜回执'), 'see-remove')
  await waitForV4TurnIdle(win, { panel: STORYBOARD_PANEL, settledBy: win.locator(STORYBOARD_PANEL).getByText(IS_EN ? 'Deleted shot 3.' : '已把第三个镜头删掉。') })
  await expectRows([PROMPTS[0], PROMPTS[2]], '删第三镜')
  await walk.snap('1-删第三镜')

  // 撤销与重做：在分镜表上按 ⌘Z，刚删掉的第三镜回来；再按 ⌘⇧Z 回到两镜，再接着走后面的复制。
  await win.locator(EDITOR).focus()
  await win.keyboard.press('Meta+z')
  await expectThreeRows([PROMPTS[0], PROMPTS[2], NIGHT], '按 ⌘Z 撤回删第三镜')
  await walk.snap('1-撤回删第三镜')
  await win.keyboard.press('Meta+Shift+z')
  await expectRows([PROMPTS[0], PROMPTS[2]], '按 ⌘⇧Z 重做删第三镜')
  await walk.snap('1-重做删第三镜')

  // 复制第一镜，改成夜景：同回合先复制第一镜拿到新 shotId，再把新镜改成夜景，一次就成（不因未看过被拒）。
  walk.fixture.expectText({ label: '复制第一镜', reply: { type: 'tool', id: 'see-dup', name: 'arrange_shots', args: { duplicate: shotIds[0] } } })
  const dupThenEdit = walk.fixture.expectText({ label: '复制后改夜景', match: (body) => hasToolResult(body, 'see-dup'), reply: { type: 'hold' } })
  const dupDoneText = IS_EN ? 'Duplicated shot 1 and changed the copy to night.' : '已复制第一镜并把新镜改成夜景。'
  const dupDone = walk.fixture.expectText({ label: '复制并改夜景收尾', match: (body) => hasToolResult(body, 'see-dup-night'), reply: { type: 'text', text: dupDoneText } })
  await sendStoryboard(win, IS_EN ? 'Duplicate shot 1 and change the copy to night' : '复制第一镜，改成夜景')
  const dupReceipt = toolReceipt(await recorded(dupThenEdit.received, '复制回执'), 'see-dup')
  walk.report['see-dup'] = dupReceipt
  expect(dupReceipt, '复制第一镜一次就成，不被拒').not.toContain('You have not seen this yet')
  const afterDupIds = draftShotIdsOf(dupReceipt)
  expect(afterDupIds, '复制后共三镜').toHaveLength(3)
  const copyId = afterDupIds[1]
  expect(copyId, '新镜有自己的 shotId').toBeTruthy()
  expect(copyId, '新镜编号不同于原第一镜').not.toBe(shotIds[0])
  dupThenEdit.release({ type: 'tool', id: 'see-dup-night', name: 'update_shots', args: { items: [{ shotId: copyId, prompt: NIGHT }] } })
  const dupNightReceipt = toolReceipt(await recorded(dupDone.received, '复制后改夜景回执'), 'see-dup-night')
  walk.report['see-dup-night'] = dupNightReceipt
  expect(dupNightReceipt, '改新复制的那一镜一次就成，不被拒').not.toContain('You have not seen this yet')
  await waitForV4TurnIdle(win, { panel: STORYBOARD_PANEL, settledBy: win.locator(STORYBOARD_PANEL).getByText(dupDoneText) })
  await expectThreeRows([PROMPTS[0], NIGHT, PROMPTS[2]], '复制第一镜并改成夜景')
  await walk.snap('1-复制第一镜并改夜景')

  // ── ② 正在纸上写字 ───────────────────────────────────────────────────────────────
  await freshProject()
  await clickOrFail(win.locator(`${DOCUMENT} p`).first(), '点进纸里那行灰字（中间摆着三张卡）')
  const lines = Array.from({ length: 40 }, (_, at) => `第 ${at + 1} 段，下午在咖啡馆随手记的，先不管通不通。`)
  for (const line of lines) { await win.keyboard.insertText(line); await win.keyboard.press('Enter') }
  const busy = expectDraft({ label: '正在写字', held: true })
  await sendCreation(win, '给我做一条 15 秒的护手霜短片，三个镜头')
  await busy.started()
  // 说完就回到第十二段，点在哪就从哪接着写（End 键在 Mac 上只滚纸、不移光标，不用它）。
  const paragraph = win.locator(`${DOCUMENT} p`).nth(11)
  await paragraph.scrollIntoViewIfNeeded()
  await paragraph.click()
  const place = () => win.evaluate((selector) => {
    const paper = document.querySelector(selector)
    let scroller = paper
    while (scroller && scroller.scrollHeight <= scroller.clientHeight + 1) scroller = scroller.parentElement
    const selection = window.getSelection()
    return {
      onPaper: paper.contains(document.activeElement), scrollTop: Math.round(scroller?.scrollTop ?? -1),
      line: selection.anchorNode?.textContent ?? '', offset: selection.anchorOffset, collapsed: selection.isCollapsed,
    }
  }, DOCUMENT)
  const before = await place()
  expect(before, '他的光标在第十二段里').toMatchObject({ onPaper: true, line: lines[11], collapsed: true })
  await watchLeft()
  busy.write()
  const extra = '助手在旁边写，我也没停。'
  for (const letter of extra) { await win.keyboard.insertText(letter); await win.waitForTimeout(250) }
  await expectWritingRow(CREATION_PANEL, '他在写字')
  await walk.snap('2-他在写字-助手也在写')
  await busy.settled(CREATION_PANEL)
  expect(await place(), '字接着写进第十二段，光标、滚动都在原处')
    .toEqual({ ...before, line: `${lines[11].slice(0, before.offset)}${extra}${lines[11].slice(before.offset)}`, offset: before.offset + extra.length })
  const still = await seenLeft()
  walk.report.typing = still
  expect(still.map((item) => [item.editor, item.page]), '全程左边没换过').toEqual([[null, 'creation']])
  const pointer = win.locator(`${CREATION_PANEL} ${POINTER} button`)
  await expect(pointer, '聊天里一条指向').toHaveCount(1)
  await walk.snap('2-写完了-指向在聊天里')
  await clickOrFail(pointer, '点那条指向')
  await expectThreeRows(PROMPTS, '点一下就到')
  await walk.snap('2-点一下就到')

  // ── ③ 窄窗 ──────────────────────────────────────────────────────────────────────
  // 窗一窄，聊天自己收起来（没地方停靠）；他点右上角打开，它浮在左边那张表上。
  await walk.resizeWindow(820, 720)
  await expect(win.locator(STORYBOARD_PANEL), '窗窄了，聊天收起来').toBeHidden({ timeout: DEFAULT_TIMEOUT_MS })
  await ensureAgentPanelOpen(win)
  await clickOrFail(win.locator(`${STORYBOARD_PANEL} ${POINTER} button`), '窄窗里点那条指向')
  await expect(win.locator(EDITOR)).toBeVisible()
  const back = win.locator(RETURN)
  await expect(back, '有一颗「回到对话」').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await walk.snap('3-窄窗-点开')
  const [backBox, batchBox] = [await back.boundingBox(), await win.locator(`${EDITOR} [data-storyboard-batch]`).boundingBox()]
  walk.report.narrow = { back: backBox, batch: batchBox }
  expect(backBox.y + backBox.height <= batchBox.y || backBox.x + backBox.width <= batchBox.x || backBox.x >= batchBox.x + batchBox.width,
    '「回到对话」没压着「生成」那条底栏').toBe(true)
  await back.click()
  await expect(win.locator(`${STORYBOARD_PANEL} ${POINTER}`), '回到了刚才那条指向').toBeInViewport()
  await walk.resizeWindow(1440, 900)

  // ── ④ 在画布页说 ─────────────────────────────────────────────────────────────────
  await freshProject()
  await openCanvas(win)
  await watchLeft()
  const canvas = expectDraft({ label: '画布页' })
  await sendCanvas(win, '给我做一条 15 秒的护手霜短片，三个镜头')
  await canvas.settled(CANVAS_PANEL)
  const cards = win.locator(`${CANVAS_PANEL} [data-v4-block="storyboard-drafts"] [data-node-pointer-id]`)
  await expect(cards, '指向三张卡').toHaveCount(3)
  expect((await seenLeft()).map((item) => [item.editor, item.page]), '没翻页').toEqual([[null, 'generation']])
  expect(await written(), '分镜表里不多存一份').toHaveLength(0)
  await walk.snap('4-画布页-指向三张卡')
  const nodeId = await cards.nth(1).getAttribute('data-node-pointer-id')
  await clickOrFail(cards.nth(1), '点第二张')
  await expect(win.locator(`[data-node-id="${nodeId}"]`).first(), '画布上就是那一张').toBeInViewport()

  // ── ⑤ 「拆成镜头」，一口气写完 ──────────────────────────────────────────────────────
  await freshProject()
  await switchWorkspace(win, 'creation', '回创作页')
  await clickOrFail(win.locator(`${DOCUMENT} p`).first(), '点进纸里那行灰字（中间摆着三张卡）')
  await win.keyboard.insertText('清晨她在窗边拧开护手霜，慢慢推开，举起手看了看光。')
  await watchLeft()
  const split = expectDraft({ label: '拆这篇稿子', pace: {} })
  await clickOrFail(win.locator('[data-document-storyboard]:visible'), '点「拆成镜头」')
  const says = await split.settled(STORYBOARD_PANEL)
  await expectThreeRows(PROMPTS, '拆这篇稿子')
  expect(says, '回执说左边开着，左边就真的开着').toContain('open in front of the user')
  walk.report.split = await seenLeft()
  await walk.snap('5-拆成镜头')

  // 就在这份上用键盘点「生成」：真浏览器会把焦点从禁用的钮上拿走，所以这一处只有真窗口量得出来。
  const send = win.locator(`${ROW(1)} [data-composer-action="generate"]`)
  await send.focus()
  await win.keyboard.press('Enter')
  await expect(send, '变成「生成中」').toHaveAttribute('aria-busy', 'true', { timeout: DEFAULT_TIMEOUT_MS })
  await expect.poll(() => walk.fixture.videos.length, { message: '供应商收到这一镜', timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  await expect(send, '焦点还在这颗钮上').toBeFocused()
  await win.keyboard.press('Enter')
  await walk.snap('5-键盘点生成-焦点还在')
  walk.fixture.releaseVideos()
  await expect(win.locator(`${ROW(1)} [data-storyboard-frame="done"]`), '这一镜拍完了').toBeVisible({ timeout: stationTimeout({ operations: 4 }) })
  expect(walk.fixture.videos, '忙的时候再按一下，不多发').toHaveLength(1)

  walk.report.verified = ['left-grows-shot-by-shot-while-writing', 'edit-one-shot-lands-first-try', 'ask-price-matches-button',
    'move-shot-reorders-table-and-save', 'delete-shot-removes-row-and-keeps-others', 'undo-and-redo-assistant-delete-with-shortcuts', 'duplicate-shot-then-edit-first-try', 'typing-is-never-interrupted',
    'pointer-opens-that-plan', 'return-pill-clears-the-bottom-bar', 'canvas-page-stays-and-points-at-cards', 'split-button-receipt-is-true', 'focus-stays-on-generate']
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
