#!/usr/bin/env node
// 某个功能坏了，我们改官网上那份公开名单，创作者这边那个功能说「暂时停用，修好会回来」，别的照常用；修好改回来又能用。
// 真 Electron、真主进程、真的一份名单文件（本机 http 冒充官网）；模型也是本机 http 冒充的，零花费。
//
//   ① back-and-forth：名单停了拆解 → 表下面那颗按钮灰着、旁边一句话，去看成片时导出 MP4 照常；名单改回来 → 不用重开，按钮又能点。
//      Mac 上「去剪映接着改」同一份名单、同一句话。请求里没有能认出是谁的东西。
//   ② written-wrong：停着的时候名单被写坏 → 当没停，软件照常。
//   ③ strange-names：名单里有这一版不认识的名字、不认识的字段 → 不认识的跳过，认识的照停。
//   ④ offline：断网。没取到过 → 照常用；停着的时候断网重开 → 一天之内还记得停着，软件照常打开。
//   ⑤ broken-on-disk：存着的那份坏了又断网 → 当没停；联上网照样停得住。
//   ⑥ one-model：停的是一个模型 → 它的名字后面说停用、发送键灰着；停之前发出去的那张照常出图；换一个马上能发；改回来自己恢复。
//   ⑦ tidy-too-long：整理停着，对话长到模型装不下 → 点「新对话」接着聊，没答上的那句还在，旧的那段也还在。
//   ⑧ never-answers：名单地址接了电话不说话 → 项目照常打开、能点；和不取名单比，开到能用各花多久。
//
// 每一条都从「该停的停着」走起，又看一眼没停的那样：什么都不做会红，全部拦下也会红。
//
// 用法：pnpm run build && node tests/ux/paused-feature.walk.mjs [--only <情形>] [--locale en] [--scheme dark] [--real-clock]
//   --real-clock：不压定时，只走 ①，真等产品自己的十分钟。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { expect, expectVisible, screenshotSettled, waitForVisualQuiescence } from './_assert.mjs'
import { waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { canvasFitView, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { buildWorld } from './_world.mjs'
import { CANVAS_PANEL, COMPOSER_INPUT, ERROR_BAR, HISTORY_BUTTON, THREAD_MENU, V4_FLOW, composerText, expandResidentPanel, sendCanvas } from './agent-runtime-walk-support.mjs'

const argValue = (flag, fallback) => { const index = process.argv.indexOf(flag); return index > 0 ? process.argv[index + 1] : fallback }
const realClock = process.argv.includes('--real-clock')
const only = realClock ? 'back-and-forth' : argValue('--only', '')
const locale = argValue('--locale', 'zh-CN')
const scheme = argValue('--scheme', 'light')
const tag = `${locale === 'en' ? 'en' : 'zh'}-${scheme}`
const evidence = walkEvidenceDir({ checkouts: [repoRoot] })
const SENTENCE = uiText(locale, 'common.featurePaused')
const MODEL_SENTENCE = uiText(locale, 'common.modelPaused')
const PAUSED_WORD = uiText(locale, 'common.pausedWord')
const ID = 'paused-feature'
const SAVED = 'paused-features.json'
/** 名单变了到界面跟上：产品自己说的十分钟（或压短后的两秒），再给一次取回和一次重画。 */
const NEXT_ROUND = stationTimeout({ operations: 2 }) + (realClock ? 10 * 60 * 1000 : 0)

const facts = { locale, scheme, realClock, scenes: {} }
let checks = 0
const ok = (label) => { checks += 1; console.log(`  ✓ ${label}`) }

/** 冒充官网的那份名单：改 `reply` 就是协调改了那一行；CUT＝连不上，SILENT＝接了电话不说话。 */
const CUT = Symbol('cut'), SILENT = Symbol('silent')
async function startSite() {
  const site = { reply: '', requests: [], waiting: new Set() }
  const server = http.createServer((request, response) => {
    site.requests.push({ method: request.method, url: request.url, headers: request.headers })
    if (site.reply === CUT) { request.socket.destroy(); return }
    if (site.reply === SILENT) { site.waiting.add(response); return }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(site.reply)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  site.url = `http://127.0.0.1:${server.address().port}/paused-features.json`
  site.close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) })
  return site
}
const listOf = (...pausedFeatures) => JSON.stringify({ pausedFeatures, pausedModels: [], heldUpdates: [] })
const listOfModels = (...models) => JSON.stringify({ pausedFeatures: [], pausedModels: models.map((model) => ({ vendor: 'fixture', model })), heldUpdates: [] })

/** 冒充服务商：图先扣着，等走查说放才回；聊天里只要还带着 `tooLong` 那句话，就说装不下。 */
const PICTURE = `data:image/jpeg;base64,${fs.readFileSync(path.join(repoRoot, 'resources/onboarding-demo/shot-4.jpg')).toString('base64')}`
async function startVendor() {
  const vendor = { images: [], held: [], chats: [], tooLong: '' }
  const server = http.createServer((request, response) => {
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      const json = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)) }
      if (request.url === '/v1/images/generations') {
        vendor.images.push(JSON.parse(text).model)
        vendor.held.push(() => json(200, { data: [{ url: PICTURE }] }))
        return
      }
      if (request.url !== '/v1/chat/completions') { json(404, {}); return }
      const full = Boolean(vendor.tooLong) && text.includes(vendor.tooLong)
      vendor.chats.push({ text, full })
      if (full) { json(400, { error: { message: "Requested token count exceeds the model's maximum context length of 8000 tokens.", code: 'context_length_exceeded', type: 'invalid_request_error' } }); return }
      const frame = (choices, usage) => `data: ${JSON.stringify({ id: `chat-${vendor.chats.length}`, object: 'chat.completion.chunk', created: 1, model: 'vision-fixture', choices, ...(usage ? { usage } : {}) })}\n\n`
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      response.end(`${frame([{ index: 0, delta: { role: 'assistant', content: 'OK.' }, finish_reason: null }])}${frame([{ index: 0, delta: {}, finish_reason: 'stop' }])}${frame([], { prompt_tokens: 100, completion_tokens: 2, total_tokens: 102 })}data: [DONE]\n\n`)
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  vendor.url = `http://127.0.0.1:${server.address().port}`
  vendor.release = () => vendor.held.splice(0).forEach((reply) => reply())
  vendor.close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) })
  return vendor
}

function makeWorld(vendorUrl) {
  const picture = (modelKey, label) => ({ vendorKey: 'fixture', modelKey, label, labelZh: label, labelEn: label, kind: 'image', enabled: true, meta: { archetypeId: 'agnes-image' } })
  const world = buildWorld({
    projects: [],
    catalog: {
      vendors: [{ key: 'fixture', name: 'Local Fixture', enabled: true, authType: 'none', providerKind: 'openai-compatible', baseUrlHint: vendorUrl }],
      models: [
        { vendorKey: 'fixture', modelKey: 'vision-fixture', label: 'Vision Fixture', labelZh: 'Vision Fixture', labelEn: 'Vision Fixture', kind: 'text', enabled: true, meta: { supportsImageInput: true }, selectable: true },
        picture('paint-one', 'Paint One'), picture('paint-two', 'Paint Two'),
      ],
      mappings: ['paint-one', 'paint-two'].map((modelKey) => ({
        id: `${modelKey}-text_to_image`, vendorKey: 'fixture', taskKind: 'text_to_image', modelKey, name: modelKey, enabled: true,
        create: {
          method: 'POST', path: '/v1/images/generations', headers: { 'Content-Type': 'application/json' },
          body: { model: '{{model.modelKey}}', prompt: '{{request.prompt}}', size: '{{request.params.size}}' },
          response_mapping: { image_url: 'data.0.url' }, defaultParams: { size: '1024x1024' },
        },
      })),
    },
  })
  const root = path.join(world.projectsDir, ID)
  fs.mkdirSync(path.join(root, '.nomi'), { recursive: true })
  const title = locale === 'en' ? 'Rainy street' : '雨夜街口'
  const url = `nomi-local://asset/${ID}/assets/imported/street.mp4`
  fs.mkdirSync(path.join(root, 'assets/imported'), { recursive: true })
  fs.copyFileSync(path.join(repoRoot, 'tests/ux/fixtures/real-shot-640x360.mp4'), path.join(root, 'assets/imported/street.mp4'))
  const table = {
    schemaVersion: 1, source: { kind: 'deconstruction', sourceNodeId: 'src-video', title, status: 'idle', durationSeconds: 5 },
    columnSetId: 'facts',
    columns: ['shotSize', 'motion', 'visual', 'dialogue', 'onScreenText', 'mood'].map((columnId, order) => ({ columnId, kind: 'builtin', labelKey: columnId, order, visible: true })),
    rows: [], view: { selectedRowIds: [], density: 'full' }, revision: 1, updatedAt: new Date().toISOString(),
  }
  const nodes = [
    { id: 'src-video', kind: 'video', categoryId: 'shots', prompt: '', title, position: { x: 120, y: 160 }, size: { width: 300, height: 170 }, status: 'success', result: { id: 'r', type: 'video', url, createdAt: 1, durationSeconds: 5 }, meta: {} },
    { id: 'picture', kind: 'image', categoryId: 'shots', prompt: locale === 'en' ? 'Neon sign in the rain' : '雨里的霓虹招牌', title: locale === 'en' ? 'Neon sign' : '霓虹招牌', position: { x: 120, y: 420 }, size: { width: 300, height: 300 }, status: 'idle', meta: { modelKey: 'paint-one', modelVendor: 'fixture' } },
    { id: 'table', kind: 'shot_table', categoryId: 'shots', prompt: '', title, position: { x: 520, y: 120 }, size: { width: 760, height: 300 }, status: 'success', meta: { shotTable: table } },
  ]
  const clip = { id: 'c0', type: 'video', sourceNodeId: 'src-video', label: title, url, startFrame: 0, endFrame: 60, frameCount: 150, offsetStartFrame: 0, offsetEndFrame: 90 }
  const timeline = { version: 1, fps: 30, scale: 1, playheadFrame: 0, textClips: [], transitions: [], tracks: ['image', 'video', 'audio'].map((type) => ({ id: `${type}Track`, type, label: type, clips: type === 'video' ? [clip] : [] })) }
  const payload = { workbenchDocument: null, timeline, generationCanvas: { nodes, edges: [{ id: 'e1', source: 'src-video', target: 'table' }], groups: [], selectedNodeIds: [] }, storyboardPlan: null, storyboardPlanCommitted: false }
  const project = { id: ID, name: title, version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1, lastKnownRootPath: root, ...payload, payload }
  for (const name of ['project.json', '.nomi/project.json']) fs.writeFileSync(path.join(root, name), JSON.stringify(project))
  return { world, title, saved: path.join(world.settingsDir, SAVED) }
}

/** 打开软件、打开项目、点开那张表。返回从起进程到项目卡能点花了多久。 */
async function openTable(made, siteUrl) {
  const startedAt = Date.now()
  const run = await launchNomiApp({
    name: `paused-feature-${tag}`, world: made.world, settleMs: 0, viewportSize: { width: 1440, height: 900 },
    env: siteUrl ? { NOMI_PAUSED_LIST_URL: siteUrl } : {},
    mainRequire: realClock ? [] : [path.join(repoRoot, 'tests', 'ux', '_tenMinutesSoon.cjs')],
    initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi-color-scheme': scheme, 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', __nomiE2E: '1' },
  })
  const card = run.win.locator('[data-project-card]', { hasText: made.title }).first()
  await card.click({ timeout: stationTimeout({ operations: 4 }) })
  const readyMs = Date.now() - startedAt
  await expect.poll(() => run.app.windows().some((page) => /projectId=/.test(page.url())), { timeout: stationTimeout({ operations: 4 }) }).toBe(true)
  const win = run.app.windows().find((page) => /projectId=/.test(page.url()))
  win.setDefaultTimeout(stationTimeout({ operations: 2 }))
  await win.locator('.generation-canvas-v2__stage').waitFor()
  await waitForCanvasViewportSettled(win)
  await canvasFitView(win, '看全画布')
  await waitForCanvasViewportSettled(win)
  await waitForVisualQuiescence(win)
  const button = win.locator('[data-testid="shot-table-restart-deconstruction"]')
  const pickTable = async () => {
    await win.locator('[data-testid="shot-table-node"] header').first().click({ position: { x: 200, y: 20 } })
    await expectVisible(button, '表下面有「拆解」这颗按钮')
  }
  await pickTable()
  return { ...run, win, button, pickTable, composer: win.locator('[data-shot-table-composer="deconstruct"]'), note: win.locator('[data-testid="shot-table-paused"]'), readyMs }
}

async function expectPaused(page, why) {
  await expect(page.button, why).toBeDisabled({ timeout: NEXT_ROUND })
  await expect(page.note).toHaveText(SENTENCE)
  ok(`${why}：拆解灰着，写着「${SENTENCE}」`)
}
async function expectUsable(page, why) {
  await expect(page.button, why).toBeEnabled({ timeout: NEXT_ROUND })
  await expect(page.composer, '那句话也收掉了').not.toContainText(SENTENCE)
  ok(`${why}：拆解能点，没有那句话`)
}
const shot = (page, name) => screenshotSettled(page.win, { path: path.join(evidence, `${name}-${tag}.png`) })
/** 等它又来取过一次：「照常能用」要在它试过、没取到之后才算数。 */
async function afterAnotherFetch(site) {
  const seen = site.requests.length
  await expect.poll(() => site.requests.length, { timeout: NEXT_ROUND }).toBeGreaterThan(seen)
}

async function scene(name, steps) {
  if (only && only !== name) return
  console.log(`\n${name}`)
  const site = await startSite()
  const pages = []
  const vendor = await startVendor()
  const made = makeWorld(vendor.url)
  const open = async ({ list = true } = {}) => { const page = await openTable(made, list ? site.url : undefined); pages.push(page); return page }
  try {
    facts.scenes[name] = (await steps({ site, vendor, made, open })) ?? {}
  } catch (error) {
    await pages.at(-1)?.win.screenshot({ path: path.join(evidence, `FAIL-${name}-${tag}.png`) }).catch(() => {})
    throw error
  } finally {
    for (const page of pages) await page.shutdown().catch(() => {})
    await site.close()
    await vendor.close()
    made.world.cleanup()
  }
}

await scene('back-and-forth', async ({ site, open }) => {
  site.reply = listOf()
  const page = await open()
  await afterAnotherFetch(site)
  await expectUsable(page, '名单是空的')
  await shot(page, '1-usable')

  const pausedAt = Date.now()
  site.reply = listOf('deconstruct', 'jianying')
  await expectPaused(page, '名单里写上拆解')
  const pauseSeconds = Math.round((Date.now() - pausedAt) / 1000)
  await shot(page, '2-paused')
  await switchWorkspace(page.win, 'preview')
  await expect(page.win.locator('[data-shell-export]'), '没停的导出照常能点').toBeEnabled()
  ok('去看成片：没停的「导出」照常能点')
  if (process.platform === 'darwin') {
    await page.win.locator('[data-shell-export]').click()
    const card = page.win.locator('[data-export-card]')
    const jianying = card.locator('[data-export-jianying]')
    await expect(jianying).toBeDisabled()
    await expect(card).toContainText(SENTENCE)
    await expect(card.locator('[data-export-start]'), '导出 MP4 那一颗没停').toBeEnabled()
    ok('导出卡里剪映那一颗灰着、下面是同一句话，导出 MP4 照常')
    await shot(page, '3-export-menu')
    await page.win.keyboard.press('Escape')
  }
  await switchWorkspace(page.win, 'generation')
  await page.pickTable()

  const backAt = Date.now()
  site.reply = listOf()
  await expectUsable(page, '名单改回来，没重开软件')
  const backSeconds = Math.round((Date.now() - backAt) / 1000)

  for (const request of site.requests) {
    assert.equal(request.method, 'GET')
    assert.equal(request.url, '/paused-features.json', '地址后面不带任何参数')
    assert.equal(request.headers.cookie, undefined)
    assert.equal(request.headers.authorization, undefined)
  }
  const sent = [...new Set(site.requests.flatMap((request) => Object.entries(request.headers).map(([key, value]) => `${key}: ${value}`)))].filter((line) => !line.startsWith('host:'))
  ok(`一共取了 ${site.requests.length} 次，请求头只有：${sent.join('；')}`)
  return { pauseSeconds, backSeconds, fetches: site.requests.length, requestHeaders: sent }
})

await scene('written-wrong', async ({ site, open }) => {
  site.reply = listOf('deconstruct')
  const page = await open()
  await expectPaused(page, '先停着')
  site.reply = '{"pausedFeatures": ["deconstruct",'
  await expectUsable(page, '名单少了半截')
  site.reply = listOf('deconstruct')
  await expectPaused(page, '名单改对了')
})

await scene('strange-names', async ({ site, open }) => {
  site.reply = JSON.stringify({ pausedFeatures: ['time-machine', 'deconstruct', 42, null], heldUpdates: [{ version: 3 }], openForFree: ['everything'] })
  const page = await open()
  await expectPaused(page, '名单里混着不认识的名字')
  site.reply = listOf('time-machine')
  await expectUsable(page, '只剩不认识的名字')
})

await scene('offline', async ({ site, open }) => {
  site.reply = CUT
  const first = await open()
  await afterAnotherFetch(site)
  await expectUsable(first, '从没取到过就断网')
  await first.shutdown()
  site.reply = listOf('deconstruct')
  const online = await open()
  await expectPaused(online, '联上网取到了')
  await online.shutdown()
  site.reply = CUT
  const again = await open()
  await afterAnotherFetch(site)
  await expectPaused(again, '停着的时候断网重开，一天之内还记得')
})

await scene('broken-on-disk', async ({ site, made, open }) => {
  site.reply = listOf('deconstruct')
  const first = await open()
  await expectPaused(first, '先停着，存了一份')
  await expect.poll(() => fs.existsSync(made.saved), { timeout: NEXT_ROUND }).toBe(true)
  await first.shutdown()
  fs.truncateSync(made.saved, Math.floor(fs.statSync(made.saved).size / 2))
  site.reply = CUT
  const offline = await open()
  await afterAnotherFetch(site)
  await expectUsable(offline, '存着的那份坏了，又断网')
  await offline.shutdown()
  site.reply = listOf('deconstruct')
  const online = await open()
  await expectPaused(online, '存着的那份坏着，联上网照样停得住')
})

await scene('one-model', async ({ site, vendor, open }) => {
  site.reply = listOfModels()
  const { win } = await open()
  const node = win.locator('[data-node-id="picture"]').first()
  await node.click({ position: { x: 150, y: 60 } })
  const bar = win.locator('[data-composer-host="canvas"]')
  const send = bar.locator('[data-bar-segment="generate"]').first()
  const chip = win.locator('[data-board="paused.model-chip"]')
  await expect(send, '名单是空的，发送键能点').toBeEnabled()
  await send.click()
  await expect.poll(() => vendor.images, { timeout: NEXT_ROUND }).toEqual(['paint-one'])

  site.reply = listOfModels('paint-one')
  await expect(chip, '名字还在，后面说停用').toContainText('Paint One', { timeout: NEXT_ROUND })
  await expect(chip).toContainText(PAUSED_WORD)
  await expect(send).toBeDisabled()
  ok(`停一个模型：名字后面写着「${PAUSED_WORD}」，发送键灰着`)
  await shot({ win }, '4-model-paused')
  vendor.release()
  await expect(node.locator('img[src^="nomi-local:"]').first(), '停之前发出去的那张照常出图').toBeVisible({ timeout: NEXT_ROUND })
  assert.deepEqual(vendor.images, ['paint-one'], '没有重发')
  ok('停之前已经发出去的那张照常出图，没有重发')

  await chip.click()
  const row = win.locator('[data-board="paused.model-row"]')
  await expect(row).toContainText(MODEL_SENTENCE)
  await shot({ win }, '5-model-menu')
  // 菜单头一行是「自动 · 〈模型名〉」，也带着模型名，要点的是下面那个模型本身。
  const option = (name) => win.locator('[role="option"]:not([data-board="node.picker-auto-option"])').filter({ hasText: name })
  await option('Paint Two').click()
  await expect(send, '换一个马上能发').toBeEnabled({ timeout: NEXT_ROUND })
  await expect(bar).not.toContainText(PAUSED_WORD)
  ok('换成另一个模型，发送键马上能点')
  await bar.locator('[data-board="bar.model"]').click()
  await expect(win.getByRole('listbox')).not.toContainText('Paint One')
  await win.keyboard.press('Escape')

  site.reply = listOfModels()
  // 每一圈：先等菜单真的开了再看名单，看完等它关上。点完立刻问「看得见吗」，菜单慢一拍就每圈都落空。
  const menu = win.getByRole('listbox')
  await expect(async () => {
    await bar.locator('[data-board="bar.model"]').click()
    try {
      await expect(menu).toBeVisible()
      await expect(option('Paint One')).toBeVisible({ timeout: 1000 })
    } finally {
      await win.keyboard.press('Escape')
      await expect(menu).toBeHidden()
    }
  }).toPass({ timeout: NEXT_ROUND, intervals: [1000] })
  ok('名单改回来，没重开，那个模型又能选')
})

await scene('tidy-too-long', async ({ site, vendor, open }) => {
  const first = locale === 'en' ? 'Here is the whole rainy street script.' : '这是雨夜街口的整个剧本。'
  const next = locale === 'en' ? 'Make the ending shorter.' : '把结尾改短一点。'
  site.reply = listOf('tidy')
  const { win } = await open()
  await expandResidentPanel(win)
  const panel = win.locator(CANVAS_PANEL)
  const flow = panel.locator(V4_FLOW)
  await sendCanvas(win, first)
  await expect(flow).toContainText('OK.', { timeout: NEXT_ROUND })
  // 等「整理」真的停住再往下走：用量圈点开，那颗按钮灰着。
  const ring = panel.locator('[data-v4-control="context"]').first()
  await ring.click()
  await expect(win.locator('[data-v4-block="tidy-form"]')).toContainText(SENTENCE, { timeout: NEXT_ROUND })
  await shot({ win }, '6-tidy-paused')
  await win.keyboard.press('Escape')

  vendor.tooLong = first
  await sendCanvas(win, next)
  const bar = panel.locator(ERROR_BAR)
  const fresh = bar.getByRole('button', { name: uiText(locale, 'agentResident.newThread'), exact: true })
  await expect(fresh).toBeVisible({ timeout: NEXT_ROUND })
  await expect(bar).toContainText(uiText(locale, 'agentResident.faultContextOverflow'))
  ok('整理停着、模型说装不下：说清先开新对话、这段还在，给一颗「新对话」')
  await shot({ win }, '7-too-long')
  await fresh.click()
  const input = panel.locator(COMPOSER_INPUT)
  await expect.poll(() => composerText(input), { timeout: NEXT_ROUND }).toBe(next)
  await expect(panel).not.toContainText(first)
  await sendCanvas(win, next)
  await expect(flow).toContainText('OK.', { timeout: NEXT_ROUND })
  assert.equal(vendor.chats.at(-1).full, false)
  ok('点了以后是新的一段，没答上的那句在输入框里，发出去就答了')
  await panel.locator(HISTORY_BUTTON).click()
  // 对话用第一句话起名：按旧的那段的第一句找。
  await win.locator(THREAD_MENU).getByRole('button').filter({ hasText: first.slice(0, 8) }).click()
  await expect(panel).toContainText(first, { timeout: NEXT_ROUND })
  ok('旧的那段还在，点回去原话都在')
})

await scene('never-answers', async ({ site, open }) => {
  site.reply = SILENT
  const rounds = { without: [], silent: [] }
  // 各三次取中间那个：一次的快慢看的是这台电脑当时忙不忙。
  for (let round = 0; round < 3; round += 1) {
    const plain = await open({ list: false })
    rounds.without.push(plain.readyMs)
    await plain.shutdown()
    const page = await open()
    rounds.silent.push(page.readyMs)
    await expect.poll(() => site.waiting.size, { timeout: NEXT_ROUND }).toBeGreaterThan(0)
    await expectUsable(page, '名单地址一直不说话')
    await page.shutdown()
    site.waiting.clear()
  }
  const middle = (values) => [...values].sort((a, b) => a - b)[1]
  const result = { withoutListMs: middle(rounds.without), silentListMs: middle(rounds.silent), rounds }
  ok(`从起进程到项目能点：不取名单 ${result.withoutListMs} 毫秒，名单地址不说话 ${result.silentListMs} 毫秒`)
  return result
})

assert.ok(Object.keys(facts.scenes).length > 0, `没有叫「${only}」的情形`)
fs.writeFileSync(path.join(evidence, `facts-${tag}${realClock ? '-real-clock' : only && `-${only}`}.json`), JSON.stringify({ ...facts, checks }, null, 2))
console.log(`\n${checks} 条都过（${tag}），证据：${evidence}`)
