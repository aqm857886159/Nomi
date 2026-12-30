#!/usr/bin/env node
// 自带配音停用以后，老用户的那条路（零额度，隔离 Electron + 本机假供应商，不出公网）：
//   ① 分类矩阵：内置目录里每一格音频任务的结果都落成项目里的音频文件；没项目时三个入口都不发请求；
//   ② tts-save-expected-kind-real.paid.mjs 的演练：同一条主进程路径，六个旧音色换成的嗓子各念中英一句，落盘、解码；
//   ③ 老项目：0.24.1 存的那份走中文、0.25.1 存的那份走英文——打开什么都不改写；旧声音能放；点生成，不发停用的模型；
//      看得到换成谁、约多少；再点生成出新声音，旧的那一版还在；老的转写卡照常听写。
// 老项目是旧版自己的代码存出来的（tests/fixtures/old-user-data/README.md「自带配音夹具生成」）。
// vitest 经当前 node 启动（不靠裸 pnpm），Windows 上同样能跑。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { require as tsxRequire } from 'tsx/cjs/api'
import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { findNodeHitPoint, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { canvasFitView, collapseAgentPanel, setAppLanguage, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { FIXTURE_TRANSCRIPT, FIXTURE_VENDOR } from './agent-runtime-fixture.mjs'
import { createRuntimeWalk } from './agent-runtime-walk-support.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { DUBBING_LINES, DUBBING_MODEL, runDubbingSample } from './_ttsSaveSample.mjs'
import { copyOldUserData, resolveOldUserData } from '../world/oldUserData.mjs'
import { repoRoot } from '../../scripts/lib/repoPaths.mjs'

const { spokenLinePrompt, voiceSuccessorFor, BUILTIN_VOICE_SUCCESSORS } = tsxRequire('../../electron/shared/audioCapabilities/seedAudio15WireFacts.ts', import.meta.url)

const vitest = path.join(repoRoot, 'node_modules/vitest/vitest.mjs')
const result = spawnSync(process.execPath, [vitest, 'run',
  'electron/tasks/syncBytesResultLandsInProject.test.ts',
  'electron/catalog/oldUserDubbingLandsAfterUpgrade.test.ts',
], { cwd: repoRoot, stdio: 'inherit' })
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)

const SAVE_SETTLE_MS = 3000
const CARDS = '.generation-canvas-v2__stage .react-flow__pane'
const card = (win, id) => win.locator(`.generation-canvas-v2-node[data-node-id="${id}"]`)
const nodesOf = (file) => JSON.parse(fs.readFileSync(file, 'utf8')).payload.generationCanvas.nodes
const nodeOf = (win, id) => win.evaluate((nodeId) => window.__nomiCanvasStore.getState().nodes.find((node) => node.id === nodeId), id)

/** 点卡上的播放键，听它真的往前走。 */
async function playsOnTheCard(win, t, id, label) {
  const strip = card(win, id)
  await clickOrFail(strip.getByRole('button', { name: t('generationCommon.audio.play'), exact: true }), label)
  await expect.poll(() => strip.locator('audio').evaluate((el) => el.error?.message ?? (el.currentTime > 0 || el.ended)), { message: `${label}：声音没往前走` }).toBe(true)
}

async function selectCard(win, id) {
  await win.locator(CARDS).first().click({ position: { x: 24, y: 24 } })
  // 卡的左边是播放键：点它是播放，不是选中。找卡上不是按钮的那一点。
  const point = await findNodeHitPoint(win, { nodeSelector: `.generation-canvas-v2-node[data-node-id="${id}"]` })
  assert.ok(point, '卡上有一处空白可以点')
  await win.mouse.click(point.x, point.y)
}

async function oldProjectPass(walk, { release, locale, cardName }) {
  const tag = locale === 'en' ? 'en' : 'zh'
  const t = (key, params) => (params ? uiTextWith(locale, key, params) : uiText(locale, key))
  const { dir } = resolveOldUserData(`projects/${release}-builtin-voice`)
  const { cards, projectId } = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  const projectRoot = path.join(walk.report.tempRoot, 'projects', `${release}-builtin-voice`)
  copyOldUserData(path.join(dir, 'project'), projectRoot, JSON.stringify(walk.report.tempRoot).slice(1, -1))
  const projectFile = path.join(projectRoot, '.nomi/project.json')
  const saved = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
  const id = cards[cardName]
  const before = saved.payload.generationCanvas.nodes.find((node) => node.id === id)
  const voice = voiceSuccessorFor(BUILTIN_VOICE_SUCCESSORS, before.meta.voice)

  const { app, win: library } = await walk.start()
  await setAppLanguage(library, locale)
  await clickOrFail(library.locator('[data-project-card]', { hasText: saved.name }).first(), `打开老项目 ${release}`)
  await expect.poll(() => app.windows().some((page) => page.url().includes(projectId)), { timeout: stationTimeout({ operations: 4 }) }).toBe(true)
  const win = app.windows().find((page) => page.url().includes(projectId))
  const shot = async (name) => { await win.mouse.move(2, 2); await win.screenshot({ path: path.join(walk.outputDir, `${name}-${tag}.png`) }) }
  await switchWorkspace(win, 'generation')
  await win.evaluate(() => localStorage.setItem('__nomiE2E', '1'))
  await win.reload()
  await win.waitForFunction(() => Boolean(window.__nomiCanvasStore))
  await collapseAgentPanel(win).catch(() => {})
  await canvasFitView(win, 'fit the old project')
  await waitForCanvasViewportSettled(win)

  // 打开、看一眼：一个字不改写。
  await win.waitForTimeout(SAVE_SETTLE_MS)
  assert.deepEqual(nodesOf(projectFile), saved.payload.generationCanvas.nodes, '只是打开，项目文件里的卡一个字都没变')
  await playsOnTheCard(win, t, id, `放 ${release} 出过的声音`)

  // 选中就看得见「已下线」。
  await selectCard(win, id)
  const composer = win.locator('.generation-canvas-v2-node__composer').last()
  const chip = composer.locator('[data-board="retired.node-model-chip"]')
  await expect(chip).toContainText(t('generationCommon.parameters.retired'))
  await expect(chip, '停用的模型叫什么，跟着界面语言').toContainText({ zh: '声音', en: 'Audio' }[tag])
  await shot('old-1-selected')

  // 点生成：停掉的模型发不出去，卡上说清换成谁、什么音色。
  const sent = walk.fixture.speeches.length
  await clickOrFail(composer.locator('[data-composer-action="generate"]'), '老卡点生成')
  const failureNotice = card(win, id).locator('[data-node-below-failure-strip="true"], [role="alert"]')
  const failureShown = await proveProbe(failureNotice, '停用模型点生成后失败提示出现')
  const switchTo = win.locator('[data-board="retired.fail-switch-successor"]')
  await expect(switchTo).toHaveText(t('generationCommon.observability.action.switchSameCapability.main', { model: 'Seed Audio 1.5' }))
  await expect(win.getByText(t('generationCommon.observability.error.modelRetired.hintSuccessorVoice', { model: 'Seed Audio 1.5', voice: voice[tag] }))).toBeVisible()
  assert.equal(walk.fixture.speeches.length, sent, '停用的模型没有发出请求')
  await shot('old-2-told-who')

  // 换过去：红条收走、旧声音还在；台词一个字没动；参数那颗写的是音色名；价钱在生成键上；没点之前不发。
  await clickOrFail(switchTo, '换成 Seed Audio 1.5')
  await expect.poll(async () => (await nodeOf(win, id)).meta.modelKey).toBe(DUBBING_MODEL.modelKey)
  await expectAbsent(failureNotice, { provenBy: failureShown, message: '已经换掉了，「已下线」不再挂着' })
  await expect(card(win, id).getByRole('button', { name: t('generationCommon.audio.play'), exact: true })).toBeVisible()
  assert.equal((await nodeOf(win, id)).prompt, before.prompt, '他写的台词一个字不动')
  const rate = Math.round((Number(before.meta.speed ?? 1) - 1) * 100)
  const summary = composer.locator('[data-parameter-summary]')
  const speedLabel = { zh: '语速', en: 'Speed' }[tag]
  const full = [voice[tag], ...(rate ? [`${speedLabel} +${rate}`] : [])].join(' · ')
  await expect(summary).toHaveAttribute('title', full)
  assert.ok([full, voice[tag]].includes((await summary.innerText()).trim()), '窄栏只能整项收起语速，音色名要完整')
  await expect(composer.locator('[data-prompt-box]')).toContainText(before.prompt)
  await expect(composer.locator('[data-send-cost="credits"], [data-send-cost="unknown"]')).toBeVisible()
  const price = (await composer.locator('[data-send-cost]').first().innerText()).trim()
  assert.match(price, /\d/, '点头之前看得到价钱')
  assert.equal(walk.fixture.speeches.length, sent, '换模型不等于开始生成')
  await shot('old-3-price-before-yes')

  // 点开参数：六个有名字的音色点一下就换，最后一格自己填音色号；真正发出去的整句写在下面。
  const sentLine = spokenLinePrompt(before.prompt, voice.presetVoice)
  await clickOrFail(summary, '点开参数')
  const panel = win.locator('[data-agent-parameter-panel]')
  await expect(panel.getByRole('slider', { name: speedLabel, exact: true })).toHaveAttribute('aria-valuenow', String(rate))
  const voices = panel.getByRole('radiogroup', { name: { zh: '音色', en: 'Voice' }[tag], exact: true }).getByRole('radio')
  await expect(voices).toHaveText([...Object.values(BUILTIN_VOICE_SUCCESSORS).map((item) => item[tag]), t('generationCommon.parameters.ownVoiceId')])
  await expect(panel.locator('[data-parameter-notice="preset_voice"]')).toHaveText(t('generationCommon.parameters.sentAs', { line: sentLine }))
  await shot('old-3-voices')
  await win.keyboard.press('Escape')

  // 再点生成：真出一段新声音，旧的那一版还在。
  await clickOrFail(composer.locator('[data-composer-action="generate"]'), '点头生成')
  await expect.poll(async () => (await nodeOf(win, id)).status, { timeout: stationTimeout({ operations: 4 }) }).toBe('success')
  const body = walk.fixture.speeches.at(-1).body
  assert.equal(walk.fixture.speeches.length, sent + 1)
  assert.equal(body.model, DUBBING_MODEL.modelKey)
  assert.equal(body.prompt, sentLine, '发出去的就是面板里写的那一句')
  assert.deepEqual(body.audio_urls, [voice.presetVoice])
  const after = await nodeOf(win, id)
  assert.notEqual(after.result.url, before.result.url)
  assert.ok(after.history.some((entry) => entry.url === before.result.url), '旧声音还在版本里')
  await playsOnTheCard(win, t, id, '放新出的声音')
  await shot('old-4-new-voice')

  // 老的转写卡：照常听写，走的是单独的听写模型。
  const heard = walk.fixture.transcriptions.length
  await selectCard(win, cards.transcribe)
  await shot('old-5-transcribe-card')
  await clickOrFail(win.locator('.generation-canvas-v2-node__composer').last().locator('[data-composer-action="generate"]'), '老的转写卡点生成')
  await expect.poll(async () => (await nodeOf(win, cards.transcribe)).result?.text, { timeout: stationTimeout({ operations: 4 }) }).toBe(FIXTURE_TRANSCRIPT)
  assert.deepEqual(walk.fixture.transcriptions.slice(heard).map((record) => record.model), ['whisper-1'])
  await shot('old-6-transcribed')
  walk.report[`oldProject_${release}`] = { locale, card: cardName, prompt: before.prompt, price, body, transcribedBy: 'whisper-1' }
  await walk.stopApp()
}

// 夹具口点名另一家：apimart 就保留官方地址（只有官方地址才报价），发往它的请求由走查的网络改道送到本机假服务商。
const walk = await createRuntimeWalk('tts-save-rehearsal', { generationProvider: 'apimart', trustFixtureOrigin: true, env: { NOMI_E2E_FIXTURE_VENDOR: FIXTURE_VENDOR } })
let failure
try {
  await runDubbingSample(walk)
  assert.deepEqual(walk.fixture.speeches.map(({ body }) => [body.model, body.prompt, body.audio_urls]), DUBBING_LINES.map((line) => [DUBBING_MODEL.modelKey, line.sent, [line.presetVoice]]))
  for (const line of walk.report.dubbing) assert.ok(line.quoted > 0 && line.quoted < 1, `${line.name}：这一句的约价要跟着台词长短走（读到 ${line.quoted} 积分，按上限是 9）`)
  await walk.stopApp()
  await oldProjectPass(walk, { release: 'v0.24.1', locale: 'zh-CN', cardName: 'dubDefault' })
  await oldProjectPass(walk, { release: 'v0.25.1', locale: 'en', cardName: 'dubOnyx' })
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
