#!/usr/bin/env node
// 真实用户任务（R13/R16，D2 第③步，SpendCardQ1 板）：**「帮我生成一张六棱柱」→ 我点卡上那一镜、去节点的生成框里
// 把清晰度改成 2K、提示词补半句 → 旧卡不发、定位核对这镜 → 点名原镜头重新出卡并再次确认。**
// 真的发出去、真的出图、产物落回草稿那一刻建的那个节点、卡收起来。
//
// 卡上没有可改的东西（设计系统 §1.0：改参数的家只有节点；depcruise chat-card-no-import-node-editor 守）。
// 摘要跟着节点变，但改了提示词，旧卡上的同意不能转给新内容。新卡确认后走画布单节点提交，
// 发出去的就是节点上此刻那一份——「你批准的是 A、我们发出去的是 B」在结构上做不出来。
//
// 只有远端供应商是 loopback 夹具（零额度）；SDK、IPC、ProductionRun、渲染层、落盘全是真的。
// 走查像真人一样点：打字、看卡、点指向元素、在节点的生成框里换清晰度、接着打字、按「生成」——不灌 store、不直调桥。
//
// 这台机器上的模型**没有价目**：跑「干净装机」那一档（内置生成模型一条价都没有），按钮上照实写「价未知」，一个数都不写。
// 有价那一档由 `agent-spend-priced-card.walk.mjs` 走完。
//
// 2026-09-21 那条真 bug 的阳性对照留着：合同编译曾把候选里每个不在 `module.parameterSchema` 的参数整包丢掉，
// 线缆上跑的是档案默认值（卡上选 2K、供应商收到 1k）。现在参数从节点经画布那一台发出，断言照样钉「不能还是 1k」。
import { clickOrFail, expect, expectAbsent, proveProbe, textLineBoxes } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { FIXTURE_APIMART_MODEL, FIXTURE_APIMART_VENDOR, flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  CARD_CANCEL, CARD_NOTICE, CARD_PRIMARY, NODE_COMPOSER, armCanvasBridges, canvasRunsOf, cardFacts, createPresenter, editNodeParameter, offerFacts,
  pointerAway, pointerFace, pressPrimary, pricePhrase, primaryLabel, readRun, say, seenHighlights, shotNodes, watchCanvasHighlights,
} from './_spendCardWalk.mjs'
import { createRuntimeWalk, openCanvas, recorded, sendCanvas } from './agent-runtime-walk-support.mjs'

// 目录里没有价目 = 干净装机的真实处境。
process.env.NOMI_WALK_UNPRICED_MODEL = '1'

/** 在节点的生成框里接着打的那半句。挑一个原提示词里没有的词，线缆上找得到才算数。 */
const EDITED_PROMPT_TAIL = '，背景加一层薄雾'
const EDITED_RESOLUTION = '2K'
const LOCALE = 'zh-CN'

function expectUnknownPrice(facts) {
  expect(facts.confirm?.price, '这台机器算不出价：按钮上照实写「价未知」').toBe(pricePhrase(LOCALE, null))
  expect(facts.cardText, '算不出就一个数都不写').not.toMatch(/[¥￥$€£]|\d+\.\d{2}/)
}

const present = createPresenter('S_SPEND_EXEC')
const walk = await createRuntimeWalk('spend-confirm-executes', { generationProvider: 'apimart', trustFixtureOrigin: true })
let failure
try {
  const { win } = await walk.start({ first: true })
  await armCanvasBridges(win)
  const { projectId } = await walk.newProject()
  await openCanvas(win)

  // ① Agent 只起草——付费能力不在模型工具面里（paidBoundary），钱那一下只能由人按。卡摆在介入槽里等着。
  const { card, operationId, turnDone: initialTurn, waitForTurnEnd } = await present(walk, win, {
    locale: LOCALE, kind: 'image', model: `${FIXTURE_APIMART_MODEL}@${FIXTURE_APIMART_VENDOR}`, aspectRatio: '16:9',
    shots: (tag) => [{
      title: `${tag} 六棱柱`, prompt: `${tag} 一个悬浮的六棱柱，柔和的演播室灯光`,
    }],
  })
  const initialProbe = await proveProbe(card, '付费卡摆在 Agent 面板的介入槽里')
  const [drafted] = await shotNodes(win, projectId, operationId)
  expect(drafted?.nodeId, '起草那一刻这一镜就落在画布上').toBeTruthy()
  await pointerAway(win)
  const before = await cardFacts(win)
  expect(before.title, '确认条不画标题问话（按钮说了「生成」）').toBeNull()
  expect(before.pointers.map((pointer) => pointer.id), '对话里那一组就是这一镜').toEqual([drafted.nodeId])
  expect(before.pointersOnBar, '确认条上一个指向元素都没有').toBe(0)
  expect(before.confirm?.text, '单张的主按钮是「生成」').toBe(primaryLabel(LOCALE, { count: 1, kind: 'image', single: true }))
  expect(before.editors, '卡上没有任何可改的东西（改参数的家只有节点）').toBe(0)
  expectUnknownPrice(before)
  expect(walk.fixture.images, '卡还没按之前，一次供应商生成都没发生').toHaveLength(0)

  // ② 点卡上那一镜 → 节点的生成框为它打开 → 在那里把清晰度换成 2K（真的点开参数面板再选一项）。
  await clickOrFail(pointerFace(card, drafted.nodeId), '点对话里那一镜那一行')
  const composer = win.locator(NODE_COMPOSER)
  await expect(composer, '这一镜的生成框打开了').toBeVisible({ timeout: stationTimeout() })
  const resolution = await editNodeParameter(win, drafted.nodeId, 'resolution', { pick: EDITED_RESOLUTION })
  expect(resolution.after, '节点上的清晰度就是选完的那个').toBe(EDITED_RESOLUTION)

  // ②b 在同一个生成框里接着打半句提示词。
  const promptBox = composer.locator('[contenteditable="true"], textarea').first()
  await expect(promptBox, '生成框里的提示词框').toBeVisible()
  await promptBox.click()
  // 到整段提示词的末尾（不是这一个折行的行尾：单按 End 会把半句插进折行处）。
  await win.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await win.keyboard.type(EDITED_PROMPT_TAIL)
  await expect.poll(async () => (await shotNodes(win, projectId, operationId))[0]?.node?.prompt ?? '',
    { message: '打的字真的接在节点提示词的末尾', timeout: stationTimeout() }).toMatch(new RegExp(`${EDITED_PROMPT_TAIL}\\s*$`))
  await win.keyboard.press('Escape')
  await pointerAway(win)
  // 确认条那一行共同参数从节点现算：节点上改了，条上跟着说 2K（单镜时它的参数就是共同参数）。
  await expect.poll(async () => (await cardFacts(win))?.params ?? '', { message: '确认条那一行参数跟着节点说 2K', timeout: stationTimeout() }).toContain(EDITED_RESOLUTION)
  await walk.snap('spend-card-after-node-edit')

  // ③ 提示词在出卡后变了。必须有明确的本机拒发记录，零请求或任意报错都不够。
  const latest = async () => (await readRun(win, projectId, operationId))?.generationPlan?.presentations?.at(-1)
  await pressPrimary(card, '按旧卡的生成按钮')
  await expect.poll(async () => walk.fixture.images.length || Boolean((await latest())?.handOvers?.[0]?.settled),
    { message: '等这次交接落定，误发时立即暴露', timeout: stationTimeout({ operations: 4 }) }).toBeTruthy()
  const stale = await latest()
  const attempt = stale?.handOvers?.[0]
  walk.report.staleQuote = { outcome: attempt?.settled?.outcome, code: attempt?.settled?.failure?.code,
    hasCanvasRun: Boolean(attempt?.canvasRunId), images: walk.fixture.images.length }
  expect(walk.report.staleQuote).toEqual({ outcome: 'not_sent', code: 'generation_requote_required', hasCanvasRun: false, images: 0 })
  expect(stale.canvasStamps?.[drafted.shotId]).toBeTruthy()
  const recovery = say(LOCALE, 'agentPanelV4.spendCard.failure.generation_requote_required')
  await expect.poll(async () => (await cardFacts(win))?.rowFailures ?? [],
    { message: '指出这一镜要重新确认', timeout: stationTimeout() }).toContain(recovery)
  // textContent 读得出省略号后面的内容，还要保证用户不悬停就能看到完整的下一步。
  const failedRow = pointerFace(card, drafted.nodeId)
  const detail = failedRow.locator('[data-line-state]')
  await expect(detail).toBeVisible({ timeout: stationTimeout() })
  await expect(detail).toHaveText(recovery)
  expect((await failedRow.getAttribute('title'))?.split('\n').at(-1), '整行悬停提示保留完整的下一步').toBe(recovery)
  expect(await failedRow.getAttribute('aria-label')).toContain(recovery)
  expect(await textLineBoxes(detail), '恢复提示仍占一行').toBe(1)
  const width = await detail.evaluate(el => {
    // 大行把文字放在内部截断的 span，紧凑行在状态本身截断。量真正承载文字的那个框。
    const text = el.firstElementChild ?? el
    return { content: text.scrollWidth, available: text.clientWidth }
  })
  walk.report.reconfirmWidth = width
  expect(width.content, '恢复提示末尾不能被省略').toBeLessThanOrEqual(width.available)
  const guidance = card.locator(CARD_NOTICE)
  await expect(guidance).toBeVisible({ timeout: stationTimeout() })
  await expect(guidance).toHaveText(say(LOCALE, 'agentPanelV4.spendCard.reconfirmAfterDismiss', {
    dismissLabel: (await card.locator(CARD_CANCEL).innerText()).trim(),
  }))
  await walk.snap('spend-card-reconfirm-edited-shot')
  await watchCanvasHighlights(win)
  await pressPrimary(card, '失效卡的主按钮只带我去看原镜头')
  await expect.poll(async () => (await seenHighlights(win)).some((seen) => seen.nodeId === drafted.nodeId && seen.value === 'flash'),
    { message: '定位到改过的节点', timeout: stationTimeout() }).toBe(true)
  await clickOrFail(card.locator(CARD_CANCEL), '收回这次出价，保留节点')
  await expectAbsent(card, { provenBy: initialProbe, message: '旧卡退出介入槽' })
  await recorded(initialTurn.received, '旧卡收回后原回合结束')
  await waitForTurnEnd()
  expect(await offerFacts(win, projectId, operationId), '定位没有重发或多交一笔').toMatchObject({
    closedBy: 'user_closed', productionJobs: 0, handOvers: [{ shotId: drafted.shotId, by: 'gesture', canvasRunId: null, outcome: 'not_sent' }],
  })

  // 明确没发出的镜头不在「尚未决定」里。点名这一镜重新出价，沿用原计划和同一个节点。
  const id = 'S_SPEND_REQUOTE'
  const reopen = walk.fixture.expectText({ label: 're-quote the edited shot', match: (body) => flattenRequestText(body).includes(id),
    reply: { type: 'tool', id, name: 'generate', args: { operationId, shotIds: [drafted.shotId] } } })
  const turnDone = walk.fixture.expectText({ label: 'new card answered by the user',
    match: (body) => (body.messages ?? []).some((message) => message.role === 'tool' && message.tool_call_id === id),
    reply: { type: 'text', text: 'S_SPEND_REQUOTE_DONE' } })
  await sendCanvas(win, id + '：只重新确认改过的六棱柱这一镜。')
  await recorded(reopen.received, '点名同一镜')
  await expect(card.locator(CARD_PRIMARY)).toContainText(before.confirm.text, { timeout: stationTimeout({ operations: 4 }) })
  const cardProbe = await proveProbe(card, '这次必须重新等我点头')
  const fresh = await latest()
  expect(fresh.presentationId).not.toBe(stale.presentationId)
  expect(fresh.canvasStamps?.[drafted.shotId]).toBeTruthy()
  expect(fresh.canvasStamps[drafted.shotId]).not.toBe(stale.canvasStamps[drafted.shotId])
  const shown = await cardFacts(win)
  expect(shown.pointers.map((pointer) => pointer.id)).toEqual([drafted.nodeId])
  expect(shown.params).toContain(EDITED_RESOLUTION)
  expectUnknownPrice(shown)
  expect(walk.fixture.images, '重新出卡没有代替我同意').toHaveLength(0)
  await pressPrimary(card, '确认新卡才生成')
  await expect.poll(async () => {
    if (walk.fixture.images.length > 0) return 'sent'
    const facts = await cardFacts(win)
    const said = [...(facts?.notices ?? []).map((notice) => notice.text), ...(facts?.rowFailures ?? [])]
    return said.length ? `refused: ${said.join(' | ')}` : 'waiting'
  }, { message: '按下「生成」之后必须有结论（发出去了，或者卡上说了为什么不行）', timeout: stationTimeout({ operations: 6 }) }).toBe('sent')
  expect(flattenRequestText((await recorded(turnDone.received, 'generate returns once the user approved the card', stationTimeout({ operations: 6 }))).body),
    '模型读到「用户点了生成、已经开始生成」').toContain('All 1 shot(s) on the card are generating')

  // ③-b 发出去的就是节点上那一份：补的那半句、改后的清晰度都在线缆上。
  expect(walk.fixture.images, '供应商只收到这一笔').toHaveLength(1)
  const outbound = walk.fixture.images[0].body
  expect(String(outbound?.prompt ?? ''), '发出去的就是卡上那一镜').toContain('六棱柱')
  expect(String(outbound?.prompt ?? ''), '节点上补的那半句提示词随请求发到了供应商').toContain(`柔和的演播室灯光${EDITED_PROMPT_TAIL}`)
  // 线缆上的写法是小写档位串（apimart 那条 mapping 的 paramMap 对 resolution 做 toLowerCase）：按大小写归一之后比。
  expect(String(outbound?.resolution ?? '').toLowerCase(), '节点上选的清晰度真的出现在发给供应商的报文里').toBe(EDITED_RESOLUTION.toLowerCase())
  expect(String(outbound?.resolution ?? '').toLowerCase(), '不能还是档案默认的那一档——那正是「你批准的是 A、我们发出去的是 B」').not.toBe('1k')

  // 宿主账本：这一次出价按「已交给画布」关，这一镜是用户按「生成」交出去的；画布那一镜的单镜 Run 封进合同的请求带着 2K。
  await expect.poll(async () => (await offerFacts(win, projectId, operationId)).handOvers.map((entry) => `${entry.by}:${entry.outcome}`),
    { message: '这一镜的交接落定为「交到了」', timeout: stationTimeout({ operations: 6 }) }).toEqual(['gesture:accepted'])
  const offer = await offerFacts(win, projectId, operationId)
  expect(offer.closedBy, '出价按「已交给画布」关').toBe('handed_to_canvas')
  expect(offer.productionJobs, '制作 Run 自己一笔作业都没派（一台发动机：作业住在画布那一镜的单镜 Run 里）').toBe(0)
  const [canvasRun] = await canvasRunsOf(win, projectId, operationId)
  const sealed = (await readRun(win, projectId, canvasRun.runId))?.generationPlan?.candidate
  expect(JSON.stringify(sealed?.parameters?.request ?? null), '画布那一镜封进合同的请求带着节点上改后的清晰度').toMatch(/"resolution":"2k"/i)

  // ④ 产物真的落回草稿那一刻建的那个节点；卡答完就收起来；全程只有这一个节点。
  await expect.poll(async () => (await canvasRunsOf(win, projectId, operationId))[0]?.artifacts.length ?? 0,
    { message: '产物真的落盘——这就是用户说的「出图」', timeout: stationTimeout({ operations: 6 }) }).toBeGreaterThan(0)
  await expect.poll(async () => (await shotNodes(win, projectId, operationId))[0]?.node?.status,
    { message: '还是草稿那一刻建的那个节点，变成 success', timeout: stationTimeout({ operations: 6 }) }).toBe('success')
  await expectAbsent(card, { provenBy: cardProbe, message: '答完的卡要收起来（问题答完了就不该还在等人答）' }, stationTimeout({ operations: 6 }))
  const nodes = await win.evaluate(() => (window.__nomiCanvasStore?.getState().nodes ?? []).map((node) => node.id))
  expect(nodes, '全程只有一个节点（起草 / 改参数 / 出图共用同一个节点）').toEqual([drafted.nodeId])
  expect(walk.fixture.images, '从旧卡拒发到原节点拿到结果，全程只发一笔').toHaveLength(1)
  await walk.snap('spend-confirm-really-generated')

  walk.report.verified = [
    'card-waits-in-intervention-slot-with-no-editors', 'param-edited-on-the-node-card-summary-follows',
    'stale-quote-refused-and-locate-only', 'fresh-quote-waits-for-a-new-gesture',
    'prompt-edited-on-the-node-reaches-the-wire', 'the-edit-really-reaches-the-provider-on-the-wire',
    'sealed-canvas-contract-carries-the-edit', 'the-node-really-gets-its-artifact-and-the-card-folds-away',
  ]
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
