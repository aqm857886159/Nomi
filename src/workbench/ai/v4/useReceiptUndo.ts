import React from 'react'
import type { ToolReceipt } from './agentPanelV4Types'

export const UndoRequest = React.createContext<{ id?: string; ask: (id: string) => void } | null>(null)

export function useReceiptUndo(receipt: ToolReceipt, onUndo?: () => void) {
  const request = React.useContext(UndoRequest)
  const hint = request?.id && request.id === receipt.toolCallId ? receipt.undoHint : undefined
  const undo = () => {
    if (receipt.undoHint && receipt.toolCallId) request?.ask(receipt.toolCallId)
    onUndo?.()
  }
  return { hint, undo }
}
