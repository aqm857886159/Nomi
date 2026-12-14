#!/usr/bin/env node
// J4b「用得上」量具（零花费，假供应商）：Agent 起草「1 个锚（文生图）+ 1 镜引用该锚的视频」→ generate → 批准报价卡，
// 假供应商先收到锚图请求、再收到视频创建请求；判分 judgeAnchorOutbound（_agentStoryboardDraftSteps.mjs，与 J1-J4a 同一份步骤本体）：
// 视频的出站请求里必须带锚的产物地址。判结果不判形状（边、referenceBindings 都行）。
// 今天（实现 PR 合入前）应红：视频请求没有任何参考。同样叫 *.gauge.mjs，实现 PR 转绿后改名进夜间批。
// 变体 NOMI_GAUGE_MODE：i2v（默认，图生视频 + 锚）/ t2v（文生视频 + 锚；锚的产物同样必须出现在请求里）。
import fs from 'node:fs'
import path from 'node:path'
import { clickOrFail, expect } from './_assert.mjs'
import { judgeAnchorOutbound } from './_agentStoryboardDraftSteps.mjs'
import { ENV_KEY_VAR } from './_paidEnvKey.mjs'
import { REHEARSAL_FAKE_KEY, openPaidWalk } from './_paidRun.mjs'
import { BRAIN, VIDEO } from './_agentVideoPaid.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { flattenRequestText } from './agent-runtime-fixture.mjs'
import { APPROVAL_CARD, CANVAS_PANEL, INTERVENTION_CONFIRM, chooseAssistantModel, createRuntimeWalk, hasToolResult, openCanvas, sendCanvas, readProject } from './agent-runtime-walk-support.mjs'

process.env.NOMI_WALK_UNPRICED_MODEL = '1'
const IMAGE = { vendorKey: 'apimart', modelKey: 'gpt-image-2' }
const ASK = '锚图加一镜视频：先出老渔夫设定图，再用它做一镜 4 秒视频。直接生成。'
const lastUserText = (body) => flattenRequestText({ messages: (body.messages ?? []).filter((m) => m.role === 'user').slice(-1) })
const opId = (body, id) => /"operationId":"([^"]+)"/.exec(String((body.messages ?? []).find((m) => m.role === 'tool' && m.tool_call_id === id)?.content ?? ''))?.[1]
const MODE = process.env.NOMI_GAUGE_MODE === 't2v' ? 't2v' : 'i2v'
const paid = await openPaidWalk('agent-video-landing-paid.rehearsal.walk.mjs', 'agent-anchor-outbound-gauge', [BRAIN, VIDEO, IMAGE], {
  env: { ...process.env, CI: '', NOMI_SPEND_OK: '1', [ENV_KEY_VAR]: REHEARSAL_FAKE_KEY },
  createWalk: (name, options) => createRuntimeWalk(name, { ...options, generationProvider: 'apimart', seedApimartKey: false, trustFixtureOrigin: true, env: { ...options.env, NOMI_WALK_ALLOW_ORIGINS: '' } }),
})
const { walk } = paid
let failure
const out = {}
try {
  walk.fixture.respond({
    label: 'gauge brain · anchor image + video referencing anchor, then generate',
    match: (body) => lastUserText(body).includes('老渔夫设定图'),
    reply: (body) => {
      if (!hasToolResult(body, 'pa-draft')) return { type: 'tool', id: 'pa-draft', name: 'draft_shots', args: { newPlan: true, shots: [
        { role: 'anchor', title: '老渔夫', prompt: '老渔夫的设定图', taskKind: 'text_to_image', model: `${IMAGE.modelKey}@${IMAGE.vendorKey}`, storyboard: { kind: 'character' } },
        { title: '镜头 1', prompt: '雾里的老渔夫，缓推', taskKind: MODE === 'i2v' ? 'image_to_video' : 'text_to_video', ...(MODE === 'i2v' ? { modeId: 'i2v' } : {}),
          model: `${VIDEO.modelKey}@${VIDEO.vendorKey}`, variantId: 'fast', parameters: { duration: 4, resolution: '480p', size: '16:9', generate_audio: false }, storyboard: { anchorIds: ['anchor-1'] } },
      ] } }
      if (!hasToolResult(body, 'pa-gen')) return { type: 'tool', id: 'pa-gen', name: 'generate', args: { operationId: opId(body, 'pa-draft') } }
      return { type: 'text', text: '已经开始生成。' }
    },
  })
  const { win } = await walk.start({ first: true })
  await win.evaluate(() => window.localStorage.setItem('__nomiE2E', '1'))
  await win.reload({ waitUntil: 'domcontentloaded' })
  await paid.lockToAuthorizedModels(win)
  const { projectId, projectRoot } = await walk.newProject()
  await openCanvas(win)
  await chooseAssistantModel(win, paid.label(BRAIN.vendorKey, BRAIN.modelKey), CANVAS_PANEL)
  await sendCanvas(win, ASK)
  const card = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}[data-kind="spend"]`)
  await card.waitFor({ state: 'visible', timeout: stationTimeout({ turns: 1 }) })
  out.cardText = ((await card.innerText().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 400)
  const snap = () => win.evaluate(() => { const s = window.__nomiCanvasStore.getState(); return { nodes: s.nodes.map((n) => ({ id: n.id, kind: n.kind, title: n.title, status: n.status, modeId: n.meta?.archetype?.modeId, hasResult: Boolean(n.result?.url) })), edges: s.edges.map((e) => ({ s: e.source, t: e.target, mode: e.mode })) } })
  out.canvasBeforeApprove = await snap()
  await clickOrFail(card.locator(INTERVENTION_CONFIRM), '付费卡主按钮', { noWaitAfter: true })
  const t0 = Date.now()
  while (Date.now() - t0 < stationTimeout({ operations: 4 }) && walk.fixture.videos.length < 1) await new Promise((r) => setTimeout(r, 1000))
  walk.fixture.releaseVideos()
  await new Promise((r) => setTimeout(r, 4000))
  out.canvasAfter = await snap()
  out.fixtureImages = walk.fixture.images.map((x) => x.body)
  out.fixtureVideos = walk.fixture.videos.map((x) => x.body)
  out.fixtureUploads = walk.fixture.uploads.map((x) => ({ names: x.uploadFileNames, url: x.uploadUrl }))
  const body = walk.fixture.videos[0]?.body ?? null
  const fixtureUrl = /\/fixture\/(image\.jpg|upload-\d+\.jpg)$/
  const produced = [...walk.fixture.uploads.map((x) => x.uploadUrl).filter(Boolean), ...JSON.stringify(body ?? {}).match(/https?:[^"]+/g)?.filter((u) => fixtureUrl.test(u)) ?? []]
  out.verdict = judgeAnchorOutbound({ body, producedUrls: produced })
  fs.writeFileSync(path.join(walk.report.outputDir, 'anchor-outbound-gauge.json'), JSON.stringify(out, null, 2))
  console.log(`[gauge] ${JSON.stringify(out)}`)
  expect(out.verdict, 'J4b：视频出站请求带着锚的产物地址').toMatchObject({ anchorProductSent: true })
} catch (error) { failure = error; out.error = String(error?.stack ?? error).slice(0, 800); console.log(`[gauge] ${JSON.stringify(out)}`); process.exitCode = 1 }
finally { walk.report.journey = out; await paid.finish(failure) }
