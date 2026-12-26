import React, { type JSX, type ReactNode } from 'react'
import type { ShotTableColumn } from '../../../../../electron/shared/canvas/shotTable'
import { useTranslation } from 'react-i18next'
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react'
import { cn } from '../../../../utils/cn'
import { ICON_TIERS } from '../../../../design/iconTiers'
import { WorkbenchButton } from '../../../../design'
import type { ShotTableRowView } from './selectShotTableRows'
import { shotTableTotalSeconds } from './selectShotTableRows'
import { rowsLeftOut, type RemadeShot } from './remadeShots'
import { LoopingClip, RemadeShotCell } from './RemadeShotCell'
import { SHOT_TABLE_ROW_METRICS, frameInRow, type ShotTableRowHeight } from './shotTableRowMetrics'
import { NODE_SCROLL_REGION_CLASS_NAME } from '../nodeScrollRegionClassName'

const COMPACT_FACT_COLUMNS = new Set(['shotSize', 'visual'])
const SELECT_COLUMN_WIDTH = 28
const INDEX_COLUMN_WIDTH = 40
const REMADE_COLUMN_WIDTH = 400
/** 原片画面右边「第 3–5 镜」那几个字的位置（英文「Shots 58–60」最长）。 */
const SOURCE_LABEL_WIDTH = 72

type Props = {
  rows: readonly ShotTableRowView[]
  /** 照这条片子拍的新片；没有就是空，表和从前一样。 */
  remade: readonly RemadeShot[]
  /** 原片的地址与画面宽高比：指着一行时两边一起放。 */
  film?: { url: string; aspect: number }
  compact: boolean
  rowHeight?: ShotTableRowHeight
  selectedIds: readonly string[]
  factColumns: readonly ShotTableColumn[]
  onSelect?: (id: string) => void
  onEditCell?: (rowId: string, columnId: string, value: string) => void
  onColumnMenu?: (column: ShotTableColumn, point: { x: number; y: number }) => void
  onRetry?: (rowId: string) => void
  onDropRemade?: (nodeId: string) => void
}

export function ShotTableGrid({ rows, remade, film, compact, rowHeight, selectedIds, onSelect, factColumns, onEditCell, onColumnMenu, onRetry, onDropRemade }: Props): JSX.Element {
  const { t } = useTranslation()
  const [playing, setPlaying] = React.useState<string | null>(null)
  const [leftOutOpen, setLeftOutOpen] = React.useState(false)
  const pairing = remade.length > 0
  // 中档（compact）只留 镜 · 关键帧 · 景别 · 画面（2026-10-18 拆解前选模型 图 4）；用户藏掉的列在哪一档都不出。
  const visibleFacts = factColumns.filter(column => column.visible).slice().sort((a, b) => a.order - b.order)
  const facts = compact ? (pairing ? [] : visibleFacts.filter(column => COMPACT_FACT_COLUMNS.has(column.columnId))) : visibleFacts
  const metrics = SHOT_TABLE_ROW_METRICS[rowHeight ?? 'standard']
  // 两条片子挨着比，画面小了看不出来：没动过行高时，成对的行按「大图」。
  const pairMetrics = SHOT_TABLE_ROW_METRICS[rowHeight ?? 'large']
  const pairFrame = frameInRow(pairMetrics, film?.aspect)
  const thumbColumn = (pairing ? Math.max(metrics.thumbWidth, pairFrame.width + SOURCE_LABEL_WIDTH) : metrics.thumbWidth) + 16
  // 镜号与关键帧固定在左（拍板稿「尺寸与缩放」：表宽大于节点时横向滚动，这两列不动）；固定格要自己的底色，否则滚过去的字会透出来。
  const stickyLeft = { index: SELECT_COLUMN_WIDTH, thumbnail: SELECT_COLUMN_WIDTH + INDEX_COLUMN_WIDTH } as const
  const leftOut = pairing ? rowsLeftOut(rows, remade) : rows
  const columnCount = 4 + (pairing ? 1 : 0) + (compact ? 0 : 1) + facts.length

  const thumbnail = (row: ShotTableRowView | undefined, frame: { width: number; height: number }, clip?: ReactNode) => <span style={frame} className="relative block shrink-0 overflow-hidden rounded-nomi-sm bg-nomi-ink-05">
    {row?.thumbnail && <img src={row.thumbnail} alt="" className="size-full object-cover" />}{clip}
  </span>
  const statusCell = (unread: readonly ShotTableRowView[]) => {
    const first = unread[0]
    return <td className="px-2 text-micro"><span className={cn('inline-flex items-center gap-1.5', first ? 'text-nomi-danger' : 'text-nomi-ink-60')}><span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />{first ? t('shotTable.unread') : '—'}</span>
      {first?.failureReason && <span data-testid="shot-table-row-failure-reason" title={first.failureReason} className="block truncate text-nomi-ink-60">{first.failureReason}</span>}
      {first && onRetry && <WorkbenchButton size="sm" variant="default" onClick={() => onRetry(first.id)}>{t('shotTable.retry')}</WorkbenchButton>}
    </td>
  }

  const factRow = (row: ShotTableRowView) => {
    const picked = selectedIds.includes(row.id)
    const pinnedBg = picked ? 'bg-nomi-accent-soft' : 'bg-nomi-paper'
    return <tr key={row.id} data-shot-table-row={row.id} style={{ height: metrics.row }} className={cn('border-t border-nomi-line-soft hover:bg-nomi-ink-05', picked && 'bg-nomi-accent-soft')}>
      <td className={cn('sticky z-0 px-2', pinnedBg)} style={{ left: 0 }}><input type="checkbox" checked={picked} disabled={!onSelect} aria-label={t('shotTable.select', { index: row.index })} onChange={() => onSelect?.(row.id)} onDoubleClick={event => event.stopPropagation()} className="accent-nomi-accent" /></td>
      <td className={cn('sticky z-0 px-2 font-mono text-micro text-nomi-ink-60', pinnedBg)} style={{ left: stickyLeft.index }}>{String(row.index).padStart(2, '0')}</td>
      <td className={cn('sticky z-0 px-2', pinnedBg)} style={{ left: stickyLeft.thumbnail }}>{thumbnail(row, { width: metrics.thumbWidth, height: metrics.thumbHeight })}</td>
      {pairing && <td className="px-2 text-nomi-ink-40">—</td>}
      {!compact && <td className="px-2 font-mono text-micro">{row.start != null && row.end != null ? t('shotTable.timeRange', { start: row.start, end: row.end }) : row.duration != null ? t('shotTable.duration', { duration: row.duration }) : '—'}</td>}
      {facts.map(column => <td key={column.columnId} className="px-2" onDoubleClick={event => { event.stopPropagation(); onEditCell?.(row.id, column.columnId, row.cells?.[column.columnId] ?? '') }}><span className="block truncate" title={row.visionFailed && !row.cells?.[column.columnId] ? row.failureReason ?? undefined : row.cells?.[column.columnId]}>{row.visionFailed && !row.cells?.[column.columnId] ? t('shotTable.unread') : row.cells?.[column.columnId] || '—'}</span></td>)}
      {statusCell(row.visionFailed ? [row] : [])}
    </tr>
  }

  const pairRow = (shot: RemadeShot) => {
    const first = shot.source[0]
    const last = shot.source[shot.source.length - 1]
    const range = first?.start != null && last?.end != null ? { start: first.start, end: last.end } : undefined
    const active = playing === shot.node.id
    return <tr key={shot.node.id} data-remade-row={shot.node.id} style={{ height: pairMetrics.row }} className="border-t border-nomi-line-soft hover:bg-nomi-ink-05"
      onPointerEnter={() => setPlaying(shot.node.id)} onPointerLeave={() => setPlaying(current => current === shot.node.id ? null : current)}>
      <td className="sticky z-0 bg-nomi-paper" style={{ left: 0 }} />
      <td className="sticky z-0 bg-nomi-paper px-2 font-mono text-micro text-nomi-ink-60" style={{ left: stickyLeft.index }}>{String(shot.number).padStart(2, '0')}</td>
      <td className="sticky z-0 bg-nomi-paper px-2" style={{ left: stickyLeft.thumbnail }}>
        <span className="flex items-center gap-2 text-micro text-nomi-ink-60">
          {first && thumbnail(first, pairFrame, active && film && range && <LoopingClip url={film.url} range={range} />)}
          <span className="min-w-0 flex-1 whitespace-normal">{first
            ? t('shotTable.remade.from', { count: shot.source.length, shots: last && last !== first ? `${first.index}–${last.index}` : first.index })
            : t('shotTable.remade.added')}</span>
        </span>
      </td>
      <td className="px-2"><RemadeShotCell shot={shot} frame={pairFrame} playing={active} onDrop={onDropRemade && (() => onDropRemade(shot.node.id))} /></td>
      {!compact && <td className="px-2 font-mono text-micro">{range ? t('shotTable.timeRange', range) : '—'}</td>}
      {facts.map(column => {
        const text = [...new Set(shot.source.map(row => row.cells?.[column.columnId]?.trim()).filter(Boolean))].join(' / ')
        return <td key={column.columnId} className="px-2"><span className="line-clamp-3 whitespace-normal" title={text}>{text || '—'}</span></td>
      })}
      {statusCell(shot.source.filter(row => row.visionFailed))}
    </tr>
  }

  const headClass = 'px-2 py-2 font-medium'
  return <div className={cn(NODE_SCROLL_REGION_CLASS_NAME, 'min-h-0 flex-1 overflow-auto')} onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <table style={{ minWidth: compact ? undefined : 1100 + (pairing ? REMADE_COLUMN_WIDTH : 0) }} className="w-full table-fixed border-collapse text-left text-body-sm text-nomi-ink">
      <colgroup>
        <col style={{ width: SELECT_COLUMN_WIDTH }} /><col style={{ width: INDEX_COLUMN_WIDTH }} /><col style={{ width: thumbColumn }} />
        {pairing && <col style={{ width: compact ? undefined : REMADE_COLUMN_WIDTH }} />}
        {!compact && <col style={{ width: 92 }} />}
        {facts.map(column => <col key={column.columnId} style={{ width: column.columnId === 'visual' ? 220 : 112 }} />)}
        <col style={{ width: 112 }} />
      </colgroup>
      <thead className="sticky top-0 z-10 bg-nomi-bg text-micro text-nomi-ink-60"><tr>
        <th aria-label={t('common.select')} className="sticky z-20 bg-nomi-bg" style={{ left: 0 }} />
        <th className={cn(headClass, 'sticky z-20 bg-nomi-bg')} style={{ left: stickyLeft.index }}>{t('shotTable.columns.index')}</th>
        <th data-board="table.keyframe-column" className={cn(headClass, 'sticky z-20 bg-nomi-bg')} style={{ left: stickyLeft.thumbnail }}>{t(pairing ? 'shotTable.remade.original' : 'shotTable.columns.thumbnail')}</th>
        {pairing && <th className={headClass}>{t('shotTable.remade.column')}</th>}
        {!compact && <th className={headClass}>{t('shotTable.columns.duration')}</th>}
        {facts.map(column => <th key={column.columnId} onContextMenu={event => { event.preventDefault(); event.stopPropagation(); onColumnMenu?.(column, { x: event.clientX, y: event.clientY }) }} className={headClass}>{column.kind === 'custom' ? column.labelKey : t(`shotTable.facts.${column.columnId}`)}</th>)}
        <th className={headClass}>{t('shotTable.columns.status')}</th>
      </tr></thead>
      <tbody>
        {remade.map(pairRow)}
        {pairing && leftOut.length > 0 && <tr className="border-t border-nomi-line-soft bg-nomi-bg"><td colSpan={columnCount} className="p-0">
          <button type="button" aria-expanded={leftOutOpen} onClick={() => setLeftOutOpen(open => !open)} data-testid="shot-table-left-out" className="sticky left-0 flex h-9 items-center gap-1.5 px-2 text-caption text-nomi-ink-60 hover:text-nomi-ink">
            {leftOutOpen ? <IconChevronDown {...ICON_TIERS.corner} aria-hidden="true" /> : <IconChevronRight {...ICON_TIERS.corner} aria-hidden="true" />}
            {t('shotTable.remade.leftOut', { count: leftOut.length, duration: shotTableTotalSeconds(leftOut) ?? 0 })}
          </button>
        </td></tr>}
        {(!pairing || leftOutOpen) && leftOut.map(factRow)}
      </tbody>
    </table>
  </div>
}
