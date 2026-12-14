import React from 'react'
import { logRendererWarn } from '../../desktop/rendererLog'
import { useWorkbenchStore } from '../workbenchStore'
import type { TimelineClip } from '../timeline/timelineTypes'
import { resolvePreviewMediaVolume } from '../timeline/clipAudio'
import {
  createMediaPlayheadSyncTracker,
  syncMediaElementAudio,
  syncMediaElementPlayhead,
} from './previewMediaSync'

type PreviewAudioState = {
  playing: boolean
  playheadFrame: number
  volume: number
  muted: boolean
}

type BgmPlaybackState = PreviewAudioState & {
  fps: number
  seekEpoch?: number
}

// 主视频、转场入片和配乐共用。仅带淡变的播放片段需要逐帧更新音量。
export function usePreviewMediaAudio(
  ref: React.RefObject<HTMLMediaElement | null>,
  clip: TimelineClip | null,
  mediaUrl: string,
  { playing, playheadFrame, volume, muted }: PreviewAudioState,
): void {
  React.useEffect(() => {
    const media = ref.current
    if (!media) return
    const apply = (frame: number) => syncMediaElementAudio(media, resolvePreviewMediaVolume(clip, frame, volume, muted), muted)
    const live = playing && ((clip?.audio?.fadeInFrames ?? 0) > 0 || (clip?.audio?.fadeOutFrames ?? 0) > 0)
    apply(live ? useWorkbenchStore.getState().timelinePlayheadFrame : playheadFrame)
    if (!live) return
    return useWorkbenchStore.subscribe((state, prev) => {
      if (state.timelinePlayheadFrame !== prev.timelinePlayheadFrame) apply(state.timelinePlayheadFrame)
    })
  }, [ref, clip, mediaUrl, playing, playheadFrame, volume, muted])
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
  const { playing, playheadFrame, fps, seekEpoch = 0 } = state
  usePreviewMediaAudio(audioRef, audioClip, audioUrl, state)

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
