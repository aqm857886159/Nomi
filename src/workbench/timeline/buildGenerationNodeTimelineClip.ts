import { readAudioDurationSeconds } from '../../media/audioDurationProbe'
import { readImageAspectRatio, readVideoMetadata } from '../../media/videoDurationProbe'
import { buildClipFromGenerationNode } from '../generationCanvas/model/buildClipFromGenerationNode'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { TimelineClip } from './timelineTypes'

type BuildOptions = {
  fps?: number
  startFrame?: number
  resultId?: string
}

function withDuration(clip: TimelineClip, durationSeconds: number, fps: number): TimelineClip {
  const frameCount = Math.max(1, Math.round(durationSeconds * Math.max(1, fps)))
  return {
    ...clip,
    frameCount,
    endFrame: clip.startFrame + frameCount,
    offsetStartFrame: 0,
    offsetEndFrame: 0,
  }
}

/** 真去打开这份文件，量出长度和画面比例。打不开返回 null。 */
export async function measureClip(clip: TimelineClip, fps: number): Promise<TimelineClip | null> {
  const url = clip.url ?? ''
  if (clip.type === 'image') {
    const sourceAspectRatio = await readImageAspectRatio(url)
    return sourceAspectRatio ? { ...clip, sourceAspectRatio } : null
  }
  if (clip.type === 'audio') {
    const durationSeconds = await readAudioDurationSeconds(url)
    return durationSeconds ? withDuration(clip, durationSeconds, fps) : null
  }
  const metadata = await readVideoMetadata(url)
  if (!metadata) return null
  const timed = metadata.durationSeconds ? withDuration(clip, metadata.durationSeconds, fps) : clip
  return metadata.aspectRatio ? { ...timed, sourceAspectRatio: metadata.aspectRatio } : timed
}

export async function buildGenerationNodeTimelineClip(
  node: GenerationCanvasNode,
  options: BuildOptions = {},
): Promise<TimelineClip | null> {
  const clip = buildClipFromGenerationNode(node, options)
  return clip && (await measureClip(clip, options.fps || 30) ?? clip)
}
