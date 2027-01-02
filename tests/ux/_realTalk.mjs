// 真模型 · 一句一句说：指着说那五句（point-and-say-real.paid.mjs）、说重做那几句（remake-on-request-real.paid.mjs）、
// 新装没挑过助手的人说的那句（default-assistant-real.paid.mjs）共用。
//
// 只花聊天的钱：报价卡一律关掉，从不点生成；别的供应商请求转发层一律不放。上限写死在各自的脚本里，这里在每个请求发出去之前
// 先按最贵的情形占住额度，占不下就不发、当场停（evals/agent-editing 那个转发层和账本）。停在上限上算没跑完：报错、退出码 1。
// 每句一个新对话，同一条片子接着往下说。每句留两张截图（发之前、答完），`lines.json` 记每句调了什么、弹了什么卡、回话、花了多少。
import fs from 'node:fs'
import path from 'node:path'
import { require as tsxRequire } from 'tsx/cjs/api'

import { budget } from '../../evals/agent-editing/budget.mjs'
import { chatRelay } from '../../evals/agent-editing/chat.mjs'
import { clickOrFail, expect } from './_assert.mjs'
import { assertNoSecretOnDisk, paidCredentialSource } from './_paidEnvKey.mjs'
import { startRehearsalStandIn } from './_paidNetwork.mjs'
import { draftTags, freshTalk, openFilm, rest, say, send, sentTags } from './_pointAndSayScene.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { lastAssistantText } from './agent-param-eval-collect.mjs'
import { answerRehearsalChat } from './agent-runtime-fixture.mjs'
import { APPROVAL_CARD, CANVAS_PANEL, COMPOSER, COMPOSER_MODEL, INTERVENTION_CONFIRM, chooseAssistantModel, closeSpendCard, createRuntimeWalk } from './agent-runtime-walk-support.mjs'
import { readAlignedCalls } from './askback-trajectory.mjs'
import { refuseCommandCard } from './_commandCard.mjs'

/** 看得了图里最便宜的那一个。 */
export const BRAIN = { vendorKey: 'apimart', modelKey: 'deepseek-v4.1-flash' }

/** `NOMI_REAL_ONLY=1,4` 只说这几句；`NOMI_REAL_CAP_USD=0.05` 把上限往下压（只能更低）。 */
export function chosenLines(lines, maxUsd) {
  const only = (process.env.NOMI_REAL_ONLY || '').split(',').map((id) => id.trim()).filter(Boolean)
  const capUsd = process.env.NOMI_REAL_CAP_USD || String(maxUsd)
  if (!(Number(capUsd) > 0 && Number(capUsd) <= maxUsd)) throw new Error(`上限只能往下压，最多 ${maxUsd} 美元，收到 ${capUsd}（一分钱没花）`)
  const chosen = lines.filter((line) => !only.length || only.includes(line.id.split('-')[0]))
  if (only.length && chosen.length !== only.length) throw new Error(`只有 1 到 ${lines.length} 这几句，收到 ${only.join('、')}（一分钱没花）`)
  return { lines: chosen, capUsd }
}

/** 演练：认出是哪一句，照次序把那几步工具走一遍，再说一句话。按他说的一整句认（标签按「指了一样」算），不按里面有哪几个字；认不出就停。 */
const POINTED = '<指了一样>'
const wholeLine = (line) => line.say.map((part) => (typeof part === 'string' ? part : POINTED)).join('').replace(/\s+/g, '')
export const rehearsed = (lines) => (body) => {
  // 他说的那句在最前面，软件附的工作区说明接在 `[Nomi …]` 后面。
  const heard = (message) => (Array.isArray(message.content) ? message.content.map((part) => part.text ?? '').join('') : String(message.content ?? ''))
    .split('\n\n[Nomi ')[0].replace(/[①-⑳]/g, POINTED).replace(/\s+/g, '')
  const said = body.messages.findLastIndex((message) => message.role === 'user' && lines.some((line) => wholeLine(line) === heard(message)))
  const line = lines.find((item) => said >= 0 && wholeLine(item) === heard(body.messages[said]))
  if (!line) throw new Error(`演练替身认不出这一句：${heard(body.messages.findLast((message) => message.role === 'user') ?? {}).slice(0, 80)}`)
  const step = body.messages.slice(said).filter((message) => message.role === 'tool').length
  const call = line.rehearse[step]
  return call ? { type: 'tool', id: `${line.id}-${step}`, name: call[0], args: call[1] } : { type: 'text', text: line.answer }
}

/** 新装：走查放的那份目录拿掉，让软件在空资料上自己打开一次、把内置模型和默认助手建好，关掉。钥匙这时还没有。 */
async function letTheAppBuildItsCatalog(walk) {
  const file = path.join(walk.settingsDir, 'model-catalog.json')
  fs.rmSync(file, { force: true })
  await walk.start({ first: true })
  await expect.poll(() => fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).models?.length > 0, { message: '软件自己建好了模型目录' }).toBe(true)
  await walk.stopApp()
}

/** 没人挑过：输入框上印的就是默认那个，选过的记录是空的。不点开、不选。 */
async function untouchedAssistant(win, label) {
  await expect(win.locator(`${CANVAS_PANEL} ${COMPOSER_MODEL}`).first(), '没挑过助手，输入框上印的是默认那个').toContainText(label)
  const picked = await win.evaluate(() => localStorage.getItem('nomi.assistantModel'))
  expect(picked, '没挑过，选过的记录该是空的').toBeNull()
  return { shown: label, picked }
}

/**
 * `lines[]`：`say` 他说的（边写边指），`whenAsked` 助手反问时他打的字，`rehearse` + `answer` 演练时替身照着答的。
 * `eachLine(talk)` 说一句并判它：`talk.speak()` 说出去、等助手说完；`talk.calls()` 是这一句里调过的工具；
 * 往 `talk.record` 上写判出来的东西，返回打到终端的那几个字。`afterAll(records)` 是最后的断言。
 * `open(options)` 由各自的脚本调 `openPaidWalk`：花哪几个模型的钱写在那份脚本里。
 * `untouched` = 新装、没挑过助手的人：模型目录由软件自己第一次打开时建，助手一下都不点，输入框上印的就得是 `brain`。
 */
export async function realTalk({ open, title, lines, capUsd, profileDir, film, eachLine, afterAll, brain = BRAIN, untouched = false }) {
  // 从真资料里拷凭据会连他那几行模型一起盖过来，就不是新装的样子了；新装的人自己在接入页里填。什么都没打开之前就停。
  if (untouched && process.env.NOMI_PAID_REHEARSAL !== 'no-key' && paidCredentialSource(process.env) === 'real-profile') {
    throw new Error('新装这一趟要从接入页填钥匙：环境变量 APIMART_API_KEY 里得有值（一分钱没花，也没碰真实资料）')
  }
  const pricing = tsxRequire('../../electron/catalog/apimartTexts.ts', import.meta.url).APIMART_TEXT_MODELS.find((row) => row.modelKey === brain.modelKey).tokenPricing
  const rates = { date: new Date().toISOString().slice(0, 10), [`${brain.vendorKey}/${brain.modelKey}`]: { input: pricing.inputPerMTokUsd, output: pricing.outputPerMTokUsd, cacheRead: pricing.cacheReadPerMTokUsd } }
  const ledger = budget('smoke', capUsd, capUsd)
  const trial = { spent: 0, usage: [], finishReasons: [] }
  let launchEnv
  const paid = await open({
    createWalk: async (walkName, options) => {
      launchEnv = options.env
      const walk = await createRuntimeWalk(walkName, { env: launchEnv, profileDir })
      if (untouched) await letTheAppBuildItsCatalog(walk)
      return walk
    },
    startStandIn: (options) => startRehearsalStandIn({ ...options, answerChat: answerRehearsalChat('real-talk', brain.modelKey, rehearsed(lines)) }),
    recordAllowedBodies: true, judgesBodyInRehearsal: true, rehearsalShots: lines.length, standInWithRealKey: true,
  })
  const { walk } = paid
  walk.report.projectRoot = film.root
  let relay
  let failure
  let held = 0 // 占过的额度最高到多少：请求发出去之前先按最贵的情形占住
  try {
    const upstream = paid.vendorUpstream()
    relay = await chatRelay({
      upstream, model: { provider: brain.vendorKey, modelKey: brain.modelKey, inlineImages: true, maxOutputTokens: 8192, replyTimeoutMs: 180_000 }, rates, ledger, trial,
      persist: () => {
        held = Math.max(held, ledger.spent)
        fs.writeFileSync(path.join(walk.outputDir, 'ledger.json'), JSON.stringify({ capUsd, spentUsd: ledger.spent / 1e6, heldUsd: held / 1e6, usage: trial.usage }, null, 2))
      },
    })
    // 转发层是唯一出口，没有请求能绕过账本。
    Object.assign(launchEnv, upstream.launchEnvVia(relay.origin), { NOMI_WALK_ALLOW_ORIGINS: '' })
    const { win } = await walk.start({ first: true })
    await paid.lockToAuthorizedModels(win)
    await walk.resizeWindow(1440, 900)
    await openFilm(win, film)
    if (untouched) walk.report.assistant = await untouchedAssistant(win, paid.label(brain.vendorKey, brain.modelKey))
    else await chooseAssistantModel(win, paid.label(brain.vendorKey, brain.modelKey), CANVAS_PANEL)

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
          // 反问还等着他答，报价就摆出来了。
          if (await card.getAttribute('data-kind', { timeout: 200 }).catch(() => null) === 'question') record.askedWithQuote = true
          record.quotes.push(await dialog.innerText())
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
          if (kind === 'spend') record.quotes.push(await card.innerText())
          await walk.snap(`${record.id}-${kind}`)
          if (kind === 'question') { await say(win, [line.whenAsked ?? '你来定']); await send(win) }
          else if (kind === 'spend') await closeSpendCard(card, `${record.id}：到此为止，不点生成`)
          else if (await refuseCommandCard(card)) record.cards.push('command:declined')
          else await clickOrFail(card.locator(INTERVENTION_CONFIRM), `${record.id}：点头改时间轴`)
          return false
        }
        if (await running.isVisible()) { started = true; return false }
        return started || readAlignedCalls(film.root).length > callsBefore
      }, { timeout: stationTimeout({ turns: 3 }), message: `${record.id}：助手迟迟没答完` }).toBe(true)
    }

    relay.start()
    const records = []
    for (const line of lines) {
      const record = { id: line.id, said: line.say.map((part) => (typeof part === 'string' ? part : `<${Object.keys(part)[0]} ${Object.values(part)[0]}>`)).join(''), cards: [], quotes: [] }
      const callsBefore = readAlignedCalls(film.root).length
      const spentBefore = ledger.spent
      const askedBefore = trial.usage.length
      const calls = () => readAlignedCalls(film.root).slice(callsBefore)
      if (records.length) await freshTalk(win)
      const told = await eachLine({
        win, walk, line, record, calls, root: film.root,
        speak: async () => {
          const pointed = line.say.filter((part) => typeof part !== 'string').length
          await say(win, line.say)
          // 没指东西的那句不去收「指一处」：0.26.0 的包里还没有这个按钮。
          if (pointed) await rest(win)
          await walk.snap(`${line.id}-said`)
          // 他按发送那一刻看到的字；助手答得再快也比这晚。
          record.saidAs = await draftTags(win)
          await send(win)
          if (pointed) await expect.poll(async () => (await sentTags(win)).length, { message: `${line.id}：那句话发出去了` }).toBe(pointed)
          await landed(line, record, callsBefore)
        },
        reply: () => lastAssistantText(film.root),
      })
      records.push(Object.assign(record, {
        calls: calls().map((call) => ({ name: call.name, args: call.args, refused: call.isError ? call.resultText.slice(0, 300) : undefined })),
        reply: lastAssistantText(film.root), usd: (ledger.spent - spentBefore) / 1e6, asked: trial.usage.length - askedBefore,
      }))
      fs.writeFileSync(path.join(walk.outputDir, 'lines.json'), JSON.stringify(records, null, 2))
      console.log(`[${title}] ${record.said} → ${record.calls.map((call) => call.name).join('、') || '没调工具'}；${told}；约 ${record.usd.toFixed(4)} 美元`)
    }
    relay.stop()
    console.log(`[${title}] 合计约 ${(ledger.spent / 1e6).toFixed(4)} 美元（上限 ${capUsd}，最多占过 ${(held / 1e6).toFixed(4)}），问了大脑 ${trial.usage.length} 次`)
    walk.report.lines = records
    await afterAll(records)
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
      console.log(`[${title}] 产物：${walk.outputDir}`)
    }
  }
}
