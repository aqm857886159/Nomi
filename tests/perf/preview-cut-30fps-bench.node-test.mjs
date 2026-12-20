import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import test from 'node:test'
import ffprobe from '@ffprobe-installer/ffprobe'
import { require as tsxRequire } from 'tsx/cjs/api'
import { requireRealMediaAssets } from '../ux/fixtures/realMedia.mjs'
import { createPreviewCutWorld, summarizePreviewCutRun } from './preview-cut-30fps-bench.mjs'

const { readProject } = tsxRequire('../../electron/projects/repository.ts', import.meta.url)
const { absolutePathFromLocalAssetUrl } = tsxRequire('../../electron/assets/localAssetFile.ts', import.meta.url)
const { normalizeRecord } = tsxRequire('../../src/workbench/project/projectNormalize.ts', import.meta.url)
const { resolveActiveClipsAtFrame } = tsxRequire('../../src/workbench/timeline/timelineMath.ts', import.meta.url)

function checkVideoEncodes(clips, projectId) {
  const { assets } = requireRealMediaAssets(['video-ai-shot-640x360'])
  const original = assets.get('video-ai-shot-640x360').file
  const sources = new Map(clips.map(clip => [clip.url, clip.frameCount]))
  for (const [url, frameCount] of sources) {
    const file = absolutePathFromLocalAssetUrl(url, projectId)
    const { streams, packets } = JSON.parse(execFileSync(ffprobe.path, [
      '-v', 'error', '-show_entries', 'stream=codec_name,avg_frame_rate,r_frame_rate,pix_fmt:packet=stream_index,pts_time,flags',
      '-of', 'json', file,
    ], { encoding: 'utf8' }))
    const [video, audio] = streams
    assert.equal(video.codec_name, 'h264', file)
    assert.equal(video.pix_fmt, 'yuv420p', file)
    assert.equal(video.avg_frame_rate, '30/1', file)
    assert.equal(video.r_frame_rate, '30/1', file)
    const frames = packets.filter(p => p.stream_index === 0).sort((a, b) => a.pts_time - b.pts_time)
    assert.equal(frames.length, frameCount, file)
    if (url === clips[0].url) {
      assert.deepEqual(fs.readFileSync(file), fs.readFileSync(original))
      continue
    }
    assert.equal(audio?.codec_name, 'aac', file)
    let keyframe = -15
    for (const [i, frame] of frames.entries()) {
      assert.ok(Math.abs(frame.pts_time - i / 30) < 1e-6, `${file} frame ${i} timestamp`)
      if (frame.flags.includes('K')) keyframe = i
      assert.ok(i - keyframe < 15, `${file} frame ${i} GOP`)
    }
  }
  return sources.size
}

for (const [scenario, count, length] of [['tight', 14, 30], ['transition', 7, 45]]) {
  test(`${scenario} project reopens at 30 fps with real media and requires full coverage`, (t) => {
    const world = createPreviewCutWorld(scenario)
    const restore = world.activate()
    t.after(() => {
      restore()
      world.cleanup()
    })
    const project = world.projects[0]
    const { timeline } = normalizeRecord(project, readProject(project.id)).payload
    assert.deepEqual(timeline, project.payload.timeline)
    assert.equal(timeline.fps, 30)
    const clips = timeline.tracks.find(track => track.type === 'video').clips
    assert.equal(clips.length, count)
    for (const track of timeline.tracks) {
      for (const clip of track.clips) assert.ok(absolutePathFromLocalAssetUrl(clip.url, project.id), clip.url)
    }
    assert.equal(checkVideoEncodes(clips, project.id), scenario === 'tight' ? 8 : 7)
    for (const [i, clip] of clips.entries()) {
      assert.equal(clip.startFrame, i * length)
      assert.equal(clip.endFrame, (i + 1) * length)
      if (i) assert.notEqual(clip.url, clips[i - 1].url)
    }

    // Deterministic presentation records exercise the runner's verdict without launching Electron.
    const duration = count * length
    const raw = { frames: [], playheadSamples: Array.from({ length: duration + 1 }, (_, frame) => ({ frame })) }
    for (let i = 0; i < duration; i++) {
      const clip = clips[Math.floor(i / length)]
      const blend = timeline.transitions?.find(edge => edge.toClipId === clip.id)
      raw.frames.push({
        elementId: clip.id, elementRole: 'visible-stage', src: clip.url, playheadFrame: i,
        mediaTime: (i % length) / 30, presentationTime: i * 1000 / 30,
        transitionType: blend && i % length < blend.durationFrames ? blend.type : undefined,
      })
    }
    const score = () => summarizePreviewCutRun(raw, timeline)
    assert.equal(score().passed, true)
    raw.playheadSamples.pop()
    assert.deepEqual(score().missing, ['full playhead range'])
    raw.playheadSamples.push({ frame: duration })
    if (scenario === 'tight') {
      assert.ok(resolveActiveClipsAtFrame(timeline, 89).some(c => c.type === 'audio'))
      assert.ok(!resolveActiveClipsAtFrame(timeline, 90).some(c => c.type === 'audio'))
      raw.frames.splice(-length)
      assert.deepEqual(score().missing, ['video-13 playback'])
    } else {
      assert.deepEqual(timeline.transitions.map(t => t.type), ['dissolve', 'fade', 'dissolve', 'fade', 'dissolve', 'fade'])
      assert.ok(timeline.transitions.every(t => t.durationFrames === 15))
      for (const frame of raw.frames) {
        if (!frame.transitionType) frame.elementId += '-main'
      }
      assert.equal(score().summary.transitionExitElementSwaps, 6)
      for (const frame of raw.frames) {
        frame.elementId = 'single'
        delete frame.transitionType
      }
      const hardCuts = score()
      assert.equal(hardCuts.passed, false)
      assert.equal(hardCuts.missing.length, 6)
    }
  })
}
