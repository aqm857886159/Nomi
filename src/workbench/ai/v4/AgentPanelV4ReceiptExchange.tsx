// 剪辑页选中一段时，属性下面那「最近一问一答」：改完了哪几处，在他眼前就能撤销。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../../design/actions'
import type { flowWithFilm } from '../pointer/generationReceiptFacts'
import { IconArrowBackUp } from './AgentPanelV4Icons'
import type { ToolReceipt } from './agentPanelV4Types'
import { flowItemNotices } from './useDirectorPatchNotices'
import { UndoRequest, useReceiptUndo } from './useReceiptUndo'

type FlowRow = ReturnType<typeof flowWithFilm>[number]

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

/** 选中一段时，属性下面那一问一答的最后一行：刚才那几处一下撤掉（设计图 06）。改了什么，改到的数自己标着。 */
function V4ChangesUndo({ receipt, onUndo }: { receipt: ToolReceipt; onUndo: () => void }): JSX.Element | null {
  const { t } = useTranslation()
  const { hint, undo } = useReceiptUndo(receipt, onUndo)
  if (receipt.undone) return <p className="m-0 text-body-sm text-nomi-ink-40" data-v4-changes-undone="true">{receipt.trailing}</p>
  if (!receipt.undoable) return null
  return <div>
    <WorkbenchButton size="sm" variant="text" className="-ml-2 px-2 text-body-sm font-semibold text-nomi-ink" data-v4-changes-undo="true" onClick={undo}>
      <IconArrowBackUp />{t('agentPanelV4.undoChanges', { count: receipt.changes })}
    </WorkbenchButton>
    {hint ? <p className="m-0 text-micro text-nomi-ink-60" role="status" data-v4-receipt-undo-hint>{hint}</p> : null}
  </div>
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
  onUndo: (toolCallId: string) => void
}

function V4LastExchangeSlot({ shown, rows, running, conversationKey, drawRow, onUndo }: V4LastExchangeProps): JSX.Element | null {
  const [spokenIn, setSpokenIn] = React.useState<Readonly<{ key?: string }> | null>(null)
  React.useEffect(() => {
    if (running) setSpokenIn({ key: conversationKey })
  }, [conversationKey, running])
  if (!shown || !spokenIn || spokenIn.key !== conversationKey) return null
  const askedAt = rows.map((row) => 'item' in row && row.item.kind).lastIndexOf('user')
  if (askedAt < 0) return null
  const undo: JSX.Element[] = []
  const said = rows.slice(askedAt).filter((row) => {
    if (!('item' in row)) return true
    const { item } = row
    if (item.kind === 'tool' && item.receipt.changes && (item.receipt.undoable || item.receipt.undone)) {
      const { receipt } = item
      undo.push(<V4ChangesUndo key={`undo-${receipt.toolCallId}`} receipt={receipt} onUndo={() => { if (receipt.toolCallId) onUndo(receipt.toolCallId) }} />)
      return false
    }
    return item.kind !== 'process' || Boolean(item.running || item.failed || item.stopped || flowItemNotices(item).length)
  })
  return <div className="flex max-h-[50%] shrink-[99] flex-col gap-3 overflow-y-auto border-t border-nomi-line-soft px-4 pb-2.5 pt-2 [&>*]:shrink-0" data-v4-last-exchange="true">
    {said.map(drawRow)}{undo}
  </div>
}

export function V4LastExchange({ shown, onlyNewTalk, ...props }: V4LastExchangeProps & { onlyNewTalk?: boolean }): JSX.Element {
  return <>
    <V4LastExchangeSlot {...props} shown={shown && !onlyNewTalk} />
    {onlyNewTalk ? <V4LastExchangeSlot {...props} shown /> : null}
  </>
}
