#!/usr/bin/env node
// 「重做一张」：他指着一镜已经有图的说重做，助手照样报价，他点了头才再出一张，原来那张留作上一版。
//
// 真人任务（真鼠标、真键盘，只有供应商是本机夹具、零额度）。一条七镜咖啡广告：五镜有图，后两镜还没出。
//   ① 点着第 4 镜说「重做一张」→ 报价卡上就这一张；点头之前一次都没发；点了头发一张，新的在上面，原来那张翻得回去，片子里还是原来那段。
//   ② 「1 到 7 镜出一下」，没说重做 → 报价卡上只有没图的两镜，助手知道另外五镜为什么没出。
//   ③ 点着有图的第 2 镜，助手忘了写「再出一版」→ 一张不出，也不弹卡；结果里说得出是哪一镜、要重做怎么写。
//   ④ 「把剩下的都出了」→ 报价卡上只有那两镜，点头就出两张，有图的五镜一张没动。
//   ⑤ 「直接生成」档没有报价卡：没写「再出一版」照样一张不发；写了，只发那一张。
// ① 在英文界面里再走一遍。
//
// Run: pnpm run build && node tests/ux/remake-a-finished-shot.walk.mjs
import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { clipOf, coffeeFilms, DESIGN_ID, filmNow, freshTalk, nodeOf, openFilm, rest, say, send, SILL } from './_pointAndSayScene.mjs'
import { backToLibrary, canvasFitView, canvasZoomInAboveDetailLine, setAppLanguage } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { FIXTURE_TEXT_MODEL_LABEL } from './agent-runtime-fixture.mjs'
import { ASSISTANT_MESSAGE, CANVAS_PANEL, chooseAssistantModel, createRuntimeWalk, switchToDirectTier } from './agent-runtime-walk-support.mjs'
import { scriptTurn, standingBackgroundResponders } from './full-walk/brain.mjs'

const LONG = stationTimeout({ operations: 6 })
const HAVE_PICTURES = [1, 2, 3, 4, 5].map(nodeOf)
/** 「剩下的」：没图的两镜，和第 7 镜要先出的那张参考卡。 */
const THE_REST = [SILL['zh-CN'], '镜 6 · 合上电脑', '镜 7 · 杯子放回窗台']
const WORDS = {
  'zh-CN': { redo: ' 重做一张', redone: '新的一张好了，原来那张还在。', four: '第一口' },
  en: { redo: ' regenerate this one', redone: 'The new take is in; the old one is still there.', four: 'First sip' },
}

const { profileDir, films } = coffeeFilms(['zh-CN', 'en'], { unshot: true })
const walk = await createRuntimeWalk('remake-a-finished-shot', { generationProvider: 'apimart', trustFixtureOrigin: true, profileDir })
standingBackgroundResponders(walk.fixture)
const sentPrompts = (from = 0) => walk.fixture.images.slice(from).map((record) => String(record.body?.prompt ?? ''))

/** 他说一句，助手照剧本叫一次 `generate`；`about` = 这一步在走查里叫什么。 */
async function ask(win, label, parts, args, answer) {
  const said = parts.filter((part) => typeof part === 'string').at(-1).trim()
  const turn = scriptTurn(walk.fixture, { label, marker: said, steps: [{ name: 'generate', args }, { text: answer }] })
  await say(win, parts)
  await rest(win)
  await send(win)
  return { ...turn, result: async () => (await turn.done).previous }
}

const quoteOf = (win) => win.locator('[data-spend-confirm-dialog]').first()
/** 报价卡上列的每一行；只有一张时没有清单，卡上的字里写着是哪一镜。 */
const quoted = (quote) => quote.locator('[data-v4-block="plan-rows"] input[type="checkbox"]').evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label')))

/** ① 点着第 4 镜说重做。 */
async function redoOne(win, locale, label) {
  const words = WORDS[locale]
  const before = await filmNow(win)
  const sent = walk.fixture.images.length
  const turn = await ask(win, `${label}-redo`, [{ card: 4 }, words.redo], { shotIds: [nodeOf(4)], anotherTake: true }, words.redone)
  const quote = quoteOf(win)
  await expect(quote, `${label}：报价卡出来等他点头`).toBeVisible({ timeout: LONG })
  await expect(quote, `${label}：卡上写着是哪一镜`).toContainText(words.four)
  await walk.snap(`${label}-1-quote`)
  expect(walk.fixture.images, `${label}：点头之前一次都没发`).toHaveLength(sent)
  await clickOrFail(quote.locator('[data-spend-confirm-action="confirm"]'), `${label}：点头`)
  await expect.poll(async () => (await filmNow(win)).cards[nodeOf(4)] !== before.cards[nodeOf(4)], { message: `${label}：新的一张出来了`, timeout: LONG }).toBe(true)
  await turn.done
  expect(sentPrompts(sent), `${label}：就发了一张，字没有动`).toEqual([expect.stringContaining(words.four)])
  const after = await filmNow(win)
  expect({ ...after.cards, [nodeOf(4)]: 0 }, `${label}：别的镜一张没动`).toEqual({ ...before.cards, [nodeOf(4)]: 0 })
  // 和他自己在卡上点重做一样：片子里那一段换成新的一张，位置不动，别的段不动。
  const others = (film) => film.cut.map((clip) => (clip.id === clipOf(4) ? { id: clip.id } : clip))
  expect(others(after), `${label}：片子里别的段一段没动`).toEqual(others(before))
  expect(after.cut.find((clip) => clip.id === clipOf(4)).holds, `${label}：第 4 段跟着换成新的一张`).not.toBe(nodeOf(4))

  await canvasFitView(win)
  await canvasZoomInAboveDetailLine(win) // 缩得太小时卡上不画角标
  await clickOrFail(win.locator(`[data-node-id="${nodeOf(4)}"] [data-version-badge]`).first(), `${label}：点开第 4 镜的各版`)
  const versions = win.locator(`[data-version-grid="${nodeOf(4)}"] [data-version-identity]`)
  await expect(versions, `${label}：卡上是新的，展开的是原来那张，翻得回去`).toHaveCount(1)
  const kept = await win.evaluate((id) => window.__nomiCanvasStore.getState().nodes.find((node) => node.id === id).history.map((result) => result.id), nodeOf(4))
  expect(kept, `${label}：两版都存着，其中一版就是原来那张`).toEqual(expect.arrayContaining(['take-4']))
  expect(kept, `${label}：没有多出第三版`).toHaveLength(2)
  await rest(win)
  await walk.snap(`${label}-2-both-takes`)
  await win.keyboard.press('Escape')
}

let failure
try {
  const { win } = await walk.start({ first: true })
  await walk.resizeWindow(1440, 900)
  const zh = films['zh-CN']
  walk.report.projectId = zh.id
  walk.report.projectRoot = zh.root
  await openFilm(win, zh)
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL, CANVAS_PANEL)
  await redoOne(win, 'zh-CN', 'zh')

  // ② 没说重做：有图的一张不进报价。
  await freshTalk(win)
  let now = await filmNow(win)
  let sent = walk.fixture.images.length
  const quote = quoteOf(win)
  const range = await ask(win, 'zh-range', ['1 到 7 镜出一下'], { shotIds: [1, 2, 3, 4, 5, 6, 7].map(nodeOf) }, '第 1 到第 5 镜都有图了，这次只报第 6、7 镜；要重做哪一镜，说一声。')
  await expect(quote, '只有没图的两镜在报价里').toBeVisible({ timeout: LONG })
  const quoteSeen = await proveProbe(quote, '报价卡')
  expect(await quoted(quote), '没图的两镜，加上第 7 镜要先出的那张参考卡').toEqual(THE_REST)
  await expect(quote, '每一行都有价').not.toContainText('未知')
  await walk.snap('zh-3-only-the-two-without-pictures')
  await clickOrFail(quote.locator('[data-spend-confirm-action="cancel"]'), '先不出')
  const told = await range.result()
  for (const id of HAVE_PICTURES) expect(told, `助手知道 ${id} 没出`).toContain(id)
  expect(told, '也知道是因为已经有图').toContain('it already has a result')
  await expect(win.locator(`${CANVAS_PANEL} ${ASSISTANT_MESSAGE}`).last()).toContainText('都有图了')
  await walk.snap('zh-4-says-which-already-have-one')

  // ③ 助手忘了写「再出一版」。
  await freshTalk(win)
  const forgot = await ask(win, 'zh-forgot', [{ card: 2 }, ' 换掉它'], { shotIds: [nodeOf(2)] }, '第 2 镜已经有图了。')
  const refused = await forgot.result()
  expect(refused, '说得出要重做怎么写').toContain('anotherTake: true')
  await expectAbsent(quote, { provenBy: quoteSeen, message: '没有东西可报价，就不弹卡' })
  expect(walk.fixture.images, '一张没发').toHaveLength(sent)
  expect((await filmNow(win)).cards, '画布上一张没动').toEqual(now.cards)

  // ④ 剩下的都出了。
  await freshTalk(win)
  const restOf = await ask(win, 'zh-rest', ['把剩下的都出了'], { operationId: DESIGN_ID }, '剩下的两镜出好了。')
  await expect(quote, '剩下的两镜报价').toBeVisible({ timeout: LONG })
  expect(await quoted(quote), '报价卡上还是那三行').toEqual(THE_REST)
  expect(walk.fixture.images, '点头之前一次都没发').toHaveLength(sent)
  await clickOrFail(quote.locator('[data-spend-confirm-action="confirm"]'), '点头出剩下的')
  await expect.poll(() => walk.fixture.images.length, { message: '三张都发了', timeout: LONG }).toBe(sent + 3)
  await restOf.done
  const [first, ...shots] = walk.fixture.images.slice(sent).map((record) => record.body)
  expect(first.prompt, '参考卡先出').toContain(SILL.look['zh-CN'])
  expect(shots.map((body) => String(body.prompt)), '再出没图的那两镜').toEqual(expect.arrayContaining([expect.stringContaining('合上电脑'), expect.stringContaining('杯子放回窗台')]))
  const seventh = shots.find((body) => String(body.prompt).includes('杯子放回窗台'))
  expect(seventh.image_urls ?? [], '第 7 镜带着刚出好的那张参考图').toHaveLength(1)
  const pictures = (film) => Object.fromEntries(HAVE_PICTURES.map((id) => [id, film.cards[id]]))
  expect(pictures(await filmNow(win)), '有图的五镜一张没动').toEqual(pictures(now))
  await expect.poll(async () => { const { cards } = await filmNow(win); return [6, 7].every((shot) => JSON.parse(cards[nodeOf(shot)])[0]) }, { message: '两镜的图都回来了', timeout: LONG }).toBe(true)
  await walk.snap('zh-5-the-rest-are-made')

  await backToLibrary(win)
  await setAppLanguage(win, 'en')
  await openFilm(win, films.en)
  await win.locator(`${CANVAS_PANEL} [data-v4-control="permission"]`).first().waitFor()
  await redoOne(win, 'en', 'en')

  // ⑤ 「直接生成」档：没写「再出一版」一张不发；写了，按分镜方案出图照旧每批问一次。
  await freshTalk(win, 'en')
  await switchToDirectTier(win.locator(CANVAS_PANEL))
  now = await filmNow(win)
  sent = walk.fixture.images.length
  const direct = await ask(win, 'en-direct-forgot', [{ card: 5 }, ' not this one, start over'], { shotIds: [nodeOf(5)] }, 'Shot 5 already has a picture.')
  expect(await direct.result(), '没写「再出一版」，一张不发').toContain('anotherTake: true')
  expect(walk.fixture.images, '一次都没发给供应商').toHaveLength(sent)
  await freshTalk(win, 'en')
  const again = await ask(win, 'en-direct', [{ card: 5 }, ' one more take'], { shotIds: [nodeOf(5)], anotherTake: true }, 'Shot 5 is being redone.')
  await expect(quote, '这一批照旧问一次').toBeVisible({ timeout: LONG })
  await expect(quote, '卡上只有第 5 镜').toContainText('Still hot')
  await walk.snap('en-3-direct-tier-quote')
  expect(walk.fixture.images, '点头之前一次都没发').toHaveLength(sent)
  await clickOrFail(quote.locator('[data-spend-confirm-action="confirm"]'), '点头出第 5 镜')
  await expect.poll(async () => (await filmNow(win)).cards[nodeOf(5)] !== now.cards[nodeOf(5)], { message: '新的一张出来了', timeout: LONG }).toBe(true)
  await again.done
  expect(sentPrompts(sent), '只发了第 5 镜一张').toEqual([expect.stringContaining('Still hot')])
  walk.report.sentPrompts = sentPrompts()
  walk.report.verified = ['a-finished-shot-can-be-redone-after-his-nod', 'the-old-take-stays', 'shots-with-pictures-stay-out-unless-named-for-a-redo', 'the-rest-means-only-the-ones-without-pictures', 'direct-tier-never-redoes-by-mistake']
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
