import { slotPlayback } from '../../../electron/shared/timeline/slotPlayback'
import type { TimelineClip } from './timelineTypes'

/** 只有视频重拍会出现素材比剪好的位置短。图片和独立声音照原速。 */
export function clipPlayback(clip: TimelineClip) {
  const slotFrames = clip.endFrame - clip.startFrame
  const sourceFrames = Math.max(1, clip.frameCount - clip.offsetStartFrame - clip.offsetEndFrame)
  return { sourceFrames, ...slotPlayback(slotFrames, clip.type === 'video' ? sourceFrames : slotFrames) }
}
