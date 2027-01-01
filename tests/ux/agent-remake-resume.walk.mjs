#!/usr/bin/env node
// 真实用户任务（R13）：助手替他拆片，拆到一半他把软件关了。再打开说一句「接着来」，它接着拆，读过、付过钱的镜不再付一遍。
//
// 走通要同时成立：
//   ① 关掉之前读回来的那几镜，再开之后一镜都不重读（供应商那头数得出来）；关的那一刻还在路上的最多四镜，会再读一次；
//   ② 他不用找回那张表、不用重新点「拆解」：说一句话，还是同一张表，八镜齐了；
//   ③ 软件关着的时候、刚打开还没说话的时候，什么都没有自己发出去。
//
// 两个反面都会红：什么都不做（再开之后只会说「拆解中断了」）过不了 ②；从头再拆一遍过不了 ①。
// 只有远端供应商是本机回环夹具（零额度）；关软件是真的结束进程，再开是同一个项目文件夹。

import { require as tsxRequire } from 'tsx/cjs/api'
import { DEFAULT_TIMEOUT_MS, clickOrFail, expect, waitForVisualQuiescence } from './_assert.mjs'
import { ASK, FILM_SHOTS, assertWalkLocale, canvasNodes, customerFiles, dropCustomerFiles, lookAtTable, readCanvasReceipt, readFilmFrames, walkLocale } from './_remakeFilm.mjs'
import { canvasFitView } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { CANVAS_PANEL, createRuntimeWalk, openCanvas, sendCanvas } from './agent-runtime-walk-support.mjs'
import { scriptTurn, standingBackgroundResponders } from './full-walk/brain.mjs'
import { uiText } from './full-walk/invariants.mjs'

const { desktopTranslations } = tsxRequire('../../electron/desktopStrings.ts', import.meta.url)
const locale = walkLocale()
const CONTINUE = locale === 'en' ? 'continue' : '接着来'

/** 关软件之前读回来几镜；同时在路上的最多几镜（electron/video/deconstructVideo.ts 的 DECONSTRUCT_CONCURRENCY）。 */
const READ_BEFORE_CLOSING = 3
const ON_THE_WAY = 4

const walk = await createRuntimeWalk('remake-resume', { generationProvider: 'apimart', trustFixtureOrigin: true, locale })
standingBackgroundResponders(walk.fixture)
let letGo
const closing = new Promise((resolve) => { letGo = resolve })
const reads = readFilmFrames(walk.fixture, { gate: (nth) => (nth > READ_BEFORE_CLOSING && nth <= READ_BEFORE_CLOSING + ON_THE_WAY ? closing : undefined) })
const tableOf = async (win, projectId) => (await canvasNodes(win, projectId)).filter((node) => node.kind === 'shot_table')

let failure
try {
  let { win } = await walk.start({ first: true })
  await assertWalkLocale(win, locale)
  const { projectId, name } = await walk.newProject()
  await openCanvas(win)
  await dropCustomerFiles(win, projectId, customerFiles())
  await waitForVisualQuiescence(win)

  let film
  const first = scriptTurn(walk.fixture, { label: 'first', marker: ASK, steps: [
    { name: 'look_at_canvas', args: {} },
    { name: 'take_apart_video', args: ({ previous }) => { film = readCanvasReceipt(previous).filmNodeId; return { nodeId: film } } },
  ] })
  await sendCanvas(win, ASK)
  await first.done

  // 三镜读回来、存好了，另外四镜在路上：这时他把软件关了。
  await expect.poll(() => reads.hits, { message: '读回来三镜、四镜在路上', timeout: stationTimeout({ operations: 4 }) }).toBe(READ_BEFORE_CLOSING + ON_THE_WAY)
  // 项目隔一小会儿才自动存一次，这里读的是盘上那份。
  let half
  await expect.poll(async () => { [half] = await tableOf(win, projectId); return Boolean(half) }, { message: '拆到一半的那张表已经存进项目', timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  // 边读边填：切出来的八镜都摆着，读回来的三镜填上了，正在读的那一镜转圈。
  const table = await lookAtTable(win, half.id)
  await expect(table.locator('[data-reading-row]'), '切出来几镜就摆几行').toHaveCount(FILM_SHOTS)
  await expect(table.getByText(/次读到的画面/), '读回来一镜填一镜').toHaveCount(READ_BEFORE_CLOSING)
  await expect(table.locator('[data-reading]'), '看得见正在读哪一镜').toHaveCount(1)
  // 几镜同时在读，先读回来的不一定是头三镜：续上的是第一个还空着的那一镜。
  const nextShot = 1 + (await table.locator('[data-reading-row]').allInnerTexts()).findIndex((row) => !/次读到的画面/.test(row))
  expect(nextShot).toBeGreaterThan(0)
  await walk.snap('half-read')
  await walk.stopApp()
  letGo()

  ;({ win } = await walk.start())
  await assertWalkLocale(win, locale)
  const card = win.locator('[data-project-card="true"]').filter({ hasText: name })
  await expect(card).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await card.hover()
  await clickOrFail(card.getByRole('button', { name: uiText(locale, 'library.continueCreating') }), '再打开那个项目')
  await win.waitForFunction((id) => location.href.includes(`projectId=${encodeURIComponent(id)}`), projectId)
  await openCanvas(win)
  await waitForVisualQuiescence(win)
  await canvasFitView(win, '再打开时那张表')
  await walk.snap('opened-again')
  expect(reads.hits, '③ 他还没说话，什么都没有自己发出去').toBe(READ_BEFORE_CLOSING + ON_THE_WAY)

  // 是他自己关的软件，不是坏了：写明停在哪、怎么接着走，不写「失败」。
  const panel = win.locator(CANVAS_PANEL)
  // 要眼睛看得见：收起来的那几行里写着不算（2026-12-27：过程改成一直收着，这句话就藏进去了，走查还是绿的）。
  const stoppedLine = desktopTranslations[locale]['agent.takeApartStoppedAt'].replace('{{shot}}', String(nextShot))
  await expect(panel.getByText(stoppedLine).first(), '不用点开就说得出会从第几镜续上').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  expect(await panel.innerText(), '没有一处写「失败」「没做成」「没成」').not.toMatch(locale === 'en' ? /\bfailed\b|didn't finish/i : /失败|没做成|没成/)

  let receipt
  const again = scriptTurn(walk.fixture, { label: 'again', marker: CONTINUE, steps: [
    { name: 'look_at_canvas', args: {} },
    { name: 'take_apart_video', args: ({ previous }) => ({ nodeId: readCanvasReceipt(previous).tableNodeId }) },
    { name: 'look_at_canvas', args: {} },
    { text: ({ previous }) => { receipt = readCanvasReceipt(previous); return '八镜都读完了，接着写剧本。' } },
  ] })
  await sendCanvas(win, CONTINUE)
  await again.done

  expect(reads.hits - READ_BEFORE_CLOSING - ON_THE_WAY, '① 只读还没读回来的五镜').toBe(FILM_SHOTS - READ_BEFORE_CLOSING)
  expect(receipt.rowIds, '② 八镜齐了').toHaveLength(FILM_SHOTS)
  await expect.poll(async () => (await tableOf(win, projectId)).map((node) => [node.id, node.meta.shotTable.source.status]), { message: '② 还是那张表，没有多出一张，存下来是拆完了', timeout: DEFAULT_TIMEOUT_MS }).toEqual([[half.id, 'ready']])
  const { rows } = (await tableOf(win, projectId))[0].meta.shotTable
  expect(rows.filter((row) => row.visionFailed), '没有一镜空着').toEqual([])
  await waitForVisualQuiescence(win)
  await canvasFitView(win, '拆完的那张表')
  await walk.snap('finished-after-reopening')
  walk.report.reads = { beforeClosing: READ_BEFORE_CLOSING, onTheWay: ON_THE_WAY, afterReopening: reads.hits - READ_BEFORE_CLOSING - ON_THE_WAY }
  walk.report.verified = ['readings-already-paid-for-are-not-bought-again', 'one-sentence-continues-the-same-table', 'nothing-is-sent-on-its-own']
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  letGo()
  await walk.finish(failure)
}
