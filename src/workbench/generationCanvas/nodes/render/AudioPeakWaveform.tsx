// 唯一共享真实音频峰值波形组件（C2c 拍板）：
// - `variant="compact"`：画布 88px `AudioStripNode`（替代原 20 个等高蓝色圆点）；
// - `variant="stage"`：列表大详情 C2c 波形播放器（600px 同轴舞台，带播放头竖线与拖拽 seek）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../../utils/cn'
import { buildFallbackAudioPeaks, decodeAudioPeaksFromUrl, readCachedAudioPeaks } from './audioPeaks'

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
  const [peaks, setPeaks] = React.useState<number[]>(
    () => readCachedAudioPeaks(audioUrl, barCount) ?? buildFallbackAudioPeaks(audioUrl, barCount),
  )
  const [decoded, setDecoded] = React.useState<boolean>(() => Boolean(readCachedAudioPeaks(audioUrl, barCount)))
  const draggingRef = React.useRef(false)

  React.useEffect(() => {
    const cached = readCachedAudioPeaks(audioUrl, barCount)
    if (cached) {
      setPeaks(cached)
      setDecoded(true)
      return
    }
    setPeaks(buildFallbackAudioPeaks(audioUrl, barCount))
    setDecoded(false)
    let cancelled = false
    void decodeAudioPeaksFromUrl(audioUrl, barCount).then((resolved) => {
      if (cancelled) return
      setPeaks(resolved)
      setDecoded(true)
    })
    return () => {
      cancelled = true
    }
  }, [audioUrl, barCount])

  const clampFraction = React.useCallback((clientX: number, target: HTMLElement): number => {
    const rect = target.getBoundingClientRect()
    if (rect.width <= 0) return 0
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  }, [])

  const handlePointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.stopPropagation()
      draggingRef.current = true
      event.currentTarget.setPointerCapture?.(event.pointerId)
      onSeek(clampFraction(event.clientX, event.currentTarget))
    },
    [clampFraction, onSeek],
  )

  const handlePointerMove = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return
      event.stopPropagation()
      onSeek(clampFraction(event.clientX, event.currentTarget))
    },
    [clampFraction, onSeek],
  )

  const handlePointerUp = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    event.stopPropagation()
    draggingRef.current = false
    event.currentTarget.releasePointerCapture?.(event.pointerId)
  }, [])

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        onSeek(Math.max(0, progress - 0.05))
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        onSeek(Math.min(1, progress + 0.05))
      }
    },
    [onSeek, progress],
  )

  const clamped = Math.min(1, Math.max(0, progress))
  const playedIndex = Math.round(peaks.length * clamped)

  return (
    <div
      className={cn(
        'relative flex min-w-0 cursor-pointer select-none items-center',
        variant === 'stage' ? 'h-24 w-full gap-[3px]' : 'h-8 flex-1 gap-[2px]',
      )}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      role="slider"
      aria-label={t('generationCommon.audio.progress')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped * 100)}
      data-audio-waveform={variant}
      data-audio-waveform-decoded={decoded ? 'true' : 'false'}
    >
      {peaks.map((amp, index) => (
        <span
          key={index}
          className={cn(
            'min-w-0 flex-1 rounded-full transition-colors duration-nomi-micro',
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
    </div>
  )
}
