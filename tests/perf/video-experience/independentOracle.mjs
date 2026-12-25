// Expectations here depend only on decoded samples, integer coordinates and the frozen card.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { ffmpegRun, probeJson } from './capabilities.mjs'
import { withTempDir } from './fixtures.mjs'

const mean = values => values.reduce((a, b) => a + b, 0) / values.length
const tags = ['color_space', 'color_primaries', 'color_transfer', 'color_range']
const limited709 = stream => tags.every((key, i) => stream[key] === (i === 3 ? 'tv' : 'bt709'))

export async function inspectStreams(ffprobe, ffmpeg, file, signal) {
  const { streams } = await probeJson(ffprobe, file, ['-count_frames', '-show_streams'], signal)
  const video = streams.filter(s => s.codec_type === 'video'), audio = streams.filter(s => s.codec_type === 'audio')
  const { code, stderr } = await ffmpegRun(ffmpeg, ['-i', file, '-map', '0:v', '-map', '0:a?',
    '-f', 'null', '-'], signal, { allowFailure: true })
  // No container filename, stream tags, stderr or command line enters the receipt.
  const keys = ['codec_name', 'profile', 'width', 'height', 'pix_fmt', 'avg_frame_rate', 'nb_frames',
    'nb_read_frames', 'duration', 'sample_aspect_ratio', 'sample_rate', 'channels', 'time_base', ...tags]
  const pick = stream => Object.fromEntries(keys.filter(k => stream?.[k] !== undefined).map(k => [k, stream[k]]))
  return { videoStreams: video.length, audioStreams: audio.length, video: pick(video[0]), audio: pick(audio[0]),
    decodeExit: code, stderrEmpty: stderr.length === 0, decoded: code === 0 && !stderr }
}

export async function inspectMp4WithFfprobeAndDecode(ffprobe, ffmpeg, mp4Path, signal) {
  const result = await inspectStreams(ffprobe, ffmpeg, mp4Path, signal)
  const { video: v, audio: a } = result
  const { frames } = await probeJson(ffprobe, mp4Path, ['-select_streams', 'v:0', '-show_frames',
    '-show_entries', 'frame=pts,pkt_pts,best_effort_timestamp'], signal)
  const [num, den] = (v.time_base ?? '').split('/').map(Number)
  const pts = frames.map(f => Number(f.pts ?? f.pkt_pts ?? f.best_effort_timestamp))
  const badPts = pts.findIndex((p, i) => !Number.isFinite(p) ||
    (i > 0 && (p <= pts[i - 1] || (p - pts[i - 1]) * num * 24 !== den)))
  const checks = {
    video: result.videoStreams === 1 && v.codec_name === 'h264' && v.width === 1920 && v.height === 1080 &&
      v.pix_fmt === 'yuv420p' && v.avg_frame_rate === '24/1' && v.sample_aspect_ratio === '1:1',
    frames: +v.nb_frames === 1440 && +v.nb_read_frames === 1440 && frames.length === 1440,
    pts: pts[0] === 0 && badPts === -1, videoDuration: Math.abs(+v.duration - 60) <= num / den,
    audio: result.audioStreams === 1 && a.codec_name === 'aac' && a.profile === 'LC' &&
      +a.sample_rate === 48000 && a.channels === 2,
    audioDuration: Math.abs(+a.duration - 60) <= 1024 / 48000,
    color: limited709(v), decode: result.decoded,
  }
  return { ...result, badPts, checks, passed: Object.values(checks).every(Boolean) }
}

export const qualityWindows = [
  ['seam-real-1', 228], ['cut-1', 468], ['seam-clone', 708],
  ['cut-2', 948], ['seam-real-2', 1188], ['steady', 1296],
]

export function psnrFromMse(values) {
  assert.ok(values.length && values.every(n => Number.isFinite(n) && n >= 0))
  const mse = mean(values)
  return mse === 0 ? { mse, perfectMatch: true, psnr: null } :
    { mse, perfectMatch: false, psnr: 10 * Math.log10(255 ** 2 / mse) }
}

export function statsRows(file, count) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(line => /^n:/.test(line))
  assert.equal(lines.length, count, 'incomplete_quality_stats')
  return lines.map((line, i) => {
    const fields = Object.fromEntries([...line.matchAll(/(\w+):\s*([-\d.e+]+)/gi)].map(([, k, v]) => [k, +v]))
    assert.equal(fields.n, i + 1)
    return fields
  })
}

// Select all six disjoint windows in a single sequential decode per file. Disable framesync
// repetition and require both streams to supply exactly 144 pairs.
export async function evaluateSixWindowQuality(ffmpeg, candidateMp4, referenceMkv, signal) {
  return withTempDir(async cwd => {
    const selection = qualityWindows.map(([, n]) => `between(n,${n},${n + 23})`).join('+')
    const branch = i => `[${i}:v]select='${selection}',settb=1/24,setpts=N,format=yuv420p,split=2[s${i}][p${i}]`
    const graph = [branch(0), branch(1),
      '[s0][s1]ssim=stats_file=s.log:shortest=1:repeatlast=0[s]',
      '[p0][p1]psnr=stats_file=p.log:stats_version=2:shortest=1:repeatlast=0[p]'].join(';')
    await ffmpegRun(ffmpeg, ['-i', candidateMp4, '-i', referenceMkv, '-filter_complex', graph,
      '-map', '[s]', '-map', '[p]', '-an', '-f', 'null', '-'], signal, { cwd })
    const ssim = statsRows(path.join(cwd, 's.log'), 144), psnr = statsRows(path.join(cwd, 'p.log'), 144)
    return qualityWindows.map(([id, start], index) => {
      const frames = Array.from({ length: 24 }, (_, j) => {
        const k = 24 * index + j
        const { All, Y, U, V } = ssim[k], p = psnr[k]
        assert.ok([All, Y, U, V].every(Number.isFinite))
        return { frame: start + j, ssim: All, Y, U, V, ...psnrFromMse([p.mse_avg]),
          planes: ['y', 'u', 'v'].map(key => psnrFromMse([p['mse_' + key]])) }
      })
      const worstS = frames.reduce((a, b) => a.ssim < b.ssim ? a : b)
      const worstP = frames.reduce((a, b) => a.mse > b.mse ? a : b)
      const ssimMean = mean(frames.map(f => f.ssim)), window = psnrFromMse(frames.map(f => f.mse))
      const [s, minS, p, minP] = id.startsWith('seam') ? [0.950, 0.900, 32, 28] : [0.970, 0.930, 34, 30]
      const passed = ssimMean >= s && worstS.ssim >= minS && (window.perfectMatch || window.psnr >= p) &&
        (worstP.perfectMatch || worstP.psnr >= minP)
      return { id, start, end: start + 24, ssimMean, ssimMin: worstS.ssim, worstSsimFrame: worstS.frame,
        ...window, worstPsnrFrame: worstP.frame, psnrMin: worstP.psnr, thresholds: { s, minS, p, minP }, passed, frames }
    })
  })
}

const expectedBars = [[16, 128, 128], [71, 128, 128], [126, 128, 128],
  [181, 128, 128], [235, 128, 128], [126, 100, 184]]

export function measureBars(bytes) {
  const size = 1920 * 1080
  assert.equal(bytes.length, size * 1.5)
  const bars = expectedBars.map((expected, i) => {
    const actual = [0, size, size * 1.25].map((offset, plane) => {
      const d = plane ? 2 : 1
      let sum = 0
      for (let y = 340 / d; y < 740 / d; y++) {
        const row = offset + (y * 1920 + i * 320 + 80) / d
        for (let x = 0; x < 160 / d; x++) sum += bytes[row + x]
      }
      return sum * d * d / (160 * 400)
    })
    return { expected, actual, passed: expected.every((v, c) => Math.abs(actual[c] - v) <= 3) }
  })
  return { bars, contrast: bars[4].actual[0] - bars[0].actual[0] }
}

export async function verifyPhoneFullRangeConversion(ffmpeg, ffprobe, fullMp4, tvMp4, unscaledMp4, signal) {
  const stream = async file => (await probeJson(ffprobe, file, ['-show_streams'], signal)).streams[0]
  const full = await stream(fullMp4), tv = await stream(tvMp4), mutation = await stream(unscaledMp4)
  async function read(file) {
    // Read the decoder's native bytes. Requesting an output range here would repair a bad sample.
    return measureBars((await ffmpegRun(ffmpeg, ['-i', file, '-frames:v', '1', '-f', 'rawvideo', '-'], signal)).stdout)
  }
  const converted = await read(tvMp4), unscaled = await read(unscaledMp4)
  const shape = s => s.width === 1920 && s.height === 1080 && +s.nb_frames === 48 && s.avg_frame_rate === '24/1'
  const inputPc = shape(full) && full.color_range === 'pc' && full.color_space === 'bt709' && full.pix_fmt === 'yuvj420p'
  const tv709 = shape(tv) && limited709(tv) && tv.pix_fmt === 'yuv420p'
  const mutationCaught = shape(mutation) && limited709(mutation) && unscaled.bars.some(b => !b.passed)
  return { inputPc, tv709, converted, unscaled, mutationCaught,
    passed: inputPc && tv709 && mutationCaught && converted.contrast >= 213 && converted.bars.every(b => b.passed) }
}

/** 从头顺着解码取第几张，不跳转，所以拿它当标准答案。 */
export async function sequentialRgb({ ffmpeg, signal }, source, indices, { width, height } = { width: 768, height: 432 }) {
  const { stdout } = await ffmpegRun(ffmpeg, ['-i', source, '-an', '-vf',
    `select='${indices.map(n => `eq(n,${n})`).join('+')}',scale=${width}:${height},format=rgb24`,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], signal)
  const size = width * height * 3
  assert.equal(stdout.length, indices.length * size)
  return indices.map((_, i) => stdout.subarray(i * size, (i + 1) * size))
}

export function measureRgbMae(actual, expected) {
  assert.ok(actual.length > 0 && actual.length === expected.length && actual.length % 3 === 0)
  let sum = 0
  for (let i = 0; i < actual.length; i++) sum += Math.abs(actual[i] - expected[i])
  return sum / actual.length
}

export async function decodeImageBufferToRgb(ffmpeg, input, signal) {
  const codec = input[0] === 0x89 ? 'png' : 'mjpeg'
  const { stdout } = await ffmpegRun(ffmpeg, ['-f', 'image2pipe', '-c:v', codec, '-i', 'pipe:0', '-c:v', 'ppm',
    '-pix_fmt', 'rgb24', '-f', 'image2pipe', 'pipe:1'], signal, { input })
  const header = /^P6\n(\d+) (\d+)\n255\n/.exec(stdout.toString('ascii', 0, 64))
  assert.ok(header, 'missing_rgb_frame')
  const width = +header[1], height = +header[2], rgb = stdout.subarray(header[0].length)
  assert.equal(rgb.length, width * height * 3, 'expected_one_rgb_frame')
  return { width, height, rgb }
}

export async function verifyPositiveAvMp4(ffprobe, ffmpeg, file, signal) {
  const result = await inspectStreams(ffprobe, ffmpeg, file, signal)
  const { video: v, audio: a } = result
  const raw = async args => (await ffmpegRun(ffmpeg, ['-i', file, ...args, '-'], signal)).stdout
  const y = await raw(['-an', '-vf', 'scale=64:36,format=yuv420p,extractplanes=y', '-f', 'rawvideo'])
  const pcm = await raw(['-vn', '-c:a', 'pcm_s16le', '-f', 's16le'])
  assert.ok(y.length && pcm.length && pcm.length % 2 === 0, 'empty_av_decode')
  const mu_Y = mean(y), sigma_Y = Math.sqrt(mean(Array.from(y, value => (value - mu_Y) ** 2)))
  let peak = 0
  for (let i = 0; i < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)))
  return { ...result, mu_Y, sigma_Y, pcmSamples: pcm.length / 2, peak,
    passed: result.decoded && result.videoStreams === 1 && result.audioStreams === 1 &&
      v.codec_name === 'h264' && v.width === 1920 && v.height === 1080 && v.avg_frame_rate === '24/1' &&
      +v.nb_read_frames === 24 && a.codec_name === 'aac' && y.length === 64 * 36 * 24 &&
      mu_Y > 16 && mu_Y < 240 && sigma_Y >= 15 && peak > 0 }
}

function scanRoi(rgb, width, height, [x0, x1, y0, y1], visit) {
  assert.equal(rgb.length, width * height * 3)
  assert.ok(x1 <= width && y1 <= height && x1 > x0 && y1 > y0)
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 3
      visit(rgb[i], rgb[i + 1], rgb[i + 2])
    }
  }
  return (x1 - x0) * (y1 - y0)
}

export function measureCounterexampleAFrame(rgb, width = 1920, height = 1080) {
  let sum = 0, white = 0
  const n = scanRoi(rgb, width, height, [540, 1380, 830, 930], (r, g, b) => {
    sum += r + g + b
    if (Math.min(r, g, b) >= 200) white++
  })
  return { MAE_0: sum / (3 * n), Q_W: white / n }
}

export function measureCounterexampleBFrame(rgb, width = 1080, height = width) {
  assert.equal(width, height)
  const ratio = width / 1080
  const roi = [Math.ceil(40 * ratio), Math.floor(230 * ratio), Math.ceil(300 * ratio), Math.floor(780 * ratio)]
  let red = 0, green = 0, blue = 0, dominance = 0, hits = 0
  const n = scanRoi(rgb, width, height, roi, (r, g, b) => {
    red += r
    green += g
    blue += b
    dominance += r - Math.max(g, b)
    if (r >= 200 && g <= 50 && b <= 50) hits++
  })
  const meanR = red / n, meanG = green / n, meanB = blue / n
  const MAE_R = (255 - meanR + meanG + meanB) / 3, D_R = dominance / n, Q_R = hits / n
  return { meanR, meanG, meanB, MAE_R, D_R, Q_R,
    passed: meanR >= 230 && meanG <= 25 && meanB <= 25 && MAE_R <= 20 && D_R >= 180 && Q_R >= 0.98 }
}
