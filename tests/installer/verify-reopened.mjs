import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { once } from 'node:events'
import { clickOrFail, expect } from '../ux/_assert.mjs'
import { launchNomiApp, repoRoot } from '../ux/_launchApp.mjs'
import { sendTooltipLines } from '../ux/_sendTooltip.mjs'
import {
  assertInLibrary, createBlankProject, dismissBlockingSurfaces, expandModelMenuMore,
  isInProject, leaveProjectIfOpen, openNodeModelMenu, selectOrAddCanvasNode,
  selectedNodeComposer, switchGenerationView, switchWorkspace,
} from '../ux/_shell.mjs'
import { sendCostText } from '../ux/full-walk/invariants.mjs'

const VERSION = '0.26.0'
const APIMART = 'https://api.apimart.ai'
const IMAGE = { label: 'Seedream 4.5', snapshotKey: 'seedream-4-5' }
const OFFLINE_ENV = {
  NOMI_DISABLE_AUTO_UPDATE: '1',
  NOMI_TEST_NETWORK_GUARD: '1',
  NOMI_TEST_NETWORK_FIXTURE_ORIGINS: '',
  NOMI_TEST_NETWORK_REDIRECTS: '[]',
  NOMI_WALK_ALLOW_ORIGINS: '',
  NOMI_E2E_PRODUCTION_FIXTURE: '0',
  NOMI_E2E_PACKAGED_FIXTURE: '0',
  NOMI_E2E_FIXTURE_API_KEY: '',
  NOMI_E2E_FIXTURE_BASE_URL: '',
  NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: '',
  NOMI_RENDERER_URL: '',
  VITE_DEV_SERVER_URL: '',
}
const OFFLINE_ARGS = [
  '--no-proxy-server',
  '--disable-background-networking',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
]
const STEP = { timeout: 25_000 }

async function capture(win, outputDir, name) {
  const file = path.join(outputDir, name + '.png')
  await win.screenshot({ path: file, animations: 'disabled', timeout: 15_000 })
  return file
}

async function assertVersion(app) {
  const version = await app.evaluate(({ app }) => app.getVersion())
  assert.equal(version, VERSION, 'the executable has to be the installed 0.26.0')
  return version
}

async function verifyProject({ executablePath, projectName, projectId, outputDir }) {
  // The installer has already reopened the application normally. This second
  // launch attaches Playwright to the same default profile for UI evidence.
  const launched = await launchNomiApp({
    executablePath,
    name: 'published-upgrade-reopened-project',
    isolate: false,
    foreground: 'read the upgraded project from the hosted runner default profile',
    args: OFFLINE_ARGS,
    env: OFFLINE_ENV,
  })
  const { app, win } = launched
  try {
    const version = await assertVersion(app)
    // The first installed-version startup leaves the showcase pending until the
    // user acknowledges it. Do not click through its backdrop or skip updates.
    const showcase = win.getByTestId('whats-new-dialog')
    await expect(showcase, 'the installed update presents its release notes').toBeVisible(STEP)
    const showcaseScreenshot = await capture(win, outputDir, 'reopened-whats-new')
    await clickOrFail(showcase.getByRole('button', { name: /^(开始创作|Start creating)$/i }),
      'dismiss the release notes before opening the old project', STEP)
    await expect(showcase).toBeHidden(STEP)
    const card = win.locator('[data-project-card="true"][data-project-id="' + projectId + '"]')
    const title = win.locator('[data-shell-project-name]')
    const library = win.locator('[data-project-card="true"]').first()
    await expect(library.or(title).first(), 'the app has restored its library or project workspace').toBeVisible(STEP)
    if (await isInProject(win)) await leaveProjectIfOpen(win, 'return to upgraded project library')
    await assertInLibrary(win)
    await expect(card.getByText(projectName, { exact: true }), 'the original project id still has its exact name').toBeVisible(STEP)
    const id = await card.getAttribute('data-project-id')
    assert.ok(id, 'the visible library card has a project id')
    const libraryScreenshot = await capture(win, outputDir, 'reopened-project-library')
    await clickOrFail(card, 'open the pre-upgrade project', STEP)
    await expect(title, 'the project workspace shows the pre-upgrade project name').toBeVisible(STEP)
    await expect(title).toHaveText(projectName, STEP)
    const workspace = win.locator('[data-shell-stage-center] [data-mode][aria-current="page"]')
    await expect(workspace, 'the opened project has an active workspace').toBeVisible(STEP)
    const workspaceScreenshot = await capture(win, outputDir, 'reopened-project-workspace')
    return {
      status: 'verified', version, name: await title.innerText(), id,
      workspace: await workspace.getAttribute('data-mode'),
      showcaseScreenshot, libraryScreenshot, workspaceScreenshot,
    }
  } catch (error) {
    await capture(win, outputDir, 'reopened-project-failed').catch(() => {})
    throw error
  } finally {
    await launched.close()
  }
}

async function freeAccountFixture() {
  const requests = []
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname
    requests.push({ method: request.method, path: pathname })
    request.resume()
    response.setHeader('Content-Type', 'application/json')
    if (request.method !== 'GET') {
      response.writeHead(405).end('{}')
    } else if (/^\/v1\/(?:user\/)?balance\/?$/.test(pathname)) {
      response.end(JSON.stringify({ success: true, unlimited_quota: true, remain_balance: -1 }))
    } else {
      response.writeHead(404).end('{}')
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    requests,
    async close() {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

async function verifyImagePrice({ executablePath, outputDir }) {
  const networkLog = path.join(outputDir, 'reopened-price-network.jsonl')
  await writeFile(networkLog, '')
  const fixture = await freeAccountFixture()
  let launched
  let failureScreenshot
  try {
    launched = await launchNomiApp({
      executablePath,
      name: 'published-upgrade-reopened-price',
      syntheticCredentialStorage: true,
      mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
      args: OFFLINE_ARGS,
      env: {
        ...OFFLINE_ENV,
        NOMI_WALK_NET_LOG: networkLog,
        NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify([{ from: APIMART, to: fixture.origin }]),
        NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: fixture.origin,
      },
      initialLocalStorage: {
        'nomi:locale:v1': 'en',
        'nomi:splash:v1': 'seen',
        'nomi:journey-tour:v1': 'seen',
        'nomi:canvas-gesture-hint:v1': 'seen',
        'nomi-onboarding-checklist:v1': 'seen',
        'nomi.sendCostUnit': 'credits',
      },
    })
    const { app, win } = launched
    await assertVersion(app)
    const networkEvents = (await readFile(networkLog, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
    assert.ok(networkEvents.some(({ kind, processType, layers }) =>
      kind === 'guard-loaded' && processType === 'browser' && layers.includes('socket') && layers.includes('chromium')),
    'the isolated browser process must load the loopback-only guards before using a placeholder')
    // Seed only connectivity. The current price and model mapping come from the
    // installed app's built-in catalog, with no local price response.
    const saved = await win.evaluate(async () => {
      const result = await window.nomiDesktop.modelCatalog.upsertVendorApiKey('apimart', {
        apiKey: 'sk-nomi-upgrade-local-placeholder', enabled: true,
      })
      return result?.ok !== false
    })
    assert.ok(saved, 'the temporary profile accepted the local placeholder')
    await win.reload()
    await dismissBlockingSurfaces(win)
    await createBlankProject(win, 'open a temporary image price project')
    await switchWorkspace(win, 'generation')
    await switchGenerationView(win, 'canvas')
    await selectOrAddCanvasNode(win, 'image')
    const composer = selectedNodeComposer(win)
    await composer.locator('[data-prompt-box] [contenteditable="true"]').first().fill('A celadon cup in morning light')
    await selectOrAddCanvasNode(win, 'image')
    await openNodeModelMenu(win)
    const option = win.locator('[data-nomi-select-dropdown]:visible').getByRole('option').filter({
      has: win.getByText(IMAGE.label, { exact: true }),
    })
    if (!(await option.isVisible())) await expandModelMenuMore(win)
    await clickOrFail(option, 'choose the built-in APIMart Seedream 4.5 model', STEP)
    const snapshot = JSON.parse(await readFile(new URL('../../electron/catalog/priceSnapshot.json', import.meta.url), 'utf8')).vendors.apimart
    const model = snapshot.models[IMAGE.snapshotKey]
    assert.equal(model.billing, 'per-unit')
    const usd = model.unitRates['*']
    const credits = Math.round(usd * snapshot.creditsPerUsd.rate * 100) / 100
    const quote = composer.locator('[data-send-cost="credits"][data-send-cost-unit="credits"]')
    await expect(quote, 'the image composer displays its price before sending').toBeVisible(STEP)
    await expect(quote).toHaveText(sendCostText('en', String(credits), 'about', { bar: true }), STEP)
    const generate = composer.locator('[data-bar-segment="generate"]')
    await expect(generate).toHaveAttribute('data-price-source', /seedream-4-5/, STEP)
    await expect(generate).toBeEnabled(STEP)
    const screenshot = await capture(win, outputDir, 'reopened-price-before-image')
    await generate.hover(STEP)
    const tooltip = win.locator('[data-send-cost-hover]').first()
    await expect(tooltip, 'the price tooltip is readable before sending').toBeVisible(STEP)
    const tooltipText = (await tooltip.evaluate(sendTooltipLines)).join(' ')
    assert.ok(tooltipText.includes(String(credits)), 'the tooltip includes the same credit amount')
    const evidence = {
      status: 'verified', source: 'installed app built-in APIMart price snapshot',
      profile: 'isolated hosted-runner profile', model: IMAGE.label, type: 'per-image pre-send estimate',
      label: await quote.innerText(), priceSource: await generate.getAttribute('data-price-source'),
      usd, credits, catalogDate: snapshot.asOf, networkLog, fixtureRequests: fixture.requests,
      screenshot, tooltipText,
      tooltipScreenshot: await capture(win, outputDir, 'reopened-price-before-image-tooltip'),
    }
    return evidence
  } catch (error) {
    if (launched?.win) {
      failureScreenshot = await capture(launched.win, outputDir, 'reopened-price-failed').catch(() => undefined)
    }
    return { status: 'unverified', reason: String(error.message), failureScreenshot, networkLog }
  } finally {
    try {
      await launched?.close()
    } finally {
      await fixture.close()
      assert.deepEqual(fixture.requests.filter(({ method, path: route }) =>
        method !== 'GET' || /generation|\/tasks?(?:\/|$)/i.test(route)), [], 'the fixture received no generation requests')
    }
  }
}

export async function verifyReopened({ executablePath, projectName, projectId, outputDir }) {
  assert.equal(process.platform, 'win32')
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'requires the disposable GitHub Actions runner')
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted', 'requires a GitHub-hosted runner')
  assert.ok(path.isAbsolute(executablePath) && path.isAbsolute(outputDir))
  assert.match(projectId, /^[\w-]+$/)
  assert.ok(typeof projectName === 'string' && projectName.trim())
  await mkdir(outputDir, { recursive: true })
  const foreground = process.env.NOMI_WALK_FOREGROUND_OK
  process.env.NOMI_WALK_FOREGROUND_OK = '1'
  let project
  try {
    project = await verifyProject({ executablePath, projectName, projectId, outputDir })
  } finally {
    if (foreground === undefined) delete process.env.NOMI_WALK_FOREGROUND_OK
    else process.env.NOMI_WALK_FOREGROUND_OK = foreground
  }
  return { project, price: await verifyImagePrice({ executablePath, outputDir }) }
}
