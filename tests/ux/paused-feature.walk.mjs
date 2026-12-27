#!/usr/bin/env node
// 某个功能坏了，我们改官网上那份公开名单，创作者这边那个功能说「暂时停用，修好会回来」，别的照常用；修好改回来又能用。
// 真 Electron、真主进程、真的一份名单文件（本机 http 冒充官网）；零花费，不调任何模型。
//
//   ① back-and-forth：名单停了拆解 → 表下面那颗按钮灰着、旁边一句话，导出 MP4 照常；名单改回来 → 不用重开，按钮又能点。
//      Mac 上「去剪映接着改」同一份名单、同一句话。请求里没有能认出是谁的东西。
//   ② written-wrong：停着的时候名单被写坏 → 当没停，软件照常。
//   ③ strange-names：名单里有这一版不认识的名字、不认识的字段 → 不认识的跳过，认识的照停。
//   ④ offline：断网。没取到过 → 照常用；停着的时候断网重开 → 一天之内还记得停着，软件照常打开。
//   ⑤ broken-on-disk：存着的那份坏了又断网 → 当没停；联上网照样停得住。
//   ⑥ never-answers：名单地址接了电话不说话 → 项目照常打开、能点；和不取名单比，开到能用各花多久。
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
import { canvasFitView } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { buildWorld } from './_world.mjs'

const argValue = (flag, fallback) => { const index = process.argv.indexOf(flag); return index > 0 ? process.argv[index + 1] : fallback }
const realClock = process.argv.includes('--real-clock')
const only = realClock ? 'back-and-forth' : argValue('--only', '')
const locale = argValue('--locale', 'zh-CN')
const scheme = argValue('--scheme', 'light')
const tag = `${locale === 'en' ? 'en' : 'zh'}-${scheme}`
const evidence = walkEvidenceDir({ checkouts: [repoRoot] })
const SENTENCE = uiText(locale, 'common.featurePaused')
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
const listOf = (...pausedFeatures) => JSON.stringify({ pausedFeatures, heldUpdates: [] })

function makeWorld() {
  const world = buildWorld({
    projects: [],
    catalog: {
      vendors: [{ key: 'vision-fixture', name: 'Local Fixture', enabled: true, authType: 'none', providerKind: 'openai-compatible', baseUrlHint: 'http://127.0.0.1:1' }],
      models: [{ vendorKey: 'vision-fixture', modelKey: 'vision-fixture', label: 'Vision Fixture', labelZh: 'Vision Fixture', labelEn: 'Vision Fixture', kind: 'text', enabled: true, meta: { supportsImageInput: true }, selectable: true }],
    },
  })
  const root = path.join(world.projectsDir, ID)
  fs.mkdirSync(path.join(root, '.nomi'), { recursive: true })
  const title = locale === 'en' ? 'Rainy street' : '雨夜街口'
  const url = `nomi-local://asset/${ID}/assets/imported/none.mp4`
  const table = {
    schemaVersion: 1, source: { kind: 'deconstruction', sourceNodeId: 'src-video', title, status: 'idle', durationSeconds: 6 },
    columnSetId: 'facts',
    columns: ['shotSize', 'motion', 'visual', 'dialogue', 'onScreenText', 'mood'].map((columnId, order) => ({ columnId, kind: 'builtin', labelKey: columnId, order, visible: true })),
    rows: [], view: { selectedRowIds: [], density: 'full' }, revision: 1, updatedAt: new Date().toISOString(),
  }
  const nodes = [
    { id: 'src-video', kind: 'video', categoryId: 'shots', prompt: '', title, position: { x: 120, y: 160 }, size: { width: 300, height: 170 }, status: 'success', result: { id: 'r', type: 'video', url, createdAt: 1, durationSeconds: 6 }, meta: {} },
    { id: 'table', kind: 'shot_table', categoryId: 'shots', prompt: '', title, position: { x: 520, y: 120 }, size: { width: 760, height: 300 }, status: 'success', meta: { shotTable: table } },
  ]
  const clip = { id: 'c0', type: 'video', sourceNodeId: 'src-video', label: title, url, startFrame: 0, endFrame: 60, frameCount: 180, offsetStartFrame: 0, offsetEndFrame: 120 }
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
  await win.locator('[data-testid="shot-table-node"] header').first().click({ position: { x: 200, y: 20 } })
  const button = win.locator('[data-testid="shot-table-restart-deconstruction"]')
  await expectVisible(button, '表下面有「拆解」这颗按钮')
  return { ...run, win, button, composer: win.locator('[data-shot-table-composer="deconstruct"]'), note: win.locator('[data-testid="shot-table-paused"]'), exportButton: win.locator('[data-shell-export]'), readyMs }
}

async function expectPaused(page, why) {
  await expect(page.button, why).toBeDisabled({ timeout: NEXT_ROUND })
  await expect(page.note).toHaveText(SENTENCE)
  await expect(page.exportButton, '没停的导出照常能点').toBeEnabled()
  ok(`${why}：拆解灰着，写着「${SENTENCE}」；导出照常能点`)
}
async function expectUsable(page, why) {
  await expect(page.button, why).toBeEnabled({ timeout: NEXT_ROUND })
  await expect(page.composer, '那句话也收掉了').not.toContainText(SENTENCE)
  await expect(page.exportButton).toBeEnabled()
  ok(`${why}：拆解能点，没有那句话；导出照常能点`)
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
  const made = makeWorld()
  const open = async ({ list = true } = {}) => { const page = await openTable(made, list ? site.url : undefined); pages.push(page); return page }
  try {
    facts.scenes[name] = (await steps({ site, made, open })) ?? {}
  } catch (error) {
    await pages.at(-1)?.win.screenshot({ path: path.join(evidence, `FAIL-${name}-${tag}.png`) }).catch(() => {})
    throw error
  } finally {
    for (const page of pages) await page.shutdown().catch(() => {})
    await site.close()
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
  if (process.platform === 'darwin') {
    await page.win.locator('[data-shell-export-more]').click()
    const jianying = page.win.getByRole('menuitem').filter({ hasText: uiText(locale, 'timelinePreview.jianying.continue') })
    await expect(jianying).toContainText(SENTENCE)
    await expect(jianying).toBeDisabled()
    await expect(page.win.getByRole('menuitem').first(), '导出 MP4 那一行没停').toBeEnabled()
    ok('导出菜单里剪映那一行同一句话，导出 MP4 照常')
    await shot(page, '3-export-menu')
    await page.win.keyboard.press('Escape')
  }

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
fs.writeFileSync(path.join(evidence, `facts-${tag}${realClock ? '-real-clock' : ''}.json`), JSON.stringify({ ...facts, checks }, null, 2))
console.log(`\n${checks} 条都过（${tag}），证据：${evidence}`)
