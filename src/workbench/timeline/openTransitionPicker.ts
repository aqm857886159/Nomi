import React from 'react'
import { create } from 'zustand'
import { useWorkbenchStore } from '../workbenchStore'
import { isLookingBack, refusedWhileLookingBack } from './timelineCommit'
import { workspaceInputSurfaceIsActive } from '../shortcutSurface'
import { TimelineTransitionPicker } from './TimelineTransitionPicker'
import type { TimelineTransitionFeedback } from './timelineVisualFeedback'

/** 整个窗口只认一个触发按钮。只存它的 React ID，片段、类型、时长始终读轨道反馈。 */
const usePickerOwner = create<string | null>(() => null)

function closePicker(id: string): void {
  usePickerOwner.setState((owner) => owner === id ? null : owner)
}

export function useTransitionPicker(feedback: TimelineTransitionFeedback, fps: number, empty: boolean) {
  const anchorRef = React.useRef<HTMLButtonElement>(null)
  const id = React.useId()
  const lookingBack = useWorkbenchStore(isLookingBack)
  const open = usePickerOwner((owner) => owner === id) && !lookingBack && (!empty || feedback.reason === null)
  React.useEffect(() => {
    if (open) return () => closePicker(id)
  }, [id, open])
  const trigger = {
    ref: anchorRef,
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': open,
    onClick(event: React.MouseEvent<HTMLButtonElement>) {
      event.stopPropagation()
      if (!open && refusedWhileLookingBack(useWorkbenchStore.getState())) return
      usePickerOwner.setState(open ? null : id)
    },
  }
  const picker = open ? React.createElement(TimelineTransitionPicker, {
    feedback, fps, empty, anchorRef, onClose: () => closePicker(id),
  }) : null
  return { open, trigger, picker }
}

/** 右键菜单来自时间轴上的已有标记。后台保活的另一条时间轴不能接这次点击。 */
export function openTimelineTransitionPicker(fromClipId: string, toClipId: string): boolean {
  const markers = document.querySelectorAll<HTMLElement>(
    `[data-timeline-transition][data-transition-from="${CSS.escape(fromClipId)}"][data-transition-to="${CSS.escape(toClipId)}"]`,
  )
  const marker = [...markers].find(workspaceInputSurfaceIsActive)
  if (!marker) return false
  if (marker.getAttribute('aria-expanded') === 'true') return true
  marker.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  marker.click()
  return true
}
