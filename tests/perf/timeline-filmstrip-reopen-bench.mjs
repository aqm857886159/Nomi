#!/usr/bin/env node
// 48 镜项目：时间轴段落出现起，到 48 段胶片条全部画出来。每一轮先清空缓存量第一次打开，再冷启动量重开。
// response = 重开（判预算）；firstOpen = 第一次打开；*FromCard = 从点项目卡起的总时间（只报不判）。
// 重开中位超过第一次中位的一半就以非 0 退出。
// 真 Electron、隔离资料、本机生成的素材、零花费。接口同 tests/perf/node-json-bench.mjs：--runs N --out 文件。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { require as tsxRequire } from 'tsx/cjs/api'
import { currentPerfMachine } from '../../scripts/perf-scenarios-lib.mjs'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { closeNomiApp, launchNomiApp } from '../ux/_launchApp.mjs'
import { switchWorkspace } from '../ux/_shell.mjs'
import { buildWorld } from '../ux/_world.mjs'

const { createDefaultWorkbenchProjectPayload } = tsxRequire('../../src/workbench/project/projectRecordSchema.ts', import.meta.url)
const { buildNomiLocalAssetUrl } = tsxRequire('../../src/media/nomiLocalAssetUrl.ts', import.meta.url)
const CLIPS = 48
const arg = (name, fallback) => { const index = process.argv.indexOf(name); return index < 0 ? fallback : process.argv[index + 1] }
const runs = Number(arg('--runs', 5))
const output = arg('--out', '')
if (!output || !Number.isInteger(runs) || runs < 1) throw new Error('Use --out <result.json> and a positive --runs')
let noisy = os.loadavg()[0] >= 10

const id = 'filmstrip-reopen'
const sources = makeTempDir('nomi-filmstrip-reopen-media-')
const names = Array.from({ length: CLIPS }, (_, i) => `shot-${String(i + 1).padStart(2, '0')}.mp4`)
for (const [i, name] of names.entries()) {
  const made = spawnSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=1280x720:r=24:d=5,hue=h=${i * 7}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(sources, name)])
  if (made.status !== 0) throw new Error(String(made.stderr))
}
const clips = names.map((name, i) => ({ id: `c${i}`, sourceNodeId: `n${i}`, type: 'video', url: buildNomiLocalAssetUrl(id, `assets/imported/${name}`), label: name, startFrame: i * 60, endFrame: (i + 1) * 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 }))
const payload = createDefaultWorkbenchProjectPayload()
// 屏外的段不画画面，缩到 48 段都在屏上（每段 15 像素宽）才能一段一段数齐。
payload.timeline = { ...payload.timeline, scale: 0.25, tracks: payload.timeline.tracks.map((track) => (track.type === 'video' ? { ...track, clips } : track)) }
const world = buildWorld({ projects: [{ id, name: '48 镜重开', payload }] })
const media = path.join(world.projects[0].lastKnownRootPath, 'assets', 'imported')
fs.mkdirSync(media, { recursive: true })
for (const name of names) fs.copyFileSync(path.join(sources, name), path.join(media, name))

async function openOnce() {
  const instance = await launchNomiApp({
    name: 'timeline-filmstrip-reopen', world, settleMs: 1500, timeout: 60_000,
    initialLocalStorage: { 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen' },
  })
  const { win } = instance
  try {
    const card = win.locator(`[data-project-card][data-project-id="${id}"]`)
    const startedAtCard = performance.now()
    await card.click({ timeout: 120_000 })
    await win.waitForURL(/projectId=/, { timeout: 30_000 })
    // 先挂上页内观察再切到预览：起点（段落出现）和终点（胶片条齐）都在页面里逐帧取，不含进程往返。
    const painted = win.waitForFunction((count) => {
      if (document.querySelectorAll('[data-testid="timeline-clip"]').length !== count) return false
      const clipsAt = (window.__clipsAt ||= performance.now())
      // 一段的画面是一格一格铺的，同一段各格用同一张胶片条，看第一格就够。
      const strips = [...document.querySelectorAll('[data-testid="timeline-clip"] [data-clip-layer="picture"]')].flatMap((picture) => picture.querySelector('span') ?? [])
      const seen = (window.__strips ||= new Map())
      const done = strips.length === count && strips.every((element) => {
        const url = element.style.backgroundImage.slice(5, -2)
        if (!seen.has(url)) { const image = new Image(); image.src = url; seen.set(url, image) }
        const image = seen.get(url)
        return image.complete && image.naturalWidth > 0
      })
      return done && { ms: performance.now() - clipsAt }
    }, CLIPS, { timeout: 600_000, polling: 'raf' })
    painted.catch(() => undefined) // 切换失败时由 switchWorkspace 报错，这里不留未处理的拒绝。
    await switchWorkspace(win, 'preview')
    const { ms } = await (await painted).jsonValue()
    return { afterClips: ms, fromCard: performance.now() - startedAtCard }
  } finally {
    await closeNomiApp(instance.app) // 不用 instance.close()：它会连世界目录一起删，下一次就不是「重开」了。
  }
}

const metrics = { response: [], firstOpen: [], reopenFromCard: [], firstOpenFromCard: [] }
let failure
try {
  for (let run = 0; run < runs; run += 1) {
    fs.rmSync(path.join(world.projects[0].lastKnownRootPath, '.nomi', 'cache'), { recursive: true, force: true })
    const first = await openOnce()
    const reopen = await openOnce()
    metrics.response.push(reopen.afterClips)
    metrics.firstOpen.push(first.afterClips)
    metrics.reopenFromCard.push(reopen.fromCard)
    metrics.firstOpenFromCard.push(first.fromCard)
  }
} catch (error) {
  failure = error
} finally {
  world.cleanup()
  fs.rmSync(sources, { recursive: true, force: true })
}
noisy = noisy || os.loadavg()[0] >= 10
fs.writeFileSync(output, `${JSON.stringify({ scope: '48-clip project: timeline clips mounted until every filmstrip is decoded; response = cold relaunch with filmstrips on disk, firstOpen = cache cleared; *FromCard = from project card click (reported only)', date: new Date().toISOString(), machine: currentPerfMachine(), runs: metrics.response.length, noisy, metrics }, null, 2)}\n`)
const median = (values) => { const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1; return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2 }
if (failure) { console.error(failure); process.exitCode = 1 }
else {
  const [reopen, first, reopenCard, firstCard] = [metrics.response, metrics.firstOpen, metrics.reopenFromCard, metrics.firstOpenFromCard].map((values) => Math.round(median(values)))
  console.log(`中位（毫秒）：段落出现后到胶片条齐 第一次 ${first} / 重开 ${reopen}；从点项目卡起 第一次 ${firstCard} / 重开 ${reopenCard}（只报不判）`)
  if (median(metrics.response) > median(metrics.firstOpen) / 2) {
    console.error(`不达标：重开 ${reopen} 毫秒超过第一次打开 ${first} 毫秒的一半`)
    process.exitCode = 1
  }
}
