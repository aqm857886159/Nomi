// Real production Electron UI walkthroughs covering two local ComfyUI regressions
// (both zh-CN and en, isolated local fake ComfyUI HTTP server, zero GPU / zero paid service):
//   1. After a video workflow passes self-check, toggling `fps` exposure in Workflow Settings
//      and clicking Save succeeds (no "does not belong to the selected connection") and the
//      saved parameter state lands on the generation canvas card.
//   2. When ComfyUI already finished the video before Nomi confirms and Nomi quits, reopening
//      the same isolated profile keeps the original promptId (`submitted`), exposes an enabled
//      Retrieve button, recovers the same output, and keeps total `/prompt` submissions at 1.
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { require as tsxRequire } from 'tsx/cjs/api'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { expect, clickOrFail, expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { openModelSettings, closeSettings } from './_shell.mjs'
import { bringButtonIntoReach } from './_generateReach.mjs'

const { buildWorld } = tsxRequire('../world/index.ts', import.meta.url)

const FPS_WORKFLOW_GRAPH = {
  '1': { class_type: 'EmptyImage', inputs: { width: 256, height: 144, batch_size: 1, color: 0 } },
  '2': { class_type: 'CreateVideo', inputs: { images: ['1', 0], fps: 14 } },
  '3': { class_type: 'SaveVideo', inputs: { video: ['2', 0], filename_prefix: 'fps-walk', codec: 'auto', format: 'auto' } },
}

const OBJECT_INFO = {
  EmptyImage: {
    input: {
      required: {
        width: ['INT', { default: 256, min: 16, max: 4096 }],
        height: ['INT', { default: 144, min: 16, max: 4096 }],
        batch_size: ['INT', { default: 1, min: 1, max: 64 }],
        color: ['INT', { default: 0, min: 0, max: 16777215 }],
      },
    },
  },
  CreateVideo: {
    input: {
      required: {
        images: ['IMAGE'],
        fps: ['INT', { default: 14, min: 1, max: 120 }],
      },
    },
  },
  SaveVideo: {
    input: {
      required: {
        video: ['VIDEO'],
        filename_prefix: ['STRING', { default: 'fps-walk' }],
        format: [['auto']],
        codec: [['auto']],
      },
    },
  },
}

function initialStorage(locale) {
  return {
    'nomi:locale:v1': locale,
    'nomi-color-scheme': 'dark',
    'nomi:splash:v1': 'seen',
    'nomi:journey-tour:v1': 'seen',
    'nomi:canvas-gesture-hint:v1': 'seen',
    'nomi-onboarding-checklist:v1': 'seen',
  }
}

async function closeIsolatedApp(app) {
  if (!app) return
  const child = app.process()
  let timer
  try {
    await Promise.race([
      app.close().catch(() => undefined),
      new Promise((resolve) => { timer = setTimeout(resolve, 8000) }),
    ])
  } finally {
    clearTimeout(timer)
    if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
}

function readJsonOrNull(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

function startFakeComfyServer({ videoBytes, prefix, outputFilename, holdView = false }) {
  let promptCount = 0
  let historyServed = 0
  let viewRequested = false
  let viewHeld = holdView
  const heldResponses = new Set()
  const deliveredFiles = []
  const promptIds = []

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (url.pathname === '/system_stats') {
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify({ system: { python_version: '3.12', comfyui_version: '0.50.0' }, devices: [] }))
    }
    if (url.pathname === '/object_info') {
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify(OBJECT_INFO))
    }
    if (url.pathname === '/queue') {
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify({ queue_pending: [], queue_running: [] }))
    }
    if (req.method === 'POST' && url.pathname === '/prompt') {
      let body = ''
      req.on('data', (chunk) => { body += chunk })
      req.on('end', () => {
        promptCount += 1
        const parsed = body ? JSON.parse(body) : {}
        const id = parsed.prompt_id || `${prefix}-${promptCount}`
        promptIds.push(id)
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ prompt_id: id }))
      })
      return
    }
    if (url.pathname.startsWith('/history/')) {
      const id = decodeURIComponent(url.pathname.slice('/history/'.length))
      res.setHeader('Content-Type', 'application/json')
      if (!promptIds.includes(id)) return res.end('{}')
      historyServed += 1
      return res.end(JSON.stringify({
        [id]: {
          status: { status_str: 'success', completed: true },
          outputs: { '3': { videos: [{ filename: outputFilename, subfolder: '', type: 'output' }] } },
        },
      }))
    }
    if (url.pathname === '/view') {
      viewRequested = true
      if (viewHeld) {
        heldResponses.add(res)
        req.on('close', () => heldResponses.delete(res))
        return
      }
      deliveredFiles.push(url.searchParams.get('filename') || '')
      res.setHeader('Content-Type', 'video/mp4')
      return res.end(videoBytes)
    }
    res.statusCode = 404
    res.end('{}')
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        get promptCount() { return promptCount },
        get historyServed() { return historyServed },
        get viewRequested() { return viewRequested },
        get promptIds() { return [...promptIds] },
        get deliveredFiles() { return [...deliveredFiles] },
        releaseView() {
          viewHeld = false
          for (const pending of heldResponses) {
            try { pending.destroy() } catch { /* ignore closed socket */ }
          }
          heldResponses.clear()
        },
        close: () => new Promise((done) => {
          for (const pending of heldResponses) {
            try { pending.destroy() } catch { /* ignore closed socket */ }
          }
          heldResponses.clear()
          server.close(() => done())
        }),
      })
    })
  })
}

async function openComfyConnection(win) {
  const direct = win.locator('[data-model-home-connection="comfyui-local"], [data-model-home-available="comfyui-local"]').first()
  if (!(await direct.isVisible().catch(() => false))) {
    await clickOrFail(win.locator('[data-model-home-action="other-ways"]').first(), 'open other connection ways')
    await clickOrFail(win.locator('[data-local-connection="comfyui-local"]').first(), 'open local ComfyUI connection')
    return
  }
  await clickOrFail(direct, 'open local ComfyUI connection')
}

async function importCustomWorkflow(win, locale, workflowName) {
  const dialog = win.locator('[data-settings-dialog]').first()
  await clickOrFail(
    dialog.getByRole('button', { name: uiText(locale, 'onboardingProviders.comfyWorkflow.importCustom'), exact: true }),
    `[${locale}] open custom workflow import`,
  )
  await dialog.getByRole('textbox', { name: uiText(locale, 'onboardingProviders.comfyWorkflow.pasteArea'), exact: true })
    .fill(JSON.stringify(FPS_WORKFLOW_GRAPH))
  await clickOrFail(
    dialog.getByRole('button', { name: uiText(locale, 'onboardingProviders.comfyWorkflow.analyze'), exact: true }),
    `[${locale}] analyze workflow`,
  )
  await dialog.getByPlaceholder(uiText(locale, 'onboardingProviders.comfyWorkflow.namePlaceholder'), { exact: true })
    .fill(workflowName)
  await clickOrFail(
    dialog.getByRole('button', { name: uiText(locale, 'onboardingProviders.comfyWorkflow.import'), exact: true }),
    `[${locale}] submit workflow import`,
  )
  await expect(
    dialog.getByRole('heading', { name: uiText(locale, 'modelSetup.integrationSelfCheckTitle'), exact: true }),
  ).toBeVisible({ timeout: stationTimeout() })
}

const fpsPattern = (locale) => new RegExp(`${uiText(locale, 'onboardingProviders.comfyWorkflow.presetFps')}|frame rate|\\bfps\\b`, 'i')

async function launchWorldApp({ name, world, capabilityDir, locale }) {
  const launched = await launchNomiApp({
    name,
    world,
    capabilityDir,
    initialLocalStorage: initialStorage(locale),
    env: { NOMI_RENDERER_URL: `file://${path.join(repoRoot, 'dist/index.html')}` },
    settleMs: 0,
  })
  launched.win.setDefaultTimeout(stationTimeout())
  const bw = await launched.app.browserWindow(launched.win)
  await bw.evaluate((windowRef) => windowRef.setBounds({ x: 0, y: 0, width: 1440, height: 1000 }))
  return launched
}

async function openProjectCanvasNode(win, locale, projectName, nodeId) {
  const card = win.getByText(projectName, { exact: false }).first()
  await expect(card).toBeVisible({ timeout: stationTimeout() })
  await card.hover()
  await clickOrFail(
    win.getByRole('button', { name: uiText(locale, 'library.continueCreating'), exact: false }).first(),
    `[${locale}] open project`,
  )
  await win.waitForFunction(() => /projectId=/.test(location.href), undefined, { timeout: stationTimeout() })
  await clickOrFail(win.locator('nav.nomi-stepper [data-mode="generation"]'), `[${locale}] enter generation canvas`)
  await expect(win.locator('nav.nomi-stepper [data-mode="generation"]')).toHaveAttribute('aria-current', 'page')
  await clickOrFail(win.locator(`[data-node-id="${nodeId}"]`).first(), `[${locale}] select video node`)
}

async function toggleFpsAndSave({ win, locale, workflowName, expectedInitialChecked, expectedSavedHasFps, readCatalog, snap, snapName }) {
  const dialog = win.locator('[data-settings-dialog]').first()
  await openComfyConnection(win)
  await clickOrFail(
    dialog.getByRole('button', { name: uiTextWith(locale, 'comfyuiWorkflowPage.openAria', { name: workflowName }), exact: true }),
    `[${locale}] open workflow settings for ${workflowName}`,
  )
  const page = win.locator('[data-comfyui-workflow-page]')
  const graph = page.locator('[data-workflow-graph]')
  await expect(page).toBeVisible({ timeout: stationTimeout() })
  await clickOrFail(
    graph.getByRole('button', { name: uiText(locale, 'comfyuiWorkflowPage.graph.fit'), exact: true }),
    `[${locale}] fit workflow graph`,
  )
  await clickOrFail(graph.locator('[data-node-id="2"]').first(), `[${locale}] select CreateVideo node`)
  const menu = graph.getByRole('menu')
  await expect(menu).toBeVisible({ timeout: stationTimeout() })
  const fpsItem = menu.getByRole('menuitemcheckbox').filter({ hasText: /\bfps\b/i }).first()
  await expect(fpsItem).toHaveAttribute('aria-checked', String(expectedInitialChecked))
  await clickOrFail(fpsItem, `[${locale}] toggle fps exposure`)
  await expect(fpsItem).toHaveAttribute('aria-checked', String(expectedSavedHasFps))
  await clickOrFail(page.locator('[data-workflow-save]'), `[${locale}] save workflow fps change`)
  await expect(page).toBeHidden({ timeout: stationTimeout() })
  await expect(
    dialog.getByRole('heading', { name: uiText(locale, 'modelSetup.integrationSelfCheckTitle'), exact: true }),
  ).toBeVisible({ timeout: stationTimeout() })
  await clickOrFail(dialog.locator('[data-self-check-start]'), `[${locale}] confirm updated workflow self-check`)
  await expect.poll(() => {
    const model = readCatalog()?.models?.find((entry) => entry.labelZh === workflowName && entry.enabled)
    const params = model?.meta?.comfyWorkflowImport?.binding?.params ?? []
    const hasFps = params.some((param) => param.nodeId === '2' && param.inputKey === 'fps')
    return Boolean(model) && hasFps === expectedSavedHasFps
  }, { timeout: stationTimeout({ operations: 4 }) }).toBe(true)
  await snap(snapName)
}

/**
 * Case 1: After certifying a newly imported video workflow, toggling `fps` exposure and
 * clicking Save succeeds without "does not belong to the selected connection", and the
 * updated parameter state is reflected on the canvas video card.
 */
async function walkFpsExposeAfterSelfCheck({ locale, videoBytes, shotsDir }) {
  const server = await startFakeComfyServer({ videoBytes, prefix: `fps-${locale}`, outputFilename: 'fps-out.mp4' })
  const projectName = `ComfyUI FPS ${locale}`
  const workflowName = `FPS Workflow ${locale}`
  const world = buildWorld({
    catalog: {
      vendors: [{ key: 'comfyui-local', name: 'Local ComfyUI', enabled: true, authType: 'none', baseUrlHint: server.baseUrl }],
    },
    projects: [{
      name: projectName,
      payload: {
        generationCanvas: {
          edges: [],
          groups: [],
          selectedNodeIds: ['fps-node'],
          nodes: [{
            id: 'fps-node', kind: 'video', title: 'FPS Check', position: { x: 360, y: 160 },
            categoryId: 'shots', shotIndex: 1, status: 'idle', prompt: 'A cat running', meta: {},
          }],
        },
      },
    }],
  })
  const capabilityDir = path.join(world.rootDir, 'capability')
  const catalogPath = path.join(world.settingsDir, 'model-catalog.json')
  const readCatalog = () => readJsonOrNull(catalogPath)
  let launched
  try {
    launched = await launchWorldApp({ name: `comfy-fps-${locale}`, world, capabilityDir, locale })
    const { win } = launched
    const snap = (tag) => screenshotSettled(win, { path: path.join(shotsDir, `${tag}-${locale}.png`) })

    await openModelSettings(win, { label: `[${locale}] open model settings` })
    await openComfyConnection(win)
    await importCustomWorkflow(win, locale, workflowName)
    await clickOrFail(win.locator('[data-self-check-start]'), `[${locale}] run initial workflow self-check`)
    await expect.poll(
      () => Boolean(readCatalog()?.models?.find((entry) => entry.labelZh === workflowName && entry.enabled)),
      { timeout: stationTimeout({ operations: 4 }) },
    ).toBe(true)
    expect(server.promptCount).toBe(1)

    // Prove the probe first: before toggling fps off, the freshly certified workflow exposes fps on the canvas card.
    await closeSettings(win, `[${locale}] close settings to prove initial fps probe on canvas card`)
    await openProjectCanvasNode(win, locale, projectName, 'fps-node')
    const modelPicker = win.getByRole('button', { name: uiText(locale, 'generationCommon.composer.model'), exact: true })
    await bringButtonIntoReach(win, modelPicker, `[${locale}] model picker`)
    await clickOrFail(modelPicker, `[${locale}] open model picker`)
    await clickOrFail(win.getByRole('option').getByText(workflowName, { exact: true }), `[${locale}] pick ${workflowName}`)

    const paramsButton = win.getByRole('button', { name: uiText(locale, 'generationCommon.composer.generationParameters'), exact: true })
    await bringButtonIntoReach(win, paramsButton, `[${locale}] generation parameters`)
    await clickOrFail(paramsButton, `[${locale}] open initial generation parameters`)
    const panel = win.getByRole('group', { name: uiText(locale, 'generationCommon.composer.panel'), exact: true })
    await expect(panel).toBeVisible({ timeout: stationTimeout() })
    const fpsProbe = await proveProbe(panel.getByText(fpsPattern(locale)).first(), `[${locale}] initial canvas card exposes fps`)
    await win.keyboard.press('Escape')
    await expect(panel).toBeHidden({ timeout: stationTimeout() })

    // Toggle fps off (true -> false): must save cleanly without "does not belong to the selected connection".
    await openModelSettings(win, { label: `[${locale}] open model settings to toggle fps off` })
    await toggleFpsAndSave({
      win, locale, workflowName, expectedInitialChecked: true, expectedSavedHasFps: false,
      readCatalog, snap, snapName: 'recovery-01-fps-saved-off',
    })
    expect(server.promptCount).toBe(2)

    await closeSettings(win, `[${locale}] close settings to inspect canvas card after fps off`)
    await bringButtonIntoReach(win, paramsButton, `[${locale}] generation parameters after fps off`)
    await clickOrFail(paramsButton, `[${locale}] open generation parameters after fps off`)
    await expect(panel).toBeVisible({ timeout: stationTimeout() })
    await expectAbsent(panel.getByText(fpsPattern(locale)), {
      provenBy: fpsProbe,
      message: `[${locale}] fps should be removed from the canvas card after saving`,
    })
    await snap('recovery-02-fps-canvas-off')
    await win.keyboard.press('Escape')
    await expect(panel).toBeHidden({ timeout: stationTimeout() })

    // Toggle fps back on (false -> true): verify fps lands back on the generation canvas card.
    await openModelSettings(win, { label: `[${locale}] reopen model settings to expose fps` })
    await toggleFpsAndSave({
      win, locale, workflowName, expectedInitialChecked: false, expectedSavedHasFps: true,
      readCatalog, snap, snapName: 'recovery-03-fps-saved-on',
    })
    expect(server.promptCount).toBe(3)

    await closeSettings(win, `[${locale}] close settings to confirm fps on canvas card`)
    await bringButtonIntoReach(win, paramsButton, `[${locale}] generation parameters after fps on`)
    await clickOrFail(paramsButton, `[${locale}] open generation parameters after fps on`)
    await expect(panel).toBeVisible({ timeout: stationTimeout() })
    await expect(panel.getByText(fpsPattern(locale)).first()).toBeVisible({ timeout: stationTimeout() })
    await snap('recovery-04-fps-canvas-on')
    await win.keyboard.press('Escape')
    console.log(`PASS [${locale}]: Case 1 (fps toggle saved without connection mismatch; parameter state landed on canvas card)`)
  } finally {
    await closeIsolatedApp(launched?.app)
    await server.close()
    world.cleanup()
  }
}

/**
 * Case 2: Upstream ComfyUI finishes while Nomi has not confirmed yet, then Nomi exits.
 * Reopening the same isolated profile preserves the original promptId (`submitted`),
 * exposes an enabled Retrieve button, recovers the same result, and keeps `/prompt` count at 1.
 */
async function walkReopenRetrievePendingSelfCheck({ locale, videoBytes, shotsDir }) {
  const server = await startFakeComfyServer({
    videoBytes, prefix: `reopen-${locale}`, outputFilename: 'reopen-out.mp4', holdView: true,
  })
  const workflowName = `Reopen Workflow ${locale}`
  const world = buildWorld({
    catalog: {
      vendors: [{ key: 'comfyui-local', name: 'Local ComfyUI', enabled: true, authType: 'none', baseUrlHint: server.baseUrl }],
    },
    projects: [],
  })
  const capabilityDir = path.join(world.rootDir, 'capability')
  const operationsPath = path.join(capabilityDir, 'integration-comfy-operations.json')
  const catalogPath = path.join(world.settingsDir, 'model-catalog.json')
  const readOperations = () => readJsonOrNull(operationsPath)?.operations ?? []
  const readCatalog = () => readJsonOrNull(catalogPath)
  let launched
  try {
    launched = await launchWorldApp({ name: `comfy-reopen-1-${locale}`, world, capabilityDir, locale })
    await openModelSettings(launched.win, { label: `[${locale}] open model settings` })
    await openComfyConnection(launched.win)
    await importCustomWorkflow(launched.win, locale, workflowName)
    await clickOrFail(launched.win.locator('[data-self-check-start]'), `[${locale}] submit single self-check`)

    // Wait until upstream history already returned completed video AND ledger persisted `submitted`,
    // while `/view` is still held so Nomi has not confirmed completion yet.
    await expect.poll(() => {
      const op = readOperations().find((entry) => entry.remoteTaskId === `reopen-${locale}-1`)
      return Boolean(op && op.checkpoint === 'submitted' && op.submissionState === 'submitted'
        && server.historyServed >= 1 && server.viewRequested)
    }, { timeout: stationTimeout({ operations: 4 }) }).toBe(true)
    expect(server.promptCount).toBe(1)

    // Quit before Nomi confirms, then allow `/view` to succeed after reopen.
    await closeIsolatedApp(launched.app)
    launched = undefined
    server.releaseView()

    const beforeReopen = readOperations().find((entry) => entry.remoteTaskId === `reopen-${locale}-1`)
    expect(beforeReopen).toMatchObject({
      remoteTaskId: `reopen-${locale}-1`,
      checkpoint: 'submitted',
      submissionState: 'submitted',
    })
    expect(server.promptCount).toBe(1)

    // Reopen the exact same isolated profile and verify the Retrieve button works without resubmitting.
    launched = await launchWorldApp({ name: `comfy-reopen-2-${locale}`, world, capabilityDir, locale })
    const { win } = launched
    const snap = (tag) => screenshotSettled(win, { path: path.join(shotsDir, `${tag}-${locale}.png`) })
    await openModelSettings(win, { label: `[${locale}] reopen model settings after restart` })

    const retrieveButton = win.locator('[data-self-check-start]')
    await expect(retrieveButton).toBeVisible({ timeout: stationTimeout() })
    await expect(retrieveButton).toBeEnabled({ timeout: stationTimeout() })
    await expect(retrieveButton).toHaveText(uiText(locale, 'modelSetup.integrationComfyRetrieve'))
    expect(server.promptCount).toBe(1)
    await snap('recovery-05-reopen-retrieve-ready')

    await clickOrFail(retrieveButton, `[${locale}] retrieve previous result after reopen`)
    await expect.poll(() => {
      const op = readOperations().find((entry) => entry.remoteTaskId === `reopen-${locale}-1`)
      const model = readCatalog()?.models?.find((entry) => entry.labelZh === workflowName && entry.enabled)
      return Boolean(model && op?.checkpoint === 'finalized' && op?.settledResult?.ok === true)
    }, { timeout: stationTimeout({ operations: 4 }) }).toBe(true)

    expect(server.promptCount).toBe(1)
    expect(server.deliveredFiles).toContain('reopen-out.mp4')
    await snap('recovery-06-reopen-retrieved-done')
    console.log(`PASS [${locale}]: Case 2 (reopen showed Retrieve button, recovered same promptId with serverPromptCount=1)`)
  } finally {
    await closeIsolatedApp(launched?.app)
    await server.close()
    world.cleanup()
  }
}

export async function walkComfyWorkflowRecovery({ locales = ['zh-CN', 'en'], videoBytes, shotsDir }) {
  for (const locale of locales) {
    await walkFpsExposeAfterSelfCheck({ locale, videoBytes, shotsDir })
    await walkReopenRetrievePendingSelfCheck({ locale, videoBytes, shotsDir })
  }
}
