// 「返回尾帧」走查（nomi-collab#465）。假 APIMart 按官方返回样子回话（data.result.videos[].last_frame_url，见 _mcpL2Fixture.mjs），
// 走创作者的路：高级设置打开「返回尾帧」→ 生成 → 视频旁边多一张图 → 拖给下一镜当首帧 → 发出去的请求里真有它
// → 供应商没给尾帧那一次：视频照样成、卡上写一句、不多图 → 关掉重开：图还在、没多一张。
// node tests/ux/return-last-frame.walk.mjs [--out /仓库外目录] [--locale en] [--theme dark]
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { parseDriverArgs } from './uiDriverOptions.mjs'
import { walkEvidenceArgs, walkEvidenceDir } from './_walkEvidence.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { findCanvasBlankPoint, readCanvasViewport } from './_canvasHit.mjs'

const out = walkEvidenceDir()
const options = parseDriverArgs(['--vendor', 'fake-apimart', '--vendor-pending', '2', ...process.argv.slice(2), ...walkEvidenceArgs(out)])
const client = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui.mjs')
const env = { ...process.env, NOMI_TEST_NETWORK_GUARD: '1', NOMI_UI_DIR: path.join(makeTempDir('nomi-last-frame-walk-'), 'ipc') }
const locale = options.locale === 'en' ? 'en' : 'zh-CN'
const L = {
  generate: uiText(locale, 'generationCommon.composer.generateAsset'),
  model: uiText(locale, 'generationCommon.parameters.model'),
  missing: uiText(locale, 'generationCommon.node.lastFrameMissing'),
}
fs.mkdirSync(out, { recursive: true })

function ui(...args) {
  const result = spawnSync(process.execPath, [client, ...args], { env, encoding: 'utf8', timeout: 300_000 })
  const text = `${result.stdout || ''}${result.stderr || ''}`.trim()
  fs.appendFileSync(path.join(out, 'client.log'), `${args.join(' ')}\n${text}\n`)
  assert.equal(result.status, 0, `${args.join(' ')}: ${text}`)
  const start = text.indexOf('{')
  return start < 0 ? text : JSON.parse(text.slice(start))
}
const read = (expression) => ui('read', expression).value
const probePage = { evaluate: (fn, arg) => read(`(${fn})(${JSON.stringify(arg)})`) }
const shot = (name) => ui('shot', name)
const visible = (selector) => `!![...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility === 'visible' && !e.disabled)`
async function until(expression, label, operations = 2) {
  await expect.poll(() => {
    if (read(visible('[data-spend-confirm-action="confirm"]'))) ui('click', 'css:[data-spend-confirm-action="confirm"]')
    return read(expression)
  }, { message: label, timeout: stationTimeout({ operations }) }).toBe(true)
  console.log(`✓ ${label}`)
}
function vendorHits() {
  ui('doctor')
  return JSON.parse(fs.readFileSync(path.join(out, 'vendor-requests.json'), 'utf8'))
}
const videoPosts = () => vendorHits().filter((hit) => hit.method === 'POST' && /\/v1\/videos\/generations$/.test(hit.url || '')).map((hit) => JSON.parse(hit.body))
const projectExpr = 'decodeURIComponent(location.href.match(/projectId=([^&#]+)/)?.[1] || "")'
function nodes() {
  const projectId = read(projectExpr)
  return read(`window.nomiDesktop.projects.readAsync(${JSON.stringify(projectId)})`).payload.generationCanvas.nodes
}
const nodeSel = (id) => `.generation-canvas-v2-node[data-node-id=${JSON.stringify(id)}]`
const rectOf = (selector) => read(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null })()`)
const clickCenter = (selector) => { const r = rectOf(selector); assert.ok(r, `${selector} is on screen`); ui('click', `xy:${r.x},${r.y}`) }
const missingStatus = (id) => `${nodeSel(id)} [data-node-label-row] [data-node-last-frame-status="missing"]`

async function zoomTo(percent) {
  ui('click', 'css:[data-canvas-view-trigger]')
  ui('fill', 'css:[data-canvas-view-options] input[type="range"]', String(percent))
  ui('click', 'css:[data-canvas-view-trigger]')
  await expect.poll(async () => (await readCanvasViewport(probePage))?.zoom, { timeout: stationTimeout() }).toBeCloseTo(percent / 100, 4)
}

/** 当前选中的视频节点：换到 Seedance 2.5、打开「返回尾帧」、写提示词、发送。 */
async function generateWithLastFrame(prompt, { shootComposer } = {}) {
  ui('click', `css:[data-composer-host] [aria-label=${JSON.stringify(L.model)}]`)
  ui('click', 'role:option=Seedance 2.5')
  await until(visible('[data-advanced-settings-toggle]'), 'Seedance 2.5 shows advanced settings')
  ui('click', 'css:[data-advanced-settings-toggle]')
  await until(visible('[data-advanced-setting="return_last_frame"]'), 'advanced settings has the last-frame switch')
  ui('click', 'css:[data-advanced-setting="return_last_frame"] .mantine-Switch-track')
  await until('document.querySelector(\'[data-advanced-setting="return_last_frame"] input\')?.checked === true', 'switch is on')
  ui('fill', 'css:[data-prompt-box] .ProseMirror', prompt)
  if (shootComposer) shot(shootComposer)
  ui('click', `aria:${L.generate}`)
}

try {
  console.log(ui('up', '--vendor', 'fake-apimart', '--vendor-pending', String(options.vendorPending), ...walkEvidenceArgs(out), '--locale', options.locale, '--theme', options.theme, '--size', options.sizeName))
  assert.equal(ui('doctor').doctor.ok, true)

  // ① 打开开关、生成一段视频 → 视频旁边多一张图。
  ui('goto', 'canvas-node', 'video')
  await generateWithLastFrame('清晨的码头，镜头缓缓推向一只白色帆船', { shootComposer: 'LF01-switch-on' })
  await until('!![...document.querySelectorAll(\'.generation-canvas-v2-node[data-kind="image"] img\')].find(e => e.complete && e.naturalWidth > 0)', 'last-frame image card appears beside the video', 4)
  await expect.poll(() => nodes().filter((n) => n.result?.type === 'image').length, { timeout: stationTimeout({ operations: 2 }) }).toBe(1)
  const first = nodes()
  const video = first.find((n) => n.result?.type === 'video')
  const card = first.find((n) => n.result?.type === 'image')
  assert.ok(video && card, 'one video node and one image card')
  assert.equal(videoPosts()[0].return_last_frame, true, 'the switch reaches the request')
  assert.equal(read(visible(missingStatus(video.id))), false, 'a video with a returned last frame has no missing notice')
  ui('press', 'Escape')
  clickCenter('.react-flow__pane')
  shot('LF02-card-beside-video')
  // 全景一张（只为看清两张卡；上一张是落卡那一刻画布原样，没自己挪）。
  ui('goto', 'canvas', 'fit')
  shot('LF02b-card-and-video-fit')
  console.log(`CARD ${JSON.stringify({ title: card.title, kind: card.kind, videoPos: video.position, cardPos: card.position })}`)

  // ② 拖给下一镜当首帧：点图片卡右边的「+」→ 选「视频」，下一镜就接在它后面；发送，请求里带着这张图。
  clickCenter(nodeSel(card.id))
  const plus = `.react-flow__node[data-id=${JSON.stringify(card.id)}] .generation-canvas-react-flow__handle-hit[data-side="right"] .generation-canvas-react-flow__handle-icon`
  await until(visible(plus), 'the image card offers its + handle')
  clickCenter(plus)
  await until(visible('[data-menu-item="derive-video"]'), 'the + menu offers a video node')
  ui('click', 'css:[data-menu-item="derive-video"]')
  await expect.poll(() => nodes().filter((n) => n.kind === 'video').length, { timeout: stationTimeout({ operations: 2 }) }).toBe(2)
  const next = nodes().find((n) => n.kind === 'video' && n.id !== video.id)
  const projectIdNow = read(projectExpr)
  const edges = read(`window.nomiDesktop.projects.readAsync(${JSON.stringify(projectIdNow)})`).payload.generationCanvas.edges
  assert.ok(edges.some((e) => e.source === card.id && e.target === next.id), `edge card → next shot: ${JSON.stringify(edges)}`)
  clickCenter(nodeSel(next.id))
  await until(visible('[data-composer-host]'), 'next shot composer is open')
  shot('LF03-next-shot-first-frame')
  const postsBefore = videoPosts().length
  await generateWithLastFrame('帆船解开缆绳驶出港口 [no-last-frame]')
  await until(visible(`${nodeSel(next.id)}:is([data-status="queued"], [data-status="running"])`), 'the next video is still generating')
  assert.equal(read(visible(missingStatus(next.id))), false, 'a pending video has no missing notice')
  await expect.poll(() => videoPosts().length, { timeout: stationTimeout({ operations: 3 }) }).toBe(postsBefore + 1)
  const sent = videoPosts().at(-1)
  fs.writeFileSync(path.join(out, 'next-shot-request.json'), JSON.stringify(sent, null, 2))
  const sentImages = JSON.stringify([sent.image_urls, sent.image_with_roles, sent.first_frame_image, sent.first_frame_url])
  assert.match(sentImages, /https?:|data:/, `the next shot request carries the image: ${JSON.stringify(sent)}`)
  console.log(`✓ next shot request carries the first frame: ${sentImages.slice(0, 200)}`)

  // ③ 这一次供应商没给尾帧：视频照样成、不报红、卡上一句话、不多图。
  await until(visible(`${nodeSel(next.id)}[data-status="success"]`), 'the next video is ready', 4)
  const after = nodes().find((n) => n.id === next.id)
  assert.equal(after.result?.type, 'video', 'video still succeeded')
  assert.notEqual(after.status, 'error', 'no error state')
  assert.equal(nodes().filter((n) => n.result?.type === 'image').length, 1, 'no extra image card')
  await zoomTo(40)
  const title = `${nodeSel(next.id)} [data-node-label-row] [data-node-inline-title]`
  assert.equal(read(visible(title)), true, '40% still shows the video title')
  assert.equal(read(visible(missingStatus(next.id))), true, '40% shows the missing notice beside the title')
  assert.equal(read(`document.querySelector(${JSON.stringify(missingStatus(next.id))})?.textContent?.trim()`), L.missing)
  const gap = read(`(() => { const card = document.querySelector(${JSON.stringify(nodeSel(next.id))}); return card.querySelector('[data-node-last-frame-status]').getBoundingClientRect().left - card.querySelector('[data-node-label-row] [data-node-inline-title]').getBoundingClientRect().right })()`)
  assert.ok(gap >= -1 && gap <= 12, `missing-last-frame note sits right after its own title, gap ${gap}px`)
  await zoomTo(39)
  shot('LF04a-selected-39')
  assert.equal(read(visible(title)), false, '39% folds the video title')
  assert.equal(read(visible(missingStatus(next.id))), true, '39% still shows the missing notice on the selected video')
  const notice = rectOf(missingStatus(next.id))
  const videoBounds = rectOf(nodeSel(next.id))
  const toolbar = rectOf(`${nodeSel(next.id)} [data-node-floating-toolbar]`)
  assert.ok(notice && videoBounds && toolbar, '39% notice, video and selected toolbar all exist')
  // The presence check alone passed even when the selection outline covered the bottom of the glyphs.
  const clearance = videoBounds.top - notice.bottom
  assert.ok(clearance >= 4, `39% notice clears the selected edge, gap ${clearance}px`)
  assert.ok(notice.top >= toolbar.bottom - 0.5, `39% notice stays below its toolbar, gap ${notice.top - toolbar.bottom}px`)
  console.log(`✓ 39% notice: ${clearance.toFixed(2)}px above video, ${(notice.top - toolbar.bottom).toFixed(2)}px below toolbar`)
  const blank = await findCanvasBlankPoint(probePage)
  assert.ok(blank, 'find an empty point to deselect the video')
  ui('click', `xy:${blank.x},${blank.y}`)
  await until(visible(`${nodeSel(next.id)}[data-render-mode="lightweight"][data-selected="false"]`), '39% deselected video renders as a lightweight card')
  assert.equal(read(visible(missingStatus(next.id))), true, '39% still shows the missing notice on the lightweight video')
  shot('LF04b-unselected-39')
  await zoomTo(40)
  await until(visible(`${nodeSel(next.id)}[data-selected="false"]:not([data-render-mode="lightweight"])`), '40% deselected video renders as a full card')
  assert.equal(read(visible(title)), true, '40% shows the deselected video title')
  assert.equal(read(visible(missingStatus(next.id))), true, '40% shows the missing notice on the deselected video')
  shot('LF04c-unselected-40')
  await zoomTo(33)
  assert.equal(read(visible(missingStatus(next.id))), true, '33% still shows the missing notice on the lightweight video')
  shot('LF04-no-last-frame')

  // ④ 关掉重开：图还在，还是只有一张。
  const projectId = read(projectExpr)
  const countBefore = nodes().length
  ui('restart')
  await until(visible(`[data-project-card][data-project-id=${JSON.stringify(projectId)}]`), 'project card after restart')
  ui('click', `css:[data-project-card][data-project-id=${JSON.stringify(projectId)}]`)
  ui('goto', 'agent-collapsed')
  ui('goto', 'canvas')
  ui('goto', 'canvas', 'fit') // 视口外的卡不渲染，先收进画面再看它
  await until(`!![...document.querySelectorAll(${JSON.stringify(`${nodeSel(card.id)} img`)})].find(e => e.complete && e.naturalWidth > 0)`, 'image card still decodes after restart', 3)
  assert.equal(nodes().length, countBefore, 'restart adds no second card')
  shot('LF05-after-restart')
  assert.equal(ui('doctor').doctor.ok, true)
  console.log(`✓ return last frame: card beside video → next shot first frame → missing case → restart; evidence: ${out}`)
} finally {
  ui('down')
}
