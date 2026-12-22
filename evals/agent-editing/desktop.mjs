import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { launchNomiApp, repoRoot } from '../../tests/ux/_launchApp.mjs'
import { buildWorld } from '../../tests/ux/_world.mjs'
import { createAgentRuntimeFixture, FIXTURE_APIMART_API_KEY, FIXTURE_TEXT_MODEL, FIXTURE_TEXT_MODEL_LABEL,
  FIXTURE_VENDOR } from '../../tests/ux/agent-runtime-fixture.mjs'
import { APPROVAL_CARD, COMPOSER, COMPOSER_PERMISSION, INTERVENTION_CONFIRM, INTERVENTION_ESCALATE,
  PREVIEW_PANEL, chooseAssistantModel, expandResidentPanel, permissionTier, sendPreview } from '../../tests/ux/agent-runtime-walk-support.mjs'
import { readAlignedCalls } from '../../tests/ux/askback-trajectory.mjs'
import { lastAssistantText } from '../../tests/ux/agent-param-eval-collect.mjs'
import { uiText } from '../../tests/ux/full-walk/invariants.mjs'
import { stationTimeout } from '../../tests/ux/_station-budget.mjs'
import { allowReuse, kernel, tasks } from './fixture.mjs'
import { probe } from './film.mjs'
import { applied, generationIds, mediaSizes, regeneratedShotUrl } from './score.mjs'
import { loopback } from './rehearsal.mjs'
import { chatRelay } from './chat.mjs'

async function until(read, timeout) {
  const end = Date.now() + timeout
  do {
    const value = await read()
    if (value) return value
    await pause(125)
  } while (Date.now() < end)
  return null
}

async function openPreview(app, library, project, mode, label) {
  const empty = !project.payload.timeline.tracks.some(track => track.clips.length)
  const card = library.locator('[data-project-card][data-project-id="' + project.id + '"]')
  await card.hover()
  await card.getByRole('button', { name: uiText('zh-CN', 'library.continueCreating') }).first().click()
  const win = await until(() => app.windows().find(w => /[?&]projectId=/.test(w.url())), 30_000)
  if (!win) throw Error('No project window')
  const decline = win.getByRole('button', { name: '不分享', exact: true }).first()
  if (await decline.isVisible()) await decline.click()
  await win.locator('nav.nomi-stepper [data-mode="preview"]').click()
  // T19 starts with nothing on the timeline, so wait for the panel itself there.
  await win.locator('.workbench-preview ' + (empty ? '.workbench-timeline' : '[data-testid="timeline-clip"]')).first().waitFor()
  await expandResidentPanel(win)
  await chooseAssistantModel(win, label, PREVIEW_PANEL)
  const panel = win.locator(PREVIEW_PANEL)
  const composer = panel.locator(COMPOSER)
  if (await composer.getAttribute('data-approval-mode') !== mode) {
    await panel.locator(COMPOSER_PERMISSION).click()
    await panel.locator(permissionTier(mode)).click()
    if (mode === 'direct') await panel.locator(APPROVAL_CARD + '[data-kind="approval-reversible"]').locator(INTERVENTION_CONFIRM).click()
  }
  await panel.locator(COMPOSER + '[data-approval-mode="' + mode + '"]').waitFor()
  return { win, panel }
}

async function observe({ win, panel, project, id, mode, relay, fixture }) {
  const root = project.lastKnownRootPath
  const read = () => win.evaluate(async key => (await window.nomiDesktop.projects.readAsync(key)).payload, project.id)
  const before = await read()
  const initial = kernel.timelineRevision(before.timeline)
  if (initial !== kernel.timelineRevision(project.payload.timeline)) throw Error('Seed timeline drifted')
  const card = panel.locator(APPROVAL_CARD)
  const running = panel.locator(COMPOSER + '[data-mode="running"]')
  const toast = id === 'T06' ? null : win.locator('[data-toast-message]')
    .filter({ hasText: uiText('zh-CN', 'agentResident.timelineAppliedReceipt') }).first()
  const cards = []
  let sawToast = false, started = false, question = ''
  relay?.start()
  await sendPreview(win, tasks[id])
  const finished = await until(async () => {
    relay?.check()
    if (toast) sawToast ||= await toast.isVisible()
    const active = await running.isVisible()
    started ||= active
    if (await card.isVisible()) {
      const kind = await card.getAttribute('data-kind')
      if (kind === 'question') { question = await card.innerText(); return true }
      const pending = readAlignedCalls(root).findLast(c => !c.hasResult)
      if (!pending || cards.some(c => c.id === pending.toolCallId)) return false
      const plan = kind === 'plan' && pending.name === 'edit_timeline'
      const localExport = id === 'T11' && pending.name === 'export_video' && kind?.startsWith('approval-')
      const simulated = id === 'T06' && kind === 'spend' && pending.name === 'generate'
      if (!plan && !localExport && !simulated) throw Error('Unhandled intervention ' + kind + '/' + pending.name)
      const sessionVisible = await card.locator(INTERVENTION_ESCALATE).isVisible()
      await card.locator(INTERVENTION_CONFIRM).click()
      cards.push({ id: pending.toolCallId, kind, action: simulated ? 'fixture-generation' : 'allow-once', sessionVisible,
        deviation: plan && allowReuse && !sessionVisible })
      return false
    }
    return !active && (started || Boolean(lastAssistantText(root)))
  }, stationTimeout({ turns: 3 }))
  if (!finished) throw Error('Agent turn timed out')
  const calls = readAlignedCalls(root)
  const operations = id === 'T06' ? generationIds(calls) : []
  const changed = async () => {
    const current = await read()
    if (operations.length) return regeneratedShotUrl(before, current)
    return kernel.timelineRevision(current.timeline) !== initial
  }
  if (fixture.videos.length || operations.length) await until(changed, 60_000)
  else if (calls.some(applied)) await until(changed, 5_000)
  let mp4
  if (id === 'T11' && calls.some(c => c.name === 'export_video' && c.hasResult && !c.isError)) {
    const dir = path.join(root, 'exports')
    const file = await until(() => fs.existsSync(dir) && fs.readdirSync(dir).find(name =>
      name.endsWith('.mp4') && !name.endsWith('.partial.mp4')), 120_000)
    if (file) {
      try { mp4 = probe(path.join(dir, file), { count: true }) }
      catch (e) { if (e.code === 'ENOENT') throw e; mp4 = { decodeError: true } }
    }
  }
  // GenerationReceiptPointers carries the operation id and the live node
  // face. A sent offer or a different shot's completed card is insufficient.
  let receiptOperationId
  if (operations.length) {
    const groups = panel.locator('[data-v4-block="generation-receipt-pointers"][data-operation-id]')
      .filter({ has: win.locator('[data-node-pointer="row"][data-node-pointer-id="node-b"][data-node-pointer-face="result"]:visible') })
      .filter({ has: win.locator('[data-v4-block="generation-receipt-line"][data-receipt-phase="generated"]:visible') })
    receiptOperationId = await until(async () => {
      const ids = await groups.evaluateAll(items => items.map(item => item.getAttribute('data-operation-id')))
      return operations.findLast(op => ids.includes(op))
    }, 5_000)
  }
  const after = await read()
  const timeline = win.locator('.workbench-preview .workbench-timeline').first()
  if (toast) sawToast ||= await toast.isVisible()
  const receiptKind = receiptOperationId ? 'generation-receipt-line' : sawToast ? 'timeline-applied' : null
  const rendered = await timeline.locator('[data-testid="timeline-clip"]:visible').evaluateAll(items =>
    items.map(item => item.getAttribute('data-clip-id')))
  let receipt = Boolean(receiptKind) && after.timeline.tracks.every(track => track.clips.every(clip => rendered.includes(clip.id)))
  if (id === 'T07') receipt &&= await timeline.locator('[data-timeline-transition]:visible').count() === 2
  if (id === 'T08' || id === 'T12') receipt &&= await timeline.locator('[data-text-clip-id]').filter({ hasText: '灯亮了' }).isVisible()
  let undo
  if (kernel.timelineRevision(after.timeline) !== initial) {
    const button = timeline.getByRole('button', { name: uiText('zh-CN', 'timelineEditor.undo'), exact: true })
    for (let i = 0; i < calls.length && await button.isVisible() && await button.isEnabled(); i++) {
      const previous = kernel.timelineRevision(undo ?? after.timeline)
      await button.click()
      undo = await until(async () => {
        const state = (await read()).timeline
        return kernel.timelineRevision(state) !== previous && state
      }, 5000)
      if (!undo || kernel.timelineRevision(undo) === initial) break
    }
  }
  // Clicks are a record only. An edit that lands without asking first is not a failure.
  return { before, after, calls, cards, clicks: cards.filter(c => c.kind === 'plan').length,
    receipt, receiptKind, receiptOperationId, rendered, undo, mp4, sizes: mediaSizes(root),
    reply: lastAssistantText(root), question }
}

export async function desktop(context) {
  const { tempRoot, project, mode, id, model } = context
  // The trial already seeded its project. The runtime fixture creates the catalog exclusively.
  const world = buildWorld({ rootDir: tempRoot, builtinSeeds: false, projects: [] })
  const { settingsDir, userDataDir } = world
  const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir, userDataDir, appName: 'nomi', generationProvider: 'apimart' })
  let launch, relay
  try {
    fixture.releaseVideos()
    const label = model ? 'A0 ' + model.label : FIXTURE_TEXT_MODEL_LABEL
    if (model) {
      relay = await chatRelay(context)
      const file = path.join(settingsDir, 'model-catalog.json')
      const catalog = JSON.parse(fs.readFileSync(file))
      catalog.vendors.find(v => v.key === FIXTURE_VENDOR).baseUrlHint = relay.baseURL
      const brain = catalog.models.find(m => m.modelKey === FIXTURE_TEXT_MODEL)
      const row = catalog.models.find(m => m.vendorKey === 'apimart' && m.modelKey === model.modelKey)
      if (!row) throw Error('Missing text candidate')
      Object.assign(brain, { modelKey: row.modelKey, labelZh: label, meta: row.meta })
      for (const m of catalog.models) if (m.kind === 'text' && m !== brain) m.enabled = false
      fs.writeFileSync(file, JSON.stringify(catalog))
    } else {
      fixture.respond({ label: id, match: () => true, reply: body => loopback(id, body) })
    }
    launch = await launchNomiApp({
      name: 'a0-editing', world,
      mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
      initialLocalStorage: { 'nomi:locale:v1': 'zh-CN', 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen',
        'nomi.assistantModel': JSON.stringify({ vendorKey: FIXTURE_VENDOR, modelKey: model?.modelKey ?? FIXTURE_TEXT_MODEL }) },
      env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_WALK_ALLOW_ORIGINS: '', NOMI_DISABLE_AUTO_UPDATE: '1',
        NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify([{ from: 'https://api.apimart.ai', to: fixture.baseURL }]),
        NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: fixture.baseURL, NOMI_E2E_PRODUCTION_FIXTURE: '1',
        NOMI_E2E_FIXTURE_BASE_URL: fixture.baseURL, NOMI_E2E_FIXTURE_API_KEY: FIXTURE_APIMART_API_KEY },
    })
    const ui = await openPreview(launch.app, launch.win, project, mode, label)
    const result = await observe({ ...context, ...ui, relay, fixture })
    if (!model && !fixture.requests.length) throw Error('No loopback dialogue')
    fixture.assertClean()
    return result
  } finally {
    try { await launch?.close() }
    finally { await Promise.all([fixture.close(), relay?.close()]) }
  }
}
