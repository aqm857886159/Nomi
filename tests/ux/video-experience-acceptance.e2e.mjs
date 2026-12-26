#!/usr/bin/env node
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { require as load } from 'tsx/cjs/api'
import { cli, parseAcceptance } from '../perf/video-experience-bench.mjs'
import { ffmpegRun, nowMs } from '../perf/video-experience/capabilities.mjs'
import { productionCommand, videoManifest } from '../perf/video-experience/exportM1.mjs'
import { fixture, writePng } from '../perf/video-experience/fixtures.mjs'
import { decodeImageBufferToRgb, inspectStreams, measureCounterexampleAFrame, measureCounterexampleBFrame,
  measureRgbMae, sequentialRgb, verifyPositiveAvMp4 } from '../perf/video-experience/independentOracle.mjs'

const workbench = name => load('../../src/workbench/' + name + '.ts', import.meta.url)
const { buildTextOverlayGraph } = load('../../electron/export/ffmpegTextOverlayGraph.ts', import.meta.url)

// Only the browser's Image element is adapted. readImageAspectRatio receives dimensions
// from an actual decode of the very PNG later passed to the production exporter.
export async function storyboardManifest(square, dimensions, manual) {
  const { planStoryboardTimeline } = workbench('generationCanvas/agent/storyboardTimelinePlan')
  const { adoptStoryboardBatch } = workbench('adoption/adoptStoryboardBatch')
  const { resetAdoptionRegistry } = workbench('adoption/adoptionProposalRegistry')
  const { useWorkbenchStore: store } = workbench('workbenchStore')
  const { createDefaultTimeline } = workbench('timeline/kernel/timelineSavedForm')
  const { selectCompositionAspectRatio } = workbench('timeline/composition')
  const { buildRenderManifestRequest } = workbench('export/renderManifest')
  const shot = { index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 1 }
  const design = { id: 'plan1', documentId: store.getState().activeDocumentId, plan: { aspectRatio: '16:9', shots: [shot] } }
  const url = pathToFileURL(square).href
  const nodes = [{ id: shot.shotId, categoryId: 'shots', kind: shot.shotKind, shotIndex: shot.index,
    meta: { storyboardDesignId: design.id, imageDurationSec: shot.durationSec },
    result: { id: 'square', type: 'image', url, createdAt: 1 }, status: 'success' }]
  const original = globalThis.Image
  globalThis.Image = class {
    set src(value) {
      assert.equal(value, url)
      this.naturalWidth = dimensions.width
      this.naturalHeight = dimensions.height
      queueMicrotask(() => this.onload())
    }
    removeAttribute(key) { assert.equal(key, 'src') }
  }
  try {
    resetAdoptionRegistry()
    store.getState().setTimeline(createDefaultTimeline())
    if (manual) store.getState().setCompositionAspect('16:9', 'explicit')
    store.setState({ activeStoryboardId: design.id, storyboardDesignsByDocumentId: { [design.documentId]: [design] } })
    const plan = planStoryboardTimeline(nodes, [], { storyboardDesignId: design.id })
    // adoptStoryboardBatch calls applyAdoption. Its real commit port calls matchFirstVisualAspect.
    const result = await adoptStoryboardBatch({ ...plan, startFrame: 0, readNodes: () => nodes })
    assert.equal(result.placedItems?.length, 1)
    const state = store.getState()
    const [clip] = state.timeline.tracks.flatMap(t => t.clips)
    assert.equal(clip.sourceAspectRatio, 1)
    const aspectRatio = selectCompositionAspectRatio(state)
    const manifest = buildRenderManifestRequest({ projectId: 'video-step0', timeline: state.timeline,
      aspectRatio, resolution: '1080p', quality: 'standard', preset: 'publish' })
    const asset = manifest.assets[clip.sourceNodeId]
    assert.equal(asset.url, url)
    manifest.assets[asset.id] = { id: asset.id, kind: asset.kind, absolutePath: square,
      width: dimensions.width, height: dimensions.height }
    return { manifest, aspectRatio, source: state.timeline.aspectAuthority, storyboardAspect: design.plan.aspectRatio }
  } finally {
    if (original === undefined) delete globalThis.Image
    else globalThis.Image = original
  }
}

async function gateW1E(ctx) {
  const { dir, ffmpeg, ffprobe, signal } = ctx
  const square = writePng(dir, 'square')
  const decoded = await decodeImageBufferToRgb(ffmpeg, fs.readFileSync(square), signal)
  assert.deepEqual([decoded.width, decoded.height], [128, 128])
  async function render(manual) {
    const { manifest, ...choice } = await storyboardManifest(square, decoded, manual)
    const out = path.join(dir, manual ? 'manual.mp4' : 'auto.mp4')
    const { args, warnings } = productionCommand(manifest, out)
    await ffmpegRun(ffmpeg, args, signal)
    const inspection = await inspectStreams(ffprobe, ffmpeg, out, signal)
    const { width, height } = manifest.profile
    const v = inspection.video
    const valid = inspection.decoded && v.codec_name === 'h264' && +v.nb_read_frames === 30 &&
      v.avg_frame_rate === '30/1' && v.width === width && v.height === height && height === 1080
    return { ...choice, width, height, warnings, inspection,
      green: valid && width === 1920 && choice.aspectRatio === '16:9',
      red: valid && width === 1080 && choice.aspectRatio === '1:1' && choice.source === 'auto-first-visual' }
  }
  const auto = await render(false), manual = await render(true)
  const expectFixed = Boolean(ctx['assert-w1e-fixed'])
  return { auto, manual, expectFixed, passed: manual.green && manual.source === 'explicit' && (expectFixed ? auto.green : auto.red) }
}

// Stream one decoded RGB raster at a time and insist on the entire 30-frame clip.
async function pixels({ ffmpeg, signal }, file, width, height, measure) {
  const raster = Buffer.allocUnsafe(width * height * 3)
  const samples = []
  let offset = 0, frame = 0
  await ffmpegRun(ffmpeg, ['-i', file, '-an', '-pix_fmt', 'rgb24', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], signal, {
    onStdout(chunk) {
      let start = 0
      while (start < chunk.length) {
        const count = chunk.copy(raster, offset, start)
        offset += count
        start += count
        if (offset === raster.length) {
          const score = measure(raster, frame)
          if (score) samples.push({ frame, ...score })
          offset = 0
          frame++
        }
      }
    },
  })
  assert.deepEqual([frame, offset], [30, 0])
  return samples
}

export function judgeSubtitle(samples) {
  const lit = s => s.MAE_0 >= 220 && s.Q_W >= 0.98
  const dark = s => s.MAE_0 <= 12 && s.Q_W <= 0.02
  const exact = end => samples.length === 30 && samples.every((s, n) =>
    s.frame === n && (n >= 10 && n < end ? lit(s) : dark(s)))
  return { samples, visible: samples.filter(lit).map(s => s.frame), green: exact(20), extraFrame: exact(21) }
}

async function gateSubtitle(ctx) {
  const { dir, ffmpeg, signal } = ctx
  const caption = writePng(dir, 'white-box')
  const head = buildTextOverlayGraph([{ path: caption, startFrame: 10, endFrame: 20 }], 1, 'base', 30, 'yuv420p')
  async function render(name, condition) {
    const out = path.join(dir, name + '.mp4')
    const graph = condition
      ? ['[0:v]settb=1/30,setpts=N[base]', '[1:v]settb=1/30,setpts=N[caption]',
        `[base][caption]overlay=0:0:enable='${condition}',format=yuv420p[out]`]
      : ['[0:v]setpts=PTS-STARTPTS[base]', ...head.filters]
    const input = condition ? ['-loop', '1', '-framerate', '30', '-t', '1', '-i', caption] :
      head.inputs.flatMap(i => [...i.inputArgs, '-i', i.path])
    await ffmpegRun(ffmpeg, ['-f', 'lavfi', '-i', 'color=black:s=1920x1080:r=30:d=1', ...input,
      '-filter_complex', graph.join(';'), '-map', condition ? '[out]' : head.videoLabel,
      '-c:v', 'libx264', '-crf', '23', '-pix_fmt', 'yuv420p', out], signal)
    return judgeSubtitle(await pixels(ctx, out, 1920, 1080, rgb => measureCounterexampleAFrame(rgb)))
  }
  const diagnostic = await render('head')
  const reference = await render('half-open', 'gte(t,10/30)*lt(t,20/30)')
  const A1 = await render('extra-frame', 'gte(t,10/30)*lt(t,21/30)')
  const A2 = await render('inclusive', 'between(t,0.333333,0.666667)')
  return { diagnostic, reference, A1, A2, passed: diagnostic.green && reference.green && A1.extraFrame && A2.extraFrame }
}

export function cropBeforeTranslate(graph) {
  const mutated = graph.replace(/(\]scale=w=\d+:h=\d+:force_original_aspect_ratio=\w+)(?=\[)/, '$1,crop=1080:1080:420:0')
  assert.notEqual(mutated, graph, 'framing_filter_missing')
  return mutated
}

async function gateCrop(ctx) {
  const { dir, ffmpeg, signal } = ctx
  const { computeFramedRect } = workbench('timeline/clipFraming')
  const { framingToMediaStyle } = workbench('preview/previewMediaFraming')
  const transform = { fit: 'cover', scale: 1, offsetX: 0.25, offsetY: 0 }
  const manifest = videoManifest([0], 30)
  Object.assign(manifest.profile, { width: 1080, fps: 30, audioMode: 'mute', audioCodec: 'none' })
  manifest.timeline.fps = 30
  manifest.assets.video0 = { id: 'video0', absolutePath: writePng(dir, 'stripes'), kind: 'image', width: 1920, height: 1080 }
  manifest.timeline.tracks[0].clips[0].transform = transform
  async function render(name, mutation) {
    const out = path.join(dir, name + '.mp4')
    const { args } = productionCommand(manifest, out, mutation)
    await ffmpegRun(ffmpeg, args, signal)
    return pixels(ctx, out, 1080, 1080, (rgb, f) => [0, 15, 29].includes(f) ? measureCounterexampleBFrame(rgb) : null)
  }
  const production = await render('cover'), B = await render('crop-first', cropBeforeTranslate)
  return { production, B, rect: computeFramedRect(transform, 1080, 1080, 1920, 1080),
    css: framingToMediaStyle(transform, { width: 1080, height: 1080 }),
    passed: production.length === 3 && production.every(s => s.passed) && B.length === 3 &&
      // 先裁再平移：那一块露出来的是成片的底色，不是画面。
      B.every(s => !s.passed && [s.meanR, s.meanG, s.meanB].every(mean => mean <= 25)) }
}

async function gatePositive(ctx) {
  const { ffmpeg, ffprobe, dir, signal } = ctx
  const file = path.join(dir, 'positive-av-preview.mp4')
  const { args } = productionCommand(videoManifest([48], 24), file)
  await ffmpegRun(ffmpeg, args, signal)
  const av = await verifyPositiveAvMp4(ffprobe, ffmpeg, file, signal)
  const frames = [0, 12, 23]
  const source = await sequentialRgb(ctx, fixture, frames.map(f => f + 48))
  const output = await sequentialRgb(ctx, file, frames)
  const matches = frames.map((frame, i) => ({ frame, rgbMae: measureRgbMae(output[i], source[i]) }))
  const mcp = ctx['with-mcp'] ? await (await import('../perf/video-experience/mcpAcceptance.mjs')).positiveLoop(ctx) : { status: 'skipped' }
  return { av, matches, mcp, passed: av.passed && matches.every(entry => entry.rgbMae <= 6) &&
    (!ctx['with-mcp'] || mcp.status === 'passed') }
}

export async function runAcceptance(ctx) {
  const start = nowMs()
  const gates = { G8: gateW1E, G9: gateSubtitle, G10: gateCrop, G11: gatePositive }
  for (const [id, gate] of Object.entries(gates)) {
    ctx.signal.throwIfAborted()
    ctx.stage(id)
    console.error(`[acceptance ${id}]`)
    try {
      ctx.evidence[id] = await gate(ctx)
    } catch (error) {
      ctx.signal.throwIfAborted()
      console.error(`[acceptance ${id}] ${error.message}`)
      ctx.evidence[id] = { passed: false, code: /^[a-z_0-9]+$/.test(error.message) ? error.message : 'gate_execution_failed' }
    }
    ctx.evidence.samples.push({ gate: id, passed: ctx.evidence[id].passed })
  }
  const failed = ctx.evidence.samples.filter(s => !s.passed).map(s => s.gate)
  return { response: [nowMs() - start], status: failed.length ? 'failed' : 'passed', failure: { code: 'acceptance_failed', failed } }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await cli(parseAcceptance, runAcceptance)
