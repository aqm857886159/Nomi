#!/usr/bin/env node
// 核心冒烟 · **花钱路最小的那一条**（2026-09-22 登记进 CORE_SMOKE_SCENARIOS）。
//
// 守的那件事：「Agent 要花钱 → 面板上出一张付费卡 → 用户按「生成」才扣、按「取消」一个节点都不动」这条路
// 每个非纯文档 PR 都走一遍。它此前只在 `agent-spend-card.walk.mjs` 那条大走查里覆盖，而那条不在
// 任何逢 PR 必跑的套件里——09-22 main 上 composer 消失 / 「2 版」打不开那次，CI 是全绿的。
//
// 四条断言（handoff 定的那四条，一条不多）：
//   ① 出卡：Agent 自己不许花钱，钱这一步必须变成介入槽里的一张付费卡，卡指着草稿落下的那个节点（D2：卡 = 指向元素 + 摘要）；
//   ② 确认后供应商**恰收一次**：不是零（点了没反应）、也不是两次（重试/双发把钱花两遍）；
//   ③ 节点出产物：确认之后那个节点真的拿到结果，不是卡在 running；
//   ④「取消」后节点数不变：收回出价不删用户的任何节点（09-21 Q3 用户原话「不生成≠我的节点没了」）。
//
// 零付费：远端只有 `loopbackProvider`（`agent-runtime-fixture.mjs` 起的真 HTTP 回环服务，零额度）。
// SDK、IPC、ProductionRun、渲染层、落盘全是真的；不灌 store、不直调桥、不伪造待决状态。
//
// 用法：
//   pnpm run build && pnpm run test:core-smoke -- --fixture empty
//   pnpm run build && node tests/ux/core-smoke-spend-confirm.walk.mjs   （单跑，默认 empty + confirm 例）
import { DEFAULT_TIMEOUT_MS, clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import {
  expectCanvasViewportHeld, recordCanvasViewportWrites, sameCanvasViewport, waitForCanvasViewportSettled,
} from './_canvasHit.mjs'
import { FIXTURE_APIMART_MODEL, FIXTURE_APIMART_VENDOR, flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  APPROVAL_CARD, CANVAS_PANEL, INTERVENTION_CONFIRM, INTERVENTION_REJECT,
  expandResidentPanel, readProject, recorded, sendCanvas,
} from './agent-runtime-walk-support.mjs'
import { launchCoreSmoke } from './core-smoke/fixture.mjs'
import { CARD_EDITORS, POINTER, cardFacts, pointerFace } from './_spendCardWalk.mjs'
import { uiText } from './full-walk/invariants.mjs'

const ASK = 'CORE_SMOKE_SPEND：帮我生成一张六棱柱的图。'
const PLAN_CALL = 'core-smoke-spend-plan'
const GENERATE_CALL = `${PLAN_CALL}-generate`
const PROMPT = '一个悬浮的六棱柱，柔和的演播室灯光'

const smoke = await launchCoreSmoke({
  name: 'spend-confirm',
  // 这条场景只需要自己那一个空图片节点当落点；卡上的草稿由 agent 建，不预置待决状态。
  seed: () => ({ nodes: [], groups: [], edges: [] }),
  needs: ['loopbackProvider', 'fixtureTextModel', 'paidGenerationRoute'],
})
// 清单写了 cases: ['confirm', 'cancel']；runner 一个进程跑一例。单跑时默认 confirm。
const caseId = smoke.caseId || 'confirm'
const fixture = smoke.needs.loopbackProvider
const projectId = smoke.project.projectId

let failed = null
try {
  const win = await smoke.openProject()
  if (process.env.NOMI_WALK_DEBUG === '1') win.on('console', (message) => console.log('[console]', message.type(), message.text().slice(0, 400)))
  await expandResidentPanel(win)
  await expect(win.locator(`${CANVAS_PANEL} [data-v4-block="composer"]`),
    '默认档位就是「每次问我」：钱这一步不许被档位放行').toHaveAttribute('data-approval-mode', 'request')

  const nodesBefore = (await readProject(win, projectId)).payload.generationCanvas.nodes.map((entry) => entry.id).sort()

  // ── agent 只建草稿。付费能力按设计不在模型工具面里（paidBoundary）──────────────────────
  const planner = fixture.expectText({
    label: 'the agent drafts a generation instead of spending on its own',
    match: (body) => flattenRequestText(body).includes('CORE_SMOKE_SPEND'),
    reply: { type: 'tool', id: PLAN_CALL, name: 'draft_shots', args: {
      shots: [{ prompt: PROMPT, taskKind: 'text_to_image', model: `${FIXTURE_APIMART_MODEL}@${FIXTURE_APIMART_VENDOR}`, parameters: { aspect_ratio: '16:9' } }],
    } },
  })
  let operationId
  const draftResult = fixture.expectText({
    label: 'the draft result carries the host-generated operationId',
    match: (body) => {
      const result = (body.messages ?? []).find((message) => message.role === 'tool' && message.tool_call_id === PLAN_CALL)
      if (!result) return false
      operationId = /"operationId":"([^"]+)"/.exec(String(result.content))?.[1]
      return true
    },
    reply: { type: 'hold' },
  })
  const turnDone = fixture.expectText({
    label: 'the turn completes only after the user answered the priced card',
    match: (body) => (body.messages ?? []).some((message) => message.role === 'tool' && message.tool_call_id === GENERATE_CALL),
    reply: { type: 'text', text: 'CORE_SMOKE_SPEND_DONE' },
  })
  await sendCanvas(win, ASK)
  await recorded(planner.received, 'generation draft request')
  await recorded(draftResult.received, 'generation draft result')
  draftResult.release({ type: 'tool', id: GENERATE_CALL, name: 'generate', args: { operationId } })

  // 草稿先落画布：用户看得见 agent 到底要生成什么，钱还没动。
  await expect.poll(async () => (await readProject(win, projectId)).payload.generationCanvas.nodes.length,
    { timeout: DEFAULT_TIMEOUT_MS, message: '草稿要先落成画布上的一个节点' }).toBe(nodesBefore.length + 1)
  const drafted = (await readProject(win, projectId)).payload.generationCanvas.nodes
    .find((entry) => !nodesBefore.includes(entry.id))
  expect(Boolean(drafted), '落地的那个节点要认得出来').toBe(true)

  // ── ① 出卡 ────────────────────────────────────────────────────────────────────────
  const card = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}[data-kind="spend"]`)
  const cardProof = await proveProbe(card, 'The paid confirmation lives in the agent panel intervention slot')
  // 依据：用户拍板「界面不谈钱」（今天全走中转、价格未知，界面不出金额）+ PR #1099：确认按钮不再带价，
  // 所以不再断言卡上有「0.30」。改断言：按钮可见、文案是新文案（取自 i18n 键）、按钮上没有任何金额 / 货币符号。
  const confirmButton = card.locator(INTERVENTION_CONFIRM)
  await expect(confirmButton, '确认按钮在卡上可见').toBeVisible()
  // 按控件名字认（键取词典值）：按钮里还有 aria-hidden 的 ⏎ 键帽，整段可见文字不是它的名字。
  const confirmLabel = uiText(smoke.locale === 'en' ? 'en' : 'zh-CN', 'agentPanelV4.spendCard.generate')
  await expect(confirmButton, '确认按钮的名字是词典键 spendCard.generate 的值（单张：「生成」）').toHaveAccessibleName(confirmLabel)
  expect((await confirmButton.innerText()), '确认按钮上不含金额或货币符号').not.toMatch(/[¥￥$€£]|[0-9]/)
  // 付费确认拆开（2026-11-15）：镜头住在对话里那一组（一行一个、指着节点），确认条只剩共同参数 + 按钮；
  // 要看要改就点那一行、去节点上——条上没有指向元素、没有提示词框、没有参数编辑。
  await expect(pointerFace(win, drafted.id), '对话里那一组指着草稿落下的那个节点').toBeVisible()
  await expectAbsent(card.locator(POINTER), { provenBy: cardProof, message: '确认条上不再放指向元素' })
  await expectAbsent(card.locator(CARD_EDITORS), { provenBy: cardProof, message: '卡上没有可改的东西' })
  expect(fixture.images, '卡还没答，一次媒体请求都不许发').toHaveLength(0)
  const nodesWithDraft = (await readProject(win, projectId)).payload.generationCanvas.nodes.map((entry) => entry.id).sort()

  if (caseId === 'cancel') {
    // ── ④「取消」后节点数不变 ──────────────────────────────────────────────────────
    // 09-22 下午用户拍板：「取消」只收回**这一次出价**，节点和草稿都留着。
    await clickOrFail(card.locator(INTERVENTION_REJECT), '收回这次出价')
    await expectAbsent(card, { provenBy: cardProof, message: '收回之后付款卡退出介入槽' })
    const declined = flattenRequestText((await recorded(turnDone.received, 'generate returns once the user closed the card')).body)
    // 付费卡逐镜（2026-09-30）：回执渲染宿主的逐镜结局——没决定的这一镜「没生成、没花钱」，原因是他关了卡。
    expect(declined, '模型读到的是「他关了这张卡」，不是一个错误').toContain('the user cancelled the card before deciding them')
    // 落地轮询在这段时间里对这份计划又跑过好几趟——节点数还是要一个不多一个不少。
    await expect.poll(async () => (await readProject(win, projectId)).payload.generationCanvas.nodes.map((entry) => entry.id).sort(),
      { timeout: DEFAULT_TIMEOUT_MS, message: '「取消」一个节点都不删（09-21 Q3：不生成≠我的节点没了）' })
      .toEqual(nodesWithDraft)
    expect(fixture.images, '「取消」之后一次媒体请求都没发出去').toHaveLength(0)
    console.log(`[core-smoke] spend-confirm/cancel 通过：节点 ${nodesWithDraft.length} 个不变，媒体请求 0 次`)
  } else {
    // ── ② 确认后供应商恰收一次 · ③ 节点出产物 ──────────────────────────────────────
    // 点确认之前的视口：付费卡落地不许挪画布（用户原话「付费卡点击之后画布就闪动一下」——落地层以前会
    // 请求一次适应视图，2026-09-25 拍板删了）。基线在视口停稳时读；另挂一个改写记录器，抓首尾相同的来回闪。
    const viewportBeforeConfirm = await waitForCanvasViewportSettled(win)
    const viewportWrites = await recordCanvasViewportWrites(win)
    await clickOrFail(card.locator(INTERVENTION_CONFIRM), '按下「生成」')
    // 先等出站请求（那是「钱真的动了」的第一个证据），再等 `generate` 把结论递回正在等的那个回合。
    // 被拒写在那一镜那一行第二行里：一起等，不让「没发出去」以超时的形状报出来。
    await expect.poll(async () => {
      if (fixture.images.length > 0) return 'sent'
      const facts = await cardFacts(win)
      const said = [...(facts?.notices ?? []).map((notice) => notice.text), ...(facts?.rowFailures ?? [])]
      return said.length ? `refused: ${said.join(' | ')}` : 'waiting'
    }, { timeout: DEFAULT_TIMEOUT_MS, message: '按下「生成」之后必须有结论（发出去了，或者卡上说了为什么不行）' }).toBe('sent')
    expect(fixture.images, '确认之后供应商要收到这一次生成').toHaveLength(1)
    await recorded(turnDone.received, 'generate returns once the user approved')
    // 「恰一次」不是「至少一次」：再等一段，重试 / 双发会在这里现形。
    await win.waitForTimeout(1_500)
    expect(fixture.images, '一次确认只许扣一次：出站媒体请求恰好一次').toHaveLength(1)
    await expect.poll(async () => {
      const node = (await readProject(win, projectId)).payload.generationCanvas.nodes.find((entry) => entry.id === drafted.id)
      return node?.status
    }, { timeout: DEFAULT_TIMEOUT_MS, message: '确认之后那个节点要真的拿到产物' }).toBe('success')
    const node = (await readProject(win, projectId)).payload.generationCanvas.nodes.find((entry) => entry.id === drafted.id)
    expect(Boolean(node?.result?.url), '产物要有真的地址，不是一个空壳成功态').toBe(true)
    // 卡退场要等**跑完**，不是按下去那一刻：确认之后卡留在槽里显示这一单正在执行，产物落定才收起来
    // （`agent-spend-confirm-executes.walk.mjs:187` 也是等节点 success 之后才判它不在）。
    // 2026-09-22 登记这条场景时把这句写在了点击的下一行，于是 empty/used 两个夹具都红在同一处——
    // 红的是断言的先后，不是生产链路。
    await expectAbsent(card, { provenBy: cardProof, message: '产物落定之后付款卡退出介入槽' })
    await expect.poll(async () => (await readProject(win, projectId)).payload.generationCanvas.nodes.map((entry) => entry.id).sort(),
      { timeout: DEFAULT_TIMEOUT_MS, message: '确认也不许凭空多出或少掉节点' }).toEqual(nodesWithDraft)
    // 产物落定、卡已退场之后再连续取样 1.5s：视口始终等于点确认之前那一帧（容差 0.5px / 0.001 缩放）。
    await expectCanvasViewportHeld(win, viewportBeforeConfirm,
      '付费卡确认 → 产物落地，画布不许自己平移 / 缩放（「付费卡点击之后画布就闪动一下」）', { holdMs: 1_500 })
    const { writes, detached } = await viewportWrites.read({ stop: true })
    const moved = writes.filter((entry) => !sameCanvasViewport(viewportBeforeConfirm, entry))
    expect(moved, `付费卡确认之后画布中途闪过 ${moved.length} 次（首尾相同也算）—— 基线 ${JSON.stringify(viewportBeforeConfirm)}，`
      + `改写 ${JSON.stringify(moved.slice(0, 6))}`).toEqual([])
    expect(detached, '画布变换层在确认之后被整层重挂（记录器跟丢了，「没闪」无从证明）').toBe(false)
    console.log(`[core-smoke] spend-confirm/confirm 通过：出站 1 次，节点 ${node.id} 落成 success，画布一格未动`)
  }
} catch (error) {
  failed = error
  console.error('[core-smoke] spend-confirm 失败：', error?.stack || error)
  // 宿主拒这一单时，原话只落在主进程日志里（渲染层拿到的只有语义码）。红的时候把它印出来，
  // 省得下一个人像 2026-09-21 Pass 3b 那样只能靠猜。
  const hostLog = (smoke.mainLogTail?.() ?? []).filter((line) => /spend-confirm|capability|generation_/.test(line))
  if (hostLog.length) console.error('[core-smoke] 主进程说：\n' + hostLog.slice(-20).join('\n'))
} finally {
  await smoke.close()
}
process.exit(failed ? 1 : 0)
