#!/usr/bin/env node
import { stationTimeout } from './_station-budget.mjs'
// 真实任务走查（R16）：**Agent 反复试同一个工具**。
//
// 复现的是 2026-09-06 晚打包版上的现场：用户在分镜表里让 Agent「从原稿重拆 10 镜」，
// 右侧面板出现 6 条一模一样的「创建或修改镜头卡 · ⚠ <1s」，中间夹着模型的自言自语
// （「参数需要是数组而不是字符串」「我把 JSON 字符串化两次了」），最后它放弃工具改口。
// 用户原话：「这堆工具没什么重要的东西……不可能有这么多都放在那里……看的时候得点入」。
//
// 这条走查证的是三件事，逐条对应那次截图里的三个问题：
//   A 原始入参与结果逐次写进 lane，成功收据不回印工具说明，失败行给出实际原因；
//   B 同名工具连着调 3 次折成一行，展示 3 次尝试、2 次重试与重来入口；
//   C lane 保留工具之间的独立助手文本：自我纠正折成过程行，最终回答保持展开。
//
// 零额度：供应商是 loopback（`agent-runtime-fixture.mjs`）。工具调用是**真的**被执行、
// 真的失败——入参喂的是解不出的 JSON 文本，所以它走的是生产的失败路径，不是假装失败。
//
// 用法：node tests/ux/agent-v4-retry-storm.walk.mjs
import { clickOrFail, expect, proveProbe } from './_assert.mjs'
import { laneMessages, laneMessageText, readLaneTranscripts } from './agent-lane-observer.mjs'
import { FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import {
  CANVAS_PANEL,
  FAILED_TOOL,
  PROCESS,
  PROCESS_FAILED,
  TOOL_ERROR,
  TOOL_RECEIPT,
  ASSISTANT_MESSAGE,
  chooseAssistantModel,
  createRuntimeWalk,
  hasToolResult,
  openCanvas,
  openProcess,
  readProject,
  recorded,
  sendCanvas,
  waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'

const ASK = '从原稿重拆 10 镜，只建卡不生成。'
// 解不出的 JSON 文本：容错层会试着解开它，解不出就 fail-closed——正是我们要的真实失败。
// （能解开的那一半由 `jsonArgTolerance.test.ts` 证明；这里要的是失败那一半的界面行为。）
// 每次只换 clientId，三段 JSON 都截断。stableArgsKey 各不相同，三次渐进失败未到五次上限。
const BROKEN_ATTEMPTS = [
  '[{"clientId":"s1","kind":"image"',
  '[{"clientId":"s2","kind":"image"',
  '[{"clientId":"s3","kind":"image"',
]
const READ_TOOL = 'v4-canvas-read-1'
const ATTEMPTS = ['v4-retry-1', 'v4-retry-2', 'v4-retry-3']
const SELF_TALK = [
  '我看到参数需要是数组而不是字符串，让我修正。',
  '我把 JSON 字符串化两次了，这次直接传数组。',
]
const GIVE_UP = '工具这条路走不通，我直接把分镜写进文稿。'

const walk = await createRuntimeWalk('v4-retry-storm')
let failure
try {
  const { win } = await walk.start({ first: true })
  const { projectId, projectRoot } = await walk.newProject()
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL)
  await openCanvas(win)
  const panel = win.locator(CANVAS_PANEL)

  // 走默认的「自动改」——用户 2026-09-06 那次就在这一档。
  // 先读一眼画布，留下真正成功的调用，与后面三次失败分别核对。
  const read = walk.fixture.expectText({
    label: 'agent reads the canvas first',
    match: (body) => flattenRequestText(body).includes(ASK) && !hasToolResult(body, READ_TOOL),
    // `canvas.read` 的契约就是**不收参数**（`z.object({}).strict()`），所以入参就是 `{}`。
    // 它照样是 A 的正面证据：那一栏印的是这次调用真的发过去的东西，而不是一句工具描述。
    reply: { type: 'tool', id: READ_TOOL, name: 'look_at_canvas', args: {} },
  })
  // 然后是第一次建卡尝试。
  const first = walk.fixture.expectText({
    label: 'agent attempts the first shot-card write',
    match: (body) => hasToolResult(body, READ_TOOL) && !hasToolResult(body, ATTEMPTS[0]),
    reply: {
      type: 'tool',
      id: ATTEMPTS[0],
      name: 'add_shots',
      args: { media: 'image', shots: BROKEN_ATTEMPTS[0] },
    },
  })
  // 第二、三次：**同一条消息里既说话又调工具**——真实模型就是这么写的，
  // 而那句话正是用户看到的「让我修正…」。
  const retries = ATTEMPTS.slice(1).map((id, index) => walk.fixture.expectText({
    label: `agent retries the shot-card write (${index + 1})`,
    match: (body) => hasToolResult(body, ATTEMPTS[index]) && !hasToolResult(body, id),
    reply: {
      type: 'tool',
      id,
      name: 'add_shots',
      text: SELF_TALK[index],
      args: { media: 'image', shots: BROKEN_ATTEMPTS[index + 1] },
    },
  }))
  const giveUp = walk.fixture.expectText({
    label: 'agent gives up on the tool and answers in prose',
    match: (body) => hasToolResult(body, ATTEMPTS[2]),
    reply: { type: 'text', text: GIVE_UP },
  })

  await sendCanvas(win, ASK)
  await recorded(read.received, 'canvas read')
  await recorded(first.received, 'first shot-card attempt')
  for (const [index, retry] of retries.entries()) await recorded(retry.received, `retry ${index + 1}`)
  await recorded(giveUp.received, 'give-up answer')
  await waitForV4TurnIdle(win, { panel: CANVAS_PANEL, settledBy: panel.locator(ASSISTANT_MESSAGE).last() })

  // ── B 三次同名调用折成一行 ───────────────────────────────────────────────
  const process = panel.locator(PROCESS)
  await expect(process, '多次重试必须归在同一条过程行').toHaveCount(1)
  await expect(process.locator(PROCESS_FAILED)).toBeVisible()
  await expect(process.locator(':scope > summary')).toContainText(uiTextWith('zh-CN', 'agentPanelV4.processSummaryWithRetries', {
    tools: 1 + ATTEMPTS.length, count: ATTEMPTS.length - 1,
  }))
  await openProcess(process)
  const group = process.locator(FAILED_TOOL)
  const groupProof = await proveProbe(group, '三次同名调用折成了一行')
  await expect(group, '连着三次同名调用必须只占一行').toHaveCount(1)
  await expect(process.locator(TOOL_RECEIPT), '只有一次成功读取和一行失败').toHaveCount(2)
  const count = uiTextWith('zh-CN', 'agentPanelV4.toolGroupCount', { count: ATTEMPTS.length })
  await expect(group.getByText(`${uiText('zh-CN', 'agentResident.toolShotsAdd')} ${count}`, { exact: true })).toBeVisible()
  const reason = group.locator(TOOL_ERROR)
  await expect(reason, '一次展开就能读到哪一步没做成').toBeVisible()
  await expect(reason).toContainText(uiText('zh-CN', 'agentToolFailure.tool_arguments_invalid'))
  const retryButton = group.getByRole('button', { name: uiText('zh-CN', 'agentPanelV4.retry'), exact: true })
  await expect(retryButton).toBeVisible()
  await expect(retryButton).toBeEnabled()
  await walk.snap('01-failed-retry-row')

  // ── C lane 原始消息顺序 → 过程折叠 + 一条最终回答 ──────────────────────
  // pi 同一回合多段 prose 合并进同一条 ASSISTANT_MESSAGE，过程行保留工具折叠与重试计数。
  const answers = panel.locator(ASSISTANT_MESSAGE)
  await expect(answers, '自我纠正折叠之后最终回答仍须展开').toHaveCount(1)
  for (const text of [...SELF_TALK, GIVE_UP]) await expect(answers.first()).toContainText(text)
  await expect(process).toContainText(uiText('zh-CN', 'agentResident.toolCanvasRead'))
  await clickOrFail(process.locator(':scope > summary'), '收起工具重试过程')

  await expect.poll(() => readLaneTranscripts(projectRoot).flatMap(laneMessages)
    .filter(message => message.role === 'toolResult' && ATTEMPTS.includes(message.toolCallId)).length,
  { message: '三次真实失败结果必须写入 lane JSONL', timeout: stationTimeout({ operations: 2 }) }).toBe(3)
  const messages = readLaneTranscripts(projectRoot).flatMap(laneMessages)
  const calls = messages.filter(message => message.role === 'assistant')
    .flatMap(message => message.content).filter(part => part.type === 'toolCall')
  expect(calls.filter(call => ATTEMPTS.includes(call.id)).map(call => [call.name, call.arguments.shots]))
    .toEqual(BROKEN_ATTEMPTS.map(shots => ['add_shots', shots]))
  const results = messages.filter(message => message.role === 'toolResult' && ATTEMPTS.includes(message.toolCallId))
  expect(results.map(message => message.toolCallId)).toEqual(ATTEMPTS)
  expect(results.every(message => message.isError && laneMessageText(message).length > 0)).toBe(true)
  expect(messages.filter(message => message.role === 'assistant').map(laneMessageText).filter(Boolean))
    .toEqual([...SELF_TALK, GIVE_UP])
  expect((await readProject(win, projectId)).payload.generationCanvas.nodes,
    '三次非法工具入参不能创建任何节点').toHaveLength(0)
  await walk.snap('02-answer-still-readable')

  // ── A 重新展开后，成功与失败收据仍然可读 ───────────────────────────────
  await openProcess(process)
  const readReceipt = process.locator(TOOL_RECEIPT).filter({ hasText: uiText('zh-CN', 'agentResident.toolCanvasRead') })
  await expect(readReceipt).toBeVisible()
  await expect(readReceipt).toHaveAttribute('data-status', 'output-available')
  const readText = (await readReceipt.innerText()).trim()
  if (readText.includes('读取当前画布里的')) {
    throw new Error(`成功收据不应印工具描述：「${readText}」`)
  }
  await expect(reason, '重新展开后仍展示真实原因').toBeVisible()
  const failureBody = (await reason.innerText()).trim()
  if (!failureBody || failureBody.includes('把镜头卡写入当前画布')) {
    throw new Error(`失败收据仍然在印工具描述，而不是这次为什么失败：「${failureBody}」`)
  }
  await walk.snap('03-receipt-expanded')

  // 收尾：证明上面那些断言不是对着一块空面板做的。
  await expect(group, '面板上确实有那一行').toHaveCount(1)
  if (!groupProof) throw new Error('折叠行的存在性探针没有留下证据')
} catch (error) {
  failure = error
}
await walk.finish(failure)
