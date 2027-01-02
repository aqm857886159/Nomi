#!/usr/bin/env node
// 真实用户任务（R13，#697）：让助手画 4 张，再说「加一张」，然后让它出价、我按生成——5 张都要在价里、都要发出去。
// 以前账本记不下后加的那一张是哪张卡：卡上只报 4 张的价，第 5 张怎么点都不动。
//
//   缺省：一趟做完（4 张 → 加 1 张 → 出价 → 生成），主按钮是 5 张的总价，供应商收到 5 笔。中英用 NOMI_APPEND_LOCALE 选。
//   老草稿（升级路）：
//     NOMI_APPEND_PHASE=draft NOMI_APPEND_PROFILE=<留得下的空目录>  在旧版本上只做到「加一张」就收手（报告里记下 operationId）；
//     NOMI_APPEND_FROM=<那份 report.json>  新版本原地打开同一份资料、同一个项目，直接出价、生成。
//
// 只有供应商是本机夹具（零花费）；助手、IPC、账本、渲染层、落盘全是真的。
import fs from 'node:fs'
import path from 'node:path'

import { clickOrFail, expect } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { operationIdOf, lastUserText, toolResultText } from './full-walk/brain.mjs'
import { FIXTURE_APIMART_MODEL, FIXTURE_APIMART_VENDOR } from './agent-runtime-fixture.mjs'
import {
  CARD_PRIMARY, SPEND_CARD, armCanvasBridges, canvasRunsOf, fixtureImageConfirmLabel, pointerAway, pressPrimary, readRun,
} from './_spendCardWalk.mjs'
import {
  CANVAS_PANEL, createRuntimeWalk, expandResidentPanel, openCanvas, recorded, sendCanvas, waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'

const IMAGE = `${FIXTURE_APIMART_MODEL}@${FIXTURE_APIMART_VENDOR}`
const locale = process.env.NOMI_APPEND_LOCALE === 'en' ? 'en' : 'zh-CN'
const draftOnly = process.env.NOMI_APPEND_PHASE === 'draft'
const previous = process.env.NOMI_APPEND_FROM ? JSON.parse(fs.readFileSync(process.env.NOMI_APPEND_FROM, 'utf8')) : null

const TEXT = {
  'zh-CN': {
    draft: '画 4 张茶杯图，先起草。', add: '再加一张。', price: '给我出价确认。', continue: /继续创作/, workspace: '生成',
    prompts: ['一只青瓷茶杯，晨光斜照', '一只青瓷茶杯，傍晚逆光', '一只青瓷茶杯，正午顶光', '一只青瓷茶杯，雨天窗边', '一只青瓷茶杯，烛光夜景'],
    title: (n) => `茶杯 ${n}`,
  },
  en: {
    draft: 'Draft 4 teacup images.', add: 'Add one more.', price: 'Show me the price to confirm.', continue: /Continue/, workspace: 'Generate',
    prompts: ['A celadon teacup in morning light', 'A celadon teacup against the evening light', 'A celadon teacup under noon light', 'A celadon teacup by a rainy window', 'A celadon teacup by candlelight'],
    title: (n) => `Teacup ${n}`,
  },
}[locale]
const shot = (index) => ({ title: TEXT.title(index + 1), prompt: TEXT.prompts[index] })

// 走查自己的临时资料进程一退就删；升级路要两个进程用同一份，所以第一步放进点名的目录。
const profileDir = previous?.tempRoot ?? process.env.NOMI_APPEND_PROFILE
if (profileDir && !previous) fs.mkdirSync(path.join(profileDir, 'user-data'), { recursive: true })
// 起过 App 的资料目录在进程退出时会被回收，所以第一步收尾时挪开，第二步挪回原处。只能挪不能拷：
// 项目登记认绝对路径和文件本身（inode），拷出来的那份打开时会报「暂时无法检查这个项目」。
const kept = profileDir ? `${profileDir}.kept` : null
if (previous && fs.existsSync(kept)) fs.renameSync(kept, previous.tempRoot)

const walk = await createRuntimeWalk(previous ? 'spend-appended-shot-old-draft' : 'spend-appended-shot', {
  generationProvider: 'apimart', trustFixtureOrigin: true, ...(profileDir ? { profileDir } : {}),
})

/** 助手这一轮：调一个工具，读到结果后答一句。回结果里带回来的那段文字。 */
async function turn(win, ask, tool) {
  const callId = `append-${tool.name}-${tool.tag}`
  const done = `APPEND_${tool.tag}_DONE`
  const call = walk.fixture.expectText({
    label: `${tool.tag}: the agent calls ${tool.name}`,
    match: (body) => lastUserText(body).includes(ask),
    reply: { type: 'tool', id: callId, name: tool.name, args: tool.args },
  })
  const result = walk.fixture.expectText({
    label: `${tool.tag}: ${tool.name} result comes back`,
    match: (body) => toolResultText(body, callId) !== null,
    reply: { type: 'text', text: done },
  })
  await sendCanvas(win, ask)
  await recorded(call.received, `${tool.tag}: request`)
  return {
    done,
    async finished() {
      const record = await recorded(result.received, `${tool.tag}: result`, stationTimeout({ operations: 6 }))
      await waitForV4TurnIdle(win, { panel: CANVAS_PANEL, settledBy: win.locator(CANVAS_PANEL).getByText(done, { exact: true }), doneTimeout: stationTimeout({ operations: 4 }) })
      return toolResultText(record.body, callId)
    },
  }
}

const boundShots = async (win, projectId, operationId) =>
  ((await readRun(win, projectId, operationId))?.generationPlan?.shots ?? []).filter((entry) => entry.nodeId).length

async function draftFourThenAddOne(win) {
  const drafted = await turn(win, TEXT.draft, { tag: 'DRAFT', name: 'add_shots', args: { media: 'image', model: IMAGE, shots: [0, 1, 2, 3].map(shot) } })
  const operationId = operationIdOf(await drafted.finished())
  expect(operationId, '起草回执里带着这一份草稿的号').toBeTruthy()
  const added = await turn(win, TEXT.add, { tag: 'ADD', name: 'add_shots', args: { operationId, media: 'image', model: IMAGE, shots: [shot(4)] } })
  await added.finished()
  return operationId
}

if (draftOnly && !process.env.NOMI_APPEND_PROFILE) throw new Error('NOMI_APPEND_PHASE=draft 要一起给 NOMI_APPEND_PROFILE，不然资料留不下来')

let failure
try {
  const { win } = await walk.start({ first: !previous })
  await win.evaluate((value) => localStorage.setItem('nomi:locale:v1', value), locale)
  await armCanvasBridges(win)

  let projectId
  let operationId
  if (previous) {
    // 原地打开旧版本留下的那个项目：打开项目这一下就是升级路上补账的那一下。
    ;({ projectId, operationId } = previous)
    await win.reload()
    await armCanvasBridges(win)
    const card = win.locator('[data-project-card="true"]').filter({ hasText: previous.projectName }).first()
    await expect(card, '项目库里有旧版本建的那个项目').toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
    await card.hover()
    await clickOrFail(card.getByRole('button', { name: TEXT.continue }), '从项目库打开旧版本建的那个项目')
    await clickOrFail(win.getByRole('button', { name: TEXT.workspace, exact: true }), '进生成工作区')
    await expandResidentPanel(win)
    walk.report.projectId = projectId
  } else {
    const project = await walk.newProject()
    projectId = project.projectId
    walk.report.projectName = project.name
    await openCanvas(win)
    operationId = await draftFourThenAddOne(win)
  }
  walk.report.operationId = operationId
  walk.report.boundBefore = await boundShots(win, projectId, operationId)

  if (draftOnly) {
    await walk.snap(`appended-draft-${locale}`)
  } else {
    expect(walk.fixture.images, '还没按生成，供应商一笔都没收到').toHaveLength(0)
    const ready = await turn(win, TEXT.price, { tag: 'PRICE', name: 'generate', args: { operationId } })
    const card = win.locator(SPEND_CARD)
    await expect(card.locator(CARD_PRIMARY)).toBeVisible({ timeout: stationTimeout({ operations: 6 }) })
    await pointerAway(win)
    // 先拍再断言：旧版本上这一张就是「只报了 4 张的价」的那张。
    await walk.snap(`appended-price-${locale}`)
    await card.screenshot({ path: `${walk.outputDir}/price-card-${locale}.png` })
    walk.report.primary = ((await card.locator(CARD_PRIMARY).textContent()) ?? '').replace('⏎', '').trim()
    walk.report.boundAtPrice = await boundShots(win, projectId, operationId)
    await expect(card.locator(CARD_PRIMARY), '主按钮是 5 张的总价').toHaveAccessibleName(fixtureImageConfirmLabel(locale, 5))
    await pressPrimary(card, '卡上的主按钮')
    await expect.poll(() => walk.fixture.images.length, { message: '5 张都发给供应商了', timeout: stationTimeout({ operations: 10 }) }).toBe(5)
    await ready.finished()
    await expect.poll(async () => (await canvasRunsOf(win, projectId, operationId)).flatMap((run) => run.artifacts).length,
      { message: '5 张都拿回来落成了结果', timeout: stationTimeout({ operations: 10 }) }).toBe(5)
    await expect(win.getByText(locale === 'en' ? 'All 5 shots are done' : '5 镜拍完了'), '助手报 5 镜都拍完了')
      .toBeVisible({ timeout: stationTimeout({ operations: 6 }) })
    await walk.snap(`appended-generated-${locale}`)
  }
} catch (error) {
  failure = error
}
await walk.finish(failure)
if (draftOnly && !failure) {
  fs.rmSync(kept, { recursive: true, force: true })
  fs.renameSync(profileDir, kept)
}
