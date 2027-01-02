#!/usr/bin/env node
// 分镜点了头，参考图先在本机假供应商那里停住；这时到画布上删掉那一镜，再放行参考图。
// 看真的第二张确认卡、主进程的账、供应商收到几次。不连外网。
// pnpm run build && NOMI_WALK_OUT=/tmp/consent node tests/ux/storyboard-rebuilt-consent.walk.mjs
import fs from 'node:fs'
import path from 'node:path'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { buildWorld } from './_world.mjs'
import { createAgentRuntimeFixture, FIXTURE_APIMART_MODEL, FIXTURE_APIMART_API_KEY, FIXTURE_APIMART_VENDOR } from './agent-runtime-fixture.mjs'
import { clickOrFail, expect, screenshotSettled } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { canvasFitView, collapseAgentPanel, switchGenerationView, switchWorkspace } from './_shell.mjs'
import { readProject } from './agent-runtime-walk-support.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const cases = [
  { name: 'same', old: FIXTURE_APIMART_MODEL, next: FIXTURE_APIMART_MODEL, known: true },
  { name: 'changed', old: FIXTURE_APIMART_MODEL, next: 'gemini-nano-banana-2.1-ext', known: true },
  { name: 'unknown-changed', old: FIXTURE_APIMART_MODEL, next: 'gemini-nano-banana-2.1-ext', known: false },
  { name: 'unknown-same', old: FIXTURE_APIMART_MODEL, next: FIXTURE_APIMART_MODEL, known: false },
  { name: 'keyframe-edit', old: FIXTURE_APIMART_MODEL, next: FIXTURE_APIMART_MODEL, known: true, keyframeEdit: true },
  { name: 'keyframe-revert', old: FIXTURE_APIMART_MODEL, next: FIXTURE_APIMART_MODEL, known: true, keyframeEdit: true, revert: true },
]
const selected = process.env.NOMI_CONSENT_CASE
if (selected && !cases.some(item => item.name === selected)) throw new Error(`unknown scenario: ${selected}`)
const locale = process.env.NOMI_WALK_LOCALE === 'en' ? 'en' : 'zh-CN'
const out = walkEvidenceDir({ configured: process.env.NOMI_WALK_OUT })
const DESIGN = 'sb-consent'
const PROJECT = 'project-rebuild-consent'
const OLD_NODE = 'old-shot-two'
const PROMPT = 'Consent proof shot two white sailboat'
const FRAME_ONE = 'Actor walks, Opening frame one'
const FRAME_TWO = 'Actor walks, Opening frame two'
const timeout = stationTimeout({ operations: 5 })

async function runScenario(scenario) {
  const root = makeTempDir(`nomi-rebuild-consent-${scenario.name}-`)
  const fixtureSettings = path.join(root, 'fixture-settings')
  const userDataDir = path.join(root, 'user-data')
  const evidence = path.join(out, scenario.name)
  fs.mkdirSync(evidence, { recursive: true })
  const log = path.join(evidence, 'network.jsonl')
  const report = { scenario, checkpoints: [], posts: [] }
  const record = (step, value) => { report.checkpoints.push({ step, value }); console.log(scenario.name, step, JSON.stringify(value)) }
  const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir: fixtureSettings, userDataDir, appName: 'nomi', generationProvider: 'apimart' })
  let app, win
  const anchors = [{ id: 'actor', name: 'Actor', kind: 'character', carrier: 'visual', description: 'Reference proof actor', modelKey: FIXTURE_APIMART_MODEL, modelVendor: FIXTURE_APIMART_VENDOR }]
  // 首帧那一波要等参考卡出来：压住参考卡，就是「点了头、首帧还没发出去」的窗口。
  // 行只在提示词里提到「Actor」时才依赖它的卡（anchorIds 不起作用），所以两段首帧词都提它。
  const videoShot = (index, prompt, framePrompt) => ({ index, shotId: `shot-${index}`, shotKind: 'video', durationSec: 5, anchorIds: ['actor'], prompt, modelKey: 'doubao-seedance-2.0', modelVendor: FIXTURE_APIMART_VENDOR, frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: framePrompt } }] })
  const plan = scenario.keyframeEdit
    ? { title: 'Keyframe edit proof', anchors, shots: [videoShot(1, 'Keyframe proof shot one', FRAME_ONE), videoShot(2, PROMPT, FRAME_TWO)] }
    : {
        title: 'Consent proof', anchors,
        shots: [
          { index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 2, anchorIds: ['actor'], prompt: 'Actor walks, Consent proof shot one', modelKey: FIXTURE_APIMART_MODEL, modelVendor: FIXTURE_APIMART_VENDOR },
          { index: 2, shotId: 'shot-2', shotKind: 'image', durationSec: 2, anchorIds: [], prompt: PROMPT },
        ],
      }
  const old = {
    id: OLD_NODE, kind: 'image', title: 'Old shot two', prompt: PROMPT, position: { x: 300, y: 100 }, status: 'error', error: 'HTTP 429',
    runs: [{ id: 'old-run', status: 'error', startedAt: 1, completedAt: 1, attempt: { vendorKey: FIXTURE_APIMART_VENDOR, modelKey: scenario.old } }],
    meta: { storyboardDesignId: DESIGN, shotId: 'shot-2', modelKey: scenario.old, modelVendor: FIXTURE_APIMART_VENDOR },
  }
  const project = {
    id: PROJECT, name: 'Consent proof isolated',
    payload: {
      workbenchDocuments: [{ id: 'doc-1', version: 1, title: 'Consent proof', updatedAt: 1, contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [] }] } }],
      activeDocumentId: 'doc-1', timeline: null,
      generationCanvas: { nodes: scenario.keyframeEdit ? [] : [old], edges: [], selectedNodeIds: [], groups: [] },
      storyboardDesignsByDocumentId: { 'doc-1': [{ id: DESIGN, documentId: 'doc-1', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] },
    },
  }
  const catalog = JSON.parse(fs.readFileSync(path.join(fixtureSettings, 'model-catalog.json'), 'utf8'))
  // The product owner generates the project and the catalog with the approved fixture credential.
  const world = await buildWorld({ rootDir: root, projects: [project],
    encryptedApiKeys: { [FIXTURE_APIMART_VENDOR]: catalog.apiKeysByVendor[FIXTURE_APIMART_VENDOR] },
  })
  const projectRoot = world.projects[0].lastKnownRootPath ?? world.projects[0].rootPath
  expect(world.projects[0].id).toBe(PROJECT)
  report.projectRoot = projectRoot
  try {
    // Official pricing when known, isolated fixture address (no recognized public rate) when unknown.
    ;({ app, win } = await launchNomiApp({
      name: `storyboard-rebuilt-consent-${scenario.name}`, world, settleMs: 0,
      initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen' },
      mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
      args: ['--no-proxy-server'],
      env: {
        NOMI_WALK_ALLOW_ORIGINS: '', NOMI_TEST_NETWORK_GUARD: '1', NOMI_WALK_NET_LOG: log, NOMI_DISABLE_AUTO_UPDATE: '1',
        NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify([{ from: 'https://api.apimart.ai', to: fixture.baseURL }]),
        NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: fixture.baseURL,
        NOMI_E2E_PRODUCTION_FIXTURE: scenario.known ? '0' : '1',
        NOMI_E2E_FIXTURE_BASE_URL: fixture.baseURL, NOMI_E2E_FIXTURE_API_KEY: FIXTURE_APIMART_API_KEY,
      },
    }))
    const defaultSelection = { schemaVersion: 2, byKind: { image: { modelKey: scenario.next, vendorKey: FIXTURE_APIMART_VENDOR } } }
    const saved = await win.evaluate(value => window.nomiDesktop.settings.generationModelDefaults.set(value), defaultSelection)
    expect(saved.byKind.image).toEqual(defaultSelection.byKind.image)
    const card = win.locator('[data-spend-confirm-dialog]:visible').last()
    const snap = name => screenshotSettled(win, { path: path.join(evidence, `${name}.png`) })
    const nodes = async () => (await readProject(win, PROJECT)).payload.generationCanvas.nodes
    const rebuilt = async () => (await nodes()).find(node => node.meta?.shotId === 'shot-2' && node.id !== OLD_NODE)
    // Canvas-owned Runs are intentionally absent from the ordinary Production list.
    // The true main-process run snapshots prove what was authorized at this exact node.
    const ledger = () => {
      const runsDir = path.join(projectRoot, '.nomi', 'runs')
      return fs.readdirSync(runsDir).map(id => JSON.parse(fs.readFileSync(path.join(runsDir, id, 'run.json'), 'utf8')).run)
    }
    const shotOnePosts = () => fixture.images.filter(row => String(row.body?.prompt).includes('Consent proof shot one'))
    const shotPosts = () => fixture.images.filter(row => String(row.body?.prompt).includes(PROMPT))
    const open = win.locator('[data-project-card]', { hasText: project.name }).first()
    await expect(open).toBeVisible({ timeout })
    await open.dblclick()
    await switchWorkspace(win, 'creation')
    await collapseAgentPanel(win)
    await openStoryboardEditor(win, DESIGN)
    await clickOrFail(win.locator('[data-storyboard-batch="true"]'), '打开分镜批量卡')
    await expect(card).toBeVisible({ timeout })
    if (!scenario.keyframeEdit) {
      const checkbox = card.getByRole('checkbox', { name: new RegExp(PROMPT) })
      await expect(checkbox).toBeEnabled()
      if (!(await checkbox.isChecked())) await checkbox.check()
    }
    const firstText = await card.innerText()
    record('first-card', firstText)
    if (scenario.keyframeEdit) expect(firstText, '首帧提到了 Actor：第一张确认卡要列出它，首帧才会等它').toContain('Actor')
    const totals = card.locator('[data-batch-plan-cost]').first()
    if (scenario.known) await expect(totals.locator('[data-batch-plan-cost-amount]')).toBeVisible()
    else await expect(totals).toHaveText(uiText(locale, 'generationCommon.composer.sendCost.unknownPill'))
    await snap('01-first-approval')
    fixture.holdTasks(true)
    await clickOrFail(card.locator('[data-spend-confirm-action="confirm"]'), '批准第一张卡')
    if (scenario.keyframeEdit) {
      await expect.poll(() => fixture.images.length, { timeout, message: '参考卡已真发到本机供应商' }).toBe(1)
      const framePosts = text => fixture.images.filter(row => String(row.body?.prompt).includes(text))
      expect([...framePosts('Opening frame one'), ...framePosts('Opening frame two')], '参考卡没出好，首帧还没发').toHaveLength(0)
      record('frames-held', fixture.images.map(row => row.body?.prompt))
      const row2 = win.locator('[data-storyboard-editor="true"] [data-storyboard-row="2"]')
      await clickOrFail(row2.locator('[data-shot-frame-item="frame-1"]'), '打开第 2 镜的首帧')
      const editorBox = row2.getByRole('textbox', { name: uiTextWith(locale, 'storyboardEditor.frames.framePromptAria', { index: 2, position: 1 }) })
      const savedFramePrompt = async () => (await readProject(win, PROJECT)).payload.storyboardDesignsByDocumentId['doc-1'][0].plan.shots[1].frames[0].source.prompt
      const added = ' at dusk'
      await editorBox.click()
      await win.keyboard.press('End')
      await win.keyboard.type(added)
      await expect.poll(savedFramePrompt, { timeout, message: '改过的图片提示词落入方案' }).toBe(`${FRAME_TWO}${added}`)
      if (scenario.revert) {
        for (let i = 0; i < added.length; i += 1) await win.keyboard.press('Backspace')
        await expect.poll(savedFramePrompt, { timeout, message: '改回原样落入方案' }).toBe(FRAME_TWO)
      }
      await snap('02-shot2-image-prompt')
      fixture.holdTasks(false)
      await expect.poll(() => framePosts('Opening frame one').length, { timeout, message: '第 1 镜的图照发' }).toBe(1)
      await expect.poll(async () => (await nodes()).filter(node => node.meta?.storyboardKeyframe && node.status === 'success').length, { timeout, message: '首帧真实出图落地' }).toBe(scenario.revert ? 2 : 1)
      expect(await card.isVisible(), '不再弹窗').toBe(false)
      expect(framePosts('Opening frame two'), scenario.revert ? '改回原样照常发' : '改过的第 2 镜一笔都不能发').toHaveLength(scenario.revert ? 1 : 0)
      expect(fixture.videos, '这一下点头只管图').toHaveLength(0)
      expect(await win.locator('body').innerText(), '他自己刚改的：不另起一条底部提示').not.toContain(uiTextWith(locale, 'storyboardEditor.batch.editedLeftBatch', { shots: '2', count: 1 }))
      if (!scenario.revert) {
        // 第 2 镜此刻选中的是首帧图，它的发送钮写「生成图片」。
        await expect(row2.getByRole('button', { name: uiText(locale, 'storyboardEditor.frames.generateImage') })).toBeEnabled({ timeout })
        // 顶上只剩这一张要出：这一镜退出了这一批，别的照走。
        await expect(win.locator('[data-storyboard-batch="true"]')).toContainText(uiTextWith(locale, 'storyboardEditor.batch.generateFirstFrames', { count: 1 }), { timeout })
      }
      record('after-keyframe-edit', { images: fixture.images.map(row => row.body?.prompt), row2: await row2.innerText(), screen: await win.locator('body').innerText() })
      await snap('03-keyframe-result')
      report.passed = true
      return
    }
    await expect.poll(() => fixture.images.length, { timeout, message: '参考卡已真发到本机供应商' }).toBe(1)
    expect(shotPosts()).toHaveLength(0)
    record('anchor-post', fixture.images[0].body)

    // User action while reference output is still held: delete the previous shot card in canvas.
    await switchWorkspace(win, 'generation')
    await switchGenerationView(win, 'canvas')
    await canvasFitView(win)
    const oldCard = win.locator(`.generation-canvas-v2-node[data-node-id="${OLD_NODE}"]`)
    await expect(oldCard).toBeVisible({ timeout })
    await oldCard.click({ position: { x: 40, y: 10 } })
    await win.keyboard.press('Delete')
    await expect.poll(async () => (await nodes()).some(node => node.id === OLD_NODE), { timeout, message: '原画布卡已从项目删除' }).toBe(false)
    await snap('02-old-deleted')
    fixture.holdTasks(false)

    // D-0102：同一份重建后照发不弹窗；删卡导致型号变了的那一镜退出本批（不发、不弹窗、第 1 镜照走，行上回到「生成 · 新价」）。
    await expect.poll(() => shotOnePosts().length, { timeout, message: '未改动的第 1 镜照常发出' }).toBe(1)
    await expect.poll(async () => (await nodes()).find(node => node.meta?.shotId === 'shot-1')?.status, { timeout, message: '未改动的第 1 镜真实出图落地' }).toBe('success')
    const secondAsked = await card.isVisible()
    if (scenario.old === scenario.next) {
      expect(secondAsked, '同一份重建后不能再次问').toBe(false)
      await expect.poll(() => shotPosts().length, { timeout }).toBe(1)
      expect(shotPosts()[0].body.model).toBe(scenario.old)
      await expect.poll(async () => (await rebuilt())?.status, { timeout, message: '重建镜头真实出图落地' }).toBe('success')
      expect(shotPosts()).toHaveLength(1)
      const newNode = await rebuilt()
      expect(newNode.id).not.toBe(OLD_NODE)
      const runs = await ledger()
      expect(runs.some(run => run?.origin?.nodeId === OLD_NODE)).toBe(false)
      const ownRuns = runs.filter(run => run?.origin?.nodeId === newNode.id)
      expect(ownRuns).toHaveLength(1)
      expect(ownRuns[0].generationPlan.contract.parameters).toMatchObject({ vendor: FIXTURE_APIMART_VENDOR, request: { extras: { modelKey: scenario.old, resolution: '1K' } } })
      record('after-rebuild', { secondAsked, posts: shotPosts().map(row => row.body), node: newNode.id })
      record('ledger', runs.map(run => ({ runId: run.runId, origin: run.origin, generationPlan: run.generationPlan })))
      record('rebuilt', { id: newNode.id, meta: newNode.meta })
      await snap('03-allowed-and-landed')
    } else {
      expect(secondAsked, '删卡导致内容变化的那一镜离开本批，不再弹窗').toBe(false)
      expect(shotPosts(), '离开本批的旧镜一笔都不能发').toHaveLength(0)
      expect(await rebuilt(), '离开本批的镜不新建节点').toBeUndefined()
      const runs = await ledger()
      expect(runs.some(run => run?.origin?.nodeId === OLD_NODE)).toBe(false)
      const shotOneNode = (await nodes()).find(node => node.meta?.shotId === 'shot-1')
      const actorNode = (await nodes()).find(node => node.meta?.anchorId === 'actor')
      const allowedNodeIds = new Set([actorNode?.id, shotOneNode?.id].filter(Boolean))
      expect(runs.every(run => allowedNodeIds.has(run?.origin?.nodeId))).toBe(true)
      await switchWorkspace(win, 'creation')
      await openStoryboardEditor(win, DESIGN)
      const row2 = win.locator('[data-storyboard-editor="true"] [data-storyboard-row="2"]')
      await expect(row2).toBeVisible({ timeout })
      const send2 = row2.getByRole('button', { name: uiTextWith(locale, 'storyboardEditor.frame.generateAria', { index: 2 }) })
      await expect(send2).toBeEnabled({ timeout })
      record('after-rebuild', { secondAsked, posts: shotPosts().map(row => row.body), node: null, row2: await row2.innerText() })
      record('ledger', runs.map(run => ({ runId: run.runId, origin: run.origin, generationPlan: run.generationPlan })))
      await snap('03-left-batch')
    }
    report.passed = true
  } catch (error) {
    report.error = String(error.stack ?? error)
    if (win && !win.isClosed()) await screenshotSettled(win, { path: path.join(evidence, '99-error.png') }).catch(() => {})
    throw error
  } finally {
    fixture.holdTasks(false)
    if (app) await app.close().catch(() => {})
    report.posts = fixture.images.map(row => row.body)
    report.videoPosts = fixture.videos.map(row => row.body)
    fs.writeFileSync(path.join(evidence, 'report.json'), JSON.stringify(report, null, 2))
    await fixture.close()
    if (fs.existsSync(log)) {
      const network = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line))
      expect(network.some(row => row.kind === 'guard-loaded'), '必须有真实网络闸启动记录').toBe(true)
      expect(network.filter(row => row.kind === 'guard-error')).toHaveLength(0)
    } else expect(Boolean(report.passed), '走通了却没有网络闸的启动记录').toBe(false)
  }
}

for (const scenario of cases.filter(item => !selected || item.name === selected)) await runScenario(scenario)
