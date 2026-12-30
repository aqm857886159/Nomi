#!/usr/bin/env node
// 真实付费核对 · 改一块（方向检查 docs/engineering/direction-checks/2026-12-27-edit-one-area.md）。
// **只写脚本与免费演练，由协调来跑真付费。**
//
//   pnpm run build
//   NOMI_PAID_REHEARSAL=no-key node tests/ux/edit-one-area.paid.mjs      # 免费演练（一分钱不花）
//   NOMI_SPEND_OK=1 node tests/ux/edit-one-area.paid.mjs                 # 真付费：每一样恰好 1 次改图
//
// 走真入口：选中成品图 → 改图 ▾ → 改一块 → 在图上拖一块 → 写一句 → 点发送。
// 要改哪几张由 NOMI_AREA_CASES 点名一份 JSON：[{ "name", "image": 图的绝对路径, "box": [左, 上, 右, 下]（0–1）, "said", "model" }]；
// 不给就跑一样：仓库自带真实镜头的一帧。单样上限 MAX_CASES。
// 判据：每样恰好 1 次创建请求；请求带着这个模型要的那张圈图和眼前这一版（都已上传），写的那句话原样在里面；真付费时原位多一版、主图换成新的。
// 记进 paid-summary.json 由人对着图判的：框里改没改对、框外动没动；发送键上写的约价和真扣的数。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import { clickOrFail, expectVisible } from './_assert.mjs'
import { openPaidWalk, spendReceipt } from './_paidRun.mjs'
import { openCanvas } from './agent-runtime-walk-support.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { canvasFitView, collapseAgentPanel } from './_shell.mjs'
import { requireRealMediaAssets } from './fixtures/realMedia.mjs'
import { uiText } from './full-walk/invariants.mjs'

const SCRIPT = 'edit-one-area.paid.mjs'
const APIMART_HOST = 'api.apimart.ai'
const DEFAULT_MODEL = 'gpt-image-2.6-flare'
const MAX_CASES = 4
/** 每个模型要的那张圈图放在哪个键里（官方文档）。 */
const PAINT_KEY = { 'gpt-image-2.6-flare': 'markup_url', 'gpt-image-2.6-sunburst': 'markup_url', 'gpt-image-2.5-flare': 'mask_url', 'gpt-image-2.5-sunburst': 'mask_url', 'gemini-nano-banana-3': 'mask_url' }
const LANDS_MS = stationTimeout({ turns: 4 })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const cases = (process.env.NOMI_AREA_CASES
  ? JSON.parse(fs.readFileSync(process.env.NOMI_AREA_CASES, 'utf8'))
  : [{ name: 'repo-frame', image: null, box: [0.35, 0.3, 0.65, 0.7], said: '这个人的外套换成红色' }]
).map((item) => ({ model: DEFAULT_MODEL, ...item }))
if (!cases.length || cases.length > MAX_CASES) throw new Error(`一次跑 1–${MAX_CASES} 样，收到 ${cases.length} 样（一分钱没花）`)
for (const item of cases) if (!PAINT_KEY[item.model]) throw new Error(`${item.name}：${item.model} 不在能改一块的名单里（一分钱没花）`)

const paid = await openPaidWalk(SCRIPT, 'edit-one-area', [...new Set(cases.map((item) => item.model))].map((modelKey) => ({ vendorKey: 'apimart', modelKey })), {
  hostedUploads: true,
  recordAllowedBodies: true,
  judgesBodyInRehearsal: true,
  rehearsalShots: cases.length,
  buildMarkers: ['data-region-composer', uiText('zh-CN', 'generationCommon.regionEdit.outsideMayShift')],
})
const { walk } = paid
const evidence = { script: SCRIPT, startedAt: new Date().toISOString(), cases: [] }
const creates = () => paid.readAllowedRequests().filter((entry) => entry.kind === 'allowed-request' && entry.host === APIMART_HOST && entry.method === 'POST' && /\/images\/generations$/.test(new URL(entry.url).pathname))
let failure
let projectRootSeen
try {
  const { win } = await walk.start({ first: true })
  await win.evaluate(() => window.localStorage.setItem('__nomiE2E', '1'))
  await win.reload({ waitUntil: 'domcontentloaded' })
  await paid.lockToAuthorizedModels(win)
  const { projectId, projectRoot } = await walk.newProject()
  projectRootSeen = projectRoot
  await openCanvas(win)
  await collapseAgentPanel(win)
  await win.waitForFunction(() => Boolean(window.__nomiCanvasStore), null, { timeout: stationTimeout({ operations: 2 }) })
  const assetDir = path.join(projectRoot, 'assets', 'imported')
  fs.mkdirSync(assetDir, { recursive: true })
  const keptDir = path.join(walk.report.outputDir, 'pictures')
  fs.mkdirSync(keptDir, { recursive: true })

  for (const [index, item] of cases.entries()) {
    const file = path.join(assetDir, `area-${index + 1}.png`)
    if (item.image) fs.copyFileSync(item.image, file)
    else execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', '2', '-i', requireRealMediaAssets(['video-ai-shot-640x360']).assets.get('video-ai-shot-640x360').file, '-frames:v', '1', '-vf', 'scale=1280:720:flags=lanczos', file], { stdio: 'pipe' })
    fs.copyFileSync(file, path.join(keptDir, `${item.name}-before.png`))
    const header = fs.readFileSync(file).subarray(0, 24)
    const size = { width: header.readUInt32BE(16), height: header.readUInt32BE(20) }
    // 画布上一次只留这一样：上一样的卡不挡这一样的框。
    const nodeId = await win.evaluate(({ url, size, model, said }) => {
      const state = window.__nomiCanvasStore.getState()
      for (const node of [...state.nodes]) state.updateNode(node.id, { position: { x: node.position.x - 2400, y: node.position.y } })
      const id = state.addNode({ kind: 'image', title: said, prompt: '', position: { x: 0, y: 0 }, meta: { modelKey: model, modelVendor: 'apimart', imageWidth: size.width, imageHeight: size.height } }).id
      const result = { id: `${id}-r`, type: 'image', url, createdAt: 1 }
      state.updateNode(id, { status: 'success', result, history: [result] })
      state.selectNode(id)
      return id
    }, { url: `nomi-local://asset/${projectId}/assets/imported/${path.basename(file)}`, size, model: item.model, said: item.name })
    await canvasFitView(win, '把这一样的卡露出来')
    const nodeNow = () => win.evaluate((id) => {
      const node = window.__nomiCanvasStore.getState().nodes.find((candidate) => candidate.id === id)
      return { status: node?.status ?? null, error: node?.error ?? null, main: node?.result?.url ?? null, versions: node?.history?.length ?? 0, runs: node?.runs ?? [] }
    }, nodeId)
    const card = win.locator(`.react-flow__node[data-id="${nodeId}"]`).first()
    await clickOrFail(win.locator('[data-toolbar-action-menu="refine"]:visible').first(), '改图 ▾')
    await clickOrFail(win.locator('[data-toolbar-action="region-edit"]:visible').first(), '改一块')
    const picture = card.locator('[data-crop-stage="true"]').first()
    await expectVisible(picture, '能在图上框了')
    const place = await picture.boundingBox()
    const at = (x, y) => [place.x + place.width * x, place.y + place.height * y]
    const [left, top, right, bottom] = item.box
    await win.mouse.move(...at(left, top))
    await win.mouse.down()
    for (let step = 1; step <= 6; step += 1) await win.mouse.move(...at(left + ((right - left) * step) / 6, top + ((bottom - top) * step) / 6))
    await win.mouse.up()
    await expectVisible(card.locator('[data-region-box]').first(), '图上有框')
    const composer = win.locator('[data-region-composer]:visible').first()
    await composer.locator('[data-region-text]').fill(item.said)
    const send = composer.getByRole('button', { name: uiText('zh-CN', 'generationCommon.regionEdit.send'), exact: true })
    await expectVisible(send, '发送键')
    const composerText = (await composer.innerText()).replace(/\s+/g, ' ').slice(0, 200)
    await walk.snap(`${item.name}-ready`)
    const sentBefore = creates().length
    if (sentBefore !== index) throw new Error(`${item.name}：还没点发送就有 ${sentBefore} 次创建请求（应 ${index} 次）`)
    await clickOrFail(send, `${item.name}：发送`)

    const deadline = Date.now() + LANDS_MS
    const source = `nomi-local://asset/${projectId}/assets/imported/${path.basename(file)}`
    let node = await nodeNow()
    while (Date.now() < deadline) {
      if (paid.rehearsal ? creates().length > sentBefore : node.main !== source || ['error', 'recoverable'].includes(node.status)) break
      await sleep(1000)
      node = await nodeNow()
    }
    const row = { name: item.name, model: item.model, box: item.box, said: item.said, size, composerText, ...judge(creates().slice(sentBefore), item) }
    evidence.cases.push(row)
    if (row.problems.length) throw new Error(`${item.name} 请求没过：${row.problems.join('；')}`)
    if (paid.rehearsal) continue
    row.taskIds = node.runs.map((run) => run?.taskId).filter(Boolean)
    await walk.snap(`${item.name}-landed`)
    if (node.main === source) throw new Error(`${item.name}：没改成，状态 ${node.status}，${String(node.error || node.runs.at(-1)?.error || '').slice(0, 300)}`)
    if (node.versions !== 2) throw new Error(`${item.name}：应有 2 版，实际 ${node.versions}`)
    const landed = path.join(projectRoot, ...decodeURIComponent(node.main.slice(`nomi-local://asset/${encodeURIComponent(projectId)}/`.length)).split('/'))
    row.after = path.join(keptDir, `${item.name}-after${path.extname(landed) || '.png'}`)
    fs.copyFileSync(landed, row.after)
  }
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await paid.finish(failure)
  const report = {
    ...evidence,
    finishedAt: new Date().toISOString(),
    providerCost: paid.rehearsal || !projectRootSeen ? null : spendReceipt(projectRootSeen).media.map(({ taskId, providerCost }) => ({ taskId, providerCost })),
    result: failure ? 'failed' : 'passed',
    error: failure ? String(failure.message ?? failure).slice(0, 600) : null,
  }
  fs.writeFileSync(path.join(walk.report.outputDir, 'paid-summary.json'), `${JSON.stringify(report, null, 2)}\n`)
  console.log(`[edit-one-area] ${report.result}：${path.join(walk.report.outputDir, 'paid-summary.json')}`)
}

function judge(entries, item) {
  const key = PAINT_KEY[item.model]
  let body = null
  try { body = JSON.parse(String(entries[0]?.body?.text ?? '')) } catch { /* 下面按「没读到」报 */ }
  const uploaded = (value) => /^https?:\/\//.test(String(value ?? ''))
  const problems = [
    entries.length === 1 ? null : `创建请求 ${entries.length} 次（应恰好 1 次）`,
    body ? null : '没读到请求体',
    body && body.model !== item.model ? `model 是 ${body.model}` : null,
    body && !uploaded(body[key]) ? `${key} 不是上传后的地址` : null,
    body && !(body.image_urls?.length === 1 && uploaded(body.image_urls[0])) ? 'image_urls 不是恰好 1 张上传后的地址' : null,
    body && !String(body.prompt ?? '').includes(item.said) ? '请求里没有写的那句话' : null,
    body && (body.n ?? 1) !== 1 ? `一次要了 ${body.n} 张` : null,
  ].filter(Boolean)
  return { problems, sent: body ? { model: body.model, keys: Object.keys(body).sort(), size: body.size ?? null, resolution: body.resolution ?? null, quality: body.quality ?? null, prompt: body.prompt } : null }
}
