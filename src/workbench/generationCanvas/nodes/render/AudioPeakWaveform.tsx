// 唯一共享真实音频峰值波形组件（C2c 拍板）：
// - `variant="compact"`：画布 88px `AudioStripNode`（替代原 20 个等高蓝色圆点）；
// - `variant="stage"`：列表大详情 C2c 波形播放器（600px 同轴舞台，带播放头竖线与原生 range 拖拽 seek）；
// - `variant="strip"`：时间轴片段底下那一层（面积填充、只画用到的那一截）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../../utils/cn'
import { PEAK_FLOOR, useAudioPeaks } from './audioPeaks'

type SeekableProps = {
  variant: 'compact' | 'stage'
  audioUrl: string
  barCount: number
  progress: number
  onSeek: (fraction: number) => void
}
type StripProps = {
  variant: 'strip'
  peaks: readonly number[]
  /** 画整段声音里从几分之几到几分之几。 */
  from: number
  to: number
  width: number
  height: number
}

/** 横着一个点一格，画出来再拉伸到片段那么宽。 */
function stripPath(peaks: readonly number[], from: number, to: number, points: number, height: number): string {
  const first = from * peaks.length
  const span = Math.max(0, (to - from) * peaks.length)
  let path = `M0 ${height}`
  for (let index = 0; index < points; index += 1) {
    const start = Math.min(peaks.length - 1, Math.floor(first + (span * index) / points))
    const end = Math.max(start + 1, Math.floor(first + (span * (index + 1)) / points))
    let peak = 0
    for (let bar = start; bar < Math.min(end, peaks.length); bar += 1) peak = Math.max(peak, peaks[bar]!)
    const tall = Math.max(1, ((peak - PEAK_FLOOR) / (1 - PEAK_FLOOR)) * (height - 2))
    path += `L${index} ${(height - tall).toFixed(1)}`
  }
  return `${path}L${points - 1} ${height}Z`
}

/** 时间轴那一档：一整片填色，不收鼠标，片段照样能拖。颜色跟着外层的文字色。缩放时间轴只拉伸这条线，宽度翻一倍才重算一次。 */
function PeakStrip({ peaks, from, to, width, height }: StripProps): JSX.Element {
  const points = Math.max(4, Math.min(2 ** Math.ceil(Math.log2(width * 1.5)), Math.ceil((to - from) * peaks.length)))
  const path = React.useMemo(() => stripPath(peaks, from, to, points, height), [peaks, from, to, points, height])
  return (
    <svg className="pointer-events-none block" width={width} height={height} viewBox={`0 0 ${points - 1} ${height}`} preserveAspectRatio="none" aria-hidden="true" data-audio-waveform="strip">
      <path d={path} fill="currentColor" />
    </svg>
  )
}

export function AudioPeakWaveform(props: SeekableProps | StripProps): JSX.Element {
  return props.variant === 'strip' ? <PeakStrip {...props} /> : <SeekableWaveform {...props} />
}

function SeekableWaveform({ audioUrl, barCount, variant, progress, onSeek }: SeekableProps): JSX.Element {
  const { t } = useTranslation()
  const peaks = useAudioPeaks(audioUrl, barCount)
  const clamped = Math.min(1, Math.max(0, progress))
  const playedIndex = peaks ? Math.round(peaks.length * clamped) : 0

  return (
    <div
      className={cn(
        'relative flex min-w-0 select-none items-center',
        variant === 'stage' ? 'h-24 w-full gap-[3px]' : 'h-8 flex-1 gap-[2px]',
      )}
      data-audio-waveform={variant}
      data-audio-waveform-decoded={peaks ? 'true' : 'false'}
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
