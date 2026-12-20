// Only the model stream is synthetic. The application owns the project, tools,
// approval cards, projection acknowledgements and both persisted trace views.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { require as tsxRequire } from 'tsx/cjs/api'
import { launchNomiApp, repoRoot } from '../tests/ux/_launchApp.mjs'
import { newProjectEntry } from '../tests/ux/_shell.mjs'
import { clickOrFail, expect } from '../tests/ux/_assert.mjs'
import { createAgentRuntimeFixture, FIXTURE_TEXT_MODEL_LABEL } from '../tests/ux/agent-runtime-fixture.mjs'
import { readLaneTranscripts } from '../tests/ux/agent-lane-observer.mjs'
import {
  APPROVAL_CARD, CREATION_PANEL, DOCUMENT, chooseAssistantModel, hasToolResult,
  sendCreation, waitForV4TurnIdle,
} from '../tests/ux/agent-runtime-walk-support.mjs'
import { validateLaneTimingCompleteness } from '../dist-electron/agentLane/lanePhaseTiming.mjs'

const output = path.join(repoRoot, 'docs/evidence/2026-12-18-w1-1-a4-sequential-baseline')
const renderer = new Set(['look_at_canvas', 'read_timeline', 'read_script'])
const reads = [...renderer, 'list_models']
const plans = Array.from({ length: 15 }, (_, i) => {
  const mixed = i >= 10
  const names = mixed ? ['read_script', 'ask_user'] : reads
  return names.map((name, j) => ({
    id: 'measure-' + i + '-' + j, name,
    args: name === 'ask_user' ? { questions: [{ question: '选哪个镜头？', options: [
      { id: 'first', label: '远景', description: '交代环境' },
      { id: 'second', label: '近景', description: '突出人物' },
    ] }] } : {},
  }))
})

function checkTrace(row, plan) {
  assert.equal(row.status, 'completed')
  assert.deepEqual(row.tools.map(t => t.toolCallId), plan.map(t => t.id))
  for (const tool of row.tools) assert.equal(tool.failed, false, tool.name + ' failed ' + tool.failureCode)
  const result = validateLaneTimingCompleteness(row, { requireDesktopPhases: true, expectedRendererTools: renderer })
  assert.ok(result.ok, result.errors.join(', '))
  const { model, calls, batches } = row.timing
  assert.equal(model.length, 2)
  assert.deepEqual(calls.map(c => c.toolName), plan.map(c => c.name))
  assert.deepEqual(calls.map(c => c.toolCallId), plan.map(c => c.id))
  assert.equal(batches.length, 1)
  assert.equal(batches[0].peakExecuteConcurrency, 1)
  for (const call of calls) {
    assert.equal(call.blocked, false)
    assert.equal(call.approval.waitedForUser, call.toolName === 'ask_user')
    if (call.toolName === 'list_models') assert.equal(call.port, null)
    if (call.toolName === 'read_timeline') assert.ok(call.resourceVersion)
  }
}

async function measure(win, projectRoot, fixture) {
  const rows = []
  for (const [i, calls] of plans.entries()) {
    const done = 'Measured ' + (i + 1)
    fixture.expectText({ label: 'batch ' + i, reply: { type: 'batch', calls } })
    fixture.expectText({ label: 'results ' + i, match: body => calls.every(call => hasToolResult(body, call.id)),
      reply: { type: 'text', text: done } })
    await sendCreation(win, '核对素材和文稿，第' + (i + 1) + '轮。')
    if (calls.some(c => c.name === 'ask_user')) {
      const card = win.locator(CREATION_PANEL + ' ' + APPROVAL_CARD + '[data-kind="question"]')
      await clickOrFail(card.locator('[data-v4-control="question-option"]').filter({ hasText: '远景' }), 'Select first shot')
    }
    await waitForV4TurnIdle(win, { panel: CREATION_PANEL, doneTimeout: 20_000,
      settledBy: win.locator(CREATION_PANEL).getByText(done, { exact: true }) })
    const sessions = readLaneTranscripts(projectRoot)
    assert.equal(sessions.length, 1)
    const session = sessions[0]
    const file = path.join(path.dirname(session.path), encodeURIComponent(session.sessionId) + '.trace', 'trace.jsonl')
    let turns
    await expect.poll(async () => {
      turns = (await readFile(file, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
      return turns.filter(t => t.timing).length
    }, { timeout: 10_000 }).toBe(i + 1)
    const row = turns[i]
    checkTrace(row, calls)
    const notes = readLaneTranscripts(projectRoot)[0].entries.filter(e => e.type === 'custom' && e.customType === 'nomi.ui.trace')
    assert.equal(notes.length, i + 1)
    const check = validateLaneTimingCompleteness(notes[i].data, { requireDesktopPhases: true, expectedRendererTools: renderer })
    assert.ok(check.ok, check.errors.join(', '))
    assert.deepEqual(notes[i].data.timing.turns, [row.timing])
    rows.push(row.timing)
  }
  return rows
}

function summarize(rows) {
  const calls = rows.flatMap(row => row.calls)
  const batches = rows.flatMap(row => row.batches)
  const samples = {
    queue: rows.map(row => row.queue.durationMs),
    model: rows.flatMap(row => row.model.map(m => m.durationMs)),
    ...Object.fromEntries(['prepare', 'approval', 'execute', 'port', 'finalize', 'visible'].map(phase =>
      [phase, calls.flatMap(call => call[phase] ? [call[phase].durationMs] : [])])),
    ...Object.fromEntries(['executeUnionMs', 'totalSpanUnionMs', 'criticalPathMs'].map(field =>
      [field, batches.map(b => b[field])])),
  }
  const metrics = {}
  for (const [name, values] of Object.entries(samples)) {
    assert.ok(values.length && values.every(v => Number.isFinite(v) && v >= 0))
    values.sort((a, b) => a - b)
    const percentile = p => Number(values[Math.ceil(p * values.length) - 1].toFixed(3))
    metrics[name] = { n: values.length, p50: percentile(0.5), p95: percentile(0.95) }
  }
  return { metrics, batches: batches.map((b, i) => ({ ...b, group: i < 10 ? 'reads' : 'mixed' })) }
}

async function baseline() {
  const { buildWorld } = tsxRequire('../tests/world/index.ts', import.meta.url)
  const world = buildWorld({ projects: [], builtinSeeds: false })
  const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir: world.settingsDir })
  let desktop
  let summary
  try {
    desktop = await launchNomiApp({
      name: 'lane-baseline', world, settleMs: 0, args: ['--no-proxy-server'],
      mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
      env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_E2E_PRODUCTION_FIXTURE: '0', NOMI_DISABLE_AUTO_UPDATE: '1',
        NOMI_RENDERER_URL: '', NOMI_DESKTOP_DEV: '', VITE_DEV_SERVER_URL: '' },
      initialLocalStorage: { 'nomi:locale:v1': 'zh-CN', 'nomi-color-scheme': 'light',
        'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen' },
    })
    const { win, app } = desktop
    assert.ok(win.url().startsWith('file:'))
    assert.ok(await app.evaluate(({ app: main }, dir) => main.getPath('userData') === dir, desktop.userDataDir))
    await clickOrFail(newProjectEntry(win), 'Create isolated project')
    await expect(win.locator(DOCUMENT)).toBeVisible()
    const projects = await win.evaluate(() => window.nomiDesktop.projects.listAsync())
    assert.equal(projects.length, 1)
    const projectRoot = projects[0].rootPath
    assert.ok(projectRoot.startsWith(desktop.projectsDir + path.sep))
    await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL)
    await win.keyboard.press('Escape')
    await win.locator(DOCUMENT).fill('傍晚的海边，灯塔亮了。')
    const rows = await measure(win, projectRoot, fixture)
    summary = {
      execution: 'sequential', transport: 'loopback SSE', paidCalls: 0, validationErrors: 0,
      electron: await app.evaluate(() => process.versions.electron), platform: process.platform, arch: process.arch,
      readBatches: 10, mixedBatches: 5,
      userWaits: rows.flatMap(t => t.calls).filter(c => c.approval.waitedForUser).length,
      ipcRoundtrips: rows.flatMap(t => t.calls).reduce((n, c) => n + (c.port?.ipcRoundtrips ?? 0), 0),
      peakExecuteConcurrency: Math.max(...rows.flatMap(t => t.batches.map(b => b.peakExecuteConcurrency))),
      ...summarize(rows),
    }
  } finally {
    try { await desktop?.close() } finally { await fixture.close() }
  }
  fixture.assertClean()
  assert.equal(fixture.requests.length, plans.length * 2)
  assert.equal(fixture.images.length, 0)
  const lines = [
    '# Sequential desktop baseline', '',
    'Run `pnpm run build` and `node scripts/measure-w1-1-a4-desktop-baseline.mjs`.',
    'An isolated desktop used the real composer, tool handlers, storage and renderer. A guarded loopback server supplied 30 deterministic streaming responses at $0.',
    'Ten batches read the canvas, timeline, script and model catalog. Five paired a script read with an automated click on a question card. Approval times reflect automation speed.',
    'Every persisted batch passed desktop validation and reached peak execution concurrency 1. The trace view matched the session notes.', '',
    'Nearest-rank percentiles in milliseconds. Queue samples are per submission, model samples per request and tool phases per call. Port includes only observed round trips. Visibility measures main publication to main receipt after a renderer frame. Port can overlap other phases.',
    'The span union covers preparation through result persistence. The critical path spans first preparation to last persistence, including scheduling gaps.', '',
    '| Metric | n | P50 | P95 |', '| --- | ---: | ---: | ---: |',
    ...Object.entries(summary.metrics).map(([name, m]) => '| ' + [name, m.n, m.p50, m.p95].join(' | ') + ' |'), '',
  ]
  await mkdir(output, { recursive: true })
  await writeFile(path.join(output, 'baseline.json'), JSON.stringify(summary, null, 2) + '\n')
  await writeFile(path.join(output, 'README.md'), lines.join('\n'))
  console.table(summary.metrics)
}

await baseline()
