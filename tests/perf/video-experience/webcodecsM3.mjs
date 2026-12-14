import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ffmpegRun, probeJson, runCancellableProcess } from './capabilities.mjs'
import { fixture, makeProbe, probeVideoFilter, x264ProbeArgs } from './fixtures.mjs'
import { statsRows } from './independentOracle.mjs'

const rawArgs = ['-f', 'rawvideo', '-s', '1920x1080', '-pix_fmt', 'yuv420p', '-r', '30']
const videoArgs = ['-select_streams', 'v:0', '-show_streams', '-show_packets',
  '-show_entries', 'stream=codec_name,profile,level,width,height:packet=size']

// ffprobe prints a 16-byte hex column followed by an ASCII rendering (which may itself look like hex).
export function unpackHex(text, size) {
  const rows = text.split(/\r?\n/).filter(Boolean)
  const data = Buffer.concat(rows.map(line => {
    assert.match(line, /^[a-f0-9]{8}: /i)
    return Buffer.from(line.slice(10, 49).replaceAll(' ', ''), 'hex')
  }))
  if (size !== undefined) assert.equal(data.length, Number(size))
  else assert.ok(data.length > 0)
  return data.toString('base64')
}

export function demux({ streams, packets }) {
  const tracks = {}
  for (const s of streams) {
    const chunks = packets.filter(p => p.stream_index === s.index).map(p => ({
      type: p.flags.includes('K') ? 'key' : 'delta', timestamp: Math.round(+p.pts_time * 1e6),
      duration: Math.round(+p.duration_time * 1e6), data: unpackHex(p.data, p.size),
    }))
    assert.ok(chunks.length > 0 && chunks.every(c => Number.isSafeInteger(c.timestamp) && c.duration > 0))
    tracks[s.codec_type] = { description: unpackHex(s.extradata, s.extradata_size), chunks }
  }
  // Keep packet order (DTS). Only presentation timestamps are monotonic after decoding.
  const pts = tracks.video.chunks.map(c => c.timestamp).sort((a, b) => a - b)
  assert.equal(pts.length, 90)
  assert.ok(pts.every((t, i) => Math.abs(t - i * 1e6 / 30) <= 1))
  assert.equal(Buffer.from(tracks.video.description, 'base64').subarray(0, 4).toString('hex'), '01640028')
  assert.equal(Buffer.from(tracks.audio.description, 'base64')[0] >> 3, 2)
  return tracks
}

async function quality(ctx, file, raw, log) {
  const { ffprobe, ffmpeg, signal, dir } = ctx
  const { streams: [v], packets } = await probeJson(ffprobe, file, videoArgs, signal)
  assert.deepEqual([v.codec_name, v.profile, v.level, v.width, v.height, packets.length], ['h264', 'High', 40, 1920, 1080, 90])
  const { frames } = await probeJson(ffprobe, file, ['-select_streams', 'v:0', '-show_frames',
    '-show_entries', 'frame=key_frame'], signal)
  assert.equal(frames.length, 90)
  const keys = frames.flatMap((frame, i) => frame.key_frame ? [i] : [])
  assert.deepEqual(keys, [0, 30, 60])
  const branch = i => `[${i}:v]settb=1/30,setpts=N,format=yuv420p[v${i}]`
  const graph = [branch(0), branch(1), `[v0][v1]ssim=stats_file=${log}:shortest=1:repeatlast=0[out]`].join(';')
  await ffmpegRun(ffmpeg, ['-i', file, ...rawArgs, '-i', raw, '-filter_complex', graph,
    '-map', '[out]', '-an', '-f', 'null', '-'], signal, { cwd: dir })
  const scores = statsRows(path.join(dir, log), 90).map(s => s.All)
  assert.ok(scores.every(Number.isFinite))
  return { keys, bitrate: 8 * packets.reduce((n, p) => n + Number(p.size), 0) / 3,
    ssim: scores.reduce((n, score) => n + score, 0) / scores.length, scores }
}

export function compareQuality(wc, x264) {
  const bitrateDiff = Math.abs(wc.bitrate - x264.bitrate) / x264.bitrate
  // A 6-decimal per-frame SSIM mean can be exactly 0.01 apart. Subtract in
  // integer millionths before dividing to keep that inclusive boundary.
  const total = scores => scores.reduce((sum, score) => sum + Math.round(score * 1e6), 0)
  assert.equal(wc.scores.length, 90)
  assert.equal(x264.scores.length, 90)
  const deltaSsim = (total(wc.scores) - total(x264.scores)) / (90 * 1e6)
  const status = bitrateDiff > 0.05 ? 'bitrate_not_comparable' : deltaSsim >= -0.01 ? 'passed' : 'quality_failed'
  return { wc, x264, bitrateDiff, deltaSsim, status }
}

export function evaluateG12(platform, evidence, runs) {
  const { hardware, matrix, samples, quality: comparison, encode } = evidence
  const paired = samples.filter(s => s.mode === 'prefer-hardware')
  const complete = s => s?.status === 'passed' && s.visibility === 'visible' && s.observer &&
    s.decoded === 90 && s.presented + s.dropped === 90 && s.missing === 0 && s.stale === 0 &&
    Number.isFinite(s.frameGapP95) && Number.isFinite(s.presentedGapP95Ms)
  const checks = {
    windowsIgpu: platform === 'win32' && hardware.integrated === true,
    hardware: hardware.status === 'verified',
    staticSupport: matrix.length === 6 && matrix.every(item => item.status === 'supported'),
    scheduling: evidence.backgroundThrottling === false && paired.length === runs &&
      paired.every(({ video, webcodecs: w }) => complete(video) && complete(w) && Math.abs(w.audioFrames - 144000) <= 2048 &&
        w.submitted + w.late === 90 && Number.isFinite(w.decodedGapP95Ms) &&
        w.frameGapP95 <= 33 && w.frameGapP95 <= video.frameGapP95 &&
        w.dropped <= video.dropped && w.longTasks.length <= video.longTasks.length),
    h264: encode.video.status === 'passed' && encode.video.frames === 90,
    aac: encode.audio.status === 'passed' && encode.audio.packets > 0,
    bitrate: comparison?.bitrateDiff <= 0.05,
    ssim: comparison?.status === 'passed' && comparison.deltaSsim >= -0.01,
  }
  return { checks, eligible_for_separate_step5_proposal: Object.values(checks).every(Boolean) }
}

export async function runM3(ctx) {
  const { dir, runs, signal, ffmpeg, ffprobe, evidence } = ctx
  evidence.eligible_for_separate_step5_proposal = false
  const { quietElectronSpawn } = await import('../../ux/_launchApp.mjs')
  ctx.stage('m3_prepare')
  const media = await makeProbe(ctx)
  const tracks = demux(await probeJson(ffprobe, media, ['-show_packets', '-show_streams', '-show_data'], signal))
  fs.writeFileSync(path.join(dir, 'tracks.json'), JSON.stringify(tracks))
  const raw = path.join(dir, 'lossless.i420'), reference = path.join(dir, 'x264.h264')
  await ffmpegRun(ffmpeg, ['-i', fixture, '-an', '-vf', probeVideoFilter, '-fps_mode', 'passthrough',
    '-f', 'rawvideo', raw], signal)
  assert.equal(fs.statSync(raw).size, 90 * 1920 * 1080 * 1.5)
  await ffmpegRun(ffmpeg, [...rawArgs, '-i', raw, ...x264ProbeArgs, '-f', 'h264', reference], signal)
  ctx.stage('m3_electron')
  const entry = fileURLToPath(new URL('m3-electron-main.cjs', import.meta.url))
  const { command, args, options } = quietElectronSpawn([entry], {
    env: { ...process.env, VIDEO_PROBE_ROOT: dir, VIDEO_PROBE_RUNS: String(runs) },
  })
  await runCancellableProcess(command, args, { ...options, signal, cwd: dir, timeoutMs: 120000 + 45000 * (runs + 1) })
  Object.assign(evidence, JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')))
  ctx.stage('m3_encode_quality')
  if (evidence.encode.video.status === 'passed') {
    try {
      const x264 = await quality(ctx, reference, raw, 'x264.log')
      const wc = await quality(ctx, path.join(dir, 'wc.h264'), raw, 'wc.log')
      evidence.quality = compareQuality(wc, x264)
    } catch {
      signal.throwIfAborted()
      evidence.quality = { status: 'decode_or_profile_failed' }
    }
  }
  Object.assign(evidence, evaluateG12(process.platform, evidence, runs))
  const response = evidence.samples.filter(s => s.mode === 'prefer-hardware').map(s => s.webcodecs.frameGapP95)
  if (response.length !== runs || !response.every(Number.isFinite)) {
    return { status: 'capability_unavailable', failure: { code: 'unsupported_or_unstable_playback' } }
  }
  return { response }
}
