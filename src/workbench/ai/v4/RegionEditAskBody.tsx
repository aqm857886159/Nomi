// 助手替他开好「改一块」那一格的正文：一行写清改什么、用哪个模型，对话里跟着一行指向那张图（接线见 useRegionEditAskSlot）。
import React, { type JSX } from 'react'
import type { RegionEditAsk } from '../../generationCanvas/regionEdit/regionEditAsk'
import { RegionEditNote } from '../../generationCanvas/regionEdit/RegionEditNote'
import { usePublishSpendOfferRows } from './spendCardOfferRows'

const noop = (): void => undefined

export function RegionEditAskBody({ ask, summary, note }: { ask: RegionEditAsk; summary: string; note: string | undefined }): JSX.Element {
  // 点那一行就去看图；和付费确认条的那一组同一条路。
  usePublishSpendOfferRows(React.useMemo(() => ({
    operationId: ask.id,
    pointers: [{ shotId: ask.nodeId, nodeId: ask.nodeId, shotRef: '', removed: false, exclusion: null }],
    busy: ask.sending, onExclude: noop, onRestore: noop,
  }), [ask.id, ask.nodeId, ask.sending]))
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-v4-block="spend-body">
      <p className="m-0 min-w-0 truncate text-caption text-nomi-ink-80" data-v4-block="spend-params" title={summary}>{summary}</p>
      <RegionEditNote blocked={note} />
    </div>
  )
}
