#!/usr/bin/env node
// 真实用户任务（R13）：接广告片的人把客户甩来的一条片子拖进画布，放三张产品图，说一句「照这个给我的产品拍一条」。
// 从这一句到能导出的成片，他只点头三下（出场的人那张图 → 先拍最难的一镜 → 拍其余几镜），一个字不用再打。
//
// 走通要同时成立，少一样都算没做成：
//   ① 助手自己拆片：没有人去点「拆解」，画布上长出那张拆解表；短片不弹报价；
//   ② 出图、出片要等几分钟，等的是助手不是他：供应商压着不出片的那段时间里，助手没有接着往下做、也没有结束这一轮；
//      一放开它自己接着剪；
//   ③ 每一条有产品的镜头，供应商收到的请求里都带着他给的三张产品图；原片那条视频和它的画面帧一张都没有发出去；
//   ④ 拆解表里每一镜都对得上学的是原片哪一镜；
//   ⑤ 他在对话里那张「片子好了」上按「导出」，磁盘上真有一条片子，长度等于剪出来的长度；
//   ⑥ 他说「第三镜换成白天」：只重拍第三镜；新旧两条摆在一起，他点「换进片子」之前片子里还是旧的那条，点了才换，别的镜头和位置一个不动；
//   ⑦ 他在拆解表里点第一镜的「重拍」挑了另一档：一个字不用打，助手拿那一档只重拍这一镜，他说行，助手换进片子；
//   ⑧ 点头之前表底就写着拍完一共约多少、是哪几笔，按官方价目算；这趟流程加的卡表里都列着，画布边上不再弹「新节点」挡住表；
//   ⑨ 拍完以后「花了」只算点过头的：每一版按它自己点头时的价，挑了另一档还没点头、点了不拍，都不动。
//
// 两个反面都会红：什么都不做（助手只会说「请先点拆解」）过不了 ①；每一步都弹卡、走不到出片过不了点头次数和 ⑤。
// 只有远端供应商是本机回环夹具（零额度）；大脑按剧本出牌，工具、写表、付费卡、画布、剪辑、导出全是真的。
import fs from 'node:fs'
import path from 'node:path'

import { DEFAULT_TIMEOUT_MS, clickOrFail, expect, expectAbsent, proveProbe, waitForVisualQuiescence } from './_assert.mjs'
import { canvasFitView, CANVAS_ZOOM_BAR } from './_shell.mjs'
import { CANVAS_ARRIVAL_HINT_SELECTOR } from './_canvasHit.mjs'
import {
  ASK, FILM_SHOTS, assertWalkLocale, canvasNodes, customerFiles, dropCustomerFiles, filmSeconds, libraryNames, lookAtTable, printedPrices, productAssetIds, readCanvasReceipt, readFilmFrames, readShotNodeIds, walkLocale,
} from './_remakeFilm.mjs'
import { stationTimeout } from './_station-budget.mjs'
import {
  APPROVAL_CARD, CANVAS_PANEL, INTERVENTION_CONFIRM, INTERVENTION_REJECT, USER_BUBBLE, createRuntimeWalk, openCanvas, readProject, sendCanvas,
} from './agent-runtime-walk-support.mjs'
import { draftShotIdsOf, operationIdOf, scriptTurn, standingBackgroundResponders } from './full-walk/brain.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

// 目录里不填自己的价：表上、花钱条上的数都来自入仓的官方价目（和真用户那台一样）。
process.env.NOMI_WALK_UNPRICED_MODEL = '1'

const IMAGE = 'gpt-image-2@apimart'
const VIDEO = 'doubao-seedance-2.0@apimart'
const FPS = 30
/** 供应商 2026-12-27 价目页上 Seedance 2.0 mini 480p 的每秒美元价，1 美元 = 10 积分（和产品里那份快照各记各的：对不上就红）。 */
const CREDITS_PER_SECOND = 0.0181512 * 10
/** 这个模型最短拍 4 秒。 */
const SHOOT_SECONDS = 4
const locale = walkLocale()
const creditsIn = (text) => [...String(text).matchAll(/([\d.]+)\s*(?:积分|credits?)/gi)].map((match) => Number(match[1]))
/** 新片四镜：学原片第几镜、剪成几秒、画面里有没有产品。第四镜是最难的那一镜，先拍它。 */
const SHOTS = [
  { title: '掰开吐司', from: 'fact-1', seconds: 3, prompt: '近景，手掰开一片吐司，断面朝镜头' },
  { title: '拿起牙膏', from: 'fact-3', seconds: 2.5, prompt: '中景，她从台面拿起那支牙膏，盖子朝右。阿慢说：「它会变色？」', product: true },
  { title: '挤出膏体', from: 'fact-5', seconds: 3.5, prompt: '特写，牙膏挤在刷毛上，膏体是蓝色', product: true },
  { title: '蓝变白', from: 'fact-8', seconds: 3, prompt: '特写，刷头在水里转，泡沫由蓝变白，牙膏立在旁边', product: true },
]
const SCRIPT = '# 照着拍的新剧本\n一支会变色的牙膏：刷够时间，泡沫才变白。'

const walk = await createRuntimeWalk('remake-from-film', { generationProvider: 'apimart', trustFixtureOrigin: true, officialAddress: true, locale })
standingBackgroundResponders(walk.fixture)
const reads = readFilmFrames(walk.fixture)
const seen = {}
const promptOf = (record) => String(record.body?.prompt ?? '')
const timelineOf = async (win, projectId) => {
  const { tracks } = (await readProject(win, projectId)).payload.timeline
  return tracks.filter((track) => track.type !== 'audio').flatMap((track) => track.clips)
    .filter((clip) => clip.sourceNodeId).map((clip) => ({ id: clip.id, node: clip.sourceNodeId, start: clip.startFrame, end: clip.endFrame, url: clip.url }))
    .sort((left, right) => left.start - right.start)
}

let failure
try {
  const { win } = await walk.start({ first: true })
  await assertWalkLocale(win, locale)
  const { projectId, projectRoot } = await walk.newProject()
  await openCanvas(win)
  await dropCustomerFiles(win, projectId, customerFiles())
  await waitForVisualQuiescence(win)
  await walk.snap('dropped')

  // 图和片都先压着：助手等得住，才算「不用他回来催」。
  walk.fixture.holdTasks(true)
  const made = scriptTurn(walk.fixture, { label: 'make', marker: ASK, steps: [
    { name: 'look_at_canvas', args: {} },
    { name: 'take_apart_video', args: ({ previous }) => ({ nodeId: readCanvasReceipt(previous).filmNodeId }) },
    { name: 'look_at_canvas', args: ({ previous }) => { seen.takenApart = previous; return {} } },
    // 拆完了才去找产品图：切出来对照的画面不许把它们挤没。
    { name: 'search_media', args: ({ previous }) => { Object.assign(seen, readCanvasReceipt(previous)); return { limit: 20 } } },
    { name: 'write_script', args: ({ previous }) => { seen.library = libraryNames(previous); seen.products = productAssetIds(previous); return { where: 'end', content: SCRIPT } } },
    { name: 'add_anchors', args: () => ({ model: IMAGE, aspectRatio: '9:16', anchors: [
      { kind: 'character', title: '阿慢', prompt: '三十岁，睡衣，头发翘着一撮，正面半身，纯色背景' },
    ] }) },
    { name: 'add_shots', args: ({ previous }) => {
      seen.operationId = operationIdOf(previous)
      ;[seen.person] = draftShotIdsOf(previous)
      return { operationId: seen.operationId, media: 'video', model: VIDEO, variantId: 'mini', aspectRatio: '9:16', options: [{ name: 'resolution', value: '480p' }], filmTableId: seen.tableNodeId, filmNote: '多半在讲成分和证书',
        shots: SHOTS.map((shot) => ({ title: shot.title, prompt: shot.prompt, durationSec: shot.seconds, filmRowIds: [shot.from], anchorIds: [seen.person], ...(shot.product ? { references: seen.products } : {}) })) }
    } },
    { name: 'generate', args: ({ previous }) => { seen.shots = draftShotIdsOf(previous).slice(-SHOTS.length); return { operationId: seen.operationId, shotIds: [seen.person] } } },
    { name: 'check_job', args: () => ({ domain: 'generation', jobId: seen.operationId, untilDone: true }) },
    { name: 'generate', args: ({ previous }) => { seen.afterPictures = previous; return { operationId: seen.operationId, shotIds: [seen.shots[3]] } } },
    { name: 'check_job', args: () => ({ domain: 'generation', jobId: seen.operationId, untilDone: true }) },
    { name: 'generate', args: ({ previous }) => { seen.afterHardest = previous; return { operationId: seen.operationId, shotIds: seen.shots.slice(0, 3) } } },
    { name: 'check_job', args: () => ({ domain: 'generation', jobId: seen.operationId, untilDone: true }) },
    { name: 'look_at_canvas', args: ({ previous }) => { seen.afterRest = previous; return {} } },
    { name: 'add_clips', args: ({ previous }) => { seen.read = readShotNodeIds(previous, seen.shots); return { clips: SHOTS.map((shot, index) => ({ sourceId: seen.read[index], sourceEndFrame: shot.seconds * FPS })) } } },
    { name: 'add_texts', args: () => ({ texts: [{ text: '刷够了，它才变白。', startFrame: 270, endFrame: 345, style: 'caption' }] }) },
    { name: 'preview_timeline', args: {} },
    { text: '片子好了。' },
  ] })
  await sendCanvas(win, ASK)

  // ① 他什么都没点，拆解表自己长出来。刚发出的产品图引用标签不能标成「已删除」。
  await made.arrivals[3]
  await expect(win.locator(`${CANVAS_PANEL} ${USER_BUBBLE}`).first(), '刚发出的产品图还在画布上，不许标已删除').not.toContainText(uiText(locale, 'nodePointer.deleted'))
  expect(reads.hits, `${FILM_SHOTS} 镜一镜读一次`).toBe(FILM_SHOTS)
  await made.arrivals[4]
  expect(seen.rowIds, '助手读得到拆出来的每一行').toHaveLength(FILM_SHOTS)
  await made.arrivals[5]
  expect(seen.library, '素材库里只有他自己放的一条片子和三张产品图').toHaveLength(4)
  expect(seen.products, '三张产品图都点得到').toHaveLength(3)
  // 从写新稿起一直盯着画布边：弹过一次就记一次，哪怕一闪就没。这会儿拆解表还在屏幕外，边上本来就有一颗指着它（单个的那句，不带数）。
  await win.evaluate((selector) => {
    const seenHints = window.__remakeArrivalHints = []
    const note = () => { for (const hint of document.querySelectorAll(selector)) seenHints.push(hint.textContent ?? '') }
    note()
    new MutationObserver(note).observe(document.body, { childList: true, subtree: true })
  }, CANVAS_ARRIVAL_HINT_SELECTOR)

  // 三下点头。每一下之前：供应商还没收到这一批；点完它才收到。
  const card = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}[data-kind="spend"]`)
  let nods = 0
  let cardSeen
  const asking = (button) => new RegExp(`^${button.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · .*\\d`)
  const nod = async (label, button) => {
    await expect(card, `${label}：付费卡在对话里等他`).toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
    await expect(card.locator(INTERVENTION_CONFIRM), `${label}：按钮写清按下去拍的是哪几镜、大概多少钱`).toHaveAccessibleName(asking(button), { timeout: stationTimeout({ operations: 2 }) })
    cardSeen = await proveProbe(card, label)
    await waitForVisualQuiescence(win)
    await walk.snap(label)
    const said = { prices: await printedPrices(card.locator(INTERVENTION_CONFIRM)), text: await card.innerText() }
    await clickOrFail(card.locator(INTERVENTION_CONFIRM), label, { noWaitAfter: true })
    nods += 1
    return said
  }

  await made.arrivals[7]
  expect(seen.shots, '四镜都写进了草稿').toHaveLength(SHOTS.length)
  // 他正对着拆解表看新写的几镜。画布自己不许动，这里替他把表凑近一次，后面的对照图都是这个位置。
  const hints = () => win.evaluate(() => window.__remakeArrivalHints.splice(0))
  const tableOnly = ['right', 'left', 'up', 'down'].map((side) => uiText(locale, `generationCommon.canvas.arrival.one.${side}`))
  expect((await hints()).filter((text) => !tableOnly.includes(text)), '新写的几张卡没算进那颗提示里').toEqual([])
  const planned = await lookAtTable(win, seen.tableNodeId)
  await hints()
  // ⑧ 一笔一笔加得起来；四镜那一笔按每秒价算得出来。带着参考图出人物图，官方价目没公开参考图怎么计费，所以写「至少」。
  const cost = planned.locator('[data-testid="remade-cost"]')
  const remadeWords = (key, values) => uiTextWith(locale, `shotTable.remade.${key}`, values)
  for (const words of [remadeWords('wholeAtLeast', { price: '' }), remadeWords('costReading'), remadeWords('costReferences'), remadeWords('costShots', { count: SHOTS.length }), `${remadeWords('costVoices')} ${remadeWords('costVoicesIncluded')}`, `${remadeWords('costCaptions')} ${remadeWords('costCaptionsLocal')}`]) {
    await expect(cost, '表底写着拍完一共约多少，是哪几笔').toContainText(words, { timeout: stationTimeout({ operations: 2 }) })
  }
  await expect(cost, '不用往下滚就看得见').toBeInViewport({ ratio: 1 })
  walk.report.cost = (await cost.innerText()).replace(/\s+/g, ' ')
  expect(walk.report.cost, '数字和前面的字之间有空格').toContain(remadeWords('wholeAtLeast', { price: '' }))
  const [whole, ...parts] = (await printedPrices(cost)).map((price) => price.amount)
  expect(parts, `拆片、参考图、${SHOTS.length} 镜各一笔`).toHaveLength(3)
  expect(Math.abs(parts.reduce((sum, part) => sum + part, 0) - whole), '几笔加起来就是总数').toBeLessThan(0.03)
  expect(parts[2]).toBeCloseTo(SHOTS.length * SHOOT_SECONDS * CREDITS_PER_SECOND, 2)
  // 表正对着他，画布边上没有一颗「新节点」压在上面。
  const arrivals = win.locator(CANVAS_ARRIVAL_HINT_SELECTOR)
  const canvasAlive = await proveProbe(win.locator(CANVAS_ZOOM_BAR), '画布的浮层都在')
  await expectAbsent(arrivals, { provenBy: canvasAlive, message: '新加的卡表里都列着，不再提示' })
  await nod('nod-1-person', uiText(locale, 'shotTable.remade.makePicture'))
  await expect.poll(() => walk.fixture.images.length, { message: '只出人的那一张，产品不另外画', timeout: DEFAULT_TIMEOUT_MS }).toBe(1)

  // ② 供应商压着：查了好几次，助手还停在「等」那一步，没有接着往下走。
  const turnsSoFar = async () => walk.fixture.requests.length
  await made.arrivals[8]
  const waitingAt = await turnsSoFar()
  const firstTask = walk.fixture.images[0].taskId
  const pollsBefore = walk.fixture.taskPolls(firstTask)
  await expect.poll(() => walk.fixture.taskPolls(firstTask), { message: '图还没出，宿主一直在问', timeout: stationTimeout({ operations: 2 }) }).toBeGreaterThan(pollsBefore + 2)
  expect(await turnsSoFar(), '等图的时候助手没有往下走，也没有结束这一轮').toBe(waitingAt)
  await walk.snap('waiting-for-the-picture')
  walk.fixture.holdTasks(false)

  await made.arrivals[9]
  expect(seen.afterPictures, '等到的那次读说得出哪张好了').toContain(seen.person)
  await expect(card, '先拍最难的那一镜，用最便宜的那一档').toContainText('480p', { timeout: stationTimeout({ operations: 2 }) })
  const pictures = win.locator(`${CANVAS_PANEL} [data-v4-block="remake-pictures"]`)
  await expect(pictures.locator('img'), '人画好了：对话里放大给他认，三张产品图跟在下面').toHaveCount(4)
  await expect(pictures).toContainText('阿慢')
  await expect.poll(async () => creditsIn(await card.innerText()), { message: '按钮上面写着不满意再拍这一镜要多少', timeout: stationTimeout({ operations: 2 }) }).toContain(Number((SHOOT_SECONDS * CREDITS_PER_SECOND).toFixed(2)))
  await nod('nod-2-hardest-shot', remadeWords('shootShot', { shot: 4 }))
  await expect.poll(() => walk.fixture.videos.length, { message: '先只拍最难的那一镜', timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  expect(promptOf(walk.fixture.videos[0])).toContain('泡沫由蓝变白')
  await made.arrivals[10]
  const waitingForVideo = await turnsSoFar()
  await expect.poll(() => walk.fixture.videoTaskPolls()[0] ?? 0, { message: '片还没出，宿主一直在问', timeout: stationTimeout({ operations: 2 }) }).toBeGreaterThan(2)
  expect(await turnsSoFar(), '等片的时候助手没有往下走').toBe(waitingForVideo)
  walk.fixture.releaseVideos()

  await made.arrivals[11]
  const take = win.locator(`${CANVAS_PANEL} [data-v4-block="remake-take"]`)
  await expect(take, '最难的那一镜拍好了，当场放给他看').toContainText(remadeWords('shotNumber', { shot: 4 }))
  await expect(take, '不用往上翻，眼前就是').toBeInViewport()
  await expect(pictures, '人物图还在它自己那一回，没被后一回顶掉').toHaveCount(1)
  await nod('nod-3-the-rest', remadeWords('shootRest', { count: SHOTS.length - 1 }))
  await expect.poll(() => walk.fixture.videos.length, { message: '其余三镜一次拍完，最难那一镜不再拍', timeout: DEFAULT_TIMEOUT_MS }).toBe(SHOTS.length)

  // 四镜都落在画布上，每一镜记着学的是原片哪一镜。
  const filmed = async () => (await canvasNodes(win, projectId)).filter((node) => node.kind === 'video' && node.meta?.learnedFrom)
  await expect.poll(async () => (await filmed()).filter((node) => node.result?.url).length, { timeout: stationTimeout({ operations: 4 }) }).toBe(SHOTS.length)
  const newShots = await filmed()
  seen.nodeIds = SHOTS.map((shot) => newShots.find((node) => node.meta.learnedFrom.rowIds?.[0] === shot.from)?.id)
  expect(seen.nodeIds.every(Boolean), '④ 四镜都对得上原片那一镜').toBe(true)
  await made.arrivals[14]
  expect(seen.read, '助手从画布上认出的就是这四镜').toEqual(seen.nodeIds)

  await made.done
  expect(nods, '从那一句话到成片，他一共点了三下').toBe(3)
  await expectAbsent(card, { provenBy: cardSeen, message: '片子好了，没有卡还在等他' })

  // ③ 产品镜头每一镜都带着三张产品图；原片和它的帧一张没发。
  const sent = walk.fixture.videos.map((record) => ({ prompt: promptOf(record), body: JSON.stringify(record.body) }))
  walk.report.videoRequests = walk.fixture.videos.map((record) => record.body)
  expect(walk.fixture.videos.map((record) => record.body?.resolution), '卡上写几档，就按几档拍').toEqual(SHOTS.map(() => '480p'))
  const uploaded = walk.fixture.uploads.flatMap((record) => record.uploadFileNames)
  walk.report.uploadedFiles = uploaded
  const cutFrames = fs.readdirSync(path.join(projectRoot, '.nomi', 'cache', 'film-frames'))
  expect(cutFrames.length, '每一镜的画面都还在盘上，没有后一张把前一张清掉').toBeGreaterThanOrEqual(FILM_SHOTS)
  expect(uploaded.filter((name) => /fastcut/.test(name) || cutFrames.includes(name)), '原片和它的画面没有发给供应商').toEqual([])
  for (const shot of SHOTS) {
    const request = sent.find((record) => record.prompt.includes(shot.prompt.slice(0, 12)))
    expect(request, `${shot.title} 发出去了`).toBeTruthy()
    const pictures = new Set(request.body.match(/https?:\/\/[^"]+\.(?:jpg|png)/g) ?? [])
    expect(pictures.size, `${shot.title}：人 1 张${shot.product ? ' + 产品 3 张' : ''}`).toBe(shot.product ? 4 : 1)
  }

  // 剧本写第二镜 2.5 秒，模型最短拍 4 秒：照 4 秒拍，剧本和片子里都还是 2.5 秒。
  expect(walk.fixture.videos.map((record) => record.body?.duration), '拍的秒数是模型收得下的整数').toEqual(SHOTS.map(() => 4))
  await canvasFitView(win, '退远看整张画布')
  await waitForVisualQuiescence(win)
  expect(await hints(), '他正对着表：从点第一次头到成片，画布边一次都没提示过').toEqual([])
  await walk.snap('whole-canvas')
  walk.report.groups = (await readProject(win, projectId)).payload.generationCanvas.groups
  walk.report.cards = (await canvasNodes(win, projectId)).map(({ id, kind, position, size, meta }) => ({ id, kind, position, size, aspect: meta?.aspectRatio, plan: meta?.materializationOperationId }))
  const table = await lookAtTable(win, seen.tableNodeId)
  const seconds = SHOTS.reduce((sum, shot) => sum + shot.seconds, 0)
  await expect(table.locator('[data-testid="shot-table-remade-total"]'), '表头那句和片子一样长').toHaveText(remadeWords('total', { count: SHOTS.length, duration: seconds }))
  await expect(table.locator('[data-remade-row]')).toHaveCount(SHOTS.length)
  await walk.snap('film-done-canvas')
  // ⑨ 供应商没回真扣多少：表底「花了」按他每次点头时键上那个价加。换档、还没点头、点了不拍，都一分不动。
  walk.report.spent = {}
  const spentWhen = async (when) => {
    const line = (await lookAtTable(win, seen.tableNodeId)).locator('[data-testid="remade-cost"]')
    const spent = { words: (await line.innerText()).replace(/\s+/g, ' '), whole: (await printedPrices(line))[0].amount }
    walk.report.spent[when] = spent
    return spent
  }
  const filmCost = await spentWhen('四镜拍完')
  expect(filmCost.words, '拍完了，说的是花了').toContain(remadeWords('spentAtLeast', { price: '' }))

  // ⑤ 他自己按「导出」。
  const cut = await timelineOf(win, projectId)
  expect(cut.map((clip) => clip.node), '四镜按剧本的次序排好').toEqual(seen.nodeIds)
  const filmCard = win.locator(`${CANVAS_PANEL} [data-v4-block="remake-film"]`)
  await expect(filmCard, '片子剪好了，对话里给他导出和去改的门').toContainText(remadeWords('filmFacts', { count: SHOTS.length, aspect: '9:16' }))
  // 预览页这时还没打开过：点了得自己打开、接着导，不用他再按一遍。
  await clickOrFail(filmCard.getByRole('button', { name: remadeWords('exportFilm') }), '对话里那张「片子好了」上的导出')
  await expect(win.locator('.workbench-preview-player__stage').first()).toBeVisible({ timeout: stationTimeout() })
  const exportsDir = path.join(projectRoot, 'exports')
  const films = () => (fs.existsSync(exportsDir) ? fs.readdirSync(exportsDir).filter((file) => file.endsWith('.mp4')) : [])
  await expect.poll(() => films().length, { message: '磁盘上有一条成片', timeout: stationTimeout({ operations: 8 }) }).toBe(1)
  expect(Math.abs(filmSeconds(path.join(exportsDir, films()[0])) - seconds), `成片 ${seconds} 秒`).toBeLessThan(0.3)
  walk.report.film = path.join(exportsDir, films()[0])
  await waitForVisualQuiescence(win)
  await walk.snap('film-done-preview')

  // ⑥ 「第三镜换成白天」：只动第三镜；他点了才换进片子。
  await openCanvas(win)
  const others = (nodes) => nodes.filter((node) => node.id !== seen.nodeIds[2]).map((node) => [node.id, node.prompt, node.result?.url])
  const before = others(await filmed())
  const day = '特写，白天，窗光里牙膏挤在刷毛上，膏体是蓝色'
  const again = scriptTurn(walk.fixture, { label: 'again', marker: '第三镜换成白天', steps: [
    { name: 'update_shots', args: () => ({ operationId: seen.operationId, items: [{ shotId: seen.shots[2], prompt: day }] }) },
    { name: 'generate', args: () => ({ operationId: seen.operationId, shotIds: [seen.shots[2]], anotherTake: true }) },
    { name: 'check_job', args: () => ({ domain: 'generation', jobId: seen.operationId, untilDone: true }) },
    { text: '第 3 镜的新一条好了。原来那条还在，你点了才换。' },
  ] })
  await sendCanvas(win, '第三镜换成白天')
  await nod('nod-again-third-shot', remadeWords('reshootShot', { shot: 3 }))
  await again.done
  expect(walk.fixture.videos.slice(SHOTS.length).map(promptOf), '只重拍第三镜').toEqual([expect.stringContaining('白天')])
  const remade = async () => (await filmed()).find((node) => node.id === seen.nodeIds[2])
  await expect.poll(async () => (await remade()).prompt, { timeout: DEFAULT_TIMEOUT_MS }).toContain('白天')
  expect(others(await filmed()), '别的镜头一个字没动').toEqual(before)
  expect(await timelineOf(win, projectId), '他点头之前，片子里还是旧的那条').toEqual(cut)

  const pick = win.locator(`${CANVAS_PANEL} [data-v4-block="remake-take"][data-picking="true"]`)
  await expect(pick, '新旧两条摆在一起让他挑').toContainText(uiText(locale, 'shotTable.remade.inFilmNow'))
  await expect(pick, '就在他说这句话的下面').toBeInViewport()
  await waitForVisualQuiescence(win)
  await walk.snap('pick-between-two')
  const thirdAgain = await spentWhen('第三镜原档重拍一次')
  expect(thirdAgain.whole - filmCost.whole, '多出来的就是这一镜的价').toBeCloseTo(SHOOT_SECONDS * CREDITS_PER_SECOND, 1)
  const onlySwapped = async (which) => {
    await expect.poll(async () => (await timelineOf(win, projectId))[which].url, { message: '他说了行，片子里换成新的那条', timeout: DEFAULT_TIMEOUT_MS }).not.toBe(cut[which].url)
    const after = await timelineOf(win, projectId)
    expect(after.map(({ start, end }) => [start, end]), '每一镜的位置和长短都没动').toEqual(cut.map(({ start, end }) => [start, end]))
    expect(after.filter((_, index) => index !== which), '别的镜还是原来那几条').toEqual(cut.filter((_, index) => index !== which))
    cut[which] = after[which]
  }
  await clickOrFail(pick.getByRole('button', { name: uiText(locale, 'shotTable.remade.putInFilm') }), '挑新的那条')
  await onlySwapped(2)

  // ⑦ 在表里那一镜上点「重拍」，挑另一档：替他把话说给助手。
  const other = win.getByRole('menuitemradio', { name: /Fast/ }).first()
  const openReshoot = async (which) => {
    const row = (await lookAtTable(win, seen.tableNodeId)).locator(`[data-remade-row="${seen.nodeIds[which]}"]`)
    await clickOrFail(row.locator('[data-testid="remade-reshoot"]'), `第 ${which + 1} 镜的重拍`)
    await expect(other).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  }
  // 第二镜先挑了另一档，看了价又不拍了。
  const second = scriptTurn(walk.fixture, { label: 'second', marker: remadeWords('reshootShot', { shot: 2 }), steps: [
    { name: 'update_shots', args: () => ({ operationId: seen.operationId, items: [{ shotId: seen.shots[1], variantId: 'fast', options: [{ name: 'resolution', value: '720p' }] }] }) },
    { name: 'generate', args: () => ({ operationId: seen.operationId, shotIds: [seen.shots[1]], anotherTake: true }) },
    { text: '好，这一镜先不拍。' },
  ] })
  await openReshoot(1)
  await clickOrFail(other, '第二镜换一档重拍')
  await expect(card.locator(INTERVENTION_CONFIRM), '付费卡问的是第二镜').toHaveAccessibleName(asking(remadeWords('reshootShot', { shot: 2 })), { timeout: stationTimeout({ operations: 2 }) })
  expect((await spentWhen('第二镜换了档、还没点头')).words).toBe(thirdAgain.words)
  await walk.snap('second-shot-not-agreed')
  await clickOrFail(card.locator(INTERVENTION_REJECT), '第二镜先不拍')
  await second.done
  await expectAbsent(card, { provenBy: cardSeen, message: '不拍了，卡收走' })
  expect((await spentWhen('第二镜点了不拍')).words).toBe(thirdAgain.words)
  await walk.snap('second-shot-cancelled')

  await openReshoot(0)
  walk.report.reshootMenu = await win.getByRole('menuitemradio').allInnerTexts()
  expect(await printedPrices(win.getByRole('menuitemradio')), '每一档都写着大约多少钱').toHaveLength(walk.report.reshootMenu.length)
  const picked = await printedPrices(other)
  await waitForVisualQuiescence(win)
  await walk.snap('reshoot-menu')
  const clearer = scriptTurn(walk.fixture, { label: 'clearer', marker: remadeWords('reshootShot', { shot: 1 }), steps: [
    { name: 'update_shots', args: () => ({ operationId: seen.operationId, items: [{ shotId: seen.shots[0], variantId: 'fast', options: [{ name: 'resolution', value: '720p' }] }] }) },
    { name: 'generate', args: () => ({ operationId: seen.operationId, shotIds: [seen.shots[0]], anotherTake: true }) },
    { name: 'check_job', args: () => ({ domain: 'generation', jobId: seen.operationId, untilDone: true }) },
    { text: '第 1 镜的新一条好了。原来那条还在，你点了才换。' },
  ] })
  await clickOrFail(other, '换一档重拍')
  await expect(card.locator(INTERVENTION_CONFIRM)).toHaveAccessibleName(asking(remadeWords('reshootShot', { shot: 1 })), { timeout: stationTimeout({ operations: 2 }) })
  expect((await spentWhen('第一镜换了档、还没点头')).words).toBe(thirdAgain.words)
  const asked = await nod('nod-again-first-shot', remadeWords('reshootShot', { shot: 1 }))
  expect(asked.prices, '条上按钮写的就是菜单里那一档的价').toEqual(picked)
  // 供应商最短拍 4 秒，这一镜就要 4 秒；节点上旧的那条片子是 5 秒，条上不能写它。
  expect(asked.text, '写的是这次要拍几秒').toMatch(/(?<!\d)4s/)
  await clearer.done
  const firstAgain = await spentWhen('第一镜点头换档重拍')
  const agreed = asked.prices[0].amount
  expect(firstAgain.whole - thirdAgain.whole, '多出来的就是点头时键上那个价').toBeCloseTo(agreed, 1)
  expect(agreed, '另一档比原来那档贵').toBeGreaterThan(SHOOT_SECONDS * CREDITS_PER_SECOND)
  expect(walk.fixture.videos.slice(SHOTS.length + 1).map(promptOf), '只重拍第一镜，提示词没动').toEqual([expect.stringContaining(SHOTS[0].prompt)])
  expect(walk.fixture.videos.at(-1).body.model, '用的是他挑的那一档').not.toBe(walk.fixture.videos[0].body.model)
  const swap = scriptTurn(walk.fixture, { label: 'swap', marker: '行，换上', steps: [
    { name: 'read_timeline', args: {} },
    { name: 'swap_clip_media', args: () => ({ clipId: cut[0].id, sourceId: seen.nodeIds[0] }) },
    { text: '换好了，别的镜没动。' },
  ] })
  await sendCanvas(win, '行，换上')
  await swap.done
  await onlySwapped(0)
  await waitForVisualQuiescence(win)
  await walk.snap('both-swapped')

  walk.report.verified = ['the-assistant-takes-the-film-apart-itself', 'it-waits-for-the-pictures-and-clips', 'every-product-shot-carries-the-product-pictures',
    'three-nods-one-sentence-one-film', 'export-from-the-chat', 'only-the-named-shot-is-remade-and-swapped-after-his-yes', 'reshoot-from-the-table-without-typing', 'the-whole-price-is-on-the-table-and-nothing-covers-it']
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  walk.fixture.holdTasks(false)
  walk.fixture.releaseVideos()
  walk.report.seen = { ...seen, takenApart: String(seen.takenApart ?? '').slice(0, 600) }
  await walk.finish(failure)
}
