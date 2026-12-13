import React from 'react'
import { logRendererWarn } from '../../desktop/rendererLog'
import type { TimelineClip } from '../../../electron/shared/timeline/timelineTypes'
import { resolvePreviewMediaVolume } from '../../../electron/shared/timeline/clipAudio'
import {
  createMediaPlayheadSyncTracker,
  syncMediaElementAudio,
  syncMediaElementPlayhead,
} from './previewMediaSync'

type BgmPlaybackState = {
  playing: boolean
  playheadFrame: number
  fps: number
  volume: number
  muted: boolean
  seekEpoch?: number
}

/**
 * 预览区配乐（BGM）<audio> 播放。与画面 <video> 共用 previewMediaSync 显式寻道闸与幂等音量写入：
 * 稳态连续播放期绝不因 0.3s 漂移重寻道 <audio>，音量与静音仅在真实变化时写入 DOM。
 */
export function usePreviewBgmPlayback(
  audioClip: TimelineClip | null,
  state: BgmPlaybackState,
): { audioRef: React.MutableRefObject<HTMLAudioElement | null>; audioUrl: string } {
  const audioRef = React.useRef<HTMLAudioElement | null>(null)
  const trackerRef = React.useRef(createMediaPlayheadSyncTracker())
  const audioUrl = audioClip?.url || ''
  const { playing, playheadFrame, fps, volume, muted, seekEpoch = 0 } = state

  // playhead → currentTime 同步（仅暂停 / 显式 seekEpoch / 片段切换 / 起播）。
  React.useEffect(() => syncMediaElementPlayhead({
    media: audioRef.current,
    clip: audioClip,
    mediaUrl: audioUrl,
    playheadFrame,
    fps,
    playing,
    seekEpoch,
    tracker: trackerRef.current,
  }), [fps, playheadFrame, audioClip, audioUrl, playing, seekEpoch])

  // 音量/静音（与画面音轨共享控件，仅差值 > 0.001 或静音状态变化时写入）。
  React.useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    const nextVolume = resolvePreviewMediaVolume(audioClip, playheadFrame, volume, muted)
    syncMediaElementAudio(audio, nextVolume, muted)
  }, [audioUrl, audioClip, playheadFrame, volume, muted])

  // 播放/暂停跟随时间轴 playing。
  React.useEffect(() => {
    const audio = audioRef.current
    if (!audio || !audioUrl) return
    if (playing) {
      void audio.play().catch((error) => logRendererWarn('preview-bgm-play-failed', undefined, error))
      return
    }
    if (!audio.paused) {
      try {
        audio.pause()
      } catch {
        // jsdom 无媒体控制
      }
    }
  }, [playing, audioUrl])

  return { audioRef, audioUrl }
}
