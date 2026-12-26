import useSWRImmutable from 'swr/immutable'
import { readVideoHasSound } from '../../media/videoDurationProbe'
import { useAudioPeaks } from '../generationCanvas/nodes/render/audioPeaks'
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
 * · `unreadable` 有声音但波形没读出来（太长没解、解不了），留着底、不画线，停上去说一句；
 * · `unknown` 有没有声音也问不出来（链接太慢、打不开），一样留着底，只说波形没读出来，不说有没有声音。
 */
export type ClipSound = { wave: 'drawn'; peaks: readonly number[] } | { wave: 'none' | 'reading' | 'unreadable' | 'unknown' }

export function useClipSound(clip: TimelineClip & { hasAudio?: boolean }, fps: number): ClipSound {
  const seconds = clip.frameCount / fps
  const url = clip.type === 'image' ? '' : clip.url || ''
  const tooLong = seconds > LONGEST_DECODED_SECONDS
  const video = clip.type === 'video'
  // 视频画不出波形，可能只是没有声轨：先问文件头。undefined 还在问，只有 null 才是问不出来、仍值得试解。
  const probe = useSWRImmutable(video && url && typeof clip.hasAudio !== 'boolean' ? (['video-has-sound', url] as const) : null, ([, source]) => Promise.resolve(source).then(readVideoHasSound).catch(() => null))
  const hasSound = video ? clip.hasAudio ?? (probe.error !== undefined ? null : probe.data) : undefined
  const decoded = useAudioPeaks(!tooLong && (!video || hasSound === true || hasSound === null) ? url : '', Math.max(8, Math.round(seconds * PEAKS_PER_SECOND)), video ? seconds : undefined)
  const peaks = tooLong ? null : decoded
  if (peaks) return { wave: 'drawn', peaks }
  if (clip.type === 'audio') return { wave: peaks === null ? 'unreadable' : 'reading' }
  return peaks === undefined ? { wave: 'none' } : { wave: hasSound === null ? 'unknown' : hasSound ? 'unreadable' : 'none' }
}
