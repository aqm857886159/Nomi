#!/usr/bin/env node
// 真付费 · 客户甩来一条片子、三张产品图，说一句「照这个给我的产品拍一条」，真模型自己走到成片。
//
//   pnpm run build
//   NOMI_PAID_REHEARSAL=no-key node tests/ux/agent-remake-from-film-real.paid.mjs      免费演练：摆现场、发那句话，走到第一次问大脑就停
//   NOMI_SPEND_OK=1 NOMI_REMAKE_FILM=<片子> NOMI_REMAKE_PRODUCTS=<图,图,图> node tests/ux/agent-remake-from-film-real.paid.mjs
//
// 可选：NOMI_REMAKE_ASK（他说的那一句）、NOMI_REMAKE_SECONDS（只用片子的头几秒）、NOMI_REMAKE_CAP_USD（整趟上限，缺省 1 美元）、
//       NOMI_REMAKE_STOP_BEFORE_SPEND=1（走到第一张要出图 / 出片的卡就停，不按；只花读图、听对白和助手说话的钱）、
//       NOMI_REMAKE_ANSWERS（反问里没选项的题依次回的话，「|」隔开）。
//
// 走查 `agent-remake-from-film.walk.mjs` 里助手每一步说什么是写好的，工具、付费卡、剪辑、导出是真的；真模型会不会照技能写的次序自己走，
// 只有这一条答得了。谁来点头见 `_remakeDrive.mjs`：它停一次就截一张图、点一次头；整条约价加上助手花掉的超过上限，停在卡上不按。
// 花的钱：读图一镜一次、听一次对白、人物图一两张、每镜一条 480p、助手自己的文字费。
// 量的是（全写进 report.json，不拿「没红」当好）：自己拆了没有、几次点头、几镜带着来处、产品镜带没带产品图、先拍的是不是一镜、成片在不在。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { require as tsxRequire } from 'tsx/cjs/api'

import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { clickOrFail, expect, waitForVisualQuiescence } from './_assert.mjs'
import { openPaidWalk, readProductionRuns, spendReceipt } from './_paidRun.mjs'
import { driveRemake } from './_remakeDrive.mjs'
import { ASK, canvasNodes, customerFiles, dropCustomerFiles, filmSeconds, lookAtTable } from './_remakeFilm.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'
import { CANVAS_PANEL, chooseAssistantModel, openCanvas, sendCanvas } from './agent-runtime-walk-support.mjs'

const textCatalog = tsxRequire('../../electron/catalog/apimartTexts.ts', import.meta.url)
/** 新装的人默认用的那一个大脑（从产品读，默认换了这里跟着换）；要试别的，NOMI_REAL_BRAIN 写型号。 */
const BRAIN = { vendorKey: 'apimart', modelKey: process.env.NOMI_REAL_BRAIN || textCatalog.APIMART_FRESH_DEFAULT_TEXT_MODEL }
const STOP_BEFORE_SPEND = process.env.NOMI_REMAKE_STOP_BEFORE_SPEND === '1'
/** 大脑、读图（拆片）、人物图、拍镜头、听对白：这一条片子要用到的都在这里，别的一律停用。 */
const MODELS = [BRAIN.modelKey, 'gemini-3.8-flash', 'gpt-image-2', 'doubao-seedance-2.0', 'whisper-1'].map((modelKey) => ({ vendorKey: BRAIN.vendorKey, modelKey }))
const CAP_USD = Number(process.env.NOMI_REMAKE_CAP_USD || 1)
/** 它停下来等人说话时，一个放心的人会回的几句。 */
const REPLIES = ['行，就照这个来，接着做', '可以，接着往下做，做到能导出为止', '好，把剩下的做完']
const ANSWERS = String(process.env.NOMI_REMAKE_ANSWERS ?? '').split('|').map((words) => words.trim()).filter(Boolean)

/** 他手里的片子和产品图；演练没给就用仓库里登记过的真素材。 */
function hisFiles() {
  const film = process.env.NOMI_REMAKE_FILM
  if (!film) return customerFiles()
  const products = String(process.env.NOMI_REMAKE_PRODUCTS ?? '').split(',').map((file) => file.trim()).filter(Boolean)
  for (const file of [film, ...products]) if (!path.isAbsolute(file) || !fs.existsSync(file)) throw new Error(`找不到这个文件（一分钱没花）：${file}`)
  if (!products.length) throw new Error('NOMI_REMAKE_PRODUCTS 要给产品图，逗号隔开（一分钱没花）')
  const seconds = Number(process.env.NOMI_REMAKE_SECONDS || 0)
  const dir = makeTempDir('nomi-remake-real-')
  // 他拖进来的产品图叫什么不重要，走查认图只认这个开头。
  const named = products.map((file, index) => { const to = path.join(dir, `product-${index + 1}${path.extname(file)}`); fs.copyFileSync(file, to); return to })
  if (!seconds) return { film, products: named }
  const cut = path.join(dir, 'film.mp4')
  const made = spawnSync(createRequire(import.meta.url)('ffmpeg-static'), ['-v', 'error', '-y', '-i', film, '-t', String(seconds), '-c:v', 'libx264', '-crf', '20', '-c:a', 'aac', cut])
  if (made.status !== 0) throw new Error(`截头 ${seconds} 秒失败（一分钱没花）：${String(made.stderr).slice(0, 300)}`)
  return { film: cut, products: named }
}

/** 全程录像：窗口在屏幕外、系统录屏拍不到，每秒截一帧，收尾按真实间隔拼成一条。 */
function recordWindow(win, outputDir) {
  const dir = path.join(outputDir, 'frames')
  fs.mkdirSync(dir, { recursive: true })
  const frames = []
  let on = true
  const loop = (async () => {
    while (on) {
      const at = Date.now()
      const file = path.join(dir, `f-${String(frames.length).padStart(5, '0')}.jpg`)
      try { await win.screenshot({ path: file, type: 'jpeg', quality: 60 }); frames.push({ file, at }) } catch { /* 窗口正在换页或已经关了：缺这一帧 */ }
      await new Promise((resolve) => setTimeout(resolve, Math.max(100, 1_000 - (Date.now() - at))))
    }
  })()
  return async () => {
    on = false
    await loop
    if (!frames.length) return null
    const list = path.join(dir, 'list.txt')
    fs.writeFileSync(list, frames.map((frame, index) => `file '${frame.file}'\nduration ${((frames[index + 1]?.at ?? frame.at + 1_000) - frame.at) / 1_000}`).join('\n'))
    const film = path.join(outputDir, 'walk.mp4')
    const made = spawnSync(createRequire(import.meta.url)('ffmpeg-static'), ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '30', film])
    if (made.status !== 0) return null
    fs.rmSync(dir, { recursive: true, force: true })
    return film
  }
}

const pricing = textCatalog.APIMART_TEXT_MODELS.find((row) => row.modelKey === BRAIN.modelKey)?.tokenPricing
if (!pricing) throw new Error(`${BRAIN.modelKey} 没有单价，算不出助手花了多少（一分钱没花）`)
const files = hisFiles()
const paid = await openPaidWalk('agent-remake-from-film-real.paid.mjs', 'agent-remake-from-film-real', MODELS, { hostedUploads: true })
const { walk } = paid
let failure
let stopRecording
let balanceUsd
try {
  const { win } = await walk.start({ first: true })
  stopRecording = recordWindow(win, walk.report.outputDir)
  const { projectId, projectRoot } = await walk.newProject()
  await openCanvas(win)
  await chooseAssistantModel(win, paid.label(BRAIN.vendorKey, BRAIN.modelKey), CANVAS_PANEL)
  await dropCustomerFiles(win, projectId, files)
  await waitForVisualQuiescence(win)
  await walk.snap('dropped')
  /** 助手自己的文字费：转录里每条回复的用量乘目录单价。 */
  const brainUsd = () => {
    const { text } = spendReceipt(projectRoot)
    return ((text?.input ?? 0) * pricing.inputPerMTokUsd + (text?.output ?? 0) * pricing.outputPerMTokUsd + (text?.cacheRead ?? 0) * (pricing.cacheReadPerMTokUsd ?? pricing.inputPerMTokUsd)) / 1e6
  }

  const ask = process.env.NOMI_REMAKE_ASK || ASK
  // 账户余额（只读、不花钱）：跑前跑后各记一次，走坏了也记。同一把钥匙别处同时在花时，差值只能当上限。
  balanceUsd = () => win.evaluate((vendorKey) => window.nomiDesktop.onboarding.vendorAccountBalance({ vendorKey }), BRAIN.vendorKey).then((row) => row?.remainUsd ?? null).catch(() => null)
  walk.report.balanceUsd = { before: await balanceUsd() }
  console.log(`[照着拍] 跑前余额 ${walk.report.balanceUsd.before} 美元`)
  await sendCanvas(win, ask)
  const drive = await driveRemake(win, { projectId, snap: walk.snap, capUsd: CAP_USD, brainUsd, replies: REPLIES, answers: ANSWERS, stopTimeout: stationTimeout({ turns: 3 }), stopBeforeSpend: STOP_BEFORE_SPEND })

  const nodes = await canvasNodes(win, projectId)
  const shots = nodes.filter((node) => node.meta?.learnedFrom)
  const calls = readLaneTranscripts(projectRoot).flatMap(laneMessages)
    .flatMap((message) => (Array.isArray(message.content) ? message.content : [])).filter((part) => part.type === 'toolCall').map((part) => part.name)
  walk.report.remake = {
    ask, brain: BRAIN.modelKey, film: path.basename(files.film), ended: drive.ended, steps: drive.steps, calls, brainUsd: Number(brainUsd().toFixed(4)),
    nods: drive.steps.filter((step) => step.kind === 'spend' && step.button && !step.notPressed).map((step) => step.button),
    shots: shots.map((node) => ({ title: node.title, from: node.meta.learnedFrom.rowIds, prompt: node.prompt, resolution: node.meta?.resolution, done: Boolean(node.result?.url) })),
  }
  const table = nodes.find((node) => node.kind === 'shot_table')
  if (table) { await lookAtTable(win, table.id); walk.report.remake.table = await walk.snap('table-at-the-end') }

  if (drive.ended === 'film') {
    await clickOrFail(win.locator(`${CANVAS_PANEL} [data-v4-block="remake-film"]`).last().getByRole('button', { name: '导出' }), '对话里「片子好了」上的导出')
    const exportsDir = path.join(projectRoot, 'exports')
    const films = () => (fs.existsSync(exportsDir) ? fs.readdirSync(exportsDir).filter((file) => file.endsWith('.mp4')) : [])
    await expect.poll(() => films().length, { message: '磁盘上有一条成片', timeout: stationTimeout({ operations: 12 }) }).toBeGreaterThan(0)
    const film = path.join(walk.outputDir, 'film.mp4')
    fs.copyFileSync(path.join(exportsDir, films()[0]), film)
    Object.assign(walk.report.remake, { film, seconds: filmSeconds(film) })
  }
  fs.writeFileSync(path.join(walk.outputDir, 'runs.json'), JSON.stringify(readProductionRuns(projectRoot), null, 2))
  fs.writeFileSync(path.join(walk.outputDir, 'remake.json'), JSON.stringify(walk.report.remake, null, 2))
  console.log(`[照着拍] 停在：${drive.ended}；点头 ${walk.report.remake.nods.length} 次；${shots.length} 镜；助手文字费约 ${walk.report.remake.brainUsd} 美元；证据 ${walk.outputDir}`)
  expect(calls, '助手自己去拆的').toContain('take_apart_video')
  expect(shots.length, '新写的镜都记着学的是原片哪一镜').toBeGreaterThan(0)
  expect(drive.ended, STOP_BEFORE_SPEND ? '停在第一张花钱的卡上' : '走到成片').toBe(STOP_BEFORE_SPEND ? 'stopped-before-spend' : 'film')
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  // 隔离副本收尾要整个删掉；花钱拍出来的每一条、项目文件都先拷出来，走坏了也一样。
  const { projectRoot, outputDir } = walk.report
  if (walk.report.balanceUsd) {
    walk.report.balanceUsd.after = await balanceUsd()
    console.log(`[照着拍] 跑后余额 ${walk.report.balanceUsd.after} 美元`)
  }
  const recorded = await stopRecording?.()
  if (recorded) console.log(`[照着拍] 录像 ${recorded}`)
  if (projectRoot && fs.existsSync(projectRoot)) fs.cpSync(projectRoot, path.join(outputDir, 'project'), { recursive: true })
  await paid.finish(failure)
}
