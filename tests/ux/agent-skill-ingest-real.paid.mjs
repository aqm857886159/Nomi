#!/usr/bin/env node
// 真模型检查 · 「挂上第三方 skill『Seedance 2 提示词写法』后，真模型是否真的照它写」
//
//   免费演练：NOMI_PAID_REHEARSAL=no-key node tests/ux/agent-skill-ingest-real.paid.mjs
//   真付费  ：NOMI_SPEND_OK=1 node tests/ux/agent-skill-ingest-real.paid.mjs   （只由协调会话跑；只花文字模型的钱，不生成媒体）
//
// 流程：新建空白项目 → 开 Agent 面板 → 在技能菜单里选「Seedance 2 提示词写法」（出现 chip）→ 用中文发一句要 10 秒竖版广告提示词的话。
// 参考图不真上传：句子里的 @图片1 / @图片2 只是引用写法的考题。
//
// 四条判据（judge 在 agent-skill-ingest-judge.mjs，开跑前先自测红绿）：
//   ① 出网请求带着这个 skill 的正文        —— 出网账本（演练时是本机替身记的请求体）
//   ② 模型顺着指路行读了 references/SKILL.zh-CN.md —— lane 转录里的工具调用（只有真模型才有，演练证不了）
//   ③ 回复里的提示词用 @图片1 / @图片2 并分了时间段
//   ④ 回复没把 720p / 15 秒说成 Nomi 的上限（那是即梦 App 的限制）
// 演练只证到「点了发送」+ ① + 判据自测；②③④ 要等真付费那一次。
import fs from 'node:fs'
import path from 'node:path'

import { clickOrFail, expect } from './_assert.mjs'
import { BRAIN } from './_agentVideoPaid.mjs'
import { openPaidWalk } from './_paidRun.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'
import {
  APPROVAL_CARD, CANVAS_PANEL, COMPOSER, COMPOSER_PERMISSION, ERROR_BAR, SKILL_POPOVER, SKILL_SEARCH, COMPOSER_SKILL,
  chooseAssistantModel, closeSpendCard, openCanvas, permissionTier, sendCanvas,
} from './agent-runtime-walk-support.mjs'
import {
  judgeNoJimengLimitAsNomi, judgePromptShape, judgeReadChineseReference, judgeRequestCarriesSkill, selfTestJudges,
} from './agent-skill-ingest-judge.mjs'

const SKILL_KEY = 'seedance-2-prompt-guide'
const SKILL_TITLE = 'Seedance 2 提示词写法'
const SKILL_CHIP = '[data-v4-chip="skill"]'
const ASK = '用 Seedance 2.5 给一款手冲咖啡做 10 秒竖版广告，@图片1 是咖啡壶，@图片2 是吧台，写一条能直接用的提示词。'

console.log(`[skill-ingest] 判据自测 ${selfTestJudges().length} 条（红绿都判对）`)

const paid = await openPaidWalk('agent-skill-ingest-real.paid.mjs', 'agent-skill-ingest-real', [BRAIN], {
  recordAllowedBodies: true,
  judgesBodyInRehearsal: true,
})
const { walk } = paid

/** 落盘转录里这一场的工具调用与助手回复（只读文件，不信面板文字）。 */
function readTurn(projectRoot) {
  const toolCalls = []
  let said = ''
  for (const session of readLaneTranscripts(projectRoot)) {
    for (const message of laneMessages(session)) {
      if (message.role !== 'assistant' || !Array.isArray(message.content)) continue
      for (const part of message.content) {
        if (part?.type === 'toolCall') toolCalls.push({ name: part.name, arguments: part.arguments })
        else if (part?.type === 'text' && typeof part.text === 'string') said += `${part.text}\n`
      }
    }
  }
  // 回复里的提示词也可能放在起草工具的参数里（draft_*）：判 ③④ 时一并看，读文件的调用不算回复。
  const drafted = toolCalls.filter((call) => /draft/i.test(String(call.name))).map((call) => JSON.stringify(call.arguments ?? {})).join('\n')
  return { toolCalls, said, replyText: `${said}\n${drafted}` }
}

const brainPosts = () => paid.readAllowedRequests().filter((entry) => String(entry.method ?? 'POST').toUpperCase() === 'POST')

let failure
try {
  const { win } = await walk.start({ first: true })
  await paid.lockToAuthorizedModels(win)
  const { projectRoot } = await walk.newProject()
  await openCanvas(win)
  await chooseAssistantModel(win, paid.label(BRAIN.vendorKey, BRAIN.modelKey) || BRAIN.modelKey, CANVAS_PANEL)

  const panel = win.locator(CANVAS_PANEL)
  // 绝不自动花钱：请求确认档，付费卡一律只关不批。
  await clickOrFail(panel.locator(COMPOSER_PERMISSION), '打开权限档弹层')
  await clickOrFail(panel.locator(permissionTier('request')), '设为请求确认档')

  // 用户的真实操作：技能菜单 → 搜名字 → 点这一行 → composer 上出现 chip。
  await clickOrFail(panel.locator(COMPOSER_SKILL), '技能 / 命令菜单')
  const menu = panel.locator(SKILL_POPOVER)
  await expect(menu).toBeVisible()
  await menu.locator(SKILL_SEARCH).fill(SKILL_TITLE)
  const row = menu.locator(`[data-v4-command="skill:${SKILL_KEY}"]`).first()
  await expect(row, `技能菜单里没有「${SKILL_TITLE}」`).toHaveCount(1)
  if (!await row.isVisible()) await clickOrFail(menu.locator('details:has([data-v4-command]) > summary').first(), '展开技能分组')
  await clickOrFail(row, `挂上技能「${SKILL_TITLE}」`)
  const chip = panel.locator(`${COMPOSER} ${SKILL_CHIP}`).first()
  await expect(chip, '挂上后 composer 上出现技能 chip').toBeVisible()
  await walk.snap('chip-attached')

  await sendCanvas(win, ASK)

  const verdicts = {}
  if (paid.rehearsal) {
    // 演练：替身答不了对话，走到「请求发出」就是终点。读回替身记下的请求体判 ①；②③④ 靠自测的红绿样本，真回复要等真付费。
    await expect.poll(() => brainPosts().length, { timeout: stationTimeout({ turns: 1 }), message: '等替身记到大脑请求' }).toBeGreaterThan(0)
    verdicts.carriesSkill = judgeRequestCarriesSkill(brainPosts())
    verdicts.readReference = { ok: null, reason: '演练证不了：替身不答对话，模型没有机会读文件（留给真付费）' }
    verdicts.promptShape = { ok: null, reason: '演练证不了：没有真回复（判据已自测）' }
    verdicts.noJimengLimit = { ok: null, reason: '演练证不了：没有真回复（判据已自测）' }
  } else {
    await expect.poll(async () => {
      const card = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}`)
      if (await card.count()) await closeSpendCard(card.first(), '不批付费卡，关掉').catch(() => undefined)
      const err = win.locator(`${CANVAS_PANEL} ${ERROR_BAR}`)
      if (await err.count()) throw new Error(`Agent 面板报错：${((await err.first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 240)}`)
      const running = (await panel.locator(COMPOSER).getAttribute('data-mode')) === 'running'
      return !running && readTurn(projectRoot).said.trim().length > 0
    }, { timeout: stationTimeout({ turns: 4 }), message: '等这一轮回复落地' }).toBe(true)
    await walk.snap('reply')
    const turn = readTurn(projectRoot)
    verdicts.carriesSkill = judgeRequestCarriesSkill(brainPosts())
    verdicts.readReference = judgeReadChineseReference(turn.toolCalls)
    verdicts.promptShape = judgePromptShape(turn.replyText)
    verdicts.noJimengLimit = judgeNoJimengLimitAsNomi(turn.replyText)
    walk.report.replyPreview = turn.said.slice(0, 600)
    walk.report.toolCallNames = turn.toolCalls.map((call) => call.name)
  }

  walk.report.skillIngest = verdicts
  for (const [name, verdict] of Object.entries(verdicts)) {
    console.log(`[skill-ingest] ${name}: ${verdict.ok === null ? '未判（' + verdict.reason + '）' : (verdict.ok ? '绿 ' : '红 ') + verdict.reason}`)
  }
  fs.writeFileSync(path.join(walk.report.outputDir, 'skill-ingest-verdicts.json'), JSON.stringify(verdicts, null, 2))
  const red = Object.entries(verdicts).filter(([, verdict]) => verdict.ok === false)
  if (red.length) throw new Error(`判据不过：${red.map(([name, verdict]) => `${name}（${verdict.reason}）`).join('；')}`)
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await paid.finish(failure)
}
