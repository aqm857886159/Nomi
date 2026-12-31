#!/usr/bin/env node
// 真实用户任务（R13/R16）：**「模型说『请在确认卡中批准』，我在哪儿批？」**
//
// 2026-09-11 的真实会话：用户让 Agent 把一段素材劈成两半，模型回了一句「已生成剪辑预览，
// 请在确认卡中批准后写入时间线」，dock 上也写着「等你确认 1 条」——而介入槽里一张卡都没有。
// 他先以为在加载，再以为 Nomi 坏了。根因是 announce 与 render 之间那几段链路把三件事
// 塌缩成了同一个返回值（空）：真的没有 / 我读不到 / 我知道有但画不出来。
//
// 这条走查守的不变量：**只要有一条在等用户，介入槽就必须画出点什么。** 它像真人一样点：
// 打字、看槽、答卡——不灌 store、不直调桥、不伪造待决状态。
//
// ⚠️ **这条走查证不到那张「本该有一张确认卡」的错误卡，这是有意的、原因写在这里**（P3）：
// 它的三种成因（读通道抛 / 能力核没装起来 / 认不出这是哪一种确认）没有一种是真人从界面上
// 够得着的——要触发就得在主进程里人为弄坏一个东西，而那已经不是「像真人一样点」了。
// 那三条各自由单测钉着（`src/workbench/ai/v4/missingInterventionCard.test.ts`、
// `electron/capabilityCore/appIntegrationSpendConfirmInstall.test.ts`、
// `electron/productionRun/productionActionIpcPendingSpend.test.ts`）。
// 这里证的是同一条不变量的**正面**：真机上每一条 announce 都有卡，而且开发档里那条硬断言
// （announce 了却什么都没画 → 当场抛）**是活的**——它一旦触发，面板会整块变成错误态，
// 而下面每一步都在断言面板没有变成错误态。
//
// 五条（全部是真人视角看得见的事）：
//   ① 付费待决 announce 了 → 槽里真的有一张卡，卡上是**这一笔**的内容，不是空壳
//   ② 面板没有整块变错误态（那条硬断言没被触发 = 这条链上没有「announce 了却没画」）
//   ③ 换一种 announce 面（会话里的反问卡）→ 同样画得出来
//   ④ 答掉之后槽清空——「没有」两边也要一致，否则会留下一个答不掉的幽灵计数
//   ⑤ 整场零额度
import { operationIdOf, toolResultText } from './full-walk/brain.mjs'
import { DEFAULT_TIMEOUT_MS, clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { FIXTURE_IMAGE_MODEL, FIXTURE_IMAGE_MODEL_LABEL, FIXTURE_VENDOR, flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  APPROVAL_CARD, CANVAS_PANEL, COMPOSER_PERMISSION, INTERVENTION_CONFIRM, PANEL_ERROR, closeSpendCard,
  createRuntimeWalk, hasToolResult, openCanvas, readProject, recorded, sendCanvas, switchToDirectTier, waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'
import { CARD_PARAMS, NODE_COMPOSER, offerFacts, pointerFace } from './_spendCardWalk.mjs'

const ASK = 'S_CARD_ASK：帮我生成一张六棱柱的图。'
const QUESTION_CALL = 's-card-material'
const QUESTION = '六棱柱用哪种材质？'
const ANSWER = '磨砂玻璃'
const DONE = 'S_CARD_DONE：好的，先保留草稿。'
const PLAN_CALL = 's-card-plan-1'
const GENERATE_CALL = `${PLAN_CALL}-generate`

const walk = await createRuntimeWalk('panel-missing-card')
let failure
try {
  const { win } = await walk.start({ first: true })
  const { projectId } = await walk.newProject()
  await openCanvas(win)

  const panelError = win.locator(`${CANVAS_PANEL} ${PANEL_ERROR}`)
  // 开发档里 `assertAnnouncedCardRendered` 一旦抛，这一格就会亮。整趟走查反复读它：
  // 它保持 0 才说明「announce 了却什么都没画」这条链一次都没有发生。
  await expectAbsent(panelError, {
    provenBy: await proveProbe(win.locator(`${CANVAS_PANEL} ${COMPOSER_PERMISSION}`), '画布助手权限选择器已渲染'),
    message: '起手面板就不该是错误态',
  })

  const planner = walk.fixture.expectText({
    label: 'the agent drafts a generation that needs the user to decide',
    match: (body) => flattenRequestText(body).includes('S_CARD_ASK'),
    reply: { type: 'tool', id: PLAN_CALL, name: 'add_shots', args: {
      media: 'image', model: `${FIXTURE_IMAGE_MODEL}@${FIXTURE_VENDOR}`, options: [{ name: 'size', value: '1024x1024' }],
      shots: [{ prompt: '一个悬浮的六棱柱，柔和的演播室灯光' }],
    } },
  })
  let operationId
  const plannerDraft = walk.fixture.expectText({
    label: 'the draft result comes back with the host-generated operationId',
    match: (body) => {
      const result = (body.messages ?? []).find((message) => message.role === 'tool' && message.tool_call_id === PLAN_CALL)
      if (!result) return false
      operationId = operationIdOf(result.content)
      return true
    },
    reply: { type: 'hold' },
  })
  const plannerDone = walk.fixture.expectText({
    label: 'after the offer closes the same SDK turn asks about the draft',
    match: (body) => (body.messages ?? []).some((message) => message.role === 'tool' && message.tool_call_id === GENERATE_CALL),
    reply: { type: 'tool', id: QUESTION_CALL, name: 'ask_user', args: {
      questions: [{ question: QUESTION, options: [{ id: 'glass', label: ANSWER }, { id: 'wood', label: '木头' }] }],
    } },
  })
  const answered = walk.fixture.expectText({
    label: '收到用户选择后结束本轮，不生成图片',
    match: body => hasToolResult(body, QUESTION_CALL),
    reply: { type: 'text', text: DONE },
  })
  await sendCanvas(win, ASK)
  await recorded(planner.received, 'draft request')
  await recorded(plannerDraft.received, 'generation draft result')
  plannerDraft.release({ type: 'tool', id: GENERATE_CALL, name: 'generate', args: { operationId } })
  // 2026-09-22 裁决 A：`generate` **等**用户答完那张卡才返回——结果要到卡被答掉之后才有（见下）。

  // ① announce 了，槽里就必须有卡；按 SpendAskSplit 拍板，对话同镜指向指回画布节点，确认条只放共同参数与主按钮。
  const card = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}[data-kind="spend"]`)
  const cardProof = await proveProbe(card, 'An announced confirmation always renders a card in the intervention slot')
  // 草稿也确实落到了画布上：announce 的那件事是真的存在的。
  await expect.poll(async () => (await readProject(win, projectId)).payload.generationCanvas.nodes.length,
    { timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  const draftedNodeId = (await readProject(win, projectId)).payload.generationCanvas.nodes[0].id
  const params = card.locator(CARD_PARAMS)
  await expect(params, '本批模型名').toContainText(FIXTURE_IMAGE_MODEL_LABEL)
  await expect(params, '1024 × 1024 的草稿在确认条上显示方形画幅').toContainText(/\b1:1\b/)
  await expect(card.locator(INTERVENTION_CONFIRM), '确认条上显示主按钮').toBeVisible()
  const rowPointer = pointerFace(win, draftedNodeId)
  await expect(rowPointer, '对话同镜指向指到这个节点').toBeVisible()
  await clickOrFail(rowPointer, '点对话同镜指向到画布节点')
  await expect(win.locator(NODE_COMPOSER), '点指向后打开该节点的生成框').toContainText('六棱柱')
  expect(walk.fixture.images, '批准前供应商一次请求都没收到').toHaveLength(0)
  await walk.snap('missing-card-01-announced-and-rendered')

  // ② 面板没有整块变错误态 —— 那条硬断言没被触发。
  await expectAbsent(panelError, {
    provenBy: await proveProbe(win.locator(`${CANVAS_PANEL} ${COMPOSER_PERMISSION}`), '画布助手权限选择器已渲染'),
    message: '有一条在等用户时，面板必须仍然是可用的面板',
  })

  // ③ 切档只影响之后的生成。原报价须仍在，切档本身不能批准它。
  await switchToDirectTier(win.locator(CANVAS_PANEL))
  await expect(card, '已经在等的那张付费卡不因切档而消失（2026-09-11 用户拍板）').toBeVisible()
  expect(walk.fixture.images, '切档没有替人批准').toHaveLength(0)
  await closeSpendCard(card, '关闭这份报价')
  await expectAbsent(card, { provenBy: cardProof, message: '关闭之后槽里不再留着这张卡' })
  await recorded(plannerDone.received, 'generate returns once the card was closed')
  expect(await offerFacts(win, projectId, operationId), '关掉的是原报价，没有交给供应商').toMatchObject({
    closedBy: 'user_closed', handOvers: [],
  })

  // ④ 切档不再出卡。报价让出位置后，用同一回合的 ask_user 验证会话链的真实待决。
  const question = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}[data-kind="question"]`)
  const questionProof = await proveProbe(question, 'lane 那条链上的待决同样必须画得出来')
  await expect(question).toContainText(QUESTION)
  await expectAbsent(panelError, {
    provenBy: questionProof,
    message: '答完一张卡之后面板仍然不该是错误态',
  })
  await walk.snap('missing-card-02-second-announce-surface')
  await clickOrFail(question.locator('[data-v4-control="question-option"]').filter({ hasText: ANSWER }), '回答这一个问题')
  const reply = await recorded(answered.received, '会话问题的回答已交回模型')
  expect(toolResultText(reply.body, QUESTION_CALL)).toContain(ANSWER)
  await waitForV4TurnIdle(win, { panel: CANVAS_PANEL, settledBy: win.locator(CANVAS_PANEL).getByText(DONE) })
  await expectAbsent(question, { provenBy: questionProof, message: '回答以后槽里不再留着这张卡' })
  // Reject closes the pending presentation; the already-landed draft node remains on the canvas.
  await expect.poll(async () => (await readProject(win, projectId)).payload.generationCanvas.nodes.length,
    { timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  await expectAbsent(panelError, {
    provenBy: await proveProbe(win.locator(`${CANVAS_PANEL} ${COMPOSER_PERMISSION}`), '画布助手权限选择器已渲染'),
    message: '清空之后面板依然是可用的面板',
  })
  await walk.snap('missing-card-03-cleared-on-both-sides')

  // ⑤ 整场零额度。
  expect(walk.fixture.images, '整场走查一次供应商生成都没发生（零额度）').toHaveLength(0)

  walk.report.verified = ['announced-confirmation-always-renders', 'panel-never-blanks-into-error',
    'second-announce-surface-renders', 'cleared-on-both-sides']
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
