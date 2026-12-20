import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { expectComposerFooterHit } from './_composerFixedFooter.mjs'
// Real Electron journey for canvas batch production — the only batch entrance is the group toolbar's「生成整组」.
// Each node runs with the model it already carries (no bulk model picker, no concurrency picker). The UI, spend gate, IPC, queue, HTTP transport,
// persistence, retry, and screenshots are real; only the remote vendor is replaced by a loopback fixture.
import { launchNomiApp, ACCEPTANCE_WIDE_VIEWPORT } from './_launchApp.mjs'
import { findCanvasBlankPoint, findConnectionStartPoint, findNodeHitPoint, panCanvasUntilInside, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import { canvasFitViewButton, newProjectEntry, openModelSettings, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { uiText } from './full-walk/invariants.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/canvas-batch-production')
const tempRoot = makeTempDir('nomi-canvas-batch-')
const userDataDir = path.join(tempRoot, 'user-data')
const settingsDir = path.join(tempRoot, 'settings')
const projectsDir = path.join(tempRoot, 'projects')
for (const dir of [shotsDir, userDataDir, settingsDir, projectsDir]) fs.mkdirSync(dir, { recursive: true })

const NOW = '2026-08-08T00:00:00.000Z'
const VENDOR = 'batch-mock'
const IMAGE_A = 'batch-image-a'
const IMAGE_B = 'batch-image-b'
const imageBytes = fs.readFileSync(path.join(repoRoot, 'resources/onboarding-demo/shot-4.jpg'))
const imageDataUrl = `data:image/jpeg;base64,${imageBytes.toString('base64')}`
const wireCalls = []
let failOncePending = true

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { resolve({}) }
    })
  })
}

const vendorServer = http.createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/images/generations') {
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { message: `No route ${req.method} ${req.url}` } }))
    return
  }
  const body = await readJsonBody(req)
  const call = {
    model: String(body.model || ''),
    prompt: String(body.prompt || ''),
    hasImage: Boolean(body.extra_body?.image),
    startedAt: Date.now(),
    finishedAt: 0,
    status: 0,
  }
  wireCalls.push(call)
  const shouldFail = call.prompt.includes('重试') && failOncePending
  if (shouldFail) failOncePending = false
  setTimeout(() => {
    call.finishedAt = Date.now()
    // 当场明确拒绝（422：对方看完请求、亲口说不、没建任务）= 确定没受理、没扣钱，节点报原话、可以重试。
    // 5xx 是「结果未知」（可能已收下），画布付费生成进了 Run 之后按设计锁住先核对（outboundDispatchEvidence F3），不再拿来演「失败可重试」。
    call.status = shouldFail ? 422 : 200
    res.writeHead(call.status, { 'content-type': 'application/json' })
    res.end(shouldFail
      ? JSON.stringify({ error: { message: 'mock fail once' } })
      : JSON.stringify({ data: [{ url: imageDataUrl }] }))
  }, 900)
})
await new Promise((resolve) => vendorServer.listen(0, '127.0.0.1', resolve))
const port = vendorServer.address().port

function imageMapping(modelKey, taskKind) {
  return {
    id: `${modelKey}-${taskKind}`,
    vendorKey: VENDOR,
    taskKind,
    modelKey,
    name: `${modelKey} ${taskKind}`,
    enabled: true,
    create: {
      method: 'POST',
      path: '/v1/images/generations',
      headers: { 'Content-Type': 'application/json' },
      body: {
        model: '{{model.modelKey}}',
        prompt: '{{request.prompt}}',
        size: '{{request.params.size}}',
        extra_body: {
          response_format: 'url',
          ...(taskKind === 'image_edit' ? { image: '{{request.params.image}}' } : {}),
        },
      },
      response_mapping: { image_url: 'data.0.url' },
      defaultParams: { size: '1024x1024' },
    },
    createdAt: NOW,
    updatedAt: NOW,
  }
}

fs.writeFileSync(path.join(settingsDir, 'model-catalog.json'), JSON.stringify({
  version: 8,
  vendors: [{
    key: VENDOR,
    name: 'Batch Mock',
    enabled: true,
    baseUrlHint: `http://127.0.0.1:${port}`,
    // The loopback fixture accepts the upstream image inline. Declaring this
    // keeps the real runtime from falling back to public anonymous upload
    // hosts during the dependency-wave assertion.
    assetIngestion: { strategy: 'inline-base64', accepts: ['image'] },
    authType: 'none',
    authHeader: null,
    authQueryParam: null,
    providerKind: 'openai-compatible',
    createdAt: NOW,
    updatedAt: NOW,
  }],
  models: [
    { modelKey: IMAGE_A, vendorKey: VENDOR, labelZh: '批量图片 A', kind: 'image', enabled: true, meta: { archetypeId: 'agnes-image' }, createdAt: NOW, updatedAt: NOW },
    { modelKey: IMAGE_B, vendorKey: VENDOR, labelZh: '批量图片 B', kind: 'image', enabled: true, meta: { archetypeId: 'agnes-image' }, createdAt: NOW, updatedAt: NOW },
  ],
  mappings: [
    ...[IMAGE_A, IMAGE_B].flatMap((modelKey) => [
      imageMapping(modelKey, 'text_to_image'),
      imageMapping(modelKey, 'image_edit'),
    ]),
  ],
  apiKeysByVendor: {},
}, null, 2))

let shotIndex = 0
async function snap(win, name) {
  shotIndex += 1
  const file = path.join(shotsDir, `${String(shotIndex).padStart(2, '0')}-${name}.png`)
  await screenshotSettled(win, { path: file })
  console.log(`  screenshot: ${path.basename(file)}`)
  return file
}

function check(condition, message, details = '') {
  if (!condition) throw new Error(`${message}${details ? `: ${details}` : ''}`)
  console.log(`  ok: ${message}`)
}

async function addNodeWithPrompt(win, kind, prompt) {
  await win.locator(`[aria-label="添加${kind}节点"]`).first().click({ timeout: 5000 })
  await win.waitForTimeout(900)
  // 2026-09-25 起程序不替人挪画布：舞台放不下时新卡落在屏外、画布边缘出一颗「新节点在…」提示（1800 宽窗口里
  // Agent 面板开着，两张大卡并排就放不下第二张）。人会点提示过去——走查照做。
  const arrivalHint = win.locator('[data-canvas-arrival-hint]')
  if (await arrivalHint.count()) {
    const hintProof = await proveProbe(arrivalHint, '新卡落在屏外，画布给出方向提示')
    await arrivalHint.first().click()
    await expectAbsent(arrivalHint, { provenBy: hintProof, message: '跟随提示后提示消失' })
  }
  const nodes = win.locator(`[data-kind="${kind === '图片' ? 'image' : 'video'}"][data-node-id]`)
  const target = nodes.last()
  await target.waitFor({ timeout: 5000 })
  const id = await target.getAttribute('data-node-id')
  // 卡贴着舞台边时浮框（钉在正下方、定宽 560、被挡就挡）会伸出舞台；先把卡整张拖进来。
  const cardPan = await panCanvasUntilInside(win, win.locator(`.generation-canvas-v2-node[data-node-id="${id}"]`))
  check(cardPan.ok, `${kind}卡整张拖进舞台`, JSON.stringify(cardPan))
  const editor = win.locator(`[data-node-id="${id}"] div[contenteditable="true"]`).last()
  // The editor's own box can remain tall while its flex scrollport collapses to zero.
  // Assert the actual visible input region for both image and video composers.
  await expect.poll(() => editor.evaluate(element => element.closest('[data-prompt-box]').parentElement.clientHeight), { message: `${kind}提示词区保留三行可输入空间` }).toBeGreaterThanOrEqual(72)
  await editor.click({ timeout: 5000 })
  const composerCard = editor.locator('xpath=ancestor::*[contains(@class, "generation-canvas-v2-node__composer-card")]')
  const composerPan = await panCanvasUntilInside(win, composerCard)
  check(composerPan.ok, `${kind}浮框整张拖进舞台`, JSON.stringify(composerPan))
  await expectComposerFooterHit(composerCard, `${kind}生成`)
  await editor.fill(prompt)
  await win.waitForTimeout(500)
  return id
}

async function clickCanvasBlank(win) {
  const point = await findCanvasBlankPoint(win)
  if (!point) throw new Error('No unobstructed canvas pane for selection')
  await win.mouse.click(point.x, point.y)
}

async function clearSelection(win) {
  const clear = win.locator('button[aria-label="清除选择"]').first()
  if (await clear.count()) {
    await clear.click()
  } else {
    await clickCanvasBlank(win)
  }
  await win.waitForTimeout(500)
}

async function connectNodes(win, fromId, toId) {
  const edgesBefore = await win.locator('.generation-canvas-v2__edge-path').count()
  // 选中源节点：点哪儿现问一句「这点归谁」，不写死节点内偏移（判据见 _canvasHit.mjs）。
  const fromHit = await findNodeHitPoint(win, { nodeSelector: `.react-flow__node[data-id="${fromId}"]` })
  check(Boolean(fromHit), '源节点身上找得到一个没被画布浮层盖住的点')
  await win.mouse.click(fromHit.x, fromHit.y)
  await win.waitForTimeout(500)
  const to = win.locator(`.react-flow__node[data-id="${toId}"]`)
  // 按人按的地方起线：卡外那颗「+」圈（见 _canvasHit.mjs findConnectionStartPoint 的根因注释）。
  const startPoint = await findConnectionStartPoint(win, { handleSelector: `.react-flow__node[data-id="${fromId}"] .generation-canvas-react-flow__handle--source[data-side="right"]` })
  const toBox = await to.boundingBox()
  check(Boolean(startPoint && toBox), '连接点和目标节点都有可点击区域', JSON.stringify(startPoint))
  await win.mouse.move(startPoint.x, startPoint.y)
  await win.mouse.down()
  await win.mouse.move(toBox.x + toBox.width / 2, toBox.y + toBox.height / 2, { steps: 12 })
  await win.waitForTimeout(300)
  await win.mouse.up()
  await win.waitForTimeout(900)
  check(await expect(win.locator('.generation-canvas-v2__edge-path')).toHaveCount(edgesBefore + 1).then(() => true, () => false), '真实点击建立依赖边')
}

async function switchAppLocale(win, code) {
  await win.getByRole('button', { name: /^(设置|Settings)$/ }).first().click()
  await win.locator('[data-settings-tab-id="general"]').click()
  await win.locator(`[data-settings-locale="${code}"]`).click()
  await expect(win.locator(`[data-settings-locale="${code}"][aria-pressed="true"]`)).toBeVisible()
  await win.locator('[data-settings-close]').click()
  await win.waitForTimeout(500)
}

async function openBatchBar(win, targetId, generateLabel) {
  const targetHit = await findNodeHitPoint(win, { nodeSelector: `.react-flow__node[data-id="${targetId}"]` })
  check(Boolean(targetHit), '下游节点身上找得到一个没被浮层盖住的点')
  await win.mouse.click(targetHit.x, targetHit.y)
  await win.waitForTimeout(500)
  await win.locator(`[data-node-id="${targetId}"] button[aria-label="${generateLabel}"]`).first().click({ timeout: stationTimeout({ operations: 1 }) })
  await win.locator('[data-batch-plan-overlay]').waitFor({ timeout: stationTimeout({ operations: 2 }) })
  await win.waitForTimeout(400)
}

async function cancelBatchBar(win, cancelName) {
  const planBar = win.locator('[data-batch-plan-overlay]')
  const planProof = await proveProbe(planBar, '取消前批量计划已打开')
  await planBar.getByRole('button', { name: cancelName, exact: true }).click()
  await expectAbsent(planBar, { provenBy: planProof, message: '取消后关闭批量计划' })
}

async function assertBatchBar(win, label, { oneLine = false } = {}) {
  const geometry = await win.evaluate(() => {
    const rectOf = (element) => { const r = element.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
    const bars = Array.from(document.querySelectorAll('[data-batch-plan-overlay]'))
    const barBox = bars.map((bar) => {
      const box = Array.from(bar.children).find((child) => child.querySelector('[data-batch-plan-cost], button'))
      if (!box) return null
      // 必须完整可见的几块：标题、价格、取消 / 生成（说明句 data-batch-plan-detail 允许省略）。
      const musts = [box.querySelector(':scope > span'), box.querySelector('[data-batch-plan-cost]'), ...box.querySelectorAll('button')].filter(Boolean)
      return {
        visible: !!box.getClientRects().length, rect: rectOf(box), text: box.textContent,
        musts: musts.map((element) => ({ text: element.textContent, rect: rectOf(element), clipped: element.scrollWidth > element.clientWidth })),
      }
    })
    const detailEl = document.querySelector('[data-batch-plan-detail]')
    const detail = detailEl ? { clientWidth: detailEl.clientWidth, clientHeight: detailEl.clientHeight, scrollHeight: detailEl.scrollHeight, text: detailEl.textContent, title: detailEl.getAttribute('title') } : null
    const stage = document.querySelector('section.generation-canvas-v2__stage')
    const badges = Array.from(document.querySelectorAll('[data-batch-wave-badge]')).map((badge) => {
      const node = document.querySelector(`.react-flow__node[data-id="${badge.getAttribute('data-batch-wave-badge')}"]`)
      return { id: badge.getAttribute('data-batch-wave-badge'), visible: !!badge.getClientRects().length, rect: rectOf(badge), node: node ? rectOf(node) : null }
    })
    return { barCount: bars.length, barBox, detail, stage: stage ? rectOf(stage) : null, badges, window: { width: innerWidth, height: innerHeight } }
  })
  const SLACK = 1.5
  check(geometry.barCount === 1 && geometry.barBox[0]?.visible, `${label}：批量确认条在 DOM 里且可见（只有一条）`, JSON.stringify(geometry.barBox))
  const bar = geometry.barBox[0].rect
  const stageRect = geometry.stage
  check(Boolean(stageRect) && bar.left >= stageRect.left - SLACK && bar.right <= stageRect.right + SLACK && bar.top >= stageRect.top - SLACK && bar.bottom <= stageRect.bottom + SLACK,
    `${label}：批量确认条整条落在画布舞台内（不被切）`, JSON.stringify({ bar, stageRect }))
  check(bar.left >= 0 && bar.right <= geometry.window.width, `${label}：批量确认条整条落在窗口内`, JSON.stringify({ bar, window: geometry.window }))
  // 说明句（「确认前不调用」那句保证）不许被挤没：有宽度、全文可见（最多两行，不被裁），title 带全文。
  const detail = geometry.detail
  check(Boolean(detail) && detail.clientWidth > 0 && detail.scrollHeight <= detail.clientHeight + 1 && detail.title === detail.text,
    `${label}：说明句有宽度、全文可见、title 带全文`, JSON.stringify({ detail, bar, stage: geometry.stage, win: geometry.window }))
  // 宽窗不无故换行：条只有一行高（按钮一行 28px + 上下内边距，实测一行 54px，取 60px 为界；换行会 ≥ 70px）。
  if (oneLine) check(bar.height <= 60, `${label}：宽窗条只占一行`, JSON.stringify(bar))
  const musts = geometry.barBox[0].musts
  check(musts.length >= 4, `${label}：标题、价格、取消、生成都在条里`, JSON.stringify(musts))
  for (const must of musts) {
    check(!must.clipped && must.rect.width > 0 && must.rect.left >= bar.left - SLACK && must.rect.right <= bar.right + SLACK,
      `${label}：「${must.text}」完整可见（不省略、不出条）`, JSON.stringify({ must, bar }))
  }
  check(geometry.badges.length === 2 && geometry.badges.every((badge) => badge.visible && badge.node), `${label}：每个计划节点各有一个可见的波次圆标`, JSON.stringify(geometry.badges))
  for (const badge of geometry.badges) {
    const cx = (badge.rect.left + badge.rect.right) / 2
    const cy = (badge.rect.top + badge.rect.bottom) / 2
    check(cx >= badge.node.left - SLACK && cx <= badge.node.right + SLACK && cy >= badge.node.top - SLACK && cy <= badge.node.bottom + SLACK,
      `${label}：波次圆标中心落在它对应的节点上（${badge.id}）`, JSON.stringify({ center: [cx, cy], node: badge.node }))
  }
}

async function spendDialog(win) {
  const dialog = win.locator('[data-spend-confirm-dialog]').filter({ hasText: /开始生成/ }).last()
  await dialog.waitFor({ timeout: 8000 })
  return dialog
}

function findProjectJson(root) {
  const stack = [root]
  while (stack.length > 0) {
    const current = stack.pop()
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.name === 'project.json' && full.includes(`${path.sep}.nomi${path.sep}`)) return full
    }
  }
  return null
}

const pageErrors = []
const consoleErrors = []
const { app, win } = await launchNomiApp({
  name: 'canvas-batch-production',
  ...(process.argv.includes('--wide') ? { viewportSize: ACCEPTANCE_WIDE_VIEWPORT } : {}),
  userDataDir,
  settingsDir,
  projectsDir,
  settleMs: 0,
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
  initialLocalStorage: { 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', __nomiE2E: '1' },
  env: {
    NOMI_RENDERER_URL: `file://${path.join(repoRoot, 'dist/index.html')}`,
  },
})

try {
  console.log('GL_RENDERER', await win.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl')
    const ext = gl?.getExtension('WEBGL_debug_renderer_info')
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unavailable'
  }))
  win.on('pageerror', (error) => pageErrors.push(String(error)))
  win.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
    if (message.text().startsWith('CANVAS_CLICK_DIAGNOSTIC')) console.log(message.text())
  })
  await win.evaluate(() => document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('.react-flow__node, [data-timeline-strip]')) {
      console.log('CANVAS_CLICK_DIAGNOSTIC', JSON.stringify({
        tag: target.tagName, label: target.closest('[aria-label]')?.getAttribute('aria-label'),
        nodeId: target.closest('.react-flow__node')?.getAttribute('data-id'), x: event.clientX, y: event.clientY,
      }))
    }
  }, true))

  await newProjectEntry(win).click({ timeout: stationTimeout({ operations: 2 }) })
  await win.waitForTimeout(2200)
  await switchWorkspace(win, 'generation', '切到生成区')
  await win.waitForTimeout(1400)

  // 模型接入入口现在是应用栏的「打开模型设置」，打开的是统一「设置」弹窗里的模型区
  // （main 的 8d54ad4a「unify model management in settings」把独立的「模型设置」弹窗并进了「设置」，
  //  并撤掉了旧的按能力上色的 chip / 连通小绿点 UI）。这里只作为前置：确认种子进去的 Batch Mock
  //  供应商已在设置里出现（= 可被批量模型选择器选到），能力 chip 的配色是设置面板的事、与本走查无关。
  await openModelSettings(win, { timeout: 5000 })
  const modelPanel = win.locator('[data-settings-dialog]').first()
  await modelPanel.waitFor({ state: 'visible', timeout: 5000 })
  await win.waitForTimeout(900)
  const batchMockRow = modelPanel.locator('button').filter({ hasText: 'Batch Mock' }).first()
  await batchMockRow.waitFor({ state: 'visible', timeout: 5000 })
  check(await expect(batchMockRow).toHaveCount(1).then(() => true, () => false), '种子供应商 Batch Mock 已在模型设置里可见')
  await snap(win, 'light-model-settings')
  await modelPanel.getByRole('button', { name: '关闭', exact: true }).click()
  await win.waitForTimeout(400)

  const sourceId = await addNodeWithPrompt(win, '图片', '依赖波次源图')
  await clearSelection(win)
  const targetId = await addNodeWithPrompt(win, '图片', '依赖波次下游图')
  await win.waitForTimeout(1400)
  await clearSelection(win)

  await connectNodes(win, sourceId, targetId)
  await clearSelection(win)

  // ── 批量确认条：下游卡的「生成」遇到没出图的上游 → 出确认条（依赖波次）。位置判据（不只看出现和文字）：
  //   条整个在舞台里、也在窗口里；每个波次圆标的中心落在它对应的节点上；条里的标题 / 价格 / 取消 / 生成都完整可见。
  //   条和圆标必须真在 DOM 里、可见（数量先对上），「全藏掉 / 全删掉」过不了。
  await openBatchBar(win, targetId, uiText('zh-CN', 'generationCommon.composer.generateAsset'))
  await assertBatchBar(win, '中文宽窗', { oneLine: true })
  await snap(win, 'batch-plan-bar')
  await cancelBatchBar(win, '取消')
  await clearSelection(win)

  // 窄窗：700x720，中文、英文各一档（英文说明句最长）。放不下时整条换行，说明句全文仍可见；标题 / 价格 / 取消 / 生成不许被切。
  const wideViewport = win.viewportSize()
  await win.setViewportSize({ width: 700, height: 720 })
  await waitForCanvasViewportSettled(win)
  await openBatchBar(win, targetId, uiText('zh-CN', 'generationCommon.composer.generateAsset'))
  await assertBatchBar(win, '700 窄窗中文')
  await snap(win, 'batch-plan-bar-narrow-zh')
  await cancelBatchBar(win, '取消')
  await clearSelection(win)
  await switchAppLocale(win, 'en')
  await openBatchBar(win, targetId, uiText('en', 'generationCommon.composer.generateAsset'))
  await assertBatchBar(win, '700 窄窗英文')
  await snap(win, 'batch-plan-bar-narrow-en')
  await cancelBatchBar(win, 'Cancel')
  await clearSelection(win)
  await win.setViewportSize({ width: 1280, height: 800 })
  await waitForCanvasViewportSettled(win)
  await openBatchBar(win, targetId, uiText('en', 'generationCommon.composer.generateAsset'))
  await assertBatchBar(win, '1280 宽窗英文', { oneLine: true })
  await snap(win, 'batch-plan-bar-wide-en')
  await cancelBatchBar(win, 'Cancel')
  await clearSelection(win)
  await win.setViewportSize(wideViewport)
  await waitForCanvasViewportSettled(win)
  await switchAppLocale(win, 'zh-CN')

  // ── 批量只走组：依赖波次的两张图 + 一张会先失败的图，编成一组，用节点自己的模型生成 ──
  const retryImageId = await addNodeWithPrompt(win, '图片', '批量生成失败后重试')
  await clearSelection(win)
  check(Boolean(retryImageId), '真实点击新增第三张图片节点')
  // 三个节点各自已选好的模型（A / B / A）——「生成整组」不许改它、也不许弹模型选择。
  const MODEL_OF = { [sourceId]: IMAGE_A, [targetId]: IMAGE_B, [retryImageId]: IMAGE_A }
  await win.evaluate(({ models, vendor }) => {
    const store = window.__nomiCanvasStore.getState()
    store.updateNodes(Object.entries(models).map(([nodeId, modelKey]) => ({
      nodeId,
      patch: { meta: { ...(store.nodes.find((node) => node.id === nodeId)?.meta ?? {}), modelKey, modelVendor: vendor } },
    })))
  }, { models: MODEL_OF, vendor: VENDOR })
  await canvasFitViewButton(win).click()
  await waitForCanvasViewportSettled(win)
  await clickCanvasBlank(win)
  await win.keyboard.press('Control+a')
  await expect.poll(() => win.evaluate(() => window.__nomiCanvasStore.getState().selectedNodeIds.length)).toBe(3)
  await win.locator('[aria-label^="创建分组"]').first().click()
  const groupToolbar = win.locator('[data-group-toolbar="true"]')
  await groupToolbar.waitFor()
  const groupToolbarProof = await proveProbe(groupToolbar, '编组后组工具条在屏上（证明同屏探针是活的）')
  // 旧的批量入口一个都不剩：底部批量栏、框选浮条上的「生成选中 N 个」、按类型统一换模型、并发下拉。
  for (const [selector, message] of [
    ['[data-batch-dock]', '没有底部批量生成栏'],
    ['[data-batch-scope]', '没有「生成全部 / 生成选中」按钮'],
    ['[data-storyboard-run-all]', '没有旧的批量生成按钮标记'],
  ]) {
    await expectAbsent(win.locator(selector), { provenBy: groupToolbarProof, message })
  }
  await snap(win, 'light-group-toolbar')
  await win.locator('button[aria-label="设置"]').first().click()
  await win.getByRole('button', { name: '通用', exact: true }).click()
  await win.locator('button[aria-label="切换到深色模式"], button[aria-label="切换到浅色模式"]').click()
  await win.getByRole('dialog', { name: '设置' }).getByRole('button', { name: '关闭', exact: true }).click()
  await win.waitForTimeout(700)
  await snap(win, 'dark-group-toolbar')

  const generateGroup = groupToolbar.getByRole('button', { name: '生成整组', exact: true })
  const modelsBefore = await win.evaluate(() => window.__nomiCanvasStore.getState().nodes.map((node) => [node.id, node.meta?.modelKey, node.meta?.modelVendor]))
  await generateGroup.click()
  let dialog = await spendDialog(win)
  // 确认卡现在是逐项清单（每个节点一行、没生成的默认勾上），数量就是清单行数；不再有一句「N 张」的话。
  const planBoxes = '[data-v4-block="plan-rows"] input[type="checkbox"]'
  check(await dialog.locator(planBoxes).count() === 3 && await dialog.locator(`${planBoxes}:checked`).count() === 3, '确认卡覆盖整组 3 张（3 行、都默认勾上）', await dialog.innerText())
  await snap(win, 'spend-confirm-before-cancel')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await win.waitForTimeout(700)
  check(wireCalls.length === 0, '取消付费确认后 vendor 零调用')

  await generateGroup.click()
  dialog = await spendDialog(win)
  // 先给「会失败的那张」的 DOM 打个标：从排队 / 生成中走到失败再到重试成功，必须始终是同一个节点 DOM。
  await win.locator(`[data-node-id="${retryImageId}"]`).evaluate((element) => { element.dataset.batchStable = 'true' })
  await dialog.getByRole('button', { name: '生成', exact: true }).click()
  await win.waitForFunction(() => document.querySelectorAll('[data-kind="image"][data-status="success"]').length >= 2, null, { timeout: 30000 })
  await snap(win, 'generate-group-completed')
  const sourceCall = wireCalls.find((call) => call.prompt.includes('源图'))
  const targetCall = wireCalls.find((call) => call.prompt.includes('下游图'))
  const retryCall = wireCalls.find((call) => call.prompt.includes('重试'))
  check(Boolean(sourceCall && targetCall && retryCall), '整组三个节点的请求都发出了')
  check(targetCall.startedAt >= sourceCall.finishedAt, '下游在上游完成后才开始')
  check(targetCall.hasImage, '下游请求收到上游图片参考')
  // 本条的要点：每个节点发出去的请求里的模型 = 节点自己已选好的模型，没有被统一成同一个。
  check(sourceCall.model === IMAGE_A && targetCall.model === IMAGE_B && retryCall.model === IMAGE_A, '每个节点请求里的模型 = 节点自己的模型', JSON.stringify(wireCalls.map((call) => [call.prompt, call.model])))
  check(new Set(wireCalls.map((call) => call.model)).size === 2, '同一组里两种模型各用各的（没被统一）')
  check(JSON.stringify(await win.evaluate(() => window.__nomiCanvasStore.getState().nodes.map((node) => [node.id, node.meta?.modelKey, node.meta?.modelVendor]))) === JSON.stringify(modelsBefore), '生成整组没有改任何节点的模型')
  check(await win.evaluate(() => window.localStorage.getItem('nomi.canvas.batch-concurrency')) === null, '不再有用户可选的并发偏好')

  // 失败的那张在整组里先报错，通知里给「重试失败的」。
  const notificationRoot = win.locator('.mantine-Notifications-root[data-position="top-right"]')
  const retryNode = win.locator(`[data-node-id="${retryImageId}"]`)
  const failedAlert = retryNode.and(win.locator('[data-status="error"]'))
  await failedAlert.waitFor({ timeout: 15000 })
  check(await retryNode.getAttribute('data-batch-stable') === 'true', '进度到失败复用同一个节点 DOM')
  // 12-16 部分撤回 12-07「卡上不露服务商原文」：服务商回 4xx 又没点名参数、我们说不出更准的原因时，原话标明「服务商原话」摆进正文那一个框。
  // 所以这里不再断言「卡上没有原话」，改断言原话在哪：只在带标签的那一框里、整张卡只出现一次（技术详情不重复、正文别处也不出现）；
  // 技术性的串（HTTP 码、原始 JSON、错误码名）照旧不许进卡片正文。
  const VENDOR_SAID = 'mock fail once'
  const providerQuote = retryNode.locator('[data-provider-quote]')
  const vendorSaidCount = async () => (await retryNode.innerText()).split(VENDOR_SAID).length - 1
  const assertQuoteHome = async (when) => {
    await expect(providerQuote, `${when}：正文里恰好一个服务商原话框`).toHaveCount(1)
    await expect(providerQuote, `${when}：原话框标明是服务商说的`).toContainText(uiText('zh-CN', 'generationCommon.error.providerMessage').trim())
    await expect(providerQuote, `${when}：原话框里是服务商的原句`).toContainText(VENDOR_SAID)
    const cardText = await retryNode.innerText()
    check(await vendorSaidCount() === 1, `${when}：服务商原话整张卡只出现一次`, cardText)
    const outsideQuote = cardText.replace(await providerQuote.innerText(), ' ')
    check(!/HTTP\s*\d{3}|\{"error"|\[vendor-error:|NOMI_ERR|\b(?:generation|nomi)\.[a-z][a-z0-9-]*\b/i.test(outsideQuote), `${when}：卡片正文不露 HTTP 码、原始 JSON、错误码名`, outsideQuote)
  }
  await assertQuoteHome('失败刚落地')
  const technicalToggle = retryNode.locator('button[aria-expanded="false"]:not([aria-haspopup])')
  // 技术详情是原始错误全文（复制详情、反馈都靠它），服务商那句会作为全文的一部分出现；不许的是再挂一行「服务商原话：」把正文那框重抄一遍
  // （投影里 bodyQuote 和 providerMessage 二选一）。所以断言：全文看得到、没有第二个原话标签、正文框和全文以外哪儿都没有这句。
  const assertTechnicalNoRepeat = async () => {
    const technical = retryNode.locator('pre')
    await expect(technical, '技术详情展开了').toBeVisible()
    const technicalText = await technical.innerText()
    check(/HTTP 422/.test(technicalText) && technicalText.includes(VENDOR_SAID), '技术详情里是原始错误全文', technicalText)
    check(!technicalText.includes(uiText('zh-CN', 'generationCommon.error.providerMessage').trim()), '技术详情不再挂第二个「服务商原话」', technicalText)
    await expect(providerQuote, '展开技术详情后正文原话框仍是那一个').toHaveCount(1)
    const elsewhere = (await retryNode.innerText()).replace(await providerQuote.innerText(), ' ').replace(technicalText, ' ')
    check(!elsewhere.includes(VENDOR_SAID), '正文原话框和技术详情全文以外，卡上别处不出现服务商原话', elsewhere)
  }
  if (await technicalToggle.isVisible()) {
    await technicalToggle.click()
    await assertTechnicalNoRepeat()
    await retryNode.locator('button[aria-expanded="true"]:not([aria-haspopup])').click()
  } else {
    const overflowTrigger = retryNode.locator('button[data-overflow-trigger]')
    const overflowToggle = win.getByTestId('nomi-overflow-menu').locator('[role="menuitemcheckbox"]').first()
    await overflowTrigger.click()
    await overflowToggle.click()
    await assertTechnicalNoRepeat()
    if (!(await overflowToggle.isVisible())) await overflowTrigger.click()
    await overflowToggle.click()
    if (await overflowToggle.isVisible()) await win.keyboard.press('Escape')
  }
  await assertQuoteHome('收起技术详情后')
  const batchFailureAlert = notificationRoot.getByRole('alert').filter({ hasText: /已完成 2 个，1 个失败/ }).first()
  const notificationProof = await proveProbe(batchFailureAlert, '同一通知容器确实能测到本批失败反馈')
  await expectAbsent(notificationRoot.getByRole('alert').filter({ hasText: /开始生成/ }), {
    provenBy: notificationProof, message: '节点已承担进度，不再弹开始生成通知',
  })
  check(await expect(notificationRoot.getByRole('alert').filter({ hasText: /已完成 2 个，1 个失败/ })).toHaveCount(1).then(() => true, () => false), '失败后只有一条批量重试通知')
  const runningBox = await batchFailureAlert.boundingBox()
  check(Boolean(runningBox && Math.abs(runningBox.width - 344) <= 1), '通知宽度为 344px', JSON.stringify(runningBox))
  const notificationRootTop = await notificationRoot.evaluate((element) => Number.parseFloat(getComputedStyle(element).top))
  // 通知容器必须落在 40px 合一顶栏下面（外壳重设计前这里写死「Windows 100 / 其他 68」是旧的窗口栏 + 应用栏高度）。
  const topbarBox = await win.locator('[data-shell-topbar]').first().boundingBox()
  const topbarBottom = topbarBox ? topbarBox.y + topbarBox.height : Number.POSITIVE_INFINITY
  check(notificationRootTop >= topbarBottom - 1, `通知容器避开顶栏（top ≥ 顶栏下沿 ${topbarBottom}px）`, JSON.stringify({ notificationRootTop, topbarBottom, runningBox }))
  check(Boolean(runningBox && runningBox.y >= notificationRootTop), '堆叠通知不会越过通知容器顶部', JSON.stringify({ notificationRootTop, runningBox }))
  const retryAction = batchFailureAlert.getByRole('button', { name: /重试失败的/ })
  check(await expect(retryAction).toHaveCount(1).then(() => true, () => false), '失败通知提供独立的重试按钮')
  await retryAction.waitFor({ timeout: 15000 })
  await snap(win, 'failed-with-retry-action')
  // 「重试失败的」这里只有 1 张：同上，不弹卡、直接开始。
  await retryAction.click()
  await expect(retryNode).toHaveAttribute('data-status', /queued|running/)
  await expectAbsent(notificationRoot.getByRole('alert').filter({ hasText: /开始生成/ }), {
    provenBy: notificationProof, message: '重试确已运行时持续观测，不允许进度 toast 短暂出现',
  })
  await win.waitForFunction((id) => document.querySelector(`[data-node-id="${id}"]`)?.getAttribute('data-status') === 'success', retryImageId, { timeout: 30000 })
  const completedAlert = retryNode.and(win.locator('[data-status="success"]'))
  await completedAlert.waitFor({ timeout: 5000 })
  check(await retryNode.getAttribute('data-batch-stable') === 'true', '失败到重试成功仍为同一个节点 DOM')
  await expectAbsent(notificationRoot.getByRole('alert').filter({ hasText: /已完成/ }), {
    provenBy: notificationProof, message: '节点已成功，普通完成不重复弹通知',
  })
  check(wireCalls.filter((call) => call.prompt.includes('重试')).map((call) => call.status).join(',') === '422,200', '失败节点通过一键重试成功')
  await snap(win, 'retry-completed-dark')

  // 底部批量栏已删：画布底部只剩时间轴入口，且点得开。
  await clearSelection(win)
  const timelineHandle = win.getByRole('button', { name: '展开生成时间轴' })
  await expectAbsent(win.locator('[data-batch-dock]'), {
    provenBy: await proveProbe(timelineHandle, '画布底部时间轴入口在场'),
    message: '底部不再出现旧批量栏',
  })
  check(await expect(timelineHandle).toHaveCount(1).then(() => true, () => false), '底部没有批量栏盖住时间轴展开入口')
  await timelineHandle.click()
  await win.waitForTimeout(700)
  check(await expect(win.locator('section[aria-label="生成时间轴"]')).toHaveCount(1).then(() => true, () => false), '时间轴可从底部入口正常展开')
  await snap(win, 'timeline-unblocked')

  // ── 点条上的「生成」之后，第 1 波真的开始跑：新建一对「源图 → 下游图」，从下游卡出确认条，点条上的「生成」、过付费确认，
  //    假供应商收到第 1 波（源图）的请求、源图节点进入排队 / 运行态；下游图在源图完成后才发请求。
  const waveSrcId = await addNodeWithPrompt(win, '图片', '波次一源图')
  await clearSelection(win)
  const waveDstId = await addNodeWithPrompt(win, '图片', '波次一下游图')
  await clearSelection(win)
  await win.evaluate(({ models, vendor }) => {
    const store = window.__nomiCanvasStore.getState()
    store.updateNodes(Object.entries(models).map(([nodeId, modelKey]) => ({
      nodeId,
      patch: { meta: { ...(store.nodes.find((node) => node.id === nodeId)?.meta ?? {}), modelKey, modelVendor: vendor } },
    })))
  }, { models: { [waveSrcId]: IMAGE_A, [waveDstId]: IMAGE_B }, vendor: VENDOR })
  await canvasFitViewButton(win).click()
  await waitForCanvasViewportSettled(win)
  await clearSelection(win)
  await connectNodes(win, waveSrcId, waveDstId)
  await clearSelection(win)
  const callsBeforeWave = wireCalls.length
  await openBatchBar(win, waveDstId, uiText('zh-CN', 'generationCommon.composer.generateAsset'))
  check(wireCalls.length === callsBeforeWave, '条出现、确认前 vendor 零调用')
  await win.locator('[data-batch-plan-overlay]').getByRole('button', { name: '生成', exact: true }).click()
  const waveDialog = await spendDialog(win)
  await waveDialog.getByRole('button', { name: '生成', exact: true }).click()
  await expect.poll(() => wireCalls.some((call) => call.prompt.includes('波次一源图')), { timeout: stationTimeout({ operations: 3 }), message: '第 1 波（源图）的请求发出' }).toBe(true)
  const waveSrcStatus = await win.locator(`[data-node-id="${waveSrcId}"]`).first().getAttribute('data-status')
  check(['queued', 'running', 'success'].includes(waveSrcStatus), '第 1 波节点进入排队 / 运行态', String(waveSrcStatus))
  check(!wireCalls.some((call) => call.prompt.includes('波次一下游图')) || wireCalls.find((call) => call.prompt.includes('波次一下游图')).startedAt >= wireCalls.find((call) => call.prompt.includes('波次一源图')).finishedAt, '第 2 波在第 1 波完成后才开始')
  await win.waitForFunction((id) => document.querySelector(`[data-node-id="${id}"]`)?.getAttribute('data-status') === 'success', waveDstId, { timeout: stationTimeout({ operations: 6 }) })

  const unexpectedConsoleErrors = consoleErrors.filter((message) => !/mock fail once|HTTP 422|生成失败/i.test(message))
  check(pageErrors.length === 0, '页面运行无 pageerror', pageErrors.join(' | '))
  check(unexpectedConsoleErrors.length === 0, '控制台无意外 error', unexpectedConsoleErrors.join(' | '))
  console.log(`  expected console errors from fail-once path: ${consoleErrors.length - unexpectedConsoleErrors.length}`)
  console.log(`  screenshots: ${shotsDir}`)
  console.log('CANVAS BATCH PRODUCTION WALK: PASS')
} catch (error) {
  console.error('BATCH_FAILURE', error)
  const failureDir = path.join(repoRoot, 'outputs/canvas-batch-production')
  fs.mkdirSync(failureDir, { recursive: true })
  await win.screenshot({ path: path.join(failureDir, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await app.close().catch(() => {})
  await new Promise((resolve) => vendorServer.close(resolve))
}
