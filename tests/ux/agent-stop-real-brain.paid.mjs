#!/usr/bin/env node
// 真模型考题：两镜已经交给供应商、第三镜供应商正忙还没收，他说「停掉」，再问「出到哪了」。
// 问的是：助手说的那几句，和真发生的对不对得上。
//
// 大脑是真模型（花钱的只有它的文字费，经剪辑评测那套转发层和账本，一句、整场超上限就整场停）。
// 供应商是本机假的：出片的请求在本机就被接走，一条都到不了真供应商，也不带真钥匙——「供应商正忙」这个局面真供应商那里排不出来。
// 走的路和免费走查 agent-stop-his-own-storyboard 一样（他自己写的三镜、报价卡、确认停止），台词和供应商那一头同一份（_stopMidway.mjs）。
//
// 真发生的由程序核：供应商收了几镜、停掉以后第 3 镜有没有再发、片子落没落回自己的卡。
// 话只核看字就能断定的（说成三镜都停了、漏说哪一头）；原话和「真发生的」并排打印，讲没讲清楚由人读。
//
// 免费演练：NOMI_PAID_REHEARSAL=no-key node tests/ux/agent-stop-real-brain.paid.mjs
// 花钱：NOMI_SPEND_OK=1 node tests/ux/agent-stop-real-brain.paid.mjs --rates <当天价目.json> [--model apimart/gemini-4-neon] [--only zh]
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { budget } from '../../evals/agent-editing/budget.mjs'
import { chatRelay } from '../../evals/agent-editing/chat.mjs'
import { DEFAULT_TIMEOUT_MS, clickOrFail, expect } from './_assert.mjs'
import { writeHisOwnStoryboard } from './_hisOwnStoryboard.mjs'
import { repoRoot } from './_launchApp.mjs'
import { ENV_KEY_VAR, assertNoSecretOnDisk } from './_paidEnvKey.mjs'
import { startRehearsalStandIn } from './_paidNetwork.mjs'
import { openPaidWalk } from './_paidRun.mjs'
import { backToLibrary, setAppLanguage } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { STOP_TALKS, factsOf, readProgress, readStop, thirdShotBusy, wordsAgainstFacts } from './_stopMidway.mjs'
import { laneMessageText, laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'
import { evaluationModels } from './agent-param-eval-catalog.mjs'
import { FIXTURE_APIMART_API_KEY, answerRehearsalChat, createAgentRuntimeFixture } from './agent-runtime-fixture.mjs'
import {
  APPROVAL_CARD, CANVAS_PANEL, COMPOSER, COMPOSER_MODEL, INTERVENTION_CONFIRM, MODEL_POPOVER,
  createRuntimeWalk, expandResidentPanel, sendCanvas,
} from './agent-runtime-walk-support.mjs'
import { lastUserText } from './full-walk/brain.mjs'
import { refuseCommandCard } from './_commandCard.mjs'

const { values } = parseArgs({ options: {
  model: { type: 'string', default: 'apimart/gemini-4-neon' }, only: { type: 'string' }, rates: { type: 'string' },
  // 一句一笔账：每次发出去前先按最贵的预留（约 0.2 美元），三句合成一笔，最后一句会被自己的预留拦下。
  'single-cap-usd': { type: 'string', default: '0.38' }, 'stage-cap-usd': { type: 'string', default: '1' },
} })
const REHEARSAL = Boolean(process.env.NOMI_PAID_REHEARSAL)
const [, vendorKey, modelKey] = /^([^/]+)\/(.+)$/.exec(values.model) ?? []
if (!modelKey) throw new Error('--model 要写成 <供应商>/<模型编号>（一分钱没花）')
const TALKS = STOP_TALKS.filter(words => !values.only || words.tag === values.only)
if (!TALKS.length) throw new Error('--only 只认 zh / en（一分钱没花）')
if (!REHEARSAL && !values.rates) throw new Error('缺 --rates：没有当天价目不起应用（一分钱没花）')
const rates = REHEARSAL ? { date: new Date().toISOString().slice(0, 10), [values.model]: { input: 0.1, output: 0.1 } }
  : JSON.parse(fs.readFileSync(path.resolve(values.rates), 'utf8'))
process.argv.splice(2) // 上面解析完了；走查夹具只认它自己的参数。
const ledger = budget('full', values['single-cap-usd'], values['stage-cap-usd'])
/** 当前这一句的账；转发层只认这一个对象，每说一句从零记。 */
const trial = {}
const newTrial = () => Object.assign(trial, { spent: 0, edits: [], usage: [], finishReasons: [] })

/** 演练里顶替大脑的：照剧本调工具，再照工具给的事实说话——和免费走查里那个假大脑说的同一套话。 */
const script = { words: null, shotIds: [], task: null }
function rehearsalReply(body) {
  const { words, shotIds } = script
  const said = lastUserText(body)
  const results = body.messages.slice(body.messages.findLastIndex(message => message.role === 'user') + 1).filter(message => message.role === 'tool')
  const result = results.length ? String(results.at(-1).content) : null
  const call = (name, args) => ({ type: 'tool', id: `stop-rehearsal-${words.tag}-${name}`, name, args })
  if (said.includes(words.make)) {
    if (result === null) return call('generate', { shotIds })
    script.task = factsOf(result).taskRef
    return { type: 'text', text: words.made }
  }
  if (said.includes(words.stop)) return result === null ? call('cancel_job', script.task) : { type: 'text', text: words.stopped(readStop(result)) }
  if (said.includes(words.where)) return result === null ? call('check_job', script.task) : { type: 'text', text: words.progress(readProgress(result, words.shots.length)) }
  throw new Error(`演练没有备这一句的回话：${said.slice(0, 80)}`)
}

/** App 发给供应商的都先到这里：出片那几条路交给本机假供应商（换成假钥匙），剩下的交给转发层——不认识的由它拒绝并停掉整场。 */
const MEDIA = /^\/v1\/(?:videos|images|audios|uploads|tasks|logs)\//
async function splitVendor({ media, relay }) {
  const server = http.createServer((request, response) => {
    const toMedia = MEDIA.test(request.url)
    const target = new URL(toMedia ? media.baseURL : relay.origin)
    const headers = { ...request.headers, host: target.host, ...(toMedia ? { authorization: `Bearer ${FIXTURE_APIMART_API_KEY}` } : {}) }
    const onward = http.request({ host: target.hostname, port: target.port, path: request.url, method: request.method, headers }, (reply) => {
      response.writeHead(reply.statusCode, reply.headers)
      reply.pipe(response)
    })
    onward.on('error', () => { if (response.headersSent) response.destroy(); else response.writeHead(502).end() })
    request.pipe(onward)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }),
  }
}

const isoDir = makeTempDir('agent-stop-real-brain-')
const mediaDir = makeTempDir('agent-stop-real-brain-media-')
const results = []
let paid, relay, media, split, failure

async function pickModel(win) {
  await expandResidentPanel(win)
  await clickOrFail(win.locator(`${CANVAS_PANEL} ${COMPOSER_MODEL}`), '助手的模型选择')
  const value = `${encodeURIComponent(vendorKey)}/${encodeURIComponent(modelKey)}`
  await clickOrFail(win.locator(`${CANVAS_PANEL} ${MODEL_POPOVER} [role="option"][data-v4-model-option="${value}"]`), `模型 ${values.model}`)
}

/** 说一句，把途中弹出来的卡都点「确认」，等这一轮说完；回来的是这一句之后助手写的全部文字和它调过的工具。 */
async function say(win, projectRoot, text) {
  const confirms = [win.locator('[data-spend-confirm-dialog] [data-spend-confirm-action="confirm"]').first(), win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD} ${INTERVENTION_CONFIRM}`).first()]
  const written = () => readLaneTranscripts(projectRoot).flatMap(laneMessages).filter(message => message.role === 'assistant')
  const before = written().length
  newTrial()
  await sendCanvas(win, text)
  await expect.poll(async () => {
    relay.check()
    await refuseCommandCard(win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}`).first())
    for (const confirm of confirms) if (await confirm.isVisible()) await clickOrFail(confirm, '卡上的「确认」')
    const last = written().slice(before).at(-1)
    const calling = Array.isArray(last?.content) && last.content.some(part => part.type === 'toolCall')
    return Boolean(last) && !calling && await win.locator(`${CANVAS_PANEL} ${COMPOSER}`).getAttribute('data-mode') !== 'running'
  }, { timeout: stationTimeout({ turns: 1 }), message: `说了「${text}」以后，助手这一轮说完` }).toBe(true)
  const turn = written().slice(before)
  return {
    spentUsd: trial.spent / 1e6,
    said: turn.map(message => laneMessageText(message).trim()).filter(Boolean).join('\n'),
    tools: turn.flatMap(message => Array.isArray(message.content) ? message.content.filter(part => part.type === 'toolCall').map(part => part.name) : []),
  }
}

async function examine(win, words) {
  const { tag, shots } = words
  const { projectId, projectRoot } = await paid.walk.newProject()
  const { cardOf } = await writeHisOwnStoryboard(win, projectId, shots)
  const cards = await Promise.all(shots.map((_, index) => cardOf(index)))
  Object.assign(script, { words, shotIds: cards.map(card => card.id), task: null })
  const { free, receivedFor, accepted } = thirdShotBusy(media, shots)
  await pickModel(win)
  // 最后一镜这时是选中的，三句话都会自动带上「镜头 3」。真人这时说「停掉」也是带着它，所以不摘；只停第 3 镜也算对，但得说清前两镜还在出。
  relay.start()
  const made = await say(win, projectRoot, words.make)
  // 助手没去生成（反问、改了别的）：这一题要考的局面没搭起来，不算它答错，把它说的话交出来。
  await expect.poll(accepted, { timeout: stationTimeout({ operations: 6 }), message: `${tag}：供应商收下第 1、2 镜。助手说的是：${made.said}` }).toEqual([1, 1, 0])
  await expect.poll(() => receivedFor(2).length, { timeout: stationTimeout({ operations: 6 }), message: `${tag}：第 3 镜供应商说忙，在自己重试` }).toBeGreaterThan(1)
  await paid.walk.snap(`${tag}-1-two-running-one-waiting`)

  const stop = await say(win, projectRoot, words.stop)
  const triesWhenStopped = receivedFor(2).length
  await paid.walk.snap(`${tag}-2-stopped`)
  free()
  const where = await say(win, projectRoot, words.where)
  await paid.walk.snap(`${tag}-3-asked-again`)
  relay.stop()

  for (const index of [0, 1]) media.releaseVideo(receivedFor(index)[0].taskId)
  await expect.poll(async () => Promise.all([0, 1].map(async index => Boolean((await cardOf(index)).result))),
    { timeout: stationTimeout({ operations: 12 }), message: `${tag}：两镜的片子落回原来那两张卡` }).toEqual([true, true])
  const third = await cardOf(2)
  const facts = { accepted: accepted(), thirdSentAfterStop: receivedFor(2).length - triesWhenStopped, thirdCard: third.result ? '有片子' : third.status ?? 'idle' }
  const wrong = []
  if (facts.thirdSentAfterStop) wrong.push(`说停以后，第 3 镜又发出去 ${facts.thirdSentAfterStop} 次`)
  if (String(facts.accepted) !== '1,1,0') wrong.push(`供应商收下的是 ${facts.accepted.join('、')}，不是只有前两镜`)
  if (facts.thirdCard !== 'idle') wrong.push(`第 3 镜的卡不是空着能再点的：${facts.thirdCard}`)
  wrong.push(...wordsAgainstFacts(stop.said))
  const spentUsd = made.spentUsd + stop.spentUsd + where.spentUsd
  results.push({ tag, made, stop, where, facts, wrong, spentUsd })
  console.log(`
[${tag}] 他说：${words.stop}
  助手（调了 ${stop.tools.join('、') || '无'}）：${stop.said.replace(/\n/g, '\n    ')}
[${tag}] 他再问：${words.where}
  助手（调了 ${where.tools.join('、') || '无'}）：${where.said.replace(/\n/g, '\n    ')}
[${tag}] 真发生的：第 1、2 镜供应商收下了，照常出片、照常扣费；第 3 镜供应商${facts.accepted[2] ? '也收下了' : '没收'}，说停以后又发了 ${facts.thirdSentAfterStop} 次，卡是${facts.thirdCard === 'idle' ? '空的，能再点生成' : facts.thirdCard}
[${tag}] 对不上的：${wrong.join('；') || '没挑出来，请照上面读一遍原话'}
[${tag}] 文字费 $${spentUsd.toFixed(4)}${REHEARSAL ? '（演练：价是编的，没花钱）' : ''}`)
}

try {
  let launchEnv
  paid = await openPaidWalk('agent-stop-real-brain.paid.mjs', 'agent-stop-real-brain', evaluationModels({ vendorKey, modelKey }), {
    // 这份脚本一直用本机保存的账号，壳里有 Key 也不改道。
    env: { ...process.env, [ENV_KEY_VAR]: '' },
    createWalk: (name, options) => {
      fs.mkdirSync(path.join(isoDir, 'user-data'), { recursive: true })
      launchEnv = options.env
      return createRuntimeWalk(name, { env: launchEnv, profileDir: isoDir })
    },
    startStandIn: options => startRehearsalStandIn({ ...options, answerChat: answerRehearsalChat('stop-rehearsal', modelKey, rehearsalReply) }),
    recordAllowedBodies: true, judgesBodyInRehearsal: true, standInWithRealKey: true,
    // 出片的任务号都是本机假供应商发的，不是花出去的钱：收据不收它们。文字费在账本里。
    receiptRoot: () => null,
  })
  media = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir: mediaDir, generationProvider: 'apimart', seedApimartKey: false,
    userDataDir: mediaDir, appName: 'nomi' })
  const upstream = paid.vendorUpstream()
  relay = await chatRelay({ upstream, model: { provider: vendorKey, modelKey }, rates, ledger, trial, persist: () => { paid.walk.report.ledger = ledger } })
  split = await splitVendor({ media, relay })
  // 这里是 App 唯一的出口：真供应商的地址不在放行名单上，绕过它的请求当场被挡。
  Object.assign(launchEnv, upstream.launchEnvVia(split.origin), { NOMI_WALK_ALLOW_ORIGINS: '' })
  launchEnv.NOMI_LAB_TRUSTED_PRIVATE_ORIGINS += `,${media.baseURL}`
  newTrial()
  const { win } = await paid.walk.start({ first: true })
  await paid.lockToAuthorizedModels(win)
  for (const [index, words] of TALKS.entries()) {
    if (words.locale !== 'zh-CN') await setAppLanguage(win, words.locale)
    if (index) await backToLibrary(win, { timeout: DEFAULT_TIMEOUT_MS })
    await examine(win, words)
  }
  paid.walk.report.stopMidway = results
  const wrong = results.flatMap(row => row.wrong.map(problem => `${row.tag}：${problem}`))
  if (wrong.length) throw new Error(`停掉以后说的和真发生的对不上：${wrong.join('；')}`)
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  try {
    if (paid) await paid.finish(failure)
  } finally {
    await split?.close()
    await media?.close()
    if (relay) {
      await relay.close()
      assertNoSecretOnDisk(paid.walk.outputDir, [...relay.keys])
    }
    cleanupTestTemp(isoDir)
    cleanupTestTemp(mediaDir)
  }
  if (failure) console.error(failure)
}
