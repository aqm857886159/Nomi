#!/usr/bin/env node
// 「圈一处，说一句」：他点着东西说话，助手看得见他圈的那一块；回话里说到的镜头、片段、第几秒点得到。
//
// 真人任务（真鼠标、真键盘，只有供应商是本机夹具、零额度）：
//   ① 在第 3 镜的图上圈那只杯子、点时间轴第 2 段，写成一句发出去 → 助手收到的画面就是那只杯子那一块，不是整张图。
//      回话里的镜头、片段、第几秒是能点的标签：点片段，那一段亮一下；说到一张画布上没有的卡，只写「不在画布上」、点不动。
//   ② 报价卡开着的时候又圈一块说了一句 → 卡收回、一分钱没花；工具结果只写事实，他那句话是他自己的一条消息，画面跟着，只出现一次。
//   ③ 提问卡开着的时候打字回答 → 同上。
//   ④ 选的模型看不了图 → 发之前就说，旁边「换一个」点了就能换。
//   ⑤ 他点两段说「这两个对调」，助手换完 → 他那句一个字不变，画面换了的那两枚只留名字；点它照旧去那一段现在的位置。
//   ⑥ 他圈过的那一镜后来删了 → 那句话里写「① 镜 03（已删）」、点不动：还没发的那句是，发过的那句是，重开这条片子再看也是。
//   ⑦ 助手还在说话时，他又圈一块说了一句 → 那句先排在输入框上面，里头也是标签、看不到地址；轮到它时画面跟着去。
// ①④ 在 1142×853 的小窗口里再走一遍，① 在英文界面里再走一遍。
//
// 产物（NOMI_WALK_OUT 点名的目录，不点名在系统临时区）：截图；requests/ 里是三条真请求（画面换成大小和指纹）和发出去的那几块画面。
// Run: pnpm run build && node tests/ux/point-and-say.walk.mjs
import fs from 'node:fs'
import path from 'node:path'

import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { clipOf, coffeeFilms, CUP, filmNow, freshTalk, likeness, nodeOf, openFilm, picturesIn, readable, rest, say, send, sentTags, tagsInDraft } from './_pointAndSayScene.mjs'
import { backToLibrary, canvasFitView, setAppLanguage } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { FIXTURE_APIMART_MODEL, FIXTURE_APIMART_VENDOR, FIXTURE_TEXT_MODEL_LABEL, FIXTURE_VENDOR } from './agent-runtime-fixture.mjs'
import {
  APPROVAL_CARD, ASSISTANT_MESSAGE, CANVAS_PANEL, COMPOSER_INPUT, MODEL_POPOVER, QUEUE_ROW, USER_BUBBLE,
  chooseAssistantModel, createRuntimeWalk, hasToolResult, recorded, waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'
import { operationIdOf, toolResultText } from './full-walk/brain.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const LONG = stationTimeout({ operations: 6 })
/** 第 1 镜玻璃壶那一块。 */
const JUG = [0.2, 0.45, 0.75, 0.8]
const WORDS = {
  'zh-CN': {
    ask: [{ area: 3, box: CUP }, ' 调亮一点，再看看 ', { clip: 2 }, ' 接不接得上'], heard: '接不接得上',
    reply: `[镜 03](nomi:canvas/${nodeOf(3)}) 那只杯子偏暗，提亮半档就够。[镜 02](nomi:clip/${clipOf(2)}) 停在 [0:06](nomi:time/6)，液面刚好静下来，接得上。[镜 06](nomi:canvas/coffee-6) 还没做。`,
    settled: '液面刚好静下来',
  },
  en: {
    ask: [{ area: 3, box: CUP }, ' brighten this a little, and check it follows ', { clip: 2 }], heard: 'check it follows',
    reply: `The cup in [Shot 03](nomi:canvas/${nodeOf(3)}) is a bit dark; half a stop is enough. [Shot 02](nomi:clip/${clipOf(2)}) ends at [0:06](nomi:time/6) just as the surface settles, so they cut together. [Shot 06](nomi:canvas/coffee-6) is not made yet.`,
    settled: 'just as the surface settles',
  },
}

const { profileDir, films } = coffeeFilms(['zh-CN', 'en'])
const walk = await createRuntimeWalk('point-and-say', { generationProvider: 'apimart', trustFixtureOrigin: true, profileDir })
const requests = path.join(walk.outputDir, 'requests')
fs.mkdirSync(requests, { recursive: true })
const keep = (name, body) => {
  fs.writeFileSync(path.join(requests, `${name}.json`), JSON.stringify(readable(body), null, 2))
  picturesIn(body.messages).forEach((picture, index) => fs.writeFileSync(path.join(requests, `${name}-${index + 1}.jpg`), picture))
}
const textOf = (message) => (typeof message.content === 'string' ? message.content : message.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n'))
const idle = (win, text) => waitForV4TurnIdle(win, { panel: CANVAS_PANEL, settledBy: win.locator(CANVAS_PANEL).getByText(text, { exact: false }).first() })

/** 圈的那一块真的发出去了：画面像他圈的那一块，不像整张图。 */
async function sentTheArea(picture, shot, url, step) {
  const [x, y, width, height] = /box=([^&]+)/.exec(url)[1].split(',').map(Number)
  const { area, whole } = likeness(picture, shot, { x, y, width, height })
  console.log(`  ${step}：发出去的画面和他圈的那一块差 ${area.toFixed(1)}，和整张图差 ${whole.toFixed(1)}（0–255）`)
  expect(area, `${step}：发出去的就是他圈的那一块`).toBeLessThan(4)
  expect(whole, `${step}：不是整张图`).toBeGreaterThan(area * 4)
}

/** ① 圈一块、点一段，说一句；回话里能点。 */
async function pointAndReply(win, locale, label, { exportRequest = false } = {}) {
  const words = WORDS[locale]
  await say(win, words.ask)
  const [area] = await tagsInDraft(win)
  await rest(win)
  await walk.snap(`${label}-point`)
  const asked = walk.fixture.expectText({ label: `${label}：助手收到他指的那几样`, reply: { type: 'text', text: words.reply } })
  await send(win)
  const { body } = await recorded(asked.received, `${label}：那句话发给助手`)
  if (exportRequest) keep('1-circled-and-said', body)
  const said = body.messages.at(-1)
  expect(textOf(said), `${label}：话里写着 ①②，不带内部地址`).toMatch(/①.*②/s)
  const pictures = picturesIn([said])
  expect(pictures, `${label}：圈的那一块和那一段的画面都附上了`).toHaveLength(2)
  await sentTheArea(pictures[0], 3, area, label)

  await idle(win, words.settled)
  const reply = win.locator(`${CANVAS_PANEL} ${ASSISTANT_MESSAGE}`).last()
  const tag = (kind, nth = 0) => reply.locator(`[data-thing-tag="${kind}"]`).nth(nth)
  await expect(reply.locator('[data-thing-tag]'), `${label}：回话里四样都是标签`).toHaveCount(4)
  await expect(tag('node', 1), `${label}：画布上没有的那张卡照实说`).toContainText(uiText(locale, 'agentPanelV4.pointing.notOnCanvas'))
  await expect(tag('node', 1).getByRole('button').first(), `${label}：没有的那张卡点不动`).toBeDisabled()
  expect(await win.locator(CANVAS_PANEL).innerText(), `${label}：面板上看不到内部地址`).not.toContain('nomi:')
  await expect(win.locator(`${CANVAS_PANEL} ${USER_BUBBLE}`).last().locator('[data-thing-tag]'), `${label}：他那句话里两枚标签还在`).toHaveCount(2)
  await clickOrFail(tag('clip').getByRole('button').first(), `${label}：点回话里的那一段`)
  await expect(win.locator(`[data-testid="timeline-clip"][data-clip-id="${clipOf(2)}"] [data-glow="flash"]`).first(), `${label}：时间轴上那一段亮一下`).toBeVisible()
  await rest(win)
  await walk.snap(`${label}-reply`)
  await clickOrFail(tag('node').getByRole('button').first(), `${label}：点回话里的那一镜`)
  await expect(tag('node'), `${label}：点到的那一枚也亮一下`).toHaveAttribute('data-flash', 'true')
}

/** ② 报价卡开着，他又圈一块说了一句。 */
async function pointWhilePriced(win) {
  const card = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}[data-kind="spend"]`).first()
  walk.fixture.expectText({ label: '助手接着第 5 镜起一镜草稿', reply: { type: 'tool', id: 'add-6', name: 'add_shots', args: {
    media: 'image', model: `${FIXTURE_APIMART_MODEL}@${FIXTURE_APIMART_VENDOR}`, shots: [{ title: '杯子放回窗台', prompt: '空杯子放回窗台，晨光' }],
  } } })
  walk.fixture.respond({
    label: '助手把这一镜摆上报价卡', match: (body) => hasToolResult(body, 'add-6') && !hasToolResult(body, 'price-6'),
    reply: (body) => ({ type: 'tool', id: 'price-6', name: 'generate', args: { operationId: operationIdOf(toolResultText(body, 'add-6')) } }),
  })
  const told = walk.fixture.expectText({
    label: '卡收回以后，他那句话到助手手里', match: (body) => hasToolResult(body, 'price-6'),
    reply: { type: 'text', text: '好，新的这一镜先不出。' },
  })
  await say(win, ['接着 ', { card: 5 }, ' 再加一镜：杯子放回窗台'])
  await rest(win)
  await send(win)
  await expect(card, '报价卡出现').toBeVisible({ timeout: LONG })
  const probe = await proveProbe(card, '报价卡')
  await say(win, [{ area: 1, box: JUG }, ' 这块也调亮'])
  const [area] = await tagsInDraft(win)
  await rest(win)
  await walk.snap('zh-priced-card-and-point')
  await send(win)
  const { body } = await recorded(told.received, '他那句话到助手手里', LONG)
  keep('2-circled-while-priced', body)
  const [result, said] = body.messages.slice(-2)
  expect(result.role, '先是那张卡的结果').toBe('tool')
  expect(textOf(result), '结果只写事实').toContain('He did not decide on the priced card')
  expect(textOf(result), '结果里不抄他的话').not.toContain('这块也调亮')
  expect(said.role, '后面跟着他自己的那条消息').toBe('user')
  expect(JSON.stringify(body.messages).split('这块也调亮'), '他的话只出现一次').toHaveLength(2)
  expect(picturesIn([said]), '画面跟着他那句话').toHaveLength(1)
  await sentTheArea(picturesIn([said])[0], 1, area, '报价卡开着时圈的')
  await idle(win, '新的这一镜先不出')
  await expectAbsent(card, { provenBy: probe, message: '报价卡收回了' }, LONG)
  expect(walk.fixture.images, '一张都没去生成').toHaveLength(0)
}

/** ③ 提问卡开着，他打字回答。 */
async function typeAnswer(win) {
  const answer = '给每天自己冲咖啡的人'
  walk.fixture.expectText({ label: '助手问一句', reply: { type: 'tool', id: 'ask-who', name: 'ask_user', args: { questions: [{ question: '这条片子给谁看？' }] } } })
  const told = walk.fixture.expectText({ label: '他打的字到助手手里', match: (body) => hasToolResult(body, 'ask-who'), reply: { type: 'text', text: '好，按他们的早晨来写。' } })
  await say(win, ['字幕怎么写'])
  await send(win)
  await expect(win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}[data-kind="question"]`).first(), '提问卡出现').toBeVisible({ timeout: LONG })
  await say(win, [answer])
  await walk.snap('zh-question-card-and-typing')
  await send(win)
  const { body } = await recorded(told.received, '他打的字到助手手里', LONG)
  keep('3-typed-the-answer', body)
  const [result, said] = body.messages.slice(-2)
  expect([result.role, said.role], '先是那张卡的结果，后面是他自己的消息').toEqual(['tool', 'user'])
  expect(textOf(result), '结果里不抄他的话').not.toContain(answer)
  expect(JSON.stringify(body.messages).split(answer), '他的话只出现一次').toHaveLength(2)
  await idle(win, '按他们的早晨来写')
}

/** ⑤ 两段对调：片子变了，他说出去的那句不变。 */
async function swapAndStillAsSaid(win) {
  const swap = (id, shot, from, after) => walk.fixture.expectText({
    label: `助手把第 ${from} 镜换进第 ${shot} 段`, match: (body) => !after || hasToolResult(body, after),
    reply: { type: 'tool', id, name: 'swap_clip_media', args: { clipId: clipOf(shot), sourceId: nodeOf(from) } },
  })
  swap('swap-1', 1, 4)
  swap('swap-4', 4, 1, 'swap-1')
  walk.fixture.expectText({ label: '两段都换好了', match: (body) => hasToolResult(body, 'swap-4'), reply: { type: 'text', text: `[第一段](nomi:clip/${clipOf(1)}) 和 [第四段](nomi:clip/${clipOf(4)}) 换好了。` } })
  await say(win, [{ clip: 1 }, ' 和 ', { clip: 4 }, ' 这两个对调'])
  await rest(win)
  await send(win)
  const said = win.locator(`${CANVAS_PANEL} ${USER_BUBBLE}`).last().locator('[data-thing-tag]')
  await expect(said, '他那句话里两枚标签').toHaveCount(2)
  const probe = await proveProbe(said.locator('img').first(), '发出去那一刻的小图')
  const asSent = await sentTags(win)
  await idle(win, '换好了')
  await expect.poll(async () => (await filmNow(win)).cut.map((clip) => clip.holds), { message: '时间轴上两段的画面真的对调了' }).toEqual([4, 2, 3, 1, 5].map(nodeOf))
  expect(await sentTags(win), '他说出去的那句一个字都没变').toEqual(asSent)
  await expectAbsent(said.locator('img'), { provenBy: probe, message: '那两段装的已经不是当时那张，不拿现在的画面顶上' })
  await rest(win)
  await walk.snap('zh-swapped-and-still-as-said')
  await clickOrFail(said.first().getByRole('button').first(), '点他那句话里的第一枚')
  await expect(win.locator(`[data-testid="timeline-clip"][data-clip-id="${clipOf(1)}"] [data-glow="flash"]`).first(), '照旧去那一段现在的位置').toBeVisible()
  walk.report.sentTags = asSent
}

/** ⑦ 助手还在说话，他又圈一块说了一句。 */
async function pointWhileBusy(win) {
  const busy = walk.fixture.expectText({ label: '助手说到一半', reply: { type: 'hold', text: '我先看开头这几镜。' } })
  await say(win, ['先看看开头'])
  await send(win)
  await recorded(busy.received, '助手开始说')
  await say(win, [{ area: 3, box: CUP }, ' 这块也调亮'])
  const [area] = await tagsInDraft(win)
  await rest(win)
  await send(win)
  const row = win.locator(`${CANVAS_PANEL} ${QUEUE_ROW}`)
  await expect(row, '那句排在输入框上面').toHaveCount(1)
  await expect(row.locator('[data-thing-tag="area"]'), '排着队也是同一枚标签').toContainText(uiTextWith('zh-CN', 'generationList.shot', { index: '03' }))
  expect(await row.innerText(), '看不到内部地址').not.toMatch(/nomi|asset|@\[/)
  await walk.snap('zh-waiting-its-turn')
  const probe = await proveProbe(row, '排着的那句')
  const told = walk.fixture.expectText({ label: '轮到那句话', reply: { type: 'text', text: '好，杯子也提亮。' } })
  busy.release({ type: 'text', text: '看完了。' })
  const { body } = await recorded(told.received, '轮到那句话', LONG)
  const said = body.messages.at(-1)
  expect(textOf(said), '那句话到了助手手里').toContain('这块也调亮')
  await sentTheArea(picturesIn([said])[0], 3, area, '排过队的那一块')
  await idle(win, '杯子也提亮')
  await expectAbsent(row, { provenBy: probe, message: '说出去了就不再排着' })
}

/** ④ 选的模型看不了图。 */
async function cannotSee(win, label) {
  const notice = win.locator(`${CANVAS_PANEL} [data-v4-block="model-cannot-see"]`)
  await chooseAssistantModel(win, 'Text only', CANVAS_PANEL)
  await say(win, [{ area: 3, box: CUP }, ' 调亮'])
  await rest(win)
  await expect(notice, `${label}：发之前就说看不了图`).toBeVisible()
  await walk.snap(`${label}-model-cannot-see`)
  await clickOrFail(notice.getByRole('button', { name: uiText('zh-CN', 'agentPanelV4.pointing.switchModel') }), '换一个')
  await expect(win.locator(`${CANVAS_PANEL} ${MODEL_POPOVER}`), `${label}：点了就能换`).toBeVisible()
  const probe = await proveProbe(notice, '看不了图那一行')
  await win.keyboard.press('Escape')
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL, CANVAS_PANEL)
  await expectAbsent(notice, { provenBy: probe, message: `${label}：换了看得见图的模型，那一行就没了` })
  expect(await tagsInDraft(win), `${label}：换模型不丢他写的那句`).toHaveLength(1)
}

/** ⑥ 选中他圈过的第 3 镜，按删除键；`tags` 是圈过它的那句话里的标签。 */
async function deleteWhatHeCircled(win, tags, locale, label) {
  await canvasFitView(win)
  await clickOrFail(win.locator(`.react-flow__node[data-id="${nodeOf(3)}"]`), `${label}：选中第 3 镜`)
  await win.keyboard.press('Delete')
  await expect.poll(async () => nodeOf(3) in (await filmNow(win)).cards, { message: `${label}：第 3 镜删掉了` }).toBe(false)
  await stillNamed(tags, locale, label)
  await rest(win)
  await walk.snap(`${label}-deleted`)
}
async function stillNamed(tags, locale, label) {
  await expect(tags.first(), `${label}：认得出圈的是哪一镜`).toContainText(uiTextWith(locale, 'generationList.shot', { index: '03' }))
  await expect(tags.first(), `${label}：说它删了`).toContainText(uiText(locale, 'agentPanelV4.pointing.deleted'))
  await expect(tags.first().getByRole('button').first(), `${label}：点不动`).toBeDisabled()
}

let failure
try {
  const { win } = await walk.start({ first: true })
  await win.evaluate(({ vendorKey }) => {
    window.nomiDesktop.modelCatalog.upsertModel({ vendorKey, modelKey: 'text-only', labelZh: 'Text only', kind: 'text', enabled: true, published: true, meta: { supportsImageInput: false } })
    window.dispatchEvent(new Event('nomi-model-catalog-changed'))
  }, { vendorKey: FIXTURE_VENDOR })
  await walk.resizeWindow(1440, 900)
  const zh = films['zh-CN']
  walk.report.projectId = zh.id
  walk.report.projectRoot = zh.root
  await openFilm(win, zh)
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL, CANVAS_PANEL)
  const unmoved = async (since) => expect(await filmNow(win), '说了这么多，原来的五张和时间轴一样没动').toMatchObject(since)
  let before = await filmNow(win)
  await pointAndReply(win, 'zh-CN', 'zh', { exportRequest: true })
  await freshTalk(win)
  await pointWhilePriced(win)
  await freshTalk(win)
  await typeAnswer(win)
  await freshTalk(win)
  await pointWhileBusy(win)
  // 多出来的只有助手起的那张草稿。
  await unmoved(before)
  await freshTalk(win)
  await swapAndStillAsSaid(win)
  before = await filmNow(win)

  await walk.resizeWindow(1142, 853)
  await freshTalk(win)
  await pointAndReply(win, 'zh-CN', 'zh-1142x853')
  await freshTalk(win)
  await cannotSee(win, 'zh-1142x853')
  await unmoved(before)
  await deleteWhatHeCircled(win, win.locator(`${CANVAS_PANEL} ${COMPOSER_INPUT} [data-thing-tag]`), 'zh-CN', 'zh-1142x853-not-sent-yet')

  await walk.resizeWindow(1440, 900)
  await backToLibrary(win)
  await setAppLanguage(win, 'en')
  await openFilm(win, films.en)
  await pointAndReply(win, 'en', 'en')
  const said = win.locator(`${CANVAS_PANEL} ${USER_BUBBLE}`).last().locator('[data-thing-tag]')
  await deleteWhatHeCircled(win, said, 'en', 'en')
  await backToLibrary(win)
  await openFilm(win, films.en)
  await stillNamed(said, 'en', '重开这条片子')
  walk.report.verified = ['the-area-he-circled-is-what-the-assistant-sees', 'replies-name-things-you-can-click', 'typing-while-a-card-waits-is-his-own-message', 'a-model-that-cannot-see-says-so-first', 'what-he-said-does-not-change-when-the-film-does', 'what-he-says-while-it-is-busy-waits-with-the-same-tags', 'a-deleted-shot-is-still-named-where-he-circled-it']
} catch (error) {
  failure = error
  process.exitCode = 1
  const last = walk.fixture.requests.at(-1)?.body
  if (last?.messages) keep('last-before-failure', last)
} finally {
  await walk.finish(failure)
}
