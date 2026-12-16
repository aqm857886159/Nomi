import assert from 'node:assert/strict'
import test from 'node:test'
import { runInContext } from 'node:vm'
import { JSDOM } from 'jsdom'
import {
  classifyPreviewVideo, isHiddenVideo, isMainPreviewVideo, isStandbyStageVideo,
  createPreviewCutOracleSession, evaluatePreviewCutOracle, summarizeVideoProbeResult,
  buildVideoPresentationProbeScript, PAGE_RAF_BUDGET_MS, DEFAULT_FPS, STANDBY_HIDE_MECHANISMS,
  DEFAULT_DISPLAY_HZ, normalMaxFrameIntervalMs,
} from './previewCutOracle.mjs'

const period = 1000 / 24
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ≠ ${expected}`)
const frame = (presentationTime, mediaTime, clipId, elementId) => ({
  presentationTime, mediaTime, clipId, elementId, elementRole: 'visible-stage', src: clipId,
})

// Independent edit plan. Mutating the observed frames must never change the expected cuts.
function playback(count = 1, gap = period, { fps = 24, framesPerClip = 4 } = {}) {
  const gapAtCut = typeof gap === 'function' ? gap : () => gap
  const frames = []
  const cuts = []
  const playheadSamples = []
  const bgmSamples = []
  let time = 0
  for (let n = 0; n <= count; n++) {
    const target = n % 3
    if (n) cuts.push({
      cutPresentationTime: time, fromClip: n - 1, toClip: n, targetInPointSeconds: target,
    })
    for (let j = 0; j < framesPerClip; j++) {
      const timelineTimeSeconds = frames.length / fps
      playheadSamples.push({ frame: frames.length })
      frames.push(frame(time, target + j / fps, n, n % 2 ? 'B' : 'A'))
      if (count >= 30) bgmSamples.push({ presentationTime: time, timelineTimeSeconds, mediaTime: timelineTimeSeconds })
      time += j === framesPerClip - 1 ? gapAtCut(n) : 1000 / fps
    }
  }
  return { fps, frames, cuts, playheadSamples, bgmSamples }
}

function expectFailure(input, violation) {
  const result = evaluatePreviewCutOracle(input)
  assert.equal(result.passed, false)
  assert.ok(result.violations.includes(violation), JSON.stringify(result.violations))
  return result
}

test('30 visible A/B cuts meet presentation, in-point, playhead and audio budgets', () => {
  assert.equal(PAGE_RAF_BUDGET_MS, 33)
  assert.equal(DEFAULT_FPS, 24)
  const input = playback(30)
  // Delivery order may differ between elements. Neither sorting nor evaluation mutates the recording.
  input.frames.reverse()
  const result = evaluatePreviewCutOracle({ ...input, requireBgm: true })
  assert.deepEqual(result.violations, [])
  assert.equal(result.passed, true)
  for (const key of ['cutGapP50', 'cutGapP95', 'cutGapMax', 'cutWindow500msP95Gap', 'cutWindow500msMaxGap']) close(result[key], period)
  for (const key of ['firstFrameInPointErrorMs', 'firstFrameInPointErrorFrames', 'bgmDriftAfter30CutsMs',
    'bgmDriftFrames', 'hiddenElementFrameLeakCount', 'fallbackCount']) assert.equal(result[key], 0)
  assert.equal(result.visibleElementSwitches, 30)
  assert.equal(result.playheadMonotonic, true)
  assert.equal(input.frames[0].clipId, 30)
})

test('refresh timing requires finite positive frame and display rates', () => {
  assert.equal(DEFAULT_DISPLAY_HZ, 60)
  for (const invalid of [0, -1, NaN, Infinity, '60']) {
    assert.throws(() => normalMaxFrameIntervalMs(invalid), RangeError)
    assert.throws(() => normalMaxFrameIntervalMs(24, invalid), RangeError)
    assert.throws(() => evaluatePreviewCutOracle({ displayHz: invalid }), RangeError)
  }
})

for (const { fps, normal, p95Pass, p95Fail, maxPass, maxFail } of [
  { fps: 24, normal: 50, p95Pass: 66.6, p95Fail: 67, maxPass: 83.3, maxFail: 84 },
  { fps: 30, normal: 1000 / 30, p95Pass: 50, p95Fail: 51, maxPass: 66.6, maxFail: 67 },
]) {
  test(`${fps}fps@60Hz applies one extra refresh tick to cut and window p95`, () => {
    close(normalMaxFrameIntervalMs(fps), normal)
    const input = playback(1, p95Pass, { fps })
    const pass = evaluatePreviewCutOracle(input)
    assert.equal(pass.passed, true)
    for (const result of [pass, summarizeVideoProbeResult(input)]) {
      assert.equal(result.displayHz, 60)
      close(result.refreshTickMs, 1000 / 60)
      close(result.normalMaxFrameIntervalMs, normal)
      close(result.cutGapP95, p95Pass)
      close(result.cutWindow500msP95Gap, p95Pass)
    }
    const fail = expectFailure(playback(1, p95Fail, { fps }), 'cutGapP95')
    assert.deepEqual(fail.violations, ['cutGapP95', 'cutWindow500msP95Gap'])
  })

  test(`${fps}fps@60Hz applies two extra refresh ticks to cut and window maxima`, () => {
    // One slow handoff in twenty leaves both p95 values at the normal cadence.
    const spike = (ms) => playback(20, (i) => i === 19 ? ms : 1000 / fps, { fps })
    const pass = evaluatePreviewCutOracle(spike(maxPass))
    assert.equal(pass.passed, true)
    close(pass.cutGapMax, maxPass)
    close(pass.cutWindow500msMaxGap, maxPass)
    const fail = expectFailure(spike(maxFail), 'cutGapMax')
    assert.deepEqual(fail.violations, ['cutGapMax', 'cutWindow500msMaxGap'])
  })
}

test('a custom display rate controls both cut and window budgets', () => {
  const input = playback(1, 51)
  assert.equal(evaluatePreviewCutOracle(input).passed, true)
  const result = summarizeVideoProbeResult(input, { displayHz: 120 })
  assert.equal(result.displayHz, 120)
  close(result.refreshTickMs, 1000 / 120)
  close(result.normalMaxFrameIntervalMs, period)
  assert.deepEqual(result.cutOracleViolations, ['cutGapP95', 'cutWindow500msP95Gap'])
})

test('overlapping windows count a shared slow interval once among twenty intervals', () => {
  const input = playback(2, period, { framesPerClip: 7 })
  for (const f of input.frames.slice(8)) f.presentationTime += 30
  input.cuts[1].cutPresentationTime += 30
  const result = evaluatePreviewCutOracle(input)
  assert.equal(result.passed, true)
  close(result.cutWindow500msP95Gap, period)
  close(result.cutWindow500msMaxGap, period + 30)
})

test('a stall spanning a planned window is measured even when the incoming clip never appears', () => {
  const cuts = [{ cutPresentationTime: 600, fromClip: 0, toClip: 1 }]
  const frames = [frame(0, 0, 0, 'A'), frame(1200, 1 / 24, 0, 'A')]
  const result = expectFailure({ frames, cuts }, 'missingPostCutFrames')
  assert.equal(result.cutGapP95, null)
  assert.equal(result.cutWindow500msP95Gap, 1200)
  assert.equal(result.cutWindow500msMaxGap, 1200)
})

test('requiring zero dropped frames is opt-in', () => {
  const input = { ...playback(), videoDroppedFrames: 1 }
  assert.equal(evaluatePreviewCutOracle(input).passed, true)
  const options = { requireZeroDroppedFrames: true }
  const fail = expectFailure({ ...input, ...options }, 'videoDroppedFrames')
  assert.deepEqual(fail.violations, ['videoDroppedFrames'])
  assert.equal(summarizeVideoProbeResult(input, options).cutOraclePassed, false)
  assert.equal(evaluatePreviewCutOracle({ ...input, ...options, videoDroppedFrames: 0 }).passed, true)
})

function shortClips() {
  const input = playback(5)
  input.projectKind = 'short-clips'
  input.cuts[0].fallback = true
  const split = input.cuts.at(-1)
  split.sameSourceContiguousSplit = true
  split.targetInPointSeconds = 1 + 4 / 24
  const before = input.frames.at(-5)
  for (const [i, f] of input.frames.slice(-4).entries()) {
    f.elementId = before.elementId
    f.src = before.src
    f.mediaTime = split.targetInPointSeconds + i / 24
  }
  return input
}

test('short clips allow one fallback in five and a continuous same-source split', () => {
  const result = evaluatePreviewCutOracle(shortClips())
  assert.deepEqual(result.violations, [])
  assert.equal(result.passed, true)
  assert.equal(result.fallbackCount, 1)
  assert.equal(result.fallbackRatio, 0.2)
  close(result.fallbackMaxGapMs, period)
  assert.equal(result.sameSourceSplitCount, 1)
  assert.equal(result.sameSourceSplitElementSwaps, 0)
  close(result.sameSourceSplitMaxGapMs, period)
})

test('do nothing: 125–133 ms across the actual element boundary fails', () => {
  for (const ms of [125, 133]) {
    const result = expectFailure(playback(1, ms), 'cutGapMax')
    close(result.cutGapP95, ms)
    assert.ok(result.violations.includes('cutWindow500msMaxGap'))
  }
})

test('not playing: no presentation, one frame or one repeated media frame fails', () => {
  const f = frame(0, 0, 0, 'A')
  for (const frames of [[], [f], [f, { ...f, presentationTime: period }]]) {
    expectFailure({ frames }, 'distinctMediaFrames')
  }
})

test('not cutting: an advancing old clip cannot stand in for the expected incoming clip', () => {
  const input = playback()
  for (const [i, f] of input.frames.entries()) {
    Object.assign(f, frame(f.presentationTime, i / 24, 0, 'A'))
  }
  expectFailure(input, 'missingPostCutFrames')
  expectFailure({ ...input, frames: input.frames.slice(0, 4) }, 'missingPostCutFrames')
})

test('a later visit to the same clip cannot fill an empty segment', () => {
  const input = playback(3)
  input.frames.splice(4, 4)
  input.cuts[0].toClip = 3
  expectFailure(input, 'missingPostCutFrames')
})

test('blocked seek: first presentation misses its requested in-point', () => {
  const input = playback()
  input.frames[4].mediaTime -= 2 / 24
  const result = expectFailure(input, 'firstFrameInPointErrorMs')
  close(result.firstFrameInPointErrorFrames, 2)
})

test('visibility switch alone fails even if presentation callbacks keep ticking', () => {
  const input = playback()
  for (const f of input.frames.slice(4)) f.mediaTime = 1
  for (const frames of [input.frames, input.frames.slice(0, 5)]) {
    assert.equal(expectFailure({ ...input, frames }, 'frozenPostCutMedia').visibleElementSwitches, 1)
  }
})

test('a genuine one-frame segment need not present a second frame', () => {
  const input = playback()
  input.cuts[0].segmentFrames = 1
  assert.equal(evaluatePreviewCutOracle({ ...input, frames: input.frames.slice(0, 5) }).passed, true)
})

test('playhead cannot regress during a transition, but can reverse during scrub', () => {
  const input = playback()
  input.playheadSamples[4] = { frame: 2, transition: true }
  assert.equal(expectFailure(input, 'playheadMonotonic').playheadMonotonic, false)
  assert.equal(evaluatePreviewCutOracle({ ...input, mode: 'scrub' }).passed, true)
})

test('audio drift over two frames after 30 cuts fails', () => {
  const input = playback(30)
  input.bgmSamples.at(-1).mediaTime -= 3 / 24
  close(expectFailure(input, 'bgmDriftAfter30CutsMs').bgmDriftFrames, 3)
})

test('required audio cannot silently disappear', () => {
  expectFailure({ ...playback(30), requireBgm: true, bgmSamples: [] }, 'missingBgm')
})

test('a contiguous split cannot consume more than a frame even outside the main project', () => {
  const input = shortClips()
  for (const f of input.frames.slice(-4)) f.presentationTime += 1
  expectFailure(input, 'sameSourceSplitMaxGapMs')
})

test('a contiguous split must keep its element', () => {
  const input = shortClips()
  for (const f of input.frames.slice(-4)) f.elementId = 'B'
  assert.equal(expectFailure(input, 'sameSourceSplitElementSwaps').sameSourceSplitElementSwaps, 1)
})

test('main projects disallow any fallback', () => {
  const input = playback()
  input.cuts[0].fallback = true
  expectFailure(input, 'fallbackCount')
})

test('short clips cannot exceed the fallback proportion', () => {
  const input = shortClips()
  input.cuts[1].fallback = true
  expectFailure(input, 'fallbackRatio')
})

test('short clips cannot exceed the absolute fallback gap', () => {
  const input = shortClips()
  for (const f of input.frames.slice(4)) f.presentationTime += 100
  for (const cut of input.cuts) cut.cutPresentationTime += 100
  expectFailure(input, 'fallbackMaxGapMs')
})

test('#1992 rejects a hidden currentTime write', () => {
  expectFailure({ ...playback(), hiddenVideoCurrentTimeWrites: 1 }, 'hiddenVideoCurrentTimeWrites')
})

test('#1992 rejects a hidden seeking event', () => {
  expectFailure({ ...playback(), hiddenVideoSeekingEvents: 1 }, 'hiddenVideoSeekingEvents')
})

test('self-check rejects hidden and standby frames even when the frame claims visibility', () => {
  for (const elementRole of ['standby-stage', 'hidden-non-stage']) {
    const input = playback()
    const injected = { ...input.frames[2], elementRole, elementId: 'other' }
    const result = expectFailure({ ...input, frames: [...input.frames, injected] }, 'hiddenElementFrameLeakCount')
    assert.equal(result.hiddenElementFrameLeakCount, 1)
    const session = createPreviewCutOracleSession()
    session.registerElement('other', elementRole)
    for (const f of input.frames) session.recordFrame(f)
    assert.equal(session.recordFrame({ ...injected, elementRole: 'visible-stage' }), false)
    assert.equal(session.recordFrame(injected), false)
    const raw = session.snapshot()
    assert.equal(raw.frames.length, input.frames.length)
    assert.equal(raw.hiddenElementFrameLeakCount, 2)
    assert.equal(summarizeVideoProbeResult(raw, { cuts: input.cuts }).cutOraclePassed, false)
  }
})

function stage(t) {
  const dom = new JSDOM(`
    <main class="workbench-preview">
      <div class="workbench-timeline__playhead" style="transform:translateX(0px)"></div>
      <div class="workbench-preview-player">
        <section><video src="a"></video></section>
        <section data-preview-stage-role="standby"><video src="b"></video></section>
        <div class="workbench-timeline-minipreview"><video></video></div>
        <div hidden><video></video></div>
        <audio></audio>
      </div>
    </main>
    <video></video>`, { runScripts: 'outside-only' })
  const { window } = dom
  t.after(() => {
    window.__nomiVideoOracleProbe?.stop()
    window.close()
  })
  const videos = [...window.document.querySelectorAll('video')]
  for (const video of videos) video.getBoundingClientRect = () => ({ width: 640, height: 360 })
  return { dom, window, videos, options: { getComputedStyle: window.getComputedStyle } }
}

test('stage visibility and #1992 are disjoint, including hidden workspaces and wrappers', (t) => {
  const { videos, options } = stage(t)
  const [a, b, mini, hidden, outside] = videos
  function check(el, role) {
    assert.equal(classifyPreviewVideo(el, options), role)
    assert.equal(isMainPreviewVideo(el, options), role === 'visible-stage')
    assert.equal(isStandbyStageVideo(el, options), role === 'standby-stage')
    assert.equal(isHiddenVideo(el, options), role === 'hidden-non-stage')
  }
  assert.ok(STANDBY_HIDE_MECHANISMS.length >= 6)
  check(a, 'visible-stage')
  check(b, 'standby-stage')
  for (const video of [mini, hidden, outside]) check(video, 'hidden-non-stage')
  for (const node of [a, a.parentElement, a.closest('.workbench-preview-player')]) {
    for (const [name, value] of [['data-preview-stage-role', 'standby'], ['inert', ''],
      ['style', 'opacity:0'], ['style', 'display:none'], ['style', 'visibility:hidden']]) {
      node.setAttribute(name, value)
      check(a, 'standby-stage')
      node.removeAttribute(name)
      check(a, 'visible-stage')
    }
  }
  for (const rect of [{ width: 0, height: 1 }, { width: 1, height: 0 }]) {
    a.getBoundingClientRect = () => rect
    check(a, 'standby-stage')
  }
  b.closest('main').hidden = true
  check(b, 'hidden-non-stage')
})

function startFrameProbe(t, options) {
  const { dom, window, videos } = stage(t)
  let onFrame
  videos[0].requestVideoFrameCallback = (callback) => {
    onFrame = callback
    return 1
  }
  runInContext(buildVideoPresentationProbeScript(options), dom.getInternalVMContext())
  const { document } = window
  return {
    document,
    head: document.querySelector('.workbench-timeline__playhead'),
    present(frame) {
      const presentationTime = frame * period
      document.querySelector('audio').currentTime = frame / 24
      onFrame(presentationTime, { presentationTime, mediaTime: frame / 24 })
    },
    stop: () => window.__nomiVideoOracleProbe.stop(),
  }
}

for (const [diagnostics, mounted, contexts, activeNodes, violations] of [
  [null, 0, null, null, []],
  [{ contextCount: 1, activeSourceNodes: 0 }, 0, 1, 0, []],
  [{ previewAudioContextCount: 2, contextCount: 1 }, 2, 2, null, ['previewAudioContextCount']],
  [{ previewAudioActiveSourceNodes: 1, activeSourceNodes: 0 }, 0, null, 1, ['previewAudioActiveSourceNodes']],
  [{ contextCount: 1, activeSourceNodes: 2 }, 2, 1, 2, []],
  [{ contextCount: 1, activeSourceNodes: 3 }, 2, 1, 3, ['previewAudioActiveSourceNodes']],
]) {
  test(`generated probe reads audio diagnostics at stop (mounted=${mounted}, contexts=${contexts}, active=${activeNodes})`, (t) => {
    const { document, head, present, stop } = startFrameProbe(t)
    present(0)
    head.style.transform = 'translateX(1px)'
    present(1)
    if (mounted === 0) {
      document.querySelectorAll('.workbench-preview-player video, .workbench-preview-player audio').forEach(el => el.remove())
    } else {
      const videos = document.querySelectorAll('.workbench-preview-player video')
      for (const video of Array.from(videos).slice(1)) video.remove()
    }
    if (diagnostics) document.defaultView.__nomiPreviewAudioDiagnostics = () => diagnostics
    const raw = stop()
    assert.equal(raw.mountedPreviewMediaCount, mounted)
    const result = evaluatePreviewCutOracle(raw)
    const summary = summarizeVideoProbeResult(raw)
    for (const sample of [raw, result, summary]) {
      assert.equal(sample.previewAudioContextCount, contexts)
      assert.equal(sample.previewAudioActiveSourceNodes, activeNodes)
    }
    assert.deepEqual(result.violations, violations)
    assert.deepEqual(summary.cutOracleViolations, violations)
    assert.equal(summary.cutOraclePassed, violations.length === 0)
  })
}

test('active audio sources require a recorded mounted media count', () => {
  for (const mountedPreviewMediaCount of [0, undefined, 1.5, '1']) {
    const result = evaluatePreviewCutOracle({ ...playback(), mountedPreviewMediaCount, previewAudioActiveSourceNodes: 1 })
    assert.deepEqual(result.violations, ['previewAudioActiveSourceNodes'])
  }
})

test('generated probe follows live clip positions as the timeline auto-fits', (t) => {
  const refClip = { id: 'second', startFrame: 24 }
  const { document, head, present, stop } = startFrameProbe(t, { scale: 1, refClip })
  const clip = document.createElement('div')
  clip.dataset.clipId = refClip.id
  document.body.append(clip)
  clip.style.left = '60px'
  head.style.transform = 'translateX(30px)'
  present(12)
  clip.style.left = '12px'
  head.style.transform = 'translateX(12px)'
  present(24)
  clip.remove()
  head.style.transform = 'translateX(36px)'
  present(36)
  const raw = stop()
  assert.deepEqual(Array.from(raw.frames, (f) => f.playheadFrame), [12, 24, 36])
  assert.deepEqual(Array.from(raw.bgmSamples, (s) => s.timelineTimeSeconds), [0.5, 1, 1.5])
})

test('generated probe keeps video frames and skips audio samples while the playhead is absent', (t) => {
  const { document, head, present, stop } = startFrameProbe(t)
  head.remove()
  present(1)
  document.querySelector('.workbench-preview').append(head)
  head.style.transform = 'translateX(2px)'
  present(2)
  const raw = stop()
  assert.deepEqual(Array.from(raw.frames, (f) => f.playheadFrame), [undefined, 2])
  assert.deepEqual(Array.from(raw.bgmSamples, (s) => s.timelineTimeSeconds), [2 / 24])
})

test('generated probe observes role changes, drops stale callbacks, stitches frames and restores hooks', async (t) => {
  const { dom, window, videos } = stage(t)
  const [a, b, mini] = videos
  const { document, HTMLMediaElement } = window
  const descriptor = () => Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')
  const original = descriptor()
  const callbacks = new Map()
  let handle = 0
  for (const video of videos) {
    video.requestVideoFrameCallback = (callback) => {
      callbacks.set(video, callback)
      return ++handle
    }
    video.cancelVideoFrameCallback = () => callbacks.delete(video)
    video.total = 5
    video.dropped = 1
    video.getVideoPlaybackQuality = () => ({ totalVideoFrames: video.total, droppedVideoFrames: video.dropped })
  }
  const script = buildVideoPresentationProbeScript({ mode: 'play', scale: 2 })
  assert.ok(script.includes(classifyPreviewVideo.toString()))
  runInContext(script, dom.getInternalVMContext())
  assert.deepEqual([...callbacks.keys()], [a])
  const probe = window.__nomiVideoOracleProbe
  const audio = document.querySelector('audio')
  const head = document.querySelector('.workbench-timeline__playhead')
  const t0 = window.performance.now()
  function present(video, index) {
    head.style.transform = `translateX(${2 * index}px)`
    video.total++
    audio.currentTime = index / 24
    const presentationTime = t0 + (index + 1) * period
    callbacks.get(video)(presentationTime, { presentationTime, mediaTime: (index % 2) / 24 })
  }
  function seek(el) {
    el.currentTime = 0.25
    el.dispatchEvent(new window.Event('seeking'))
  }
  seek(b)
  seek(audio)
  b.total += 10
  present(a, 0)
  present(a, 1)
  const stale = callbacks.get(a)
  a.parentElement.style.opacity = '0'
  b.parentElement.removeAttribute('data-preview-stage-role')
  await Promise.resolve()
  assert.deepEqual([...callbacks.keys()], [b])
  seek(a)
  a.total += 20
  b.dropped++
  present(b, 2)
  present(b, 3)
  b.setAttribute('inert', '')
  a.parentElement.style.opacity = '1'
  await Promise.resolve()
  assert.deepEqual([...callbacks.keys()], [a])
  stale(t0 + 200, { presentationTime: t0 + 200, mediaTime: 100 })
  // A callback can beat mutation delivery. Reclassify synchronously before admitting it.
  a.hidden = true
  const late = callbacks.get(a)
  callbacks.delete(a)
  late(t0 + 201, { presentationTime: t0 + 201, mediaTime: 101 })
  assert.equal(callbacks.size, 0)
  seek(mini)
  const raw = probe.stop()
  assert.equal(callbacks.size, 0)
  assert.deepEqual(descriptor(), original)
  assert.equal(window.__nomiVideoOracleProbe, null)
  assert.equal(raw.bgmSamples.length, 4)
  assert.equal(raw.frames[2].src, 'b')
  const result = summarizeVideoProbeResult(raw)
  assert.equal(result.videoPresentedFrames, 4)
  assert.equal(result.videoDistinctMediaFrames, 2)
  assert.equal(result.videoTotalFramesDelta, 4)
  assert.equal(result.videoDroppedFrames, 1)
  assert.equal(result.videoFrameP95GapMs, 41.7)
  assert.equal(result.videoFrameMaxGapMs, 41.7)
  assert.ok(result.videoFirstFrameMs >= 41.6)
  assert.equal(result.visibleElementSwitches, 1)
  assert.equal(result.hiddenElementFrameLeakCount, 0)
  assert.equal(result.standbyMountedVideos, 1)
  assert.equal(result.hiddenMountedVideos, 3)
  assert.equal(result.hiddenMiniPreviewVideos, 1)
  assert.equal(result.hiddenVideoCurrentTimeWrites, 1)
  assert.equal(result.hiddenVideoSeekingEvents, 1)
  assert.equal(result.bgmDriftFrames, 0)
  close(result.cutGapMax, period)
  assert.deepEqual(result.cutOracleViolations, ['hiddenVideoCurrentTimeWrites', 'hiddenVideoSeekingEvents'])
})

test('fixture playback requires the incoming source even if the outgoing host never changes', () => {
  const timeline = { fps: 24, tracks: [{ type: 'video', clips: [
    { url: 'a', startFrame: 0, endFrame: 60 },
    { url: 'b', startFrame: 60, endFrame: 120 },
    { url: 'a', startFrame: 120, endFrame: 180 },
  ] }] }
  const options = { mode: 'play', timeline, durationMs: 4000 }
  const frames = Array.from({ length: 96 }, (_, i) => ({
    presentationTime: i * period, mediaTime: (i % 60) / 24, elementId: 1, elementRole: 'visible-stage',
    src: i < 60 ? 'a' : 'b',
  }))
  const result = summarizeVideoProbeResult({ frames }, options)
  assert.equal(result.cutOraclePassed, true)
  close(result.cutGapP95, period)
  assert.equal(result.firstFrameInPointErrorMs, 0)
  const stuck = frames.map((f, i) => ({ ...f, src: 'a', mediaTime: i / 24 }))
  assert.ok(summarizeVideoProbeResult({ frames: stuck }, options).cutOracleViolations.includes('missingPostCutFrames'))
  const early = stuck.map((f, i) => ({ ...f, playheadFrame: i }))
  Object.assign(early[2], { src: 'b', mediaTime: 0 })
  Object.assign(early[3], { src: 'b', mediaTime: 1 / 24 })
  assert.ok(summarizeVideoProbeResult({ frames: early }, options).cutOracleViolations.includes('missingPostCutFrames'))
})

test('cut p95 and the surrounding window are independent of the whole-stream maximum', () => {
  // 63 ms is within budget at 24 fps. At 30 fps it fails only cut p95 among 21 intervals.
  assert.equal(evaluatePreviewCutOracle(playback(1, 63)).passed, true)
  const input = playback(1, 63, { fps: 30, framesPerClip: 11 })
  assert.deepEqual(expectFailure(input, 'cutGapP95').violations, ['cutGapP95'])
  const slowSecondFrame = playback()
  for (const f of slowSecondFrame.frames.slice(5)) f.presentationTime += 30
  assert.deepEqual(expectFailure(slowSecondFrame, 'cutWindow500msP95Gap').violations, ['cutWindow500msP95Gap'])
  const nearby = playback(1, period, { framesPerClip: 11 })
  nearby.frames.at(-1).presentationTime += 50
  assert.deepEqual(expectFailure(nearby, 'cutWindow500msMaxGap').violations, ['cutWindow500msMaxGap'])
  const distant = playback()
  distant.frames.push(frame(1500, 2, 1, 'B'), frame(1700, 2.2, 1, 'B'))
  // Fill the rest of the cut window normally, then stall well beyond it.
  for (let i = 8; i <= 20; i++) distant.frames.push(frame(i * period, i / 24 + 1, 1, 'B'))
  const result = evaluatePreviewCutOracle(distant)
  assert.equal(result.passed, true)
  close(result.cutWindow500msMaxGap, period)
  assert.ok(result.videoFrameMaxGapMs > 200)
})

test('cut percentiles count handoffs once each, with inclusive budgets at the project fps', () => {
  const input = playback(20, (i) => i === 19 ? 80 : i === 18 ? 60 : 40, { fps: 25 })
  input.frames[4].mediaTime += 1 / input.fps
  const result = evaluatePreviewCutOracle(input)
  assert.deepEqual(result.violations, [])
  close(result.cutGapP50, 40)
  close(result.cutGapP95, 60)
  close(result.cutGapMax, 80)
  close(result.firstFrameInPointErrorFrames, 1)
})

test('a reverse scrub must still present changing media on the new element', () => {
  const { frames } = playback()
  for (const [i, f] of frames.slice(4).entries()) f.mediaTime = 1 - i / 24
  assert.equal(evaluatePreviewCutOracle({ frames, mode: 'scrub' }).passed, true)
  for (const f of frames.slice(4)) f.mediaTime = 1
  expectFailure({ frames, mode: 'scrub' }, 'frozenPostCutMedia')
})

test('a registered hidden element cannot forge a visible role in structured input', () => {
  const input = playback()
  input.elementRoles = { B: 'hidden-non-stage' }
  const result = expectFailure(input, 'hiddenElementFrameLeakCount')
  assert.equal(result.hiddenElementFrameLeakCount, 4)
  assert.equal(result.videoPresentedFrames, 4)
  assert.equal(result.visibleElementSwitches, 0)
})

test('missing timestamps and absent probe output cannot produce a pass', () => {
  const input = playback()
  delete input.frames[4].mediaTime
  expectFailure(input, 'invalidFrame')
  const summary = summarizeVideoProbeResult(null)
  assert.equal(summary.videoPresentedFrames, 0)
  assert.equal(summary.cutOraclePassed, false)
})

test('quality deltas tolerate source resets and exclude prewarming on a reused host', () => {
  const session = createPreviewCutOracleSession()
  const quality = (totalVideoFrames, droppedVideoFrames) => ({ totalVideoFrames, droppedVideoFrames })
  session.registerElement('A', 'visible-stage', quality(10, 1))
  session.recordFrame(frame(0, 0, 0, 'A'), quality(14, 2))
  session.recordFrame(frame(period, 1, 1, 'A'), quality(1, 0))
  session.registerElement('A', 'standby-stage')
  session.recordQuality('A', quality(50, 4))
  session.registerElement('A', 'visible-stage', quality(58, 5))
  session.recordFrame(frame(2 * period, 2, 2, 'A'), quality(60, 6))
  const result = session.snapshot()
  assert.equal(result.videoTotalFramesDelta, 7)
  assert.equal(result.videoDroppedFrames, 2)
  assert.equal(result.visibleElementSwitches, 0)
})
