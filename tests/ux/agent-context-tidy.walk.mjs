#!/usr/bin/env node
// 聊得久了：看得见装了多少，能自己整理，能定什么时候整理。真 Electron + 本机回环的假供应商，不花钱。
// 走的是一个人拍 20 秒短片时真会走的一路：聊着看圈 → 说到一半叫停 → 改成「不自动」→ 聊满 → 按发送被接住、草稿还在 →
// 第一次没整理成 → 重试成了 → 改要点里的一句 → 接着聊 → 关掉重开还是他改的 → 改回自动，到线自己整理，他改的那句还在。
import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import { COMPOSER, COMPOSER_INPUT, COMPOSER_MODEL, COMPOSER_SEND, CONTEXT_RING, CREATION_PANEL, chooseAssistantModel,
  createRuntimeWalk, expandResidentPanel, expectComposerText, recorded, sendCreation, waitForV4TurnIdle } from './agent-runtime-walk-support.mjs'
import { readLaneTranscripts } from './agent-lane-observer.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { switchWorkspace } from './_shell.mjs'

const RING = `${CREATION_PANEL} ${CONTEXT_RING}`
const DETAILS = '[data-v4-block="context"]'
const TIDY_NOW = '[data-v4-control="tidy-now"]'
const TIDIED = `${CREATION_PANEL} [data-v4-block="tidied"]`
const NOTES_INPUT = '[data-v4-control="notes-input"]'
const FULL = `${CREATION_PANEL} [data-v4-block="context-full"]`
const FAILED = `${CREATION_PANEL} [data-v4-block="context-failed"]`
const TIDYING = `${CREATION_PANEL} [data-v4-block="tidying"]`

const ENDING = '结尾不要字幕，让灯自己灭。'
const EDITED = '结尾留一句字幕「慢一点」，再让灯灭。'
const NOTES = `**这条片子**\n- 20 秒，雨夜的咖啡馆，一个人把最后一盏灯关掉\n- ${ENDING}\n\n**还没定**\n- 开头要不要先给两秒雨声`
const isSummary = (body) => /<conversation>|# Conversation/.test(flattenRequestText(body))
/** 助手写的一整场分镜，约 9,000 个字：聊满靠的是这种长回答，不是假数字。 */
const scene = (name) => `${name}\n\n${Array.from({ length: 80 }, (_, shot) =>
  `镜 ${shot + 1}：${['推近', '横移', '俯拍', '手持跟拍', '固定'][shot % 5]}，${3 + (shot % 4)} 秒。${name}里的雨打在招牌上，暖黄的灯从门缝里漏出来，她把第 ${shot + 1} 只杯子倒扣在吧台，抬头看了一眼街对面，声音只留雨和远处的电车。`).join('\n\n')}`

const walk = await createRuntimeWalk('context-tidy', { contextWindow: 64_000 })
let failure
try {
  let { win } = await walk.start({ first: true })
  const { projectId, projectRoot, name } = await walk.newProject()
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL)
  await clickOrFail(win.locator(`${CREATION_PANEL} ${COMPOSER_MODEL}`), '收起模型设置')
  walk.fixture.respond({ label: 'write notes', match: isSummary, reply: { type: 'text', text: NOTES } })

  const percent = async () => Number(await win.locator(RING).getAttribute('data-context-percent'))
  const talk = async (text, answer) => {
    const turn = walk.fixture.expectText({ label: text, match: (body) => !isSummary(body) && flattenRequestText(body).includes(text), reply: { type: 'text', text: answer } })
    await sendCreation(win, text)
    const request = await recorded(turn.received, text)
    await waitForV4TurnIdle(win, { panel: CREATION_PANEL, settledBy: win.locator(CREATION_PANEL).getByText(answer.split('\n')[0], { exact: true }).last() })
    return flattenRequestText(request.body)
  }
  const openDetails = async () => {
    if (!await win.locator(DETAILS).isVisible()) await clickOrFail(win.locator(RING), '工具行里的圈')
    await expect(win.locator(DETAILS)).toBeVisible()
  }
  const chooseTidyAt = async (key) => {
    await openDetails()
    await clickOrFail(win.locator(DETAILS).getByRole('radio', { name: key === 'off' ? uiText('zh-CN', 'agentPanelV4.tidyNever') : key }), `装到多少自动整理：${key}`)
    await win.keyboard.press('Escape')
    await expect(win.locator(DETAILS)).toBeHidden()
  }
  /** 重新载入以后落在「生成」区、助手收着：回到创作区，把助手点开。 */
  const backToTalk = async () => {
    await switchWorkspace(win, 'creation')
    await expandResidentPanel(win)
    await expect(win.locator(RING)).toBeVisible()
  }
  /** 中英 × 亮暗各看一遍同一个地方。 */
  const looks = async (label, prepare) => {
    for (const locale of ['zh-CN', 'en']) {
      for (const scheme of ['light', 'dark']) {
        await win.evaluate(([language, look]) => { localStorage.setItem('nomi:locale:v1', language); localStorage.setItem('nomi-color-scheme', look) }, [locale, scheme])
        await win.reload({ waitUntil: 'domcontentloaded' })
        await backToTalk()
        await prepare()
        await walk.snap(`${label}-${locale}-${scheme}`)
      }
    }
    await win.evaluate(() => { localStorage.setItem('nomi:locale:v1', 'zh-CN'); localStorage.setItem('nomi-color-scheme', 'light') })
    await win.reload({ waitUntil: 'domcontentloaded' })
    await backToTalk()
  }

  // ① 聊过一轮：圈有数，点开三类和两个选择都在。
  await talk('先写第一场：雨夜关店。', scene('第一场'))
  await expect.poll(percent).toBeGreaterThan(0)
  await walk.snap('ring-after-first-reply')
  await openDetails()
  await walk.snap('details')
  await win.keyboard.press('Escape')

  // ② 说到一半叫停：那条没报用量，数接着上一次量到的走，不归零。
  const before = await percent()
  const held = walk.fixture.expectText({ label: 'held reply', match: (body) => flattenRequestText(body).includes('第二场先想想'), reply: { type: 'hold', text: '第二场可以从电车声开始' } })
  await sendCreation(win, '第二场先想想。')
  await recorded(held.received, 'held reply')
  await expect(win.locator(CREATION_PANEL)).toContainText('第二场可以从电车声开始')
  await clickOrFail(win.locator(`${CREATION_PANEL} ${COMPOSER}[data-mode="running"] ${COMPOSER_SEND}`), '停止当前回答')
  await expect(win.locator(`${CREATION_PANEL} ${COMPOSER}`)).toHaveAttribute('data-mode', 'idle')
  await expect.poll(percent).toBeGreaterThanOrEqual(before)

  // ③ 改成不自动，一直聊到满：助手自己不整理，先说。
  await chooseTidyAt('off')
  let scenes = 1
  while (await win.locator(RING).getAttribute('data-context-full') !== 'true' && scenes < 9) {
    const seen = await percent()
    scenes += 1
    await talk(`写第 ${scenes} 场。`, scene(`第 ${scenes} 场`))
    await expect.poll(percent, { message: '回完话，圈里的数跟着长' }).toBeGreaterThan(seen)
  }
  const DRAFT = '最后一场换成早晨。'
  await win.locator(`${CREATION_PANEL} ${COMPOSER_INPUT}`).fill(DRAFT)
  const fullShows = await proveProbe(win.locator(FULL), '不自动、聊满了、框里有话没发，会说')
  await expect(win.locator(RING)).toHaveAttribute('data-context-full', 'true')
  walk.report.scenesUntilFull = scenes
  walk.report.percentWhenFull = await percent()
  await walk.snap('full')

  // ④ 装满还按发送：话留在框里，弹窗自己打开、光标停在「现在整理」；弹窗里在说同一件事，黄字先收起来。
  const pressSendWhileFull = async () => {
    await win.locator(`${CREATION_PANEL} ${COMPOSER_INPUT}`).fill(DRAFT)
    await clickOrFail(win.locator(`${CREATION_PANEL} ${COMPOSER_SEND}[data-v4-send-intent="send"]`), '装满了按发送')
    await expect(win.locator(DETAILS)).toBeVisible()
    await expect(win.locator(`${DETAILS} ${TIDY_NOW}`)).toBeFocused()
    await expect(win.locator(`${DETAILS} [data-v4-context-held]`)).toBeVisible()
    await expect(win.locator(`${CREATION_PANEL} ${COMPOSER_SEND}`)).toBeDisabled()
    await expect(win.locator(FULL)).toBeHidden()
    await expectComposerText(win.locator(`${CREATION_PANEL} ${COMPOSER_INPUT}`), DRAFT)
  }
  const requestsWhenFull = walk.fixture.requests.length
  await looks('full-send', pressSendWhileFull)
  await pressSendWhileFull()
  await win.keyboard.press('Escape')
  await expect(win.locator(FULL)).toBeVisible()
  expect(walk.fixture.requests.length, '装满了没有往外发').toBe(requestsWhenFull)

  // ⑤ 第一次没整理成：原话和草稿都在，说得出来；再点一次就成了，过程里看得见在做什么。
  walk.fixture.expectText({ label: 'notes refused', match: isSummary, reply: { type: 'http-error', status: 400, json: { error: { message: 'bad request' } } } })
  await openDetails()
  await clickOrFail(win.locator(`${DETAILS} ${TIDY_NOW}`), '第一次点整理')
  await expect(win.locator(FAILED)).toBeVisible()
  await expect(win.locator(`${CREATION_PANEL} [data-v4-header-status]`), '头像说的和下面红字是一回事').toHaveAttribute('data-v4-header-status', 'failed')
  await expectComposerText(win.locator(`${CREATION_PANEL} ${COMPOSER_INPUT}`), DRAFT)
  await walk.snap('tidy-failed')
  const slow = walk.fixture.expectText({ label: 'notes held', match: isSummary, reply: { type: 'hold' } })
  await openDetails()
  await clickOrFail(win.locator(`${DETAILS} ${TIDY_NOW}`), '重试整理')
  await recorded(slow.received, 'notes held')
  await expect(win.locator(TIDYING)).toBeVisible()
  await walk.snap('tidying')
  slow.release({ type: 'text', text: NOTES })
  await expect(win.locator(TIDIED)).toBeVisible()
  await expect(win.locator(FULL)).toBeHidden()
  walk.report.percentAfterTidy = await percent()
  expect(walk.report.percentAfterTidy).toBeLessThan(walk.report.percentWhenFull)
  await expectComposerText(win.locator(`${CREATION_PANEL} ${COMPOSER_INPUT}`), DRAFT)
  await walk.snap('tidied')

  // ⑥ 点开要点，改一句，存上。
  const openNotes = async () => {
    const tidied = win.locator(TIDIED).last()
    if (!await tidied.locator('[data-v4-control="notes-edit"]').isVisible()) await clickOrFail(tidied.locator('summary'), '整理成的要点')
    await tidied.scrollIntoViewIfNeeded()
  }
  await openNotes()
  await walk.snap('notes-open')
  const editNotes = async () => {
    await openNotes()
    await clickOrFail(win.locator(TIDIED).last().locator('[data-v4-control="notes-edit"]'), '要点上的铅笔')
    await expect(win.locator(NOTES_INPUT)).toBeFocused()
  }
  await looks('notes-editing', editNotes)
  await editNotes()
  const text = await win.locator(NOTES_INPUT).inputValue()
  expect(text, '框里只有要点，没有给助手看的字').toBe(NOTES)
  await win.locator(NOTES_INPUT).fill(text.replaceAll(ENDING, EDITED))
  await clickOrFail(win.locator('[data-v4-control="notes-save"]'), '保存要点')
  await expect(win.locator(NOTES_INPUT)).toBeHidden()
  await expect(win.locator(TIDIED).last()).toContainText(EDITED)

  // ⑦ 接着聊，助手拿到的是他改过的那份；关掉软件重开，还是那份。
  const sent = await talk('接着写第一镜。', '好，第一镜从雨声开始。')
  expect(sent).toContain(EDITED)
  expect(sent).not.toContain(ENDING)
  await walk.stopApp()
  ;({ win } = await walk.start())
  const card = win.locator('[data-project-card="true"]').filter({ hasText: name })
  await expect(card).toBeVisible()
  await card.hover()
  await clickOrFail(card.getByRole('button', { name: /继续创作/ }), '重开以后继续创作')
  await win.waitForFunction((id) => location.href.includes(`projectId=${encodeURIComponent(id)}`), projectId)
  await backToTalk()
  await openNotes()
  await expect(win.locator(TIDIED).last()).toContainText(EDITED)

  // ⑧ 改回自动，接着聊到线：不用他动手，自己整理好了，他改的那句还在。
  const tidiedTimes = () => readLaneTranscripts(projectRoot)[0].entries.filter((entry) => entry.type === 'compaction').length
  const already = tidiedTimes()
  await chooseTidyAt('80%')
  let more = 0
  while (tidiedTimes() === already && more < 9) { more += 1; await talk(`再写一场备用的，第 ${more} 版。`, scene(`备用第 ${more} 版`)) }
  expect(tidiedTimes(), '到线自己整理').toBeGreaterThan(already)
  await expectAbsent(win.locator(FULL), { provenBy: fullShows, message: '自动的从来不拦他' })
  const afterAuto = await talk('就用第一版。', '好，就用第一版。')
  expect(afterAuto).toContain(EDITED)
  walk.report.percentAfterAuto = await percent()
  await openNotes()
  await expect(win.locator(TIDIED).last()).toContainText(EDITED)
  await walk.snap('auto-tidied-keeps-his-edit')
  walk.report.verified = ['ring-after-talking', 'percent-kept-after-stop', 'full-keeps-draft-and-opens-details', 'failed-then-retry',
    'edited-notes-reach-model', 'edited-notes-survive-restart', 'auto-tidy-keeps-his-edit']
} catch (error) { failure = error; process.exitCode = 1 }
finally { await walk.finish(failure) }
