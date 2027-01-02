// one-home-films 规则测试夹具
import React from 'react'

declare function readVideoDurationSeconds(): number
declare function clipNodeSourceFromGenerationNode(a: unknown, b: number): unknown
declare function lastEndOf(x: unknown): number
declare function itemsOf(x: unknown): unknown
declare function resolveActiveClipsAtFrame(a: unknown, b: unknown): unknown
declare function resolveClipFraming(x: unknown): unknown
declare function keepFilled(x: unknown): unknown
declare function PreviewStage(props: { stageSize: unknown }): React.JSX.Element

// ruleid: one-home-own-framing
export function readManifestFraming() { return null }
// ruleid: one-home-own-transition-rule
export const DEFAULT_TRANSITION_FRAMES = 15
// ruleid: one-home-own-transition-rule
export function collectVisualTransitionGroups() { return [] }
// ruleid: one-home-own-clip-default-length
export function dropHelper(imageSeconds = 4) { return imageSeconds }

export function testFilmRules(
  fit: string,
  cut: boolean,
  pictureSeconds: number,
  entry: { seconds: number },
  clips: Array<{ endFrame: number }>,
  clip: { gainDb: number; thumbnailUrl?: string },
  timeline: unknown,
  playheadFrame: number,
  firstReadyShot: { mediaType: string },
  track: unknown,
  main: unknown,
  operation: { clipId: string; sourceStartFrame?: number },
  placement: { insert: unknown },
) {
  // ruleid: one-home-own-framing
  const scale = Math.min(4, Math.max(0.25, 1))
  // ruleid: one-home-own-framing
  const pick = fit === 'cover' ? 1 : 2
  // ruleid: one-home-own-clip-default-length
  const dur = readVideoDurationSeconds() || 6
  // ruleid: one-home-own-clip-default-length
  const src = clipNodeSourceFromGenerationNode({}, 6)
  // ruleid: one-home-own-frame-rounding
  const f1 = Math.floor(cut ? pictureSeconds : 1)
  // ruleid: one-home-own-frame-rounding
  const f2 = Math.round(entry.seconds * 30)
  // ruleid: one-home-own-total-frames
  const total = clips.reduce((acc, item) => Math.max(acc, item.endFrame), 0)
  // ruleid: one-home-own-total-frames
  const obj = { totalFrames: lastEndOf(itemsOf(timeline)) }
  // ruleid: one-home-own-db-gain
  const gain = 10 ** (clip.gainDb / 20)
  // ok: one-home-own-db-gain
  const pow = 2 ** 10
  // ruleid: one-home-preview-frame-fork
  const act = resolveActiveClipsAtFrame(timeline, playheadFrame)
  // ruleid: one-home-preview-frame-fork
  const fr = resolveClipFraming({ mediaType: firstReadyShot.mediaType })
  // ruleid: one-home-preview-frame-fork
  const ov = { over: track !== main }
  // ruleid: one-home-swap-version-fork
  const { clipId, sourceStartFrame = 0 } = operation
  // ruleid: one-home-swap-version-fork
  const ins = { insert: placement.insert }
  // ruleid: one-home-swap-version-fork
  const kf = keepFilled(clips.map((c) => c))
  // ruleid: one-home-swap-version-fork
  const { thumbnailUrl: _oldPoster } = clip
  // ruleid: one-home-own-framing
  const badImg = <img className="block size-full object-contain" />
  // ruleid: one-home-own-framing
  const badStage = <PreviewStage stageSize={null} />
  return (
    <div>
      {badImg}{badStage}
      {JSON.stringify([scale, pick, dur, src, f1, f2, total, obj, gain, pow, act, fr, ov, clipId, sourceStartFrame, ins, kf, _oldPoster])}
    </div>
  )
}
