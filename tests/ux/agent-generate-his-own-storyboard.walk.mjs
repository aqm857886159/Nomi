#!/usr/bin/env node
// 真实用户任务：他自己在创作页新建一份分镜、写了两镜，放到画布上，然后对助手说「生成第 2 镜」。
//
// 别的走查里，分镜都是助手起草的（`storyboard.upsert-design` / `plan`）。自己新建的分镜只在文稿里，
// 没有那份草稿；出卡前去读草稿的那一步读不到，就回「过会儿再试」，助手怎么试都出不来卡。
// 所以这里的分镜从头到尾用鼠标键盘建：点「新建分镜」→ 打字 → 点「放到画布」。
//
// 供应商和助手的大脑都是本机假的，零额度。
// Run: pnpm run build && node tests/ux/agent-generate-his-own-storyboard.walk.mjs
import { DEFAULT_TIMEOUT_MS, clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { writeHisOwnStoryboard } from './_hisOwnStoryboard.mjs'
import { createRuntimeWalk, sendCanvas } from './agent-runtime-walk-support.mjs'
import { scriptTurn, toolResultText } from './full-walk/brain.mjs'

const SPEND_DIALOG = '[data-spend-confirm-dialog]'
const SHOTS = ['雨夜的窗边，一杯咖啡冒着热气', '杯子慢慢转过来，露出杯底的字']
const ASK = '帮我生成第 2 镜'

const walk = await createRuntimeWalk('agent-generate-his-own-storyboard', { generationProvider: 'apimart' })
let failure
try {
  const { win } = await walk.start({ first: true })
  const { projectId } = await walk.newProject()
  const { cardOf } = await writeHisOwnStoryboard(win, projectId, SHOTS, { written: () => walk.snap('01-his-own-storyboard') })
  const second = await cardOf(1)

  // ── 让助手生成第 2 镜：卡要出来 ──
  const turn = scriptTurn(walk.fixture, { label: 'generate-second-shot', marker: ASK, steps: [
    { name: 'generate', args: { shotIds: [second.id] } },
    { text: '好，先不生成。' },
  ] })
  await sendCanvas(win, ASK)
  const dialog = win.locator(SPEND_DIALOG)
  // 没有这处修复时，助手当场就拿到「过会儿再试」：先说清是这个原因，别只报「卡没出来」。
  const answered = turn.done.then(({ previous }) => `助手没等到卡就拿到了回话：${previous}`)
  const outcome = await Promise.race([
    dialog.waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT_MS }).then(() => 'card'), answered])
  expect(outcome, '自己新建的分镜，助手说生成，报价卡要出来').toBe('card')
  const dialogProof = await proveProbe(dialog, '花钱确认框出来了')
  await expect(dialog, '卡上是第 2 镜').toContainText(SHOTS[1])
  await expect(dialog, '卡上只有第 2 镜').not.toContainText(SHOTS[0])
  await walk.snap('02-card-for-second-shot')

  // ── 取消：一分钱不花，助手知道他没点头 ──
  await clickOrFail(dialog.locator('[data-spend-confirm-action="cancel"]').first(), '点取消')
  await expectAbsent(dialog, { provenBy: dialogProof, message: '点完取消，框就走了' })
  const { record } = await turn.done
  const told = toolResultText(record.body, turn.callIds[0])
  expect(told, '助手知道他点了取消').toContain('"outcome":"declined"')
  expect(told, '没有让助手过会儿再试').not.toContain('in a moment')
  expect([...walk.fixture.images, ...walk.fixture.videos], '供应商一次出图、出片的请求都没收到').toHaveLength(0)
  expect((await cardOf(1))?.id, '第 2 镜的卡还在原处').toBe(second.id)
  await walk.snap('03-cancelled')
  walk.report.verified = ['his-own-storyboard-gets-a-card', 'card-shows-the-asked-shot', 'cancel-costs-nothing']
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
