import { shallow } from 'zustand/shallow'
import React, { type JSX } from 'react'
import i18n from '../../../i18n'
import { showUndoToast } from '../../../utils/showUndoToast'
import { useWorkbenchStore } from '../../workbenchStore'
import { timelineContentOf, timelineRevision } from '../../timeline/kernel/timelineKernel'
import { timelineReceiptOnScreen } from './timelineReceipt'

/**
 * When the chat receipt is off screen (panel collapsed, or another conversation
 * showing), turns an Agent timeline commit into the same reversible toast the adoption
 * ("按顺序排好镜头") path already uses — same words, same undo affordance, same ⌘Z
 * stack (design contract §2.6). The trigger is the shared undo stack because
 * that is where the commit records its `changeId`, which is what makes the
 * receipt honest: it can prove the entry it offers to revert is still the one
 * on top.
 *
 * The announced tokens live at module scope, not in a ref, because this effect
 * is mounted by the resident shell and the shell remounts whenever the user
 * collapses or expands Nomi. A per-instance ref would treat the newest entry as
 * unseen on every remount and re-announce an edit the user already approved
 * minutes ago.
 */
const announcedChangeIds = new Set<string>()
let receiptPrimed = false

export function TimelineAgentReceiptEffect(): JSX.Element | null {
  const metadata = useWorkbenchStore(state => state.timelineHistory.entries.pastStates.at(-1)?.metadata)

  React.useEffect(() => {
    const token = metadata?.changeId ?? null
    // The first observation only records where the stack already was; a receipt
    // for an edit that happened before this surface existed would be a lie.
    if (!receiptPrimed) {
      receiptPrimed = true
      if (token) announcedChangeIds.add(token)
      return
    }
    // 撤销 / 重做会让旧的一步重新回到栈顶，那不是新改动。
    if (!metadata || !token || announcedChangeIds.has(token)) return
    announcedChangeIds.add(token)
    if (timelineReceiptOnScreen(metadata.turnId)) return
    showUndoToast({
      message: i18n.t('agentResident.timelineAppliedReceipt'),
      onUndo: () => useWorkbenchStore.getState().undoTimeline(),
      // Undo only while this exact commit is still the top of the stack and the
      // timeline has not moved since; otherwise the button would revert someone
      // else's edit.
      isUndoable: () => {
        const current = useWorkbenchStore.getState()
        const top = current.timelineHistory.entries.pastStates.at(-1)?.metadata
        return top === metadata && timelineRevision(current.timeline) === metadata.afterRevision
      },
      watchUndoable: (recheck) => useWorkbenchStore.subscribe((state) => ({ ...timelineContentOf(state.timeline), head: state.timelineHistory.entries.pastStates.at(-1) }), recheck, { equalityFn: shallow }),
    })
  }, [metadata])

  return null
}
