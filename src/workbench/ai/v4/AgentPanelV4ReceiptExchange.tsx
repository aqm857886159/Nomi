// 剪辑页右边那张卡里的回执（图 06 / 07）：一句人话下面「撤销这 N 处」+ 旁边「看改了哪」点开看清单；
// 过程行和「调整时间线」不在剪辑页出现；没做成、只做了一半照旧直接看得见。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../../design/actions'
import { cn } from '../../../utils/cn'
import type { flowWithFilm } from '../pointer/generationReceiptFacts'
import { IconArrowBackUp, IconChevronRight, ToolStatusIcon } from './AgentPanelV4Icons'
import { AgentPanelV4Markdown } from './AgentPanelV4Markdown'
import { V4Row } from './AgentPanelV4Row'
import type { ToolReceipt, V4FlowItem } from './agentPanelV4Types'
import { flowItemNotices } from './useDirectorPatchNotices'
import { UndoRequest, useReceiptUndo } from './useReceiptUndo'

export type FlowRow = ReturnType<typeof flowWithFilm>[number]

/** 点撤销可能立刻从完整对话跳到片段属性。两边认同一张回执，手改退掉或换对话就忘掉这次点击。 */
export function V4ReceiptUndoScope({ rows, conversationKey, children }: {
  rows: readonly FlowRow[]
  conversationKey?: string
  children: React.ReactNode
}): JSX.Element {
  const [request, setRequest] = React.useState<{ id: string; key?: string } | null>(null)
  if (request && (request.key !== conversationKey || !rows.some(row =>
    'item' in row && row.item.kind === 'tool' && row.item.receipt.toolCallId === request.id && row.item.receipt.undoHint
  ))) setRequest(null)
  const value = React.useMemo(() => ({
    id: request?.id,
    ask: (id: string) => setRequest({ id, key: conversationKey }),
  }), [conversationKey, request])
  return <UndoRequest.Provider value={value}>{children}</UndoRequest.Provider>
}

function receiptDetailsMarkdown(receipt: ToolReceipt): string | undefined {
  const output = receipt.output?.trim()
  if (output) return output
  const summary = receipt.summary?.trim()
  return summary ? `- ${summary}` : undefined
}

/**
 * 剪辑页助手改完时间轴后的落款（图 06 / 07）：
 * 「撤销这 N 处」+ 旁边「看改了哪」，点开才是按正常宽度换行的逐条清单。
 * 撤回以后这一行换成灰字「已撤销」；更早一轮已不能一键撤但有清单时，只留「看改了哪」。
 */
export function V4ChangesUndo({
  receipt,
  onUndo,
  defaultDetailsOpen = false,
}: {
  receipt: ToolReceipt
  onUndo?: () => void
  defaultDetailsOpen?: boolean
}): JSX.Element | null {
  const { t } = useTranslation()
  const { hint, undo } = useReceiptUndo(receipt, onUndo)
  const [detailsOpen, setDetailsOpen] = React.useState(defaultDetailsOpen)
  const details = receiptDetailsMarkdown(receipt)
  if (receipt.undone) {
    return (
      <p className="m-0 text-body-sm text-nomi-ink-40" data-v4-changes-undone="true">
        {receipt.trailing ?? t('agentPanelV4.receiptUndone')}
      </p>
    )
  }
  if (!receipt.undoable && !details) return null
  return (
    <div data-v4-changes-row="true">
      <V4Row className="flex-wrap gap-2">
        {receipt.undoable ? (
          <WorkbenchButton
            size="sm"
            variant="text"
            className="-ml-2 px-2 text-body-sm font-semibold text-nomi-ink"
            data-v4-changes-undo="true"
            onClick={undo}
          >
            <IconArrowBackUp />{t('agentPanelV4.undoChanges', { count: receipt.changes })}
          </WorkbenchButton>
        ) : null}
        {details ? (
          <WorkbenchButton
            size="sm"
            variant="text"
            iconTier="corner"
            aria-expanded={detailsOpen}
            data-v4-changes-details-toggle="true"
            className="gap-0.5 px-1 text-caption font-normal text-nomi-ink-60 hover:text-nomi-ink"
            onClick={() => setDetailsOpen((open) => !open)}
          >
            {t('agentPanelV4.viewChanges')}
            <IconChevronRight className={cn('transition-transform', detailsOpen && 'rotate-90')} aria-hidden="true" />
          </WorkbenchButton>
        ) : null}
      </V4Row>
      {detailsOpen && details ? (
        <div
          className="mt-1.5 break-words border-l border-nomi-line py-0.5 pl-2.5 text-caption text-nomi-ink-60"
          data-v4-changes-list="true"
        >
          <AgentPanelV4Markdown text={details} />
        </div>
      ) : null}
      {hint ? <p className="m-0 mt-1 text-micro text-nomi-ink-60" role="status" data-v4-receipt-undo-hint>{hint}</p> : null}
    </div>
  )
}

/** 剪辑页没做成、只做了一半或没有变化的时间轴回执：直接看得见，不收起，不出现「调整时间线」。 */
export function V4EditingTimelineNotice({ receipt, onUndo }: { receipt: ToolReceipt; onUndo?: () => void }): JSX.Element | null {
  const { t } = useTranslation()
  const { hint, undo } = useReceiptUndo(receipt, onUndo)
  const text = receipt.output?.trim() || receipt.summary?.trim()
  const failed = receipt.status === 'output-error' || receipt.status === 'output-denied'
  if (!text && !receipt.undoable && !receipt.undone) return null
  return (
    <div
      className="flex min-w-0 flex-col gap-1.5 text-caption text-nomi-ink-80"
      data-v4-editing-timeline-notice="true"
      data-status={receipt.status}
    >
      {text ? (
        <div className="flex min-w-0 items-start gap-2" data-v4-changes-list="true">
          {failed ? (
            <span className="flex h-[1lh] shrink-0 items-center text-nomi-danger" aria-hidden="true">
              <ToolStatusIcon status={receipt.status} size={13} />
            </span>
          ) : null}
          <div className="min-w-0 flex-1 break-words [&_p]:my-0">
            <AgentPanelV4Markdown text={text} />
          </div>
        </div>
      ) : null}
      {receipt.undone ? (
        <p className="m-0 text-body-sm text-nomi-ink-40" data-v4-changes-undone="true">
          {receipt.trailing ?? t('agentPanelV4.receiptUndone')}
        </p>
      ) : receipt.undoable ? (
        <div>
          <WorkbenchButton
            size="sm"
            variant="text"
            className="-ml-2 px-2 text-body-sm font-semibold text-nomi-ink"
            onClick={undo}
          >
            <IconArrowBackUp />{t('agentPanelV4.undo')}
          </WorkbenchButton>
          {hint ? <p className="m-0 text-micro text-nomi-ink-60" role="status" data-v4-receipt-undo-hint>{hint}</p> : null}
        </div>
      ) : null}
    </div>
  )
}

type EditingRow =
  | { kind: 'flow'; key: string; row: FlowRow }
  | { kind: 'changes'; key: string; receipt: ToolReceipt }
  | { kind: 'timeline-notice'; key: string; receipt: ToolReceipt }
  | { kind: 'tool-failed'; key: string; item: Extract<V4FlowItem, { kind: 'tool-failed' }>; index: number }
  | { kind: 'notice'; key: string; text: string }

function projectEditingTurn(turn: readonly FlowRow[]): EditingRow[] {
  const body: EditingRow[] = []
  const trailingChanges: EditingRow[] = []
  turn.forEach((row, offset) => {
    if (!('item' in row)) {
      body.push({ kind: 'flow', key: `pointer-${offset}`, row })
      return
    }
    const { item, index } = row
    const baseKey = item.identity ?? `${item.kind}-${index}`
    // 旧投影没有能力标记，仍能从时间轴自己的独立回执行读到改动。
    if (item.kind === 'tool' && item.receipt.status === 'output-available' && (item.receipt.timelineEdit || item.receipt.ownRow)) {
      if (item.receipt.changes) {
        trailingChanges.push({ kind: 'changes', key: `changes-${item.receipt.toolCallId ?? baseKey}`, receipt: item.receipt })
        for (const [pos, notice] of flowItemNotices(item).entries()) body.push({ kind: 'notice', key: `${baseKey}-n-${pos}`, text: notice })
        return
      }
      if (item.receipt.summary || item.receipt.output || item.receipt.undoable || item.receipt.undone) {
        body.push({ kind: 'timeline-notice', key: `tl-notice-${item.receipt.toolCallId ?? baseKey}`, receipt: item.receipt })
      }
      for (const [pos, notice] of flowItemNotices(item).entries()) body.push({ kind: 'notice', key: `${baseKey}-n-${pos}`, text: notice })
      return
    }
    if (item.kind === 'tool-failed') {
      body.push({ kind: 'tool-failed', key: baseKey, item, index })
      return
    }
    if (item.kind === 'process') {
      if (item.running || item.stopped) {
        body.push({ kind: 'flow', key: baseKey, row })
        return
      }
      if (item.failed) {
        const failedDetails = (item.details ?? []).flatMap((detail, pos): EditingRow[] => {
          if (detail.item.kind === 'tool-failed') {
            return [{ kind: 'tool-failed', key: `${baseKey}-f-${pos}`, item: detail.item, index: detail.index }]
          }
          if (detail.item.kind === 'tool' && detail.item.receipt.status === 'output-error') {
            return [{ kind: 'timeline-notice', key: `${baseKey}-e-${pos}`, receipt: detail.item.receipt }]
          }
          return []
        })
        if (failedDetails.length) body.push(...failedDetails)
        else body.push({ kind: 'flow', key: baseKey, row })
      }
      for (const [pos, notice] of flowItemNotices(item).entries()) body.push({ kind: 'notice', key: `${baseKey}-n-${pos}`, text: notice })
      return
    }
    body.push({ kind: 'flow', key: baseKey, row })
  })
  return [...body, ...trailingChanges]
}

/** 按用户发问切分回合，每轮把改完的时间轴落款排在人话回复下面，收掉已完成的过程行。 */
function projectEditingRows(rows: readonly FlowRow[]): EditingRow[] {
  const turns: FlowRow[][] = []
  let current: FlowRow[] = []
  for (const row of rows) {
    if ('item' in row && row.item.kind === 'user' && current.length) {
      turns.push(current)
      current = []
    }
    current.push(row)
  }
  if (current.length) turns.push(current)
  return turns.flatMap(projectEditingTurn)
}

export function V4EditingFlowRows({
  rows,
  drawRow,
  drawNotice,
  drawToolFailed,
  onUndo,
}: {
  rows: readonly FlowRow[]
  drawRow: (row: FlowRow) => JSX.Element
  drawNotice: (text: string) => JSX.Element
  drawToolFailed: (item: Extract<V4FlowItem, { kind: 'tool-failed' }>, index: number) => JSX.Element
  onUndo?: (toolCallId: string) => void
}): JSX.Element {
  const projected = React.useMemo(() => projectEditingRows(rows), [rows])
  return (
    <>
      {projected.map((entry) => {
        if (entry.kind === 'flow') return <React.Fragment key={entry.key}>{drawRow(entry.row)}</React.Fragment>
        if (entry.kind === 'notice') return <React.Fragment key={entry.key}>{drawNotice(entry.text)}</React.Fragment>
        if (entry.kind === 'changes') {
          const id = entry.receipt.toolCallId
          return <V4ChangesUndo key={entry.key} receipt={entry.receipt} onUndo={id ? () => onUndo?.(id) : undefined} />
        }
        if (entry.kind === 'timeline-notice') {
          const id = entry.receipt.toolCallId
          return <V4EditingTimelineNotice key={entry.key} receipt={entry.receipt} onUndo={id ? () => onUndo?.(id) : undefined} />
        }
        return <React.Fragment key={entry.key}>{drawToolFailed(entry.item, entry.index)}</React.Fragment>
      })}
    </>
  )
}

/**
 * 剪辑页选中一段时，属性下面只露这次说的那一问一答（设计图 06）：做完的过程不露，刚改的那几处收成最后一行「撤销」，
 * 没做成的、还在做的照原样。打开项目前的旧话不露，点「×」回到对话才看得到。
 * 在哪一页都挂着，只在剪辑页选中一段时露：去画布看一眼再回来，刚改的那几处还能撤。
 * 历史版本下面另挂一份，从打开那一刻记起：打开前说的那句，列表第一行已经写着了。
 */
type V4LastExchangeProps = {
  shown: boolean
  rows: readonly FlowRow[]
  running: boolean
  conversationKey?: string
  drawRow: (row: FlowRow) => JSX.Element
  drawNotice: (text: string) => JSX.Element
  drawToolFailed: (item: Extract<V4FlowItem, { kind: 'tool-failed' }>, index: number) => JSX.Element
  onUndo?: (toolCallId: string) => void
}

function V4LastExchangeSlot({ shown, rows, running, conversationKey, drawRow, drawNotice, drawToolFailed, onUndo }: V4LastExchangeProps): JSX.Element | null {
  const [spokenIn, setSpokenIn] = React.useState<Readonly<{ key?: string }> | null>(null)
  React.useEffect(() => {
    if (running) setSpokenIn({ key: conversationKey })
  }, [conversationKey, running])
  if (!shown || !spokenIn || spokenIn.key !== conversationKey) return null
  const askedAt = rows.map((row) => 'item' in row && row.item.kind).lastIndexOf('user')
  if (askedAt < 0) return null
  return (
    <div
      className="flex max-h-[50%] shrink-[99] flex-col gap-3 overflow-y-auto border-t border-nomi-line-soft px-4 pb-2.5 pt-2 [&>*]:shrink-0"
      data-v4-last-exchange="true"
    >
      <V4EditingFlowRows
        rows={rows.slice(askedAt)}
        drawRow={drawRow}
        drawNotice={drawNotice}
        drawToolFailed={drawToolFailed}
        onUndo={onUndo}
      />
    </div>
  )
}

export function V4LastExchange({ shown, onlyNewTalk, ...props }: V4LastExchangeProps & { onlyNewTalk?: boolean }): JSX.Element {
  return <>
    <V4LastExchangeSlot {...props} shown={shown && !onlyNewTalk} />
    {onlyNewTalk ? <V4LastExchangeSlot {...props} shown /> : null}
  </>
}
