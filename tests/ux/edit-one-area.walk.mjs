// 「改一块」真窗口走查（方向检查 docs/engineering/direction-checks/2026-12-27-edit-one-area.md）。
//
// 真实条件：隔离资料 + 本机构建的 Electron + 回环假 APIMart；网络守卫开着，零花费、不碰钥匙。中文浅色、英文深色各走一轮。
//   box      改图 ▾ 第一行「改一块」→ 画布一像素不动 → 在图上拖一块 → 光标落进写字框；放大画布、换窗口大小，框还圈着图上同一块。
//   send     写一句，点一下就出：供应商收到 1 次改图，第一张图是眼前这一版，圈图和它一样大、圈住的就是那一块。
//   compare  原位多一版；按住看改之前、松手回来；一下退回，再一下换回来。
//   swap     正在改时把主图换成第 1 版：新的一版进历史，主图还是他后来选的那张。
//   offline  断网：一次都没建成，框和那句话都在；网回来再点一下就出。
//   whole    关掉「改一块」，照平常整张改：发得出去，请求里没有圈图。
//
// 用法：pnpm run build && node tests/ux/edit-one-area.walk.mjs [--out /仓库外目录]
//   NOMI_AREA_WALK_RUN=zh-light|en-dark 只走一轮；NOMI_AREA_WALK_IMAGES=图1.png,图2.png… 假供应商按次序回这几张（看截图用真片帧）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import { PNG } from 'pngjs'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { exitIfWalkSkipped, launchNomiApp } from './_launchApp.mjs'
import { clickOrFail, expectAbsent, expectVisible, proveProbe, screenshotSettled } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { expectCanvasViewportHeld, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { canvasZoomStep, collapseAgentPanel, createBlankProject, ensureAgentPanelOpen, selectOrAddCanvasNode, selectedNodeComposer, switchWorkspace } from './_shell.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { buildPng, encryptFixtureKey, startFakeApimartServer } from './_mcpL2Fixture.mjs'
import { resizeWindow } from './_timelineProject.mjs'
import { buildWorld } from './_world.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const OUT = walkEvidenceDir()
fs.mkdirSync(OUT, { recursive: true })
const SIZE = { width: 1440, height: 900 }
const LONG = stationTimeout({ operations: 6 })
const IMAGE_CREATE = '/v1/images/generations'
const ALL_RUNS = { 'zh-light': { locale: 'zh-CN', scheme: 'light' }, 'en-dark': { locale: 'en', scheme: 'dark' } }
const RUNS = process.env.NOMI_AREA_WALK_RUN ? [ALL_RUNS[process.env.NOMI_AREA_WALK_RUN]] : Object.values(ALL_RUNS)
assert(RUNS.every(Boolean), `NOMI_AREA_WALK_RUN 只认 ${Object.keys(ALL_RUNS).join(' / ')}`)
/** 每次出图回一张颜色不同的 480 × 832：主图换没换、对比看到的是哪一版，读地址和画面都分得清。 */
const IMAGES = process.env.NOMI_AREA_WALK_IMAGES
  ? process.env.NOMI_AREA_WALK_IMAGES.split(',').map((file) => fs.readFileSync(file.trim()))
  : [[150, 160, 170], [190, 120, 110], [110, 150, 190], [120, 170, 120], [180, 160, 110]].map((rgb) => buildPng(480, 832, [...rgb, 255]))
/** 在图上拖的那一块（占图的几分之几）。 */
const DRAG = { x: 0.25, y: 0.35, width: 0.45, height: 0.2 }
const SAID = { 'zh-CN': '杯子换成红的', en: 'Make the cup red' }

const summary = []
let failed = false
const near = (actual, expected, tolerance, label) => assert(Math.abs(actual - expected) <= tolerance, `${label}：${actual} 离 ${expected} 超过 ${tolerance}`)

function buildAreaWorld() {
  const rootDir = makeTempDir('nomi-area-walk-root-')
  const userDataDir = path.join(rootDir, 'user-data')
  fs.mkdirSync(userDataDir, { recursive: true })
  const now = new Date().toISOString()
  const record = { vendorKey: 'apimart', apiKey: encryptFixtureKey(userDataDir), enc: 'safeStorage', enabled: true, createdAt: now, updatedAt: now }
  return buildWorld({ rootDir, projects: [], encryptedApiKeys: { apimart: record } })
}

const launch = (world, run, fake) => launchNomiApp({
  name: `edit-one-area-${run.locale}-${run.scheme}`,
  world,
  capabilityDir: path.join(world.rootDir, 'capability'),
  viewportSize: SIZE,
  syntheticCredentialStorage: true,
  mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
  initialLocalStorage: {
    'nomi:locale:v1': run.locale, 'nomi-color-scheme': run.scheme, 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen',
  },
  env: {
    NO_PROXY: '127.0.0.1,localhost',
    NOMI_TEST_NETWORK_GUARD: '1', NOMI_WALK_ALLOW_ORIGINS: '', NOMI_TEST_NETWORK_FIXTURE_ORIGINS: '',
    NOMI_WALK_NET_LOG: path.join(OUT, `network.${run.locale}.${run.scheme}.jsonl`), NOMI_DISABLE_AUTO_UPDATE: '1',
    NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify([{ from: 'https://api.apimart.ai', to: fake.origin }]),
    NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: fake.origin,
  },
}).catch(exitIfWalkSkipped)

/** 圈图里画了东西的那一片（红线、白块或挖空的那块），占整张的几分之几。 */
function paintedArea(bytes) {
  const png = PNG.sync.read(bytes)
  const at = (x, y) => { const i = (y * png.width + x) * 4; return [...png.data.subarray(i, i + 4)].join(',') }
  const ground = at(0, 0)
  let [left, top, right, bottom] = [png.width, png.height, -1, -1]
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      if (at(x, y) === ground) continue
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
    }
  }
  assert(right >= 0, '圈图上什么都没画')
  return { width: png.width, height: png.height, left: left / png.width, top: top / png.height, right: (right + 1) / png.width, bottom: (bottom + 1) / png.height }
}

for (const run of RUNS) {
  const { locale, scheme } = run
  const T = (key, values) => (values ? uiTextWith(locale, `generationCommon.regionEdit.${key}`, values) : uiText(locale, `generationCommon.regionEdit.${key}`))
  let shotIndex = 0
  const fake = await startFakeApimartServer({ pendingPolls: 1, resultImages: IMAGES })
  const world = buildAreaWorld()
  const { app, win } = await launch(world, run, fake)
  const snap = (name) => screenshotSettled(win, { path: path.join(OUT, `${String(++shotIndex).padStart(2, '0')}-${name}.${locale}.${scheme}.png`) })
  const station = async (name, fn) => {
    const started = Date.now()
    try {
      await fn()
      summary.push({ run: `${locale}-${scheme}`, station: name, ok: true, ms: Date.now() - started })
      console.log(`✓ ${locale}/${scheme} ${name}`)
    } catch (error) {
      const why = String(error?.message || error).split('\n').slice(0, 8).join('\n')
      summary.push({ run: `${locale}-${scheme}`, station: name, ok: false, ms: Date.now() - started, error: why })
      console.log(`✗ ${locale}/${scheme} ${name}\n${why}`)
      throw error
    }
  }
  const creates = () => fake.created.filter((item) => item.url === IMAGE_CREATE)
  const uploadOf = (url) => fake.uploads[Number(/\/fixture\/upload-(\d+)\.png$/.exec(url)?.[1] ?? -1)]
  let nodeId = ''
  const card = () => win.locator(`.react-flow__node[data-id="${nodeId}"]`).first()
  const strip = (kind) => win.locator(`[data-region-strip="${kind}"]:visible`).first()
  const composer = () => win.locator('[data-region-composer]:visible').first()
  const textBox = () => composer().locator('[data-region-text]')
  const sendKey = () => composer().getByRole('button', { name: T('send'), exact: true })
  const box = () => card().locator('[data-region-box]').first()
  const press = (action) => clickOrFail(win.locator(`[data-toolbar-action="${action}"]:visible`).first(), action)
  /** 存盘里这张卡：主图是谁、历史里有谁（按出图先后数第几张）。 */
  const saved = async () => win.evaluate(async (id) => {
    const projectId = decodeURIComponent(location.href.match(/projectId=([^&#]+)/)?.[1] || '')
    const project = await window.nomiDesktop.projects.readAsync(projectId)
    const node = project.payload.generationCanvas.nodes.find((item) => item.id === id)
    return { main: node?.result?.url ?? '', count: new Set([node?.result, ...(node?.history ?? [])].filter(Boolean).map((item) => item.url)).size, prompt: node?.prompt ?? '' }
  }, nodeId)
  /** 框此刻圈着图上哪一块：按图在屏幕上的位置换算，画布怎么缩、窗口多大都该是同一块。 */
  const boxOnPicture = async () => {
    const [frame, picture] = await Promise.all([box().boundingBox(), card().locator('[data-crop-stage="true"]').first().boundingBox()])
    assert(frame && picture, '框和图都要在屏幕上')
    return { x: (frame.x - picture.x) / picture.width, y: (frame.y - picture.y) / picture.height, width: frame.width / picture.width, height: frame.height / picture.height }
  }
  const expectBoxAt = async (expected, label) => {
    const actual = await boxOnPicture()
    for (const key of ['x', 'y', 'width', 'height']) near(actual[key], expected[key], 0.012, `${label} · 框的 ${key}`)
  }
  const drag = async (rect) => {
    const picture = await card().locator('[data-crop-stage="true"]').first().boundingBox()
    const at = (fx, fy) => [picture.x + picture.width * fx, picture.y + picture.height * fy]
    await win.mouse.move(...at(rect.x, rect.y))
    await win.mouse.down()
    for (let step = 1; step <= 6; step += 1) await win.mouse.move(...at(rect.x + (rect.width * step) / 6, rect.y + (rect.height * step) / 6))
    await win.mouse.up()
    await expectVisible(box(), '拖完图上有框')
  }
  const openRegionEdit = async () => {
    await clickOrFail(win.locator('[data-toolbar-action-menu="refine"]:visible').first(), '改图 ▾')
    const row = win.locator('[data-toolbar-action="region-edit"]:visible').first()
    await expectVisible(row, '改图菜单里有「改一块」')
    return row
  }

  try {
    await createBlankProject(win)
    await switchWorkspace(win, 'generation')
    await ensureAgentPanelOpen(win, 'open the Agent once')
    await collapseAgentPanel(win)
    await selectOrAddCanvasNode(win, 'image', 'add the image card')
    nodeId = await selectedNodeComposer(win).evaluate((element) => element.closest('.react-flow__node')?.getAttribute('data-id') ?? '')
    assert(nodeId, '新卡有号')
    await selectedNodeComposer(win).locator('[data-prompt-box] .ProseMirror').first().fill(locale === 'en' ? 'A rainy street at night, a woman holding an umbrella' : '雨夜街口，一个女人撑着伞')
    await clickOrFail(selectedNodeComposer(win).locator('button[data-bar-segment="generate"]').first(), '出第一张')
    await expect.poll(async () => (await saved()).count, { message: '第一张图落在卡上', timeout: LONG }).toBe(1)
    const first = (await saved()).main

    await station('box', async () => {
      await win.locator('[data-node-composer-footer]:visible').first().waitFor()
      const row = await openRegionEdit()
      const top = await win.locator('[role="menuitem"]:visible').first().getAttribute('data-toolbar-action')
      assert.equal(top, 'region-edit', '「改一块」在改图菜单最上面')
      await snap('refine-menu')
      const before = await waitForCanvasViewportSettled(win)
      await clickOrFail(row, '改一块')
      await expect(strip('draw')).toContainText(T('drag'))
      await expect(sendKey(), '还没框，发不出去').toBeDisabled()
      await expectCanvasViewportHeld(win, before, '点「改一块」画布不许自己动')
      await snap('open')
      await drag(DRAG)
      await expectCanvasViewportHeld(win, before, '拖完框画布不许自己动')
      await expect(textBox(), '框好光标就在写字框里').toBeFocused()
      await expectBoxAt(DRAG, '刚拖完')
      await expect(sendKey(), '还没写，发不出去').toBeDisabled()
      await win.keyboard.type(SAID[locale])
      await expect(sendKey()).toBeEnabled()
      await expect(composer(), '点之前就看得见').toContainText(T('outsideMayShift'))
      await snap('boxed')
      await canvasZoomStep(win, 'in', '放大画布')
      await waitForCanvasViewportSettled(win)
      await expectBoxAt(DRAG, '放大画布以后')
      await snap('zoomed-in')
      await canvasZoomStep(win, 'out', '缩回来')
      await resizeWindow(app, win, 1180, 760)
      await waitForCanvasViewportSettled(win)
      await expectBoxAt(DRAG, '换窗口大小以后')
      await snap('smaller-window')
      await resizeWindow(app, win, SIZE.width, SIZE.height)
      await waitForCanvasViewportSettled(win)
      await expect(textBox(), '那句话还在').toHaveValue(SAID[locale])
    })

    await station('send', async () => {
      const models = []
      await clickOrFail(composer().getByRole('button', { name: new RegExp(`^${uiText(locale, 'generationCommon.parameters.model')}`) }).first(), '模型')
      const menu = win.locator('[data-nomi-select-dropdown]:visible').first()
      await expectVisible(menu, '模型菜单')
      const more = menu.locator('[data-nomi-select-expand]')
      if (await more.isVisible().catch(() => false)) await clickOrFail(more, '把型号都摊开')
      models.push(...await menu.locator('[data-nomi-select-option-label]').allTextContents())
      await snap('only-these-models')
      assert(models.length > 0 && !models.some((name) => name.trim() === 'GPT Image 2'), `只列能改一块的：${models.join(' / ')}`)
      await win.keyboard.press('Escape')
      await expect(menu).toBeHidden()
      fake.setProcessingHold(true)
      await clickOrFail(sendKey(), '发送这一次改一块')
      await expect.poll(() => creates().length, { message: '供应商收到这一次', timeout: LONG }).toBe(2)
      await expectVisible(strip('running'), '正在改')
      await snap('running')
      const { body } = creates()[1]
      fs.writeFileSync(path.join(OUT, `sent.${locale}.${scheme}.json`), JSON.stringify(body, null, 2))
      const paintKey = ['markup_url', 'mask_url'].find((key) => body[key])
      assert(paintKey, `请求里有圈图：${Object.keys(body).join(', ')}`)
      assert.equal(body.image_urls.length, 1, '只带眼前这一版')
      const [picture, paint] = [uploadOf(body.image_urls[0]), uploadOf(body[paintKey])]
      assert(picture?.equals(IMAGES[0]), '发出去的底图就是眼前这一版')
      fs.writeFileSync(path.join(OUT, `sent-paint.${locale}.${scheme}.png`), paint)
      const area = paintedArea(paint)
      assert.deepEqual([area.width, area.height], [PNG.sync.read(picture).width, PNG.sync.read(picture).height], '圈图和底图一样大')
      near(area.left, DRAG.x, 0.02, '圈图左边'); near(area.right, DRAG.x + DRAG.width, 0.02, '圈图右边')
      near(area.top, DRAG.y, 0.02, '圈图上边'); near(area.bottom, DRAG.y + DRAG.height, 0.02, '圈图下边')
      assert(body.prompt.includes(SAID[locale]), `那句话原样发出去：${body.prompt}`)
      assert.equal(body.n ?? 1, 1, '一次一张')
    })

    await station('compare', async () => {
      fake.setProcessingHold(false)
      await expectVisible(strip('edited'), '改好了', LONG)
      await expect.poll(async () => (await saved()).count, { timeout: LONG }).toBe(2)
      const second = (await saved()).main
      assert.notEqual(second, first, '改好的一版成了主图')
      await snap('edited')
      const peek = win.locator('[data-toolbar-action="region-peek"]:visible').first()
      const old = card().locator('[data-region-before]').first()
      const at = await peek.boundingBox()
      await win.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
      await win.mouse.down()
      await expect(old, '按住看见改之前').toHaveAttribute('data-region-before', 'true')
      await win.waitForTimeout(450)
      await snap('hold-before')
      await win.mouse.up()
      await expect(old, '松手回到改之后').toHaveAttribute('data-region-before', 'false')
      await press('region-back')
      await expect(strip('landed'), '退回以后还能换回来').toContainText(T('landed', { n: 2 }))
      await expect.poll(async () => (await saved()).main, { message: '一下退回旧版' }).toBe(first)
      await snap('went-back')
      await press('region-take')
      await expectVisible(strip('edited'), '换回改好的')
      await expect.poll(async () => (await saved()).main).toBe(second)
      assert.equal(creates().length, 2, '来回换不花钱')
    })

    await station('swap', async () => {
      const second = (await saved()).main
      await drag({ x: 0.3, y: 0.6, width: 0.3, height: 0.2 })
      await textBox().fill(locale === 'en' ? 'Make the coat grey' : '外套换成灰的')
      fake.setProcessingHold(true)
      await clickOrFail(sendKey(), '再改一块')
      await expect.poll(() => creates().length, { timeout: LONG }).toBe(3)
      assert(uploadOf(creates()[2].body.image_urls[0])?.equals(IMAGES[1]), '第二次改的是第 2 版')
      await clickOrFail(card().locator('button[data-version-badge]').first(), '铺开版本')
      const firstCard = win.locator(`[data-version-grid="${nodeId}"] [data-version-card="1"]`).first()
      await firstCard.hover()
      await clickOrFail(firstCard.locator('[data-toolbar-action="set-primary"]').first(), '把第 1 版换成主图')
      await expect.poll(async () => (await saved()).main).toBe(first)
      await clickOrFail(card().locator('button[data-version-badge]').first(), '把版本收回去')
      fake.setProcessingHold(false)
      await expect.poll(async () => (await saved()).count, { message: '新的一版进了历史', timeout: LONG }).toBe(3)
      assert.equal((await saved()).main, first, '不顶掉他后来选的')
      assert.notEqual(second, first)
      await snap('swapped-main')
    })

    await station('offline', async () => {
      if (!(await composer().isVisible().catch(() => false))) {
        await card().locator('.generation-canvas-v2-node').first().click({ position: { x: 8, y: 8 } })
      }
      if (!(await composer().isVisible().catch(() => false))) await clickOrFail(await openRegionEdit(), '再开改一块')
      await drag(DRAG)
      await textBox().fill(SAID[locale])
      await fake.setOffline(true)
      await clickOrFail(sendKey(), '断网时点发送')
      await expectVisible(strip('failed'), '说没改成', LONG)
      await snap('offline')
      await expect(strip('failed')).toContainText(T('offline'))
      assert.equal(creates().length, 3, '一次都没建成')
      await expectBoxAt(DRAG, '断网以后')
      await expect(textBox(), '那句话还在').toHaveValue(SAID[locale])
      await fake.setOffline(false)
      await clickOrFail(sendKey(), '网回来再点一下')
      await expect.poll(async () => (await saved()).count, { message: '网回来就出', timeout: LONG }).toBe(4)
      assert.equal(creates().length, 4, '只多出这一次')
    })

    await station('whole', async () => {
      await expectVisible(strip('edited'), '改好了', LONG)
      const writing = await proveProbe(composer(), '改一块的写字框')
      await press('region-close')
      await expectAbsent(composer(), { provenBy: writing, message: '关掉以后写字框收起' })
      await expectVisible(selectedNodeComposer(win).locator('[data-node-composer-footer]'), '平常那只生成框回来了')
      await clickOrFail(selectedNodeComposer(win).locator('button[data-bar-segment="generate"]').first(), '照平常整张出')
      const confirm = win.locator('[data-spend-confirm-action="confirm"]').first()
      if (await confirm.waitFor({ state: 'visible', timeout: 2500 }).then(() => true, () => false)) await clickOrFail(confirm, '确认')
      await expect.poll(() => creates().length, { timeout: LONG }).toBe(5)
      const { body } = creates()[4]
      assert(!body.markup_url && !body.mask_url, '整张出不带圈图')
      assert(!body.prompt.includes(SAID[locale]), '整张出还是卡上原来那句话')
      await snap('whole')
    })
  } catch (error) {
    failed = true
    if (!summary.some((item) => !item.ok)) {
      summary.push({ run: `${locale}-${scheme}`, station: 'setup', ok: false, error: String(error?.message || error).split('\n').slice(0, 8).join('\n') })
      console.log(`✗ ${locale}/${scheme} setup\n${String(error?.stack || error).split('\n').slice(0, 12).join('\n')}`)
    }
    await screenshotSettled(win, { path: path.join(OUT, `zz-failure.${locale}.${scheme}.png`) }).catch(() => undefined)
  } finally {
    fs.writeFileSync(path.join(OUT, `vendor-requests.${locale}.${scheme}.json`), JSON.stringify(fake.hits.filter((hit) => !hit.url.startsWith('/v1/uploads/')), null, 2))
    await app.close().catch(() => undefined)
    await fake.close()
    world.cleanup?.()
  }
}

fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ out: OUT, stations: summary }, null, 2))
console.log(`证据：${OUT}`)
process.exit(failed ? 1 : 0)
