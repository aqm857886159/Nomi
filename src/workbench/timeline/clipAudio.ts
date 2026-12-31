import {
  clipAudioLinearGain,
  gainFromDecibels,
  isClipAudioSilent,
  MAX_CLIP_GAIN_DB,
  MIN_CLIP_GAIN_DB,
} from '../../../electron/shared/timeline/clipAudio'
import type { TimelineClip, TimelineClipAudio } from './timelineTypes'

export { clipAudioLinearGain, gainFromDecibels, isClipAudioSilent, MAX_CLIP_GAIN_DB, MIN_CLIP_GAIN_DB }

export type ResolvedClipAudio = Required<TimelineClipAudio>

const DEFAULT_CLIP_AUDIO: ResolvedClipAudio = {
  gainDb: 0,
  muted: false,
  fadeInFrames: 0,
  fadeOutFrames: 0,
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function nonNegativeInteger(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) ? Math.max(0, value) : 0
}

/** Clamp clip gain (dB) to [MIN_CLIP_GAIN_DB, MAX_CLIP_GAIN_DB]; non-finite values fall back to 0 dB. */
export function clampClipGainDb(gainDb: unknown): number {
  return Math.max(MIN_CLIP_GAIN_DB, Math.min(MAX_CLIP_GAIN_DB, finiteNumber(gainDb, 0)))
}

/** Loudest gainDb across clips, or 0 dB when empty. */
export function resolveClipsMaxGainDb(clips: readonly TimelineClip[]): number {
  if (clips.length === 0) return DEFAULT_CLIP_AUDIO.gainDb
  let maxGainDb = MIN_CLIP_GAIN_DB
  for (const clip of clips) {
    const gainDb = resolveClipAudio(clip.audio, clip.endFrame - clip.startFrame).gainDb
    if (gainDb > maxGainDb) maxGainDb = gainDb
  }
  return maxGainDb
}

/** Normalize persisted/foreign audio settings without changing old projects. */
export function resolveClipAudio(
  audio: TimelineClipAudio | null | undefined,
  durationFrames: number,
): ResolvedClipAudio {
  const duration = Math.max(0, Math.floor(finiteNumber(durationFrames, 0)))
  const fadeInFrames = Math.min(duration, nonNegativeInteger(audio?.fadeInFrames))
  const fadeOutFrames = Math.min(duration - fadeInFrames, nonNegativeInteger(audio?.fadeOutFrames))
  return {
    gainDb: clampClipGainDb(audio?.gainDb),
    muted: audio?.muted === true,
    fadeInFrames,
    fadeOutFrames,
  }
}

export function isDefaultClipAudio(audio: ResolvedClipAudio): boolean {
  return audio.gainDb === DEFAULT_CLIP_AUDIO.gainDb &&
    audio.muted === DEFAULT_CLIP_AUDIO.muted &&
    audio.fadeInFrames === DEFAULT_CLIP_AUDIO.fadeInFrames &&
    audio.fadeOutFrames === DEFAULT_CLIP_AUDIO.fadeOutFrames
}

/** 界面上的音量写百分比：100% 是原声，50% 是 −6 分贝；最轻那档就是 0%。工程里存的一直是分贝。 */
export const volumePercent = (gainDb: number): number => gainDb <= MIN_CLIP_GAIN_DB ? 0 : Math.round(gainFromDecibels(gainDb) * 100)
export const decibelsFromPercent = (percent: number): number =>
  percent <= 0 ? MIN_CLIP_GAIN_DB : clampClipGainDb(Math.round(20 * Math.log10(percent / 100) * 100) / 100)

/** Linear clip gain at a timeline frame, shared by audio and video preview elements. */
export function clipAudioGainAtFrame(clip: TimelineClip, playheadFrame: number): number {
  const durationFrames = Math.max(0, clip.endFrame - clip.startFrame)
  const audio = resolveClipAudio(clip.audio, durationFrames)
  if (isClipAudioSilent(audio) || playheadFrame < clip.startFrame || playheadFrame >= clip.endFrame) return 0

  const relativeFrame = playheadFrame - clip.startFrame
  const remainingFrames = clip.endFrame - playheadFrame
  const fadeInGain = audio.fadeInFrames > 0 ? Math.min(1, relativeFrame / audio.fadeInFrames) : 1
  const fadeOutGain = audio.fadeOutFrames > 0 ? Math.min(1, remainingFrames / audio.fadeOutFrames) : 1
  return gainFromDecibels(audio.gainDb) * Math.min(fadeInGain, fadeOutGain)
}

/** Browser media-element volume for the current frame, including global preview controls. */
export function resolvePreviewMediaVolume(
  clip: TimelineClip | null | undefined,
  playheadFrame: number,
  volume: number,
  muted: boolean,
): number {
  if (!clip || muted) return 0
  const masterVolume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 0
  return masterVolume * clipAudioGainAtFrame(clip, playheadFrame)
}
