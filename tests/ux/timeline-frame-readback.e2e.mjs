#!/usr/bin/env node
// 看成片和导出是不是同一张画面：同一份清单，一边真导出成 MP4，一边画联系表，逐格比像素。
// 素材是仓库里登记过的真录屏和真 AI 镜头，切点、溶解、空隙都有。每轮换一份新拷贝，量素材的记忆用不上，量到的是第一次看的耗时。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { cpus, loadavg } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import 'tsx/cjs'
import { ffmpegRun, nowMs } from '../perf/video-experience/capabilities.mjs'
import { productionCommand } from '../perf/video-experience/exportM1.mjs'
import { fixture, withTempDir } from '../perf/video-experience/fixtures.mjs'

// 用无命名空间的 CJS 加载器，避免 @ffprobe-installer 的 require.resolve 给可执行文件路径带上 ?namespace=。
const require = createRequire(import.meta.url)
const { filmSheetLayout, pickFilmCells } = require('../../electron/shared/agentCapabilities/filmSheet.ts')
const { makeFilmSheet } = require('../../electron/export/filmSheet.ts')
const { resolveFfmpegPath } = require('../../electron/export/ffmpegRunner.ts')

// 和设计卡、集成测试同一条线：亮度平均差小于 1 级是同一张，大于 3 级是另一张。
const SAME = 1, OTHER = 3
const { values } = parseArgs({ options: { runs: { type: 'string' }, out: { type: 'string' } } })
// 吵不吵：负载只看开始那一刻，它自己就要用满处理器，跑完再看，量到的是自己。中途有人来抢，看几次之间差多少。
const busyAtStart = loadavg()[0] >= cpus().length
const UNEVEN = 1.3
const runs = Number(values.runs ?? 1)
const shot = fileURLToPath(new URL('./fixtures/real-shot-640x360.mp4', import.meta.url))
const fps = 24
const small = { width: 160, height: 90 }
const { signal } = new AbortController()
const ffmpeg = resolveFfmpegPath()

/** 录屏 → 镜头，溶解进录屏，空 12 帧，再两段。 */
function film(screen, scene) {
  const pieces = [['screen-1', screen, 0, 72, 30], ['scene-1', scene, 72, 120, 0], ['screen-2', screen, 120, 192, 200],
    ['scene-2', scene, 204, 252, 24], ['screen-3', screen, 252, 300, 300]]
  return {
    version: 1, projectId: 'film-readback', createdAt: '2026-12-23T00:00:00.000Z',
    timeline: {
      fps, durationFrames: 300, range: { startFrame: 0, endFrame: 300 },
      transitions: [{ fromClipId: 'scene-1', toClipId: 'screen-2', type: 'dissolve', durationFrames: 12 }],
      tracks: [{ id: 'visual', kind: 'visual', clips: pieces.map(([id, file, startFrame, endFrame, sourceStartFrame]) => ({
        id, assetId: path.basename(file), startFrame, endFrame, sourceStartFrame, sourceEndFrame: sourceStartFrame + endFrame - startFrame })) }],
    },
    profile: { preset: 'publish', container: 'mp4', videoCodec: 'h264', audioCodec: 'none', audioMode: 'mute',
      width: 1920, height: 1080, fps, pixelFormat: 'yuv420p', quality: 'high' },
    assets: Object.fromEntries([screen, scene].map(file => [path.basename(file), { id: path.basename(file), kind: 'video', absolutePath: file }])),
  }
}

async function rgbOf(file, filter) {
  const { stdout } = await ffmpegRun(ffmpeg, ['-i', file, '-an', '-vf', `${filter}scale=${small.width}:${small.height}:flags=area+accurate_rnd+full_chroma_int,format=rgb24`,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], signal)
  return stdout
}

const PIXELS = small.width * small.height
/** 亮度平均差，和每个颜色通道整体偏了多少：整格发暗、偏色，平均差里看不出来，偏移里看得出。 */
function compare(cell, exported) {
  let luma = 0
  const shift = [0, 0, 0]
  for (let at = 0; at < cell.length; at += 3) {
    const [r, g, b] = [0, 1, 2].map(channel => cell[at + channel] - exported[at + channel])
    luma += Math.abs(0.299 * r + 0.587 * g + 0.114 * b)
    shift[0] += r; shift[1] += g; shift[2] += b
  }
  return { luma: luma / PIXELS, shift: Math.max(...shift.map(sum => Math.abs(sum / PIXELS))) }
}

const responseMs = []
await withTempDir(async dir => {
  const copies = run => [fixture, shot].map((file, index) => {
    const copy = path.join(dir, `${run}-${index}.mp4`)
    fs.copyFileSync(file, copy)
    return copy
  })
  const manifest = film(...copies('export'))
  const mp4 = path.join(dir, 'export.mp4')
  await ffmpegRun(ffmpeg, productionCommand(manifest, mp4).args, signal)
  const size = PIXELS * 3
  const exported = await rgbOf(mp4, '')
  assert.equal(exported.length, 300 * size)
  const frameOf = frame => exported.subarray(frame * size, (frame + 1) * size)

  const range = { startFrame: 0, endFrame: 300 }
  const cells = pickFilmCells(manifest.timeline.tracks, range)
  const layout = filmSheetLayout(manifest.profile, cells.length)
  assert.equal(cells.length, 6)
  const labelsPath = path.join(dir, 'labels.png')
  await ffmpegRun(ffmpeg, ['-f', 'lavfi', '-i', `color=black@0:size=${layout.width}x${layout.height},format=rgba`, '-frames:v', '1', labelsPath], signal)

  for (let run = 0; run < runs; run += 1) {
    const mine = film(...copies(run))
    const start = nowMs()
    const { picture, findings } = await makeFilmSheet({ manifest: mine, range, cells, textOverlays: [], textBoxes: [], labelsPath })
    responseMs.push(nowMs() - start)
    assert.ok(picture.given, picture.why)
    assert.deepEqual(findings.filter(row => row.verdict !== 'usable').map(row => [row.clipId, row.startFrame, row.endFrame, row.verdict]),
      [[undefined, 192, 204, 'broken']], '只有那 12 帧空隙是坏的，真素材一处都不许误报')
    const sheet = path.join(dir, `${run}.jpg`)
    fs.writeFileSync(sheet, Buffer.from(picture.image.data, 'base64'))
    const scores = []
    for (const [index, { frame }] of cells.entries()) {
      const { left, top } = layout.at(index)
      const cell = await rgbOf(sheet, `crop=${layout.cellWidth}:${layout.cellHeight}:${left}:${top},`)
      const { luma, shift } = compare(cell, frameOf(frame))
      // 每一格都是一段的最后一帧，下一帧已经是别的画面，错一帧就过不了。溶解的第 0 格进度是 0，和前一帧本来就是同一张。
      const next = frame + 1 < 300 && frame + 1 !== 120 ? compare(cell, frameOf(frame + 1)).luma : null
      scores.push([frame, luma, shift, next].map(value => value && +value.toFixed(2)))
      assert.ok(luma < SAME && shift < SAME, `frame ${frame} differs from the exported frame: luma ${luma}, colour shift ${shift}`)
      assert.ok(next === null || next > OTHER, `frame ${frame} cannot be told from frame ${frame + 1}: ${next}`)
    }
    console.log({ run, ms: Math.round(responseMs.at(-1)), 'frame, luma, shift, next': JSON.stringify(scores) })
  }
})
if (values.out) {
  const noisy = busyAtStart || Math.max(...responseMs) > Math.min(...responseMs) * UNEVEN
  fs.writeFileSync(values.out, JSON.stringify({ runs, noisy, metrics: { response: responseMs } }))
}
