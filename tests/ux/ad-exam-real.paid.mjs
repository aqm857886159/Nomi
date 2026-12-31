#!/usr/bin/env node
// 广告考题：同一道题考几个视频模型，条条都留下。
//
//   pnpm build
//   NOMI_AD_EXAM=one-face NOMI_AD_EXAM_TAKE=1 NOMI_PAID_REHEARSAL=no-key node tests/ux/ad-exam-real.paid.mjs   # 免费演练
//   NOMI_AD_EXAM=one-face NOMI_AD_EXAM_TAKE=1 NOMI_SPEND_OK=1 NOMI_WALK_OUT=<证据目录> node tests/ux/ad-exam-real.paid.mjs
//   NOMI_AD_EXAM        题：fixtures/ad-exam/<名>.exam.json（hand-cream 护手霜 15 秒，one-face 一张脸 4 秒）
//   NOMI_AD_EXAM_TAKE   第几次：一次按题里的顺序每个模型各拍一条，看过再拍下一次。前一个没拍成，后一个不按。
//   NOMI_AD_EXAM_VARIANT=front-only …         # 题里另备的版本
//   NOMI_AD_EXAM_WAY=reference …              # 有一家拒收首帧时，几家一起改用全能参考（同一张图）
//   NOMI_AD_EXAM_ONLY=MAGI-2.5 …              # 只拍这个模型（写错就停）
//   NOMI_AD_EXAM_SPENT_USD=0.888 …            # 前面已经真扣过的钱，算进总上限
//
// 换题只换数据文件；换模型只改数据文件里的名字和它的单条上限。参数叫什么、有哪些档问模型档案（_adExamPlan.mjs）。
// 选模型、选方式、填参数、写提示词、点生成都走界面；脚本不碰请求怎么拼，只读发出去的内容来核对。
// 花钱的边界：按之前读价；超过单条上限不按；已经真扣的加上这一下超过总上限不按。没拍成记下失败，绝不重拍。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { clickOrFail, expect, expectVisible } from './_assert.mjs'
import { REHEARSAL_ENV, SPEND_DIALOG, openPaidWalk } from './_paidRun.mjs'
import { probeLandedMedia } from './_agentVideoPaid.mjs'
import { openCanvas } from './agent-runtime-walk-support.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { bringButtonIntoReach } from './_generateReach.mjs'
import { tsImport } from 'tsx/esm/api'
import { pickMode, pickModeByName } from './_modeMenu.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { backToLibrary, canvasFitView, collapseAgentPanel, expandModelMenuMore, openNodeModelMenu, openNodeParams } from './_shell.mjs'

const SCRIPT = 'ad-exam-real.paid.mjs'
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const APIMART_HOST = 'api.apimart.ai'
/** 演练记的是整个上传表单，比图多出来的表单头最多这么多字节。 */
const FORM_OVERHEAD = 2048
const LANDS_MS = stationTimeout({ turns: 6 })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const { RUN_CAP_USD, assertRunWithinCap, cardPlan, drawCardPlan, examFor, modelByName, nextTakeEstimate, wireProblems } = await tsImport('./_adExamPlan.mjs', import.meta.url)
// 批量演练不带任何参数：演练档下默认题二第 1 次；真花钱照旧两样都要写明。
const REHEARSING = Boolean(process.env[REHEARSAL_ENV]?.trim())
const NAME = process.env.NOMI_AD_EXAM ?? (REHEARSING ? 'one-face' : undefined)
const DATA = new URL(`./fixtures/ad-exam/${NAME}.exam.json`, import.meta.url)
if (!NAME || !fs.existsSync(DATA)) throw new Error('NOMI_AD_EXAM 要写题名：fixtures/ad-exam/<名>.exam.json（一分钱没花）')
const VARIANT = process.env.NOMI_AD_EXAM_VARIANT
const EXAM = examFor(JSON.parse(fs.readFileSync(DATA, 'utf8')), { variant: VARIANT, only: process.env.NOMI_AD_EXAM_ONLY })
/** 整场的钱上限写在代码里：题里只能往下收，抬不高。 */
const TOTAL_CAP_USD = Math.min(2, EXAM.totalCapUsd ?? 2)
/** 先出图那一步：只出题里 `draw` 写的那张，不拍视频。 */
const DRAW = process.env.NOMI_AD_EXAM_DRAW === '1'
if (DRAW && !EXAM.draw) throw new Error('这道题没有要先出的图（一分钱没花）')
const WHICH = DRAW ? 1 : Number(process.env.NOMI_AD_EXAM_TAKE ?? (REHEARSING ? 1 : undefined))
if (!(Number.isInteger(WHICH) && WHICH >= 1 && WHICH <= EXAM.takes)) throw new Error(`NOMI_AD_EXAM_TAKE 要是 1 到 ${EXAM.takes}（一分钱没花）`)
const WAY = process.env.NOMI_AD_EXAM_WAY ?? EXAM.way
const PICTURES = (DRAW ? EXAM.draw.references : EXAM.pictures).map(({ title, file }) => ({ title, file: path.join(REPO_ROOT, file) }))
const PROMPT = DRAW ? EXAM.draw.prompt : EXAM.prompt
const videoTakes = () => EXAM.models.map(({ name, capUsd }, column) => {
  const model = { ...modelByName(name), capUsd }
  return {
    model, plan: cardPlan(model, { ...EXAM, way: WAY }), column,
    title: `${name} 第 ${WHICH} 次`,
    file: [name.replace(/[ .]+/g, '-'), VARIANT, WHICH].filter(Boolean).join('-'),
  }
})
const drawTake = () => {
  const { model, plan } = drawCardPlan(EXAM.draw)
  return { model: { ...model, capUsd: EXAM.draw.capUsd }, plan, column: 0, title: '出首帧', file: 'first-frame' }
}
const TAKES = DRAW ? [drawTake()] : videoTakes()
const CARD_KIND = DRAW ? 'image' : 'video'
/** 这一场花钱的那个供应商接口。 */
const CREATE_PATH = DRAW ? /\/images\/generations$/ : /\/videos\/generations$/
for (const { model, plan } of TAKES) for (const note of plan.notes) console.log(`[exam] ${model.name} ${note}`)
const ALREADY_SPENT_USD = Number(process.env.NOMI_AD_EXAM_SPENT_USD ?? 0)
if (!(ALREADY_SPENT_USD >= 0)) throw new Error('NOMI_AD_EXAM_SPENT_USD 要是一个数（一分钱没花）')

const paid = await openPaidWalk(SCRIPT, 'ad-exam-real', TAKES.map(({ model }) => ({ vendorKey: 'apimart', modelKey: model.modelKey })), {
  hostedUploads: true, recordAllowedBodies: true, judgesBodyInRehearsal: true, rehearsalShots: TAKES.length,
})
const { walk } = paid
const evidence = { script: SCRIPT, exam: EXAM, variant: VARIANT ?? null, take: WHICH, way: WAY, alreadySpentUsd: ALREADY_SPENT_USD, startedAt: new Date().toISOString(), quotedTotalUsd: null, spentUsd: ALREADY_SPENT_USD, takes: [] }
const requests = []

/** 键上那个数是主进程报的。在它回话的地方抄一份（请求和回答原样过），按镜头记最后一次。 */
const listenToQuotes = (app) => app.evaluate(({ ipcMain }) => {
  const channel = 'nomi:onboarding:vendor-price-preview'
  const original = ipcMain._invokeHandlers.get(channel)
  globalThis.__quotes = {}
  ipcMain.removeHandler(channel)
  ipcMain.handle(channel, async (event, payload) => {
    const quote = await original(event, payload)
    const nodeId = payload?.request?.extras?.nodeId
    if (nodeId) globalThis.__quotes[nodeId] = quote
    return quote
  })
})

const composerOf = (win, nodeId) => win.locator(`[data-node-id="${nodeId}"] .generation-canvas-v2-node__composer`).first()
const readNode = (win, nodeId) => win.evaluate((id) => window.__nomiCanvasStore.getState().nodes.find((node) => node.id === id) ?? null, nodeId)

async function selectCard(win, take) {
  await win.evaluate((id) => window.__nomiCanvasStore.getState().selectNode(id), take.nodeId)
  await canvasFitView(win, `适应视图露出 ${take.title}`)
  await collapseAgentPanel(win)
  const composer = composerOf(win, take.nodeId)
  await expectVisible(composer, `${take.title}：选中后生成框出现`, stationTimeout({ operations: 2 }))
  return composer
}

/** 在参数面板里把一个值选成题目要的：单选点那一项，时长拖到那一秒，开关拨到位。面板里没有这个控件就红。 */
async function setParameter(win, take, { key, label, value }) {
  await openNodeParams(win, `${take.title}：打开参数`)
  const panel = win.locator('[data-agent-parameter-panel]').first()
  if (typeof value === 'boolean') {
    // 开关行没有参数键的记号，只有档案给它的名字。
    const toggle = panel.getByRole('switch', { name: label, exact: true })
    if ((await toggle.isChecked()) !== value) { await toggle.focus(); await win.keyboard.press('Space') }
    await expect(toggle, `${take.title}：${label}`).toBeChecked({ checked: value })
    await win.keyboard.press('Escape')
    return
  }
  const control = panel.locator(`[data-agent-parameter-control="${key}"]`).first()
  await expectVisible(control, `${take.title}：参数面板里有 ${key}`)
  if (typeof value === 'number') {
    const thumb = control.getByRole('slider').first()
    await thumb.focus()
    for (let step = 0; step < 60; step += 1) {
      const now = Number(await thumb.getAttribute('aria-valuenow'))
      if (now === value) break
      await win.keyboard.press(now > value ? 'ArrowLeft' : 'ArrowRight')
    }
    await expect(thumb, `${take.title}：时长是 ${value} 秒`).toHaveAttribute('aria-valuenow', String(value))
  } else {
    const option = control.getByRole('radio', { name: new RegExp(`^${value}$`, 'i') }).first()
    await clickOrFail(option, `${take.title}：${key} 选 ${value}`)
  }
  await win.keyboard.press('Escape')
}

/** 新建一张卡、在界面上选模型。 */
async function addCard(win, card, kind, position) {
  card.nodeId = await win.evaluate((input) => window.__nomiCanvasStore.getState().addNode(input).id, { kind, title: card.title, prompt: '', position })
  const composer = await selectCard(win, card)
  await openNodeModelMenu(win, `${card.title}：开模型菜单`)
  const label = card.model.name
  const option = win.getByRole('option').filter({ visible: true }).filter({ has: win.locator('[data-nomi-select-option-label]', { hasText: new RegExp(`^${label.replace(/\./g, '\\.')}$`) }) }).first()
  if (!(await option.isVisible())) await expandModelMenuMore(win)
  await clickOrFail(option, `${card.title}：选 ${label}`)
  return composer
}

const fillPrompt = (composer, prompt) => composer.locator('[data-prompt-box] [contenteditable="true"]').first().fill(prompt)

async function checkModel(win, card) {
  const node = await readNode(win, card.nodeId)
  if (node.meta?.modelKey !== card.model.modelKey) throw new Error(`${card.title}：卡上的模型是 ${node.meta?.modelKey}（这一张没按）`)
  await walk.snap(`setup-${card.file}`)
}

async function setUpTake(win, take, pictureNodes) {
  const composer = await addCard(win, take, CARD_KIND, { x: take.column * 720, y: 900 })
  // 先连图再选方式：没放图时要图的方式是灰的。连的顺序就是提示词里「图1、图2、图3」的顺序。
  for (const from of pictureNodes) await win.evaluate(({ from, to, mode }) => window.__nomiCanvasStore.getState().connectNodes(from, to, mode), { from, to: take.nodeId, mode: !DRAW && WAY === 'firstFrame' ? 'first_frame' : 'reference' })
  if (take.plan.menuKind) await pickMode(win, composer, 'zh', take.plan.menuKind)
  else if (take.plan.menuTerm) await pickModeByName(win, composer, 'zh', take.plan.menuTerm)
  for (const set of take.plan.sets) await setParameter(win, take, set)
  await fillPrompt(composer, PROMPT)
  await checkModel(win, take)
}

async function readPrice(win, app, card) {
  const composer = await selectCard(win, card)
  const label = composer.locator('[data-send-cost]').first()
  await expectVisible(label, `${card.title}：键上印着价`, stationTimeout({ operations: 1 }))
  await expect.poll(() => app.evaluate((_, id) => globalThis.__quotes[id]?.usd ?? 0, card.nodeId), { message: `${card.title}：主进程报了价`, timeout: stationTimeout() }).toBeGreaterThan(0)
  const quote = await app.evaluate((_, id) => globalThis.__quotes[id], card.nodeId)
  const price = { printed: (await label.innerText()).trim(), quotedUsd: quote.usd, quotedCredits: quote.credits ?? null, quoteKind: quote.kind ?? null }
  if (price.quotedUsd > card.model.capUsd) throw new Error(`${card.title}：报价 ${price.quotedUsd} 美元超过上限 ${card.model.capUsd}，没按下去`)
  return { composer, price }
}

/** 点一次生成，等这一张有结论：落下、报错，或演练里请求已经被替身记下。 */
async function press(win, composer, card, sentNow) {
  const button = composer.locator('button[data-bar-segment="generate"]').first()
  await walk.snap(`${card.file}-before`)
  if (await button.isDisabled()) throw new Error(`${card.title}：生成键是灰的，没按下去`)
  await bringButtonIntoReach(win, button, `${card.title} 的生成`)
  await clickOrFail(button, `${card.title} 的生成`, { noWaitAfter: true })
  const dialog = win.locator(SPEND_DIALOG).first()
  if (await dialog.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false)) {
    await clickOrFail(dialog.locator('[data-spend-confirm-action="confirm"]'), '确认框的生成', { noWaitAfter: true })
  }
  const deadline = Date.now() + LANDS_MS
  let node = await readNode(win, card.nodeId)
  while (!(landed(node) || node?.status === 'error' || node?.status === 'recoverable') && Date.now() < deadline) {
    if (paid.rehearsal && sentNow().length > 0) break
    await sleep(1000)
    node = await readNode(win, card.nodeId)
  }
  return node
}

const landed = (node) => /^nomi-local:\/\//.test(String(node?.result?.url ?? ''))

/** 这一下算多少钱：供应商回了点数就按它换算；没回就按这一张的上限算（键上的价写着「至少」，宁可多算）。 */
function chargedUsd(card, row, node) {
  row.chargedCredits = node?.result?.provenance?.cost?.amount ?? null
  return row.chargedCredits !== null && row.quotedCredits ? row.chargedCredits * (row.quotedUsd / row.quotedCredits) : card.capUsd
}

/** 项目里的素材地址 → 盘上的文件。 */
const fileOf = (projectRoot, url) => path.join(projectRoot, ...new URL(url).pathname.slice(1).split('/').slice(1).map(decodeURIComponent))

function creates(entries) {
  return entries.filter((entry) => entry.kind === 'allowed-request' && entry.host === APIMART_HOST && entry.method === 'POST' && CREATE_PATH.test(new URL(entry.url).pathname))
}

/** 账本里的每次上传 → 公网地址和字节数。 */
function uploadsIn(netLog) {
  const rows = fs.readFileSync(netLog, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  return rows.flatMap((row) => {
    if (row.kind === 'rehearsal-answered' && row.answer === 'upload') return [{ url: row.fakeUrl, bytes: row.bytes, overhead: FORM_OVERHEAD }]
    if (row.kind !== 'allowed-request' || !Array.isArray(row.body?.form)) return []
    const bytes = row.body.form.find((part) => part.fileName)?.size
    const reply = String(rows.find((other) => other.kind === 'allowed-response' && other.seq === row.seq)?.text ?? '')
    return (reply.match(/https?:\/\/[^"\\\s]+/g) ?? []).map((url) => ({ url, bytes, overhead: 0 }))
  })
}

const bare = (url) => String(url ?? '').replace(/\?.*$/, '')
/** 带出去的是不是题目里那几张：张数、顺序、每张的内容都对。 */
const picturesRight = ({ sent, count, givenMatches }) => sent.length === count && sent.every(givenMatches)
// 坏样：换掉一张、多带一张都必须红。开跑前（花钱前）先自查这一条还红不红。
{
  const good = { sent: ['u://0', 'u://1'], count: 2, givenMatches: (url, index) => url === `u://${index}` }
  if (!picturesRight(good) || picturesRight({ ...good, sent: ['u://1', 'u://0'] }) || picturesRight({ ...good, sent: [...good.sent, 'u://0'] })) throw new Error('图片核对自己坏了（一分钱没花）')
}

/** 发出去的要和题里写的一致，带的图就是题里那几张。 */
function judgeRequest(sent, take, netLog) {
  if (sent.length !== 1) return { problems: [`创建请求发了 ${sent.length} 次，应恰好 1 次`], body: null }
  let body
  try { body = JSON.parse(String(sent[0].body?.text ?? '')) } catch { return { problems: ['读不到请求的内容'], body: null } }
  const problems = wireProblems(body, take.plan, PROMPT)
  // 首帧方式下有的家发 image_with_roles（带角色），有的发平铺的 image_urls；两种都按顺序取地址。
  const roles = [body.image_with_roles ?? []].flat()
  const pictures = [...[body.image_urls ?? []].flat(), ...roles.map((entry) => entry.url)]
  if (roles.some((entry) => entry.role !== 'first_frame')) problems.push('带角色的图只该是首帧')
  const uploads = uploadsIn(netLog)
  const matches = (url, index) => {
    const upload = uploads.findLast((entry) => bare(entry.url) === bare(url))
    const size = fs.statSync(PICTURES[index].file).size
    return Boolean(upload) && upload.bytes >= size && upload.bytes - size <= upload.overhead
  }
  if (!picturesRight({ sent: pictures, count: PICTURES.length, givenMatches: matches })) problems.push('带出去的不是恰好题目里那几张图（顺序也要对）')
  return { problems, body }
}

let failure
let session
let projectFolder
/** 回项目库让它存盘，再把整个项目拷进证据目录：隔离副本跑完就删，项目和片子要留下。成功、失败两条路都走。 */
async function keepProject() {
  if (!projectFolder) return
  const folder = projectFolder
  projectFolder = null
  if (session) await backToLibrary(session).catch((error) => console.log(`[exam] 没能先回项目库存盘：${String(error.message).slice(0, 200)}`))
  const kept = path.join(walk.outputDir, 'project')
  fs.cpSync(folder, kept, { recursive: true })
  if (!fs.existsSync(path.join(kept, '.nomi', 'project.json'))) throw new Error('留下的项目里没有项目清单，打不开')
}
try {
  const { win, app } = await walk.start({ first: true })
  session = win
  await listenToQuotes(app)
  await win.evaluate(() => window.localStorage.setItem('__nomiE2E', '1'))
  await win.reload({ waitUntil: 'domcontentloaded' })
  await paid.lockToAuthorizedModels(win)
  const { projectId, projectRoot } = await walk.newProject()
  projectFolder = projectRoot
  await clickOrFail(win.locator('[data-shell-project-menu]'), '顶栏项目名')
  await win.keyboard.press('Escape')
  await win.locator('[data-shell-project-menu]').dblclick()
  const nameBox = win.getByRole('textbox', { name: uiText('zh-CN', 'appBar.projectName') })
  await nameBox.fill(EXAM.projectName)
  await nameBox.press('Enter')
  await expect(win.locator('[data-shell-project-name]')).toHaveText(EXAM.projectName)
  await openCanvas(win)
  await collapseAgentPanel(win)
  await win.waitForFunction(() => Boolean(window.__nomiCanvasStore), null, { timeout: stationTimeout({ operations: 2 }) })
  const netLog = await app.evaluate(() => process.env.NOMI_WALK_NET_LOG)

  const imported = path.join(projectRoot, 'assets', 'imported')
  fs.mkdirSync(imported, { recursive: true })
  const pictureNodes = []
  for (const [index, picture] of PICTURES.entries()) {
    const fileName = path.basename(picture.file)
    fs.copyFileSync(picture.file, path.join(imported, fileName))
    pictureNodes.push(await win.evaluate(({ url, title, position }) => {
      const state = window.__nomiCanvasStore.getState()
      const { id } = state.addNode({ kind: 'image', title, prompt: '', position })
      const result = { id: `${id}-r`, type: 'image', url, createdAt: 1 }
      state.updateNode(id, { status: 'success', result, history: [result] })
      return id
    }, { url: `nomi-local://asset/${projectId}/assets/imported/${fileName}`, title: picture.title, position: { x: index * 480, y: 0 } }))
  }

  for (const take of TAKES) await setUpTake(win, take, pictureNodes)
  let total = 0
  for (const take of TAKES) total += (await readPrice(win, app, take)).price.quotedUsd
  evidence.quotedTotalUsd = Math.round(total * 1e6) / 1e6
  console.log(`[exam] 全部报价合计 ${evidence.quotedTotalUsd} 美元，一次上限 ${RUN_CAP_USD}，整场上限 ${TOTAL_CAP_USD}`)
  assertRunWithinCap(evidence.quotedTotalUsd)

  const chargedByModel = new Map()
  for (const take of TAKES) {
    const { composer, price } = await readPrice(win, app, take)
    const row = { take: take.title, model: take.model.name, ...price, startedAt: new Date().toISOString() }
    evidence.takes.push(row)
    const next = nextTakeEstimate(take.model, price.quotedUsd, chargedByModel)
    // 实扣可能高过报价：按着按着这一次或整场要超，后面的就不按。
    if (evidence.spentUsd + next > TOTAL_CAP_USD || evidence.spentUsd - ALREADY_SPENT_USD + next > RUN_CAP_USD) {
      row.skipped = `已花 ${evidence.spentUsd.toFixed(3)} 美元，再拍一条约 ${next.toFixed(3)}，会超过整场 ${TOTAL_CAP_USD} 或一次 ${RUN_CAP_USD}，没拍`
      console.log(`[exam] ${take.title}：${row.skipped}`)
      continue
    }
    const before = paid.readAllowedRequests().length
    const sentNow = () => creates(paid.readAllowedRequests().slice(before))
    const node = await press(win, composer, take, sentNow)
    // 片子一落下先存进证据目录，再做任何核对：后面哪一步出错都丢不掉已经花钱拍出来的。
    if (!paid.rehearsal && landed(node)) {
      const file = fileOf(projectRoot, node.result.url)
      const kept = path.join(walk.outputDir, `${take.file}${path.extname(file) || '.mp4'}`)
      fs.copyFileSync(file, kept)
      row.landed = { file: path.basename(kept) }
    }
    const judged = judgeRequest(sentNow(), take, netLog)
    requests.push({ take: take.title, body: judged.body })
    fs.writeFileSync(path.join(walk.outputDir, 'requests.json'), `${JSON.stringify(requests, null, 2)}\n`)
    if (!paid.rehearsal) {
      row.seconds = Math.round((Date.now() - Date.parse(row.startedAt)) / 1000)
      row.submissions = node?.runs?.length ?? 0
      await walk.snap(`${take.file}-after`)
      let charged
      if (row.landed) {
        charged = chargedUsd(take.model, row, node)
      } else {
        row.failed = `状态 ${node?.status ?? '读不到'}：${String(node?.error ?? '').slice(0, 600)}`
        // 供应商这一条的原话（发出去之后的全部回答）单独落盘：扣没扣钱、为什么拒，看它。
        const replies = paid.readAllowedRequests().slice(before).filter((entry) => entry.kind === 'allowed-response')
        fs.writeFileSync(path.join(walk.outputDir, `${take.file}-vendor-replies.json`), `${JSON.stringify(replies, null, 2)}\n`)
        row.chargedCredits = node?.result?.provenance?.cost?.amount ?? null
        // 开出了任务号就当它扣了；当场拒掉（没有任务号）的不算。
        charged = replies.some((entry) => /task_id/.test(String(entry.text ?? ''))) ? take.model.capUsd : 0
      }
      chargedByModel.set(take.model.wireModel, charged)
      evidence.spentUsd += charged
    }
    // 发出去的内容不对、或提交了不止一次：后面的不按，已经拍出来的照留。
    if ((row.submissions ?? 0) > 1) judged.problems.push(`提交了 ${row.submissions} 次，应恰好 1 次`)
    if (judged.problems.length) throw new Error(`${take.title}：${judged.problems.join('；')}`)
    if (paid.rehearsal) continue
    // 哪一条没回来就停：不改题、不重发，后面的不按，等人看过记录再决定。
    if (row.failed) {
      break
    }
    // 出图那一步到这就完：图已经存好，尺寸和字由看图的人核。
    if (DRAW) continue
    const media = await probeLandedMedia(projectRoot, projectId, node.result.url)
    row.landed = { ...row.landed, seconds: media.probe.durationSeconds ?? null, width: media.probe.width ?? null, height: media.probe.height ?? null }
  }
  // 拍完再排版（新建时画布会为避开重叠挪位置）：给的图一行，几个模型一行并排。
  await win.evaluate((cards) => { for (const { id, position } of cards) window.__nomiCanvasStore.getState().updateNode(id, { position }) }, [
    ...pictureNodes.map((id, index) => ({ id, position: { x: index * 480, y: 0 } })),
    ...TAKES.map((take) => ({ id: take.nodeId, position: { x: take.column * 480, y: 800 } })),
  ])
  await canvasFitView(win, '收尾看全部卡')
  await walk.snap('all-takes')
  await keepProject()
  const lost = evidence.takes.filter((row) => row.failed)
  if (lost.length && evidence.takes.length === 1) throw new Error(`这一场头一条没拍成，后面的没按。原话：${lost[0].failed}`)
  if (lost.length) throw new Error(`${lost.length} 条没拍成（照记，不重拍）：${lost.map((row) => row.take).join('、')}`)
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await keepProject().catch((error) => console.log(`[exam] 项目没留下：${String(error.message).slice(0, 300)}`))
  await paid.finish(failure)
  const report = { ...evidence, finishedAt: new Date().toISOString(), result: failure ? 'failed' : 'passed', error: failure ? String(failure.message ?? failure).slice(0, 600) : null }
  fs.writeFileSync(path.join(walk.outputDir, 'paid-summary.json'), `${JSON.stringify(report, null, 2)}\n`)
  console.table(evidence.takes.map(({ take, printed, quotedUsd, chargedCredits, failed, skipped }) => ({ 哪一条: take, 键上印的: printed, 报价美元: quotedUsd, 真扣点数: chargedCredits ?? '没出片', 没成: failed ?? skipped ?? '' })))
  console.log(`[exam] 实际花了约 ${evidence.spentUsd.toFixed(3)} 美元`)
}
