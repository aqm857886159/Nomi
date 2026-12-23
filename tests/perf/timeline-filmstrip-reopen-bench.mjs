#!/usr/bin/env node
// 48 镜项目重开：从点「预览」到时间轴每一段都有画面。缓存在第一次打开时落盘，之后每个样本都是一次冷启动重开。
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
payload.timeline = { ...payload.timeline, tracks: payload.timeline.tracks.map((track) => (track.type === 'video' ? { ...track, clips } : track)) }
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
    await card.click({ timeout: 120_000 })
    await win.waitForURL(/projectId=/, { timeout: 30_000 })
    const started = performance.now()
    await switchWorkspace(win, 'preview')
    await win.waitForFunction((count) => {
      const strips = [...document.querySelectorAll('[data-testid="timeline-clip"] .workbench-timeline-clip__filmstrip')]
      const seen = (window.__strips ||= new Map())
      return strips.length === count && strips.every((element) => {
        const url = element.style.backgroundImage.slice(5, -2)
        if (!seen.has(url)) { const image = new Image(); image.src = url; seen.set(url, image) }
        const image = seen.get(url)
        return image.complete && image.naturalWidth > 0
      })
    }, CLIPS, { timeout: 600_000, polling: 'raf' })
    return performance.now() - started
  } finally {
    await closeNomiApp(instance.app) // 不用 instance.close()：它会连世界目录一起删，下一次就不是「重开」了。
  }
}

const samples = []
let failure
try {
  await openOnce() // 第一次打开：抽帧落盘，不计数。
  for (let run = 0; run < runs; run += 1) samples.push(await openOnce())
} catch (error) {
  failure = error
} finally {
  world.cleanup()
  fs.rmSync(sources, { recursive: true, force: true })
}
noisy = noisy || os.loadavg()[0] >= 10
fs.writeFileSync(output, `${JSON.stringify({ scope: 'cold relaunch of a 48-clip project whose filmstrips are on disk: preview tab click until every clip picture is decoded', date: new Date().toISOString(), machine: currentPerfMachine(), runs: samples.length, noisy, metrics: { response: samples } }, null, 2)}\n`)
if (failure) { console.error(failure); process.exitCode = 1 }
