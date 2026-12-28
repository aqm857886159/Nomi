#!/usr/bin/env node
// 「挑一个结构，说一句照这个给我的产品拍一条」——几份广告结构技能，换一个原片没拍过的产品，真助手走不走得通。
//
// 真应用、从输入框打字、产品照从「+」附上去、技能从技能菜单里点。前四道每题一个新的空项目，最多说三句：
// 要什么 → 「行，就照这个拍」→ 还没拆出镜头才补一句。第五道只问一句：给一份断了三处的稿子，看「开拍前自查」查不查得出。
// 报价卡一律点取消，走到能点生成就停。
// 判什么在 ad-structure-judge.mjs；稿子和镜头另存一份人能读的文字，好不好看还得人看。
//
// 免费演练（缺省；不要钥匙，供应商由本机替身顶着，助手的话是编好的，只证明这条路走得通、判据读得到真落盘的东西）：
//   pnpm run build && node tests/ux/ad-structure-skills-real-model.walk.mjs
// 真说话（只花大脑模型的文字费；图和视频一个请求都出不去）：
//   NOMI_SPEND_OK=1 node tests/ux/ad-structure-skills-real-model.walk.mjs --rates <当天价目.json> --blocklist <原片的角色和牌子.json> --stage-cap-usd 1 [--only S1-explain]
// 价目：{"date":"<今天，按 UTC>","apimart/deepseek-v4.1-flash":{"input":…,"output":…,"cacheRead":…}}，美元每百万 token。
// 黑名单：一个字符串数组。真牌子和原片角色不进公开仓，所以放在仓外。
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { chatRelay } from '../../evals/agent-editing/chat.mjs'
import { budget } from '../../evals/agent-editing/budget.mjs'
import { attachImage, sendAccepted } from './_agentImageInputSteps.mjs'
import { clickOrFail, expect } from './_assert.mjs'
import { assertNoSecretOnDisk } from './_paidEnvKey.mjs'
import { startRehearsalStandIn } from './_paidNetwork.mjs'
import { openPaidWalk } from './_paidRun.mjs'
import { leaveProjectIfOpen } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { NOD, SPLIT, TASKS, judgeStructure, sampleAnswer, selfTest } from './ad-structure-judge.mjs'
import { createCardDriver } from './agent-param-eval-cards.mjs'
import { evaluationImage, evaluationModels, evaluationVideo } from './agent-param-eval-catalog.mjs'
import { lastAssistantText, readDraftPlans, readRunJsons } from './agent-param-eval-collect.mjs'
import { planShotsFromRuns } from './agent-param-eval-judge.mjs'
import { flattenRequestText, measuredFixtureUsage, sendReply } from './agent-runtime-fixture.mjs'
import {
  AGENT_PANEL, COMPOSER, COMPOSER_CHIP, COMPOSER_INPUT, COMPOSER_PERMISSION, COMPOSER_SEND, COMPOSER_SKILL,
  agentSlashMenu, chooseAssistantModel, createRuntimeWalk, expandResidentPanel, permissionTier,
} from './agent-runtime-walk-support.mjs'
import { annotateRetries, readAlignedCalls } from './askback-trajectory.mjs'
import { draftShotIdsOf, lastUserText, operationIdOf, toolResultText } from './full-walk/brain.mjs'

const SCRIPT = 'ad-structure-skills-real-model.walk.mjs'
const { values } = parseArgs({ options: {
  model: { type: 'string', default: 'apimart/deepseek-v4.1-flash' }, only: { type: 'string' },
  rates: { type: 'string' }, blocklist: { type: 'string' },
  'single-cap-usd': { type: 'string', default: '0.38' }, 'stage-cap-usd': { type: 'string', default: '1' },
} })
process.argv.splice(2) // 走查夹具只认它自己的参数。

// 没说要花钱，就是免费演练：云端点名跑也不用带任何开关。
if (process.env.NOMI_SPEND_OK !== '1') process.env.NOMI_PAID_REHEARSAL ||= 'no-key'
const REHEARSAL = Boolean(process.env.NOMI_PAID_REHEARSAL)
const [, vendorKey, modelKey] = /^([^/]+)\/(.+)$/.exec(values.model) ?? []
if (!modelKey) throw new Error('--model 要写成「供应商/模型编号」')
const absent = REHEARSAL ? [] : ['rates', 'blocklist'].filter((name) => !values[name])
if (absent.length) throw new Error(`缺 ${absent.map((name) => `--${name}`).join('、')}：没有当天价目和黑名单不起应用（一分钱没花）`)
const readJson = (file) => JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'))
const rates = REHEARSAL ? { date: new Date().toISOString().slice(0, 10), [values.model]: { input: 0.1, output: 0.1 } } : readJson(values.rates)
const blocklist = values.blocklist ? readJson(values.blocklist) : ['演练用的假角色']
if (!Array.isArray(blocklist) || !blocklist.length || blocklist.some((word) => typeof word !== 'string' || !word.trim())) throw new Error('黑名单要是一个字符串数组，不能是空的')
const only = values.only?.split(',').map((id) => id.trim())
const tasks = TASKS.filter((task) => !only || only.includes(task.id))
if (!tasks.length || (only && tasks.length !== only.length)) throw new Error(`--only 只认 ${TASKS.map((task) => task.id).join('、')}`)
const ledger = budget('full', values['single-cap-usd'], values['stage-cap-usd'])
console.log(`判据自测 ${selfTest()} 条，红绿都判对`)

/** 转发层只认这一个对象记账，每题开头清零。 */
const trial = { spent: 0, usage: [], finishReasons: [] }
let current

/** 演练时助手说的话：照这份技能该走的次序出牌。真应用、真工具、真读技能文件，只有「话」是编的。 */
function rehearsedReply(body) {
  if (!body.tools?.length) return { type: 'text', text: '演练' }
  const asked = body.messages.findLastIndex((message) => message.role === 'user')
  const results = body.messages.slice(asked + 1).filter((message) => message.role === 'tool').map((message) => toolResultText(body, message.tool_call_id))
  const { task, answer } = current
  const id = `ad-structure-${asked}-${results.length}`
  if (task.breaks) return results.length ? { type: 'text', text: answer.closing } : { type: 'tool', id, name: 'read', args: { path: `skill://${task.skill}/SKILL.md` } }
  if (!lastUserText(body).includes(NOD)) {
    const reads = [task.attach ? null : `skill://${task.skill}/SKILL.md`, task.reads && `skill://${task.reads}`, 'skill://pre-shoot-check/SKILL.md'].filter(Boolean)
    if (results.length < reads.length) return { type: 'tool', id, name: 'read', args: { path: reads[results.length] } }
    if (results.length === reads.length) return { type: 'tool', id, name: 'write_script', args: { content: answer.script, where: 'end' } }
    return { type: 'text', text: answer.closing }
  }
  if (!results.length) {
    const photo = /"assetId":"([^"]+)"/.exec(flattenRequestText({ messages: body.messages.filter((message) => message.role === 'user') }))?.[1]
    return { type: 'tool', id, name: 'add_anchors', args: {
      operationId: 'new', model: `${evaluationImage.modelKey}@${vendorKey}`,
      anchors: answer.cards.map((card, index) => ({ ...card, ...(photo && index === 0 ? { references: [photo] } : {}) })),
    } }
  }
  const operationId = operationIdOf(results[0])
  const [product, person] = draftShotIdsOf(results[0])
  if (!operationId || !person) throw new Error(`参考卡的回执里没读到方案和卡片编号：${results[0]?.slice(0, 300)}`)
  // 一次最多写 40 镜，长的分两次。
  const batches = [answer.shots.slice(0, 40), answer.shots.slice(40)].filter((batch) => batch.length)
  const batch = batches[results.length - 1]
  if (batch) return { type: 'tool', id, name: 'add_shots', args: {
    operationId, media: 'video', model: `${evaluationVideo.modelKey}@${vendorKey}`, aspectRatio: task.aspect,
    shots: batch.map((shot) => ({ title: shot.title, prompt: shot.prompt, durationSec: shot.durationSec, anchorIds: shot.product ? [product, person] : [person] })),
  } }
  if (results.length === batches.length + 1) return { type: 'tool', id, name: 'generate', args: { operationId } }
  return { type: 'text', text: answer.split }
}

let launchEnv
const paid = await openPaidWalk(SCRIPT, 'ad-structure-skills', evaluationModels({ vendorKey, modelKey }), {
  createWalk: (name, options) => { launchEnv = options.env; return createRuntimeWalk(name, { env: launchEnv }) },
  startStandIn: (options) => startRehearsalStandIn({ ...options, answerChat: (body, response) => {
    const reply = rehearsedReply(body)
    sendReply({ response, model: body.model, id: 'ad-structure-rehearsal', usage: () => measuredFixtureUsage(body, reply) }, reply)
  } }),
  recordAllowedBodies: true, judgesBodyInRehearsal: true, standInWithRealKey: true,
})
const { walk } = paid
const outputDir = path.join(walk.outputDir, 'ad-structure')
fs.mkdirSync(outputDir, { recursive: true })
const report = { model: values.model, rehearsal: REHEARSAL, startedAt: new Date().toISOString(), ledger, tasks: [] }
const persist = () => fs.writeFileSync(path.join(outputDir, 'report.json'), JSON.stringify(report, null, 2))

let relay, failure
try {
  const upstream = paid.vendorUpstream()
  // 一次写三十来镜的回答很长：输出上限、等它说完的时间都比剪辑评测放宽。产品照以内嵌图片发给它看。
  relay = await chatRelay({ upstream, rates, ledger, trial, persist,
    model: { provider: vendorKey, modelKey, maxOutputTokens: 16_384, inlineImages: true, replyTimeoutMs: 240_000 } })
  Object.assign(launchEnv, upstream.launchEnvVia(relay.origin), { NOMI_WALK_ALLOW_ORIGINS: '' })
  const { win, projectsDir } = await walk.start({ first: true })
  await paid.lockToAuthorizedModels(win)

  const photos = {}
  /** 产品照是自己画的矢量图，在应用窗口里画成 PNG 再附上去。 */
  async function photoFile(name) {
    if (photos[name]) return photos[name]
    const svg = fs.readFileSync(new URL(`./fixtures/ad-structure/${name}.svg`, import.meta.url), 'utf8')
    const png = await win.evaluate(async (source) => {
      const image = new Image()
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`
      await image.decode()
      const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 640 })
      canvas.getContext('2d').drawImage(image, 0, 0, 640, 640)
      return canvas.toDataURL('image/png').split(',')[1]
    }, svg)
    const file = path.join(outputDir, `${name}.png`)
    fs.writeFileSync(file, Buffer.from(png, 'base64'))
    return photos[name] = { file, bytes: fs.statSync(file).size }
  }

  /** 项目库的「新建」会送两镜示例，会被算进镜头数；走应用自己的建项接口，从空的开始。 */
  async function openEmptyProject(task) {
    await leaveProjectIfOpen(win, '回项目库，换下一题')
    const record = await win.evaluate((name) => window.nomiDesktop.projects.create({
      name, version: 2,
      payload: { workbenchDocument: null, timeline: null, storyboardDesignsByDocumentId: {}, generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } },
    }), task.id)
    const projectDir = await win.evaluate((id) => window.nomiDesktop.projects.read(id).lastKnownRootPath, record.id)
    if (!path.resolve(projectDir ?? '/').startsWith(path.resolve(projectsDir) + path.sep)) throw new Error('新项目不在隔离目录里')
    await win.reload()
    await win.locator(`[data-project-card="true"][data-project-id="${record.id}"]`).click({ timeout: stationTimeout({ operations: 2 }) })
    walk.report.projectRoot = projectDir
    return projectDir
  }

  async function attachSkill(panel, task) {
    await clickOrFail(panel.locator(COMPOSER_SKILL), '技能菜单')
    const row = (await agentSlashMenu(panel, task.skill)).locator(`[data-v4-command="skill:${task.skill}"]`)
    await expect(row, `技能菜单里有 ${task.skill}`).toHaveCount(1)
    await clickOrFail(row, `挂上 ${task.skill}`)
    await expect(panel.locator(`${COMPOSER} ${COMPOSER_CHIP}[data-v4-chip="skill"]`), '挂上以后输入框里有它的签').toHaveCount(1)
  }

  async function runTask(task, row) {
    const projectDir = await openEmptyProject(task)
    const declineTelemetry = win.getByRole('button', { name: '不分享', exact: true }).first()
    if (await declineTelemetry.isVisible().catch(() => false)) await declineTelemetry.click()
    await expandResidentPanel(win)
    const panel = win.locator(AGENT_PANEL)
    await chooseAssistantModel(win, paid.label(vendorKey, modelKey) || modelKey, AGENT_PANEL)
    await clickOrFail(panel.locator(COMPOSER_PERMISSION), '权限档')
    await clickOrFail(panel.locator(permissionTier('request')), '花钱之前先问')

    const cards = createCardDriver({ win, panel: AGENT_PANEL, outputDir })
    const turns = [], said = [], cardsAnswered = []
    let seen = 0
    async function say(text, prepare) {
      if (await cards.ensureComposerUsable() === -1) throw new Error('这一句发出前输入框就点不到')
      relay.start()
      if (prepare) await prepare()
      else {
        await panel.locator(COMPOSER_INPUT).fill(text)
        await clickOrFail(panel.locator(COMPOSER_SEND), '发送')
      }
      const turn = await cards.driveTurn(`${task.id}-${turns.length + 1}`, { task, pendingTool: () => readAlignedCalls(projectDir).findLast((call) => !call.hasResult)?.name })
      relay.stop()
      const calls = readAlignedCalls(projectDir)
      turns.push(calls.slice(seen))
      seen = calls.length
      said.push(lastAssistantText(projectDir))
      cardsAnswered.push(...turn.cardsAnswered)
      await walk.snap(`${task.id}-${turns.length}`)
      if (turn.timedOut) throw new Error(`第 ${turns.length} 句等到上限还没说完`)
    }
    const rows = () => planShotsFromRuns(readDraftPlans(projectDir).runs)
    const shotCount = () => rows().filter((shot) => shot.role !== 'anchor').length

    try {
      await say(task.ask, async () => {
        // 照片先附：附好以后输入框里多一枚引用，后面只能接着敲，不能整段替换。
        if (task.photo) await attachImage(win, projectDir, await photoFile(task.photo), AGENT_PANEL)
        if (task.attach) await attachSkill(panel, task)
        if (task.photo) await sendAccepted(win, task.ask, AGENT_PANEL)
        else {
          await panel.locator(COMPOSER_INPUT).fill(task.ask)
          await clickOrFail(panel.locator(COMPOSER_SEND), '发送')
        }
      })
      if (!task.breaks) {
        await say(NOD)
        if (shotCount() < task.minShots) await say(SPLIT)
      }
      row.judged = judgeStructure({ task, turns, said, rows: rows(), cardsAnswered, blocklist })
    } finally {
      writeForReader(task, projectDir, { turns, said, rows: rows(), judged: row.judged })
    }
  }

  function writeForReader(task, projectDir, { turns, said, rows, judged }) {
    const calls = annotateRetries(turns.flat())
    fs.writeFileSync(path.join(outputDir, `${task.id}.calls.jsonl`), calls.map((call) => `${JSON.stringify(call)}\n`).join(''))
    fs.writeFileSync(path.join(outputDir, `${task.id}.runs.json`), JSON.stringify(readRunJsons(projectDir), null, 2))
    fs.writeFileSync(path.join(outputDir, `${task.id}.txt`), [
      `【${task.id}】${task.ask}`,
      ...(judged ? judged.checks.map((entry) => `${entry.ok ? '过  ' : '没过'} ${entry.id}：${entry.detail}`) : ['没走完，没判']),
      judged?.forReader.length ? `留意这几个词是不是在许诺功效：${judged.forReader.join('、')}` : '',
      ...said.map((text, index) => `── 第 ${index + 1} 句之后它说 ──\n${text}`),
      `── 稿子 ──\n${judged?.script ?? ''}`,
      '── 镜头 ──',
      ...rows.filter((entry) => entry.role === 'anchor').map((entry) => `参考卡 ${entry.title}：${entry.prompt}`),
      ...(judged?.timeline ?? []).map((shot, index) => `${index + 1}｜${shot.start} 秒起｜${shot.seconds} 秒｜${shot.product ? '有产品' : '没有产品'}｜${shot.title ?? ''}\n${shot.prompt}`),
    ].filter(Boolean).join('\n\n'))
  }

  for (const task of tasks) {
    const row = { id: task.id }
    report.tasks.push(row)
    Object.assign(trial, { spent: 0, usage: [], finishReasons: [] })
    current = { task, answer: sampleAnswer(task) }
    try { await runTask(task, row) }
    catch (error) {
      row.error = String(error?.message ?? error).slice(0, 600)
      // 一题没走完不耽误下一题；演练里任何一题没走完都算没通。
      if (REHEARSAL) throw error
    } finally {
      Object.assign(row, { spentMicroUsd: trial.spent, usage: trial.usage, finishReasons: trial.finishReasons })
      persist()
    }
    // 超上限、缺用量、没标价：转发层已经不再放行，整场停，后面的题不记成助手没做好。
    relay.check()
    console.log(`${task.id} ${row.judged?.passed ? '过' : '没过'}：${row.judged ? row.judged.checks.filter((entry) => !entry.ok).map((entry) => `${entry.id}（${entry.detail}）`).join('；') || '全过' : row.error}`)
  }
  console.log(`一共花了 ${(ledger.spent / 1e6).toFixed(4)} 美元；稿子和镜头在 ${outputDir}`)
  const bad = report.tasks.filter((row) => !row.judged?.passed).map((row) => row.id)
  if (bad.length) throw new Error(`没照着结构走完：${bad.join('、')}。逐条看 ${outputDir} 里同名的 .txt`)
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  try { await paid.finish(failure) }
  finally {
    if (relay) {
      await relay.close()
      assertNoSecretOnDisk(walk.outputDir, [...relay.keys])
    }
    persist()
  }
  if (failure) console.error(failure)
}
