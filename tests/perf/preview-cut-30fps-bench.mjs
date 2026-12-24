#!/usr/bin/env node
// node tests/perf/preview-cut-30fps-bench.mjs --scenario both --runs 1 --out <out.json>
// For a foreground run, set NOMI_WALK_FOREGROUND_OK=1 and add --onscreen.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import ffprobe from '@ffprobe-installer/ffprobe'
import ffmpeg from 'ffmpeg-static'
import { require as tsxRequire } from 'tsx/cjs/api'
import { launchNomiApp, repoRoot } from '../ux/_launchApp.mjs'
import { buildWorld } from '../ux/_world.mjs'
import { requireRealMediaAssets } from '../ux/fixtures/realMedia.mjs'
import { uiText, uiTextWith } from '../ux/full-walk/invariants.mjs'
import { buildVideoPresentationProbeScript, summarizeVideoProbeResult } from './canvas-scale/previewCutOracle.mjs'

const { createDefaultWorkbenchProjectPayload } = tsxRequire('../../src/workbench/project/projectRecordSchema.ts', import.meta.url)
const { buildNomiLocalAssetUrl } = tsxRequire('../../src/media/nomiLocalAssetUrl.ts', import.meta.url)
const { computeTimelineDuration } = tsxRequire('../../src/workbench/timeline/timelineMath.ts', import.meta.url)
const scenarios = {
  tight: { name: 'tight-cuts-30fps', count: 14, length: 30 },
  transition: { name: 'transitions-30fps', count: 7, length: 45 },
}
const locale = 'zh-CN'
const TIMELINE_FPS = 30

// Keep the source basenames (and therefore project URLs) stable across cache versions.
function encodeForTimeline(source) {
  const { size, mtimeNs } = fs.statSync(source, { bigint: true })
  const dir = path.join(os.tmpdir(), `nomi-preview-cut-${TIMELINE_FPS}fps-v1`, `${size}-${mtimeNs}`)
  const cached = path.join(dir, path.basename(source))
  if (fs.existsSync(cached)) return cached

  fs.mkdirSync(dir, { recursive: true })
  const partial = path.join(dir, `${randomUUID()}.mp4`)
  try {
    execFileSync(ffmpeg, [
      '-nostdin', '-v', 'error', '-i', source,
      '-r', String(TIMELINE_FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
      '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-movflags', '+faststart', partial,
    ])
    fs.renameSync(partial, cached)
    return cached
  } finally {
    fs.rmSync(partial, { force: true })
  }
}

// The audio tail can outlast the video, so container duration overstates the available frames.
function videoSource(file) {
  const { streams: [video] } = JSON.parse(execFileSync(ffprobe.path, [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=avg_frame_rate,nb_frames', '-of', 'json', file,
  ], { encoding: 'utf8' }))
  assert.equal(video.avg_frame_rate, `${TIMELINE_FPS}/1`, file)
  const frameCount = Number(video.nb_frames)
  assert.ok(Number.isSafeInteger(frameCount) && frameCount > 0, file)
  return { file, frameCount }
}

export function createPreviewCutWorld(scenario) {
  const { name, count, length } = scenarios[scenario]
  const { assets } = requireRealMediaAssets(['video-ai-shot-640x360', 'video-canvas-follow-hand-1080p15'])
  const follow = assets.get('video-canvas-follow-hand-1080p15')
  // The registry lists 09–11 as the originals for the 1080p asset. Use their siblings too.
  const journey = path.dirname(path.join(repoRoot, follow.derivedFrom.repoPaths[0]))
  const shots = fs.readdirSync(journey).filter(file => /^(08|09|1[0-3])-video-\d+\.mp4$/.test(file)).sort()
  assert.deepEqual(shots.map(file => file.slice(0, 2)), ['08', '09', '10', '11', '12', '13'])
  const videos = [
    videoSource(assets.get('video-ai-shot-640x360').file),
    ...shots.map(file => videoSource(encodeForTimeline(path.join(journey, file)))),
  ]
  if (scenario === 'tight') videos.push(videoSource(encodeForTimeline(follow.file)))

  const payload = createDefaultWorkbenchProjectPayload()
  const { timeline } = payload
  timeline.fps = TIMELINE_FPS
  const files = new Set()
  function clip({ file, frameCount }, type, index, frames) {
    files.add(file)
    const label = path.basename(file)
    return {
      id: `${type}-${index}`, type, sourceNodeId: `source-${label}`, label,
      startFrame: index * frames, endFrame: (index + 1) * frames,
      frameCount, offsetStartFrame: 0, offsetEndFrame: frameCount - frames,
      url: buildNomiLocalAssetUrl(name, `assets/imported/${label}`),
    }
  }
  const video = timeline.tracks.find(track => track.type === 'video')
  video.clips = Array.from({ length: count }, (_, i) => clip(videos[i % videos.length], 'video', i, length))
  if (scenario === 'transition') {
    timeline.transitions = video.clips.slice(1).map((incoming, i) => ({
      fromClipId: video.clips[i].id, toClipId: incoming.id, type: i % 2 ? 'fade' : 'dissolve', durationFrames: 15,
    }))
  } else {
    // An audio element is sampled whenever mounted. End this zero-offset clip at 3s
    // so the player removes it before the 3.29s narration ends. No looping clock resets.
    const narration = { file: path.join(repoRoot, 'tests/ux/fixtures/real-narration.mp3'), frameCount: Math.round(3.29 * timeline.fps) }
    timeline.tracks.find(track => track.type === 'audio').clips.push(clip(narration, 'audio', 0, 3 * timeline.fps))
  }

  const world = buildWorld({ projects: [{ id: name, name, payload }] })
  try {
    const imported = path.join(world.projects[0].lastKnownRootPath, 'assets', 'imported')
    fs.mkdirSync(imported, { recursive: true })
    for (const file of files) fs.copyFileSync(file, path.join(imported, path.basename(file)))
    return world
  } catch (error) {
    world.cleanup()
    throw error
  }
}

export function summarizePreviewCutRun(raw, timeline) {
  const durationFrames = computeTimelineDuration(timeline)
  const durationMs = durationFrames * 1000 / timeline.fps
  const summary = summarizeVideoProbeResult(raw, {
    mode: 'play', timeline, durationMs, requireZeroDroppedFrames: true,
  })
  // A progressing playhead alone cannot prove a source switch or a rendered transition.
  const clips = timeline.tracks.find(track => track.type === 'video').clips
  const missing = []
  for (const clip of clips) {
    const frames = raw.frames.filter(f => f.src === clip.url &&
      f.playheadFrame >= clip.startFrame && f.playheadFrame < clip.endFrame)
    const blend = timeline.transitions?.find(t => t.toClipId === clip.id)
    const exit = clip.startFrame + (blend?.durationFrames ?? 0)
    if (blend && !frames.some(f => f.playheadFrame < exit && f.transitionType === blend.type)) {
      missing.push(`${clip.id} ${blend.type}`)
    }
    if (!frames.some(f => f.playheadFrame >= exit && !f.transitionType)) {
      missing.push(`${clip.id} ${blend ? 'exit' : 'playback'}`)
    }
  }
  const lastPlayheadFrame = raw.playheadSamples.at(-1)?.frame
  if (raw.playheadSamples[0]?.frame !== 0 || lastPlayheadFrame !== durationFrames) missing.push('full playhead range')
  return {
    durationMs, lastPlayheadFrame, missing, summary, passed: !missing.length && summary.cutOraclePassed,
    timeline, raw,
  }
}

async function measure(page, project) {
  const { timeline } = project.payload
  const { fps, scale } = timeline
  const durationMs = computeTimelineDuration(timeline) * 1000 / fps
  const video = timeline.tracks.find(track => track.type === 'video')
  const { id, startFrame } = video.clips.find(clip => clip.startFrame > 0)
  await page.locator(`[data-project-card][data-project-id="${project.id}"]`).click({ timeout: 30_000 })
  await page.locator('.nomi-stepper__step[data-mode="preview"]').click({ timeout: 30_000 })
  const preview = page.locator('.workbench-preview')
  const transport = preview.locator('[data-control-scope="transport"]')
  const play = transport.getByRole('button', { name: uiText(locale, 'timelinePreview.play'), exact: true })
  const pause = transport.getByRole('button', { name: uiText(locale, 'timelinePreview.pause'), exact: true })
  const total = `${Math.floor(durationMs / 60_000)}:${(durationMs / 1000 % 60).toFixed(2).padStart(5, '0')}`
  await transport.getByText(uiTextWith(locale, 'timelinePreview.timeSummary', { current: '0:00.00', total }), { exact: true }).waitFor()
  await page.waitForFunction(({ id, src }) => {
    const root = document.querySelector('.workbench-preview')
    const head = root?.querySelector('.workbench-timeline__playhead')
    const reference = root?.querySelector(`[data-clip-id="${id}"]`)
    const first = root?.querySelector('.workbench-preview-player__video')
    return head?.style.transform === 'translateX(0px)' && parseFloat(reference?.style.left) > 0 &&
      first?.currentSrc === src && first.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
  }, { id, src: video.clips[0].url }, { timeout: 15_000 })

  await page.evaluate(buildVideoPresentationProbeScript({ mode: 'play', fps, scale, refClip: { id, startFrame } }))
  let raw
  let playbackError
  try {
    await play.click()
    await pause.waitFor({ timeout: 5000 })
    // Wait for natural completion, including any time spent buffering at a cut.
    await play.waitFor({ timeout: durationMs + 15_000 })
  } catch (error) {
    playbackError = error.message
  } finally {
    raw = await page.evaluate(() => window.__nomiVideoOracleProbe.stop())
  }
  const result = summarizePreviewCutRun(raw, timeline)
  if (playbackError) return { ...result, playbackError, passed: false }
  return result
}

async function runOnce(scenario, onscreen) {
  const world = createPreviewCutWorld(scenario)
  const previousEvidenceDir = process.env.EVIDENCE_DIR
  process.env.EVIDENCE_DIR = path.join(world.rootDir, 'evidence')
  let launched
  try {
    // The isolated launcher installs the quiet-walk guard before the app's main entry.
    launched = await launchNomiApp({
      world, name: scenarios[scenario].name, viewportSize: { width: 1600, height: 1000 },
      args: ['--no-proxy-server', ...(onscreen ? [] : ['--disable-features=CalculateNativeWinOcclusion'])],
      foreground: onscreen ? 'Observe the 30 fps preview baseline' : undefined,
      env: { NOMI_DISABLE_AUTO_UPDATE: '1' },
      initialLocalStorage: {
        'nomi:locale:v1': locale, 'nomi:splash:v1': 'seen',
        'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen',
      },
    })
    return await measure(launched.win, world.projects[0])
  } finally {
    if (previousEvidenceDir == null) delete process.env.EVIDENCE_DIR
    else process.env.EVIDENCE_DIR = previousEvidenceDir
    // close() awaits closeNomiApp and releases the process registration, guard and isolated profile.
    if (launched) await launched.close()
    else world.cleanup()
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    scenario: { type: 'string', default: 'both' }, runs: { type: 'string', default: '1' },
    out: { type: 'string' }, onscreen: { type: 'boolean', default: false }, help: { type: 'boolean' },
  } })
  if (values.help) {
    console.log('node tests/perf/preview-cut-30fps-bench.mjs [--scenario tight|transition|both] [--runs N] [--out file.json] [--onscreen]')
    return
  }
  const runs = Number(values.runs)
  assert.ok(Number.isSafeInteger(runs) && runs > 0, '--runs must be a positive integer')
  const selected = values.scenario === 'both' ? Object.keys(scenarios) : [values.scenario]
  assert.ok(selected.every(key => Object.hasOwn(scenarios, key)), '--scenario must be tight, transition or both')
  const out = path.resolve(values.out ?? path.join(os.tmpdir(), `preview-cut-30fps-${Date.now()}.json`))
  fs.mkdirSync(path.dirname(out), { recursive: true })
  console.log(`Results: ${out}`)
  const results = []
  for (const key of selected) {
    for (let run = 1; run <= runs; run++) {
      const scenario = scenarios[key].name
      const result = await runOnce(key, values.onscreen)
      results.push({ scenario, run, ...result })
      fs.writeFileSync(out, JSON.stringify({ onscreen: values.onscreen, runs, results }, null, 2) + '\n')
      console.log(scenario, run, result.passed ? 'PASS' : 'FAIL', result.summary, result.missing, result.playbackError ?? '')
      if (!result.passed) process.exitCode = 1
    }
  }
}

if (import.meta.main) await main()
