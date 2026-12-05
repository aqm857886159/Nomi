#!/usr/bin/env node
// 真实付费核对 · Seedance 2.5 样片模式（APIMart）两步闭环（设计卡 docs/plan/2026-11-26-sample-mode.md ★9 第 3 / 7 条与「花钱走查」）。
// **只写脚本与免费演练，由协调来跑真付费。**
//
//   pnpm build
//   NOMI_PAID_REHEARSAL=no-key node tests/ux/sample-mode-real.paid.mjs   # 免费演练（一分钱不花）
//   NOMI_SPEND_OK=1 node tests/ux/sample-mode-real.paid.mjs [--packaged <Nomi 可执行文件的绝对路径>]
//
// 只花**两笔**：目录行「Seedance 2.5（样片模式）」（apimart / doubao-seedance-2.5-sample）· 文生 · 纯文字提示词（不挂参考）·
// 480p · 能选的最短时长（时长滑杆按 Home，取档案下限，今天是 4 秒）出 1 条样片；再从节点下方点「出高清」出 1 条 1080p 成片。
// 设计卡「花钱走查」那段写的是 5 秒，这里按 0.25 切版任务书取能选的最短一档（更便宜）。
// 路径全走真入口：新项目 → 画布加视频节点 → 模型菜单选这一行 → 参数面板看清晰度、调时长 → 填提示词 → ↑ → 节点下方「出高清」。
// 判据：
//   - 花钱前：节点模型是这一行、参数面板清晰度恰 1 档 480p 且亮着、时长是最短档、没挂参考、↑ 可点；任一不成立当场停（一分钱没花）；
//   - 样片：发往 api.apimart.ai 的 POST /v1/videos/generations 恰好 1 次；请求体 draft=true、resolution=480p、不带 draft_task_id、
//     不带参考键、duration = 最短档；落地后节点下方 [data-sample-row] 是 ready、有「出高清」；
//   - 关 App 重开同一项目：样片行仍 ready、「出高清」还在，整场视频创建 POST 仍是 1；
//   - 出高清：整场 POST 变 2；这一条请求体的键恰为 {model, draft_task_id, resolution}，draft_task_id = 样片任务号，resolution=1080p；
//     落地后版本角标 2，铺开后第 2 版叫「高清版」且是主图，第 1 版还在；
//   - 再关 App 重开：角标 2、第 2 版高清版是主图、第 1 版还在；整场 POST = 2（项目收据的笔数 / 任务号只记进证据，不判）。
// 演练（NOMI_PAID_REHEARSAL）：供应商出不了网，替身记下第一条视频创建请求就判它的请求体、收尾——重开 / 出高清只在真付费时走。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import { clickOrFail, expectVisible } from './_assert.mjs'
import { SPEND_DIALOG, openPaidWalk, spendReceipt } from './_paidRun.mjs'
import { openCanvas } from './agent-runtime-walk-support.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { bringButtonIntoReach } from './_generateReach.mjs'
import { canvasFitView, collapseAgentPanel, nodeModelTrigger, openNodeModelMenu, openNodeParams, selectOrAddCanvasNode, selectedNodeComposer } from './_shell.mjs'
import { uiText } from './full-walk/invariants.mjs'

const SCRIPT = 'sample-mode-real.paid.mjs'
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const EVIDENCE_DIR = path.join(REPO_ROOT, process.env.NOMI_SAMPLES_EVIDENCE || 'docs/evidence/2026-12-05-sample-mode/paid')
const APIMART_HOST = 'api.apimart.ai'
const MODEL = { vendorKey: 'apimart', modelKey: 'doubao-seedance-2.5-sample' }
const LOCALE = 'zh-CN'
/** 模型菜单里这一行的名字（目录 labelZh，tests/ux/sample-mode.walk.mjs 同一个字面量）。 */
const SAMPLE_LABEL = 'Seedance 2.5（样片模式）'
const DRAFT_RESOLUTION = '480p'
const FINAL_RESOLUTION = '1080p'
/** 出高清请求体只许这三个键（文档：继承字段一个都不能重发，相同值也 400）。 */
const FINAL_KEYS = ['draft_task_id', 'model', 'resolution']
/** 纯文字样片不该带的参考键（Seedance 2.5 图生 body 的参考通道）。 */
const REFERENCE_KEYS = ['image_urls', 'video_urls', 'audio_urls', 'image_with_roles']
const PROMPT = '远景，雨后天台，人物转身看向窗外'
const LANDS_MS = stationTimeout({ turns: 6 })
const SETTLE_MS = stationTimeout({ operations: 4 })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const paid = await openPaidWalk(SCRIPT, 'sample-mode-real', [MODEL], {
  recordAllowedBodies: true,
  judgesBodyInRehearsal: true,
  rehearsalShots: 1,
  // 会原样进产物的字面量：线缆上出高清带的样片号键、样片模式新加的节点下方状态字「高清生成中」。
  buildMarkers: ['draft_task_id', uiText('zh-CN', 'generationCommon.sample.finalInFlight')],
})
const { walk } = paid
const evidence = { script: SCRIPT, startedAt: new Date().toISOString(), model: `${MODEL.vendorKey}/${MODEL.modelKey}`, label: SAMPLE_LABEL, prompt: PROMPT }
let failure
let projectRootSeen
try {
  const { win: firstWin } = await walk.start({ first: true })
  await firstWin.evaluate(() => window.localStorage.setItem('__nomiE2E', '1'))
  await firstWin.reload({ waitUntil: 'domcontentloaded' })
  await paid.lockToAuthorizedModels(firstWin)
  const project = await walk.newProject()
  projectRootSeen = project.projectRoot
  evidence.projectId = project.projectId
  let win = firstWin
  await openCanvas(win)
  await collapseAgentPanel(win)
  await win.waitForFunction(() => Boolean(window.__nomiCanvasStore), null, { timeout: stationTimeout({ operations: 2 }) })

  // ① 画布加一个视频节点，模型菜单里选「Seedance 2.5（样片模式）」。
  await selectOrAddCanvasNode(win, 'video', '画布加一个视频节点')
  const nodeId = await selectedNodeComposer(win).evaluate((el) => el.closest('.react-flow__node')?.getAttribute('data-id') ?? '')
  if (!nodeId) throw new Error('读不到新视频节点的 id（一分钱没花）')
  evidence.nodeId = nodeId
  await pickSampleModel(win)

  // 参数面板：清晰度只有 480p 一档且亮着；时长滑杆按 Home 到能选的最短一档（真人键盘同一条路，松手才提交）。
  await openNodeParams(win, '打开参数面板')
  const resolution = win.locator('[data-agent-parameter-control="resolution"]').first()
  await expectVisible(resolution, '参数面板里清晰度一组照样显示')
  const resolutionChoices = await resolution.locator('[role="radio"], button[aria-pressed]').evaluateAll((els) => els.map((el) => ({
    text: (el.textContent ?? '').trim(),
    on: el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true' || el.getAttribute('data-checked') !== null,
  })))
  const thumb = win.locator('[data-agent-parameter-control="duration"] [role="slider"]').first()
  await expect(thumb, '参数面板里有时长滑杆').toBeAttached({ timeout: stationTimeout({ operations: 1 }) })
  const minSeconds = Number(await thumb.getAttribute('aria-valuemin'))
  await thumb.focus()
  await win.keyboard.press('Home')
  await expect(thumb, `时长按 Home 到最短档 ${minSeconds}`).toHaveAttribute('aria-valuenow', String(minSeconds))
  await win.keyboard.press('Escape')
  await selectedNodeComposer(win).locator('[data-prompt-box] .ProseMirror').first().fill(PROMPT)

  // ② 花钱前核对：任一项不成立当场停，一分钱不花。
  const composer = selectedNodeComposer(win)
  const before = await nodeState(win, nodeId)
  const meta = before?.meta ?? {}
  const chip = (await nodeModelTrigger(win).innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
  const button = composer.locator('button[data-bar-segment="generate"]').first()
  const problems = []
  if (meta.modelKey !== MODEL.modelKey || meta.modelVendor !== MODEL.vendorKey) problems.push(`节点模型是 ${meta.modelVendor}/${meta.modelKey}，应是 ${MODEL.vendorKey}/${MODEL.modelKey}`)
  if (!chip.includes(SAMPLE_LABEL)) problems.push(`生成框模型格写的是 ${JSON.stringify(chip)}，应写「${SAMPLE_LABEL}」`)
  if (resolutionChoices.length !== 1 || resolutionChoices[0].text !== DRAFT_RESOLUTION || !resolutionChoices[0].on) problems.push(`清晰度一组是 ${JSON.stringify(resolutionChoices)}，应只有 ${DRAFT_RESOLUTION} 一档且亮着`)
  if (!Number.isFinite(minSeconds) || minSeconds <= 0) problems.push(`时长滑杆下限读不出来：${JSON.stringify(minSeconds)}`)
  else if (Number(meta.duration) !== minSeconds) problems.push(`节点时长是 ${JSON.stringify(meta.duration)}，应是最短档 ${minSeconds}`)
  if (before?.references !== 0) problems.push(`连进节点的参考边有 ${before?.references} 条，应是 0（纯文字最便宜）`)
  if (!String(before?.prompt ?? '').trim()) problems.push('提示词没写进节点')
  if (await button.isDisabled()) problems.push('生成钮 ↑ 被禁用')
  evidence.beforeSpend = { chip, resolutionChoices, durationSeconds: minSeconds, metaDuration: meta.duration ?? null, archetype: meta.archetype ?? null, sendKeyText: (await composer.innerText()).replace(/\s+/g, ' ').slice(0, 200) }
  await walk.snap('before-spend')
  if (problems.length) throw new Error(`花钱前核对没过（一分钱没花）：${problems.join('；')}`)

  // ③ 出样片。
  await bringButtonIntoReach(win, button, '节点底栏的 ↑')
  await clickOrFail(button, '节点底栏的 ↑（出样片）', { noWaitAfter: true })
  evidence.sample = { confirmDialogShown: await confirmIfAsked(win, 'sample') }
  const createsNow = () => findVideoCreates(paid.readAllowedRequests())
  let sampleNode = await nodeState(win, nodeId)
  const sampleDeadline = Date.now() + LANDS_MS
  while (!(sampleLanded(sampleNode) || nodeFailed(sampleNode)) && Date.now() < sampleDeadline) {
    if (paid.rehearsal && createsNow().length > 0) break
    await sleep(1000)
    sampleNode = await nodeState(win, nodeId)
  }
  evidence.sample.request = judgeSampleBody(createsNow(), minSeconds)
  if (paid.rehearsal) {
    if (evidence.sample.request.problems.length) throw new Error(`样片请求体判据没过：${evidence.sample.request.problems.join('；')}`)
  } else {
    evidence.sample.runs = sampleNode?.runs ?? []
    if (!sampleLanded(sampleNode)) throw new Error(`样片没落到节点上：状态 ${sampleNode?.status ?? '（读不到节点）'}，${String(sampleNode?.error ?? '').slice(0, 300)}`)
    const sampleTaskId = String(sampleNode.result.taskId)
    evidence.sample.taskId = sampleTaskId
    // 样片那一笔请求体不对（多发 / 没带 draft）就停：不再花出高清那一笔。
    if (evidence.sample.request.problems.length) throw new Error(`样片请求体判据没过（只花了样片这 1 笔，出高清没发）：${evidence.sample.request.problems.join('；')}`)
    await canvasFitView(win, '适应视图露出样片节点')
    evidence.sample.row = await expectSampleReady(win, nodeId, '样片落地后')
    await walk.snap('sample-ready')

    // ④ 关 App 重开同一项目：样片行还在、还是 ready、「出高清」还在，没有新增 POST。
    win = await reopenProject(project, () => {
      // 收据的 providerCost 只给当前主图那一版：高清成主图以后样片那笔读成 null，所以趁样片还是主图时读一次。
      evidence.sample.receipt = receiptOf(project.projectRoot, sampleTaskId)
    })
    evidence.reopenAfterSample = { row: await expectSampleReady(win, nodeId, '第一次重开后'), videoCreatePosts: createsNow().length }
    await walk.snap('reopen-1-sample-ready')
    if (evidence.reopenAfterSample.videoCreatePosts !== 1) throw new Error(`重开后视频创建 POST 累计 ${evidence.reopenAfterSample.videoCreatePosts} 次（应仍是 1，出高清还没点）`)

    // ⑤ 点「出高清」：恰好再 1 次 POST，键集合恰为 {model, draft_task_id, resolution}。
    const makeFinal = nodeLocator(win, nodeId).locator('[data-sample-make-final]').first()
    await bringButtonIntoReach(win, makeFinal, '样片行的「出高清」')
    const postsBeforeFinal = createsNow().length
    await clickOrFail(makeFinal, '样片行的「出高清」', { noWaitAfter: true })
    // ★9-3：第一次出高清不该问。问了就截图记下（可疑点），照点确认，免得花了样片钱之后干等到超时。
    evidence.final = { confirmDialogShown: await confirmIfAsked(win, 'final') }
    let finalNode = await nodeState(win, nodeId)
    let rowState = null
    const finalDeadline = Date.now() + LANDS_MS
    while (Date.now() < finalDeadline) {
      finalNode = await nodeState(win, nodeId)
      if (finalLanded(finalNode, sampleTaskId) || nodeFailed(finalNode)) break
      rowState = await nodeLocator(win, nodeId).locator('[data-sample-row]').first().getAttribute('data-sample-state', { timeout: 1000 }).catch(() => rowState)
      if (rowState === 'final-failed') break
      await sleep(2000)
    }
    const finalCreates = createsNow()
    evidence.final.request = judgeFinalBody(finalCreates.slice(postsBeforeFinal), sampleTaskId)
    evidence.final.videoCreatePostsTotal = finalCreates.length
    evidence.final.runs = finalNode?.runs ?? []
    evidence.final.lastRowState = rowState
    if (!finalLanded(finalNode, sampleTaskId)) {
      throw new Error(`高清版没落到节点上：节点状态 ${finalNode?.status ?? '（读不到节点）'}，样片行 ${rowState ?? '—'}，${String(finalNode?.error ?? '').slice(0, 300)}；请求体判据：${evidence.final.request.problems.join('；') || '过'}`)
    }
    evidence.final.taskId = String(finalNode.result.taskId)
    await canvasFitView(win, '适应视图露出高清版节点')
    evidence.final.versions = await expectFinalVersions(win, nodeId, '高清版落地后')
    evidence.final.sampleRowWhileFinalPrimary = await nodeLocator(win, nodeId).locator('[data-sample-row]').count()
    const afterFinal = [
      ...evidence.final.request.problems,
      ...(finalCreates.length === 2 ? [] : [`整场视频创建 POST 是 ${finalCreates.length} 次（样片 1 + 高清 1 = 2）`]),
    ]
    if (afterFinal.length) throw new Error(`出高清核对没过：${afterFinal.join('；')}`)

    // ⑥ 再关 App 重开：版本 2 和第 1 版样片都还在；整场 POST = 2。
    win = await reopenProject(project, () => {
      evidence.final.receipt = receiptOf(project.projectRoot, evidence.final.taskId)
    })
    const reopenVersions = await expectFinalVersions(win, nodeId, '第二次重开后')
    const totalPosts = createsNow().length
    const media = spendReceipt(project.projectRoot).media
    // 收据笔数 / 任务号只记不判：非主图那一版的任务号要靠运行记录自己带 taskId（schema 里是可选），读不出时会列成 null——
    // 真付费只跑一次，不让这条附加核对把落地成功的一趟判红；判据只认任务书要的「整场 POST = 2」。
    const receiptNotes = [
      ...(media.length === 2 ? [] : [`项目收据里媒体笔数是 ${media.length}（预期 2）`]),
      ...([sampleTaskId, evidence.final.taskId].every((id) => media.some((entry) => entry.taskId === id)) ? [] : ['项目收据里缺样片或高清的任务号']),
    ]
    evidence.reopenAfterFinal = { versions: reopenVersions, videoCreatePosts: totalPosts, receiptMedia: media.map(({ taskId, status, model, vendor }) => ({ taskId, status, model, vendor })), receiptNotes }
    await walk.snap('reopen-2-final-versions')
    if (totalPosts !== 2) throw new Error(`第二次重开核对没过：整场视频创建 POST 是 ${totalPosts} 次（应是 2）`)
  }
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  // env-key 路收尾会删账本原件：整场 POST 总数要在 finish 之前读。
  try { evidence.videoCreatePostsAtFinish = findVideoCreates(paid.readAllowedRequests()).length } catch { evidence.videoCreatePostsAtFinish = null }
  await paid.finish(failure)
  const report = {
    ...evidence,
    finishedAt: new Date().toISOString(),
    rehearsal: paid.rehearsal,
    paidCalls: walk.report.paidCalls ?? null,
    spend: (walk.report.spend?.media ?? []).map(({ taskId, status, model, vendor }) => ({ taskId, status, model, vendor })),
    providerCost: paid.rehearsal ? null : spendReceipt(projectRootSeen).media.map(({ taskId, providerCost }) => ({ taskId, providerCost })),
    result: failure ? 'failed' : 'passed',
    error: failure ? String(failure.message ?? failure).slice(0, 600) : null,
  }
  fs.writeFileSync(path.join(walk.report.outputDir, 'paid-summary.json'), `${JSON.stringify(report, null, 2)}\n`)
  if (!paid.rehearsal) {
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  }
}

/** 节点外壳（React Flow 按 data-id 找；样片行、版本角标都长在它里面）。 */
function nodeLocator(win, nodeId) {
  return win.locator(`.react-flow__node[data-id="${nodeId}"]`).first()
}

/** 画布 store 里这个节点此刻的样子（走查桥只在 __nomiE2E 下挂出来）。 */
function nodeState(win, nodeId) {
  return win.evaluate((id) => {
    const state = window.__nomiCanvasStore.getState()
    const node = state.nodes.find((candidate) => candidate.id === id)
    if (!node) return null
    return {
      status: node.status ?? null,
      prompt: node.prompt ?? '',
      meta: node.meta ?? {},
      result: node.result ? { id: node.result.id ?? null, url: node.result.url ?? null, taskId: node.result.taskId ?? null } : null,
      history: (node.history ?? []).map((item) => ({ id: item?.id ?? null, taskId: item?.taskId ?? null })),
      runs: (node.runs ?? []).map((run) => ({ id: run?.id ?? null, status: run?.status ?? null, taskId: run?.taskId ?? null, resultId: run?.resultId ?? null })),
      error: node.error ? String(node.error?.message ?? node.error) : null,
      references: state.edges.filter((edge) => edge.target === id).length,
    }
  }, nodeId)
}

// 函数声明（会提升）：主流程是顶层 await 先跑的，写成 const 箭头会撞暂时性死区。
function sampleLanded(node) {
  return /^nomi-local:\/\//.test(String(node?.result?.url ?? '')) && Boolean(node?.result?.taskId)
}
function finalLanded(node, sampleTaskId) {
  return sampleLanded(node) && String(node.result.taskId) !== sampleTaskId
}
function nodeFailed(node) {
  return node?.status === 'error' || node?.status === 'recoverable'
}

/** 模型菜单里点「Seedance 2.5（样片模式）」那一行（照 sample-mode.walk.mjs#pickModel：不在首屏就先点「更多」）。已选着也照点。 */
async function pickSampleModel(win) {
  const menu = win.locator('[data-nomi-select-dropdown]:visible').first()
  const label = new RegExp(`^${SAMPLE_LABEL.replace(/[()（）.]/g, '\\$&')}$`)
  const row = menu.getByRole('option').filter({ has: win.locator('[data-nomi-select-option-label]', { hasText: label }) }).first()
  const more = menu.getByRole('button', { name: uiText(LOCALE, 'onboardingProviders.modelControls.more'), exact: true })
  await openNodeModelMenu(win, '打开节点模型菜单')
  if (!(await row.isVisible().catch(() => false)) && await more.isVisible().catch(() => false)) await clickOrFail(more, '模型菜单「更多」')
  await clickOrFail(row, `模型菜单「${SAMPLE_LABEL}」`)
  await expect(menu, '选完模型菜单收起').toBeHidden()
  await expect(nodeModelTrigger(win), '生成框模型格写这一行的全名').toContainText(SAMPLE_LABEL)
}

/** 点了花钱的钮之后，确认框出现就截图、点确认；回出没出现。 */
async function confirmIfAsked(win, label) {
  const dialog = win.locator(SPEND_DIALOG)
  const shown = await dialog.first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 1 }) }).then(() => true).catch(() => false)
  if (shown) {
    await walk.snap(`${label}-confirm-dialog`)
    await clickOrFail(dialog.locator('[data-spend-confirm-action="confirm"]'), `确认框（${label}）`, { noWaitAfter: true })
  }
  return shown
}

/** 样片行 ready、左边有效期小标、右边「出高清」；回读到的样子。 */
async function expectSampleReady(win, nodeId, when) {
  const row = nodeLocator(win, nodeId).locator('[data-sample-row]').first()
  await expect(row, `${when}：节点下方的样片行是 ready`).toHaveAttribute('data-sample-state', 'ready', { timeout: SETTLE_MS })
  const makeFinal = row.locator('[data-sample-make-final]').first()
  await expect(makeFinal, `${when}：样片行上有「出高清」`).toHaveText(uiText(LOCALE, 'generationCommon.sample.makeFinal'))
  return {
    state: await row.getAttribute('data-sample-state'),
    expiry: (await row.locator('[data-sample-expiry]').first().innerText().catch(() => null))?.trim() ?? null,
    makeFinal: (await makeFinal.innerText()).trim(),
  }
}

/** 版本角标 2；铺开后第 2 版叫「高清版」且是主图，第 1 版还在；看完收起。回读到的样子。 */
async function expectFinalVersions(win, nodeId, when) {
  const badge = nodeLocator(win, nodeId).locator('button[data-version-badge]').first()
  await expect(badge, `${when}：版本角标是 2`).toHaveText('2', { timeout: SETTLE_MS })
  await setVersionsSpread(win, badge, true, when)
  const grid = win.locator(`[data-version-grid="${nodeId}"]`).first()
  const finalCard = grid.locator('[data-version-card="2"]')
  await expect(finalCard.locator('[data-version-card-number]'), `${when}：第 2 版叫「高清版」`).toHaveText(uiText(LOCALE, 'generationCommon.sample.finalLabel'))
  await expect(finalCard, `${when}：第 2 版是主图`).toHaveAttribute('data-primary', 'true')
  await expect(grid.locator('[data-version-card="1"]'), `${when}：第 1 版样片还在`).toHaveCount(1)
  const seen = {
    badge: (await badge.innerText()).trim(),
    cards: await grid.locator('[data-version-card]').evaluateAll((cards) => cards.map((card) => ({
      no: card.getAttribute('data-version-card'), primary: card.getAttribute('data-primary'), label: card.querySelector('[data-version-card-number]')?.textContent?.trim() ?? null,
    }))),
  }
  await walk.snap(`versions-${seen.cards.length}`)
  await setVersionsSpread(win, badge, false, when)
  return seen
}

async function setVersionsSpread(win, badge, spread, when) {
  if ((await badge.getAttribute('aria-pressed')) === String(spread)) return
  await bringButtonIntoReach(win, badge, `${when}：版本角标`)
  await clickOrFail(badge, `${when}：${spread ? '铺开' : '收起'}版本`)
  await expect(badge).toHaveAttribute('aria-pressed', String(spread))
}

/** 关掉 App（between 在关着时读盘上的东西）→ 重开 → 回到同一个项目的画布（照 run-retrieval-recovery-real.paid.mjs）。 */
async function reopenProject(project, between) {
  await walk.stopApp()
  between?.()
  const { win } = await walk.start()
  // 画布 store 的走查桥只在这个开关下挂出来，进项目之前写上。
  await win.evaluate(() => localStorage.setItem('__nomiE2E', '1'))
  await clickOrFail(win.locator(`[data-project-card][data-project-id="${project.projectId}"]`).first(), '重开原项目')
  await openCanvas(win)
  const consent = win.getByRole('button', { name: '不分享', exact: true }).first()
  if (await consent.isVisible().catch(() => false)) await consent.click()
  await collapseAgentPanel(win)
  await win.waitForFunction(() => Boolean(window.__nomiCanvasStore), null, { timeout: stationTimeout({ operations: 2 }) })
  await canvasFitView(win, '重开后适应视图露出节点')
  return win
}

/** 关着 App 时从项目盘上读这一笔的收据（任务号、状态、供应商回的 cost）。 */
function receiptOf(projectRoot, taskId) {
  const entry = spendReceipt(projectRoot).media.find((item) => item.taskId === taskId) ?? null
  return entry ? { taskId: entry.taskId, status: entry.status, providerCost: entry.providerCost ?? null } : { taskId, missing: true }
}

function findVideoCreates(entries) {
  return entries.filter((entry) => entry.kind === 'allowed-request' && entry.host === APIMART_HOST && entry.method === 'POST' && /\/videos\/generations$/.test(new URL(entry.url).pathname))
}

function bodyOf(entry) {
  try { return JSON.parse(String(entry?.body?.text ?? '')) } catch { return null }
}

function judgeSampleBody(creates, durationSeconds) {
  const body = bodyOf(creates[0])
  const problems = []
  if (creates.length !== 1) problems.push(`发往 ${APIMART_HOST} 的视频创建请求有 ${creates.length} 次（样片应恰好 1 次）`)
  if (!body) problems.push('没读到样片创建请求的请求体')
  else {
    if (body.draft !== true) problems.push(`draft 是 ${JSON.stringify(body.draft)}，应是 true`)
    if (body.resolution !== DRAFT_RESOLUTION) problems.push(`resolution 是 ${JSON.stringify(body.resolution)}，应是 ${DRAFT_RESOLUTION}`)
    if ('draft_task_id' in body) problems.push('样片请求不该带 draft_task_id，请求体里带了')
    const references = REFERENCE_KEYS.filter((key) => key in body)
    if (references.length) problems.push(`纯文字样片带了参考键 ${references.join('、')}`)
    if (Number(body.duration) !== durationSeconds) problems.push(`duration 是 ${JSON.stringify(body.duration)}，应是最短档 ${durationSeconds}`)
  }
  return { problems, createRequests: creates.length, keys: body ? Object.keys(body).sort() : null, model: body?.model ?? null, draft: body?.draft ?? null, resolution: body?.resolution ?? null, duration: body?.duration ?? null }
}

function judgeFinalBody(creates, sampleTaskId) {
  const body = bodyOf(creates[0])
  const keys = body ? Object.keys(body).sort() : null
  const problems = []
  if (creates.length !== 1) problems.push(`点「出高清」后视频创建请求有 ${creates.length} 次（应恰好 1 次）`)
  if (!body) problems.push('没读到出高清请求的请求体')
  else {
    if (JSON.stringify(keys) !== JSON.stringify(FINAL_KEYS)) problems.push(`出高清请求体的键是 ${JSON.stringify(keys)}，应恰为 ${JSON.stringify(FINAL_KEYS)}`)
    if (body.draft_task_id !== sampleTaskId) problems.push(`draft_task_id 是 ${JSON.stringify(body.draft_task_id)}，应是样片的任务号 ${sampleTaskId}`)
    if (body.resolution !== FINAL_RESOLUTION) problems.push(`resolution 是 ${JSON.stringify(body.resolution)}，应是 ${FINAL_RESOLUTION}`)
  }
  return { problems, createRequests: creates.length, keys, model: body?.model ?? null, draftTaskId: body?.draft_task_id ?? null, resolution: body?.resolution ?? null }
}
