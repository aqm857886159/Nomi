// Real Electron + real MCP semantic single-shot journey.
//
// This is intentionally a zero-credit provider fixture: the point is to prove
// the user-facing confirmation surface and the durable Run/Artifact handoff,
// not to spend a real provider budget.  The client does not advertise
// elicitation, so the same challenge must appear once in the open Nomi window.
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

import { expect } from '@playwright/test'

import { launchNomiApp } from './_launchApp.mjs'
import { makeIsolatedDirs, parseToolResult, repoRoot, spawnMcpStdioClient } from './_mcpJourney.mjs'
import { writeFakeApimartCatalog } from './_mcpL2Fixture.mjs'
import { ensureAgentPanelOpen, imageResultReady, newProjectEntry, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { APPROVAL_CARD, CANVAS_PANEL, COMPOSER, COMPOSER_CHIP, INTERVENTION_CONFIRM } from './agent-runtime-walk-support.mjs'

const dirs = makeIsolatedDirs('nomi-semantic-gui-fallback-')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/mcp-generation-single-shot-gui-fallback')
fs.rmSync(shotsDir, { recursive: true, force: true })
fs.mkdirSync(shotsDir, { recursive: true })

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

async function startSemanticProvider() {
  const hits = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      hits.push({ method: req.method, url: req.url, body })
      let payload
      if (req.method === 'POST' && req.url === '/v1/images/generations') {
        payload = { code: 200, data: [{ task_id: 'semantic-task-1' }] }
      } else if (req.method === 'GET' && req.url?.split('?')[0] === '/v1/tasks/semantic-task-1') {
        payload = {
          code: 200,
          data: {
            status: 'succeeded',
            result: { images: [{ id: 'semantic-output-1', url: PNG_DATA_URL }] },
          },
        }
      } else {
        payload = { code: 404, message: 'unknown fixture route' }
      }
      const encoded = JSON.stringify(payload)
      res.writeHead(payload.code === 200 ? 200 : 404, { 'content-type': 'application/json' })
      res.end(encoded)
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return {
    origin: `http://127.0.0.1:${address.port}`,
    hits,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function fixtureEnv(origin) {
  return {
    NOMI_E2E_PRODUCTION_FIXTURE: '1',
    NOMI_E2E_FIXTURE_BASE_URL: origin,
    NOMI_E2E_FIXTURE_API_KEY: 'semantic-fixture-key',
    NOMI_TEST_NETWORK_GUARD: '1',
    NO_PROXY: '127.0.0.1,localhost',
  }
}

function proofFor(token, client) {
  return crypto.createHmac('sha256', token).update(`nomi-mcp-client:v1:${client}`).digest('base64url')
}

let gui
let mcp
let provider
let exitCode = 0
let passed = 0
const check = (condition, message) => {
  if (!condition) throw new Error(`SEMANTIC GUI FALLBACK FAIL: ${message}`)
  passed += 1
  console.log(`  ✓ ${message}`)
}

try {
  provider = await startSemanticProvider()
  writeFakeApimartCatalog(dirs.settingsDir, dirs.userDataDir, provider.origin, { withKey: false })
  gui = await launchNomiApp({
    name: 'mcp-generation-single-shot-gui-fallback',
    userDataDir: dirs.userDataDir,
    settingsDir: dirs.settingsDir,
    projectsDir: dirs.projectsDir,
    capabilityDir: dirs.capabilityDir,
    env: {
      NOMI_CAPABILITY_DIR: dirs.capabilityDir,
      ...fixtureEnv(provider.origin),
    },
    args: ['--disable-gpu', '--disable-software-rasterizer'],
    settleMs: 0,
    syntheticCredentialStorage: true,
  })
  const window = gui.win
  await newProjectEntry(window).click()
  await window.waitForFunction(() => window.location.hash.includes('projectId='), undefined, { timeout: 10_000 })
  const projectId = await window.evaluate(() => new URLSearchParams(window.location.hash.split('?')[1] || '').get('projectId'))
  check(Boolean(projectId), '当前 Nomi 窗口打开了隔离项目')
  await gui.app.evaluate(async (_electron, root) => {
    const require = process.mainModule.require.bind(process.mainModule)
    const { upsertModelCatalogVendorApiKey } = require(`${root}/dist-electron/catalog/catalogStore.js`)
    upsertModelCatalogVendorApiKey('apimart', { apiKey: 'semantic-fixture-key', enabled: true })
  }, process.cwd())

  const token = fs.readFileSync(path.join(dirs.capabilityDir, 'token'), 'utf8').trim()
  mcp = spawnMcpStdioClient({
    ...dirs,
    clientInfo: { name: 'Codex semantic GUI fallback', version: 'e2e' },
    capabilities: {},
    syntheticCredentialStorage: true,
    env: {
      ...fixtureEnv(provider.origin),
      NOMI_MCP_CLIENT: 'codex',
      NOMI_MCP_CLIENT_PROOF: proofFor(token, 'codex'),
    },
  })
  check(Boolean((await mcp.initialize())?.result), 'MCP stdio 与当前 GUI 建立真实握手')

  const opened = parseToolResult(await mcp.callTool('nomi_session_open', {
    bootstrap: { mode: 'current_project' },
  }))
  const leaseHandle = opened.json?.leaseHandle || opened.outcome?.leaseHandle
  check(typeof leaseHandle === 'string' && leaseHandle.length > 20, '一次 session/open 返回可复用的当前项目句柄')
  check(Array.isArray(opened.json?.effectiveScope) && opened.json.effectiveScope.includes('generation:create'), '句柄默认包含零额度规划权限，不要求用户再复制第二个句柄')

  const candidate = {
    candidateId: 'semantic-gui-candidate', revision: 1, moduleId: 'generation.single-shot', providerId: 'apimart', modelId: 'gpt-image-2', mode: 'text_to_image',
    prompt: '一张纸船在湖面上，柔和晨光', parameters: { aspectRatio: '1:1' }, references: [],
  }
  const created = parseToolResult(await mcp.callTool('nomi_operation_plan', { leaseHandle, projectId, candidate }))
  const operationId = created.json?.operation?.operationId || created.outcome?.operation?.operationId
  check(typeof operationId === 'string' && operationId.length > 0, '创建语义单镜草稿且没有触达 provider')
  const preview = parseToolResult(await mcp.callTool('nomi_operation_preview', { leaseHandle, projectId, operationId }))
  check(preview.outcome?.contract?.providerId === 'apimart' && preview.outcome?.contract?.modelId === 'gpt-image-2', '预览显示真实目录中的 provider/model')
  check(provider.hits.length === 0, '创建/预览阶段 provider 请求数保持为 0')

  // Let the renderer finish its normal project-persistence tick before the
  // challenge is sealed; a human never experiences a confirmation racing the
  // first project-open write.
  // ACP S1 / D2 Step 3: nomi_operation_gate returns immediately after landing the draft node and opening
  // the unified PendingSpendConfirm card in the agent panel (no blocking modal).
  await switchWorkspace(window, 'generation', '切到生成画布工作区')
  await ensureAgentPanelOpen(window, '展开常驻 Agent 面板')
  const gate = parseToolResult(await mcp.callTool('nomi_operation_gate', { phase: 'request', leaseHandle, projectId, operationId }, { timeoutMs: 30_000 }))
  check(!gate.isError && (gate.json?.nextAction || gate.outcome?.nextAction) === 'await_user', '过门立即返回 nextAction=await_user（非阻塞）')
  const spendCard = window.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}[data-kind="spend"]`)
  await spendCard.waitFor({ timeout: stationTimeout() })
  check(await expect(spendCard).toHaveCount(1).then(() => true, () => false), '统一付费确认卡出现在 Agent 面板')
  const offerText = await window.locator(`${CANVAS_PANEL} [data-v4-block="generation-receipt-pointers"][data-offer-open="true"]`).innerText()
  check(offerText.includes('一张纸船'), '对话区指向行写清这一镜要做什么')
  await window.screenshot({ path: path.join(shotsDir, '01-semantic-gate.png') })
  await spendCard.locator(INTERVENTION_CONFIRM).click()

  let readOp = {}
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const polled = parseToolResult(await mcp.callTool('nomi_read', { target: 'operation', leaseHandle, projectId, operationId }))
    readOp = polled.json || polled.outcome || {}
    if (readOp.executionState === 'succeeded' || readOp.executionState === 'needs_attention') break
    await window.waitForTimeout(500)
  }
  check(readOp.executionState === 'succeeded', '用户在统一付费卡点一次后，单镜画布 Run 执行完成')
  check(provider.hits.filter((hit) => hit.method === 'POST').length === 1, '确认后只提交一次 provider 请求')

  const canvasRunId = readOp.operation?.presentations?.at(-1)?.handOvers?.at(-1)?.canvasRunId
  check(typeof canvasRunId === 'string' && canvasRunId.length > 0, '交接记录带 canvasRunId')
  const completedRunRaw = await mcp.callTool('nomi_read', { target: 'run', projectId, leaseHandle, runId: canvasRunId })
  const completedRun = parseToolResult(completedRunRaw)
  const runData = completedRunRaw?.structuredContent?.nomiRunData || completedRun.json || completedRun.outcome || {}
  const artifacts = Array.isArray(runData.artifacts) ? runData.artifacts : []
  check(artifacts.length >= 1 && Boolean(artifacts[0]?.artifactId), '终态结果落成可持久化 Artifact')

  // Run 落盘早于界面出图。一镜已完成且尚未上时间轴时不显示项目概览，只验主图和引用。
  const timeout = stationTimeout()
  const panel = window.locator(CANVAS_PANEL)
  await expect.poll(() => imageResultReady(window), { timeout, message: '单镜主图未就绪' }).toBe(true)
  await Promise.all([
    ['画布主图', window.locator('.generation-canvas-v2-node__preview img')],
    ['输入框引用图', panel.locator(`${COMPOSER} ${COMPOSER_CHIP}[data-v4-chip="node"] img`)],
  ].map(async ([label, image]) => {
    await expect(image, label).toBeVisible({ timeout })
    await expect(image, label).toBeInViewport({ timeout })
    await image.evaluate((element) => element.decode(), undefined, { timeout })
  }))
  await window.screenshot({ path: path.join(shotsDir, '02-semantic-complete.png') })
  console.log(`\nSEMANTIC GUI FALLBACK PASS: ${passed} assertions; provider POST=1, GET=1, real quota=0.`)
  console.log('  screenshots →', shotsDir)
} catch (error) {
  console.error(`✗ ${error?.stack || error}`)
  exitCode = 1
} finally {
  await mcp?.terminate().catch(() => undefined)
  await provider?.close().catch(() => undefined)
  await gui?.app?.close().catch(() => undefined)
  setTimeout(() => process.exit(exitCode), 300)
}
