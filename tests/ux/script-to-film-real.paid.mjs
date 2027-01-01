#!/usr/bin/env node
// 真实付费走查 · 从贴剧本到导出能播的 MP4（全程只点界面上的按钮）。
//
//   免费演练（一分钱不花，默认带参考卡 + 不带参考卡两种形态各跑一遍；可设 NOMI_REHEARSAL_VARIANT=with-anchor|no-anchor 单跑一种）：
//     NOMI_PAID_REHEARSAL=no-key node tests/ux/script-to-film-real.paid.mjs
//
//   真付费（走 openPaidWalk 现成的真实资料 / env-key 路；整场硬上限 $0.60 写死，只能往下压）：
//     NOMI_SPEND_OK=1 node tests/ux/script-to-film-real.paid.mjs [--packaged /abs/path/to/Nomi]
//
// 模型与预算：
//   · 助手大脑：APIMart / DeepSeek V4 Pro（deepseek-v4-pro）
//   · 图片（最多 6 张 = 3 张首帧 + 最多 3 张参考卡）：APIMart / GPT Image 2（gpt-image-2，1K，公开价 $0.0085/张）
//   · 视频（最多 3 条）：APIMart / Seedance 2.0 Mini（doubao-seedance-2.0 mini 档，480p，最短 4 秒，公开价 $0.0181512/秒）
//   · 弹窗里默认勾着什么就留什么，一个都不动；每次点花钱按钮前读界面印出的报价，累计要超硬上限（默认 $0.60）、数量超限或出现「价未知」立即取消、报错、不点。
import fs from 'node:fs'
import path from 'node:path'

import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { DEFAULT_TIMEOUT_MS } from './_assert.mjs'
import { openPaidWalk, paidRehearsalTier } from './_paidRun.mjs'
import { assembleTimelineAndExport, readLandedVideoNodes, verifyExportedFilm } from './_scriptToFilmExport.mjs'
import { generateFirstFrames, generateVideos } from './_scriptToFilmGenerate.mjs'
import {
  BRAIN, IMAGE_MODEL, MAX_IMAGES, MAX_VIDEOS, VIDEO_MODEL,
  assertWithinBudget, computeAssistantUsd, inspectVendorMediaRequests, readLandedAnchorOriginalBytes, readPricingRates, resolveCapUsd,
} from './_scriptToFilmPricing.mjs'
import { resolveRehearsalVariants, startScriptToFilmStandIn } from './_scriptToFilmStandIn.mjs'
import { configureStoryboardShots, ensureDeepSeekAssistant, pasteScriptAndSplit } from './_scriptToFilmStoryboard.mjs'
import { backToLibrary } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'

const SCRIPT = 'script-to-film-real.paid.mjs'
const capUsd = resolveCapUsd()
const rates = readPricingRates()
const isRehearsal = Boolean(paidRehearsalTier())
const variants = isRehearsal ? resolveRehearsalVariants() : [null]
const fixtureDir = isRehearsal ? makeTempDir('nomi-script-to-film-fixtures-') : null
const standInState = { variant: variants[0] ?? 'with-anchor', imgSeq: 0, vidSeq: 0, mediaBytesByUrl: new Map() }

const paid = await openPaidWalk(
  SCRIPT,
  'script-to-film-real',
  [BRAIN, { vendorKey: IMAGE_MODEL.vendorKey, modelKey: IMAGE_MODEL.modelKey }, { vendorKey: VIDEO_MODEL.vendorKey, modelKey: VIDEO_MODEL.modelKey }],
  {
    recordAllowedBodies: true,
    judgesBodyInRehearsal: true,
    rehearsalShots: 1,
    rehearsalGraceMs: stationTimeout({ turns: 8 }),
    ...(isRehearsal ? {
      startStandIn: (options) => startScriptToFilmStandIn({ ...options, fixtureDir, state: standInState }),
      // 演练的媒体任务号来自 127.0.0.1 替身（真付费走缺省 projectRoot 收据，一字不动）。
      receiptRoot: () => null,
    } : {}),
  },
)

const { walk } = paid
const multiVariant = variants.length > 1

async function runSinglePass(win, variant) {
  const startedAt = Date.now()
  if (variant) {
    standInState.variant = variant
    standInState.imgSeq = 0
    standInState.vidSeq = 0
    standInState.mediaBytesByUrl.clear()
  }
  const prefix = multiVariant && variant ? `${variant}-` : ''
  const snap = (label) => walk.snap(`${prefix}${label}`)
  const allowedOffset = paid.readAllowedRequests().length
  const budgetState = { capUsd, spentUsd: 0 }
  const seenToasts = new Set()
  const steps = []
  const recordStep = (name, buttonLabel, screenshot, extra = {}) => {
    steps.push({ name, buttonLabel, screenshot, ...extra })
    const tag = variant ? `[script-to-film:${variant}]` : '[script-to-film]'
    console.log(`${tag} ${name} | 按钮：${buttonLabel} | 截图：${screenshot}`)
  }

  const project = await walk.newProject()
  const runSummary = {
    variant,
    projectId: project.projectId,
    steps,
  }

  // 1-2. 核对助手是 DeepSeek V4 Pro，在创作页贴三镜短剧本并点「拆整篇」
  runSummary.assistant = await ensureDeepSeekAssistant(win, paid.label(BRAIN.vendorKey, BRAIN.modelKey) || 'DeepSeek V4 Pro')
  const { splitShotCount } = await pasteScriptAndSplit({ win, projectRoot: project.projectRoot, recordStep, snap })
  runSummary.splitShotCount = splitShotCount

  // 记下拆镜阶段助手花掉的文字模型费用，纳入整场硬上限
  const assistantCost = computeAssistantUsd(project.projectRoot, rates.brainPricing)
  runSummary.assistantCost = { usd: Number(assistantCost.usd.toFixed(5)), usage: assistantCost.usage }
  if (!paid.rehearsal) {
    assertWithinBudget(budgetState, assistantCost.usd, '拆镜头后继续生成')
    budgetState.spentUsd += assistantCost.usd
  }

  const targetCount = Math.min(splitShotCount, MAX_VIDEOS)
  runSummary.targetCount = targetCount

  // 3. 配好 Seedance 2.0 Mini · 480p · 最短时长 与「先出首帧」，不动弹窗默认勾选、确认报价后生成参考卡与首帧图
  const { shotConfigs, frameModels } = await configureStoryboardShots({ win, targetCount, recordStep, snap })
  runSummary.shotConfigs = shotConfigs
  runSummary.frameModels = frameModels
  const minSeconds = shotConfigs[0]?.minSeconds ?? 4
  const firstFrameResult = await generateFirstFrames({ win, snap, budgetState, rates, targetCount, recordStep, seenToasts })
  runSummary.firstFrameResult = firstFrameResult

  // 4. 不动弹窗默认勾选、确认报价与参数后，以刚出的首帧图生成视频
  const videoResult = await generateVideos({ win, snap, budgetState, rates, targetCount, minSeconds, recordStep, seenToasts })
  runSummary.videoResult = videoResult

  // 5. 校验发往供应商/替身的请求体（图张数按弹窗真点的算，视频条数按弹窗真点的算，带参考卡时核对参考图字节数等于原图）
  const landedAnchors = firstFrameResult.anchorCount > 0
    ? readLandedAnchorOriginalBytes(project.projectRoot, project.projectId)
    : []
  const resolveMediaBytes = async (url) => {
    if (isRehearsal) return standInState.mediaBytesByUrl.get(url) ?? null
    try {
      const head = await fetch(url, { method: 'HEAD' })
      const len = Number(head.headers.get('content-length'))
      if (Number.isFinite(len) && len > 0) return len
      const get = await fetch(url)
      return (await get.arrayBuffer()).byteLength
    } catch {
      return null
    }
  }
  const wireCheck = await inspectVendorMediaRequests(paid.readAllowedRequests().slice(allowedOffset), {
    expectedImages: firstFrameResult.totalImagesSubmitted,
    expectedVideos: videoResult.totalVideosSubmitted,
    minSeconds,
    anchorOriginalBytes: landedAnchors.map((a) => a.bytes),
    resolveMediaBytes,
  })
  runSummary.wireCheck = wireCheck

  // 6. 切到预览/剪辑页，按镜序加入时间轴并导出 MP4
  const videoNodes = await readLandedVideoNodes(project.projectRoot, project.projectId, videoResult.totalVideosSubmitted)
  const exportFilename = multiVariant && variant ? `exported-film-${variant}.mp4` : 'exported-film.mp4'
  const { exportedMp4, copiedMp4 } = await assembleTimelineAndExport({
    win, walk, projectRoot: project.projectRoot, videoNodes, recordStep, snap, exportFilename,
  })

  // 7. 用 ffprobe / ffmpeg 验成片（时长、非黑屏、三镜逐帧对比与顺序）
  const framesSubdir = multiVariant && variant ? `film-check-frames-${variant}` : 'film-check-frames'
  const filmCheck = await verifyExportedFilm({ exportedMp4, videoNodes, outDir: walk.outputDir, framesSubdir })
  runSummary.filmCheck = filmCheck
  runSummary.exportedMp4 = copiedMp4
  runSummary.spentUsdEstimate = Number(budgetState.spentUsd.toFixed(4))
  runSummary.seconds = Math.round((Date.now() - startedAt) / 1000)
  // 钱已经花了：请求对不上也先把片子做完、量完，再判红。
  if (wireCheck.problems.length) throw new Error(`供应商请求体核对没过：${wireCheck.problems.join('；')}`)
  console.log(`[script-to-film] ${variant ?? 'real'} 用时 ${runSummary.seconds} 秒 · 成片校验通过：时长 ${filmCheck.exportProbe.duration.toFixed(3)}s（源之和 ${filmCheck.sumDuration}s），SSIM 矩阵 ${JSON.stringify(filmCheck.ssimMatrix)}`)
  return runSummary
}

const summary = {
  script: SCRIPT,
  startedAt: new Date().toISOString(),
  rehearsal: paid.rehearsal,
  rehearsalVariants: isRehearsal ? variants : null,
  capUsd,
  limits: { maxImages: MAX_IMAGES, maxVideos: MAX_VIDEOS },
  models: { brain: BRAIN, image: IMAGE_MODEL, video: VIDEO_MODEL },
  runs: [],
}

let failure
try {
  const { win } = await walk.start({ first: true })
  await paid.lockToAuthorizedModels(win)
  await walk.resizeWindow(1440, 900)
  for (const [index, variant] of variants.entries()) {
    if (index > 0) await backToLibrary(win, { timeout: DEFAULT_TIMEOUT_MS, label: `切回项目库准备跑 ${variant}` })
    summary.runs.push(await runSinglePass(win, variant))
  }
  walk.report.scriptToFilm = summary
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await paid.finish(failure)
  summary.finishedAt = new Date().toISOString()
  summary.result = failure ? 'failed' : 'passed'
  summary.error = failure ? String(failure.message ?? failure).slice(0, 600) : null
  fs.writeFileSync(path.join(walk.outputDir, 'script-to-film-summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
  if (fixtureDir) cleanupTestTemp(fixtureDir)
  console.log(`[script-to-film] 产物目录：${walk.outputDir}`)
}
