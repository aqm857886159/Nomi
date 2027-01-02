import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import fc from 'fast-check'
import { expect } from '@playwright/test'
import { isPhysicalPathInside } from '../../../scripts/electron-install-identity.mjs'
import { FIXTURE_APIMART_MODEL, FIXTURE_APIMART_MODEL_LABEL, FIXTURE_APIMART_VENDOR } from '../agent-runtime-fixture.mjs'
import { isolatedHostConfigEnv, networkGuardLogFailure, repoRoot } from '../_launchApp.mjs'
import { launchCoreSmoke } from '../core-smoke/fixture.mjs'
import { addSelectedResultToTimeline, confirmSpendAndWaitImage, describeShellLocation, expandModelMenuMore, openNodeModelMenu, selectedNodeComposer, selectImageResultNode } from '../_shell.mjs'
import { stationTimeout } from '../_station-budget.mjs'
import { walkEvidenceDir } from '../_walkEvidence.mjs'
import { acceptedDeliveries, cancellationEvidenceFailure, findNewImageClip, inspectCanvasEgress, processingSplitFailure, queuedCancellationViolation, readCompletionCount, settledBatchViolation, summarizeInventory } from './canvas-exploration.mjs'
import { startEgressWatch, vendorHostsOf } from './egress.mjs'
import { uiText, uiTextPattern, uiTextWith } from './invariants.mjs'
import { ensurePageProbe, readPageProbe } from './pageProbe.mjs'
import { FEATURES } from '../verifyFeatures.mjs'

const { values: options } = parseArgs({ strict: false, allowPositionals: true, options: {
  mode: { type: 'string', default: 'normal' },
  locale: { type: 'string', default: 'zh-CN' },
  seed: { type: 'string', default: '687' },
  path: { type: 'string' },
  runs: { type: 'string', default: '3' },
} })
if (!['normal', 'queue', 'decline', 'settle'].includes(options.mode) || !['zh-CN', 'en'].includes(options.locale)) {
  throw new Error('Use --mode normal|queue|decline|settle and --locale zh-CN|en')
}
const seed = Number(options.seed)
const numRuns = Number(options.runs)
if (!Number.isSafeInteger(seed) || !Number.isSafeInteger(numRuns) || numRuns < 1) {
  throw new Error('Invalid seed or run count')
}
if (options.mode === 'settle' && (!options.path || numRuns !== 1)) {
  throw new Error('Settlement requires --runs 1 and an explicit fast-check --path')
}
if (process.env.NOMI_CORE_SMOKE_FIXTURE && process.env.NOMI_CORE_SMOKE_FIXTURE !== 'empty') {
  throw new Error('Canvas exploration requires the empty synthetic fixture')
}

const evidenceRoot = walkEvidenceDir({ absolute: true, checkouts: [repoRoot] })
if (isPhysicalPathInside(evidenceRoot, repoRoot)) throw new Error('Evidence must stay outside the checkout')
const runDir = fs.mkdtempSync(path.join(evidenceRoot, `${options.mode}-${options.locale}-`))
console.log(runDir)
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const writeJson = (dir, name, value) =>
  fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(value, null, 2) + '\n')

const TASK_PANEL = '[data-nomi-right-panel="tasks"]'
const TASK_TRIGGER = '[data-task-center-trigger="true"]'
const BATCH = '[data-task-batch-group]'
const SPEND_DIALOG = '[data-spend-confirm-dialog]'

/** The observer owns these IDs for the lifetime of the renderer. It never drives the app. */
function installInventory() {
  const selector = 'button,a[href],[role="button"],[role="tab"],[role="menuitem"],[role="option"],input,select,textarea,[contenteditable="true"]'
  const ids = new WeakMap()
  const clicks = []
  let nextId = 0
  const id = (el) => {
    if (!ids.has(el)) ids.set(el, ++nextId)
    return ids.get(el)
  }
  document.addEventListener('click', (event) => {
    const el = event.composedPath().find((part) => part instanceof Element && part.matches(selector))
    if (event.isTrusted && el) clicks.push({ id: id(el), at: Date.now() })
  }, { capture: true, passive: true })
  window.__canvasWalkInventory = () => ({
    clicks,
    controls: Array.from(document.querySelectorAll(selector)).flatMap((el) => {
      const r = el.getBoundingClientRect()
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return []
      const left = Math.max(0, r.left)
      const top = Math.max(0, r.top)
      const right = Math.min(innerWidth, r.right)
      const bottom = Math.min(innerHeight, r.bottom)
      if (right - left < 2 || bottom - top < 2) return []
      const x = (left + right) / 2
      const y = (top + bottom) / 2
      if (!el.contains(document.elementFromPoint(x, y))) return []
      return [{
        id: id(el),
        tag: el.localName,
        role: el.getAttribute('role'),
        name: (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || el.innerText || '').trim().slice(0, 96),
        disabled: el.matches(':disabled,[aria-disabled="true"]'),
        x, y,
      }]
    }),
  })
}

async function checkWindowsIsolation(smoke) {
  if (process.platform !== 'win32') return null
  const state = await smoke.app.evaluate(({ app, BrowserWindow, screen }, expected) => {
    const displays = screen.getAllDisplays().map(({ bounds }) => bounds)
    const windows = BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed()).map((window) => {
      const bounds = window.getBounds()
      const onScreen = displays.some((display) =>
        bounds.x < display.x + display.width && bounds.x + bounds.width > display.x
        && bounds.y < display.y + display.height && bounds.y + bounds.height > display.y)
      return {
        quiet: window.__nomiQuietWalkPatched === true,
        focused: window.isFocused(),
        focusable: window.isFocusable(),
        onScreen: window.isVisible() && onScreen,
      }
    })
    return {
      windows,
      isolated: app.getPath('userData') === expected.userDataDir
        && process.env.NOMI_SETTINGS_DIR === expected.settingsDir
        && process.env.NOMI_PROJECTS_DIR === expected.projectsDir
        && process.env.NOMI_CAPABILITY_DIR === expected.capabilityDir
        && process.env.NOMI_HOST_CONFIG_ROOT === expected.hostConfigDir
        && process.env.NOMI_WALK_SHELL_HOME === expected.shellHomeDir,
      syntheticCredentials: process.env.NOMI_E2E_SYNTHETIC_CREDENTIAL_STORAGE === '1',
      guarded: process.env.NOMI_TEST_NETWORK_GUARD === '1' && !process.env.NOMI_WALK_ALLOW_ORIGINS,
      foregroundAllowed: process.env.NOMI_WALK_FOREGROUND_OK === '1',
      fixtureLoopback: new URL(process.env.NOMI_E2E_FIXTURE_BASE_URL ?? 'http://invalid.invalid').hostname === '127.0.0.1',
    }
  }, {
    userDataDir: smoke.userDataDir, settingsDir: smoke.settingsDir, projectsDir: smoke.projectsDir,
    capabilityDir: path.join(smoke.tempRoot, 'capability'),
    hostConfigDir: isolatedHostConfigEnv({ hostConfigDir: path.join(smoke.tempRoot, 'host-config') }).set.NOMI_HOST_CONFIG_ROOT,
    shellHomeDir: path.join(smoke.tempRoot, 'shell-home'),
  })
  return state
}

function assertWindowsIsolation(state) {
  if (!state) return
  if (!state.windows.length || state.windows.some(({ quiet, focused, focusable, onScreen }) =>
    !quiet || focused || focusable || onScreen)
    || !state.isolated || !state.syntheticCredentials || !state.guarded
    || state.foregroundAllowed || !state.fixtureLoopback) {
    throw new Error('The Windows canvas walk requires quiet offscreen windows and an isolated loopback fixture')
  }
}

async function withCanvas(name, work, projectSeed = null, checkReceiverAfterClose) {
  const dir = path.join(runDir, name)
  fs.mkdirSync(dir)
  let egress
  let smoke
  let win
  let vendorHosts
  let failure
  let stage = 'egress-watch-start'
  const scenes = []
  const steps = []
  const evidence = {}
  let lastClicks = []
  const readGuard = () => {
    evidence.guard = null
    const guardFailure = networkGuardLogFailure(smoke?.app)
    const entries = egress.read()
    if (guardFailure) entries.push(guardFailure)
    evidence.guard = inspectCanvasEgress(entries, vendorHosts)
    return evidence.guard
  }
  const checkGuard = () => {
    const { failure: guardFailure } = readGuard()
    if (guardFailure) throw new Error('Canvas network guard: ' + guardFailure)
  }
  const recordFailure = (error, failedStage) => {
    const message = String(error.stack || error)
    if (failure) {
      evidence.followupErrors ??= []
      evidence.followupErrors.push({ stage: failedStage, error: message })
      return
    }
    failure = error
    evidence.error = message
    evidence.failureStage = failedStage
  }
  try {
    egress = await startEgressWatch({ logFile: path.join(dir, 'egress.jsonl') })
    stage = 'launch'
    smoke = await launchCoreSmoke({
      name: 'canvas-explore',
      seed: projectSeed,
      needs: ['loopbackProvider', 'paidGenerationRoute'],
      syntheticCredentialStorage: true,
      locale: options.locale,
      emptyViewport: { width: 1280, height: 933 },
      preferences: { 'nomi-color-scheme': 'light' },
      extras: {
        mainRequire: egress.mainRequire,
        env: {
          ...egress.env,
          NOMI_WALK_ALLOW_ORIGINS: '',
          NOMI_DISABLE_AUTO_UPDATE: '1',
        },
      },
    })
    stage = 'egress-startup'
    vendorHosts = vendorHostsOf(path.join(smoke.settingsDir, 'model-catalog.json'))
    if (!vendorHosts.size) throw new Error('No public supplier hosts found in the isolated model catalog')
    await expect.poll(() => readGuard().failure !== 'guard-not-ready', { timeout: stationTimeout() }).toBe(true)
    checkGuard()
    stage = 'isolation-before-open'
    evidence.isolation = { beforeOpen: await checkWindowsIsolation(smoke) }
    assertWindowsIsolation(evidence.isolation.beforeOpen)
    stage = 'open-canvas'
    win = await smoke.openProject()
    stage = 'isolation-after-open'
    evidence.isolation.afterOpen = await checkWindowsIsolation(smoke)
    assertWindowsIsolation(evidence.isolation.afterOpen)
    await ensurePageProbe(win)
    await win.evaluate(installInventory)
    const shot = async (stage) => {
      const image = stage + '.png'
      await win.screenshot({ path: path.join(dir, image) })
      const { controls, clicks } = await win.evaluate(() => window.__canvasWalkInventory())
      lastClicks = clicks
      scenes.push({ stage, image, where: await describeShellLocation(win), controls })
    }
    const step = async (action, fn) => {
      steps.push(action)
      await fn()
    }
    stage = 'canvas-walk'
    await shot('01-canvas')
    evidence.result = await work({ win, project: smoke.project, fixture: smoke.needs.loopbackProvider, step, shot, evidence })
    stage = 'egress-before-close'
    checkGuard()
  } catch (error) {
    recordFailure(error, stage)
    if (win && !win.isClosed()) {
      const image = 'blocked.png'
      await win.screenshot({ path: path.join(dir, image), timeout: 5_000 })
        .then(() => { evidence.failureScreenshot = image }, () => {})
    }
  } finally {
    if (win && !win.isClosed()) {
      lastClicks = await win.evaluate(() => window.__canvasWalkInventory().clicks).catch(() => lastClicks)
      evidence.inputs = (await readPageProbe(win).catch(() => null))?.inputs ?? []
    }
    try {
      await smoke?.close()
    } catch (error) {
      recordFailure(error, 'app-close')
    }
    if (smoke && checkReceiverAfterClose) {
      try {
        checkReceiverAfterClose(smoke.needs.loopbackProvider, evidence)
      } catch (error) {
        recordFailure(error, 'receiver-after-close')
      }
    }
    try {
      await egress?.close()
    } catch (error) {
      recordFailure(error, 'egress-watch-close')
    }
    // Re-read the entire log once both producers have stopped, even if the walk failed.
    if (vendorHosts?.size) {
      try {
        checkGuard()
      } catch (error) {
        recordFailure(error, 'egress-after-close')
      }
    }
    if (failure) evidence.failureScreenshot ??= scenes.at(-1)?.image ?? null
    writeJson(dir, 'walk', {
      ...evidence, commit, locale: smoke?.locale, viewport: smoke?.viewport,
      input: 'Playwright renderer trusted events',
      steps, scenes, clicks: lastClicks,
      ...summarizeInventory(scenes, lastClicks),
    })
  }
  if (failure) throw failure
  return evidence.result
}

async function normalCanvas() {
  return withCanvas('fixed', async ({ win, fixture, step, shot }) => {
    const ctx = { win: () => win, args: ['image'], options: { locale: options.locale } }
    const timelineContent = win.locator('[data-timeline-content]:visible')
    const clips = timelineContent.locator('[data-testid="timeline-clip"][data-clip-type="image"]:visible')
    await step('observe-timeline-before-add', () => FEATURES.preview.goto(ctx))
    await expect(timelineContent).toBeVisible()
    const existingClips = await clips.evaluateAll((elements) => elements.map((element) => element.getAttribute('data-clip-id')))
    await step('select-or-add-image-node', () => FEATURES['canvas-node'].goto(ctx))
    await shot('02-image-node')
    const composer = selectedNodeComposer(win)
    await step('type-image-prompt', async () => {
      const prompt = composer.locator('[data-prompt-box] [contenteditable="true"]').first()
      await prompt.click()
      await prompt.pressSequentially('Wide shot of a lighthouse in fog')
    })
    await step('select-fixture-model', async () => {
      await openNodeModelMenu(win)
      await expandModelMenuMore(win)
      const menu = win.getByRole('listbox').filter({ visible: true })
      const label = win.locator('[data-nomi-select-option-label]').and(win.getByText(FIXTURE_APIMART_MODEL_LABEL, { exact: true }))
      await menu.getByRole('option').filter({ has: label, visible: true }).click()
    })
    await shot('03-before-generate')
    await step('submit-image-from-canvas', () => composer.locator('[data-bar-segment="generate"]').click())
    await step('confirm-and-read-image', () => confirmSpendAndWaitImage(win))
    expect(fixture.images).toHaveLength(1)
    await step('select-image-result', () => selectImageResultNode(win))
    await shot('04-generated-image')
    let resultSource
    await step('read-generated-original-in-lightbox', async () => {
      const imageNode = win.locator('.generation-canvas-v2-node[data-kind="image"]').filter({ visible: true })
      await imageNode.locator('[data-toolbar-action-menu="more-actions"]').click()
      await win.getByTestId('toolbar-action-menu-more-actions').locator('[data-menu-item="fullscreen"]').click()
      const lightbox = win.locator('.workbench-generation__canvas > [role="dialog"]')
      const original = lightbox.locator('img')
      await expect(original).toBeVisible()
      resultSource = await original.evaluate((image) => image.src)
      await shot('04-original-in-lightbox')
      await win.keyboard.press('Escape')
      await expect(lightbox).toBeHidden()
    })
    await step('add-result-to-timeline', () => addSelectedResultToTimeline(win))
    await step('open-preview-and-verify-added-image-clip', () => FEATURES.preview.goto(ctx))
    let addedClip
    await expect.poll(async () => {
      const visibleClips = await clips.evaluateAll((elements) => elements.map((element) => ({
        id: element.getAttribute('data-clip-id'),
        imageSources: [...element.querySelectorAll('img')]
          .filter((image) => image.complete && image.naturalWidth > 0).map((image) => image.src),
      })))
      addedClip = findNewImageClip(existingClips, visibleClips, resultSource)
      return Boolean(addedClip)
    }, { message: 'No new visible timeline clip renders the original generated image' }).toBe(true)
    await shot('05-timeline')
    return { submissions: fixture.images.length, resultSource, addedClip }
  })
}

const documentId = 'canvas-exploration-document'
const designId = 'canvas-exploration-board'
const shotCount = 10
const batchTitles = Array.from({ length: shotCount }, (_, i) => 'Canvas frame ' + String(i + 1).padStart(2, '0'))
// Landing labels task rows by shot number, while the fake provider receives the draft prompt.
const promptsByShotTitle = new Map(batchTitles.map((prompt, i) => [
  uiTextWith(options.locale, 'generationCommon.agentRuntime.shotTitle', { index: i + 1 }), prompt,
]))
function storyboardSeed() {
  const plan = {
    title: 'Canvas exploration',
    profileKey: 'genre.short-drama',
    anchors: [],
    shots: batchTitles.map((title, i) => ({
      index: i + 1, shotId: `shot-${i + 1}`, durationSec: 3, shotKind: 'image',
      anchorIds: [], title, prompt: title,
      modelKey: FIXTURE_APIMART_MODEL, modelVendor: FIXTURE_APIMART_VENDOR,
    })),
  }
  return { nodes: [], groups: [], edges: [], payload: {
    workbenchDocuments: [{
      id: documentId, version: 1, title: 'Canvas exploration', updatedAt: 10,
      contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Synthetic storyboard for the canvas walk.' }] }] },
    }],
    activeDocumentId: documentId,
    storyboardDesignsByDocumentId: {
      [documentId]: [{
        id: designId, documentId, title: plan.title, plan, committed: false, status: 'draft',
        sourceDocumentUpdatedAt: 10, createdAt: 11, updatedAt: 12,
      }],
    },
  } }
}

const actions = fc.array(fc.constantFrom('open-tasks', 'toggle-batch-details', 'cancel-queued'), {
  minLength: 1,
  maxLength: 6,
})

function readSavedCanvasProject(project) {
  return JSON.parse(fs.readFileSync(path.join(project.projectRoot, '.nomi', 'project.json'), 'utf8')).payload
}

function savedDraft(project) {
  const { workbenchDocuments, storyboardDesignsByDocumentId, generationCanvas } = readSavedCanvasProject(project)
  expect(workbenchDocuments.find(({ id }) => id === documentId)?.contentJson).toBeDefined()
  expect(storyboardDesignsByDocumentId[documentId].find(({ id }) => id === designId)?.plan.shots).toHaveLength(shotCount)
  return { workbenchDocuments, storyboardDesignsByDocumentId, generationCanvas }
}

function checkDeclinedReceiver(fixture, evidence) {
  if (!evidence.approval) return
  const workRequests = new Set([...fixture.images, ...fixture.videos, ...fixture.speeches, ...fixture.transcriptions,
    ...fixture.uploads, ...fixture.requests, ...fixture.unexpected]).size
  evidence.receiverAfterClose = {
    workRequests,
    modelListReads: fixture.modelListProbes.length,
    balanceReads: fixture.balanceProbes.length + fixture.accountBalanceProbes.length,
  }
  if (workRequests && evidence.result) evidence.result.violation ??= 'declined-quote-sent-work'
}

function checkSettledReceiver(fixture, evidence) {
  if (!evidence.afterCancellation) return
  evidence.receiverAfterClose = { imageSubmissions: fixture.images.length }
  if (evidence.result && fixture.images.length !== evidence.afterCancellation.submissions.length) {
    evidence.result.violation = 'cancelled-batch-submitted-more-work'
  }
}

async function queueCandidate(actions, name, { decline = false, settle = false } = {}) {
  return withCanvas(name, async ({ win, project, fixture, step, shot, evidence }) => {
    const ctx = { win: () => win, args: [], options: { locale: options.locale } }
    await step('open-storyboard', () => FEATURES.storyboard.goto(ctx))
    const batchButton = win.locator('[data-storyboard-batch="true"]:visible')
    const dialog = win.locator(SPEND_DIALOG)
    fixture.holdTasks(true)
    const draftBefore = decline ? savedDraft(project) : null
    await shot('02-before-batch')
    await step('generate-remaining', () => batchButton.click())
    await expect(dialog).toBeVisible()
    evidence.approval = { visibleText: await dialog.innerText(), submissionsBefore: fixture.images.length }
    expect(evidence.approval.submissionsBefore).toBe(0)
    await shot('03-confirm-batch')
    if (decline) {
      await step('decline-batch-quote', () => dialog.locator('[data-spend-confirm-action="cancel"]').click())
      await expect(dialog).toBeHidden()
      await expect(batchButton).toBeEnabled()
      await shot('04-after-decline')
      await step('save-by-returning-to-library', () => FEATURES.library.goto(ctx))
      const draftUnchanged = isDeepStrictEqual(savedDraft(project), draftBefore)
      await shot('05-library-after-decline')
      return { draftUnchanged, violation: draftUnchanged ? null : 'declined-quote-changed-draft' }
    }
    await step('confirm-batch', () => dialog.locator('[data-spend-confirm-action="confirm"]').click())

    const panel = win.locator(TASK_PANEL)
    const batch = panel.locator(BATCH)
    const batchHeader = batch.locator('[data-task-section]')
    const cancelPattern = options.locale === 'en' ? /cancel.*queued/i : /取消.*排队/
    const cancel = batch.getByRole('button', { name: cancelPattern })
    const details = batchHeader.getByRole('button', { name: uiTextWith(options.locale, 'taskCenter.batch.toggle', {}), exact: true })
    const cancelledText = uiText(options.locale, 'taskCenter.row.cancelled')
    const summaryDone = new RegExp(uiTextPattern(uiText(options.locale, 'taskCenter.summary.done'), { anchored: true }) + '$')
    const observe = async () => {
      const label = await batchHeader.innerText()
      const top = await panel.locator('[data-task-header-summary]').innerText()
      const rows = await batch.locator('[data-task-id][data-task-node-id]').filter({ visible: true })
        .evaluateAll((elements) => elements.map((row) => ({
          id: row.getAttribute('data-task-id'),
          nodeId: row.getAttribute('data-task-node-id'),
          title: row.querySelector('[data-task-title]')?.innerText.trim(),
          group: row.getAttribute('data-task-group'),
          text: row.innerText,
          decodedImage: [...row.querySelectorAll('[data-task-thumbnail] img')].some((img) => img.complete && img.naturalWidth > 0),
        })))
      const submissions = fixture.images.filter(({ path }) => path === '/v1/images/generations')
        .map(({ body, taskId, acceptedAt }) => ({
          prompt: body?.prompt, taskId, acceptedAt, polls: taskId ? fixture.taskPolls(taskId) : 0,
        }))
      return {
        ...readCompletionCount(label), label, top, rows, submissions,
        batchId: await batch.getAttribute('data-task-batch-group'),
        summaryCompleted: Number(top.split(' · ').map((part) => summaryDone.exec(part)?.groups?.count).find(Boolean) ?? 0),
      }
    }
    const observeExpanded = async (phase, check) => {
      if (await details.getAttribute('aria-expanded') === 'false') await step('expand-batch-for-evidence', () => details.click())
      await expect(details).toHaveAttribute('aria-expanded', 'true')
      let snapshot
      await expect.poll(async () => {
        snapshot = await observe()
        evidence[phase] = snapshot
        return check(snapshot)
      }, { timeout: stationTimeout({ operations: 2 }), message: 'Uncovered: missing observable cancellation evidence' }).toBe(null)
      return snapshot
    }
    const processing = (snapshot) => processingSplitFailure(snapshot, promptsByShotTitle)
    let before
    for (const action of actions) {
      if (action === 'open-tasks' && !(await panel.isVisible())) {
        await step(action, () => win.locator(TASK_TRIGGER).click())
        await expect(cancel).toBeVisible({ timeout: stationTimeout() })
        before = await observeExpanded('beforeCancellation', processing)
        await shot('04-queued')
      } else if (action === 'toggle-batch-details' && before) {
        await step(action, () => details.click())
      } else if (action === 'cancel-queued' && before) {
        // These tasks remain held in processing, so any completed count here is a product error.
        before = await observeExpanded('beforeCancellation', processing)
        await expect(cancel, 'Uncovered: the observed batch has no visible cancel action').toBeVisible()
        await step(action, () => cancel.click())
        const after = await observeExpanded('afterCancellation', (snapshot) => cancellationEvidenceFailure(before, snapshot, cancelledText))
        await shot('05-after-cancel')
        if (settle) {
          fixture.holdTasks(false)
          let delivery
          await expect.poll(async () => {
            const snapshot = await observe()
            const nodes = readSavedCanvasProject(project).generationCanvas.nodes
            const results = acceptedDeliveries(after, snapshot, nodes, promptsByShotTitle)
            delivery = evidence.delivery = { snapshot, results }
            return results.length
          }, { timeout: stationTimeout({ operations: 3 }), message: 'The accepted tasks must produce decoded images under their original task IDs' }).toBe(after.submissions.length)
          const footer = win.locator('[data-storyboard-plan-footer] [data-batch-counts]')
          delivery.storyboardCountText = await footer.innerText()
          const correctFooter = uiTextWith(options.locale, 'generationCommon.batchPlan.doneCount', { count: delivery.results.length })
          await shot('06-after-settlement')
          const violation = settledBatchViolation(after, delivery.snapshot, delivery.results, cancelledText)
            ?? (delivery.storyboardCountText.trim() === correctFooter ? null : 'storyboard-count-disagrees-with-delivery')
          return { actions, before, after, delivery, violation }
        }
        return { actions, before, after, violation: queuedCancellationViolation(before, after) }
      }
    }
    return { actions, before, violation: null }
  }, storyboardSeed, decline ? checkDeclinedReceiver : settle ? checkSettledReceiver : undefined)
}

async function exploreQueue({ settle = false } = {}) {
  let attempts = 0
  let sawCancellation = false
  let blocked
  let firstFailure
  let latestFailure
  const property = fc.asyncProperty(actions, async (sequence) => {
    if (blocked) throw blocked
    try {
      const label = 'candidate-' + String(++attempts).padStart(2, '0')
      const result = await queueCandidate(sequence, label, { settle })
      sawCancellation ||= Boolean(result.after)
      if (!result.violation) return true
      latestFailure = { label, ...result }
      firstFailure ??= latestFailure
      return false
    } catch (error) {
      blocked = error
      throw error
    }
  })
  const run = await fc.check(property, {
    seed, numRuns, path: options.path,
    endOnFailure: Boolean(options.path),
    interruptAfterTimeLimit: 240_000,
    markInterruptAsFailure: true,
  })
  const report = {
    commit, locale: options.locale, fastCheck: fc.__version,
    seed: run.seed, path: run.counterexamplePath, generated: run.numRuns, attempts,
    numShrinks: run.numShrinks, interrupted: run.interrupted, sawCancellation,
    firstFailure, latestFailure, blocked: blocked?.message ?? null,
  }
  writeJson(runDir, 'exploration', report)
  console.log(JSON.stringify(report))
  if (blocked) throw blocked
  if (run.interrupted) throw new Error('Queue exploration stopped before its budget finished')
  if (!sawCancellation) throw new Error('No candidate exercised queued cancellation')
  return run.failed
}

try {
  if (options.mode === 'normal') await normalCanvas()
  else if (options.mode === 'decline') {
    const result = await queueCandidate([], 'decline', { decline: true })
    if (result.violation) process.exitCode = 1
  } else if (await exploreQueue({ settle: options.mode === 'settle' })) process.exitCode = 1
} catch (error) {
  console.error(error)
  process.exitCode = 2
}
