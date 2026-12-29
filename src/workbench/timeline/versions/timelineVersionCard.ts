import React from 'react'
import { showPreviewCard } from '../../../ui/app-shell/shell/agentFormStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { showingVersions } from './timelineVersionViewSlice'

/** 工具条上那颗：右边那张卡正是历史版本就关掉，不然打开它；卡收着、对话在小窗里也先把卡摆出来。 */
export function toggleTimelineVersions(): void {
  const state = useWorkbenchStore.getState()
  if (showingVersions(state)) state.closeTimelineVersions()
  else {
    showPreviewCard(true)
    state.openTimelineVersions()
  }
}

/** 列表在右边那张卡里：卡收了、去了别的页，就等于「不看了」。 */
export function useVersionsStayWithCard(shown: boolean): void {
  React.useEffect(() => {
    if (!shown) useWorkbenchStore.getState().closeTimelineVersions()
  }, [shown])
}
