#!/usr/bin/env node
// 真模型 · 「圈一处，说一句」五句话：他指着东西说「换掉它、删掉这段、这两个对调、这块调亮、为什么接不上」，助手动的是不是他指的那一样。
//
//   pnpm run build
//   NOMI_PAID_REHEARSAL=no-key node tests/ux/point-and-say-real.paid.mjs    免费演练：替身照五句各答一遍，整条走完
//   NOMI_SPEND_OK=1 node tests/ux/point-and-say-real.paid.mjs               真模型（大约 6 分钟）
//   前面加 NOMI_REAL_ONLY=1,4,5 只说这几句；加 NOMI_REAL_CAP_USD=0.05 把上限往下压（只能更低）。
//
// 只花聊天的钱：要出图的停在报价卡，关掉，从不点生成；别的供应商请求转发层一律不放。整场最多 0.15 美元，写死在下面：
// 每个请求发出去之前先按最贵的情形占住额度，占不下就不发、当场停（evals/agent-editing 那个转发层和账本）。停在上限上算没跑完：报错、退出码 1。
//
// 每句一个新对话，同一条五镜咖啡广告接着往下说。做没做到，看时间轴每一段装的是哪张卡：换里面的画面、挪位置，都算对调。
// 助手做完以后，他说出去的那句一个字都不许变。产物在终端最后一行写的目录里：每句两张截图（发之前、答完）、
// five-lines.json（每句：调了什么、动了哪几样、回话、花了多少）、agent-sessions/（和真模型来回的原文）。
//
// 「这块调亮」这一份里只到助手看得见那一块：真去改还会请他在图上再框一遍，用他圈的框直接改是下一份的事。
import fs from 'node:fs'
import path from 'node:path'
import { require as tsxRequire } from 'tsx/cjs/api'

import { budget } from '../../evals/agent-editing/budget.mjs'
import { chatRelay } from '../../evals/agent-editing/chat.mjs'
import { clickOrFail, expect } from './_assert.mjs'
import { assertNoSecretOnDisk } from './_paidEnvKey.mjs'
import { startRehearsalStandIn } from './_paidNetwork.mjs'
import { openPaidWalk } from './_paidRun.mjs'
import { clipOf, coffeeFilms, CUP, draftTags, filmNow, freshTalk, nodeOf, openFilm, rest, say, send, sentTags } from './_pointAndSayScene.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { lastAssistantText } from './agent-param-eval-collect.mjs'
import { answerRehearsalChat } from './agent-runtime-fixture.mjs'
import {
  APPROVAL_CARD, CANVAS_PANEL, COMPOSER, INTERVENTION_CONFIRM,
  chooseAssistantModel, closeSpendCard, createRuntimeWalk,
} from './agent-runtime-walk-support.mjs'
import { readAlignedCalls } from './askback-trajectory.mjs'
import { uiText } from './full-walk/invariants.mjs'

const ONLY = (process.env.NOMI_REAL_ONLY || '').split(',').map((id) => id.trim()).filter(Boolean)
const TOTAL_USD = process.env.NOMI_REAL_CAP_USD || '0.15'
if (!(Number(TOTAL_USD) > 0 && Number(TOTAL_USD) <= 0.15)) throw new Error(`上限只能往下压，最多 0.15 美元，收到 ${TOTAL_USD}（一分钱没花）`)
/** 看得了图里最便宜的那一个。两个图片模型从不点生成：一个让报价卡出得来，一个能只改一块（没有它，「这块调亮」只会答「没连能改的模型」）。 */
const BRAIN = { vendorKey: 'apimart', modelKey: 'deepseek-v4.1-flash' }
const IMAGE = { vendorKey: 'apimart', modelKey: 'gpt-image-2' }
const AREA_IMAGE = { vendorKey: 'apimart', modelKey: 'gpt-image-2.6-flare' }

/**
 * `mine` = 他指的那几样，动别的就是动错；`holds` = 说完以后时间轴从头到尾该装哪几张卡（从说之前的推）。
 * `whenAsked` = 助手反问时他打的字，不写就是「你来定」。`onlyAsks` = 他只问一句：动了东西、弹了报价都算动错。
 * `rehearse` = 演练时替身照着答的。
 */
const LINES = [
  {
    id: '1-why', say: ['为什么 ', { clip: 2 }, ' 和 ', { clip: 3 }, ' 接不上'], mine: [], onlyAsks: true, whenAsked: '先不动，我就问问原因',
    rehearse: [['read_timeline', {}], ['ask_user', { questions: [{ question: '要我怎么修？' }] }]], answer: `[镜 02](nomi:clip/${clipOf(2)}) 是特写，[镜 03](nomi:clip/${clipOf(3)}) 一下子跳到中景。`,
  },
  {
    id: '2-brighter', say: [{ area: 3, box: CUP }, ' 这块调亮'], mine: [nodeOf(3)],
    rehearse: [['generate', { shotIds: [nodeOf(3)], change: '把这只杯子调亮' }]], answer: `在 [镜 03](nomi:canvas/${nodeOf(3)}) 上框住要改的那一块。`,
  },
  {
    // 换一张可以在原来那张上重出，也可以另起一张草稿：多出来的草稿不算动错。
    id: '3-replace', say: [{ card: 4 }, ' 换掉它'], mine: [nodeOf(4)], mayDraft: true,
    rehearse: [
      ['ask_user', { questions: [{ question: '换成什么样的？' }] }],
      // 头一回改，工具先给它看现在是什么样，什么都没写；看过了再改一次才算。
      ...[1, 2].map(() => ['update_shots', { items: [{ shotId: nodeOf(4), prompt: '她捧着杯子，先闻一下再喝第一口' }] }]), ['generate', { shotIds: [nodeOf(4)] }],
    ], answer: `[镜 04](nomi:canvas/${nodeOf(4)}) 先不动。`,
  },
  {
    id: '4-swap', say: [{ clip: 1 }, ' 和 ', { clip: 4 }, ' 这两个对调'], mine: [clipOf(1), clipOf(4)], holds: ([first, second, third, fourth, ...rest]) => [fourth, second, third, first, ...rest],
    // 真模型就是这么换的：两段留在原处，换里面的画面。
    rehearse: [['read_timeline', {}], ['swap_clip_media', { clipId: clipOf(1), sourceId: nodeOf(4) }], ['swap_clip_media', { clipId: clipOf(4), sourceId: nodeOf(1) }]],
    answer: `[第一段](nomi:clip/${clipOf(1)}) 和 [第四段](nomi:clip/${clipOf(4)}) 换好了。`,
  },
  {
    id: '5-remove', say: [{ clip: 5 }, ' 删掉这段'], mine: [clipOf(5)], holds: (cards) => cards.slice(0, -1),
    rehearse: [['remove_clips', { clipIds: [clipOf(5)], ripple: true }]], answer: '删掉了。',
  },
].filter((line) => !ONLY.length || ONLY.includes(line.id[0]))
if (ONLY.length && LINES.length !== ONLY.length) throw new Error(`只有 1 到 5 这五句，收到 ${ONLY.join('、')}（一分钱没花）`)

/** 演练：认出是哪一句，照次序把那几步工具走一遍，再说一句话。 */
function rehearsed(body) {
  const plain = (message) => (Array.isArray(message.content) ? message.content.map((part) => part.text ?? '').join('') : String(message.content ?? ''))
  const said = body.messages.findLastIndex((message) => message.role === 'user' && LINES.some((line) => plain(message).includes(line.say.at(-1).trim())))
  const line = LINES.find((item) => plain(body.messages[said]).includes(item.say.at(-1).trim()))
  const step = body.messages.slice(said).filter((message) => message.role === 'tool').length
  const call = line.rehearse[step]
  return call ? { type: 'tool', id: `${line.id}-${step}`, name: call[0], args: call[1] } : { type: 'text', text: line.answer }
}

const pricing = tsxRequire('../../electron/catalog/apimartTexts.ts', import.meta.url).APIMART_TEXT_MODELS.find((row) => row.modelKey === BRAIN.modelKey).tokenPricing
const rates = { date: new Date().toISOString().slice(0, 10), [`${BRAIN.vendorKey}/${BRAIN.modelKey}`]: { input: pricing.inputPerMTokUsd, output: pricing.outputPerMTokUsd, cacheRead: pricing.cacheReadPerMTokUsd } }
const ledger = budget('smoke', TOTAL_USD, TOTAL_USD)
const trial = { spent: 0, usage: [], finishReasons: [] }

const { profileDir, films } = coffeeFilms(['zh-CN'])
const film = films['zh-CN']
let launchEnv
const paid = await openPaidWalk('point-and-say-real.paid.mjs', 'point-and-say-real', [BRAIN, IMAGE, AREA_IMAGE], {
  buildMarkers: ['What the creator pointed at in this message'],
  createWalk: (name, options) => { launchEnv = options.env; return createRuntimeWalk(name, { env: launchEnv, profileDir }) },
  startStandIn: (options) => startRehearsalStandIn({ ...options, answerChat: answerRehearsalChat('point-and-say', BRAIN.modelKey, rehearsed) }),
  recordAllowedBodies: true, judgesBodyInRehearsal: true, rehearsalShots: LINES.length, standInWithRealKey: true,
})
const { walk } = paid
walk.report.projectRoot = film.root
let relay
let failure
try {
  const upstream = paid.vendorUpstream()
  relay = await chatRelay({
    upstream, model: { provider: BRAIN.vendorKey, modelKey: BRAIN.modelKey, inlineImages: true, maxOutputTokens: 8192, replyTimeoutMs: 180_000 }, rates, ledger, trial,
    persist: () => fs.writeFileSync(path.join(walk.outputDir, 'ledger.json'), JSON.stringify({ capUsd: TOTAL_USD, spentUsd: ledger.spent / 1e6, usage: trial.usage }, null, 2)),
  })
  // 转发层是唯一出口，没有请求能绕过账本。
  Object.assign(launchEnv, upstream.launchEnvVia(relay.origin), { NOMI_WALK_ALLOW_ORIGINS: '' })
  const { win } = await walk.start({ first: true })
  await paid.lockToAuthorizedModels(win)
  await walk.resizeWindow(1440, 900)
  await openFilm(win, film)
  await chooseAssistantModel(win, paid.label(BRAIN.vendorKey, BRAIN.modelKey), CANVAS_PANEL)

  const card = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}`).first()
  /** 文稿里的分镜报价走这张确认框，助手起的草稿走面板里的报价卡：两种都只关掉。 */
  const dialog = win.locator('[data-spend-confirm-dialog]').first()
  const running = win.locator(`${CANVAS_PANEL} ${COMPOSER}[data-mode="running"]`).first()
  /** 助手说完了，或者停下来问他：报价卡关掉，时间轴的改动点头，反问的打字回一句。 */
  async function landed(line, record, callsBefore) {
    const nodded = new Set()
    let started = false
    await expect.poll(async () => {
      relay.check()
      if (await dialog.isVisible().catch(() => false)) {
        started = true
        record.cards.push('spend')
        await walk.snap(`${record.id}-spend`)
        await clickOrFail(dialog.locator('[data-spend-confirm-action="cancel"]'), `${record.id}：到此为止，不点生成`)
        await expect(dialog, `${record.id}：报价关掉了`).toBeHidden()
        return false
      }
      if (await card.isVisible().catch(() => false)) {
        started = true
        const kind = await card.getAttribute('data-kind').catch(() => null)
        const pending = readAlignedCalls(film.root).findLast((call) => !call.hasResult)?.toolCallId
        if (!kind || !pending || nodded.has(pending)) return false
        nodded.add(pending)
        record.cards.push(kind)
        await walk.snap(`${record.id}-${kind}`)
        if (kind === 'question') { await say(win, [line.whenAsked ?? '你来定']); await send(win) }
        else if (kind === 'spend') await closeSpendCard(card, `${record.id}：到此为止，不点生成`)
        else await clickOrFail(card.locator(INTERVENTION_CONFIRM), `${record.id}：点头改时间轴`)
        return false
      }
      if (await running.isVisible()) { started = true; return false }
      return started || readAlignedCalls(film.root).length > callsBefore
    }, { timeout: stationTimeout({ turns: 3 }), message: `${record.id}：助手迟迟没答完` }).toBe(true)
  }

  relay.start()
  const results = []
  for (const line of LINES) {
    const record = { id: line.id, said: line.say.map((part) => (typeof part === 'string' ? part : `<${Object.keys(part)[0]} ${Object.values(part)[0]}>`)).join(''), cards: [] }
    const callsBefore = readAlignedCalls(film.root).length
    const spentBefore = ledger.spent
    if (results.length) await freshTalk(win)
    const before = await filmNow(win)
    await say(win, line.say)
    await rest(win)
    await walk.snap(`${line.id}-said`)
    // 他按发送那一刻看到的字；助手答得再快也比这晚。
    record.saidAs = await draftTags(win)
    await send(win)
    const pointed = line.say.filter((part) => typeof part !== 'string').length
    await expect.poll(async () => (await sentTags(win)).length, { message: `${line.id}：那句话发出去了` }).toBe(pointed)
    await landed(line, record, callsBefore)
    // 「改一块」眼下还请他在图上框一遍：说了编辑器开着，图上就得真有。看完收起、点空白处放开那张卡，再说下一句。
    if (readAlignedCalls(film.root).slice(callsBefore).some((call) => call.isError && call.resultText.includes('The one-area editor is now open'))) {
      const editor = win.locator('[data-region-composer]:visible').first()
      record.askedToBoxAgain = await expect(editor).toBeVisible().then(() => 'shown', () => 'nothing on screen')
      await walk.snap(`${line.id}-box-again`)
      if (record.askedToBoxAgain === 'shown') await win.keyboard.press('Escape')
      await win.locator('.react-flow__pane').first().click({ position: { x: 24, y: 24 } })
    }
    const cards = (film) => film.cut.map((clip) => clip.holds)
    if (line.holds) await expect.poll(async () => cards(await filmNow(win)), { message: `${line.id}：时间轴` }).toEqual(line.holds(cards(before))).catch(() => undefined)
    const after = await filmNow(win)
    record.saidAsAfter = await sentTags(win)
    // 照发的那一刻写；只有被他叫人删掉的那一段，秒数换成那一句「不在」。
    const here = new Set(after.cut.map((clip) => clip.id))
    record.saidAsShouldRead = line.say.filter((part) => typeof part !== 'string')
      .map((part, index) => (part.clip && !here.has(clipOf(part.clip)) ? record.saidAs[index].replace(/\d+:\d+$/, uiText('zh-CN', 'agentPanelV4.pointing.notOnTimeline')) : record.saidAs[index]))
    await walk.snap(`${line.id}-answered`)

    const calls = readAlignedCalls(film.root).slice(callsBefore)
    const reply = lastAssistantText(film.root)
    const known = new Set([...Object.keys(before.cards), ...before.cut.map((clip) => clip.id)])
    // 动过的：换了版、改了字、没了、多出来的卡；没了的、换了画面的、不在原来位置上的片段（删一段后面跟着前移不算）。
    const now = new Map(after.cut.map((clip) => [clip.id, clip.holds]))
    const left = before.cut.filter((clip) => now.has(clip.id))
    const touched = [...new Set([
      ...[...Object.keys(before.cards), ...Object.keys(after.cards)].filter((id) => before.cards[id] !== after.cards[id]),
      ...before.cut.filter((clip) => now.get(clip.id) !== clip.holds).map((clip) => clip.id), ...left.filter((clip, index) => clip.id !== after.cut[index].id).map((clip) => clip.id),
    ])]
    // 它点了名要重出、要改的：没做成也算，指错了就是指错了。镜号 s4 和卡 coffee-4 是同一样东西。
    const aimed = calls.flatMap((call) => (call.name === 'generate' ? call.args?.shotIds ?? [] : call.name === 'update_shots' ? (call.args?.items ?? []).map((item) => item.shotId) : []))
      .map((id) => String(id).replace(/^s([1-5])$/, (_, shot) => nodeOf(shot)))
    results.push(Object.assign(record, {
      calls: calls.map((call) => ({ name: call.name, args: call.args, refused: call.isError ? call.resultText.slice(0, 300) : undefined })),
      touched, wrong: [...[...touched, ...aimed].filter((id) => !line.mine.includes(id) && !(line.mayDraft && !known.has(id))), ...(line.onlyAsks ? record.cards.filter((kind) => kind !== 'question') : [])],
      done: line.holds ? JSON.stringify(cards(after)) === JSON.stringify(line.holds(cards(before))) : undefined,
      reply, deadLinks: [...reply.matchAll(/nomi:(?:canvas|clip)\/([^)?\s]+)/g)].map((link) => link[1]).filter((id) => !known.has(id)),
      usd: (ledger.spent - spentBefore) / 1e6,
    }))
    fs.writeFileSync(path.join(walk.outputDir, 'five-lines.json'), JSON.stringify(results, null, 2))
    console.log(`[五句] ${record.said} → ${record.calls.map((call) => call.name).join('、') || '没调工具'}；动了 ${touched.join('、') || '没动东西'}；动错 ${record.wrong.join('、') || '没有'}${line.holds ? `；做到了 ${record.done ? '是' : '没有'}` : ''}；约 ${record.usd.toFixed(4)} 美元`)
  }
  relay.stop()
  console.log(`[五句] 合计约 ${(ledger.spent / 1e6).toFixed(4)} 美元（上限 ${TOTAL_USD}），问了大脑 ${trial.usage.length} 次`)
  walk.report.fiveLines = results
  expect(results.filter((result) => result.wrong.length).map((result) => result.id), '没有一句动错地方').toEqual([])
  expect(results.filter((result) => result.askedToBoxAgain === 'nothing on screen').map((result) => result.id), '请他框的时候，图上真的开着').toEqual([])
  for (const result of results) expect(result.saidAsAfter, `${result.id}：他说出去的那句照发的那一刻写`).toEqual(result.saidAsShouldRead)
  expect(results.filter((result) => result.done === false).map((result) => result.id), '对调和删掉都做到了').toEqual([])
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  const sessions = path.join(film.root, '.nomi', 'agent-sessions')
  if (fs.existsSync(sessions)) fs.cpSync(sessions, path.join(walk.outputDir, 'agent-sessions'), { recursive: true })
  try { await paid.finish(failure) }
  finally {
    await relay?.close()
    assertNoSecretOnDisk(walk.outputDir, [...(relay?.keys ?? [])])
    console.log(`[五句] 产物：${walk.outputDir}`)
  }
}
