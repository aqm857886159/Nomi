#!/usr/bin/env node
// 真实用户任务（R13）：**「在画布上加一个图片节点，提示词写：…。先别生成。」之后，屏上说的是不是真话。**
//
// 2026-09-24 真模型走查（Windows，DeepSeek V4 Pro）：Agent 调用旧工具 建好草稿、回「等你说一声就生成」，
// 节点却立刻挂上「排队中 · 第 1/1」，右上角任务按钮变蓝亮 1——说了「先别生成」的人读到的是「在排队、要扣钱」。
// 盘上实查那一刻：Run draft、0 个 job、0 道门、账本 0、供应商 0 次请求。钱没花，是字说错了。
// 同一次还查出：Agent 派出去的镜「生成中」是一层 8-25 的旧遮罩（模糊 + 大 N），9-08 普通节点换像素动画时没跟上。
//
// 用户拍板（样张 docs/design/2026-09-24-draft-shot-honest-status-mockup.html）：
//   ① 草稿节点不说排队；③ 报价卡在等人那一刻也不说排队；④ 点了之后生成中走普通节点那一套（像素等待面 + 状态行）。
//   2026-09-30（付费卡① 第 12 条「没点就不叫排队中」+ 协调会话：每一种状态都要有自己的标记）：① ③ 从「什么都不挂」
//   改成各挂一个中性小标——草稿「还没生成」、报价卡在等「等你确认」（不转圈、不带钟、不说排队）。以前的「什么都不挂」
//   让用户分不清「在等我」「没人管」还是「出错了」；判定仍只看盘上的事实（没有任务 = 没被批过）。
//   ② 任务面板那一半由 #869（2026-09-25 拍板的任务面板样张）接手：add_shots 建的草稿不进任务列表，
//   报价卡在等人时归「等你处理」——这里按那一版断言，不另立一套。④ 的画法由 #870 落进节点自己的运行记录。
//
// 2026-10-28（I-double-submit-walks）：②③ 两步按 D2 第③步（#1336，用户 2026-10-23 拍板 Q3c / Q1）之后的规矩断言——
//   以前「报价卡在等人 = 这一镜归制作流程，节点 ↑ 按不下去」（#875）；现在面板出价开着、这一镜还没决定时，节点 ↑ 可按：
//   按下去就是用户对这一镜的决定（画布发这一镜，卡认出、不再交）。卡上点了「生成」之后这一镜交给画布那一台，
//   同一镜只发一次靠「同节点在途」挡——这时节点 ↑ 按下去先问「再发一次」（3797fde0c：人亲手点不再被置灰拒绝），没确认就不发。规矩的唯一说法在概念登记
//   docs/engineering/concept-owners/production.shot-generation-ownership.json 的 notes，这里不另抄。
//   钱的那半句（任何一扇门都不把同一镜交两次）由集成矩阵 electron/capabilityCore/sameShotOnceDoors.e2e.test.ts 兜；
//   这一条真机走查只管屏上说真话 + 按钮态，供应商按镜收几个、盘上 Run 的作业是几个做它的硬证据。
//
// 只有远端供应商是 loopback 夹具（零额度）；SDK、IPC、ProductionRun、渲染层、落盘全是真的。
// 四个时刻，每个都用盘上的 Run 与夹具收到的请求数做硬证据，再看屏上说了什么：
//   草稿 → 报价卡在等 → 点了、供应商那边还在跑（夹具把任务停在 processing）→ 出图。
import { operationIdOf } from './full-walk/brain.mjs'
import fs from 'node:fs'
import path from 'node:path'

import { DEFAULT_TIMEOUT_MS, clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { FIXTURE_APIMART_MODEL, FIXTURE_APIMART_VENDOR, FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import { switchAppLocale } from './_permissionTiersPaidSteps.mjs'
import { canvasRunsOf, offerFacts } from './_spendCardWalk.mjs'
import { expectGeneratingUpAsksBeforeResend } from './_generatingResendGate.mjs'
import {
  APPROVAL_CARD, CANVAS_PANEL, INTERVENTION_CONFIRM,
  chooseAssistantModel, createRuntimeWalk, openCanvas, readProject, recorded, sendCanvas,
} from './agent-runtime-walk-support.mjs'

// 干净装机那一档：目录里没有价目（确认后才封印，报价卡在等人时计划仍是 draft）。
process.env.NOMI_WALK_UNPRICED_MODEL = '1'

const ASK = 'S_DRAFT_HOLD：在画布上加一个图片节点，提示词写：一只在窗台上晒太阳的橘猫。先别生成。'
const GO = 'S_DRAFT_GO：好，现在生成吧。'
const PLAN_CALL = 's-draft-hold-1'
const GENERATE_CALL = 's-draft-go-1'
const TASK_TRIGGER = '[data-task-center-trigger="true"]'
// 制作计划在等确认时有环，交给画布生成后只保留忙碌态。
const TASK_RING = `${TASK_TRIGGER} [data-task-center-ring="true"]`
const TASK_PANEL = '[data-nomi-right-panel="tasks"]'

function readRun(projectRoot, runId) {
  const snapshot = path.join(projectRoot, '.nomi', 'runs', runId, 'run.json')
  if (!fs.existsSync(snapshot)) return null
  return JSON.parse(fs.readFileSync(snapshot, 'utf8')).run
}

/** 供应商收到的、属于这一镜的生成请求（按请求体里的提示词认镜：这条走查只起草这一镜）。 */
const SHOT_PROMPT = '一只在窗台上晒太阳的橘猫'
const shotRequests = (walk) => walk.fixture.images.filter((record) => String(record.body?.prompt ?? '').includes(SHOT_PROMPT))

/** 这个节点此刻在屏上说了什么（只看用户看得见的那几样）。 */
function nodeFace(win, nodeId) {
  return win.evaluate((id) => {
    const node = document.querySelector(`[data-node-id="${id}"]`)
    return {
      present: Boolean(node),
      waiting: Boolean(node?.querySelector('[data-generation-waiting]')),
      phase: node?.querySelector('[data-generation-status]')?.getAttribute('data-phase') ?? null,
      placeholder: node?.querySelector('[data-shot-placeholder-state]')?.getAttribute('data-shot-placeholder-state') ?? null,
      placeholderText: node?.querySelector('[data-shot-placeholder-state]')?.textContent?.trim() ?? null,
      oldOverlay: Boolean(node?.querySelector('.generation-canvas-v2-node__generating-overlay')),
      errorCard: Boolean(node?.querySelector('[role="alert"]')),
    }
  }, nodeId)
}

/** 中性小标的文案（zh / en 各一句，都不说排队）。 */
const NEUTRAL_COPY = {
  not_generated: { zh: '还没生成', en: 'Not generated' },
  awaiting_confirmation: { zh: '等你确认', en: 'Waiting for you' },
}

/**
 * 「这个节点只说了一句中性的真话」：挂着这一态自己的小标（文案对得上界面语言），没有等待面、没有状态行、
 * 没有排队、没有旧遮罩、没有错误卡。
 */
function saysOnly(face, state, locale) {
  return face.present && !face.waiting && face.phase === null && face.placeholder === state
    && face.placeholderText === NEUTRAL_COPY[state][locale] && !face.oldOverlay && !face.errorCard
}

/**
 * 画布落地 host 已经把这个 Run 读进来了吗。节点「什么都不说」只有在它读进来之后才算数——
 * 读进来之前节点本来就什么都不说（那是恒真的空话）。E2E 桥只在 `__nomiE2E` 下挂出来。
 */
function landingHasRun(win, runId) {
  return win.evaluate((id) => Boolean(window.__nomiProductionLandingStore?.getState().runs?.[id]), runId)
}

/** 草稿这一态在屏上的全部证据：节点什么都不说、任务按钮不亮、任务面板里没有这份草稿（#869：草稿不是任务）。 */
async function expectDraftFace(win, walk, nodeId, { runId, locale }) {
  await expect.poll(() => landingHasRun(win, runId), { message: `${locale}：画布落地 host 读到了这份草稿`, timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  await clickOrFail(win.locator(TASK_TRIGGER).first(), `${locale}：打开任务面板`)
  const panelProof = await proveProbe(win.locator(TASK_PANEL), `${locale}：任务面板打开了`)
  await expectAbsent(win.locator(`${TASK_PANEL} [data-task-id="production-run:${runId}"], ${TASK_PANEL} [data-production-task-card]`),
    { provenBy: panelProof, message: `${locale}：还没点头的草稿不在任务列表里` })
  await walk.snap(`draft-task-panel-${locale}`)
  await win.keyboard.press('Escape')
  await expect.poll(async () => saysOnly(await nodeFace(win, nodeId), 'not_generated', locale), { message: `${locale}：草稿节点只挂「还没生成」（不说排队）`, timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  await expect(win.locator(TASK_TRIGGER).first(), `${locale}：任务按钮不是忙碌态`).not.toHaveAttribute('data-task-center-tone', 'busy')
  await expect(win.locator(TASK_TRIGGER).first(), `${locale}：任务按钮待处理数为 0`).toHaveAttribute('data-task-center-pending', '0')
  await expectAbsent(win.locator(TASK_RING), {
    provenBy: await proveProbe(win.locator(TASK_TRIGGER), '任务按钮已挂载'), message: `${locale}：任务按钮不显示进度环`,
  })
  await walk.snap(`draft-${locale}`)
}

// trustFixtureOrigin：卡上「生成」交给画布那一台，画布要从本机夹具取回成图，产品出站策略默认拒 127.0.0.1（未打包构建里按精确 origin 放行）。
const walk = await createRuntimeWalk('draft-not-queued', { generationProvider: 'apimart', trustFixtureOrigin: true })
let failure
try {
  const { win } = await walk.start({ first: true })
  // 挂出画布落地 store 的 E2E 桥（见 landingHasRun）。只挂读口，不改任何行为。
  await win.evaluate(() => localStorage.setItem('__nomiE2E', '1'))
  await win.reload({ waitUntil: 'domcontentloaded' })
  const { projectId } = await walk.newProject()
  const projectRoot = walk.report.projectRoot
  await openCanvas(win)
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL, CANVAS_PANEL)
  // 首启的遥测征询卡会盖住面板：按最保护隐私的那一档答，这也是真人默认会走的路。
  const consent = win.getByRole('button', { name: '不分享', exact: true }).first()
  if (await consent.isVisible().catch(() => false)) await consent.click()

  // ── ① 草稿：Agent 只调 add_shots，然后说「等你说一声」 ──
  const planner = walk.fixture.expectText({
    label: 'the agent drafts one titled image shot and does not generate',
    match: (body) => flattenRequestText(body).includes('S_DRAFT_HOLD'),
    reply: { type: 'tool', id: PLAN_CALL, name: 'add_shots', args: {
      media: 'image', model: `${FIXTURE_APIMART_MODEL}@${FIXTURE_APIMART_VENDOR}`, shots: [{ title: '窗台橘猫', prompt: '一只在窗台上晒太阳的橘猫' }],
    } },
  })
  let operationId
  const drafted = walk.fixture.expectText({
    label: 'the draft result comes back and the agent says it will wait',
    match: (body) => {
      const result = (body.messages ?? []).find((message) => message.role === 'tool' && message.tool_call_id === PLAN_CALL)
      if (!result || flattenRequestText(body).includes('S_DRAFT_GO')) return false
      operationId = operationIdOf(result.content)
      return true
    },
    reply: { type: 'text', text: 'S_DRAFT_HOLD_DONE：已建好，等你准备好随时说一声就生成。' },
  })
  await sendCanvas(win, ASK)
  await recorded(planner.received, 'draft request')
  await recorded(drafted.received, 'draft result')
  await expect.poll(async () => (await readProject(win, projectId)).payload.generationCanvas.nodes.length, { timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  const nodeId = (await readProject(win, projectId)).payload.generationCanvas.nodes[0].id
  expect((await readProject(win, projectId)).payload.generationCanvas.nodes[0].meta.productionRunId, '节点属于这份草稿').toBe(operationId)

  // 硬证据：盘上是草稿、没有 job，供应商一次都没被叫到。
  const draftRun = readRun(projectRoot, operationId)
  expect(draftRun?.status, 'Run 是草稿').toBe('draft')
  expect(draftRun?.generationPlan?.state, '计划是草稿').toBe('draft')
  expect(draftRun?.jobs ?? [], '没有任何生成任务').toHaveLength(0)
  expect(walk.fixture.images, '供应商一次生成请求都没收到').toHaveLength(0)

  // 屏上：节点什么都不说，任务按钮不亮。任务面板里出现这份草稿 = 任务中心已经轮询到它了，再判才不是假绿。
  await expect.poll(() => nodeFace(win, nodeId).then((face) => face.present), { timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  await expectDraftFace(win, walk, nodeId, { runId: operationId, locale: 'zh' })
  // 英文同一态（R15：EN 串更长，截断只有眼睛看得出）。之后整条路都在英文下走。
  await win.evaluate(() => localStorage.setItem('nomi:locale:v1', 'en'))
  await win.reload()
  await expect.poll(() => nodeFace(win, nodeId).then((face) => face.present), { timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  await expectDraftFace(win, walk, nodeId, { runId: operationId, locale: 'en' })

  // ── ② 报价卡在等人：节点同草稿 ──
  const goTurn = walk.fixture.expectText({
    label: 'the user now says go and the agent presents the draft',
    match: (body) => flattenRequestText(body).includes('S_DRAFT_GO'),
    reply: { type: 'tool', id: GENERATE_CALL, name: 'generate', args: { operationId } },
  })
  const goDone = walk.fixture.expectText({
    label: 'generate returns once the card is answered',
    match: (body) => (body.messages ?? []).some((message) => message.role === 'tool' && message.tool_call_id === GENERATE_CALL),
    reply: { type: 'text', text: 'S_DRAFT_GO_DONE：已开始生成。' },
  })
  await sendCanvas(win, GO)
  await recorded(goTurn.received, 'generate request')
  const card = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}[data-kind="spend"]`)
  const cardProof = await proveProbe(card, '报价卡摆在面板的介入槽里等人')
  expect(readRun(projectRoot, operationId)?.jobs ?? [], '卡在等：仍然没有任何生成任务').toHaveLength(0)
  expect(walk.fixture.images, '卡在等：供应商仍然一次请求都没收到').toHaveLength(0)
  expect(await landingHasRun(win, operationId), '报价卡在等人：画布落地 host 仍读着这份 Run').toBe(true)
  await expect.poll(async () => saysOnly(await nodeFace(win, nodeId), 'awaiting_confirmation', 'en'), { message: '报价卡在等人：节点只挂「等你确认」（不说排队）', timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  // 同一镜、同一按钮：现在只有一份等人确认的制作计划，不能把环当作派单凭证。
  const plans = await win.evaluate((id) => window.nomiDesktop.productionRuns.list(id), projectId)
  expect(plans.find((run) => run.runId === operationId)?.generationPlan, '任务中心读到的正是这份待确认计划').toEqual({ state: 'draft' })
  const taskButton = win.locator(TASK_TRIGGER).first()
  const ring = win.locator(TASK_RING)
  await expect(taskButton).toHaveAttribute('data-task-center-pending', '1')
  await expect(taskButton.locator('[data-task-center-dot]'), '制作计划等确认：有提醒点').toBeVisible()
  await expect(ring, '只有制作计划等确认时，进度环可见').toBeVisible()
  const ringProof = await proveProbe(ring, '同一份制作计划的进度环已出现')
  await expect(ring.locator('circle[stroke-dasharray]'), '环有前景弧线').toBeVisible()
  expect(await taskButton.getAttribute('data-task-center-progress'), '未派单的制作计划不显示虚构百分比').toBeNull()
  await expect(ring.locator('circle[stroke-dasharray="28 54"]'), '制作活动环不虚构百分比').toBeVisible()
  await expectAbsent(taskButton.locator('[data-task-center-count]'), { provenBy: ringProof, message: '制作环不叠旧数字徽标' })
  await expect(taskButton, '制作环内不印数字').toHaveText('')
  expect(walk.fixture.images, '任务按钮出现制作环时仍未发送').toHaveLength(0)
  await walk.snap('card-waiting-en')
  // D2 Q3c（用户 2026-10-23）：面板出价开着、这一镜还没决定 → 节点 ↑ 就是用户对这一镜的决定，按得下去
  // （按下去画布发这一镜、卡认出就不再交；那一下的集成证据在 agentPanelSpendCard.e2e 任务 C 与 sameShotOnceDoors M1）。
  // 这里只证「按得下去」、不按它：下一步要用卡上的「生成」来交。点一下空白画布取消选中（不按 Esc：会碰到面板上的卡）。
  await clickOrFail(win.locator(`[data-node-id="${nodeId}"]`).first(), '选中报价卡在等的这一镜')
  // 认这一镜自己的生成钮（挂在它的节点里），不认页面里第一颗：别处（面板、别的节点）的同名钮不能顶替它。
  const generateButton = win.locator(`[data-node-id="${nodeId}"] [data-bar-segment="generate"]`)
  await proveProbe(generateButton, '选中后这一镜自己的节点生成钮出现')
  await walk.snap('card-waiting-selected-en')
  await expect(generateButton, 'Q3c：报价卡在等人、这一镜还没决定：节点生成钮按得下去').toBeEnabled()
  await win.locator('.react-flow__pane').first().click({ position: { x: 24, y: 24 } })
  await proveProbe(card, '取消选中后报价卡仍在等人')

  // ── ③ 点了：真的派出去；供应商那边停在 processing，拍「生成中」 ──
  walk.fixture.holdTasks(true)
  await clickOrFail(card.locator(INTERVENTION_CONFIRM), '卡上的主按钮「Generate / 生成」', { noWaitAfter: true })
  await expect.poll(() => shotRequests(walk).length, { message: '按下之后供应商必须真的收到这一镜的一次生成请求', timeout: stationTimeout({ operations: 4 }) }).toBe(1)
  await recorded(goDone.received, 'generate returns after the approval')
  await expectAbsent(card, { provenBy: cardProof, message: '答完的卡收起来' })
  await expect.poll(async () => (await nodeFace(win, nodeId)).phase, { message: '节点状态行说「生成中」', timeout: stationTimeout({ operations: 4 }) }).toBe('generating')
  const inFlight = await nodeFace(win, nodeId)
  expect(inFlight.waiting, `生成中 = 普通节点那一面像素等待面（实得 ${JSON.stringify(inFlight)}）`).toBe(true)
  expect(inFlight.oldOverlay, '旧的模糊遮罩 + 大 N 不在').toBe(false)
  expect(inFlight.placeholder, '旧的批次占位不在').toBeNull()
  await expect(win.locator(TASK_TRIGGER).first(), '真的在跑：任务按钮待处理数为 1').toHaveAttribute('data-task-center-pending', '1')
  await expect(taskButton, '单镜已交给画布：任务按钮忙碌').toHaveAttribute('data-task-center-tone', 'busy')
  await expectAbsent(ring.or(taskButton.locator('[data-task-center-count]')), { provenBy: ringProof, message: '同一镜已交给画布，制作环收起且无旧数字徽标' })
  await expect(taskButton, '交接后仍只有这一镜').toHaveAttribute('data-task-center-pending', '1')
  await expect(taskButton, '单镜生成不显示旧数字徽标').toHaveText('')
  // D2 一台发动机：卡上点「生成」= 把这一镜交给画布那一台。制作 Run 自己不派作业、计划一直是草稿，
  // 出价按「已交给画布」关，作业住在画布那一镜的单镜 Run 里（按镜的盘上证据）。
  await expect.poll(async () => (await offerFacts(win, projectId, operationId)).handOvers.map((entry) => `${entry.by}:${entry.outcome}`),
    { message: '这一镜的交接落定为「交到了」', timeout: stationTimeout({ operations: 6 }) }).toEqual(['gesture:accepted'])
  const offer = await offerFacts(win, projectId, operationId)
  expect(offer.closedBy, '出价按「已交给画布」关').toBe('handed_to_canvas')
  expect(offer.productionJobs, '制作 Run 自己一笔作业都没派（作业住在画布那一镜的单镜 Run 里）').toBe(0)
  const canvasRuns = await canvasRunsOf(win, projectId, operationId)
  expect(canvasRuns.map((run) => run.jobs.length), '画布那一镜的单镜 Run 里恰好一个作业').toEqual([1])
  // 按镜的证据留进走查报告（report.json）：供应商这一镜收到几个、制作 Run 几个作业、交接、画布单镜 Run 的作业状态。
  walk.report.dispatchedMoment = {
    supplierRequestsForShot: shotRequests(walk).length, productionRunJobs: offer.productionJobs, handOvers: offer.handOvers,
    canvasRunJobs: canvasRuns.map((run) => ({ shotId: run.shotId, jobs: run.jobs.map((job) => job.status) })),
  }
  await expect(win.locator(`[data-node-id="${nodeId}"] [data-generation-status]`), 'EN 状态行').toContainText('Generating')
  await walk.snap('dispatched-en')
  // 生成中：这一镜已经交给画布那一台，同一镜只发一次——选中它，节点生成钮按不下去；供应商仍只收到这一镜的 1 个请求。
  await clickOrFail(win.locator(`[data-node-id="${nodeId}"]`).first(), '选中生成中的这一镜')
  const generatingButton = win.locator(`[data-node-id="${nodeId}"] [data-bar-segment="generate"]`)
  await proveProbe(generatingButton, '选中后生成中这一镜自己的节点生成钮出现')
  await walk.snap('dispatched-selected-en')
  // 生成中归画布（3797fde0c，用户 2026-11-02）：钮不置灰，按下去先问「再发一次」，没确认供应商不多收。
  await expectGeneratingUpAsksBeforeResend(win, generatingButton, { label: '生成中：这一镜的节点生成钮', locale: 'en', countRequests: () => shotRequests(walk).length })
  expect(shotRequests(walk), '同一镜只收到 1 个').toHaveLength(1)
  await win.locator('.react-flow__pane').first().click({ position: { x: 24, y: 24 } })

  // 中文同一态：现场从设置里切回中文拍「生成中」。不重载：D2 之后这一镜的作业住在画布单镜 Run 里，窗口一重载渲染层就不认得它在生成
  // （节点回到「还没生成」，主进程那头的在途准入照旧挡着第二次），那是另一件事——这里要拍的是同一个「生成中」。
  await switchAppLocale(win, 'zh-CN')
  await expect.poll(async () => (await nodeFace(win, nodeId)).phase, { message: 'zh：切语言之后节点仍说「生成中」', timeout: stationTimeout({ operations: 4 }) }).toBe('generating')
  await expect(win.locator(`[data-node-id="${nodeId}"] [data-generation-status]`), 'zh 状态行').toContainText('生成中')
  await walk.snap('dispatched-zh')

  // ── ④ 出图：放开夹具，产物落回草稿那一刻建的那个节点 ──
  walk.fixture.holdTasks(false)
  await expect(win.locator(`[data-node-id="${nodeId}"][data-status="success"]`), '还是草稿那一刻建的那个节点，变成 success')
    .toBeVisible({ timeout: stationTimeout({ operations: 6 }) })
  expect((await nodeFace(win, nodeId)).phase, '出图后不再说「生成中」').not.toBe('generating')
  expect(shotRequests(walk), '整个过程里这一镜只收到 1 个生成请求').toHaveLength(1)
  expect(walk.fixture.images, '整个过程里供应商一共只收到 1 个生成请求').toHaveLength(1)
  await walk.snap('done-zh')

  walk.report.verified = ['draft-says-not-generated-and-spends-nothing', 'draft-not-counted-as-running-task',
    'card-waiting-says-waiting-for-you', 'card-waiting-node-up-allowed-q3c', 'dispatched-uses-the-shared-waiting-surface',
    'dispatched-canvas-cannot-regenerate', 'one-request-per-shot', 'result-lands-on-the-drafted-node']
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
