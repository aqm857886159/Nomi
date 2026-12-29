import process from 'node:process'
import console from 'node:console'
import { Buffer } from 'node:buffer'
import { URL } from 'node:url'
// Browser globals are evaluated inside the active Playwright page.
/* global Blob, DataTransfer, DragEvent, atob, createImageBitmap, devicePixelRatio, document, innerHeight, innerWidth, localStorage, window */
// Installed card 1. Only the original asset, selection and real input are in frame.
// The send button is checked with a trial. No edit is submitted or illustrated.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInstalledCards } from './installed-cards.mjs'

const original = '1192cbe5d2f96d912b799552da467ea1fc25e6e7a7af614063f9b8070ad04be8'
const bounds = [0.38, 0.14, 0.83, 0.82]
const prompts = {
  'zh-CN': '把杯子改成红色，保留底座的灯光',
  en: 'Make the mug red. Keep the light on the base.',
}

function verify(receipt) {
  assert.equal(receipt.paid, false)
  assert.equal(receipt.submitted, false)
  assert.equal(receipt.loopbackHits, 0)
  assert.equal(receipt.catalog.credential, false)
  assert.equal(receipt.catalog.providerVerified, false)
  assert.equal(receipt.sourceSha256, original)
  assert.deepEqual(receipt.before, { history: 1, sha256: original })
  assert.deepEqual(receipt.after, receipt.before)
  assert.equal(receipt.prompt, prompts[receipt.locale])
  assert.equal(receipt.box.length, 4)
  assert(receipt.box.every((value, i) => Math.abs(value - bounds[i]) <= 0.012))
  assert.deepEqual(receipt.capture.pixels, [1440, 900])
  assert.equal(receipt.shots.length, 1)
}

// Keep the app's real image_edit mapping selectable without any API credentials.
// Any HTTP traffic to this local fixture is a failure, even during shutdown.
async function refusalSink() {
  let hits = 0
  const server = createServer((req, res) => {
    hits++
    req.resume()
    res.writeHead(403, { connection: 'close' })
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { address, port } = server.address()
  assert.equal(address, '127.0.0.1')
  return {
    origin: 'http://127.0.0.1:' + port,
    hits: () => hits,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  }
}

async function dropRealFile(page, filePath, point) {
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.setAttribute('data-walk-drop-source', 'true')
    input.style.display = 'none'
    document.body.appendChild(input)
  })
  const source = page.locator('input[data-walk-drop-source="true"]')
  await source.setInputFiles(filePath)
  const target = await page.evaluate(({ x, y }) => {
    const input = document.querySelector('input[data-walk-drop-source="true"]')
    const file = input.files[0]
    const hit = document.elementFromPoint(x, y)
    const dt = new DataTransfer()
    dt.items.add(file)
    const init = { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }
    hit.dispatchEvent(new DragEvent('dragenter', init))
    hit.dispatchEvent(new DragEvent('dragover', init))
    const accepted = !hit.dispatchEvent(new DragEvent('drop', init))
    input.remove()
    return { accepted }
  }, point)
  return target
}

async function capture(ctx) {
  const {
    receipt,
    repo,
    base,
    guard,
    require,
    ux,
    executablePath,
    asar,
    locale,
    evidence,
    regular,
    under,
    digest,
    sha,
  } = ctx
  const { launchNomiApp } = await ux('_launchApp')
  const { buildWorld } = await ux('_world')
  const { expect, clickOrFail, waitForVisualQuiescence } = await ux('_assert')
  const { findCanvasBlankPoint, CANVAS_STAGE_SELECTOR, waitForCanvasViewportSettled, panCanvasUntilInside } =
    await ux('_canvasHit')
  const shell = await ux('_shell')
  const { uiText } = await ux('full-walk/invariants')
  const { stationTimeout } = await ux('_station-budget')
  const { makeTempDir } = await import(pathToFileURL(path.join(repo, 'scripts/_test-temp.mjs')))
  const { APIMART_IMAGE_MODELS } = require('tsx/cjs/api').require(
    path.join(repo, 'electron/catalog/apimartImages.ts'),
    import.meta.url,
  )
  const timeout = stationTimeout({ operations: 6 })
  const projectId = 'mug-study'
  const zh = locale === 'zh-CN'
  const projectName = zh ? '智能保温杯' : 'Smart mug'
  const source = regular(path.join(repo, 'marketing/assets/library/curated-thermal-data-overlay-smart-mug-1280.webp'))
  receipt.sourceSha256 = digest(source)
  assert.equal(receipt.sourceSha256, original)
  receipt.limitation = 'Real selection and input only. No job was submitted. No generated result is shown.'
  const file = evidence(projectName + '.webp')
  fs.copyFileSync(source, file, fs.constants.COPYFILE_EXCL)
  assert.equal(digest(regular(file)), original)

  let session, win, folder, world
  function checkedFile(file) {
    return regular(under(folder, file))
  }
  function assetHash(url) {
    const target = new URL(url)
    assert.equal(target.protocol, 'nomi-local:')
    assert.equal(target.hostname, 'asset')
    const [id, ...parts] = target.pathname.slice(1).split('/').map(decodeURIComponent)
    assert.equal(id, projectId)
    assert.equal(parts[0], 'assets')
    assert(parts.every((p) => p && !/[\\/:]/.test(p) && p !== '.' && p !== '..'))
    return digest(checkedFile(path.join(folder, ...parts)))
  }
  const strip = (win, kind) => win.locator('[data-region-strip="' + kind + '"]:visible').first()
  const action = (win, id) => clickOrFail(win.locator('[data-toolbar-action="' + id + '"]:visible').first(), id)
  async function activateRegion(win, target) {
    await clickOrFail(win.locator('[data-toolbar-action-menu="refine"]:visible').first(), '改图')
    await action(win, 'region-edit')
    await expect(strip(win, target)).toBeVisible({ timeout })
  }
  const vendorKey = 'ux-local'
  const modelKey = 'gpt-image-2.6-flare'
  const model = APIMART_IMAGE_MODELS.find((m) => m.modelKey === modelKey)
  const edit = model?.mappings.find((m) => m.taskKind === 'image_edit')
  assert(model && edit?.create.method === 'POST' && edit.create.path === '/v1/images/generations')
  assert(edit.create.body.markup_url && edit.create.body.image_urls)

  const jsonl = (p) =>
    fs
      .readFileSync(evidence(p), 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line))
  function checkNetwork() {
    const lines = jsonl('network.jsonl')
    const loaded = lines.find((l) => l.kind === 'guard-loaded' && l.processType === 'browser')
    for (const layer of ['fetch', 'http', 'https', 'socket', 'chromium'])
      assert(loaded?.layers.includes(layer), 'Guard did not load ' + layer)
    receipt.network = {
      layers: loaded.layers,
      blocked: lines.filter((l) => l.kind === 'blocked').length,
      forbiddenEvents: lines.filter(
        (l) => l.kind.startsWith('allowed-') || ['redirected', 'guard-error'].includes(l.kind),
      ).length,
    }
    assert.deepEqual([...new Set(lines.map((l) => l.kind))], ['guard-loaded'], 'Unexpected network action')
  }
  const advance = (s) => {
    guard()
    receipt.stage = s
    console.log(receipt.locale, receipt.card, s)
  }
  const photograph = async (name) => {
    guard()
    await win.mouse.move(7, 7)
    await waitForVisualQuiescence(win)
    await win.evaluate(() => document.fonts.ready.then(() => true))
    assert.deepEqual(await win.evaluate(() => [innerWidth, innerHeight]), [1440, 900])
    const png = await win.screenshot({ path: evidence(name + '.png') })
    receipt.shots ??= []
    receipt.shots.push({ name, sha256: sha(png) })
    const cdp = await win.context().newCDPSession(win)
    try {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'webp', quality: 94, fromSurface: true })
      const bytes = Buffer.from(data, 'base64')
      assert(bytes.length > 0 && bytes.length < 600000)
      assert.equal(bytes.subarray(8, 12).toString('ascii'), 'WEBP')
      const px = await win.evaluate(async (raw) => {
        const image = await createImageBitmap(
          new Blob([Uint8Array.from(atob(raw), (ch) => ch.charCodeAt(0))], { type: 'image/webp' }),
        )
        const size = [image.width, image.height]
        image.close()
        return size
      }, data)
      assert.deepEqual(px, [1440, 900])
      fs.writeFileSync(evidence(name + '.webp'), bytes, { flag: 'wx' })
      receipt.capture = { name, sha256: sha(bytes), bytes: bytes.length, pixels: px }
    } finally {
      await cdp.detach()
    }
  }

  const fake = await refusalSink()
  try {
    advance('world')
    const rootDir = under(evidence('tmp'), makeTempDir('nomi-area-'))
    world = buildWorld({
      rootDir,
      builtinSeeds: true,
      projects: [{ id: projectId, name: projectName }],
      catalog: {
        vendors: [
          {
            key: vendorKey,
            name: 'Local fixture',
            authType: 'none',
            providerKind: 'openai-compatible',
            enabled: true,
            baseUrlHint: fake.origin,
          },
        ],
        models: [
          {
            vendorKey,
            modelKey,
            labelZh: model.labelZh,
            kind: 'image',
            enabled: true,
            meta: { archetypeId: model.archetypeId },
          },
        ],
        mappings: [
          {
            ...edit,
            id: 'ux-area-edit',
            vendorKey,
            modelKey,
            enabled: true,
            create: { ...edit.create, headers: { 'Content-Type': 'application/json' } },
          },
        ],
      },
    })
    receipt.catalog = { vendorKey, modelKey, task: edit.taskKind, credential: false, providerVerified: false }
    assert.equal(world.projects[0].id, projectId)
    folder = under(rootDir, world.projects[0].lastKnownRootPath)
    assert.equal(fs.realpathSync(folder), folder)
    advance('launch')
    session = await launchNomiApp({
      name: 'cards-' + receipt.card,
      world,
      isolate: true,
      syntheticCredentialStorage: true,
      executablePath,
      viewportSize: { width: 1440, height: 900 },
      initialLocalStorage: {
        'nomi:locale:v1': locale,
        'nomi-color-scheme': 'light',
        'nomi:splash:v1': 'seen',
        'nomi:journey-tour:v1': 'seen',
        'nomi:canvas-gesture-hint:v1': 'seen',
      },
      mainRequire: [path.join(repo, 'scripts/walkthrough-network-guard.cjs'), path.join(base, 'observe.cjs')],
      args: [
        '--force-device-scale-factor=1',
        '--no-proxy-server',
        '--disable-background-networking',
        '--disable-sync',
        '--disable-component-update',
        '--disable-quic',
        '--mute-audio',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
      ],
      env: {
        NOMI_DISABLE_AUTO_UPDATE: '1',
        NOMI_MCP_HTTP_PORT: '0',
        NOMI_WALK_ALLOW_ORIGINS: '',
        NOMI_E2E_PRODUCTION_FIXTURE: '0',
        NOMI_TEST_NETWORK_GUARD: '1',
        NOMI_TEST_NETWORK_FIXTURE_ORIGINS: '',
        NOMI_WALK_NET_LOG: evidence('network.jsonl'),
        NOMI_CARDS_LIFECYCLE: evidence('lifecycle.jsonl'),
        NO_PROXY: '127.0.0.1,localhost',
        NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: '',
      },
    })
    const app = session.app
    const child = app.process()
    win = session.win
    const actual = await app.evaluate(({ app }) => ({
      pid: process.pid,
      parent: process.ppid,
      exe: process.execPath,
      appPath: app.getAppPath(),
      version: app.getVersion(),
      packaged: app.isPackaged,
      user: app.getPath('userData'),
      quiet: !!globalThis.__nomiQuietWalk,
      fixture: process.env.NOMI_WALK_CREDENTIAL_SOURCE === 'synthetic',
      packagedFixture: process.env.NOMI_E2E_PACKAGED_FIXTURE === '1',
    }))
    assert(actual.quiet && actual.fixture && !actual.packagedFixture)
    assert(actual.pid === child.pid || (actual.parent === child.pid && /cmd[.]exe$/i.test(child.spawnfile)))
    assert.equal(actual.version, receipt.version)
    assert.equal(actual.packaged, true)
    assert.equal(fs.realpathSync(actual.user), world.userDataDir)
    assert.equal(fs.realpathSync(actual.exe).toLowerCase(), executablePath.toLowerCase())
    assert.equal(fs.realpathSync(actual.appPath).toLowerCase(), asar.toLowerCase())
    receipt.pid = actual.pid
    receipt.isPackaged = actual.packaged
    checkNetwork()
    advance('open')
    await win.waitForURL(/^file:/, { timeout })
    const card = win.locator('[data-project-card="true"]').filter({ hasText: projectName }).first()
    await expect(card).toBeVisible({ timeout })
    await card.hover()
    await clickOrFail(
      card.getByRole('button', { name: /继续创作|Continue/ }).first(),
      'Open the isolated mug project',
    )
    await expect
      .poll(() => app.windows().some((w) => !w.isClosed() && /[?&]projectId=mug-study(?:&|$)/.test(w.url())), {
        timeout,
      })
      .toBe(true)
    win = app.windows().find((w) => !w.isClosed() && /[?&]projectId=mug-study(?:&|$)/.test(w.url()))
    await win.waitForLoadState('domcontentloaded')
    if (win !== session.win) {
      const size = { width: 1440, height: 900 }
      const host = await app.browserWindow(win)
      await host.evaluate((window, desired) => window.setContentSize(desired.width, desired.height), size)
      await win.setViewportSize(size)
    }

    await shell.switchWorkspace(win, 'generation')
    await shell.collapseAgentPanel(win)
    await expect(win.locator('[data-nomi-generation-canvas-import-target="true"]').first()).toBeVisible({ timeout })
    const stage = win.locator(CANVAS_STAGE_SELECTOR).first()
    const nodes = win.locator('.react-flow__node')
    await expect(nodes).toHaveCount(0, { timeout })
    await waitForCanvasViewportSettled(win)

    advance('import')
    // Drop in the actual space between the two rows of starter buttons.
    const examples = win.locator('[data-canvas-examples]:visible')
    await expect(examples).toBeVisible({ timeout })
    const [above, below] = await Promise.all(
      ['move', 'stage3d'].map((id) => examples.locator('[data-example="' + id + '"]').boundingBox({ timeout })),
    )
    const surface = await stage.boundingBox()
    const x = surface.x + surface.width / 2
    const y = Math.round((above.y + above.height + below.y) / 2)
    assert(y > above.y + above.height && y < below.y)
    const within = { left: x - 40, top: y - 0.5, right: x + 40, bottom: y + 0.5 }
    const point = await findCanvasBlankPoint(win, { within })
    assert(point && point.y === y)
    assert((await dropRealFile(win, file, point)).accepted)
    await expect(nodes).toHaveCount(1, { timeout })
    const id = await nodes.getAttribute('data-id')
    assert(id)
    const snapshots = async () => {
      const data = await win.evaluate((key) => window.nomiDesktop.projects.readAsync(key), projectId)
      assert.equal(data?.id, projectId)
      assert.equal(fs.realpathSync.native(data.lastKnownRootPath), fs.realpathSync.native(folder))
      return data.payload?.generationCanvas?.nodes ?? []
    }
    await expect
      .poll(async () => (await snapshots()).find((n) => n.id === id)?.result?.url, { timeout })
      .toMatch(/^nomi-local:\/\/asset\//)
    async function checkOriginal() {
      const rows = await snapshots()
      assert.equal(rows.length, 1)
      const [row] = rows
      assert.equal(row.id, id)
      assert.equal(row.kind, 'asset')
      assert.equal(row.history.length, 1)
      const sha256 = assetHash(row.result.url)
      assert.equal(sha256, original)
      assert.equal(assetHash(row.history[0].url), original)
      return { history: row.history.length, sha256 }
    }
    receipt.before = await checkOriginal()
    await expect
      .poll(
        () =>
          nodes.evaluate((el) =>
            Array.from(el.querySelectorAll('img')).some(
              (img) => img.complete && img.naturalWidth >= 200 && img.getBoundingClientRect().width >= 180,
            ),
          ),
        { timeout },
      )
      .toBe(true)

    advance('frame')
    await waitForCanvasViewportSettled(win)
    await shell.canvasFitView(win)
    await waitForCanvasViewportSettled(win)
    const size = await nodes.boundingBox()
    assert(size.width > 0)
    // Use the toolbar and middle-button pan. Do not set a viewport via React Flow.
    const percent = Math.round(((await shell.canvasZoomPercent(win)) * 600) / size.width)
    await shell.canvasSetZoomPercent(win, percent)
    await waitForCanvasViewportSettled(win)
    const positioned = await panCanvasUntilInside(win, nodes, {
      margin: { top: 106, bottom: 245, left: 160, right: 160 },
    })
    assert(positioned.ok)
    await nodes
      .locator('.generation-canvas-v2-node')
      .first()
      .click({ position: { x: 8, y: 8 } })
    await activateRegion(win, 'draw')
    await waitForCanvasViewportSettled(win)
    const picture = nodes.locator('[data-crop-stage="true"]').first()
    await expect(picture).toBeVisible({ timeout })
    const rect = await picture.boundingBox()
    assert(rect.width > 320 && rect.height > 175)
    assert(Math.abs(rect.x + rect.width / 2 - x) < surface.width * 0.12)
    const [left, top, right, bottom] = bounds
    const at = (u, v) => [rect.x + u * rect.width, rect.y + v * rect.height]
    await win.mouse.move(...at(left, top))
    await win.mouse.down()
    try {
      await win.mouse.move(...at(right, bottom), { steps: 6 })
    } finally {
      await win.mouse.up()
    }
    const frame = nodes.locator('[data-region-box]').first()
    await expect(frame).toBeVisible({ timeout })
    await expect(frame).toHaveAttribute('data-region-box', 'here', { timeout })
    advance('input')
    const composer = win.locator('[data-region-composer]:visible').first()
    const text = prompts[locale]
    await composer.locator('[data-region-text]').fill(text)
    const sendButton = composer.getByRole('button', {
      name: uiText(locale, 'generationCommon.regionEdit.send'),
      exact: true,
    })
    await expect(sendButton).toBeVisible({ timeout })
    await expect(sendButton).toBeEnabled({ timeout })
    await expect(composer.locator('[data-region-note="may-shift"]')).toBeVisible({ timeout })
    await expect(composer.locator('[data-region-text]')).toHaveValue(text, { timeout })
    await expect(composer).toContainText(uiText(locale, 'generationCommon.regionEdit.outsideMayShift'))
    await win.mouse.move(5, 5)
    await waitForCanvasViewportSettled(win)
    await waitForVisualQuiescence(win)
    const r = await picture.boundingBox(),
      box = await frame.boundingBox()
    receipt.box = [
      (box.x - r.x) / r.width,
      (box.y - r.y) / r.height,
      (box.x + box.width - r.x) / r.width,
      (box.y + box.height - r.y) / r.height,
    ]
    assert(receipt.box.every((value, i) => Math.abs(value - bounds[i]) <= 0.012))
    await expect(picture).toBeInViewport({ ratio: 0.99, timeout })
    const viewport = await win.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      dpr: devicePixelRatio,
      locale: localStorage.getItem('nomi:locale:v1'),
      scheme: localStorage.getItem('nomi-color-scheme'),
    }))
    assert.deepEqual(viewport, { width: 1440, height: 900, dpr: 1, locale, scheme: 'light' })
    await expect(composer).toBeInViewport({ ratio: 0.99, timeout })
    await expect(sendButton).toBeInViewport({ ratio: 0.99, timeout })
    const panel = await composer.boundingBox()
    assert(panel && panel.y >= r.y + r.height - 1, 'input overlaps the selected picture')
    for (const [control, label] of [
      [sendButton, 'send'],
      [frame, 'selection'],
    ]) {
      const hit = await control.evaluate((el) => {
        const box = el.getBoundingClientRect()
        const point = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        return (
          !!point &&
          (el.contains(point) ||
            (el.hasAttribute('data-region-box') &&
              point.closest('.react-flow__node') === el.closest('.react-flow__node')))
        )
      })
      assert(hit, label + ' is obscured')
    }
    await sendButton.click({ trial: true, timeout })
    receipt.prompt = await composer.locator('[data-region-text]').inputValue()
    receipt.submitted = false
    receipt.geometry = { viewport, picture: r, selection: box, panel, send: await sendButton.boundingBox() }
    assert.equal(fake.hits(), 0)
    checkNetwork()
    advance('capture')
    await photograph('area')
    receipt.after = await checkOriginal()
    assert.equal(digest(regular(source)), original)
    assert.equal(digest(regular(file)), original)
    advance('exit')
  } finally {
    try {
      if (session) {
        const child = session.app.process()
        await session.shutdown()
        const events = jsonl('lifecycle.jsonl')
        receipt.cleanExit =
          child.exitCode === 0 &&
          !child.signalCode &&
          events.some((e) => e.pid === receipt.pid && e.event === 'quit' && e.code === 0)
        assert(events.some((e) => e.pid === receipt.pid && e.event === 'isolated'))
        assert(
          receipt.cleanExit &&
            !events.some((e) => ['foreground', 'clipboard-blocked', 'unexpected-dialog'].includes(e.event)),
        )
        checkNetwork()
      }
    } finally {
      try {
        await fake.close()
        receipt.loopbackHits = fake.hits()
        assert.equal(receipt.loopbackHits, 0)
      } finally {
        world?.cleanup()
      }
    }
  }
  verify(receipt)
}

await runInstalledCards({ entry: import.meta.url, card: 'area', capture, verify })
