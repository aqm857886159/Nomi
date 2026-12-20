#!/usr/bin/env node
// pnpm build && node tests/ux/metaso-free-rehearsal.rehearsal.walk.mjs
// 单个节点直接生成不会弹确认卡。用两条视频打开整组确认，去掉第二条，只准第一条到达本机替身。
import fs from 'node:fs'
import path from 'node:path'

import { clickOrFail, expect } from './_assert.mjs'
import { findCanvasBlankPoint } from './_canvasHit.mjs'
import { groupSelectedNodesAndGenerate } from './_groupGenerate.mjs'
import { ENV_KEY_VAR, METASO_ENV_KEY_VAR, assertNoSecretOnDisk } from './_paidEnvKey.mjs'
import { readNetLog } from './_paidNetwork.mjs'
import { REHEARSAL_FAKE_KEY, SPEND_DIALOG, openPaidWalk } from './_paidRun.mjs'
import { addCanvasNode, canvasFitView, collapseAgentPanel, prepareSelectedNodeGeneration, selectOrAddCanvasNode } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { openCanvas, readProject } from './agent-runtime-walk-support.mjs'

const model = { vendorKey: 'metaso', modelKey: 'MiniMax-H3' }
const prompt = 'Morning mist drifts over a tea garden.'
const excluded = 'Sunset over the ocean.'
const endpoint = 'https://metaso.cn/api/minimax/v2/video_generation'
const paid = await openPaidWalk('metaso-free-rehearsal.rehearsal.walk.mjs', 'metaso-free-rehearsal', [model], {
  env: { NOMI_PAID_REHEARSAL: 'no-key', NOMI_SPEND_OK: process.env.NOMI_SPEND_OK },
  recordAllowedBodies: true,
  judgesBodyInRehearsal: true,
  buildMarkers: ['minimax-h3-metaso', 'metaso-minimax-h3-content'],
})
const { walk } = paid
const submissions = () => paid.readAllowedRequests().filter(entry => entry.method === 'POST')
let failure
try {
  expect(paid.rehearsal).toBe('no-key')
  expect(walk.report.networkAllowlist).toEqual([])
  const { win, app } = await walk.start({ first: true })
  const isolated = await app.evaluate((_electron, names) => names.every(name => !process.env[name]), [ENV_KEY_VAR, METASO_ENV_KEY_VAR, 'NOMI_WALK_ALLOW_ORIGINS'])
  expect(isolated, '应用进程没有真实凭据和公网放行项').toBe(true)
  await paid.lockToAuthorizedModels(win)
  expect(walk.report.envKeyConnect).toEqual({
    vendorKey: model.vendorKey, keySaved: true, viaVisibleOnboarding: true, usableModels: [model.modelKey],
  })
  const enabled = await win.evaluate(async () => (await window.nomiDesktop.modelCatalog.listModels({}))
    .filter(row => row.enabled && row.kind !== 'text').map(row => ({ vendorKey: row.vendorKey, modelKey: row.modelKey })))
  expect(enabled, '只有授权的生成模型处于启用状态').toEqual([model])
  expect(await win.evaluate(key => document.documentElement.outerHTML.includes(key), REHEARSAL_FAKE_KEY)).toBe(false)
  const { projectId } = await walk.newProject()
  await openCanvas(win)
  await collapseAgentPanel(win)
  await selectOrAddCanvasNode(win, 'video')
  const composer = await prepareSelectedNodeGeneration(win, { prompt })
  await expect(composer.locator('[data-composer-action="generate"] [data-send-cost="credits"]'), '报价后仍可生成').toBeVisible()
  await win.keyboard.press('Escape')
  await addCanvasNode(win, 'video')
  await prepareSelectedNodeGeneration(win, { prompt: excluded })
  await expect.poll(async () => {
    const { payload } = await readProject(win, projectId)
    return payload.generationCanvas.nodes.filter(node => node.kind === 'video')
      .map(node => ({ prompt: node.prompt, vendorKey: node.meta?.modelVendor, modelKey: node.meta?.modelKey }))
  }, { timeout: stationTimeout(), message: '两条视频的提示词和授权模型已落盘' }).toEqual([{ ...model, prompt }, { ...model, prompt: excluded }])

  await win.keyboard.press('Escape')
  await canvasFitView(win)
  const blank = await findCanvasBlankPoint(win)
  if (!blank) throw new Error('没有找到可点击的画布空白处')
  await win.mouse.click(blank.x, blank.y)
  await win.keyboard.press('ControlOrMeta+a')
  await groupSelectedNodesAndGenerate(win)
  const dialog = win.locator(SPEND_DIALOG)
  const rows = dialog.locator('[data-v4-block="plan-rows"]')
  const checked = rows.getByRole('checkbox', { checked: true })
  await expect(checked).toHaveCount(2)
  await rows.getByRole('checkbox', { name: /^Sunset/ }).uncheck()
  await expect(checked).toHaveCount(1)
  await expect(checked).toHaveAccessibleName(/^Morning/)
  await walk.snap('confirm-one-video')
  expect(submissions(), '确认前没有提交').toHaveLength(0)
  await clickOrFail(dialog.locator('[data-spend-confirm-action="confirm"]'), '确认生成选中的视频')
  await expect.poll(() => submissions().length, { timeout: stationTimeout(), message: '本机替身收到创建请求' }).toBe(1)
  const [request] = submissions()
  expect(request).toMatchObject({ kind: 'allowed-request', via: 'rehearsal-vendor', host: 'metaso.cn', url: endpoint, method: 'POST', body: { truncated: false } })
  const body = JSON.parse(request.body.text)
  expect(body).toEqual({
    model: model.modelKey, content: [{ type: 'text', text: prompt }], duration: 4, ratio: '16:9', resolution: '480p',
    fast_mode: false, context_ir_enabled: false, generate_audio: true, generate_tail_frame: false, aigc_watermark: false,
  })
  walk.report.checkedRequest = body
  await walk.snap('local-create-stopped')
} catch (error) {
  failure = error
} finally {
  await paid.finish(failure)
}

expect(walk.report.isolatedCopyRemoved).toBe(true)
expect(fs.existsSync(walk.report.tempRoot)).toBe(false)
assertNoSecretOnDisk(walk.outputDir, [REHEARSAL_FAKE_KEY])
expect(walk.report.result).toBe('passed')
expect(walk.report.rehearsal).toMatchObject({ tier: 'no-key', passed: true, station: 'vendor-create', shots: { declared: 1, reached: 1 } })
const ledger = readNetLog(path.join(walk.outputDir, 'net-log.redacted.jsonl'))
expect(ledger).toContainEqual(expect.objectContaining({
  kind: 'rehearsal-answered', answer: 'free-probe', via: 'rehearsal-vendor',
  method: 'GET', url: 'https://metaso.cn/api/minimax/v2/credits/balance',
}))
expect(ledger.filter(row => row.kind === 'allowed-request' || row.kind === 'allowed-response')).toEqual([])
expect(ledger.filter(row => row.method === 'POST')).toMatchObject([{ via: 'rehearsal-vendor', kind: 'blocked', url: endpoint }])
expect(walk.report.paidCalls).toBe(0)
expect(walk.report.spend.readError).toBeUndefined()
expect(walk.report.spend.media).toMatchObject([{ vendor: model.vendorKey, model: model.modelKey, taskId: null, providerCost: null }])
expect(walk.report.spend.text.replies).toBe(0)
