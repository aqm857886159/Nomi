#!/usr/bin/env node
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
// 「Agent 写参数对不对、被拒后重试几次」——**真模型、真应用**的整机走查（R-agent-quality-025 §6 第 11 类的 B 轻量版）。
//
// ── 它补的是哪一格 ──
//
// 用户反馈 Agent 经常「参数不合法」然后反复重试。仓库里已有的几把量具要么量别的（分镜 / 反问），要么在真工具层不在 App 里
// （R30），要么事实上失效（eval:run 读不到回合）。没有一把能回答：写对率多少？一个回合重试几次？会不会同一个错连发？
// 这个文件沿用 `agent-storyboard-real-model.walk.mjs` 的骨架（真 Electron、隔离资料目录、从 composer 打字、
// 从磁盘读 lane transcript 与 run.json），读 `agent-param-eval.cases.json` 的题，逐题记轨迹，最后打印三个数。
//
// ── 四件真实 ──
//   ① 真实应用    真 Electron（`launchNomiApp`），渲染层 / IPC / AgentLane / pi / 落盘全走生产路径；
//   ② 真实页面输入 文稿敲进编辑器、素材从素材库文件选择器导入、指令打进 composer、模型从下拉里选；
//   ③ 真实轨迹    工具调用 / 拒收原文读磁盘上的 lane transcript，草稿计划读 `.nomi/runs/*/run.json`（宿主准入后的真相）；
//   ④ 钱          生成一律停在付费确认卡，跑器只点「取消」——整场只花大脑模型的文字费用，零生成额度。
//                 文字费走付费总闸（_paidRun）加剪辑评测的转发层和账本：每发请求先预留，单题、整场超上限就整场停。
//
// ── 每题一个新项目 ──
// 题与题互不干扰：每题开一个全新的空白项目，按 `fixture` 搭起始态（文稿 / 素材 / 固定草稿存储夹具）。
// 草稿前提直接用本评测的固定原生存储夹具，在渲染层首次打开前写入、打开后读回，不经过模型。
// 干跑接本机假文本模型，真实发送测试话术并用 look_at_canvas 核对前提；分数仍不代表产品质量。
//
// ── 跑法（花钱：只有大脑模型的文字费，由协调跑）──
//   pnpm run build
//   NOMI_SPEND_OK=1 node tests/ux/agent-param-eval-real-model.walk.mjs --model "<供应商>/<模型编号>" --single-cap-usd 0.38 --stage-cap-usd 10 --rates <当天价目.json> [--only P01,P02] [--limit 10]
//   NOMI_PAID_REHEARSAL=no-key node tests/ux/agent-param-eval-real-model.walk.mjs --model apimart/deepseek-v4-pro --single-cap-usd 0.38 --stage-cap-usd 10   # 免费走一遍付费路
//   node tests/ux/agent-param-eval-real-model.walk.mjs --dry-run      # 不连真实模型、不用真实凭据：验起 App / 所有起始态 / 假模型进入测试段 / 写轨迹文件
// 产物：artifacts/agent-param-eval/<label>/（被忽略）：report.json、summary.json、trajectories/<题号>.jsonl、<题号>.outcome.json
import { stationTimeout } from './_station-budget.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import ffmpegPath from 'ffmpeg-static'
import { expect } from './_assert.mjs'

import { lockSpendToModels, openPaidWalk } from './_paidRun.mjs'
import { evaluationMedia, evaluationModels, inspectEvaluationCatalog, requireEvaluationCatalog, requireEmptyPlan } from './agent-param-eval-catalog.mjs'
import { ENV_KEY_VAR, assertNoSecretOnDisk } from './_paidEnvKey.mjs'
import { startRehearsalStandIn } from './_paidNetwork.mjs'
import { budget } from '../../evals/agent-editing/budget.mjs'
import { chatRelay } from '../../evals/agent-editing/chat.mjs'
import { closeNomiApp, launchNomiApp } from './_launchApp.mjs'
import { readAlignedCalls } from './askback-trajectory.mjs'
import { laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'
import { answerRehearsalChat, createAgentRuntimeFixture, FIXTURE_TEXT_MODEL, FIXTURE_VENDOR } from './agent-runtime-fixture.mjs'
import { draftFixture, draftProbes, imageStart, requireDraftEdits, seedDraftFixture } from './agent-param-eval-fixtures.mjs'
import { createCardDriver } from './agent-param-eval-cards.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { readDraftPlans, lastAssistantText, taskTrajectory, canvasSummary, readCanvasSummary, readRunJsons } from './agent-param-eval-collect.mjs'
import { formatSummary, judgeTask, planShotsFromRuns, summarize } from './agent-param-eval-judge.mjs'
import {
  STORYBOARD_PANEL, CANVAS_PANEL, COMPOSER_INPUT, COMPOSER_MODEL, COMPOSER_SEND, DOCUMENT, MODEL_POPOVER, createRuntimeWalk, expandResidentPanel,
} from './agent-runtime-walk-support.mjs'
import { leaveProjectIfOpen, openRailDrawer, switchWorkspace } from './_shell.mjs'

/** 切页 / 导入后给渲染层喘口气的间隔；每一步之后都有观测（点得到 / 落盘数 / 编辑器文字），它不是完成信号。 */
const POLL_MS = 1000
const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..')
const { values } = parseArgs({ options: {
  model: { type: 'string' }, label: { type: 'string' }, 'output-dir': { type: 'string' },
  only: { type: 'string' }, limit: { type: 'string' }, 'dry-run': { type: 'boolean' },
  'single-cap-usd': { type: 'string' }, 'stage-cap-usd': { type: 'string' }, rates: { type: 'string' },
} })

const BANK = JSON.parse(fs.readFileSync(path.join(here, 'agent-param-eval.cases.json'), 'utf8'))
const DRY_RUN = values['dry-run'] === true
// 大脑模型按「供应商 / 模型编号」点名：同名模型多家都有，按展示名取第一个会量错对象。
const MODEL = values.model ?? (DRY_RUN ? `${FIXTURE_VENDOR}/${FIXTURE_TEXT_MODEL}` : '')
const [, vendorKey, modelKey] = /^([^/]+)\/(.+)$/.exec(MODEL) ?? []
if (!modelKey) {
  throw new Error('必须用 --model "<供应商>/<模型编号>" 指定被测大脑模型（走查里的默认模型会下架，不留默认）。只想验仪器用 --dry-run。')
}
// 上限和价目缺一个就不起应用：账本缺参数时默认给满额，这里不许靠默认。演练用编的价目，走同一套记账。
const REHEARSAL = !DRY_RUN && Boolean(process.env.NOMI_PAID_REHEARSAL)
const required = DRY_RUN ? [] : ['single-cap-usd', 'stage-cap-usd', ...(REHEARSAL ? [] : ['rates'])]
const absent = required.filter((name) => !values[name])
if (absent.length) throw new Error(`缺 ${absent.map((name) => `--${name}`).join('、')}：没有花费上限和当天价目不起应用（一分钱没花）`)
const ledger = DRY_RUN ? null : budget('full', values['single-cap-usd'], values['stage-cap-usd'])
const rates = REHEARSAL ? { date: new Date().toISOString().slice(0, 10), [MODEL]: { input: 0.1, output: 0.1 } }
  : values.rates && JSON.parse(fs.readFileSync(path.resolve(values.rates), 'utf8'))
process.argv.splice(2) // 上面解析完了；走查夹具只认它自己的参数。
const LABEL = values.label || (DRY_RUN ? 'dry-run' : 'run')
const outputDir = path.resolve(repoRoot, values['output-dir'] || `artifacts/agent-param-eval/${LABEL}`)
fs.mkdirSync(path.join(outputDir, 'trajectories'), { recursive: true })

const ONLY = values.only ? values.only.split(',').map((id) => id.trim()).filter(Boolean) : null
if (ONLY) {
  const unknown = ONLY.filter((id) => !BANK.tasks.some((task) => task.id === id))
  if (unknown.length) throw new Error(`--only 里这些 id 不在题库里：${unknown.join(', ')}`)
}
let TASKS = ONLY ? ONLY.map((id) => BANK.tasks.find((task) => task.id === id)) : BANK.tasks
if (values.limit) TASKS = TASKS.slice(0, Number(values.limit))

const { prepareIsolation, dismissSplashIfPresent } = await import(pathToFileURL(path.join(repoRoot, 'evals/lib/isoApp.mjs')).href)
// 干跑不要凭据（requireCatalog:false = App 自带目录的干净 profile）；真跑拷本机真实 catalog 与钥匙（密文，不经手明文）。
const isoDir = makeTempDir('agent-param-eval-')
const mediaTmp = makeTempDir('agent-param-eval-media-')

/** 素材库起始态要的三个文件：ffmpeg 现生成，不依赖私有素材。文件名就是素材在库里的名字（题里用的叫法）。 */
function makeAssetFiles() {
  const dir = path.join(mediaTmp, 'assets')
  fs.mkdirSync(dir, { recursive: true })
  const png = (name, color) => {
    const file = path.join(dir, name)
    execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', `color=c=${color}:s=640x360`, '-frames:v', '1', file], { stdio: 'pipe' })
    return file
  }
  const video = path.join(dir, '跑步素材.mp4')
  execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=8:size=640x360:rate=24', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', video], { stdio: 'pipe' })
  return [png('小林.png', 'orange'), png('便利店.png', 'teal'), video]
}

const report = {
  label: LABEL, dryRun: DRY_RUN, model: MODEL, tasks: TASKS.length,
  sourceSha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim(),
  startedAt: new Date().toISOString(), cases: [], ledger,
}
const persist = () => fs.writeFileSync(path.join(outputDir, 'report.json'), JSON.stringify(report, null, 2))
/** 免费替身先读画布或文稿，有草稿再动笔。只在干跑和模拟转发时回复。 */
function probeReply(body) {
  const lastUser = body.messages.findLastIndex((message) => message.role === 'user')
  const results = body.messages.slice(lastUser + 1).filter((message) => message.role === 'tool')
  if (!results.length) return { type: 'tool', id: 'param-dry-canvas', name: trial.probe, args: {} }
  const target = trial.edits[results.length - 1]
  if (!target) return { type: 'text', text: 'Harness test stage reached.' }
  const { operationId, ...item } = target
  const split = body.tools.some((tool) => tool.function?.name === 'update_shots')
  return { type: 'tool', id: 'param-dry-edit-' + results.length, name: split ? 'update_shots' : 'draft_shots',
    args: split ? { operationId, items: [item] } : { operationId, shots: [item] } }
}
/** 当前这一题的账；转发层只认这一个对象，每题开头清零。 */
const trial = {}
const results = []
const unscorable = []

let app, win, iso, failure, paid, relay, fakeModel
try {
  if (DRY_RUN) {
    iso = prepareIsolation(isoDir, { requireCatalog: false })
    fakeModel = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir: iso.settingsDir,
      generationProvider: evaluationMedia[0].vendorKey, userDataDir: iso.chromiumDir, appName: 'nomi' })
    fakeModel.respond({ label: 'parameter harness test-stage probe', match: () => true, reply: probeReply })
    ;({ app, win } = await launchNomiApp({ name: 'agent-param-eval', userDataDir: iso.chromiumDir,
      projectsDir: iso.projectsDir, settingsDir: iso.settingsDir, capabilityDir: iso.capabilityDir, hostConfigDir: iso.hostConfigDir,
      mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
      env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_WALK_ALLOW_ORIGINS: '' } }))
  } else {
    fs.mkdirSync(path.join(isoDir, 'user-data'), { recursive: true })
    let launchEnv
    paid = await openPaidWalk('agent-param-eval-real-model.walk.mjs', 'agent-param-eval', evaluationModels({ vendorKey, modelKey }), {
      // 这份脚本一直用本机保存的账号，壳里有 Key 也不改道。
      env: { ...process.env, [ENV_KEY_VAR]: '' },
      createWalk: (name, options) => { launchEnv = options.env; return createRuntimeWalk(name, { env: launchEnv, profileDir: isoDir }) },
      startStandIn: (options) => startRehearsalStandIn({ ...options, answerChat: answerRehearsalChat('param-rehearsal', modelKey, probeReply) }),
      recordAllowedBodies: true, judgesBodyInRehearsal: true, standInWithRealKey: true,
    })
    const upstream = paid.vendorUpstream()
    relay = await chatRelay({ upstream, model: { provider: vendorKey, modelKey }, rates, ledger, trial, persist })
    // 转发层是唯一出口，没有请求能绕过账本。
    Object.assign(launchEnv, upstream.launchEnvVia(relay.origin), { NOMI_WALK_ALLOW_ORIGINS: '' })
    const started = await paid.walk.start({ first: true })
    ;({ app, win } = started)
    iso = { projectsDir: started.projectsDir }
    await paid.lockToAuthorizedModels(win)
  }
  await dismissSplashIfPresent(win)
  await win.evaluate(() => window.localStorage.setItem('__nomiE2E', '1'))
  if (DRY_RUN) await lockSpendToModels(win, evaluationMedia)
  report.catalog = await inspectEvaluationCatalog(app)
  persist()
  requireEvaluationCatalog(report.catalog)
  console.log('list_models', report.catalog)
  const assetFiles = TASKS.some((task) => task.fixture === 'assets') ? makeAssetFiles() : []

  /** 项目库的「新建」会送两镜示例。题库从空计划开始，不能把示例计入模型答案。 */
  const startsWithDraft = (task) => !['empty', 'script', 'assets'].includes(task.fixture)
  async function openFreshProject(task) {
    await leaveProjectIfOpen(win, 'back to library before a fresh project')
    // 复用 project-save-draft-contract 的原生建项入口；新项目从未挂载，不会有退出保存覆盖夹具。
    const size = task.fixture.startsWith('drafts') ? Number(task.fixture.slice(6)) : task.fixture
    const hasDraft = startsWithDraft(task)
    const { nodes, payload } = hasDraft ? draftFixture(size) : { nodes: [], payload: { storyboardDesignsByDocumentId: {} } }
    const record = await win.evaluate(({ id, nodes, payload }) => window.nomiDesktop.projects.create({
      name: `Parameter fixture ${id}`, version: 2,
      payload: { workbenchDocument: null, timeline: null, ...payload,
        generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } },
    }), { id: task.id, nodes, payload })
    const projectDir = await win.evaluate((id) => window.nomiDesktop.projects.read(id).lastKnownRootPath, record.id)
    if (!projectDir || !path.resolve(projectDir).startsWith(path.resolve(iso.projectsDir) + path.sep)) throw new Error('Fixture project is outside isolation')
    const seeded = hasDraft ? seedDraftFixture(projectDir, size) : undefined
    await win.reload()
    await win.locator(`[data-project-card="true"][data-project-id="${record.id}"]`).click({ timeout: stationTimeout({ operations: 2 }) })
    return { projectDir, seeded }
  }

  async function answerTelemetryConsentIfShown() {
    // 首启的遥测征询卡会盖住面板。按最保护隐私的那一档答（「不分享」）。
    const consent = win.getByRole('button', { name: '不分享', exact: true }).first()
    if (await consent.count()) { await consent.click({ timeout: stationTimeout({ operations: 2 }) }); await win.waitForTimeout(600) }
  }

  async function importAssets(projectDir) {
    await switchWorkspace(win, 'generation', '切到生成区')
    await win.waitForTimeout(POLL_MS)
    await openRailDrawer(win, 'assets', '打开素材库')
    const uploadInput = win.locator('section[aria-label="素材库"] input[type="file"]').first()
    await uploadInput.waitFor({ state: 'attached', timeout: stationTimeout({ operations: 2 }) })
    await uploadInput.setInputFiles(assetFiles)
    const deadline = Date.now() + stationTimeout({ operations: 8 })
    let count = 0
    while (Date.now() < deadline) {
      const dir = path.join(projectDir, 'assets')
      count = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((name) => /\.(png|mp4)$/i.test(String(name))).length : 0
      if (count >= assetFiles.length) break
      await win.waitForTimeout(POLL_MS)
    }
    const closeLibrary = win.locator('section[aria-label="素材库"] button[aria-label*="关闭"]').first()
    if (await closeLibrary.count()) await closeLibrary.click({ timeout: stationTimeout({ operations: 1 }) }).catch(() => {})
    return count
  }

  async function writeScript() {
    await win.getByRole('button', { name: '创作', exact: true }).first().click({ timeout: stationTimeout({ operations: 2 }) })
    await win.waitForTimeout(POLL_MS)
    const doc = win.locator(DOCUMENT)
    await doc.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
    await doc.fill(BANK.script)
    await win.waitForTimeout(800)
    return (await doc.innerText()).includes('阿桥')
  }

  async function pickModel(panel) {
    await expandResidentPanel(win)
    await win.locator(`${panel} ${COMPOSER_MODEL}`).click({ timeout: stationTimeout({ operations: 2 }) })
    const popover = win.locator(`${panel} ${MODEL_POPOVER}`)
    const value = `${encodeURIComponent(vendorKey)}/${encodeURIComponent(modelKey)}`
    const option = popover.locator(`[role="option"][data-v4-model-option="${value}"]`)
    await expect(option).toHaveCount(1, { timeout: stationTimeout({ operations: 2 }) }).catch(() => {
      throw Object.assign(new Error(`模型列表里找不到 ${MODEL}，整场停下`), { fatal: true })
    })
    await option.click({ timeout: stationTimeout({ operations: 2 }) })
    await win.waitForTimeout(800)
  }



  /** 在生成面板发一句话并答卡直到回合走完。 */
  async function say(text, label, task, projectDir, panel) {
    const cards = createCardDriver({ win, panel, outputDir })
    const blocked = await cards.ensureComposerUsable()
    if (blocked === -1) throw new Error('这一句发出前 composer 就不可用（连按 Esc 也没解除）——仪器故障，不是产品结论')
    const input = win.locator(`${panel} ${COMPOSER_INPUT}`)
    await input.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
    await input.fill(text)
    await win.locator(`${panel} ${COMPOSER_SEND}`).click({ timeout: stationTimeout({ operations: 2 }) })
    const turn = await cards.driveTurn(label, { task, pendingTool: () => readAlignedCalls(projectDir).findLast((call) => !call.hasResult)?.name })
    await win.waitForTimeout(POLL_MS)
    return turn
  }

  const shotsOf = (projectDir) => planShotsFromRuns(readDraftPlans(projectDir).runs)

  for (const task of TASKS) {
    const row = { id: task.id, lang: task.lang, family: task.family, fixture: task.fixture, say: task.say }
    const started = Date.now()
    Object.assign(trial, { spent: 0, edits: [], usage: [], finishReasons: [] })
    let projectDir
    try {
      let seeded
      ;({ projectDir, seeded } = await openFreshProject(task))
      if (paid) paid.walk.report.projectRoot = projectDir
      await answerTelemetryConsentIfShown()
      // ── 起始态 ──
      if (task.fixture === 'assets') {
        row.importedAssets = await importAssets(projectDir)
        if (row.importedAssets < assetFiles.length) throw Object.assign(new Error(`素材只导进 ${row.importedAssets}/${assetFiles.length}`), { setup: true })
      }
      if (task.fixture === 'script') {
        row.scriptTyped = await writeScript()
        if (!row.scriptTyped) throw Object.assign(new Error('文稿没敲进编辑器'), { setup: true })
      }
      const panel = seeded?.designId ? STORYBOARD_PANEL : CANVAS_PANEL
      trial.probe = seeded?.designId ? 'read_script' : 'look_at_canvas'
      if (seeded?.designId) {
        await switchWorkspace(win, 'creation', '打开文稿分镜')
        await openStoryboardEditor(win, seeded.designId)
        await win.locator('[data-storyboard-editor="true"] [data-storyboard-row="3"]').first().waitFor({ state: 'visible' })
      } else await switchWorkspace(win, 'generation', '切到生成区')
      await win.waitForTimeout(POLL_MS)
      const shotsBefore = shotsOf(projectDir).filter((shot) => shot.included && shot.role !== 'anchor')
      const preludeCalls = 0
      row.fixtureShots = shotsBefore.length
      if (!seeded) requireEmptyPlan(shotsBefore)
      if (task.fixture === 'independentImages') {
        const { payload } = JSON.parse(fs.readFileSync(path.join(projectDir, '.nomi/project.json'), 'utf8'))
        const nodes = payload.generationCanvas.nodes
        if (nodes.length !== 3 || new Set(seeded.runIds).size !== 3 || !seeded.nodeIds.every((id, index) =>
          nodes.some((node) => node.id === id && node.kind === 'image' && node.meta?.aspect_ratio === imageStart.aspect_ratio
            && node.meta.resolution === imageStart.resolution
            && node.meta.productionRunId === seeded.runIds[index]))) {
          throw Object.assign(new Error('三份图片草稿与画布绑定不一致'), { setup: true })
        }
      }
      if (seeded?.designId && (shotsBefore[2]?.operationId !== seeded.designId || shotsBefore[2].parameters.duration !== 5)) {
        throw Object.assign(new Error('文稿缺少第三镜或初始时长有误'), { setup: true })
      }
      if (seeded && shotsBefore.length !== seeded.count) {
        throw Object.assign(new Error('固定草稿夹具读回数量不符'), { setup: true })
      }
      trial.edits = seeded && (DRY_RUN || REHEARSAL) ? draftProbes(task.fixture, shotsBefore) : []
      await pickModel(panel)
      // ── 被测的那句话 ──
      relay?.start()
      const turn = await say(task.say, task.id, task, projectDir, panel)
      relay?.stop()
      if (DRY_RUN || REHEARSAL) {
        const probe = readAlignedCalls(projectDir).find((call) => call.name === trial.probe && call.hasResult && !call.isError)
        row.testStageEntered = Boolean(probe)
        row.dryRunOk = !turn.timedOut && Boolean(probe)
          && (seeded?.designId ? probe.resultText.includes('清晨的街角') : (seeded?.runIds ?? []).every((id) => probe.resultText.includes(id)))
          && (seeded?.nodeIds ?? []).every((id) => probe.resultText.includes(id))
        if (row.dryRunOk && task.fixture === 'independentImages') {
          const lines = probe.resultText.split('\n')
          row.dryRunOk = seeded.nodeIds.every((id, index) =>
            lines.some((line) => line.includes(id + ' | image') && line.includes(seeded.runIds[index])))
        }
        if (!row.dryRunOk) throw new Error('假模型没有读到测试段的完整起始态')
        if (seeded) {
          requireDraftEdits(trial.edits, readAlignedCalls(projectDir), shotsBefore, shotsOf(projectDir))
          row.editedDrafts = trial.edits.length
        }
      }
      row.cardsAnswered = turn.cardsAnswered
      row.timedOut = turn.timedOut
      const finalText = lastAssistantText(projectDir)
      const calls = readAlignedCalls(projectDir).slice(preludeCalls)
      const shotsAfter = shotsOf(projectDir)
      const canvas = task.expect?.revision === 'links' ? await win.evaluate(canvasSummary) : readCanvasSummary(projectDir)
      const messages = readLaneTranscripts(projectDir).flatMap(laneMessages)
      const judged = judgeTask({ task, calls, messages, finalText, shotsBefore, shotsAfter, canvas, cardsAnswered: turn.cardsAnswered, timedOut: turn.timedOut })
      results.push(judged)
      row.judged = judged
      row.ms = Date.now() - started
      writeOutcome(task, projectDir, { turns: [turn], finalText, shotsBefore, shotsAfter, judged, preludeCalls, canvas })
      if (DRY_RUN || REHEARSAL) console.log(`${task.id} probe OK | saved edits=${row.editedDrafts ?? 0}`)
      else console.log(`${task.id} ${judged.passed ? 'PASS' : 'FAIL'} calls=[${judged.calls.join(',')}] retries=${judged.retries}${judged.failed.length ? ` failed=${judged.failed.join(' | ')}` : ''}`)
    } catch (error) {
      if (error.fatal || ((DRY_RUN || REHEARSAL) && startsWithDraft(task))) {
        if (projectDir) writeOutcome(task, projectDir, { error: error.message })
        throw error
      }
      row.error = error.message
      if (error.setup) { row.unscorable = true; unscorable.push(task.id) } else { row.instrumentError = true; unscorable.push(task.id) }
      console.log(`${task.id} UNSCORABLE ${error.message}`)
      if (projectDir) writeOutcome(task, projectDir, { error: error.message })
    }
    if (paid) Object.assign(row, { spentMicroUsd: trial.spent, usage: trial.usage })
    report.cases.push(row)
    persist()
    // 超上限、缺用量、没标价的请求：转发层已经不再放行，这里整场停，免得后面的题记成模型答错。
    relay?.check()
  }

  function writeOutcome(task, projectDir, extra) {
    // 轨迹（每次调用的入参 / 返回原文 / 第几次重试）+ 草稿计划 + 画布概况，一题一份，留给人复核与后续优化。
    const calls = taskTrajectory(task, readAlignedCalls(projectDir), extra.preludeCalls ?? 0)
    fs.writeFileSync(path.join(outputDir, 'trajectories', `${task.id}.jsonl`),
      calls.map((call) => JSON.stringify(call)).join('\n') + (calls.length ? '\n' : ''))
    const { runs, unreadable } = readRunJsons(projectDir)
    fs.writeFileSync(path.join(outputDir, `${task.id}.outcome.json`), JSON.stringify({
      id: task.id, say: task.say, ...extra,
      runs: runs.map((item) => item.run ?? item), unreadableRuns: unreadable, canvas: extra.canvas ?? readCanvasSummary(projectDir),
    }, null, 2))
  }

  if (fakeModel) {
    fakeModel.assertClean()
    report.fakeModelRequests = fakeModel.requests.length
    report.mediaRequests = fakeModel.images.length + fakeModel.videos.length + fakeModel.speeches.length
    report.dryRunOk = report.cases.length === TASKS.length && report.cases.every((row) => row.dryRunOk) && report.mediaRequests === 0
    if (!report.dryRunOk) process.exitCode = 1
  }
  if (REHEARSAL && !report.cases.every((row) => row.dryRunOk)) throw new Error('演练里有题没走到被测段')
  report.summary = summarize(results.filter((item) => !unscorable.includes(item.id)), unscorable, BANK.tasks)
  fs.writeFileSync(path.join(outputDir, 'summary.json'), JSON.stringify(report.summary, null, 2))
  report.excluded = BANK.untestable.filter((item) => item.id)
  for (const item of report.excluded) console.log(`剔除不计 ${item.id}：${item.why}`)
  console.log(`\n${DRY_RUN ? '（干跑：仅本机假模型，下面的数是假模型探针的底数，不是产品结论）\n' : ''}${formatSummary(report.summary)}`)
  await win.screenshot({ path: path.join(outputDir, 'last-screen.png') }).catch(() => {})
} catch (error) {
  failure = error
  process.exitCode = 1
  report.error = error instanceof Error ? error.stack : String(error)
  if (win) await win.screenshot({ path: path.join(outputDir, 'failure.png') }).catch(() => {})
} finally {
  try {
    if (paid) await paid.finish(failure)
    else if (app) await closeNomiApp(app)
  } finally {
    if (fakeModel) await fakeModel.close()
    if (relay) {
      await relay.close()
      for (const dir of [outputDir, paid.walk.outputDir]) assertNoSecretOnDisk(dir, [...relay.keys])
    }
    cleanupTestTemp(isoDir)
    cleanupTestTemp(mediaTmp)
    report.endedAt = new Date().toISOString()
    fs.writeFileSync(path.join(outputDir, 'report.json'), JSON.stringify(report, null, 2))
    console.log(`report → ${pathToFileURL(path.join(outputDir, 'report.json')).href}`)
  }
  if (failure) console.error(failure)
}
