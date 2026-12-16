import React from 'react'
import { logRendererWarn } from '../../desktop/rendererLog'
import type { TimelineClip } from '../timeline/timelineTypes'
import { createMediaPlayheadSyncTracker, syncMediaElementPlayhead } from './previewMediaSync'

type BgmPlaybackState = {
  playing: boolean
  playheadFrame: number
  fps: number
  seekEpoch?: number
}

/** 配乐与主视频共用显式寻道规则，音频输出由 PreviewAudioHost 管理。 */
export function usePreviewBgmPlayback(
  audioClip: TimelineClip | null,
  state: BgmPlaybackState,
): { audioRef: React.MutableRefObject<HTMLAudioElement | null>; audioUrl: string } {
  const audioRef = React.useRef<HTMLAudioElement | null>(null)
  const trackerRef = React.useRef(createMediaPlayheadSyncTracker())
  const audioUrl = audioClip?.url || ''
  const { playing, playheadFrame, fps, seekEpoch = 0 } = state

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
    syncPlayback(audio) {
      if (playing) {
        void audio.play().catch((error) => logRendererWarn('preview-bgm-play-failed', undefined, error))
      } else if (!audio.paused) audio.pause()
    },
  }), [fps, playheadFrame, audioClip, audioUrl, playing, seekEpoch])

  return { audioRef, audioUrl }
}
