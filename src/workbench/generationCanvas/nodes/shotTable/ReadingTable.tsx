import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconRefresh } from '@tabler/icons-react'
import { WorkbenchButton } from '../../../../design/actions'
import { ICON_TIERS } from '../../../../design/iconTiers'
import { NomiLoadingMark } from '../../../../design/loadingMark'
import { cn } from '../../../../utils/cn'
import { describeSurfaceFailure } from '../../../observability/classifyError'
import { NODE_SCROLL_REGION_CLASS_NAME } from '../nodeScrollRegionClassName'
import type { ShotBeingRead } from './deconstructionLifecycle'
import { FilmFrame } from './FilmFrame'

/** 镜 · 原片 · 景别 · 画面 · 台词；表窄了只留镜号、原片和画面。 */
const COLUMNS = 'grid grid-cols-[40px_172px_72px_minmax(0,1.4fr)_minmax(0,1fr)] [@container_(max-width:699px)]:grid-cols-[38px_168px_minmax(0,1fr)]'
const WIDE_ONLY = '[@container_(max-width:699px)]:hidden'

/** 还没读到的一格：一条灰杠。长短按镜号错开，不是一堵齐的墙。 */
function Bone({ shot }: { shot: number }): JSX.Element {
  return <span aria-hidden="true" className="block h-2 rounded-full bg-nomi-ink-10" style={{ width: `${50 + ((shot - 1) * 17) % 40}%` }} />
}

const ReadingRow = React.memo(function ReadingRow({ shot, current, film, onRetry }: {
  shot: ShotBeingRead
  /** 轮到它了：从上往下头一镜还没读回来的。 */
  current: boolean
  film?: Readonly<{ url: string; aspect: number }>
  onRetry?: (shot: number) => void
}): JSX.Element {
  const { t } = useTranslation()
  const [playing, setPlaying] = React.useState(false)
  const range = { start: shot.startSeconds, end: shot.endSeconds }
  const failure = shot.read?.visionFailed ? describeSurfaceFailure(shot.read.failureReason ?? '') : undefined
  return <div role="row" data-reading-row={shot.index} data-reading={current || undefined} className={cn(COLUMNS, 'min-h-[50px] items-center border-t border-nomi-line-soft')}
    onPointerEnter={() => setPlaying(true)} onPointerLeave={() => setPlaying(false)}>
    <span className="px-2 text-right text-caption tabular-nums text-nomi-ink-60">{String(shot.index).padStart(2, '0')}</span>
    <span className="flex min-w-0 items-center gap-2.5 px-2">
      <FilmFrame film={film} range={range} thumbnail={shot.read?.sourceFrameUrl || undefined} playing={playing} />
      <span className="whitespace-nowrap text-caption tabular-nums text-nomi-ink-60">{t('shotTable.timeRange', range)}</span>
    </span>
    {failure ? <span className="col-span-3 flex min-w-0 items-center gap-2.5 px-2 [@container_(max-width:699px)]:col-span-1">
      <span className="line-clamp-2 min-w-0 flex-1 text-body-sm leading-[18px] text-nomi-danger-ink" title={shot.read?.failureReason}>
        {failure.kind === 'unknown' ? t('shotTable.unread') : t('shotTable.unreadBecause', { reason: failure.reason })}</span>
      {onRetry && <WorkbenchButton size="sm" className="h-7 shrink-0" onClick={() => onRetry(shot.index)}><IconRefresh {...ICON_TIERS.corner} aria-hidden="true" />{t('shotTable.remade.readAgain')}</WorkbenchButton>}
    </span> : <>
      <span className={cn('min-w-0 truncate px-2 text-body-sm text-nomi-ink', WIDE_ONLY)}>{shot.read ? shot.read.shotSize || '—' : <Bone shot={shot.index} />}</span>
      <span className="min-w-0 px-2 text-body-sm leading-[18px] text-nomi-ink">{shot.read ? <span className="line-clamp-2">{shot.read.visual || '—'}</span>
        : current ? <span className="flex items-center gap-2 text-nomi-ink-80"><NomiLoadingMark size={14} decorative />{t('shotTable.readingNow')}</span> : <Bone shot={shot.index} />}</span>
      <span className={cn('min-w-0 px-2 text-body-sm leading-[18px] text-nomi-ink-60', WIDE_ONLY)}>{shot.words === undefined ? <Bone shot={shot.index} /> : <span className="line-clamp-2">{shot.words || '—'}</span>}</span>
    </>}
  </div>
})

/** 正在读的那一行上面留的地方：吸顶的表头（28）加刚读完的四行（每行至少 50）。 */
const ROOM_ABOVE_CURRENT = 228

/** 还在拆：切出来几镜就先摆几行，读完一镜填一行。整份读完后换成那张能改的表。 */
export function ReadingTable({ shots, film, onRetry }: { shots: readonly ShotBeingRead[]; film?: Readonly<{ url: string; aspect: number }>; onRetry?: (shot: number) => void }): JSX.Element {
  const { t } = useTranslation()
  const scroller = React.useRef<HTMLDivElement>(null)
  const current = shots.find((shot) => !shot.read)?.index
  // 读到哪，表就跟到哪；他自己往别处翻过，就不再拽他。
  const followed = React.useRef(true)
  React.useEffect(() => {
    const box = scroller.current
    const row = followed.current && current !== undefined ? box?.querySelector<HTMLElement>(`[data-reading-row="${current}"]`) : null
    if (box && row) box.scrollTop = row.offsetTop - ROOM_ABOVE_CURRENT
  }, [current])
  const latest = React.useRef(onRetry)
  React.useEffect(() => { latest.current = onRetry })
  const retry = React.useCallback((shot: number) => latest.current?.(shot), [])
  return <div className="flex min-h-0 flex-1 flex-col [container-type:inline-size]" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
    <div ref={scroller} role="table" data-testid="shot-table-reading" className={cn(NODE_SCROLL_REGION_CLASS_NAME, 'relative min-h-0 flex-1 overflow-auto')} onWheel={() => { followed.current = false }} onPointerDown={() => { followed.current = false }}>
      <div role="row" className={cn(COLUMNS, 'sticky top-0 z-10 h-7 items-center bg-nomi-bg text-caption font-medium text-nomi-ink-60')}>
        <span role="columnheader" className="px-2 text-right">{t('shotTable.columns.index')}</span>
        <span role="columnheader" className="px-2">{t('shotTable.remade.original')}</span>
        <span role="columnheader" className={cn('px-2', WIDE_ONLY)}>{t('shotTable.facts.shotSize')}</span>
        <span role="columnheader" className="px-2">{t('shotTable.facts.visual')}</span>
        <span role="columnheader" className={cn('px-2', WIDE_ONLY)}>{t('shotTable.facts.dialogue')}</span>
      </div>
      {shots.map((shot) => <ReadingRow key={shot.index} shot={shot} current={shot.index === current} film={film} onRetry={onRetry ? retry : undefined} />)}
    </div>
  </div>
}
