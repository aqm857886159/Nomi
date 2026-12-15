import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { Script } from 'node:vm'
import { readNodeMetricRuns, quantile as registryQuantile } from '../../../scripts/perf-scenarios-lib.mjs'
import { parseBench, runInstrument } from '../video-experience-bench.mjs'
import { cropBeforeTranslate, judgeSubtitle, storyboardManifest } from '../../ux/video-experience-acceptance.e2e.mjs'
import { capabilityVerdict, checkCapabilities, runCancellableProcess } from './capabilities.mjs'
import { assertLeakFreeJson, buildEnvelope, quantile, validateEnvelope } from './evidenceSchema.mjs'
import { productionCommand, prototypeGraph, videoManifest } from './exportM1.mjs'
import { referenceFrame, withTempDir, writePng } from './fixtures.mjs'
import { decisionBucket, frameCommand, framePoints, guardedRead, rejectionChecks, withReceiver } from './frameM2.mjs'
import { measureCounterexampleAFrame, measureCounterexampleBFrame, measureRgbMae, psnrFromMse } from './independentOracle.mjs'
import { compareQuality, evaluateG12, unpackHex } from './webcodecsM3.mjs'

const metadata = {
  head: 'e'.repeat(40), commitSHA: 'e'.repeat(40), machine: 'test cpu',
  ffmpegVersion: '6.1.1-https://www.martin-riedl.de', ffmpegSha256: 'a'.repeat(64),
  ffprobeVersion: 'n6.1.1', ffprobeSha256: 'b'.repeat(64),
}

test('capability gate requires exact 6.1.1, xfade and a successful live smoke', () => {
  const filters = 'xfade concat trim atrim split tpad scale format overlay blend acrossfade aresample apad adelay ssim psnr'
  const input = { filterList: filters.split(' ').map(key => ' ... ' + key + ' VV->V').join('\n'),
    encoderList: ['libx264', 'aac', 'mjpeg', 'png'].map(key => ' V..... ' + key + ' codec').join('\n'),
    xfadeHelp: 'Filter xfade', probeVersion: 'ffprobe version n6.1.1 build' }
  const verdict = (token, overrides = {}) => capabilityVerdict({
    ...checkCapabilities({ ...input, version: 'ffmpeg version ' + token + ' build' }), smoke: true, ...overrides,
  })
  for (const v of ['4.4', '6.1.10', '6.1.1.1', '6.1.1rc1', '7.0', '']) assert.equal(verdict(v).exitCode, 2)
  for (const overrides of [{ smoke: false }, { xfade: false }, { missingFilters: ['ssim'] }]) {
    assert.equal(verdict('6.1.1', overrides).exitCode, 2)
  }
  const allowed = verdict(metadata.ffmpegVersion)
  assert.equal(allowed.exitCode, 0)
  assert.equal(allowed.metadata.ffmpegVersion, metadata.ffmpegVersion)
  assertLeakFreeJson(allowed)
})

test('explicit missing binary cannot fall through to the system, publish samples or expose its path', () =>
  withTempDir(async dir => {
    const file = path.join(dir, 'missing'), out = path.join(dir, 'failure.json')
    const config = parseBench(['--measurement', 'M1', '--ffmpeg', file, '--ffprobe', file, '--out', out])
    const { exitCode } = await runInstrument(config, () => assert.fail('measurement_must_not_run'))
    const result = validateEnvelope(JSON.parse(fs.readFileSync(out, 'utf8')))
    assert.equal(exitCode, 2)
    assert.equal(result.status, 'capability_unavailable')
    assert.equal(result.ffmpegSource, 'explicit')
    assert.equal(result.ffmpegSha256, null)
    assert.deepEqual(result.metrics.response, [])
    assert.ok(!JSON.stringify(result).includes(dir))
    assert.throws(() => readNodeMetricRuns(result, ['response'], 5))
  }))

test('schema v1 validates every identity, raw response count and node-json-bench rules', () => {
  const response = [1.2, 3.4]
  const good = buildEnvelope({ metadata, measurement: 'M2', variant: 'M2-A', runs: 2, response })
  assert.deepEqual(readNodeMetricRuns(good, ['response'], 2), { response })
  for (const key of ['machine', 'head', 'commitSHA', 'ffmpegVersion', 'ffmpegSha256', 'ffprobeVersion', 'ffprobeSha256']) {
    assert.throws(() => validateEnvelope({ ...good, [key]: undefined }))
  }
  for (const invalid of [{ schemaVersion: 2 }, { noisy: true }, { runs: 1 }, { failure: {} },
    { metrics: { response: [0, -1] } }, { metrics: { response: [1, NaN] } }]) {
    assert.throws(() => validateEnvelope({ ...good, ...invalid }))
  }
})

test('receipt scanner rejects private roots in keys and values including Windows', () => {
  const user = ['', 'Users', 'example'].join('/')
  for (const bad of [user, user.replaceAll('/', '\\'), 'C:' + user.replaceAll('/', '\\'),
    ['', 'home', 'account'].join('/'), ['.', 'gemini'].join(''), 'file:' + '//tmp/video']) {
    assert.throws(() => assertLeakFreeJson({ nested: [{ [bad]: 1 }] }), /private_location/)
    assert.throws(() => assertLeakFreeJson({ nested: [bad] }), /private_location/)
  }
  assert.throws(() => assertLeakFreeJson({ psnr: Infinity }), /non_finite/)
  assertLeakFreeJson(metadata)
})

test('a running child is cancelled on first byte, before the owner releases its temp directory', () =>
  withTempDir(async cwd => {
    const controller = new AbortController()
    await assert.rejects(runCancellableProcess(process.execPath,
      ['-e', "process.stdout.write('ready'); setInterval(() => process.stdout.write('.'), 1000)"],
      { signal: controller.signal, cwd, onStdout: () => controller.abort(), timeoutMs: 10000 }), { name: 'AbortError' })
  }))

test('M2-B delivers the whole 384 KiB limit across IPC and rejects a single byte more', async () => {
  await withReceiver(new AbortController().signal, async send => {
    for (const length of [393216, 393217]) {
      const bytes = Buffer.alloc(length)
      bytes.set([0xff, 0xd8, 0xff])
      const reply = await send({ operation: 'preview_timeline', projectId: 'p', revision: 'r',
        frame: 0, width: 768, height: 432, aspectRatio: '16:9',
        image: { type: 'image', mimeType: 'image/jpeg', data: bytes.toString('base64') } })
      assert.equal(reply.valid, length === 393216)
    }
  })
})

test('unrounded linear interpolation and strict p95 decision boundaries', () => {
  for (const numbers of [[10], [3, 7, 1, 5], [0.03, 0.77, 2.31, 3, 501]]) {
    for (const q of [0, 0.5, 0.95, 1]) {
      assert.equal(Math.round(quantile(numbers, q) * 10) / 10, registryQuantile(numbers, q))
    }
  }
  assert.equal(quantile([0, 100], 0.95), 95)
  assert.deepEqual([149.99, 150, 499.99, 500, 1500, 1500.1].map(decisionBucket),
    ['<150', '150-<500', '150-<500', '500-1500', '500-1500', '>1500'])
})

test('window PSNR uses aggregate MSE, a perfect window never serializes Infinity', () => {
  assert.deepEqual(psnrFromMse([0, 0]), { mse: 0, psnr: null, perfectMatch: true })
  const mixed = psnrFromMse([0, 1, 11])
  assert.equal(mixed.mse, 4)
  assert.equal(mixed.psnr, 10 * Math.log10(255 ** 2 / 4))
  assert.throws(() => psnrFromMse([]))
  assert.equal(measureRgbMae([0, 18, 0], [0, 0, 0]), 6)
  assert.throws(() => measureRgbMae([], []))
})

test('production blend control retains six pads and three transitions, prototype has centered handles', () => {
  const manifest = videoManifest()
  const { args, inputs, blends, warnings } = productionCommand(manifest, 'control.mp4')
  assert.equal(inputs, 6)
  assert.equal(blends, 3)
  assert.deepEqual(warnings, [])
  assert.equal(args[args.indexOf('-preset') + 1], 'medium')
  assert.deepEqual(manifest.timeline.tracks[0].clips.map(s => s.sourceStartFrame), [24, 72, 120, 0, 48, 96])
  assert.equal(manifest.timeline.durationFrames, 1440)
  const graph = prototypeGraph()
  assert.equal(graph.match(/xfade=transition=fade:duration=1:offset=0/g).length, 3)
  assert.equal(graph.match(/acrossfade=ns=48000:o=1:c1=tri:c2=tri/g).length, 3)
  assert.match(graph, /concat=n=9:v=1:a=0/)
  assert.match(graph, /concat=n=3:v=0:a=1/)
  assert.deepEqual(referenceFrame(240), { left: 264, right: 72, j: 12 })
  assert.deepEqual(referenceFrame(720), { left: 359, right: 0, j: 12 })
  assert.deepEqual(referenceFrame(1200), { left: 288, right: 96, j: 12 })
  assert.deepEqual(referenceFrame(1439), { left: 335 })
})

test('M2 reads both input streams for seams, covers EOF and does not round the odd y translation', async () => {
  const ctx = { source: 'source.mp4', caption: 'caption.png', dir: '.' }
  for (const fps of [24, 30]) {
    const points = framePoints(fps, false), seams = framePoints(fps, true)
    assert.equal(points.length, 10)
    assert.equal(points.at(-1).frame, 60 * fps - 1)
    assert.equal(seams.length, 10)
    assert.equal(seams[3].j, fps - 1)
    const command = (variant, point) => frameCommand({ ...ctx, fps, variant }, point).args.join(' ')
    assert.equal(command('A5', points[5]).match(/-ss /g).length, 1)
    assert.equal(command('A1', points[5]).match(/-ss /g).length, 2)
    assert.match(command('B-render', points[1]), /2400:1350.*x=-48:y=-189:format=yuv444/)
    assert.equal(command('C', seams[0]).match(/-i source.mp4/g).length, 2)
    assert.match(command('C', seams[5]), /stop_mode=clone.*start_mode=clone/)
    assert.match(command('C', seams[9]), /caption.png.*xfade.*overlay/)
  }
  await rejectionChecks()
  const valid = { projectId: 'p', revision: '1', frame: 1439, fps: 24 }
  assert.equal(await guardedRead(valid, valid, new AbortController().signal, () => 'result'), 'result')
})

test('G8 exercises real adoption and manifest construction with the 128px PNG header offline', () =>
  withTempDir(async dir => {
    const file = writePng(dir, 'square'), bytes = fs.readFileSync(file)
    for (const manual of [false, true]) {
      const { manifest, source } = await storyboardManifest(file, {
        width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20),
      }, manual)
      assert.equal(manifest.timeline.durationFrames, 30)
      assert.equal(source, manual ? 'explicit' : 'auto-first-visual')
      assert.equal(manifest.profile.width, manual ? 1920 : 1080)
      assert.equal(productionCommand(manifest, 'aspect.mp4').inputs, 1)
    }
  }))

test('G9 counts the half-open white ROI and catches only a real extra frame at 20', () => {
  const pixels = Buffer.alloc(1920 * 1080 * 3)
  const dark = measureCounterexampleAFrame(pixels)
  for (let y = 830; y < 930; y++) pixels.fill(253, (y * 1920 + 540) * 3, (y * 1920 + 1380) * 3)
  const white = measureCounterexampleAFrame(pixels)
  assert.deepEqual(dark, { MAE_0: 0, Q_W: 0 })
  assert.deepEqual(white, { MAE_0: 253, Q_W: 1 })
  const evaluate = end => judgeSubtitle(Array.from({ length: 30 }, (_, frame) => ({
    frame, ...(frame >= 10 && frame < end ? white : dark),
  })))
  assert.equal(evaluate(20).green, true)
  assert.equal(evaluate(21).green, false)
  assert.equal(evaluate(21).extraFrame, true)
  assert.equal(evaluate(22).extraFrame, false)
  assert.equal(evaluate(0).green, false)
})

test('G10 crop mutation targets the production scale before translation and turns red ROI white', () => {
  const manifest = videoManifest([0], 24)
  const { args } = productionCommand(manifest, 'crop.mp4', cropBeforeTranslate)
  assert.match(args[args.indexOf('-filter_complex') + 1], /scale=.*crop=1080:1080:420:0.*overlay=/)
  const bytes = Buffer.alloc(1080 * 1080 * 3)
  for (let y = 300; y < 780; y++) bytes.fill(Buffer.from([252, 0, 0]), (y * 1080 + 40) * 3, (y * 1080 + 230) * 3)
  const production = measureCounterexampleBFrame(bytes)
  assert.deepEqual([production.MAE_R, production.D_R, production.Q_R, production.passed], [1, 252, 1, true])
  const mutation = measureCounterexampleBFrame(bytes.fill(253))
  assert.deepEqual([mutation.MAE_R, mutation.D_R, mutation.Q_R, mutation.passed], [508 / 3, 0, 0, false])
})

test('M3 scripts parse without launching Electron, ffprobe hex fields exclude printable ASCII', () => {
  const source = name => fs.readFileSync(new URL(name, import.meta.url), 'utf8')
  assert.ok(new Script(source('m3-electron-main.cjs')))
  assert.ok(new Script(source('m3-probe.html').split('<script>')[1].split('</script>')[0]))
  const dump = '\n00000000: 0164 0028                               feed\n'
  assert.equal(Buffer.from(unpackHex(dump, 4), 'base64').toString('hex'), '01640028')
  assert.throws(() => unpackHex(dump, 5))
})

test('G12 separates bitrate, SSIM, frame cadence and identity, never qualifies another platform', () => {
  const scores = (bitrate, ssim) => ({ bitrate, ssim, scores: Array(90).fill(ssim) })
  const quality = compareQuality(scores(105, 0.98), scores(100, 0.99))
  assert.equal(quality.status, 'passed')
  assert.equal(compareQuality(scores(106, 1), scores(100, 1)).status, 'bitrate_not_comparable')
  assert.equal(compareQuality(scores(105, 0.979999), scores(100, 0.99)).status, 'quality_failed')
  const playback = { status: 'passed', visibility: 'visible', observer: true, decoded: 90, presented: 90, dropped: 0,
    missing: 0, stale: 0, frameGapP95: 16, presentedGapP95Ms: 33.334, audioFrames: 144000, longTasks: [],
    submitted: 90, late: 0, decodedGapP95Ms: 5 }
  const good = { matrix: Array(6).fill({ status: 'supported' }), hardware: { integrated: true, status: 'verified' },
    backgroundThrottling: false, quality, samples: [{ mode: 'prefer-hardware', video: playback, webcodecs: { ...playback } }],
    encode: { video: { status: 'passed', frames: 90 }, audio: { status: 'passed', packets: 140 } } }
  const eligible = (platform, evidence) => evaluateG12(platform, evidence, 1).eligible_for_separate_step5_proposal
  assert.equal(eligible('win32', good), true)
  assert.equal(eligible('darwin', good), false)
  assert.equal(eligible('win32', { ...good, hardware: { integrated: true, status: 'hardware_unverified' } }), false)
  good.samples[0].webcodecs.frameGapP95 = 33.001
  assert.equal(eligible('win32', good), false)
})
