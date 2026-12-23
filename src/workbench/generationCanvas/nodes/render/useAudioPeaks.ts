import useSWRImmutable from 'swr/immutable'
import { decodeAudioPeaksFromUrl } from './audioPeaks'

/** 一段声音的峰值；还没解完是 undefined，读不出来是 null。 */
export function useAudioPeaks(audioUrl: string, barCount: number): number[] | null | undefined {
  return useSWRImmutable(
    audioUrl ? (['audio-peaks', audioUrl, barCount] as const) : null,
    ([, url, count]) => decodeAudioPeaksFromUrl(url, count),
  ).data
}
