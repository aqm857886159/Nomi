import type { JSX } from 'react'
import { timelineTimecodePrecise } from '../timeline/timelineTimecode'

/** 只读实测秒数。文件名可以截短，时长始终留在同一行，悬停可读到百分秒。 */
export function ImportFileLabel({ name, version, durationSeconds }: { name: string; version?: string; durationSeconds?: number }): JSX.Element {
  const seconds = typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0
    ? durationSeconds : undefined
  return (
    <span className="flex min-w-0 items-baseline gap-1">
      <bdi title={name} className="min-w-0 flex-1 truncate">{name}</bdi>
      {version && <span className="shrink-0">{version}</span>}
      {seconds !== undefined && (
        <time className="shrink-0 tabular-nums" title={timelineTimecodePrecise(seconds, 1)} dateTime={`PT${seconds}S`}>
          {timelineTimecodePrecise(seconds, 1, seconds >= 1)}
        </time>
      )}
    </span>
  )
}
