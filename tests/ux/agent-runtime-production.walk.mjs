#!/usr/bin/env node
import { stationTimeout } from './_station-budget.mjs'
// R1-F: inline planner, renderer image judge, direction task and script task.
// Only the vendor is a loopback fixture; no direct Agent calls or canned ProductionRun driver.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { FIXTURE_IMAGE_HANDLE, FIXTURE_IMAGE_MODEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  AGENT_PANEL, APPROVAL_CARD, COMPOSER_SEND, CREATION_PANEL, DOCUMENT, STORYBOARD_PANEL, TOOL_RECEIPT,
  createRuntimeWalk, hasToolResult,
  openCanvas, readProject, recorded, sendCreation, waitForV4TurnIdle,
  toolNames,
} from './agent-runtime-walk-support.mjs'
import { laneDiskSnapshot, laneMessages, laneMessageText, readLaneTranscripts } from './agent-lane-observer.mjs'
import { residentToolNames } from './agent-runtime-walk-support.mjs'
import { closeRailDrawer } from './_shell.mjs'
import { ensureCreationResourceTree, openStoryboardEditor } from './_creationResourceTree.mjs'

const STORY = 'F_INLINE_STORY：清晨，一位创作者来到咖啡馆。她将红色杯子放到白桌正中央，然后坐在窗边整理相机。镜头保持正面中景，自然光照亮杯沿，背景不要多余物件。画面只需要表现拍摄开始前安静的准备时刻。'
const PLAN_CALL = 'f-inline-plan-1'
const PARENT = 'F_PARENT_THREAD：先只记住代号红杯，不做任何操作。'
const GOAL = 'F_DIRECTION_GOAL：为独立创作者展示一次本地视频创作流程。'
const SCRIPT = 'F_SCRIPT_1：创作者打开项目，完成剪辑，画面停在成片。'
const CANDIDATES = [
  { key: 'a', title: '真实桌面', oneLiner: '跟随创作者完成一次剪辑。' },
  { key: 'b', title: '产品特写', oneLiner: '用界面细节展示创作过程。' },
]

const walk = await createRuntimeWalk('production')
let failure
try {
  const { win } = await walk.start({ first: true })
  const { projectId, projectRoot } = await walk.newProject()
  await win.locator(DOCUMENT).fill(STORY)
  await expect(win.locator(DOCUMENT)).toHaveText(STORY)
  const parent = walk.fixture.expectText({
    label: 'establish an actual parent conversation before inline planning',
    match: (body) => flattenRequestText(body).includes(PARENT),
    reply: { type: 'text', text: 'F_PARENT_ACK：已记住红杯。' },
  })
  await sendCreation(win, PARENT)
  await recorded(parent.received, 'parent conversation request')
  await expect(win.locator(CREATION_PANEL)).toContainText('F_PARENT_ACK')
  // The resident composer owns the send control; its accessible label is
  // localized and changed with the Agent shell copy, while this data contract
  // remains the stable user action.
  await expect(win.locator(`${CREATION_PANEL} ${COMPOSER_SEND}`)).toBeVisible()
  await waitForV4TurnIdle(win, { panel: CREATION_PANEL,
    settledBy: win.locator(CREATION_PANEL).getByText('F_PARENT_ACK：已记住红杯。', { exact: true }) })
  await expect.poll(() => readLaneTranscripts(projectRoot).some((session) => laneMessages(session)
    .some((message) => message.role === 'nomi.input' && laneMessageText(message) === PARENT)),
  { timeout: stationTimeout({ operations: 2 }) }).toBe(true)
  const persistedConversations = readLaneTranscripts(projectRoot)
  expect(persistedConversations).toHaveLength(1)
  const parentThreadId = persistedConversations[0].sessionId
  expect(parentThreadId).toMatch(/^[a-f0-9-]{36}$/)
  expect(persistedConversations[0].laneName).toBe('main')
  const planner = walk.fixture.expectText({
    label: 'inline storyboard planner inherits the creation thread',
    match: (body) => flattenRequestText(body).includes('F_INLINE_STORY') && !hasToolResult(body, PLAN_CALL),
    reply: { type: 'tool', id: PLAN_CALL, name: 'add_shots', args: {
      media: 'image', model: FIXTURE_IMAGE_HANDLE, modeId: 't2i', options: [{ name: 'size', value: '1024x1024' }],
      shots: [{ title: 'F镜头', prompt: '正面中景，红色杯子放在白桌中央。' }],
    } },
  })
  const plannerDone = walk.fixture.expectText({
    label: 'inline storyboard tool result completes through the same SDK turn',
    match: (body) => hasToolResult(body, PLAN_CALL),
    reply: { type: 'text', text: 'F_PLAN_DONE：请先审阅，再落到画布。' },
  })
  // The inline storyboard action is selection-scoped: a fresh user must select
  // the brief text before the popover action becomes enabled.
  const document = win.locator(DOCUMENT)
  await document.click()
  await document.selectText()
  const selectionStoryboardButton = win.locator('.workbench-selection-popover').getByRole('button', { name: '拆成镜头', exact: true })
  await expect(selectionStoryboardButton).toBeEnabled()
  await expect(win.locator('[data-workspace-mode="creation"]')).toBeVisible()
  const panelProof = await proveProbe(win.locator(CREATION_PANEL), '主动拆分前的创作区 Agent 面板')
  await clickOrFail(selectionStoryboardButton, '在创作区就地拆镜头')
  const plannerWire = await recorded(planner.received, 'inline planner request')
  expect(toolNames(plannerWire.body)).toEqual(residentToolNames())
  expect(plannerWire.body.messages.some((message) => message.role === 'user'
    && flattenRequestText({ messages: [message] }).includes(PARENT)),
  'Planning must retain the parent lane context in the provider request').toBe(true)
  // AgentPermissionTiers 拍板：可撤销的本地分镜写入直接执行、不弹审批卡，并保留撤销入口；真正不可逆/付费才停。
  await expectAbsent(win.locator(`${AGENT_PANEL} ${APPROVAL_CARD}`), {
    provenBy: panelProof, message: '可撤销的本地分镜草稿不弹审批卡',
  })
  await recorded(plannerDone.received, 'inline planner result')
  // 亲手点了「拆成镜头」且没有改稿，方案应在点左栏之前就已打开，对话随之移到分镜页。
  await expect(win.locator('[data-workspace-mode="storyboard"]')).toBeVisible()
  await expect(win.locator(STORYBOARD_PANEL)).toBeVisible()
  await ensureCreationResourceTree(win, '展开左栏文稿树查看新建的分镜方案')
  let fDesignId
  await expect.poll(async () => {
    const payload = (await readProject(win, projectId)).payload
    const designs = payload.storyboardDesignsByDocumentId?.[payload.activeDocumentId] ?? []
    const found = designs.find((d) => (d?.title || d?.plan?.title || '').trim() === 'F镜头')
    fDesignId = found?.id
    return (found?.title || found?.plan?.title || '').trim()
  },
    { timeout: stationTimeout() }).toBe('F镜头')
  expect(fDesignId).toBeTruthy()
  const activeDesign = win.locator('[data-storyboard-id][data-active="true"]')
  await expect(activeDesign).toBeVisible()
  await expect(activeDesign).toHaveAttribute('data-storyboard-id', fDesignId)
  await expect(win.locator('[data-storyboard-editor]:visible')).toHaveAttribute('data-storyboard-design', fDesignId)
  const draft = (await readProject(win, projectId)).payload
  const fDesign = (draft.storyboardDesignsByDocumentId?.[draft.activeDocumentId] ?? []).find((d) => d.id === fDesignId)
  expect(fDesign?.committed).toBe(false)
  expect(draft.generationCanvas.nodes).toHaveLength(0)
  expect(walk.fixture.images).toHaveLength(0)
  await expect.poll(() => readLaneTranscripts(projectRoot).some((session) => laneMessages(session)
    .some((message) => message.role === 'toolResult' && message.toolCallId === PLAN_CALL)),
  { timeout: stationTimeout({ operations: 2 }) }).toBe(true)
  const plannerContext = readLaneTranscripts(projectRoot).find((session) => laneMessages(session)
    .some((message) => message.role === 'toolResult' && message.toolCallId === PLAN_CALL))
  expect(plannerContext.laneName, 'Inline planning must stay in the initiating lane').toBe('main')
  expect(plannerContext.sessionId, 'Inline planning must keep the exact initiating session').toBe(parentThreadId)
  expect(readLaneTranscripts(projectRoot)).toHaveLength(1)
  await waitForV4TurnIdle(win, { panel: STORYBOARD_PANEL,
    settledBy: win.locator(STORYBOARD_PANEL).getByText('F_PLAN_DONE：请先审阅，再落到画布。', { exact: true }) })
  const planReceipt = win.locator(`${STORYBOARD_PANEL} ${TOOL_RECEIPT}`).last()
  await expect(planReceipt).toContainText('添加镜头卡')
  await expect(planReceipt).toContainText('只新增镜头卡，不生成素材')
  await expect(planReceipt, 'Saving an uncommitted storyboard must not claim canvas cards were created')
    .not.toContainText('画布')
  await walk.snap('inline-plan-awaits-human')

  // v5 执行面：没有「确认落画布」——进分镜页，footer「生成未生成的 N 镜」按需 materialize + 批量。
  // 已核对自动打开，再核对从左栏点进同一份。
  await openStoryboardEditor(win, fDesignId, '从侧栏分镜条目进入分镜页')
  await closeRailDrawer(win, 'docs')
  await expect(win.getByRole('textbox', { name: '方案标题', exact: true })).toHaveValue('F镜头')
  const beforeBatch = laneDiskSnapshot(projectRoot)
  // 点之前零生图：规划/保存分镜方案都不许偷偷调生图供应商。
  expect(walk.fixture.images).toHaveLength(0)
  await clickOrFail(win.locator('[data-storyboard-batch="true"]'), '生成未生成的镜头')
  // confirmStoryboardPlanBatch（spendConfirm.ts:270）每一批都先出勾选清单卡，确认前零节点、零生图。
  const batchDialog = win.locator('[data-spend-confirm-dialog]').first()
  await expect(batchDialog).toBeVisible({ timeout: stationTimeout({ operations: 1 }) })
  expect(walk.fixture.images).toHaveLength(0)
  await clickOrFail(batchDialog.locator('[data-spend-confirm-action="confirm"]'), '确认生成这 1 项', { noWaitAfter: true })
  // materialize 是免费副作用：节点先建，再派发这一镜。
  await expect.poll(async () => (await readProject(win, projectId)).payload.generationCanvas.nodes.length,
    { timeout: 30_000 }).toBe(1)
  const canvas = (await readProject(win, projectId)).payload.generationCanvas
  const shot = canvas.nodes[0]
  expect(shot.kind).toBe('image')
  expect(shot.shotIndex).toBe(1)
  expect(shot.meta.modelKey).toBe(FIXTURE_IMAGE_MODEL)
  // 用户自己点的单份生成不弹付费确认卡（2026-09-25 拍板，判据按份数不按入口；这批只有 1 镜）；
  // 若中间弹卡而不点，请求永远发不出去——下面生图供应商收到恰好 1 单就是证据。
  await expect.poll(() => walk.fixture.images.length, { timeout: stationTimeout({ operations: 2 }) }).toBe(1)
  await walk.snap('batch-generation-started')
  // 2026-09-26 拍板（batchPlanPreview.ts:317）：手动批量完成只花生成的钱，不再自动调文本模型审片。
  await openCanvas(win)
  await expect(win.locator(`[data-node-id="${shot.id}"][data-status="success"]`)).toBeVisible({ timeout: 30_000 })
  await expect.poll(async () => (await readProject(win, projectId)).payload.generationCanvas.nodes[0].result?.url,
    { timeout: 30_000 }).toBeTruthy()
  expect(walk.fixture.images).toHaveLength(1)
  expect(laneDiskSnapshot(projectRoot), 'Manual storyboard batch must not alter lane transcripts').toEqual(beforeBatch)
  await walk.snap('batch-generation-succeeded')

  const beforeProduction = laneDiskSnapshot(projectRoot)
  let runDir
  let scriptGateAtDispatch
  const directions = walk.fixture.expectText({
    label: 'public production draft delegates actual directions to the renderer',
    match: (body) => flattenRequestText(body).includes(GOAL) && flattenRequestText(body).includes('资深创意总监'),
    reply: { type: 'text', text: JSON.stringify({ candidates: CANDIDATES }) },
  })
  const script = walk.fixture.expectText({
    label: 'human direction approval triggers the real script task',
    match: (body) => {
      if (!flattenRequestText(body).includes(GOAL) || !flattenRequestText(body).includes('你是短视频编剧')) return false
      // Capture the actual durable authorization at HTTP arrival, not after the
      // click has finished and a prematurely sent request could look authorized.
      scriptGateAtDispatch = runDir ? JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf8'))
        .run.gates.find((gate) => gate.gateId === 'gate-direction-v1') : null
      return true
    },
    reply: { type: 'text', text: SCRIPT },
  })
  const run = await win.evaluate((id) => window.nomiDesktop.productionRuns.createDraft({
    projectId: id, playbook: { name: 'brand.promo', version: '1.0.0' },
    origin: { host: 'codex', actorId: 'codex' },
    brief: { goal: 'F_DIRECTION_GOAL：为独立创作者展示一次本地视频创作流程。' },
  }), projectId)
  expect(run.runId).toBeTruthy()
  runDir = path.join(projectRoot, '.nomi', 'runs', run.runId)
  const readRun = () => win.evaluate(({ pid, rid }) => window.nomiDesktop.productionRuns.read(pid, rid),
    { pid: projectId, rid: run.runId })
  const directionWire = await recorded(directions.received, 'direction task model request')
  expect(toolNames(directionWire.body)).toEqual([])
  await expect.poll(async () => (await readRun()).gates.find((gate) => gate.gateId === 'gate-direction-v1')?.directionCandidates,
    { timeout: 30_000 }).toEqual(CANDIDATES)
  const directionFile = JSON.parse(fs.readFileSync(path.join(runDir, 'direction-v1.json'), 'utf8'))
  expect(directionFile.candidates).toEqual(CANDIDATES)
  await clickOrFail(win.locator('[data-task-center-trigger="true"]'), '打开真实任务中心')
  await clickOrFail(win.locator('[data-production-task-card] [data-production-primary-action]'), '审阅创意方向')
  await expect(win.locator('[data-direction-candidates]')).toBeVisible()
  await expect(win.locator('[data-direction-candidate]')).toHaveCount(2)
  await clickOrFail(win.locator('[data-direction-candidate="b"]'), '选择产品特写方向')
  await expect(win.locator('[data-direction-candidate="b"]')).toHaveAttribute('aria-checked', 'true')
  await walk.snap('direction-candidates-real-task')
  expect(scriptGateAtDispatch, 'No script request may be dispatched before the real approval').toBeUndefined()
  expect((await readRun()).artifacts.some((item) => item.kind === 'script')).toBe(false)
  expect(fs.existsSync(path.join(runDir, 'script-v1.json'))).toBe(false)
  await clickOrFail(win.getByRole('button', { name: '批准并继续', exact: true }), '批准方向并制作初稿')
  const scriptWire = await recorded(script.received, 'script task model request')
  expect(toolNames(scriptWire.body)).toEqual([])
  expect(scriptGateAtDispatch, 'The authorization must already be saved when the vendor receives the script request')
    .toMatchObject({ status: 'approved', decidedChoiceKey: 'b' })
  await expect.poll(async () => (await readRun()).status, { timeout: 30_000 }).toBe('awaiting_script_review')
  const completed = await readRun()
  expect(completed.stageId).toBe('script')
  expect(completed.gates.find((gate) => gate.gateId === 'gate-direction-v1'))
    .toMatchObject({ status: 'approved', decidedChoiceKey: 'b' })
  const artifact = completed.artifacts.find((item) => item.artifactId === 'artifact-script-v1')
  expect(artifact).toMatchObject({ kind: 'script', version: 1, status: 'candidate', source: 'nomi-agent', reviewStatus: 'waiting' })
  expect(artifact.contentHash).toBe(createHash('sha256').update(SCRIPT).digest('hex'))
  const scriptFile = JSON.parse(fs.readFileSync(path.join(runDir, 'script-v1.json'), 'utf8'))
  expect(scriptFile.content).toBe(SCRIPT)
  expect(scriptFile.contentHash).toBe(artifact.contentHash)
  const productionStatus = win.locator('[data-production-status-title]')
  if (!await productionStatus.isVisible()) {
    await clickOrFail(win.locator('[data-task-center-trigger="true"]'), '重新打开任务中心查看剧本候选状态')
  }
  await expect(productionStatus).toContainText('剧本草稿已准备好')
  expect(laneDiskSnapshot(projectRoot), 'Direction and script tasks must not touch project or local working contexts').toEqual(beforeProduction)
  expect(flattenRequestText(directionWire.body)).not.toContain('F_PLAN_DONE')
  expect(flattenRequestText(scriptWire.body)).not.toContain('F_VERIFY_LOW')
  expect(walk.fixture.requests).toHaveLength(5)
  walk.fixture.assertClean()
  await walk.snap('script-artifact-awaits-human-review')
  walk.report.runId = run.runId
  walk.report.verified = ['inline-planner-parent-thread', 'plan-review-before-canvas-write',
    'real-image-batch-confirmation', 'public-production-directions', 'human-direction-choice-and-script-artifact']
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
