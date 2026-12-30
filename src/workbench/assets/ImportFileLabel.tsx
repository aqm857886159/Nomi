import type { JSX } from 'react'
import { cn } from '../../utils/cn'
import { timelineTimecodePrecise } from '../timeline/timelineTimecode'

/** 只读实测秒数的 `<time>`，悬停可读到百分秒；入库进度行与素材格角标共用。 */
export function MeasuredDuration({ seconds, className }: { seconds: number; className?: string }): JSX.Element {
  return (
    <time className={className} title={timelineTimecodePrecise(seconds, 1)} dateTime={`PT${seconds}S`}>
      {timelineTimecodePrecise(seconds, 1, seconds >= 1)}
    </time>
  )
}

/** 只读实测秒数。文件名用 `<bdi>` 隔离方向并支持截短悬停读全名；传了时长则留在同一行。 */
export function ImportFileLabel({ name, visibleName, title, version, durationSeconds }: {
  name: string
  visibleName?: string
  title?: string
  version?: string
  durationSeconds?: number
}): JSX.Element {
  const seconds = typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0
    ? durationSeconds : undefined
  return (
    <span className="flex min-w-0 items-baseline gap-1" title={title ?? name}>
      <bdi title={name} className={cn('min-w-0 truncate', seconds !== undefined && 'flex-1')}>{visibleName ?? name}</bdi>
      {version && <span className="shrink-0">{version}</span>}
      {seconds !== undefined && <MeasuredDuration seconds={seconds} className="shrink-0 tabular-nums" />}
    </span>
  )
}
