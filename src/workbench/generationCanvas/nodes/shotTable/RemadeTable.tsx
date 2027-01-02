import { isGenerationNodeBusy, useGenerationQueueKey } from '../../components/canvasProductionScope'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useModelOptionsState } from '../../../../config/useModelOptions'
import type { DeconstructionShotTableDocument } from '../../../../../electron/shared/canvas/shotTable'
import type { VendorPriceRequest } from '../../../../../electron/shared/contracts/vendorPricePreview'
import { WorkbenchButton } from '../../../../design/actions'
import { cn } from '../../../../utils/cn'
import { sendCostTotalsText, type SendCostPrinted } from '../../spend/sendCostFormat'
import { useFilmCost } from '../../spend/useFilmCost'
import { NODE_SCROLL_REGION_CLASS_NAME } from '../nodeScrollRegionClassName'
import { REMADE_COLUMNS, RemadeRow } from './RemadeRow'
import { givenPictures, type RemadeShot } from './remadeShots'
import { shotWords, type RemadeSummary } from './remadeSummary'
import { splitSpokenLines, textWhenShot } from './remadeText'

/**
 * 该替他摊开哪一镜：正在重拍的、改了还没重拍的；都没有时，别的都还没拍、只先拍了一镜，就摊开那一镜让他看清。
 */
function shotWorthOpening(remade: readonly RemadeShot[]): string | undefined {
  const filmed = remade.filter((shot) => !shot.dropped && shot.node.result)
  const changing = filmed.find(({ node }) => isGenerationNodeBusy(node)) ?? filmed.find((shot) => textWhenShot(shot) !== undefined)
  if (changing) return changing.node.id
  const only = filmed.length === 1 && remade.length > 1 && remade.every((shot) => shot === filmed[0] || shot.unshot) ? filmed[0] : undefined
  return only?.node.id
}

/** 原片这么多，新片留了哪几段、砍了哪几段；点开看砍掉的每一段拍的是什么。原片一镜没砍、助手也没写改了什么，就没有这一行。 */
function CutSummary({ summary }: { summary: RemadeSummary }): JSX.Element | null {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  if (!summary.cutRuns.length && !summary.change) return null
  const cut = summary.cutRuns.length > 0
  const kept = t(cut ? 'shotTable.remade.keptAndCut' : 'shotTable.remade.keptAll', { count: summary.keptRuns, cut: summary.cutRuns.length, duration: summary.cutSeconds })
  return <>
    <WorkbenchButton variant="text" chevron={cut} data-testid="remade-gist" aria-expanded={open} disabled={!cut} onClick={() => setOpen((value) => !value)}
      className={cn('flex h-8 w-full shrink-0 justify-start gap-3 px-3 text-left text-caption font-normal disabled:cursor-default disabled:opacity-100', open && '[&>[data-button-chevron]]:rotate-180')}>
      <span className={cn('min-w-0 truncate tabular-nums text-nomi-ink-80', !summary.change && 'flex-1')}>{kept}{cut && summary.why && t('shotTable.remade.cutWhy', { why: summary.why })}</span>
      {summary.change && <span className="min-w-0 flex-1 truncate text-nomi-ink-60" title={summary.change}>{summary.change}</span>}
    </WorkbenchButton>
    {open && cut && <div data-testid="remade-cut-list" className="max-h-44 shrink-0 overflow-auto px-3 pb-2.5 pt-0.5 text-caption leading-[22px] text-nomi-ink-80">
      {summary.cutRuns.map((run) => <div key={run.from} className="grid grid-cols-[170px_minmax(0,1fr)] gap-3">
        <span className="tabular-nums text-nomi-ink-60">{[
          t('shotTable.remade.from', { count: run.rows.length, shots: run.from === run.to ? run.from : `${run.from}–${run.to}` }),
          run.start !== undefined && run.end !== undefined ? t('shotTable.timeRange', { start: run.start, end: run.end }) : null,
        ].filter(Boolean).join(' · ')}</span>
        <span className="truncate" title={shotWords(run.rows)}>{shotWords(run.rows) || '—'}</span>
      </div>)}
    </div>}
  </>
}

/** 读原片一镜问的是哪份请求：表上选了模型就是它，没选就是自动读图的那个。 */
function useReadingRequest(source: DeconstructionShotTableDocument['source']): VendorPriceRequest | null {
  const options = useModelOptionsState('text').options
  const { vendorKey, modelKey } = source.visionModel ?? {}
  return React.useMemo(() => {
    const auto = modelKey ? undefined : options.find((option) => (option.meta as { autoImageReader?: unknown } | undefined)?.autoImageReader === true)
    const vendor = vendorKey ?? auto?.vendor
    const model = modelKey ?? auto?.modelKey
    return vendor && model ? { vendorKey: vendor, request: { kind: 'image_to_prompt', prompt: '', extras: { modelKey: model } } } : null
  }, [modelKey, options, vendorKey])
}

/** 表底那一行：拍完一共约多少，分开写是哪几笔。划掉一镜当场跟着变。 */
function FilmCostLine({ remade, source, shots }: { remade: readonly RemadeShot[]; source: DeconstructionShotTableDocument['source']; shots: number }): JSX.Element | null {
  const { t } = useTranslation()
  const request = useReadingRequest(source)
  const cost = useFilmCost(remade, React.useMemo(() => ({ request, shots, paidTranscript: Boolean(source.transcribeModel) }), [request, shots, source.transcribeModel]))
  const kept = remade.filter((shot) => !shot.dropped)
  const done = kept.length > 0 && kept.every((shot) => shot.node.result)
  const speaks = React.useMemo(() => remade.some((shot) => !shot.dropped && splitSpokenLines(shot.text, []).lines.length > 0), [remade])
  const priced = (label: string, parts: readonly SendCostPrinted[]): JSX.Element | null => parts.length ? <span className="inline-flex items-center gap-1">{label}<b className="inline-flex items-center font-medium text-nomi-ink-80">{sendCostTotalsText(parts)}</b></span> : null
  // 拍完了却一笔都不知道花了多少：照实说，不当成没花钱。还没拍、又没有要念的词：没话说，不留一条空的。
  const unknown = done && cost?.atLeast && !cost.total.length
  if (cost && !cost.total.length && !unknown && !speaks) return null
  return <div data-testid="remade-cost" className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3.5 gap-y-0.5 border-t border-nomi-line px-3 py-1.5 text-caption leading-5 tabular-nums text-nomi-ink-60">
    {cost && (cost.total.length > 0 || unknown) && <strong className="mr-auto inline-flex items-center gap-1 text-body-sm font-semibold leading-5 text-nomi-ink [@container_(max-width:699px)]:basis-full">
      {unknown ? t('shotTable.remade.spentUnknown') : t(done ? (cost.atLeast ? 'shotTable.remade.spentAtLeast' : 'shotTable.remade.spent') : (cost.atLeast ? 'shotTable.remade.wholeAtLeast' : 'shotTable.remade.whole'), { price: sendCostTotalsText(cost.total) })}
    </strong>}
    {cost && <>
      {priced(t('shotTable.remade.costReading'), cost.reading)}
      {priced(t('shotTable.remade.costReferences'), cost.references)}
      {priced(t('shotTable.remade.costShots', { count: kept.length }), cost.shots)}
      {priced(t('shotTable.remade.costReshoots'), cost.reshoots)}
    </>}
    {speaks && <>
      <span>{t('shotTable.remade.costVoices')} <b className="font-medium text-nomi-ink-80">{t('shotTable.remade.costVoicesIncluded')}</b></span>
      <span>{t('shotTable.remade.costCaptions')} <b className="font-medium text-nomi-ink-80">{t('shotTable.remade.costCaptionsLocal')}</b></span>
    </>}
  </div>
}

/** 摊开的那一镜上面留的地方：吸顶的表头（28）加收着的一行（62）。 */
const ROOM_ABOVE_OPEN_ROW = 90

export function RemadeTable({ source, shots, remade, summary, film, onDrop, onRetry }: {
  source: DeconstructionShotTableDocument['source']
  /** 原片一共几镜。 */
  shots: number
  remade: readonly RemadeShot[]
  summary: RemadeSummary
  film?: Readonly<{ url: string; aspect: number }>
  onDrop?: (nodeId: string, dropped: boolean) => void
  onRetry?: (rowId: string) => void
}): JSX.Element {
  const { t } = useTranslation()
  const scroller = React.useRef<HTMLDivElement>(null)
  const queueKey = useGenerationQueueKey()
  const worthOpening = React.useMemo(() => (void queueKey, shotWorthOpening(remade)), [remade, queueKey])
  // 他自己点过，就听他的；直到又有别的一镜值得摊开。
  const [picked, setPicked] = React.useState<{ over?: string; open: string | null } | null>(null)
  const open = picked && picked.over === worthOpening ? picked.open : worthOpening ?? null
  const toggle = React.useCallback((nodeId: string) => setPicked((previous) => {
    const current = previous && previous.over === worthOpening ? previous.open : worthOpening ?? null
    return { ...(worthOpening ? { over: worthOpening } : {}), open: current === nodeId ? null : nodeId }
  }), [worthOpening])
  // 替他摊开的那一镜滚到眼前，上一镜还露着；他自己点开的就在眼前，不动。
  React.useEffect(() => {
    const row = worthOpening && scroller.current?.querySelector<HTMLElement>(`[data-remade-row="${CSS.escape(worthOpening)}"]`)
    if (row && scroller.current) scroller.current.scrollTop = row.offsetTop - ROOM_ABOVE_OPEN_ROW
  }, [worthOpening])
  const latest = React.useRef({ onDrop, onRetry })
  React.useEffect(() => { latest.current = { onDrop, onRetry } })
  const drop = React.useCallback((nodeId: string, dropped: boolean) => latest.current.onDrop?.(nodeId, dropped), [])
  const retry = React.useCallback((rowId: string) => latest.current.onRetry?.(rowId), [])
  const framed = remade.some((shot) => !shot.unshot)
  // 别的镜带着他自己给的图（不是软件画的），漏了的那一镜才说得出「没带产品图」。
  const bareText = t(remade.some((shot) => givenPictures(shot).length > 0) ? 'shotTable.remade.noProduct' : 'shotTable.remade.noReference')
  return <div className="flex min-h-0 flex-1 flex-col [container-type:inline-size]" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
    <CutSummary summary={summary} />
    <div ref={scroller} role="table" className={cn(NODE_SCROLL_REGION_CLASS_NAME, 'relative min-h-0 flex-1 overflow-auto')}>
      <div role="row" className={cn(REMADE_COLUMNS, 'sticky top-0 z-10 h-7 items-center bg-nomi-bg text-caption font-medium text-nomi-ink-60')}>
        <span role="columnheader" className="px-2 text-right">{t('shotTable.columns.index')}</span>
        <span role="columnheader" className="px-2">{t('shotTable.remade.original')}</span>
        <span role="columnheader" className="px-2">{t('shotTable.remade.column')}</span>
      </div>
      {remade.map((shot) => <RemadeRow key={shot.node.id} shot={shot} film={film} open={open === shot.node.id} framed={framed} bareText={bareText} onToggle={toggle} onDrop={onDrop ? drop : undefined} onRetry={onRetry ? retry : undefined} />)}
    </div>
    <FilmCostLine remade={remade} source={source} shots={shots} />
  </div>
}
