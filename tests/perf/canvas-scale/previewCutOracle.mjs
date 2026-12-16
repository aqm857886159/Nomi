// Page pacing and video presentation run on different clocks.
export const PAGE_RAF_BUDGET_MS = 33
export const DEFAULT_FPS = 24
export const DEFAULT_DISPLAY_HZ = 60
export const CUT_WINDOW_HALF_MS = 500
export const FIRST_FRAME_IN_POINT_ERROR_MULTIPLIER = 1
export const BGM_DRIFT_MAX_MULTIPLIER = 2
export const SAME_SOURCE_SPLIT_MAX_GAP_MULTIPLIER = 1
export const FALLBACK_SHORT_CLIP_MAX_RATIO = 0.2
export const FALLBACK_MAX_GAP_MS = 133

export function normalMaxFrameIntervalMs(fps, displayHz = DEFAULT_DISPLAY_HZ) {
  if (!Number.isFinite(fps) || fps <= 0) throw new RangeError('Invalid preview fps')
  if (!Number.isFinite(displayHz) || displayHz <= 0) throw new RangeError('Invalid displayHz')
  const refreshTickMs = 1000 / displayHz
  return Math.ceil(displayHz / fps) * refreshTickMs
}

// Only inside an active player. [hidden], mini previews and non-player videos always belong to #1992.
export const STANDBY_HIDE_MECHANISMS = Object.freeze([
  'data-preview-stage-role="standby"', 'opacity <= 0', "visibility === 'hidden'",
  "display === 'none'", '[inert]', 'width <= 0 || height <= 0',
])

// Serialized verbatim into the page. No module state or cached visibility across callbacks.
export function classifyPreviewVideo(el, options = {}) {
  if (!el || (el.tagName && el.tagName.toUpperCase() !== 'VIDEO')) return null
  const player = el.closest('.workbench-preview-player')
  if (!player || el.closest('[hidden]') || el.closest('.workbench-timeline-minipreview')) return 'hidden-non-stage'
  if (el.closest('[inert]')) return 'standby-stage'
  const readStyle = options.getComputedStyle ?? el.ownerDocument?.defaultView?.getComputedStyle ?? globalThis.getComputedStyle
  for (let node = el; node; node = node.parentElement) {
    const stageRole = node.dataset?.previewStageRole ?? node.getAttribute?.('data-preview-stage-role')
    if (stageRole === 'standby') return 'standby-stage'
    const { opacity, visibility, display } = readStyle(node)
    if ((opacity !== '' && Number(opacity) <= 0) || visibility === 'hidden' || display === 'none') return 'standby-stage'
    if (node === player) break
  }
  const rect = el.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0 ? 'visible-stage' : 'standby-stage'
}

export function isHiddenVideo(el, options) {
  return classifyPreviewVideo(el, options) === 'hidden-non-stage'
}

export function isMainPreviewVideo(el, options) {
  return classifyPreviewVideo(el, options) === 'visible-stage'
}

export function isStandbyStageVideo(el, options) {
  return classifyPreviewVideo(el, options) === 'standby-stage'
}

// Registration is time-local. A host may be visible, prewarm, then visible again in a single run.
// Replaying structured input through this same admission check also catches forged visible records.
export function createPreviewCutOracleSession(options = {}) {
  const roles = new Map()
  const quality = new Map()
  const frames = []
  let hiddenElementFrameLeakCount = 0
  let videoTotalFramesDelta = 0
  let videoDroppedFrames = 0

  function recordQuality(elementId, sample) {
    if (!sample || roles.get(elementId) !== 'visible-stage') return
    const previous = quality.get(elementId)
    // Loading a new source can reset the counters on the same element.
    const delta = (key) => {
      if (!Number.isFinite(sample[key]) || !Number.isFinite(previous?.[key])) return 0
      return sample[key] >= previous[key] ? sample[key] - previous[key] : sample[key]
    }
    videoTotalFramesDelta += delta('totalVideoFrames')
    videoDroppedFrames += delta('droppedVideoFrames')
    quality.set(elementId, sample)
  }

  function registerElement(elementId, role, sample) {
    roles.set(elementId, role)
    if (role === 'visible-stage') recordQuality(elementId, sample)
    else quality.delete(elementId)
  }

  function recordFrame(frame, sample) {
    const { elementId, elementRole } = frame
    const registered = roles.get(elementId) ?? options.elementRoles?.[elementId]
    if (elementRole !== 'visible-stage' || (registered != null && registered !== 'visible-stage')) {
      hiddenElementFrameLeakCount++
      return false
    }
    frames.push({ ...frame })
    recordQuality(elementId, sample)
    return true
  }

  function snapshot() {
    const ordered = frames.slice().sort((a, b) => a.presentationTime - b.presentationTime)
    const visibleElementSwitches = ordered.reduce((count, f, i) =>
      i && f.elementId !== ordered[i - 1].elementId ? count + 1 : count, 0)
    return {
      ...options, frames: ordered, visibleElementSwitches, hiddenElementFrameLeakCount,
      videoTotalFramesDelta, videoDroppedFrames,
    }
  }
  return { registerElement, recordQuality, recordFrame, snapshot }
}

function percentile(values, fraction) {
  const ordered = values.slice().sort((a, b) => a - b)
  return ordered[Math.ceil(fraction * ordered.length) - 1] ?? null
}

const maximum = (values) => values.length ? Math.max(...values) : null
const clipOf = (frame) => frame.clipId ?? frame.src

// The fixture determines which cuts must happen, independently of whether the player moves.
// Use the first actual incoming presentation as the window centre, never the click timestamp.
function fixtureCuts(frames, timeline, durationMs) {
  const clips = timeline.tracks.find((track) => track.type === 'video')?.clips ?? []
  const cuts = []
  let cursor = 0
  for (const [i, clip] of clips.entries()) {
    if (!i || clip.startFrame * 1000 / timeline.fps >= durationMs) continue
    const previous = clips[i - 1]
    const sameSource = previous.url === clip.url
    const target = clip.offsetStartFrame ?? 0
    const incoming = frames.findIndex((f, index) => {
      if (index <= cursor || f.src !== clip.url) return false
      // A reused source alone cannot identify a split or a later visit to the same asset.
      if (!Number.isFinite(f.playheadFrame)) return !sameSource
      return f.playheadFrame >= clip.startFrame && f.playheadFrame < clip.endFrame
    })
    cuts.push({
      fromClip: previous.url, toClip: clip.url,
      cutPresentationTime: frames[incoming]?.presentationTime,
      targetInPointSeconds: target / timeline.fps,
      segmentFrames: clip.endFrame - clip.startFrame,
      sameSourceContiguousSplit: sameSource &&
        (previous.offsetStartFrame ?? 0) + previous.endFrame - previous.startFrame === target,
    })
    if (incoming >= 0) cursor = incoming
  }
  return cuts
}

function observedCuts(frames) {
  const cuts = []
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1]
    const b = frames[i]
    if (clipOf(a) !== clipOf(b) || a.elementId !== b.elementId) {
      cuts.push({ cutPresentationTime: b.presentationTime, toClip: clipOf(b) })
    }
  }
  return cuts
}

// Times are milliseconds on the rVFC presentation clock. Media and in-points are in seconds.
// Explicit cuts use {cutPresentationTime, fromClip?, toClip?, targetInPointSeconds?, segmentFrames?,
// fallback?, sameSourceContiguousSplit?}. Only a declared one-frame clip may end on its first frame.
// A clip identity is a clipId for structured recordings or the actual src for fixture playback.
// Audio samples pair {presentationTime, mediaTime, timelineTimeSeconds} on the same clock.
export function evaluatePreviewCutOracle(input = {}) {
  const fps = input.fps ?? input.timeline?.fps ?? DEFAULT_FPS
  const { displayHz = DEFAULT_DISPLAY_HZ, requireZeroDroppedFrames = false } = input
  const normalMaxMs = normalMaxFrameIntervalMs(fps, displayHz)
  const refreshTickMs = 1000 / displayHz
  const period = 1000 / fps
  const failures = new Set()
  const replay = createPreviewCutOracleSession({ elementRoles: input.elementRoles })
  for (const f of input.frames ?? []) replay.recordFrame(f)
  const recorded = replay.snapshot()
  const hiddenElementFrameLeakCount = Math.max(0, input.hiddenElementFrameLeakCount || 0) + recorded.hiddenElementFrameLeakCount
  const frames = recorded.frames.filter((f) => Number.isFinite(f.presentationTime) && Number.isFinite(f.mediaTime) && f.elementId != null)
  if (frames.length !== recorded.frames.length) failures.add('invalidFrame')
  const mediaFrame = (f) => Math.round(f.mediaTime * fps)
  const distinctMediaFrames = new Set(frames.map(mediaFrame)).size
  const gaps = frames.slice(1).map((f, i) => f.presentationTime - frames[i].presentationTime)
  const scrub = input.mode === 'scrub'
  const playhead = input.playheadSamples ?? frames.filter((f) => Number.isFinite(f.playheadFrame)).map((f) => ({ frame: f.playheadFrame }))
  const playheadMonotonic = scrub || playhead.every((p, i) => !i || p.frame >= playhead[i - 1].frame)
  if (hiddenElementFrameLeakCount > 0) failures.add('hiddenElementFrameLeakCount')
  if (!frames.length) failures.add('videoPresentedFrames')
  if (distinctMediaFrames <= 1) failures.add('distinctMediaFrames')
  if (!playheadMonotonic) failures.add('playheadMonotonic')
  for (const key of ['hiddenVideoCurrentTimeWrites', 'hiddenVideoSeekingEvents']) {
    if (input[key] > 0) failures.add(key)
  }

  const planned = input.cuts ?? (input.timeline && !scrub
    ? fixtureCuts(frames, input.timeline, input.durationMs) : null)
  const cuts = planned ?? observedCuts(frames)
  // Measure each interval once, including stalls spanning a window even when the handoff fails.
  const windowCentres = cuts.map((cut) => cut.cutPresentationTime).filter(Number.isFinite)
  const windowGaps = gaps.filter((_, i) => windowCentres.some((centre) =>
    frames[i].presentationTime < centre + CUT_WINDOW_HALF_MS &&
    frames[i + 1].presentationTime > centre - CUT_WINDOW_HALF_MS))
  const cutGaps = []
  const inPointErrors = []
  const fallbackGaps = []
  const splitGaps = []
  let sameSourceSplitElementSwaps = 0
  for (const [i, cut] of cuts.entries()) {
    const centre = cut.cutPresentationTime
    const end = cuts[i + 1]?.cutPresentationTime ?? Infinity
    const matches = (f) => cut.toClip == null || clipOf(f) === cut.toClip
    const first = frames.findIndex((f) => f.presentationTime >= centre && f.presentationTime < end && matches(f))
    if (!Number.isFinite(centre) || first < 0) {
      failures.add('missingPostCutFrames')
      continue
    }
    const incoming = frames[first]
    const outgoing = frames[first - 1]
    if (!outgoing || (cut.fromClip != null && clipOf(outgoing) !== cut.fromClip)) {
      failures.add('missingPreCutFrame')
      continue
    }
    const gap = gaps[first - 1]
    cutGaps.push(gap)
    if (cut.fallback) fallbackGaps.push(gap)
    if (cut.sameSourceContiguousSplit) {
      splitGaps.push(gap)
      if (incoming.elementId !== outgoing.elementId) sameSourceSplitElementSwaps++
    }
    if (Number.isFinite(cut.targetInPointSeconds)) {
      inPointErrors.push(Math.abs(incoming.mediaTime - cut.targetInPointSeconds) * 1000)
    } else if (cut.targetInPointSeconds != null) failures.add('invalidInPoint')
    // Scrubbing can visit just one frame of a clip and can run backwards.
    const next = frames[first + 1]
    if (cut.segmentFrames === 1 || (scrub && !planned && (!next || next.presentationTime >= end))) continue
    let advances = false
    for (let j = first + 1; j < frames.length && frames[j].presentationTime < end; j++) {
      const f = frames[j]
      if (!matches(f) || f.elementId !== incoming.elementId) continue
      const delta = mediaFrame(f) - mediaFrame(incoming)
      if (delta > 0 || (scrub && delta < 0)) {
        advances = true
        break
      }
    }
    if (!advances) failures.add('frozenPostCutMedia')
  }

  const bgm = input.bgmSamples ?? []
  const after30 = cuts[29]?.cutPresentationTime
  const audioDrift = bgm.filter((sample) => after30 == null || sample.presentationTime >= after30)
    .map((sample) => Math.abs(sample.mediaTime - sample.timelineTimeSeconds) * 1000)
  const bgmDriftAfter30CutsMs = maximum(audioDrift)
  if ((input.requireBgm || bgm.length) && !Number.isFinite(bgmDriftAfter30CutsMs)) failures.add('missingBgm')

  const fallbackCount = cuts.filter((cut) => cut.fallback).length
  const firstFrameInPointErrorMs = maximum(inPointErrors)
  const metrics = {
    displayHz, refreshTickMs, normalMaxFrameIntervalMs: normalMaxMs,
    cutGapP50: percentile(cutGaps, 0.5), cutGapP95: percentile(cutGaps, 0.95), cutGapMax: maximum(cutGaps),
    cutWindow500msP95Gap: percentile(windowGaps, 0.95), cutWindow500msMaxGap: maximum(windowGaps),
    firstFrameInPointErrorMs,
    firstFrameInPointErrorFrames: firstFrameInPointErrorMs == null ? null : firstFrameInPointErrorMs / period,
    bgmDriftAfter30CutsMs, bgmDriftFrames: bgmDriftAfter30CutsMs == null ? null : bgmDriftAfter30CutsMs / period,
    playheadMonotonic, fallbackCount, fallbackRatio: cuts.length ? fallbackCount / cuts.length : 0,
    fallbackMaxGapMs: maximum(fallbackGaps) ?? 0,
    sameSourceSplitCount: cuts.filter((cut) => cut.sameSourceContiguousSplit).length,
    sameSourceSplitMaxGapMs: maximum(splitGaps) ?? 0, sameSourceSplitElementSwaps,
    hiddenElementFrameLeakCount, visibleElementSwitches: recorded.visibleElementSwitches,
    videoDroppedFrames: input.videoDroppedFrames ?? recorded.videoDroppedFrames ?? 0,
    previewAudioContextCount: input.previewAudioContextCount ?? null,
    previewAudioActiveSourceNodes: input.previewAudioActiveSourceNodes ?? null,
  }
  if (requireZeroDroppedFrames && metrics.videoDroppedFrames > 0) failures.add('videoDroppedFrames')
  if (metrics.previewAudioContextCount > 1) failures.add('previewAudioContextCount')
  const allowedActiveSourceNodes = Number.isInteger(input.mountedPreviewMediaCount) ? input.mountedPreviewMediaCount : 0
  if (metrics.previewAudioActiveSourceNodes > allowedActiveSourceNodes) failures.add('previewAudioActiveSourceNodes')
  // Compare before display rounding. Tolerate only floating-point subtraction noise.
  function limit(key, budget) {
    if (metrics[key] > budget + 1e-7) failures.add(key)
  }
  const p95BudgetMs = normalMaxMs + refreshTickMs
  const maxBudgetMs = normalMaxMs + 2 * refreshTickMs
  limit('cutGapP95', p95BudgetMs)
  limit('cutGapMax', maxBudgetMs)
  limit('cutWindow500msP95Gap', p95BudgetMs)
  limit('cutWindow500msMaxGap', maxBudgetMs)
  limit('firstFrameInPointErrorMs', FIRST_FRAME_IN_POINT_ERROR_MULTIPLIER * period)
  limit('bgmDriftAfter30CutsMs', BGM_DRIFT_MAX_MULTIPLIER * period)
  limit('sameSourceSplitMaxGapMs', SAME_SOURCE_SPLIT_MAX_GAP_MULTIPLIER * period)
  limit('sameSourceSplitElementSwaps', 0)
  if (input.projectKind === 'short-clips') {
    limit('fallbackRatio', FALLBACK_SHORT_CLIP_MAX_RATIO)
    limit('fallbackMaxGapMs', FALLBACK_MAX_GAP_MS)
  } else limit('fallbackCount', 0)

  return {
    ...metrics, passed: !failures.size, violations: [...failures], distinctMediaFrames,
    videoPresentedFrames: frames.length, videoFrameMaxGapMs: maximum(gaps), videoFrameP95GapMs: percentile(gaps, 0.95),
    videoFirstFrameMs: frames.length ? Math.max(0, frames[0].presentationTime - (input.t0 ?? 0)) : null,
  }
}

export function summarizeVideoProbeResult(rawProbeResult, options = {}) {
  const raw = rawProbeResult ?? {}
  const { passed, violations, distinctMediaFrames, ...metrics } = evaluatePreviewCutOracle({ ...options, ...raw })
  const summary = { ...metrics, videoDistinctMediaFrames: distinctMediaFrames, cutOraclePassed: passed, cutOracleViolations: violations }
  for (const key of ['videoTotalFramesDelta', 'hiddenVideoCurrentTimeWrites',
    'hiddenVideoSeekingEvents', 'hiddenMountedVideos', 'hiddenMiniPreviewVideos', 'standbyMountedVideos']) {
    summary[key] = raw[key] ?? 0
  }
  for (const key of ['videoFrameMaxGapMs', 'videoFrameP95GapMs', 'videoFirstFrameMs']) {
    if (summary[key] != null) summary[key] = Math.round(summary[key] * 10) / 10
  }
  return summary
}

function installVideoPresentationProbe({ mode, fps, scale, refClip }) {
  window.__nomiVideoOracleProbe?.stop()
  const session = createPreviewCutOracleSession({ mode, fps, t0: performance.now() })
  const states = new Map()
  const playheadSamples = []
  const bgmSamples = []
  const counts = {
    hiddenVideoCurrentTimeWrites: 0, hiddenVideoSeekingEvents: 0,
    hiddenMountedVideos: 0, hiddenMiniPreviewVideos: 0, standbyMountedVideos: 0,
  }
  let nextId = 0
  const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')
  if (!descriptor?.configurable || !descriptor.set) throw new Error('Cannot observe currentTime')
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
    ...descriptor,
    set(value) {
      if (this instanceof HTMLVideoElement && isHiddenVideo(this)) counts.hiddenVideoCurrentTimeWrites++
      descriptor.set.call(this, value)
    },
  })
  function onSeeking({ target }) {
    if (target instanceof HTMLVideoElement && isHiddenVideo(target)) counts.hiddenVideoSeekingEvents++
  }
  document.addEventListener('seeking', onSeeking, true)

  // Read the timeline overlay's own translateX, independent of the video's media clock and scrolling.
  const playheadSelector = '.workbench-preview .workbench-timeline__playhead'
  const clipSelector = refClip ? `[data-clip-id=${JSON.stringify(String(refClip.id))}]` : null
  function samplePlayhead() {
    const transform = document.querySelector(playheadSelector)?.style.transform
    if (!transform?.startsWith('translateX(')) return undefined
    // The timeline can auto-fit after mount, changing the pixels per frame.
    const liveScale = clipSelector ? parseFloat(document.querySelector(clipSelector)?.style.left) / refClip.startFrame : 0
    const pixelsPerFrame = Number.isFinite(liveScale) && liveScale > 0 ? liveScale : scale || 1
    const frame = Math.round(parseFloat(transform.slice('translateX('.length)) / pixelsPerFrame)
    if (!Number.isFinite(frame)) return undefined
    if (frame !== playheadSamples.at(-1)?.frame) playheadSamples.push({ frame })
    return frame
  }

  function detach(video, state) {
    if (state.callbackId != null) video.cancelVideoFrameCallback?.(state.callbackId)
    if (state.role === 'visible-stage') session.recordQuality(state.id, video.getVideoPlaybackQuality?.())
    state.callbackId = null
  }

  function updateRole(video, role) {
    const previous = states.get(video)
    if (previous?.role === role) return
    if (previous) detach(video, previous)
    // Each new registration owns its callback. A late callback from an earlier visible period is stale.
    const state = { id: previous?.id ?? ++nextId, role, callbackId: null }
    states.set(video, state)
    const visible = role === 'visible-stage'
    session.registerElement(state.id, role, visible ? video.getVideoPlaybackQuality?.() : null)
    if (!visible || !video.requestVideoFrameCallback) return
    function onFrame(_now, { presentationTime, mediaTime }) {
      if (states.get(video) !== state) return
      state.callbackId = null
      const elementRole = classifyPreviewVideo(video)
      if (elementRole !== 'visible-stage') {
        updateRole(video, elementRole)
        return
      }
      const playheadFrame = samplePlayhead()
      session.recordFrame({
        presentationTime, mediaTime, elementId: state.id, elementRole,
        src: video.currentSrc || video.src, playheadFrame,
      }, video.getVideoPlaybackQuality?.())
      const audio = document.querySelector('.workbench-preview-player audio')
      if (audio && Number.isFinite(playheadFrame)) {
        bgmSamples.push({ presentationTime, mediaTime: audio.currentTime, timelineTimeSeconds: playheadFrame / fps })
      }
      state.callbackId = video.requestVideoFrameCallback(onFrame)
    }
    state.callbackId = video.requestVideoFrameCallback(onFrame)
  }

  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(scanVideos) : null
  function scanVideos() {
    const videos = new Set(document.querySelectorAll('video'))
    for (const [video, state] of states) {
      if (videos.has(video)) continue
      detach(video, state)
      sizes?.unobserve(video)
      states.delete(video)
    }
    let hidden = 0
    let mini = 0
    let standby = 0
    for (const video of videos) {
      const role = classifyPreviewVideo(video)
      if (role === 'hidden-non-stage') hidden++
      if (role === 'standby-stage') standby++
      if (video.closest('.workbench-timeline-minipreview')) mini++
      if (!states.has(video)) sizes?.observe(video)
      updateRole(video, role)
    }
    counts.hiddenMountedVideos = Math.max(counts.hiddenMountedVideos, hidden)
    counts.hiddenMiniPreviewVideos = Math.max(counts.hiddenMiniPreviewVideos, mini)
    counts.standbyMountedVideos = Math.max(counts.standbyMountedVideos, standby)
  }

  const observer = new MutationObserver((records) => {
    // Per-frame playhead styles must not force a layout of every mounted video.
    if (records.some(({ target }) => target.matches?.(playheadSelector))) samplePlayhead()
    if (records.some(({ type, target }) => type === 'childList' || target instanceof HTMLVideoElement || target.querySelector?.('video'))) scanVideos()
  })
  window.__nomiVideoOracleProbe = {
    stop() {
      observer.disconnect()
      sizes?.disconnect()
      document.removeEventListener('seeking', onSeeking, true)
      Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', descriptor)
      for (const [video, state] of states) detach(video, state)
      states.clear()
      window.__nomiVideoOracleProbe = null
      const audioDiag = typeof window.__nomiPreviewAudioDiagnostics === 'function' ? window.__nomiPreviewAudioDiagnostics() : null
      return {
        ...session.snapshot(), ...counts, playheadSamples, bgmSamples,
        mountedPreviewMediaCount: document.querySelectorAll('.workbench-preview-player video, .workbench-preview-player audio').length,
        previewAudioContextCount: audioDiag?.previewAudioContextCount ?? audioDiag?.contextCount ?? null,
        previewAudioActiveSourceNodes: audioDiag?.previewAudioActiveSourceNodes ?? audioDiag?.activeSourceNodes ?? null,
      }
    },
  }
  observer.observe(document.body, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['hidden', 'inert', 'style', 'class', 'src', 'data-preview-stage-role'],
  })
  samplePlayhead()
  scanVideos()
}

export function buildVideoPresentationProbeScript({ mode = 'play', fps = DEFAULT_FPS, scale = 1, refClip = null } = {}) {
  return `(() => {
    ${classifyPreviewVideo.toString()}
    ${isHiddenVideo.toString()}
    ${createPreviewCutOracleSession.toString()}
    ${installVideoPresentationProbe.toString()}
    installVideoPresentationProbe(${JSON.stringify({ mode, fps, scale, refClip })})
  })()`
}
