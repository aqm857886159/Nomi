// 同一条外部 MCP 单镜旅程。no-key 替身在 POST 处返回 400，回环夹具与真实供应商都要验到原图。
import fs from 'node:fs'
import { require as tsxRequire } from 'tsx/cjs/api'
import { expect, expectAbsent, proveProbe } from './_assert.mjs'
import { parseToolResult, seedMcpClientIdentityEnv, spawnMcpStdioClient } from './_mcpJourney.mjs'
import { SPEND_DIALOG, handedOverRuns, readProductionRuns, spendReceipt, watchSpendDialogs } from './_paidRun.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { openCanvas, readProject } from './agent-runtime-walk-support.mjs'
import {
  CARD_CANCEL, CARD_PARAMS, POINTER, SPEND_CARD, offerFacts, offerRows, pressPrimary, shotGestureReceipts,
} from './_spendCardWalk.mjs'

const { MCP_TOOL_RESOLVER } = tsxRequire('../../electron/capabilityCore/mcpToolCatalog.ts', import.meta.url)
const { modelHandleOf } = tsxRequire('../../electron/shared/agentCapabilities/modelHandle.ts', import.meta.url)
const { localAssetUrl } = tsxRequire('../../electron/assets/assetPaths.ts', import.meta.url)
const { resolveOwnedArtifactFile } = tsxRequire('../../electron/productionRun/artifactProjection.ts', import.meta.url)

export const IMAGE = { vendorKey: 'apimart', modelKey: 'z-image-turbo' }
export const MCP_EXTERNAL_SPEND_BUILD_MARKERS = ['generation.single-shot', 'nomi_request_generation_gate']
export const MCP_EXTERNAL_SPEND_PAID_OPTIONS = {
  recordAllowedBodies: true, judgesBodyInRehearsal: true, rehearsalShots: 1,
  buildMarkers: MCP_EXTERNAL_SPEND_BUILD_MARKERS,
}

const PROMPT = '一只白色纸船漂在清晨的湖面上，柔和的金色晨光，正方形构图。'
const PARAMETERS = { size: '1:1', resolution: '1K' }
const STAGE = '.generation-canvas-v2__stage'

function toolData(result) {
  const { isError, json, outcome, text } = parseToolResult(result)
  if (isError) throw new Error(text || 'MCP 工具调用失败')
  return { ...result.structuredContent, ...json, ...outcome }
}

function assertSingleCount(fields) {
  for (const [key, value] of Object.entries(fields)) {
    if (/^(n|count|numImages|imageCount|batchSize|batchCount|numOutputs|outputCount|sampleCount|numSamples|imagesPerPrompt)$/i.test(key.replaceAll('_', ''))) {
      expect(Number(value), key).toBe(1)
    }
  }
}

function assertSingleImageBudgetCap(candidate, operation, preview) {
  expect(operation.shots, '只允许这一镜，不能夹带其他镜头').toHaveLength(1)
  expect(preview.pricing.shots, '只为一镜报价').toHaveLength(1)
  expect(preview.operationId).toBe(operation.operationId)
  expect(preview.providerReady, '供应商可以提交').toBe(true)
  for (const shot of [candidate, operation.candidate, operation.shots[0].candidate, preview.contract]) {
    expect(shot).toMatchObject({
      moduleId: 'generation.single-shot', providerId: IMAGE.vendorKey, modelId: IMAGE.modelKey,
      mode: 'text_to_image', modeId: 't2i', prompt: PROMPT, references: [],
    })
    // 白名单也排除 n、count、num_images 等任何批量参数。
    expect(shot.parameters, '仅授权 1:1、1K 的单张图').toEqual(PARAMETERS)
    expect(shot.shots ?? []).toHaveLength(0)
    assertSingleCount(shot)
  }
}

function judgeSingleImageLedger(entries) {
  expect(entries.length, '整场只有一笔供应商创建请求').toBe(1)
  const [entry] = entries
  let body = entry.body
  if (entry.kind === 'allowed-request') {
    expect(entry.method).toBe('POST')
    expect(entry.host).toBe('api.apimart.ai')
    expect(new URL(entry.url).pathname).toBe('/v1/images/generations')
    body = JSON.parse(entry.body.text)
  } else {
    // fixture.images 记录已解析的 body 和 path，不记录 method。
    expect(entry.path).toBe('/v1/images/generations')
  }
  expect(body).toMatchObject({ model: IMAGE.modelKey, prompt: PROMPT, ...PARAMETERS })
  assertSingleCount(body)
}

// 两种外部客户端都只能把草稿交给 Nomi。未得到本次手势前，零创建，且不许另开弹窗或客户端确认。
export async function confirmExternalImage({ paid, mcp, win, projectId, leaseHandle, operationId, model, observeCreates }) {
  const gate = toolData(await mcp.callTool('nomi_operation_gate', {
    phase: 'request', leaseHandle, projectId, operationId,
  }, { timeoutMs: stationTimeout({ turns: 2 }) }))
  expect(gate).toMatchObject({ operationId, nextAction: 'await_user' })
  expect(mcp.elicitationCount(), '外部助手不得代用户确认').toBe(0)

  const card = win.locator(SPEND_CARD)
  const proof = await proveProbe(card, 'Nomi 侧栏出价可见', stationTimeout({ operations: 2 }))
  await expect(card).toHaveCount(1)
  await expectAbsent(win.locator(SPEND_DIALOG), { provenBy: proof, message: '没有第二个确认弹窗' })
  // 单镜没有行尾的排除/恢复动作，只有镜头按钮，没有挂动作的外壳。
  const shot = offerRows(card).locator(POINTER)
  await expect(shot).toHaveCount(1)
  await expect(shot).toBeVisible()
  await expect(shot).toHaveAttribute('data-node-pointer-id', /\S/)
  await expect(shot).toContainText('纸船')
  const modelLabel = paid.label(model.vendorKey, model.modelKey) || model.modelKey
  await expect(card.locator(CARD_PARAMS)).toContainText(modelLabel)
  await expect(card.locator(CARD_CANCEL)).toBeEnabled()
  const offer = await offerFacts(win, projectId, operationId)
  expect(offer).toMatchObject({ open: true, removed: [], handOvers: [], productionJobs: 0 })
  expect(offer.shotIds).toHaveLength(1)
  await paid.walk.snap('before-confirm')
  expect(observeCreates(), '直到用户点生成都没有提交').toBe(0)
  await pressPrimary(card, '用户在 Nomi 侧栏确认这张图')
  await expect.poll(observeCreates, { timeout: stationTimeout({ operations: 3 }) }).toBe(1)
  expect(mcp.elicitationCount(), '不追加客户端二次确认').toBe(0)
}

// 一份语义草稿只交出一镜。实际任务、手势收据和原图都在那份画布 Run 上。
export async function readConfirmedImage({ mcp, win, projectId, projectRoot, capabilityDir, leaseHandle, operationId }) {
  let observation
  await expect.poll(async () => {
    observation = toolData(await mcp.callTool('nomi_read', { target: 'operation', projectId, leaseHandle, operationId }))
    expect(observation.operationId).toBe(operationId)
    return observation.executionState
  }, { timeout: stationTimeout({ turns: 4 }) }).toBe('succeeded')

  const offer = await offerFacts(win, projectId, operationId)
  expect(offer.productionJobs).toBe(0)
  expect(offer.handOvers).toMatchObject([{ by: 'gesture', outcome: 'accepted' }])
  const runId = offer.handOvers[0].canvasRunId
  expect(runId).toMatch(/\S/)
  expect(observation.operation.presentations.at(-1).handOvers.map((item) => item.canvasRunId)).toEqual([runId])
  const gestures = await shotGestureReceipts(win, { projectId, projectRoot, capabilityDir, operationId })
  expect(gestures).toMatchObject([{ via: 'handover', canvasRunId: runId, receipts: [{ decidedBy: 'human:gesture' }] }])
  // nomiOutcome 只有状态摘要，完整的产物清单在同一次读取的 nomiRunData。
  const { nomiRunData } = toolData(await mcp.callTool('nomi_read', { target: 'run', projectId, leaseHandle, runId }))
  expect(nomiRunData).toMatchObject({ runId })
  const { artifacts } = nomiRunData
  expect(artifacts).toHaveLength(1)
  expect(artifacts[0].artifactId).toMatch(/\S/)
  const runs = readProductionRuns(projectRoot)
  expect(runs.map((item) => item.runId).sort()).toEqual([operationId, runId].sort())
  const [run] = handedOverRuns(runs, operationId)
  expect(run.runId).toBe(runId)
  expect(run.status).toBe('completed')
  expect(run.jobs, '交出去的这镜只建一个作业').toHaveLength(1)
  return { run, artifactId: artifacts[0].artifactId }
}

async function verifyLanding(context) {
  const { mcp, win, projectId, projectRoot, leaseHandle } = context
  const { run, artifactId } = await readConfirmedImage(context)

  let landed
  await expect.poll(async () => {
    const { payload } = await readProject(win, projectId)
    landed = payload.generationCanvas.nodes.filter((node) =>
      typeof node.result?.url === 'string' && node.result.url.trim().length > 0)
    return landed.map((node) => ({ vendorKey: node.meta?.modelVendor, modelKey: node.meta?.modelKey }))
  }, { timeout: stationTimeout({ operations: 4 }) }).toEqual([IMAGE])

  const [node] = landed
  const canvas = toolData(await mcp.callTool('nomi_read', { target: 'canvas', projectId, leaseHandle }))
  expect(canvas.nodes.map((item) => item.id), 'MCP 读到同一个落图节点').toContain(node.id)
  const images = run.artifacts.filter((item) => item.kind === 'image' && item.status !== 'rejected')
  expect(images, '本次 Run 只落地一张图').toHaveLength(1)
  expect(images[0].artifactId).toBe(artifactId)
  const file = images[0].projectRelativePath
  expect(node.result.url).toBe(localAssetUrl(projectId, file))
  expect(fs.statSync(resolveOwnedArtifactFile(projectRoot, file)).size, '原图文件非空').toBeGreaterThan(0)
  const media = spendReceipt(projectRoot).media
  // 单镜在封存前绑定画布节点时，production-run job 未继承 nodeId，spendReceipt 无法把 canvas 与 job 两条并成一条，
  // 真实到过供应商的任务数以带 taskId 的项及 Run/节点各自恰好 1 条为准（参见 _paidFacts.mjs）。
  expect(media.filter((entry) => entry.taskId), '供应商只记一次媒体任务').toHaveLength(1)
  expect(node.runs ?? [], '画布节点只记录一次生成').toHaveLength(1)
  expect(node.runs[0].status, '画布节点生成成功').toBe('success')
  const img = win.locator(`[data-node-id="${node.id}"] img`).first()
  await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth > 0), {
    message: '画布节点原图已解码显示', timeout: stationTimeout({ operations: 2 }),
  }).toBe(true)
}

export async function runMcpExternalSpendJourney({ paid, expectImageLanding, observeCreates, readCreateEntries }) {
  const { walk } = paid
  expect(expectImageLanding, '仅 openPaidWalk 演练停在创建请求').toBe(!paid.rehearsal)
  const { win, settingsDir, userDataDir, projectsDir, capabilityDir } = await walk.start({ first: true })
  await paid.lockToAuthorizedModels(win)
  const { projectId, projectRoot } = await walk.newProject()
  await openCanvas(win)
  const canvasProbe = await proveProbe(win.locator(STAGE), '当前项目画布已挂载', stationTimeout({ operations: 2 }))
  const dialogs = await watchSpendDialogs(win, { selector: STAGE, attribute: 'class' })

  const mcp = spawnMcpStdioClient({
    settingsDir, userDataDir, projectsDir, capabilityDir,
    clientInfo: { name: 'External MCP Assistant', version: '1.0' },
    capabilities: { elicitation: {} }, elicitationAction: 'decline',
    env: {
      // 复用 GUI 的 capabilityDir/token，为 codex 派生 HMAC-SHA256 客户端证明。
      ...seedMcpClientIdentityEnv(capabilityDir, 'codex'),
      ...(paid.rehearsal ? { NOMI_TEST_NETWORK_GUARD: '1', NOMI_WALK_ALLOW_ORIGINS: '' } : {}),
    },
  })
  try {
    expect((await mcp.initialize()).result, 'MCP stdio 握手').toBeTruthy()
    mcp.notify('notifications/initialized')
    const catalog = await mcp.rpc('tools/list', {})
    const names = catalog.result.tools.map((tool) => tool.name)
    expect(names).toEqual(MCP_TOOL_RESOLVER.list().map((tool) => tool.name))

    const opened = toolData(await mcp.callTool('nomi_session_open', { bootstrap: { mode: 'current_project' } }))
    const { leaseHandle } = opened
    expect(leaseHandle).toMatch(/\S/)
    expect(opened.projectId).toBe(projectId)
    const { models } = toolData(await mcp.callTool('nomi_read', { target: 'models' }))
    // 薄名单给完整模型名和连接管理键。先定位唯一一行，避免其他模型挤掉失败诊断。
    const handle = modelHandleOf({ vendor: IMAGE.vendorKey, modelId: IMAGE.modelKey })
    const listed = models.filter((row) => row.model === handle)
    expect(listed, handle).toHaveLength(1)
    expect(listed[0]).toMatchObject({
      management: IMAGE, kind: 'image', modeIds: expect.arrayContaining(['t2i']), usable: true,
    })
    const context = toolData(await mcp.callTool('nomi_read', { target: 'generation_context', projectId, leaseHandle }))
    expect(context.providerProfiles).toContainEqual(expect.objectContaining({
      providerId: IMAGE.vendorKey, modelIds: expect.arrayContaining([IMAGE.modelKey]),
    }))

    const candidate = {
      candidateId: 'external-mcp-single-image', revision: 1, moduleId: 'generation.single-shot',
      providerId: IMAGE.vendorKey, modelId: IMAGE.modelKey, mode: 'text_to_image', modeId: 't2i',
      prompt: PROMPT, parameters: { ...PARAMETERS }, references: [],
    }
    expect(observeCreates(), '规划前零创建').toBe(0)
    const { operation } = toolData(await mcp.callTool('nomi_operation_plan', { leaseHandle, projectId, candidate }))
    const { operationId } = operation
    expect(operationId).toMatch(/\S/)
    const preview = toolData(await mcp.callTool('nomi_operation_preview', { leaseHandle, projectId, operationId }))
    expect(observeCreates(), '规划和预览均不提交').toBe(0)
    assertSingleImageBudgetCap(candidate, operation, preview)

    const gateContext = { mcp, win, projectId, projectRoot, capabilityDir, leaseHandle, operationId }
    await confirmExternalImage({ ...gateContext, paid, model: IMAGE, observeCreates })
    await expectAbsent(win.locator(SPEND_DIALOG), {
      provenBy: canvasProbe, message: '侧栏确认后没有额外弹窗',
    }, stationTimeout({ operations: 1 }))
    if (expectImageLanding) {
      await verifyLanding(gateContext)
      await walk.snap('external-mcp-spend-landed')
    }
    const dialogLog = await dialogs.read()
    expect(dialogLog.liveness.length, 'GUI 确认框观察者存活').toBeGreaterThan(0)
    expect(dialogLog.dialogs, '整个流程没有闪现旧弹窗').toBe(0)
    expect(observeCreates(), '只提交一次').toBe(1)
    judgeSingleImageLedger(readCreateEntries())
  } finally {
    await mcp.terminate()
  }
}
