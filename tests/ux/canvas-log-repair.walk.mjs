#!/usr/bin/env node
// 真实用户任务：项目被 0.25.0 / 0.25.1 弄坏了（图不显示，电话、邮箱变成 «redacted»），升级后打开，接着做完。
//
// 夹具是真 0.25.1 在真窗口里弄坏的两个项目（tests/fixtures/old-user-data/projects/v0.25.1-canvas-log-damage*）。
// 前四段把坏的那份盖到备份上，走「连备份也坏了」这条最难的路：图按素材编号找回，字和卡上的参考地址找不回。
//   ① open   打开：四张导入的图都显示；提醒说几张卡、叫什么；不点就关，项目文件和备份逐字节不变。
//   ② next   在创作页点「下一张」也带回画布，连点三次依次到三张卡；补好第二张再点不再去它；全补完提醒消失，再打开不再说。
//   ③ refs   参考放满 16 张、其中两张坏：点生成一次请求都不发，卡上说参考素材有问题、请换一张；删掉一张再点，拦的是另一张；都换好以后下单 1 次，发出去 16 张真文件。
//   ④ en     英文、最窄窗口：提醒整句看得全；点生成同样停下，说参考素材有问题。
//   ⑤ edits  裁剪、旋转、翻转、切四格、总览图各显示自己那张；画板丢了，画好的成图和放进去的图都还在素材里，成图拖回画布就显示。
// 本机假 APIMart、关外网、假密钥，一笔都不花。0.30.0 随修补一起删。
//
// 用法：pnpm run build && node tests/ux/canvas-log-repair.walk.mjs [--only open,refs] [--out <目录>]
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { renderCodeWordPng } from './_agentImageInputScore.mjs'
import { clickOrFail, expect, expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import { bringNodeIntoView, panCanvasUntilInside } from './_canvasHit.mjs'
import { uploadThroughPlus } from './_composerPlus.mjs'
import { closeNomiApp, launchNomiApp, repoRoot } from './_launchApp.mjs'
import { startFakeApimartServer, writeFakeApimartCatalog } from './_mcpL2Fixture.mjs'
import { canvasFitView, canvasSetZoomPercent, canvasZoomStep, openRailDrawer, selectedNodeComposer, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { seedOldUserData } from './_world.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null
const outDir = walkEvidenceDir()
const root = makeTempDir('nomi-canvas-log-repair-')
const vendor = await startFakeApimartServer()
const LONG = stationTimeout({ operations: 4 })
const WIDE = { width: 1440, height: 900 }
const POSTER = '开场海报', SCENE = '第三集 第十二场 老仓库对峙 反打特写 雨夜加长版', CREDITS = '片尾字幕'
/** GPT Image 2.6 一次最多收 16 张参考。 */
const MOST = 16
const PLACEHOLDER = /<path>|«redacted»|lost-by-0\.25/

/** 一台老用户的机器：真弄坏的项目 + 一把假 APIMart 密钥。backupToo：备份也坏了。 */
function machine(name, project, { backupToo }) {
  const world = seedOldUserData(`projects/v0.25.1-${project}`, { rootDir: path.join(root, name) })
  writeFakeApimartCatalog(world.settingsDir, world.userDataDir, vendor.origin)
  const nomi = path.join(world.projectsDir, project, '.nomi')
  const files = ['project.json', 'project.backup.json'].map((file) => path.join(nomi, file))
  if (backupToo) fs.copyFileSync(files[0], files[1])
  const read = () => JSON.parse(fs.readFileSync(files[0], 'utf8'))
  const nodes = () => read().payload.generationCanvas.nodes
  const idOf = (title) => {
    const node = nodes().find((item) => item.kind === 'image' && item.title === title)
    if (!node) throw new Error(`夹具里没有叫「${title}」的图片卡`)
    return node.id
  }
  return { name, world, nodes, idOf, projectId: read().id, digest: () => files.map((file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')) }
}

async function openProject(m, { locale = 'zh-CN', size = WIDE } = {}) {
  const { app, win } = await launchNomiApp({
    name: `canvas-log-repair-${m.name}`, world: m.world, viewportSize: size, settleMs: 0, syntheticCredentialStorage: true,
    mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
    env: {
      NOMI_TEST_NETWORK_GUARD: '1', NOMI_DISABLE_AUTO_UPDATE: '1', NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: vendor.origin,
      NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify([{ from: 'https://api.apimart.ai', to: vendor.origin }]),
    },
    initialLocalStorage: {
      'nomi:locale:v1': locale, 'nomi-color-scheme': 'light',
      'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen',
    },
    args: ['--no-proxy-server'],
  })
  await clickOrFail(win.locator(`[data-project-card][data-project-id="${m.projectId}"]`), '打开被弄坏的项目', { timeout: LONG })
  await switchWorkspace(win, 'generation')
  const composer = selectedNodeComposer(win)
  const page = {
    app, win, composer,
    shot: (name) => screenshotSettled(win, { path: path.join(outDir, `${m.name}-${name}.png`) }),
    card: (id) => win.locator(`.react-flow__node [data-node-id="${id}"]`).first(),
    notice: win.locator('.mantine-Notification-root').filter({ hasText: '«redacted»' }),
    next: async () => clickOrFail(page.notice.getByRole('button', { name: uiText(locale, 'studio.lostTextNext'), exact: true }), '点「下一张」'),
    expectNotice: (count, names) => expect(page.notice, `提醒说 ${count} 张卡`).toHaveText(new RegExp(escape(uiTextWith(locale, 'studio.lostText', { count, names: names.map(short).join(uiText(locale, 'studio.lostTextNameSeparator')) }))), { timeout: LONG }),
    /** 被带到的那张卡：选中了，而且整张在窗口里。 */
    expectAt: async (id, label) => {
      await expect(win.locator('.react-flow__node.selected [data-node-id]').first(), label).toHaveAttribute('data-node-id', id)
      await expect(page.card(id), `${label}：整张在窗口里`).toBeInViewport({ ratio: 0.99 })
    },
    pick: async (id) => {
      await win.keyboard.press('Escape')
      await clickOrFail(page.card(id), '选中这张卡', { position: { x: 14, y: 14 } })
      await expect(composer, '生成框出来了').toBeVisible()
    },
    write: (text) => composer.locator('[data-prompt-box] [contenteditable="true"]').first().fill(text),
  }
  return page
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** 提醒里的名字最多 20 个字，多了省略。 */
const short = (name) => (Array.from(name).length > 20 ? `${Array.from(name).slice(0, 20).join('')}…` : name)
const loaded = (img) => img.evaluateAll((all) => all.length > 0 && all.every((item) => item.complete && item.naturalWidth > 0))
const posts = () => vendor.hits.filter((hit) => hit.method === 'POST' && /\/generations$/.test(hit.url))
const sent = () => vendor.hits.filter((hit) => hit.method === 'POST')

/** 参考区：几格、哪几格加载不出来；放一张、删掉第一张坏的。 */
function references(page) {
  const tiles = page.composer.locator('[data-reference-row] [data-asset-tile]')
  const broken = () => tiles.evaluateAll((all) => all.flatMap((tile, index) => {
    const img = tile.querySelector('img')
    return img?.complete && img.naturalWidth > 0 ? [] : [index]
  }))
  return {
    tiles, broken,
    add: async (word) => {
      const count = await tiles.count()
      await uploadThroughPlus(page.composer, { name: `${word}.png`, mimeType: 'image/png', buffer: renderCodeWordPng(word).png }, '点「添加参考」')
      await expect(tiles, `${word} 进了参考区`).toHaveCount(count + 1, { timeout: LONG })
      await expect(page.composer, '放完一张，生成框还在').toBeVisible()
    },
    removeBroken: async () => {
      const count = await tiles.count(), [first] = await broken(), tile = tiles.nth(first)
      await tile.hover()
      await clickOrFail(tile.locator('xpath=ancestor-or-self::*[.//*[@data-asset-tile-remove]][1]').locator('[data-asset-tile-remove]').first(), '删掉坏的那张')
      await expect(tiles, '删掉一张').toHaveCount(count - 1)
    },
  }
}
/** 参考坏了被拦下：卡上说参考素材有问题、没发出去、请换一张。返回技术详情里写的是哪个文件。 */
async function expectRefused(page, m, id, locale, label, previous = '') {
  for (const part of ['reason', 'hint']) await expect(page.card(id), label).toContainText(uiText(locale, `generationCommon.observability.error.assetInvalid.${part}`), { timeout: LONG })
  const file = () => m.nodes().find((node) => node.id === id).error?.match(/lost-by-0\.25\/[\w./-]+/)?.[0] ?? previous
  await expect.poll(file, { message: `${label}：说得出是哪个文件`, timeout: LONG }).not.toBe(previous)
  return file()
}
/** 拍失败卡：放到 100%，挪到右上角那条提醒的左边，标题行里的报错整句露出来。 */
async function shootFailure(page, id, label) {
  const card = page.card(id)
  await bringNodeIntoView(page.win, card, { refit: () => canvasFitView(page.win), label: '失败的卡' })
  await canvasSetZoomPercent(page.win, 100)
  const moved = await panCanvasUntilInside(page.win, card, { margin: { top: 100, right: 380, bottom: 260 } })
  expect(moved.ok, `失败的卡挪到提醒左边 ${JSON.stringify(moved)}`).toBe(true)
  await page.shot(label)
  await expect(card.locator('[data-generation-message]'), '报错那句整句在画面里').toBeInViewport({ ratio: 1 })
}
const generate = (page) => clickOrFail(page.composer.locator('[data-bar-segment="generate"]').first(), '点生成')
/** 生成框比窗口高时，创作者会缩小画布再点；这里照做。 */
async function showWholeComposer(page) {
  for (let step = 0; step < 6; step += 1) {
    const box = await page.composer.boundingBox()
    if (box && box.y + box.height < WIDE.height - 50) return
    await canvasZoomStep(page.win, 'out')
  }
}

const scenes = {
  async open() {
    const m = machine('open', 'canvas-log-damage', { backupToo: true }), before = m.digest()
    const page = await openProject(m)
    await page.expectNotice(3, [POSTER, SCENE, CREDITS])
    await canvasFitView(page.win)
    const imported = m.nodes().filter((node) => node.kind === 'asset')
    if (imported.length !== 4) throw new Error(`夹具该有 4 张导入的图，现在 ${imported.length} 张`)
    for (const node of imported) await expect.poll(() => loaded(page.card(node.id).locator('img')), { message: `导入的图「${node.title}」显示出来`, timeout: LONG }).toBe(true)
    await page.shot('画布')
    await closeNomiApp(page.app)
    expect(m.digest(), '只打开不改：项目文件和备份逐字节不变').toEqual(before)
  },

  async next() {
    const m = machine('next', 'canvas-log-damage', { backupToo: true })
    const [poster, scene, credits] = [POSTER, SCENE, CREDITS].map(m.idOf)
    let page = await openProject(m)
    await switchWorkspace(page.win, 'creation')
    await page.shot('创作页的提醒')
    for (const [index, id] of [poster, scene, credits].entries()) {
      await page.next()
      await page.expectAt(id, `第 ${index + 1} 下`)
      await page.shot(`第${index + 1}下`)
    }
    for (const id of [poster, scene]) {
      await page.next()
      await page.expectAt(id, '走完一圈从头再来')
    }
    await page.write('路演海报 预约 13900139000')
    await page.expectNotice(2, [POSTER, CREDITS])
    await page.shot('补好第二张')
    for (const id of [credits, poster, credits]) {
      await page.next()
      await page.expectAt(id, '补好的那张不再去')
    }
    const proof = await proveProbe(page.notice, '没补完时提醒在')
    await page.write('片尾字幕 商务合作 team@example.com')
    await page.expectNotice(1, [POSTER])
    await page.next()
    await page.expectAt(poster, '只剩一张，也带过去')
    await page.write('海报底部写 联系电话 13800138000')
    await expectAbsent(page.notice, { provenBy: proof, message: '全补完，提醒自己消失' })
    await expect.poll(() => m.nodes().find((node) => node.id === credits).prompt, { message: '补好的字存进项目', timeout: LONG }).toContain('team@example.com')
    await closeNomiApp(page.app)
    const saved = m.nodes()
    expect(JSON.stringify(saved.map((node) => [node.title, node.prompt, node.result?.url])), '存下来的是补好的字和真图地址').not.toMatch(PLACEHOLDER)
    page = await openProject(m)
    await expect(page.card(poster), '再打开，画布出来了').toBeVisible({ timeout: LONG })
    await expectAbsent(page.notice, { provenBy: proof, message: '再打开不再提醒' })
    await closeNomiApp(page.app)
  },

  async refs() {
    const m = machine('refs', 'canvas-log-damage', { backupToo: true }), poster = m.idOf(POSTER)
    const page = await openProject(m), refs = references(page)
    await canvasFitView(page.win)
    await page.pick(poster)
    await page.write('码头夜景海报')
    await showWholeComposer(page)
    await expect(refs.tiles, '一张连线的、两张卡上的').toHaveCount(3)
    await expect.poll(refs.broken, { message: '卡上那两张加载不出来，连线那张好的', timeout: LONG }).toHaveLength(2)
    await page.shot('参考区-两张坏')
    await page.composer.screenshot({ path: path.join(outDir, 'refs-参考区-两张坏-近看.png') })
    for (let index = 3; index < MOST; index += 1) await refs.add(String(100 + index))
    await page.shot('放满')

    await generate(page)
    const first = await expectRefused(page, m, poster, 'zh-CN', '两张坏：停下')
    await shootFailure(page, poster, '两张坏点生成')
    await showWholeComposer(page)
    await refs.removeBroken()
    await generate(page)
    await expectRefused(page, m, poster, 'zh-CN', '还剩一张坏：又停下，说的是另一张', first)
    expect(sent().map((hit) => hit.url), '坏着的时候一次请求都没发').toEqual([])

    await refs.removeBroken()
    for (const word of ['201', '202']) await refs.add(word)
    await expect(refs.tiles).toHaveCount(MOST)
    await expect.poll(refs.broken, { message: '没有坏的了', timeout: LONG }).toEqual([])
    await generate(page)
    await expect.poll(() => posts().length, { message: '补好以后下单', timeout: LONG }).toBe(1)
    const body = posts()[0].body
    const urls = JSON.parse(body).image_urls
    const uploads = new Map(vendor.uploads.map((bytes, index) => [`${vendor.origin}/fixture/upload-${index}.png`, bytes]))
    expect(urls, '发出去 16 张参考').toHaveLength(MOST)
    expect(new Set(urls).size, '16 张不重复').toBe(MOST)
    expect(urls.every((url) => uploads.get(url)?.length > 0), '每张参考都对应本次上传的真文件').toBe(true)
    expect(body, '发出去的没有占位地址').not.toMatch(PLACEHOLDER)
    await expect.poll(() => m.nodes().find((node) => node.id === poster).status, { message: '出图了', timeout: stationTimeout({ operations: 8 }) }).toBe('success')
    expect(posts(), '只下单 1 次').toHaveLength(1)
    await page.shot('补好出图')
    await closeNomiApp(page.app)
  },

  async en() {
    const m = machine('en', 'canvas-log-damage', { backupToo: true }), poster = m.idOf(POSTER)
    const page = await openProject(m, { locale: 'en' })
    await page.expectNotice(3, [POSTER, SCENE, CREDITS])
    const resize = async ([width, height]) => {
      await page.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height])
      await page.win.setViewportSize({ width, height })
    }
    await resize(await page.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize()))
    await expect(page.notice, '最窄窗口：提醒整块在窗口里').toBeInViewport({ ratio: 1 })
    expect(await page.notice.evaluate((element) => [...element.querySelectorAll('*')].some((item) => item.scrollHeight > item.clientHeight + 1 && ['auto', 'scroll', 'hidden'].includes(getComputedStyle(item).overflowY))), '提醒整句看得全，不滚动不截断').toBe(false)
    await page.shot('最窄')
    await page.next()
    await page.expectAt(poster, '英文按钮也带到第一张')
    await resize([WIDE.width, WIDE.height])
    await page.pick(poster)
    await page.write('Harbor at night')
    await showWholeComposer(page)
    await generate(page)
    await expectRefused(page, m, poster, 'en', '英文同样停下')
    expect(sent().map((hit) => hit.url), '一次请求都没发').toEqual([])
    await shootFailure(page, poster, '点生成')
    await closeNomiApp(page.app)
  },

  async edits() {
    const m = machine('edits', 'canvas-log-damage-edits', { backupToo: false })
    const page = await openProject(m)
    await canvasFitView(page.win)
    const made = m.nodes().filter((node) => node.result && node.kind !== 'whiteboard')
    if (made.length !== 8) throw new Error(`夹具该有 8 张改出来的图，现在 ${made.length} 张`)
    for (const node of made) await expect.poll(() => loaded(page.card(node.id).locator('img')), { message: `「${node.title}」显示出来`, timeout: LONG }).toBe(true)
    await page.shot('画布')
    await openRailDrawer(page.win, 'assets')
    // 名字在不算：图要真的画出来，拖回画布才用得上。
    const images = page.win.locator('[data-shell-drawer="assets"] img')
    for (const [name, what] of [['nomi-whiteboard-', '画板的成图'], ['extra', '放进画板的图']]) {
      await expect.poll(() => loaded(images.and(page.win.locator(`[src*="${name}"]`))), { message: `${what}还在素材里`, timeout: LONG }).toBe(true)
    }
    await expect.poll(() => loaded(images), { message: '素材里没有一张加载失败', timeout: LONG }).toBe(true)
    await page.shot('素材')
    const cards = page.win.locator('.react-flow__node [data-node-id]')
    const before = await cards.evaluateAll((all) => all.map((card) => card.dataset.nodeId))
    const pane = page.win.locator('.react-flow__pane').first()
    const box = await pane.boundingBox()
    await page.win.locator('[data-shell-drawer="assets"] [role="button"][aria-label^="nomi-whiteboard-"]').dragTo(pane, { targetPosition: { x: box.width * 0.8, y: box.height * 0.75 } })
    const added = () => cards.evaluateAll((all, known) => all.map((card) => card.dataset.nodeId).filter((id) => !known.includes(id)), before)
    await expect.poll(async () => (await added()).length, { message: '画板的成图拖回画布，多一张卡', timeout: LONG }).toBe(1)
    const [id] = await added()
    await expect.poll(() => loaded(page.card(id).locator('img')), { message: '拖回来的那张显示出来', timeout: LONG }).toBe(true)
    await page.shot('拖回画布')
    await closeNomiApp(page.app)
  },
}

const failures = []
for (const [name, walk] of Object.entries(scenes)) {
  if (only && !only.includes(name)) continue
  vendor.hits.length = 0
  try {
    await walk()
    console.log(`✓ ${name}`)
  } catch (error) {
    failures.push(name)
    console.error(`✗ ${name}：${error instanceof Error ? error.stack : error}`)
  }
}
await vendor.close()
cleanupTestTemp(root)
console.log(`截图：${outDir}`)
if (failures.length) {
  console.error(`没过：${failures.join('、')}`)
  process.exit(1)
}
process.exit(0)
