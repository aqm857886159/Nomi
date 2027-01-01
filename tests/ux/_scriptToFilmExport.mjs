// 从贴剧本到导出 MP4 付费走查：读取落地视频节点、按镜序组装时间轴、导出 MP4 与 ffprobe/ffmpeg 成片校验。
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import ffprobe from '@ffprobe-installer/ffprobe'
import { require as tsxRequire } from 'tsx/cjs/api'

import { probeLandedMedia } from './_agentVideoPaid.mjs'
import { clickOrFail, expect, expectVisible } from './_assert.mjs'
import { startPreviewExport } from './_previewExport.mjs'
import { switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static')
const { probeMediaMetadata } = tsxRequire('../../electron/export/mediaProbe.ts', import.meta.url)

function requireVideoProbe(probe, filePath) {
  const duration = Number(probe?.pictureSeconds ?? probe?.durationSeconds)
  const width = Number(probe?.width)
  const height = Number(probe?.height)
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error(`视频文件没有画面流：${filePath}`)
  }
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`读不到视频时长：${filePath}`)
  }
  return { width, height, duration, fps: probe?.fps ?? null }
}

/** 从落盘项目文件里按镜号读出已落地的视频节点（复用 _agentVideoPaid.mjs#probeLandedMedia 校路径并测流信息）。 */
export async function readLandedVideoNodes(projectRoot, projectId, targetCount) {
  const project = JSON.parse(fs.readFileSync(path.join(projectRoot, '.nomi', 'project.json'), 'utf8'))
  const nodes = project?.payload?.generationCanvas?.nodes ?? []
  const videoNodes = nodes
    .filter((node) => node.kind === 'video' && node.result?.type === 'video' && typeof node.result?.url === 'string')
    .sort((a, b) => {
      const sa = Number(a.shotIndex ?? a.meta?.shotIndex ?? 999)
      const sb = Number(b.shotIndex ?? b.meta?.shotIndex ?? 999)
      if (sa !== sb) return sa - sb
      return String(a.id).localeCompare(String(b.id))
    })
    .slice(0, targetCount)
  if (videoNodes.length !== targetCount) {
    throw new Error(`项目里落地视频节点只有 ${videoNodes.length} 个（预期 ${targetCount} 个）`)
  }
  const landed = []
  for (const [index, node] of videoNodes.entries()) {
    const { filePath, probe } = await probeLandedMedia(projectRoot, projectId, node.result.url)
    landed.push({
      shotIndex: index + 1,
      nodeId: node.id,
      title: node.title ?? `镜头 ${index + 1}`,
      url: node.result.url,
      filePath,
      ...requireVideoProbe(probe, filePath),
    })
  }
  return landed
}

/** 步骤 5：切到剪辑/预览页，按顺序点每个镜头的「加入时间轴」，再点「导出」生成 MP4。 */
export async function assembleTimelineAndExport({ win, walk, projectRoot, videoNodes, recordStep, snap, exportFilename = 'exported-film.mp4' }) {
  await switchWorkspace(win, 'preview', '切到剪辑/预览页')
  await expectVisible(win.locator('.workbench-preview-player__stage').first(), '预览舞台已显示')

  const expandSource = win.locator('[data-preview-source-expand="true"]').first()
  if (await expandSource.isVisible().catch(() => false)) {
    await clickOrFail(expandSource, '展开左侧片库')
  }
  const shotsTab = win.locator('.workbench-preview-source [role="tab"]').first()
  if (await shotsTab.isVisible().catch(() => false) && (await shotsTab.getAttribute('aria-selected')) !== 'true') {
    await clickOrFail(shotsTab, '切到片库「镜头」页签')
  }

  const clipCountOnDisk = () => {
    const project = JSON.parse(fs.readFileSync(path.join(projectRoot, '.nomi', 'project.json'), 'utf8'))
    const tracks = project?.payload?.timeline?.tracks ?? []
    return tracks.filter((track) => track.type === 'video').flatMap((track) => track.clips ?? []).length
  }

  const addedLabels = []
  for (const [index, video] of videoNodes.entries()) {
    const tile = win.locator(`[data-media-tile="true"]:has([data-testid="preview-source-shot"][data-node-id="${video.nodeId}"])`).first()
    await expectVisible(tile, `片库里第 ${index + 1} 镜卡片（${video.nodeId}）`)
    await tile.scrollIntoViewIfNeeded()
    await tile.hover()
    const addBtn = tile.locator('[data-add-to-timeline]').first()
    const aria = (await addBtn.getAttribute('aria-label')) || `加入时间轴（镜 ${index + 1}）`
    await clickOrFail(addBtn, `点击「${aria}」`)
    addedLabels.push(aria)
    await expect.poll(clipCountOnDisk, {
      timeout: stationTimeout({ operations: 2 }),
      message: `第 ${index + 1} 镜已落进时间轴`,
    }).toBe(index + 1)
  }
  const assembledSnap = await snap('08-timeline-assembled')
  recordStep('5a. 按顺序将三镜视频加入时间轴', `预览 / ${addedLabels.join(' → ')}`, assembledSnap, {
    timelineClips: videoNodes.map((v) => ({ shotIndex: v.shotIndex, nodeId: v.nodeId })),
  })

  const exportsDir = path.join(projectRoot, 'exports')
  const existingExports = () => (fs.existsSync(exportsDir) ? fs.readdirSync(exportsDir).filter((f) => f.endsWith('.mp4')) : [])
  const beforeFiles = existingExports()
  const topExportLabel = (await win.locator('[data-shell-topbar] [data-shell-export][data-export-busy="false"]:visible').first().innerText()).replace(/\s+/g, ' ').trim()
  let cardExportLabel = ''
  let exportCardSnap = null
  await startPreviewExport(win, `顶栏「${topExportLabel}」`, async (card) => {
    await expectVisible(card, '导出设置小卡')
    cardExportLabel = (await card.locator('[data-export-start]').first().innerText()).replace(/\s+/g, ' ').trim()
    exportCardSnap = await snap('09-export-card')
  })

  await expect.poll(() => existingExports().filter((f) => !beforeFiles.includes(f)).length, {
    timeout: stationTimeout({ operations: 24 }),
    message: '导出 MP4 成片落地',
  }).toBe(1)
  await expect(win.locator('[data-shell-topbar] [data-shell-export][data-export-busy="false"]').first(), '导出按钮恢复空闲').toBeVisible({
    timeout: stationTimeout({ operations: 4 }),
  })
  const addedFile = existingExports().find((f) => !beforeFiles.includes(f))
  const exportedMp4 = path.join(exportsDir, addedFile)
  const copiedMp4 = path.join(walk.outputDir, exportFilename)
  fs.copyFileSync(exportedMp4, copiedMp4)
  const doneSnap = await snap('10-export-done')
  recordStep('5b. 导出 MP4 成片', `${topExportLabel} → ${cardExportLabel}`, doneSnap, {
    exportCardSnap, exportedMp4, copiedMp4, bytes: fs.statSync(exportedMp4).size,
  })
  return { exportedMp4, copiedMp4 }
}

/** 用 ffmpeg ssim 滤镜比较两张帧图片（返回 0..1 的 All SSIM 分数）：裁边与留黑边两种摆法都比，取像的那种。 */
function measureSsim(exportedFramePng, sourceFramePng, width, height) {
  const tail = 'setsar=1,format=yuv420p'
  const fits = [
    `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},${tail}`,
    `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,${tail}`,
  ]
  return Math.max(...fits.map((fit) => {
    const res = spawnSync(ffmpeg, [
      '-hide_banner', '-i', exportedFramePng, '-i', sourceFramePng,
      '-filter_complex', `[0:v]format=yuv420p[a];[1:v]${fit}[b];[a][b]ssim`,
      '-f', 'null', '-',
    ], { encoding: 'utf8' })
    if (res.status !== 0) throw new Error(`ffmpeg ssim 失败：${res.stderr}`)
    const match = /All:([\d.]+)/.exec(res.stderr)
    if (!match) throw new Error(`读不到 SSIM 分数：${res.stderr.slice(-300)}`)
    return Number(match[1])
  }))
}

/** 检查一张帧图不是纯黑（用 ffmpeg signalstats 读 YAVG / YMAX）。 */
function measureFrameLuma(framePng) {
  const res = spawnSync(ffmpeg, [
    '-hide_banner', '-i', framePng,
    '-vf', 'signalstats,metadata=print',
    '-f', 'null', '-',
  ], { encoding: 'utf8' })
  if (res.status !== 0) throw new Error(`ffmpeg signalstats 失败：${res.stderr}`)
  const yavg = Number(/lavfi\.signalstats\.YAVG=([\d.]+)/.exec(res.stderr)?.[1])
  const ymax = Number(/lavfi\.signalstats\.YMAX=([\d.]+)/.exec(res.stderr)?.[1])
  if (!Number.isFinite(yavg)) throw new Error(`读不到帧亮度：${res.stderr.slice(-300)}`)
  return { yavg, ymax }
}

/** 步骤 6：用 ffprobe / ffmpeg 验证成片时长、非黑屏、三镜各抽一帧与各自源视频一致且顺序没错。 */
export async function verifyExportedFilm({ exportedMp4, videoNodes, outDir, framesSubdir = 'film-check-frames' }) {
  execFileSync(ffmpeg, ['-v', 'error', '-xerror', '-i', exportedMp4, '-f', 'null', '-'])

  const exportProbe = requireVideoProbe(await probeMediaMetadata(exportedMp4, { ffprobePath: ffprobe.path }), exportedMp4)
  const sumDuration = videoNodes.reduce((acc, item) => acc + item.duration, 0)
  const durationDiff = Math.abs(exportProbe.duration - sumDuration)
  if (durationDiff > 0.20) {
    throw new Error(`成片时长对不上三镜之和：成片 ${exportProbe.duration.toFixed(3)}s，三镜之和 ${sumDuration.toFixed(3)}s（差 ${durationDiff.toFixed(3)}s）`)
  }

  const framesDir = path.join(outDir, framesSubdir)
  fs.mkdirSync(framesDir, { recursive: true })
  let offset = 0
  const extracted = videoNodes.map((src, index) => {
    const localSec = Math.max(0.1, src.duration * 0.5)
    const exportSec = offset + localSec
    offset += src.duration
    const exportPng = path.join(framesDir, `export-shot-${index + 1}.png`)
    const sourcePng = path.join(framesDir, `source-shot-${index + 1}.png`)
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-ss', exportSec.toFixed(3), '-i', exportedMp4, '-frames:v', '1', exportPng])
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-ss', localSec.toFixed(3), '-i', src.filePath, '-frames:v', '1', sourcePng])
    return { shotIndex: index + 1, localSec, exportSec, exportPng, sourcePng, luma: measureFrameLuma(exportPng) }
  })

  for (const frame of extracted) {
    if (frame.luma.yavg < 12 || frame.luma.ymax < 30) {
      throw new Error(`成片第 ${frame.shotIndex} 镜抽帧疑似黑屏（YAVG=${frame.luma.yavg.toFixed(1)}, YMAX=${frame.luma.ymax}）`)
    }
  }

  const matrix = extracted.map((expFrame) =>
    extracted.map((srcFrame) => Number(measureSsim(expFrame.exportPng, srcFrame.sourcePng, exportProbe.width, exportProbe.height).toFixed(4))),
  )
  const orderChecks = extracted.map((_, i) => {
    const selfScore = matrix[i][i]
    const bestMatchIndex = matrix[i].reduce((best, val, idx, arr) => (val > arr[best] ? idx : best), 0)
    const maxCross = Math.max(...matrix[i].filter((__, j) => j !== i), 0)
    return { shotIndex: i + 1, selfSsim: selfScore, maxCrossSsim: maxCross, bestMatchShot: bestMatchIndex + 1, orderCorrect: bestMatchIndex === i }
  })

  const problems = []
  for (const check of orderChecks) {
    if (check.selfSsim < 0.85) problems.push(`镜 ${check.shotIndex} 成片帧与源视频帧 SSIM 过低（${check.selfSsim} < 0.85）`)
    if (!check.orderCorrect) problems.push(`镜 ${check.shotIndex} 顺序错位：最像源镜 ${check.bestMatchShot}（矩阵行 ${JSON.stringify(matrix[check.shotIndex - 1])}）`)
  }
  if (problems.length) throw new Error(`成片画面/顺序校验失败：${problems.join('；')}`)

  return {
    exportProbe,
    sourceDurations: videoNodes.map((s) => ({ shotIndex: s.shotIndex, duration: Number(s.duration.toFixed(3)), width: s.width, height: s.height })),
    sumDuration: Number(sumDuration.toFixed(3)),
    durationDiff: Number(durationDiff.toFixed(3)),
    frames: extracted.map((f) => ({ shotIndex: f.shotIndex, exportSec: Number(f.exportSec.toFixed(3)), exportPng: f.exportPng, sourcePng: f.sourcePng, luma: f.luma })),
    ssimMatrix: matrix,
    orderChecks,
  }
}
