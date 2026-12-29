import React from 'react'
import { useMissingFiles } from '../timeline/timelineFiles'
import type { TimelineClip, TimelineState } from '../timeline/timelineTypes'
import { createPreviewVideoStagePlanner } from './previewVideoStagePlan'
import {
  createMediaPlayheadSyncTracker,
  syncMediaElementPlayhead,
  type PreviewVideoMediaClockBridge,
} from './previewMediaSync'

export function usePreviewStagePlan(timeline: TimelineState, frame: number, playing: boolean) {
  const missing = useMissingFiles()
  const read = React.useMemo(() => createPreviewVideoStagePlanner(timeline, missing), [timeline, missing])
  const plan = read(frame, playing)
  const shown = plan.rows.flatMap(row => row.activeSlot ?? [])
  // 看得见的是最上面那段。
  const visibleMediaClip = shown.at(-1)?.clip ?? plan.backdrops.at(-1)?.clip
  const hasMedia = shown.some(slot => slot.url) || plan.backdrops.some(({ clip }) => clip.url && !missing.has(clip.url))
  return { plan, visibleMediaClip, hasMedia }
}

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
    preserveCurrentFrameOnPause,
    mediaClockRef,
    syncPlayback,
  }: {
    videoClip: TimelineClip | null | undefined
    videoUrl: string
    playheadFrame: number
    fps: number
    playing: boolean
    seekEpoch?: number
    preserveCurrentFrameOnPause?: boolean
    syncPlayback?: (media: HTMLMediaElement) => void
    mediaClockRef?: React.MutableRefObject<PreviewVideoMediaClockBridge>
  },
): void {
  const trackerRef = React.useRef(createMediaPlayheadSyncTracker())

  // 整页晚放出来时，播放器还没进页面就可能已经报错，那次 React 接不到。error 会一直留着，进页面时补报一次，走同一个 onError。
  React.useEffect(() => {
    if (videoRef.current?.error) videoRef.current.dispatchEvent(new Event('error'))
  }, [videoRef])

  // 与舞台的时钟绑定和透明度更新在同一次绘制前完成暂停、定位和起播请求。
  React.useLayoutEffect(() => syncMediaElementPlayhead({
    media: videoRef.current,
    clip: videoClip,
    mediaUrl: videoUrl,
    playheadFrame,
    fps,
    playing,
    seekEpoch,
    preserveCurrentFrameOnPause,
    tracker: trackerRef.current,
    bridge: mediaClockRef?.current,
    syncPlayback,
  }), [videoRef, fps, playheadFrame, videoClip, videoUrl, playing, seekEpoch, preserveCurrentFrameOnPause, mediaClockRef, syncPlayback])
}
