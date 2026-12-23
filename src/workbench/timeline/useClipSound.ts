import useSWRImmutable from 'swr/immutable'
import { readVideoHasSound } from '../../media/videoDurationProbe'
import { useAudioPeaks } from '../generationCanvas/nodes/render/useAudioPeaks'
import type { TimelineClip } from './timelineTypes'

/** 波形每秒取多少个点：再密肉眼也分不出。 */
const PEAKS_PER_SECOND = 24
/** 更长的素材整个解开要占几百兆内存，不解，也就不画线。 */
const LONGEST_DECODED_SECONDS = 20 * 60

/**
 * 这一段的声音画成什么：
 * · `none` 不留声音那一层（图片、没有声轨的视频；视频还没读完也先不留）；
 * · `reading` 配乐还没读完，先留着底；
 * · `drawn` 画波形，真静音是一条平线；
 * · `unreadable` 有声音但波形没读出来（太长没解、解不了），留着底、不画线，停上去说一句。
 */
export type ClipSound = { barCount: number; wave: 'none' | 'reading' | 'drawn' | 'unreadable' }

export function useClipSound(clip: TimelineClip, fps: number): ClipSound {
  const seconds = clip.frameCount / fps
  const barCount = Math.max(8, Math.round(seconds * PEAKS_PER_SECOND))
  const url = clip.type === 'image' ? '' : clip.url || ''
  const tooLong = seconds > LONGEST_DECODED_SECONDS
  const decoded = useAudioPeaks(tooLong ? '' : url, barCount)
  const peaks = tooLong ? null : decoded
  // 视频画不出波形，可能只是没有声轨：问过放得出声音才留那一层。
  const hasSound = useSWRImmutable(clip.type === 'video' && url && peaks === null ? (['video-has-sound', url] as const) : null, ([, source]) => readVideoHasSound(source)).data
  if (peaks) return { barCount, wave: 'drawn' }
  if (clip.type === 'audio') return { barCount, wave: peaks === null ? 'unreadable' : 'reading' }
  return { barCount, wave: hasSound ? 'unreadable' : 'none' }
}
