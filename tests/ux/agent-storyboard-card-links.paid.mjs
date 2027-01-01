#!/usr/bin/env node
// #631 / #502, same four-shot bookshop request in a fresh project each time.
// Rehearsal (zero real spend): NOMI_PAID_REHEARSAL=no-key node tests/ux/agent-storyboard-card-links.paid.mjs
// Paid, only with the coordinator's one-time authorization and project-supplied env credential:
//   NOMI_SPEND_OK=1 node tests/ux/agent-storyboard-card-links.paid.mjs --rounds 1 --rates <today.json> --ledger <new-stage.json>
//   Read the first round's ledger, then repeat with --rounds 2 and the same --rates/--ledger.
// Each new invocation can use a different NOMI_WALK_OUT (screenshots); the same stage ledger is mandatory.
// Fixed hard reserves: $0.15 each fresh round, $0.45 per three-round stage; no override. Failed/unknown stages stop.
// Rates JSON: {"date":"UTC yyyy-mm-dd","apimart/deepseek-v4-pro":{"input":USD_per_MTok,"output":USD_per_MTok,"cacheRead":USD_per_MTok}}.
// Only text DeepSeek V4 Pro; the image model is exposed for drafting, but ALL non-chat writes are refused by the relay.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { chatRelay } from '../../evals/agent-editing/chat.mjs'
import { openPaidWalk, paidProviderKey, REHEARSAL_ENV, SPEND_OPT_IN_ENV } from './_paidRun.mjs'
import { startRehearsalStandIn } from './_paidNetwork.mjs'
import { ENV_KEY_VAR, redact, redactedError } from './_paidEnvKey.mjs'
import { createRuntimeWalk, openCanvas, sendCanvas, chooseAssistantModel, CANVAS_PANEL, COMPOSER,
  COMPOSER_MODEL, COMPOSER_PERMISSION, ERROR_BAR, APPROVAL_CARD, permissionTier } from './agent-runtime-walk-support.mjs'
import { backToLibrary, canvasFitViewButton } from './_shell.mjs'
import { clickOrFail, expect } from './_assert.mjs'
import { readMacForegroundGuardState } from './_launchApp.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { readLaneTranscripts, laneMessages } from './agent-lane-observer.mjs'
import { ASK, BRAIN, IMAGE, MODEL, PRICE_KEY, newLedger, newTrial, assertReply, assertClicked, stageRoundCount, selectStageLedger, standInReply } from './_agentStoryboardCardLinks.mjs'

const SCRIPT = 'agent-storyboard-card-links.paid.mjs'
const { values } = parseArgs({ options: {
  rounds: { type: 'string' }, rates: { type: 'string' }, ledger: { type: 'string' }, out: { type: 'string' },
} })
const rehearsal = process.env[REHEARSAL_ENV] === 'no-key'
assert.ok(!process.env[REHEARSAL_ENV] || rehearsal, 'Only no-key is allowed here; no real user profile')
assert.ok(rehearsal ? process.env[SPEND_OPT_IN_ENV] !== '1' : process.env[SPEND_OPT_IN_ENV] === '1' && !process.env.CI,
  `Paid run denied. Use ${REHEARSAL_ENV}=no-key for the free walk, or explicit ${SPEND_OPT_IN_ENV}=1 outside CI`)
assert.ok(process.env.NOMI_WALK_FOREGROUND_OK !== '1', 'This walk must remain in the background')
const date = new Date().toISOString().slice(0, 10)
const mode = rehearsal ? 'rehearsal-fake' : 'paid'
const requestedRounds = stageRoundCount(values.rounds, mode)
assert.ok(rehearsal || (values.rates && values.ledger), 'Paid run needs today’s rate file and a persistent stage ledger')
let key = '', rates
const out = walkEvidenceDir({ configured: process.env.NOMI_WALK_OUT })
const stageFile = path.resolve(values.ledger ?? path.join(out, 'stage-ledger.json'))
fs.mkdirSync(path.dirname(stageFile), { recursive: true })
const lockFile = `${stageFile}.lock`
const lock = fs.openSync(lockFile, 'wx', 0o600)
let ledger, stageRounds, trial, round, requestsBefore, paid, relay, failure, stageHeld = 0, stageState = 'in-progress'
const evidence = [], defenses = []
const secrets = () => [...new Set([key, ...(relay?.keys ?? [])].filter(Boolean))]
const safe = value => JSON.parse(redact(JSON.stringify(value), secrets()))
function writeJson(file, value) {
  const temp = `${file}.${process.pid}.tmp`
  const fd = fs.openSync(temp, 'w', 0o600)
  try { fs.writeFileSync(fd, JSON.stringify(safe(value), null, 2)); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  fs.renameSync(temp, file)
}
function persist() {
  stageHeld = Math.max(stageHeld, ledger.spent)
  if (round !== undefined) trial.held = Math.max(trial.held ?? 0, trial.spent)
  const unsettledRequests = round === undefined ? 0 : ledger.calls - requestsBefore - trial.usage.length
  const journal = { date, mode, ledgerPath: stageFile, state: stageState, spent: ledger.spent, calls: ledger.calls,
    singleCapUsd: 0.15, stageCapUsd: 0.45, actualPaidUsd: rehearsal ? 0 : unsettledRequests === 0 ? ledger.spent / 1e6 : null, unsettledRequests,
    meteredOrReservedUsd: ledger.spent / 1e6, held: stageHeld, peakHeldUsd: stageHeld / 1e6, rounds: stageRounds,
    active: round === undefined ? null : { round, spent: trial.spent, held: trial.held, requests: ledger.calls - requestsBefore, usage: trial.usage, finishReasons: trial.finishReasons } }
  writeJson(stageFile, journal) // The metered relay calls this synchronously before every upstream POST.
  writeJson(path.join(out, 'cost-ledger.json'), journal)
}
function safeForeground() {
  assert.equal(readMacForegroundGuardState().violated, false, 'The native foreground guard detected a violation')
}
let rehearsalAnswer
process.argv.splice(2)
process.env.NOMI_WALK_OUT = out
// Pass only the designated evaluation key through the paid entry, never the current profile or other inherited vendor credentials.
const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'CI', 'NOMI_WALK_OUT'].flatMap(name => typeof process.env[name] === 'string' ? [[name, process.env[name]]] : []))
Object.assign(env, { NOMI_REAL_PROFILE_USER_DATA: path.join(out, 'unused-profile'), NOMI_WALK_FOREGROUND_OK: '' })

async function verifyRelayDefenses(upstream) {
  const body = { model: BRAIN.modelKey, stream: true, messages: [{ role: 'user', content: ASK }] }
  const scenarios = [
    { label: 'out-of-turn', route: '/v1/chat/completions', body, active: false },
    { label: 'image', route: '/v1/images/generations', body },
    { label: 'video', route: '/v1/videos/generations', body },
    { label: 'other-write', route: '/v1/files', body },
    { label: 'wrong-model', route: '/v1/chat/completions', body: { ...body, model: 'not-authorized' } },
    { label: 'multiple-candidates', route: '/v1/chat/completions', body: { ...body, n: 2 } },
    { label: 'unsupported-tool-field', route: '/v1/chat/completions', body: { ...body, tools: [{ type: 'function', function: { name: 'foo' }, paid_service: 'media' }] } },
    { label: 'unsupported-tool-choice', route: '/v1/chat/completions', body: { ...body, tool_choice: { type: 'web_search' } } },
    { label: 'extreme-rate', route: '/v1/chat/completions', body, highRate: true },
    { label: 'not-text', route: '/v1/chat/completions', body: { ...body, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://invalid.local' } }] }] } },
    { label: 'query', route: '/v1/chat/completions?unexpected=1', body },
    { label: 'round-cap', route: '/v1/chat/completions', body, cap: 'single' },
    { label: 'stage-cap', route: '/v1/chat/completions', body, cap: 'stage' },
  ]
  for (const scenario of scenarios) {
    const denied = newLedger()
    if (scenario.cap === 'single') denied.single = 1
    if (scenario.cap === 'stage') denied.stage = 1
    const attempt = newTrial()
    const attemptRates = scenario.highRate ? { date, [PRICE_KEY]: { input: 1e100, output: 1e100, cacheRead: 1e100 } } : rates
    const gate = await chatRelay({ upstream, model: MODEL, rates: attemptRates, ledger: denied, trial: attempt, persist() {}, strictText: true })
    try {
      if (scenario.active !== false) gate.start()
      const response = await fetch(gate.origin + scenario.route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(scenario.body) })
      assert.equal(response.status, 403, scenario.label)
      assert.equal(denied.calls, 0, scenario.label)
      assert.throws(() => gate.check(), scenario.label)
      defenses.push({ label: scenario.label, status: response.status, upstreamRequests: denied.calls })
    } finally { await gate.close() }
  }
  writeJson(path.join(out, 'defenses.json'), defenses)
}

const nodeFacts = node => ({ id: node.id, title: node.title, kind: node.kind, role: node.meta?.productionShotRole,
  runId: node.meta?.productionRunId, shotId: node.meta?.productionShotId, hasResult: Boolean(node.result) })
async function readNodes(win, projectId) {
  return (await win.evaluate(async id => (await window.nomiDesktop.projects.readAsync(id)).payload.generationCanvas.nodes, projectId)).map(nodeFacts)
}
function checkTrace(projectRoot) {
  const messages = readLaneTranscripts(projectRoot).flatMap(laneMessages)
  assert.ok(messages.some(message => message.role === 'assistant' && message.stopReason === 'stop'), 'No successful final assistant transcript entry')
  assert.ok(!messages.some(message => message.role === 'assistant' && ['aborted', 'error', 'length'].includes(message.stopReason) || message.role === 'toolResult' && message.isError), 'Assistant or tool failed')
  assert.ok(!messages.some(message => message.role === 'assistant' && Array.isArray(message.content) && message.content.some(part => part.type === 'toolCall' && ['generate', 'export_video'].includes(part.name))), 'Only drafting is permitted')
}
async function runRound(win, walk, iteration) {
  const project = await walk.newProject()
  assert.ok(!stageRounds.some(previous => previous.projectId === project.projectId), 'Project was previously used by this stage')
  await openCanvas(win)
  assert.deepEqual(await readNodes(win, project.projectId), [], 'Project must start empty')
  const panel = win.locator(CANVAS_PANEL)
  await expect(panel.locator(COMPOSER)).toBeVisible()
  const model = paid.label(BRAIN.vendorKey, BRAIN.modelKey)
  assert.ok(model, 'The selected brain must have the authorized catalog label')
  if (!(await panel.locator(COMPOSER_MODEL).innerText()).includes(model)) await chooseAssistantModel(win, model, CANVAS_PANEL)
  await expect(panel.locator(COMPOSER_MODEL)).toContainText(model)
  if (await panel.locator(COMPOSER).getAttribute('data-approval-mode') !== 'request') {
    await clickOrFail(panel.locator(COMPOSER_PERMISSION), 'Request approval mode')
    await clickOrFail(panel.locator(permissionTier('request')), 'Never auto-authorize generation')
  }
  await expect(panel.locator(COMPOSER)).toHaveAttribute('data-approval-mode', 'request')
  const fitButton = canvasFitViewButton(win)
  await expect(fitButton).toBeVisible()
  const fitView = await fitButton.getAttribute('aria-label')
  assert.ok(fitView?.trim(), 'Fit button needs an accessible name before the request')
  if (rehearsal) rehearsalAnswer = standInReply(fitView)
  await walk.snap(`round-${iteration}-before`)
  relay.start()
  await sendCanvas(win, ASK)
  const answers = panel.locator('[data-v4-block="assistant"] [data-v4-markdown]')
  await expect.poll(async () => {
    relay.check(); safeForeground()
    if (await panel.locator(APPROVAL_CARD).first().isVisible() || await win.locator('[data-spend-confirm-dialog]').first().isVisible()) throw Error('Unexpected intervention: never approve generation')
    if (await panel.locator(ERROR_BAR).first().isVisible()) throw Error('Assistant error')
    return trial.usage.length > 0 && (await panel.locator(COMPOSER).getAttribute('data-mode')) !== 'running' && await answers.count() > 0
  }, { timeout: stationTimeout({ turns: 4 }) }).toBe(true)
  relay.stop()
  assert.equal(trial.finishReasons.at(-1), 'stop', 'Final response did not complete normally')
  assert.equal(trial.usage.length, ledger.calls - requestsBefore, 'Every upstream request needs a usage receipt')
  checkTrace(project.projectRoot)
  // Read the project from its canonical persistence API, and insist on exactly the same IDs in the rendered reply.
  const nodes = await readNodes(win, project.projectId)
  const text = (await answers.allInnerTexts()).join('\n').trim()
  const holders = answers.locator('[data-thing-tag="node"]')
  const links = await holders.evaluateAll(items => items.map(item => {
    const url = item.getAttribute('data-thing-url') || ''
    const button = item.querySelector('button')
    const match = /^nomi:canvas\/([^?]+)$/.exec(url)
    return { id: match ? decodeURIComponent(match[1]) : '', label: button?.innerText.trim() || '', disabled: !button || button.disabled }
  }))
  const visibleNames = await win.locator('button:visible').evaluateAll(items => items.flatMap(button => [button.innerText.trim(), button.getAttribute('aria-label'), button.getAttribute('title')]).filter(Boolean))
  const mentions = assertReply(text, visibleNames, nodes, links)
  if (rehearsal) assert.deepEqual(mentions, [{ name: fitView, exists: true }], 'Rehearsal must exercise button-name checks')
  await clickOrFail(fitButton, 'Fit canvas')
  // Clear the selection in the empty stage margin, so a selected card's composer does not change the reveal target.
  const stage = await win.locator('.generation-canvas-v2__stage').boundingBox()
  assert.ok(stage)
  await win.mouse.click(stage.x + 30, stage.y + 30)
  await clickOrFail(fitButton, 'Fit unselected canvas')
  await walk.snap(`round-${iteration}-reply`)
  const clicked = []
  for (const [index, link] of links.entries()) {
    const button = holders.nth(index).locator('button')
    await expect(button).toBeEnabled()
    await clickOrFail(button, `Locate card ${index + 1}`)
    const locate = () => win.evaluate(id => {
      const stage = document.querySelector('.generation-canvas-v2__stage')?.getBoundingClientRect()
      const node = [...document.querySelectorAll('.react-flow__node')].find(element => element.dataset.id === id)
      if (!stage || !node) return null
      const rect = node.getBoundingClientRect()
      // The bottom docks are outside the actual free canvas region. Measure their visible tops, never assume y centre of the whole stage.
      const docks = [...document.querySelectorAll('.workbench-generation [data-canvas-bottom-dock]')].filter(element => element.checkVisibility()).map(element => element.getBoundingClientRect()).filter(dock => dock.width > 0 && dock.height > 0 && dock.right > stage.left && dock.left < stage.right && dock.top > stage.top + stage.height / 2 && dock.top < stage.bottom)
      const bottom = Math.min(stage.bottom, ...docks.map(dock => dock.top))
      const located = [...document.querySelectorAll('[data-node-pointer-located="true"]')].some(row => row.getAttribute('data-node-pointer-id') === id)
      return { located, x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2),
        stageCenterX: Math.round(stage.left + stage.width / 2), stageCenterY: Math.round((stage.top + bottom) / 2),
        inside: rect.left >= stage.left - 1 && rect.right <= stage.right + 1 && rect.top >= stage.top - 1 && rect.bottom <= bottom + 1 }
    }, link.id)
    await expect.poll(async () => {
      const location = await locate()
      return Boolean(location?.located && location.inside && Math.abs(location.x - location.stageCenterX) <= 4 && Math.abs(location.y - location.stageCenterY) <= 4)
    }, { timeout: stationTimeout({ operations: 1 }) }).toBe(true)
    clicked.push({ ...link, location: await locate() })
    await walk.snap(`round-${iteration}-target-${index + 1}`)
  }
  assertClicked(nodes, clicked)
  safeForeground()
  const result = { round: iteration, projectId: project.projectId, text, nodes, visibleNames, mentions, clicked,
    usage: [...trial.usage], finishReasons: [...trial.finishReasons], spent: trial.spent, held: trial.held, requests: ledger.calls - requestsBefore, passed: true }
  evidence.push(result)
  writeJson(path.join(out, 'rounds.json'), evidence)
  return result
}

try {
  const saved = fs.existsSync(stageFile) ? JSON.parse(fs.readFileSync(stageFile, 'utf8')) : null
  const candidateLedger = selectStageLedger(saved, { mode, date, rounds: requestedRounds, ledgerPath: stageFile })
  // No credential read or connection before the existing stage and requested phase agree.
  rates = rehearsal && !values.rates ? { date, [PRICE_KEY]: { input: 1.0285712, output: 3.0857144, cacheRead: 0.1028568 } }
    : JSON.parse(fs.readFileSync(path.resolve(values.rates), 'utf8'))
  const price = rates[PRICE_KEY]
  assert.ok(rates.date === date && [price?.input, price?.output, price?.cacheRead].every(n => Number.isFinite(n) && n > 0) && price.cacheRead <= price.input,
    'Current input/output/cache USD per million tokens for the selected model are required')
  key = rehearsal ? '' : paidProviderKey(ENV_KEY_VAR)
  assert.ok(rehearsal || key, 'Missing explicitly provided evaluation credential (no profile fallback)')
  if (rehearsal) env[REHEARSAL_ENV] = 'no-key'
  else Object.assign(env, { [ENV_KEY_VAR]: key, [SPEND_OPT_IN_ENV]: '1' })
  ledger = candidateLedger
  stageRounds = saved?.rounds ?? []
  stageHeld = saved?.held ?? ledger.spent
  persist()
  let launchEnv
  paid = await openPaidWalk(SCRIPT, SCRIPT.replace('.paid.mjs', ''), [BRAIN, IMAGE], {
    env, argv: [],
    buildMarkers: ['previousDraftCards', 'nomi:canvas/'],
    createWalk: (name, options) => { launchEnv = options.env; return createRuntimeWalk(name, { env: launchEnv }) },
    startStandIn: options => startRehearsalStandIn({ ...options, answerChat: (...args) => rehearsalAnswer(...args) }),
    recordAllowedBodies: true, judgesBodyInRehearsal: true, rehearsalShots: requestedRounds * 3,
  })
  const upstream = paid.vendorUpstream()
  if (rehearsal) {
    assert.match(upstream.target, /^http:\/\/127\.0\.0\.1:/)
    await verifyRelayDefenses(upstream)
  } else assert.equal(new URL(upstream.target).origin, 'https://api.apimart.ai')
  trial = newTrial()
  const ledgerTrial = trial
  relay = await chatRelay({ upstream, model: MODEL, rates, ledger, trial: ledgerTrial, persist, strictText: true })
  Object.assign(launchEnv, upstream.launchEnvVia(relay.origin), { NOMI_WALK_ALLOW_ORIGINS: '' })
  const { walk } = paid
  const { win } = await walk.start({ first: true })
  await walk.resizeWindow(1440, 900)
  await paid.lockToAuthorizedModels(win)
  safeForeground()
  const first = stageRounds.length + 1
  for (let i = first; i < first + requestedRounds; i++) {
    if (i !== first) await backToLibrary(win, { timeout: stationTimeout({ operations: 2 }) })
    Object.assign(ledgerTrial, newTrial())
    round = i; requestsBefore = ledger.calls
    persist()
    const result = await runRound(win, walk, i)
    stageRounds.push({ round: i, projectId: result.projectId, passed: true, spent: result.spent, held: result.held, requests: result.requests })
    round = undefined
    persist()
  }
  assert.ok(paid.readAllowedRequests().every(entry => entry.method !== 'POST' || /\/chat\/completions$/.test(entry.url ?? entry.path ?? '')), 'Unexpected non-chat POST')
  assert.equal(evidence.length, requestedRounds)
  relay.check(); safeForeground()
} catch (error) {
  failure = redactedError(error, secrets())
  // Stop authorizing requests immediately on any UI, ledger or validation failure, before teardown awaits.
  try { relay?.stop() } catch { /* preserve the original failure; the reservation remains held */ }
} finally {
  try {
    if (paid) {
      const verdict = await paid.finish(failure)
      if (!failure && !verdict?.passed) failure = Error('Paid walk did not pass')
    }
    relay?.check()
    safeForeground()
  } catch (error) { failure ??= redactedError(error, secrets()) }
  try { await relay?.close() } catch (error) { failure ??= redactedError(error, secrets()) }
  try {
    if (ledger) { stageState = failure ? 'failed' : 'complete'; persist() }
  } catch (error) { failure ??= redactedError(error, secrets()) }
  fs.closeSync(lock)
  fs.rmSync(lockFile, { force: true })
  if (failure) { console.error(failure.message); process.exitCode = 1 }
}
