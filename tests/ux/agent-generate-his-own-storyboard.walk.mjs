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
import { ensureCreationResourceTree } from './_creationResourceTree.mjs'
import { switchWorkspace } from './_shell.mjs'
import { createRuntimeWalk, openCanvas, readProject, sendCanvas } from './agent-runtime-walk-support.mjs'
import { scriptTurn, toolResultText } from './full-walk/brain.mjs'

const SPEND_DIALOG = '[data-spend-confirm-dialog]'
const SHOTS = ['雨夜的窗边，一杯咖啡冒着热气', '杯子慢慢转过来，露出杯底的字']
const ASK = '帮我生成第 2 镜'

const walk = await createRuntimeWalk('agent-generate-his-own-storyboard', { generationProvider: 'apimart' })
let failure
try {
  const { win } = await walk.start({ first: true })
  const { projectId } = await walk.newProject()
  const project = async () => (await readProject(win, projectId)).payload

  // ── 他自己新建一份分镜，写两镜 ──
  await switchWorkspace(win, 'creation', '去创作页')
  await ensureCreationResourceTree(win, '创作页')
  const documentId = (await project()).workbenchDocuments[0].id
  await win.locator(`[data-document-row="${documentId}"]`).hover()
  await clickOrFail(win.locator(`[data-add-storyboard="${documentId}"]`), '文稿这一行的「新建分镜」')
  const editor = win.locator('[data-storyboard-editor="true"]:visible')
  await expect(editor, '分镜表打开').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  for (const [index, words] of SHOTS.entries()) {
    const box = editor.locator(`[data-storyboard-row="${index + 1}"] [data-storyboard-prompt-block] [contenteditable="true"]`).first()
    await clickOrFail(box, `第 ${index + 1} 镜的提示词框`)
    await win.keyboard.type(words, { delay: 10 })
    await expect(box).toHaveText(words)
  }
  const design = async () => ((await project()).storyboardDesignsByDocumentId?.[documentId] ?? [])
    .find(entry => entry.plan.shots.some(shot => shot.prompt === SHOTS[1]))
  await expect.poll(async () => (await design())?.plan.shots.map(shot => shot.prompt),
    { timeout: DEFAULT_TIMEOUT_MS, message: '写的两镜存进项目' }).toEqual(SHOTS)
  const his = await design()
  await walk.snap('01-his-own-storyboard')

  // ── 放到画布 ──
  await clickOrFail(win.locator(`[data-place-storyboard="${his.id}"]`), '「放到画布」')
  const cardOf = async index => (await project()).generationCanvas.nodes
    .find(node => node.meta?.storyboardDesignId === his.id && node.meta?.shotId === his.plan.shots[index].shotId)
  await expect.poll(async () => Boolean(await cardOf(1)),
    { timeout: DEFAULT_TIMEOUT_MS, message: '第 2 镜在画布上有了自己的卡' }).toBe(true)
  const second = await cardOf(1)
  await openCanvas(win)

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
