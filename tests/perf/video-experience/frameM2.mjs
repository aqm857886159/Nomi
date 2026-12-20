import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { require as load } from 'tsx/cjs/api'
import { ffmpegRun, nowMs, probeJson, terminateProcessTree } from './capabilities.mjs'
import { quantile, summarizeSamples } from './evidenceSchema.mjs'
import { blendFrames, makeFrameSource, writePng } from './fixtures.mjs'
import { decodeImageBufferToRgb, measureRgbMae } from './independentOracle.mjs'

const { previewResultSchema } = load('../../../electron/shared/agentCapabilities/timelineRead.ts', import.meta.url)
const framing = { fit: 'cover', scale: 1.25, offsetX: 0.10, offsetY: -0.05 }
const rgbBytes = 768 * 432 * 3
const imageBytes = 1920 * 1080 * 3
const seek = (n, fps) => (Math.floor(n * 1e6 / fps) / 1e6).toFixed(6)
const p95 = samples => quantile(samples.map(s => s.totalMs), 0.95)

export function framePoints(fps, seam) {
  if (!seam) return [0, 1, 2 * fps - 1, 2 * fps, 10 * fps, 17 * fps + 7, 30 * fps,
    41 * fps + 5, 50 * fps, 60 * fps - 1].map(frame => ({ frame }))
  return [[0, 6, 12, 23], [1, 12, 23], [6, 12, 18]].flatMap((indices, i) => indices.map(offset => {
    const j = offset === 23 ? fps - 1 : Math.round(offset * fps / 24)
    return { frame: [9.5, 29.5, 49.5][i] * fps + j, seam: i + 1, j,
      handle: i === 1 ? 'clone' : 'realHandle', caption: i === 2 }
  }))
}

// Independent frame indices in the source, including the bounded 15 s clone handles.
// Never seek to a timestamp to obtain expected pixels.
function referenceIndices({ frame, seam, j }, fps) {
  if (!seam) return [frame]
  if (seam === 2) return [Math.min(15 * fps - 1, 14.5 * fps + j), Math.max(0, j - fps / 2)]
  return seam === 1 ? [10.5 * fps + j, 2.5 * fps + j] : [11.5 * fps + j, 3.5 * fps + j]
}

export async function sequentialRgb({ ffmpeg, signal }, source, indices) {
  const filter = selectFrames(indices) + ',scale=768:432,format=rgb24'
  const { stdout } = await ffmpegRun(ffmpeg, ['-i', source, '-an', '-vf', filter,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], signal)
  assert.equal(stdout.length, indices.length * rgbBytes)
  return indices.map((_, i) => stdout.subarray(i * rgbBytes, (i + 1) * rgbBytes))
}

function selectFrames(indices) {
  return `select='${indices.map(n => `eq(n,${n})`).join('+')}'`
}

async function references(ctx, source, points, fps, caption) {
  const { ffmpeg, signal, dir, variant } = ctx
  if (variant === 'M2-A') return sequentialRgb(ctx, source, points.map(p => p.frame))
  const indices = [...new Set(points.flatMap(p => referenceIndices(p, fps)))].sort((a, b) => a - b)
  const file = path.join(dir, 'sequential.raw')
  const framed = variant === 'M2-B'
  // Use an exact crop on the enlarged raster, independent of the measured overlay translation.
  const filter = framed ? 'scale=2400:1350,format=yuv444p,crop=1920:1080:48:189:exact=1' : 'format=yuv444p'
  await ffmpegRun(ffmpeg, ['-i', source, '-an', '-vf', selectFrames(indices) + ',' + filter,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', file], signal)
  assert.equal(fs.statSync(file).size, imageBytes * indices.length)
  const { stdout: rgba } = await ffmpegRun(ffmpeg, ['-i', caption, '-pix_fmt', 'rgba', '-f', 'rawvideo', '-'], signal)
  assert.equal(rgba.length, 1920 * 1080 * 4)
  const fd = fs.openSync(file, 'r')
  function read(n) {
    const data = Buffer.allocUnsafe(imageBytes)
    assert.equal(fs.readSync(fd, data, 0, imageBytes, indices.indexOf(n) * imageBytes), imageBytes)
    return data
  }
  const raw = (input, format, vf) => ffmpegRun(ffmpeg, ['-f', 'rawvideo', '-pix_fmt', format, '-s', '1920x1080',
    '-i', 'pipe:0', '-vf', vf, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], signal, { input })
  try {
    const result = []
    for (const point of points) {
      const [left, right] = referenceIndices(point, fps).map(read)
      const bytes = right ? blendFrames(left, right, point.j, fps) : left
      const { stdout: rgb } = await raw(bytes, 'yuv444p', 'format=rgb24')
      if (framed || point.caption) {
        // The fixed mask is binary alpha. Composite in RGB before the final resample.
        for (let i = 0, k = 0; i < rgb.length; i += 3, k += 4) {
          if (rgba[k + 3] === 255) {
            rgb[i] = rgba[k]
            rgb[i + 1] = rgba[k + 1]
            rgb[i + 2] = rgba[k + 2]
          }
        }
      }
      result.push((await raw(rgb, 'rgb24', 'scale=768:432')).stdout)
    }
    return result
  } finally {
    fs.closeSync(fd)
    fs.unlinkSync(file)
  }
}

function rectangle({ scale, offsetX, offsetY }) {
  const width = 1920 * scale, height = 1080 * scale
  return { width, height, x: (1920 - width) / 2 + offsetX * 1920, y: (1080 - height) / 2 + offsetY * 1080 }
}

export function frameCommand({ variant, source, fps, caption, dir, rect = rectangle(framing) }, point) {
  const png = ['A3', 'A4'].includes(variant), disk = ['A2', 'A4'].includes(variant)
  const file = disk ? path.join(dir, png ? 'frame.png' : 'frame.jpg') : null
  const input = n => ['-ss', seek(n, fps), '-i', source]
  const args = []
  let graph
  if (variant.startsWith('A')) {
    const coarse = variant === 'A5' ? point.frame : Math.max(0, point.frame - 2 * fps)
    args.push(...input(coarse))
    if (variant !== 'A5') args.push('-ss', seek(point.frame - coarse, fps))
    args.push('-vf', 'scale=768:-2')
  } else if (variant.startsWith('B')) {
    const { width, height, x, y } = rect
    args.push(...input(point.frame), '-i', caption)
    graph = `[0:v]trim=end_frame=1,setpts=PTS-STARTPTS,scale=${width}:${height}:in_range=auto:out_range=tv,format=yuv444p[media];` +
      `color=white:s=1920x1080:r=${fps}:d=1,format=yuv444p[base];` +
      `[base][media]overlay=x=${x}:y=${y}:format=yuv444:shortest=1[framed];` +
      '[framed][1:v]overlay=0:0:format=yuv444:shortest=1'
  } else {
    const { seam, j } = point
    const clone = seam === 2, count = clone ? fps / 2 : fps
    args.push(...input([10.5, 14.5, 11.5][seam - 1] * fps), ...input([2.5, 0, 3.5][seam - 1] * fps))
    graph = ['stop', 'start'].map((side, k) => {
      const pad = clone ? `,tpad=${side}_mode=clone:${side}=${count}` : ''
      return `[${k}:v]trim=end_frame=${count}${pad},settb=1/${fps},setpts=N,format=yuv444p[s${k}];`
    }).join('') + '[s0][s1]xfade=transition=fade:duration=1:offset=0,' +
      `trim=start_frame=${j}:end_frame=${j + 1},setpts=PTS-STARTPTS`
    if (point.caption) {
      args.push('-i', caption)
      graph += '[mix];[mix][2:v]overlay=0:0:format=yuv444:shortest=1'
    }
  }
  if (graph) args.push('-filter_complex', graph + ',scale=768:432,format=yuvj420p[out]', '-map', '[out]')
  args.push('-an', '-sn', '-frames:v', '1', ...(png ? ['-vcodec', 'png'] : ['-q:v', '4', '-vcodec', 'mjpeg']),
    ...(file ? ['-update', '1', file] : ['-f', 'image2pipe', 'pipe:1']))
  return { args, file, png }
}

export async function guardedRead(request, current, signal, render) {
  const validate = () => {
    signal.throwIfAborted()
    if (!Number.isInteger(request.frame) || request.frame < 0 || request.frame >= request.fps * 60) throw new RangeError('invalid_frame')
    if (request.revision !== current.revision || request.projectId !== current.projectId) throw new Error('stale_revision')
  }
  validate()
  const result = await render()
  validate()
  return result
}

export async function rejectionChecks() {
  const request = { frame: 0, fps: 24, revision: 'v1', projectId: 'sample' }
  const current = { ...request }
  const controller = new AbortController()
  const read = (frame, render) => guardedRead({ ...request, frame }, current, controller.signal, render)
  for (const invalid of [-1, 0.5, 1440]) await assert.rejects(read(invalid, () => assert.fail()), /invalid_frame/)
  await assert.rejects(read(0, () => { current.revision = 'v2' }), /stale_revision/)
  current.revision = 'v1'
  await assert.rejects(read(0, () => controller.abort()), { name: 'AbortError' })
  await assert.rejects(read(0, () => assert.fail()), { name: 'AbortError' })
  return { invalidFrame: true, staleRevision: true, aborted: true }
}

// Keep the receiver alive across samples. Include the actual IPC transfer in the
// measured interval without charging a second Node startup to every frame.
export async function withReceiver(signal, run) {
  signal.throwIfAborted()
  const child = fork(new URL('./frameReceiver.mjs', import.meta.url), {
    detached: process.platform !== 'win32', windowsHide: true, serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  const closed = new Promise(resolve => child.once('close', resolve))
  const lifetime = new AbortController()
  child.on('error', error => lifetime.abort(error))
  child.once('exit', () => lifetime.abort(new Error('receiver_closed')))
  async function receive() {
    const wait = AbortSignal.any([signal, lifetime.signal, AbortSignal.timeout(30000)])
    const [reply] = await once(child, 'message', { signal: wait })
    return reply
  }
  try {
    assert.ok((await receive()).ready)
    return await run(message => {
      signal.throwIfAborted()
      child.send(message)
      return receive()
    })
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) terminateProcessTree(child)
    await closed
  }
}

async function sample(ctx, point, expected, round) {
  const { ffmpeg, ffprobe, signal, source, variant, fps, current } = ctx
  const started = nowMs()
  const request = structuredClone({ ...current, ...point, fps, framing })
  const snapshotMs = nowMs() - started
  const result = await guardedRead(request, current, signal, async () => {
    const start = nowMs()
    const endToEnd = variant === 'B-end-to-end'
    const caption = endToEnd ? writePng(ctx.dir, 'caption') : ctx.caption
    const { args, file, png } = frameCommand({ ...ctx, caption, rect: rectangle(request.framing) }, point)
    if (file && fs.existsSync(file)) fs.unlinkSync(file)
    const resolveMs = nowMs() - start
    const probeStart = nowMs()
    if (endToEnd) {
      const { streams: [stream] } = await probeJson(ffprobe, source, ['-show_streams'], signal)
      assert.equal(+stream.nb_frames, 60 * fps)
    }
    const probeMs = endToEnd ? nowMs() - probeStart : 0
    const { stdout, spawnToFirstByteMs, spawnToCloseMs } = await ffmpegRun(ffmpeg, args, signal)
    const readStart = nowMs()
    const bytes = file ? fs.readFileSync(file) : stdout
    const readFileMs = file ? nowMs() - readStart : 0
    const encode = nowMs()
    const data = bytes.toString('base64')
    const base64Ms = nowMs() - encode
    const ipcStart = nowMs()
    const message = { operation: 'preview_timeline', projectId: request.projectId, revision: request.revision,
      frame: point.frame, aspectRatio: '16:9', width: 768, height: 432, image: { type: 'image', mimeType: 'image/jpeg', data } }
    const receipt = endToEnd ? await ctx.transfer(message) : null
    const ipcMs = receipt ? Math.max(0, nowMs() - ipcStart - receipt.validationMs) : 0
    const transport = png ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' :
      bytes.length <= 393216 && data.length <= 524288 && data.startsWith('/9j/') &&
        (receipt ? receipt.valid : previewResultSchema.safeParse(message).success)
    const validationMs = receipt ? receipt.validationMs : nowMs() - ipcStart
    return { bytes, transport, snapshotMs, resolveMs, probeMs, spawnToFirstByteMs, spawnToCloseMs, readFileMs,
      base64Ms, ipcMs, validationMs, jpegBytes: png ? null : bytes.length, pngBytes: png ? bytes.length : null, base64Chars: data.length }
  })
  const totalMs = nowMs() - started
  const { bytes, ...breakdown } = result
  const { width, height, rgb } = await decodeImageBufferToRgb(ffmpeg, bytes, signal)
  const rgbMae = width === 768 && height === 432 ? measureRgbMae(rgb, expected) : null
  return { round, fps, variant, ...point, ...breakdown, totalMs, decodedWidth: width, decodedHeight: height, rgbMae,
    passed: result.transport && rgbMae !== null && rgbMae <= 6 }
}

export function decisionBucket(ms) {
  return ms < 150 ? '<150' : ms < 500 ? '150-<500' : ms <= 1500 ? '500-1500' : '>1500'
}

export async function runM2(ctx) {
  return ctx.variant === 'M2-B' ? withReceiver(ctx.signal, transfer => measureRounds({ ...ctx, transfer })) : measureRounds(ctx)
}

async function measureRounds(ctx) {
  const { variant, evidence, runs } = ctx
  const variants = variant === 'M2-A' ? (ctx.compareVariants ? ['A1', 'A2', 'A3', 'A4', 'A5'] : ['A5']) :
    variant === 'M2-B' ? ['B-render', 'B-end-to-end'] : ['C']
  const primary = variants.at(-1)
  const caption = writePng(ctx.dir, 'caption')
  evidence.rejections = await rejectionChecks()
  evidence.coldFirstFrameMs = {}
  evidence.cold = []
  evidence.summary = {}
  if (variant === 'M2-B') {
    evidence.framing = { ...framing, ...rectangle(framing), intermediate: 'yuv444p' }
    evidence.ipc = 'Node child process with previewResultSchema'
  }
  for (const fps of [24, 30]) {
    console.error(`[${variant} ${fps}fps preparing]`)
    ctx.stage(`m2_reference_${fps}`)
    const source = await makeFrameSource(ctx, fps)
    const points = framePoints(fps, variant === 'M2-C')
    const refs = await references(ctx, source, points, fps, caption)
    const current = { projectId: 'frame-test', revision: 'source-' + fps }
    const measure = (name, i, round) => {
      ctx.stage(`m2_${name}_${fps}_${round}_${points[i].frame}`)
      return sample({ ...ctx, variant: name, source, fps, caption, current }, points[i], refs[i], round)
    }
    for (const name of variants) {
      const cold = await measure(name, 0, -1)
      evidence.cold.push(cold)
      evidence.coldFirstFrameMs[`${fps}-${name}`] = cold.totalMs
      assert.ok((await measure(name, 0, 0)).passed, 'bad_warmup_frame')
    }
    for (let round = 1; round <= runs; round++) {
      console.error(`[${variant} ${fps}fps ${round}/${runs}]`)
      const order = round % 2 ? variants : [...variants].reverse()
      for (let k = 0; k < points.length; k++) {
        const i = (k + (round - 1) * 3) % points.length
        for (const name of order) evidence.samples.push(await measure(name, i, round))
      }
    }
    for (const name of variants) {
      const group = evidence.samples.filter(s => s.variant === name && s.fps === fps)
      evidence.summary[`${fps}-${name}`] = summarizeSamples(group.map(s => s.totalMs))
    }
  }
  const required = evidence.samples.filter(s => s.variant === primary)
  const response = Array.from({ length: runs }, (_, i) => p95(required.filter(s => s.round === i + 1)))
  evidence.overallP95Ms = p95(required)
  evidence.worstSampleMs = Math.max(...required.map(s => s.totalMs))
  const worstP95 = Math.max(evidence.overallP95Ms, ...[24, 30].map(fps => evidence.summary[`${fps}-${primary}`].p95))
  evidence.decision = { primary, worstP95Ms: worstP95, bucket: decisionBucket(worstP95) }
  evidence.checks = { pixelsAndTransport: [...evidence.samples, ...evidence.cold].every(s => s.passed), latency: worstP95 < 500 }
  const passed = Object.values(evidence.checks).every(Boolean)
  return { status: passed ? 'passed' : 'failed', response, failure: { code: 'frame_checks_failed' } }
}
