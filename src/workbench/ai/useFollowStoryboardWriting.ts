import React from 'react'
import { storyboardWritingNow } from '../creation/storyboard/useStoryboardBeingWritten'
import { useWorkbenchStore } from '../workbenchStore'
import { laneClient } from './lane/laneClient'
import { carryChatToStoryboard } from './pointer/revealStoryboardFromChat'
import { requestResidentComposerFocus } from './residentComposerFocus'

/**
 * 助手一开始写分镜就报给左边的主人（`beginStoryboardWriting`），这句话做完再收回。翻不翻由它判，这里只管两件跟着翻页走的事：
 * 对话还在（分镜页的 Nomi 收着就临时摆出来，不改他存的）、输入框里的光标还在（换页会把面板挪一次位置，焦点随之丢掉）。
 */
export function useFollowStoryboardWriting(): void {
  React.useEffect(() => {
    // 他正用输入法组着字：这时挪面板会吞掉没组完的字，等这一截组完再报。
    let composing = false
    const report = (): void => {
      const writing = storyboardWritingNow()
      const store = useWorkbenchStore.getState()
      if (!writing) store.endStoryboardWriting()
      else if (!composing) store.beginStoryboardWriting(writing)
    }
    const onComposition = (event: Event): void => {
      composing = event.type === 'compositionstart'
      if (!composing) report()
    }
    const stopWatchingPage = useWorkbenchStore.subscribe((state, before) => {
      const followed = before.workspaceMode === 'creation' && state.workspaceMode === 'storyboard' && state.storyboardFollow !== before.storyboardFollow
      if (!followed) return
      carryChatToStoryboard('creation')
      if (document.activeElement?.closest('[data-agent-portal]')) requestResidentComposerFocus()
    })
    const stopWatchingLane = laneClient.subscribe(report)
    document.addEventListener('compositionstart', onComposition, true)
    document.addEventListener('compositionend', onComposition, true)
    report()
    return () => {
      stopWatchingPage()
      stopWatchingLane()
      document.removeEventListener('compositionstart', onComposition, true)
      document.removeEventListener('compositionend', onComposition, true)
    }
  }, [])
}
