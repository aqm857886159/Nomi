import React from 'react'
import type { TimelineClip } from '../timeline/timelineTypes'
import {
  createMediaPlayheadSyncTracker,
  syncMediaElementPlayhead,
  type PreviewVideoMediaClockBridge,
} from './previewMediaSync'

/**
 * playhead → <video>.currentTime 同步（显式寻道与稳态播放分离）。
 * 彻底移除旧的 0.3s 漂移猜测硬寻道：稳态连续播放（playing=true）时绝不因墙钟漂移重写
 * video.currentTime，避免核显解码抖动触发 Chromium 解码器清空的锯齿卡顿循环；
 * 仅在暂停、显式 seekEpoch 递增、非连续片段切换、元素重挂或暂停→起播时对齐 currentTime。
 */
export function usePreviewVideoPlayheadSync(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  {
    videoClip,
    videoUrl,
    playheadFrame,
    fps,
    playing,
    seekEpoch = 0,
    mediaClockRef,
    syncPlayback,
  }: {
    videoClip: TimelineClip | null | undefined
    videoUrl: string
    playheadFrame: number
    fps: number
    playing: boolean
    seekEpoch?: number
    syncPlayback?: (media: HTMLMediaElement) => void
    mediaClockRef?: React.MutableRefObject<PreviewVideoMediaClockBridge>
  },
): void {
  const trackerRef = React.useRef(createMediaPlayheadSyncTracker())

  React.useEffect(() => syncMediaElementPlayhead({
    media: videoRef.current,
    clip: videoClip,
    mediaUrl: videoUrl,
    playheadFrame,
    fps,
    playing,
    seekEpoch,
    tracker: trackerRef.current,
    bridge: mediaClockRef?.current,
    syncPlayback,
  }), [videoRef, fps, playheadFrame, videoClip, videoUrl, playing, seekEpoch, mediaClockRef, syncPlayback])
}
