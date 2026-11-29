// 唯一共享真实音频峰值波形组件（C2c 拍板）：
// - `variant="compact"`：画布 88px `AudioStripNode`（替代原 20 个等高蓝色圆点）；
// - `variant="stage"`：列表大详情 C2c 波形播放器（600px 同轴舞台，带播放头竖线与原生 range 拖拽 seek）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import useSWR from 'swr'
import { cn } from '../../../../utils/cn'
import { buildFallbackAudioPeaks, decodeAudioPeaksFromUrl } from './audioPeaks'

const SWR_STATIC_OPTIONS = {
  revalidateIfStale: false,
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
} as const

export function AudioPeakWaveform({
  audioUrl,
  barCount,
  progress,
  variant,
  onSeek,
}: {
  audioUrl: string
  barCount: number
  progress: number
  variant: 'compact' | 'stage'
  onSeek: (fraction: number) => void
}): JSX.Element {
  const { t } = useTranslation()
  const fallbackPeaks = React.useMemo(() => buildFallbackAudioPeaks(audioUrl, barCount), [audioUrl, barCount])
  const { data: resolved } = useSWR(
    audioUrl ? (['audio-peaks', audioUrl, barCount] as const) : null,
    ([, url, count]) => decodeAudioPeaksFromUrl(url, count),
    SWR_STATIC_OPTIONS,
  )
  const peaks = resolved?.peaks ?? fallbackPeaks
  const decoded = Boolean(resolved?.decoded)
  const clamped = Math.min(1, Math.max(0, progress))
  const playedIndex = Math.round(peaks.length * clamped)

  return (
    <div
      className={cn(
        'relative flex min-w-0 select-none items-center',
        variant === 'stage' ? 'h-24 w-full gap-[3px]' : 'h-8 flex-1 gap-[2px]',
      )}
      data-audio-waveform={variant}
      data-audio-waveform-decoded={decoded ? 'true' : 'false'}
    >
      {peaks.map((amp, index) => (
        <span
          key={index}
          aria-hidden
          className={cn(
            'pointer-events-none min-w-0 flex-1 rounded-full transition-colors duration-nomi-micro',
            index < playedIndex ? 'bg-nomi-ink' : 'bg-nomi-ink-20',
          )}
          style={{ height: `${Math.round(amp * 100)}%` }}
        />
      ))}
      {variant === 'stage' ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-[2px] -translate-x-1/2 rounded-full bg-nomi-ink"
          style={{ left: `${clamped * 100}%` }}
        />
      ) : null}
      <input
        type="range"
        min={0}
        max={1000}
        step={1}
        value={Math.round(clamped * 1000)}
        aria-label={t('generationCommon.audio.progress')}
        aria-valuetext={`${Math.round(clamped * 100)}%`}
        onPointerDown={(event) => event.stopPropagation()}
        onChange={(event) => onSeek(Number(event.currentTarget.value) / 1000)}
        className="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
      />
    </div>
  )
}
