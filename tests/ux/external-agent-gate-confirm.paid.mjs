#!/usr/bin/env node
// 真实付费核对 · 外部助手（MCP stdio）过门 → Nomi 真窗确认 → 一次出图（#1560 + #1574 + #1584）。**只写脚本与免费演练，由协调来跑真付费。**
//
//   pnpm build
//   NOMI_PAID_REHEARSAL=no-key node tests/ux/external-agent-gate-confirm.paid.mjs   # 免费演练（一分钱不花）
//   NOMI_SPEND_OK=1 node tests/ux/external-agent-gate-confirm.paid.mjs [--packaged <Nomi 可执行文件的绝对路径>]
//
// 只花**一张**图：外部 MCP 客户端通过真实 stdio 协议向当前 Nomi 窗口提交 `generation.single-shot`（apimart/gpt-image-2，1:1），
// 经 `nomi_operation_plan` → `nomi_operation_preview`（0 笔供应商请求）→ `nomi_operation_gate(request)` 在 Nomi 侧栏展示出价 → 用户点一次确认 → 恰好 1 次出图。
// 判据：
//   - plan / preview 阶段发往 api.apimart.ai 的创建请求 = 0；
//   - `nomi_operation_gate` 返回 await_user，侧栏出价可取消且写明模型与提示词；
//   - 点确认后，发往 api.apimart.ai 的 POST /v1/images/generations 恰好 1 次，请求体带 `model: "gpt-image-2"` 与对应提示词；
//   - 真付费时：从原 MCP 草稿查到唯一画布任务和持久 Artifact，无重复提交。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from './_assert.mjs'
import { openPaidWalk } from './_paidRun.mjs'
import { parseToolResult, seedMcpClientIdentityEnv, spawnMcpStdioClient } from './_mcpJourney.mjs'
import { confirmExternalImage, readConfirmedImage } from './_mcpExternalSpendSteps.mjs'
import { openCanvas } from './agent-runtime-walk-support.mjs'

const SCRIPT = 'external-agent-gate-confirm.paid.mjs'
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const EVIDENCE_DIR = path.join(REPO_ROOT, process.env.NOMI_SAMPLES_EVIDENCE || 'docs/evidence/2026-11-22-paid-five-entries/external-agent-gate-confirm')
const APIMART_HOST = 'api.apimart.ai'
const MODEL = { vendorKey: 'apimart', modelKey: 'gpt-image-2' }
const PROMPT = '一只纸船漂在清晨平静的湖面上，柔和暖光，胶片质感'

const paid = await openPaidWalk(SCRIPT, 'external-agent-gate-confirm', [MODEL], {
  recordAllowedBodies: true,
  judgesBodyInRehearsal: true,
  rehearsalShots: 1,
  buildMarkers: ['generation.single-shot'],
})
const { walk } = paid
const evidence = { script: SCRIPT, startedAt: new Date().toISOString(), model: `${MODEL.vendorKey}/${MODEL.modelKey}` }
let mcp
let failure
try {
  const started = await walk.start({ first: true })
  const { win } = started
  await win.evaluate(() => window.localStorage.setItem('__nomiE2E', '1'))
  await win.reload({ waitUntil: 'domcontentloaded' })
  await paid.lockToAuthorizedModels(win)
  const { projectId, projectRoot } = await walk.newProject()
  await openCanvas(win)
  evidence.projectId = projectId

  mcp = spawnMcpStdioClient({
    settingsDir: started.settingsDir,
    userDataDir: started.userDataDir,
    projectsDir: started.projectsDir,
    capabilityDir: started.capabilityDir,
    clientInfo: { name: 'Paid external agent gate confirm', version: '1.0' },
    capabilities: {}, elicitationAction: 'decline',
    env: {
      ...seedMcpClientIdentityEnv(started.capabilityDir, 'codex'),
      ...(paid.rehearsal ? { NOMI_TEST_NETWORK_GUARD: '1', NOMI_WALK_ALLOW_ORIGINS: '' } : {}),
    },
  })
  const initResult = await mcp.initialize()
  expect(Boolean(initResult?.result), 'MCP stdio 与当前 Nomi 窗口握手成功').toBe(true)
  mcp.notify('notifications/initialized')

  const opened = parseToolResult(await mcp.callTool('nomi_session_open', {
    bootstrap: { mode: 'current_project' },
  }))
  expect(opened.outcome?.projectId ?? opened.json?.projectId).toBe(projectId)
  const leaseHandle = opened.json?.leaseHandle || opened.outcome?.leaseHandle
  if (typeof leaseHandle !== 'string' || leaseHandle.length <= 20) {
    throw new Error(`session/open 未返回当前项目句柄：${JSON.stringify(opened).slice(0, 500)}`)
  }

  const ledgerBefore = paid.readAllowedRequests().length
  const candidate = {
    candidateId: 'paid-external-gate-candidate',
    revision: 1,
    moduleId: 'generation.single-shot',
    providerId: MODEL.vendorKey,
    modelId: MODEL.modelKey,
    mode: 'text_to_image',
    prompt: PROMPT,
    parameters: { aspectRatio: '1:1' },
    references: [],
  }
  const created = parseToolResult(await mcp.callTool('nomi_operation_plan', { leaseHandle, projectId, candidate }))
  if (created.isError) throw new Error(`nomi_operation_plan 失败：${JSON.stringify(created.json ?? created.text)}`)
  const operationId = created.json?.operation?.operationId || created.outcome?.operation?.operationId
  expect(typeof operationId === 'string' && operationId.length > 0, '创建语义单镜草稿成功').toBe(true)

  const preview = parseToolResult(await mcp.callTool('nomi_operation_preview', { leaseHandle, projectId, operationId }))
  if (preview.isError) throw new Error(`nomi_operation_preview 失败：${JSON.stringify(preview.json ?? preview.text)}`)
  // contract 在结构化结果 nomiOutcome 里（electron/capabilityCore/mcpOperationResult.ts）；文本块 12-13 起是给人看的散文，不解析。
  const contract = preview.outcome?.contract ?? {}
  if (contract.providerId !== MODEL.vendorKey || contract.modelId !== MODEL.modelKey) {
    throw new Error(`预览目录对不上：实际 ${contract.providerId}/${contract.modelId}，应是 ${MODEL.vendorKey}/${MODEL.modelKey}`)
  }
  expect(contract.prompt).toBe(PROMPT)
  expect(preview.outcome.pricing.shots).toHaveLength(1)
  const preConfirmCreates = findImageCreates(paid.readAllowedRequests().slice(ledgerBefore)).length
  if (preConfirmCreates !== 0) throw new Error(`确认前就发出了 ${preConfirmCreates} 次创建请求`)
  evidence.operationId = operationId

  const context = { mcp, win, projectId, projectRoot, capabilityDir: started.capabilityDir, operationId, leaseHandle }
  const observeCreates = () => findImageCreates(paid.readAllowedRequests().slice(ledgerBefore)).length
  await confirmExternalImage({ ...context, paid, model: MODEL, observeCreates })
  if (!paid.rehearsal) {
    const { run, artifactId } = await readConfirmedImage(context)
    evidence.reconciled = { artifactId, runId: run.runId }
    await walk.snap('after-confirm')
  }
  evidence.request = judgeLedger(paid.readAllowedRequests().slice(ledgerBefore))
  if (evidence.request.problems.length) throw new Error(`请求体判据没过：${evidence.request.problems.join('；')}`)
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await mcp?.terminate().catch(() => {})
  if (failure) console.error(`[${SCRIPT}] 失败：`, failure.stack ?? failure)
  await paid.finish(failure)
  const report = {
    ...evidence,
    finishedAt: new Date().toISOString(),
    paidCalls: walk.report.paidCalls ?? null,
    spend: (walk.report.spend?.media ?? []).map(({ taskId, status, model, vendor }) => ({ taskId, status, model, vendor })),
    result: failure ? 'failed' : 'passed',
    error: failure ? String(failure.message ?? failure).slice(0, 600) : null,
  }
  fs.writeFileSync(path.join(walk.report.outputDir, 'paid-summary.json'), `${JSON.stringify(report, null, 2)}\n`)
  if (!paid.rehearsal) {
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  }
}

function findImageCreates(entries) {
  return entries.filter((entry) => entry.kind === 'allowed-request' && entry.host === APIMART_HOST && entry.method === 'POST' && /\/images\/generations$/.test(new URL(entry.url).pathname))
}

function judgeLedger(entries) {
  const creates = findImageCreates(entries)
  let body
  try { body = JSON.parse(String(creates[0]?.body?.text ?? '')) } catch { body = null }
  const problems = []
  if (creates.length !== 1) problems.push(`发往 ${APIMART_HOST} 的图片创建请求有 ${creates.length} 次（应恰好 1 次）`)
  if (!body) problems.push('没读到图片创建请求的请求体')
  else {
    if (body.model !== MODEL.modelKey) problems.push(`model 是 ${JSON.stringify(body.model)}，应是 ${MODEL.modelKey}`)
    if (!String(body.prompt ?? '').includes('纸船')) problems.push(`prompt 丢了原文：${JSON.stringify(body.prompt)}`)
  }
  return { problems, createRequests: creates.length, keys: body ? Object.keys(body).sort() : null, model: body?.model ?? null }
}
