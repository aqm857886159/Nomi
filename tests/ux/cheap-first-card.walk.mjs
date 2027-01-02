#!/usr/bin/env node
// 真实用户任务（nomi-collab#423）：**「我刚装上 Nomi，让它做三条片子。告诉我一共多少钱，便宜的话我就点；想清楚一点，点一下就换。」**
//
// 新装的人是真走出来的：在空资料上第一次启动，默认由 App 自己建（不手写文件），再加对话模型和钥匙。对话模型和供应商是本机夹具，
// 一分钱不花；SDK、IPC、画布、落盘全是真的。每一步的价从走查里一份冻结的每秒价算出来，不拿卡自己的数比自己。
//   ① 三条 5 秒：一开始就按积分写，两格都写价，按钮上写这一下约多少，按钮左边只写余额；三行写着各说什么；画布不动，点哪一行才去哪一张；
//   ② 换 720p：价当场变、卡不长高；「取消」不记；
//   ③ 再来一次换 720p 点「生成」：供应商真收到三笔 720p；三行原地变成在出，下面写三条都发出去了、扣多少；
//   ④ 一条先出好、一条没出成：好了的是小图，没成的写在那一行；
//   ⑤ 关掉重开：下一张卡停在 720p；英文、深色、最窄；菜单里写的那一档就是切过去以后真发的那一档；
//   ⑥ 又一份新装：10 条一列、30 条两列，全摊开、不用滚；点「生成」以后，供应商收到的型号、清晰度、条数就是卡上写的那一份；
//   ⑦ 另一份资料，老用户：没有两格；行是同一种；按钮上多写一共约多少（协作仓 #81），卡上别的字不变。
//   ⑧ 先在节点单发第一镜，确认卡只报另外两镜的两档价；换档后一次点头，只交剩下那两镜。
import path from 'node:path'
import { seedGenerationModelDefaults } from './_generationModelDefaultsFixture.mjs'
import { uiText } from './full-walk/invariants.mjs'

import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import {
  CANVAS_PANEL, COLLAPSED_DOCK, COMPOSER, COMPOSER_PERMISSION, PERMISSION_POPOVER,
  closeSpendCard, createRuntimeWalk, expandResidentPanel, openCanvas, permissionTier, recorded,
} from './agent-runtime-walk-support.mjs'
import {
  CARD_PARAMS, CARD_PRIMARY, NODE_COMPOSER, SPEND_CARD, armCanvasBridges, createPresenter, creditsAmount, generateOnNode,
  nodeParams, offerFacts, offerRows, pointerAway, pointerFace, pressPrimary, pricePhrase, primaryLabel, readRun, say,
  shotGestureReceipts, shotNodes,
} from './_spendCardWalk.mjs'

/** 供应商 2026-12-27 价目页上的每秒美元价（和产品里那份快照各记各的：对不上就红）。 */
const USD_PER_SECOND = { '480p': 0.0181512, '720p': 0.0390344 }
const CNY_PER_USD = 6.712
const usd = (resolution, seconds) => USD_PER_SECOND[resolution] * seconds
const cny = (resolution, seconds) => `¥${(usd(resolution, seconds) * CNY_PER_USD).toFixed(2)}`
/** 那一家 1 美元 = 10 积分；没挑过单位的人看到的就是积分。 */
const credits = (resolution, seconds, locale = 'zh-CN') => creditsAmount(locale, (usd(resolution, seconds) * 10).toLocaleString(locale, { maximumFractionDigits: 2 }))

const TIER = '[data-v4-tier]'
const TIER_ON = `${TIER}[aria-checked="true"]`
const ACCOUNT = '[data-v4-block="spend-account"]'
const LINE = `${CANVAS_PANEL} [data-node-pointer="line"]`
const SENT = '[data-v4-block="generation-sent-line"]'
const LINE_TEXT = (locale, words) => say(locale, 'agentPanelV4.spendCard.line.said', { words })

const SHOTS = {
  'zh-CN': [
    ['楼道', '楼道声控灯亮起，外卖员站在门口，手里提着一袋饭，冲门里点头', '小周：您好，外卖到了。'],
    ['开门', '门开一半，陈阿姨探出头，愣住，盯着外卖员的脸看', '陈阿姨：小周？你是小周吧？'],
    ['对视', '外卖员抬头，认出她，慢慢笑起来，灯灭了又亮', '小周：陈老师，是我。'],
  ],
  en: [
    ['Hallway', 'The hallway light clicks on, a courier stands at the door with a bag of food and nods', 'Leo: Hi, your order is here.'],
    ['Door opens', 'The door opens halfway, Mrs. Chen leans out and stares at his face', 'Mrs. Chen: Leo? Is that really you, all grown up?'],
    ['Eye contact', 'He looks up, recognises her and slowly smiles as the light flickers', 'Leo: It is me, Mrs. Chen.'],
  ],
}
/** 助手起草出来的样子：谁说的、说什么就写在这一镜的提示词里，带引号；没有第三项的没人说话。 */
const quoted = (locale, line) => (locale === 'en' ? line.replace(/^(.+?): (.+)$/, ' $1 says: "$2"') : line.replace(/^(.+?)：(.+)$/, '。$1说：「$2」'))
const draft = (locale, seconds) => ([title, picture, line]) => ({ title, prompt: `${picture}${line ? quoted(locale, line) : ''}`, durationSec: seconds })
const shots = (locale, seconds = 5) => () => SHOTS[locale].map(draft(locale, seconds))
/** 一部 30 条的短片。没有第三项的那几条没人说话，行里写画面。 */
const FILM = [
  ...SHOTS['zh-CN'],
  ['递过来', '陈阿姨接过饭，手停在半空，没舍得关门', '陈阿姨：你先别走，外面还下着雨呢。'],
  ['门缝', '空楼道，门缝里的光慢慢变宽'],
  ['玄关', '外卖员脱下湿外套，站在门垫上不敢往里走', '小周：我站这儿就行，鞋上都是水。'],
  ['拖鞋', '一双旧拖鞋被轻轻推到他脚边'],
  ['让座', '陈阿姨拉开餐桌旁的椅子，用袖子擦了擦', '陈阿姨：坐，当年你就坐这个位子。'],
  ['墙上照片', '镜头扫过墙上的班级合影，停在最后一排', '小周：您还留着这张照片。'],
  ['找人', '陈阿姨的手指停在照片一角', '陈阿姨：最后一排，左边第二个，是不是你？'],
  ['笑', '小周凑近看，忍不住笑出声', '小周：那天我还迟到了。'],
  ['厨房', '灶上的水开了，白汽漫过窗户'],
  ['下面', '陈阿姨往锅里下面，背对着他', '陈阿姨：给你下碗面，十分钟就好。'],
  ['看时间', '小周低头看手机，还有一单快超时', '小周：陈老师，我后面还有一单。'],
  ['停住', '陈阿姨的筷子停了一下，又接着搅', '陈阿姨：那你送完再回来吃。'],
  ['点头', '小周把手机揣回兜里，认真点头', '小周：好，我一定回来。'],
  ['下楼', '他三步并两步跑下楼，灯一层一层亮起来'],
  ['雨里', '电动车穿过积水的路口，车灯拉出一条光'],
  ['敲门', '另一栋楼，他把餐盒挂在门把手上', '小周：您好，外卖给您放门口了。'],
  ['窗边', '陈阿姨站在窗边往下看，锅里的火调小了'],
  ['自言自语', '她对着空椅子轻声说话', '陈阿姨：这孩子，比那时候瘦多了。'],
  ['回来', '楼道里又响起脚步声，她转过头'],
  ['进门', '小周推开门，头发还滴着水', '小周：陈老师，我回来了！'],
  ['端面', '一碗热面放到桌上，荷包蛋盖在最上面', '陈阿姨：快坐，刚出锅。'],
  ['第一口', '小周低头吃了一大口，烫得直吸气', '小周：还是这个味儿。'],
  ['递纸', '陈阿姨把纸巾推过去，自己也红了眼睛', '陈阿姨：慢点吃，锅里还有。'],
  ['两个人', '远景：窗户里两个人对坐着，外面的雨小了'],
  ['告别', '小周站在门口，把外套拉链拉好', '小周：以后顺路，我就来看您。'],
  ['门', '陈阿姨扶着门框，朝他摆摆手', '陈阿姨：不顺路也来，我等着。'],
  ['灯', '楼道灯灭了，门里的光还亮着'],
]
const film = (count) => () => FILM.slice(0, count).map(draft('zh-CN', 5))
const words = (locale) => SHOTS[locale].map(([, , line]) => line.replace(/^[^:：]+[:：]\s*/, ''))

const present = createPresenter('S_CHEAP')
const viewportOf = (win) => win.locator('.react-flow__viewport').first().evaluate((element) => element.style.transform)
const videosSince = (walk, from) => walk.fixture.videos.slice(from).map((record) => record.body)
const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()

const primaryText = async (card) => squash((await card.locator(CARD_PRIMARY).textContent()).replace('⏎', ''))
/** 一格的读屏名：清晰度、（720p 那格）更清楚、约多少。 */
const cellSaid = (locale, resolution, words) => [resolution, resolution === '720p' ? say(locale, 'agentPanelV4.spendCard.tier.sharper') : '', pricePhrase(locale, words)].filter(Boolean).join(' ')

async function readCard(card) {
  const cells = await card.locator(TIER).evaluateAll((items) => items.map((item) => ({ value: item.getAttribute('data-v4-tier'), said: item.getAttribute('aria-label') })))
  return { selected: await card.locator(TIER_ON).getAttribute('data-v4-tier').catch(() => null), cells, primary: await primaryText(card), primaryBox: await card.locator(CARD_PRIMARY).boundingBox(), height: (await card.boundingBox()).height }
}

/** 卡上两格和主按钮：三个数都从冻结的每秒价算；按钮左边只写账户，不再说一遍扣多少。 */
async function expectTierCard(card, { locale, selected, seconds, count, money = credits, remaining = false }) {
  await expect(card.locator(TIER), `${locale}：两格`).toHaveCount(2)
  await expect(card.locator(TIER_ON), `${locale}：停在 ${selected}`).toHaveAttribute('data-v4-tier', selected)
  await expect.poll(() => primaryText(card), { message: `${locale}：主按钮 = 几条 + 选中那一格的数`, timeout: stationTimeout({ operations: 2 }) })
    .toBe(`${say(locale, remaining ? 'agentPanelV4.spendCard.tier.generateRest' : 'agentPanelV4.spendCard.tier.generate', { count })} · ${pricePhrase(locale, money(selected, seconds, locale))}`)
  await expect(card.locator(ACCOUNT), `${locale}：按钮左边只写账户`).not.toContainText(money(selected, seconds, locale))
  const read = await readCard(card)
  for (const resolution of ['480p', '720p']) {
    expect(read.cells.find((cell) => cell.value === resolution)?.said, `${locale}：${resolution} 那一格写着整批的价`).toBe(cellSaid(locale, resolution, money(resolution, seconds, locale)))
  }
  return read
}

async function setLook(win, { locale, scheme }) {
  await win.evaluate(({ locale, scheme }) => {
    localStorage.setItem('nomi:locale:v1', locale)
    localStorage.setItem('nomi-color-scheme', scheme)
  }, { locale, scheme })
  await win.reload({ waitUntil: 'domcontentloaded' })
  await expect(win.locator(`${CANVAS_PANEL} ${COMPOSER}`)).toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
}

const freshWalk = (name) => createRuntimeWalk(name, { generationProvider: 'apimart', trustFixtureOrigin: true, freshInstall: true, officialVendorOrigin: true })

/** 第一次启动：空资料，App 自己把内置目录和「没定过默认」那一份建好。关掉，再像他接好模型那样加进钥匙，打开一个新项目的画布。 */
async function openFresh(walk, credits) {
  await walk.start({ first: true })
  await walk.stopApp()
  await walk.fixture.installCatalog()
  walk.fixture.setAccountCredits(credits)
  const { win } = await walk.start()
  await armCanvasBridges(win)
  const { projectId } = await walk.newProject()
  await openCanvas(win)
  return { win, projectId }
}

/** 10 条、30 条：全摊开、不用滚；他点头以后发出去的就是卡上写的那一份。 */
async function manyShots() {
  const walk = await freshWalk('cheap-first-many')
  let failure
  try {
    const { win } = await openFresh(walk, 200)
    walk.report.sent = []
    for (const { count, columns } of [{ count: 10, columns: '1' }, { count: 30, columns: '2' }]) {
      const offer = await present(walk, win, { locale: 'zh-CN', kind: 'video', aspectRatio: '9:16', shots: film(count), tier: true })
      await pointerAway(win)
      await expectTierCard(offer.card, { locale: 'zh-CN', selected: '480p', seconds: count * 5, count })
      await expect(offer.card.locator(CARD_PARAMS), '顶行说得出是哪个模型').toContainText('Seedance 2.0 Mini')
      const group = win.locator(`${CANVAS_PANEL} [data-v4-block="generation-receipt-pointers"][data-operation-id="${offer.operationId}"] [data-node-pointer-group="line"]`)
      await expect(group.locator('[data-node-pointer="line"]'), `${count} 条一条不折`).toHaveCount(count)
      await expect(group, '一列放不下才两列').toHaveAttribute('data-line-columns', columns)
      const flow = await win.locator(`${CANVAS_PANEL} [data-v4-flow]`).boundingBox()
      const box = await group.boundingBox()
      expect(box.y >= flow.y - 1 && box.y + box.height <= flow.y + flow.height + 1, `${count} 条都在屏幕里，不用滚`).toBe(true)
      const said = { params: squash(await offer.card.locator(CARD_PARAMS).innerText()), primary: await primaryText(offer.card) }
      await walk.snap(`many-${count}-zh`)
      const from = walk.fixture.videos.length
      walk.fixture.releaseVideos()
      await pressPrimary(offer.card, `「生成 ${count} 条」`)
      await expect.poll(() => walk.fixture.videos.length - from, { message: `供应商真收到 ${count} 笔`, timeout: stationTimeout({ operations: count }) }).toBe(count)
      const bodies = videosSince(walk, from)
      for (const body of bodies) {
        expect(body, '每一笔就是卡上写的那一档').toMatchObject({ resolution: '480p', duration: 5, size: '9:16' })
        expect(JSON.stringify(body.model), '每一笔用的就是卡上写的那个模型').toContain('mini')
      }
      walk.report.sent.push({ card: said, count: bodies.length, model: [...new Set(bodies.map((body) => body.model))], resolution: [...new Set(bodies.map((body) => body.resolution))], usd: Number((bodies.length * usd('480p', 5)).toFixed(4)) })
      await recorded(offer.turnDone.received, 'generate returns once the user pressed generate')
      await expect(group.locator('[data-node-pointer-face="result"]'), `${count} 条都出好了`).toHaveCount(count, { timeout: stationTimeout({ operations: count }) })
      await offer.waitForTurnEnd()
    }
    walk.report.verified = ['ten-rows-one-column', 'thirty-rows-two-columns', 'none-folded-no-scroll', 'vendor-receives-what-the-card-said']
  } catch (error) {
    failure = error
    process.exitCode = 1
  } finally {
    await walk.finish(failure)
  }
}

async function newInstall() {
  const walk = await freshWalk('cheap-first-card')
  let failure
  try {
    let { win, projectId } = await openFresh(walk, 23.4)

    // ── ① 三条，便宜那档 ──
    const first = await present(walk, win, { locale: 'zh-CN', kind: 'video', aspectRatio: '9:16', shots: shots('zh-CN'), tier: true })
    await pointerAway(win)
    const cheap = await expectTierCard(first.card, { locale: 'zh-CN', selected: '480p', seconds: 15, count: 3 })
    expect(await first.card.innerText(), '一开始就按积分写，没有第二种钱').not.toMatch(/[¥$]/)
    await expect(win.locator(LINE), '一行一条，说什么都看得见').toHaveCount(3)
    const lines = win.locator(LINE)
    for (const [index, said] of words('zh-CN').entries()) await expect(lines.nth(index), `第 ${index + 1} 行写着原话`).toContainText(LINE_TEXT('zh-CN', said))
    await expect(first.card.locator(CARD_PARAMS), '顶行说得出是哪个模型').toContainText('Seedance 2.0 Mini')
    expect(walk.fixture.videos, '还没点，一笔都没发').toHaveLength(0)
    await walk.snap('new-card-480p-zh')

    // 画布自己不挪；点第 2 行才去第 2 张，那句话就在提示词里，他当场能改。
    const still = await viewportOf(win)
    await clickOrFail(lines.nth(1), '点第 2 行')
    await expect.poll(() => viewportOf(win), { message: '点了才去那一张', timeout: stationTimeout() }).not.toBe(still)
    await expect(win.locator(`${NODE_COMPOSER} .generation-canvas-v2-node__prompt-input`).first(), '生成框的提示词里就有这一条说的那句').toContainText(words('zh-CN')[1])
    await walk.snap('new-open-line-2-zh')

    // 他在发送键旁边换成人民币：卡上每一处跟着换，一张卡只写一种；再换回积分。
    const pickUnit = async (unit) => {
      await clickOrFail(win.locator(`${NODE_COMPOSER} [data-send-cost-unit]`).first(), '点发送键旁边的价')
      await clickOrFail(win.locator(`[data-menu-item="send-cost-unit-${unit}"]`).first(), `换成 ${unit}`)
    }
    await pickUnit('cny')
    await expectTierCard(first.card, { locale: 'zh-CN', selected: '480p', seconds: 15, count: 3, money: cny })
    expect(await first.card.innerText(), '卡上不再有第二种钱').not.toMatch(/积分|\$/)
    await walk.snap('new-card-cny-zh')
    await pickUnit('credits')
    await expectTierCard(first.card, { locale: 'zh-CN', selected: '480p', seconds: 15, count: 3 })
    await win.keyboard.press('Escape')
    await pointerAway(win)

    // 菜单里那一句：说的是卡上选中的那一格，一条 5 秒多少钱。
    const permission = win.locator(CANVAS_PANEL).locator(COMPOSER_PERMISSION)
    const directLine = win.locator(PERMISSION_POPOVER).locator('[data-v4-permission-why="direct"]')
    await clickOrFail(permission, '打开权限菜单')
    await expect(directLine).toContainText(credits('480p', 5), { timeout: stationTimeout() })
    await win.keyboard.press('Escape')

    // ── ② 换 720p：价当场变、卡不长高；取消不记 ──
    await clickOrFail(first.card.locator('[data-v4-tier="720p"]'), '点 720p')
    const sharper = await expectTierCard(first.card, { locale: 'zh-CN', selected: '720p', seconds: 15, count: 3 })
    expect(sharper.height, '换一格卡不长高').toBe(cheap.height)
    expect(sharper.primaryBox.width, '换一格按钮不变宽').toBe(cheap.primaryBox.width)
    await clickOrFail(permission, '再打开权限菜单')
    await expect(directLine, '菜单跟着卡上选中的那一格走').toContainText(credits('720p', 5), { timeout: stationTimeout() })
    await walk.snap('new-card-720p-menu-zh')
    await win.keyboard.press('Escape')
    await closeSpendCard(first.card, '换了又取消')
    await recorded(first.turnDone.received, 'the first offer returns once it was cancelled')
    await first.waitForTurnEnd()
    expect(walk.fixture.videos, '取消了，一笔都没发').toHaveLength(0)

    // ── ③ 再来一次：还停在 480p（取消没记住）；换 720p，点「生成」 ──
    const second = await present(walk, win, { locale: 'zh-CN', kind: 'video', aspectRatio: '9:16', shots: shots('zh-CN'), tier: true })
    await expectTierCard(second.card, { locale: 'zh-CN', selected: '480p', seconds: 15, count: 3 })
    await clickOrFail(second.card.locator('[data-v4-tier="720p"]'), '点 720p')
    await expectTierCard(second.card, { locale: 'zh-CN', selected: '720p', seconds: 15, count: 3 })
    await pointerAway(win)
    const beforeGenerate = await viewportOf(win)
    const cardUp = await proveProbe(win.locator(SPEND_CARD), '点之前确认卡开着')
    await walk.snap('new-before-send-720p-zh')
    await pressPrimary(second.card, '「生成 3 条」')
    await expect.poll(() => walk.fixture.videos.length, { message: '供应商真收到三笔', timeout: stationTimeout({ operations: 6 }) }).toBe(3)
    for (const [index, body] of videosSince(walk, 0).entries()) {
      expect(body, `第 ${index + 1} 笔就是卡上写的那一档`).toMatchObject({ resolution: '720p', duration: 5, size: '9:16' })
      expect(JSON.stringify(body.model), `第 ${index + 1} 笔用的是便宜那个模型`).toContain('mini')
      expect(body.prompt, `第 ${index + 1} 笔带着这一条说的那句`).toContain(words('zh-CN')[index])
    }
    await recorded(second.turnDone.received, 'generate returns once the user pressed generate')
    const rows = win.locator(`${CANVAS_PANEL} [data-v4-block="generation-receipt-pointers"][data-operation-id="${second.operationId}"]`)
    await expect(rows.locator('[data-node-pointer="line"][data-node-pointer-face="generating"]'), '三行原地变成在出').toHaveCount(3, { timeout: stationTimeout({ operations: 4 }) })
    await expect(rows.locator(SENT), '写着三条都发出去了、扣多少').toHaveText(say('zh-CN', 'agentPanelV4.spendCard.line.sent', { count: 3, price: pricePhrase('zh-CN', credits('720p', 15)) }))
    await expectAbsent(win.locator(SPEND_CARD), { provenBy: cardUp, message: '确认卡收掉' })
    expect(await viewportOf(win), '点了「生成」画布不挪').toBe(beforeGenerate)
    const taskIds = walk.fixture.videos.map((record) => record.taskId)
    walk.fixture.setTaskProgress(taskIds[0], 25)
    await expect(rows.locator('[data-node-pointer="line"]').first(), '供应商报了百分之几就写百分之几').toContainText('25%', { timeout: stationTimeout({ operations: 4 }) })
    await second.waitForTurnEnd()
    await walk.snap('new-sent-zh')

    // ── ④ 一条先好、一条没成 ──
    walk.fixture.releaseVideo(taskIds[0])
    await expect(rows.locator('[data-node-pointer-face="result"]'), '第一条先好').toHaveCount(1, { timeout: stationTimeout({ operations: 8 }) })
    await expect(rows.locator('[data-node-pointer-face="generating"]'), '另外两条仍在出').toHaveCount(2)
    await walk.snap('new-one-ready-two-running-zh')
    walk.fixture.failTask(taskIds[1], 'fixture failure')
    await expect(rows.locator('[data-node-pointer-face="result"]'), '好了的那一条').toHaveCount(1, { timeout: stationTimeout({ operations: 8 }) })
    await expect(rows.locator('[data-node-pointer-face="failed"]'), '没成的那一条').toHaveCount(1, { timeout: stationTimeout({ operations: 8 }) })
    await expect(rows.locator('[data-node-pointer-face="failed"] [data-line-state]')).toContainText(say('zh-CN', 'generationCommon.observability.error.unknown.reason'))
    await walk.snap('new-one-ready-one-failed-zh')
    walk.fixture.releaseVideos()
    await expect(rows.locator('[data-node-pointer-face="result"]')).toHaveCount(2, { timeout: stationTimeout({ operations: 8 }) })

    // ── ⑤ 关掉重开：下一张卡停在 720p。英文、深色、最窄 ──
    await walk.stopApp()
    ;({ win } = await walk.start())
    await clickOrFail(win.locator(`[data-project-card="true"][data-project-id="${projectId}"]`), '重开后点回那个项目')
    await openCanvas(win)
    await setLook(win, { locale: 'en', scheme: 'dark' })
    await walk.resizeWindow(700, 720)
    // 换档到窄窗时停靠面板会收起。等顶栏入口切到收起态，避免误把原宽窗的面板当成可输入的浮窗。
    await expect(win.locator(COLLAPSED_DOCK).first(), '最小窗收起原停靠栏').toBeVisible({ timeout: stationTimeout() })
    await expandResidentPanel(win)
    const sent = walk.fixture.videos.length
    const third = await present(walk, win, { locale: 'en', kind: 'video', aspectRatio: '9:16', shots: shots('en'), tier: true })
    await pointerAway(win)
    await expectTierCard(third.card, { locale: 'en', selected: '720p', seconds: 15, count: 3 })
    await clickOrFail(third.card.locator('[data-v4-tier="480p"]'), 'pick 480p')
    const picked = { locale: 'en', selected: '480p', seconds: 15, count: 3 }
    await expectTierCard(third.card, picked)
    const params = squash(await third.card.locator(CARD_PARAMS).innerText())
    expect(params).toContain('Seedance 2.0 Mini')
    const readThird = async () => {
      const run = await readRun(win, projectId, third.operationId)
      const offer = run.generationPlan.presentations.at(-1)
      expect(offer.handOvers ?? [], '原批次没有交给画布生成').toHaveLength(0)
      expect(run.jobs ?? [], '制作任务未派发作业').toHaveLength(0)
      return offer
    }
    const { presentationId, shotIds, closed } = await readThird()
    expect(presentationId).toBeTruthy()
    expect(shotIds).toHaveLength(3)
    expect(closed).toBeUndefined()
    await walk.snap('new-card-narrow-en-dark')
    await clickOrFail(win.locator(CANVAS_PANEL).locator(COMPOSER_PERMISSION), 'open the permission menu')
    await expect(win.locator(PERMISSION_POPOVER).locator('[data-v4-permission-why="direct"]')).toContainText(credits('480p', 5, 'en'), { timeout: stationTimeout() })
    await walk.snap('new-menu-narrow-en-dark')
    // 直接生成只管下一批。当前这张卡和三镜仍须等用户答复。
    await clickOrFail(win.locator(CANVAS_PANEL).locator(permissionTier('direct')), 'switch to auto-run')
    await expect(win.locator(`${CANVAS_PANEL} ${COMPOSER}`)).toHaveAttribute('data-approval-mode', 'direct')
    await expect(third.card, '切成直接生成后原卡仍可见').toBeVisible({ timeout: stationTimeout() })
    await expect(offerRows(third.card)).toHaveAttribute('data-operation-id', third.operationId)
    await expectTierCard(third.card, picked)
    await expect(third.card.locator(CARD_PARAMS)).toHaveText(params, { useInnerText: true })
    await expect.poll(async () => (await shotNodes(win, projectId, third.operationId)).map(shot => nodeParams(shot.node?.meta)),
      { message: '原三镜仍是竖屏、每镜 5 秒、480p', timeout: stationTimeout({ operations: 2 }) })
      .toEqual(Array(3).fill({ aspect: '9:16', duration: 5, resolution: '480p' }))
    const pending = await readThird()
    expect(pending).toMatchObject({ presentationId, shotIds })
    expect(pending.closed, '原报价仍在等答复').toBeUndefined()
    expect(walk.fixture.videos, '切权限未多发一笔').toHaveLength(sent)
    const thirdUp = await proveProbe(third.card, '用户关闭前卡还在')
    await closeSpendCard(third.card, 'close the open offer')
    await expectAbsent(third.card, { provenBy: thirdUp, message: '显式关闭后原卡退出' })
    await recorded(third.turnDone.received, 'the offer returns once answered')
    await third.waitForTurnEnd()
    expect(await readThird()).toMatchObject({ presentationId, shotIds, closed: { by: 'user_closed' } })
    expect(walk.fixture.videos, '直到原回合结束，供应商仍未收到新请求').toHaveLength(sent)
    // 直接生成只替他挑过的型号答：这里型号是 Nomi 推荐的，他没选过，照样摆卡等他点一次。
    const auto = await present(walk, win, { locale: 'en', kind: 'video', aspectRatio: '9:16', shots: shots('en') })
    await expect(auto.card, '推荐的型号没人点头：卡上说清为什么停').toContainText(uiText('en', 'agentPanelV4.brakeRecommendedModel.title'))
    expect(walk.fixture.videos, '点之前供应商没收到新请求').toHaveLength(sent)
    await pressPrimary(auto.card, 'approve the recommended model')
    await expect.poll(() => walk.fixture.videos.length, { message: 'one approval sends the three shots', timeout: stationTimeout({ operations: 8 }) }).toBe(sent + 3)
    for (const body of videosSince(walk, sent)) expect(body, 'auto-run uses the tier the menu named').toMatchObject({ resolution: '480p', duration: 5, size: '9:16' })
    await recorded(auto.turnDone.received, 'generate returns once approved')
    walk.report.verified = [
      'fresh-profile-gets-two-tiers', 'prices-from-frozen-rates', 'tier-switch-keeps-card-height', 'cancel-does-not-remember',
      'vendor-receives-the-tier-on-the-card', 'rows-turn-into-progress-in-place', 'one-ready-one-failed', 'tier-remembered-after-relaunch',
      'direct-keeps-current-offer-pending-until-user-closes', 'recommended-model-still-asks-under-direct-tier',
    ]
  } catch (error) {
    failure = error
    process.exitCode = 1
  } finally {
    await walk.finish(failure)
  }
}

/** 老用户：第一次启动之前目录就在（以前装过）。 */
async function oldUser() {
  const walk = await createRuntimeWalk('cheap-first-old-user', { generationProvider: 'apimart', trustFixtureOrigin: true, officialVendorOrigin: true })
  let failure
  try {
    const video = { vendorKey: 'apimart', modelKey: 'doubao-seedance-2.5' }
    seedGenerationModelDefaults(walk.settingsDir, [{ kind: 'video', ...video }])
    const { win } = await walk.start({ first: true })
    const defaults = () => win.evaluate(() => window.nomiDesktop.settings.generationModelDefaults.get())
    const before = await defaults()
    expect(before.byKind.video).toEqual(video)
    await armCanvasBridges(win)
    const { projectId } = await walk.newProject()
    await openCanvas(win)
    const offer = await present(walk, win, { locale: 'zh-CN', kind: 'video', aspectRatio: '9:16', shots: shots('zh-CN') })
    await pointerAway(win)
    const price = async () => (await primaryText(offer.card)).split(' · ')[1] ?? ''
    await expect.poll(price, { message: '#81：按钮上写着一共约多少', timeout: stationTimeout({ operations: 2 }) }).toMatch(/^约 [\d.]+ 积分$/)
    const cardAlive = await proveProbe(offer.card.locator(CARD_PRIMARY), '卡画出来了、主按钮在')
    await expectAbsent(offer.card.locator(TIER), { provenBy: cardAlive, message: '没有两格' })
    await expect(win.locator(LINE), '行和新装的人是同一种').toHaveCount(3)
    for (const [index, said] of words('zh-CN').entries()) await expect(win.locator(LINE).nth(index), `第 ${index + 1} 行写着原话`).toContainText(LINE_TEXT('zh-CN', said))
    await expect(offer.card.locator(CARD_PRIMARY)).toContainText(primaryLabel('zh-CN', { count: 3, kind: 'video' }))
    await expectAbsent(offer.card.locator(ACCOUNT), { provenBy: cardAlive, message: '不多写账户那一行' })
    // 除了按钮上那一句总数，卡上就这几样：参数一行、「取消」、主按钮。
    const said = squash(await offer.card.innerText())
    const expected = [await offer.card.locator(CARD_PARAMS).innerText(), say('zh-CN', 'agentPanelV4.reject'), primaryLabel('zh-CN', { count: 3, kind: 'video' }), ' · ', await price(), '⏎']
    expect(said.replace(/\s/g, ''), '除了总数，别的字不变').toBe(expected.join('').replace(/\s/g, ''))
    const drafted = await shotNodes(win, projectId, offer.operationId)
    walk.report.oldUser = { card: said, models: drafted.map((shot) => [shot.node?.meta.modelKey, shot.node?.meta.resolution]) }
    for (const shot of drafted) expect(shot.node?.meta.modelKey, '老用户仍用自己选的型号').toBe(video.modelKey)
    await walk.snap('old-card-total-zh')
    await clickOrFail(win.locator(CANVAS_PANEL).locator(COMPOSER_PERMISSION), '打开权限菜单')
    await expect(win.locator(PERMISSION_POPOVER).locator('[data-v4-permission-why="direct"]'), '菜单里没有「按哪一档」').toHaveText(say('zh-CN', 'agentPanelV4.permissionLine.direct'))
    await win.keyboard.press('Escape')
    await closeSpendCard(offer.card, '看完关掉')
    await recorded(offer.turnDone.received, 'the offer returns once closed')
    await offer.waitForTurnEnd()
    expect(await defaults(), '退出卡片后默认仍保持原样').toEqual(before)
    walk.report.verified = ['existing-model-preserved', 'old-user-has-no-tiers', 'old-user-gets-the-same-rows', 'same-price-batch-shows-the-total']
  } catch (error) {
    failure = error
    process.exitCode = 1
  } finally {
    await walk.finish(failure)
  }
}

/** 同一张三镜新装卡：节点上先单发 480p，剩下两镜才切到 720p，不能把第一镜又交一次。 */
async function oneThenRest() {
  const walk = await freshWalk('cheap-first-one')
  let failure
  try {
    const { win, projectId } = await openFresh(walk, 23.4)
    const locale = 'zh-CN'
    const offer = await present(walk, win, { locale, kind: 'video', aspectRatio: '9:16', shots: shots(locale), tier: true })
    const { card, operationId } = offer
    const cardUp = await proveProbe(card, '三镜同时等确认')
    const nodes = () => shotNodes(win, projectId, operationId)
    const drafted = await nodes()
    expect(drafted).toHaveLength(3)
    expect(drafted.every(shot => shot.nodeId)).toBe(true)
    const lines = words(locale)
    const submissions = () => walk.fixture.videos
    const before = await expectTierCard(card, { locale, selected: '480p', seconds: 15, count: 3 })
    expect(submissions(), '未点头不发').toHaveLength(0)

    await generateOnNode(win, card, drafted[0].nodeId, '只出第 1 镜')
    await expect.poll(() => submissions().length, { message: '画布只发一笔', timeout: stationTimeout({ operations: 4 }) }).toBe(1)
    const first = submissions()[0]
    expect(first.body).toMatchObject({ resolution: '480p', duration: 5, size: '9:16' })
    expect(first.body.prompt).toContain(lines[0])
    await expect(pointerFace(card, drafted[0].nodeId)).toHaveAttribute('data-node-pointer-face', 'generating', { timeout: stationTimeout({ operations: 4 }) })
    const rest = selected => expectTierCard(card, { locale, selected, seconds: 10, count: 2, remaining: true })
    const low = await rest('480p')
    await pointerAway(win)
    await walk.snap('one-node-480p-two-left')
    await clickOrFail(card.locator('[data-v4-tier="720p"]'), '只换余下两镜')
    const high = await rest('720p')
    await expect.poll(async () => (await nodes()).map(shot => shot.node?.meta.resolution),
      { message: '换档不改已接走的第一镜', timeout: stationTimeout({ operations: 2 }) }).toEqual(['480p', '720p', '720p'])
    await pointerAway(win)
    await walk.snap('one-node-480p-two-left-720p')
    expect(submissions(), '切档、重报价都不发送').toHaveLength(1)

    const viewport = await viewportOf(win)
    await pressPrimary(card, '一次确认余下两镜')
    await expect.poll(() => submissions().length, { message: '一笔加两笔', timeout: stationTimeout({ operations: 6 }) }).toBe(3)
    await expectAbsent(card, { provenBy: cardUp, message: '确认后卡收起' }, stationTimeout({ operations: 6 }))
    await recorded(offer.turnDone.received, '余下两镜交接后返回', stationTimeout({ operations: 6 }))
    await offer.waitForTurnEnd()
    expect(await viewportOf(win), '按余下两镜时画布不挪').toBe(viewport)
    // 两镜并发，按台词识别，不靠抵达顺序。每笔只带自己这句且只出现一次。
    const requests = submissions().map(({ body }) => {
      const hits = lines.map(line => String(body.prompt ?? '').split(line).length - 1)
      expect(hits.reduce((sum, n) => sum + n, 0)).toBe(1)
      const index = hits.indexOf(1)
      expect(String(body.model)).toContain('mini')
      expect(body).toMatchObject({ resolution: index === 0 ? '480p' : '720p', duration: 5, size: '9:16' })
      return { shotId: drafted[index].shotId, resolution: body.resolution }
    })
    const ids = drafted.map(shot => shot.shotId)
    expect(requests.map(row => row.shotId).sort()).toEqual([...ids].sort())
    const facts = await offerFacts(win, projectId, operationId)
    expect(facts.closedBy).toBe('handed_to_canvas')
    expect(facts.productionJobs).toBe(0)
    expect(facts.handOvers.map(entry => entry.shotId).sort()).toEqual(ids.slice(1).sort())
    const approvals = await shotGestureReceipts(win, {
      projectId, projectRoot: walk.report.projectRoot, capabilityDir: path.join(walk.report.tempRoot, 'capability'), operationId,
    })
    expect(approvals.map(row => row.shotId)).toEqual(ids)
    expect(approvals.map(row => row.via)).toEqual(['node', 'handover', 'handover'])
    expect(approvals.map(row => row.receipts.map(receipt => receipt.decidedBy))).toEqual([['human:gesture'], ['human:gesture'], ['human:gesture']])
    const actors = new Set(approvals.map(row => row.receipts[0].humanActor))
    expect(actors.size).toBe(1)
    expect([...actors][0]).toMatch(/^web_contents:\d+:\d+:/)
    walk.fixture.releaseVideos()
    await expect.poll(async () => (await nodes()).map(shot => shot.node?.status),
      { message: '这三镜都落回画布', timeout: stationTimeout({ operations: 8 }) }).toEqual(['success', 'success', 'success'])
    expect(submissions(), '全部取回仍只有三笔').toHaveLength(3)
    await walk.snap('one-then-rest-completed')
    walk.report.oneThenRest = { operationId, before, low, high, requests, via: approvals.map(row => row.via) }
    walk.report.verified = ['node-first-480p', 'two-tiers-on-remaining-ten-seconds', 'switch-only-unsent-shots',
      'only-remaining-two-handed-over', 'one-human-gesture-per-shot-same-frame', 'each-line-sent-once', 'three-results']
  } catch (error) {
    failure = error
    process.exitCode = 1
  } finally {
    await walk.finish(failure)
  }
}

const only = process.env.NOMI_CHEAP_FIRST_PART
const parts = [['many', manyShots], ['new', newInstall], ['old', oldUser], ['one', oneThenRest]]
if (only && !parts.some(([part]) => part === only)) throw new Error('Unknown NOMI_CHEAP_FIRST_PART: ' + only)
for (const [part, walkPart] of parts) {
  if ((!only || only === part) && !process.exitCode) await walkPart()
}
