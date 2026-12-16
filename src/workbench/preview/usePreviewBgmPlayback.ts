import React from 'react'
import { logRendererWarn } from '../../desktop/rendererLog'
import { useWorkbenchStore } from '../workbenchStore'
import type { TimelineClip } from '../timeline/timelineTypes'
import { resolvePreviewMediaVolume } from '../timeline/clipAudio'
import { createMediaPlayheadSyncTracker, syncMediaElementPlayhead } from './previewMediaSync'
import { attachPreviewMediaAudio, syncPreviewMediaAudioOutput } from './previewAudioOutput'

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
  const attachmentRef = React.useRef<ReturnType<typeof attachPreviewMediaAudio>>(null)
  const live = playing && !!mediaUrl && ((clip?.audio?.fadeInFrames ?? 0) > 0 || (clip?.audio?.fadeOutFrames ?? 0) > 0)
  const apply = React.useCallback((frame: number) => {
    const media = ref.current
    if (media) syncPreviewMediaAudioOutput(media, resolvePreviewMediaVolume(clip, frame, volume, muted), muted)
  }, [ref, clip, volume, muted])

  // 同一个元素可以连续换源，转场也可以在地址不变时换掉元素。
  React.useEffect(() => {
    const media = ref.current
    if (attachmentRef.current && attachmentRef.current.media !== media) {
      attachmentRef.current.detach()
      attachmentRef.current = null
    }
    if (media && !attachmentRef.current) attachmentRef.current = attachPreviewMediaAudio(media)
    apply(live ? useWorkbenchStore.getState().timelinePlayheadFrame : playheadFrame)
  })

  React.useEffect(() => () => {
    attachmentRef.current?.detach()
    attachmentRef.current = null
  }, [])

  React.useEffect(() => {
    if (!live) return
    return useWorkbenchStore.subscribe((state, prev) => {
      if (state.timelinePlayheadFrame !== prev.timelinePlayheadFrame) apply(state.timelinePlayheadFrame)
    })
  }, [apply, live])
}

/** 配乐与主视频共用显式寻道规则和预览音频输出。 */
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
