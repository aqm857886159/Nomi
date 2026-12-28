import React from 'react'
import { resumePreviewAudioOutput } from '../preview/previewAudioOutput'
import { useWorkbenchStore } from '../workbenchStore'
import { shownTimeline } from './timelineCommit'
import { timelineEnd } from './timelineMath'
import type { PlaybackMediaClockStatus, PlaybackRefresh } from '../preview/previewMediaSync'

type PlaybackAdvanceInput = {
  currentFrame: number
  durationFrame: number
  elapsedMs: number
  fps: number
  fractionalFrames: number
}

export type PlaybackAdvanceResult = {
  frame: number
  fractionalFrames: number
  ended: boolean
}

export function advanceTimelinePlayback(input: PlaybackAdvanceInput): PlaybackAdvanceResult {
  const durationFrame = Math.max(0, Math.floor(input.durationFrame))
  const accumulated = Math.max(0, input.fractionalFrames) + (Math.max(0, input.elapsedMs) / 1000) * Math.max(1, input.fps)
  const wholeFrames = Math.floor(accumulated)
  const nextFrame = Math.max(0, Math.floor(input.currentFrame)) + wholeFrames
  if (nextFrame >= durationFrame) return { frame: durationFrame, fractionalFrames: 0, ended: true }
  return { frame: nextFrame, fractionalFrames: accumulated - wholeFrames, ended: false }
}

export function useExplicitSeekPlayhead(durationFrames?: number): {
  playheadFrame: number
  seekEpoch: number
  setPlaybackFrame: React.Dispatch<React.SetStateAction<number>>
  seekPlayheadFrame: (next: number | ((current: number) => number)) => void
} {
  const [playheadFrame, setPlaybackFrame] = React.useState(0)
  const [seekEpoch, setSeekEpoch] = React.useState(0)
  React.useEffect(() => {
    if (typeof durationFrames !== 'number') return
    setPlaybackFrame((current) => Math.min(current, durationFrames))
  }, [durationFrames])
  const seekPlayheadFrame = React.useCallback((next: number | ((current: number) => number)) => {
    setPlaybackFrame(next)
    setSeekEpoch((epoch) => epoch + 1)
  }, [])
  return { playheadFrame, seekEpoch, setPlaybackFrame, seekPlayheadFrame }
}

/** 播放 / 暂停：预览条的按钮和空格键走这一个。停在片尾再按是从头放。 */
export function toggleTimelinePlayback(): void {
  const store = useWorkbenchStore.getState()
  const { timelinePlaying, timelinePlayheadFrame, setTimelinePlayhead, setTimelinePlaying } = store
  if (!timelinePlaying) {
    const end = timelineEnd(shownTimeline(store))
    if (end <= 0) return
    void resumePreviewAudioOutput()
    if (timelinePlayheadFrame >= end) setTimelinePlayhead(0)
  }
  setTimelinePlaying(!timelinePlaying)
}

export function useTimelinePlaybackClock({
  playing,
  playheadFrame,
  durationFrame,
  fps,
  onPlayheadChange,
  onPlayingChange,
  getPlayheadFrame,
  readMediaClock,
}: {
  playing: boolean
  playheadFrame: number
  durationFrame: number
  fps: number
  onPlayheadChange: (frame: number) => void
  onPlayingChange: (playing: boolean) => void
  getPlayheadFrame?: () => number
  readMediaClock?: (refresh: PlaybackRefresh) => PlaybackMediaClockStatus
}): void {
  const playheadRef = React.useRef(playheadFrame)
  const onPlayheadChangeRef = React.useRef(onPlayheadChange)
  const onPlayingChangeRef = React.useRef(onPlayingChange)
  const getPlayheadFrameRef = React.useRef(getPlayheadFrame)
  const readMediaClockRef = React.useRef(readMediaClock)

  React.useEffect(() => { playheadRef.current = playheadFrame }, [playheadFrame])
  React.useEffect(() => { onPlayheadChangeRef.current = onPlayheadChange }, [onPlayheadChange])
  React.useEffect(() => { onPlayingChangeRef.current = onPlayingChange }, [onPlayingChange])
  React.useEffect(() => { getPlayheadFrameRef.current = getPlayheadFrame }, [getPlayheadFrame])
  React.useEffect(() => { readMediaClockRef.current = readMediaClock }, [readMediaClock])

  React.useEffect(() => {
    if (!playing) return undefined
    if (durationFrame <= 0) {
      onPlayingChangeRef.current(false)
      return undefined
    }
    let lastNow = performance.now()
    let fractionalFrames = 0
    let frameId = 0
    const tick = (now: number) => {
      const currentFrame = getPlayheadFrameRef.current
        ? getPlayheadFrameRef.current()
        : playheadRef.current
      const mediaClock = readMediaClockRef.current?.({ now, intervalMs: now - lastNow }) ?? { kind: 'wall-clock' as const }

      if (mediaClock.kind === 'buffering') {
        lastNow = now
        fractionalFrames = 0
        frameId = window.requestAnimationFrame(tick)
        return
      }

      if (mediaClock.kind === 'media-time') {
        lastNow = now
        fractionalFrames = 0
        // 媒体读数短暂落后时不倒退。显式回拖已先更新 currentFrame，仍能从新位置推进。
        const clampedFrame = Math.min(durationFrame, Math.max(currentFrame, Math.floor(mediaClock.frame)))
        if (clampedFrame !== currentFrame) {
          playheadRef.current = clampedFrame
          onPlayheadChangeRef.current(clampedFrame)
        }
        if (clampedFrame >= durationFrame) {
          onPlayingChangeRef.current(false)
          return
        }
        frameId = window.requestAnimationFrame(tick)
        return
      }

      const next = advanceTimelinePlayback({
        currentFrame,
        durationFrame,
        elapsedMs: now - lastNow,
        fps,
        fractionalFrames,
      })
      lastNow = now
      fractionalFrames = next.fractionalFrames
      if (next.frame !== currentFrame) {
        playheadRef.current = next.frame
        onPlayheadChangeRef.current(next.frame)
      }
      if (next.ended) {
        onPlayingChangeRef.current(false)
        return
      }
      frameId = window.requestAnimationFrame(tick)
    }
    frameId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frameId)
  }, [durationFrame, fps, playing])
}
