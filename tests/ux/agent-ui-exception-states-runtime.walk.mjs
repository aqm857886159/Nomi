#!/usr/bin/env node
// Runtime evidence for exception & task states in AgentPanelV4.
// Drives the real Electron renderer, pi lane, and apimart loopback fixture without touching deleted projectAgent IPCs.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { armCanvasBridges, createPresenter, pressPrimary, RECEIPT_POINTERS } from './_spendCardWalk.mjs'
import { FIXTURE_APIMART_MODEL, FIXTURE_APIMART_VENDOR, flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  AGENT_PANEL, CANVAS_PANEL, COLLAPSED_DOCK, COLLAPSE_BUTTON, COMPOSER_INPUT, COMPOSER_SEND,
  ERROR_BAR, TASK_CARD, createRuntimeWalk, openCanvas, recorded, sendCanvas, waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'

const SHOT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'shots', 'agent-exception-states-runtime')

const present = createPresenter('S_EXC')
const walk = await createRuntimeWalk('agent-exception-states-runtime', { generationProvider: 'apimart', trustFixtureOrigin: true })
let failure
try {
  const { win } = await walk.start({ first: true })
  await armCanvasBridges(win)
  await walk.newProject()
  await openCanvas(win)

  // 1. Empty & collapsed states before any transcript item exists.
  await expect(win.locator(AGENT_PANEL)).toBeVisible()
  await walk.snap('empty-expanded')
  await win.locator(COLLAPSE_BUTTON).click()
  await expect(win.locator(COLLAPSED_DOCK)).toBeVisible()
  await walk.snap('collapsed')
  await win.locator(COLLAPSED_DOCK).first().click()
  await expect(win.locator(AGENT_PANEL)).toBeVisible()

  // 2. Loading / in-progress state via real draft_shots + generate + held apimart poll.
  walk.fixture.holdTasks(true)
  const loadingTurn = await present(walk, win, {
    locale: 'zh-CN',
    kind: 'image',
    shots: (tag) => [{
      title: `${tag} 晨雾林`,
      prompt: `${tag} 清晨森林逆光摄影`,
      taskKind: 'text_to_image',
      model: `${FIXTURE_APIMART_MODEL}@${FIXTURE_APIMART_VENDOR}`,
      parameters: { aspect_ratio: '16:9' },
    }],
  })
  await pressPrimary(loadingTurn.card, '确认生成启动真实任务')
  const taskCard = win.locator(`${CANVAS_PANEL} ${TASK_CARD}`).last()
  await expect(taskCard).toBeVisible({ timeout: stationTimeout({ operations: 4 }) })
  await expect.poll(() => walk.fixture.images.length, { timeout: stationTimeout({ operations: 4 }) }).toBe(1)
  await walk.snap('loading-artifact')
  walk.fixture.holdTasks(false)
  await recorded(loadingTurn.turnDone.received, 'loading turn receipt', stationTimeout({ operations: 6 }))
  await loadingTurn.waitForTurnEnd()

  // 3. Panel-level error bar via real HTTP 502 from text model fixture.
  const errorAsk = 'RUNTIME_EXCEPTION_ERROR_BAR'
  // LANE_RETRY_POLICY.maxRetries + 1: the initial request and three retries each consume one expectation.
  const attempts = Array.from({ length: 4 }, (_, index) => walk.fixture.expectText({
    label: `real HTTP 502 attempt ${index + 1}`,
    match: (body) => flattenRequestText(body).includes(errorAsk),
    reply: { type: 'http-error', status: 502, json: { error: { message: '生成服务暂时无法返回结果' } } },
  }))
  await sendCanvas(win, errorAsk)
  for (const [index, attempt] of attempts.entries()) {
    await recorded(attempt.received, `HTTP 502 request ${index + 1}`)
  }
  const errorBar = win.locator(`${AGENT_PANEL} ${ERROR_BAR}`).last()
  await expect(errorBar).toBeVisible({ timeout: stationTimeout({ operations: 4 }) })
  await waitForV4TurnIdle(win, { panel: CANVAS_PANEL, settledBy: errorBar })
  walk.fixture.assertClean()
  await errorBar.screenshot({ path: path.join(walk.outputDir, '04-failure-card.png') })
  walk.report.screenshots.push(path.join(walk.outputDir, '04-failure-card.png'))

  // 4. Failed generation receipt via real apimart task failure injection.
  walk.fixture.setMediaBehavior(() => ({ fail: { message: '生成服务暂时无法返回结果' } }))
  const failedTurn = await present(walk, win, {
    locale: 'zh-CN',
    kind: 'image',
    shots: (tag) => [{
      title: `${tag} 失败镜头`,
      prompt: `${tag} 暴雨夜晚霓虹街道`,
      taskKind: 'text_to_image',
      model: `${FIXTURE_APIMART_MODEL}@${FIXTURE_APIMART_VENDOR}`,
      parameters: { aspect_ratio: '16:9' },
    }],
  })
  await pressPrimary(failedTurn.card, '确认生成触发真实失败回执')
  await recorded(failedTurn.turnDone.received, 'failed turn receipt', stationTimeout({ operations: 6 }))
  await failedTurn.waitForTurnEnd()
  const failedReceipt = win.locator(`${CANVAS_PANEL} ${RECEIPT_POINTERS}`).filter({
    has: win.locator('[data-node-pointer-face="failed"]'),
  }).last()
  await expect(failedReceipt).toBeVisible({ timeout: stationTimeout({ operations: 4 }) })
  await failedReceipt.screenshot({ path: path.join(walk.outputDir, '05-failed-artifact-card.png') })
  walk.report.screenshots.push(path.join(walk.outputDir, '05-failed-artifact-card.png'))

  // Verify panel remains interactive after exceptions.
  await expect(win.locator(`${CANVAS_PANEL} ${COMPOSER_INPUT}`)).toBeVisible()
  await expect(win.locator(`${CANVAS_PANEL} ${COMPOSER_SEND}`)).toBeVisible()

  walk.fixture.assertClean()
  walk.report.verified = {
    transport: 'real Electron renderer -> pi lane -> production generation & error projection',
    states: [
      { family: 'empty', evidence: '01-empty-expanded.png', selector: AGENT_PANEL },
      { family: 'collapsed', evidence: '02-collapsed.png', selector: COLLAPSED_DOCK },
      { family: 'loading', evidence: '03-loading-artifact.png', selector: TASK_CARD },
      { family: 'error', evidence: '04-failure-card.png', selector: ERROR_BAR },
      { family: 'error', evidence: '05-failed-artifact-card.png', selector: `${RECEIPT_POINTERS} [data-node-pointer-face="failed"]` },
    ],
  }
} catch (error) {
  failure = error
} finally {
  await walk.finish(failure)
}

if (failure) process.exitCode = 1
if (!failure) {
  fs.mkdirSync(SHOT_DIR, { recursive: true })
  for (const source of walk.report.screenshots) {
    fs.copyFileSync(source, path.join(SHOT_DIR, path.basename(source)))
  }
  console.log(`Copied ${walk.report.screenshots.length} runtime screenshots to ${SHOT_DIR}`)
}
