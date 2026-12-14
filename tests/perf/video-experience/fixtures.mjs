import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import { cleanupTestTemp, makeTempDir } from '../../../scripts/_test-temp.mjs'
import { ffmpegRun, probeJson, sha256 } from './capabilities.mjs'

export const fixture = fileURLToPath(new URL('../../ux/fixtures/canvas-follow-hand-1080p15.mp4', import.meta.url))
export const fixtureSha256 = 'd23b9c61ef20a41e2f570ac7e740ab39a59570218d223ba21bfc8c2e7313be20'
export const colorTags = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
export const tvTags = [...colorTags, '-color_range', 'tv']
export const probeVideoFilter = 'trim=start_frame=48:end_frame=120,setpts=PTS-STARTPTS,fps=30,format=yuv420p'
export const x264ProbeArgs = ['-c:v', 'libx264', '-profile:v', 'high', '-level:v', '4.0', '-preset', 'medium',
  '-b:v', '6000k', '-g', '30', '-keyint_min', '30', '-sc_threshold', '0', ...tvTags]

export async function withTempDir(fn) {
  const dir = makeTempDir('nomi-video-step0-')
  try {
    return await fn(dir)
  } finally {
    cleanupTestTemp(dir)
  }
}

export async function verifyFixture(ffprobe, signal) {
  if (fs.statSync(fixture, { throwIfNoEntry: false })?.size !== 6135884 ||
      await sha256(fixture, signal) !== fixtureSha256) {
    throw Object.assign(new Error('fixture_missing_or_changed'), { status: 'stale_mismatch', exitCode: 2 })
  }
  const { streams } = await probeJson(ffprobe, fixture, ['-show_streams'], signal)
  const v = streams.find(s => s.codec_type === 'video'), a = streams.find(s => s.codec_type === 'audio')
  assert.deepEqual([v.width, v.height, v.avg_frame_rate, +v.nb_frames, +v.duration, v.codec_name,
    a.codec_name, +a.sample_rate, a.channels], [1920, 1080, '24/1', 360, 15, 'h264', 'aac', 44100, 2])
  return fixtureSha256
}

function uint32(n) {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(n)
  return bytes
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data])
  return Buffer.concat([uint32(data.length), body, uint32(crc32(body))])
}

// A fixed 5x7 glyph mask for "NOMI 24". No font or browser dependency.
const glyphs = [
  [17, 25, 25, 21, 19, 19, 17], [14, 17, 17, 17, 17, 17, 14],
  [17, 27, 21, 21, 17, 17, 17], [31, 4, 4, 4, 4, 4, 31], [],
  [14, 17, 1, 2, 4, 8, 31], [2, 6, 10, 18, 31, 2, 2],
]

export function pngFixture(kind) {
  const [w, h] = kind === 'square' ? [128, 128] : [1920, 1080]
  const stride = 4 * w + 1
  const pixels = Buffer.alloc(stride * h) // filter byte 0, alpha 0
  function rect(x0, x1, y0, y1, rgba) {
    for (let y = y0; y < y1; y++) pixels.fill(rgba, stride * y + 1 + 4 * x0, stride * y + 1 + 4 * x1)
  }
  const white = Buffer.from([255, 255, 255, 255]), red = Buffer.from([255, 0, 0, 255])
  const green = Buffer.from([0, 255, 0, 255]), blue = Buffer.from([0, 0, 255, 255])
  switch (kind) {
    case 'white-box': rect(480, 1440, 800, 960, white); break
    case 'black': rect(0, w, 0, h, Buffer.from([0, 0, 0, 255])); break
    case 'square':
      rect(0, 64, 0, h, red)
      rect(64, 128, 0, h, green)
      break
    case 'stripes':
      rect(0, 420, 0, h, red)
      rect(420, 1500, 0, h, green)
      rect(1500, w, 0, h, blue)
      break
    case 'caption':
      rect(240, 1680, 780, 980, Buffer.from([16, 16, 16, 255]))
      glyphs.forEach((rows, i) => rows.forEach((bits, j) => {
        for (let k = 0; k < 5; k++) {
          const x = 490 + (i * 7 + k) * 20, y = 810 + j * 20
          if (bits & (16 >> k)) rect(x, x + 20, y, y + 20, white)
        }
      }))
      break
    default: throw new Error('unknown_png_fixture')
  }
  const header = Buffer.concat([uint32(w), uint32(h), Buffer.from([8, 6, 0, 0, 0])])
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
}

export function writePng(dir, kind) {
  const file = path.join(dir, kind + '.png')
  fs.writeFileSync(file, pngFixture(kind))
  return file
}

function phoneFrame() {
  const bars = [[0, 128, 128], [64, 128, 128], [128, 128, 128],
    [192, 128, 128], [255, 128, 128], [128, 96, 192]]
  return Buffer.concat([0, 1, 2].map(channel => {
    const factor = channel ? 2 : 1
    const row = Buffer.concat(bars.map(bar => Buffer.alloc(320 / factor, bar[channel])))
    return Buffer.alloc(row.length * 1080 / factor, row)
  }))
}

export async function makePhoneFull({ ffmpeg, dir, signal }) {
  const file = path.join(dir, 'phone-full.mp4')
  await ffmpegRun(ffmpeg, ['-f', 'rawvideo', '-pix_fmt', 'yuvj420p', '-s', '1920x1080', '-r', '24',
    ...colorTags, '-color_range', 'pc', '-i', 'pipe:0', '-c:v', 'libx264', '-crf', '0', '-pix_fmt', 'yuvj420p',
    ...colorTags, '-color_range', 'pc', file], signal, { input: Array(48).fill(phoneFrame()) })
  return file
}

export async function makeFrameSource({ ffmpeg, ffprobe, dir, signal }, fps) {
  assert.ok(fps === 24 || fps === 30)
  const file = path.join(dir, `source-${fps}.mp4`), gop = String(2 * fps)
  await ffmpegRun(ffmpeg, ['-stream_loop', '3', '-i', fixture, '-an', '-vf',
    `trim=end_frame=1440,settb=1/24,setpts=N,fps=${fps},format=yuv420p`, '-c:v', 'libx264',
    '-preset', 'medium', '-crf', '18', '-g', gop, '-keyint_min', gop, '-sc_threshold', '0', file], signal)
  const { streams: [v] } = await probeJson(ffprobe, file, ['-count_frames', '-show_streams'], signal)
  assert.deepEqual([v.codec_name, v.width, v.height, +v.nb_read_frames, v.avg_frame_rate],
    ['h264', 1920, 1080, 60 * fps, `${fps}/1`])
  return file
}

export async function makeProbe({ ffmpeg, ffprobe, dir, signal }) {
  const file = path.join(dir, 'probe-3s.mp4')
  await ffmpegRun(ffmpeg, ['-i', fixture, '-filter_complex',
    `[0:v]${probeVideoFilter}[v];[0:a]atrim=start=2:end=5,asetpts=PTS-STARTPTS,aresample=48000[a]`,
    '-map', '[v]', '-map', '[a]', ...x264ProbeArgs, '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k',
    '-movflags', '+faststart', file], signal)
  const { streams: [v, a] } = await probeJson(ffprobe, file, ['-count_frames', '-show_streams', '-show_data'], signal)
  assert.deepEqual([v.width, v.height, v.avg_frame_rate, +v.nb_read_frames, v.codec_name, v.profile, v.level,
    a.codec_name, a.profile, +a.sample_rate, a.channels], [1920, 1080, '30/1', 90, 'h264', 'High', 40, 'aac', 'LC', 48000, 2])
  assert.match(v.extradata, /00000000:\s+0164 0028/i, 'avc1.640028')
  assert.equal((await ffmpegRun(ffmpeg, ['-i', file, '-map', '0:v', '-map', '0:a', '-f', 'null', '-'], signal)).stderr, '')
  return file
}

// Explicit output coordinates rather than offsets computed from the candidate graph.
export function referenceFrame(n) {
  assert.ok(Number.isInteger(n) && n >= 0 && n < 1440)
  for (const [start, left, right] of [[228, 252, 60], [708, 348, -12], [1188, 276, 84]]) {
    const j = n - start
    if (j >= 0 && j < 24) return { left: Math.min(359, left + j), right: Math.max(0, right + j), j }
  }
  return { left: [24, 72, 120, 0, 48, 96][Math.floor(n / 240)] + n % 240 }
}

export function blendFrames(left, right, j, fps) {
  assert.equal(left.length, right.length)
  assert.ok(left.length && Number.isInteger(j) && j >= 0 && j < fps)
  const output = Buffer.allocUnsafe(left.length)
  for (let i = 0; i < output.length; i++) output[i] = ((fps - j) * left[i] + j * right[i]) / fps
  return output
}

export async function makeCenteredReference({ ffmpeg, dir, signal }) {
  const raw = path.join(dir, 'sequential.yuv'), output = path.join(dir, 'reference-centered.mkv')
  const frameBytes = 1920 * 1080 * 3
  await ffmpegRun(ffmpeg, ['-i', fixture, '-an', '-vf',
    'scale=in_color_matrix=bt709:out_color_matrix=bt709:out_range=tv,format=yuv444p',
    '-fps_mode', 'passthrough', '-f', 'rawvideo', raw], signal)
  assert.equal(fs.statSync(raw).size, 360 * frameBytes)
  const fd = fs.openSync(raw, 'r')
  function frame(n) {
    const buffer = Buffer.allocUnsafe(frameBytes)
    assert.equal(fs.readSync(fd, buffer, 0, frameBytes, n * frameBytes), frameBytes)
    return buffer
  }
  async function* frames() {
    for (let n = 0; n < 1440; n++) {
      signal?.throwIfAborted()
      const { left, right, j } = referenceFrame(n)
      yield right === undefined ? frame(left) : blendFrames(frame(left), frame(right), j, 24)
    }
  }
  try {
    await ffmpegRun(ffmpeg, ['-f', 'rawvideo', '-s', '1920x1080', '-r', '24', '-pix_fmt', 'yuv444p',
      '-i', 'pipe:0', '-pix_fmt', 'yuv420p', '-c:v', 'ffv1', ...tvTags, output], signal, { input: frames() })
    return output
  } finally {
    fs.closeSync(fd)
    fs.unlinkSync(raw)
  }
}
