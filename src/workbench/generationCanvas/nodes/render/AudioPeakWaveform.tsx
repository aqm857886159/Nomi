// 唯一共享真实音频峰值波形组件（C2c 拍板）：
// - `variant="compact"`：画布 88px `AudioStripNode`（替代原 20 个等高蓝色圆点）；
// - `variant="stage"`：列表大详情 C2c 波形播放器（600px 同轴舞台，带播放头竖线与原生 range 拖拽 seek）；
// - `variant="strip"`：时间轴片段底下那一层（面积填充、只画用到的那一截）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import useSWRImmutable from 'swr/immutable'
import { cn } from '../../../../utils/cn'
import { decodeAudioPeaksFromUrl, PEAK_FLOOR } from './audioPeaks'

/** 一段声音的峰值；还没解完是 undefined，读不出来是 null。 */
export function useAudioPeaks(audioUrl: string, barCount: number): number[] | null | undefined {
  return useSWRImmutable(
    audioUrl ? (['audio-peaks', audioUrl, barCount] as const) : null,
    ([, url, count]) => decodeAudioPeaksFromUrl(url, count),
  ).data
}

type AudioPeakWaveformProps = {
  audioUrl: string
  barCount: number
} & (
  | { variant: 'compact' | 'stage'; progress: number; onSeek: (fraction: number) => void }
  | {
      variant: 'strip'
      /** 画整段声音里从几分之几到几分之几。 */
      from: number
      to: number
      width: number
      height: number
    }
)

/** 时间轴那一档：一整片填色，不收鼠标，片段照样能拖。颜色跟着外层的文字色。 */
function stripPath(peaks: readonly number[], from: number, to: number, width: number, height: number): string {
  const first = from * peaks.length
  const span = Math.max(0, (to - from) * peaks.length)
  const points = Math.max(4, Math.min(Math.ceil(width * 1.5), Math.ceil(span)))
  let path = `M0 ${height}`
  for (let index = 0; index < points; index += 1) {
    const start = Math.min(peaks.length - 1, Math.floor(first + (span * index) / points))
    const end = Math.max(start + 1, Math.floor(first + (span * (index + 1)) / points))
    let peak = 0
    for (let bar = start; bar < Math.min(end, peaks.length); bar += 1) peak = Math.max(peak, peaks[bar]!)
    const tall = Math.max(1, ((peak - PEAK_FLOOR) / (1 - PEAK_FLOOR)) * (height - 2))
    path += `L${((index / (points - 1)) * width).toFixed(1)} ${(height - tall).toFixed(1)}`
  }
  return `${path}L${width.toFixed(1)} ${height}Z`
}

export function AudioPeakWaveform(props: AudioPeakWaveformProps): JSX.Element {
  const { t } = useTranslation()
  const { audioUrl, barCount, variant } = props
  const peaks = useAudioPeaks(audioUrl, barCount)
  const state = { 'data-audio-waveform': variant, 'data-audio-waveform-decoded': peaks ? 'true' : 'false' }
  if (props.variant === 'strip') {
    const { from, to, width, height } = props
    return (
      <svg className="pointer-events-none block" width={width} height={height} aria-hidden="true" {...state}>
        {peaks ? <path d={stripPath(peaks, from, to, width, height)} fill="currentColor" /> : null}
      </svg>
    )
  }
  const { progress, onSeek } = props
  const clamped = Math.min(1, Math.max(0, progress))
  const playedIndex = peaks ? Math.round(peaks.length * clamped) : 0

  return (
    <div
      className={cn(
        'relative flex min-w-0 select-none items-center',
        variant === 'stage' ? 'h-24 w-full gap-[3px]' : 'h-8 flex-1 gap-[2px]',
      )}
      {...state}
    >
      {peaks ? peaks.map((amp, index) => (
        <span
          key={index}
          aria-hidden
          className={cn(
            'pointer-events-none min-w-0 flex-1 rounded-full transition-colors duration-nomi-micro',
            index < playedIndex ? 'bg-nomi-ink' : 'bg-nomi-ink-20',
          )}
          style={{ height: `${Math.round(amp * 100)}%` }}
        />
      )) : (
        // 没有波形可画：只留一条进度，还能点着跳。
        <span aria-hidden className="pointer-events-none h-0.5 flex-1 overflow-hidden rounded-full bg-nomi-ink-20">
          <span className="block h-full bg-nomi-ink" style={{ width: `${clamped * 100}%` }} />
        </span>
      )}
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
        title={peaks === null ? t('generationCommon.audio.waveformUnreadable') : undefined}
        aria-label={t('generationCommon.audio.progress')}
        aria-valuetext={`${Math.round(clamped * 100)}%`}
        onPointerDown={(event) => event.stopPropagation()}
        onChange={(event) => onSeek(Number(event.currentTarget.value) / 1000)}
        className="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
      />
    </div>
  )
}
