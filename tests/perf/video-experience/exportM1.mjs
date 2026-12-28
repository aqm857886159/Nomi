import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { require as load } from 'tsx/cjs/api'
import { ffmpegRun, nowMs } from './capabilities.mjs'
import { summarizeSamples } from './evidenceSchema.mjs'
import { fixture, makeCenteredReference, makePhoneFull, tvTags } from './fixtures.mjs'
import { evaluateSixWindowQuality, inspectMp4WithFfprobeAndDecode, inspectStreams,
  verifyPhoneFullRangeConversion } from './independentOracle.mjs'

const { assertValidManifest } = load('../../../electron/export/exportManifest.ts', import.meta.url)
const { compileFfmpegFiltergraph } = load('../../../electron/export/ffmpegFiltergraph.ts', import.meta.url)
const { buildFilmMp4Args } = load('../../../electron/export/renderFilm.ts', import.meta.url)

const baseline = 'baseline-blend', prototype = 'proto-xfade-veryfast'
const normalize709 = 'scale=1920:1080:in_range=auto:out_range=tv:in_color_matrix=bt709:out_color_matrix=bt709'
const software = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23']
const starts = [24, 72, 120, 0, 48, 96]
const pairs = [0, 2, 4]

export function prototypeGraph() {
  const g = []
  const video = []
  const audio = []

  for (const [i, s] of starts.entries()) {
    const right = i % 2
    const lo = Math.max(0, s - 12 * right)
    const hi = Math.min(360, s + 240 + 12 * (1 - right))

    const videoPad = i === 2
      ? ',tpad=stop_mode=clone:stop=12'
      : i === 3
        ? ',tpad=start_mode=clone:start=12'
        : ''

    const audioPad = i === 2
      ? ',apad=pad_len=24000'
      : i === 3
        ? ',adelay=24000S:all=1'
        : ''

    g.push(
      `[${i}:v]trim=start_frame=${lo}:end_frame=${hi},` +
      `setpts=PTS-STARTPTS,` +
      `${normalize709},` +
      `setsar=1,format=yuv420p${videoPad},` +
      `settb=1/24,setpts=N,split=2[b${i}][w${i}]`
    )

    g.push(
      `[b${i}]trim=start_frame=${right ? 24 : 0}:` +
      `end_frame=${right ? 252 : 228},setpts=N[v${i}]`
    )

    g.push(
      `[w${i}]trim=start_frame=${right ? 0 : 228}:` +
      `end_frame=${right ? 24 : 252},` +
      `setpts=N,format=yuv444p[x${i}]`
    )

    g.push(
      `[${i}:a]aresample=48000:first_pts=0,` +
      `atrim=start_sample=${lo * 2000}:end_sample=${hi * 2000}` +
      `${audioPad},asetpts=N/SR/TB[a${i}]`
    )
  }

  for (const i of pairs) {
    g.push(
      `[x${i}][x${i + 1}]` +
      `xfade=transition=fade:duration=1:offset=0,` +
      `trim=end_frame=24,settb=1/24,setpts=N,` +
      `format=yuv420p[m${i}]`
    )

    g.push(
      `[a${i}][a${i + 1}]` +
      `acrossfade=ns=48000:o=1:c1=tri:c2=tri[p${i}]`
    )

    video.push(`[v${i}][m${i}][v${i + 1}]`)
    audio.push(`[p${i}]`)
  }

  g.push(
    `${video.join('')}concat=n=9:v=1:a=0,` +
    `settb=1/24,setpts=N[vout]`
  )

  g.push(
    `${audio.join('')}concat=n=3:v=0:a=1,` +
    `asetpts=N/SR/TB[aout]`
  )

  return g.join(';')
}

export function videoManifest(offsets = starts, frames = 240) {
  const clips = offsets.map((sourceStartFrame, i) => ({
    id: 'clip' + i, assetId: 'video' + i, startFrame: i * frames, endFrame: (i + 1) * frames,
    sourceStartFrame, sourceEndFrame: sourceStartFrame + frames,
  }))
  const durationFrames = frames * clips.length
  return {
    version: 1, projectId: 'video-step0', createdAt: new Date(0).toISOString(),
    profile: { preset: 'publish', container: 'mp4', videoCodec: 'h264', pixelFormat: 'yuv420p',
      width: 1920, height: 1080, fps: 24, quality: 'standard', audioMode: 'mixdown', audioCodec: 'aac', audioBitrateKbps: 192 },
    timeline: { fps: 24, durationFrames, range: { startFrame: 0, endFrame: durationFrames },
      tracks: [{ id: 'visual', kind: 'visual', clips }],
      transitions: pairs.filter(i => clips[i + 1]).map(i => ({
        fromClipId: clips[i].id, toClipId: clips[i + 1].id, type: 'dissolve', durationFrames: 24,
      })) },
    assets: Object.fromEntries(clips.map(({ assetId: id }) => [id, {
      id, kind: 'video', absolutePath: fixture, width: 1920, height: 1080, fps: 24, durationSeconds: 15,
      videoCodec: 'h264', hasAudio: true, audioCodec: 'aac', sampleRate: 44100, channels: 2,
    }])),
  }
}

// Also used by the acceptance suite, where mutations are injected after compilation.
export function productionCommand(manifest, outputPath, mutate = graph => graph) {
  assertValidManifest(manifest)
  const filtergraph = compileFfmpegFiltergraph({ manifest })
  filtergraph.filterComplex = mutate(filtergraph.filterComplex)
  const args = buildFilmMp4Args({ plan: filtergraph, profile: manifest.profile, outputPath })
  // 产品把滤镜图写进工作目录的文件；这里没有工作目录，同一张图直接写在命令里。
  args.splice(args.indexOf('-filter_complex_script'), 2, '-filter_complex', filtergraph.filterComplex)
  return { args, warnings: filtergraph.warnings, inputs: filtergraph.inputs.length,
    blends: filtergraph.filterComplex.match(/blend=all_expr/g)?.length ?? 0,
    xfades: filtergraph.filterComplex.match(/xfade=transition=fade/g)?.length ?? 0 }
}

function prototypeArgs(out, encoder) {
  return [...starts.flatMap(() => ['-i', fixture]), '-filter_complex', prototypeGraph(),
    '-map', '[vout]', '-map', '[aout]', ...encoder, '-pix_fmt', 'yuv420p', '-r', '24', '-fps_mode', 'cfr',
    ...tvTags, '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k', '-movflags', '+faststart', out]
}

async function checkPhone(ctx) {
  const { ffmpeg, ffprobe, dir, signal } = ctx
  const full = await makePhoneFull(ctx)
  const tv = path.join(dir, 'phone-tv.mp4'), wrong = path.join(dir, 'phone-relabelled.mp4')
  await ffmpegRun(ffmpeg, ['-i', full, '-vf', normalize709 + ',format=yuv420p', ...software, ...tvTags, tv], signal)
  // Bitstream relabel only. Letting swscale touch the mutation could inadvertently repair its pixels.
  await ffmpegRun(ffmpeg, ['-i', full, '-c:v', 'copy', '-bsf:v', 'h264_metadata=video_full_range_flag=0',
    ...tvTags, wrong], signal)
  return verifyPhoneFullRangeConversion(ffmpeg, ffprobe, full, tv, wrong, signal)
}

async function advisory(ctx, formal) {
  const { ffmpeg, ffprobe, dir, signal, runs } = ctx
  const candidates = { darwin: ['h264_videotoolbox'], win32: ['h264_qsv', 'h264_nvenc', 'h264_amf'] }
  const devices = []
  for (const encoder of candidates[process.platform] ?? []) {
    const row = { encoder, listed: false, initialized: false, encoded: false, decoded: false, samples: [], advisory: true }
    devices.push(row)
    try {
      const list = await ffmpegRun(ffmpeg, ['-encoders'], signal)
      row.listed = list.stdout.toString().split(/\s+/).includes(encoder)
      if (!row.listed) {
        row.status = 'not_listed'
        continue
      }
      const out = path.join(dir, 'hw.mp4'), hw = ['-c:v', encoder, '-b:v', '6000k']
      const input = ['-i', fixture, '-an', ...hw]
      await ffmpegRun(ffmpeg, [...input, '-frames:v', '1', '-f', 'null', '-'], signal)
      row.initialized = true
      await ffmpegRun(ffmpeg, [...input, '-frames:v', '72', out], signal)
      row.encoded = true
      const check = await inspectStreams(ffprobe, ffmpeg, out, signal)
      row.decoded = check.decoded && +check.video.nb_read_frames === 72 && check.video.codec_name === 'h264'
      assert.ok(row.decoded)
      if (formal) {
        for (let round = 0; round <= runs; round++) {
          const { spawnToCloseMs: elapsedMs } = await ffmpegRun(ffmpeg, prototypeArgs(out, hw), signal)
          const inspection = await inspectMp4WithFfprobeAndDecode(ffprobe, ffmpeg, out, signal)
          assert.ok(inspection.decoded && inspection.checks.frames)
          if (round) row.samples.push({ round, elapsedMs, speedX: 60000 / elapsedMs, inspection })
        }
      }
      row.status = 'available'
    } catch {
      signal.throwIfAborted()
      row.status = row.listed ? 'unavailable_at_runtime' : 'probe_failed'
    }
  }
  return devices
}

export async function runM1(ctx) {
  const { variant, runs, dir, ffmpeg, ffprobe, signal, evidence } = ctx
  const limitMs = { darwin: 30000, win32: 120000 }[process.platform] ?? null
  evidence.limitMs = limitMs
  if (variant === 'proto-hw') {
    evidence.hardware = await advisory(ctx, true)
    const available = evidence.hardware.find(item => item.status === 'available')
    if (!available) return { status: 'capability_unavailable', failure: { code: 'no_runtime_encoder', advisory: true } }
    evidence.samples = available.samples
    return { response: available.samples.map(s => s.elapsedMs) }
  }

  const variants = variant === 'both' ? [baseline, prototype] : [variant]
  const primary = variant === 'both' ? prototype : variant
  const start = nowMs()
  evidence.phone = await checkPhone(ctx)
  const reference = variants.includes(prototype) ? await makeCenteredReference(ctx) : null
  evidence.preparationMs = nowMs() - start
  evidence.windows = []
  evidence.warmup = []
  if (reference) {
    evidence.handles = ['realHandle', 'clone', 'realHandle']
    evidence.audioPadding = { seam: 2, silentSamplesPerSide: 24000 }
  }
  for (let round = 0; round <= runs; round++) {
    for (const name of round && round % 2 === 0 ? [...variants].reverse() : variants) {
      console.error(`[M1 ${round}/${runs} ${name}]`)
      const out = path.join(dir, name + '.mp4')
      const control = name === baseline
      let args
      if (control) {
        const command = productionCommand(videoManifest(), out)
        const { warnings, inputs, blends, xfades } = command
        evidence.baseline = { warnings, inputs, blends, xfades, timing: 'seam_xfade' }
        args = command.args
      } else args = prototypeArgs(out, software)
      ctx.stage(`m1_encode_${round}_${name.replaceAll('-', '_')}`)
      const { spawnToCloseMs: elapsedMs } = await ffmpegRun(ffmpeg, args, signal, { timeoutMs: control ? 900_000 : 300_000 })
      const sample = { round, variant: name, elapsedMs, speedX: 60000 / elapsedMs, bytes: fs.statSync(out).size }
      if (!round) {
        evidence.warmup.push(sample)
        continue
      }
      evidence.samples.push(sample)
      ctx.stage(`m1_quality_${round}_${name.replaceAll('-', '_')}`)
      const checkStart = nowMs()
      const inspection = await inspectMp4WithFfprobeAndDecode(ffprobe, ffmpeg, out, signal)
      // HEAD uses different transition timing and does not promise the prototype's audio/range tags.
      const windows = control ? [] : await evaluateSixWindowQuality(ffmpeg, out, reference, signal)
      evidence.windows.push(...windows.map(w => ({ ...w, round })))
      const withinBudget = limitMs !== null && elapsedMs <= limitMs
      const valid = control
        ? inspection.decoded && inspection.checks.frames && inspection.audioStreams === 1 &&
          evidence.baseline.inputs === 6 && evidence.baseline.blends === 0 && evidence.baseline.xfades === 3
        : inspection.passed && windows.length === 6 && windows.every(w => w.passed)
      Object.assign(sample, { inspection, withinBudget, valid, validationMs: nowMs() - checkStart })
    }
  }
  const samplesFor = name => evidence.samples.filter(s => s.variant === name)
  evidence.summary = Object.fromEntries(variants.map(name => [name, summarizeSamples(samplesFor(name).map(s => s.elapsedMs))]))
  if (!ctx.skipHw) evidence.hardware = await advisory(ctx, false)
  const measured = samplesFor(primary)
  const passed = evidence.phone.passed && evidence.samples.every(s => s.valid) && measured.every(s => s.withinBudget)
  evidence.checks = { phone: evidence.phone.passed, primary,
    failures: evidence.samples.filter(s => !s.valid || (s.variant === primary && !s.withinBudget))
      .map(({ round, variant: name, valid, withinBudget }) => ({ round, variant: name, valid, withinBudget })) }
  return { response: measured.map(s => s.elapsedMs), status: passed ? 'passed' : 'failed',
    failure: { code: limitMs === null ? 'unsupported_budget_platform' : 'export_checks_failed' } }
}
