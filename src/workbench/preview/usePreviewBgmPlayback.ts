import React from 'react'
import { availableSourceFrames } from '../../../electron/shared/timeline/mediaFrames'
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

type AudioSlot = { key: string; clip: TimelineClip }

/** 只用播放器已读出的时长。轨道换片时，旧地址的回执不能用于新文件。 */
export function useShortAudioSlots(slots: readonly AudioSlot[], fps: number) {
  const [measured, setMeasured] = React.useState<Map<string, { url: string; seconds: number }>>(() => new Map())
  const measure = React.useCallback((key: string, media: HTMLAudioElement) => {
    const url = media.getAttribute('src')
    if (!url || (media.currentSrc && media.currentSrc !== media.src)) return
    const seconds = media.duration
    setMeasured(before => {
      const old = before.get(key)
      if (old?.url === url && Object.is(old.seconds, seconds)) return before
      return new Map(before).set(key, { url, seconds })
    })
  }, [])
  const short = slots.filter(({ key, clip }) => {
    const entry = measured.get(key)
    return !clip.audio?.muted && entry && entry.url === clip.url && Number.isFinite(entry.seconds) && entry.seconds > 0
      && availableSourceFrames(entry.seconds, fps) < clip.offsetStartFrame + clip.endFrame - clip.startFrame
  })
  return { short, measure }
}
