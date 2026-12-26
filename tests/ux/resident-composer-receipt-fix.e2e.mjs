#!/usr/bin/env node
import { stationTimeout } from './_station-budget.mjs'
// Real user task: visible Resident Composer -> real lane proposal -> user approval or
// refusal -> durable proposal receipt -> real MCP stdio document write -> cold restart readback.
// The model is deterministic only at the external provider boundary. This file never injects
// lane messages, reducer state, conversation results, receipt files, or the final project state.
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'

import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { parseToolResult, spawnMcpStdioClient } from './_mcpJourney.mjs'
import { laneMessages, laneMessageText, readLaneTranscripts } from './agent-lane-observer.mjs'
import { flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  APPROVAL_CARD, CANVAS_PANEL, COMPOSER, DOCUMENT, INTERVENTION_CONFIRM,
  INTERVENTION_ESCALATE, INTERVENTION_REJECT,
  clearComposerText, createRuntimeWalk, hasToolResult, openCanvas, readProject, recorded, sendCanvas, toolNames,
} from './agent-runtime-walk-support.mjs'
import { backToLibrary } from './_shell.mjs'

const ORIGINAL = '真实用户任务基线：创作者准备在文末补充收尾。'
const RESIDENT_INTENT = '请在文末补一句收尾，保留原文并等待我确认。'
const RESIDENT_APPEND = 'ResidentHostApproved她按下录制键，开始拍摄。'
const MCP_APPEND = 'McpStdioProductionWrite这次写入必须经过同一确认回执。'
const CREATION_PANEL = '[data-agent-resident="true"]'

async function sendResidentIntent(win, text) {
  const input = win.getByRole('textbox', { name: '给 Nomi 的消息', exact: true })
  await expect(input).toBeVisible()
  await input.fill(text)
  await clickOrFail(win.getByRole('button', { name: '发送', exact: true }), '发送 Resident Composer 意图')
}

const walk = await createRuntimeWalk('resident-composer-receipt-fix')
let mcp
let failure
const blockers = []
walk.report.matrix = {
  H: { status: 'running', evidence: [] },
  B: { status: 'not-run', evidence: [] },
  E: { status: 'not-run', evidence: [] },
  T: { status: 'covered-by-contract', evidence: ['electron/capabilityCore/mcpRealUserJourneys.test.ts'] },
  N: { status: 'running', evidence: [] },
}
walk.report.blockers = blockers
function recordBlocker(code, message) {
  blockers.push({ code, message })
}

try {
  // Use the deterministic loopback provider only at the provider HTTP boundary. The Agent,
  // lane, approval UI, project repository, and MCP stdio process remain production paths.
  const catalogPath = path.join(walk.report.tempRoot, 'settings', 'model-catalog.json')
  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'))
  catalog.version = 12
  catalog.vendors[0].authType = 'none'
  catalog.apiKeysByVendor = {}
  catalog.models[0].meta = {
    ...(catalog.models[0].meta || {}),
    adapter: { activeRevision: 'resident-receipt-fix-v1', modes: [{ taskKind: 'chat', state: 'verified' }] },
  }
  fs.writeFileSync(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`, { mode: 0o600 })

  let { win } = await walk.start({ first: true })

  const project = await walk.newProject()
  const { projectId, projectRoot } = project
  const document = win.locator(DOCUMENT)
  await document.fill(ORIGINAL)
  await expect(document).toHaveText(ORIGINAL)
  await expect.poll(async () => JSON.stringify((await readProject(win, projectId)).payload.workbenchDocuments), {
    message: 'Human-entered baseline must reach the real project persistence path',
    timeout: 30_000,
  }).toContain(ORIGINAL)
  await clickOrFail(win.getByRole('button', { name: '创作', exact: true }), '进入创作工作区')

  // Matchers key on this turn's own tool_call_id, never on "no tool message at all":
  // the lane owns one lossless resident thread, so every later request carries the
  // earlier turns' tool calls and results.
  const proposalRequest = walk.fixture.expectText({
    label: 'Resident Composer plans a real document write',
    match: (body) => flattenRequestText(body).includes(RESIDENT_INTENT)
      && !hasToolResult(body, 'resident-receipt-fix-1'),
    reply: {
      // 20 动词：`append_to_end` 已退役，文稿写入只有 `write_script(content, where)` 一个动词。
      type: 'tool', id: 'resident-receipt-fix-1', name: 'write_script',
      args: { content: RESIDENT_APPEND, where: 'end' },
    },
  })
  const approvedFollowup = walk.fixture.expectText({
    label: 'Agent receives the real approved write result',
    match: (body) => hasToolResult(body, 'resident-receipt-fix-1'),
    reply: { type: 'text', text: '已按确认写入文稿，并保留可追溯回执。' },
  })
  await sendResidentIntent(win, RESIDENT_INTENT)
  await recorded(proposalRequest.received, 'the real Agent planning request')
  // v4：待批准的操作只住在介入槽里，槽在 = 还没批，槽不在 = 不需要批（或已批）。
  const approval = win.locator(`${CREATION_PANEL} ${APPROVAL_CARD}`)
  const composerProof = await proveProbe(win.locator(CREATION_PANEL), 'Resident Composer renders the real planning surface')
  await expectAbsent(approval, {
    provenBy: composerProof,
    message: 'A reversible local document edit is auto-approved in safe-auto mode',
  })
  walk.report.matrix.H.evidence.push('visible intent -> real Agent planning request -> safe-auto reversible write without a card')
  await recorded(approvedFollowup.received, 'the auto-approved write result')
  await expect(document).toContainText(RESIDENT_APPEND)
  await expect.poll(async () => JSON.stringify((await readProject(win, projectId)).payload.workbenchDocuments), {
    message: 'Auto-approved Resident write must persist to the project',
    timeout: 30_000,
  }).toContain(RESIDENT_APPEND)
  const receiptPath = path.join(projectRoot, '.nomi', 'project-agent-proposal-receipt.json')
  const beforeMcp = fs.existsSync(receiptPath) ? JSON.parse(fs.readFileSync(receiptPath, 'utf8')) : null
  if (!beforeMcp) {
    walk.report.matrix.H.status = 'blocked'
    walk.report.matrix.H.evidence.push('project persistence succeeded but durable receipt file was absent')
    recordBlocker('resident-lane-document-receipt-missing',
      'Lane approval changed the project but did not persist a durable proposal receipt')
  } else {
    expect(beforeMcp.lifecycle).toBe('committed')
    expect(beforeMcp.revision).toBeGreaterThan(0)
    expect(beforeMcp.proposal?.stepLabels?.[0]).toMatch(/^append:/)
    walk.report.matrix.H.status = 'passed'
    walk.report.persistence = { receiptPath, laneReceipt: beforeMcp }
  }

  // B: the real Composer rejects empty input and preserves Unicode through the same UI path.
  const composerInput = win.getByRole('textbox', { name: '给 Nomi 的消息', exact: true })
  const composerSend = win.getByRole('button', { name: '发送', exact: true })
  await clearComposerText(composerInput)
  await expect(composerSend, 'Empty Resident Composer intent must not be submitted').toBeDisabled()
  walk.report.matrix.B = {
    status: 'passed', evidence: ['real Composer empty input remains disabled', 'Unicode content persisted through H'],
  }

  await openCanvas(win)
  await expect(win.locator(`${CREATION_PANEL}[data-agent-surface="generation"]`)).toBeVisible()
  await expect(win.locator('.react-flow').first()).toBeVisible()

  const canvasCreateRequest = walk.fixture.expectText({
    label: 'Resident Composer creates a reversible canvas fixture node',
    match: (body) => flattenRequestText(body).includes('请创建一个临时图片节点')
      && !hasToolResult(body, 'resident-receipt-fix-canvas-create'),
    reply: {
      type: 'tool', id: 'resident-receipt-fix-canvas-create', name: 'make_artifact',
      args: { fileType: 'text', title: 'Resident approval fixture', content: 'temporary approval fixture' },
    },
  })
  const canvasCreateFollowup = walk.fixture.expectText({
    label: 'Agent receives the canvas fixture result',
    match: (body) => hasToolResult(body, 'resident-receipt-fix-canvas-create'),
    reply: { type: 'text', text: '已创建临时画布节点。' },
  })
  // 人已经进了生成面：从生成坞那条输入条发（和 agent-artifact.walk 同一口）。
  // 原失败先被文本存储准入拒绝，再因跨 context 错误失真报成 surface_port_unavailable。
  // 保留文本输入，直接读 toolResult，并验证真正可见，不能用换 SVG 或只看落盘数掩盖。
  //
  // 不要用最后一条 `[data-v4-block="tool"]` 当落地信号：v4 过程默认收在合上的
  // `<details>` 里，Playwright 把里面的回执判成 hidden，Linux 会干等 240s。
  // followup 已经证明这一轮工具结果回到了模型；对错只看 lane JSONL。
  await sendCanvas(win, '请创建一个临时图片节点，只用于接下来验证审批。')
  const canvasCreateWire = await recorded(canvasCreateRequest.received, 'the real canvas fixture request')
  // One resident thread spans both surfaces, so a canvas turn still carries the creation
  // turn's tool result. A matcher may only exclude *this* turn's own tool_call_id.
  expect(hasToolResult(canvasCreateWire.body, 'resident-receipt-fix-1'),
    'The canvas turn must still carry the earlier creation turn\'s tool result').toBe(true)
  await recorded(canvasCreateFollowup.received, 'the canvas fixture result')
  const canvasCreateResult = readLaneTranscripts(projectRoot).flatMap(laneMessages)
    .find(message => message.role === 'toolResult' && message.toolCallId === 'resident-receipt-fix-canvas-create')
  expect(canvasCreateResult?.isError, laneMessageText(canvasCreateResult)).toBe(false)
  await expect.poll(async () => (await readProject(win, projectId)).payload.generationCanvas.nodes.length, {
    message: 'Canvas fixture node must persist before the irreversible proposal', timeout: 30_000,
  }).toBeGreaterThan(0)
  const canvasNodesBeforeDelete = (await readProject(win, projectId)).payload.generationCanvas.nodes
  const fixtureNodeId = canvasNodesBeforeDelete.at(-1).id
  const fixtureNode = win.locator(`.generation-canvas-v2-node[data-node-id="${fixtureNodeId}"]`)
  await expect(fixtureNode).toBeVisible()
  await fixtureNode.click({ position: { x: 12, y: 12 } })
  await expect(fixtureNode).toHaveAttribute('data-selected', 'true')

  // A real filesystem obstruction in the isolated test project forces an IO
  // failure after renderer dispatch, exercising the actual contextBridge reply.
  const failedArtifactContent = 'Resident filesystem rejection fixture'
  const blockedContentPath = path.join(projectRoot, 'assets', 'imported', 'sha256', crypto.createHash('sha256').update(failedArtifactContent).digest('hex'))
  fs.writeFileSync(blockedContentPath, 'fixture occupies the required directory', { flag: 'wx' })
  const failedArtifact = walk.fixture.expectText({
    label: 'Renderer receives a real filesystem artifact failure',
    match: body => flattenRequestText(body).includes('请测试文件保存失败') && !hasToolResult(body, 'resident-filesystem-failure'),
    reply: { type: 'tool', id: 'resident-filesystem-failure', name: 'make_artifact', args: { fileType: 'text', title: 'Failed artifact', content: failedArtifactContent } },
  })
  const failedArtifactFollowup = walk.fixture.expectText({
    label: 'Agent receives an execution failure without a false port error',
    match: body => hasToolResult(body, 'resident-filesystem-failure'),
    reply: { type: 'text', text: '文件保存失败，已有产物保留。' },
  })
  try {
    await sendCanvas(win, '请测试文件保存失败，保留已有节点。')
    await recorded(failedArtifact.received, 'artifact request with blocked destination')
    await recorded(failedArtifactFollowup.received, 'filesystem artifact rejection')
  } finally {
    fs.unlinkSync(blockedContentPath)
  }
  const failedArtifactResult = readLaneTranscripts(projectRoot).flatMap(laneMessages)
    .find(message => message.role === 'toolResult' && message.toolCallId === 'resident-filesystem-failure')
  expect(failedArtifactResult?.isError).toBe(true)
  expect(laneMessageText(failedArtifactResult)).toBe('The action could not be completed.\nNext: Review the failure and the current result before deciding whether to retry.')
  expect((await readProject(win, projectId)).payload.generationCanvas.nodes.map(node => node.id)).toContain(fixtureNodeId)
  await expect(fixtureNode).toBeVisible()
  walk.report.artifactFailure = { status: 'passed', result: failedArtifactResult }

  // E: a real gated action is denied at the UI approval boundary. Approval/spend
  // policy no longer lives in the work-mode popover; use an irreversible canvas
  // maintenance action so the default safe-auto posture still has to show the
  // intervention card without spending provider credits.
  const rejectedRequest = walk.fixture.expectText({
    label: 'Resident Composer gated-action rejection proposal',
    match: (body) => flattenRequestText(body).includes('请提出一个需要拒绝的删除动作')
      && !hasToolResult(body, 'resident-receipt-fix-rejected'),
    reply: {
      type: 'tool', id: 'resident-receipt-fix-rejected', name: 'delete_from_canvas',
      args: { nodeIds: [fixtureNodeId], reason: 'journey approval gate' },
    },
  })
  const REJECT_NOTE = '这次先不删，保留镜头待复核。'
  const rejectedFollowup = walk.fixture.expectText({
    label: 'Agent receives the real denied gated-action result',
    match: (body) => hasToolResult(body, 'resident-receipt-fix-rejected')
      && !flattenRequestText(body).includes(REJECT_NOTE),
    reply: { type: 'text', text: '已记录拒绝，本次没有删除画布内容。' },
  })
  const rejectedNoteFollowup = walk.fixture.expectText({
    label: 'Agent receives the optional reject follow-up note',
    match: (body) => hasToolResult(body, 'resident-receipt-fix-rejected')
      && flattenRequestText(body).includes(REJECT_NOTE),
    reply: { type: 'text', text: '已收到拒绝原因，保留镜头待复核。' },
  })
  await sendCanvas(win, '请提出一个需要拒绝的删除动作，不要自行删除。')
  const deletionWire = await recorded(rejectedRequest.received, 'the real gated-action proposal')
  expect(toolNames(deletionWire.body), 'Resident tools remain visible before any group request').toContain('delete_from_canvas')
  const rejectedApprovalCard = win.locator(`${CREATION_PANEL} ${APPROVAL_CARD}`).last()
  // 删节点是不可逆的：v4 把这件事写在槽的 data-kind 上（fail-closed 到 irreversible）。
  await expect(rejectedApprovalCard).toHaveAttribute('data-kind', 'approval-irreversible')
  const rejectionProof = await proveProbe(rejectedApprovalCard, 'Resident Composer shows a real irreversible approval')
  // 授权范围只有「仅这一次」：不可逆的动作永远逐次问，所以「不再问 →」这颗钮不该存在
  // （旧 data-agent-approval-scope=session/always 两档在 v4 里连按钮都没有）。
  await expect(rejectedApprovalCard).toContainText('范围：仅这一次')
  await expectAbsent(rejectedApprovalCard.locator(INTERVENTION_ESCALATE), {
    provenBy: rejectionProof, message: '不可逆审批不提供扩大授权范围的入口',
  })
  // 人工批准边界 = 槽底那两颗钮真的在（能确认、也能拒绝），不是一张只读卡。
  await expect(rejectedApprovalCard.locator(INTERVENTION_CONFIRM)).toBeVisible()
  // #281 起非付费确认卡（V4Intervention）一击即拒，拒绝后出现可选追问条（V4RejectFollowUp）。
  await clickOrFail(rejectedApprovalCard.locator(INTERVENTION_REJECT), '用户一击拒绝 Resident 删除提案')
  await recorded(rejectedFollowup.received, 'the denied gated-action result')
  await expectAbsent(approval, { provenBy: rejectionProof, message: '拒绝后审批卡消失' })
  const followUpBox = win.locator(`${CREATION_PANEL} [data-v4-block="reject-follow-up"]`)
  const followUpInput = followUpBox.locator('[data-v4-control="reject-follow-up"]')
  await expect(followUpInput).toBeVisible()
  const followUpProof = await proveProbe(followUpBox, '一击拒绝后出现追问条')
  await followUpInput.fill(REJECT_NOTE)
  await walk.snap('irreversible-approval-with-reason')
  await expect(win.locator(`${CREATION_PANEL} ${COMPOSER}[data-mode="running"]`)).toBeHidden({ timeout: stationTimeout({ turns: 1 }) })
  await clickOrFail(followUpBox.locator('[data-v4-control="reject-follow-up-submit"]'), '提交拒绝追问说明')
  await recorded(rejectedNoteFollowup.received, 'the reject follow-up note turn')
  await expectAbsent(followUpBox, { provenBy: followUpProof, message: '提交追问后追问条消失' })
  await expect(win.locator(`${CREATION_PANEL} ${COMPOSER}[data-mode="running"]`)).toBeHidden({ timeout: stationTimeout({ turns: 1 }) })
  await walk.snap('irreversible-rejection-receipt')
  // The same persisted artifact remains visible through the real locale UI.
  await clickOrFail(win.getByRole('button', { name: '设置', exact: true }), '打开语言设置')
  const settings = win.locator('[data-settings-overlay]')
  await clickOrFail(settings.locator('[data-settings-tab-id="general"]'), '打开通用设置')
  await clickOrFail(settings.locator('[data-settings-locale="en"]'), '切换英文')
  await expect(win.locator('html')).toHaveAttribute('lang', 'en')
  await clickOrFail(settings.locator('[data-settings-close]'), '关闭英文设置')
  await expect(fixtureNode).toBeVisible()
  await walk.snap('artifact-and-rejection-en')
  await clickOrFail(win.getByRole('button', { name: 'Settings', exact: true }), '恢复语言设置')
  await clickOrFail(settings.locator('[data-settings-tab-id="general"]'), '返回通用语言设置')
  await clickOrFail(settings.locator('[data-settings-locale="zh-CN"]'), '恢复中文')
  await expect(win.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await clickOrFail(settings.locator('[data-settings-close]'), '关闭中文设置')
  expect((await readProject(win, projectId)).payload.generationCanvas.nodes.map((node) => node.id)).toContain(fixtureNodeId)
  await expect.poll(() => readLaneTranscripts(projectRoot).flatMap(laneMessages)
    .some(message => message.role === 'toolResult' && message.toolCallId === 'resident-receipt-fix-rejected'),
  { message: '拒绝结果必须落在真实 lane JSONL', timeout: stationTimeout({ operations: 2 }) }).toBe(true)
  const laneResults = readLaneTranscripts(projectRoot).flatMap(laneMessages)
    .filter(message => message.role === 'toolResult')
  expect(laneResults.find(message => message.toolCallId === 'resident-receipt-fix-1')?.isError).toBe(false)
  const refusedResult = laneResults.find(message => message.toolCallId === 'resident-receipt-fix-rejected')
  expect(refusedResult?.isError).toBe(true)
  expect(laneMessageText(refusedResult)).toContain('The user declined this action.')
  await expect.poll(() => readLaneTranscripts(projectRoot).flatMap(laneMessages)
    .some(message => message.role === 'nomi.input' && laneMessageText(message).includes(REJECT_NOTE)),
  { message: '拒绝追问说明必须作为用户消息落在真实 lane JSONL', timeout: stationTimeout({ operations: 2 }) }).toBe(true)
  walk.report.matrix.E = { status: 'passed', evidence: ['irreversible action -> real approval card -> one-click refusal + follow-up note -> no project mutation'] }
  await clickOrFail(win.getByRole('button', { name: '创作', exact: true }), '返回创作工作区')

  // Exercise visible tools on the real creation surface, before any coding unlock.
  const creationProof = await proveProbe(win.locator(`${CREATION_PANEL}[data-agent-surface="creation"]`),
    'Permission probes run in the mounted creation Composer')
  const shellMarker = path.join(projectRoot, 'b1c-shell-must-not-run.txt')
  fs.writeFileSync(shellMarker, 'not executed\n')
  const nodesBeforeProbes = (await readProject(win, projectId)).payload.generationCanvas.nodes
  const denials = []
  for (const probe of [
    { name: 'bash', args: { command: 'printf executed > b1c-shell-must-not-run.txt' } },
  ]) {
    const id = `resident-creation-denied-${probe.name}`
    const intent = `权限回归探针 ${id}`
    const request = walk.fixture.expectText({
      label: `${probe.name} is actually called from creation`,
      match: body => flattenRequestText(body).includes(intent) && !hasToolResult(body, id),
      reply: { type: 'tool', id, name: probe.name, args: probe.args },
    })
    const followup = walk.fixture.expectText({
      label: `${probe.name} returns its execution denial to the model`,
      match: body => hasToolResult(body, id),
      reply: { type: 'text', text: `权限探针完成 ${id}` },
    })
    await sendResidentIntent(win, intent)
    const wire = await recorded(request.received, `${probe.name} request`)
    expect(toolNames(wire.body)).toContain(probe.name)
    const resultWire = await recorded(followup.received, `${probe.name} execution denial`)
    const wireResult = resultWire.body.messages.find(message => message.role === 'tool' && message.tool_call_id === id)
    await expect.poll(() => readLaneTranscripts(projectRoot).flatMap(laneMessages)
      .find(message => message.role === 'toolResult' && message.toolCallId === id),
    { message: 'The real execution result must be durable', timeout: stationTimeout({ operations: 2 }) }).toBeTruthy()
    const result = readLaneTranscripts(projectRoot).flatMap(laneMessages)
      .find(message => message.role === 'toolResult' && message.toolCallId === id)
    denials.push({ tool: probe.name, wire: wireResult, result })
    walk.report.executionDenials = denials
    expect(result.isError, `${probe.name} must be refused by execution authority`).toBe(true)
    if (probe.name === 'bash') expect(laneMessageText(result)).toContain('Request coding before accessing project files.')
    await expectAbsent(win.locator(`${CREATION_PANEL} ${APPROVAL_CARD}`), {
      provenBy: creationProof, message: 'Unauthorized tools must be refused before requesting user approval',
    })
    expect((await readProject(win, projectId)).payload.generationCanvas.nodes).toEqual(nodesBeforeProbes)
    expect(fs.readFileSync(shellMarker, 'utf8'), 'A real writable canary must remain unchanged').toBe('not executed\n')
  }

  // N: use a separately spawned production MCP stdio Electron process. Elicitation accepts the
  // user's confirmation, then the GUI RPC boundary owns the same project-bound receipt service.
  const tempRoot = walk.report.tempRoot
  mcp = spawnMcpStdioClient({
    settingsDir: path.join(tempRoot, 'settings'), userDataDir: path.join(tempRoot, 'user-data'),
    projectsDir: path.join(tempRoot, 'projects'), capabilityDir: path.join(tempRoot, 'capability'),
    captureStderr: true, env: { NOMI_RPC_TIMEOUT_MS: '2_000' },
  })
  walk.report.mcpPid = mcp.child.pid
  await mcp.initialize()
  const opened = parseToolResult(await mcp.callTool('nomi_session_open', { bootstrap: { mode: 'current_project' } }))
  const leaseHandle = opened.json?.leaseHandle || opened.outcome?.leaseHandle
  expect(leaseHandle, 'Real MCP stdio must open the current GUI project session').toBeTruthy()
  const mcpResult = parseToolResult(await mcp.callTool('nomi_document_edit', {
    leaseHandle, projectId, where: 'end', content: MCP_APPEND,
  }))
  expect(mcpResult.isError, 'Real production MCP write must return a typed success result').toBe(false)
  await expect.poll(async () => JSON.stringify((await readProject(win, projectId)).payload.workbenchDocuments), {
    message: 'Real MCP stdio write must be observable in the open project', timeout: 30_000,
  }).toContain(MCP_APPEND)
  const afterMcp = fs.existsSync(receiptPath) ? JSON.parse(fs.readFileSync(receiptPath, 'utf8')) : null
  if (!afterMcp) {
    walk.report.matrix.N.status = 'blocked'
    recordBlocker('mcp-stdio-bypasses-resident-receipt',
      'MCP stdio changed project persistence but did not mint a durable receipt')
  } else if (!beforeMcp || afterMcp.revision <= beforeMcp.revision) {
    walk.report.matrix.N.status = 'blocked'
    recordBlocker('mcp-stdio-revision-not-advanced',
      'MCP stdio document.write did not advance the shared receipt revision')
  } else {
    expect(afterMcp.lifecycle).toBe('committed')
    expect(afterMcp.proposal?.summary).toContain('MCP')
    walk.report.matrix.N = { status: 'passed', evidence: ['stdio process', 'MCP elicitation', 'GUI RPC', 'revision advanced'], afterMcp }
  }

  // An unfinished interactive approval belongs permanently to its project
  // session. Leaving A, opening B, then returning to A must not revive it.
  await openCanvas(win)
  const abandonedId = 'resident-project-switch-approval'
  const abandonedIntent = '提出删除审批，然后我会切换项目，请等待确认。'
  const abandonedRequest = walk.fixture.expectText({
    label: 'An actual approval is pending before switching projects',
    match: body => flattenRequestText(body).includes(abandonedIntent) && !hasToolResult(body, abandonedId),
    reply: { type: 'tool', id: abandonedId, name: 'delete_from_canvas', args: { nodeIds: [fixtureNodeId], reason: 'project session revocation journey' } },
  })
  await sendCanvas(win, abandonedIntent)
  await recorded(abandonedRequest.received, 'approval before project switch')
  await expect(approval).toHaveCount(1)
  const pendingProof = await proveProbe(approval, '离开项目 A 前有待处理的审批')
  await backToLibrary(win, { label: '离开有待审批的项目 A' })
  const otherProject = await walk.newProject()
  expect(otherProject.projectId).not.toBe(projectId)
  await expect(win.locator(CREATION_PANEL)).toBeVisible()
  await expectAbsent(approval, { provenBy: pendingProof, message: '项目 B 不继承项目 A 的审批' })
  expect((await readProject(win, otherProject.projectId)).payload.generationCanvas?.nodes ?? []).toHaveLength(0)
  await backToLibrary(win, { label: '离开项目 B' })
  await clickOrFail(win.locator(`[data-project-card="true"][data-project-id="${projectId}"]`), '返回项目 A')
  await openCanvas(win)
  await expect(fixtureNode).toBeVisible()
  await expect(win.locator(CREATION_PANEL)).toBeVisible()
  await expectAbsent(approval, { provenBy: pendingProof, message: '返回项目 A 后不恢复已失效的审批' })
  expect((await readProject(win, projectId)).payload.generationCanvas.nodes.map(node => node.id)).toContain(fixtureNodeId)
  walk.report.projectSwitch = { status: 'passed', originalProjectId: projectId, otherProjectId: otherProject.projectId,
    evidence: ['pending approval -> leave A -> B stays empty -> return A without revived approval or deletion'] }
  walk.report.projectId = projectId
  walk.report.projectRoot = projectRoot

  // Same-URL reload really replaces the document. History survives on disk;
  // the subsequent edit must execute under a newly opened project session.
  await win.reload({ waitUntil: 'domcontentloaded' })
  await clickOrFail(win.getByRole('button', { name: '创作', exact: true }), '刷新后打开原项目文稿')
  await expect(win.locator(DOCUMENT)).toContainText(RESIDENT_APPEND)
  const reloadAppend = 'ReloadSessionWrite刷新后继续创作。'
  const reloadRequest = walk.fixture.expectText({
    label: 'A fresh project session writes after a same-URL reload',
    match: body => flattenRequestText(body).includes('刷新后请追加一句') && !hasToolResult(body, 'resident-reload-write'),
    reply: { type: 'tool', id: 'resident-reload-write', name: 'write_script', args: { content: reloadAppend, where: 'end' } },
  })
  const reloadFollowup = walk.fixture.expectText({
    label: 'The fresh session reports the real committed edit',
    match: body => hasToolResult(body, 'resident-reload-write'),
    reply: { type: 'text', text: '刷新后已继续追加。' },
  })
  await sendResidentIntent(win, '刷新后请追加一句，保留已有内容。')
  const reloadWire = await recorded(reloadRequest.received, 'post-reload write request')
  expect(hasToolResult(reloadWire.body, 'resident-receipt-fix-1')).toBe(true)
  await recorded(reloadFollowup.received, 'post-reload write result')
  await expect(win.locator(DOCUMENT)).toContainText(reloadAppend)
  walk.report.reload = { status: 'passed', evidence: ['same URL reload', 'prior tool history restored', 'new write committed'] }

  await walk.stopApp()
  ;({ win } = await walk.start())
  await clickOrFail(win.locator(`[data-project-card="true"][data-project-id="${projectId}"]`), '冷重启后打开同一项目')
  await clickOrFail(win.getByRole('button', { name: '创作', exact: true }), '打开 Resident Composer')
  await expect(win.locator(DOCUMENT)).toContainText(RESIDENT_APPEND)
  await expect(win.locator(DOCUMENT)).toContainText(MCP_APPEND)
  expect(walk.report.launches[1].pid).not.toBe(walk.report.launches[0].pid)
  walk.report.restart = {
    status: 'passed', firstPid: walk.report.launches[0].pid, secondPid: walk.report.launches[1].pid,
    readBack: [RESIDENT_APPEND, MCP_APPEND],
  }
  if (blockers.length) failure = new Error(blockers.map(({ code, message }) => `${code}: ${message}`).join('\n'))
} catch (error) {
  failure = error
} finally {
  if (mcp) await mcp.terminate().catch(() => {})
  walk.report.paidCalls = 0
  walk.report.coverage = {
    changedProductionScope: [
      'electron/agentLane/laneDesktopTools.ts',
      'electron/capabilityCore/projectAgentDocumentReceipt.ts',
      'electron/capabilityCore/mcpDocumentWriteReceipt.ts',
      'electron/capabilityCore/mcpProtocol.ts',
      'electron/capabilityCore/rpcServer.ts',
      'src/workbench/capability/capabilityApplyHandler.ts',
    ],
    v8: 'recorded-by-focused-vitest-command',
    note: 'This Electron walk records the production effect; raw V8 receipt is produced separately.',
  }
  await walk.finish(failure)
}

if (failure) process.exitCode = 1
