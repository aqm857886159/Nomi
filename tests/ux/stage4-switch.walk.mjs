#!/usr/bin/env node
// Real lane UI states (new conversation, direct undoable write, production draft, queue). Only the external provider is a loopback fixture.
import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { FIXTURE_IMAGE_HANDLE, FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  COMPOSER, COMPOSER_INPUT, COMPOSER_MODEL,
  CREATION_PANEL, DOCUMENT, QUEUE, USER_BUBBLE,
  chooseAssistantModel, createRuntimeWalk, hasToolResult, newConversation,
  readProject, recorded, selectConversation, sendCreation, waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'
import { laneDiskSnapshot, laneMessages, laneMessageText, readLaneTranscripts } from './agent-lane-observer.mjs'

const MAIN = 'S4_MAIN：这段对话的标记是青伞。'
const WRITE = 'S4_WRITE：在文稿末尾追加一句话。'
const TASK = 'S4_TASK：为这段创作安排一个可审阅的制作任务。'
const QUEUED = 'S4_QUEUE：接下来记住杯子保持红色。'
const STEER = 'S4_STEER：请把这一句也带到下一次思考。'
const TASK_SHOTS = [
  { title: '清晨红杯', prompt: '红色杯子放在窗边的白桌上，晨光，近景' },
  { title: '杯沿光影', prompt: '红色杯沿的阳光倒影，桌面特写' },
]
const walk = await createRuntimeWalk('stage4-switch')
let failure
try {
  const { win } = await walk.start({ first: true })
  const { projectId, projectRoot, name: projectName } = await walk.newProject()
  await win.locator(DOCUMENT).fill('红色杯子放在窗边的白桌上。')
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL)
  await clickOrFail(win.locator(`${CREATION_PANEL} ${COMPOSER_MODEL}`), '收起模型弹层')
  // 空白对话会复用。先在主会话真正说一句，再验证新对话从空白开始且不会串话。
  const mainTurn = walk.fixture.expectText({ label: 'first conversation has its own history',
    match: (body) => flattenRequestText(body).includes(MAIN),
    reply: { type: 'text', text: '主对话记下了青伞。' } })
  await sendCreation(win, MAIN)
  await recorded(mainTurn.received, 'main conversation request')
  const mainReply = win.locator(CREATION_PANEL).getByText('主对话记下了青伞。', { exact: true })
  await waitForV4TurnIdle(win, { panel: CREATION_PANEL, settledBy: mainReply })
  const prior = readLaneTranscripts(projectRoot)
  expect(prior).toHaveLength(1)
  const [original] = prior
  expect(original.laneName).toBe('main')
  expect(laneMessages(original).filter((message) => message.role === 'nomi.input').map(laneMessageText)).toEqual([MAIN])
  const bubbles = win.locator(CREATION_PANEL).locator(USER_BUBBLE)
  const mainProof = await proveProbe(bubbles, '主对话里看得到刚发的那句')
  await newConversation(win, CREATION_PANEL)
  await expect.poll(() => readLaneTranscripts(projectRoot).length).toBe(2)
  const created = readLaneTranscripts(projectRoot).find((session) => session.laneName !== 'main')
  expect(created?.sessionId).toBeTruthy()
  expect(created.sessionId).not.toBe(original.sessionId)
  expect(laneMessages(created)).toEqual([])
  await expectAbsent(bubbles, { provenBy: mainProof, message: '新对话不带主对话的消息' })
  await walk.snap('new-conversation')

  // 「请求批准」（默认档）下文稿追加直接做：2026-10-12 挡位收成两档，原来让这一步停下来等确认的「每步问」已删。
  // 证据是因果的：工具结果回到模型之前没有任何人点过任何东西——有一张卡在等的话，这次请求永远不会来。
  await expect(win.locator(`${CREATION_PANEL} ${COMPOSER}`)).toHaveAttribute('data-approval-mode', 'request')
  const write = walk.fixture.expectText({ label: 'real document append applies directly under request',
    match: (body) => flattenRequestText(body).includes(WRITE),
    reply: { type: 'tool', id: 's4-append', name: 'write_script', args: { where: 'end', content: '\n阳光照亮杯沿。' } },
  })
  const written = walk.fixture.expectText({ label: 'direct append returns its actual receipt',
    match: (body) => hasToolResult(body, 's4-append'), reply: { type: 'text', text: '已追加到文稿，可以在收据上撤销。' } })
  await sendCreation(win, WRITE)
  const writeWire = await recorded(write.received, 'document append request')
  expect(flattenRequestText(writeWire.body)).not.toContain(MAIN)
  await recorded(written.received, 'direct document receipt without any approval click')
  await waitForV4TurnIdle(win, { panel: CREATION_PANEL,
    settledBy: win.locator(CREATION_PANEL).getByText('已追加到文稿，可以在收据上撤销。', { exact: true }) })
  await expect(win.locator(DOCUMENT)).toContainText('阳光照亮杯沿')
  await expect.poll(async () => JSON.stringify((await readProject(win, projectId)).payload.workbenchDocuments)).toContain('阳光照亮杯沿')
  await walk.snap('applied-directly')

  // 20 动词现役路径：用 add_shots（不带 operationId）直接起草制作任务。聊天里不再挂 Agent 任务卡、转录里也不再写
  // nomi.ui.task（2026-12-18 删，设计卡 docs/plan/2026-12-18-agent-task-card-removal.md）：草稿只在任务中心和画布上有家。
  const runsBefore = new Set((await win.evaluate((pid) => window.nomiDesktop.productionRuns.list(pid), projectId)).map((run) => run.runId))
  const task = walk.fixture.expectText({ label: 'create the actual production draft via add_shots',
    match: (body) => flattenRequestText(body).includes(TASK) && !hasToolResult(body, 's4-task'),
    reply: { type: 'tool', id: 's4-task', name: 'add_shots', args: { media: 'image', model: FIXTURE_IMAGE_HANDLE, modeId: 't2i', shots: TASK_SHOTS } } })
  const taskDone = walk.fixture.expectText({ label: 'production draft result returns to the initiating lane',
    match: (body) => hasToolResult(body, 's4-task'), reply: { type: 'text', text: '制作任务已创建，等你审阅镜头草稿。' } })
  await sendCreation(win, TASK)
  await recorded(task.received, 'production draft request')
  await recorded(taskDone.received, 'production result in the lane')
  await waitForV4TurnIdle(win, { panel: CREATION_PANEL,
    settledBy: win.locator(CREATION_PANEL).getByText('制作任务已创建，等你审阅镜头草稿。', { exact: true }) })
  const saved = readLaneTranscripts(projectRoot).find((session) => session.sessionId === created.sessionId)
  expect(saved.entries.filter((entry) => entry.type === 'custom' && entry.customType === 'nomi.ui.task'),
    '新会话不再写 Agent 任务卡记录').toEqual([])
  const newRuns = (await win.evaluate((pid) => window.nomiDesktop.productionRuns.list(pid), projectId))
    .filter((run) => !runsBefore.has(run.runId))
  expect(newRuns, 'add_shots 真起了一份制作草稿').toHaveLength(1)
  const run = await win.evaluate(({ pid, rid }) => window.nomiDesktop.productionRuns.read(pid, rid),
    { pid: projectId, rid: newRuns[0].runId })
  expect(run.status).toBe('draft')
  expect(run.budget.actual).toBe(0)
  expect(walk.fixture.images, '起草阶段不得发生任何图片生成调用').toHaveLength(0)
  expect(run.artifacts.every((artifact) => !['image', 'video'].includes(artifact.kind))).toBe(true)
  // 基线：同一个选择器在这块面板里确实量得到东西（composer 的按钮），所以下面的「聊天里没有」不是探针失效。
  const mediaProbeProof = await proveProbe(win.locator(`${CREATION_PANEL} button`).first(), 'the media-candidate selector matches buttons in this panel')
  await expectAbsent(win.locator(`${CREATION_PANEL} [data-artifact-id]`),
    { provenBy: mediaProbeProof, message: 'Brief and draft records are not media candidates' })
  await walk.snap('production-draft')

  const holding = walk.fixture.expectText({ label: 'hold a real streaming turn while the user queues messages',
    match: (body) => flattenRequestText(body).includes('S4_HOLD'), reply: { type: 'hold', text: '正在核对镜头，稍后继续。' } })
  const firstQueued = walk.fixture.expectText({ label: 'pi consumes queued inputs one at a time',
    match: (body) => flattenRequestText(body).includes(QUEUED) && !flattenRequestText(body).includes(STEER),
    reply: { type: 'tool', id: 's4-read-after-first', name: 'read_script', args: { scope: 'full' } } })
  const continued = walk.fixture.expectText({ label: 'the second queued input is consumed after the first',
    match: (body) => flattenRequestText(body).includes(QUEUED) && flattenRequestText(body).includes(STEER),
    reply: { type: 'text', text: '两句补充都已收到，杯子保持红色。' } })
  await sendCreation(win, 'S4_HOLD：先核对当前镜头。')
  await recorded(holding.received, 'held stream')
  await expect(win.locator(`${CREATION_PANEL} ${COMPOSER}`)).toHaveAttribute('data-mode', 'running')
  const input = win.locator(`${CREATION_PANEL} ${COMPOSER_INPUT}`)
  await input.fill(QUEUED)
  await input.press('Enter')
  await expect(win.locator(`${CREATION_PANEL} ${QUEUE}`)).toContainText(QUEUED)
  await input.fill(STEER)
  await input.press('Enter')
  await expect(win.locator(`${CREATION_PANEL} ${QUEUE}`)).toContainText(STEER)
  await walk.snap('queue-and-steer')
  holding.release({ type: 'text', text: '当前检查完成。' })
  const firstQueuedWire = await recorded(firstQueued.received, 'first queued instruction')
  expect(flattenRequestText(firstQueuedWire.body)).not.toContain(STEER)
  const continuation = await recorded(continued.received, 'queued continuation')
  const readResult = continuation.body.messages.find((message) => message.role === 'tool' && message.tool_call_id === 's4-read-after-first')
  expect(flattenRequestText({ messages: [readResult] })).toContain('阳光照亮杯沿')
  await waitForV4TurnIdle(win, { panel: CREATION_PANEL,
    settledBy: win.locator(CREATION_PANEL).getByText('两句补充都已收到，杯子保持红色。', { exact: true }) })
  const final = readLaneTranscripts(projectRoot)
  const main = final.find((session) => session.laneName === 'main')
  expect(main.sessionId).toBe(original.sessionId)
  expect(laneMessages(main)).toEqual(laneMessages(original))
  expect(laneMessages(final.find((session) => session.sessionId === created.sessionId))
    .filter((message) => message.role === 'nomi.input').map(laneMessageText)).toEqual([WRITE, TASK, 'S4_HOLD：先核对当前镜头。', QUEUED, STEER])
  await selectConversation(win, CREATION_PANEL, 'main')
  await expect(mainReply).toBeVisible()
  await selectConversation(win, CREATION_PANEL, created.laneName)
  await expect(win.locator(CREATION_PANEL)).toContainText('两句补充都已收到')
  const requestsBeforeRestart = walk.fixture.requests.length
  await walk.stopApp()
  const durable = laneDiskSnapshot(projectRoot)
  const { win: cold } = await walk.start()
  const projectCard = cold.locator('[data-project-card="true"]').filter({ hasText: projectName })
  await expect(projectCard).toBeVisible()
  await projectCard.hover()
  await clickOrFail(projectCard.getByRole('button', { name: /继续创作/ }), '冷启动打开刚才的项目')
  await clickOrFail(cold.getByRole('button', { name: '创作', exact: true }), '冷启动返回文稿')
  await expect(cold.locator(DOCUMENT)).toContainText('阳光照亮杯沿')
  await expect(cold.locator(CREATION_PANEL), 'Cold restart restores the last selected conversation before any manual switch')
    .toContainText('两句补充都已收到')
  await expect(cold.locator(CREATION_PANEL), 'Cold restart restores the production-draft turn')
    .toContainText('制作任务已创建，等你审阅镜头草稿。')
  expect(laneDiskSnapshot(projectRoot), 'Cold history opening preserves every stored byte').toEqual(durable)
  expect(walk.fixture.requests).toHaveLength(requestsBeforeRestart)
  walk.fixture.assertClean()
  walk.report.verified = ['new-lane-isolated-history', 'approval-before-persisted-document-write',
    'real-production-draft', 'queued-inputs-consumed-in-array-order', 'cold-restart-no-request-and-identical-jsonl']
} catch (error) { failure = error; process.exitCode = 1 }
finally { await walk.finish(failure) }
