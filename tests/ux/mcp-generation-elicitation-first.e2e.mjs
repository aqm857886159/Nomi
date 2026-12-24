// ACP Slice S1 — non-blocking MCP generation replaces the blocking elicitation / GUI fallback dialog.
//
// Invariant: regardless of whether the MCP client declares `elicitation`, `nomi_operation_gate phase=request`
// returns immediately with `operationId` and `nextAction: "await_user"` (zero blocking `elicitation/create`,
// zero `[data-spend-confirm-dialog]` modal, zero provider spend before user confirmation).
// All runs use the zero-credit fixture provider.
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

import { expectAbsent, proveProbe } from './_assert.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { makeIsolatedDirs, parseToolResult, repoRoot, spawnMcpStdioClient } from './_mcpJourney.mjs'
import { writeFakeApimartCatalog } from './_mcpL2Fixture.mjs'
import { ensureAgentPanelOpen, newProjectEntry, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { APPROVAL_CARD, CANVAS_PANEL } from './agent-runtime-walk-support.mjs'

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

async function startSemanticProvider() {
  const hits = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      hits.push({ method: req.method, url: req.url })
      let payload
      if (req.method === 'POST' && req.url === '/v1/images/generations') payload = { code: 200, data: [{ task_id: 'elicit-task-1' }] }
      else if (req.method === 'GET' && req.url?.split('?')[0] === '/v1/tasks/elicit-task-1') payload = { code: 200, data: { status: 'succeeded', result: { images: [{ id: 'elicit-out-1', url: PNG_DATA_URL }] } } }
      else payload = { code: 404, message: 'unknown fixture route' }
      res.writeHead(payload.code === 200 ? 200 : 404, { 'content-type': 'application/json' })
      res.end(JSON.stringify(payload))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return { origin: `http://127.0.0.1:${port}`, hits, close: () => new Promise((resolve) => server.close(resolve)) }
}

function proofFor(token, client) {
  return crypto.createHmac('sha256', token).update(`nomi-mcp-client:v1:${client}`).digest('base64url')
}

async function driveNonBlockingGate(dirs, token, { capabilities, clientName, providerOrigin }) {
  const mcp = spawnMcpStdioClient({
    ...dirs,
    clientInfo: { name: clientName, version: 'e2e' },
    capabilities,
    syntheticCredentialStorage: true,
    env: {
      NOMI_E2E_PRODUCTION_FIXTURE: '1', NOMI_E2E_FIXTURE_BASE_URL: providerOrigin,
      NOMI_E2E_FIXTURE_API_KEY: 'semantic-fixture-key',
      NOMI_MCP_CLIENT: 'codex', NOMI_MCP_CLIENT_PROOF: proofFor(token, 'codex'),
    },
  })
  await mcp.initialize()
  const opened = parseToolResult(await mcp.callTool('nomi_session_open', { bootstrap: { mode: 'current_project' } }))
  const leaseHandle = opened.json?.leaseHandle || opened.outcome?.leaseHandle
  const projectId = opened.json?.projectId || opened.outcome?.projectId
  const candidate = {
    candidateId: `elicit-${clientName}`, revision: 1, moduleId: 'generation.single-shot', providerId: 'apimart', modelId: 'gpt-image-2', mode: 'text_to_image',
    prompt: '一只纸鹤停在窗台，晨光', parameters: { aspectRatio: '1:1' }, references: [],
  }
  const created = parseToolResult(await mcp.callTool('nomi_operation_plan', { leaseHandle, projectId, candidate }))
  const operationId = created.json?.operation?.operationId || created.outcome?.operation?.operationId
  await mcp.callTool('nomi_operation_preview', { leaseHandle, projectId, operationId })
  const startedAt = Date.now()
  const gateResult = await mcp.callTool('nomi_operation_gate', { phase: 'request', leaseHandle, projectId, operationId }, { timeoutMs: 30_000 })
  const elapsedMs = Date.now() - startedAt
  return { mcp, leaseHandle, projectId, operationId, gateResult, elapsedMs }
}

const dirs = makeIsolatedDirs('nomi-acp-s1-nonblocking-')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/mcp-generation-elicitation-first')
fs.rmSync(shotsDir, { recursive: true, force: true })
fs.mkdirSync(shotsDir, { recursive: true })

let gui
let provider
let mcpA
let mcpB
let exitCode = 0
let passed = 0
const check = (condition, message) => {
  if (!condition) throw new Error(`MCP-NONBLOCKING FAIL: ${message}`)
  passed += 1
  console.log(`  ✓ ${message}`)
}

try {
  provider = await startSemanticProvider()
  writeFakeApimartCatalog(dirs.settingsDir, dirs.userDataDir, provider.origin, { withKey: false })
  gui = await launchNomiApp({
    name: 'mcp-generation-elicitation-first',
    userDataDir: dirs.userDataDir, settingsDir: dirs.settingsDir, projectsDir: dirs.projectsDir, capabilityDir: dirs.capabilityDir,
    env: {
      NOMI_CAPABILITY_DIR: dirs.capabilityDir, NOMI_E2E_PRODUCTION_FIXTURE: '1',
      NOMI_E2E_FIXTURE_BASE_URL: provider.origin, NOMI_E2E_FIXTURE_API_KEY: 'semantic-fixture-key',
    },
    args: ['--disable-gpu', '--disable-software-rasterizer'], settleMs: 0, syntheticCredentialStorage: true,
  })
  const win = gui.win
  await newProjectEntry(win).click()
  await win.waitForFunction(() => window.location.hash.includes('projectId='), undefined, { timeout: 10_000 })
  await win.waitForTimeout(1_000)
  const token = fs.readFileSync(path.join(dirs.capabilityDir, 'token'), 'utf8').trim()
  await switchWorkspace(win, 'generation', '切到生成画布工作区')
  await ensureAgentPanelOpen(win, '展开常驻 Agent 面板')
  const spendCard = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}[data-kind="spend"]`)
  const legacyDialog = win.locator('[data-spend-confirm-dialog]').filter({ hasText: '允许 Nomi 生成' })

  for (const [label, capabilities, clientName] of [
    ['non-elicitation', {}, 'no-elicit-client'],
    ['elicitation-capable', { elicitation: {} }, 'elicit-client'],
  ]) {
    const run = await driveNonBlockingGate(dirs, token, { capabilities, clientName, providerOrigin: provider.origin })
    if (label === 'non-elicitation') mcpA = run.mcp
    else mcpB = run.mcp
    const parsed = parseToolResult(run.gateResult)
    const outcome = parsed.outcome || parsed.json || {}
    check(run.gateResult?.isError !== true, `${label}: nomi_operation_gate succeeds without error`)
    check(outcome.operationId === run.operationId, `${label}: returns matching operationId (${run.operationId})`)
    check(outcome.nextAction === 'await_user', `${label}: returns nextAction=await_user`)
    check(run.elapsedMs < 20_000, `${label}: returns immediately (${run.elapsedMs}ms) without waiting for user click`)
    check(run.mcp.elicitationCount() === 0, `${label}: emits zero blocking elicitation/create requests`)
    const spendCardProof = await proveProbe(spendCard, `${label}: unified PendingSpendConfirm card is visible`, stationTimeout())
    await expectAbsent(legacyDialog, { provenBy: spendCardProof, message: `${label}: opens zero legacy blocking confirmation dialogs` })
    check(provider.hits.filter((hit) => /^\/v1\/images\/generations$/.test(hit.url || '')).length === 0, `${label}: zero provider spend before user confirmation`)
    await win.screenshot({ path: path.join(shotsDir, `${label}-nonblocking.png`) })
    await expectAbsent(legacyDialog, { provenBy: spendCardProof, message: `${label}: still no legacy blocking confirmation dialog after screenshot` })
    await run.mcp.callTool('nomi_operation_cancel', { leaseHandle: run.leaseHandle, projectId: run.projectId, operationId: run.operationId })
    await run.mcp.terminate().catch(() => undefined)
    if (label === 'non-elicitation') mcpA = null
    else mcpB = null
  }

  console.log(`\nMCP-NONBLOCKING PASS: ${passed} 断言；两种 MCP 客户端均立即返回 operationId，0 阻塞弹窗，0 未确认扣费。`)
  console.log('  截图 →', shotsDir)
} catch (error) {
  console.error(`✗ ${error?.stack || error}`)
  exitCode = 1
} finally {
  await mcpA?.terminate().catch(() => undefined)
  await mcpB?.terminate().catch(() => undefined)
  await provider?.close().catch(() => undefined)
  await gui?.app?.close().catch(() => undefined)
  setTimeout(() => process.exit(exitCode), 300)
}
