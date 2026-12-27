#!/usr/bin/env node
// 真实用户任务（R13，D2 第③步）：**目录里填了价**的那一档——我让 Agent 生成一张图，卡上问我，我按「生成」，
// 账本按目录那一行的价记下，图真的落回我刚才那个节点。
// 合同 contract-moneycopy（#1099）：主按钮不带金额。一共扣多少写在按钮左边一处（CheapFirst 板 card.total）：
// 一张、或几张同价时写「扣约 X」；价不同走「逐镜」明细，左边不再写一遍。
//
// D2 之后按「生成」= 把这一镜交给画布（和节点 ↑ 同一条画布单节点提交）：钱的那一下记在画布那一镜的单镜 Run 上
// （它封合同时冻住的授权信封），制作 Run 自己不派作业。夹具模式真正的保险是**出站只认回环**，钱本来就花不出去。
//
//   ① 有价这一档：按钮左边写这一张扣多少（= 目录那一行的价）；主按钮是「生成」、不带金额；
//   ② 按下去：供应商真的收到一次生成请求，送的就是卡上那一镜、那个模型；
//   ③ **账本记的是同一个数**：画布那一镜的单镜 Run 冻住的授权信封里 `price.maximum` = 目录那一行的价，未知计数是 0；
//   ④ 产物真的落回草稿那一刻建的那个节点，卡收起来；
//   ⑤ 英文一样（EN 串长 1.5-2 倍，截断只有眼睛看得出）；
//   ⑥ 两张一起摆：主按钮「全部生成（2）」不带金额，左边写两张一共多少，动作行只有取消和主按钮，主按钮的文字占一行（数行盒，不看盒子高度）。中英各拍一张；
//   ⑦ 两张价不同（第二张 2K，目录里 2K 加价）：卡上出「逐镜」明细，每一行的字和单位就是那一镜节点发送键上印的那一格
//      （价只有一个主人 `quoteFinalRequest`，卡和键走同一条约价 IPC、同一个印价出口）。中英各拍一张。
//      明细展开着在节点上换比例（不影响价）：卡重问价那一下明细不消失、不被收起，回来后仍 = 发送键。
import { clickOrFail, expect, expectAbsent, proveProbe, textLineBoxes } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { FIXTURE_APIMART_MODEL, FIXTURE_APIMART_VENDOR } from './agent-runtime-fixture.mjs'
import {
  CARD_PER_SHOT, CARD_PRIMARY, MONEY, NODE_COMPOSER, armCanvasBridges, canvasRunsOf, createPresenter, offerFacts, pointerAway, pressPrimary,
  pointerFace, primaryLabel, readRun, say, shotNodes,
} from './_spendCardWalk.mjs'
import { closeSpendCard, createRuntimeWalk, openCanvas, recorded } from './agent-runtime-walk-support.mjs'

// 这条走查的前提正好与 unknown-price 那条相反：目录里**有**价目那一行。
// 在这里硬设（而不是靠调用方记得不传），免得哪天默认值翻了面，这条走查悄悄变成另一个世界。
delete process.env.NOMI_WALK_UNPRICED_MODEL

/** 目录里那一行价目的基价（`agent-runtime-fixture.mjs` 的 `APIMART_FIXTURE_PRICING`）。 */
const BASE_PRICE = 0.3
/** 1 美元换 10 积分（`builtinPriceTable` 的换算；这台机器没挑过单位，写的是积分）。 */
const CREDITS_PER_USD = 10
const CARD_TOTAL = '[data-v4-block="spend-total-amount"]'
const chargeLine = (locale, count) => say(locale, 'agentPanelV4.spendCard.total.charge', {
  amount: say(locale, 'generationCommon.composer.sendCost.creditsWords', { value: String(Math.round(BASE_PRICE * CREDITS_PER_USD * count)) }),
})
const present = createPresenter('S_PRICED')
const IMAGE = `${FIXTURE_APIMART_MODEL}@${FIXTURE_APIMART_VENDOR}`
const teacups = (lines) => (tag) => lines.map((line, index) => ({
  title: `${tag} 茶杯 ${index + 1}`, prompt: `${tag} ${line}`,
}))

/**
 * 有价这一档的卡此刻摆着什么（主按钮写什么、动作行有几格），以及主按钮的文字占几行。
 * 「一行」直接数文字的行盒，不看盒子高度：按钮高度由 `h-7` 写死、折行时也不变（`< 24` 是它还是 22px 时写的，换尺寸就红；
 * 「与取消钮等高」依赖那一行是 `items-center`，换了对齐就恒真）。`tag` 标这一组是哪一张卡，四组实测记进 report.json。
 */
async function pricedRow(card, tag) {
  const primary = card.locator(CARD_PRIMARY)
  const actionCells = card.locator('[data-v4-block="card-actions"] > *')
  const box = await primary.boundingBox()
  const cancelBox = await actionCells.first().boundingBox()
  const actions = await actionCells.count()
  const lineBoxes = await textLineBoxes(primary)
  // 中文单张 / 两张、英文单张 / 两张四组：宽、高（连同旁边取消钮的高）、行盒数留在报告里，下次是「看得见在变」而不是「某天突然红」。
  ;(walk.report.pricedRows ??= []).push({ tag, lineBoxes, primaryWidth: box?.width, primaryHeight: box?.height, cancelHeight: cancelBox?.height, actions })
  return {
    primary: ((await primary.textContent()) ?? '').replace('⏎', '').trim(),
    actionCount: actions,
    lineBoxes,
  }
}

/** ⑥ 两张一起摆、报得出价：看完就关（「取消」），让等这张卡的那个回合收尾。 */
async function twoShotPricedCard(walk, win, locale, lines) {
  const two = await present(walk, win, { locale, kind: 'image', model: IMAGE, shots: teacups(lines) })
  await pointerAway(win)
  const row = await pricedRow(two.card, `${locale} two`)
  expect(row.primary, `${locale}：主按钮「全部生成（2）」`).toBe(primaryLabel(locale, { count: 2, kind: 'image' }))
  expect(row.primary, `${locale}：主按钮不带金额`).not.toMatch(MONEY)
  await expect(two.card.locator(CARD_TOTAL), `${locale}：两张同价，左边写着一共多少`).toHaveText(chargeLine(locale, 2))
  expect(row.actionCount, `${locale}：动作行只保留取消和主按钮`).toBe(2)
  expect(row.lineBoxes, `${locale}：主按钮的文字占一行，不折行`).toBe(1)
  const file = await walk.snap(`priced-two-shots-${locale}`)
  await two.card.screenshot({ path: file.replace(/\.png$/, '-card.png') })
  await closeSpendCard(two.card, `${locale}：看完关掉两张的卡`)
  await recorded(two.turnDone.received, `${locale}: the two-shot generate returns once its card was closed`)
}

/**
 * ⑦ 两张价不同：第二张 2K（`APIMART_FIXTURE_PRICING` 里 2K 加价），卡上才出「逐镜」明细（同价不出，见 ⑥）。
 * 每一行比的是**看得见的字**：卡上那一行的数和单位记号 = 点那一镜、它的生成框打开后发送键上印的那一格。
 */
async function perShotPricesMatchSendKeys(walk, win, locale, lines) {
  const two = await present(walk, win, {
    locale, kind: 'image', model: IMAGE, shots: teacups(lines),
    revise: ids => [{ shotId: ids[1], options: [{ name: 'resolution', value: '2K' }] }],
  })
  await pointerAway(win)
  const fold = two.card.locator(CARD_PER_SHOT)
  await expect(fold, `${locale}：两镜价不同，卡上出逐镜明细`).toBeVisible({ timeout: stationTimeout() })
  await clickOrFail(fold.locator('summary'), `${locale}：展开逐镜明细`)
  const foldAlive = await proveProbe(fold, `${locale}：逐镜明细在这张卡上`)
  await expectAbsent(two.card.locator(CARD_TOTAL), { provenBy: foldAlive, message: `${locale}：价不同时数在明细里，左边不再写一遍` })
  const cardAmounts = fold.locator('[data-v4-price-amount]')
  await expect(cardAmounts, `${locale}：逐镜明细一镜一行`).toHaveCount(2)
  const onCard = await cardAmounts.evaluateAll((cells) => cells.map((cell) => ({ text: cell.textContent.trim(), unit: cell.getAttribute('data-v4-price-amount') })))
  expect(onCard[0].text, `${locale}：两镜的价印出来不一样（2K 那一镜加了价）`).not.toBe(onCard[1].text)
  const file = await walk.snap(`priced-per-shot-${locale}`)
  await two.card.screenshot({ path: file.replace(/\.png$/, '-card.png') })
  const nodes = await shotNodes(win, walk.report.projectId, two.operationId)
  const onKeys = []
  for (const [index, shot] of nodes.entries()) {
    await clickOrFail(pointerFace(two.card, shot.nodeId), `${locale}：点对话里第 ${index + 1} 镜那一行`)
    const key = win.locator(`${NODE_COMPOSER} [data-send-cost][data-send-cost-unit]`).first()
    await expect(key, `${locale}：第 ${index + 1} 镜的生成框打开、发送键印着价`).toBeVisible({ timeout: stationTimeout() })
    await expect.poll(async () => (await key.textContent())?.trim(), { message: `${locale}：第 ${index + 1} 镜卡上那一行的字 = 它发送键上的字`, timeout: stationTimeout() }).toBe(onCard[index].text)
    onKeys.push({ text: (await key.textContent()).trim(), unit: await key.getAttribute('data-send-cost-unit') })
    expect(onKeys[index].unit, `${locale}：第 ${index + 1} 镜卡上那一行的单位记号 = 发送键上的`).toBe(onCard[index].unit)
  }
  ;(walk.report.perShotPrices ??= []).push({ locale, onCard, onKeys })
  // 明细展开着，在第 2 镜的生成框里换一个不影响价的参数（比例）：卡要按新请求再问一次价，
  // 新价回来前整组旧价留着（和发送键同一条暂留规则）——明细不先消失一下、展开的不被收起，回来后仍 = 发送键。
  await clickOrFail(win.locator(`${NODE_COMPOSER} [data-parameter-summary]`).first(), `${locale}：打开第 2 镜的参数面板`)
  const panel = win.locator('[data-agent-parameter-panel="true"]').first()
  await expect(panel, `${locale}：第 2 镜的参数面板打开`).toBeVisible({ timeout: stationTimeout() })
  let aspect = null
  for (const control of ['aspect_ratio', 'size', 'ratio', 'image_size']) {
    const option = panel.locator(`[data-agent-parameter-control="${control}"] [role="radio"][aria-checked="false"]:not([disabled])`).first()
    if (await option.count()) { aspect = option; break }
  }
  expect(aspect, `${locale}：第 2 镜的参数面板里有可换的比例`).not.toBeNull()
  const unfolded = await fold.evaluate((details) => {
    window.__perShotFoldDropped = false
    const observer = new MutationObserver(() => {
      if (!details.isConnected || !details.open) window.__perShotFoldDropped = true
    })
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
    window.__perShotFoldObserver = observer
    return details.open
  })
  expect(unfolded, `${locale}：换比例之前逐镜明细是展开的`).toBe(true)
  await clickOrFail(aspect, `${locale}：第 2 镜换一个比例（不影响价）`)
  await expect.poll(async () => (await win.locator(`${NODE_COMPOSER} [data-send-cost][data-send-cost-unit]`).first().textContent())?.trim(), { message: `${locale}：换比例后第 2 镜发送键的价不变`, timeout: stationTimeout() }).toBe(onCard[1].text)
  await expect.poll(async () => (await cardAmounts.allTextContents()).map((text) => text.trim()), { message: `${locale}：换比例后卡上逐镜价仍 = 发送键`, timeout: stationTimeout() }).toEqual(onCard.map((cell) => cell.text))
  const dropped = await win.evaluate(() => { window.__perShotFoldObserver?.disconnect(); return window.__perShotFoldDropped })
  expect(dropped, `${locale}：换比例那一下逐镜明细没有消失、没有被收起`).toBe(false)
  await win.keyboard.press('Escape')
  await pointerAway(win)
  await closeSpendCard(two.card, `${locale}：看完关掉价不同的那张卡`)
  await recorded(two.turnDone.received, `${locale}: the per-shot generate returns once its card was closed`)
}

const walk = await createRuntimeWalk('spend-priced-card', { generationProvider: 'apimart', trustFixtureOrigin: true })
let failure
try {
  const { win } = await walk.start({ first: true })
  await armCanvasBridges(win)
  const { projectId } = await walk.newProject()
  await openCanvas(win)

  // ── ① 有价这一档 ──
  const { card, operationId, turnDone } = await present(walk, win, { locale: 'zh-CN', kind: 'image', model: IMAGE, shots: teacups(['一只青瓷茶杯，晨光斜照']) })
  const cardProbe = await proveProbe(card, '有价的付费卡摆在介入槽里')
  await pointerAway(win)
  const single = await pricedRow(card, 'zh-CN single')
  expect(single.primary, '单张的主按钮是「生成」').toBe(primaryLabel('zh-CN', { count: 1, kind: 'image', single: true }))
  expect(single.primary, '主按钮不带金额').not.toMatch(MONEY)
  await expect(card.locator(CARD_TOTAL), '左边写着这一张扣多少').toHaveText(chargeLine('zh-CN', 1))
  expect(walk.fixture.images, '卡还没按之前，一次供应商生成都没发生').toHaveLength(0)
  await walk.snap('priced-card-zh')

  // ── ② + ③ 按下去：真的发出去，而且账本记的是同一个数 ──
  const [drafted] = await shotNodes(win, projectId, operationId)
  await pressPrimary(card, '卡上的主按钮「生成」')
  await expect.poll(() => walk.fixture.images.length, { message: '按下「生成」之后，供应商真的收到一次生成请求', timeout: stationTimeout({ operations: 6 }) }).toBe(1)
  await recorded(turnDone.received, 'generate returns once the user pressed generate')
  const submitted = JSON.stringify(walk.fixture.images[0].body)
  expect(submitted, '发给供应商的就是卡上那一镜的提示词').toContain('青瓷')
  expect(submitted, '发给供应商的就是卡上那个模型').toContain(FIXTURE_APIMART_MODEL)
  await expect.poll(async () => (await offerFacts(win, projectId, operationId)).handOvers.map((entry) => entry.outcome),
    { message: '这一镜交到了', timeout: stationTimeout({ operations: 6 }) }).toEqual(['accepted'])
  const offer = await offerFacts(win, projectId, operationId)
  expect(offer.productionJobs, '制作 Run 自己一笔作业都没派（钱的那一下在画布那一镜的单镜 Run 上）').toBe(0)
  const [canvasRun] = await canvasRunsOf(win, projectId, operationId)
  const sealed = await readRun(win, projectId, canvasRun.runId)
  const envelope = (sealed?.gates ?? []).filter((gate) => gate.scope === 'budget_envelope' && gate.authorizationEnvelope).at(-1)?.authorizationEnvelope
  expect(envelope?.jobs?.[0]?.price?.maximum, '画布那一镜冻住的授权信封里的金额 = 目录那一行的价').toBe(BASE_PRICE)
  expect(envelope?.budget?.unknownJobCount ?? 0, '这一镜的价是知道的，未知计数必须是 0').toBe(0)

  // ── ④ 产物真的落回那个节点，卡收起来 ──
  await expect.poll(async () => (await canvasRunsOf(win, projectId, operationId))[0]?.artifacts.length ?? 0,
    { message: '产物真的落盘——这就是用户说的「出图」', timeout: stationTimeout({ operations: 6 }) }).toBeGreaterThan(0)
  await expect.poll(async () => (await shotNodes(win, projectId, operationId))[0]?.node?.status,
    { message: '草稿那一刻建的那个节点变成 success', timeout: stationTimeout({ operations: 6 }) }).toBe('success')
  expect((await shotNodes(win, projectId, operationId))[0]?.nodeId, '还是草稿那一刻建的那个节点').toBe(drafted.nodeId)
  await expectAbsent(card, { provenBy: cardProbe, message: '答完的卡要收起来' }, stationTimeout({ operations: 6 }))
  await walk.snap('priced-card-after-generate-zh')

  // ── ⑥ 两张一起摆（中文）──
  await twoShotPricedCard(walk, win, 'zh-CN', ['一只青瓷茶杯，晨光斜照', '一只青瓷茶杯，傍晚逆光'])
  // ── ⑦ 两张价不同（中文）──
  await perShotPricesMatchSendKeys(walk, win, 'zh-CN', ['一只青瓷茶杯，晨光斜照', '一只青瓷茶杯，正午顶光'])

  // ── ⑤ 英文：同一档再摆一张新卡（按过的那张已经收起来了，看不到「待确认」的英文长相）──
  await win.evaluate(() => localStorage.setItem('nomi:locale:v1', 'en'))
  await win.reload()
  const en = await present(walk, win, { locale: 'en', kind: 'image', model: IMAGE, shots: teacups(['A celadon teacup in slanting morning light']) })
  await pointerAway(win)
  const enRow = await pricedRow(en.card, 'en single')
  expect(enRow.primary, 'EN：Generate').toBe(primaryLabel('en', { count: 1, kind: 'image', single: true }))
  expect(enRow.primary, 'EN: the primary button carries no amount').not.toMatch(MONEY)
  await expect(en.card.locator(CARD_TOTAL), 'EN: the charge sits left of the buttons').toHaveText(chargeLine('en', 1))
  await walk.snap('priced-card-en')
  // EN 这张只是来看长相的；看完就答（「取消」），让等它的那个回合收尾。
  await closeSpendCard(en.card, 'close the EN card')
  await recorded(en.turnDone.received, 'the EN generate returns once its card was closed')

  // ── ⑥ 两张一起摆（英文）──
  await twoShotPricedCard(walk, win, 'en', ['A celadon teacup in slanting morning light', 'A celadon teacup against the evening light'])
  // ── ⑦ 两张价不同（英文）──
  await perShotPricesMatchSendKeys(walk, win, 'en', ['A celadon teacup in slanting morning light', 'A celadon teacup under the noon sun'])

  walk.report.verified = [
    'priced-card-keeps-count-on-primary-not-footer-zh-and-en', 'generate-really-reaches-the-vendor', 'canvas-run-ledger-records-the-catalog-price',
    'artifact-lands-on-the-node-the-draft-created', 'two-shot-primary-one-line-zh-and-en',
    'per-shot-price-on-card-equals-send-key-zh-and-en', 'per-shot-fold-survives-node-param-edit-zh-and-en',
  ]
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
