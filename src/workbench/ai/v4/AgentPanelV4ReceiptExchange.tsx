// 剪辑页选中一段时，属性下面那「最近一问一答」：改完了哪几处，在他眼前就能撤销。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../../design/actions'
import type { flowWithReceipts } from '../pointer/generationReceiptFacts'
import { IconArrowBackUp } from './AgentPanelV4Icons'
import type { ToolReceipt } from './agentPanelV4Types'
import { flowItemNotices } from './useDirectorPatchNotices'

/** 选中一段时，属性下面那一问一答的最后一行：刚才那几处一下撤掉（设计图 06）。改了什么，改到的数自己标着。 */
function V4ChangesUndo({ receipt, onUndo }: { receipt: ToolReceipt; onUndo: () => void }): JSX.Element | null {
  const { t } = useTranslation()
  const [asked, setAsked] = React.useState(false)
  if (receipt.undone) return <p className="m-0 text-body-sm text-nomi-ink-40" data-v4-changes-undone="true">{receipt.trailing}</p>
  if (!receipt.undoable) return null
  return <div>
    <WorkbenchButton size="sm" variant="text" className="-ml-2 px-2 text-body-sm font-semibold text-nomi-ink" data-v4-changes-undo="true" onClick={() => { setAsked(true); onUndo() }}>
      <IconArrowBackUp />{t('agentPanelV4.undoChanges', { count: receipt.changes })}
    </WorkbenchButton>
    {asked && receipt.undoHint ? <p className="m-0 text-micro text-nomi-ink-60" role="status" data-v4-receipt-undo-hint>{receipt.undoHint}</p> : null}
  </div>
}

type FlowRow = ReturnType<typeof flowWithReceipts>[number]

/**
 * 剪辑页选中一段时，属性下面只露这次说的那一问一答（设计图 06）：做完的过程不露，刚改的那几处收成最后一行「撤销」，
 * 没做成的、还在做的照原样。打开项目前的旧话不露，点「×」回到对话才看得到。
 */
export function V4LastExchange({ shown, rows, running, conversationKey, drawRow, onUndo }: {
  shown: boolean
  rows: readonly FlowRow[]
  running: boolean
  conversationKey?: string
  drawRow: (row: FlowRow) => JSX.Element
  onUndo: (toolCallId: string) => void
}): JSX.Element | null {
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
    return item.kind !== 'process' || Boolean(item.running || item.failed || flowItemNotices(item).length)
  })
  // 按钮按下时不抢光标：输入块一失焦就收起一行，这一整块跟着往下挪，松手时点到的已经不是刚才那颗。
  return <div
    className="flex max-h-[50%] shrink-0 flex-col gap-3 overflow-y-auto border-t border-nomi-line-soft px-4 pb-2.5 pt-2 [&>*]:shrink-0"
    data-v4-last-exchange="true"
    onMouseDown={(event) => { if ((event.target as Element).closest('button')) event.preventDefault() }}
  >
    {said.map(drawRow)}{undo}
  </div>
}
